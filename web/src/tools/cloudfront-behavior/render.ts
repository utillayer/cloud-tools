// HTML string renderers for the CloudFront path and header tester. Used at build
// time (prerendered worked example) and in the browser. No DOM access here.

import { esc, factRefs } from "../../shared/html.ts";
import { icon } from "../../shared/icons.ts";
import type { ParsedDistribution } from "./distribution-config.ts";
import { findShadowed, resolveBehavior, validatePattern } from "./paths.ts";
import {
  describeValueSet,
  MANAGED_CACHE_POLICIES,
  MANAGED_ORIGIN_REQUEST_POLICIES,
  MANAGED_POLICIES_CHECKED_ON,
  originRequest,
} from "./policies.ts";
import type {
  Behavior,
  CachePolicy,
  Finding,
  OacSigning,
  OriginHeaderBehavior,
  OriginRequestPolicy,
  OriginType,
  ValueBehavior,
  ValueSet,
} from "./types.ts";

// ---------------------------------------------------------------------------
// Fact links

/** Explainer section for each fact ID in docs/cloudfront-facts.md. */
export function cloudfrontAnchor(id: string): string | undefined {
  if (/^P\d+$/.test(id)) return "cf-paths";
  if (/^C\d+$/.test(id)) return "cf-policies";
  if (["H1", "H2", "O4", "O7"].includes(id)) return "cf-host";
  if (["H3", "H4", "H11", "H12"].includes(id)) return "cf-headers";
  if (["H5", "H6", "H7", "H8"].includes(id)) return "cf-authorization";
  if (["H9", "H10"].includes(id)) return "cf-headers";
  if (["H13", "H14", "O1", "O2", "O3", "O5"].includes(id)) return "cf-lambda";
  if (["O6", "O8", "O9"].includes(id)) return "cf-s3";
  if (id === "L1") return "cf-legacy";
  return undefined;
}

function findingHtml(f: Finding): string {
  const cls = f.severity === "error" ? "bad" : f.severity === "warning" ? "warn" : "info";
  const label = f.severity === "error" ? "Problem" : f.severity === "warning" ? "Warning" : "Note";
  return `<li class="note note-${cls}"><span class="note-level">${label}</span><p>${esc(f.message)}${
    f.inferred ? ' <span class="inferred">Inferred</span>' : ""
  } ${factRefs(f.facts, cloudfrontAnchor)}</p></li>`;
}

const findingsList = (fs: Finding[]) => (fs.length ? `<ul class="notes">${fs.map(findingHtml).join("")}</ul>` : "");

// ---------------------------------------------------------------------------
// Part A: path matching

export interface BehaviorRow {
  pattern: string;
  origin: string;
}

export interface PathsState {
  behaviors: BehaviorRow[];
  defaultOrigin: string;
  paths: string;
}

export const EXAMPLE_PATHS: PathsState = {
  behaviors: [
    { pattern: "/api/*", origin: "api" },
    { pattern: "/api/v2/*", origin: "api-v2" },
    { pattern: "images/*.jpg", origin: "images" },
    { pattern: "/assets/app-??.js", origin: "assets" },
  ],
  defaultOrigin: "site",
  paths: "/api/v2/users?page=2\n/images/2026/team.jpg\n/images/LOGO.JPG\n/assets/app-v2.js\n/docs//guide/../index.html",
};

export function behaviorRowHtml(row: BehaviorRow, index: number, count: number): string {
  return `<li class="brow" data-brow>
  <span class="brow-pos" aria-hidden="true">${index + 1}</span>
  <label class="sr-only" for="b-pattern-${index}">Behavior ${index + 1} path pattern</label>
  <input id="b-pattern-${index}" data-brow-pattern type="text" value="${esc(row.pattern)}" placeholder="/api/*" autocomplete="off" spellcheck="false">
  <label class="sr-only" for="b-origin-${index}">Behavior ${index + 1} origin</label>
  <input id="b-origin-${index}" data-brow-origin type="text" value="${esc(row.origin)}" placeholder="origin" autocomplete="off" spellcheck="false">
  <span class="brow-actions">
    <button type="button" class="btn-icon" data-brow-up aria-label="Move behavior ${index + 1} up" title="Move up"${index === 0 ? " disabled" : ""}>${icon("arrow-up")}</button>
    <button type="button" class="btn-icon" data-brow-down aria-label="Move behavior ${index + 1} down" title="Move down"${index === count - 1 ? " disabled" : ""}>${icon("arrow-down")}</button>
    <button type="button" class="btn-icon btn-remove" data-brow-remove aria-label="Remove behavior ${index + 1}" title="Remove behavior">${icon("x")}</button>
  </span>
</li>`;
}

