import { profileLabel } from "@zotigo/shared/modelSettings";
import { formatCompactTokenCount } from "@zotigo/shared/turnDuration";
import { runtimeSwitches } from "@zotigo/shared/runtimeSwitches";
import { canSwitchSession, runtimeTarget } from "@zotigo/shared/mainRuntime";
import { t } from "@zotigo/shared/i18n/index";
import type {
  AgentCatalogResponse,
  ProfilesResponse,
  ZotigoSession,
} from "@zotigo/shared/zotigod";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Platform, Text, View } from "react-native";
import { BottomSheet } from "../../components/BottomSheet";
import { CompletionNotifications } from "../../components/CompletionNotifications";
import { PolicyChoices } from "../../components/ComposerFrame";
import { ConversationActions } from "../../components/ConversationActions";
import { RuntimePicker } from "../../components/RuntimePicker";
import { useRuntimeSwitchStep, type Recovery } from "../../components/RuntimeHandoff";
import { SubagentStack, SubagentTranscript, type SubagentContentProps } from "../../components/SubagentSheet";
import { Action, Loading, Notice, errorText, space, styles } from "../../components/ui";
import type { DaemonClient } from "../../core/client";

export type OptionPane = Recovery | "session" | "model" | "policy" | "context" | "notifications" | { id: string; round: number };

/**
 * The conversation's one sheet for rare actions: conversation actions, model,
 * access, context usage and notifications. It loads what a pane needs when
 * that pane opens; every mutation goes through the screen's single-flight `run`.
 */
