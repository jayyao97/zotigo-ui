import { profileLabel } from "@zotigo/shared/modelSettings";
import { useEffect, useState } from "react";
import type { ChannelRuntime } from "@zotigo/shared/channels";
import { t } from "@zotigo/shared/i18n/index";
import type { AgentCatalogResponse, ProfilesResponse } from "@zotigo/shared/zotigod";
import { BottomSheet, ChoiceRow } from "../components/BottomSheet";
import { RuntimePicker } from "../components/RuntimePicker";
import { Loading, Notice, errorText } from "../components/ui";
import { useDaemon } from "../platform/context";

export type RuntimeTarget = {
  connectionId: string;
  groupId?: string;
  alias?: string;
  workspaceId?: string;
  effective?: ChannelRuntime | null;
  inherited: boolean;
  title: string;
};

export function runtimeLabel(runtime?: ChannelRuntime | null, catalog?: ProfilesResponse) {
  if (runtime?.agent === "codex") return ["Codex", runtime.model, runtime.reasoning_effort].filter(Boolean).join(" · ");
  return "Zotigo · " + (profileLabel(runtime?.profile_name ?? "", catalog?.profiles, t("channelsPage.workspaceDefault2")) || t("channelsPage.workspaceDefault2"));
}

export function ChannelRuntimeSheet({ target, busy, error, onClose, onSave }: {
  target: RuntimeTarget;
  busy: boolean;
  error: string;
  onClose(): void;
  onSave(runtime?: ChannelRuntime): void;
}) {
  const client = useDaemon();
  const [catalog, setCatalog] = useState<AgentCatalogResponse>();
  const [profiles, setProfiles] = useState<ProfilesResponse>();
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    let active = true;
    const workspaceProfiles = target.workspaceId
      ? client.workspace(target.workspaceId).then(ws => client.profiles(ws.root_path))
      : client.profiles(undefined, "global");
    void Promise.all([client.modelCatalog(), workspaceProfiles]).then(([agents, values]) => {
      if (active) { setCatalog(agents); setProfiles(values); }
    }).catch(e => { if (active) setLoadError(errorText(e)); });
    return () => { active = false; };
  }, [client, target.workspaceId]);
  const current = target.effective;
  return (
    <BottomSheet visible title={target.title} onClose={onClose} disabled={busy} scroll={false}>
      <Notice text={error || loadError} error />
      <ChoiceRow title={target.groupId || target.alias ? t("channelsPage.inheritRuntime") : t("channelsPage.workspaceDefault2")}
        selected={target.inherited} disabled={busy} onPress={() => onSave()} />
      {(target.groupId || target.alias) && <ChoiceRow title={runtimeLabel()} selected={!target.inherited && current?.agent === "zotigo" && !current.profile_name}
        disabled={busy} onPress={() => onSave({agent: "zotigo"})} />}
      {!catalog && !loadError && <Loading />}
      {catalog && <RuntimePicker agents={catalog.agents} unavailableAgents={catalog.unavailable_agents}
        profiles={profiles} disabled={busy} confirmLabel={t("app.save")}
        value={current?.agent === "codex"
          ? { agent: "codex", model: current.model || "", reasoningEffort: current.reasoning_effort || "" }
          : { agent: "zotigo", profile: current?.profile_name || "" }}
        onConfirm={picked => onSave(picked.agent === "codex"
          ? { agent: "codex", model: picked.model, reasoning_effort: picked.reasoningEffort }
          : { agent: "zotigo", profile_name: picked.profile })} />}
    </BottomSheet>
  );
}
