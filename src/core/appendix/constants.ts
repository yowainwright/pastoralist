export const OVERRIDE_PARENT_SEPARATOR_PATTERN = /(?<!@)>/;

export const PACKAGE_NAME_PATTERN = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;
export const MAVEN_PACKAGE_NAME_PATTERN = /^[a-z0-9_][a-z0-9-._]*:[a-z0-9_][a-z0-9-._]*$/i;

export const UNUSED_OVERRIDE_LABEL = "(unused override)";
export const UNKNOWN_DEPENDENCY_LABEL = "(dependency usage unknown)";
export const REMOVAL_OVERRIDE_LABEL = "(dependency removal override)";
export { NESTED_OVERRIDE_LABEL, SELF_OVERRIDE_KEY } from "./process/constants";
export const UNRESOLVED_OVERRIDE_KEY_LABEL = "(kept: unresolved override key)";
export const REQUIRED_BY_LABEL = "required by";
export const TRANSITIVE_DEPENDENCY_LABEL = "(transitive dependency)";
export const REQUIRED_BY_DEPENDENT_LIMIT = 3;

export const SECURITY_LEDGER_SOURCE = "security";
export const SECURITY_CONFIDENCE_CONFIRMATION_THRESHOLD = 2;
export const SECURITY_CONFIDENCE_CONFIRMED = "confirmed";
export const SECURITY_CONFIDENCE_POSSIBLE = "possible";
export const NPM_ALIAS_PREFIX = "npm:";
export const APPENDIX_SEMVER_PATTERN = /\d+(?:\.\d+){0,2}(?:-[0-9A-Za-z.-]+)?/;

export const LEDGER_CHANGE_FIELDS = [
  "reason",
  "cves",
  "severity",
  "vulnerableRange",
  "patchedVersion",
] as const;

export const NO_DEPENDENTS: string[] = [];
