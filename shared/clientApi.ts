import type { FileEventEnvelope } from "./fileEvents";
import type { SessionEventEnvelope, ClientApi, TextFileSnapshot, WorkspaceFileOpenResult } from "./clientTypes";

export interface ClientTransport {
  invoke<T>(channel: string, ...args: unknown[]): Promise<T>;
  onFileEvent(listener: (event: FileEventEnvelope) => void): () => void;
  onSessionEvent(listener: (event: SessionEventEnvelope) => void): () => void;
}

/** The same typed operations are carried by IPC on Desktop and HTTP on Web. */
export function createClientApi(transport: ClientTransport): ClientApi {
  const invoke: ClientTransport["invoke"] = (channel, ...args) => {
    // JSON turns array undefined into null; omit absent trailing arguments so
    // HTTP and IPC preserve the same optional-parameter semantics.
    while (args.length && args[args.length - 1] === undefined) args.pop();
    return transport.invoke(channel, ...args);
  };
  return {
    translateSelection: (id, text, language, profile) => invoke("sessions:translate", id, text, language, profile),
    uploadAttachment: (sessionId, file) => invoke("desktop:upload-attachment", sessionId, file),
	listChannelConnections: () => invoke("channels:list-connections"),
    listArchives: host => invoke("archives:list", host),
    restoreArchive: (host, kind, id) => invoke("archives:restore", host, kind, id),
    archiveHistory: (host, id, before) => invoke("archives:history", host, id, before),
    getUsageActivity: (query, hostId) => invoke("usage:activity", query, hostId),
    getUsageSessions: (query, hostId) => invoke("usage:sessions", query, hostId),
	createChannelConnection: (input) => invoke("channels:create-connection", input),
	updateChannelConnection: (id, input) => invoke("channels:update-connection", id, input),
	deleteChannelConnection: (id) => invoke("channels:delete-connection", id),
	listChannelGroups: (connectionId) => invoke("channels:list-groups", connectionId),
	listChannelGroupMembers: (connectionId, chatId) => invoke("channels:list-group-members", connectionId, chatId),
	listChannelConversations: (connectionId) => invoke("channels:list-conversations", connectionId),
	updateChannelConversation: (id, input) => invoke("channels:update-conversation", id, input),
	listChannelMessages: (conversationId) => invoke("channels:list-messages", conversationId),
    previewImage: (input) => invoke("desktop:preview-image", input),
    listDirectory: (input) => invoke("desktop:list-directory", input),
    openFile: async (path, sessionId) => {
      try {
        return await invoke<WorkspaceFileOpenResult>("desktop:open-file", path, sessionId);
      } catch (error) {
        if (!(error instanceof Error) || error.message !== "Unknown application operation") throw error;
        const file = await invoke<TextFileSnapshot>("desktop:open-text-file", path, sessionId);
        return { kind: "text", file };
      }
    },
    listHosts: () => invoke("hosts:list"),
    saveHost: (input) => invoke("hosts:save", input),
    deleteHost: (id) => invoke("hosts:delete", id),
    testHost: (id) => invoke("hosts:test", id),
    setActiveHost: (id) => invoke("hosts:activate", id),
    inspectHostSources: (paths) => invoke("hosts:inspect", paths),
    getDaemonConfig: () => invoke("daemon:get-config"),
    mainSettings: change => invoke("main-agent:settings", change),
    openMainAgent: () => invoke("main-agent:open"),
    attention: query => invoke("sessions:attention", query),
    decideTask: input => invoke("main-agent:decision", input),
    mainOverview: query => invoke("main-agent:overview", query),
    getDaemonFeatures: () => invoke("daemon:get-features"),
    getProfiles: (workingDirectory, scope, hostId) => invoke("daemon:get-profiles", workingDirectory, scope, hostId),
    modelFavorites: (hostId, change) => invoke("daemon:model-favorites", hostId, change),
    getModelSettings: (hostId) => invoke("daemon:get-model-settings", hostId),
    updateComponent: (target, action, channel, hostId, interruptBackgroundTasks, expectedCommit) => invoke("updates:component", target, action, channel, hostId, interruptBackgroundTasks, expectedCommit),
    updateModelSettings: (change, hostId) => invoke("daemon:update-model-settings", change, hostId),
    testModelSettings: (change, hostId) => invoke("daemon:test-model-settings", change, hostId),
    listSkills: (sessionId, forceReload) => invoke("daemon:list-skills", sessionId, forceReload),
    getAgents: (hostId) => invoke("daemon:get-agents", hostId),
    prepareCodex: (hostId) => invoke("daemon:prepare-codex", hostId),
    querySessions: (query) => invoke("desktop:query-sessions", query),
    saveSelection: (input) => invoke("desktop:save-selection", input),
    listSessions: () => invoke("sessions:list"),
    getSession: (id: string) => invoke("sessions:get", id),
    pauseSession: (id: string, turnId: string) => invoke("sessions:pause", id, turnId),
    changeSessionProfile: (id, profile) => invoke("sessions:change-profile", id, profile),
    changeSessionApprovalPolicy: (id, approvalPolicy) =>
      invoke("sessions:change-approval-policy", id, approvalPolicy),
    submitSessionApproval: (id, approvalId, decisions) =>
      invoke("sessions:submit-approval", id, approvalId, decisions),
    submitSessionInteraction: (id, interactionId, answers) =>
      invoke("sessions:submit-interaction", id, interactionId, answers),
    previewSessionRuntime: (id, target) => invoke("sessions:preview-runtime", id, target),
    cancelSessionRuntime: (id, operationId) => invoke("sessions:cancel-runtime", id, operationId),
    switchSessionRuntime: (id, target) => invoke("sessions:switch-runtime", id, target),
    changeSessionCodexSettings: (id, input) => invoke("sessions:change-codex-settings", id, input),
    searchPalette: (query, scope, cursor) => invoke("catalog:search", query, scope, cursor),
    searchSession: (id, query) => invoke("sessions:search", id, query),
    getSessionItemWindow: (id, target) => invoke("sessions:item-window", id, target),
    listSessionItems: (id, query) => invoke("sessions:list-items", id, query),
    subscribeSessionEvents: (id, after) => invoke("sessions:subscribe-events", id, after),
    unsubscribeSessionEvents: (id) => id === undefined ? invoke("sessions:unsubscribe-events") : invoke("sessions:unsubscribe-events", id),
    onSessionEvent: transport.onSessionEvent,
    subscribeFileEvents: (id, files) => invoke("files:subscribe-events", id, files),
    unsubscribeFileEvents: () => invoke("files:unsubscribe-events"),
    onFileEvent: transport.onFileEvent,
    getDesktopState: () => invoke("desktop:get-state"),
    syncDesktopState: () => invoke("desktop:sync-state"),
    createProject: (input) => invoke("desktop:create-project", input),
    listRepositories: () => invoke("repositories:list"),
    listRepositoryBranches: (projectId, sourceId, refresh = false) => invoke("repositories:branches", projectId, sourceId, refresh),
    createRepository: (input) => invoke("repositories:create", input),
    chooseSourceFolders: async () => { throw new Error("Folder selection requires the directory browser UI."); },
    addProjectSources: (projectId, sources) => invoke("desktop:add-project-sources", projectId, sources),
    removeProjectSource: (kind, sourceId) => invoke("desktop:remove-project-source", kind, sourceId),
    reorderProjects: (projectIds) => invoke("desktop:reorder-projects", projectIds),
    selectProject: (id) => invoke("desktop:select-project", id),
    renameProject: (projectId, name) => invoke("desktop:rename-project", projectId, name),
    createWorkspace: (input) => invoke("desktop:create-workspace", input),
    getWorkspaceSources: (id) => invoke("desktop:get-workspace-sources", id),
    addWorkspaceSource: (id, input) => invoke("desktop:add-workspace-source", id, input),
    retryWorkspace: (id) => invoke("desktop:retry-workspace", id),
    renameWorkspace: (id, title) => invoke("desktop:rename-workspace", id, title),
    reorderWorkspaces: (projectId, workspaceIds) => invoke("desktop:reorder-workspaces", projectId, workspaceIds),
    previewWorkspaceArchive: (id) => invoke("desktop:preview-workspace-archive", id),
    previewWorkspaceDelete: (id) => invoke("desktop:preview-workspace-delete", id),
    archiveWorkspace: (id) => invoke("desktop:archive-workspace", id),
    deleteWorkspace: (input) => invoke("desktop:delete-workspace", input),
    previewProjectDelete: (id) => invoke("desktop:preview-project-delete", id),
    deleteProject: (input) => invoke("desktop:delete-project", input),
    selectWorkspace: (id) => invoke("desktop:select-workspace", id),
    selectConversation: (id) => invoke("desktop:select-conversation", id),
    revealPath: (path) => invoke("desktop:reveal-path", path),
    openMarkdownLink: (input) => invoke("desktop:open-markdown-link", input),
    saveTextFile: (input) => invoke("desktop:save-text-file", input),
    downloadImage: (url) => invoke("desktop:download-image", url),
    createConversation: (input) => invoke("desktop:create-conversation", input),
    waitFirstMessage: (clientMessageId) => invoke("desktop:wait-first-message", clientMessageId),
    retryFirstMessage: (input) => invoke("desktop:retry-first-message", input),
    startConversationSession: (conversationId) => invoke("desktop:start-conversation-session", conversationId),
    sendConversationMessage: (input) => invoke("desktop:send-conversation-message", input),
    listQueuedInputs: (id) => invoke("sessions:queue-list", id),
    listCompletionTriggers: (id, targetId) => invoke("sessions:completion-list", id, targetId),
    cancelCompletionTrigger: (id, triggerId) => invoke("sessions:completion-cancel", id, triggerId),
    listSchedules: (filter) => invoke("schedules:list", filter),
    createSchedule: (input) => invoke("schedules:create", input),
    updateSchedule: (id, input) => invoke("schedules:update", id, input),
    deleteSchedule: (id) => invoke("schedules:delete", id),
    runSchedule: (id) => invoke("schedules:run", id),
    editQueuedInput: (id, itemId, revision, text, imageIndices) => invoke("sessions:queue-edit", id, itemId, revision, text, imageIndices),
    deleteQueuedInput: (id, itemId, revision) => invoke("sessions:queue-delete", id, itemId, revision),
    resumeInputQueue: (id) => invoke("sessions:queue-resume", id),
    sendQueuedInput: (id, itemId, revision) => invoke("sessions:queue-send", id, itemId, revision),
    suggestConversationTitle: (conversationId, expectedTitle) => invoke("desktop:suggest-conversation-title", conversationId, expectedTitle),
    setSessionReadState: (id, readVersion) => invoke("sessions:set-read-state", id, readVersion),
    renameConversation: (conversationId, title) => invoke("desktop:rename-conversation", conversationId, title),
    forkConversation: (conversationId, requestId, throughTurnId) => invoke("desktop:fork-conversation", conversationId, requestId, throughTurnId),
    setConversationPinned: (conversationId, pinned) => invoke("desktop:set-conversation-pinned", conversationId, pinned),
    reorderWorkspaceConversations: (conversationIds) => invoke("desktop:reorder-workspace-conversations", conversationIds),
    saveWorkspaceConversationOrder: (workspaceId, conversationIds) => invoke("desktop:save-workspace-conversation-order", workspaceId, conversationIds),
    reorderPinnedItems: (items) => invoke("desktop:reorder-pinned-items", items),
    setNavigationPinned: (item, pinned) => invoke("desktop:set-navigation-pinned", item, pinned),
    archiveConversation: (conversationId) => invoke("desktop:archive-conversation", conversationId),
  };
}
