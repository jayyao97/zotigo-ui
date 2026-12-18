import { useCallback, useContext, useEffect, useState } from "react";
import { Switch, View } from "react-native";
import { useNavigation, useNavigationState, type NavigationState } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import ChartColumn from "lucide-react-native/icons/chart-column";
import ListChecks from "lucide-react-native/icons/list-checks";
import Sparkles from "lucide-react-native/icons/sparkles";
import { t } from "@zotigo/shared/i18n/index";
import type { MainSettingsChange } from "@zotigo/shared/mainAgent";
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

type ProfileKey = "initial_profile" | "review_profile" | "context_profile";

export function MainSettingsScreen() {
  useLocale();
  const client = useDaemon();
  const action = useMutation();
  const pref = useMainLaunchPreference(client.connection.id);
  const settings = useCatalogLoad(useCallback((signal: AbortSignal) => client.mainSettings(signal), [client]));
  const profiles = useCatalogLoad(useCallback(() => client.profiles(undefined, "global"), [client]));
  const [picker, choose] = useState<ProfileKey>();
  const data = settings.data;
  const save = (patch: MainSettingsChange) => action.run(async () => {
    try {
      await client.changeMainSettings(patch);
    } finally {
      // A transport failure may follow a committed change. Only retry the read.
      if (action.isCurrent()) await settings.refresh();
    }
  });
  if (!data) return <Screen>{settings.error ? <>
    <Notice error text={settings.error} />
    <Action label={t("app.retry2")} onPress={settings.refresh} />
  </> : <Loading />}</Screen>;
  const labels = { initial_profile: t("main.profile"), review_profile: t("main.reviewProfile"), context_profile: t("main.contextProfile") };
  const fallback = (key: ProfileKey) => t(key === "initial_profile" ? "main.defaultProfile" : "main.followProfile");
  const toggle = (key: "enabled" | "review_enabled" | "context_enabled", label: string) =>
    <ListRow title={label} titleLines={0} accessory={<Switch accessibilityLabel={label} value={!!data[key]}
      disabled={action.busy || (key !== "enabled" && !data.enabled)} onValueChange={value => save({ [key]: value })} />} />;
  const profile = (key: ProfileKey) => <ListRow title={labels[key]} subtitle={data[key] || fallback(key)}
    disabled={action.busy || !profiles.data || (key !== "initial_profile" && !data.enabled)} onPress={() => choose(key)} />;
  const error = action.error || settings.error || profiles.error || pref.error;
  return <Screen>
    {!!error && <Notice error text={error} />}
    {!!(settings.error || profiles.error) && <Action label={t("app.retry2")} onPress={() => {
      void profiles.refresh();
      void settings.refresh();
    }} />}
    <Section title={client.connection.name} footer={t("main.enableHelp")}>
      <ListGroup>
        {toggle("enabled", t("main.enable"))}
        {data.current_profile ? <ListRow title={t("main.profile")} subtitle={data.current_profile} /> : profile("initial_profile")}
      </ListGroup>
    </Section>
    {data.enabled && <Section footer={t("mobile.mainLaunchHelp")}>
      <ListGroup><ListRow title={t("main.launch")} titleLines={0} accessory={<Switch
        accessibilityLabel={t("main.launch")} disabled={!pref.ready} value={pref.enabled} onValueChange={pref.setEnabled} />} /></ListGroup>
    </Section>}
    {data.context_enabled !== undefined && <Section footer={t("main.contextHelp") + " " + t("main.contextProfileHelp")}>
      <ListGroup>{toggle("context_enabled", t("main.contextEnable"))}{profile("context_profile")}</ListGroup>
    </Section>}
    <Section footer={t("main.reviewHelp") + " " + t("main.reviewProfileHelp")}>
      <ListGroup>{toggle("review_enabled", t("main.reviewEnable"))}{profile("review_profile")}</ListGroup>
    </Section>
    {picker && <BottomSheet visible title={labels[picker]} onClose={() => choose(undefined)}>
      {["", ...(profiles.data?.profiles.map(p => p.name) ?? [])].map(name =>
        <ChoiceRow key={name} title={name || fallback(picker)} selected={name === (data[picker] ?? "")}
          onPress={() => { choose(undefined); void save({ [picker]: name }); }} />)}
    </BottomSheet>}
  </Screen>;
}
