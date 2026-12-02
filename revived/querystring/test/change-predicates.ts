/**
 * Change_Predicates for the revived querystring package.
 *
 * `RESURRECTION.md` documents no Behavior_Change and `behavior-changes.json` lists none
 * (`"behaviorChanges": []`), so no input is intentionally changed relative to
 * querystring@0.2.1. Every predicate here therefore returns false for every input, and the
 * Differential_Tests assert plain equality of the original and revived outcomes.
 *
 * When a later Exorcist run documents a Behavior_Change (for example for the `__proto__`,
 * `constructor` or `prototype` keys of `parse`), add one named, pure predicate per Behavior_Change
 * class here, implemented exactly as the rule in `RESURRECTION.md` states it, and call it from
 * `matchesAnyChange`. A predicate may call the original package, but never the revived package.
 */

/** Names of the Behavior_Change classes that have a Change_Predicate. Empty: none documented. */
export const DOCUMENTED_CHANGE_CLASSES: readonly string[] = [];

/**
 * Placeholder Change_Predicate. True exactly for inputs whose output the Exorcist intentionally
 * changed. No change is documented, so it is false for every call of every export.
 */
export function changedByDocumentedChange(_fn: string, _args: readonly unknown[]): boolean {
  return false;
}

/** True when any Change_Predicate matches a call of the export `fn` with `args`. */
export function matchesAnyChange(fn: string, args: readonly unknown[]): boolean {
  return changedByDocumentedChange(fn, args);
}
