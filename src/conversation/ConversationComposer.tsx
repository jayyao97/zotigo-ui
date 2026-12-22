import { profileLabel } from "../../shared/modelSettings";
import { stateLabel } from "../../shared/i18n/display";
import { useLocale } from "../i18n";
import { t } from "../../shared/i18n/index";
import { AttachmentMenu } from "./AttachmentMenu";
import { AttachmentCard } from "./AttachmentCard";
import { SkillPromptEditor, type SkillPromptEditorHandle } from "../SkillPromptEditor";
import { createPortal } from "react-dom";
import { favoriteKey, type ModelFavorite, type ModelFavoritesControl } from "../modelFavorites";
import {
  type FormEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowUp,
  Blocks,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Folder,
  FolderPlus,
  GitBranch,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

import type { AgentCatalogEntry, AgentKind, AgentModel, ApprovalPolicy, RuntimeProfile, SkillSummary } from "../../shared/zotigod";
import type { DesktopProject, DesktopWorkspace } from "../../shared/clientTypes";
import { approvalPolicyLabel, approvalPolicyDescription } from "../../shared/approvalPolicy";

export type ComposerAttachment = {
  id: string;
  kind: "image" | "video" | "file";
  name: string;
  file: File;
  mimeType: string;
  url?: string;
  upload?: { state: "uploading" } | { state: "ready"; path: string } | { state: "failed"; error: string };
};

export function ComposerSkills({
  skills,
  loading,
  error,
  open,
  activeIndex,
  onSelect,
  onHighlight,
}: {
  skills: SkillSummary[];
  selectedSkillNames: string[];
  loading: boolean;
  error: string | null;
  open: boolean;
  activeIndex: number;
  onSelect: (skill: SkillSummary) => void;
  onHighlight: (index: number) => void;
}) {
  useLocale();
  if (!open) return null;
  return (
    <>
      {open && (
        <div className="skill-command-menu" role="listbox" aria-label={t("conversationComposer.skills")}>
          <div className="skill-command-heading">
            <Blocks size={14} strokeWidth={1.8} />
            <span>{t("conversationComposer.skills")}</span>
            <small>{t("conversationComposer.navigateEnterSelect")}</small>
          </div>
          <div className="skill-command-options">
            {loading ? (
              <p>{t("conversationComposer.loadingSkills")}</p>
            ) : error ? (
              <p className="error">{t("conversationComposer.couldNotLoadSkills")}{" "}{error}</p>
            ) : skills.length === 0 ? (
              <p>{t("conversationComposer.noMatchingSkills")}</p>
            ) : skills.map((skill, index) => (
              <button
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                key={skill.name}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => onHighlight(index)}
                onClick={() => onSelect(skill)}
              >
                <Sparkles size={14} strokeWidth={1.8} />
                <span>
                  <strong>{skill.name}</strong>
                  <small>{skill.description}</small>
                </span>
                <em>{skill.scope}</em>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}


export function ComposerAttachmentStrip({
  attachments,
  onPreview,
  onRemove,
}: {
  attachments: ComposerAttachment[];
  onPreview: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  useLocale();
  if (attachments.length === 0) {
    return null;
  }
  return (
    <div className="composer-attachments" aria-label={t("conversationComposer.pendingAttachments")}>
      {attachments.map((attachment) => (
        <AttachmentCard key={attachment.id} attachment={attachment} onPreview={() => onPreview(attachment.id)} onRemove={() => onRemove(attachment.id)} />
      ))}
    </div>
  );
}

export function NewSessionPrompt({
  onConfigureModels,
  editorKey,
  onCaretChange,
  favorites,
  selectedProject,
  selectedWorkspace,
  requiresWorkspace,
  message,
  isBusy,
  prompt,
  skills,
  selectedSkillNames,
  skillsLoading,
  skillsError,
  skillMenuOpen,
  skillMenuIndex,
  attachments,
  projects,
  workspaces,
  onCreate,
  onPromptChange,
  onPromptKeyDown,
  onSelectSkill,
  onHighlightSkill,
  onPromptPaste,
  onPreviewAttachment,
  onRemoveAttachment,
  onAddAttachment,
  onSelectProject,
  onSelectWorkspace,
  onCreateProject,
  onCreateWorkspace,
  profiles,
  selectedProfile,
  profilesLoading,
  onSelectProfile,
  agents,
  agentsLoading,
  selectedAgent,
  onSelectAgent,
  codexModels,
  selectedCodexModel,
  selectedCodexReasoningEffort,
  onSelectCodexModel,
  onSelectCodexReasoningEffort,
  selectedApprovalPolicy,
  onSelectApprovalPolicy,
  runtimeAvailable,
}: {
  favorites: ModelFavoritesControl;
  selectedProject: DesktopProject | null;
  selectedWorkspace: DesktopWorkspace | null;
  requiresWorkspace: boolean;
  message: string | null;
  isBusy: boolean;
  prompt: string;
  skills: SkillSummary[];
  selectedSkillNames: string[];
  skillsLoading: boolean;
  skillsError: string | null;
  skillMenuOpen: boolean;
  skillMenuIndex: number;
  attachments: ComposerAttachment[];
  projects: DesktopProject[];
  workspaces: DesktopWorkspace[];
  onCreate: (prompt: string) => void;
  editorKey: string;
  onCaretChange: (caret: number) => void;
  onPromptChange: (prompt: string, caret?: number, skills?: string[]) => void;
  onPromptKeyDown: (event: globalThis.KeyboardEvent) => void;
  onSelectSkill: (skill: SkillSummary) => void;
  onHighlightSkill: (index: number) => void;
  onPromptPaste: (event: globalThis.ClipboardEvent) => void;
  onPreviewAttachment: (id: string) => void;
  onRemoveAttachment: (id: string) => void;
  onAddAttachment: (accept?: string) => void;
  onSelectProject: (projectId: string | null) => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onCreateProject: () => void;
  onCreateWorkspace: (project: DesktopProject) => void;
  profiles: RuntimeProfile[];
  selectedProfile: string;
  profilesLoading: boolean;
  onConfigureModels?: () => void;
  onSelectProfile: (profile: string) => void;
  agents: AgentCatalogEntry[];
  agentsLoading: boolean;
  selectedAgent: AgentKind;
  onSelectAgent: (agent: AgentKind) => void;
  codexModels: AgentModel[];
  selectedCodexModel: string;
  selectedCodexReasoningEffort: string;
  onSelectCodexModel: (model: string) => void;
  onSelectCodexReasoningEffort: (effort: string) => void;
  selectedApprovalPolicy: ApprovalPolicy;
  onSelectApprovalPolicy: (approvalPolicy: ApprovalPolicy) => void;
  runtimeAvailable: boolean;
}) {
  useLocale();
  const promptTextareaRef = useRef<SkillPromptEditorHandle | null>(null);
  const projectPickerRef = useRef<HTMLDivElement | null>(null);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projectQuery, setProjectQuery] = useState("");
  const selectedCodexModelEntry = codexModels.find((model) => model.id === selectedCodexModel);
  const runtimeReady = selectedAgent === "codex"
    ? Boolean(selectedCodexModel && selectedCodexReasoningEffort)
    : profiles.length > 0;
  const workspaceGroups = useMemo(() => {
    const query = projectQuery.trim().toLocaleLowerCase();
    return projects.flatMap((project) => {
      const projectMatches = project.name.toLocaleLowerCase().includes(query);
      const readyWorkspaces = workspaces.filter(
        (workspace) =>
          workspace.project_id === project.id
          && workspace.status === "ready"
          && (!query || projectMatches || workspace.title.toLocaleLowerCase().includes(query)),
      );
      if (query && !projectMatches && readyWorkspaces.length === 0) {
        return [];
      }
      return [{ project, workspaces: readyWorkspaces }];
    });
  }, [projectQuery, projects, workspaces]);


  useEffect(() => {
    if (!projectMenuOpen) {
      return;
    }
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !projectPickerRef.current?.contains(event.target)) {
        setProjectMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => window.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [projectMenuOpen]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onCreate(prompt);
  }

  return (
    <div className="new-chat">
      {!profilesLoading && profiles.length === 0 && onConfigureModels && <button type="button" className="settings-secondary-button" onClick={onConfigureModels}>{t("models.open")}</button>}
      <form className="new-chat-composer" onSubmit={submit}>
        <div className="new-chat-project-context" ref={projectPickerRef}>
          <button
            type="button"
            className="new-chat-project-trigger"
            aria-expanded={projectMenuOpen}
            disabled={!runtimeAvailable || isBusy}
            onClick={() => {
              setProjectQuery("");
              setProjectMenuOpen((open) => !open);
            }}
          >
            <Folder size={14} strokeWidth={1.8} />
            <span>
              {selectedWorkspace
                ? `${selectedProject?.name ?? t("app.project")} / ${selectedWorkspace.title}`
                : selectedProject
                  ? t("conversationComposer.chooseWorkspace", { p0: selectedProject.name })
                  : t("app.scratch")}
            </span>
            <ChevronDown size={13} strokeWidth={1.8} />
          </button>

          {projectMenuOpen && (
            <div className="new-chat-project-menu">
              <label className="new-chat-project-search">
                <Search size={14} strokeWidth={1.8} />
                <input
                  autoFocus
                  value={projectQuery}
                  onChange={(event) => setProjectQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setProjectMenuOpen(false);
                    }
                  }}
                  placeholder={t("conversationComposer.searchWorkspaces")}
                />
              </label>
              <div className="new-chat-project-options" aria-label={t("conversationComposer.workspacePicker")}>
                <div className="new-chat-workspace-groups">
                  {workspaceGroups.map(({ project, workspaces: projectWorkspaces }) => (
                    <div className="new-chat-project-option-group" key={project.id}>
                      <div className="new-chat-project-group-label">
                        <Folder size={14} strokeWidth={1.8} />
                        <span>{project.name}</span>
                      </div>
                      {projectWorkspaces.map((workspace) => (
                        <button
                          type="button"
                          className="new-chat-workspace-option"
                          aria-selected={workspace.id === selectedWorkspace?.id}
                          key={workspace.id}
                          onClick={() => {
                            onSelectWorkspace(workspace.id);
                            setProjectMenuOpen(false);
                          }}
                        >
                          <GitBranch size={13} strokeWidth={1.8} />
                          <span>{workspace.title}</span>
                          {workspace.id === selectedWorkspace?.id && <Check size={14} strokeWidth={2} />}
                        </button>
                      ))}
                      {projectWorkspaces.length === 0 && (
                        <button
                          type="button"
                          className="new-chat-create-workspace-option"
                          onClick={() => {
                            setProjectMenuOpen(false);
                            onCreateWorkspace(project);
                          }}
                        >
                          <Plus size={13} strokeWidth={1.8} />
                          <span>{t("conversationComposer.createWorkspace")}</span>
                        </button>
                      )}
                    </div>
                  ))}
                  {projectQuery.trim() && workspaceGroups.length === 0 && <p>{t("conversationComposer.noMatchingWorkspaces")}</p>}
                </div>
                <div className="new-chat-project-actions">
                  <button
                    type="button"
                    aria-selected={!selectedProject}
                    onClick={() => {
                      onSelectProject(null);
                      setProjectMenuOpen(false);
                    }}
                  >
                    <Circle size={13} strokeWidth={1.8} />
                    <span>{t("conversationComposer.scratchNoProjectOrWorkspace")}</span>
                    {!selectedProject && <Check size={14} strokeWidth={2} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProjectMenuOpen(false);
                      onCreateProject();
                    }}
                  >
                    <FolderPlus size={13} strokeWidth={1.8} />
                    <span>{t("conversationComposer.createProject")}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {requiresWorkspace && (
          <p className="new-chat-workspace-hint">
            {t("conversationComposer.chooseAnExistingWorkspaceOrSwitchToScratch")}</p>
        )}

        <div className="new-chat-input">
          <ComposerSkills
            skills={skills}
            selectedSkillNames={selectedSkillNames}
            loading={skillsLoading}
            error={skillsError}
            open={skillMenuOpen}
            activeIndex={skillMenuIndex}
            onSelect={onSelectSkill}
            onHighlight={onHighlightSkill}
          />
          <ComposerAttachmentStrip
            attachments={attachments}
            onPreview={onPreviewAttachment}
            onRemove={onRemoveAttachment}
          />
          <SkillPromptEditor
            key={editorKey}
            skills={selectedSkillNames}
            onCaretChange={onCaretChange}
            ref={promptTextareaRef}
            value={prompt}
            onChange={onPromptChange}
            onPaste={onPromptPaste}
            onKeyDown={onPromptKeyDown}
            placeholder={t("conversationComposer.doAnything")}
            autoFocus
          />
          <button
            type="submit"
            className="send-button"
            disabled={
              !runtimeAvailable
              || requiresWorkspace
              || isBusy
              || profilesLoading
              || agentsLoading
              || !runtimeReady
              || (prompt.trim() === "" && attachments.length === 0)
            }
            aria-label={t("conversationComposer.createSession")}
          >
            <ArrowUp size={19} strokeWidth={2.2} />
          </button>
        </div>
        <div className="new-chat-meta">
          <AttachmentMenu key={editorKey} onPick={onAddAttachment} disabled={isBusy} />
          <ApprovalPolicyPicker
            value={selectedApprovalPolicy}
            onChange={onSelectApprovalPolicy}
            disabled={isBusy}
          />
          <RuntimeSettingsPicker
            favorites={favorites}
            agents={agents}
            selectedAgent={selectedAgent}
            onSelectAgent={onSelectAgent}
            profiles={profiles}
            selectedProfile={selectedProfile}
            onSelectProfile={onSelectProfile}
            codexModels={codexModels}
            selectedCodexModel={selectedCodexModel}
            onSelectCodexModel={onSelectCodexModel}
            selectedCodexReasoningEffort={selectedCodexReasoningEffort}
            onSelectCodexReasoningEffort={onSelectCodexReasoningEffort}
            codexSettingsDisabled={!selectedCodexModelEntry}
            disabled={isBusy || profilesLoading || agentsLoading}
          />
        </div>
      </form>

      {message && <p className="new-chat-error">{message}</p>}
    </div>
  );
}

export function codexModelLabel(models: AgentModel[], modelId: string): string {
  return models.find((model) => model.id === modelId)?.display_name || modelId || t("app.codex");
}

export { compatibleReasoningEffort } from "../../shared/modelSelection";

export function RuntimeSettingsPicker({
  favorites,
  agents,
  selectedAgent,
  onSelectAgent,
  profiles,
  selectedProfile,
  onSelectProfile,
  codexModels,
  selectedCodexModel,
  onSelectCodexModel,
  selectedCodexReasoningEffort,
  onSelectCodexReasoningEffort,
  allowDefaultProfile = false,
  requireNamedProfile = false,
  defaultProfileLabel = t("channelsPage.workspaceDefault2"),
  profileDisabled = false,
  codexSettingsDisabled = false,
  agentLocked = false,
  switchRuntime = false,
  disabled,
}: {
  favorites: ModelFavoritesControl;
  agents: Pick<AgentCatalogEntry, "id" | "label">[];
  selectedAgent: AgentKind;
  onSelectAgent: (agent: AgentKind) => void;
  profiles: RuntimeProfile[];
  selectedProfile: string;
  onSelectProfile: (profile: string) => void;
  codexModels: AgentModel[];
  selectedCodexModel: string;
  onSelectCodexModel: (model: string) => void;
  selectedCodexReasoningEffort: string;
  onSelectCodexReasoningEffort: (effort: string) => void;
  allowDefaultProfile?: boolean;
  /** Switching to Zotigo needs a profile to name; disabled until profiles load. */
  requireNamedProfile?: boolean;
  defaultProfileLabel?: string;
  profileDisabled?: boolean;
  codexSettingsDisabled?: boolean;
  agentLocked?: boolean;
  switchRuntime?: boolean;
  disabled: boolean;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const [position, setPosition] = useState({ left: 8, bottom: 8, side: "left" });
  const [section, setSection] = useState<"agent" | "profile" | "model" | "thinking" | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const selectedModel = codexModels.find((model) => model.id === selectedCodexModel);
  const selectedAgentLabel = agents.find((agent) => agent.id === selectedAgent)?.label ?? selectedAgent;

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const rect = pickerRef.current!.getBoundingClientRect();
      const left = Math.max(8, Math.min(rect.right - 272, window.innerWidth - 280));
      setPosition({ left, bottom: Math.min(Math.max(8, window.innerHeight - rect.top + 10), Math.max(8, window.innerHeight - (menuRef.current?.offsetHeight ?? 200) - 8)),
        side: left >= 288 ? "left" : window.innerWidth - left - 272 >= 288 ? "right" : "inline" });
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(pickerRef.current!);
    if (menuRef.current) observer?.observe(menuRef.current);
    const conversation = pickerRef.current?.closest(".conversation");
    if (conversation) observer?.observe(conversation);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => { observer?.disconnect(); window.removeEventListener("resize", update); window.removeEventListener("scroll", update, true); };
  }, [open, custom]);

  const wasDisabled = useRef(disabled);
  useLayoutEffect(() => {
    const resuming = wasDisabled.current && !disabled;
    wasDisabled.current = disabled;
    if (section === "agent" && agentLocked) {
      setSection(null);
      return;
    }
    if (open && !disabled) {
      // Saving can blur a disabled item. Respect focus moved elsewhere during the request.
      if (resuming && document.activeElement !== document.body) return;
      const activeMenu = section ? submenuRef.current : menuRef.current;
      const selected = activeMenu?.querySelector<HTMLButtonElement>('[aria-checked="true"]:not(:disabled)');
      (selected ?? activeMenu?.querySelector<HTMLButtonElement>('button:not(:disabled)'))?.focus();
    }
  }, [open, section, custom, agentLocked, disabled]);

  function focusSectionTrigger(target: NonNullable<typeof section>) {
    requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLButtonElement>(`[data-runtime-section="${target}"]`)?.focus();
    });
  }

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !pickerRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) {
        setOpen(false);
        setSection(null);
      }
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (section) {
          const previousSection = section;
          setSection(null);
          focusSectionTrigger(previousSection);
        }
        else if (custom) setCustom(false);
        else {
          setOpen(false);
          pickerRef.current?.querySelector("button")?.focus();
        }
      }
    };
    window.addEventListener("pointerdown", closeOnOutsidePointer);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", closeOnOutsidePointer);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open, section, custom]);

  const currentFavorite: ModelFavorite = selectedAgent === "codex"
    ? { agent: "codex", model: selectedCodexModel, reasoningEffort: selectedCodexReasoningEffort }
    : { agent: "zotigo", profile: selectedProfile };
  const otherRuntime: ModelFavorite[] = !switchRuntime ? [] : selectedAgent === "codex"
    ? profiles.map(({ name }) => ({ agent: "zotigo", profile: name }))
    : codexModels.flatMap(model => model.supported_reasoning_efforts.map(reasoningEffort =>
        ({ agent: "codex" as const, model: model.id, reasoningEffort })));
  function favoriteUnavailable(item: ModelFavorite): boolean {
    if (disabled || (agentLocked && item.agent !== selectedAgent)) return true;
    if (!agents.some((agent) => agent.id === item.agent)) return true;
    if (item.agent === "zotigo") return profileDisabled || !profiles.some((profile) => profile.name === item.profile);
    const model = codexModels.find((model) => model.id === item.model);
    return codexSettingsDisabled || !model || !model.supported_reasoning_efforts.includes(item.reasoningEffort);
  }
  const profileTitle = (name: string) => profileLabel(name, profiles, allowDefaultProfile ? defaultProfileLabel : undefined);
  function favoriteLabel(item: ModelFavorite) {
    return item.agent === "codex" ? `${codexModelLabel(codexModels, item.model)} · ${stateLabel(item.reasoningEffort)}` : profileTitle(item.profile);
  }

  const selectedProfileLabel = profileTitle(selectedProfile) || (allowDefaultProfile ? defaultProfileLabel : t("app.zotigo"));
  const label = selectedAgent === "codex"
    ? `${codexModelLabel(codexModels, selectedCodexModel)} · ${stateLabel(selectedCodexReasoningEffort) || t("app.thinking")}`
    : selectedProfileLabel;

  return (
    <div className="runtime-settings-wrap" ref={pickerRef}>
      <button
        type="button"
        className="composer-model runtime-settings-trigger"
        aria-label={t("conversationComposer.runtimeSettings", { p0: label })}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          setSection(null);
          setCustom(false);
          setOpen((current) => !current);
        }}
      >
        <span>{label}</span>
        <ChevronDown size={14} strokeWidth={1.8} />
      </button>
      {open && createPortal(
        <div style={{ position: "fixed", left: position.left, bottom: position.bottom, right: "auto" }} data-submenu-side={position.side} className="runtime-settings-menu" ref={menuRef} role="menu" aria-label={t("conversationComposer.runtimeSettings2")}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") {
              const target = (document.activeElement as HTMLElement | null)?.dataset.runtimeSection as typeof section;
              if (target) {
                event.preventDefault();
                setSection(target);
              }
              return;
            }
            if (event.key === "ArrowLeft" && section) {
              event.preventDefault();
              const previousSection = section;
              setSection(null);
              focusSectionTrigger(previousSection);
              return;
            }
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const activeMenu = submenuRef.current?.contains(document.activeElement) ? submenuRef.current : menuRef.current;
            const buttons = Array.from(activeMenu?.querySelectorAll<HTMLButtonElement>(":scope > button:not(:disabled), :scope > .runtime-favorites-list button:not(:disabled)") ?? []);
            const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
            const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
              : (current + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
            buttons[index]?.focus();
          }}
        >
          {!custom ? <>
            <div className="runtime-favorites-list">{favorites.items.map((item) => <div className="runtime-favorite" key={favoriteKey(item)}>
              <button type="button" role="menuitemradio" aria-checked={favoriteKey(item) === favoriteKey(currentFavorite)}
                disabled={favoriteUnavailable(item)} title={favoriteUnavailable(item) ? t("conversationComposer.unavailableForThisSessionOrRuntime") : favoriteLabel(item)}
                onClick={() => { favorites.select(item); setOpen(false); }}>
                <span>{favoriteLabel(item)}<small>{item.agent === "codex" ? t("app.codex") : t("app.zotigo")}</small></span>
                {favoriteKey(item) === favoriteKey(currentFavorite) && <Check size={15} />}
              </button>

            </div>)}</div>
            {favorites.error ? <p className="runtime-favorites-empty" role="alert">{favorites.error}</p>
              : favorites.items.length === 0 && <p className="runtime-favorites-empty" role="status">
                {favorites.ready === false ? t("favorites.loading") : t("conversationComposer.addFavoritesInModels")}
              </p>}
            <button type="button" className="runtime-settings-row" role="menuitem" disabled={disabled} onClick={() => setCustom(true)}><strong>{t("conversationComposer.custom")}</strong><span /><ChevronRight size={15} /></button>
          </> : <>
          <button type="button" className="runtime-settings-row" role="menuitem" disabled={disabled} onClick={() => { setCustom(false); setSection(null); }}><strong><ChevronLeft size={14} /> {t("conversationComposer.favorites")}</strong></button>
          <button
            type="button"
            className="runtime-settings-row"
            role="menuitem"
            aria-haspopup={!agentLocked ? "menu" : undefined}
            aria-expanded={!agentLocked ? section === "agent" : undefined}
            data-runtime-section="agent"
            disabled={disabled || agentLocked}
            onClick={() => setSection("agent")}
            onPointerEnter={(event) => { if (event.pointerType === "mouse" && !disabled && !agentLocked) setSection("agent"); }}
          >
            <strong>{t(switchRuntime ? "main.switchRuntime" : "app.agent")}</strong>
            <span>{selectedAgentLabel}</span>
            {!agentLocked && <ChevronRight size={15} strokeWidth={1.8} />}
          </button>
          {selectedAgent === "codex" ? (
            <>
              <button
                type="button"
                className="runtime-settings-row"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={section === "model"}
                data-runtime-section="model"
                disabled={disabled || codexSettingsDisabled}
                onClick={() => setSection("model")}
                onPointerEnter={(event) => { if (event.pointerType === "mouse" && !disabled && !codexSettingsDisabled) setSection("model"); }}
              >
                <strong>{t("app.model")}</strong>
                <span>{codexModelLabel(codexModels, selectedCodexModel)}</span>
                <ChevronRight size={15} strokeWidth={1.8} />
              </button>
              <button
                type="button"
                className="runtime-settings-row"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={section === "thinking"}
                data-runtime-section="thinking"
                disabled={disabled || codexSettingsDisabled}
                onClick={() => setSection("thinking")}
                onPointerEnter={(event) => { if (event.pointerType === "mouse" && !disabled && !codexSettingsDisabled) setSection("thinking"); }}
              >
                <strong>{t("app.thinking")}</strong>
                <span>{stateLabel(selectedCodexReasoningEffort)}</span>
                <ChevronRight size={15} strokeWidth={1.8} />
              </button>
            </>
          ) : (
            <button
              type="button"
              className="runtime-settings-row"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={section === "profile"}
              data-runtime-section="profile"
              // With no named profile to offer the submenu would be empty;
              // the row keeps showing the saved name.
              disabled={disabled || profileDisabled || (requireNamedProfile && !profiles.length)}
              onClick={() => setSection("profile")}
              onPointerEnter={(event) => { if (event.pointerType === "mouse" && !disabled && !profileDisabled && !(requireNamedProfile && !profiles.length)) setSection("profile"); }}
            >
              <strong>{t("app.profile")}</strong>
              <span>{selectedProfileLabel}</span>
              <ChevronRight size={15} strokeWidth={1.8} />
            </button>
          )}
          {section && (
            <div className="runtime-settings-submenu" style={{ maxHeight: `min(360px, calc(100vh - ${position.bottom + 8}px))` }} ref={submenuRef} role="menu" aria-label={t("conversationComposer.options", { p0: section })}>
              {position.side === "inline" && <button type="button" role="menuitem" onClick={() => { const previous = section; setSection(null); focusSectionTrigger(previous); }}><span><ChevronLeft size={14} /> {t("channelsPage.back")}</span></button>}
              {section === "agent" && otherRuntime.map(choice => (
                <button type="button" role="menuitem" key={favoriteKey(choice)} disabled={favoriteUnavailable(choice)}
                  onClick={() => { favorites.select(choice); setOpen(false); }}>
                  <span>{favoriteLabel(choice)}</span>
                </button>
              ))}
              {section === "agent" && !switchRuntime && agents.map((agent) => (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={agent.id === selectedAgent}
                  key={agent.id}
                  disabled={disabled || (agent.id === "zotigo" && agent.id !== selectedAgent && requireNamedProfile && (profileDisabled || !profiles.length))}
                  onClick={() => { onSelectAgent(agent.id); setSection(null); }}
                >
                  <span>{agent.label}</span>
                  {agent.id === selectedAgent && <Check size={15} strokeWidth={2} />}
                </button>
              ))}
              {section === "profile" && allowDefaultProfile && (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={selectedProfile === ""}
                  disabled={disabled || profileDisabled}
                  onClick={() => onSelectProfile("")}
                >
                  <span>{defaultProfileLabel}</span>
                  {selectedProfile === "" && <Check size={15} strokeWidth={2} />}
                </button>
              )}
              {section === "profile" && profiles.map((profile) => (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={profile.name === selectedProfile}
                  key={profile.name}
                  disabled={disabled || profileDisabled}
                  onClick={() => onSelectProfile(profile.name)}
                >
                  <span title={profile.name}>{profileTitle(profile.name)}</span>
                  {profile.name === selectedProfile && <Check size={15} strokeWidth={2} />}
                </button>
              ))}
              {section === "model" && codexModels.map((model) => (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={model.id === selectedCodexModel}
                  key={model.id}
                  disabled={disabled || codexSettingsDisabled}
                  onClick={() => onSelectCodexModel(model.id)}
                >
                  <span>{model.display_name}</span>
                  {model.id === selectedCodexModel && <Check size={15} strokeWidth={2} />}
                </button>
              ))}
              {section === "thinking" && (selectedModel?.supported_reasoning_efforts ?? []).map((effort) => (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={effort === selectedCodexReasoningEffort}
                  key={effort}
                  disabled={disabled || codexSettingsDisabled}
                  onClick={() => onSelectCodexReasoningEffort(effort)}
                >
                  <span>{stateLabel(effort)}</span>
                  {effort === selectedCodexReasoningEffort && <Check size={15} strokeWidth={2} />}
                </button>
              ))}
            </div>
          )}
          </>}
        </div>, document.body
      )}
    </div>
  );
}

