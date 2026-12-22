import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useClient } from "./ClientContext";
import { t } from "../shared/i18n";
import { branchCommit, updateLabel, isBackgroundTasksConflictError, type UpdateAction, type UpdateChannel, type UpdateStatus } from "../shared/updates";
import type { ClientApi } from "../shared/clientTypes";
import type { HostProfile } from "../shared/hosts";

import { SettingsPageHeader } from "./SettingsPageHeader";
import { pairIssue, runningUpdates, subscribeUpdates, markUpdate, machineJob, updateMachine, updateMachines, type UpdateMachine } from "./machineUpdates";

export function UpdateSettings({ hosts, api, activeHost = "local" }: { hosts: HostProfile[]; api: ClientApi; activeHost?: string }) {
  const { kind } = useClient();
  const machines = updateMachines(hosts);
  // Start on the machine running the workbench's daemon.
  const [selected, setSelected] = useState(() => machines.find(machine => machine.host?.id === activeHost)?.id ?? "local");
  const current = machines.find(machine => machine.id === selected) ?? machines[0];
  const machineName = (machine: UpdateMachine) => machine.includeClient ? t(kind === "desktop" ? "settings.thisComputer" : "settings.servingHost") : machine.host!.id === "local" ? t("updates.defaultDaemon") : machine.host!.name;
  useEffect(() => { if (current && current.id !== selected) setSelected(current.id); }, [current?.id, selected]);
  return <>
    <SettingsPageHeader title={t("updates.title")} subtitle={current?.host?.baseUrl}>
      <select className="settings-page-header-select" aria-label={t("updates.target")} title={t("updates.target")} value={current?.id ?? ""} onChange={event => setSelected(event.target.value)}>
        {machines.map(machine => <option key={machine.id} value={machine.id}>{machineName(machine)}</option>)}
      </select>
    </SettingsPageHeader>
    {machines.map(machine => <div key={machine.id} hidden={machine.id !== current?.id}>
      <MachineUpdates api={api} machine={machine} name={machineName(machine)}/>
    </div>)}
  </>;
}

function sameTarget(a: UpdateStatus | undefined, b: UpdateStatus | undefined) {
  return !!a?.target && a.channel === b?.channel && a.target.commit === b.target?.commit;
}

interface CardState { status?: UpdateStatus; busy: boolean; error: string; }
function MachineUpdates({api,machine,name}: {api:ClientApi;machine:UpdateMachine;name:string}) {
  const {kind} = useClient();
  const [cards,setCards] = useState<Record<string,CardState>>({});
  const report = useCallback((target: string, state: CardState) => setCards(value=>({...value,[target]:state})),[]);
  const job = useSyncExternalStore(subscribeUpdates,()=>machineJob(machine.id));
  const targets = [...(machine.host ? ["daemon"] : []), ...(machine.includeClient ? ["client"] : [])];
  const available = targets.every(target => cards[target]?.status && !cards[target].busy && !cards[target].error
    && !["preparing","waiting","applying","verifying"].includes(cards[target].status!.phase));
  const client = cards.client?.status;
  const daemon = cards.daemon?.status;
  const issue = machine.includeClient ? pairIssue(client, daemon) : undefined;
  const hasUpdate = targets.some(target => cards[target]?.status?.target || cards[target]?.status?.phase === "ready");
  const confirmRestart = () => kind !== "desktop" || window.dispatchEvent(new Event("zotigo:before-update",{cancelable:true})) || window.confirm(t("updates.unsaved"));
  return <>
    <div className="settings-machine-actions">
      <div className="settings-card">
        <div className="settings-row"><span><strong>{t("updates.machineHelp")}</strong>{targets.length > 1 && <small>{t("updates.partialHelp")}</small>}</span>
          <button className="settings-secondary-button" disabled={!available || !hasUpdate || job?.running || issue === "updates.pairMismatch"} onClick={()=>void updateMachine(api,machine,confirmRestart,undefined,undefined,{client,daemon})}>{t(job?.running ? "updates.updatingAll" : "updates.all")}</button>
        </div>
      </div>
      {issue && !job?.running && <p className="settings-section-note" role="status">{t(issue)}</p>}
      {job?.error && <p className="settings-section-note error" role="alert">{job.error}</p>}
      {job?.completed && <p className="settings-section-note" role="status">{t("updates.allCompleted")}</p>}
    </div>
    {machine.host && <UpdateCard api={api} target="daemon" peer={client} issue={issue} hostId={machine.host.id} machineId={machine.id} title={t("updates.daemon",{host:name})} onState={report}/>}
    {machine.includeClient && <UpdateCard api={api} target="client" peer={daemon} issue={issue} machineId={machine.id} title={t(kind === "desktop" ? "updates.desktop" : "updates.web")} onState={report}/>}
  </>;
}

