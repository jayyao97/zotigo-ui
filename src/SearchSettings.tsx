import { useId, useState } from "react";
import { searchProviders, shownSearchKeys, type SearchSettings as Settings, type SearchSettingsChange } from "../shared/modelSettings";
import { t } from "../shared/i18n";

type Draft = SearchSettingsChange["web_search"];
export function SearchSettings({ settings, busy, onSave }: { settings: Settings; busy: boolean; onSave: (change: Draft) => Promise<Settings | undefined> }) {
  const [draft, setDraft] = useState<Draft>({ provider: settings.provider });
  const heading = useId();
  const changed = draft.provider !== settings.provider || draft.deepseek_key !== undefined || draft.tavily_key !== undefined;

  return <section className="settings-section model-search-settings" aria-labelledby={heading}>
    <h2 id={heading}>{t("models.search")}</h2>
    <p className="model-search-description">{t("models.searchHelp")}</p>
    <form className="settings-card" onSubmit={async event => {
      event.preventDefault();
      // Enter in the key field submits the form even while Save is hidden.
      if (!changed || busy) return;
      const saved = await onSave(draft);
      if (saved) setDraft({ provider: saved.provider });
    }}>
      <fieldset className="model-search-fields" disabled={busy}>
        <label className="settings-row">
          <span><strong>{t("models.searchProvider")}</strong><small>{t("models.searchProviderHelp")}</small></span>
          <select aria-label={t("models.searchProvider")} value={draft.provider} onChange={event => setDraft({ ...draft, provider: event.target.value })}>
            <option value="">{t("models.searchDefault")}</option>
            {searchProviders.map(id => <option key={id} value={id}>{t(`models.${id}`)}</option>)}
          </select>
        </label>
        {shownSearchKeys(draft).map(provider => {
          const field = `${provider}_key` as const;
          const name = t(`models.${provider}`);
          const keyLabel = t("models.searchKey", { provider: name });
          const hasKey = settings[`has_${provider}_key`];
          const clear = draft[field] === "";
          const status = clear ? t("models.searchKeyClearing") : draft[field] ? t("models.searchKeyPending")
            : hasKey ? t("models.searchKeySaved") : t("models.searchKeyMissing", { variable: `${provider.toUpperCase()}_API_KEY` });
          return <div className="settings-row" key={provider}>
            <span><strong>{keyLabel}</strong><small aria-live="polite">{status}</small></span>
            <div className="model-search-key">
              <input type="password" autoComplete="new-password" aria-label={keyLabel} disabled={clear} value={draft[field] ?? ""}
                placeholder={t(clear ? "models.searchKeyWillClear" : hasKey ? "models.searchKeyReplace" : "models.searchKeyEnter")}
                onChange={event => setDraft({ ...draft, [field]: event.target.value || undefined })} />
              {hasKey && <button type="button" className="settings-secondary-button" aria-pressed={clear}
                aria-label={t(clear ? "models.searchKeyKeepLabel" : "models.clearSearchKey", { provider: name })}
                onClick={() => setDraft({ ...draft, [field]: clear ? undefined : "" })}>{t(clear ? "models.searchKeyKeep" : "models.searchKeyClear")}</button>}
            </div>
          </div>;
        })}
        {changed && <div className="settings-row model-search-footer">
          <small>{t("models.unsaved")}</small>
          <div className="model-settings-actions">
            <button type="button" className="settings-secondary-button" onClick={() => setDraft({ provider: settings.provider })}>{t("models.cancel")}</button>
            <button type="submit" className="settings-secondary-button">{t("models.save")}</button>
          </div>
        </div>}
      </fieldset>
    </form>
  </section>;
}
