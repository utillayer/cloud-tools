// Path pattern matching for CloudFront cache behaviors. Pure functions, no DOM.
// Fact IDs in comments refer to docs/cloudfront-facts.md.

import type { Behavior, Finding } from "./types.ts";

export const MAX_PATTERN_LENGTH = 255; // [P8]
export const MAX_CACHE_BEHAVIORS = 75; // [P15] default quota

// [P9]: A-Z a-z 0-9 _ - . * $ / ~ " ' @ : + &, plus ? from [P5].
const ALLOWED_PATTERN_CHARS = /^[A-Za-z0-9_\-.*$/~"'@:+&?]*$/;

/** Adds the implied leading slash [P3]. */
export function normalizePattern(pattern: string): string {
  const p = pattern.trim();
  return p.startsWith("/") ? p : `/${p}`;
}

export interface NormalizedPath {
  /** The path CloudFront matches against patterns. */
  path: string;
  /** Query string that was removed, without the leading "?", or null. */
  query: string | null;
  /** Human-readable list of what changed. */
  steps: string[];
}

/**
 * Turns what a user typed into the path CloudFront matches:
 * drops the query string [P7], adds the leading slash [P3],
 * collapses repeated slashes and removes dot segments [P10].
 * Percent-encoding is left as typed [P11].
 */
export function normalizePath(input: string): NormalizedPath {
  const steps: string[] = [];
  let raw = input.trim();

  // Accept a full URL and keep only the path.
  const urlMatch = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i.exec(raw);
  if (urlMatch) {
    raw = raw.slice(urlMatch[0].length);
    steps.push("Removed the scheme and domain; only the path is matched.");
  }

  const hash = raw.indexOf("#");
  if (hash >= 0) {
    raw = raw.slice(0, hash);
    steps.push("Removed the #fragment; browsers don't send it.");
  }

  let query: string | null = null;
  const q = raw.indexOf("?");
  if (q >= 0) {
    query = raw.slice(q + 1);
    raw = raw.slice(0, q);
    steps.push("Ignored the query string; path patterns never look at it.");
  }

  if (!raw.startsWith("/")) {
    raw = `/${raw}`;
    if (raw !== "/") steps.push("Added the leading slash.");
  }

  const collapsed = raw.replace(/\/{2,}/g, "/");
  if (collapsed !== raw) steps.push("Collapsed repeated slashes (//).");

  const dotless = removeDotSegments(collapsed);
  if (dotless !== collapsed) steps.push("Removed . and .. segments.");

  return { path: dotless, query, steps };
}

// RFC 3986 section 5.2.4, applied to an absolute path.
function removeDotSegments(path: string): string {
  const out: string[] = [];
  const segments = path.split("/").slice(1);
  segments.forEach((seg, i) => {
    const last = i === segments.length - 1;
    if (seg === ".") {
      if (last) out.push("");
    } else if (seg === "..") {
      out.pop();
      if (last) out.push("");
    } else {
      out.push(seg);
    }
  });
  return `/${out.join("/")}`;
}

/**
 * Glob match, case-sensitive [P4]. `*` is 0 or more characters including `/` [P5] [P6],
 * `?` is exactly one character [P5] [P13].
 */
function globMatch(pattern: string, text: string): boolean {
  let p = 0;
  let t = 0;
  let starP = -1;
  let starT = 0;
  while (t < text.length) {
    if (p < pattern.length && (pattern[p] === "?" || pattern[p] === text[t])) {
      p++;
      t++;
    } else if (p < pattern.length && pattern[p] === "*") {
      starP = p++;
      starT = t;
    } else if (starP >= 0) {
      p = starP + 1;
      t = ++starT;
    } else {
      return false;
    }
  }
  while (p < pattern.length && pattern[p] === "*") p++;
  return p === pattern.length;
}

/** Does this path pattern match this request path? Applies [P3] [P4] [P5] [P6] [P7] [P10]. */
export function matchPath(pattern: string, path: string): boolean {
  return globMatch(normalizePattern(pattern), normalizePath(path).path);
}

/** Checks a path pattern against AWS's rules. Returns errors and warnings; empty means fine. */
export function validatePattern(pattern: string): Finding[] {
  const findings: Finding[] = [];
  const p = pattern.trim();
  if (p === "") {
    findings.push({
      severity: "error",
      code: "PATTERN_EMPTY",
      message: "Enter a path pattern, for example /images/*.",
      facts: ["P1"],
    });
    return findings;
  }
  if (p.length > MAX_PATTERN_LENGTH) {
    findings.push({
      severity: "error",
      code: "PATTERN_TOO_LONG",
      message: `Path patterns can be at most ${MAX_PATTERN_LENGTH} characters (this one has ${p.length}).`,
      facts: ["P8"],
    });
  }
  if (!ALLOWED_PATTERN_CHARS.test(p)) {
    const bad = [...new Set([...p].filter((c) => !ALLOWED_PATTERN_CHARS.test(c)))];
    findings.push({
      severity: "error",
      code: "PATTERN_BAD_CHARS",
      message: `CloudFront doesn't allow ${bad.map((c) => JSON.stringify(c)).join(", ")} in a path pattern. Allowed: letters, digits, _ - . * ? $ / ~ " ' @ : + &.`,
      facts: ["P9"],
    });
  }
  const n = normalizePattern(p);
  if (/\/\/|\/\.\.?(\/|$)/.test(n)) {
    findings.push({
      severity: "warning",
      code: "PATTERN_NOT_NORMALIZED",
      message:
        "This pattern contains //, /./ or /../. CloudFront removes those from request paths before matching, so this pattern will probably never match.",
      facts: ["P10", "P12"],
      inferred: true,
    });
  }
  if (/\*\.[A-Za-z0-9]+\?$/.test(n)) {
    findings.push({
      severity: "info",
      code: "PATTERN_TRAILING_QUESTION",
      message:
        "A trailing ? needs exactly one more character, so *.doc? doesn't match .doc files. Use *.doc* to match .doc, .docx and .docm.",
      facts: ["P5"],
    });
  }
  return findings;
}

export interface TestedPattern {
  index: number;
  pattern: string;
  matched: boolean;
}

export interface ResolveResult {
  behavior: Behavior;
  /** Index in the behaviors list, or -1 for the default behavior. */
  index: number;
  isDefault: boolean;
  normalizedPath: string;
  query: string | null;
  normalizationSteps: string[];
  /** Every pattern CloudFront evaluated, in order, up to and including the match [P1]. */
  tested: TestedPattern[];
  reason: string;
  findings: Finding[];
}

const DEFAULT_BEHAVIOR: Behavior = { pathPattern: "*", isDefault: true };

/**
 * Which behavior serves this path. `behaviors` are the ordered, non-default cache
 * behaviors; the default (`*`) is always evaluated last [P1] [P2].
 */
export function resolveBehavior(
  behaviors: Behavior[],
  path: string,
  defaultBehavior: Behavior = DEFAULT_BEHAVIOR,
): ResolveResult {
  const norm = normalizePath(path);
  const tested: TestedPattern[] = [];
  const findings: Finding[] = [];

  if (norm.query !== null) {
    findings.push({
      severity: "info",
      code: "QUERY_IGNORED",
      message: `The query string (?${norm.query}) was ignored. Path patterns don't consider query strings or cookies.`,
      facts: ["P7"],
    });
  }
  if (norm.path.includes("%")) {
    findings.push({
      severity: "warning",
      code: "PATH_PERCENT_ENCODED",
      message:
        "This path contains percent-encoding. AWS doesn't document how encoded characters compare with patterns, so the result here is matched as typed.",
      facts: ["P11"],
      inferred: true,
    });
  }
  if (norm.steps.some((s) => s.startsWith("Collapsed") || s.startsWith("Removed ."))) {
    findings.push({
      severity: "info",
      code: "PATH_NORMALIZED",
      message: `CloudFront normalizes the path before matching, so it matched ${norm.path}. The origin still receives the raw path.`,
      facts: ["P10"],
    });
  }

  for (const [i, candidate] of behaviors.entries()) {
    const pattern = candidate.pathPattern;
    const matched = globMatch(normalizePattern(pattern), norm.path);
    tested.push({ index: i, pattern, matched });
    if (matched) {
      const earlier = i === 0 ? "" : ` The ${i} pattern${i === 1 ? "" : "s"} before it didn't match.`;
      return {
        behavior: candidate,
        index: i,
        isDefault: false,
        normalizedPath: norm.path,
        query: norm.query,
        normalizationSteps: norm.steps,
        tested,
        reason: `${pattern} is the first pattern in order that matches ${norm.path}, so CloudFront uses it and stops looking.${earlier}`,
        findings,
      };
    }
  }

  const caseHint = behaviors.find((b) =>
    globMatch(normalizePattern(b.pathPattern).toLowerCase(), norm.path.toLowerCase()),
  );
  if (caseHint) {
    findings.push({
      severity: "warning",
      code: "CASE_MISMATCH",
      message: `${caseHint.pathPattern} would match if letter case were ignored. Path patterns are case-sensitive.`,
      facts: ["P4"],
    });
  }

  return {
    behavior: { ...defaultBehavior, isDefault: true },
    index: -1,
    isDefault: true,
    normalizedPath: norm.path,
    query: norm.query,
    normalizationSteps: norm.steps,
    tested,
    reason:
      behaviors.length === 0
        ? `There are no other cache behaviors, so the default behavior (*) serves ${norm.path}.`
        : `None of the ${behaviors.length} patterns match ${norm.path}, so the default behavior (*) serves it.`,
    findings,
  };
}

/**
 * Sound check that every path matched by `later` is also matched by `earlier` [P16].
 * Matches `earlier` against the symbols of `later`: an earlier `*` may absorb any run
 * of later symbols, an earlier `?` one later literal or `?`, a literal only itself.
 * Returning false means "not proven", not "not covered".
 */
export function patternCovers(earlier: string, later: string): boolean {
  const a = normalizePattern(earlier);
  const b = normalizePattern(later);
  const memo = new Map<number, boolean>();
  const go = (i: number, j: number): boolean => {
    const key = i * (b.length + 1) + j;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;
    let result: boolean;
    if (i === a.length) {
      result = j === b.length;
    } else if (a[i] === "*") {
      result = go(i + 1, j) || (j < b.length && go(i, j + 1));
    } else if (j === b.length) {
      result = false;
    } else if (a[i] === "?") {
      result = b[j] !== "*" && go(i + 1, j + 1);
    } else {
      result = b[j] !== "*" && b[j] !== "?" && a[i] === b[j] && go(i + 1, j + 1);
    }
    memo.set(key, result);
    return result;
  };
  return go(0, 0);
}

export interface ShadowedBehavior {
  index: number;
  pattern: string;
  shadowedByIndex: number;
  shadowedByPattern: string;
  reason: string;
}

export interface ShadowResult {
  shadowed: ShadowedBehavior[];
  /** True when a non-default behavior matches everything, so the default is never used [P17]. */
  defaultUnreachable: boolean;
  findings: Finding[];
}

/** Flags behaviors that can never be used because an earlier pattern covers all their paths. */
export function findShadowed(behaviors: Behavior[]): ShadowResult {
  const shadowed: ShadowedBehavior[] = [];
  const findings: Finding[] = [];

  for (const [j, laterBehavior] of behaviors.entries()) {
    for (const [i, earlierBehavior] of behaviors.slice(0, j).entries()) {
      const earlier = earlierBehavior.pathPattern;
      const later = laterBehavior.pathPattern;
      if (!patternCovers(earlier, later)) continue;
      const same = normalizePattern(earlier) === normalizePattern(later);
      const reason = same
        ? `${later} is the same pattern as ${earlier} at position ${i + 1}. CloudFront uses the first match, so this one is never used.`
        : `Every path that matches ${later} also matches ${earlier}, which comes earlier (position ${i + 1}). CloudFront uses the first match, so this behavior is never used. Move it above ${earlier} if it should win.`;
      shadowed.push({ index: j, pattern: later, shadowedByIndex: i, shadowedByPattern: earlier, reason });
      findings.push({
        severity: "warning",
        code: "SHADOWED",
        message: reason,
        facts: ["P1", "P16"],
        inferred: true,
      });
      break;
    }
  }

  const catchAll = behaviors.findIndex((b) => patternCovers(b.pathPattern, "/*"));
  const catchAllBehavior = behaviors[catchAll];
  const defaultUnreachable = catchAllBehavior !== undefined;
  if (catchAllBehavior) {
    findings.push({
      severity: "info",
      code: "DEFAULT_UNREACHABLE",
      message: `${catchAllBehavior.pathPattern} at position ${catchAll + 1} matches every path, so the default behavior is never used.`,
      facts: ["P2", "P17"],
      inferred: true,
    });
  }
  if (behaviors.length + 1 > MAX_CACHE_BEHAVIORS) {
    findings.push({
      severity: "warning",
      code: "TOO_MANY_BEHAVIORS",
      message: `The default quota is ${MAX_CACHE_BEHAVIORS} cache behaviors per distribution (you have ${behaviors.length + 1} including the default).`,
      facts: ["P15"],
    });
  }

  return { shadowed, defaultUnreachable, findings };
}
