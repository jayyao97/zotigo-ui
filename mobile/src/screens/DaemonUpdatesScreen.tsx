import { useEffect, useRef, useState } from "react";
import { Alert, AppState } from "react-native";
import { useIsFocused } from "@react-navigation/native";
import { t } from "@zotigo/shared/i18n/index";
import { branchCommit, validBranchName, updateLabel, type AffectedBackgroundTask, type UpdateChannel, type UpdateStatus } from "@zotigo/shared/updates";
import { SettingsPage } from "../components/SettingsLayout";
import { BottomSheet, ChoiceRow } from "../components/BottomSheet";
import { Action, ListGroup, ListRow, Loading, Notice, Section, TextField, errorText } from "../components/ui";
import { useDaemon } from "../platform/context";
import { useLocale } from "../platform/i18n";
import type { DaemonClient } from "../core/client";
import {
  UpdateAlreadyRunning,
  UpdateCancelled,
  UpdateMismatch,
  UpdateWaitCancelled,
  KnownFailures,
  activeUpdatePhase,
  followUpdate,
  refused,
  runDaemonUpdate,
  updateButtonAction,
  updatesUnsupported,
} from "../core/daemonUpdates";

const STALE_CHECK_MS = 4 * 60 * 60 * 1000;
/** While the screen is open, an update started elsewhere (Desktop) shows up within this. */
const IDLE_READ_MS = 15_000;

