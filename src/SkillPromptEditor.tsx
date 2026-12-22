import { useLocale } from "./i18n";
import { t, getLocale } from "../shared/i18n/index";
import { ListChecks, MessageSquare, Quote } from "lucide-react";
import { mentionTokens, shortMentionTitle, type MentionToken } from "../shared/attention";
import { useId, useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { minimalSetup } from "codemirror";
import { Annotation, Compartment, EditorState, Prec } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, ViewPlugin, type ViewUpdate, placeholder } from "@codemirror/view";
import { editorSkillTokens } from "../shared/skillCommands";
import { composerWordPosition } from "./composerWordMovement";

const externalChange = Annotation.define<boolean>();

export type SkillPromptEditorHandle = { focus: (options?: FocusOptions) => void };
class SkillWidget extends WidgetType {
  constructor(readonly name: string) { super(); }
  readonly locale = getLocale();
  eq(other: SkillWidget) { return this.name === other.name && this.locale === other.locale; }
  toDOM() {
    const span = document.createElement("span");
    span.className = "inline-skill-token";
    const icon = document.createElement("span");
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "✧ ";
    const label = document.createElement("span");
    label.className = "inline-skill-name";
    label.textContent = this.name;
    span.append(icon, label);
    span.setAttribute("aria-label", t("skillPromptEditor.skill", { p0: this.name }));
    return span;
  }
}
class MentionWidget extends WidgetType {
  ignoreEvent() { return false; }
  constructor(readonly token: MentionToken, readonly icons: string) { super(); }
  readonly locale = getLocale();
  eq(other: MentionWidget) {
    return this.token.href === other.token.href && this.token.label === other.token.label && this.locale === other.locale;
  }
  toDOM() {
    const { kind, label } = this.token;
    const span = document.createElement("span");
    span.className = "inline-mention";
    span.spellcheck = false;
    const type = t(`desk.${kind}`);
    span.title = label ? type + " · " + label : type;
    span.setAttribute("role", "img");
    span.setAttribute("aria-label", span.title);
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(icon.namespaceURI, "use");
    use.setAttribute("href", "#" + this.icons + "-" + kind);
    icon.append(use);
    const text = document.createElement("span");
    text.textContent = shortMentionTitle(label) || type;
    span.append(icon, text);
    return span;
  }
}
function promptDecorations(names: string[], icons: string) {
  const decorate = (view: EditorView) => {
    const text = view.state.doc.toString();
    return Decoration.set([
      ...editorSkillTokens(text, names).map(token =>
        Decoration.replace({ widget: new SkillWidget(token.name) }).range(token.from, token.to)),
      ...mentionTokens(text).map(token =>
        Decoration.replace({ widget: new MentionWidget(token, icons) }).range(token.from, token.to)),
    ], true);
  };
  const plugin = ViewPlugin.fromClass(class {
    decorations;
    constructor(view: EditorView) { this.decorations = decorate(view); }
    update(update: ViewUpdate) { if (update.docChanged) this.decorations = decorate(update.view); }
  }, { decorations: instance => instance.decorations });
  return [plugin, EditorView.atomicRanges.of(view => view.plugin(plugin)?.decorations ?? Decoration.none)];
}
export function SkillPromptEditor(props: {
  ref?: Ref<SkillPromptEditorHandle>;
  value: string;
  skills: string[];
  placeholder: string;
  autoFocus?: boolean;
  onChange: (value: string, caret?: number, skills?: string[]) => void;
  onCaretChange: (caret: number) => void;
  onHeightChange?: () => void;
  onKeyDown: (event: globalThis.KeyboardEvent) => void;
  onPaste: (event: globalThis.ClipboardEvent) => void;
}) {
  const locale = useLocale();
  const icons = useId();
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const focusRequested = useRef(false);
  const current = useRef(props); current.current = props;
  const knownSkills = useRef(new Set(props.skills));
  for (const name of props.skills) knownSkills.current.add(name);
  const compartment = useRef(new Compartment());
  const labels = useRef(new Compartment());
  useImperativeHandle(props.ref, () => ({ focus: () => { focusRequested.current = true; editor.current?.focus(); } }), []);
  useEffect(() => {
    const p = current.current;
    const view = new EditorView({ parent: host.current!, state: EditorState.create({ doc: p.value, selection: { anchor: p.value.length }, extensions: [
      minimalSetup, EditorView.lineWrapping,
      labels.current.of([placeholder(p.placeholder), EditorView.contentAttributes.of({ "aria-label": p.placeholder, "aria-multiline": "true", role: "textbox", spellcheck: "true" })]),
      compartment.current.of(promptDecorations([...knownSkills.current], icons)),
      Prec.highest(EditorView.domEventHandlers({
        keydown(event, view) {
          if (event.isComposing || event.keyCode === 229) return false;
          const mac = /Mac|iPhone|iPad/.test(navigator.platform);
          const wordModifier = mac ? event.altKey && !event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey && !event.altKey;
          if (wordModifier && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
            const forward = event.key === "ArrowRight";
            const range = view.state.selection.main;
            const head = !event.shiftKey && !range.empty ? (forward ? range.to : range.from) : composerWordPosition(view.state.doc.toString(), range.head, forward, [...knownSkills.current]);
            view.dispatch({ selection: { anchor: event.shiftKey ? range.anchor : head, head }, scrollIntoView: true, userEvent: "select" });
            event.preventDefault();
            return true;
          }
          current.current.onKeyDown(event); return event.defaultPrevented;
        },
        paste(event) { current.current.onPaste(event); return event.defaultPrevented; },
      })),
      EditorView.updateListener.of(update => {
        if (update.docChanged && !update.transactions.some(transaction => transaction.annotation(externalChange))) current.current.onChange(update.state.doc.toString(), update.state.selection.main.head, [...new Set(editorSkillTokens(update.state.doc.toString(), [...knownSkills.current]).map(token => token.name))]);
        if (update.selectionSet || update.docChanged) current.current.onCaretChange(update.state.selection.main.head);
      }),
    ] }) });
    editor.current = view;
    p.onCaretChange(p.value.length);
    if (p.autoFocus || focusRequested.current) view.focus();
    let height = host.current!.clientHeight;
    const observer = new ResizeObserver(() => {
      const next = host.current?.clientHeight ?? height;
      if (next !== height) { height = next; current.current.onHeightChange?.(); }
    });
    observer.observe(host.current!);
    return () => { observer.disconnect(); view.destroy(); editor.current = null; };
  }, []);
  useEffect(() => {
    const view = editor.current;
    if (!view) return;
    const before = view.state.doc.toString();
    if (before !== props.value) {
      // Preserve the suffix and caret when a slash command is replaced in the middle.
      let from = 0; while (from < before.length && from < props.value.length && before[from] === props.value[from]) from++;
      let oldEnd = before.length, newEnd = props.value.length;
      while (oldEnd > from && newEnd > from && before[oldEnd - 1] === props.value[newEnd - 1]) { oldEnd--; newEnd--; }
      view.dispatch({ changes: { from, to: oldEnd, insert: props.value.slice(from, newEnd) }, selection: { anchor: newEnd }, annotations: externalChange.of(true) });
    }
  }, [props.value]);
  const skillsKey = JSON.stringify(props.skills);
  useEffect(() => {
    editor.current?.dispatch({ effects: compartment.current.reconfigure(promptDecorations([...knownSkills.current], icons)) });
  }, [skillsKey, locale]);
  useEffect(() => {
    editor.current?.dispatch({ effects: labels.current.reconfigure([placeholder(props.placeholder), EditorView.contentAttributes.of({ "aria-label": props.placeholder, "aria-multiline": "true", role: "textbox", spellcheck: "true" })]) });
  }, [props.placeholder]);
  return <>
    <svg aria-hidden width="0" height="0" style={{ position: "absolute" }}>
      <defs>
        <MessageSquare id={icons + "-session"} size={14} />
        <ListChecks id={icons + "-task"} size={14} />
        <Quote id={icons + "-message"} size={14} />
      </defs>
    </svg>
    <div className="skill-prompt-editor" ref={host} />
  </>;
}
