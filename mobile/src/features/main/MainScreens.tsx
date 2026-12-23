import { mainSessionId, runtimeSwitches } from "@zotigo/shared/runtimeSwitches";
import { useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Switch, View } from "react-native";
import { useNavigation, useNavigationState, type NavigationState } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import ChartColumn from "lucide-react-native/icons/chart-column";
import ListChecks from "lucide-react-native/icons/list-checks";
import Sparkles from "lucide-react-native/icons/sparkles";
import { t } from "@zotigo/shared/i18n/index";
import { initialMainChange, initialMainPicker, mainInboxControl, mainRuntimePicker, type MainSlot, type RuntimeOption } from "@zotigo/shared/mainRuntime";
import { mainAccessOptions, type MainAccess, type MainSettingsChange } from "@zotigo/shared/mainAgent";
import { approvalPolicyLabel } from "@zotigo/shared/approvalPolicy";
import { RuntimePicker } from "../../components/RuntimePicker";
import { RuntimeSwitchCancel, RuntimeSwitchError, useRuntimeSwitchStep, type PendingSwitch } from "../../components/RuntimeHandoff";
import { BottomSheet, ChoiceRow } from "../../components/BottomSheet";
import { Action, IconButton, ListGroup, ListRow, Loading, Notice, Screen, Section, colors, space } from "../../components/ui";
import type { Routes } from "../../navigation";
import { useMainLaunchPreference } from "../../platform/preferences";
import { MainLaunchContext, useDaemon } from "../../platform/context";
import { useLocale } from "../../platform/i18n";
import { useCatalogLoad, useMutation } from "../catalog/hooks";
export { MainTasksScreen, MainUsageScreen } from "./MainReports";

export function MainEntry({ settings = false }: { settings?: boolean }) {
  const client = useDaemon();
  const nav = useNavigation<NativeStackNavigationProp<Routes>>();
  const action = useMutation();
  const health = useCatalogLoad(useCallback((signal: AbortSignal) => client.health(signal), [client]), false, client);
  const features = health.data?.features;
  const selected = useNavigationState((state: NavigationState<Routes>) => {
    const route = state.routes[state.index];
    return route?.name === "MainTasks" || route?.name === "MainUsage" ||
      (route?.name === "Conversation" && route.params && "main" in route.params && route.params.main);
  });
  const launch = useContext(MainLaunchContext);
  const pref = useMainLaunchPreference(client.connection.id);
  const open = (automatic = false) => action.run(async () => {
    const id = await client.openMainAgent();
    if (!action.isCurrent() || (automatic && launch?.current !== client)) return;
    if (launch) launch.current = null;
    nav.navigate("Conversation", { id, title: t("main.name"), main: true });
  });
  useEffect(() => {
    if (settings || launch?.current !== client || action.busy) return;
    if (health.error || pref.error || (health.data && !features?.includes("main_agent")) || (pref.ready && !pref.enabled)) {
      launch.current = null;
      return;
    }
    if (pref.ready && features?.includes("main_agent")) {
      void open(true).finally(() => { if (launch.current === client) launch.current = null; });
    }
  }, [client, health.data, health.error, pref.ready, pref.enabled, pref.error, settings, launch, action.busy]);
  if (settings) return features?.includes("main_agent_settings")
    ? <ListRow icon={Sparkles} title={t("main.name")} onPress={() => nav.navigate("MainSettings")} />
    : null;
  if (!features?.includes("main_agent")) return null;
  return <View style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}>
    <ListGroup style={selected ? { backgroundColor: colors.selected } : undefined}>
      <ListRow icon={Sparkles} title={t("main.name")} onPress={() => void open()} chevron={false} disabled={action.busy}
        accessory={<View style={{ flexDirection: "row" }}>
          <IconButton icon={ListChecks} label={t("main.tasks")} onPress={() => nav.navigate("MainTasks")} />
          <IconButton icon={ChartColumn} label={t("main.usage")} onPress={() => nav.navigate("MainUsage")} />
        </View>} />
    </ListGroup>
    {!!action.error && <Notice error text={action.error} />}
  </View>;
}

