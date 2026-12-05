import { t } from "./i18n/index";
import type { RequestContext } from "./zotigod";

// The daemon frames scheduled runs for the model; users only need the
// instruction, since the kicker already names the schedule.
export function displayOriginText(context: RequestContext | undefined, text: string): string {
  if (context?.source !== "schedule") return text;
  const marker = "\n\nInstruction:\n";
  const index = text.indexOf(marker);
  return index >= 0 ? text.slice(index + marker.length) : text;
}

export function formatChannelOrigin(context: RequestContext | undefined): string | undefined {
  if (!context) return undefined;
  // completion_trigger is the pre-rename source still present in history.
  if (context.source === "trigger" || context.source === "completion_trigger") return [t("completionTriggers.notification"), context.conversation_name].filter(Boolean).join(" · ");
  if (context.source === "schedule") return [t("schedules.origin"), context.conversation_name].filter(Boolean).join(" · ");
  const source = context.source === "feishu" ? t("channelsPage.feishu") : context.source;
  const conversation = context.conversation_name || context.external_conversation_id;
  const sender = context.actor.display_name || context.actor.id;
  const actorRole = context.actor.role === "owner" ? t("channelOrigin.owner") : undefined;
  return [source, conversation, sender, actorRole].filter(Boolean).join(" · ") || undefined;
}
