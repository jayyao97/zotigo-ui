const activeSessionStates = ["starting", "running", "pausing", "paused"] as const;
export type ActiveSessionState = typeof activeSessionStates[number];
export type SessionState = ActiveSessionState | "created" | "offline" | "ended" | "failed";

export function isActiveSessionState(value: unknown): value is ActiveSessionState {
  return activeSessionStates.some(state => state === value);
}

export type ApprovalPolicy = "manual" | "auto" | "bypass_permissions";

export type AgentKind = "zotigo" | "codex";

export interface HealthResponse {
  status: string;
  protocol_version: string;
  features?: string[];
}

export interface SessionReadState {
  version: number;
  read_version: number;
  completed_sequence: number;
  unread: boolean;
}

export interface ZotigoSession {
  latest_item_sequence?: number;
  read_state?: SessionReadState;
  id: string;
  state: SessionState;
  live: boolean;
  working_directory?: string;
  profile?: string;
  agent?: AgentKind;
  model?: string;
  reasoning_effort?: string;
  approval_policy?: ApprovalPolicy;
  last_prompt?: string;
  created_at: string;
  updated_at?: string;
  started_at?: string;
  ended_at?: string;
  error?: string;
  error_code?: string;
  working: boolean;
  active_tool?: string;
  runtime_switching?: boolean;
  session_tools_version?: number;
  channel_tools_version?: number;
  channel_tools_eligible?: boolean;
  forked_from?: { session_id: string; through_turn_id: string };
  context_usage?: {
    /** Client-only: retained while fresh session details are loading. */
    cached?: boolean;
    tokens: number;
    window: number;
    source?: string;
  };
}

export interface SessionListResponse {
  sessions: ZotigoSession[];
}

export type DisplayItemType =
  | "request_retry"
  | "model_usage_updated"
  | "user_message"
  | "steering_message"
  | "session_command"
  | "assistant_message"
  | "error"
  | "turn_started"
  | "turn_paused"
  | "turn_completed"
  | "turn_failed"
  | "turn_interrupted"
  | "approval_request"
  | "approval_decision"
  | "interaction_request"
  | "interaction_response"
  | "context_compacted"
  | "profile_changed"
  | "profile_change_failed"
  | "approval_policy_changed";

export interface DisplayProfileChange {
  command_id?: string;
  from?: string;
  to?: string;
}

export interface DisplayApprovalPolicyChange {
  command_id?: string;
  from?: ApprovalPolicy;
  to?: ApprovalPolicy;
}

export interface DisplayToolCall {
  codex_activity?: boolean;
  id?: string;
  name?: string;
  arguments?: string;
}

export interface DisplayToolResultContentPart {
  type: string;
  text?: string;
  image?: {
    url?: string;
    file_id?: string;
    media_type?: string;
    mime_type?: string;
    size_bytes?: number;
    width?: number;
    height?: number;
  };
}

export interface DisplayToolResult {
  tool_call_id?: string;
  tool_name?: string;
  result_type?: string;
  exit_code?: number;
  text?: string;
  json?: unknown;
  reason?: string;
  content?: DisplayToolResultContentPart[];
  is_error?: boolean;
  metadata?: Record<string, unknown>;
}

export interface DisplayContentPart {
  type: string;
  text?: string;
  image?: CommandImageMetadata;
  tool_call?: DisplayToolCall;
  tool_result?: DisplayToolResult;
}

export interface DisplaySubagent {
  subagent_id?: string;
  round?: number;
  tool_call_id: string;
  name?: string;
  agent_type?: string;
  workdir?: string;
  description?: string;
  status?: "running" | "waiting_approval" | "completed" | "failed" | "interrupted";
}

export interface DisplayTurn {
  id?: string;
  reason?: string;
  status?: string;
  provider_finish_reason?: string;
  last_agent_message?: string;
  duration_ms?: number;
  usage?: TokenUsage;
}

