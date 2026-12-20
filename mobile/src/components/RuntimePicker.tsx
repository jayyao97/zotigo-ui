import Check from "lucide-react-native/icons/check";
import X from "lucide-react-native/icons/x";
import { stateLabel } from "@zotigo/shared/i18n/display";
import { t } from "@zotigo/shared/i18n/index";
import { useLocale } from "../platform/i18n";
import { useEffect, useState } from "react";
import {
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import type { AgentCatalogEntry, AgentKind, ProfilesResponse } from "@zotigo/shared/zotigod";
import { favoriteKey, type ModelFavorite } from "@zotigo/shared/modelFavorites";
import { compatibleReasoningEffort } from "@zotigo/shared/modelSelection";
import {
  availableModelChoice,
  defaultModelChoice,
  type PickerAgent,
} from "../core/modelPicker";
import { useDaemon } from "../platform/context";
import { useModelFavorites } from "../platform/preferences";
import { ChoiceRow } from "./BottomSheet";
import { Action, colors, IconButton, ListGroup, Loading, Notice, space, styles, type } from "./ui";

// Keep both steps in the same native Modal. Dismissing one presentation
// while opening another can leave the confirmation unreachable on iOS.
export function runtimeSwitchStep({
  current, label, followers, inbox, disabled, onConfirm, onBack,
}: {
  current: string;
  label: string;
  followers?: boolean;
  inbox?: boolean;
  disabled: boolean;
  onConfirm: () => void;
  onBack: () => void;
}) {
  return {
    title: t("main.switchRuntime"),
    backLabel: t("mobile.backToModels"),
    onBack,
    action: <Action primary="toolbar" label={t("main.switchAction")} disabled={disabled} onPress={onConfirm} />,
    content: <>
      <ListGroup>
        <RuntimeRow title={t("mobile.runtimeCurrent")} value={current} />
        <RuntimeRow title={t("mobile.runtimeTarget")} value={label} target />
      </ListGroup>
      <Text style={[styles.muted, { paddingHorizontal: space.xs }]}>
        {t("mobile.runtimeSummary")}{followers ? " " + t("mobile.runtimeFollowers") : ""}
        {inbox ? " " + t("main.inboxSwitch") : ""}
      </Text>
    </>,
  };
}

function RuntimeRow({ title, value, target }: { title: string; value: string; target?: boolean }) {
  const { fontScale, width } = useWindowDimensions();
  const stacked = width < 360 || fontScale > 1.15;
  return (
    <View accessible style={{
      flexDirection: stacked ? "column" : "row", alignItems: stacked ? "stretch" : "center",
      gap: stacked ? space.xs : space.md, paddingHorizontal: space.lg, paddingVertical: space.md,
    }}>
      <Text style={[styles.muted, type.callout]}>{title}</Text>
      <Text style={[styles.text, !stacked && { flex: 1, textAlign: "right" }, target && { fontWeight: "600" }]}>
        {value}
      </Text>
    </View>
  );
}

export function RuntimeSwitchError({ label, error, onDismiss }: {
  label: string;
  error: string;
  onDismiss: () => void;
}) {
  useLocale();
  return (
    <ListGroup>
      <View style={{
        flexDirection: "row", alignItems: "flex-start", paddingLeft: space.lg,
        paddingRight: space.xs, paddingVertical: space.xs, gap: space.sm,
      }}>
        <View style={{ flex: 1 }}>
          <Notice error text={t("runtime.switchFailed", { model: label, error })} />
        </View>
        <IconButton icon={X} color={colors.muted} label={t("app.dismiss")} onPress={onDismiss} />
      </View>
    </ListGroup>
  );
}

export function RuntimePicker({
  agents,
  unavailableAgents = [],
  profiles,
  value,
  fixedAgent,
  disabled,
  onConfirm,
  confirmLabel,
  defaultProfileLabel,
  confirmSwitch = false,
  addingFavorite = false,
  profilesLoading = false,
  onConfigureModels,
}: {
  agents: PickerAgent[];
  unavailableAgents?: AgentCatalogEntry[];
  profilesLoading?: boolean;
  onConfigureModels?: () => void;
  profiles?: ProfilesResponse;
  value: ModelFavorite;
  fixedAgent?: AgentKind;
  disabled: boolean;
  onConfirm: (value: ModelFavorite) => void;
  confirmLabel?: string;
  defaultProfileLabel?: string;
  confirmSwitch?: boolean;
  addingFavorite?: boolean;
}) {
  useLocale();
  const client = useDaemon();
  const favorites = useModelFavorites(client);
  const [chosenTab, setChosenTab] = useState<"favorites" | AgentKind>();
  const [picked, setPicked] = useState(value);
  const { height, fontScale } = useWindowDimensions();
  const models = agents.find((a) => a.id === "codex")?.models ?? [];
  const model = models.find(
    (m) => picked.agent === "codex" && m.id === picked.model,
  );
  const valid = (choice: ModelFavorite) =>
    (choice.agent === "zotigo" && !choice.profile && !!defaultProfileLabel) ||
    availableModelChoice(choice, agents, profiles, fixedAgent);
  useEffect(() => {
    // Data can arrive after opening the sheet. Only initialize an empty selection.
    if (
      (picked.agent === "codex" && !picked.model) ||
      (picked.agent === "zotigo" && !picked.profile && !defaultProfileLabel)
    ) {
      const next = defaultModelChoice(picked.agent, agents, profiles);
      if (availableModelChoice(next, agents, profiles, fixedAgent))
        setPicked(next);
    }
  }, [agents, profiles, picked, fixedAgent, defaultProfileLabel]);
  const saved = favorites.items.filter(valid);
  // Only default to compatible favorites until the user makes a choice.
  const initialTab = defaultProfileLabel && !agents.some(a => a.id === value.agent) ? "zotigo" : value.agent;
  const tab = chosenTab ?? (!addingFavorite && saved.length ? "favorites" : initialTab);
  const alreadyAdded = addingFavorite && saved.some(item => favoriteKey(item) === favoriteKey(picked));
  const nextStep = confirmSwitch && picked.agent !== value.agent;
  const canConfirm = !disabled && valid(picked) && !alreadyAdded;
  function pick(choice: ModelFavorite) {
    setChosenTab(tab);
    setPicked(choice);
  }
  function selectTab(next: typeof tab) {
    setChosenTab(next);
    if (next === "favorites" || next === picked.agent) return;
    setPicked(next === "zotigo" && defaultProfileLabel ? { agent: next, profile: "" } : defaultModelChoice(next, agents, profiles));
  }
  const tabs = [
    ...(addingFavorite ? [] : ["favorites" as const]),
    ...agents
      .filter((a) => !fixedAgent || a.id === fixedAgent)
      .map((a) => a.id),
  ];
  return (
    <View style={{ height: Math.min(420, height * 0.55), flexShrink: 1, gap: 10 }}>
      <View
        accessibilityRole="tablist"
        style={{
          flexDirection: "row",
          backgroundColor: colors.background,
          padding: 3,
          borderRadius: 12,
        }}
      >
        {tabs.map((tabValue) => (
          <Pressable
            key={tabValue}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === tabValue }}
            aria-selected={tab === tabValue}
            disabled={disabled}
            onPress={() => selectTab(tabValue)}
            style={{
              flex: 1,
              minHeight: 44,
              justifyContent: "center",
              alignItems: "center",
              borderRadius: 10,
              backgroundColor: tab === tabValue ? colors.selected : "transparent",
            }}
          >
            <Text style={[styles.text, { textAlign: "center" }]}>
              {tabValue === "favorites"
                ? t("conversationComposer.favorites")
                : agents.find((a) => a.id === tabValue)?.label}
            </Text>
          </Pressable>
        ))}
      </View>
      <ScrollView
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 4 }}
      >
        <Notice text={favorites.error} error />
        {unavailableAgents.map(agent => <Notice key={agent.id} text={`${agent.label}: ${agent.reason ?? t("favoriteModelSettings.codexUnavailable")}`} error />)}
        {tab === "favorites" && (
          <>
            {!favorites.error && !saved.length && (
              favorites.ready && !profilesLoading ? <Notice text={t("mobile.noAvailableFavorites")} /> : <Loading />
            )}
            {saved.map((f) => (
              <ChoiceRow
                key={favoriteKey(f)}
                title={f.agent === "codex" ? f.model : f.profile}
                subtitle={
                  f.agent === "codex"
                    ? `Codex · ${f.reasoningEffort}`
                    : `Zotigo · ${profiles?.profiles.find((p) => p.name === f.profile)?.model}`
                }
                selected={favoriteKey(f) === favoriteKey(picked)}
                disabled={disabled}
                onPress={() => pick(f)}
              />
            ))}
          </>
        )}
        {tab === "codex" && (
          <>
            {!models.length && <Notice text={t("mobile.noModelsAvailable")} />}
            {models.map((m) => (
              <ChoiceRow
                key={m.id}
                title={m.display_name}
                selected={picked.agent === "codex" && picked.model === m.id}
                disabled={disabled}
                onPress={() =>
                  pick({
                    agent: "codex",
                    model: m.id,
                    reasoningEffort: compatibleReasoningEffort(
                      m.supported_reasoning_efforts,
                      picked.agent === "codex"
                        ? picked.reasoningEffort
                        : "medium",
                    ),
                  })
                }
              />
            ))}
          </>
        )}
        {tab === "zotigo" && (
          <>
            {onConfigureModels && <Action secondary label={t("models.title")} onPress={onConfigureModels} />}
            {defaultProfileLabel && <ChoiceRow title={defaultProfileLabel} subtitle={profiles?.default_profile}
              selected={picked.agent === "zotigo" && !picked.profile} disabled={disabled}
              onPress={() => pick({ agent: "zotigo", profile: "" })} />}
            {profilesLoading && <Loading />}
            {profiles?.profiles.length === 0 && (
              <Notice text={t("mobile.noProfilesConfigured")} />
            )}
            {profiles?.profiles.map((p) => (
              <ChoiceRow
                key={p.name}
                title={p.name}
                subtitle={[
                  p.model,
                  p.thinking_level &&
                    (p.thinking_level === "disabled"
                      ? t("mobile.thinkingOff")
                      : stateLabel(p.thinking_level)),
                  p.name === profiles.default_profile && t("mobile.default"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                selected={
                  picked.agent === "zotigo" && picked.profile === p.name
                }
                disabled={disabled}
                onPress={() => pick({ agent: "zotigo", profile: p.name })}
              />
            ))}
          </>
        )}
      {tab === "codex" &&
        picked.agent === "codex" &&
        !!model?.supported_reasoning_efforts.length && (
          <View style={{ gap: 4 }}>
            <Text style={styles.muted}>{t("mobile.reasoningEffort")}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
              {model.supported_reasoning_efforts.map((e) => (
                <Pressable
                  key={stateLabel(e)}
                  accessibilityRole="radio"
                  aria-checked={picked.reasoningEffort === e}
                  accessibilityState={{
                    checked: picked.reasoningEffort === e,
                    disabled,
                  }}
                  disabled={disabled}
                  onPress={() => pick({ ...picked, reasoningEffort: e })}
                  style={{
                    minHeight: 44,
                    minWidth: 44,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: space.xs,
                    paddingHorizontal: 12,
                    justifyContent: "center",
                    borderRadius: 10,
                    backgroundColor:
                      picked.reasoningEffort === e
                        ? colors.selected
                        : colors.background,
                  }}
                >
                  {picked.reasoningEffort === e && <Check size={16} color={colors.accent} />}
                  <Text
                    style={{
                      color:
                        picked.reasoningEffort === e
                          ? colors.accent
                          : colors.text,
                    }}
                  >
                    {stateLabel(e)}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
      </ScrollView>
      <Pressable
        accessibilityRole="button"
        disabled={!canConfirm}
        accessibilityState={{ disabled: !canConfirm }}
        onPress={() => onConfirm(picked)}
        style={{
          minHeight: 44,
          alignItems: "center",
          justifyContent: "center",
          padding: 10,
          borderRadius: 14,
          backgroundColor: colors.text,
          opacity: !canConfirm ? 0.4 : 1,
        }}
      >
        <Text
          numberOfLines={fontScale > 1.2 ? 3 : 2}
          style={{ color: colors.background, textAlign: "center", fontWeight: "600" }}
        >
          {alreadyAdded ? t("favoriteModelSettings.alreadyAdded") : confirmLabel ??
            (nextStep
              ? t("mobile.continueWithModel", { model: picked.agent === "codex" ? picked.model : picked.profile })
              : t("mobile.useValue", { p0: picked.agent === "codex" ? picked.model : picked.profile || defaultProfileLabel || "" }))}
        </Text>
      </Pressable>
    </View>
  );
}
