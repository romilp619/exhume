import { REVIVED_PACKAGE_SCOPE } from "./config";

/**
 * A Valid_Scope: "@" followed by 1 to 100 characters from [a-z0-9-_.], where
 * the first of those characters is neither "." nor "_".
 */
const VALID_SCOPE = /^@[a-z0-9-][a-z0-9\-_.]{0,99}$/;

/** Returns true when `scope` is a Valid_Scope. Pure, never throws. */
export function isValidScope(scope: string): boolean {
  return typeof scope === "string" && VALID_SCOPE.test(scope);
}

/**
 * Published_Name_Builder. An unscoped original name `<name>` becomes
 * `<scope>/<name>`; a scoped original name `@<origScope>/<name>` becomes
 * `<scope>/<origScope>__<name>`. `scope` defaults to REVIVED_PACKAGE_SCOPE.
 * Pure, never throws for names accepted by the Package_Name_Validator.
 */
export function toPublishedName(
  originalName: string,
  scope: string = REVIVED_PACKAGE_SCOPE,
): string {
  if (originalName.startsWith("@")) {
    const rest = originalName.slice(1);
    const slash = rest.indexOf("/");
    if (slash !== -1) {
      const origScope = rest.slice(0, slash);
      const local = rest.slice(slash + 1);
      return `${scope}/${origScope}__${local}`;
    }
  }
  return `${scope}/${originalName}`;
}
