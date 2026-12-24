import { parseIndex } from "@zotigo/shared/attention";
import type { MainQuery, MainRuntime, MainSettingsChange } from "@zotigo/shared/mainAgent";
import { parseMainOverview, parseMainSettings, parseHandoffPreview } from "@zotigo/shared/mainAgentWire";
import { expectRecord, expectString } from "@zotigo/shared/daemonValidation";
import { readArchives, restorePath, type ArchivePage, type RestoreStep } from "@zotigo/shared/archives";
import { t } from "@zotigo/shared/i18n/index";
import { validateAttachments, type DiskVideo, type DraftFile } from "./attachments";
import { activityCutoff } from "@zotigo/shared/recentConversations";
import { inActivity, type ChannelMode } from "./activity";
import { sessionId } from "./catalog";
import { mainSessionId } from "@zotigo/shared/runtimeSwitches";
import { sidebarTree } from "@zotigo/shared/sidebarOrdering";
import { parseFavoritesResponse, type FavoritesChange } from "@zotigo/shared/modelFavorites";
import { usableContextUsage } from "@zotigo/shared/contextUsage";
import { parseUpdateStatus, type UpdateChannel, type UpdateStatus } from "@zotigo/shared/updates";
import { hostRequestHeaders, resolveHostHeaders, type HostHeader } from "@zotigo/shared/hostHeaders";
import { parseModelSettings, parseSettingsUpdate, type SettingsUpdate, parseModelSettingsChange, type ModelSettingsChange, type ModelTestResult } from "@zotigo/shared/modelSettings";
import { mergeReadState } from "@zotigo/shared/sessionReadState";
import {
  parseMessageFiles,
  maxAttachmentBytes,
} from "@zotigo/shared/messageFiles";
import type * as D from "@zotigo/shared/zotigod";
import type { Schedule, ScheduleCreateInput, ScheduleFilter, ScheduleRun, ScheduleUpdateInput } from "@zotigo/shared/schedules";
import type {
  DirectoryListing,
  ClientApi, ManagedRepository, RepositoryBranch,
  TextFileSnapshot,
  ImageFileSnapshot,
  VideoFileSnapshot,
  SaveTextFileInput,
} from "@zotigo/shared/clientTypes";
import type {
  ChannelConnection,
  ChannelConversation,
  ChannelMessage,
} from "@zotigo/shared/channels";

