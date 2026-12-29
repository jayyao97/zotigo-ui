import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import ArrowUpRight from "lucide-react-native/icons/arrow-up-right";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import { t } from "@zotigo/shared/i18n/index";
import { previewLanguage } from "../../core/fileEditor";
import { MessageMarkdown } from "../../components/MessageMarkdown";
import { markdownLinkHandler } from "../../components/markdownLinkHandler";
import { colors, ListRow, space, styles, type } from "../../components/ui";

// A snapshot can come from a different workspace. Never resolve its files,
// anchors or images using the open conversation.
const external = markdownLinkHandler(() => {});
function previewLink(url: string, menu?: boolean) {
  return /^https?:\/\//i.test(url) ? external(url, menu) : false;
}

export function PreviewText({ text }: { text: string }) {
  if (!previewLanguage("preview.md", text))
    return (
      <Text selectable style={styles.text}>
        {text}
      </Text>
    );
  return <MessageMarkdown preview text={text} onLink={previewLink} />;
}

export function SessionAction({
  label,
  context,
  jump,
  onPress,
}: {
  label: string;
  context?: string;
  jump?: boolean;
  onPress: () => void;
}) {
  const Icon = jump ? ArrowUpRight : ChevronRight;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={context || label}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        minWidth: 44,
        maxWidth: "100%",
        flexDirection: "row",
        alignItems: "center",
        gap: space.xs,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Text style={[styles.muted, type.callout, { flexShrink: 1 }]}>{label}</Text>
      <Icon size={15} strokeWidth={1.6} color={colors.muted} />
    </Pressable>
  );
}

export function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <ListRow title={label} titleLines={0} expanded={open} onPress={() => setOpen(!open)} />
      {open && <View style={{ gap: space.md, paddingVertical: space.sm }}>{children}</View>}
    </View>
  );
}

export function TaskSummary({
  text,
  children,
  onToggle,
}: {
  text: string;
  children?: ReactNode;
  onToggle?: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Keep questions and structured results directly readable.
  const fold =
    (text.length > 120 || text.split("\n").length > 3) &&
    !/[?？*_~]|^\s*(?:[#>|*-]|\d+[.)])|\x60|\[[^\]]+\]\(/m.test(text);
  const full = children ?? <PreviewText text={text} />;
  if (!fold) return full;
  const inset = children ? { marginHorizontal: space.lg } : undefined;
  return (
    <View>
      {open ? (
        full
      ) : (
        <Text numberOfLines={3} style={[styles.text, inset]}>
          {text}
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => {
          onToggle?.();
          setOpen(!open);
        }}
        style={[inset, { minHeight: 44, justifyContent: "center" }]}
      >
        <Text style={[type.callout, { color: colors.accent }]}>{t(open ? "common.collapse" : "common.expand")}</Text>
      </Pressable>
    </View>
  );
}

export function TaskRequirements({
  goal,
  instruction,
  acceptance,
  handoff,
}: {
  goal?: string;
  instruction?: string;
  acceptance?: string;
  handoff?: string;
}) {
  const fields = [
    [t("panel.goal"), goal],
    [t("main.instruction"), instruction],
    [t("main.handoff"), handoff],
    [t("main.criteria"), acceptance],
  ].filter((field): field is [string, string] => !!field[1]);
  if (!fields.length) return null;
  return (
    <Disclosure label={fields.length === 1 ? fields[0][0] : t("panel.requirements")}>
      {fields.map(([label, text]) => (
        <View key={label}>
          {fields.length > 1 && <Text style={styles.muted}>{label}</Text>}
          <PreviewText text={text} />
        </View>
      ))}
    </Disclosure>
  );
}
