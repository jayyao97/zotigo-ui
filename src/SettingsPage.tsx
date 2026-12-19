import { ArchiveSettings } from "./ArchiveSettings";
import type { ArchiveKind } from "../shared/archives";
import type { ChannelActivityMode } from "./activitySettings";
import { DiagnosticSettings } from "./DiagnosticSettings";
import { changeLanguage, useLocale } from "./i18n";
import { Fragment, useEffect, useState } from "react";
import { useClient } from "./ClientContext";
import type { ClientApi } from "../shared/clientTypes";
import type { HostProfile } from "../shared/hosts";
import { ModelSettings } from "./ModelSettings";
import { isLoopbackEndpoint } from "./machineUpdates";
import { UpdateSettings } from "./UpdateSettings";
import { SettingsPageHeader } from "./SettingsPageHeader";
import { t } from "../shared/i18n/index";
import type { TranslationLanguage } from "./translationLanguage";
import type { SendMode } from "./sendMode";
import { TranslationProfileSettings } from "./TranslationProfileSettings";
import type { AgentCatalogEntry } from "../shared/zotigod";
import { ModelFavoritesProvider } from "./modelFavorites";
import { FavoriteModelSettings } from "./FavoriteModelSettings";
import { Archive, ArrowLeft, Settings, Server, RefreshCw, ChartColumn } from "lucide-react";
import { MainAgentSettings } from "./MainAgentSettings";
import { MainUsage } from "./usage/MainUsage";
import { UsageSettings } from "./usage/UsageSettings";
import type { ThinkingDisplayMode } from "./thinkingDisplay";

