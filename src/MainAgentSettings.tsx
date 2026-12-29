import { mainLaunchKey, prefersMainLaunch } from "./app/mainLaunch";
import { mainSessionId, runtimeSwitches } from "../shared/runtimeSwitches";
import { useEffect, useState, useSyncExternalStore } from "react";
import { mainAccessOptions, type MainAccess, type MainRuntime, type MainSettings, type MainSettingsChange } from "../shared/mainAgent";
import { approvalPolicyLabel } from "../shared/approvalPolicy";
import { ConfirmActionDialog } from "./ConfirmActionDialog";
import { RuntimeHandoffDialog, RuntimeHandoffStatus, type SwitchRequest } from "./RuntimeHandoff";
import { RuntimeSettingsPicker } from "./conversation/ConversationComposer";
import { useSavedModelFavorites, type ModelFavorite } from "./modelFavorites";
import { compatibleReasoningEffort } from "../shared/modelSelection";
import { initialMainChange, initialMainPicker, mainInboxControl, mainRuntimePicker, type MainSlot } from "../shared/mainRuntime";
import type { AgentCatalogEntry, AgentModel, RuntimeProfile } from "../shared/zotigod";
import { t } from "../shared/i18n/index";
import { errorMessage } from "./app/appHelpers";
import { useClient } from "./ClientContext";
import { SettingsPageHeader } from "./SettingsPageHeader";
import { MainUsage } from "./usage/MainUsage";

