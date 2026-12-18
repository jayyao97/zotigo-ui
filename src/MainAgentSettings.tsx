import { mainLaunchKey, prefersMainLaunch } from "./app/mainLaunch";
import { useEffect, useState } from "react";
import type { MainSettings, MainSettingsChange } from "../shared/mainAgent";
import type { RuntimeProfile } from "../shared/zotigod";
import { t } from "../shared/i18n/index";
import { errorMessage } from "./app/appHelpers";
import { useClient } from "./ClientContext";
import { SettingsPageHeader } from "./SettingsPageHeader";
import { MainUsage } from "./usage/MainUsage";

export function MainAgentSettings({ hostId, hostName, onOpenSession }: { hostId: string; hostName: string; onOpenSession?: (id: string) => void }) {
  const { api } = useClient();
  const [settings, setSettings] = useState<MainSettings>();
  const [profiles, setProfiles] = useState<RuntimeProfile[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [launch, setLaunch] = useState(() => prefersMainLaunch(hostId));
  useEffect(() => {
    let live = true;
    const fail = (e: unknown) => { if (live) setError(errorMessage(e)); };
    void api.mainSettings().then(data => { if (live) setSettings(data); }, fail);
    void api.getProfiles(undefined, "global").then(data => { if (live) setProfiles(data.profiles); }, fail);
    return () => { live = false; };
  }, [api]);

  async function save(change: MainSettingsChange) {
    setBusy(true);
    setError("");
    try { setSettings(await api.mainSettings(change)); }
    catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }

  function profile(key: "initial_profile" | "review_profile" | "context_profile", label: string, fallback: string) {
    const value = settings?.[key] ?? "";
    return <select aria-label={label} value={value} disabled={busy} onChange={e => void save({ [key]: e.target.value })}>
      <option value="">{fallback}</option>
      {value && !profiles.some(p => p.name === value) && <option disabled value={value}>{value}</option>}
      {profiles.map(p => <option key={p.name} value={p.name}>{p.name} · {p.model}</option>)}
    </select>;
  }

  return <>
    <SettingsPageHeader title={t("main.name")} subtitle={hostName} />
    {error && <p role="alert">{error}</p>}
    {!settings && !error && <p>{t("activity.loading")}</p>}
    {settings && <section className="settings-section">
      <div className="settings-card">
        <label className="settings-row">
          <span><strong>{t("main.enable")}</strong><small>{t("main.enableHelp")}</small></span>
          <input className="main-switch" type="checkbox" role="switch" checked={settings.enabled} disabled={busy}
            onChange={e => void save({ enabled: e.target.checked })} />
        </label>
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
        {settings.current_profile ? <div className="settings-row">
          <span><strong>{t("main.profile")}</strong><small>{t("main.profileChange")}</small></span>
          <span>{settings.current_profile}</span>
        </div> : <label className="settings-row">
          <span><strong>{t("main.profile")}</strong><small>{t("main.profileHelp")}</small></span>
          {profile("initial_profile", t("main.profile"), t("main.defaultProfile"))}
        </label>}
        {settings.context_enabled !== undefined && <>
          <label className="settings-row">
            <span><strong>{t("main.contextEnable")}</strong><small>{t("main.contextHelp")}</small></span>
            <input className="main-switch" type="checkbox" role="switch" checked={settings.context_enabled} disabled={busy || !settings.enabled}
              onChange={e => void save({ context_enabled: e.target.checked })} />
          </label>
          <label className="settings-row">
            <span><strong>{t("main.contextProfile")}</strong><small>{t("main.contextProfileHelp")}</small></span>
            {profile("context_profile", t("main.contextProfile"), t("main.followProfile"))}
          </label>
        </>}
        <label className="settings-row">
          <span><strong>{t("main.reviewEnable")}</strong><small>{t("main.reviewHelp")}</small></span>
          <input className="main-switch" type="checkbox" role="switch" checked={settings.review_enabled} disabled={busy || !settings.enabled}
            onChange={e => void save({ review_enabled: e.target.checked })} />
        </label>
        <label className="settings-row">
          <span><strong>{t("main.reviewProfile")}</strong><small>{t("main.reviewProfileHelp")}</small></span>
          {profile("review_profile", t("main.reviewProfile"), t("main.followProfile"))}
        </label>
      </div>
    </section>}
    {settings?.enabled && <MainUsage hostName={hostName} onOpenSession={onOpenSession} />}
  </>;
}
