import { useEffect, useLayoutEffect, useRef } from "react";
import { EditorView, basicSetup } from "codemirror";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { StateEffect, EditorState, Annotation } from "@codemirror/state";
import { tags } from "@lezer/highlight";

const externalUpdate = Annotation.define<boolean>();

const syntaxTheme = HighlightStyle.define([
  { tag: tags.comment, color: "var(--color-syntax-comment)", fontStyle: "italic" },
  { tag: tags.keyword, color: "var(--color-syntax-keyword)" },
  { tag: [tags.bool, tags.number, tags.null, tags.atom], color: "var(--color-syntax-literal)" },
  {
    tag: [tags.string, tags.docString, tags.character, tags.attributeValue, tags.regexp, tags.escape, tags.color, tags.url],
    color: "var(--color-syntax-string)",
  },
  {
    tag: [tags.typeName, tags.className, tags.namespace, tags.tagName, tags.function(tags.variableName)],
    color: "var(--color-syntax-variable)",
  },
  { tag: [tags.propertyName, tags.attributeName], color: "var(--color-syntax-attribute)" },
  { tag: [tags.variableName, tags.labelName, tags.macroName], color: "var(--color-syntax-name)" },
  { tag: tags.invalid, color: "var(--color-syntax-error)", textDecoration: "underline" },
]);

const editorTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "transparent",
    color: "var(--text)",
    fontSize: "13px",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: 'ui-monospace, "SFMono-Regular", "SF Mono", Menlo, Consolas, monospace',
    lineHeight: "1.6",
  },
  ".cm-content": { caretColor: "var(--text)", padding: "14px 0 40px" },
  ".cm-gutters": {
    backgroundColor: "var(--app-bg)",
    color: "var(--text-dim)",
    border: "0",
    paddingLeft: "8px",
  },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "rgb(255 255 255 / 0.035)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "rgb(51 156 255 / 0.22) !important",
  },
  ".cm-cursor": { borderLeftColor: "var(--text)" },
}, { dark: true });

const positions = new WeakMap<object, { scroll: ReturnType<EditorView["scrollSnapshot"]>; anchor: number; head: number }>();

export function CodeEditor({
  tab,
  value,
  filePath,
  line,
  column,
  readOnly,
  onChange,
  onSave,
}: {
  value: string;
  filePath: string;
  tab?: object;
  line?: number;
  column?: number;
  readOnly: boolean;
  onChange: (value: string) => void;
  onSave: () => void;
}) {
  const parentRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;

  useLayoutEffect(() => {
    const parent = parentRef.current;
    if (!parent) return;
    const saved = tab && positions.get(tab);
    const view = new EditorView({
      scrollTo: saved?.scroll,
      selection: saved && { anchor: Math.min(value.length, saved.anchor), head: Math.min(value.length, saved.head) },
      parent,
      doc: value,
      extensions: [
        basicSetup,
        editorTheme,
        syntaxHighlighting(syntaxTheme),
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(externalUpdate))) onChangeRef.current(update.state.doc.toString());
        }),
        EditorView.domEventHandlers({
          keydown: (event) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
              event.preventDefault();
              onSaveRef.current();
              return true;
            }
            return false;
          },
        }),
      ],
    });
    editorRef.current = view;
    let active = true;
    void languageForFile(filePath).then((support) => {
      if (active && support) view.dispatch({ effects: StateEffect.appendConfig.of(support) });
    });
    return () => {
      active = false;
      editorRef.current = null;
      if (tab) {
        const { anchor, head } = view.state.selection.main;
        positions.set(tab, { scroll: view.scrollSnapshot(), anchor, head });
      }
      view.destroy();
    };
  }, [filePath, readOnly, tab]);

  useEffect(() => {
    const view = editorRef.current;
    if (!view || view.state.doc.toString() === value) return;
    const anchor = Math.min(view.state.selection.main.anchor, value.length);
    const head = Math.min(view.state.selection.main.head, value.length);
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value },
      selection: { anchor, head }, annotations: externalUpdate.of(true) });
  }, [value]);

  useEffect(() => {
    const view = editorRef.current;
    if (!view || !line || (tab && positions.has(tab))) return;
    const targetLine = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines));
    const offset = Math.min(Math.max(0, (column ?? 1) - 1), targetLine.length);
    const position = targetLine.from + offset;
    view.dispatch({
      selection: { anchor: position },
      effects: EditorView.scrollIntoView(position, { y: "center" }),
    });
    view.focus();
  }, [line, column, tab]);

  return <div ref={parentRef} className="code-editor" />;
}

async function languageForFile(filePath: string) {
  const fileName = filePath.split(/[\\/]/).at(-1) ?? filePath;
  const extension = /\.([^.]+)$/.exec(fileName)?.[1]?.toLowerCase();
  if (["md", "markdown", "mdown", "mkd"].includes(extension ?? "")) {
    return (await import("@codemirror/lang-markdown")).markdown();
  }
  if (extension === "go") return (await import("@codemirror/lang-go")).go();
  if (["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"].includes(extension ?? "")) {
    return (await import("@codemirror/lang-javascript")).javascript({
      jsx: ["jsx", "tsx"].includes(extension ?? ""),
      typescript: ["ts", "tsx", "mts", "cts"].includes(extension ?? ""),
    });
  }
  if (["json", "jsonc", "jsonl"].includes(extension ?? "")) return (await import("@codemirror/lang-json")).json();
  if (["css", "scss", "less"].includes(extension ?? "")) return (await import("@codemirror/lang-css")).css();
  if (["html", "htm", "xhtml", "vue"].includes(extension ?? "")) return (await import("@codemirror/lang-html")).html();
  if (["py", "pyi", "pyw"].includes(extension ?? "")) return (await import("@codemirror/lang-python")).python();
  return null;
}
