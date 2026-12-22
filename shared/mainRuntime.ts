import { profileLabel } from "./modelSettings";
import type { ModelFavorite } from "./modelFavorites";
import { mainSessionId } from "./runtimeSwitches";
import type { MainRuntime, MainSettings, MainSettingsChange, MainCodex } from "./mainAgent";
import type { AgentCatalogEntry, AgentModel, RuntimeProfile, ZotigoSession } from "./zotigod";
import { t } from "./i18n/index";

export function canSwitchSession(session: ZotigoSession | null | undefined) {
  return !!session && session.id !== mainSessionId && !session.runtime_switching && !session.channel_tools_version &&
    !!session.session_tools_version && !session.working;
}

export function mainInboxControl(settings: MainSettings) {
  if (!settings.inbox_supported || settings.context_enabled === undefined) return undefined;
  // A missing main session can block opt-in, never opt-out.
  const needsOpen = settings.enabled && !settings.current_runtime && !settings.inbox_enabled;
  return {
    disabled: !settings.inbox_enabled && (!settings.enabled || !settings.context_enabled || needsOpen),
    help: (needsOpen ? t("main.inboxFirstOpen") + " " : "") + t("main.inboxHelp"),
  };
}

export function runtimeTarget(choice: ModelFavorite, profiles: RuntimeProfile[] = []): { target: MainRuntime; label: string } {
  const target: MainRuntime = choice.agent === "codex"
    ? { agent: "codex", model: choice.model, reasoning_effort: choice.reasoningEffort }
    : choice;
  return { target, label: target.agent === "codex" ? codexLabel(target) : "Zotigo · " + profileLabel(target.profile, profiles) };
}

// Before first use there is no session to switch. An empty profile follows
// the host default even if that default changes before the first conversation.
export function initialMainPicker(settings: MainSettings, models: AgentModel[]) {
  const codex = settings.initial_codex;
  const value: ModelFavorite = codex
    ? { agent: "codex", model: codex.model, reasoningEffort: codex.reasoning_effort }
    : { agent: "zotigo", profile: settings.initial_profile };
  const agents: Pick<AgentCatalogEntry, "id" | "label" | "models">[] = [{ id: "zotigo", label: t("app.zotigo") }];
  const available = settings.runtime_selection ? models.filter(model => model.supported_reasoning_efforts?.length) : [];
  if (available.length) agents.push({ id: "codex", label: t("app.codex"), models: available });
  return { agents, value, models: available };
}

export function initialMainChange(choice: ModelFavorite): MainSettingsChange {
  return choice.agent === "codex"
    ? { initial_codex: { model: choice.model, reasoning_effort: choice.reasoningEffort } }
    : { initial_profile: choice.profile };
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
      const label = p.name ? `${profileLabel(p.name, profiles)} · ${p.model}` : fallback;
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
  const label = current ? current.agent === "codex" ? codexLabel(current) : "Zotigo · " + profileLabel(current.profile, profiles)
    : isMain && settings.current_profile ? profileLabel(settings.current_profile, profiles)
    : codex ? codexLabel(codex) : profileLabel(profile, profiles, fallback) || fallback;
  return { options, label, switching: !!current };
}
