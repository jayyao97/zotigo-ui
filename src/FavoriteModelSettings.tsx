import { profileLabel } from "../shared/modelSettings";
import { stateLabel } from "../shared/i18n/display";
import { useLocale } from "./i18n";
import { t } from "../shared/i18n/index";
import { useEffect, useState } from "react";
import { useClient } from "./ClientContext";
import { favoriteKey, useSavedModelFavorites, type ModelFavorite } from "./modelFavorites";
import { compatibleReasoningEffort } from "./conversation/ConversationComposer";
import type { AgentCatalogEntry, AgentKind, RuntimeProfile } from "../shared/zotigod";

export function FavoriteModelSettings({ hostName, targetHost, profileRevision, onCodexRefresh }: { hostName: string; targetHost?: string; profileRevision?: number; onCodexRefresh?: (catalog: AgentCatalogEntry) => void }) {
  useLocale();
  const { api } = useClient();
  const favorites = useSavedModelFavorites();
  const [agents, setAgents] = useState<AgentCatalogEntry[]>([]);
  const [profiles, setProfiles] = useState<RuntimeProfile[]>([]);
  const [agent, setAgent] = useState<AgentKind>("codex");
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const [profile, setProfile] = useState("");
  const [catalogLoading, setLoading] = useState(true);
  const [profilesLoading, setProfilesLoading] = useState(true);
  const [profileError, setProfileError] = useState("");
  const loading = catalogLoading || profilesLoading;
  const [error, setError] = useState("");
  const [codexWarning, setCodexWarning] = useState("");
  const [retry, setRetry] = useState(0);
  const [refreshed, setRefreshed] = useState(false);
  useEffect(() => {
    let active = true;
    setProfilesLoading(true); setProfileError("");
    void (async () => {
      const state = targetHost ? undefined : await api.getDesktopState();
      const workspace = state?.workspaces.find(item => item.id === state.selectedWorkspaceId);
      const config = await api.getProfiles(workspace?.root_path, workspace ? undefined : "global", targetHost);
      if (!active) return;
      setProfiles(config.profiles);
      setProfile(current => config.profiles.some(item => item.name === current) ? current
        : config.profiles.find(item => item.name === config.default_profile)?.name ?? config.profiles[0]?.name ?? "");
    })().catch((cause: unknown) => { if (active) setProfileError(cause instanceof Error ? cause.message : t("favoriteModelSettings.couldNotLoadModels")); })
      .finally(() => { if (active) setProfilesLoading(false); });
    return () => { active = false; };
  }, [api, retry, targetHost, profileRevision]);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(""); setCodexWarning(""); setRefreshed(false);
    void (async () => {
      const catalog = await api.getAgents(targetHost);
      const installedCodex = catalog.agents.find((item) => item.id === "codex") ?? catalog.unavailable_agents?.find((item) => item.id === "codex");
      let availableAgents = catalog.agents.filter((item) => item.availability !== "unavailable");
      let codexError = installedCodex?.availability === "unavailable" ? installedCodex.reason || t("favoriteModelSettings.codexUnavailable") : "";
      if (installedCodex && installedCodex.availability !== "unavailable" && (retry > 0 || !installedCodex.models?.length)) {
        try {
          const prepared = await api.prepareCodex(targetHost);
          availableAgents = availableAgents.map((item) => item.id === "codex" ? prepared : item);
        } catch (cause) {
          codexError = cause instanceof Error ? cause.message : t("favoriteModelSettings.codexUnavailable");
          availableAgents = availableAgents.filter((item) => item.id !== "codex");
        }
      }
      if (!active) return;
      setAgents(availableAgents);
      setCodexWarning(codexError ? `${t("favoriteModelSettings.codexUnavailable")}: ${codexError}` : "");
      const codex = availableAgents.find((item) => item.id === "codex");
      if (retry > 0 && codex) { onCodexRefresh?.(codex); setRefreshed(true); }
      setAgent((current) => retry > 0 && availableAgents.some((item) => item.id === current) ? current : availableAgents.some((item) => item.id === "codex") ? "codex" : "zotigo");
      const models = availableAgents.find((item) => item.id === "codex")?.models ?? [];
      const first = (retry > 0 ? models.find((item) => item.id === model) : undefined) ?? models.find((item) => item.is_default) ?? models[0];
      setModel(first?.id ?? "");
      setEffort(compatibleReasoningEffort(first?.supported_reasoning_efforts ?? [], retry > 0 ? effort : "medium"));
    })().catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : t("favoriteModelSettings.couldNotLoadModels")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [api, retry, onCodexRefresh, targetHost]);
  const models = agents.find((item) => item.id === "codex")?.models ?? [];
  const selectedModel = models.find((item) => item.id === model);
  const favorite: ModelFavorite = agent === "codex" ? { agent, model, reasoningEffort: effort } : { agent, profile };
  const exists = favorites.items.some((item) => favoriteKey(item) === favoriteKey(favorite));
  const valid = agent === "codex" ? Boolean(selectedModel && selectedModel.supported_reasoning_efforts.includes(effort)) : profiles.some((item) => item.name === profile);
  function label(item: ModelFavorite) {
    return item.agent === "codex" ? `${models.find((model) => model.id === item.model)?.display_name ?? item.model} · ${stateLabel(item.reasoningEffort)}` : profileLabel(item.profile, profiles);
  }
  return <section className="settings-section" aria-labelledby="favorite-models-heading">
    <h2 id="favorite-models-heading">{t("favoriteModelSettings.favoriteModels")}</h2>
    <p className="settings-favorites-description">{t("favorites.savedFor", { host: hostName })}</p>
    <div className="settings-card">
      <div className="settings-row">
        <span><strong>{t("favoriteModelSettings.codexModels")}</strong><small>{t("favorites.refreshHelp", { host: hostName })}</small></span>
        <button type="button" className="settings-secondary-button" disabled={loading || (!codexWarning && !agents.some((item) => item.id === "codex"))} onClick={() => setRetry((value) => value + 1)}>{t("favoriteModelSettings.refreshModels")}</button>
      </div>
      {codexWarning && <div className="settings-row" role="alert">{codexWarning}</div>}
      {refreshed && <div className="settings-row" role="status"><span><small>{t("favorites.refreshed", { count: models.length })}{agents.find((item) => item.id === "codex")?.version ? t("favoriteModelSettings.runtime", { p0: agents.find((item) => item.id === "codex")!.version ?? "" }) : ""}</small></span></div>}
      {favorites.error && <div className="settings-row" role="alert">{favorites.error}
        <button type="button" className="settings-secondary-button" onClick={() => void favorites.refresh()}>{t("app.retry2")}</button>
      </div>}
      {!favorites.error && favorites.items.length === 0 && <div className="settings-row"><span><small>
        {favorites.ready ? t("favoriteModelSettings.noFavoriteModelsYet") : t("favorites.loading")}
      </small></span></div>}
      {favorites.items.map((item) => <div className="settings-row" key={favoriteKey(item)}>
        <span><strong>{label(item)}</strong><small>{item.agent === "codex" ? t("app.codex") : t("app.zotigo")}</small></span>
        <button type="button" className="settings-secondary-button" aria-label={t("favoriteModelSettings.removeFavorite", { p0: label(item) })} disabled={!favorites.ready} onClick={() => void favorites.toggle(item)}>{t("favoriteModelSettings.remove")}</button>
      </div>)}
      <form className="settings-favorite-form" onSubmit={(event) => { event.preventDefault(); if (favorites.ready && valid && !exists && !loading && !error && !profileError) favorites.toggle(favorite); }}>
        <h3>{t("favoriteModelSettings.addFavorite")}</h3>
        {loading ? <p role="status">{t("favoriteModelSettings.loadingModels")}</p> : (error || profileError) ? <p role="alert">{error || profileError} <button type="button" onClick={() => setRetry((value) => value + 1)}>{t("app.retry2")}</button></p> : <>
          <div className="settings-favorite-fields">
            <label>{t("favoriteModelSettings.runtime2")}<select value={agent} onChange={(event) => setAgent(event.target.value as AgentKind)}>{agents.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
            {agent === "codex" ? <>
              <label>{t("app.model")}<select value={model} onChange={(event) => { setModel(event.target.value); setEffort(compatibleReasoningEffort(models.find((item) => item.id === event.target.value)?.supported_reasoning_efforts ?? [], effort)); }}>{models.map((item) => <option key={item.id} value={item.id}>{item.display_name}</option>)}</select></label>
              <label>{t("app.thinking")}<select value={effort} onChange={(event) => setEffort(event.target.value)}>{selectedModel?.supported_reasoning_efforts.map((value) => <option key={value} value={value}>{stateLabel(value)}</option>)}</select></label>
            </> : <label>{t("app.profile")}<select value={profile} onChange={(event) => setProfile(event.target.value)}>{profiles.map((item) => <option key={item.name} value={item.name}>{profileLabel(item.name, profiles)}</option>)}</select></label>}
          </div>
          <button type="submit" className="settings-secondary-button" disabled={!favorites.ready || !valid || exists}>{exists ? t("favoriteModelSettings.alreadyAdded") : t("favoriteModelSettings.addFavorite")}</button>
        </>}
      </form>
    </div>
  </section>;
}
