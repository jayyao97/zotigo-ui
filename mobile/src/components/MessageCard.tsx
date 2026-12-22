import {SaveMark} from "../features/conversation/Attention";
import { codexActivity, type CodexActivity } from "@zotigo/shared/codexActivity";
import Globe from "lucide-react-native/icons/globe";
import Search from "lucide-react-native/icons/search";
import Clock from "lucide-react-native/icons/clock";
import ImageIcon from "lucide-react-native/icons/image";
import Wrench from "lucide-react-native/icons/wrench";
import { stateLabel } from "@zotigo/shared/i18n/display";
import { RequestRetryStatus } from "./RequestRetryStatus";
import { t } from "@zotigo/shared/i18n/index";
import { useLocale } from "../platform/i18n";
import { messageTimestamp } from "@zotigo/shared/messageTimestamp";
import { highlightParts } from "../core/conversationSearch";
import { markdownLinkHandler } from "./markdownLinkHandler";
import { SelectableText } from "./SelectableText";
import { eventLabel } from "../core/eventLabel";
import { toolDetail } from "../core/toolDetail";
import type { SelectionAction } from "../core/selectionRuns";
import Check from "lucide-react-native/icons/check";
import { useLayoutTransition } from "./useLayoutTransition";
import {
  contentLocation,
  hasVisibleAssistantContent,
  type ToolRenderProjection,
} from "@zotigo/shared/sessionDisplay";
import GitBranch from "lucide-react-native/icons/git-branch";
import type { TurnAction } from "@zotigo/shared/sessionFork";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import Terminal from "lucide-react-native/icons/terminal";
import Copy from "lucide-react-native/icons/copy";
import { memo, useState } from "react";
import {
  Alert,
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { MessageMarkdown } from "./MessageMarkdown";
import { MessageImage } from "./MessageImage";
import { userImages } from "../core/messageImages";
import { codexUserText } from "@zotigo/shared/codexUserMessage";
import { displayOriginText, formatChannelOrigin } from "@zotigo/shared/channelOrigin";
import * as Clipboard from "expo-clipboard";
import type { DisplayItem } from "@zotigo/shared/zotigod";
import { useDaemon } from "../platform/context";
import { Action, IconButton, colors, errorText, Notice, space, styles, type } from "./ui";

const activityIcons = { globe: Globe, search: Search, image: ImageIcon, clock: Clock, tool: Wrench };

function ToolTrigger({ label, expanded, disabled, onPress, activity }: {
  activity?: CodexActivity;
  label: string;
  expanded?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const Icon = activity ? activityIcons[activity.icon] : Terminal;
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: 44,
        flexDirection: "row",
        alignItems: "center",
        alignSelf: expanded === undefined ? "stretch" : "flex-start",
        maxWidth: "100%",
        gap: space.sm,
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Icon size={15} color={activity?.failed ? colors.danger : colors.muted} />
      <Text numberOfLines={1} ellipsizeMode={expanded === undefined ? "middle" : "tail"} style={[styles.muted, { flexShrink: 1 }]}>
        {label}
      </Text>
      {!!activity?.duration && (
        <Text style={styles.muted}>{activity.icon !== "clock" && "· "}{activity.duration}</Text>
      )}
      <Chevron size={15} color={colors.muted} />
    </Pressable>
  );
}

function Detail({
  activity,
  label,
  text,
  language = "plaintext",
  allowReference = true,
  title,
  command,
  status,
  onSelection,
  onSelecting,
  highlight,
}: {
  activity?: CodexActivity;
  label: string;
  text: string;
  language?: string;
  allowReference?: boolean;
  title?: string;
  command?: string;
  status?: "Success" | "Failed" | "Running";
  highlight?: string;
  onSelection?: (action: SelectionAction) => void;
  onSelecting?: () => void;
}) {
  useLocale();
  const animateLayout = useLayoutTransition();
  const [open, setOpen] = useState(!!highlight);
  const [limit, setLimit] = useState(8000);
  const [commandExpanded, setCommandExpanded] = useState(false);
  const { height } = useWindowDimensions();
  const OutputContainer = onSelection ? View : ScrollView;
  return (
    <View style={{ gap: 4 }}>
      <ToolTrigger
        activity={activity}
        label={label}
        expanded={open}
        onPress={() => {
          animateLayout();
          setOpen(!open);
        }}
      />
      {open && (
        <View
          style={{
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 12,
            padding: 12,
            gap: 8,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <Text style={[styles.muted, { flex: 1 }]}>{language}</Text>
            {command && (
              <IconButton
                icon={commandExpanded ? ChevronDown : ChevronRight}
                label={commandExpanded ? t("conversationTimeline.collapseCommand") : t("conversationTimeline.expandCommand")}
                onPress={() => {
                  animateLayout();
                  setCommandExpanded(!commandExpanded);
                }}
              />
            )}
            <IconButton
              icon={Copy}
              label={command ? t("conversationTimeline.copyCommand") : t("conversationTimeline.copyToolResult")}
              onPress={() =>
                void Clipboard.setStringAsync(command ?? text).catch((e) =>
                  Alert.alert(t("mobile.copyFailed"), errorText(e)),
                )
              }
            />
          </View>
          {!!title && (
            <Pressable
              disabled={!command}
              accessibilityRole={command ? "button" : undefined}
              accessibilityLabel={
                command
                  ? commandExpanded
                    ? t("mobile.collapseFullCommand")
                    : t("conversationTimeline.expandFullCommand")
                  : undefined
              }
              onPress={() => {
                animateLayout();
                setCommandExpanded(!commandExpanded);
              }}
            >
              <Text
                numberOfLines={command && !commandExpanded ? 2 : undefined}
                selectable
                style={[
                  styles.text,
                  {
                    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
                    fontSize: 13,
                  },
                ]}
              >
                {title}
              </Text>
            </Pressable>
          )}
          {command && (
            <View
              style={{
                alignItems: "flex-end",
                borderTopWidth: 1,
                borderColor: colors.border,
              }}
            >
              <IconButton
                icon={Copy}
                label={t("conversationTimeline.copyToolResult")}
                onPress={() =>
                  void Clipboard.setStringAsync(text).catch((e) =>
                    Alert.alert(t("mobile.copyFailed"), errorText(e)),
                  )
                }
              />
            </View>
          )}
          {activity ? activity.fields.map(([key, value]) => (
            <View key={key} style={{ flexDirection: "row", gap: space.sm }}>
              <Text style={[styles.muted, { width: 76 }]}>{key}</Text>
              <Text selectable style={[styles.text, type.footnote, { flex: 1 }]}>{value}</Text>
            </View>
          )) : <OutputContainer
            nestedScrollEnabled
            style={
              onSelection
                ? undefined
                : { maxHeight: Math.min(260, height * 0.34) }
            }
          >
            {onSelection ? (
              <SelectableText
                allowReference={allowReference}
                runs={[{ text: text.slice(0, limit) }]}
                highlight={highlight}
                textColor={colors.muted}
                linkColor={colors.accent}
                onLink={() => false}
                onAction={onSelection}
                onSelecting={onSelecting}
              />
            ) : (
              <Text
                selectable
                style={[
                  styles.text,
                  {
                    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
                    fontSize: 12,
                    lineHeight: 18,
                  },
                ]}
              >
                {highlightParts(text.slice(0, limit), highlight).map(
                  (part, i) => (
                    <Text
                      key={i}
                      style={
                        part.matched
                          ? { backgroundColor: colors.searchMatch }
                          : undefined
                      }
                    >
                      {part.text}
                    </Text>
                  ),
                )}
              </Text>
            )}
          </OutputContainer>}
          {text.length > limit && (
            <Action
              label={t("conversationTimeline.showMore")}
              onPress={() => setLimit((x) => x + 16000)}
            />
          )}
          {!!status && (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "flex-end",
                gap: 6,
              }}
            >
              {status === "Success" && <Check size={14} color={colors.muted} />}
              <Text
                style={[
                  styles.muted,
                  status === "Failed" && { color: colors.danger },
                ]}
              >
                {status}
              </Text>
            </View>
          )}
        </View>
      )}
    </View>
  );
}
export const MessageCard = memo(function MessageCard({
  item,
  sessionId,
  openFile,
  live = false,
  turnAction,
  onFork,
  forkDisabled,
  projection,
  revealReasoning = false,
  onSelectText,
  onSelecting,
  highlight,
  onLocateMessage,
  onWork,
  interactionPending,
  onSubagent,
  subagentDisabled,
}: {
  onSubagent?: (target: { id: string; round: number }) => void;
  subagentDisabled?: boolean;
  item: DisplayItem;
  interactionPending?: boolean;
  highlight?: string;
  onWork?: (to: import("@zotigo/shared/workLinks").WorkLink) => void;
  onLocateMessage?: (id: string) => void;
  sessionId: string;
  openFile: (path: string) => void;
  live?: boolean;
  turnAction?: TurnAction;
  onFork?: (turnId: string) => void;
  forkDisabled?: boolean;
  projection?: ToolRenderProjection;
  revealReasoning?: boolean;
  onSelectText?: (selection: SelectionAction & { messageId: string }) => void;
  onSelecting?: () => void;
}) {
  useLocale();
  const client = useDaemon();
  const [copied, setCopied] = useState(false);
  const link = markdownLinkHandler(openFile, onLocateMessage, onWork);

  // Accepted steering that the turn has not taken yet is still the user's
  // message, as on Desktop: a bubble marked pending, not a model answer.
  const pendingSteering = item.type === "session_command" && item.command?.type === "steering";
  const user = item.type === "user_message" || item.type === "steering_message" || pendingSteering;
  const parts = item.content ?? [];
  const failed = item.type === "error" || item.type === "turn_failed";
  const failureReason = failed && (item.error?.trim() || item.turn?.reason?.trim());
  const timestamp = messageTimestamp(item.created_at);
  const origin = item.command?.request_context;
  // A scheduled run is framed for the model; the reader needs the instruction.
  const userText = user
    ? displayOriginText(origin, codexUserText(
        parts
          .filter((p) => p.type === "text")
          .map((p) => p.text ?? "")
          .join("\n") ||
          item.command?.text ||
          "",
        item,
      ))
    : "";
  const originKicker = user && origin?.source === "schedule" ? formatChannelOrigin(origin) : undefined;
  const images = user
    ? userImages(item, client.connection.baseUrl, sessionId)
    : [];

  if (item.interaction) return interactionPending === true ? null : <InteractionSummary item={item} pending={interactionPending} />;
  if (item.type === "model_usage_updated") return null;
  if (item.type === "request_retry" && item.retry) return <RequestRetryStatus item={item} />;

  if (
    item.type === "assistant_message" &&
    projection &&
    !hasVisibleAssistantContent(item, projection)
  )
    return null;
  return (
    <View
      style={{
        paddingVertical: user
          ? 12
          : parts.every(
                (p) =>
                  !!p.tool_call || !!p.tool_result || p.type === "reasoning",
              )
            ? 0
            : 8,
        paddingHorizontal: 18,
        gap: 4,
        alignSelf: "stretch",
      }}
    >
      {(item.type === "steering_message" || pendingSteering) && (
        <Text style={styles.muted}>
          {pendingSteering ? t("conversationTimeline.steeringPending") : t("settingsPage.steering")}
        </Text>
      )}
      {!!originKicker && (
        <Text numberOfLines={1} style={[styles.muted, { alignSelf: "flex-end" }]}>{originKicker}</Text>
      )}
      {item.subagent && (
        <Text style={[styles.muted, { color: colors.accent }]}>
          {item.subagent.name ?? t("app.subagent")} ·{" "}
          {item.subagent.status ?? "working"}
        </Text>
      )}
      {user && (
        <View style={{ alignItems: "flex-end", gap: 8 }}>
          {images.length > 0 && (
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                justifyContent: "flex-end",
                gap: 8,
              }}
            >
              {images.map((url) => (
                <MessageImage
                  key={url}
                  url={url}
                  sessionId={sessionId}
                  thumbnail
                />
              ))}
            </View>
          )}
          {!!userText && (
            <View
              style={{
                maxWidth: "88%",
                backgroundColor: colors.userBubble,
                borderRadius: 22,
                paddingHorizontal: 16,
                paddingVertical: 10,
              }}
            >
              <MessageMarkdown
                text={userText}
                sessionId={sessionId}
                user
                highlight={highlight}
                onLink={link}
                onSelection={(selection) =>
                  onSelectText?.({ ...selection, messageId: item.id })
                }
                onSelecting={onSelecting}
              />
            </View>
          )}
          {item.delivery && (item.delivery.state === "sending" ? <ActivityIndicator size="small" color={colors.muted} accessibilityLabel={t("conversationTimeline.sending")} /> : <Text style={styles.muted}>{item.delivery.error}</Text>)}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            {timestamp && (
              <Text accessibilityLabel={timestamp.full} style={styles.muted}>
                {timestamp.label}
              </Text>
            )}
            {!!onWork&&!live&&!!userText&&item.sequence>0&&<SaveMark session={sessionId} item={item}/>}
            {!!userText && (
              <IconButton
                icon={copied ? Check : Copy}
                label={copied ? t("mobile.copiedMessage") : t("conversationTimeline.copyMessage")}
                onPress={() =>
                  void Clipboard.setStringAsync(userText)
                    .then(() => setCopied(true))
                    .catch((e) => Alert.alert(t("mobile.copyFailed"), errorText(e)))
                }
              />
            )}
          </View>
        </View>
      )}
      {parts.map((p, index) => {
        if (user && (p.type === "text" || p.image)) return null;
        const location = contentLocation(item.id, index);
        if (projection?.consumedResults.has(location)) return null;
        if (p.type === "text" && p.text)
          return (
            <MessageMarkdown
              key={index}
              text={p.text}
              live={live}
              highlight={highlight}
              sessionId={sessionId}
              onLink={link}
              onSelection={(selection) =>
                onSelectText?.({ ...selection, messageId: item.id })
              }
              onSelecting={onSelecting}
            />
          );
        if (p.type === "reasoning")
          return revealReasoning ? (
            <SelectableText
              allowReference={false}
              key={index}
              highlight={highlight}
              runs={[{ text: p.text ?? "" }]}
              textColor={colors.muted}
              linkColor={colors.accent}
              onLink={link}
              onAction={(selection) =>
                onSelectText?.({ ...selection, messageId: item.id })
              }
              onSelecting={onSelecting}
            />
          ) : (
            <Detail
              key={index}
              label={t("mobile.reasoning")}
              allowReference={false}
              text={p.text ?? ""}
              onSelection={(selection) =>
                onSelectText?.({ ...selection, messageId: item.id })
              }
              onSelecting={onSelecting}
            />
          );
        if (p.tool_call) {
          const result = projection?.resultsByCall.get(location);
          const activity = codexActivity(p.tool_call, result, live || projection?.runningActivities.has(location));
          if (activity) {
            return <Detail key={index} activity={activity} label={activity.label} language={activity.title}
              text={activity.copy} highlight={highlight} />;
          }
          const detail = toolDetail(
            p.tool_call,
            result,
            projection?.progressByCall.get(p.tool_call.id ?? ""),
            live,
          );
          const round = projection?.subagents?.links.get(location);
          if (round && onSubagent && detail.status !== "Failed") {
            return (
              <ToolTrigger
                key={index}
                disabled={subagentDisabled}
                label={t("subagentPanel.roundLink", {
                  name: round.name, n: round.number, status: stateLabel(round.status),
                })}
                onPress={() => onSubagent({ id: round.id, round: round.number })}
              />
            );
          }
          return (
            <View key={index}>
              <Detail {...detail} highlight={highlight} />
              {result?.content?.map((c, i) =>
                c.image?.url ? (
                  <MessageImage
                    sessionId={sessionId}
                    key={i}
                    url={c.image.url}
                  />
                ) : null,
              )}
            </View>
          );
        }
        const standalone = projection?.resultsByCall.get(location) ?? p.tool_result;
        if (standalone)
          return (
            <View key={index}>
              <Detail
                {...toolDetail(undefined, standalone)}
                highlight={highlight}
              />
              {standalone.content?.map((c, i) =>
                c.image?.url ? (
                  <MessageImage
                    sessionId={sessionId}
                    key={i}
                    url={c.image.url}
                  />
                ) : null,
              )}
            </View>
          );
        if (p.image?.url)
          return (
            <MessageImage sessionId={sessionId} key={index} url={p.image.url} />
          );
        if (p.text)
          return (
            <SelectableText
              key={index}
              highlight={highlight}
              runs={[{ text: p.text ?? "" }]}
              textColor={colors.muted}
              linkColor={colors.accent}
              onLink={link}
              onAction={(selection) =>
                onSelectText?.({ ...selection, messageId: item.id })
              }
              onSelecting={onSelecting}
            />
          );
        return null;
      })}
      {!user &&
        item.command?.images?.map((image, index) =>
          image.url ? (
            <MessageImage
              sessionId={sessionId}
              key={`image-${index}`}
              url={image.url}
            />
          ) : null,
        )}
      {failed ? (
        <View accessibilityRole="alert" style={{ borderLeftWidth: 2, borderLeftColor: colors.warning, marginVertical: space.sm, paddingLeft: space.md, gap: space.xs }}>
          <Text style={{ ...type.section, color: colors.warning }}>{t("conversationTimeline.sessionError")}</Text>
          {!!failureReason && <Text selectable style={styles.muted}>{failureReason}</Text>}
        </View>
      ) : item.error && <Notice text={item.error} error />}
      {!failed && !user && !parts.length && !!eventLabel(item) && (
        <Text style={styles.muted}>{eventLabel(item)}</Text>
      )}
      {!live && turnAction && (
        <View style={{ flexDirection: "row" }}>
          <IconButton
            icon={copied ? Check : Copy}
            label={copied ? t("markdownCodeBlock.copied") : t("conversationTimeline.copyResponse")}
            onPress={() =>
              void Clipboard.setStringAsync(turnAction.text)
                .then(() => setCopied(true))
                .catch((e) => Alert.alert(t("mobile.copyFailed"), errorText(e)))
            }
          />
          {!!onWork&&item.sequence>0&&<SaveMark session={sessionId} item={item}/>}
          <IconButton
            icon={GitBranch}
            label={t("conversationTimeline.forkFromThisTurn")}
            disabled={forkDisabled}
            onPress={() => onFork?.(turnAction.turnId)}
          />
        </View>
      )}
    </View>
  );
});

function InteractionSummary({ item, pending }: { item: DisplayItem; pending?: boolean }) {
  useLocale();
  const [open, setOpen] = useState(false);
  const animate = useLayoutTransition();
  const known = item.type === "interaction_response" || pending === false;
  const label = known ? t(item.interaction?.status === "resolved" ? "conversationTimeline.answeredQuestion" : "interaction.closed") : t("interaction.stateUnavailable");
  return <View style={{ paddingHorizontal: 18, gap: 4 }}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => { animate(); setOpen(!open); }} style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 }}>
      {open ? <ChevronDown size={16} color={colors.muted} /> : <ChevronRight size={16} color={colors.muted} />}
      <Text style={styles.muted}>{label}</Text>
    </Pressable>
    {open && item.interaction?.questions?.map(question => <Text selectable key={question.id} style={styles.text}>{question.question}</Text>)}
  </View>;
}
