export type NameResult = { ok: true } | { ok: false; reason: string };

/** Maximum length of a full package name, including `@scope/` for scoped names. */
const MAX_NAME_LENGTH = 214;

/**
 * Characters that `encodeURIComponent` leaves unchanged. This is the rule npm
 * applies to legacy package names, and it means a name can be placed in a URL
 * path without escaping. Uppercase letters are included so legacy names such as
 * `JSONStream` are accepted.
 */
const URL_SAFE_NAME = /^[A-Za-z0-9\-_.!~*'()]+$/;

function checkPart(part: string, label: string): string | null {
  if (part.length === 0) {
    return `${label} must not be empty`;
  }
  if (part !== part.trim()) {
    return `${label} must not have leading or trailing whitespace`;
  }
  if (part.startsWith(".") || part.startsWith("_")) {
    return `${label} must not start with "." or "_"`;
  }
  if (!URL_SAFE_NAME.test(part)) {
    return `${label} must contain only URL-safe characters`;
  }
  return null;
}

/**
 * Validates a package name against npm naming rules, accepting legacy names
 * (including uppercase letters). Total: never throws, for any input.
 */
export function validatePackageName(name: string): NameResult {
  if (typeof name !== "string") {
    return { ok: false, reason: "Package name must be a string" };
  }
  if (name.length === 0) {
    return { ok: false, reason: "Package name must not be empty" };
  }
  if (name.length > MAX_NAME_LENGTH) {
    return {
      ok: false,
      reason: `Package name must be at most ${MAX_NAME_LENGTH} characters`,
    };
  }

  if (name.startsWith("@")) {
    const rest = name.slice(1);
    const slash = rest.indexOf("/");
    if (slash === -1) {
      return {
        ok: false,
        reason: 'Scoped package name must have the form "@scope/name"',
      };
    }
    const scope = rest.slice(0, slash);
    const local = rest.slice(slash + 1);
    const scopeProblem = checkPart(scope, "Package scope");
    if (scopeProblem) return { ok: false, reason: scopeProblem };
    const nameProblem = checkPart(local, "Package name");
    if (nameProblem) return { ok: false, reason: nameProblem };
    return { ok: true };
  }

  const problem = checkPart(name, "Package name");
  return problem ? { ok: false, reason: problem } : { ok: true };
}
