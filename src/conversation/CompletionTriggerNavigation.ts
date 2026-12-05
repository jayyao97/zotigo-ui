import { createContext } from "react";
export { createdCompletionTrigger, isSessionWatchCall } from "../../shared/completionTriggerDisplay";

export const CompletionTriggerNavigation = createContext<((id: string) => void) | null>(null);
