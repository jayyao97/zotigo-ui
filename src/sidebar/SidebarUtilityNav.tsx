import type { RefObject } from "react";
import { Bot, Blocks, CalendarClock, GitBranch, House } from "lucide-react";
import { t } from "../../shared/i18n/index";

export function SidebarUtilityNav({
  channelsOpen,
  repositoriesOpen,
  scheduledOpen,
  channelsEntryButton,
  onHome,
  onMainAgent,
  mainSelected,
  onScheduled,
  onChannels,
  onRepositories,
}: {
  channelsOpen: boolean;
  repositoriesOpen: boolean;
  scheduledOpen: boolean;
  channelsEntryButton: RefObject<HTMLButtonElement | null>;
  onHome: () => void;
  onMainAgent?: () => void;
  mainSelected?: boolean;
  onScheduled: () => void;
  onChannels: () => void;
  onRepositories: () => void;
}) {
  const home = !mainSelected && !channelsOpen && !repositoriesOpen && !scheduledOpen;
  return (
        <nav className="utility-nav" aria-label={t("app.navigation")}>
          {onMainAgent && <button type="button" aria-label={t("main.name")} aria-pressed={mainSelected} className={mainSelected ? "selected" : ""} onClick={onMainAgent}>
            <Bot size={18} strokeWidth={1.8} />
            <span className="utility-nav-label">{t("main.name")}</span>
          </button>}
          <button type="button" aria-label={t("app.home")} aria-pressed={home} className={home ? "selected" : ""} onClick={onHome}>
            <House size={18} strokeWidth={1.8} />
            <span className="utility-nav-label">{t("app.home")}</span>
          </button>
          <button type="button" aria-label={t("app.scheduled")} aria-pressed={scheduledOpen} className={scheduledOpen ? "selected" : ""} onClick={onScheduled}>
            <CalendarClock size={15} strokeWidth={1.8} />
            <span className="utility-nav-label">{t("app.scheduled")}</span>
          </button>
          <button ref={channelsEntryButton} type="button" aria-label={t("app.channels")} aria-pressed={channelsOpen} className={channelsOpen ? "selected" : ""} onClick={onChannels}>
            <Blocks size={15} strokeWidth={1.8} />
            <span className="utility-nav-label">{t("app.channels")}</span>
          </button>
          <button type="button" aria-label={t("repositories.library")} aria-pressed={repositoriesOpen} className={repositoriesOpen ? "selected" : ""} onClick={onRepositories}>
            <GitBranch size={16} strokeWidth={1.8} />
            <span className="utility-nav-label">{t("repositories.library")}</span>
          </button>
        </nav>
  );
}
