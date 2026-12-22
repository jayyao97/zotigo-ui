import { profileLabel } from "../shared/modelSettings";
import { useLocale } from "./i18n";
import { t } from "../shared/i18n/index";
import { useEffect, useState } from "react";
import { useClient } from "./ClientContext";
import type { RuntimeProfile } from "../shared/zotigod";

export function TranslationProfileSettings({ value, onChange }: { value: string; onChange: (profile: string) => void }) {
  useLocale();
  const { api } = useClient();
  const [profiles, setProfiles] = useState<RuntimeProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(""); setProfiles([]);
    void api.getProfiles(undefined, "global").then(result => { if (active) setProfiles(result.profiles); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : t("translationProfileSettings.couldNotLoadProfiles")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [api, retry]);
  return <>
    <label className="settings-row">
      <span><strong>{t("translationProfileSettings.translationProfile")}</strong><small>{t("translationProfileSettings.useACustomApiProfileForTranslationA")}</small></span>
      <select aria-label={t("translationProfileSettings.translationProfile")} value={value} disabled={loading || !!error} onChange={event => onChange(event.target.value)}>
        <option value="">{t("translationProfileSettings.useSessionProfile")}</option>
        {value && !profiles.some(profile => profile.name === value) && <option value={value}>{value}{!loading && !error ? t("translationProfileSettings.unavailable") : ""}</option>}
        {profiles.map(profile => <option key={profile.name} value={profile.name}>{profileLabel(profile.name, profiles)} {"·"}{" "}{profile.model}</option>)}
      </select>
    </label>
    {loading && <p role="status">{t("translationProfileSettings.loadingTranslationProfiles")}</p>}
    {error && <p role="alert">{error} <button type="button" className="settings-secondary-button" onClick={() => setRetry(value => value + 1)}>{t("app.retry2")}</button></p>}
  </>;
}
