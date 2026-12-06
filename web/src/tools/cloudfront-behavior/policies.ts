// What CloudFront puts in the cache key and sends to the origin. Pure functions, no DOM.
// Fact IDs in comments refer to docs/cloudfront-facts.md.

import data from "./managed-policies.json" with { type: "json" };
import type {
  CachePolicy,
  Finding,
  NameList,
  OriginRequestInput,
  OriginRequestPolicy,
  OriginRequestResult,
  OriginType,
  ValueBehavior,
  ValueSet,
} from "./types.ts";

export const MANAGED_POLICIES_CHECKED_ON: string = data.checkedOn;
export const MANAGED_POLICY_SOURCES = data.sources;

export const MANAGED_CACHE_POLICIES: CachePolicy[] = data.cachePolicies.map((p) => ({
  ...(p as Omit<CachePolicy, "managed">),
  managed: true,
}));
export const MANAGED_ORIGIN_REQUEST_POLICIES: OriginRequestPolicy[] = data.originRequestPolicies.map(
  (p) => ({ ...(p as Omit<OriginRequestPolicy, "managed">), managed: true }),
);
export const AMPLIFY_HOSTING_CACHE_POLICIES: { name: string; id: string }[] =
  data.amplifyHostingCachePolicies;
export const MANAGED_RESPONSE_HEADERS_POLICIES: { name: string; id: string; summary: string }[] =
  data.responseHeadersPolicies;

const lc = (s: string) => s.trim().toLowerCase();
const stripManagedPrefix = (s: string) => s.trim().replace(/^managed-/i, "");

/** Finds a managed cache policy by name ("CachingOptimized" or "Managed-CachingOptimized") or ID. */
export function findManagedCachePolicy(nameOrId: string): CachePolicy | undefined {
  const k = lc(stripManagedPrefix(nameOrId));
  return MANAGED_CACHE_POLICIES.find((p) => lc(p.name) === k || lc(p.id ?? "") === k);
}

/** Finds a managed origin request policy by name or ID. */
export function findManagedOriginRequestPolicy(nameOrId: string): OriginRequestPolicy | undefined {
  const k = lc(stripManagedPrefix(nameOrId));
  return MANAGED_ORIGIN_REQUEST_POLICIES.find((p) => lc(p.name) === k || lc(p.id ?? "") === k);
}

/** Header names CloudFront allows only in an origin request policy [H12]. */
export const ORIGIN_REQUEST_POLICY_ONLY_HEADERS = [
  "CloudFront-Viewer-Address",
  "CloudFront-Viewer-ASN",
  "CloudFront-Viewer-ISP",
  "CloudFront-Viewer-JA3-Fingerprint",
  "CloudFront-Viewer-JA4-Fingerprint",
  "CloudFront-Viewer-TLS",
  "CloudFront-Viewer-TLS-Details",
];

/** Headers the docs say you can't cache on [H10]. */
const NOT_CACHEABLE_HEADERS = [
  "Cache-Control",
  "Connection",
  "Content-Length",
  "Cookie",
  "Max-Forwards",
  "Pragma",
  "Proxy-Authenticate",
  "Proxy-Authorization",
  "Proxy-Connection",
  "Request-Range",
  "TE",
  "Trailer",
  "Transfer-Encoding",
  "Upgrade",
  "X-Amz-Cf-Id",
  "X-Forwarded-Proto",
  "X-Real-IP",
];

const POLICY_NAME_QUOTA = 10; // [C12]

const OAC_TYPES: OriginType[] = ["s3-oac", "lambda-url-oac"];
const S3_TYPES: OriginType[] = ["s3-oac", "s3"];
const HOST_SENSITIVE_TYPES: OriginType[] = ["s3-oac", "s3", "lambda-url-oac", "lambda-url", "api-gateway"];

const ORIGIN_LABEL: Record<OriginType, string> = {
  "s3-oac": "an S3 origin with OAC",
  s3: "an S3 origin",
  "lambda-url-oac": "a Lambda function URL with OAC",
  "lambda-url": "a Lambda function URL",
  "api-gateway": "an API Gateway origin",
  custom: "a custom origin",
};

function has(set: ValueSet, name: string): boolean {
  const n = lc(name);
  const inList = set.names.some((x) => lc(x) === n);
  if (set.mode === "all") return true;
  if (set.mode === "list") return inList;
  if (set.mode === "allExcept") return !inList;
  return false;
}

