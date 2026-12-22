import { t } from "@zotigo/shared/i18n/index";
import type { MainRuntime, MainSettings } from "@zotigo/shared/mainAgent";
import {
  handoffExplanation, handoffOptions, handoffTarget, handoffTargetLabel, mainSessionId, runtimeFailureText,
  runtimeSwitches, stripHandoff, type HandoffPreview, type HandoffStrategy, type RuntimeSwitch,
} from "@zotigo/shared/runtimeSwitches";
import X from "lucide-react-native/icons/x";
import { useEffect, useState } from "react";
import { Text, View, useWindowDimensions } from "react-native";
import { useDaemon } from "../platform/context";
import { ChoiceRow } from "./BottomSheet";
import { Action, colors, IconButton, ListGroup, Notice, Section, space, styles, type } from "./ui";

export type Recovery = "retry" | "reselect";
export type PendingSwitch = { label: string; target: MainRuntime; recovery?: Recovery };
type PreviewState = {
  target: MainRuntime;
  preview?: HandoffPreview;
  settings?: MainSettings;
  failed?: boolean;
};

// Both entry points keep the model picker and consent in one native Modal.
// Recovering also needs a fresh read and confirmation: a previous attempt
// could already have incurred costs or the context could have changed.
export function useRuntimeSwitchStep({
  id, pending, current, disabled, onBack, onClose,
}: {
  id: string;
  pending?: PendingSwitch;
  current: string;
  disabled: boolean;
  onBack: () => void;
  onClose: () => void;
}) {
  const client = useDaemon();
  const [result, setResult] = useState<PreviewState>();
  const [revision, refresh] = useState(0);
  const [method, select] = useState<HandoffStrategy>("source");
  const main = id === mainSessionId;
  const target = pending?.target;
  const recovery = pending?.recovery;
  useEffect(() => {
    setResult(undefined);
    if (!target) return;
    let active = true;
    async function load(target: MainRuntime) {
      const settings = main ? await client.mainSettings() : undefined;
      const supported = settings ? settings.runtime_handoff_choice : await client.supportsRuntimeHandoff();
      if (!active) return;
      if ((settings && (!settings.enabled || !settings.current_runtime)) ||
        (!supported && (recovery || target.handoff))) throw new Error("Handoff unavailable");
      const preview = supported ? await client.previewSessionRuntime(id, stripHandoff(target)) : undefined;
      if (!active) return;
      select(recovery === "retry" && target.handoff && target.handoff.strategy !== "direct"
        ? target.handoff.strategy : "source");
      setResult({ target, settings, preview });
    }
    void load(target).catch(() => {
      if (active) setResult({ target, failed: true });
    });
    return () => { active = false; };
  }, [client, id, main, target, recovery, revision]);

  if (!pending) return;
  const ready = result?.target === pending.target ? result : undefined;
  const { preview, settings } = ready ?? {};
  const followers = settings && ((settings.context_enabled && !settings.context_profile && !settings.context_codex)
    || (settings.review_enabled && !settings.review_profile && !settings.review_codex));
  const unavailable = disabled || !ready || !!ready.failed;
  const confirm = () => {
    if (unavailable) return;
    const destination = preview
      ? handoffTarget(preview, preview.mode === "direct" ? "direct" : method)
      : pending.target;
    onClose();
    const switches = runtimeSwitches(client);
    if (main) {
      void switches.run(id, pending.label, destination,
        () => client.changeMainSettings({ switch_runtime: destination }),
        async () => (await client.mainSettings()).current_runtime);
    } else {
      void switches.run(id, pending.label, destination,
        () => client.switchSessionRuntime(id, destination), () => client.session(id));
    }
  };
  return {
    title: t("main.switchRuntime"),
    backLabel: t(recovery ? "app.cancel" : "mobile.backToModels"),
    onBack,
    action: <Action primary="toolbar" label={t("main.switchAction")} disabled={unavailable} onPress={confirm} />,
    content: !ready ? <Notice text={t("handoff.loading")} /> : ready.failed ? <>
      <Notice error text={t("handoff.previewFailed")} />
      <Action label={t("handoff.retry")} onPress={() => refresh(n => n + 1)} />
    </> : <>
      <ListGroup>
        <RuntimeRow title={t("mobile.runtimeCurrent")} value={preview?.source_label ?? current} />
        <RuntimeRow title={t("mobile.runtimeTarget")} value={handoffTargetLabel(pending.label, preview)} target />
      </ListGroup>
      {preview?.mode === "summary" && <Section title={t("handoff.method")}>
        <ListGroup>
          {handoffOptions(preview, true).map(option =>
            <ChoiceRow key={option.strategy} title={option.title} subtitle={option.detail}
              selected={method === option.strategy} onPress={() => select(option.strategy)} />)}
        </ListGroup>
      </Section>}
      <Text style={[styles.muted, { paddingHorizontal: space.xs }]}>
        {preview ? handoffExplanation(preview, main, settings?.inbox_enabled, !!followers) :
          [t("mobile.runtimeSummary"), followers && t("mobile.runtimeFollowers"), settings?.inbox_enabled && t("main.inboxSwitch")].filter(Boolean).join(" ")}
        {!!recovery && preview?.mode === "summary" && method !== "existing_context" && " " + t("handoff.retryWarning")}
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
      <Text style={[styles.text, type.callout, !stacked && { flex: 1, textAlign: "right" }, target && { fontWeight: "600" }]}>
        {value}
      </Text>
    </View>
  );
}