export const behaviorRowsHtml = (rows: BehaviorRow[]): string =>
  rows.map((r, i) => behaviorRowHtml(r, i, rows.length)).join("");

const behaviorLabel = (b: Behavior): string =>
  b.isDefault ? "Default (*)" : b.pathPattern;

export function renderPaths(state: PathsState): string {
  const behaviors: Behavior[] = state.behaviors
    .filter((b) => b.pattern.trim() !== "")
    .map((b) => ({ pathPattern: b.pattern.trim(), origin: b.origin.trim() || undefined }));
  const defaultBehavior: Behavior = { pathPattern: "*", isDefault: true, origin: state.defaultOrigin.trim() || undefined };
  const paths = state.paths
    .split(/\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  const patternFindings = behaviors.flatMap((b) =>
    validatePattern(b.pathPattern).map((f) => ({ ...f, message: `${b.pathPattern}: ${f.message}` })),
  );
  const shadow = findShadowed(behaviors);
  const shadowedIdx = new Set(shadow.shadowed.map((s) => s.index));

  const parts: string[] = [];
  const configFindings = [...patternFindings, ...shadow.findings];
  if (configFindings.length) {
    parts.push(`<div class="out-block"><h3 class="out-title">About your behaviors</h3>${findingsList(configFindings)}</div>`);
  }

  if (paths.length === 0) {
    parts.push(`<div class="empty"><p class="empty-title">Add a request path to test</p><p>One per line. Full URLs and query strings are fine.</p></div>`);
    return parts.join("\n");
  }

  const results = paths.map((p) => ({ path: p, r: resolveBehavior(behaviors, p, defaultBehavior) }));

  const summary = results
    .map(
      ({ path, r }, i) => `<tr>
  <td><code translate="no" class="wrap-any">${esc(path)}</code></td>
  <td>${r.isDefault ? `<span class="tag">Default (*)</span>` : `<code translate="no" class="wrap-any">${esc(r.behavior.pathPattern)}</code>`}</td>
  <td>${r.behavior.origin ? esc(r.behavior.origin) : '<span class="muted">not set</span>'}</td>
  <td><a href="#path-${i}" class="muted-link">Why</a></td>
</tr>`,
    )
    .join("");
  parts.push(`<div class="out-block">
  <h3 class="out-title">Which behavior serves each path</h3>
  <div class="table-wrap" tabindex="0" role="region" aria-label="Behavior for each path"><table class="results">
    <thead><tr><th scope="col">Request</th><th scope="col">Behavior</th><th scope="col">Origin</th><th scope="col"><span class="sr-only">Details</span></th></tr></thead>
    <tbody>${summary}</tbody>
  </table></div>
</div>`);

  const details = results
    .map(({ path, r }, i) => {
      const chain = r.tested
        .map(
          (t) =>
            `<li><span class="tri tri-${t.matched ? "yes" : "no"}">${t.matched ? "Match" : "No match"}</span><code translate="no" class="wrap-any">${esc(t.pattern)}</code>${
              shadowedIdx.has(t.index) ? ' <span class="muted">never used (shadowed)</span>' : ""
            }</li>`,
        )
        .join("");
      const defaultLine = r.isDefault ? `<li><span class="tri tri-yes">Match</span><span>Default behavior (*)</span></li>` : "";
      const steps = r.normalizationSteps.length
        ? `<p class="fine">Matched path: <code translate="no" class="wrap-any">${esc(r.normalizedPath)}</code>. ${esc(r.normalizationSteps.join(" "))}</p>`
        : "";
      return `<details class="stmt" id="path-${i}"${i === 0 ? " open" : ""}>
  <summary><code translate="no" class="stmt-name wrap-any">${esc(path)}</code><span class="stmt-effect">${esc(behaviorLabel(r.behavior))}</span></summary>
  <p class="stmt-summary">${esc(r.reason)} ${factRefs(r.isDefault ? ["P1", "P2"] : ["P1"], cloudfrontAnchor)}</p>
  <div class="chain-wrap">${steps}<ol class="chain">${chain}${defaultLine}</ol></div>
  ${r.findings.length ? `<div class="chain-wrap">${findingsList(r.findings)}</div>` : ""}
</details>`;
    })
    .join("");
  parts.push(`<div class="out-block stmts"><h3 class="out-title">Step by step</h3>${details}</div>`);
  return parts.join("\n");
}

// ---------------------------------------------------------------------------
// Part B: what reaches the origin

export interface PolicyState {
  cachePolicy: string; // managed name or "custom"
  cacheHeaders: string;
  cacheCookiesBehavior: ValueBehavior;
  cacheCookies: string;
  cacheQueryBehavior: ValueBehavior;
  cacheQuery: string;
  minTTL: string;
  defaultTTL: string;
  maxTTL: string;
  gzip: boolean;
  brotli: boolean;
  originRequestPolicy: string; // "none", managed name or "custom"
  orpHeadersBehavior: OriginHeaderBehavior;
  orpHeaders: string;
  orpCookiesBehavior: ValueBehavior;
  orpCookies: string;
  orpQueryBehavior: ValueBehavior;
  orpQuery: string;
  originType: OriginType;
  oacSigning: OacSigning;
  method: string;
  viewerHeaders: string;
}

export const EXAMPLE_POLICY: PolicyState = {
  cachePolicy: "CachingOptimized",
  cacheHeaders: "",
  cacheCookiesBehavior: "none",
  cacheCookies: "",
  cacheQueryBehavior: "none",
  cacheQuery: "",
  minTTL: "1",
  defaultTTL: "86400",
  maxTTL: "31536000",
  gzip: true,
  brotli: true,
  originRequestPolicy: "AllViewer",
  orpHeadersBehavior: "whitelist",
  orpHeaders: "",
  orpCookiesBehavior: "none",
  orpCookies: "",
  orpQueryBehavior: "none",
  orpQuery: "",
  originType: "lambda-url-oac",
  oacSigning: "always",
  method: "POST",
  viewerHeaders: "Content-Type, Authorization",
};

export const ORIGIN_TYPES: { value: OriginType; label: string }[] = [
  { value: "s3-oac", label: "S3 bucket with OAC" },
  { value: "s3", label: "S3 bucket without OAC" },
  { value: "lambda-url-oac", label: "Lambda function URL with OAC" },
  { value: "lambda-url", label: "Lambda function URL without OAC" },
  { value: "api-gateway", label: "API Gateway" },
  { value: "custom", label: "Custom origin (ALB, EC2, S3 website, other)" },
];

export const isOacType = (t: OriginType): boolean => t === "s3-oac" || t === "lambda-url-oac";

const opt = (value: string, label: string, selected: string) =>
  `<option value="${esc(value)}"${value === selected ? " selected" : ""}>${esc(label)}</option>`;

export const cachePolicyOptions = (selected: string): string =>
  MANAGED_CACHE_POLICIES.map((p) => opt(p.name, `Managed-${p.name}`, selected)).join("") + opt("custom", "Custom policy", selected);

export const originRequestPolicyOptions = (selected: string): string =>
  opt("none", "None", selected) +
  MANAGED_ORIGIN_REQUEST_POLICIES.map((p) => opt(p.name, `Managed-${p.name}`, selected)).join("") +
  opt("custom", "Custom policy", selected);

export const originTypeOptions = (selected: string): string => ORIGIN_TYPES.map((o) => opt(o.value, o.label, selected)).join("");

const list = (s: string): string[] =>
  s
    .split(/[\n,]+/)
    .map((x) => x.trim())
    .filter(Boolean);

const num = (s: string, fallback: number): number => {
  const n = Number(s);
  return s.trim() !== "" && Number.isFinite(n) && n >= 0 ? n : fallback;
};

function customCache(s: PolicyState): CachePolicy {
  const headers = list(s.cacheHeaders);
  return {
    name: "your custom cache policy",
    minTTL: num(s.minTTL, 1),
    defaultTTL: num(s.defaultTTL, 86400),
    maxTTL: num(s.maxTTL, 31536000),
    headers: { behavior: headers.length ? "whitelist" : "none", items: headers },
    cookies: { behavior: s.cacheCookiesBehavior, items: list(s.cacheCookies) },
    queryStrings: { behavior: s.cacheQueryBehavior, items: list(s.cacheQuery) },
    enableAcceptEncodingGzip: s.gzip,
    enableAcceptEncodingBrotli: s.brotli,
  };
}

function customOrp(s: PolicyState): OriginRequestPolicy {
  return {
    name: "your custom origin request policy",
    headers: { behavior: s.orpHeadersBehavior, items: list(s.orpHeaders) },
    cookies: { behavior: s.orpCookiesBehavior, items: list(s.orpCookies) },
    queryStrings: { behavior: s.orpQueryBehavior, items: list(s.orpQuery) },
  };
}

function setHtml(set: ValueSet, noun: "headers" | "cookies" | "query strings"): string {
  const text = describeValueSet(set, noun);
  return esc(text);
}

export function renderPolicy(s: PolicyState): string {
  const cachePolicy = s.cachePolicy === "custom" ? customCache(s) : s.cachePolicy;
  const orp = s.originRequestPolicy === "none" ? undefined : s.originRequestPolicy === "custom" ? customOrp(s) : s.originRequestPolicy;
  const viewerHeaders = list(s.viewerHeaders);
  const res = originRequest({
    cachePolicy,
    originRequestPolicy: orp,
    originType: s.originType,
    ...(isOacType(s.originType) ? { oacSigning: s.oacSigning } : {}),
    viewerRequest: { ...(s.method ? { method: s.method } : {}), headers: viewerHeaders },
  });

  const errors = res.findings.filter((f) => f.severity === "error").length;
  const warnings = res.findings.filter((f) => f.severity === "warning").length;
  const verdictClass = errors ? "refused" : warnings ? "unknown" : "allowed";
  const verdictTitle = errors
    ? `${errors === 1 ? "One problem" : `${errors} problems`} will break requests`
    : warnings
      ? `${warnings === 1 ? "One trap" : `${warnings} traps`} to check`
      : "No known traps";
  const k = res.cacheKey;
  const f = res.forwarded;

  const keyRows = [
    ["Headers", setHtml(k.headers, "headers")],
    ["Cookies", setHtml(k.cookies, "cookies")],
    ["Query strings", setHtml(k.queryStrings, "query strings")],
    ["Accept-Encoding", k.acceptEncoding ? `<code translate="no">${esc(k.acceptEncoding)}</code> (normalized)` : "not included"],
  ];
  const fwdRows = [
    ["Headers", setHtml(f.headers, "headers")],
    ["Cookies", setHtml(f.cookies, "cookies")],
    ["Query strings", setHtml(f.queryStrings, "query strings")],
    ["Host", f.host === "viewer" ? "<strong>the viewer’s Host</strong>" : "the origin’s own domain name"],
  ];
  if (f.cloudFrontHeaders.length) {
    fwdRows.push(["CloudFront headers", f.cloudFrontHeaders.map((h) => `<code translate="no">${esc(h)}</code>`).join(" ")]);
  }
  const dl = (rows: string[][]) => `<dl class="kv">${rows.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join("")}</dl>`;

  return `<div class="verdict verdict-${verdictClass}"><p class="verdict-title">${esc(verdictTitle)}</p><p>${
    k.cachingDisabled ? "Caching is disabled by this cache policy (all TTLs are 0). " : ""
  }${esc(res.cachePolicy ? `Cache policy: ${res.cachePolicy.name}.` : "")} ${esc(res.originRequestPolicy ? `Origin request policy: ${res.originRequestPolicy.name}.` : "No origin request policy.")}</p></div>
${res.findings.length ? `<div class="out-block"><h3 class="out-title">Findings</h3>${findingsList(res.findings)}</div>` : ""}
<div class="kv-grid">
  <div class="kv-card"><h3 class="out-title">In the cache key</h3>${dl(keyRows)}</div>
  <div class="kv-card"><h3 class="out-title">Sent to the origin</h3>${dl(fwdRows)}</div>
</div>
<div class="out-block"><h3 class="out-title">Always set by CloudFront</h3><ul class="code-list">${f.setByCloudFront
    .map((h) => `<li><code translate="no">${esc(h)}</code></li>`)
    .join("")}</ul><p class="fine">Every origin request also carries the URL path (without the query string) and the body. ${factRefs(["C4", "H1", "H3", "H4"], cloudfrontAnchor)}</p></div>`;
}

// ---------------------------------------------------------------------------
// Pasted distribution config

export function renderConfigSummary(d: ParsedDistribution): string {
  const all = [...d.behaviors, d.defaultBehavior];
  const rows = all
    .map((b, i) => {
      const label = b.isDefault ? "Default (*)" : b.pathPattern;
      const cache = b.cachePolicyName ?? (b.cachePolicyId ? "custom" : b.legacy ? "legacy settings" : "none");
      const orp = b.originRequestPolicyName ?? (b.originRequestPolicyId ? "custom" : "none");
      const usable = !b.legacy;
      return `<li class="cfg-row"><div><code translate="no" class="wrap-any">${esc(label)}</code><span class="muted"> to ${esc(b.origin ?? "unknown origin")}</span><br><span class="fine">Cache policy: ${esc(cache)}. Origin request policy: ${esc(orp)}.</span></div>${
        usable ? `<button type="button" class="btn btn-quiet btn-sm" data-use-behavior="${i}">Check in Part B</button>` : ""
      }</li>`;
    })
    .join("");
  const custom = [...d.customPolicyIds.cachePolicies, ...d.customPolicyIds.originRequestPolicies];
  return `<p class="fetch-status" data-state="ok">Loaded ${d.behaviors.length} behavior${d.behaviors.length === 1 ? "" : "s"} plus the default.</p>
<ul class="cfg-list">${rows}</ul>
${custom.length ? `<p class="fine">Custom policy IDs (${custom.map((c) => `<code translate="no">${esc(c)}</code>`).join(", ")}) aren’t AWS managed, so enter their settings as a custom policy in Part B.</p>` : ""}
${findingsList(d.findings)}`;
}

export const MANAGED_CHECKED_ON = MANAGED_POLICIES_CHECKED_ON;

/** Managed policy tables for the explainer, generated from managed-policies.json. */
export function managedPolicyTables(): string {
  const set = (b: { behavior: string; items: string[] }, noun: string) => {
    if (b.behavior === "none") return "none";
    if (b.behavior === "all") return `all ${noun}`;
    if (b.behavior === "allViewer") return "all viewer headers";
    if (b.behavior === "allExcept") return `all except ${b.items.join(", ")}`;
    if (b.behavior === "allViewerAndWhitelistCloudFront") return `all viewer headers plus ${b.items.length} CloudFront headers`;
    return b.items.join(", ") || "none";
  };
  const cache = MANAGED_CACHE_POLICIES.map(
    (p) =>
      `<tr><th scope="row">${esc(p.name)}</th><td>${esc(set(p.headers, "headers"))}</td><td>${esc(set(p.cookies, "cookies"))}</td><td>${esc(
        set(p.queryStrings, "query strings"),
      )}</td><td>${p.minTTL} / ${p.defaultTTL} / ${p.maxTTL}</td></tr>`,
  ).join("");
  const orp = MANAGED_ORIGIN_REQUEST_POLICIES.map(
    (p) =>
      `<tr><th scope="row">${esc(p.name)}</th><td>${esc(p.addsUnlistedCloudFrontHeaders ? `${set(p.headers, "headers")}, plus some CloudFront headers` : set(p.headers, "headers"))}</td><td>${esc(
        set(p.cookies, "cookies"),
      )}</td><td>${esc(set(p.queryStrings, "query strings"))}</td></tr>`,
  ).join("");
  return `<h4>Managed cache policies</h4>
<div class="table-wrap" tabindex="0" role="region" aria-label="Managed cache policies"><table><thead><tr><th scope="col">Name</th><th scope="col">Headers in key</th><th scope="col">Cookies</th><th scope="col">Query strings</th><th scope="col">TTL min / default / max</th></tr></thead><tbody>${cache}</tbody></table></div>
<h4>Managed origin request policies</h4>
<div class="table-wrap" tabindex="0" role="region" aria-label="Managed origin request policies"><table><thead><tr><th scope="col">Name</th><th scope="col">Headers</th><th scope="col">Cookies</th><th scope="col">Query strings</th></tr></thead><tbody>${orp}</tbody></table></div>`;
}
