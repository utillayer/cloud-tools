// Evaluates a pasted IAM trust policy against the `sub` and `aud` GitHub sent,
// the way IAM does for AssumeRoleWithWebIdentity (docs/spec.md, Part B), and
// explains why a refusal happened (docs/oidc-facts.md).

import { ACTION, AUD_KEY, DEFAULT_AUD, PROVIDER_HOST, SUB_KEY } from "./policy.ts";
import { hasWildcard } from "./validate.ts";

export type Verdict = "allowed" | "refused" | "unknown";
export type Tri = "yes" | "no" | "unknown";

export interface ConditionResult {
  operator: string;
  key: string;
  values: string[];
  /** The request value IAM compares against, or undefined for keys this checker doesn't know. */
  actual?: string;
  result: Tri;
  matchedValue?: string;
  explanation: string;
}

export interface StatementResult {
  index: number;
  sid?: string;
  effect: "Allow" | "Deny" | "invalid";
  principal: { result: Tri; detail: string };
  action: { result: Tri; detail: string };
  conditions: ConditionResult[];
  applies: Tri;
  summary: string;
}

export type DiagnosisKind =
  | "deny"
  | "format-mismatch"
  | "id-mismatch"
  | "environment-mismatch"
  | "aud-mismatch"
  | "wrong-provider"
  | "missing-action"
  | "stringequals-wildcard"
  | "case-mismatch"
  | "different-repo"
  | "sub-not-listed"
  | "no-sub-condition"
  | "broad-wildcard"
  | "unsupported";

export interface Fix {
  label: string;
  code: string;
}

export interface Diagnosis {
  kind: DiagnosisKind;
  severity: "error" | "warning" | "info";
  title: string;
  detail: string;
  fixes: Fix[];
}

export interface CheckResult {
  ok: boolean;
  /** Set when the input can't be evaluated at all (bad JSON, no statements). */
  error?: string;
  verdict: Verdict;
  statements: StatementResult[];
  diagnoses: Diagnosis[];
}

export interface CheckInput {
  policy: string;
  sub: string;
  aud?: string;
}

// ---------------------------------------------------------------------------
// Helpers

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type JsonObject = { [k: string]: Json };

const isObject = (v: unknown): v is JsonObject => typeof v === "object" && v !== null && !Array.isArray(v);