function UpdateCard({ api, target, title, hostId, machineId, onState, peer, issue }: { peer?: UpdateStatus; issue?: string; api: ClientApi; target: "client" | "daemon"; title: string; hostId?: string; machineId: string; onState: (target: string, state: CardState) => void }) {
  const { kind } = useClient();
  const [status, setStatus] = useState<UpdateStatus>();
  // Status refreshes can recover connectivity without undoing a failed action.
  const [statusError, setStatusError] = useState("");
  const [actionError, setActionError] = useState("");
  const error = actionError || statusError;
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [confirmation, setConfirmation] = useState<UpdateStatus>();
  const confirmInterruptTasks = sameTarget(confirmation, status) && status?.phase === "ready"
    ? confirmation?.affected_background_tasks ?? [] : [];
  const generation = useRef(0);
  const updateKey = `${target}:${hostId ?? "client"}`;
  const updating = useSyncExternalStore(subscribeUpdates, () => runningUpdates.has(updateKey));
  const machineRunning = useSyncExternalStore(subscribeUpdates,()=>machineJob(machineId)?.running);
  const wasUpdating = useRef(updating);
  const inFlight = useRef(false);
  useEffect(() => onState(target,{status,busy:busy || updating || choosing,error}),[onState,target,status,busy,updating,choosing,error]);
  const active = status && ["preparing", "waiting", "applying", "verifying"].includes(status.phase);
  useEffect(() => {
    const id = ++generation.current;
    inFlight.current = false;
    setStatus(undefined); setStatusError(""); setActionError(""); setBusy(true);
    void api.updateComponent(target, "status", undefined, hostId).then(async value => {
      if (generation.current !== id) return;
      setStatus(value);
      const elapsed = Date.now() - Date.parse(value.checked_at ?? "");
      if (!runningUpdates.has(updateKey) && ["idle", "completed", "failed"].includes(value.phase) && (!Number.isFinite(elapsed) || elapsed > 4 * 60 * 60 * 1000)) {
        const checked = await api.updateComponent(target, "check", undefined, hostId);
        if (generation.current === id) setStatus(checked);
      }
    }).catch(err => { if (generation.current === id) setStatusError(String(err instanceof Error ? err.message : err)); })
      .finally(() => { if (generation.current === id) setBusy(false); });
    return () => { generation.current++; };
  }, [api, target, hostId]);
  useEffect(() => {
    const finished = wasUpdating.current && !updating;
    wasUpdating.current = updating;
    if (!finished) return;
    let stopped = false;
    void api.updateComponent(target, "status", undefined, hostId).then(value => {
      if (!stopped) { setStatus(value); setStatusError(""); }
    }).catch(() => {});
    return () => { stopped = true; };
  }, [api, target, hostId, updating]);
  useEffect(() => {
    if ((!active && !machineRunning) || (updating && !machineRunning)) return;
    const id = generation.current;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const value = await api.updateComponent(target, "status", undefined, hostId);
        if (!stopped && generation.current === id) {
          setStatus(value); setStatusError("");
        }
      } catch { if (!stopped && generation.current === id) setStatusError(t("updates.reconnecting")); }
      if (!stopped) timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 2000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [api, target, hostId, active, updating, machineRunning]);

  async function perform(
    action: UpdateAction,
    channel?: UpdateChannel,
    interruptBackgroundTasks = false,
    pair = false,
  ) {
    if (inFlight.current || (runningUpdates.has(updateKey) && action !== "cancel")) return;
    if (action === "apply" && target === "client" && kind === "desktop" && !window.dispatchEvent(new Event("zotigo:before-update", {cancelable: true}))) {
      if (!window.confirm(t("updates.unsaved"))) return;
    }
    if (action === "apply" && target === "daemon" && !interruptBackgroundTasks && status?.affected_background_tasks?.length) {
      setConfirmation(status);
      return;
    }
    const id = generation.current;
    inFlight.current = true;
    setBusy(true); setStatusError(""); setActionError(""); setConfirmation(undefined);
    let attemptedApply = action === "apply";
    let readingStatus = action === "status";
    try {
      if (action !== "cancel") markUpdate(updateKey, true);
      let value = await api.updateComponent(target, action, channel, hostId, interruptBackgroundTasks,
        action === "prepare" || action === "apply" || action === "check" ? branchCommit(status) : undefined);
      readingStatus = false;
      if (action === "prepare") {
        // Keep the explicit destination and request alive when this card unmounts.
        while (value.phase === "preparing") {
          if (generation.current === id) setStatus(value);
          await new Promise(resolve => setTimeout(resolve, 2000));
          readingStatus = true;
          value = await api.updateComponent(target, "status", undefined, hostId);
          readingStatus = false;
        }
        if (value.phase === "ready") {
          if (!sameTarget(status, value)) throw new Error(t("updates.changed"));
          if (target === "daemon" && value.affected_background_tasks?.length) {
            if (generation.current === id) {
              setStatus(value);
              setConfirmation(value);
            }
            return;
          }
          const canRestart = target !== "client" || kind !== "desktop"
            || window.dispatchEvent(new Event("zotigo:before-update", {cancelable: true}))
            || window.confirm(t("updates.unsaved"));
          if (canRestart) {
            attemptedApply = true;
            value = await api.updateComponent(target, "apply", undefined, hostId, undefined, branchCommit(status));
          }
        }
      }
      if (generation.current !== id) return;
      setStatus(value);
      if (action === "channel") {
        value = await api.updateComponent(target, "check", undefined, hostId);
        if (generation.current === id) setStatus(value);
      }
      if (target === "client" && peer && generation.current === id) {
        const following = peer.channel.startsWith("paired:");
        const changePair = action === "channel" && channel && (pair || (following && !channel.startsWith("branch:")));
        const checkPair = action === "check" && following && value.channel === "branch:" + peer.channel.slice(7);
        if (changePair || checkPair) {
          if (runningUpdates.has("daemon:local")) throw new Error(t("updates.alreadyRunning"));
          markUpdate("daemon:local", true);
          try {
            if (changePair && channel) {
              if (value.channel !== channel) throw new Error(t("updates.changed"));
              const source: UpdateChannel = channel.startsWith("branch:") ? `paired:${channel.slice(7)}` : channel;
              await api.updateComponent("daemon", "channel", source, "local");
            }
            await api.updateComponent("daemon", "check", undefined, "local", undefined, checkPair ? branchCommit(peer) : undefined);
          } catch (cause) {
            throw new Error(t("updates.pairFailed", { error: cause instanceof Error ? cause.message : String(cause) }));
          } finally { markUpdate("daemon:local", false); }
        }
      }
    } catch (err) {
      if (generation.current !== id) return;
      if (attemptedApply && target === "daemon" && isBackgroundTasksConflictError(err)) {
        try {
          const fresh = await api.updateComponent(target, "status", undefined, hostId);
          if (generation.current === id) {
            setStatus(fresh);
            if (!sameTarget(status, fresh) || fresh.phase !== "ready") {
              setActionError(t("updates.changed"));
              return;
            }
            setConfirmation(fresh);
            setActionError("");
            return;
          }
        } catch {
          // Fall through to report original error.
        }
      }
      const message = err instanceof Error ? err.message : String(err);
      if (readingStatus) setStatusError(message);
      else setActionError(message);
    }
    finally {
      if (action !== "cancel") markUpdate(updateKey, false);
      if (generation.current === id) { inFlight.current = false; setBusy(false); }
    }
  }

  const canCancel = status?.phase === "waiting" && target === "daemon";
  const action: UpdateAction = canCancel ? "cancel" : status?.phase === "ready" ? "apply" : status?.target ? "prepare" : status ? "check" : "status";
  const buttonText = canCancel ? t("updates.cancel") : active ? t(`updates.phase.${status!.phase}`) : status?.phase === "ready" || status?.target ? t("updates.now") : t("updates.check");
  const blocked = !!issue && (action === "prepare" || action === "apply");
  const actionButton = <button className="settings-secondary-button" disabled={choosing || busy || (updating && !canCancel) || (!!active && !canCancel)} onClick={() => void perform(action)}>{buttonText}</button>;
  return <section className="settings-section">
    <h2>{title}</h2>
    <div className="settings-card">
      {status && <>
        <div className="settings-row"><span><strong>{status.version}</strong><small>{status.commit.slice(0, 12)}{status.custom ? ` · ${t("updates.custom")}` : ""}</small></span></div>
        <ChannelPicker key={status.channel} status={status} peer={peer} title={title}
          editing={choosing} setEditing={setChoosing} disabled={busy || updating || !!active} load={() => api.updateComponent(target, "branches", undefined, hostId)}
          choose={(channel,pair) => void perform("channel",channel,false,pair)} />
        <div className="settings-row"><span aria-live="polite"><strong>{status.phase === "idle" && status.checked_at ? t("updates.checked") : t(`updates.phase.${status.phase}`)}</strong>
          <small>{status.target ? t("updates.available", { version: updateLabel(status)! }) : status.checked_at ? t("updates.latest") : t("updates.unchecked")}</small>
          {target === "daemon" && <small>{t("updates.daemonHelp")}</small>}
        </span>
        <div className="update-actions">
        {!choosing && branchCommit(status) && !active && !busy && !updating && <button className="settings-secondary-button" onClick={() => void perform("check")}>{t("updates.recheck")}</button>}
        {!blocked && actionButton}
        </div>
        </div>
      </>}
      {!status && <div className="settings-row"><span><strong>{t("updates.unchecked")}</strong></span>{actionButton}</div>}
      {!blocked && !choosing && !active && !updating && confirmInterruptTasks.length > 0 && <div className="settings-row" role="alertdialog" aria-label={t("updates.interruptBackgroundTitle")}>
        <span>
          <strong>{t("updates.interruptBackgroundTitle")}</strong>
          <small>{[...new Set(confirmInterruptTasks.map(task => task.session_title || task.session_id))].join(" · ")}</small>
        </span>
        <span style={{ display: "inline-flex", gap: 8 }}>
          <button type="button" className="settings-secondary-button" disabled={busy} onClick={() => setConfirmation(undefined)}>{t("updates.later")}</button>
          <button type="button" className="settings-secondary-button" disabled={busy} onClick={() => void perform("apply", undefined, true)}>{t("updates.interruptAndUpgrade")}</button>
        </span>
      </div>}
    </div>
    {(error || status?.error) && <p className="settings-section-note error" role="alert">{error || status?.error}</p>}
    {!status && error && <p className="settings-section-note">{t("updates.statusUnavailable")}</p>}
  </section>;
}

