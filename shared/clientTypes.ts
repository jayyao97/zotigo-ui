import type { SessionReadState } from "./zotigod";
import type { MessageFileInput } from "./messageFiles";
import type { WatchedFile, FileEventEnvelope } from "./fileEvents";
import type {
  SessionState,
  ApprovalPolicy,
  AgentKind,
  ZotigoSession,
  ApprovalDecisionInput,
  ApprovalDecisionResponse,
  InteractionResponse,
  SessionItemsQuery,
  SessionItemsResponse,
  SessionDisplayEvent,
  ProfilesResponse,
  SkillsResponse,
  AgentCatalogEntry,
  AgentCatalogResponse,
  CodexSettingsInput,
  ChangeProfileResponse,
  ChangeApprovalPolicyResponse,
  WorkspaceStatus,
  FolderSourceMode,
  WorkspaceArchivePreview,
  CatalogWorkspaceSource,
  WorkspaceDeletePreview,
  ProjectDeletePreview,
  ProjectSourceKind,
  MessageImageInput,
  SessionCommandResponse,
} from "./zotigod";

export type SessionEventStreamStatus = "connected" | "reconnecting" | "unsupported";

export interface SessionEventEnvelope {
  session_id: string | null;
  event?: SessionDisplayEvent;
  status?: SessionEventStreamStatus;
}

export interface DaemonConfig {
  baseUrl: string;
}