export interface TokenUsage {
  reasoning_tokens?: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

export interface DisplayApproval {
  id?: string;
  turn_id?: string;
  pending?: DisplayPendingApproval[];
  decisions?: DisplayApprovalDecision[];
}

export interface DisplayPendingApproval {
  tool_call_id: string;
  tool_name?: string;
  arguments?: string;
  description?: string;
  reason?: string;
  risk_level?: string;
  source?: string;
  requires_snapshot?: boolean;
}

export interface DisplayApprovalDecision {
  tool_call_id: string;
  approved: boolean;
  reason?: string;
  modified_args?: string;
}

export interface DisplayInteractionOption {
  label: string;
  description?: string;
}

export interface DisplayInteractionQuestion {
  id: string;
  header?: string;
  question: string;
  is_other?: boolean;
  is_secret?: boolean;
  options?: DisplayInteractionOption[];
}

export interface DisplayInteraction {
  id: string;
  kind: "user_input";
  reply_as_message?: boolean;
  status: "pending" | "resolved" | "expired";
  turn_id: string;
  item_id?: string;
  requester?: { agent?: string; thread_id?: string; name?: string };
  questions?: DisplayInteractionQuestion[];
  answers?: Record<string, string[]>;
  is_blocking?: boolean;
  auto_resolve_ms?: number;
}

export interface InteractionResponse extends DisplayInteraction {
  session_id: string;
}

export interface ApprovalDecisionInput {
  tool_call_id: string;
  approved: boolean;
  reason?: string;
}

export interface ApprovalDecisionResponse extends DisplayApproval {
  id: string;
  session_id: string;
  turn_id: string;
  status: "pending" | "resolved";
  created_at: string;
  resolved_at?: string;
}

export interface DisplayCommand {
  type?: string;
  text?: string;
  skills?: string[];
  images?: CommandImageMetadata[];
  turn_id?: string;
  reason?: string;
  profile?: string;
  approval_policy?: ApprovalPolicy;
  request_context?: RequestContext;
}

export interface RequestContext {
  source: string;
  connection_id?: string;
  connection_name?: string;
  conversation_id?: string;
  conversation_name?: string;
  conversation_type?: string;
  external_conversation_id?: string;
  external_root_message_id?: string;
  external_thread_id?: string;
  external_message_id?: string;
  actor: {
    id: string;
    display_name?: string;
    role: string;
  };
}

export interface DisplayContextCompaction {
  original_tokens: number;
  compressed_tokens: number;
  messages_before: number;
  messages_after: number;
}

export interface DisplayItem {
  report?: import("./workLinks").Report;
  context_usage?: ZotigoSession["context_usage"];
  retry?: { request_id?: string; status?: "waiting" | "retrying" | "recovered" | "failed" | "canceled" | "context_recovery"; attempt: number; delay_ms: number };
  before_input_id?: string;
  followup_question_id?: string;
  /** Client-only delivery state; never submitted to the daemon. */
  /** Client-only preview awaiting queue admission. */
  queuedPreview?: boolean;
  queueConfirmed?: boolean;
  delivery?: { state: "sending" | "failed" | "rejected"; error?: string };
  id: string;
  sequence: number;
  type: DisplayItemType;
  role?: string;
  content?: DisplayContentPart[];
  subagent?: DisplaySubagent;
  turn?: DisplayTurn;
  approval?: DisplayApproval;
  interaction?: DisplayInteraction;
  command?: DisplayCommand;
  profile?: DisplayProfileChange;
  approval_policy?: DisplayApprovalPolicyChange;
  context_compaction?: DisplayContextCompaction;
  error?: string;
  created_at: string;
}

export interface SessionItemsQuery {
  limit?: number;
  after?: number;
  before?: number;
}

export interface SessionItemsResponse {
  items: DisplayItem[];
  next_cursor: string;
  prev_cursor: string;
  has_more: boolean;
}

export interface DisplayDelta {
  before_input_id?: string;
  item_id: string;
  role: "assistant";
  part_type: "text" | "reasoning" | "tool_progress";
  delta: string;
  tool_call_id?: string;
  tool_name?: string;
  subagent?: DisplaySubagent;
}

export type SessionDisplayEvent =
  | { type: "activity"; revision: number; catalog_revision?: number; active: Record<string, ActiveSessionState> }
  | { type: "item"; item: DisplayItem }
  | { type: "delta"; delta: DisplayDelta };

export interface RuntimeProfile {
  display_name?: string;
  name: string;
  provider: string;
  model: string;
  thinking_level?: string;
}

export interface ProfilesResponse {
  default_profile: string;
  profiles: RuntimeProfile[];
}

export interface SkillSummary {
  name: string;
  description: string;
  scope: string;
  enabled: boolean;
}

export interface SkillDiagnostic {
  code: string;
  message: string;
  scope?: string;
  name?: string;
}

export interface SkillsResponse {
  skills: SkillSummary[];
  diagnostics: SkillDiagnostic[];
}

export interface AgentCapabilities {
  profiles: boolean;
  models: boolean;
  projects?: boolean;
  steering: boolean;
  approvals: boolean;
}

export interface AgentModel {
  id: string;
  display_name: string;
  is_default: boolean;
  supported_reasoning_efforts: string[];
}

export interface AgentCatalogEntry {
  id: AgentKind;
  label: string;
  availability: "available" | "installed" | "unavailable";
  reason?: string;
  version?: string;
  capabilities: AgentCapabilities;
  models?: AgentModel[];
}

export interface AgentCatalogResponse {
  default_agent: AgentKind;
  agents: AgentCatalogEntry[];
  unavailable_agents?: AgentCatalogEntry[];
}

export interface CodexSettingsInput {
  model: string;
  reasoningEffort: string;
}

export interface ChangeProfileResponse {
  profile: string;
  status: "applied" | "pending";
  command_id?: string;
}

export interface ChangeApprovalPolicyResponse {
  approval_policy: ApprovalPolicy;
  status: "applied" | "pending";
  command_id?: string;
}

export interface TitleSuggestionResponse {
  title: string;
}

export type WorkspaceStatus = "provisioning" | "ready" | "error" | "archiving" | "archived" | "deleting" | "deleted";

export type FolderSourceMode = "direct" | "reference" | "copy";

export interface WorkspaceArchivePreview {
  workspace_id: string;
  workspace_title: string;
  root_path: string;
  worktree_paths: string[];
  dirty_worktree_paths: string[];
}

export interface CatalogProject {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface CatalogSource {
  repository_id?: string;
  remote_url?: string;
  default_branch?: string;
  last_synced_at?: string;
  last_sync_error?: string;
  id: string;
  project_id: string;
  kind: ProjectSourceKind;
  canonical_path: string;
  git_common_dir?: string;
  git_object_format?: string;
  folder_mode?: FolderSourceMode;
  source_key: string;
  created_at: string;
  updated_at: string;
}

export interface CatalogSourceInspection {
  kind: ProjectSourceKind;
  canonical_path: string;
  git_common_dir?: string;
  git_object_format?: string;
  source_key: string;
}

export interface CatalogProjectDetail extends CatalogProject {
  sources: CatalogSource[];
}

export interface CatalogWorkspace {
  id: string;
  project_id: string;
  title: string;
  root_path: string;
  status: WorkspaceStatus;
  error?: string;
  archived_at?: string;
  deleted_at?: string;
  created_at: string;
  updated_at: string;
}

export interface CatalogSessionOrganization {
  session_id: string;
  project_id: string | null;
  workspace_id: string | null;
  title: string | null;
  pinned_at: string | null;
  pinned_position: number | null;
  workspace_position: number | null;
  self_archived_at: string | null;
  workspace_archived_at: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface CatalogSessionProjection {
  runtime: ZotigoSession | null;
  organization: CatalogSessionOrganization | null;
  availability: string;
}

export interface CatalogWorkspaceSourceInput {
  source_id: string;
  mode?: FolderSourceMode;
  base_ref?: string;
  expected_commit?: string;
  branch_name?: string;
}

export interface CatalogWorkspaceSource {
  repository_id?: string;
  source: CatalogSource;
  mode?: FolderSourceMode;
  target_path: string;
  base_ref?: string;
  base_commit?: string;
  branch_name?: string;
  worktree_path?: string;
  used_cached_base?: boolean;
  base_synced_at?: string;
  status: string;
  error?: string;
}

export interface WorkspaceDeletePreview extends WorkspaceArchivePreview {
  session_ids: string[];
  local_branches: string[];
  preserves_sources: boolean;
  preserves_runtime_sessions: boolean;
  preserves_remote_refs: boolean;
  preserves_local_branches: boolean;
}

export interface ProjectDeletePreview {
  project_id: string;
  workspace_ids: string[];
  workspace_roots: string[];
  dirty_worktree_paths: string[];
}

export type ProjectSourceKind = "git" | "folder";

export interface CreateSessionInput {
  workingDirectory?: string;
  workspaceId?: string;
  profile?: string;
  approvalPolicy?: ApprovalPolicy;
  agent?: AgentKind;
  model?: string;
  reasoningEffort?: string;
}

export interface MessageImageInput {
  mime_type: string;
  data_base64: string;
}

export interface CommandImageMetadata {
  url?: string;
  media_type?: string;
  mime_type?: string;
  size_bytes?: number;
  width?: number;
  height?: number;
}

export interface SessionCommandResponse {
  id: string;
  sequence: number;
  type: string;
  text?: string;
  skills?: string[];
  images?: CommandImageMetadata[];
  turn_id?: string;
  reason?: string;
  created_at: string;
}

export interface QueuedInput extends SessionCommandResponse {
  image_editing_supported?: boolean;
  state: "queued" | "paused" | "sending";
  revision: number;
  editable: boolean;
  cancellable?: boolean;
}

export type PaletteScope = "all" | "sessions" | "messages" | "locations";
export interface PaletteSearchResult {
  projects: string[];
  workspaces: string[];
  hits: { session: string; title: string; sequence?: number; snippet?: string; project?: string; workspace?: string; sender?: "user" | "assistant"; createdAt?: string }[];
  nextCursor?: string;
  partial: boolean;
}
export interface SessionSearchHit { id: string; sequence: number }
export interface SessionSearchResponse { hits: SessionSearchHit[]; truncated: boolean }
