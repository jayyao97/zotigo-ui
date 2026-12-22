import { useEffect, useId, useState } from "react";
import { CircleAlert, LoaderCircle, X } from "lucide-react";
import { t } from "../shared/i18n/index";
import type { MainRuntime, MainSettings } from "../shared/mainAgent";
import {
  handoffExplanation, handoffOptions, handoffTarget, handoffTargetLabel, mainSessionId,
  runtimeFailureText, runtimeSwitches, stripHandoff,
  type HandoffPreview, type HandoffStrategy, type RuntimeSwitch,
} from "../shared/runtimeSwitches";
import { useClient } from "./ClientContext";
import { ConfirmActionDialog } from "./ConfirmActionDialog";

export interface SwitchRequest {
  id: string;
  label: string;
  target: MainRuntime;
  // Capture availability when the picker opens. A health refresh must never
  // turn a failed preview into an implicit legacy switch.
  choice: boolean;
  retry?: HandoffStrategy;
}

export function RuntimeHandoffDialog({ request, inbox, disabled, onClose, onConfirm }: {
  request: SwitchRequest;
  inbox?: boolean;
  disabled?: boolean;
  onClose: () => void;
  onConfirm: (target: MainRuntime) => void;
}) {
  const { api } = useClient();
  const name = useId();
  const { id, label, target, choice, retry } = request;
  const main = id === mainSessionId;
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [prepared, setPrepared] = useState<{ request: SwitchRequest; preview: HandoffPreview; settings?: MainSettings }>();
  const [method, setMethod] = useState<HandoffStrategy>(retry && retry !== "direct" ? retry : "source");
  useEffect(() => {
    if (!choice) return;
    let live = true;
    void Promise.all([api.previewSessionRuntime(id, target), main ? api.mainSettings() : undefined]).then(
      ([preview, settings]) => {
        if (!live) return;
        if (main && !settings?.enabled) setFailed(true);
        else setPrepared({ request, preview, settings });
      },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [api, choice, id, target, main, request, attempt]);

  const { preview, settings } = prepared?.request === request ? prepared : {};
  const followers = settings && ((settings.context_enabled && !settings.context_profile && !settings.context_codex)
    || (settings.review_enabled && !settings.review_profile && !settings.review_codex));
  const description = !choice
    ? t(main ? "main.switchHelp" : "runtime.switchHelp") + (main && inbox ? " " + t("main.inboxSwitch") : "")
    : preview ? handoffExplanation(preview, main, settings?.inbox_enabled, !!followers) : failed ? t("handoff.previewFailed") : t("handoff.loading");
  return <ConfirmActionDialog destructive={false} busy={false}
    title={t("main.switchTitle", { model: handoffTargetLabel(label, preview) })}
    description={description} action={t(failed ? "handoff.retry" : "main.switchAction")}
    confirmDisabled={disabled || (choice && !preview && !failed)} onCancel={onClose}
    onConfirm={() => {
      if (!choice) onConfirm(target);
      else if (preview) onConfirm(handoffTarget(preview, preview.mode === "direct" ? "direct" : method));
      else if (failed) { setFailed(false); setAttempt(value => value + 1); }
    }}>
    {preview?.mode === "direct" && <p className="archive-workspace-copy">
      {t("mobile.runtimeCurrent")} · {preview.source_label}
    </p>}
    {preview?.mode === "summary" && <fieldset className="handoff-options">
      <legend>{t("handoff.method")}</legend>
      {handoffOptions(preview).map(({ strategy, title, detail }) => (
        <label key={strategy}>
          <input type="radio" name={name} value={strategy} checked={method === strategy}
            onChange={() => setMethod(strategy)} />
          <span><strong>{title}</strong><small>{detail}</small></span>
        </label>
      ))}
      {retry && method !== "existing_context" && <p className="archive-workspace-copy">{t("handoff.retryWarning")}</p>}
    </fieldset>}
  </ConfirmActionDialog>;
}

export function RuntimeHandoffStatus({ id, state, remoteRunning, recover }: {
  id: string;
  state?: RuntimeSwitch;
  remoteRunning?: boolean;
  recover?: (request: SwitchRequest) => void;
}) {
  const { api } = useClient();
  const switches = runtimeSwitches(api);
  if (state?.phase === "running" || remoteRunning) {
    const running = state?.phase === "running" ? state : undefined;
    const operation = running?.operationId;
    return <div className="timeline-divider handoff-progress" role="status">
      <LoaderCircle className="attachment-spinner" size={15} aria-hidden />
      <span>{running ? t("runtime.switchingTo", { model: running.label }) : t("runtime.switching")}</span>
      {operation && <button type="button" disabled={running.cancelling}
        onClick={() => void switches.cancel(id, operation, () => api.cancelSessionRuntime(id, operation))}>
        {t(running.cancelling ? "handoff.cancelling" : "handoff.cancel")}
      </button>}
      {running?.cancelFailed && <span>{t("handoff.cancelFailed")}</span>}
    </div>;
  }
  if (!state) return null;
  const retry = (same: boolean) => recover?.({
    id, label: state.label, target: stripHandoff(state.target), choice: true,
    retry: same ? state.target.handoff?.strategy : undefined,
  });
  return <div className="handoff-notice">
    <CircleAlert size={17} aria-hidden />
    <div>
      <div role="alert">{runtimeFailureText(state)}</div>
      {recover && (state.reason === "failed" || state.reason === "changed") && <div className="handoff-recovery">
        <button type="button" className="handoff-reselect" onClick={() => retry(false)}>{t("handoff.reselect")}</button>
        {state.reason === "failed" && <button type="button" onClick={() => retry(true)}>{t("handoff.retry")}</button>}
      </div>}
      {state.reason === "failed" && state.error && <details>
        <summary>{t("handoff.details")}</summary>{state.error}
      </details>}
    </div>
    <button type="button" className="handoff-dismiss" aria-label={t("app.dismiss")} onClick={() => switches.dismiss(id)}>
      <X size={15} aria-hidden />
    </button>
  </div>;
}
