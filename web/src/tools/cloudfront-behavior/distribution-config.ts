// Parses pasted `aws cloudfront get-distribution-config` JSON into behaviors and origins.
// Pure functions, no DOM. Nothing is sent anywhere.
// Fact IDs in comments refer to docs/cloudfront-facts.md.

import { findManagedCachePolicy, findManagedOriginRequestPolicy } from "./policies.ts";
import type { Behavior, Finding, OriginType } from "./types.ts";

export interface ParsedOrigin {
  id: string;
  domainName: string;
  originType: OriginType;
  hasOac: boolean;
}

export interface ParsedBehavior extends Behavior {
  /** Origin type of the target origin, when the origin is in the config. */
  originType?: OriginType;
  /** Managed policy names, when the IDs are AWS managed policies. */
  cachePolicyName?: string;
  originRequestPolicyName?: string;
  allowedMethods?: string[];
}

export interface ParsedDistribution {
  /** Ordered non-default behaviors [P1]. */
  behaviors: ParsedBehavior[];
  /** The default behavior, always evaluated last [P2]. */
  defaultBehavior: ParsedBehavior;
  origins: ParsedOrigin[];
  /** Policy IDs that aren't AWS managed; the user must enter their settings. */
  customPolicyIds: { cachePolicies: string[]; originRequestPolicies: string[] };
  findings: Finding[];
}

export type ParseResult = { ok: true; value: ParsedDistribution } | { ok: false; error: string };

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

function items(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (isObj(v) && Array.isArray(v.Items)) return v.Items;
  return [];
}

/** Guesses the origin type from the domain name and OAC setting. */
export function classifyOrigin(domainName: string, hasOac: boolean): OriginType {
  const d = domainName.toLowerCase();
  if (/\.lambda-url\.[a-z0-9-]+\.on\.aws$/.test(d)) return hasOac ? "lambda-url-oac" : "lambda-url";
  // S3 website endpoints are custom origins and can't use OAC [O6].
  if (/\.s3-website[.-]/.test(d)) return "custom";
  if (/\.s3[.-]([a-z0-9-]+\.)?amazonaws\.com(\.cn)?$/.test(d) || d.endsWith(".s3.amazonaws.com")) {
    return hasOac ? "s3-oac" : "s3";
  }
  if (/\.execute-api\.[a-z0-9-]+\.amazonaws\.com$/.test(d)) return "api-gateway";
  return "custom";
}

function parseBehavior(raw: Json, isDefault: boolean, origins: ParsedOrigin[]): ParsedBehavior {
  const cachePolicyId = str(raw.CachePolicyId);
  const originRequestPolicyId = str(raw.OriginRequestPolicyId);
  const origin = str(raw.TargetOriginId);
  const target = origins.find((o) => o.id === origin);
  const allowed = isObj(raw.AllowedMethods) ? items(raw.AllowedMethods).filter((m): m is string => typeof m === "string") : [];
  return {
    pathPattern: isDefault ? "*" : (str(raw.PathPattern) ?? ""),
    origin,
    cachePolicyId,
    originRequestPolicyId,
    responseHeadersPolicyId: str(raw.ResponseHeadersPolicyId),
    legacy: !cachePolicyId && raw.ForwardedValues !== undefined, // [L1]
    isDefault,
    originType: target?.originType,
    cachePolicyName: cachePolicyId ? findManagedCachePolicy(cachePolicyId)?.name : undefined,
    originRequestPolicyName: originRequestPolicyId
      ? findManagedOriginRequestPolicy(originRequestPolicyId)?.name
      : undefined,
    allowedMethods: allowed.length ? allowed : undefined,
  };
}

/**
 * Accepts the full CLI output ({ ETag, DistributionConfig }), a bare DistributionConfig,
 * or the output of `get-distribution` ({ Distribution: { DistributionConfig } }).
 */
export function parseDistributionConfig(text: string): ParseResult {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return { ok: false, error: "That isn't valid JSON. Paste the full output of aws cloudfront get-distribution-config." };
  }
  if (!isObj(root)) return { ok: false, error: "Expected a JSON object." };

  let cfg: unknown = root;
  if (isObj(root.Distribution)) cfg = root.Distribution.DistributionConfig;
  else if (isObj(root.DistributionConfig)) cfg = root.DistributionConfig;
  if (!isObj(cfg) || !isObj(cfg.DefaultCacheBehavior)) {
    return { ok: false, error: "Couldn't find DistributionConfig.DefaultCacheBehavior in the pasted JSON." };
  }

  const origins: ParsedOrigin[] = items(cfg.Origins)
    .filter(isObj)
    .map((o) => {
      const domainName = str(o.DomainName) ?? "";
      const hasOac = !!str(o.OriginAccessControlId);
      return { id: str(o.Id) ?? "", domainName, hasOac, originType: classifyOrigin(domainName, hasOac) };
    });

  const behaviors = items(cfg.CacheBehaviors)
    .filter(isObj)
    .map((b) => parseBehavior(b, false, origins));
  const defaultBehavior = parseBehavior(cfg.DefaultCacheBehavior, true, origins);

  const findings: Finding[] = [];
  const all = [...behaviors, defaultBehavior];
  for (const b of all) {
    if (b.legacy) {
      findings.push({
        severity: "info",
        code: "LEGACY_CACHE_SETTINGS",
        message: `${b.isDefault ? "The default behavior" : b.pathPattern} uses legacy cache settings (ForwardedValues). This tool only models cache and origin request policies; AWS recommends switching to them.`,
        facts: ["L1"],
      });
    }
    if (b.origin && !b.originType) {
      findings.push({
        severity: "warning",
        code: "ORIGIN_NOT_FOUND",
        message: `${b.isDefault ? "The default behavior" : b.pathPattern} targets ${b.origin}, which isn't in Origins (it may be an origin group). Pick its origin type by hand.`,
        facts: [],
      });
    }
  }

  const uniqIds = (ids: (string | undefined)[]) => [...new Set(ids.filter((x): x is string => !!x))];
  const customPolicyIds = {
    cachePolicies: uniqIds(all.filter((b) => b.cachePolicyId && !b.cachePolicyName).map((b) => b.cachePolicyId)),
    originRequestPolicies: uniqIds(
      all.filter((b) => b.originRequestPolicyId && !b.originRequestPolicyName).map((b) => b.originRequestPolicyId),
    ),
  };
  if (customPolicyIds.cachePolicies.length || customPolicyIds.originRequestPolicies.length) {
    findings.push({
      severity: "info",
      code: "CUSTOM_POLICIES",
      message:
        "Some behaviors use custom policies. The config holds only their IDs; enter their headers, cookies and query strings (from aws cloudfront get-cache-policy / get-origin-request-policy) to check them.",
      facts: [],
    });
  }

  return { ok: true, value: { behaviors, defaultBehavior, origins, customPolicyIds, findings } };
}