function ChannelPicker({ status, peer, title, disabled, load, choose, editing, setEditing }: {
  editing: boolean; setEditing: (value: boolean) => void;
  status: UpdateStatus; peer?: UpdateStatus; title: string; disabled: boolean;
  load: () => Promise<UpdateStatus>; choose: (channel: UpdateChannel, pair?: boolean) => void;
}) {
  const daemon = status.component === "daemon";
  const paired = status.channel.startsWith("paired:");
  const branch = status.channel.startsWith("branch:");
  const canPair = !daemon && peer?.branch_updates;
  const [pair, setPair] = useState(!peer?.channel.startsWith("branch:"));
  useEffect(() => { setEditing(false); }, [status.channel, setEditing]);
  const [names, setNames] = useState<string[]>();
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const follow = daemon && peer?.channel.startsWith("branch:") ? peer.channel.slice(7) : "";
  async function open() {
    setPair(!peer?.channel.startsWith("branch:"));
    setEditing(true); setNames(undefined); setError(""); setName("");
    try {
      const list = (await load()).branches ?? [];
      setNames(list);
      if (branch && list.includes(status.channel.slice(7))) setName(status.channel.slice(7));
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  }
  function change(value: string) {
    if (value === "git" || value === "change") { void open(); return; }
    setEditing(false);
    if ((value === "paired" || value === "follow") && follow) choose(`paired:${follow}`);
    else if (value === "stable" || value === "development") choose(value);
  }
  return <>
    <label className="settings-row update-source">
      <span><strong>{t("updates.channel")}</strong>
        <small>{branch || paired ? status.channel.slice(7) : t("updates.channelHelp")}</small>
        {status.branch_build && <small>{t("updates.branchBuild")}</small>}
        {!daemon && status.daemon_commit && <small>{t("updates.pin", { commit: status.daemon_commit.slice(0,12) })}</small>}
        {!daemon && branch && !peer?.branch_updates && <small>{t("updates.remoteHelp")}</small>}
      </span>
      <select aria-label={`${title} · ${t("updates.channel")}`} value={editing || branch ? "git" : paired ? "paired" : status.channel}
        disabled={disabled} onChange={e => change(e.target.value)}>
        <option value="stable">{t("updates.stable")}</option>
        <option value="development">{t("updates.development")}</option>
        {status.branch_updates && <option value="git">{t("updates.git")}</option>}
        {branch && !editing && <option value="change">{t("updates.chooseBranch")}…</option>}
        {paired && follow && follow !== status.channel.slice(7) && <option value="follow">{t("updates.paired")} · {follow}</option>}
        {(paired || (follow && status.branch_updates)) && <option value="paired">{t("updates.paired")}</option>}
      </select>
    </label>
    {editing && <div className="settings-row update-branch">
      <span>
        <small>{t("updates.branchHelp")}</small>
        {!names && !error && <small role="status">{t("updates.loadingBranches")}</small>}
        {(error || names?.length === 0) && <small role="alert">{error || t("updates.noBranches")}</small>}
        {!!names?.length && canPair && <label>
          <input className="main-switch" type="checkbox" checked={pair} disabled={disabled || !!peer?.channel.startsWith("paired:")}
            onChange={event => setPair(event.target.checked)} /> {t("updates.pairLocal")}
        </label>}
      </span>
      {!!names?.length && <select aria-label={t("updates.branch")} disabled={disabled} value={name}
        title={name} onChange={event => setName(event.target.value)}>
        <option value="" disabled>{t("updates.chooseBranch")}</option>
        {names.map(item => <option key={item} value={item}>{item}</option>)}
      </select>}
      <div className="update-actions">
        <button className="settings-secondary-button" onClick={() => setEditing(false)}>{t("app.cancel")}</button>
        {!!names?.length
          ? <button className="settings-secondary-button" disabled={disabled || !name} onClick={() => {
            setEditing(false); choose(`branch:${name}`, !!canPair && pair);
          }}>{t("updates.checkBranch")}</button>
          : <button className="settings-secondary-button" disabled={disabled || (!names && !error)} onClick={() => void open()}>{t("updates.recheck")}</button>}
      </div>
    </div>}
  </>;
}
