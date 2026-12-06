import { describe, expect, it } from "vitest";
import { classifyOrigin, parseDistributionConfig } from "./distribution-config.ts";
import { resolveBehavior } from "./paths.ts";

const sample = {
  ETag: "E2QWRUHEXAMPLE",
  DistributionConfig: {
    Origins: {
      Quantity: 3,
      Items: [
        { Id: "site", DomainName: "my-bucket.s3.ap-south-1.amazonaws.com", OriginAccessControlId: "E1OAC" },
        { Id: "api", DomainName: "abc123.lambda-url.ap-south-1.on.aws", OriginAccessControlId: "E2OAC" },
        { Id: "legacy", DomainName: "app.example.com" },
      ],
    },
    DefaultCacheBehavior: {
      TargetOriginId: "site",
      CachePolicyId: "658327ea-f89d-4fab-a63d-7e88639e58f6",
    },
    CacheBehaviors: {
      Quantity: 2,
      Items: [
        {
          PathPattern: "/api/*",
          TargetOriginId: "api",
          CachePolicyId: "4135ea2d-6df8-44a3-9df3-4b5a84be39ad",
          OriginRequestPolicyId: "b689b0a8-53d0-40ab-baf2-68738e2966ac",
          AllowedMethods: { Quantity: 7, Items: ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"] },
        },
        { PathPattern: "/old/*", TargetOriginId: "legacy", ForwardedValues: { QueryString: true } },
      ],
    },
  },
};

describe("parseDistributionConfig", () => {
  it("parses behaviors in order, origins and managed policy names", () => {
    const r = parseDistributionConfig(JSON.stringify(sample));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const d = r.value;
    expect(d.behaviors.map((b) => b.pathPattern)).toEqual(["/api/*", "/old/*"]);
    expect(d.behaviors[0]).toMatchObject({
      originType: "lambda-url-oac",
      cachePolicyName: "CachingDisabled",
      originRequestPolicyName: "AllViewerExceptHostHeader",
    });
    expect(d.behaviors[1]?.legacy).toBe(true);
    expect(d.defaultBehavior).toMatchObject({ pathPattern: "*", isDefault: true, originType: "s3-oac", cachePolicyName: "CachingOptimized" });
    expect(d.findings.map((f) => f.code)).toContain("LEGACY_CACHE_SETTINGS");
    expect(resolveBehavior(d.behaviors, "/api/users?x=1", d.defaultBehavior).behavior.origin).toBe("api");
    expect(resolveBehavior(d.behaviors, "/index.html", d.defaultBehavior).behavior.origin).toBe("site");
  });

  it("accepts a bare DistributionConfig", () => {
    const r = parseDistributionConfig(JSON.stringify(sample.DistributionConfig));
    expect(r.ok).toBe(true);
  });

  it("rejects bad input", () => {
    expect(parseDistributionConfig("not json").ok).toBe(false);
    expect(parseDistributionConfig("{}").ok).toBe(false);
  });

  it("classifies origins", () => {
    expect(classifyOrigin("b.s3.amazonaws.com", true)).toBe("s3-oac");
    expect(classifyOrigin("b.s3-website-us-east-1.amazonaws.com", false)).toBe("custom");
    expect(classifyOrigin("b.s3-website.ap-south-1.amazonaws.com", false)).toBe("custom");
    expect(classifyOrigin("x.execute-api.us-east-1.amazonaws.com", false)).toBe("api-gateway");
    expect(classifyOrigin("x.lambda-url.us-east-1.on.aws", false)).toBe("lambda-url");
  });
});
