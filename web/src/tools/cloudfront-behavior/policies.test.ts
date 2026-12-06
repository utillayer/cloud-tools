import { describe, expect, it } from "vitest";
import {
  MANAGED_CACHE_POLICIES,
  MANAGED_ORIGIN_REQUEST_POLICIES,
  combine,
  findManagedCachePolicy,
  originRequest,
} from "./policies.ts";
import type { CachePolicy, OriginRequestPolicy } from "./types.ts";

const codes = (r: { findings: { code: string }[] }) => r.findings.map((f) => f.code);

const customOrp = (headers: string[]): OriginRequestPolicy => ({
  name: "my-orp",
  headers: { behavior: "whitelist", items: headers },
  cookies: { behavior: "none", items: [] },
  queryStrings: { behavior: "all", items: [] },
});

describe("managed policies data", () => {
  it("has every documented policy with a UUID", () => {
    expect(MANAGED_CACHE_POLICIES.map((p) => p.name)).toHaveLength(7);
    expect(MANAGED_ORIGIN_REQUEST_POLICIES.map((p) => p.name)).toHaveLength(8);
    for (const p of [...MANAGED_CACHE_POLICIES, ...MANAGED_ORIGIN_REQUEST_POLICIES]) {
      expect(p.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    }
  });

  it("finds policies by name, Managed- prefix or ID", () => {
    expect(findManagedCachePolicy("Managed-CachingOptimized")?.id).toBe("658327ea-f89d-4fab-a63d-7e88639e58f6");
    expect(findManagedCachePolicy("4135ea2d-6df8-44a3-9df3-4b5a84be39ad")?.name).toBe("CachingDisabled");
  });
});

describe("combine [C8]", () => {
  it("unions allow lists and lets the cache list override a block list", () => {
    expect(combine({ mode: "list", names: ["a"] }, { mode: "list", names: ["b"] })).toEqual({ mode: "list", names: ["a", "b"] });
    expect(combine({ mode: "list", names: ["a"] }, { mode: "allExcept", names: ["a", "b"] })).toEqual({
      mode: "allExcept",
      names: ["b"],
    });
    expect(combine({ mode: "allExcept", names: ["a"] }, { mode: "allExcept", names: ["b"] })).toEqual({
      mode: "allExcept",
      names: ["a", "b"],
    });
  });
});

describe("originRequest", () => {
  it("warns when Host is forwarded to an S3 OAC origin", () => {
    const r = originRequest({ cachePolicy: "CachingOptimized", originRequestPolicy: "AllViewer", originType: "s3-oac" });
    expect(r.forwarded.host).toBe("viewer");
    expect(codes(r)).toContain("HOST_TO_S3");
  });

  it("warns when the cache policy puts Host in the key for S3", () => {
    const r = originRequest({ cachePolicy: "UseOriginCacheControlHeaders", originType: "s3-oac" });
    expect(codes(r)).toContain("HOST_TO_S3");
  });

  it("is fine with AllViewerExceptHostHeader to a Lambda URL", () => {
    const r = originRequest({
      cachePolicy: "CachingDisabled",
      originRequestPolicy: "AllViewerExceptHostHeader",
      originType: "lambda-url-oac",
    });
    expect(r.forwarded.host).toBe("origin-domain");
    expect(r.findings.filter((f) => f.severity !== "info")).toEqual([]);
    expect(r.forwarded.queryStrings.mode).toBe("all");
  });

  it("warns when AllViewer forwards Host to a Lambda URL", () => {
    const r = originRequest({ cachePolicy: "CachingDisabled", originRequestPolicy: "AllViewer", originType: "lambda-url-oac" });
    expect(codes(r)).toContain("HOST_TO_FUNCTION_ORIGIN");
  });

  it("warns that CachingOptimized drops query strings", () => {
    const r = originRequest({ cachePolicy: "CachingOptimized", originType: "custom" });
    expect(r.cacheKey.queryStrings.mode).toBe("none");
    expect(r.forwarded.queryStrings.mode).toBe("none");
    expect(codes(r)).toContain("QUERY_STRINGS_DROPPED");
    expect(r.cacheKey.acceptEncoding).toBe("br,gzip");
  });

  it("warns when query strings are forwarded but not in the cache key", () => {
    const r = originRequest({ cachePolicy: "CachingOptimized", originRequestPolicy: "AllViewerExceptHostHeader", originType: "custom" });
    expect(codes(r)).toContain("QUERY_STRINGS_NOT_IN_KEY");
  });

  it("errors on x-amz-content-sha256 in a custom origin request policy", () => {
    const r = originRequest({
      cachePolicy: "CachingDisabled",
      originRequestPolicy: customOrp(["x-amz-content-sha256"]),
      originType: "lambda-url-oac",
    });
    const f = r.findings.find((x) => x.code === "X_AMZ_CONTENT_SHA256_IN_POLICY");
    expect(f?.severity).toBe("error");
    expect(f?.message).toContain("The parameter Headers contains x-amz-content-sha256 that is not allowed");
  });

  it("errors when a POST to a Lambda URL with OAC has no body hash", () => {
    const base = { cachePolicy: "CachingDisabled", originRequestPolicy: "AllViewerExceptHostHeader", originType: "lambda-url-oac" } as const;
    expect(codes(originRequest({ ...base, viewerRequest: { method: "POST", headers: ["Content-Type"] } }))).toContain(
      "LAMBDA_OAC_BODY_HASH_MISSING",
    );
    expect(
      codes(originRequest({ ...base, viewerRequest: { method: "POST", headers: ["X-Amz-Content-Sha256"] } })),
    ).not.toContain("LAMBDA_OAC_BODY_HASH_MISSING");
  });

  it("warns when Authorization is forwarded but not cached on", () => {
    const r = originRequest({ cachePolicy: "CachingOptimized", originRequestPolicy: "AllViewerExceptHostHeader", originType: "custom" });
    expect(codes(r)).toContain("AUTHORIZATION_NOT_IN_CACHE_KEY");
  });

  it("requires Authorization in the cache policy for OAC no-override", () => {
    const r = originRequest({ cachePolicy: "CachingDisabled", originType: "s3-oac", oacSigning: "no-override" });
    expect(codes(r)).toContain("OAC_NO_OVERRIDE_NEEDS_CACHE_POLICY");
  });

  it("rejects origin-request-only CloudFront headers in a cache policy", () => {
    const cp: CachePolicy = {
      name: "mine",
      minTTL: 0,
      defaultTTL: 60,
      maxTTL: 60,
      headers: { behavior: "whitelist", items: ["CloudFront-Viewer-ASN"] },
      cookies: { behavior: "none", items: [] },
      queryStrings: { behavior: "none", items: [] },
      enableAcceptEncodingGzip: false,
      enableAcceptEncodingBrotli: false,
    };
    expect(codes(originRequest({ cachePolicy: cp, originType: "custom" }))).toContain("ORP_ONLY_HEADER_IN_CACHE_POLICY");
  });

  it("errors on an origin request policy without a cache policy", () => {
    expect(codes(originRequest({ originRequestPolicy: "AllViewer", originType: "custom" }))).toContain("ORP_WITHOUT_CACHE_POLICY");
  });

  it("lists the CloudFront headers from AllViewerAndCloudFrontHeaders-2022-06", () => {
    const r = originRequest({ cachePolicy: "CachingDisabled", originRequestPolicy: "AllViewerAndCloudFrontHeaders-2022-06", originType: "custom" });
    expect(r.forwarded.cloudFrontHeaders).toHaveLength(21);
  });
});
