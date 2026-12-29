import { t } from "@zotigo/shared/i18n/index";
import { useLocale } from "../platform/i18n";
import { highlightParts } from "../core/conversationSearch";
import { SelectableText } from "./SelectableText";
import { selectionRuns, type SelectionAction } from "../core/selectionRuns";
import { memo, useMemo, useState, type ReactNode } from "react";
import { Alert, Platform, ScrollView, Text, View } from "react-native";
import Markdown, {
  parser,
  MarkdownIt,
  type ASTNode,
  renderRules,
  type RenderRules,
} from "react-native-markdown-display";
import * as Clipboard from "expo-clipboard";
import Copy from "lucide-react-native/icons/copy";
import { MessageImage } from "./MessageImage";
import { Action, IconButton, colors, errorText, styles } from "./ui";

import {
  stableMarkdownKeys,
  containsMarkdownImage,
} from "../core/markdownKeys";
import { fileMarkdownHref } from "../core/fileEditor";
import { highlightCode } from "../core/codeHighlight";
import { memoizeByKey } from "../core/memoizeByKey";
const imageSafeRules: RenderRules = Object.fromEntries(
  ["strong", "em", "s"].map((type) => [
    type,
    (
      node: ASTNode,
      children: ReactNode[],
      parents: ASTNode[],
      mdStyles: Record<string, unknown>,
    ) =>
      containsMarkdownImage(node) ? (
        <View key={node.key}>{children}</View>
      ) : (
        renderRules[type]?.(node, children, parents, mdStyles)
      ),
  ]),
);
const markdownParser = MarkdownIt({ typographer: false });
// Parsed trees are immutable once built, so rows of a conversation opened
// again reuse them; 500 covers several recent conversations. Streaming text
// is parsed without the cache: every growing version would take a slot and
// hold a tree of everything before it.
function parseMarkdownNow(text: string) {
  let nodes: ASTNode[] = [];
  parser(
    text,
    ((tree: ASTNode[]) => {
      nodes = tree;
      return null;
    }) as never,
    markdownParser,
  );
  return stableMarkdownKeys(nodes);
}
const parseMarkdown = memoizeByKey(parseMarkdownNow, 500);
const highlightCached = memoizeByKey((key) => {
  const split = key.indexOf("\n");
  return highlightCode(key.slice(split + 1), key.slice(0, split));
}, 200);
const mono = Platform.OS === "ios" ? "Menlo" : "monospace";
import { useDiagram } from "./DiagramProvider";
const Code = memo(function Code({
  text,
  language,
  highlight,
  live = false,
  allowDiagram = true,
}: {
  allowDiagram?: boolean;
  text: string;
  language?: string;
  highlight?: string;
  /** Still streaming: highlight without keeping each version. */
  live?: boolean;
}) {
  useLocale();
  const [wrap, setWrap] = useState(false);
  const openDiagram = useDiagram();
  const preview = text.slice(0, 20000);
  const spans = useMemo(
    () => live
      ? highlightCode(preview, language)
      : highlightCached(`${(language ?? "").replace(/\n/g, " ")}\n${preview}`),
    [preview, language, live],
  );
  const mermaid = language?.trim().split(/\s+/)[0].toLowerCase() === "mermaid";
  const code = (
    <Text
      selectable
      style={{
        color: colors.text,
        fontFamily: mono,
        fontSize: 13,
        lineHeight: 20,
      }}
    >
      {highlight
        ? highlightParts(preview, highlight).map((part, i) => (
            <Text
              key={i}
              style={part.matched ? { backgroundColor: "#865719" } : undefined}
            >
              {part.text}
            </Text>
          ))
        : spans.map((span, i) => (
            <Text key={i} style={{ color: span.color }}>
              {span.text}
            </Text>
          ))}
    </Text>
  );
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderRadius: 10,
        marginVertical: 6,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingLeft: 12,
        }}
      >
        <Text style={styles.muted}>{language || t("markdownCodeBlock.code")}</Text>
        <View style={{ flexDirection: "row" }}>
          <Action
            label={wrap ? t("mobileUi.unwrap") : t("mobileUi.wrap")}
            secondary
            onPress={() => setWrap(!wrap)}
          />
          <IconButton
            icon={Copy}
            label={t("markdownCodeBlock.copyCode")}
            onPress={() =>
              void Clipboard.setStringAsync(text).catch((e) =>
                Alert.alert(t("mobile.copyFailed"), errorText(e)),
              )
            }
          />
        </View>
      </View>
      {mermaid && allowDiagram && (
        <Action
          label={t("mobile.viewDiagram")}
          disabled={text.length > 50000 || !openDiagram}
          onPress={() => openDiagram?.(text)}
        />
      )}
      {wrap ? (
        <View style={{ padding: 12, paddingTop: 0 }}>{code}</View>
      ) : (
        <ScrollView
          horizontal
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ padding: 12, paddingTop: 0 }}
        >
          {code}
        </ScrollView>
      )}
      {text.length > preview.length && (
        <Text style={{ ...styles.muted, padding: 12 }}>
          {t("mobile.previewLimitedTo20000CharactersCopyIncludesTheCompleteCode")}</Text>
      )}
    </View>
  );
});
export const MessageMarkdown = memo(function MessageMarkdown({
  text,
  sessionId,
  filePath,
  live = false,
  user = false,
  preview = false,
  highlight,
  onLink,
  onSelection,
  onSelecting,
}: {
  text: string;
  sessionId?: string;
  filePath?: string;
  /** A streaming preview whose text still grows; not cached across renders. */
  live?: boolean;
  user?: boolean;
  preview?: boolean;
  highlight?: string;
  onLink: (url: string, menu?: boolean) => boolean;
  onSelection?: (action: SelectionAction) => void;
  onSelecting?: () => void;
}) {
  useLocale();
  // File snapshots, like live drafts, do not belong in the conversation cache.
  const uncached = live || preview || !!filePath;
  const ast = useMemo(() => (uncached ? parseMarkdownNow(text) : parseMarkdown(text)), [text, uncached]);
  if (preview && !ast.length) return <Text selectable style={styles.text}>{text}</Text>;
  return (
    <Markdown
      // Without this the library builds a new MarkdownIt as a default prop on
      // every render, compiling its Unicode regexes again for each message.
      markdownit={markdownParser}
      onLinkPress={onLink}
      style={{
        body: {
          color: user ? "#f6fafe" : colors.text,
          fontSize: 16,
          lineHeight: 26,
          ...(user ? { gap: 8 } : {}),
        },
        paragraph: { marginTop: user ? 0 : 4, marginBottom: user ? 0 : 4 },
        heading1: {
          fontSize: 24,
          lineHeight: 32,
          fontWeight: "600",
          marginTop: 12,
          marginBottom: 6,
        },
        heading2: {
          fontSize: 21,
          lineHeight: 29,
          fontWeight: "600",
          marginTop: 10,
          marginBottom: 6,
        },
        heading3: {
          fontSize: 18,
          lineHeight: 26,
          fontWeight: "600",
          marginTop: 8,
          marginBottom: 4,
        },
        code_inline: {
          fontFamily: mono,
          fontSize: 14,
          color: user ? "#f6fafe" : colors.text,
          backgroundColor: user ? "#214b84" : colors.elevated,
        },
        link: {
          color: user ? "#f6fafe" : colors.accent,
          textDecorationLine: "underline",
        },
        blockquote: {
          backgroundColor: "transparent",
          borderColor: colors.muted,
          borderLeftWidth: 3,
          paddingLeft: 12,
          marginVertical: 6,
        },
        table: { borderColor: colors.border, borderRadius: 6 },
        tr: { borderColor: colors.border },
        th: { padding: 8 },
        td: { padding: 8 },
        hr: { backgroundColor: colors.border, marginVertical: 12 },
      }}
      rules={{
        // AstRenderer creates a random body key even when callers provide a
        // stable AST. Keep the root mounted as well as its streaming children.
        body: (_node, children, _parents, markdownStyles) => (
          <View key="markdown-body" style={markdownStyles._VIEW_SAFE_body}>
            {children}
          </View>
        ),
        ...imageSafeRules,
        textgroup: (node, children, parents) =>
          containsMarkdownImage(node) ? (
            <View key={node.key}>{children}</View>
          ) : (
            <SelectableText
              fitContent={user}
              key={node.key}
              highlight={highlight}
              runs={selectionRuns(node, {
                bold: parents.some((p) => /^heading/.test(p.type)),
              })}
              fontSize={
                parents.some((p) => p.type === "heading1")
                  ? 24
                  : parents.some((p) => p.type === "heading2")
                    ? 21
                    : parents.some((p) => p.type === "heading3")
                      ? 18
                      : 16
              }
              lineHeight={
                parents.some((p) => /^heading/.test(p.type)) ? 30 : 26
              }
              textColor={user ? "#f6fafe" : colors.text}
              linkColor={user ? "#f6fafe" : colors.accent}
              onLink={onLink}
              onAction={onSelection}
              onSelecting={onSelecting}
            />
          ),
        image: (node) => preview ? (
          <Text key={node.key} style={styles.muted}>{node.content || t("markdownImage.image")}</Text>
        ) : (
          <MessageImage
            key={node.key}
            url={filePath ? fileMarkdownHref(String(node.attributes.src)) : String(node.attributes.src)}
            sessionId={sessionId}
            filePath={filePath}
          />
        ),
        fence: (node) => (
          <Code
            highlight={highlight}
            live={uncached}
            allowDiagram={!preview}
            key={node.key}
            text={node.content}
            language={
              "sourceInfo" in node && typeof node.sourceInfo === "string"
                ? node.sourceInfo
                : undefined
            }
          />
        ),
        code_block: (node) => (
          <Code key={node.key} text={node.content} highlight={highlight} live={uncached} />
        ),
        table: (node, children) => (
          <MarkdownTable
            key={node.key}
            columns={node.children[0]?.children[0]?.children.length ?? 1}
          >
            {children}
          </MarkdownTable>
        ),
      }}
    >
      {ast as unknown as ReactNode}
    </Markdown>
  );
});

function MarkdownTable({
  columns,
  children,
}: {
  columns: number;
  children: ReactNode;
}) {
  useLocale();
  const [width, setWidth] = useState(0);
  return (
    <ScrollView
      horizontal
      // Rounded, and an equal value bails out of the render: the sidebar
      // drag relays every visible row each frame.
      onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))}
      // Horizontal ScrollViews grow vertically by default. In a shrink-to-fit
      // bubble Yoga can then lay out the footer below the measured list cell.
      style={{ marginVertical: 8, flexGrow: 0 }}
    >
      <View
        style={{
          minWidth: Math.max(width, columns * 120),
          borderWidth: 1,
          borderColor: colors.border,
        }}
      >
        {children}
      </View>
    </ScrollView>
  );
}
