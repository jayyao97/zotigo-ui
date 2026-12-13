import { memo, useMemo } from "react";
import { FlatList, ScrollView } from "react-native";
import type { TextFileSnapshot } from "@zotigo/shared/clientTypes";
import { fileMarkdownHref, previewChunks, previewLanguage, richPreviewLimit } from "../core/fileEditor";
import { highlightCode } from "../core/codeHighlight";
import { DiagramProvider } from "./DiagramProvider";
import { ImagePreviewProvider } from "./ImagePreviewProvider";
import { MessageMarkdown } from "./MessageMarkdown";
import { markdownLinkHandler } from "./markdownLinkHandler";
import { SelectableText } from "./SelectableText";
import { colors, type } from "./ui";

export function TextFilePreview({ file, text, sessionId, openFile }: {
  file: TextFileSnapshot;
  text: string;
  sessionId?: string;
  openFile: (path: string) => void;
}) {
  const language = useMemo(() => previewLanguage(file.name, text), [file.name, text]);
  if (language === "markdown") {
    const link = markdownLinkHandler(openFile);
    return (
      <DiagramProvider>
        <ImagePreviewProvider>
          <ScrollView>
            <MessageMarkdown
              text={text}
              filePath={file.path}
              sessionId={sessionId}
              onLink={(href, menu) => link(fileMarkdownHref(href), menu)}
            />
          </ScrollView>
        </ImagePreviewProvider>
      </DiagramProvider>
    );
  }
  return <SourcePreview text={text} language={language} />;
}

const SourcePreview = memo(function SourcePreview({ text, language }: {
  text: string;
  language: string;
}) {
  const source = (runs: ReturnType<typeof highlightCode>) => (
    <SelectableText
      monospace
      fontSize={type.footnote.fontSize}
      lineHeight={20}
      textColor={colors.text}
      linkColor={colors.accent}
      runs={runs}
      onLink={() => false}
    />
  );
  if (text.length > richPreviewLimit) {
    return (
      <FlatList
        data={previewChunks(text)}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={5}
        keyExtractor={(_, index) => String(index)}
        renderItem={({ item }) => source([{ text: item.replace(/\r?\n$/, "") }])}
      />
    );
  }
  return <ScrollView>{source(highlightCode(text, language))}</ScrollView>;
});