export interface Host {
  id: string;
  name: string;
  baseUrl: string;
}
export interface Connection extends Host {
  headers?: readonly HostHeader[];
  token: string;
}
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export type VideoStream = { path: string; sizeBytes: number; mediaType: string; etag: string };
export type VideoUpload = (url: string, init: RequestInit, file: DiskVideo) => Promise<Response>;
export type OpenFile =
  | { kind: "videoStream"; file: VideoStream }
  | { kind: "text"; file: TextFileSnapshot }
  | { kind: "image"; file: ImageFileSnapshot }
  | { kind: "video"; file: VideoFileSnapshot }
  | { kind: "directory" | "system"; path: string }
  | { kind: "requires_confirmation" };
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}
/** The origin of a typed address, or undefined while it is not a valid one yet. Never throws. */
export function addressOrigin(input: string): string | undefined {
  try {
    return normalizeAddress(input);
  } catch {
    return undefined;
  }
}
export function normalizeAddress(input: string): string {
  let url: URL | undefined;
  try {
    url = new URL(input.trim());
  } catch {
    url = undefined;
  }
  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== "/" && url.pathname !== "")
  ) {
    throw new Error(
      "Enter an HTTP(S) daemon origin without a path, credentials, or query.",
    );
  }
  return url.origin;
}
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid daemon response.");
  return value as Record<string, unknown>;
}
const enc = encodeURIComponent;
export class DaemonClient {
  private readStates = new Map<string, D.SessionReadState>();
  private mergeSessionReadState(session: D.ZotigoSession) {
    const read_state = mergeReadState(
      this.readStates.get(session.id),
      session.read_state,
    );
    if (read_state) this.readStates.set(session.id, read_state);
    return { ...session, read_state, context_usage: usableContextUsage(session.context_usage) };
  }
  setSessionReadState = async (id: string, version: number | null) => {
    const state = await this.request<D.SessionReadState>(
      `/sessions/${enc(id)}/read-state`,
      "PUT",
      version === null ? { unread: true } : { read_version: version },
    );
    const merged = mergeReadState(this.readStates.get(id), state)!;
    this.readStates.set(id, merged);
    return merged;
  };
  readonly connection: Readonly<Connection>;
  private lifetime = new AbortController();
  constructor(
    connection: Connection,
    private fetcher: Fetch,
    private videoUpload?: VideoUpload,
  ) {
    this.connection = Object.freeze({
      ...connection,
      headers: Object.freeze(resolveHostHeaders(connection.headers ?? [])),
      baseUrl: normalizeAddress(connection.baseUrl),
    });
  }
  dispose() {
    this.lifetime.abort();
    this.catalogListeners.clear();
  }
  get signal() {
    return this.lifetime.signal;
  }
  private catalogListeners = new Set<() => void>();
  /**
   * Calls `listener` after a change made through this connection succeeds
   * that can alter the conversation list: sessions, projects, workspaces and
   * sources. Lists that stay on screen (the iPad sidebar) use it to refresh
   * at once instead of waiting for their next poll.
   */
  onCatalogChange(listener: () => void): () => void {
    this.catalogListeners.add(listener);
    return () => this.catalogListeners.delete(listener);
  }
  private catalogChanged(method: string, path: string) {
    if (method === "GET") return;
    if (/\/runtime\/(preview|cancel)$/.test(path)) return;
    // Read-state and title suggestions change nothing in the list; files,
    // channels and settings are not part of it.
    if (!/^\/(sessions|projects|workspaces|catalog|repositories|main-agent)(\/|$|\?)/.test(path)) return;
    if (/\/(title-suggestion|approvals|interactions|images)\b/.test(path)) return;
    for (const listener of [...this.catalogListeners]) listener();
  }
  private async response<T>(
    path: string,
    init: RequestInit,
    consume: (response: Response) => Promise<T>,
    timeout = 30000,
    fetcher = this.fetcher,
  ): Promise<T> {
    if (!path.startsWith("/") || path.startsWith("//"))
      throw new Error("Invalid daemon endpoint.");
    const controller = new AbortController();
    const signals = [this.signal, init.signal].filter(
      (s): s is AbortSignal => !!s,
    );
    const abort = () => controller.abort();
    for (const signal of signals) {
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
    }
    const timer = timeout ? setTimeout(abort, timeout) : undefined;
    try {
      const headers = hostRequestHeaders(this.connection, init.headers);
      const response = await fetcher(this.connection.baseUrl + path, {
        ...init,
        headers,
        redirect: "error",
        signal: controller.signal,
      });
      if (!response.ok) {
        // A route the daemon predates answers with Go's plain-text 404; keep
        // the status so callers can still treat it as "unsupported".
        const text = await response.text().catch(() => "");
        let body: Record<string, unknown> = {};
        try { body = record(JSON.parse(text)); } catch { /* not JSON */ }
        throw new ApiError(
          typeof body.message === "string"
            ? body.message
            : text.trim().slice(0, 200) || `HTTP ${response.status}`,
          response.status,
          String(body.code ?? "http_error"),
        );
      }
      return await consume(response);
    } finally {
      if (timer) clearTimeout(timer);
      for (const signal of signals) signal.removeEventListener("abort", abort);
    }
  }
  async request<T>(
    path: string,
    method = "GET",
    body?: unknown,
    signal?: AbortSignal,
    timeout = 30000,
    headers: Record<string, string> = {},
  ): Promise<T> {
    const result = await this.response(
      path,
      {
        method,
        signal,
        headers: { "Content-Type": "application/json", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      async (response) => {
        if (response.status === 204) return undefined as T;
        const envelope = record(await response.json());
        if (envelope.code !== "ok" || !("data" in envelope))
          throw new Error("Unsupported daemon response envelope.");
        return envelope.data as T;
      },
      timeout,
    );
    this.catalogChanged(method, path);
    return result;
  }
  async uploadAttachment(id: string, file: DraftFile): Promise<string> {
    let body: ArrayBuffer | undefined;
    let transfer: Fetch | undefined;
    if (file.videoCache !== undefined) {
      validateAttachments([], [file]);
      const upload = this.videoUpload;
      if (!upload) throw new Error(t("mobile.videoExpired"));
      if (file.size > maxAttachmentBytes && !(await this.fileCapabilities()).video_stream)
        throw new Error(t("mobile.updateForVideo"));
      transfer = (url, init) => upload(url, init!, file);
    } else {
      parseMessageFiles([file]);
      const binary = atob(file.data_base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      body = bytes.buffer;
    }
    return this.response(
      `/files/upload?${new URLSearchParams({ sessionId: id, name: file.name })}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body,
      },
      async (response) => {
        const envelope = record(await response.json());
        const data = record(envelope.data);
        if (
          envelope.code !== "ok" ||
          typeof data.path !== "string" ||
          !data.path
        )
          throw new Error("Invalid uploaded attachment response.");
        return data.path;
      },
      transfer ? 0 : 120000,
      transfer,
    );
  }
  async queuedInputs(
    id: string,
    signal?: AbortSignal,
  ): Promise<D.QueuedInput[] | null> {
    try {
      const data = await this.request<{ items: D.QueuedInput[] }>(
        `/sessions/${enc(id)}/queue`,
        "GET",
        undefined,
        signal,
      );
      if (
        !Array.isArray(data.items) ||
        data.items.some(
          (item) =>
            !item ||
            typeof item.id !== "string" ||
            (item.text !== undefined && typeof item.text !== "string") ||
            !["queued", "paused", "sending"].includes(item.state) ||
            !Number.isInteger(item.revision) ||
            typeof item.editable !== "boolean" ||
            (item.cancellable !== undefined && typeof item.cancellable !== "boolean"),
        )
      )
        throw new Error("Invalid input queue.");
      return data.items;
    } catch (e) {
      if (e instanceof ApiError && [404, 405].includes(e.status)) return null;
      throw e;
    }
  }
  changeQueuedInput = (
    id: string,
    item: string,
    revision: number,
    text?: string,
    imageIndices?: number[],
  ) =>
    this.request(
      `/sessions/${enc(id)}/queue/${enc(item)}`,
      text === undefined ? "DELETE" : "PATCH",
      { revision, text, image_indices: imageIndices },
    );
  sendQueuedInput = (id: string, item: string, revision: number) =>
    this.request(`/sessions/${enc(id)}/queue/${enc(item)}/send`, "POST", { revision });
  resumeQueue = (id: string) =>
    this.request(`/sessions/${enc(id)}/queue/resume`, "POST");
  search = (id: string, query: string, signal?: AbortSignal) =>
    this.request<D.SessionSearchResponse>(
      `/sessions/${enc(id)}/search?q=${enc(query)}`,
      "GET",
      undefined,
      signal,
      5000,
    );
  itemWindow = (id: string, target: string | number, signal?: AbortSignal) =>
    this.request<D.SessionItemsResponse>(
      `/sessions/${enc(id)}/items/window?${typeof target === "number" ? "sequence=" + target : "message_id=" + enc(target)}`,
      "GET",
      undefined,
      signal,
      5000,
    );
  async translateSelection(
    id: string,
    text: string,
    language: "zh-CN" | "en",
    signal?: AbortSignal,
    profile?: string,
  ) {
    if (!text.trim() || [...text].length > 8000)
      throw new Error("Select between 1 and 8,000 characters.");
    try {
      const result = record(
        await this.request(
          `/sessions/${enc(id)}/translate`,
          "POST",
          { text, target_language: language, ...(profile ? { profile } : {}) },
          signal,
          35000,
        ),
      );
      if (typeof result.text !== "string")
        throw new Error("Invalid translation response.");
      return {
        text: result.text,
        profile:
          typeof result.profile === "string" ? result.profile : undefined,
        model: typeof result.model === "string" ? result.model : undefined,
      };
    } catch (error) {
      if (error instanceof ApiError && error.status === 404)
        throw new Error(
          "Translation is unavailable. Update this daemon to a version with selection translation support.",
        );
      throw error;
    }
  }
  async image(url: string): Promise<string> {
    const parsed = new URL(url, this.connection.baseUrl);
    if (
      parsed.origin !== this.connection.baseUrl ||
      !/^\/sessions\/[^/]+\/images\/[^/]+$/.test(parsed.pathname) ||
      parsed.search ||
      parsed.hash ||
      parsed.username ||
      parsed.password
    )
      throw new Error("Untrusted image URL.");
    return this.response(parsed.pathname, {}, async (response) => {
      const type = response.headers.get("content-type")?.split(";")[0];
      if (!type || !["image/png", "image/jpeg", "image/webp"].includes(type))
        throw new Error("Unsupported image.");
      const blob = await response.blob();
      if (blob.size > 5 * 1024 * 1024) throw new Error("Image is too large.");
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Could not decode image."));
        reader.readAsDataURL(blob);
      });
    });
  }

  // Only public, explicitly named endpoints are exposed to screens.
  listCompletionTriggers = async (id: string): Promise<Awaited<ReturnType<ClientApi["listCompletionTriggers"]>>> => {
    try {
      const { items } = await this.request<{ items: NonNullable<Awaited<ReturnType<ClientApi["listCompletionTriggers"]>>> }>(`/sessions/${enc(id)}/triggers?include_history=true`);
      if (!Array.isArray(items) || items.some(item => !item || typeof item.id !== "string" || typeof item.title !== "string" || typeof item.on_fire !== "string" || (item.watch_session_id !== undefined && typeof item.watch_session_id !== "string") || typeof item.expires_at !== "string" || (item.state !== undefined && !["pending", "fired", "cancelled", "expired"].includes(item.state)))) throw new Error("Invalid completion triggers");
      return items;
    } catch (error) {
      if (error instanceof ApiError && [404, 405].includes(error.status)) return null;
      throw error;
    }
  };
  cancelCompletionTrigger = (id: string, triggerId: string) =>
    this.request(`/sessions/${enc(id)}/triggers/${enc(triggerId)}`, "DELETE");
  /** `null` when the daemon predates scheduled tasks. */
  listSchedules = async (filter: ScheduleFilter = {}): Promise<Schedule[] | null> => {
    const query = new URLSearchParams();
    if (filter.workspaceId) query.set("workspace_id", filter.workspaceId);
    if (filter.sessionId) query.set("session_id", filter.sessionId);
    const search = query.toString();
    try {
      const { items } = await this.request<{ items: Schedule[] | null }>(`/schedules${search ? `?${search}` : ""}`);
      if (items != null && !Array.isArray(items)) throw new Error("Invalid schedules");
      return (items ?? []).map(item => ({ ...item, runs: item.runs ?? [] }));
    } catch (error) {
      if (error instanceof ApiError && [404, 405].includes(error.status)) return null;
      throw error;
    }
  };
  createSchedule = (input: ScheduleCreateInput) => this.request<Schedule>("/schedules", "POST", input);
  updateSchedule = (id: string, input: ScheduleUpdateInput) =>
    this.request<Schedule>(`/schedules/${enc(id)}`, "PATCH", input);
  deleteSchedule = (id: string) => this.request(`/schedules/${enc(id)}`, "DELETE");
  // Never retried: a second POST would start a second run.
  runSchedule = (id: string) => this.request<ScheduleRun>(`/schedules/${enc(id)}/run`, "POST");
  repositories = async () => (await this.request<{ repositories: ManagedRepository[] }>("/repositories")).repositories;
  createRepository = (remoteUrl: string) => this.request<ManagedRepository>("/repositories", "POST", { remote_url: remoteUrl }, undefined, 15000);
  linkRepository = (projectId: string, repositoryId: string) =>
    this.request<D.CatalogSource>(`/projects/${enc(projectId)}/sources`, "POST", { repository_id: repositoryId }, undefined, 120000);
  repositoryBranches = async (projectId: string, sourceId: string, refresh = false) => {
    const { branches } = await this.request<{ branches: RepositoryBranch[] }>(`/projects/${enc(projectId)}/sources/${enc(sourceId)}/branches`, refresh ? "POST" : "GET", undefined, undefined, 15000);
    if (!Array.isArray(branches) || branches.some(branch => !branch || typeof branch.name !== "string" || typeof branch.ref !== "string" || !["remote", "imported", "local"].includes(branch.kind))) throw new Error("Invalid repository branches");
    return branches;
  };
  health = (signal?: AbortSignal) => this.request<D.HealthResponse>("/health", "GET", undefined, signal);
  mainSettings = async (signal?: AbortSignal) =>
    parseMainSettings(await this.request("/main-agent/settings", "GET", undefined, signal));
  async supportsRuntimeSwitch(id: string, signal?: AbortSignal) {
    const health = await this.health(signal);
    if (!health.features?.includes("session_runtime_switch")) return false;
    // Session tools can also be present on unassigned conversations. Only the
    // catalog knows workspace membership, so query just this conversation.
    const query = new URLSearchParams({ page: "true", ids: id, limit: "1", channel: "none" });
    const { sessions } = await this.request<{ sessions: D.CatalogSessionProjection[] }>(
      "/catalog/sessions?" + query, "GET", undefined, signal,
    );
    return sessions.some(item => sessionId(item) === id && !!item.organization?.workspace_id);
  }
  supportsRuntimeHandoff = async (signal?: AbortSignal) =>
    !!(await this.health(signal)).features?.includes("runtime_handoff_choice");
  previewSessionRuntime = async (id: string, target: MainRuntime) =>
    parseHandoffPreview(await this.request(`/sessions/${enc(id)}/runtime/preview`, "POST", target, undefined, 15000));
  cancelSessionRuntime = async (id: string, operationId: string): Promise<void> => {
    const result = await this.request(`/sessions/${enc(id)}/runtime/cancel`, "POST", { operation_id: operationId }, undefined, 15000);
    if (expectRecord(result, "cancel runtime switch").cancelled !== true) throw new Error("Cancellation unconfirmed");
  };
  switchSessionRuntime = (id: string, target: MainRuntime) =>
    this.request<D.ZotigoSession>(`/sessions/${enc(id)}/runtime`, "POST", target, undefined, 105000);
  changeMainSettings = async (change: MainSettingsChange) =>
    parseMainSettings(await this.request("/main-agent/settings", "PATCH", change, undefined, "switch_runtime" in change ? 105000 : undefined));
  openMainAgent = async () => {
    const data = expectRecord(await this.request("/main-agent", "POST"), "main agent");
    return expectString(data.session_id, "main session");
  };
  attention = async (query?: string, signal?: AbortSignal) => parseIndex(await this.request("/attention" + (query === undefined ? "" : "?q=" + enc(query)), "GET", undefined, signal));
  decideTask = (task_id: string, task_version: number, action: import("@zotigo/shared/mainAgent").TaskDecision) =>
    this.request("/main-agent/task", "POST", { task_id, task_version, action });
  mainOverview = async (query: import("@zotigo/shared/workLinks").WorkQuery | MainQuery | { view: "attention" }, signal?: AbortSignal) => {
    const params = new URLSearchParams({ ...query });
    const data = expectRecord(await this.request("/main-agent?" + params.toString(), "GET", undefined, signal), "main agent");
    if (data.view !== query.view) throw new Error(t("mobile.mainUnsupported"));
    return parseMainOverview(data);
  };
  /** The daemon's own update job (`/updates`); the owner token is required. */
  updates = async (
    action: "status" | "branches" | "check" | "channel" | "prepare" | "apply" | "cancel",
    { channel, expectedCommit, interruptBackgroundTasks, timeout }: { channel?: UpdateChannel; expectedCommit?: string; interruptBackgroundTasks?: boolean; timeout?: number } = {},
  ): Promise<UpdateStatus> => {
    const body: Record<string, unknown> = { action };
    if (expectedCommit) body.expected_commit = expectedCommit;
    if (action === "channel") body.channel = channel;
    if (interruptBackgroundTasks) body.interrupt_background_tasks = true;
    return parseUpdateStatus(
      action === "status"
        ? await this.request("/updates", "GET", undefined, undefined, timeout)
        : await this.request("/updates", "POST", body, undefined, timeout ?? 55000),
    );
  };
  agents = () => this.request<D.AgentCatalogResponse>("/agents");
  prepareCodex = () =>
    this.request<D.AgentCatalogEntry>("/agents/codex/prepare", "POST");
  private modelCatalogPromise?: Promise<D.AgentCatalogResponse>;
  modelCatalog = (refresh = false): Promise<D.AgentCatalogResponse> => {
    if (refresh) this.modelCatalogPromise = undefined;
    if (!this.modelCatalogPromise) {
      const request = this.agents().then(async (catalog) => {
        const codex = catalog.agents.find((a) => a.id === "codex");
        if (!codex || (!refresh && codex.models?.length)) return catalog;
        const ready = await this.prepareCodex();
        return {
          ...catalog,
          agents: catalog.agents.map((a) => (a.id === "codex" ? ready : a)),
        };
      });
      this.modelCatalogPromise = request;
      void request.catch(() => {
        if (this.modelCatalogPromise === request)
          this.modelCatalogPromise = undefined;
      });
    }
    return this.modelCatalogPromise;
  };
  profiles = (directory?: string, scope?: "global") =>
    this.request<D.ProfilesResponse>(
      `/config/profiles${scope === "global" ? "?scope=global" : directory ? "?working_directory=" + enc(directory) : ""}`,
    );
  skills = (id?: string) =>
    this.request<D.SkillsResponse>(
      `/skills?force_reload=true${id ? "&session_id=" + enc(id) : ""}`,
    );
  async mainHome(sessions: D.CatalogSessionProjection[] = []) {
    const main = sessions.find(item => sessionId(item) === mainSessionId);
    if (main) return main.organization;
    // An archived session is absent from the live catalog but still owns its workspace.
    const query = new URLSearchParams({ page: "true", ids: mainSessionId, limit: "1", include_archived: "true" });
    const page = await this.request<{ sessions: D.CatalogSessionProjection[] }>("/catalog/sessions?" + query);
    return page.sessions.find(item => sessionId(item) === mainSessionId)?.organization;
  }

  async selectableProjects() {
    const [projects, home] = await Promise.all([this.projects(), this.mainHome()]);
    if (!home?.project_id || !home.workspace_id || !projects.some(project => project.id === home.project_id)) return projects;
    return sidebarTree(projects, await this.workspaces(home.project_id), home).projects;
  }

  async selectableWorkspaces(projectId: string) {
    const [workspaces, home] = await Promise.all([this.workspaces(projectId), this.mainHome()]);
    return workspaces.filter(workspace => workspace.id !== home?.workspace_id);
  }

  async selectableWorkspace(id: string) {
    const [workspace, home] = await Promise.all([this.workspace(id), this.mainHome()]);
    return workspace.id === home?.workspace_id ? undefined : workspace;
  }

  projects = async () =>
    (await this.request<{ projects: D.CatalogProject[] }>("/projects"))
      .projects;
  project = (id: string) =>
    this.request<D.CatalogProjectDetail>(`/projects/${enc(id)}`);
  createProject = (name: string) =>
    this.request<D.CatalogProject>("/projects", "POST", { name });
  renameProject = (id: string, name: string) =>
    this.request<D.CatalogProject>(`/projects/${enc(id)}`, "PUT", { name });
  inspectSource = (path: string) =>
    this.request<D.CatalogSourceInspection>("/sources/inspect", "POST", {
      path,
    });
  addSource = (id: string, path: string, folder_mode?: string) =>
    this.request<D.CatalogSource>(`/projects/${enc(id)}/sources`, "POST", {
      path,
      folder_mode,
    });
  removeSource = (id: string, source: string) =>
    this.request(`/projects/${enc(id)}/sources/${enc(source)}`, "DELETE");
  workspaces = async (id: string) =>
    (
      await this.request<{ workspaces: D.CatalogWorkspace[] }>(
        `/projects/${enc(id)}/workspaces`,
      )
    ).workspaces;
  workspace = (id: string) =>
    this.request<D.CatalogWorkspace>(`/workspaces/${enc(id)}`);
  workspaceSources = async (id: string) =>
    (
      await this.request<{ sources: D.CatalogWorkspaceSource[] }>(
        `/workspaces/${enc(id)}/sources`,
      )
    ).sources;
  createWorkspace = (
    id: string,
    title: string,
    sources: D.CatalogWorkspaceSourceInput[],
  ) =>
    this.request<D.CatalogWorkspace>(
      `/projects/${enc(id)}/workspaces`,
      "POST",
      { title, sources },
    );
  addWorkspaceSource = (id: string, source: D.CatalogWorkspaceSourceInput) =>
    this.request<D.CatalogWorkspaceSource>(
      `/workspaces/${enc(id)}/sources`,
      "POST",
      source,
    );
  renameWorkspace = (id: string, title: string) =>
    this.request<D.CatalogWorkspace>(`/workspaces/${enc(id)}`, "PUT", {
      title,
    });
  retryWorkspace = (id: string) =>
    this.request<D.CatalogWorkspace>(`/workspaces/${enc(id)}/retry`, "POST");
  archivePreview = (id: string) =>
    this.request<D.WorkspaceArchivePreview>(
      `/workspaces/${enc(id)}/archive-preview`,
    );
  listArchives = () => readArchives(async cursor => {
    try {
      return await this.request<ArchivePage>("/catalog/archives?limit=200" + (cursor ? "&cursor=" + enc(cursor) : ""));
    } catch (e) {
      if (e instanceof ApiError && [404, 405, 501].includes(e.status)) return null;
      throw e;
    }
  });
  restoreArchive = (step: RestoreStep) => this.request(restorePath(step.kind, step.id), "POST", undefined, undefined, 120000);
  archiveWorkspace = (id: string) =>
    this.request<D.CatalogWorkspace>(`/workspaces/${enc(id)}/archive`, "POST");
  navigation = () =>
    this.request<{
      pinned: import("@zotigo/shared/clientTypes").NavigationItem[];
      projects: import("@zotigo/shared/clientTypes").NavigationItem[];
      workspaces: import("@zotigo/shared/clientTypes").NavigationItem[];
    }>("/catalog/navigation");
  pinProject = (id: string, pinned: boolean) =>
    this.request("/catalog/navigation/pin", "PUT", {
      item: { kind: "project", id },
      pinned,
    });
  pinWorkspace = (id: string, pinned: boolean) =>
    this.request("/catalog/navigation/pin", "PUT", {
      item: { kind: "workspace", id },
      pinned,
    });
  async taskCatalog(signal: AbortSignal) {
    try {
      return await this.request<{ sessions: D.CatalogSessionProjection[]; workspaces: D.CatalogWorkspace[] }>(
        "/catalog/snapshot", "GET", undefined, signal,
      );
    } catch (error) {
      if (!(error instanceof ApiError) || ![404, 405].includes(error.status)) throw error;
      return { sessions: await this.catalog(false, signal), workspaces: [] };
    }
  }

  catalog = async (sync = false, signal?: AbortSignal) =>
    (
      await this.request<{ sessions: D.CatalogSessionProjection[] }>(
        "/catalog/sessions" + (sync ? "?sync_codex=true" : ""), "GET", undefined, signal,
      )
    ).sessions.map((entry) => ({
      ...entry,
      runtime: entry.runtime
        ? this.mergeSessionReadState(entry.runtime)
        : entry.runtime,
    }));
  // Home already reads the catalog for search and the workspace tree. Ask the
  // daemon only about eligible IDs so Channel membership never needs to be inferred.
  async activitySessions(catalog: D.CatalogSessionProjection[], channel: ChannelMode, signal?: AbortSignal) {
    const cutoff = activityCutoff(Date.now());
    const candidates = catalog.filter(item => inActivity(item, cutoff));
    if (channel === "all" || !candidates.length) return { sessions: candidates, supported: true };
    const allowed = new Set<string>();
    for (let start = 0; start < candidates.length; start += 100) {
      if (signal?.aborted || this.signal.aborted) throw new Error("Activity request cancelled");
      const ids = candidates.slice(start, start + 100).map(sessionId);
      const query = new URLSearchParams({ page: "true", channel, limit: String(ids.length), ids: ids.join(",") });
      const page = await this.request<{ query_version?: number; sessions: D.CatalogSessionProjection[] }>(
        "/catalog/sessions?" + query, "GET", undefined, signal,
      );
      // Older daemons ignore the paging parameters and return their full catalog.
      if (page.query_version !== 1) return { sessions: candidates, supported: false };
      for (const item of page.sessions) allowed.add(sessionId(item));
    }
    return { sessions: candidates.filter(item => allowed.has(sessionId(item))), supported: true };
  }
  session = async (id: string) =>
    this.mergeSessionReadState(
      await this.request<D.ZotigoSession>(`/sessions/${enc(id)}`),
    );
  modelFavorites = async (change?: FavoritesChange) =>
    parseFavoritesResponse(await this.request("/config/models/favorites", change ? "PUT" : "GET", change));
  getModelSettings = async () => parseModelSettings(await this.request("/config/models"));
  updateModelSettings = async (change: SettingsUpdate) =>
    parseModelSettings(await this.request("/config/models", "PUT", parseSettingsUpdate(change)));
  testModelSettings = async (change: ModelSettingsChange) => {
    const result = await this.request<ModelTestResult>("/config/models/test", "POST", parseModelSettingsChange(change));
    if (!result || typeof result.ok !== "boolean") throw new Error("Invalid model test response");
    return result;
  };
  createSession = (input: D.CreateSessionInput) =>
    this.request<D.ZotigoSession>("/sessions", "POST", {
      workspace_id: input.workspaceId,
      working_directory: input.workingDirectory,
      agent: input.agent,
      profile: input.profile,
      model: input.model,
      reasoning_effort: input.reasoningEffort,
      approval_policy: input.approvalPolicy,
    });
  items = (id: string, query: D.SessionItemsQuery = {}, signal?: AbortSignal) =>
    this.request<D.SessionItemsResponse>(
      `/sessions/${enc(id)}/items?${new URLSearchParams(Object.entries({ limit: 50, ...query }).map(([k, v]) => [k, String(v)]))}`,
      "GET",
      undefined,
      signal,
      30000,
      { "X-Zotigo-Runtime-Updates": "true" },
    );
  send = (
    id: string,
    input: {
      text: string;
      images?: D.MessageImageInput[];
      skills?: string[];
      client_message_id: string;
    },
    steer: boolean | "queue" = false,
  ) =>
    this.request<D.SessionCommandResponse>(
      `/sessions/${enc(id)}/${steer === "queue" ? "queue" : steer ? "steering" : "messages"}`,
      "POST",
      input,
    );
  pause = (id: string, turn_id: string) =>
    this.request<D.SessionCommandResponse>(
      `/sessions/${enc(id)}/pause`,
      "POST",
      { turn_id },
    );
  start = (id: string) =>
    this.request<D.ZotigoSession>(`/sessions/${enc(id)}/start`, "POST");
  fork = (id: string, request_id: string, through_turn_id?: string) =>
    this.request<D.ZotigoSession>(`/sessions/${enc(id)}/fork`, "POST", {
      request_id,
      through_turn_id,
    });
  /** A user's rename: stored as given, even "New session". */
  renameSession = (id: string, title: string) =>
    this.request<D.CatalogSessionProjection>(
      `/sessions/${enc(id)}/title`,
      "PUT",
      { title, explicit: true },
    );
  pinSession = (id: string, pinned: boolean) =>
    this.request<D.CatalogSessionProjection>(
      `/sessions/${enc(id)}/pinned`,
      "PUT",
      { pinned },
    );
  archiveSession = (id: string) =>
    this.request<D.CatalogSessionProjection>(
      `/sessions/${enc(id)}/archive`,
      "POST",
    );
  approval = (
    id: string,
    approval: string,
    decisions: D.ApprovalDecisionInput[],
  ) =>
    this.request<D.ApprovalDecisionResponse>(
      `/sessions/${enc(id)}/approvals/${enc(approval)}`,
      "POST",
      { decisions },
    );
  interaction = (
    id: string,
    interaction: string,
    answers: Record<string, string[]>,
  ) =>
    this.request<D.InteractionResponse>(
      `/sessions/${enc(id)}/interactions/${enc(interaction)}`,
      "POST",
      { answers },
    );
  changeProfile = (id: string, profile: string) =>
    this.request(`/sessions/${enc(id)}/profile`, "PUT", { profile });
  changeModel = (id: string, model: string, reasoning_effort: string) =>
    this.request<D.ZotigoSession>(
      `/sessions/${enc(id)}/codex-settings`,
      "PUT",
      { model, reasoning_effort },
    );
  changePolicy = (id: string, approval_policy: D.ApprovalPolicy) =>
    this.request(`/sessions/${enc(id)}/approval-policy`, "PUT", {
      approval_policy,
    });
  fileCapabilities = () =>
    this.request<{
      read: boolean;
      write: boolean;
      list: boolean;
      image?: boolean;
      video_stream?: boolean;
    }>("/files/capabilities");
  listDirectory = (path: string, sessionId?: string, sources = false) =>
    this.request<DirectoryListing>(
      sources ? "/sources/directories" : "/files/list",
      "POST",
      { path, sessionId },
    );
  openFile = (
    path: string,
    sessionId?: string,
    explicitOpen = false,
    base?: { basePath: string; baseKind: "directory" | "file" },
  ) =>
    this.request<OpenFile>("/files/open", "POST", {
      path,
      sessionId,
      explicitOpen,
      includeVideo: true,
      streamVideo: this.videoUpload ? true : undefined,
      ...base,
    });
  videoRequest(file: VideoStream, sessionId: string | undefined, explicitOpen: boolean) {
    const params = new URLSearchParams({ path: file.path });
    if (sessionId) params.set("sessionId", sessionId);
    if (explicitOpen) params.set("explicitOpen", "true");
    if (!Number.isSafeInteger(file.sizeBytes) || file.sizeBytes <= 0 || !/^"[a-f0-9-]+"$/.test(file.etag))
      throw new Error(t("mobile.unsupportedVideoFormat"));
    const headers = hostRequestHeaders(this.connection);
    headers.set("If-Match", file.etag);
    return { url: this.connection.baseUrl + "/files/video?" + params, headers };
  }
  previewImage = (
    path: string,
    sessionId?: string,
    explicitOpen = false,
    base?: { basePath: string; baseKind: "directory" | "file" },
  ) => this.request<OpenFile>("/files/open", "POST", {
    path, sessionId, explicitOpen, imageOnly: true, ...base,
  });
  saveFile = (input: SaveTextFileInput) =>
    this.request<TextFileSnapshot>("/files/save", "POST", input);
  updateConnection = (
    id: string,
    input: import("@zotigo/shared/channels").ChannelConnectionInput,
  ) =>
    this.request<ChannelConnection>(
      `/channels/connections/${enc(id)}`,
      "PUT",
      input,
    );
  updateChannelConversation = (
    id: string,
    input: import("@zotigo/shared/channels").ChannelConversationInput,
  ) =>
    this.request<ChannelConversation>(
      `/channels/conversations/${enc(id)}`,
      "PUT",
      input,
    );
  // The daemon encodes an empty Go slice as null; an empty list is still a list.
  connections = async () =>
    (
      await this.request<{ connections: ChannelConnection[] | null }>(
        "/channels/connections",
      )
    ).connections ?? [];
  channelConversations = async () =>
    (
      await this.request<{ conversations: ChannelConversation[] | null }>(
        "/channels/conversations",
      )
    ).conversations ?? [];
  channelMessages = async (id: string) =>
    (
      await this.request<{ messages: ChannelMessage[] | null }>(
        `/channels/conversations/${enc(id)}/messages`,
      )
    ).messages ?? [];
  async stream(
    id: string,
    after: number,
    signal: AbortSignal,
  ): Promise<Response> {
    // An empty history has no cursor. The daemon accepts only positive
    // display sequences for "after", including on a reconnect.
    const cursor = after === 0 ? "" : `?after=${after}`;
    return this.fetcher(
      this.connection.baseUrl + `/sessions/${enc(id)}/events${cursor}`,
      {
        headers: hostRequestHeaders(this.connection, {
          Accept: "text/event-stream",
          "X-Zotigo-Runtime-Updates": "true",
        }),
        redirect: "error",
        signal,
      },
    );
  }
}