function uniq(names: string[]): string[] {
  const seen = new Set<string>();
  return names.filter((n) => {
    const k = lc(n);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function toSet(list: NameList<string>): ValueSet {
  switch (list.behavior) {
    case "none":
      return { mode: "none", names: [] };
    case "all":
    case "allViewer":
    case "allViewerAndWhitelistCloudFront":
      return { mode: "all", names: [] };
    case "allExcept":
      return { mode: "allExcept", names: uniq(list.items) };
    default:
      return { mode: "list", names: uniq(list.items) };
  }
}

/** Combines the cache key set with the origin request policy set, per the AWS table [C8]. */
export function combine(cache: ValueSet, origin: ValueSet): ValueSet {
  if (cache.mode === "all" || origin.mode === "all") return { mode: "all", names: [] };
  if (cache.mode === "none") return origin;
  if (origin.mode === "none") return cache;
  const inSet = (list: string[], n: string) => list.some((x) => lc(x) === lc(n));
  if (cache.mode === "list" && origin.mode === "list") {
    return { mode: "list", names: uniq([...cache.names, ...origin.names]) };
  }
  if (cache.mode === "list" && origin.mode === "allExcept") {
    return { mode: "allExcept", names: origin.names.filter((n) => !inSet(cache.names, n)) };
  }
  if (cache.mode === "allExcept" && origin.mode === "list") {
    return { mode: "allExcept", names: cache.names.filter((n) => !inSet(origin.names, n)) };
  }
  return { mode: "allExcept", names: uniq([...cache.names, ...origin.names]) };
}

function cachePolicyHeaderSet(p: CachePolicy): ValueSet {
  return toSet(p.headers);
}

function describe(set: ValueSet, noun: string): string {
  if (set.mode === "none") return `no ${noun}`;
  if (set.mode === "all") return `all ${noun}`;
  if (set.mode === "list") return set.names.join(", ");
  return `all ${noun} except ${set.names.join(", ")}`;
}

function resolveCache(input: OriginRequestInput["cachePolicy"], findings: Finding[]): CachePolicy | undefined {
  if (input === undefined) return undefined;
  if (typeof input !== "string") return input;
  const p = findManagedCachePolicy(input);
  if (!p) {
    const amplify = AMPLIFY_HOSTING_CACHE_POLICIES.find((a) => lc(a.name) === lc(input) || a.id === input.trim());
    findings.push({
      severity: "error",
      code: "UNKNOWN_CACHE_POLICY",
      message: amplify
        ? `${amplify.name} is used only by Amplify Hosting and AWS doesn't publish its settings. Pick another policy or enter the settings as a custom policy.`
        : `"${input}" isn't an AWS managed cache policy. Enter its settings as a custom policy.`,
      facts: [],
    });
  }
  return p;
}

function resolveOrigin(
  input: OriginRequestInput["originRequestPolicy"],
  findings: Finding[],
): OriginRequestPolicy | undefined {
  if (input === undefined) return undefined;
  if (typeof input !== "string") return input;
  const p = findManagedOriginRequestPolicy(input);
  if (!p) {
    findings.push({
      severity: "error",
      code: "UNKNOWN_ORIGIN_REQUEST_POLICY",
      message: `"${input}" isn't an AWS managed origin request policy. Enter its settings as a custom policy.`,
      facts: [],
    });
  }
  return p;
}

function checkCustomHeaderNames(
  names: string[],
  where: "cache policy" | "origin request policy",
  findings: Finding[],
): void {
  for (const name of names) {
    const n = lc(name);
    if (n === "x-amz-content-sha256") {
      // [H13] observed API error; [O3] the viewer sends it to CloudFront instead.
      findings.push({
        severity: "error",
        code: "X_AMZ_CONTENT_SHA256_IN_POLICY",
        message: `CloudFront rejects x-amz-content-sha256 in a ${where} ("The parameter Headers contains x-amz-content-sha256 that is not allowed"). Remove it. For a Lambda function URL with OAC, the viewer sends this header to CloudFront and CloudFront uses it when signing; no policy entry is needed.`,
        facts: ["H13", "O2", "O3"],
      });
    } else if (n.startsWith("x-amz-")) {
      findings.push({
        severity: "warning",
        code: "X_AMZ_HEADER_IN_POLICY",
        message: `${name}: CloudFront reserves X-Amz-* headers (it can't add them as origin custom headers, and rejects x-amz-content-sha256 in policies). Expect the API to reject this name.`,
        facts: ["H9", "H14"],
        inferred: true,
      });
    } else if (n.startsWith("x-edge-")) {
      findings.push({
        severity: "warning",
        code: "X_EDGE_HEADER_IN_POLICY",
        message: `${name}: CloudFront removes all X-Edge-* headers, so listing it has no effect.`,
        facts: ["H10"],
      });
    }
  }
  if (names.length > POLICY_NAME_QUOTA) {
    findings.push({
      severity: "warning",
      code: "HEADER_QUOTA",
      message: `The default quota is ${POLICY_NAME_QUOTA} headers per ${where}; this lists ${names.length}.`,
      facts: ["C12"],
    });
  }
}

function checkCookieNames(list: NameList<ValueBehavior>, where: string, findings: Finding[]): void {
  if (list.behavior !== "whitelist" && list.behavior !== "allExcept") return;
  if (list.items.some((c) => /^\*+$/.test(c.trim()))) {
    findings.push({
      severity: "error",
      code: "COOKIE_ONLY_ASTERISKS",
      message: `A cookie name in the ${where} can't be only asterisks. Use the All setting instead.`,
      facts: ["C9"],
    });
  }
}

/**
 * Works out the cache key and what reaches the origin for one cache behavior, with warnings
 * for the known traps. Rules: [C1]-[C12], [H1]-[H14], [O1]-[O9].
 */
export function originRequest(input: OriginRequestInput): OriginRequestResult {
  const findings: Finding[] = [];
  const cachePolicy = resolveCache(input.cachePolicy, findings);
  const orp = resolveOrigin(input.originRequestPolicy, findings);
  const { originType } = input;
  const isOac = OAC_TYPES.includes(originType);
  const signing = input.oacSigning ?? (isOac ? "always" : undefined);

  if (orp && !cachePolicy && input.cachePolicy === undefined) {
    findings.push({
      severity: "error",
      code: "ORP_WITHOUT_CACHE_POLICY",
      message: "An origin request policy only works together with a cache policy on the same behavior.",
      facts: ["C3"],
    });
  }

  const none: ValueSet = { mode: "none", names: [] };
  const keyHeaders = cachePolicy ? cachePolicyHeaderSet(cachePolicy) : none;
  const keyCookies = cachePolicy ? toSet(cachePolicy.cookies) : none;
  const keyQuery = cachePolicy ? toSet(cachePolicy.queryStrings) : none;
  const gzip = cachePolicy?.enableAcceptEncodingGzip ?? false;
  const br = cachePolicy?.enableAcceptEncodingBrotli ?? false;
  const acceptEncoding = gzip && br ? "br,gzip" : gzip ? "gzip" : br ? "br" : null;
  const cachingDisabled = cachePolicy
    ? cachePolicy.minTTL === 0 && cachePolicy.defaultTTL === 0 && cachePolicy.maxTTL === 0
    : false;

  const orpHeaders = orp ? toSet(orp.headers) : none;
  const orpCookies = orp ? toSet(orp.cookies) : none;
  const orpQuery = orp ? toSet(orp.queryStrings) : none;
  const cloudFrontHeaders =
    orp && orp.headers.behavior === "allViewerAndWhitelistCloudFront" ? uniq(orp.headers.items) : [];

  // [C1] [C2] [C8]
  const fwdHeaders = combine(keyHeaders, orpHeaders);
  const fwdCookies = combine(keyCookies, orpCookies);
  const fwdQuery = combine(keyQuery, orpQuery);

  const hostForwarded = has(fwdHeaders, "Host");
  const setByCloudFront = uniq([
    ...(hostForwarded ? [] : ["Host (origin domain name)"]), // [H1] [H2]
    ...(has(fwdHeaders, "User-Agent") ? [] : ["User-Agent: Amazon CloudFront"]), // [H3]
    "X-Amz-Cf-Id", // [H4]
    "X-Forwarded-For (viewer IP appended)", // [H4]
    ...(acceptEncoding ? [`Accept-Encoding: ${acceptEncoding} (normalized, when the viewer supports it)`] : []), // [C10]
    ...(isOac && signing !== "never" ? ["Authorization (OAC SigV4 signature)"] : []), // [H8]
  ]);

  // ---- Custom policy name checks ----
  if (cachePolicy && !cachePolicy.managed) {
    const items = cachePolicy.headers.behavior === "whitelist" ? cachePolicy.headers.items : [];
    checkCustomHeaderNames(items, "cache policy", findings);
    for (const h of items) {
      const orpOnly = ORIGIN_REQUEST_POLICY_ONLY_HEADERS.find((x) => lc(x) === lc(h));
      if (orpOnly) {
        findings.push({
          severity: "error",
          code: "ORP_ONLY_HEADER_IN_CACHE_POLICY",
          message: `${orpOnly} can be added in an origin request policy, but not in a cache policy.`,
          facts: ["H12"],
        });
      }
      const notCacheable = NOT_CACHEABLE_HEADERS.find((x) => lc(x) === lc(h));
      if (notCacheable) {
        findings.push({
          severity: "warning",
          code: "HEADER_NOT_CACHEABLE",
          message: `AWS lists ${notCacheable} as a header you can't cache on.`,
          facts: ["H10"],
        });
      }
    }
    checkCookieNames(cachePolicy.cookies, "cache policy", findings);
  }
  if (orp && !orp.managed) {
    const items =
      orp.headers.behavior === "whitelist" || orp.headers.behavior === "allViewerAndWhitelistCloudFront"
        ? orp.headers.items
        : [];
    checkCustomHeaderNames(items, "origin request policy", findings);
    checkCookieNames(orp.cookies, "origin request policy", findings);
    if (orp.headers.behavior === "whitelist" && orp.headers.items.some((h) => lc(h) === "authorization")) {
      findings.push({
        severity: "info",
        code: "AUTHORIZATION_IN_ORP_LIST",
        message:
          "Current AWS docs (checked 2026-12-06) allow adding Authorization by name in an origin request policy. Older docs said you couldn't. If CloudFront rejects it, put Authorization in the cache policy instead.",
        facts: ["H6", "H7"],
      });
    }
    if (
      acceptEncoding &&
      orp.headers.behavior === "whitelist" &&
      orp.headers.items.some((h) => lc(h) === "accept-encoding")
    ) {
      findings.push({
        severity: "info",
        code: "ACCEPT_ENCODING_IN_ORP",
        message:
          "The cache policy already caches compressed objects, so CloudFront always sends a normalized Accept-Encoding. Listing it in the origin request policy has no effect.",
        facts: ["C10"],
      });
    }
  }

  // ---- Host traps ----
  if (hostForwarded && HOST_SENSITIVE_TYPES.includes(originType)) {
    const viaKey = has(keyHeaders, "Host");
    const source = viaKey
      ? `the cache policy${cachePolicy ? ` (${cachePolicy.name})` : ""} puts Host in the cache key`
      : `the origin request policy${orp ? ` (${orp.name})` : ""} forwards the viewer's Host`;
    if (S3_TYPES.includes(originType)) {
      findings.push({
        severity: "warning",
        code: "HOST_TO_S3",
        message: `The viewer's Host header reaches ${ORIGIN_LABEL[originType]} because ${source}. S3 expects its own bucket domain in Host, and AWS says you can't cache on Host for S3 origins. Use an origin request policy without Host (for example CORS-S3Origin, or none) and a cache policy without Host.`,
        facts: ["H1", "O4", "O7"],
        inferred: !viaKey,
      });
    } else {
      findings.push({
        severity: "warning",
        code: "HOST_TO_FUNCTION_ORIGIN",
        message: `The viewer's Host header reaches ${ORIGIN_LABEL[originType]} because ${source}. These origins expect Host to be their own domain, and forwarding the viewer's Host can stop them working (with OAC, typically a 403 signature error). Use AllViewerExceptHostHeader${viaKey ? " and a cache policy without Host" : ""}.`,
        facts: ["O4"],
      });
    }
  }

  // ---- Lambda function URL with OAC ----
  if (originType === "lambda-url-oac") {
    const method = input.viewerRequest?.method?.toUpperCase();
    const sentHash = (input.viewerRequest?.headers ?? []).some((h) => lc(h) === "x-amz-content-sha256");
    if ((method === "POST" || method === "PUT") && !sentHash) {
      findings.push({
        severity: "error",
        code: "LAMBDA_OAC_BODY_HASH_MISSING",
        message: `For ${method} to a Lambda function URL with OAC, the viewer must send x-amz-content-sha256 with the SHA256 of the body. Lambda doesn't accept unsigned payloads, so this request will fail. Compute the hash in the client; it can't be added by a policy.`,
        facts: ["O2", "O3", "H13"],
      });
    } else if (!method) {
      findings.push({
        severity: "info",
        code: "LAMBDA_OAC_BODY_HASH",
        message:
          "With OAC on a Lambda function URL, PUT and POST requests must carry x-amz-content-sha256 (the SHA256 of the body) from the viewer. You can't add it in a policy.",
        facts: ["O2", "O3"],
      });
    }
  }

  // ---- Authorization ----
  const authInKey = has(keyHeaders, "Authorization");
  const authForwarded = has(fwdHeaders, "Authorization");
  if (authForwarded && !authInKey && !cachingDisabled && cachePolicy) {
    findings.push({
      severity: "warning",
      code: "AUTHORIZATION_NOT_IN_CACHE_KEY",
      message:
        "Authorization reaches the origin but isn't in the cache key, so CloudFront can serve one viewer's cached response to another, including unauthorized viewers. Put Authorization in the cache policy, or use CachingDisabled.",
      facts: ["H6"],
    });
  }
  if (isOac && signing === "no-override" && !authInKey) {
    findings.push({
      severity: "warning",
      code: "OAC_NO_OVERRIDE_NEEDS_CACHE_POLICY",
      message:
        "With OAC set to not override the viewer's Authorization header, AWS requires Authorization in the cache policy for every behavior that uses this origin.",
      facts: ["H8"],
    });
  }
  if (isOac && signing === "always" && authForwarded) {
    findings.push({
      severity: "info",
      code: "OAC_REPLACES_AUTHORIZATION",
      message:
        "OAC is set to always sign, so CloudFront signs the origin request itself. The viewer's Authorization header is not what the origin uses to authenticate CloudFront.",
      facts: ["H8"],
    });
  }

  // ---- Query strings ----
  if (cachePolicy && fwdQuery.mode === "none") {
    const managedOptimized = cachePolicy.managed && /^CachingOptimized/.test(cachePolicy.name);
    findings.push({
      severity: "warning",
      code: "QUERY_STRINGS_DROPPED",
      message: `No query strings reach the origin: ${cachePolicy.name} keeps them out of the cache key${orp ? ` and ${orp.name} doesn't add any` : " and there is no origin request policy"}. The origin sees only the path.${managedOptimized ? " If your origin needs ?page= or similar, add an origin request policy that forwards them, or use a cache policy that includes them." : ""}`,
      facts: ["C1", "C4"],
    });
  } else if (cachePolicy && keyQuery.mode === "none" && fwdQuery.mode !== "none" && !cachingDisabled) {
    findings.push({
      severity: "warning",
      code: "QUERY_STRINGS_NOT_IN_KEY",
      message:
        "Query strings reach the origin but aren't in the cache key. If the origin returns different content per query string, CloudFront will serve the first cached response for every query.",
      facts: ["C2"],
    });
  }

  // ---- S3 specifics ----
  if (S3_TYPES.includes(originType)) {
    if (fwdCookies.mode !== "none") {
      findings.push({
        severity: "info",
        code: "COOKIES_TO_S3",
        message: "Cookies are forwarded to S3, which ignores them. This only lowers the cache hit ratio.",
        facts: ["O9"],
      });
    }
    if (orp?.managed && orp.dropsS3ResponseQueryStrings) {
      findings.push({
        severity: "info",
        code: "S3_RESPONSE_QUERY_STRINGS",
        message: `${orp.name} doesn't forward response-content-type, response-content-disposition or response-content-encoding to S3. Use a custom origin request policy if you need them.`,
        facts: ["O8"],
      });
    }
  }

  if (orp?.addsUnlistedCloudFrontHeaders) {
    findings.push({
      severity: "info",
      code: "UNLISTED_CLOUDFRONT_HEADERS",
      message: `${orp.name} also adds ${orp.addsUnlistedCloudFrontHeaders}`,
      facts: ["O4"],
    });
  }

  return {
    cachePolicy,
    originRequestPolicy: orp,
    cacheKey: { headers: keyHeaders, cookies: keyCookies, queryStrings: keyQuery, acceptEncoding, cachingDisabled },
    forwarded: {
      headers: fwdHeaders,
      cookies: fwdCookies,
      queryStrings: fwdQuery,
      cloudFrontHeaders,
      host: hostForwarded ? "viewer" : "origin-domain",
      setByCloudFront,
    },
    findings,
  };
}

/** Short text for a value set, for the UI ("all headers except Host"). */
export function describeValueSet(set: ValueSet, noun: "headers" | "cookies" | "query strings"): string {
  return describe(set, noun);
}