export function ConversationOptions({
  profiles,
  onProfiles,
  client,
  id,
  session,
  pane,
  onPane,
  onClose,
  anchorRef,
  busy: saving,
  switching,
  running,
  error,
  onError,
  run,
  alive,
  title,
  savedTitle,
  onTitle,
  onRenamed,
  onReadState,
  threads,
  openFile,
  onSelection,
  onOpenFiles,
  onRelated,
  onOpenSchedules,
  onOpenProfiles,
  onFork,
  onForked,
  onArchived,
}: Omit<SubagentContentProps, "sessionId"> & {
  profiles?: ProfilesResponse;
  onProfiles: (catalog: ProfilesResponse) => void;
  client: DaemonClient;
  id: string;
  session: ZotigoSession | null;
  /** Undefined while the sheet is closed. */
  pane: OptionPane | undefined;
  onPane: (pane: OptionPane) => void;
  onClose: () => void;
  anchorRef: RefObject<View | null>;
  busy: boolean;
  switching: boolean;
  /** A turn is running: model changes and forks wait for it. */
  running: boolean;
  error: string;
  onError: (message: string) => void;
  run: (action: () => Promise<unknown>, onSuccess?: () => void) => Promise<void>;
  alive: RefObject<boolean>;
  title: string;
  savedTitle: string;
  onTitle: (title: string) => void;
  onRenamed: (title: string) => void;
  onReadState: (version: number | null) => Promise<unknown>;
  onOpenFiles: () => void;
  /** Closes this sheet before leaving: a native Modal would stay over the next screen. */
  onRelated?: () => void;
  onOpenSchedules: (id: string) => void;
  onOpenProfiles: () => void;
  /** Forks the whole conversation; a retry after an uncertain failure reuses its request. */
  onFork: () => Promise<{ id: string }>;
  onForked: (session: { id: string }) => void;
  onArchived: () => void;
}) {
  const visible = pane !== undefined;
  // A handoff prevents mutations but never traps a user in a read-only sheet.
  const busy = saving || switching;
  // The destination presents its own sheet. Wait for UIKit to dismiss this one.
  const afterDismiss = useRef<(() => void) | undefined>(undefined);
  function openAfterDismiss(action: () => void) {
    if (Platform.OS === "ios") afterDismiss.current = action;
    onClose();
    if (Platform.OS !== "ios") action();
  }
  // Keep the last pane rendered while the sheet animates out.
  const [shown, setShown] = useState<OptionPane>("session");
  useEffect(() => {
    if (pane) setShown(pane);
  }, [pane]);
  const current = pane ?? shown;
  // Keep the same modal open while navigating so the covered conversation stays unread.
  const subagentProps: SubagentContentProps = {
    sessionId: id,
    threads,
    openFile: path => openAfterDismiss(() => openFile(path)),
    onSelection: value => openAfterDismiss(() => onSelection(value)),
  };
  const [links, setLinks] = useState(false);
  useEffect(() => {
    if (pane !== "session" || !onRelated) return;
    const controller = new AbortController();
    void client.health(controller.signal).then(result => {
      if (!controller.signal.aborted) setLinks(!!result.features?.includes("main_agent_links"));
    }).catch(() => {});
    return () => controller.abort();
  }, [client, pane, !!onRelated]);
  const [pinned, setPinned] = useState<boolean | null>(null);
  const [agents, setAgents] = useState<AgentCatalogResponse>();
  const [pending, setPending] = useState<ReturnType<typeof runtimeTarget>>();
  const [switchReady, setSwitchReady] = useState(false);
  const eligible = canSwitchSession(session) && !running;
  const [modelRevision, setModelRevision] = useState(0);
  useEffect(() => {
    if (!pane) return;
    let active = true;
    if (pane === "session") setPinned(null);
    const request =
      pane === "model"
        ? session?.agent === "codex"
          ? client.modelCatalog().then((value) => {
              if (active) setAgents(value);
            })
          : client.profiles(session?.working_directory).then((value) => {
              if (active) onProfiles(value);
            })
        : pane === "session"
          ? client.catalog().then((items) => {
              if (active)
                setPinned(
                  !!items.find(
                    (item) => item.organization?.session_id === id || item.runtime?.id === id,
                  )?.organization?.pinned_at,
                );
            })
          : undefined;
    void request?.catch((e) => {
      if (active) onError(errorText(e));
    });
    return () => {
      active = false;
    };
  }, [client, id, modelRevision, pane, session?.agent, session?.working_directory]);
  useEffect(() => {
    if (pane) setPending(undefined);
    setSwitchReady(false);
    if (pane !== "model" || !eligible) return;
    let active = true;
    // A slow or unavailable second runtime must not block the current picker.
    const controller = new AbortController();
    void client.supportsRuntimeSwitch(id, controller.signal).then(async supported => {
      if (!active || !supported) return;
      if (session?.agent === "codex") {
        const other = await client.profiles(session.working_directory);
        if (!active || !other.profiles.length) return;
        onProfiles(other);
      } else {
        const other = await client.modelCatalog();
        if (!active || !other.agents.some(agent => agent.id === "codex" && agent.models?.length)) return;
        setAgents(other);
      }
      setSwitchReady(true);
    }).catch(() => {});
    return () => {
      active = false;
      controller.abort();
    };
  }, [client, id, pane, modelRevision, eligible, session?.agent, session?.working_directory]);
  const usage = session?.context_usage;
  const modelValue = [
    profileLabel(session?.profile ?? "", profiles?.profiles) || session?.model || t("directoryBrowser.unavailable"),
    session?.reasoning_effort,
  ]
    .filter(Boolean)
    .join(" · ");
  const actions = (openList: () => void) => (
    <>
      <Notice text={error} error />
      <ConversationActions
        id={id}
        session={session ?? undefined}
        title={title}
        savedTitle={savedTitle}
        onTitle={onTitle}
        pinned={pinned}
        busy={busy}
        forkDisabled={running}
        contextPercent={usage?.window ? Math.round((usage.tokens / usage.window) * 100) : 0}
        onRename={() => {
          const next = title.trim();
          if (!next || busy) return;
          void run(async () => {
            // Show what the daemon stored, not what was asked for.
            const saved = await client.renameSession(id, next);
            if (alive.current) onRenamed(saved.organization?.title?.trim() || next);
          });
        }}
        onTogglePin={() =>
          void run(async () => {
            await client.pinSession(id, !pinned);
            if (alive.current) setPinned(!pinned);
          })
        }
        onFiles={onOpenFiles}
        subagentCount={threads?.size ?? 0}
        onSubagents={openList}
        onRelated={links && onRelated ? () => openAfterDismiss(onRelated) : undefined}
        onNotifications={() => onPane("notifications")}
        onContext={() => onPane("context")}
        onFork={() => void run(async () => onForked(await onFork()))}
        onReadState={() => {
          const read = session?.read_state;
          if (read) void run(() => onReadState(read.unread ? read.version : null));
        }}
        onResume={() => void run(() => client.start(id))}
        onArchive={() => void run(() => client.archiveSession(id), onArchived)}
      />
    </>
  );
  const failure = runtimeSwitches(client).snapshot().get(id);
  const recovering = (pane === "retry" || pane === "reselect") && failure?.phase === "failed";
  const step = useRuntimeSwitchStep({
    id,
    current: session?.agent === "codex" ? "Codex · " + modelValue : "Zotigo · " + modelValue,
    pending: recovering ? { ...failure, recovery: pane } : pane === "model" ? pending : undefined,
    disabled: busy || running || !session || (!recovering && (!eligible || !switchReady)),
    onBack: recovering ? onClose : () => setPending(undefined),
    onClose,
  });
  return (
    <BottomSheet
      anchorRef={anchorRef}
      navigation={current === "model" || recovering ? { step } : undefined}
      visible={visible}
      scroll={current !== "model" && typeof current !== "object"}
      stack={current === "session" && <SubagentStack {...subagentProps} actions={actions} />}
      disabled={saving}
      title={
        typeof current === "object" ? threads?.get(current.id)?.[0]?.name ?? t("app.subagent")
        : current === "notifications"
          ? t("completionTriggers.title")
          : current === "model"
            ? t("mobile.modelAndReasoning")
            : current === "policy"
              ? t("channelsPage.permissions")
              : current === "context"
                ? t("mobile.contextUsage")
                : t("mobileUi.conversationActions")
      }
      onClose={onClose}
      onDismiss={() => {
        if (!visible) setPending(undefined);
        const action = afterDismiss.current;
        afterDismiss.current = undefined;
        action?.();
      }}
    >
      {typeof current === "object" ? (
        <SubagentTranscript {...subagentProps} {...current} />
      ) : <Notice text={error} error />}
      {visible && current === "notifications" && (
        <CompletionNotifications sessionId={id} onOpenSchedules={scheduleId => openAfterDismiss(() => onOpenSchedules(scheduleId))} />
      )}
      {current === "model" && <Notice text={t("mobile.currentValue", { p0: modelValue })} />}
      {current === "context" && usage && (
        <View style={{ gap: space.sm }}>
          {/* The same wording as Desktop's context badge. */}
          <Text style={styles.muted}>
            {t(usage.cached ? "contextUsageBadge.contextWindowLastKnownUsage" : "contextUsageBadge.contextWindow")}
          </Text>
          <Text style={styles.title}>
            {t("context.percentUsed", { percent: Math.round((usage.tokens / usage.window) * 100) })}
            {usage.tokens > usage.window ? t("contextUsageBadge.overLimit") : ""}
          </Text>
          <Text style={styles.muted}>
            {[
              `${["estimate", "provider_estimate"].includes(usage.source ?? "") ? "≈ " : ""}${t("context.tokenUsage", {
                used: formatCompactTokenCount(usage.tokens),
                total: formatCompactTokenCount(usage.window),
              })}`,
              usage.source === "provider_estimate"
                ? t("contextUsageBadge.apiInputEstimatedAdditions")
                : usage.source === "estimate"
                  ? t("contextUsageBadge.localEstimate")
                  : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
      )}
      {current === "model" && session && (
        <>
          {!!error && (
            <Action
              label={t("mobile.retryLoadingModels")}
              disabled={busy}
              onPress={() => {
                onError("");
                setModelRevision((v) => v + 1);
              }}
            />
          )}
          {session.agent === "codex" && !agents && !error && <Loading />}
          <Notice
            text={running ? t("mobile.stopTheCurrentResponseBeforeChangingModels") : ""}
          />
          <RuntimePicker
            confirmSwitch
            unavailableAgents={agents?.unavailable_agents}
            onConfigureModels={onOpenProfiles}
            key={`${session.agent}:${session.model}:${session.profile}:${session.reasoning_effort}`}
            agents={agents?.agents ?? [{ id: "zotigo", label: t("app.zotigo"), models: [] }]}
            profiles={profiles}
            profilesLoading={!error && (session.agent === "codex" ? !agents : !profiles)}
            fixedAgent={eligible && switchReady ? undefined : session.agent ?? "zotigo"}
            value={
              session.agent === "codex"
                ? {
                    agent: "codex",
                    model: session.model ?? "",
                    reasoningEffort: session.reasoning_effort ?? "",
                  }
                : { agent: "zotigo", profile: session.profile ?? "" }
            }
            disabled={busy || running}
            onConfirm={(choice) => {
              if (choice.agent !== (session.agent ?? "zotigo")) {
                if (eligible && switchReady) setPending(runtimeTarget(choice, profiles?.profiles));
                return;
              }
              void run(
                () =>
                  choice.agent === "codex"
                    ? client.changeModel(id, choice.model, choice.reasoningEffort)
                    : client.changeProfile(id, choice.profile),
                onClose,
              );
            }}
          />
        </>
      )}
      {current === "policy" && (
        <PolicyChoices
          value={session?.approval_policy}
          disabled={busy}
          onChange={(policy) =>
            policy === session?.approval_policy
              ? onClose()
              : void run(() => client.changePolicy(id, policy), onClose)
          }
        />
      )}
    </BottomSheet>
  );
}
