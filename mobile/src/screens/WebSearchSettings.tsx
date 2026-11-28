import { Fragment, useState } from "react";
import { Switch, View } from "react-native";
import { t } from "@zotigo/shared/i18n/index";
import { searchKeyProvider, searchProviders, shownSearchKeys, type SearchSettings, type SearchSettingsChange } from "@zotigo/shared/modelSettings";
import { Section, ListRow, TextField, Action, colors, radius, space } from "../components/ui";
import { BottomSheet, ChoiceRow } from "../components/BottomSheet";

type Draft = SearchSettingsChange["web_search"];

export function WebSearchSettings({ settings, busy, save }: { settings: SearchSettings; busy: boolean; save: (change: Draft) => Promise<SearchSettings | undefined> }) {
  const [draft, setDraft] = useState<Draft>({ provider: settings.provider });
  const [choosing, setChoosing] = useState(false);
  const changed = draft.provider !== settings.provider || draft.deepseek_key !== undefined || draft.tavily_key !== undefined;
  const label = (id: string) => id === "" ? t("models.searchDefault") : t(`models.${searchKeyProvider(id)}`);

  return <>
    <Section title={t("models.search")} footer={`${t("models.searchHelp")} ${t("models.searchProviderHelp")}`}>
      <View style={form}>
        <View style={inset}><ListRow title={t("models.searchProvider")} value={label(draft.provider)} onPress={() => setChoosing(true)} disabled={busy} /></View>
        {shownSearchKeys(draft).map(provider => {
          const field = `${provider}_key` as const;
          const name = t(`models.${provider}`);
          const hasKey = settings[`has_${provider}_key`];
          const clear = draft[field] === "";
          const clearLabel = t("models.clearSearchKey", { provider: name });
          const status = clear ? t("models.searchKeyClearing") : draft[field] ? t("models.searchKeyPending")
            : hasKey ? t("models.searchKeySaved") : t("models.searchKeyMissing", { variable: `${provider.toUpperCase()}_API_KEY` });
          return <Fragment key={provider}>
            <TextField label={t("models.searchKey", { provider: name })} help={status} secureTextEntry editable={!busy && !clear} value={draft[field] ?? ""}
              placeholder={t(clear ? "models.searchKeyWillClear" : hasKey ? "models.searchKeyReplace" : "models.searchKeyEnter")}
              onChangeText={value => setDraft({ ...draft, [field]: value || undefined })} />
            {hasKey && <View style={inset}><ListRow title={clearLabel} right={<Switch accessibilityLabel={clearLabel} disabled={busy} value={clear}
              onValueChange={checked => setDraft({ ...draft, [field]: checked ? "" : undefined })} />} /></View>}
          </Fragment>;
        })}
      </View>
    </Section>
    {changed && <View style={{ gap: space.sm }}>
      <Action primary block label={busy ? t("app.saving") : t("models.save")} disabled={busy} onPress={async () => {
        const saved = await save(draft);
        if (saved) setDraft({ provider: saved.provider });
      }} />
      <Action secondary label={t("models.cancel")} disabled={busy} onPress={() => setDraft({ provider: settings.provider })} />
    </View>}
    <BottomSheet visible={choosing} title={t("models.searchProvider")} onClose={() => setChoosing(false)}>
      {["", ...searchProviders].map(id => <ChoiceRow key={id} title={label(id)} selected={draft.provider === id}
        onPress={() => { setDraft({ ...draft, provider: id }); setChoosing(false); }} />)}
    </BottomSheet>
  </>;
}

// Matches the model profile form: fields on one card, picker rows flush with its edges.
const form = { backgroundColor: colors.surface, borderRadius: radius.lg, padding: space.lg, gap: space.lg };
const inset = { marginHorizontal: -space.lg };