export interface DesktopProject {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export type RepositoryAvailability = "available" | "unavailable";

export interface ManagedRepository {
  id: string;
  name: string;
  remote_url: string;
  default_branch: string;
  canonical_path: string;
  last_synced_at?: string;
  last_sync_error?: string;
  created_at: string;
  updated_at: string;
}

export interface RepositoryBranch {
  is_default?: boolean;
  name: string;
  ref: string;
  kind: "remote" | "imported" | "local";
  source_name?: string;
}

export interface DesktopProjectRepository {
  id: string;
  project_id: string;
  repo_key: string;
  name: string;
  source_path: string;
  git_common_dir: string;
  default_base_ref: string;
  repository_id?: string;
  remote_url?: string;
  last_synced_at?: string;
  last_sync_error?: string;
  availability: RepositoryAvailability;
  created_at: string;
  updated_at: string;
}

export interface DesktopProjectFolder {
  id: string;
  project_id: string;
  source_key: string;
  name: string;
  source_path: string;
  default_mode: FolderSourceMode;
  availability: RepositoryAvailability;
  created_at: string;
  updated_at: string;
}

export interface SourceCandidate {
  selectedPath: string;
  canonicalPath: string;
  name: string;
  kind: ProjectSourceKind;
}

export interface DesktopWorkspace {
  id: string;
  project_id: string;
  title: string;
  root_path: string;
  status: WorkspaceStatus;
  error?: string;
  created_at: string;
  updated_at: string;
}

export interface DeleteWorkspaceInput {
  id: string;
  confirmation: string;
}

export interface DesktopConversation {
  id: string;
  project_id: string | null;
  workspace_id: string | null;
  title: string;
  pinned_at?: string;
  pinned_order?: number;
  workspace_position?: number;
  created_at: string;
  updated_at: string;
}

export interface DaemonSessionBinding {
  conversation_id: string;
  daemon_session_id: string;
  state?: SessionState;
  error?: string;
  daemon_created_at?: string;
  daemon_started_at?: string;
  daemon_ended_at?: string;
  created_at: string;
}

export interface NavigationItem {
  kind: "project" | "workspace" | "session";
  id: string;
}

export interface SessionQuery {
  workspaceId?: string; projectId?: string; ungrouped?: boolean; pinned?: boolean;
  unread?: boolean; since?: string; channel?: "all" | "none" | "pinned";
  query?: string; cursor?: string; limit?: number; ids?: string[]; syncCodex?: boolean;
}
export interface SessionPage {
  conversations: DesktopConversation[]; bindings: DaemonSessionBinding[];
  sessions: ZotigoSession[]; nextCursor?: string;
}

export interface DesktopState {
  mainHome?: Pick<DesktopConversation, "project_id" | "workspace_id">;
  sessionQueryVersion?: number;
  pinnedItems?: NavigationItem[];
  projects: DesktopProject[];
  repositories: DesktopProjectRepository[];
  folders: DesktopProjectFolder[];
  workspaces: DesktopWorkspace[];
  conversations: DesktopConversation[];
  bindings: DaemonSessionBinding[];
  selectedProjectId: string | null;
  selectedWorkspaceId: string | null;
  selectedConversationId: string | null;
}

export interface CreateProjectInput {
  name: string;
  sources?: ProjectSourceInput[];
}

export interface ProjectSourceInput {
  path?: string;
  repositoryId?: string;
  folderMode?: FolderSourceMode;
}

export interface CreateWorkspaceInput {
  projectId: string;
  title: string;
  branchName?: string;
  repositories?: Array<{
    repositoryId: string;
    baseRef: string;
  }>;
  folders?: Array<{ folderId: string; mode?: FolderSourceMode }>;
}

export interface AddWorkspaceSourceInput {
  sourceId: string;
  mode?: FolderSourceMode;
  baseRef?: string;
  branchName?: string;
}

export interface CreateConversationInput {
  projectId: string | null;
  workspaceId?: string | null;
  title?: string;
  profile?: string;
  approvalPolicy?: ApprovalPolicy;
  agent?: AgentKind;
  model?: string;
  reasoningEffort?: string;
  message?: FirstMessageInput;
}

/** A new session's first message. The backend delivers it, so a page reload cannot drop it. */
export interface FirstMessageInput {
  clientMessageId: string;
  text: string;
  skills?: string[];
  images?: MessageImageInput[];
  files?: MessageFileInput[];
}

export interface SendConversationMessageInput {
  mode?: "steering" | "queue";
  conversationId: string;
  clientMessageId?: string;
  text: string;
  skills?: string[];
  images?: MessageImageInput[];
  files?: MessageFileInput[];
  approvalPolicy?: ApprovalPolicy;
}

export interface DesktopActionResult {
  state?: DesktopState;
  session?: ZotigoSession;
  command?: SessionCommandResponse;
  error?: string;
  errorCode?: string;
  deliveryState?: "rejected" | "unknown";
}

export interface TextFileSnapshot {
  path: string;
  name: string;
  content: string;
  contentRevision?: string;
  sizeBytes: number;
  mtimeMs: number;
  readOnly: boolean;
}

export interface ImageFileSnapshot {
  path: string;
  name: string;
  mediaType: string;
  dataBase64: string;
  sizeBytes: number;
  mtimeMs: number;
}

export interface VideoFileSnapshot {
  path: string;
  name: string;
  mediaType: string;
  dataBase64: string;
  sizeBytes: number;
  mtimeMs: number;
}

export type WorkspaceFileOpenResult =
  | { kind: "text"; file: TextFileSnapshot }
  | { kind: "image"; file: ImageFileSnapshot }
  | { kind: "video"; file: VideoFileSnapshot };

export type ImagePreviewResult = { kind: "image"; file: ImageFileSnapshot } | { kind: "requires_confirmation" };

export interface OpenMarkdownLinkInput {
  href: string;
  basePath: string | null;
  baseKind: "directory" | "file";
  sessionId?: string;
}

export type OpenMarkdownLinkResult =
  | { kind: "anchor"; anchor: string }
  | { kind: "external" }
  | { kind: "system" }
  | { kind: "directory"; path: string }
  | { kind: "text"; file: TextFileSnapshot; line?: number; column?: number }
  | { kind: "image"; file: ImageFileSnapshot }
  | { kind: "video"; file: VideoFileSnapshot };

export interface SaveTextFileInput {
  path: string;
  content: string;
  expectedMtimeMs: number;
  expectedContentRevision?: string;
  sessionId?: string;
}

export interface DirectoryListing {
  path: string;
  parentPath: string | null;
  entries: Array<{ name: string; path: string; kind: "directory" | "file" | "unavailable" }>;
  truncated: boolean;
}

export interface TranslationResult {
  text: string;
  profile?: string;
  model?: string;
}

export interface CompletionTriggerItem {
  id: string;
  title: string;
  on_fire: string;
  watch_session_id?: string;
  expires_at: string;
  state?: "pending" | "fired" | "cancelled" | "expired";
  delivery_mode?: "queue" | "steer";
  callback_state?: "waiting" | "queued" | "delivered" | "cancelled" | "expired";
}

export interface ClientApi {
  diagnostics?: import("./diagnostics").DiagnosticsApi;
  closeWindow?: () => Promise<void>;
  uploadAttachment(sessionId: string, file: MessageFileInput): Promise<string>;
	listChannelConnections(): Promise<import("./channels").ChannelConnection[]>;
  listArchives(hostId: string): Promise<import("./archives").ArchiveItem[]>;
  restoreArchive(hostId: string, kind: import("./archives").ArchiveKind, id: string): Promise<void>;
  archiveHistory(hostId: string, id: string, before?: number): Promise<SessionItemsResponse>;
  getUsageActivity(query: import("./usage").UsageQuery, hostId?: string): Promise<import("./usage").UsageResult<import("./usage").UsageActivity>>;
  getUsageSessions(query: import("./usage").UsageSessionsQuery, hostId?: string): Promise<import("./usage").UsageResult<import("./usage").UsageSessionPage>>;
	createChannelConnection(input: import("./channels").ChannelConnectionInput): Promise<import("./channels").ChannelConnection>;
	updateChannelConnection(id: string, input: import("./channels").ChannelConnectionInput): Promise<import("./channels").ChannelConnection>;
	deleteChannelConnection(id: string): Promise<void>;
	listChannelGroups(connectionId: string): Promise<import("./channels").ChannelGroup[]>;
	listChannelGroupMembers(connectionId: string, chatId: string): Promise<import("./channels").ChannelSender[]>;
	listChannelConversations(connectionId?: string): Promise<import("./channels").ChannelConversation[]>;
	updateChannelConversation(id: string, input: import("./channels").ChannelConversationInput): Promise<import("./channels").ChannelConversation>;
	listChannelMessages(conversationId: string): Promise<import("./channels").ChannelMessage[]>;
  listDirectory(input: { path: string; purpose: "files" | "sources"; sessionId?: string }): Promise<DirectoryListing>;
  previewImage(input: OpenMarkdownLinkInput & { explicitOpen?: boolean }): Promise<ImagePreviewResult>;
  openFile(path: string, sessionId?: string): Promise<WorkspaceFileOpenResult>;
  listHosts(): Promise<import("./hosts").HostProfile[]>;
  saveHost(input: import("./hosts").HostInput): Promise<import("./hosts").HostProfile>;
  deleteHost(id: string): Promise<void>;
  testHost(id: string): Promise<void>;
  setActiveHost(id: string): Promise<void>;
  inspectHostSources(paths: string[]): Promise<SourceCandidate[]>;
  getDaemonConfig(): Promise<DaemonConfig>;
  /** Optional daemon capabilities from GET /health, such as "session_titles". */
  mainSettings(change?: import("./mainAgent").MainSettingsChange): Promise<import("./mainAgent").MainSettings>;
  openMainAgent(): Promise<string>;
  attention(query?: string): Promise<import("./attention").Index>;
  decideTask(input: {task_id: string; task_version: number; action: import("./mainAgent").TaskDecision}): Promise<void>;
  mainOverview(query?: import("./mainAgent").MainQuery | { view: "task"; task: string } | import("./workLinks").RelatedQuery | { view: "attention" }): Promise<import("./mainAgent").MainOverview>;
  getDaemonFeatures?(): Promise<string[]>;
  getProfiles(workingDirectory?: string, scope?: "global", hostId?: string): Promise<ProfilesResponse>;
  modelFavorites(hostId: string, change?: import("./modelFavorites").FavoritesChange): Promise<import("./modelFavorites").ModelFavorite[]>;
  getModelSettings(hostId?: string): Promise<import("./modelSettings").ModelSettings>;
  updateComponent(target: "client" | "daemon", action: import("./updates").UpdateAction, channel?: import("./updates").UpdateChannel, hostId?: string, interruptBackgroundTasks?: boolean, expectedCommit?: string): Promise<import("./updates").UpdateStatus>;
  updateModelSettings(change: import("./modelSettings").SettingsUpdate, hostId?: string): Promise<import("./modelSettings").ModelSettings>;
  testModelSettings(change: import("./modelSettings").ModelSettingsChange, hostId?: string): Promise<import("./modelSettings").ModelTestResult>;
  listSkills(sessionId?: string, forceReload?: boolean): Promise<SkillsResponse>;
  getAgents(hostId?: string): Promise<AgentCatalogResponse>;
  prepareCodex(hostId?: string): Promise<AgentCatalogEntry>;
  querySessions?(query: SessionQuery): Promise<SessionPage>;
  saveSelection?(input: { projectId: string | null; workspaceId: string | null; sessionId: string | null }): Promise<void>;
  listSessions(): Promise<ZotigoSession[]>;
  getSession(id: string): Promise<ZotigoSession>;
  pauseSession(id: string, turnId: string): Promise<SessionCommandResponse>;
  changeSessionProfile(id: string, profile: string): Promise<ChangeProfileResponse>;
  changeSessionApprovalPolicy(id: string, approvalPolicy: ApprovalPolicy): Promise<ChangeApprovalPolicyResponse>;
  submitSessionApproval(id: string, approvalId: string, decisions: ApprovalDecisionInput[]): Promise<ApprovalDecisionResponse>;
  submitSessionInteraction(id: string, interactionId: string, answers: Record<string, string[]>): Promise<InteractionResponse>;
  previewSessionRuntime(id: string, target: import("./mainAgent").MainRuntime): Promise<import("./runtimeSwitches").HandoffPreview>;
  cancelSessionRuntime(id: string, operationId: string): Promise<void>;
  switchSessionRuntime(id: string, target: import("./mainAgent").MainRuntime): Promise<ZotigoSession>;
  changeSessionCodexSettings(id: string, input: CodexSettingsInput): Promise<ZotigoSession>;
  searchPalette?(query: string, scope: import("./zotigod").PaletteScope, cursor?: string): Promise<import("./zotigod").PaletteSearchResult>;
  searchSession(id: string, query: string): Promise<import("./zotigod").SessionSearchResponse>;
  getSessionItemWindow(id: string, target: number | string): Promise<SessionItemsResponse>;
  listSessionItems(id: string, query?: SessionItemsQuery): Promise<SessionItemsResponse>;
  subscribeFileEvents(subscriptionId: string, files: WatchedFile[]): Promise<void>;
  unsubscribeFileEvents(): Promise<void>;
  onFileEvent(listener: (event: FileEventEnvelope) => void): () => void;
  subscribeSessionEvents(id: string | null, after?: number): Promise<void>;
  unsubscribeSessionEvents(id?: string | null): Promise<void>;
  onSessionEvent(listener: (envelope: SessionEventEnvelope) => void): () => void;
  getDesktopState(): Promise<DesktopState>;
  syncDesktopState?(): Promise<DesktopState>;
  createProject(input: CreateProjectInput): Promise<DesktopState>;
  listRepositories(): Promise<ManagedRepository[]>;
  listRepositoryBranches(projectId: string, sourceId: string, refresh?: boolean): Promise<RepositoryBranch[]>;
  createRepository(input: { remoteUrl: string; name?: string }): Promise<ManagedRepository>;
  chooseSourceFolders(): Promise<SourceCandidate[]>;
  addProjectSources(projectId: string, sources: ProjectSourceInput[]): Promise<DesktopState>;
  removeProjectSource(kind: ProjectSourceKind, sourceId: string): Promise<DesktopState>;
  reorderProjects(projectIds: string[]): Promise<DesktopState>;
  selectProject(id: string | null): Promise<DesktopState>;
  renameProject(projectId: string, name: string): Promise<DesktopState>;
  createWorkspace(input: CreateWorkspaceInput): Promise<DesktopState>;
  getWorkspaceSources(id: string): Promise<CatalogWorkspaceSource[]>;
  addWorkspaceSource(id: string, input: AddWorkspaceSourceInput): Promise<CatalogWorkspaceSource[]>;
  retryWorkspace(id: string): Promise<DesktopState>;
  renameWorkspace(id: string, title: string): Promise<DesktopState>;
  reorderWorkspaces(projectId: string, workspaceIds: string[]): Promise<DesktopState>;
  previewWorkspaceArchive(id: string): Promise<WorkspaceArchivePreview>;
  previewWorkspaceDelete(id: string): Promise<WorkspaceDeletePreview>;
  archiveWorkspace(id: string): Promise<DesktopState>;
  deleteWorkspace(input: DeleteWorkspaceInput): Promise<DesktopState>;
  previewProjectDelete(id: string): Promise<ProjectDeletePreview>;
  deleteProject(input: { id: string; confirmation: string }): Promise<DesktopState>;
  selectWorkspace(id: string | null): Promise<DesktopState>;
  selectConversation(id: string | null): Promise<DesktopState>;
  revealPath(path: string): Promise<void>;
  openMarkdownLink(input: OpenMarkdownLinkInput): Promise<OpenMarkdownLinkResult>;
  saveTextFile(input: SaveTextFileInput): Promise<TextFileSnapshot>;
  downloadImage(url: string): Promise<void>;
  createConversation(input: CreateConversationInput): Promise<DesktopActionResult>;
  /** Outcome of a first message started by createConversation. */
  waitFirstMessage(clientMessageId: string): Promise<DesktopActionResult>;
  /** Delivers a first message again under the same client message id. */
  retryFirstMessage(input: FirstMessageInput & { conversationId: string }): Promise<DesktopActionResult>;
  startConversationSession(conversationId: string): Promise<DesktopActionResult>;
  sendConversationMessage(input: SendConversationMessageInput): Promise<DesktopActionResult>;
  listQueuedInputs(id: string): Promise<import("./zotigod").QueuedInput[] | null>;
  listCompletionTriggers(id: string, targetId?: string): Promise<CompletionTriggerItem[] | null>;
  cancelCompletionTrigger(id: string, triggerId: string): Promise<void>;
  /** `null` when the daemon does not support schedules. */
  listSchedules(filter?: import("./schedules").ScheduleFilter): Promise<import("./schedules").Schedule[] | null>;
  createSchedule(input: import("./schedules").ScheduleCreateInput): Promise<import("./schedules").Schedule>;
  updateSchedule(id: string, input: import("./schedules").ScheduleUpdateInput): Promise<import("./schedules").Schedule>;
  deleteSchedule(id: string): Promise<void>;
  runSchedule(id: string): Promise<import("./schedules").ScheduleRun>;
  editQueuedInput(id: string, itemId: string, revision: number, text: string, imageIndices?: number[]): Promise<void>;
  deleteQueuedInput(id: string, itemId: string, revision: number): Promise<void>;
  resumeInputQueue(id: string): Promise<void>;
  sendQueuedInput(id: string, itemId: string, revision: number): Promise<void>;
  translateSelection(sessionId: string, text: string, targetLanguage: "zh-CN" | "en", profile?: string): Promise<TranslationResult>;
  /** Older daemons only; writes nothing unless the title is still `expectedTitle`. */
  suggestConversationTitle(conversationId: string, expectedTitle: string): Promise<DesktopState>;
  setSessionReadState(id: string, readVersion: number | null): Promise<SessionReadState>;
  renameConversation(conversationId: string, title: string): Promise<DesktopState>;
  forkConversation(conversationId: string, requestId: string, throughTurnId?: string): Promise<DesktopActionResult>;
  setConversationPinned(conversationId: string, pinned: boolean): Promise<DesktopState>;
  reorderWorkspaceConversations(conversationIds: string[]): Promise<DesktopState>;
  saveWorkspaceConversationOrder(workspaceId: string, conversationIds: string[]): Promise<void>;
  reorderPinnedItems(items: NavigationItem[]): Promise<DesktopState>;
  setNavigationPinned(item: NavigationItem, pinned: boolean): Promise<DesktopState>;
  archiveConversation(conversationId: string): Promise<DesktopState>;
}