export function MainAgentSettings({ hostId, hostName, onOpenSession, onCodexRefresh }: { onCodexRefresh?: (catalog: AgentCatalogEntry) => void; hostId: string; hostName: string; onOpenSession?: (id: string) => void }) {
  const { api } = useClient();
  const favorites = useSavedModelFavorites();
  const [settings, setSettings] = useState<MainSettings>();
  const [access, setAccess] = useState<MainAccess>(mainAccessOptions[0]);
  const [confirmAccess, setConfirmAccess] = useState(false);
  const accessHelp = t(access === "bypass_permissions" ? "main.fullHelp" : "main.autoHelp");
  const [catalogReady, setCatalogReady] = useState(false);
  const [models, setModels] = useState<AgentModel[]>([]);
  const [pending, setPending] = useState<SwitchRequest>();
  const [profiles, setProfiles] = useState<RuntimeProfile[]>([]);
  const [error, setError] = useState("");
  const [saving, setBusy] = useState(false);
  const switches = runtimeSwitches(api);
  const handoff = useSyncExternalStore(switches.subscribe, switches.snapshot).get(mainSessionId);
  const switching = handoff?.phase === "running";
  useEffect(() => {
    void switches.reconcile(mainSessionId, handoff, settings?.current_runtime, () => api.getSession(mainSessionId));
  }, [api, handoff, settings?.current_runtime, switches]);
  const busy = saving || switching;
  const [launch, setLaunch] = useState(() => prefersMainLaunch(hostId));
  useEffect(() => {
    let live = true;
    const fail = (e: unknown) => { if (live) setError(errorMessage(e)); };
    void api.mainSettings().then(data => { if (live) setSettings(data); }, fail);
    void api.getProfiles(undefined, "global").then(data => { if (live) setProfiles(data.profiles); }, fail);
    return () => { live = false; };
  }, [api, switching]);

  useEffect(() => {
    if (!settings?.runtime_selection) return;
    let live = true;
    setCatalogReady(false);
    void api.getAgents().then(async catalog => {
      const codex = catalog.agents.find(agent => agent.id === "codex");
      if (!live || !codex || codex.availability === "unavailable") return;
      const ready = codex.models?.length ? codex : await api.prepareCodex();
      if (!live) return;
      setModels(ready.models ?? []);
      if (ready.models?.length) onCodexRefresh?.(ready);
    }).catch(e => { if (live) setError(errorMessage(e)); })
      .finally(() => { if (live) setCatalogReady(true); });
    return () => { live = false; };
  }, [api, settings?.runtime_selection, onCodexRefresh]);

  async function save(change: MainSettingsChange) {
    setBusy(true);
    setError("");
    try { setSettings(await api.mainSettings(change)); setPending(undefined); }
    catch (e) {
      setError(errorMessage(e));
      // A lost response may follow a committed change. Never retry the write.
      const fresh = await api.mainSettings().catch(() => undefined);
      if (fresh) {
        setSettings(fresh);
        if (!fresh.enabled || fresh.current_runtime?.agent !== settings?.current_runtime?.agent) setPending(undefined);
      }
    }
    finally { setBusy(false); }
  }

  function confirmSwitch(target: MainRuntime) {
    setPending(undefined);
    if (!pending || busy || !settings?.enabled) return;
    void switches.run(mainSessionId, pending.label, target,
      () => api.mainSettings({ switch_runtime: target }), async () => (await api.mainSettings()).current_runtime);
  }

  function initialPicker(data: MainSettings) {
    const { agents, value, models: available } = initialMainPicker(data, models);
    const codex = data.initial_codex;
    const select = (choice: ModelFavorite) => void save(initialMainChange(choice));
    const selectModel = (model?: AgentModel) => {
      if (model) select({ agent: "codex", model: model.id,
        reasoningEffort: compatibleReasoningEffort(model.supported_reasoning_efforts, codex?.reasoning_effort ?? "medium") });
    };
    return <RuntimeSettingsPicker
      favorites={{ ...favorites, select }} agents={agents} disabled={busy}
      selectedAgent={value.agent} agentLocked={!available.length && value.agent === "zotigo"}
      onSelectAgent={agent => {
        if (agent === value.agent) return;
        if (agent === "zotigo") select({ agent, profile: "" });
        else selectModel(available.find(model => model.is_default) ?? available[0]);
      }}
      profiles={profiles} selectedProfile={data.initial_profile} allowDefaultProfile defaultProfileLabel={t("main.defaultProfile")}
      onSelectProfile={profile => select({ agent: "zotigo", profile })}
      codexModels={available} selectedCodexModel={codex?.model ?? ""} codexSettingsDisabled={!available.length}
      onSelectCodexModel={id => selectModel(available.find(model => model.id === id))}
      selectedCodexReasoningEffort={codex?.reasoning_effort ?? ""}
      onSelectCodexReasoningEffort={reasoningEffort => codex && select({ agent: "codex", model: codex.model, reasoningEffort })}
    />;
  }

  function profile(slot: MainSlot, title: string) {
    if (!settings) return null;
    const { options, label, switching } = mainRuntimePicker(settings, slot, profiles, models);
    const selected = options.findIndex(item => item.selected);
    return <select className="main-model-select" aria-label={title} title={label} value={selected} disabled={busy}
      onChange={e => {
        const option = options[Number(e.target.value)];
        if (switching && "switch_runtime" in option.change) {
          setError("");
          setPending({ id: mainSessionId, label: option.label, target: option.change.switch_runtime, choice: !!settings.runtime_handoff_choice });
        }
        else void save(option.change);
      }}>
      {selected < 0 && <option disabled value={-1}>{switching ? t("main.switchRuntime") : label}</option>}
      {options.map((item, i) => <option key={i} value={i}>{item.label}</option>)}
    </select>;
  }

  const current = settings && (settings.current_runtime || settings.current_profile)
    ? mainRuntimePicker(settings, "initial", profiles, models) : null;
  const inbox = settings && mainInboxControl(settings);
  const switchHelp = t(settings?.runtime_handoff_choice ? "handoff.settingsHelp" : "main.switchHelp") + (settings?.inbox_enabled ? " " + t("main.inboxSwitch") : "");
  const catalogHint = settings?.runtime_selection && models.length === 0
    ? t(catalogReady ? "main.codexUnavailable" : "main.codexLoading") : "";
  return <>
    <SettingsPageHeader title={t("main.name")} subtitle={hostName} />
    {confirmAccess && settings?.choose_initial_approval && <ConfirmActionDialog
      destructive={false} title={t("main.confirmAccess", { host: hostName })} description={accessHelp}
      action={t("main.enableWithAccess", { access: approvalPolicyLabel(access) })} busy={busy} error={error}
      onCancel={() => setConfirmAccess(false)}
      onConfirm={() => { setConfirmAccess(false); void save({ enabled: true, initial_approval_policy: access }); }} />}
    {pending && <RuntimeHandoffDialog request={pending} inbox={settings?.inbox_enabled} disabled={busy || !settings?.enabled}
      onClose={() => setPending(undefined)} onConfirm={confirmSwitch} />}
    {error && !pending && <p role="alert">{error}</p>}
    {!settings && !error && <p>{t("activity.loading")}</p>}
    {settings && <section className="settings-section">
      <div className="settings-card">
        <label className="settings-row">
          <span><strong>{t("main.enable")}</strong><small>{t("main.enableHelp")}</small></span>
          <input className="main-switch" type="checkbox" role="switch" checked={settings.enabled} disabled={busy}
            onChange={e => {
              if (e.target.checked && settings.choose_initial_approval) setConfirmAccess(true);
              else void save({ enabled: e.target.checked });
            }} />
        </label>
        {settings.choose_initial_approval && <label className="settings-row">
          <span><strong>{t("main.initialAccess")}</strong><small>{accessHelp}</small></span>
          <select className="main-model-select" disabled={busy} value={access} aria-label={t("main.initialAccess")}
            onChange={e => setAccess(e.target.value as MainAccess)}>
            {mainAccessOptions.map(policy => <option key={policy} value={policy}>{approvalPolicyLabel(policy)}</option>)}
          </select>
        </label>}
        {settings.enabled && <label className="settings-row">
          <span><strong>{t("main.launch")}</strong><small>{t("main.launchHelp")}</small></span>
          <input className="main-switch" type="checkbox" role="switch" checked={launch}
            onChange={e => {
              const checked = e.target.checked;
              try {
                localStorage.setItem(mainLaunchKey(hostId), checked ? "main" : "restore");
                setLaunch(checked);
                setError("");
              } catch (cause) { setError(errorMessage(cause)); }
            }} />
        </label>}
        {current ? <div className="settings-row">
          <span><strong>{t("main.profile")}</strong><small>{t(current.switching ? "main.sameRuntime" : "main.profileChange")} {catalogHint}</small></span>
          <span>{current.label}</span>
        </div> : <div className="settings-row">
          <span><strong>{t("main.profile")}</strong><small>{t("main.profileHelp")} {catalogHint}</small></span>
          {initialPicker(settings)}
        </div>}
        {settings.enabled && current?.switching && current.options.length > 0 && <label className="settings-row">
          <span><strong>{t("main.switchRuntime")}</strong><small>{switchHelp}</small></span>
          {profile("initial", t("main.switchRuntime"))}
        </label>}
        {handoff && <RuntimeHandoffStatus id={mainSessionId} state={handoff}
          recover={settings.enabled && !busy && settings.runtime_handoff_choice ? setPending : undefined} />}
        {settings.context_enabled !== undefined && <>
          <label className="settings-row">
            <span><strong>{t("main.contextEnable")}</strong><small>{t("main.contextHelp")}</small></span>
            <input className="main-switch" type="checkbox" role="switch" checked={settings.context_enabled} disabled={busy || !settings.enabled}
              onChange={e => void save({ context_enabled: e.target.checked })} />
          </label>
          <label className="settings-row">
            <span><strong>{t("main.contextProfile")}</strong><small>{t("main.contextProfileHelp")}</small></span>
            {profile("context", t("main.contextProfile"))}
          </label>
          {settings.tracking_enabled !== undefined && <label className="settings-row">
            <span><strong>{t("main.trackingEnable")}</strong><small>{t("main.trackingHelp")}</small></span>
            <input className="main-switch" type="checkbox" role="switch" checked={settings.tracking_enabled}
              disabled={busy || !settings.enabled || !settings.context_enabled}
              onChange={e => void save({ tracking_enabled: e.target.checked })} />
          </label>}
          {inbox && <label className="settings-row">
            <span><strong>{t("main.inboxEnable")}</strong><small>{inbox.help}</small></span>
            <input className="main-switch" type="checkbox" role="switch" checked={!!settings.inbox_enabled}
              disabled={busy || inbox.disabled}
              onChange={e => void save({ inbox_enabled: e.target.checked })} />
          </label>}
        </>}
        <label className="settings-row">
          <span><strong>{t("main.reviewEnable")}</strong><small>{t(settings.task_followup_review ? "main.reviewHelpFollowup"
            : settings.default_dispatch_notify ? "main.reviewHelp" : "main.reviewHelpLegacy")}</small></span>
          <input className="main-switch" type="checkbox" role="switch" checked={settings.review_enabled} disabled={busy || !settings.enabled}
            onChange={e => void save({ review_enabled: e.target.checked })} />
        </label>
        <label className="settings-row">
          <span><strong>{t("main.reviewProfile")}</strong><small>{t("main.reviewProfileHelp")}</small></span>
          {profile("review", t("main.reviewProfile"))}
        </label>
      </div>
    </section>}
    {settings?.enabled && <MainUsage hostName={hostName} onOpenSession={onOpenSession} />}
  </>;
}