export function ApprovalPolicyPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: ApprovalPolicy | null;
  onChange: (value: ApprovalPolicy) => void;
  disabled?: boolean;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const isFullAccess = value === "bypass_permissions";

  useEffect(() => {
    if (!open) {
      return;
    }
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !pickerRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", closeOnOutsidePointer);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", closeOnOutsidePointer);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  function choose(nextValue: ApprovalPolicy) {
    setOpen(false);
    if (nextValue !== value) {
      onChange(nextValue);
    }
  }

  return (
    <div className="approval-policy-wrap" ref={pickerRef}>
      <button
        type="button"
        className={`composer-pill approval-policy-trigger ${isFullAccess ? "full-access" : "auto"}`}
        aria-label={t("conversationComposer.accessMode", { p0: approvalPolicyLabel(value) })}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        {isFullAccess ? (
          <ShieldAlert size={16} strokeWidth={1.8} />
        ) : (
          <ShieldCheck size={16} strokeWidth={1.8} />
        )}
        {approvalPolicyLabel(value)}
        <ChevronDown size={14} strokeWidth={1.8} />
      </button>
      {open && (
        <div className="approval-policy-menu" role="menu" aria-label={t("conversationComposer.accessMode2")}>
          <button type="button" role="menuitemradio" aria-checked={value === "manual"} onClick={() => choose("manual")}>
            <ShieldCheck size={16} strokeWidth={1.8} />
            <span>
              <strong>{t("approvalPolicy.manual")}</strong>
              <small>{t("conversationComposer.askBeforeEveryChange")}</small>
            </span>
            {value === "manual" && <Check size={15} strokeWidth={2} />}
          </button>
          <button type="button" role="menuitemradio" aria-checked={value === "auto"} onClick={() => choose("auto")}>
            <ShieldCheck size={16} strokeWidth={1.8} />
            <span>
              <strong>{t("channelsPage.auto")}</strong>
              <small>{approvalPolicyDescription("auto")}</small>
            </span>
            {value === "auto" && <Check size={15} strokeWidth={2} />}
          </button>
          <button
            type="button"
            className="full-access-option"
            role="menuitemradio"
            aria-checked={value === "bypass_permissions"}
            onClick={() => choose("bypass_permissions")}
          >
            <ShieldAlert size={16} strokeWidth={1.8} />
            <span>
              <strong>{t("channelsPage.fullAccess")}</strong>
              <small>{approvalPolicyDescription("bypass_permissions")}</small>
            </span>
            {value === "bypass_permissions" && <Check size={15} strokeWidth={2} />}
          </button>
        </div>
      )}
    </div>
  );
}