export function MainSettingsScreen() {
  useLocale();
  const client = useDaemon();
  const action = useMutation();
  const pref = useMainLaunchPreference(client.connection.id);
  const profiles = useCatalogLoad(useCallback(() => client.profiles(undefined, "global"), [client]));
  const switches = runtimeSwitches(client);
  const handoff = useSyncExternalStore(switches.subscribe, switches.snapshot).get(mainSessionId);
  const switching = handoff?.phase === "running";
  // Refresh on completion even if this screen was reopened during the switch.
  const settings = useCatalogLoad(useCallback((signal: AbortSignal) => client.mainSettings(signal), [client, switching]));
  const settingsColumn = useRef<View>(null);
  const [picker, choose] = useState<MainSlot>();
  const [access, setAccess] = useState<MainAccess>();
  const [pending, setPending] = useState<PendingSwitch>();
  const closePicker = () => {
    choose(undefined);
    setPending(undefined);
  };
  const data = settings.data;
  useEffect(() => {
    void switches.reconcile(mainSessionId, handoff, data?.current_runtime, () => client.session(mainSessionId));
  }, [client, data?.current_runtime, handoff, switches]);
  const models = useCatalogLoad(useCallback(async () => {
    if (!data?.runtime_selection) return undefined;
    return (await client.modelCatalog()).agents.find(a => a.id === "codex")?.models ?? [];
  }, [client, data?.runtime_selection]));
  const save = (patch: MainSettingsChange) => action.run(async () => {
    try {
      await client.changeMainSettings(patch);
    } finally {
      // A transport failure may follow a committed change. Only retry the read.
      if (action.isCurrent()) await settings.refresh();
    }
  });
  const current = data && mainRuntimePicker(data, "initial", profiles.data?.profiles ?? [], models.data ?? []);
  const step = useRuntimeSwitchStep({
    id: mainSessionId, pending,
    current: current?.label ?? "",
    disabled: action.busy || switching || !data?.enabled || !data.current_runtime,
    onBack: pending?.recovery ? closePicker : () => setPending(undefined),
    onClose: closePicker,
  });
  if (!data || !current) return <Screen>{settings.error ? <>
    <Notice error text={settings.error} />
    <Action label={t("app.retry2")} onPress={settings.refresh} />
  </> : <Loading />}</Screen>;
  const labels = { initial: t("main.profile"), review: t("main.reviewProfile"), context: t("main.contextProfile") };
  const choices = (slot: MainSlot) => mainRuntimePicker(data, slot, profiles.data?.profiles ?? [], models.data ?? []);
  const initial = picker === "initial" && !current.switching && !data.current_profile
    ? initialMainPicker(data, models.data ?? []) : null;
  const catalogHint = data.runtime_selection && !models.data?.length
    ? t(models.data === undefined && !models.error ? "main.codexLoading" : "main.codexUnavailable") : "";
  const select = (option: RuntimeOption) => {
    if ("switch_runtime" in option.change) {
      setPending({ label: option.label, target: option.change.switch_runtime });
      return;
    }
    closePicker();
    void save(option.change);
  };
  const inbox = mainInboxControl(data);
  const toggle = (key: "enabled" | "review_enabled" | "context_enabled" | "inbox_enabled" | "tracking_enabled", label: string, disabled = key !== "enabled" && !data.enabled) =>
    <ListRow title={label} titleLines={0} accessory={<Switch accessibilityLabel={label} value={!!data[key]}
      disabled={action.busy || switching || disabled}
      onValueChange={value => {
        if (key === "enabled" && value && data.choose_initial_approval) setAccess(mainAccessOptions[0]);
        else void save({ [key]: value });
      }} />} />;
  const profile = (key: MainSlot) => <ListRow title={labels[key]} subtitle={choices(key).label}
    disabled={action.busy || switching || (!profiles.data && !models.data?.length) || (key !== "initial" && !data.enabled)} onPress={() => choose(key)} />;
  const error = action.error || settings.error || profiles.error || models.error || pref.error;
  return <Screen>
    {!!error && <Notice error text={error} />}
    {handoff?.phase === "failed" && (
      <RuntimeSwitchError state={handoff} disabled={action.busy || !data.enabled} onDismiss={() => switches.dismiss(mainSessionId)}
        onRecover={recovery => {
          choose("initial");
          setPending({ ...handoff, recovery });
        }} />
    )}
    {!!(settings.error || profiles.error || models.error) && <Action label={t("app.retry2")} onPress={() => {
      void profiles.refresh();
      void models.refresh();
      void settings.refresh();
    }} />}
    <View ref={settingsColumn} collapsable={false} style={{ gap: space.md }}>
      <Section title={client.connection.name} footer={[t("main.enableHelp"), catalogHint].filter(Boolean).join(" ")}>
        <ListGroup>
          {toggle("enabled", t("main.enable"))}
          {current.switching || data.current_profile ? <ListRow title={labels.initial} subtitle={current.label} /> : profile("initial")}
          {switching
            ? <ListRow title={t("runtime.switchingTo", { model: handoff.label })} titleLines={0}
                right={<ActivityIndicator color={colors.muted} />}
                accessory={<RuntimeSwitchCancel id={mainSessionId} state={handoff} />} />
            : data.enabled && current.switching && current.options.length > 0 &&
              <ListRow title={t("main.switchRuntime")} titleLines={0} disabled={action.busy} onPress={() => choose("initial")} />}
        </ListGroup>
      </Section>
      {data.enabled && <Section footer={t("mobile.mainLaunchHelp")}>
        <ListGroup><ListRow title={t("main.launch")} titleLines={0} accessory={<Switch
          accessibilityLabel={t("main.launch")} disabled={!pref.ready} value={pref.enabled} onValueChange={pref.setEnabled} />} /></ListGroup>
      </Section>}
      {data.context_enabled !== undefined && <Section footer={t("main.contextHelp") + " " + t("main.contextProfileHelp")}>
        <ListGroup>{toggle("context_enabled", t("main.contextEnable"))}{profile("context")}</ListGroup>
      </Section>}
      {data.context_enabled !== undefined && data.tracking_enabled !== undefined && <Section footer={t("main.trackingHelp")}>
        <ListGroup>{toggle("tracking_enabled", t("main.trackingEnable"), !data.enabled || !data.context_enabled)}</ListGroup>
      </Section>}
      {inbox && <Section footer={inbox.help}>
        <ListGroup>{toggle("inbox_enabled", t("main.inboxEnable"), inbox.disabled)}</ListGroup>
      </Section>}
      <Section footer={t(data.task_followup_review ? "main.reviewHelpFollowup"
        : data.default_dispatch_notify ? "main.reviewHelp" : "main.reviewHelpLegacy") + " " + t("main.reviewProfileHelp")}>
        <ListGroup>{toggle("review_enabled", t("main.reviewEnable"))}{profile("review")}</ListGroup>
      </Section>
    </View>
    {access && data.choose_initial_approval && <BottomSheet visible anchorRef={settingsColumn}
      title={t("main.initialAccess")} onClose={() => setAccess(undefined)}>
      <Section title={t("main.confirmAccess", { host: client.connection.name })}>
        {mainAccessOptions.map(policy => <ChoiceRow key={policy} title={approvalPolicyLabel(policy)}
          selected={access === policy} onPress={() => setAccess(policy)}
          subtitle={t(policy === "bypass_permissions" ? "main.fullHelp" : "main.autoHelp")} />)}
      </Section>
      <Action block primary label={t("main.enableWithAccess", { access: approvalPolicyLabel(access) })}
        disabled={action.busy} onPress={() => {
          setAccess(undefined);
          void save({ enabled: true, initial_approval_policy: access });
        }} />
    </BottomSheet>}
    {picker && <BottomSheet visible scroll={!initial} anchorRef={settingsColumn} title={picker === "initial" && current.switching ? t("main.switchRuntime") : labels[picker]}
      onClose={closePicker}
      navigation={{ step }}>
      {initial ? <RuntimePicker agents={initial.agents} value={initial.value}
        profiles={profiles.data} profilesLoading={profiles.loading}
        defaultProfileLabel={t("main.defaultProfile")} disabled={action.busy || switching}
        onConfirm={choice => {
          closePicker();
          void save(initialMainChange(choice));
        }} /> : choices(picker).options.map((option, i) =>
        <ChoiceRow key={i} title={option.label}
          selected={"switch_runtime" in option.change ? undefined : option.selected}
          onPress={() => select(option)} />)}
    </BottomSheet>}
  </Screen>;
}