export function SettingsPage({
  activityFilterSupported,
  activityChannelMode = "pinned",
  onActivityChannelModeChange,
  initialPage = "general",
  activeHost = "local",
  hostName,
  hosts,
  updateApi,
  defaultSendMode = "steering",
  onDefaultSendModeChange,
  onSync,
  syncing,
  syncStatus,
  syncError,
  onCodexRefresh,
  translationLanguage,
  onTranslationLanguageChange,
  translationProfile,
  onTranslationProfileChange,
  thinkingDisplay,
  onThinkingDisplayChange,
  onManageHosts,
  onOpenSession,
  onArchiveChanged,
  onBack,
}: {
  activityFilterSupported?: boolean;
  activityChannelMode?: ChannelActivityMode;
  onActivityChannelModeChange?: (mode: ChannelActivityMode) => void;
  activeHost?: string;
  initialPage?: "general" | "models" | "usage" | "archives";
  hostName: string;
  hosts: HostProfile[];
  updateApi: ClientApi;
  defaultSendMode?: SendMode;
  onDefaultSendModeChange?: (mode: SendMode) => void;
  onSync: () => void;
  syncing: boolean;
  syncStatus: string;
  syncError: string;
  onCodexRefresh?: (catalog: AgentCatalogEntry) => void;
  translationLanguage: TranslationLanguage;
  onTranslationLanguageChange: (language: TranslationLanguage) => void;
  translationProfile: string;
  onTranslationProfileChange: (profile: string) => void;
  thinkingDisplay: ThinkingDisplayMode;
  onThinkingDisplayChange: (mode: ThinkingDisplayMode) => void;
  onManageHosts: () => void;
  onOpenSession?: (id: string, kind?: ArchiveKind) => void;
  onArchiveChanged?: () => void;
  onBack: () => void;
}) {
  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || document.querySelector("dialog[open], .runtime-settings-menu")) return;
      event.preventDefault();
      onBack();
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [onBack]);
  const locale = useLocale();
  const { kind, api } = useClient();
  const [mainEnabled, setMainEnabled] = useState(false);
  const [mainConfigurable, setMainConfigurable] = useState(false);
  useEffect(() => {
    let current = true;
    void api.getDaemonFeatures?.().then(features => {
      if (!current) return;
      setMainEnabled(features.includes("main_agent"));
      setMainConfigurable(features.includes("main_agent_settings"));
      if (!features.includes("main_agent") && !features.includes("main_agent_settings")) setPage(page => page === "main-usage" ? "usage" : page);
    }).catch(() => {});
    return () => { current = false; };
  }, [api]);
  // Host-scoped pages start on the workbench's host; each picker then moves independently.
  const knownHost = (id: string) => hosts.some(host => host.id === id) ? id : "local";
  const [requestedModelHost, setModelHost] = useState(activeHost);
  const modelHost = knownHost(requestedModelHost);
  const [archiveHost, setArchiveHost] = useState(activeHost);
  const archiveTarget = knownHost(archiveHost);
  const [requestedUsageHost, setUsageHost] = useState(activeHost);
  const usageHost = knownHost(requestedUsageHost);
  const [modelEditing, setModelEditing] = useState(false);
  const [profileRevision, setProfileRevision] = useState(0);
  useEffect(() => { if (modelHost !== requestedModelHost) setModelHost(modelHost); }, [modelHost, requestedModelHost]);
  const [page, setPage] = useState<"general" | "models" | "usage" | "main-usage" | "archives" | "updates">(initialPage);
  // An archive toast can be opened after the settings shortcut.
  useEffect(() => setPage(initialPage), [initialPage]);
  const hostLabel = (id: string) => {
    const host = hosts.find(profile => profile.id === id);
    if (id !== "local") return host?.name ?? id;
    if (host && !isLoopbackEndpoint(host.baseUrl)) return t("updates.defaultDaemon");
    return t(kind === "desktop" ? "settings.thisComputer" : "settings.servingHost");
  };
  const hostOptions = hosts.map(host => <option key={host.id} value={host.id}>{hostLabel(host.id)}</option>);
  const targetHostName = hostLabel(modelHost);
  return (
    <main className="settings-page">
      <aside className="settings-sidebar">
        <div className="settings-sidebar-chrome" />
        <button type="button" className="settings-back" onClick={onBack}>
          <ArrowLeft size={16} />
          <span>{t("settingsPage.backToZotigo")}</span>
        </button>
        <nav aria-label={t("hostShell.settings")}>
          <button type="button" className={`settings-nav-item ${page === "general" ? "is-active" : ""}`} aria-current={page === "general" ? "page" : undefined} onClick={() => setPage("general")}>
            <Settings size={16} />
            <span>{t("settingsPage.general")}</span>
          </button>
          <button type="button" className={`settings-nav-item ${page === "models" ? "is-active" : ""}`} aria-current={page === "models" ? "page" : undefined} onClick={() => setPage("models")}><Server size={16}/><span>{t("models.title")}</span></button>
          <button type="button" className={`settings-nav-item ${page === "usage" ? "is-active" : ""}`} aria-current={page === "usage" ? "page" : undefined} onClick={() => setPage("usage")}><ChartColumn size={16}/><span>{t("usage.title")}</span></button>
          {(mainEnabled || mainConfigurable) && <button type="button" className={`settings-nav-item ${page === "main-usage" ? "is-active" : ""}`} aria-current={page === "main-usage" ? "page" : undefined} onClick={() => setPage("main-usage")}><ChartColumn size={16}/><span>{t(mainConfigurable ? "main.name" : "main.usage")}</span></button>}
          <button type="button" className={`settings-nav-item ${page === "archives" ? "is-active" : ""}`} aria-current={page === "archives" ? "page" : undefined} onClick={() => setPage("archives")}><Archive size={16}/><span>{t("archives.title")}</span></button>
          <button type="button" className={`settings-nav-item ${page === "updates" ? "is-active" : ""}`} aria-current={page === "updates" ? "page" : undefined} onClick={() => setPage("updates")}><RefreshCw size={16}/><span>{t("updates.title")}</span></button>
        </nav>
      </aside>

      <section className="settings-main">
        <div className="settings-content">
          {page === "archives" ? <ArchiveSettings key={archiveTarget} host={archiveTarget}
            picker={<select className="settings-page-header-select" aria-label={t("settings.targetHost")} value={archiveTarget} onChange={e => setArchiveHost(e.target.value)}>{hostOptions}</select>}
            onChanged={archiveTarget === activeHost ? onArchiveChanged : undefined}
            onOpen={archiveTarget === activeHost && onOpenSession ? item => onOpenSession(item.id, item.kind) : undefined}
          /> : page === "updates" ? <UpdateSettings api={updateApi} hosts={hosts} activeHost={activeHost}/> : page === "main-usage" && mainConfigurable ? <MainAgentSettings onCodexRefresh={onCodexRefresh} key={activeHost} hostId={activeHost} hostName={hostName} onOpenSession={onOpenSession} /> : page === "main-usage" ? <MainUsage hostName={hostName} onOpenSession={onOpenSession} /> : page === "usage" ? <UsageSettings
            hostId={usageHost}
            hostName={hostLabel(usageHost)}
            hostPicker={<select className="settings-page-header-select" aria-label={t("usage.host")} title={hosts.find(host => host.id === usageHost)?.baseUrl} value={usageHost} onChange={event => setUsageHost(event.target.value)}>{hostOptions}</select>}
            /* Sessions open in the workbench, which only shows its own host. */
            onOpenSession={usageHost === activeHost ? onOpenSession : undefined}
          /> : page === "models" ? <>
            {/* Outside the per-host remount, so switching hosts keeps focus on the picker. */}
            <SettingsPageHeader title={t("models.title")} subtitle={t("models.host", { host: targetHostName })}>
              <select className="settings-page-header-select" aria-label={t("settings.targetHost")} title={hosts.find(host => host.id === modelHost)?.baseUrl} value={modelHost} disabled={modelEditing} onChange={event => setModelHost(event.target.value)}>
                {hostOptions}
              </select>
            </SettingsPageHeader>
            {hosts.some(host => host.id === modelHost) && <Fragment key={modelHost}>
              <ModelSettings hostId={modelHost} onEditingChange={setModelEditing} onSaved={() => setProfileRevision(revision => revision + 1)} />
              {modelHost === activeHost
                ? <FavoriteModelSettings profileRevision={profileRevision} hostName={targetHostName} onCodexRefresh={onCodexRefresh} />
                : <ModelFavoritesProvider host={modelHost}>
                    <FavoriteModelSettings profileRevision={profileRevision} targetHost={modelHost} hostName={targetHostName} />
                  </ModelFavoritesProvider>}
            </Fragment>}
          </> : <>
          <h1>{t("settingsPage.general")}</h1>
          <section className="settings-section">
            <div className="settings-card"><label className="settings-row">
              <span><strong>{t("activity.channelSetting")}</strong><small>{t("activity.channelSettingHelp", {host: hostName})}</small></span>
              <select disabled={!activityFilterSupported} aria-label={t("activity.channelSetting")} value={activityChannelMode} onChange={event => onActivityChannelModeChange?.(event.target.value as ChannelActivityMode)}>
                <option value="pinned">{t("activity.channelPinned")}</option>
                <option value="all">{t("activity.channelAll")}</option>
                <option value="none">{t("activity.channelNone")}</option>
              </select>
            </label></div>
            {activityFilterSupported === false && <p className="settings-help">{t("activity.upgradeRequired")}</p>}
          </section>

          <section className="settings-section" aria-labelledby="language-settings-heading">
            <h2 id="language-settings-heading">{t("settings.language")}</h2>
            <div className="settings-card">
              <label className="settings-row">
                <span><strong>{t("settings.language")}</strong><small>{t("settings.languageHelp")}</small></span>
                <select aria-label={t("settings.language")} value={locale} onChange={event => changeLanguage(event.target.value === "zh-CN" ? "zh-CN" : "en")}>
                  <option value="en">{t("language.english")}</option>
                  <option value="zh-CN">{t("language.chinese")}</option>
                </select>
              </label>
            </div>
          </section>

          <section className="settings-section" aria-labelledby="conversation-settings-heading">
            <h2 id="conversation-settings-heading">{t("app.conversation")}</h2>
            <div className="settings-card">
              <label className="settings-row">
                <span><strong>{t("settingsPage.defaultSendMode")}</strong><small>{t("settingsPage.enterCtrlEnterUsesTheOtherMode")}</small></span>
                <select aria-label={t("settingsPage.defaultSendMode")} value={defaultSendMode} onChange={event => onDefaultSendModeChange?.(event.target.value as SendMode)}>
                  <option value="steering">{t("settingsPage.steering")}</option><option value="queue">{t("app.queueForNextTurn")}</option>
                </select>
              </label>
              <label className="settings-row">
                <span><strong>{t("settingsPage.translationLanguage")}</strong><small>{t("settingsPage.translateSelectedConversationTextIntoThisLanguage")}</small></span>
                <select aria-label={t("settingsPage.translationLanguage")} value={translationLanguage} onChange={event => onTranslationLanguageChange(event.target.value as TranslationLanguage)}>
                  <option value="zh-CN">{t("settingsPage.chinese")}</option><option value="en">{t("settingsPage.english")}</option>
                </select>
              </label>
              <TranslationProfileSettings value={translationProfile} onChange={onTranslationProfileChange} />
              <label className="settings-row">
                <span>
                  <strong>{t("settingsPage.thinkingDisplay")}</strong>
                  <small>{t("settingsPage.controlsGeminiAndCustomApiSessionsCodexReasoning")}</small>
                </span>
                <select
                  value={thinkingDisplay}
                  onChange={(event) => onThinkingDisplayChange(event.target.value as ThinkingDisplayMode)}
                >
                  <option value="expanded">{t("settingsPage.alwaysExpanded")}</option>
                  <option value="collapsed">{t("settingsPage.alwaysCollapsed")}</option>
                  <option value="latest">{t("settingsPage.collapseOnNextThinking")}</option>
                </select>
              </label>
            </div>
          </section>

          <section className="settings-section" aria-labelledby="sync-settings-heading">
            <h2 id="sync-settings-heading">{t("searchPalette.sessions")}</h2>
            <div className="settings-card">
              <div className="settings-row">
                <span><strong>{t("settingsPage.syncSessions")}</strong><small>{t("settings.syncHelp", { host: hostName })}</small></span>
                <button type="button" className="settings-secondary-button" onClick={onSync} disabled={syncing}>
                  <RefreshCw size={15} />{syncing ? t("settingsPage.syncing") : t("settingsPage.sync")}
                </button>
              </div>
            </div>
            {syncStatus && <p role="status">{syncStatus}</p>}
            {syncError && <p role="alert">{syncError}</p>}
          </section>


          <section className="settings-section" aria-labelledby="connection-settings-heading">
            <h2 id="connection-settings-heading">{t("settingsPage.connections")}</h2>
            <div className="settings-card">
              <div className="settings-row">
                <span>
                  <strong>{t("hostShell.hosts")}</strong>
                  <small>{t("settingsPage.manageLocalAndRemoteZotigoDaemonConnections")}</small>
                </span>
                <button type="button" className="settings-secondary-button" onClick={onManageHosts}>
                  <Server size={15} />
                  {t("settingsPage.manage")}</button>
              </div>
            </div>
          </section>
          <DiagnosticSettings />
          </>}
        </div>
      </section>
    </main>
  );
}
