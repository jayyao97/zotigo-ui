import { useLocale } from "./i18n";
import { t } from "../shared/i18n/index";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CircleAlert, Check, X } from "lucide-react";

type ToastKind = "info" | "error";
type ToastAction = { label: string; run: () => void };
type ToastItem = { action?: ToastAction; id: number; text: string; kind: ToastKind };
const ToastContext = createContext<(text: string, kind?: ToastKind, action?: ToastAction) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  useLocale();
  const [items, setItems] = useState<ToastItem[]>([]);
  const sequence = useRef(0);
  const show = useCallback((text: string, kind: ToastKind = "info", action?: ToastAction) => {
    const item = { id: ++sequence.current, text, kind, action };
    setItems((current) => [...current.filter((entry) => entry.text !== text), item].slice(-3));
  }, []);
  const dismiss = useCallback((id: number) => setItems((current) => current.filter((item) => item.id !== id)), []);
  return <ToastContext.Provider value={show}>
    {children}
    {createPortal(<div className="app-toasts" aria-label={t("app.notifications")}>{items.map((item) => <Toast key={item.id} item={item} dismiss={dismiss} />)}</div>, document.body)}
  </ToastContext.Provider>;
}

function Toast({ item, dismiss }: { item: ToastItem; dismiss: (id: number) => void }) {
  useLocale();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const remaining = useRef(item.kind === "error" || item.action ? 7000 : 4000);
  useEffect(() => {
    if (hovered || focused) return;
    const started = Date.now();
    const timer = window.setTimeout(() => dismiss(item.id), remaining.current);
    return () => { window.clearTimeout(timer); remaining.current = Math.max(0, remaining.current - (Date.now() - started)); };
  }, [hovered, focused, dismiss, item.id]);
  return <div className={`app-toast ${item.kind}`} role={item.kind === "error" ? "alert" : "status"}
    onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
    onFocus={() => setFocused(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
    {item.kind === "error" ? <CircleAlert size={17} /> : <Check size={17} />}
    <span>{item.text}{item.action && <> <button className="archive-toast-link" onClick={() => { dismiss(item.id); item.action?.run(); }}>{item.action.label}</button></>}</span>
    <button type="button" aria-label={t("toast.dismissNotification")} onClick={() => dismiss(item.id)}><X size={16} /></button>
  </div>;
}