export function RuntimeSwitchError({ state, onDismiss, onRecover, disabled }: {
  state: Extract<RuntimeSwitch, { phase: "failed" }>;
  onDismiss: () => void;
  onRecover: (recovery: Recovery) => void;
  disabled: boolean;
}) {
  const [details, setDetails] = useState(false);
  return (
    <ListGroup>
      <View style={{
        flexDirection: "row", alignItems: "flex-start", paddingLeft: space.lg,
        paddingRight: space.xs, paddingVertical: space.xs, gap: space.sm,
      }}>
        <View style={{ flex: 1 }}>
          {state.reason === "failed" ? <View style={{ gap: space.xs, paddingVertical: space.sm }}>
            <Text accessibilityRole="alert" style={[type.callout, { color: colors.danger, fontWeight: "600" }]}>{t("mobile.runtimeFailedTitle")}</Text>
            <Text style={styles.muted}>{t("mobile.runtimeFailedHelp")}</Text>
            {details && <Text selectable style={styles.muted}>{state.error}</Text>}
          </View> : <Notice error={state.reason !== "cancelled"} text={runtimeFailureText(state)} />}
        </View>
        <IconButton icon={X} color={colors.muted} label={t("app.dismiss")} onPress={onDismiss} />
      </View>
      {(state.reason === "failed" || state.reason === "changed") && <View style={{
        flexDirection: "row", flexWrap: "wrap", gap: space.xs, padding: space.sm,
      }}>
        <Action disabled={disabled} label={t("handoff.reselect")} onPress={() => onRecover("reselect")} />
        {state.reason === "failed" && <Action secondary disabled={disabled} label={t("handoff.retry")} onPress={() => onRecover("retry")} />}
        {!details && !!state.error && <Action secondary label={t("handoff.details")} onPress={() => setDetails(true)} />}
      </View>}
    </ListGroup>
  );
}

export function RuntimeSwitchCancel({ id, state }: {
  id: string;
  state: Extract<RuntimeSwitch, { phase: "running" }>;
}) {
  const client = useDaemon();
  const operationId = state.operationId;
  if (!operationId) return null;
  return <View style={{ maxWidth: "50%" }}>
    {state.cancelFailed ? <Notice text={t("handoff.cancelFailed")} /> :
      <Action secondary disabled={state.cancelling} label={t(state.cancelling ? "handoff.cancelling" : "handoff.cancel")}
        onPress={() => void runtimeSwitches(client).cancel(id, operationId, () => client.cancelSessionRuntime(id, operationId))} />}
  </View>;
}