const asList = (v: Json | undefined): Json[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

const asStrings = (v: Json | undefined): string[] =>
  asList(v)
    .filter((x) => x !== null && typeof x !== "object")
    .map((x) => String(x));

function getCI(obj: JsonObject, key: string): Json | undefined {
  const k = Object.keys(obj).find((x) => x.toLowerCase() === key.toLowerCase());
  return k === undefined ? undefined : obj[k];
}

/** IAM-style glob: `*` any run of characters, `?` one character. */
export function globMatch(pattern: string, value: string, ignoreCase = false): boolean {
  const re = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${re}$`, ignoreCase ? "is" : "s").test(value);
}

const GITHUB_PROVIDER_RE = /^arn:aws(?:-[a-z-]+)?:iam::(\d{12}):oidc-provider\/token\.actions\.githubusercontent\.com$/;

export function isGitHubProviderArn(arn: string): boolean {
  return GITHUB_PROVIDER_RE.test(arn);
}

const code = (s: string): string => `\`${s}\``;

// ---------------------------------------------------------------------------
// Subject parsing

export interface ParsedSub {
  owner: string;
  ownerId?: string;
  repo: string;
  repoId?: string;
  context: string;
  format: "classic" | "immutable";
  /** True for patterns like `repo:org/*` that have no context part. */
  implicitContext?: boolean;
}

/** Parses `repo:OWNER[@ID]/REPO[@ID]:CONTEXT`. Works on patterns too. */
export function parseSub(sub: string): ParsedSub | null {
  const m = /^repo:([^/:]+)\/([^:]+)(?::(.+))?$/.exec(sub);
  if (!m) return null;
  // `repo:org/*` has no context part: the `*` swallows the rest.
  if (m[3] === undefined && !m[2]!.endsWith("*")) return null;
  const [owner, ownerId] = m[1]!.split("@", 2) as [string, string | undefined];
  const [repo, repoId] = m[2]!.split("@", 2) as [string, string | undefined];
  return {
    owner,
    ownerId,
    repo,
    repoId,
    context: m[3] ?? "*",
    format: ownerId !== undefined || repoId !== undefined ? "immutable" : "classic",
    ...(m[3] === undefined ? { implicitContext: true } : {}),
  };
}

/**
 * Rewrites a policy pattern's repository segment into the token's format,
 * keeping the pattern's wildcards and taking names and IDs from the token.
 */
function convertSegment(pattern: ParsedSub, token: ParsedSub): string {
  const owner = hasWildcard(pattern.owner) ? pattern.owner : token.owner;
  const repo = hasWildcard(pattern.repo) ? pattern.repo : token.repo;
  if (token.format === "classic") return `${owner}/${repo}`;
  const ownerPart = hasWildcard(owner) ? owner : `${owner}@${token.ownerId ?? ""}`;
  const repoPart = hasWildcard(repo) ? (repo.endsWith("*") ? repo : `${repo}@*`) : `${repo}@${token.repoId ?? ""}`;
  return `${ownerPart}/${repoPart}`;
}

const sameName = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase() || (hasWildcard(a) && globMatch(a, b, true));

// ---------------------------------------------------------------------------
// Conditions

interface ParsedOperator {
  base: string;
  prefix: "" | "ForAnyValue:" | "ForAllValues:";
  ifExists: boolean;
}

const KNOWN_BASES = [
  "StringEquals",
  "StringNotEquals",
  "StringLike",
  "StringNotLike",
  "StringEqualsIgnoreCase",
  "StringNotEqualsIgnoreCase",
];

function parseOperator(op: string): ParsedOperator | null {
  let rest = op;
  let prefix: ParsedOperator["prefix"] = "";
  const pm = /^(ForAnyValue|ForAllValues):/i.exec(rest);
  if (pm) {
    prefix = pm[1]!.toLowerCase() === "foranyvalue" ? "ForAnyValue:" : "ForAllValues:";
    rest = rest.slice(pm[0].length);
  }
  let ifExists = false;
  if (/IfExists$/i.test(rest)) {
    ifExists = true;
    rest = rest.slice(0, -"IfExists".length);
  }
  const base = KNOWN_BASES.find((b) => b.toLowerCase() === rest.toLowerCase());
  return base ? { base, prefix, ifExists } : null;
}

/**
 * The `sub` and `aud` claims are single-valued, so ForAnyValue: and
 * ForAllValues: over a one-element set behave like the plain operator.
 */
function evalOperator(base: string, values: string[], actual: string): { match: boolean; matched?: string } {
  const eq = (v: string) => v === actual;
  const eqi = (v: string) => v.toLowerCase() === actual.toLowerCase();
  const like = (v: string) => globMatch(v, actual);
  switch (base) {
    case "StringEquals": {
      const m = values.find(eq);
      return { match: m !== undefined, matched: m };
    }
    case "StringEqualsIgnoreCase": {
      const m = values.find(eqi);
      return { match: m !== undefined, matched: m };
    }
    case "StringLike": {
      const m = values.find(like);
      return { match: m !== undefined, matched: m };
    }
    case "StringNotEquals":
      return { match: !values.some(eq) };
    case "StringNotEqualsIgnoreCase":
      return { match: !values.some(eqi) };
    case "StringNotLike":
      return { match: !values.some(like) };
  }
  return { match: false };
}

function claimFor(key: string, sub: string, aud: string): { name: "sub" | "aud"; value: string } | null {
  const k = key.toLowerCase();
  if (k === SUB_KEY.toLowerCase()) return { name: "sub", value: sub };
  if (k === AUD_KEY.toLowerCase()) return { name: "aud", value: aud };
  return null;
}

function evaluateConditions(condition: Json | undefined, sub: string, aud: string): ConditionResult[] {
  if (!isObject(condition)) return [];
  const out: ConditionResult[] = [];
  for (const [operator, block] of Object.entries(condition)) {
    if (!isObject(block)) {
      out.push({
        operator,
        key: "",
        values: [],
        result: "unknown",
        explanation: `The ${operator} block isn't an object of keys and values, so it can't be read.`,
      });
      continue;
    }
    const parsed = parseOperator(operator);
    for (const [key, raw] of Object.entries(block)) {
      const values = asStrings(raw);
      const claim = claimFor(key, sub, aud);
      if (!parsed) {
        out.push({
          operator,
          key,
          values,
          result: "unknown",
          explanation: `This checker only evaluates string operators, not ${operator}.`,
        });
        continue;
      }
      if (!claim) {
        out.push({
          operator,
          key,
          values,
          result: "unknown",
          explanation: `This checker only knows the sub and aud claims, so it can't evaluate ${key}.`,
        });
        continue;
      }
      const { match, matched } = evalOperator(parsed.base, values, claim.value);
      const negated = parsed.base.includes("Not");
      let explanation: string;
      if (match) {
        explanation = negated
          ? `The ${claim.name} is none of the listed values, so this matches.`
          : `The ${claim.name} matches ${code(matched ?? "")}.`;
      } else {
        explanation = negated
          ? `The ${claim.name} is one of the excluded values, so this doesn't match.`
          : values.length === 1
            ? `The ${claim.name} isn't ${code(values[0]!)}.`
            : `The ${claim.name} matches none of the ${values.length} listed values.`;
      }
      out.push({
        operator,
        key,
        values,
        actual: claim.value,
        result: match ? "yes" : "no",
        matchedValue: matched,
        explanation,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Principal and action

function evaluatePrincipal(st: JsonObject): { result: Tri; detail: string; federated: string[] } {
  const principal = st.Principal;
  if (st.NotPrincipal !== undefined) {
    return { result: "unknown", detail: "NotPrincipal isn't evaluated by this checker.", federated: [] };
  }
  if (principal === "*") return { result: "yes", detail: "Principal is *, which matches anyone.", federated: [] };
  if (!isObject(principal)) return { result: "no", detail: "There is no Principal.", federated: [] };
  const federated = asStrings(getCI(principal, "Federated"));
  if (federated.length === 0) {
    const kinds = Object.keys(principal).join(", ") || "nothing";
    return {
      result: "no",
      detail: `The principal names ${kinds}, not a Federated GitHub OIDC provider.`,
      federated,
    };
  }
  const hit = federated.find(isGitHubProviderArn);
  if (hit) {
    const account = GITHUB_PROVIDER_RE.exec(hit)![1];
    return { result: "yes", detail: `Trusts the GitHub OIDC provider in account ${account}.`, federated };
  }
  return {
    result: "no",
    detail: `The Federated principal is ${federated.map(code).join(", ")}, not the GitHub OIDC provider.`,
    federated,
  };
}

function evaluateAction(st: JsonObject): { result: Tri; detail: string } {
  if (st.NotAction !== undefined) {
    const not = asStrings(st.NotAction);
    const excluded = not.some((a) => globMatch(a, ACTION, true));
    return excluded
      ? { result: "no", detail: `NotAction excludes ${ACTION}.` }
      : { result: "yes", detail: `NotAction doesn't exclude ${ACTION}.` };
  }
  const actions = asStrings(st.Action);
  if (actions.length === 0) return { result: "no", detail: "There is no Action." };
  const hit = actions.find((a) => globMatch(a, ACTION, true));
  return hit
    ? { result: "yes", detail: hit === ACTION ? `Allows ${ACTION}.` : `${code(hit)} covers ${ACTION}.` }
    : { result: "no", detail: `The action is ${actions.map(code).join(", ")}, which doesn't cover ${ACTION}.` };
}

function combine(parts: Tri[]): Tri {
  if (parts.includes("no")) return "no";
  if (parts.includes("unknown")) return "unknown";
  return "yes";
}

// ---------------------------------------------------------------------------
// Input parsing

function extractStatements(doc: Json): { statements: Json[]; error?: string } {
  let d: Json = doc;
  if (isObject(d)) {
    // Accept `aws iam get-role` output and a bare AssumeRolePolicyDocument.
    const role = getCI(d, "Role");
    if (isObject(role) && getCI(role, "AssumeRolePolicyDocument") !== undefined) {
      d = getCI(role, "AssumeRolePolicyDocument")!;
    } else if (getCI(d, "AssumeRolePolicyDocument") !== undefined) {
      d = getCI(d, "AssumeRolePolicyDocument")!;
    }
    if (typeof d === "string") {
      try {
        d = JSON.parse(decodeURIComponent(d)) as Json;
      } catch {
        return { statements: [], error: "The AssumeRolePolicyDocument string isn't valid JSON." };
      }
    }
  }
  if (Array.isArray(d)) return { statements: d };
  if (!isObject(d)) return { statements: [], error: "The policy should be a JSON object with a Statement." };
  if (d.Statement === undefined) {
    if (d.Effect !== undefined) return { statements: [d] };
    return { statements: [], error: "The policy has no Statement." };
  }
  const statements = asList(d.Statement);
  if (statements.length === 0) return { statements: [], error: "The Statement list is empty." };
  return { statements };
}

// ---------------------------------------------------------------------------
// Main entry

export function checkPolicy(input: CheckInput): CheckResult {
  const sub = input.sub.trim();
  const aud = (input.aud ?? DEFAULT_AUD).trim() || DEFAULT_AUD;
  const fail = (error: string): CheckResult => ({ ok: false, error, verdict: "unknown", statements: [], diagnoses: [] });

  if (input.policy.trim() === "") return fail("Paste the role's trust policy JSON.");
  if (sub === "") return fail("Enter the sub value GitHub sent.");

  let doc: Json;
  try {
    doc = JSON.parse(input.policy) as Json;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return fail(`That isn't valid JSON: ${msg}`);
  }
  const { statements: raw, error } = extractStatements(doc);
  if (error) return fail(error);

  const statements: StatementResult[] = raw.map((st, index) => evaluateStatement(st, index, sub, aud));

  const denies = statements.filter((s) => s.effect === "Deny");
  const allows = statements.filter((s) => s.effect === "Allow");
  let verdict: Verdict;
  if (denies.some((s) => s.applies === "yes")) verdict = "refused";
  else if (allows.some((s) => s.applies === "yes")) verdict = denies.some((s) => s.applies === "unknown") ? "unknown" : "allowed";
  else verdict = allows.some((s) => s.applies === "unknown") ? "unknown" : "refused";

  const diagnoses = diagnose(raw, statements, sub, aud, verdict);
  return { ok: true, verdict, statements, diagnoses };
}

function evaluateStatement(st: Json, index: number, sub: string, aud: string): StatementResult {
  if (!isObject(st)) {
    return {
      index,
      effect: "invalid",
      principal: { result: "unknown", detail: "" },
      action: { result: "unknown", detail: "" },
      conditions: [],
      applies: "no",
      summary: "This statement isn't a JSON object, so IAM would reject the policy.",
    };
  }
  const sid = typeof st.Sid === "string" ? st.Sid : undefined;
  const effect = st.Effect === "Allow" || st.Effect === "Deny" ? st.Effect : "invalid";
  const principal = evaluatePrincipal(st);
  const action = evaluateAction(st);
  const conditions = evaluateConditions(st.Condition, sub, aud);
  if (effect === "invalid") {
    return {
      index,
      sid,
      effect,
      principal,
      action,
      conditions,
      applies: "no",
      summary: `Effect must be "Allow" or "Deny", so this statement is skipped.`,
    };
  }
  const applies = combine([principal.result, action.result, ...conditions.map((c) => c.result)]);
  let summary: string;
  if (applies === "yes") {
    summary = effect === "Allow" ? "This statement allows the request." : "This statement denies the request, and a deny always wins.";
  } else if (applies === "no") {
    const why =
      principal.result === "no" ? "the principal" : action.result === "no" ? "the action" : "a condition";
    summary = `This statement doesn't apply because ${why} doesn't match.`;
  } else {
    summary = "This statement uses something the checker can't evaluate, so its result is unknown.";
  }
  return { index, sid, effect, principal: { result: principal.result, detail: principal.detail }, action, conditions, applies, summary };
}

// ---------------------------------------------------------------------------
// Diagnoses

function subValuesOf(st: StatementResult): { op: string; base: string; value: string }[] {
  return st.conditions
    .filter((c) => c.key.toLowerCase() === SUB_KEY.toLowerCase())
    .flatMap((c) => {
      const base = parseOperator(c.operator)?.base ?? c.operator;
      return c.values.map((value) => ({ op: c.operator, base, value }));
    });
}

const condSnippet = (op: string, key: string, values: string[]): string =>
  JSON.stringify({ [op]: { [key]: values.length === 1 ? values[0] : values } }, null, 2);

function diagnose(raw: Json[], statements: StatementResult[], sub: string, aud: string, verdict: Verdict): Diagnosis[] {
  const out: Diagnosis[] = [];
  const token = parseSub(sub);
  const allows = statements.filter((s) => s.effect === "Allow");

  if (!token) {
    out.push({
      kind: "unsupported",
      severity: "warning",
      title: "That sub doesn't look like one GitHub sends",
      detail:
        "GitHub subjects start with repo:OWNER/REPO: and then a job context, like repo:octo-org/octo-repo:ref:refs/heads/main. Copy it from CloudTrail: event AssumeRoleWithWebIdentity, field userIdentity.userName.",
      fixes: [],
    });
  }

  // Explicit deny.
  for (const s of statements) {
    if (s.effect === "Deny" && s.applies === "yes") {
      out.push({
        kind: "deny",
        severity: "error",
        title: `${label(s)} is a Deny that matches`,
        detail:
          "An explicit Deny wins over any Allow, so the role can't be assumed with this token until that statement stops matching.",
        fixes: [],
      });
    }
  }

  // Provider and action problems on Allow statements.
  for (const s of allows) {
    const st = raw[s.index] as JsonObject;
    if (s.principal.result === "no") {
      const fed = isObject(st.Principal) ? asStrings(getCI(st.Principal, "Federated")) : [];
      const account = fed.map((f) => /(\d{12})/.exec(f)?.[1]).find(Boolean) ?? "ACCOUNT_ID";
      const correct = `arn:aws:iam::${account}:oidc-provider/${PROVIDER_HOST}`;
      out.push({
        kind: "wrong-provider",
        severity: "error",
        title: `${label(s)} doesn't trust the GitHub OIDC provider`,
        detail: `${s.principal.detail} GitHub tokens come from the provider ${code(correct)}, with no https:// and no trailing slash.`,
        fixes: [{ label: "Use this principal", code: JSON.stringify({ Principal: { Federated: correct } }, null, 2) }],
      });
    }
    if (s.principal.result === "yes" && s.action.result === "no") {
      out.push({
        kind: "missing-action",
        severity: "error",
        title: `${label(s)} doesn't allow ${ACTION}`,
        detail: `${s.action.detail} GitHub Actions calls ${ACTION}, which is a different action from sts:AssumeRole.`,
        fixes: [{ label: "Use this action", code: JSON.stringify({ Action: ACTION }, null, 2) }],
      });
    }
    // aud
    const audConds = s.conditions.filter((c) => c.key.toLowerCase() === AUD_KEY.toLowerCase());
    for (const c of audConds) {
      if (c.result === "no") {
        const fixValue = aud;
        out.push({
          kind: "aud-mismatch",
          severity: "error",
          title: "The audience doesn't match",
          detail: `The token's aud is ${code(aud)}, but ${label(s)} expects ${c.values.map(code).join(" or ")}. ${CONFIGURE_NOTE}`,
          fixes: [{ label: "Match the audience", code: condSnippet("StringEquals", AUD_KEY, [fixValue]) }],
        });
      }
    }
    if (aud !== DEFAULT_AUD && audConds.length === 0) {
      out.push({
        kind: "aud-mismatch",
        severity: "info",
        title: "Unusual audience",
        detail: `The aud you entered is ${code(aud)}. ${CONFIGURE_NOTE}`,
        fixes: [],
      });
    }
    // StringEquals with wildcards.
    for (const c of s.conditions) {
      const base = parseOperator(c.operator)?.base;
      if (base !== "StringEquals" && base !== "StringNotEquals") continue;
      const wild = c.values.filter(hasWildcard);
      if (wild.length === 0) continue;
      const likeOp = c.operator.replace(/Equals/i, "Like");
      const wouldMatch = c.actual !== undefined && wild.some((w) => globMatch(w, c.actual!));
      out.push({
        kind: "stringequals-wildcard",
        severity: c.result === "no" ? "error" : "warning",
        title: `${c.operator} treats * and ? as literal characters`,
        detail: `${label(s)} lists ${wild.map(code).join(", ")} under ${c.operator}, which compares exact text. Use ${likeOp} for patterns.${
          wouldMatch ? ` With ${likeOp} it would match this token.` : ""
        }`,
        fixes: [{ label: `Use ${likeOp}`, code: condSnippet(likeOp, c.key, c.values) }],
      });
    }
    // No sub check at all.
    if (s.principal.result === "yes" && !s.conditions.some((c) => c.key.toLowerCase() === SUB_KEY.toLowerCase())) {
      out.push({
        kind: "no-sub-condition",
        severity: "warning",
        title: `${label(s)} doesn't check the sub claim`,
        detail:
          "Without a condition on token.actions.githubusercontent.com:sub, a workflow in any repository on GitHub that targets this role can match it. Limit it to your repository.",
        fixes: token
          ? [{ label: "Add a sub condition", code: condSnippet("StringEquals", SUB_KEY, [sub]) }]
          : [],
      });
    }
    // Broad wildcard in an allow.
    for (const v of subValuesOf(s)) {
      if (v.base !== "StringLike") continue;
      const p = parseSub(v.value);
      if (v.value === "*" || v.value.startsWith("repo:*") || (p && hasWildcard(p.owner))) {
        out.push({
          kind: "broad-wildcard",
          severity: "warning",
          title: "A sub pattern matches any owner",
          detail: `${code(v.value)} lets workflows from repositories you don't own match this role. Name your owner, and pin its numeric ID if you can.`,
          fixes: [],
        });
      } else if (p && p.repo === "*" && p.ownerId === undefined) {
        out.push({
          kind: "broad-wildcard",
          severity: "info",
          title: "A sub pattern matches every repository in the owner",
          detail: `${code(v.value)} trusts all of ${p.owner}'s repositories. Pinning the numeric owner ID (repo:${p.owner}@OWNER_ID/*) stops a renamed or recreated owner from taking over this trust.`,
          fixes: [],
        });
      }
    }
  }

  if (verdict === "allowed" || !token) return out;

  // Why didn't the sub match? Look at every sub value in Allow statements
  // whose principal and action match, falling back to all Allow statements.
  const relevant = allows.filter((s) => s.principal.result !== "no" && s.action.result !== "no");
  const pool = (relevant.length ? relevant : allows).flatMap((s) =>
    s.conditions.some((c) => c.key.toLowerCase() === SUB_KEY.toLowerCase() && c.result === "no")
      ? subValuesOf(s).filter((v) => !v.base.includes("Not"))
      : [],
  );
  if (pool.length === 0) return out;

  const before = out.length;
  const seen = new Set<string>();
  const push = (d: Diagnosis) => {
    const key = d.kind + d.fixes.map((f) => f.code).join();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(d);
  };

  for (const { value, base } of pool) {
    const p = parseSub(value);
    if (!p) continue;
    const sameOwner = sameName(p.owner, token.owner);
    const sameRepo = sameName(p.repo, token.repo);
    if (!sameOwner || !sameRepo) continue;
    const isLike = base === "StringLike";
    const ctxMatches = isLike ? globMatch(p.context, token.context) : p.context === token.context;

    // Case-only difference.
    if (base === "StringEquals" && value !== sub && value.toLowerCase() === sub.toLowerCase()) {
      push({
        kind: "case-mismatch",
        severity: "error",
        title: "Only the letter case differs",
        detail: `The policy has ${code(value)} and GitHub sent ${code(sub)}. Condition values are case-sensitive, so these don't match. Use the exact value GitHub sends.`,
        fixes: [{ label: "Value to use", code: sub }],
      });
      continue;
    }

    if (p.format !== token.format) {
      if (ctxMatches) {
        const fixed = isLike
          ? `repo:${convertSegment(p, token)}${p.implicitContext ? "" : `:${p.context}`}`
          : sub;
        push({
          kind: "format-mismatch",
          severity: "error",
          title:
            token.format === "immutable"
              ? "GitHub sent the immutable subject, but the policy only has the classic one"
              : "GitHub sent the classic subject, but the policy only has the immutable one",
          detail:
            token.format === "immutable"
              ? `The policy lists ${code(value)}, but this repository's token carries numeric IDs: ${code(sub)}. Repositories created after July 15, 2026, and ones renamed or transferred after that date, use the immutable format. Add the immutable value next to the classic one so both work.`
              : `The policy lists ${code(value)}, but GitHub sent the classic form ${code(sub)}. Older repositories keep the classic format unless the organization or repository opts in. Add the classic value, or keep both.`,
          fixes: [
            { label: "Value to add", code: fixed },
            { label: `Both formats, under ${isLike ? "StringLike" : "StringEquals"}`, code: condSnippet(isLike ? "StringLike" : "StringEquals", SUB_KEY, [value, fixed]) },
          ],
        });
        continue;
      }
    } else if (
      token.format === "immutable" &&
      ((p.ownerId !== undefined && !hasWildcard(p.ownerId) && p.ownerId !== token.ownerId) ||
        (p.repoId !== undefined && !hasWildcard(p.repoId) && p.repoId !== token.repoId)) &&
      ctxMatches
    ) {
      push({
        kind: "id-mismatch",
        severity: "error",
        title: "The names match but the numeric IDs don't",
        detail: `The policy has ${code(value)} and GitHub sent ${code(sub)}. A different ID usually means the repository or owner was deleted and recreated, or a different one now has that name. If this is the repository you expect, use the new IDs.`,
        fixes: [{ label: "Value GitHub sent", code: sub }],
      });
      continue;
    }

    // Environment vs ref.
    const tokenEnv = token.context.startsWith("environment:");
    const policyEnv = p.context.startsWith("environment:");
    const policyRef = p.context.startsWith("ref:");
    const tokenRef = token.context.startsWith("ref:");
    if (tokenEnv && policyRef) {
      const envName = token.context.slice("environment:".length);
      push({
        kind: "environment-mismatch",
        severity: "error",
        title: "The job uses an environment, so GitHub sent the environment form",
        detail: `When a job sets environment:, the sub becomes ${code(`...:${token.context}`)} instead of ${code(`...:${p.context}`)}. The policy only allows the ref form, so IAM refuses it. Either allow the environment form, or remove environment: from the job if you didn't mean to use one.`,
        fixes: [
          { label: "Fix 1: add this value to the policy", code: sub },
          {
            label: "Fix 2: remove the environment from the job",
            code: `jobs:\n  deploy:\n    # environment: ${envName}   <- remove this line\n    runs-on: ubuntu-latest`,
          },
        ],
      });
      continue;
    }
    if (tokenRef && policyEnv) {
      const envName = p.context.slice("environment:".length);
      push({
        kind: "environment-mismatch",
        severity: "error",
        title: "The policy expects an environment, but the job doesn't use one",
        detail: `The policy allows ${code(`...:${p.context}`)}, which GitHub only sends when the job sets environment: ${envName}. This job sent ${code(`...:${token.context}`)}. Add the environment to the job, or allow the ref form in the policy.`,
        fixes: [
          { label: "Fix 1: add the environment to the job", code: `jobs:\n  deploy:\n    environment: ${envName}\n    runs-on: ubuntu-latest` },
          { label: "Fix 2: add this value to the policy", code: sub },
        ],
      });
      continue;
    }
  }

  if (out.length === before) {
    const values = [...new Set(pool.map((v) => v.value))];
    const anySameRepo = pool.some((v) => {
      const p = parseSub(v.value);
      return p && sameName(p.owner, token.owner) && sameName(p.repo, token.repo);
    });
    push({
      kind: anySameRepo ? "sub-not-listed" : "different-repo",
      severity: "error",
      title: anySameRepo ? "The policy doesn't list this sub" : "The policy is for a different repository",
      detail: `GitHub sent ${code(sub)}. The policy allows ${values.map(code).join(", ")}. Add the exact value GitHub sends.`,
      fixes: [{ label: "Value to add", code: sub }],
    });
  }
  return out;
}

const CONFIGURE_NOTE = `${"aws-actions/configure-aws-credentials"} requests the audience ${DEFAULT_AUD}, so the policy should check that value with StringEquals on ${AUD_KEY}.`;

const label = (s: StatementResult): string => (s.sid ? `Statement "${s.sid}"` : `Statement ${s.index + 1}`);
