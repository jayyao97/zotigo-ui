/**
 * Return while the skill menu is open picks the first match, as on the Web,
 * and is consumed even without a match, so an unfinished `/command` is not
 * sent. With the menu closed it does nothing and Return sends.
 */
export function skillMenuReturn<T>(open: boolean, matches: T[], choose: (skill: T) => void): boolean {
  if (!open) return false;
  if (matches.length) choose(matches[0]);
  return true;
}
