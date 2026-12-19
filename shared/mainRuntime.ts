import type { ModelFavorite } from "./modelFavorites";
import { mainSessionId } from "./runtimeSwitches";
import type { MainRuntime, MainSettings, MainSettingsChange, MainCodex } from "./mainAgent";
import type { AgentModel, RuntimeProfile, ZotigoSession } from "./zotigod";
import { t } from "./i18n/index";

export function canSwitchSession(session: ZotigoSession | null | undefined) {
  return !!session && session.id !== mainSessionId && !session.runtime_switching && !session.channel_tools_version &&
    !!session.session_tools_version && !session.working;
}

export function runtimeTarget(choice: ModelFavorite): { target: MainRuntime; label: string } {
  const target: MainRuntime = choice.agent === "codex"
    ? { agent: "codex", model: choice.model, reasoning_effort: choice.reasoningEffort }
    : choice;
  return { target, label: target.agent === "codex" ? codexLabel(target) : "Zotigo · " + target.profile };
}

export type MainSlot = "initial" | "context" | "review";
export interface RuntimeOption {
  label: string;
  change: MainSettingsChange;
  selected: boolean;
}

function codexLabel(choice: MainCodex) {
  return `Codex · ${choice.model} · ${choice.reasoning_effort}`;
}

export function mainRuntimePicker(settings: MainSettings, slot: MainSlot, profiles: RuntimeProfile[], models: AgentModel[]) {
  const isMain = slot === "initial";
  const current = isMain ? settings.current_runtime : undefined;
  const profile = settings[`${slot}_profile`] || "";
  const codex = settings[`${slot}_codex`];
  const fallback = t(isMain ? "main.defaultProfile" : "main.followProfile");
  const options: RuntimeOption[] = [];
  if (current?.agent !== "zotigo") {
    for (const p of [{ name: "", model: "" }, ...profiles]) {
      const label = p.name ? `${p.name} · ${p.model}` : fallback;
      options.push({
        label: current ? "Zotigo · " + label : label,
        selected: !current && !codex && profile === p.name,
        change: current ? { switch_runtime: { agent: "zotigo", profile: p.name } } : { [`${slot}_profile`]: p.name },
      });
    }
  }
  if (settings.runtime_selection && current?.agent !== "codex") {
    for (const model of models) {
      for (const effort of model.supported_reasoning_efforts ?? []) {
        const choice = { model: model.id, reasoning_effort: effort };
        options.push({
          label: codexLabel(choice),
          selected: !current && codex?.model === model.id && codex.reasoning_effort === effort,
          change: current ? { switch_runtime: { agent: "codex", ...choice } } : { [`${slot}_codex`]: choice },
        });
      }
    }
  }
  const label = current ? current.agent === "codex" ? codexLabel(current) : "Zotigo · " + current.profile
    : (isMain && settings.current_profile) || (codex ? codexLabel(codex) : profile || fallback);
  return { options, label, switching: !!current };
}
