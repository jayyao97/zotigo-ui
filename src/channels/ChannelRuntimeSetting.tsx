import { profileLabel } from "../../shared/modelSettings";
import { useEffect, useState } from "react";
import { t } from "../../shared/i18n";
import { stateLabel } from "../../shared/i18n/display";
import type { ChannelRuntime } from "../../shared/channels";
import type { AgentCatalogEntry, ProfilesResponse, RuntimeProfile } from "../../shared/zotigod";
import { useClient } from "../ClientContext";
import type { ModelFavoritesControl } from "../modelFavorites";
import { compatibleReasoningEffort, RuntimeSettingsPicker } from "../conversation/ConversationComposer";

type RuntimeChoices = { favorites: Omit<ModelFavoritesControl, "select">; agents: AgentCatalogEntry[] };

export function runtimeLabel(runtime?: ChannelRuntime | null, profiles?: RuntimeProfile[]) {
  if (runtime?.agent === "codex") return ["Codex", runtime.model, stateLabel(runtime.reasoning_effort ?? "")].filter(Boolean).join(" · ");
  return `Zotigo · ${profileLabel(runtime?.profile_name ?? "", profiles, t("channelsPage.workspaceDefault2")) || t("channelsPage.workspaceDefault2")}`;
}

export function ChannelRuntimePicker({ runtime, onChange, profiles, defaultProfile, profilesLoading, favorites, agents, disabled, allowDefaultProfile = true }: RuntimeChoices & {
  runtime: ChannelRuntime; onChange: (runtime: ChannelRuntime) => void;
  profiles: RuntimeProfile[]; defaultProfile?: string; profilesLoading?: boolean; disabled: boolean;
  /** False when an empty profile cannot be saved, so Zotigo always names a profile. */
  allowDefaultProfile?: boolean;
}) {
  const codexModels = agents.find((agent) => agent.id === "codex")?.models ?? [];
  const selectModel = (id: string) => {
    const model = codexModels.find((value) => value.id === id);
    onChange({ agent: "codex", model: id, reasoning_effort: compatibleReasoningEffort(model?.supported_reasoning_efforts ?? [], runtime.reasoning_effort ?? "") });
  };
  return <RuntimeSettingsPicker
    agents={agents}
    favorites={{ ...favorites, select: (item) => onChange(item.agent === "codex"
      ? { agent: "codex", model: item.model, reasoning_effort: item.reasoningEffort }
      : { agent: "zotigo", profile_name: item.profile }) }}
    selectedAgent={runtime.agent}
    onSelectAgent={(agent) => {
      if (agent === runtime.agent) return;
      if (agent === "codex") selectModel((codexModels.find((model) => model.is_default) ?? codexModels[0])?.id ?? "");
      // Without a default to fall back on, Zotigo needs a named profile; the
      // picker disables it until one can be chosen.
      else if (allowDefaultProfile) onChange({ agent });
      else {
        const profile_name = profiles.some((profile) => profile.name === defaultProfile) ? defaultProfile : profiles[0]?.name;
        if (profile_name) onChange({ agent, profile_name });
      }
    }}
    profiles={profiles} selectedProfile={runtime.profile_name ?? ""}
    onSelectProfile={(profile_name) => onChange({ agent: "zotigo", profile_name })}
    codexModels={codexModels} selectedCodexModel={runtime.model ?? ""} onSelectCodexModel={selectModel}
    selectedCodexReasoningEffort={runtime.reasoning_effort ?? ""}
    onSelectCodexReasoningEffort={(reasoning_effort) => onChange({ agent: "codex", model: runtime.model, reasoning_effort })}
    allowDefaultProfile={allowDefaultProfile} requireNamedProfile={!allowDefaultProfile} defaultProfileLabel={defaultProfile ? t("channels.workspaceDefault", { profile: profileLabel(defaultProfile, profiles) }) : t("channelsPage.workspaceDefault2")}
    profileDisabled={profilesLoading} codexSettingsDisabled={!codexModels.length} disabled={disabled}
  />;
}

/** Connection defaults use the host catalog; a workspace alias can also use its local profiles. */
export function ChannelDefaultRuntime({ label, inherited, value, onChange, workspaceRoot, surfaceActive = true, disabled, ...choices }: RuntimeChoices & {
  label: string; inherited?: ChannelRuntime; value?: ChannelRuntime;
  onChange: (runtime?: ChannelRuntime) => void; workspaceRoot?: string | null; surfaceActive?: boolean; disabled: boolean;
}) {
  const { api } = useClient();
  const [catalog, setCatalog] = useState<ProfilesResponse>();
  const configured = !!value;
  const needsCatalog = configured || !!inherited?.profile_name;
  useEffect(() => {
    let active = true;
    setCatalog(undefined);
    // An absent alias workspace cannot be resolved against the host catalog.
    if (surfaceActive && needsCatalog && workspaceRoot !== null) void Promise.resolve().then(() => workspaceRoot ? api.getProfiles(workspaceRoot) : api.getProfiles(undefined, "global"))
      .then((result) => { if (active) setCatalog(result); })
      .catch(() => { if (active) setCatalog({ profiles: [], default_profile: "" }); });
    return () => { active = false; };
  }, [api, surfaceActive, workspaceRoot, needsCatalog]);
  return <div className="channels-runtime-setting">
    <label>{label}<select disabled={disabled} value={configured ? "replace" : "inherit"}
      onChange={(event) => onChange(event.target.value === "replace" ? inherited ?? { agent: "zotigo" } : undefined)}>
      <option value="inherit">{t("channelsPage.inheritRuntime")} · {runtimeLabel(inherited, catalog?.profiles)}</option>
      <option value="replace">{t("channelsPage.overrideRuntime")}</option>
    </select></label>
    {value && <ChannelRuntimePicker {...choices} runtime={value} onChange={onChange}
      profiles={catalog?.profiles ?? []} profilesLoading={!catalog} disabled={disabled} />}
  </div>;
}