function confirmInterrupt(tasks: AffectedBackgroundTask[]) {
  const sessions = [...new Set(tasks.map((task) => task.session_title || task.session_id))].join("\n");
  return new Promise<boolean>((resolve) =>
    Alert.alert(t("updates.title"), `${t("updates.interruptBackgroundTitle")}\n${sessions}`, [
      { text: t("updates.later"), style: "cancel", onPress: () => resolve(false) },
      { text: t("updates.interruptAndUpgrade"), style: "destructive", onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }),
  );
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
// Per connection, for as long as it lives, so reopening the screen still
// shows a mismatch this device found.
const failures = new WeakMap<DaemonClient, KnownFailures>();
const failuresFor = (client: DaemonClient) => {
  let known = failures.get(client);
  if (!known) failures.set(client, (known = new KnownFailures()));
  return known;
};

/**
 * The connected daemon's version and its in-app update, following Desktop's
 * daemon steps. Only the daemon: the app itself updates through its own
 * distribution channel.
 */
export function DaemonUpdatesScreen() {
  useLocale();
  const client = useDaemon();
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  const [status, setStatus] = useState<UpdateStatus>();
  const [error, setError] = useState("");
  const [unsupported, setUnsupported] = useState(false);
  // Actions stay disabled until the first read (and its automatic check) is done, as on Desktop.
  const [opening, setOpening] = useState(true);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [branchName, setBranchName] = useState<string>();
  const branch = branchName?.trim() ?? "";
  const valid = validBranchName(branch);
  const [choosingChannel, setChoosingChannel] = useState(false);
  const [readRevision, setReadRevision] = useState(0);
  const alive = useRef(true);
  // The update run started here; hiding the screen ends it for good (coming
  // back quickly does not revive it: the screen's reads take over).
  const run = useRef<{ stopped: boolean } | undefined>(undefined);
  // The automatic check runs at most once per visit.
  const autoChecked = useRef(false);
  useEffect(() => {
    alive.current = true;
    const subscription = AppState.addEventListener("change", (state) => setForeground(state === "active"));
    return () => { alive.current = false; subscription.remove(); };
  }, []);
  const live = () => alive.current && !client.signal.aborted;
  const known = failuresFor(client);
  useEffect(() => {
    if (focused && foreground) return;
    if (run.current) run.current.stopped = true;
  }, [focused, foreground]);

  // The one status reader while the screen is shown and no action of its own
  // (check, channel, update) is in progress, as Desktop's
  // card: reads on open, focus and return to the foreground, follows an
  // update in progress (from here or Desktop) every two seconds and shows
  // the daemon's phase as reported, and otherwise looks again now and then.
  // One request at a time. Only an update run from this screen is verified
  // against the version it prepared (as Desktop's own run is).
  useEffect(() => {
    // After an error (two minutes without the daemon, say) nothing is read
    // until Refresh; that also clears the error.
    if (!focused || !foreground || busy || unsupported || error) return;
    let stopped = false;
    const gone = () => stopped || !live();
    const seen = (value: UpdateStatus) => { if (!gone()) setStatus(value); };
    const read = async () => {
      const value = await client.updates("status");
      if (gone()) throw new UpdateCancelled();
      return value;
    };
    const following = {
      request: client.updates,
      onStatus: seen,
      onReconnecting: setReconnecting,
      stopped: gone,
    };
    void (async () => {
      try {
        let value = await read();
        seen(value);
        // A result older than four hours is checked again, once per visit,
        // only when nothing is under way (as on Desktop). The check is an
        // action like any other: while it runs the screen is busy, this
        // reader stops, and the next one starts from a fresh read.
        const elapsed = Date.now() - Date.parse(value.checked_at ?? "");
        if (!autoChecked.current) {
          autoChecked.current = true;
          if (["idle", "completed", "failed"].includes(value.phase) && !(elapsed <= STALE_CHECK_MS)) {
            void perform(async () => setStatus(await client.updates("check")));
            return;
          }
        }
        setOpening(false);
        for (;;) {
          if (activeUpdatePhase(value)) {
            value = await followUpdate(following, (s) => !activeUpdatePhase(s));
            seen(value);
          }
          await sleep(IDLE_READ_MS);
          if (gone()) return;
          try {
            value = await read();
          } catch (err) {
            // A passing network failure between looks is retried next time;
            // a clear answer (403, 404, 501…) is reported.
            if (refused(err) || err instanceof UpdateCancelled) throw err;
            continue;
          }
          seen(value);
        }
      } catch (err) {
        if (gone() || err instanceof UpdateCancelled) return;
        if (updatesUnsupported(err)) setUnsupported(true);
        else setError(errorText(err));
        setReconnecting(false);
      }
    })();
    return () => { stopped = true; setReconnecting(false); };
  }, [client, focused, foreground, busy, unsupported, readRevision, !!error]);

  async function perform(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (err) {
      // Another client's update in progress is simply followed by the reader.
      if (!live() || err instanceof UpdateCancelled || err instanceof UpdateAlreadyRunning) return;
      // A cancelled wait shows as "ready" again: the update stays prepared.
      if (err instanceof UpdateWaitCancelled) return;
      if (updatesUnsupported(err)) setUnsupported(true);
      else setError(errorText(err));
    } finally {
      if (live()) {
        setBusy(false);
        setOpening(false);
        // A fast check can batch both busy transitions. Restart the reader
        // even when React never committed the busy state.
        setReadRevision((value) => value + 1);
      }
    }
  }

  const update = () =>
    perform(async () => {
      const token = { stopped: false };
      run.current = token;
      known.clear();
      setRunning(true);
      const stopped = () => token.stopped || !live();
      try {
        // The phase row shows the result as the daemon reports it
        // ("completed", or "ready" after a cancelled wait); only a version
        // mismatch needs saying, since the daemon reports that as completed.
        await runDaemonUpdate({
          request: client.updates,
          expectedCommit: branchCommit(status),
          confirmInterrupt,
          onStatus: (value) => { if (!stopped()) setStatus(value); },
          onReconnecting: (value) => { if (!stopped()) setReconnecting(value); },
          stopped,
        });
      } catch (err) {
        if (err instanceof UpdateMismatch) {
          known.record(err.status, err);
          if (!stopped()) setStatus(err.status);
          return;
        }
        throw err;
      } finally {
        if (run.current === token) run.current = undefined;
        if (live()) { setRunning(false); setReconnecting(false); }
      }
    });
  const check = () => perform(async () => setStatus(await client.updates("check", { expectedCommit: branchCommit(status) })));
  // Cancelling only applies while the update waits for running work. The
  // flow running here then reports it; otherwise the watcher sees "ready".
  // One cancel at a time. The daemon accepts it and answers still "waiting";
  // its worker returns to "ready" a moment later. The button stays disabled
  // until the reader (or the update flow) sees the phase leave "waiting".
  const [cancelling, setCancelling] = useState(false);
  useEffect(() => {
    if (status?.phase !== "waiting") setCancelling(false);
  }, [status?.phase]);
  const cancel = () => {
    if (cancelling) return;
    setCancelling(true);
    // The accepted reply is only a receipt (the daemon answers "waiting"
    // either way); the reads that keep running show the phase change.
    void client.updates("cancel").catch((err) => {
      if (live()) { setCancelling(false); setError(errorText(err)); }
    });
  };
  const changeChannel = (channel: UpdateChannel) => {
    setChoosingChannel(false);
    if (channel === status?.channel) {
      if (channel.startsWith("branch:")) void check();
      return;
    }
    void perform(async () => {
      setStatus(await client.updates("channel", { channel }));
      // Changing the channel only looks; it never installs.
      setStatus(await client.updates("check"));
    });
  };
  const readAgain = () => setError("");

  if (unsupported)
    return <SettingsPage><Notice text={t("mobileUi.updatesUnsupported")} /></SettingsPage>;
  if (!status && !error) return <Loading />;
  const action = updateButtonAction(status);
  // A completion on the wrong version stays a failure while the daemon reports it.
  const failure = status && known.get(status);
  const phase = status && (failure ? t("updates.phase.failed")
    : status.phase === "idle" && status.checked_at ? t("updates.checked") : t(`updates.phase.${status.phase}`));
  const available = status?.target
    ? t("updates.available", { version: updateLabel(status)! })
    : status?.checked_at ? t("updates.latest") : t("updates.unchecked");
  const locked = busy || opening || running || (!!status && activeUpdatePhase(status));
  // The watcher stops after an error (or two minutes without the daemon); reading again restarts it.
  const stalled = !!error && !busy && !running;
  return (
    <SettingsPage>
      {status && (
        <Section title={t("updates.daemon", { host: client.connection.name })} footer={t("updates.daemonHelp")}>
          <ListGroup>
            <ListRow
              title={status.version}
              subtitle={`${status.commit.slice(0, 12)}${status.custom ? ` · ${t("updates.custom")}` : ""}`}
            />
            <ListRow
              title={t("updates.channel")}
              subtitle={status.channel.includes(":") ? status.channel.slice(7) : t("updates.channelHelp")}
              value={status.channel.includes(":") ? t(status.channel.startsWith("paired:") ? "updates.paired" : "updates.git") : t(status.channel === "stable" ? "updates.stable" : "updates.development")}
              disabled={locked}
              onPress={() => { setBranchName(undefined); setChoosingChannel(true); }}
            />
            <ListRow title={phase!} subtitle={available} />
          </ListGroup>
        </Section>
      )}
      {status?.branch_build && <Notice text={t("updates.branchBuild")} />}
      {status?.channel.includes(":") && <Notice text={t("updates.branchHelp")} />}
      {branchCommit(status) && action === "update" && !locked && <Action label={t("updates.recheck")} onPress={() => void check()} />}
      {reconnecting && <Notice text={t("updates.reconnecting")} />}
      {status?.error && status.phase === "failed" && <Notice text={status.error} error />}
      {failure && <Notice text={failure.message} error />}
      <Notice text={error} error />
      {stalled && <Action label={t("mobile.refresh")} onPress={readAgain} />}
      {!stalled && action === "cancel" && <Action label={t("updates.cancel")} disabled={cancelling} onPress={cancel} />}
      {!stalled && action === "update" && <Action primary label={t("updates.now")} disabled={busy || opening} onPress={() => void update()} />}
      {!stalled && action === "check" && <Action label={t("updates.check")} disabled={busy || opening} onPress={() => void check()} />}
      <BottomSheet visible={choosingChannel} title={t(branchName !== undefined ? "updates.git" : "updates.channel")}
        back={branchName !== undefined ? { label: t("updates.channel"), onPress: () => setBranchName(undefined) } : undefined}
        onClose={() => setChoosingChannel(false)}>
        {status?.branch_updates && branchName === undefined && (
          <ChoiceRow title={t("updates.git")} subtitle={t("updates.branchHelp")} disabled={locked}
            onPress={() => setBranchName(status.channel.startsWith("branch:") ? status.channel.slice(7) : "")} />
        )}
        {branchName !== undefined && <>
          <TextField label={t("updates.branch")} placeholder={t("updates.branchPlaceholder")}
            value={branchName} onChangeText={setBranchName} autoFocus spellCheck={false} autoComplete="off"
            returnKeyType="go" onSubmitEditing={() => { if (valid && !locked) changeChannel(`branch:${branch}`); }} />
          {branch && !valid ? <Notice error text={t("updates.invalidBranch")} /> : <Notice text={t("updates.branchHelp")} />}
          <Action primary label={t("updates.checkBranch")} disabled={locked || !valid}
            onPress={() => changeChannel(`branch:${branch}`)} />
        </>}
        {branchName === undefined && (["stable", "development"] as const).map((channel) => (
          <ChoiceRow
            key={channel}
            title={t(channel === "stable" ? "updates.stable" : "updates.development")}
            selected={status?.channel === channel}
            onPress={() => changeChannel(channel)}
          />
        ))}
      </BottomSheet>
    </SettingsPage>
  );
}
