import { profileLabel } from "../../shared/modelSettings";
import { stateLabel } from "../../shared/i18n/display";
import { useLocale } from "../i18n";
import { t } from "../../shared/i18n/index";
import type { ModelFavoritesControl } from "../modelFavorites";
import { ArrowLeft, ArrowUpRight, Bot, CheckCircle2, CircleAlert, Folder, MessageSquare, PanelLeft, Plus, RefreshCw, Save, Settings2, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { createPortal } from "react-dom";
import { defaultFeishuCOTDomain, canConfigureChannelGroup, channelGroupName, channelProgressDetails, type ChannelConnection, type ChannelConnectionInput, type ChannelConversation, type ChannelConversationInput, type ChannelGroup, type ChannelSender, type ChannelRuntime } from "../../shared/channels";
import type { DesktopConversation, DesktopProject, DesktopWorkspace } from "../../shared/clientTypes";
import type { AgentCatalogEntry, RuntimeProfile, ZotigoSession } from "../../shared/zotigod";
import { useClient } from "../ClientContext";
import { ConfirmActionDialog } from "../ConfirmActionDialog";
import { useToast } from "../Toast";
import { ProjectDisclosureIcon } from "../SidebarDisclosureIcons";
import { SidebarCollapse } from "../SidebarCollapse";
import { WorkspaceSessionList } from "../WorkspaceSessionList";
import { ChannelDefaultRuntime, ChannelRuntimePicker, runtimeLabel } from "./ChannelRuntimeSetting";
import { SearchableSelect, type SearchableOption } from "../SearchableSelect";

const defaultApprovalInstructions = "Only auto-approve actions necessary for the request that are reversible and confined to the bound workspace. Request owner approval for destructive changes, credential access, external publishing or messaging, permission changes, and ambiguity with material impact.";
// Saves only aliases with both a name and a target; a half-filled row is a draft.
export const completeBindAliases = (aliases: NonNullable<ChannelConnectionInput["bind_aliases"]>) =>
  aliases.map((alias) => ({ name: alias.name.trim(), target: alias.target.trim(), ...(alias.runtime ? { runtime: alias.runtime } : {}) })).filter((alias) => alias.name && alias.target);
const emptyConnection = (): ChannelConnectionInput => ({ provider: "feishu", name: t("channelsPage.feishu"), app_id: "", app_secret: "", enabled: false, allow_chat_ids: [], agent_instructions: "", approval_instructions: defaultApprovalInstructions, approval_policy: "auto", review_all_tools: true, progress_mode: "auto", progress_detail: "brief", bind_aliases: [] });
const connectionInput = (connection: ChannelConnection): ChannelConnectionInput => ({ provider: "feishu", name: connection.name, app_id: connection.app_id, enabled: connection.enabled, allow_chat_ids: [], agent_instructions: connection.agent_instructions, approval_instructions: connection.approval_instructions, approval_policy: connection.approval_policy || "auto", review_all_tools: connection.review_all_tools, progress_mode: connection.progress_mode, cot_domain: connection.cot_domain, default_runtime: connection.default_runtime ?? undefined,
  // Only daemons that report these settings can store them. A level this
  // client does not know is left out, so the daemon keeps it.
  ...(connection.progress_detail ? { ...(connection.progress_detail_unrecognized ? {} : { progress_detail: connection.progress_detail }), bind_aliases: connection.bind_aliases ?? [] } : {}) });
const conversationInput = (conversation: ChannelConversation): ChannelConversationInput => ({ display_name: channelGroupName([conversation], conversation.chat_id), runtime_mode: conversation.runtime_mode, session_strategy: conversation.session_strategy, session_id: conversation.session_id ?? "", workspace_id: conversation.workspace_id ?? "", enabled: conversation.enabled, sender_policy: conversation.sender_policy ?? "selected", allowed_sender_ids: conversation.allowed_sender_ids, agent: conversation.agent, profile_name: conversation.profile_name, model: conversation.model, reasoning_effort: conversation.reasoning_effort, agent_instructions_mode: conversation.agent_instructions_mode, agent_instructions: conversation.agent_instructions, approval_instructions_mode: conversation.approval_instructions_mode, approval_instructions: conversation.approval_instructions, approval_policy: conversation.approval_policy || "", review_all_tools: conversation.review_all_tools ?? undefined, progress_detail: conversation.progress_detail_unrecognized ? undefined : conversation.progress_detail ?? "" });
function groupRuntimeDraft(conversation: ChannelConversation): ChannelConversationInput {
  const draft = conversationInput(conversation);
  const runtime = conversation.runtime_override;
  return runtime ? { ...draft, agent: runtime.agent, profile_name: runtime.profile_name ?? "", model: runtime.model ?? "", reasoning_effort: runtime.reasoning_effort ?? "" } : draft;
}

// The select value standing for a level this client does not know, left unchanged on save.
const unrecognizedLevel = "__unrecognized";

// An older daemon saves the rest of the connection and ignores these settings.
export function droppedGroupCommandSettings(input: ChannelConnectionInput, saved: ChannelConnection): boolean {
  return saved.progress_detail === undefined && ((input.bind_aliases?.length ?? 0) > 0 || (input.progress_detail !== undefined && input.progress_detail !== "brief"));
}

function assertRuntimeSaved(input: ChannelConversationInput, saved: ChannelConversation) {
  if (saved.session_strategy !== input.session_strategy) throw new Error(t("channelsPage.thisZotigodVersionDoesNotSupportSharedChannel"));
  if ((saved.sender_policy ?? "selected") !== input.sender_policy) throw new Error(t("channelsPage.thisZotigodVersionDoesNotSupportChannelSender"));
  if (input.runtime_mode && saved.runtime_mode !== input.runtime_mode && !saved.session_id) throw new Error(t("channelsPage.runtimeUnsupported"));
  if (input.runtime_override) {
    const expected = input.runtime_override, actual = saved.runtime_override;
    if (expected.agent !== actual?.agent || (expected.profile_name ?? "") !== (actual.profile_name ?? "") ||
        (expected.model ?? "") !== (actual.model ?? "") || (expected.reasoning_effort ?? "") !== (actual.reasoning_effort ?? "")) {
      throw new Error(t("channelsPage.runtimeUnsupported"));
    }
  }
  if (input.runtime_mode === "inherit" || (saved.runtime_source === "session" && saved.session_id)) return;
  if (saved.agent !== input.agent || saved.profile_name !== input.profile_name || saved.model !== input.model || saved.reasoning_effort !== input.reasoning_effort) {
    throw new Error(t("channelsPage.thisZotigodVersionDoesNotSupportChannelRuntime"));
  }
}

interface ChannelsPageProps {
  surfaceActive?: boolean;
  favorites: Omit<ModelFavoritesControl, "select">;
  hostName: string;
  projects: DesktopProject[];
  workspaces: DesktopWorkspace[];
  agents?: AgentCatalogEntry[];
  sessions?: ZotigoSession[];
  sessionCatalog?: DesktopConversation[];
  navigationRoot: HTMLElement;
  navigationButtonRef: RefObject<HTMLButtonElement | null>;
  navigationOpen: boolean;
  sessionVisible: boolean;
  selectedSessionId?: string | null;
  onOpenNavigation: () => void;
  onShowConfiguration: () => void;
  onBack: () => void;
  onOpenSession: (id: string, leaveChannels?: boolean) => Promise<void>;
}

// A Codex Session that started before it had the Channel tools cannot serve a
// group; the daemon rejects binding it.
function lacksChannelTools(session: ZotigoSession | undefined): boolean {
  return session?.agent === "codex" && session.channel_tools_eligible !== true;
}

export function ChannelsPage({ surfaceActive = true, favorites, hostName, projects, workspaces, agents = [], sessions = [], sessionCatalog = [], navigationRoot, navigationButtonRef, navigationOpen, sessionVisible, selectedSessionId, onOpenNavigation, onShowConfiguration, onBack, onOpenSession }: ChannelsPageProps) {
  useLocale();
  const { api } = useClient();
  const mounted = useRef(true);
  const requestVersion = useRef(0);
  const [connections, setConnections] = useState<ChannelConnection[]>([]);
  const [selectedConnectionId, setSelectedConnectionId] = useState("");
  const [creatingConnection, setCreatingConnection] = useState(false);
  const [connectionDraft, setConnectionDraft] = useState<ChannelConnectionInput>(emptyConnection);
  const [groups, setGroups] = useState<ChannelGroup[]>([]);
  const [conversations, setConversations] = useState<ChannelConversation[]>([]);
  const [boundSessionIds, setBoundSessionIds] = useState<Set<string>>(() => new Set());
  const [selectedGroupId, setSelectedGroupId] = useState("");
  const [groupDraft, setGroupDraft] = useState<ChannelConversationInput | null>(null);
  const [groupProjectId, setGroupProjectId] = useState("");
  const [profiles, setProfiles] = useState<RuntimeProfile[]>([]);
  const [defaultProfile, setDefaultProfile] = useState("");
  const [profilesLoading, setProfilesLoading] = useState(false);
  const [showAvailableGroups, setShowAvailableGroups] = useState(false);
  const [collapsedProjectIds, setCollapsedProjectIds] = useState<Set<string>>(() => new Set());
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ChannelConnection | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "error" | "success" }>({ text: "", tone: "error" });
  const status = notice.text;
  const setStatus = (text: string, tone: "error" | "success" = "error") => setNotice({ text, tone });
  const toast = useToast();
  const [groupMembers, setGroupMembers] = useState<ChannelSender[]>([]);
  const [groupMembersError, setGroupMembersError] = useState("");
  const [groupMembersLoading, setGroupMembersLoading] = useState(false);

  const selectedConnection = connections.find((value) => value.id === selectedConnectionId);
  const selectedGroup = groups.find((value) => value.chat_id === selectedGroupId);
  const groupConversation = conversations.find((value) => value.id === selectedGroup?.conversation_id && !value.root_id);
  const selectedConnectionConfig = selectedConnection ? JSON.stringify(connectionInput(selectedConnection)) : "";
  const groupConversationConfig = groupConversation ? JSON.stringify(groupConversation) : "";
  const ownerSenderIDs = selectedConnection?.owner_sender_ids ?? [];
  const runtimeRefreshMs = connections.some((value) => value.status === "starting") ? 1000
    : connections.some((value) => value.enabled) ? 10000 : 0;
  const readyWorkspaces = useMemo(() => workspaces.filter((value) => value.status === "ready"), [workspaces]);
  const visibleWorkspaces = useMemo(() => readyWorkspaces.filter((value) => value.project_id === groupProjectId), [readyWorkspaces, groupProjectId]);
  const workspaceById = useMemo(() => new Map(workspaces.map((value) => [value.id, value])), [workspaces]);
  const sessionTitleById = useMemo(() => new Map(sessionCatalog.map((value) => [value.id, value.title])), [sessionCatalog]);
  // Older daemons neither report nor store progress detail and bind aliases, and
  // silently ignore them on save; only a daemon that reports them can keep them.
  // Daemons report progress detail on every connection. With none to look at,
  // show the settings: an older daemon ignores them, and they hide once saved.
  const editingConnection = creatingConnection ? undefined : selectedConnection;
  const supportsCOTDomain = editingConnection ? editingConnection.cot_domain !== undefined
    : connections.length === 0 || connections.some(connection => connection.cot_domain !== undefined);
  const supportsGroupCommands = creatingConnection || !selectedConnection ? connections.length === 0 || connections.some((value) => value.progress_detail) : Boolean(selectedConnection?.progress_detail);
  // Projects head the groups, each Workspace lists its Sessions beneath it, as in the sidebar.
  const runtimeSessionById = useMemo(() => new Map(sessions.map((session) => [session.id, session])), [sessions]);
  const bindTargetOptions = useMemo<SearchableOption[]>(() => {
    const projectNames = new Map(projects.map((project) => [project.id, project.name]));
    const projectOrder = new Map(projects.map((project, index) => [project.id, index]));
    const sessionsByWorkspace = new Map<string, typeof sessionCatalog>();
    for (const session of sessionCatalog) {
      if (!session.workspace_id || lacksChannelTools(runtimeSessionById.get(session.id))) continue;
      const list = sessionsByWorkspace.get(session.workspace_id);
      if (list) list.push(session); else sessionsByWorkspace.set(session.workspace_id, [session]);
    }
    const workspaces = [...readyWorkspaces].sort((left, right) => (projectOrder.get(left.project_id) ?? projects.length) - (projectOrder.get(right.project_id) ?? projects.length));
    return workspaces.flatMap((workspace) => {
      const project = projectNames.get(workspace.project_id) || t("channelsPage.bindTargetOtherProject");
      return [
        { value: workspace.id, label: workspace.title, detail: t("channelsPage.bindTargetWorkspace", { project }), keywords: [workspace.id], icon: <Folder size={14} aria-hidden="true" />, group: project },
        ...(sessionsByWorkspace.get(workspace.id) ?? []).map((session) => ({ value: session.id, label: session.title.trim() || t("app.newSession"), detail: t("channelsPage.bindTargetSession", { workspace: workspace.title }), keywords: [session.id, workspace.title], icon: <MessageSquare size={14} aria-hidden="true" />, group: project, depth: 1 })),
      ];
    });
  }, [projects, readyWorkspaces, runtimeSessionById, sessionCatalog]);
  // A target outside the list is gone, in a Workspace that is not ready, or a
  // Codex Session without the Channel tools; saved aliases still show it.
  const unlistedBindTarget = (target: string): SearchableOption => {
    const session = sessionCatalog.find((value) => value.id === target);
    const workspace = workspaceById.get(session?.workspace_id ?? target);
    const detail = session && lacksChannelTools(runtimeSessionById.get(session.id)) ? t("channelsPage.bindTargetNoChannelTools")
      : workspace ? t("channelsPage.bindTargetNotReady", { workspace: workspace.title }) : t("channelsPage.bindTargetMissing");
    return { value: target, label: session?.title.trim() || workspace?.title || target, detail, keywords: [target], icon: <CircleAlert size={14} aria-hidden="true" /> };
  };
  const bindTargetOptionsFor = (target: string): SearchableOption[] => !target || bindTargetOptions.some((option) => option.value === target) ? bindTargetOptions
    : [unlistedBindTarget(target), ...bindTargetOptions];
  const connectionUnrecognized = creatingConnection ? undefined : selectedConnection?.progress_detail_unrecognized;
  const bindAliases = connectionDraft.bind_aliases ?? [];
  const setBindAliases = (aliases: NonNullable<ChannelConnectionInput["bind_aliases"]>) => setConnectionDraft({ ...connectionDraft, bind_aliases: aliases });
  const selectedWorkspace = groupDraft?.workspace_id ? workspaceById.get(groupDraft.workspace_id) : undefined;
  // Ownership comes from the catalog, not the cwd: a Workspace session may
  // run in a subdirectory such as code/backend.
  const sessionWorkspaceById = useMemo(() => new Map(sessionCatalog.map((value) => [value.id, value.workspace_id])), [sessionCatalog]);
  const compatibleSessions = useMemo(() => sessions.filter((session) => selectedWorkspace
    && (session.id === groupConversation?.session_id || sessionWorkspaceById.get(session.id) === selectedWorkspace.id)
    && session.approval_policy !== "manual"
    && (session.id === groupConversation?.session_id || (!session.working && (session.state === "created" || session.state === "offline" || session.state === "running")))
    && (session.id === groupConversation?.session_id || !lacksChannelTools(session))
    && (!boundSessionIds.has(session.id) || session.id === groupConversation?.session_id)), [boundSessionIds, groupConversation?.session_id, sessionWorkspaceById, sessions, selectedWorkspace]);
  const supportsRuntimeDefaults = editingConnection ? editingConnection.default_runtime !== undefined
    : connections.length === 0 || connections.some(connection => connection.default_runtime !== undefined);
  const botRuntime = connectionDraft.default_runtime?.agent ? connectionDraft.default_runtime : undefined;
  const boundAlias = selectedConnection?.bind_aliases?.find(alias => alias.name.toLowerCase() === groupConversation?.bind_alias?.toLowerCase() && alias.target === groupDraft?.workspace_id);
  const inheritedRuntime = boundAlias?.runtime ?? selectedConnection?.default_runtime ?? undefined;
  // Keep the new-session default in the draft while previewing an existing session.
  const chosenSession = groupDraft?.session_id ? sessions.find(session => session.id === groupDraft.session_id) : undefined;
  const boundRuntime: ChannelRuntime | undefined = groupDraft?.session_id && groupDraft.session_id === groupConversation?.session_id
    ? groupConversation : chosenSession ? { agent: chosenSession.agent ?? "zotigo", profile_name: chosenSession.profile ?? "", model: chosenSession.model ?? "", reasoning_effort: chosenSession.reasoning_effort ?? "" } : undefined;
  const editedSource = groupDraft?.session_id ? "session" : groupDraft?.runtime_mode === "replace" ? "group"
    : boundAlias?.runtime ? "alias" : selectedConnection?.default_runtime ? "connection" : "workspace";
  const source = groupDraft?.runtime_mode === groupConversation?.runtime_mode && groupDraft?.workspace_id === groupConversation?.workspace_id && groupDraft?.session_id === (groupConversation?.session_id ?? "")
    ? groupConversation?.runtime_source ?? editedSource : editedSource;
  const validRuntime = (runtime?: ChannelRuntime) => runtime?.agent !== "codex" || Boolean(runtime.model && runtime.reasoning_effort);
  const connectionRuntimeValid = validRuntime(botRuntime) && bindAliases.every(alias => !alias.name.trim() || !alias.target.trim() || validRuntime(alias.runtime?.agent ? alias.runtime : undefined));
  const runtimeValid = groupDraft?.runtime_mode === "inherit" || groupDraft?.agent !== "codex" || Boolean(groupDraft.model && groupDraft.reasoning_effort);
  const selectableGroupMembers = useMemo(() => {
    const byID = new Map(groupMembers.map((member) => [member.id, member]));
    for (const id of groupDraft?.allowed_sender_ids ?? []) {
      if (!byID.has(id)) byID.set(id, { id });
    }
    return [...byID.values()];
  }, [groupMembers, groupDraft?.allowed_sender_ids]);
  const topicsByChat = useMemo(() => {
    const values = new Map<string, ChannelConversation[]>();
    for (const conversation of conversations) {
      if (conversation.chat_type !== "group" || !conversation.root_id) continue;
      values.set(conversation.chat_id, [...(values.get(conversation.chat_id) ?? []), conversation]);
    }
    for (const entries of values.values()) entries.sort((left, right) => Date.parse(right.last_activity_at) - Date.parse(left.last_activity_at));
    return values;
  }, [conversations]);

  async function loadConnectionData(connectionId: string) {
    if (!connectionId) return { groups: [] as ChannelGroup[], conversations: [] as ChannelConversation[], boundSessionIds: new Set<string>(), warning: "" };
    // Group discovery materializes each rootless configuration record. Read the
    // conversations afterwards so a newly discovered group is immediately editable.
    let nextGroups: ChannelGroup[] = [];
    let warning = "";
    try {
      nextGroups = await api.listChannelGroups(connectionId);
    } catch (error) {
      warning = error instanceof Error ? t("channelsPage.couldNotRefreshFeishuGroups", { p0: error.message }) : t("channelsPage.couldNotRefreshFeishuGroups2");
    }
    const allConversations = await api.listChannelConversations();
    const nextConversations = allConversations.filter((conversation) => conversation.connection_id === connectionId);
    const knownChatIDs = new Set(nextGroups.map((group) => group.chat_id));
    for (const conversation of nextConversations) {
      if (conversation.chat_type !== "group" || conversation.root_id || knownChatIDs.has(conversation.chat_id)) continue;
      nextGroups.push({ chat_id: conversation.chat_id, chat_mode: conversation.chat_mode, name: channelGroupName(nextConversations, conversation.chat_id), available: false, conversation_id: conversation.id, session_strategy: conversation.session_strategy, session_id: conversation.session_id, workspace_id: conversation.workspace_id, enabled: conversation.enabled, sender_policy: conversation.sender_policy ?? "selected", allowed_sender_ids: conversation.allowed_sender_ids, agent: conversation.agent, profile_name: conversation.profile_name, model: conversation.model, reasoning_effort: conversation.reasoning_effort });
    }
    return { groups: nextGroups, conversations: nextConversations, boundSessionIds: new Set(allConversations.flatMap((conversation) => conversation.session_id ? [conversation.session_id] : [])), warning };
  }
  async function load(preferredConnection?: string, showConnection = false) {
    const request = ++requestVersion.current;
    const nextConnections = await api.listChannelConnections();
    if (request !== requestVersion.current) return;
    const requested = preferredConnection ?? selectedConnectionId;
    const connectionId = nextConnections.some((value) => value.id === requested) ? requested : nextConnections[0]?.id ?? "";
    const data = await loadConnectionData(connectionId);
    if (request !== requestVersion.current) return;
    setConnections(nextConnections); setSelectedConnectionId(connectionId); if (showConnection) setCreatingConnection(false); setSelectedGroupId(""); setShowAvailableGroups(false); setCollapsedProjectIds(new Set()); setCollapsedGroupIds(new Set()); setGroups(data.groups); setConversations(data.conversations); setBoundSessionIds(data.boundSessionIds);
    setStatus(data.warning);
  }
  async function selectConnection(id: string) {
    const request = ++requestVersion.current;
    const data = await loadConnectionData(id);
    if (request !== requestVersion.current) return;
    setSelectedConnectionId(id); setCreatingConnection(false); setSelectedGroupId(""); setShowAvailableGroups(false); setCollapsedProjectIds(new Set()); setCollapsedGroupIds(new Set()); setGroups(data.groups); setConversations(data.conversations); setBoundSessionIds(data.boundSessionIds);
    setStatus(data.warning);
  }
  async function refreshGroups() {
    if (!selectedConnectionId) return;
    const request = ++requestVersion.current;
    const data = await loadConnectionData(selectedConnectionId);
    if (request !== requestVersion.current) return;
    setGroups(data.groups); setConversations(data.conversations); setBoundSessionIds(data.boundSessionIds);
    if (data.warning) setStatus(data.warning);
  }

  useEffect(() => {
    let active = true;
    void load().catch((error: Error) => { if (active) setStatus(error.message); });
    return () => { active = false; requestVersion.current++; };
  }, [api]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let active = true;
    setProfiles([]);
    setDefaultProfile("");
    if (!surfaceActive || !selectedWorkspace) { setProfilesLoading(false); return () => { active = false; }; }
    setProfilesLoading(true);
    void Promise.resolve().then(() => api.getProfiles(selectedWorkspace.root_path)).then((response) => {
      if (!active) return;
      setProfiles(response.profiles);
      setDefaultProfile(response.default_profile);
    }).catch(() => { if (active) { setProfiles([]); setDefaultProfile(""); } }).finally(() => { if (active) setProfilesLoading(false); });
    return () => { active = false; };
  }, [api, surfaceActive, selectedWorkspace?.id, selectedWorkspace?.root_path]);
  useEffect(() => {
    if (!runtimeRefreshMs) return;
    let active = true;
    let timer = 0;
    const refreshRuntime = async () => {
      const version = requestVersion.current;
      try {
        const latest = await api.listChannelConnections();
        if (!active || version !== requestVersion.current) return;
        const byId = new Map(latest.map(connection => [connection.id, connection]));
        setConnections(current => current.map(connection => {
          const runtime = byId.get(connection.id);
          if (!runtime) return connection;
          return { ...connection, status: runtime.status, last_error: runtime.last_error, bot_open_id: runtime.bot_open_id,
            bot_name: runtime.bot_name, owner_sender_ids: runtime.owner_sender_ids, cot_available: runtime.cot_available };
        }));
      } catch { /* keep the last runtime state */ }
      finally { if (active) timer = window.setTimeout(refreshRuntime, runtimeRefreshMs); }
    };
    timer = window.setTimeout(refreshRuntime, runtimeRefreshMs === 1000 ? 500 : runtimeRefreshMs);
    return () => { active = false; window.clearTimeout(timer); };
  }, [api, runtimeRefreshMs]);
  useEffect(() => { if (!creatingConnection) setConnectionDraft(selectedConnection ? connectionInput(selectedConnection) : emptyConnection()); }, [creatingConnection, selectedConnectionId, selectedConnectionConfig]);
  useEffect(() => {
    if (!groupConversation || !selectedConnection) { setGroupDraft(null); setGroupProjectId(""); return; }
    const draft = groupRuntimeDraft(groupConversation);
    setGroupDraft(draft);
    setGroupProjectId(draft.workspace_id ? workspaceById.get(draft.workspace_id)?.project_id ?? "" : "");
  }, [groupConversationConfig, selectedConnectionId, workspaceById]);
  useEffect(() => {
    let active = true;
    setGroupMembers([]);
    setGroupMembersError("");
    if (!selectedConnectionId || !selectedGroupId || groupDraft?.sender_policy !== "selected") return () => { active = false; };
    setGroupMembersLoading(true);
    void Promise.resolve().then(() => api.listChannelGroupMembers(selectedConnectionId, selectedGroupId)).then((members) => {
      if (active) setGroupMembers(members);
    }).catch((error: Error) => {
      if (active) setGroupMembersError(error.message);
    }).finally(() => { if (active) setGroupMembersLoading(false); });
    return () => { active = false; };
  }, [api, selectedConnectionId, selectedGroupId, groupDraft?.sender_policy]);

  const run = (operation: () => Promise<void>, onError?: () => void) => { setBusy(true); setStatus(""); void operation().catch((error: Error) => { if (mounted.current) { setStatus(error.message); onError?.(); } }).finally(() => { if (mounted.current) setBusy(false); }); };
  // Sessions open from the sidebar, where the configuration notice may be hidden behind the session.
  const openSession = (id: string, leaveChannels?: boolean) => { setBusy(true); setStatus(""); void onOpenSession(id, leaveChannels).catch((error: Error) => toast(error.message, "error")).finally(() => { if (mounted.current) setBusy(false); }); };
  const chooseGroup = (group: ChannelGroup) => { setStatus(""); setCreatingConnection(false); setSelectedGroupId(group.chat_id); onShowConfiguration(); };
  const reconcileGroup = (saved: ChannelConversation) => {
    setConversations((values) => values.map((value) => value.id === saved.id ? saved : value));
    setBoundSessionIds((values) => {
      const next = new Set(values);
      if (groupConversation?.session_id) next.delete(groupConversation.session_id);
      if (saved.session_id) next.add(saved.session_id);
      return next;
    });
    setGroups((values) => values.map((value) => value.chat_id === saved.chat_id ? { ...value, session_strategy: saved.session_strategy, session_id: saved.session_id, workspace_id: saved.workspace_id, enabled: saved.enabled, sender_policy: saved.sender_policy, allowed_sender_ids: saved.allowed_sender_ids, agent: saved.agent, profile_name: saved.profile_name, model: saved.model, reasoning_effort: saved.reasoning_effort } : value));
    setGroupDraft(groupRuntimeDraft(saved));
    setGroupProjectId(saved.workspace_id ? workspaceById.get(saved.workspace_id)?.project_id ?? "" : "");
  };
  const saveConnection = async () => {
    const input = { ...connectionDraft, allow_chat_ids: [] };
    if (input.bind_aliases) input.bind_aliases = completeBindAliases(input.bind_aliases);
    if (!input.app_secret) delete input.app_secret;
    // Omission preserves a domain changed on another device while this form was open.
    if (!supportsCOTDomain || input.cot_domain?.trim() === editingConnection?.cot_domain) delete input.cot_domain;
    if (editingConnection?.default_runtime && !input.default_runtime) input.default_runtime = {};
    const saved = editingConnection
      ? await api.updateChannelConnection(editingConnection.id, input)
      : await api.createChannelConnection(input);
    await load(saved.id, true);
    if (input.cot_domain?.trim() && saved.cot_domain === undefined) throw new Error(t("channelsPage.cotDomainUnsupported"));
    if ((input.default_runtime?.agent || input.bind_aliases?.some(alias => alias.runtime)) && saved.default_runtime === undefined) throw new Error(t("channelsPage.runtimeUnsupported"));
    if (droppedGroupCommandSettings(input, saved)) throw new Error(t("channelsPage.groupCommandsUnsupported"));
    setStatus(t("channelsPage.connectionSaved"), "success");
  };
  const saveGroup = async () => {
    if (!selectedGroup || !groupConversation || !groupDraft) return;
    const { agent, profile_name, model, reasoning_effort } = groupDraft;
    const override = boundRuntime && groupDraft.runtime_mode === "replace" ? { agent, profile_name, model, reasoning_effort } : undefined;
    const input = { ...groupDraft, ...(override && { runtime_override: override }), ...(boundRuntime && { agent: boundRuntime.agent, profile_name: boundRuntime.profile_name ?? "", model: boundRuntime.model ?? "", reasoning_effort: boundRuntime.reasoning_effort ?? "" }), display_name: selectedGroup.name || selectedGroup.chat_id, session_id: groupDraft.session_strategy === "shared" ? groupDraft.session_id : "", enabled: true };
    const saved = await api.updateChannelConversation(groupConversation.id, input);
    try {
      assertRuntimeSaved(input, saved);
    } catch (compatibilityError) {
      try {
        const restored = await api.updateChannelConversation(groupConversation.id, { ...conversationInput(groupConversation), runtime_override: groupConversation.runtime_override });
        reconcileGroup(restored);
      } catch {
        await refreshGroups();
        throw new Error(t("channelsPage.thisZotigodVersionDoesNotSupportChannelRuntime2"));
      }
      throw compatibilityError;
    }
    reconcileGroup(saved);
    setStatus(t("channelsPage.groupConnected"), "success");
  };
  const topicModeGroup = selectedGroup?.chat_mode === "topic";
  const unconnectedGroups = groups.filter((group) => !group.enabled || !group.workspace_id);
  const connectedProjectGroups = projects.map((project) => ({
    project,
    groups: groups.filter((group) => group.enabled && workspaceById.get(group.workspace_id ?? "")?.project_id === project.id),
  })).filter((entry) => entry.groups.length > 0);
  const disconnectedWorkspaceGroups = groups.filter((group) => group.enabled && group.workspace_id && !workspaceById.has(group.workspace_id));
  const toggleCollapsed = (setter: typeof setCollapsedProjectIds, id: string) => setter((values) => {
    const next = new Set(values);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const renderGroup = (group: ChannelGroup) => {
    const workspace = group.workspace_id ? workspaceById.get(group.workspace_id) : undefined;
    const groupBinding = conversations.find((conversation) => conversation.id === group.conversation_id);
    const previousTopics = topicsByChat.get(group.chat_id) ?? [];
    const topics = group.session_strategy === "shared" && groupBinding?.session_id
      ? [{ ...groupBinding, display_name: t("channelsPage.sharedSession") }, ...previousTopics] : previousTopics;
    const open = !collapsedGroupIds.has(group.chat_id);
    return <section className="workspace-group channels-chat-group" key={group.chat_id}>
      <div className="workspace-row-shell">
        <button type="button" className="workspace-collapse-button" aria-label={`${open ? t("common.collapse") : t("common.expand")} ${group.name || group.chat_id}`} title={`${open ? t("common.collapse") : t("common.expand")} ${group.name || group.chat_id}`} aria-expanded={open} onClick={() => toggleCollapsed(setCollapsedGroupIds, group.chat_id)}><ProjectDisclosureIcon open={open} /></button>
        <button type="button" className={`workspace-row ${!sessionVisible && group.chat_id === selectedGroupId ? "selected" : ""}`} aria-expanded={open} title={workspace?.title ?? (!group.available ? t("channelsPage.noLongerAvailable") : t("channelsPage.notConnected"))} onClick={() => toggleCollapsed(setCollapsedGroupIds, group.chat_id)}><span>{group.name || group.chat_id}</span></button>
        <div className="workspace-row-actions"><button type="button" disabled={busy || !canConfigureChannelGroup(group)} aria-label={t("channelsPage.configure", { p0: group.name || group.chat_id })} title={t("channelsPage.groupSettings")} onClick={() => chooseGroup(group)}><Settings2 size={13} strokeWidth={1.8} /></button></div>
      </div>
      {group.enabled && topics.length > 0 && <SidebarCollapse open={open}><WorkspaceSessionList className="channels-chat-conversations" revealIndex={sessionVisible ? topics.findIndex((conversation) => conversation.session_id === selectedSessionId) : -1}>{topics.map((conversation) => <div className={`sidebar-session channels-conversation-item ${sessionVisible && conversation.session_id === selectedSessionId ? "selected" : ""}`} key={conversation.id}><button disabled={busy || !conversation.session_id} onClick={() => conversation.session_id && openSession(conversation.session_id)}><span className="sidebar-session-title"><span>{conversation.display_name || t("channelsPage.topic", { p0: conversation.root_id!.slice(-8) })}</span></span></button>{conversation.session_id && <div className="sidebar-session-actions"><button disabled={busy} type="button" aria-label={t("channelsPage.openInSessions")} title={t("channelsPage.openInSessions")} onClick={() => openSession(conversation.session_id!, true)}><ArrowUpRight size={12} /></button></div>}</div>)}</WorkspaceSessionList></SidebarCollapse>}
    </section>;
  };
  const renderAvailableGroup = (group: ChannelGroup) => <button disabled={busy || !canConfigureChannelGroup(group)} className={`channels-nav-row ${group.chat_id === selectedGroupId ? "is-active" : ""}`} key={group.chat_id} onClick={() => chooseGroup(group)}><MessageSquare size={15} /><span className="channels-nav-copy"><strong>{group.name || group.chat_id}</strong><small>{!group.available ? t("channelsPage.noLongerAvailable") : t("channelsPage.notConnected")}</small></span></button>;

  const navigation = <nav className="channels-browser" aria-label={t("channelsPage.channelConnectionsAndGroups")}>
    <header className="channels-browser-header"><button className="channels-back-button" type="button" onClick={onBack}><ArrowLeft size={14} /><span>{t("channelsPage.back")}</span></button><button className="channels-new-button" disabled={busy} aria-label={t("channelsPage.newConnection")} onClick={() => { setStatus(""); setCreatingConnection(true); setSelectedGroupId(""); setConnectionDraft(emptyConnection()); onShowConfiguration(); }}><Plus size={14} /><span>{t("channelsPage.new")}</span></button></header>
    <div className="channels-sidebar-heading"><span>{t("settingsPage.connections")}</span></div>
    {connections.map((connection) => <button disabled={busy} key={connection.id} aria-pressed={connection.id === selectedConnectionId && !selectedGroupId} className={`channels-nav-row ${connection.id === selectedConnectionId && !selectedGroupId ? "is-active" : ""}`} onClick={() => { setCreatingConnection(false); setSelectedGroupId(""); onShowConfiguration(); run(() => selectConnection(connection.id)); }}><Bot size={16} /><span className="channels-nav-copy"><strong>{connection.name}</strong><small>{t("channelsPage.feishu2")}{" "}{stateLabel(connection.status)}</small></span><i className={`channel-status ${connection.status}`} /></button>)}
    {selectedConnection && <>
      <div className="project-section-heading channels-project-heading"><span className="sidebar-section-title">{t("app.projects")}</span><div><button type="button" disabled={busy} aria-label={t("channelsPage.connectGroup")} aria-expanded={showAvailableGroups} title={t("channelsPage.connectGroup")} onClick={() => setShowAvailableGroups((value) => !value)}><Plus size={15} strokeWidth={1.8} /></button></div></div>
      {connectedProjectGroups.map(({ project, groups: projectGroups }) => { const open = !collapsedProjectIds.has(project.id); return <section className="project-group channels-project-group" key={project.id}><div className="project-row-shell"><button type="button" className="project-collapse-button" aria-label={`${open ? t("common.collapse") : t("common.expand")} ${project.name}`} aria-expanded={open} onClick={() => toggleCollapsed(setCollapsedProjectIds, project.id)}><ProjectDisclosureIcon open={open} /></button><button type="button" className="project-row" aria-expanded={open} onClick={() => toggleCollapsed(setCollapsedProjectIds, project.id)}><span>{project.name}</span></button></div>{open && <div className="workspace-list channels-group-list">{projectGroups.map(renderGroup)}</div>}</section>; })}
      {disconnectedWorkspaceGroups.length > 0 && <section className="channels-group"><h3>{t("channelsPage.unavailableWorkspace")}</h3>{disconnectedWorkspaceGroups.map(renderGroup)}</section>}
      {showAvailableGroups && <section className="channels-available-groups" aria-label={t("channelsPage.groupsAvailableToConnect")}>
        <div className="channels-sidebar-heading"><span>{t("channelsPage.connectGroup")}</span><button disabled={busy} aria-label={t("channelsPage.refreshGroups")} onClick={() => run(refreshGroups)}><RefreshCw size={13} /></button></div>
        {unconnectedGroups.length === 0 ? <p className="channels-sidebar-empty">{t("channelsPage.noUnconnectedGroupChatsFound")}</p> : unconnectedGroups.map(renderAvailableGroup)}
      </section>}
    </>}
  </nav>;

  return <section className="channels-workspace">
    {createPortal(navigation, navigationRoot)}
    <section className="channels-detail" hidden={sessionVisible}>
      <header><button ref={navigationButtonRef} className="web-navigation-toggle" type="button" onClick={onOpenNavigation} aria-label={t("app.openNavigation")} aria-expanded={navigationOpen}><PanelLeft size={18} /></button><div><h1>{selectedGroup ? selectedGroup.name || t("channelsPage.groupChat") : creatingConnection ? t("channelsPage.newFeishuConnection") : selectedConnection?.name ?? t("channelsPage.newFeishuConnection")}</h1><p>{selectedGroup ? t("channelsPage.feishuGroupOn", { p0: hostName }) : creatingConnection || !selectedConnection ? t("channelsPage.connectAnotherFeishuBotTo", { p0: hostName }) : t("channelsPage.feishuConnectionOn", { p0: hostName })}</p></div></header>
      <div className="channels-detail-scroll">
        {status && <div className={`channels-notice ${notice.tone}`} role="status">{notice.tone === "success" ? <CheckCircle2 size={15} /> : <CircleAlert size={15} />}<span>{status}</span></div>}
        {!selectedGroup && <div className="channels-grid">
          <section className="channels-card"><header><h2>{t("channelsPage.connection")}</h2><p className="channels-help">{t("channelsPage.eachBotKeepsItsOwnLongConnectionChoose")}</p></header>
            <label>{t("hostShell.name")}<input value={connectionDraft.name} onChange={(event) => setConnectionDraft({ ...connectionDraft, name: event.target.value })} /></label>
            <label>{t("channelsPage.appId")}<input value={connectionDraft.app_id} onChange={(event) => setConnectionDraft({ ...connectionDraft, app_id: event.target.value })} /></label>
            <label>{t("channelsPage.appSecret")}<input type="password" value={connectionDraft.app_secret ?? ""} placeholder={!creatingConnection && selectedConnection?.has_secret ? t("channelsPage.savedLeaveBlankToKeep") : t("channelsPage.requiredToEnable")} autoComplete="new-password" onChange={(event) => setConnectionDraft({ ...connectionDraft, app_secret: event.target.value })} /></label>
            {!creatingConnection && <label>{t("channelsPage.applicationOwner")}<input readOnly value={ownerSenderIDs.join(", ")} placeholder={selectedConnection?.status === "starting" ? t("channelsPage.resolvingFromFeishu") : t("directoryBrowser.unavailable")} /><small>{t("channelsPage.resolvedFromTheFeishuApplicationOwnerWhenThe")}</small></label>}
            {supportsCOTDomain && <label>{t("channelsPage.cotDomain")}<input autoCapitalize="none" spellCheck={false} placeholder={defaultFeishuCOTDomain} value={connectionDraft.cot_domain ?? ""} onChange={event => setConnectionDraft({ ...connectionDraft, cot_domain: event.target.value })} /></label>}
            {supportsRuntimeDefaults && <ChannelDefaultRuntime surfaceActive={surfaceActive} label={t("channelsPage.botDefaultRuntime")} value={botRuntime}
              agents={agents} favorites={favorites} disabled={busy} onChange={(default_runtime) => setConnectionDraft({ ...connectionDraft, default_runtime })} />}
            <label>{t("channelsPage.executionDisplay")}<select value={connectionDraft.progress_mode} onChange={(event) => setConnectionDraft({ ...connectionDraft, progress_mode: event.target.value as ChannelConnectionInput["progress_mode"] })}><option value="auto">{t("channelsPage.cotWithCardFallback")}</option><option value="cot">{t("channelsPage.requireCot")}</option><option value="interactive_card">{t("channelsPage.interactiveCard")}</option></select><small>{t("channelsPage.autoFallsBackOnlyWhenFeishuRejectsCot")}</small></label>
            {supportsGroupCommands && <label>{t("channelsPage.progressDetail")}<select value={connectionDraft.progress_detail ?? (connectionUnrecognized ? unrecognizedLevel : "brief")} onChange={(event) => setConnectionDraft({ ...connectionDraft, progress_detail: event.target.value === unrecognizedLevel ? undefined : event.target.value as NonNullable<ChannelConnectionInput["progress_detail"]> })}>{connectionUnrecognized && <option value={unrecognizedLevel}>{t("channelsPage.progressDetailUnrecognized", { level: connectionUnrecognized })}</option>}{channelProgressDetails.map((level) => <option key={level} value={level}>{t(`channelsPage.progressDetail.${level}`)}</option>)}</select><small>{t("channelsPage.progressDetailHelp")}</small></label>}
            <label className="channels-check"><input type="checkbox" role="switch" checked={connectionDraft.enabled} onChange={(event) => setConnectionDraft({ ...connectionDraft, enabled: event.target.checked })} />{t("channelsPage.enableLongConnection")}</label>
          </section>
          {supportsGroupCommands && <section className="channels-card"><header><h2>{t("channelsPage.groupCommands")}</h2><p className="channels-help">{t("channelsPage.groupCommandsHelp")}</p></header>
            <p className="channels-command-help">{t(supportsRuntimeDefaults ? "channelsPage.bindingModesHelp" : "channelsPage.bindCommands")}</p>
            <div className="channels-alias-field"><span>{t("channelsPage.bindAliases")}</span>
              {bindAliases.map((alias, index) => <div className="channels-alias-row" key={index}>
                <input aria-label={t("channelsPage.bindAliasName")} placeholder={t("channelsPage.bindAliasName")} value={alias.name} onChange={(event) => setBindAliases(bindAliases.map((value, position) => position === index ? { ...value, name: event.target.value } : value))} />
                <SearchableSelect value={alias.target} options={bindTargetOptionsFor(alias.target)} nestedLimit={5} moreText={(count) => t("channelsPage.moreBindTargetSessions", { count })} disabled={busy} ariaLabel={t("channelsPage.bindAliasTarget")} placeholder={t("channelsPage.chooseBindTarget")} searchPlaceholder={t("channelsPage.searchBindTargets")} emptyText={t("channelsPage.noMatchingBindTargets")}
                  onChange={(target) => setBindAliases(bindAliases.map((value, position) => position === index ? { ...value, target, runtime: undefined } : value))} />
                <button type="button" className="channels-alias-remove" disabled={busy} aria-label={t("channelsPage.removeBindAlias", { name: alias.name || String(index + 1) })} title={t("channelsPage.removeBindAlias", { name: alias.name || String(index + 1) })} onClick={() => setBindAliases(bindAliases.filter((_, position) => position !== index))}><X size={14} /></button>
                {supportsRuntimeDefaults && (workspaceById.has(alias.target) || alias.target.startsWith("workspace_")) && <ChannelDefaultRuntime surfaceActive={surfaceActive}
                  label={t("channelsPage.aliasRuntime")} inherited={botRuntime} value={alias.runtime?.agent ? alias.runtime : undefined} disabled={busy} workspaceRoot={workspaceById.get(alias.target)?.root_path ?? null}
                  agents={agents} favorites={favorites} onChange={(runtime) => setBindAliases(bindAliases.map((entry, position) => position === index ? { ...entry, runtime: runtime ?? {} } : entry))} />}
              </div>)}
              <button type="button" className="channels-alias-add" disabled={busy} onClick={() => setBindAliases([...bindAliases, { name: "", target: "" }])}><Plus size={14} />{t("channelsPage.addBindAlias")}</button>
              <small>{t("channelsPage.bindAliasesHelp")}</small>
            </div>
          </section>}
          <section className="channels-card"><header><h2>{t("channelsPage.promptAndApproval")}</h2><p className="channels-help">{t("channelsPage.theseOwnerInstructionsAreAppendedAfterZotigoS")}</p></header>
            <label>{t("channelsPage.permissions")}<select value={connectionDraft.approval_policy || "auto"} onChange={(event) => setConnectionDraft({ ...connectionDraft, approval_policy: event.target.value as "auto" | "bypass_permissions" })}><option value="auto">{t("channelsPage.auto")}</option><option value="bypass_permissions">{t("channelsPage.fullAccess")}</option></select><small>{t("channelsPage.fullAccessSkipsToolApprovalAppliesWhenThe")}</small></label>
            <label>{t("channelsPage.systemPromptAdditions")}<textarea rows={7} value={connectionDraft.agent_instructions} onChange={(event) => setConnectionDraft({ ...connectionDraft, agent_instructions: event.target.value })} /></label>
            <label>{t("channelsPage.approvalPromptAdditions")}<textarea rows={8} value={connectionDraft.approval_instructions} onChange={(event) => setConnectionDraft({ ...connectionDraft, approval_instructions: event.target.value })} /></label>
            <label className="channels-check"><input type="checkbox" role="switch" checked={connectionDraft.review_all_tools} onChange={(event) => setConnectionDraft({ ...connectionDraft, review_all_tools: event.target.checked })} />{t("channelsPage.enableAutomaticApprovalReviewInAutoMode")}</label>
            <p className="channels-help">{t("channelsPage.zotigoReviewsOtherwiseSafeToolCallsCodexAutomatically")}</p>
            <div className="channels-capability"><CheckCircle2 size={15} /><span>{t("channelsPage.cotExecutionDisplaySupported")}</span><small>{t("channelsPage.theFinalAnswerIsSentSeparatelyInThe")}</small></div>
            <div className="channels-actions channels-form-actions"><button className="primary" disabled={busy || !connectionRuntimeValid} onClick={() => run(saveConnection)}><Save size={14} />{t("app.save")}</button>{!creatingConnection && selectedConnection && <button disabled={busy} onClick={() => { setStatus(""); setDeleteTarget(selectedConnection); }}><Trash2 size={14} />{t("app.delete")}</button>}<small>{t("channelsPage.savesTheConnectionPromptAndApprovalSettingsAbove")}</small></div>
          </section>
        </div>}
        {selectedGroup && groupConversation && groupDraft && <div className="channels-grid">
          <section className="channels-card"><header><h2>{t("channelsPage.workspace")}</h2><p className="channels-help">{t("channelsPage.chooseWhetherThisGroupCreatesOneSessionPer")}</p></header>
            <code>{selectedGroup.chat_id}</code>
            <label>{t("channelsPage.sessionStrategy")}<select value={groupDraft.session_strategy} onChange={(event) => setGroupDraft({ ...groupDraft, session_strategy: event.target.value as ChannelConversationInput["session_strategy"], session_id: "" })}><option value="topic">{t("channelsPage.newSessionPerTopic")}</option><option value="shared" disabled={topicModeGroup}>{t("channelsPage.sharedSessionInGroup")}</option></select><small>{topicModeGroup ? t("channelsPage.feishuTopicGroupsUseOneSessionPerTopic") : groupDraft.session_strategy === "shared" ? t("channelsPage.everyMentionContinuesOneSessionAllRepliesStay") : t("channelsPage.aTopLevelMentionCreatesASessionReplies")}</small></label>
            <label>{t("app.project")}<select value={groupProjectId} onChange={(event) => { setGroupProjectId(event.target.value); setGroupDraft({ ...groupDraft, workspace_id: "", session_id: "" }); }}><option value="">{t("channelsPage.selectAProject")}</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
            <label>{t("channelsPage.workspace")}<select value={groupDraft.workspace_id} disabled={!groupProjectId} onChange={(event) => setGroupDraft({ ...groupDraft, workspace_id: event.target.value, session_id: "", profile_name: "" })}><option value="">{t("channelsPage.selectAReadyWorkspace")}</option>{visibleWorkspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.title}</option>)}</select><small>{t("channelsPage.changingThisAffectsNewlyCreatedChannelSessionsExisting")}</small></label>
            {groupDraft.session_strategy === "shared" && <label>{t("channelsPage.sharedSession2")}<select value={groupDraft.session_id} disabled={!selectedWorkspace} onChange={(event) => setGroupDraft({ ...groupDraft, session_id: event.target.value })}><option value="">{t("channelsPage.createOnFirstMention")}</option>{groupDraft.session_id && !compatibleSessions.some(session => session.id === groupDraft.session_id) && <option value={groupDraft.session_id}>{sessionTitleById.get(groupDraft.session_id) || groupDraft.session_id}</option>}{compatibleSessions.map((session) => <option key={session.id} value={session.id}>{sessionTitleById.get(session.id)?.trim() || t("app.newSession")} {"·"}{" "}{session.id}{session.profile || session.model ? ` · ${profileLabel(session.profile ?? "", profiles) || session.model}` : ""}</option>)}</select><small>{t("channelsPage.existingSessionsMustBeIdleAndNotConnected")}</small></label>}
            <div className="channels-runtime-setting">
              {groupDraft.runtime_mode && !groupDraft.session_id
                ? <label>{t("favoriteModelSettings.runtime2")}<select value={groupDraft.runtime_mode} disabled={busy || !selectedWorkspace}
                    onChange={(event) => setGroupDraft({ ...groupDraft, runtime_mode: event.target.value === "inherit" ? "inherit" : "replace" })}>
                    <option value="inherit">{t("channelsPage.inheritRuntime")}</option><option value="replace">{t("channelsPage.overrideRuntime")}</option>
                  </select></label> : <span>{t("favoriteModelSettings.runtime2")}</span>}
              {groupDraft.runtime_mode !== "inherit" || groupDraft.session_id ? <ChannelRuntimePicker favorites={favorites} agents={agents}
                runtime={boundRuntime ?? groupDraft} onChange={(runtime) => setGroupDraft({ ...groupDraft, agent: runtime.agent,
                  profile_name: runtime.profile_name ?? "", model: runtime.model ?? "", reasoning_effort: runtime.reasoning_effort ?? "" })}
                profiles={profiles} defaultProfile={defaultProfile} profilesLoading={profilesLoading} disabled={busy || !groupDraft.workspace_id || Boolean(groupDraft.session_id)} />
                : <strong>{runtimeLabel(groupConversation?.runtime_mode === "inherit" && groupDraft.workspace_id === groupConversation.workspace_id && !groupConversation.session_id
                  ? groupConversation : inheritedRuntime, profiles)}</strong>}
              {groupDraft.runtime_mode && <small>{t(`channelsPage.runtimeSource.${source}`)}{source === "alias" && groupConversation?.bind_alias ? ` · ${groupConversation.bind_alias}` : ""}</small>}
              <small>{groupDraft.session_strategy === "shared" ? t("channelsPage.usedIfZotigoCreatesTheSharedSessionOn") : t("channelsPage.usedWhenANewFeishuTopicCreatesA")}</small></div>
            <label>{t("channelsPage.whoCanTrigger")}<select value={groupDraft.sender_policy} onChange={(event) => setGroupDraft({ ...groupDraft, sender_policy: event.target.value as ChannelConversationInput["sender_policy"], allowed_sender_ids: event.target.value === "selected" ? groupDraft.allowed_sender_ids : [] })}><option value="owners">{t("channelsPage.applicationOwnerOnly")}</option><option value="all">{t("channelsPage.allGroupMembers")}</option><option value="selected">{t("channelsPage.selectedGroupMembers")}</option></select><small>{t("channelsPage.thisPolicyAppliesImmediatelyToExistingChannelSessions")}</small></label>
            {groupDraft.sender_policy === "selected" && <div className="channels-member-field"><span>{t("channelsPage.groupMembers")}</span><div className="channels-member-picker">{selectableGroupMembers.map((member) => { const selected = groupDraft.allowed_sender_ids.includes(member.id); return <label className="channels-member-option" key={member.id}><input type="checkbox" disabled={groupMembersLoading || Boolean(groupMembersError)} checked={selected} onChange={() => setGroupDraft({ ...groupDraft, allowed_sender_ids: selected ? groupDraft.allowed_sender_ids.filter((id) => id !== member.id) : [...groupDraft.allowed_sender_ids, member.id] })} /><span>{member.display_name || member.id}</span></label>; })}</div><small>{groupMembersLoading ? t("channelsPage.loadingMembersFromFeishu") : groupMembersError ? t("channelsPage.existingSelectionsArePreservedGrantImChatMembers", { p0: groupMembersError }) : t("channelsPage.selectOneOrMoreMembers")}</small></div>}
            <div className="channels-trigger"><strong>{t("channelsPage.trigger")}</strong><span>{t("channelsPage.mentionRequired")}</span><small>{groupDraft.session_strategy === "shared" ? t("channelsPage.everyAcceptedGroupMessageRequiresAMentionAnd") : t("channelsPage.aTopLevelMentionStartsASessionTopic")}</small></div>
            {selectedConnection?.progress_detail && <label>{t("channelsPage.progressDetail")}<select value={groupDraft.progress_detail ?? (groupConversation?.progress_detail_unrecognized ? unrecognizedLevel : "")} onChange={(event) => setGroupDraft({ ...groupDraft, progress_detail: event.target.value === unrecognizedLevel ? undefined : event.target.value as ChannelConversationInput["progress_detail"] })}>{groupConversation?.progress_detail_unrecognized && <option value={unrecognizedLevel}>{t("channelsPage.progressDetailUnrecognized", { level: groupConversation.progress_detail_unrecognized })}</option>}<option value="">{t("channelsPage.progressDetailInherit", { level: selectedConnection.progress_detail_unrecognized ?? t(`channelsPage.progressDetail.${selectedConnection.progress_detail}`) })}</option>{channelProgressDetails.map((level) => <option key={level} value={level}>{t(`channelsPage.progressDetail.${level}`)}</option>)}</select><small>{t("channelsPage.groupProgressDetailHelp")}{(groupDraft.progress_detail && groupDraft.progress_detail !== "brief") || (groupDraft.progress_detail === undefined && groupConversation?.progress_detail_unrecognized) ? ` ${t("channelsPage.progressDetailHelp")}` : ""}</small></label>}
          </section>
          <section className="channels-card"><header><h2>{t("channelsPage.promptAndApproval")}</h2><p className="channels-help">{t("channelsPage.useConnectionDefaultsOrReplaceTheOwnerAdditions")}</p></header>
            <label>{t("channelsPage.permissions")}<select value={groupDraft.approval_policy || ""} onChange={(event) => setGroupDraft({ ...groupDraft, approval_policy: event.target.value as "" | "auto" | "bypass_permissions" })}><option value="">{t("channelsPage.inheritConnection")}</option><option value="auto">{t("channelsPage.auto")}</option><option value="bypass_permissions">{t("channelsPage.fullAccess")}</option></select><small>{t("channelsPage.fullAccessSkipsToolApprovalChangesApplyTo")}</small></label>
            {(["agent", "approval"] as const).map((kind) => { const modeKey = `${kind}_instructions_mode` as const; const textKey = `${kind}_instructions` as const; return <div className="channels-override" key={kind}><label>{kind === "agent" ? t("channelsPage.systemPrompt") : t("channelsPage.approvalPrompt")}<select value={groupDraft[modeKey]} onChange={(event) => setGroupDraft({ ...groupDraft, [modeKey]: event.target.value as "inherit" | "replace" })}><option value="inherit">{t("channelsPage.inheritConnection")}</option><option value="replace">{t("channelsPage.replaceOwnerAdditions")}</option></select><textarea disabled={groupDraft[modeKey] === "inherit"} rows={5} value={groupDraft[textKey]} onChange={(event) => setGroupDraft({ ...groupDraft, [textKey]: event.target.value })} /></label></div>; })}
            <label>{t("channelsPage.automaticApprovalReview")}<select value={groupDraft.review_all_tools === undefined ? "inherit" : groupDraft.review_all_tools ? "true" : "false"} onChange={(event) => setGroupDraft({ ...groupDraft, review_all_tools: event.target.value === "inherit" ? undefined : event.target.value === "true" })}><option value="inherit">{t("channelsPage.inheritConnection")}</option><option value="true">{t("channelsPage.enabled")}</option><option value="false">{t("channelsPage.disabled")}</option></select><small>{t("channelsPage.inAutoModeZotigoReviewsOtherwiseSafeTool")}</small></label>
            <div className="channels-actions channels-form-actions"><button className="primary" disabled={busy || profilesLoading || !groupDraft.workspace_id || (topicModeGroup && groupDraft.session_strategy === "shared") || (groupDraft.sender_policy === "selected" && groupDraft.allowed_sender_ids.length === 0) || !runtimeValid} onClick={() => run(saveGroup)}><Save size={14} />{groupDraft.enabled ? t("app.save") : t("channelsPage.connect")}</button>{groupDraft.enabled && <button disabled={busy} onClick={() => run(async () => { const saved = await api.updateChannelConversation(groupConversation.id, { ...groupDraft, session_id: "", workspace_id: "", enabled: false }); reconcileGroup(saved); setStatus(t("channelsPage.groupDisconnected"), "success"); })}>{t("channelsPage.disconnect")}</button>}<small>{t("channelsPage.promptChangesApplyToExistingChannelSessionsWhen")}</small></div>
          </section>
        </div>}
        {selectedGroup && !groupConversation && <div className="channels-empty"><CircleAlert size={18} /><p>{t("channelsPage.thisGroupCouldNotBePreparedForConfiguration")}</p></div>}
      </div>
    </section>
    {deleteTarget && <ConfirmActionDialog title={t("channelsPage.delete", { p0: deleteTarget.name })} description={t("channelsPage.thisRemovesTheConnectionAndItsCachedChannel")} action={t("channels.deleteConnectionAction")} busy={busy} error={status} onCancel={() => setDeleteTarget(null)} onConfirm={() => run(async () => { await api.deleteChannelConnection(deleteTarget.id); setDeleteTarget(null); await load("", true); })} />}
  </section>;
}
