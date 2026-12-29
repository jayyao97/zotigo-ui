import { useLayoutEffect, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { ChevronDown } from "lucide-react";
import { t } from "../shared/i18n";
import type { DisplayItem } from "../shared/zotigod";
import { workLink } from "../shared/workLinks";

// Previewed messages belong to another session. Never resolve its files or
// images against the current workspace. Route web and work links via the app.
const previewComponents: Components = {
  table: ({ children }) => <div className="preview-table"><table>{children}</table></div>,
  img: ({ alt }) => <em>{alt || t("markdownImage.image")}</em>,
  a: ({ href, children }) => href && (/^(https?:\/\/|mailto:)/i.test(href) || workLink(href))
    ? <a href={href}>{children}</a> : <>{children}{href && <code> ({href})</code>}</>,
};

// A plain status such as "[status]: failed" parses as a link definition.
// Preserve it when the whole document would otherwise disappear.
function preserveTaskText() {
  return (tree: { children: { type: string }[] }, file: { toString(): string }) => {
    if (tree.children.length && tree.children.every(node => node.type === "definition")) {
      const paragraph = { type: "paragraph", children: [{ type: "text", value: file.toString() }] };
      tree.children = [paragraph];
    }
  };
}

export function PreviewText({ text, task = false }: { text: string; task?: boolean }) {
  return (
    <div className="markdown-copy work-markdown">
      <ReactMarkdown remarkPlugins={task ? [remarkGfm, preserveTaskText, remarkBreaks] : [remarkGfm]} components={previewComponents}>{text}</ReactMarkdown>
    </div>
  );
}

export function useFoldableProse(content: string | DisplayItem, enabled = true) {
  const body = useRef<HTMLDivElement>(null);
  const [foldable, setFoldable] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // Only condense prose. Keep questions, reminders and structured results visible.
  useLayoutEffect(() => {
    const copy = body.current?.querySelector(".markdown-copy");
    const first = copy?.firstElementChild;
    if (!enabled || !copy || !first ||
        copy.querySelector(":scope > :not(p), img, .markdown-image-status") || /[?？]/.test(copy.textContent ?? "")) {
      setFoldable(false);
      return;
    }
    if (copy.childElementCount > 1) {
      setFoldable(true);
      return;
    }
    const measure = () => {
      const line = parseFloat(window.getComputedStyle(first).lineHeight);
      setFoldable(first.scrollHeight > line * 2 + 1);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(first);
    return () => observer.disconnect();
  }, [enabled, content]);

  const folded = foldable && !expanded;
  return {
    foldable, expanded, toggle: () => setExpanded(value => !value),
    bodyProps: { ref: body, "data-folded": folded, onFocusCapture: () => folded && setExpanded(true) },
  };
}

export function TaskSummary({ text }: { text: string }) {
  const { foldable, expanded, toggle, bodyProps } = useFoldableProse(text);
  return <div className="task-summary">
    <div className="foldable-prose" {...bodyProps}><PreviewText task text={text} /></div>
    {foldable && <button type="button" className="summary-toggle" aria-expanded={expanded} onClick={toggle}>
      {t(expanded ? "common.collapse" : "common.expand")}<ChevronDown size={13} aria-hidden />
    </button>}
  </div>;
}

export function Disclosure({ label, children, meta }: { label: string; children: React.ReactNode; meta?: React.ReactNode }) {
  return <details className="task-disclosure">
    <summary><ChevronDown size={14} aria-hidden/>{label}{meta}</summary>
    <div>{children}</div>
  </details>;
}

export function TaskRequirements({ goal, instruction, handoff, acceptance, title }: {
  goal?: string; instruction?: string; handoff?: string; acceptance?: string; title?: string;
}) {
  const fields = [
    { label: t("panel.goal"), text: goal },
    { label: t("main.instruction"), text: instruction },
    { label: t("main.handoff"), text: handoff },
    { label: t("main.criteria"), text: acceptance },
  ].filter((field): field is { label: string; text: string } => !!field.text);
  if (!fields.length) return title ? <Disclosure label={t("work.sources", {count: 1})}>{title}</Disclosure> : null;
  const label = fields.length === 1 ? fields[0].label : t(acceptance ? "panel.requirements" : "main.handoff");
  return <Disclosure label={label}>
    {title && <b>{title}</b>}
    {fields.map(field => <div className="task-field" key={field.label}>
      {fields.length > 1 && <b>{field.label}</b>}
      <PreviewText task text={field.text} />
    </div>)}
  </Disclosure>;
}
