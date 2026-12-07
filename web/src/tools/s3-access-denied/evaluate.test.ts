import { describe, expect, it } from "vitest";
import { evaluate, wildcardMatch, type EvaluateInput } from "./evaluate.ts";

const ME = "123456789012";
const OTHER = "210987654321";
const ROLE = `arn:aws:sts::${ME}:assumed-role/App/session1`;
const OBJ = "arn:aws:s3:::my-bucket/data/file.txt";
const BUCKET = "arn:aws:s3:::my-bucket";

const pol = (...statements: object[]) => JSON.stringify({ Version: "2012-10-17", Statement: statements });
const allow = (action: string | string[], resource: string | string[], extra: object = {}) => ({ Effect: "Allow", Action: action, Resource: resource, ...extra });
const deny = (action: string | string[], resource: string | string[], extra: object = {}) => ({ Effect: "Deny", Action: action, Resource: resource, ...extra });

const base: EvaluateInput = { action: "s3:GetObject", resource: OBJ, principalArn: ROLE, bucketOwnerAccount: ME };
const run = (o: Partial<EvaluateInput>) => evaluate({ ...base, ...o });
const ids = (e: ReturnType<typeof evaluate>) => e.findings.map((f) => f.id);

describe("wildcards", () => {
  it("handles * and ?", () => {
    expect(wildcardMatch("arn:aws:s3:::b/*", "arn:aws:s3:::b/a/b.txt")).toBe(true);
    expect(wildcardMatch("s3:Get*", "s3:getobject", true)).toBe(true);
    expect(wildcardMatch("arn:aws:s3:::b/file?.txt", "arn:aws:s3:::b/file1.txt")).toBe(true);
    expect(wildcardMatch("arn:aws:s3:::b/file?.txt", "arn:aws:s3:::b/file12.txt")).toBe(false);
    expect(wildcardMatch("a.b", "aXb")).toBe(false);
  });
});

describe("input validation", () => {
  it("rejects bad input and bad JSON", () => {
    expect(run({ action: "GetObject" }).error).toBeTruthy();
    expect(run({ resource: "my-bucket" }).error).toBeTruthy();
    expect(run({ principalArn: "nope" }).error).toBeTruthy();
    expect(run({ bucketOwnerAccount: "123" }).error).toBeTruthy();
    expect(run({ identityPolicy: "{oops" }).error).toMatch(/not valid JSON/);
  });
});

describe("same account", () => {
  it("identity allow alone is enough", () => {
    const e = run({ identityPolicy: pol(allow("s3:GetObject", `${BUCKET}/*`)), bucketPolicy: pol() });
    expect(e.verdict).toBe("allowed");
    expect(e.sameAccount).toBe(true);
  });

  it("bucket policy allow naming the role alone is enough", () => {
    const e = run({
      identityPolicy: pol(),
      bucketPolicy: pol(allow("s3:GetObject", `${BUCKET}/*`, { Principal: { AWS: `arn:aws:iam::${ME}:role/App` } })),
    });
    expect(e.verdict).toBe("allowed");
  });

  it("nothing allows it: implicit deny", () => {
    const e = run({ identityPolicy: pol(allow("s3:PutObject", `${BUCKET}/*`)), bucketPolicy: pol() });
    expect(e.verdict).toBe("denied");
    expect(e.summary).toMatch(/implicit/);
  });

  it("missing policy that could change the answer is unknown, not denied", () => {
    expect(run({ identityPolicy: pol(), bucketPolicy: undefined }).verdict).toBe("unknown");
    expect(run({}).verdict).toBe("unknown");
  });
});

describe("explicit deny", () => {
  it("bucket policy deny beats identity allow", () => {
    const e = run({
      identityPolicy: pol(allow("s3:*", "*")),
      bucketPolicy: pol(deny("s3:GetObject", `${BUCKET}/*`, { Principal: "*" })),
    });
    expect(e.verdict).toBe("denied");
    expect(e.summary).toMatch(/explicit Deny/);
  });

  it("identity deny beats bucket allow", () => {
    const e = run({
      identityPolicy: pol(deny("s3:GetObject", "*")),
      bucketPolicy: pol(allow("s3:GetObject", `${BUCKET}/*`, { Principal: "*" })),
    });
    expect(e.verdict).toBe("denied");
  });

  it("a conditional deny makes an otherwise-allowed request unknown", () => {
    const e = run({
      identityPolicy: pol(allow("s3:GetObject", `${BUCKET}/*`)),
      bucketPolicy: pol(deny("s3:*", `${BUCKET}/*`, { Principal: "*", Condition: { Bool: { "aws:SecureTransport": "false" } } })),
    });
    expect(e.verdict).toBe("unknown");
    expect(e.traces.some((t) => t.result === "maybe" && /can't tell/.test(t.why))).toBe(true);
    expect(ids(e)).toContain("conditions");
  });
});

describe("NotAction, NotResource", () => {
  it("NotAction allow covers other actions", () => {
    const e = run({ identityPolicy: pol({ Effect: "Allow", NotAction: "s3:Delete*", Resource: "*" }), bucketPolicy: pol() });
    expect(e.verdict).toBe("allowed");
  });

  it("NotAction deny skips the listed action", () => {
    const e = run({
      identityPolicy: pol(allow("s3:*", "*")),
      bucketPolicy: pol({ Effect: "Deny", NotAction: "s3:GetObject", Resource: `${BUCKET}/*`, Principal: "*" }),
    });
    expect(e.verdict).toBe("allowed");
  });

  it("NotAction deny hits everything else", () => {
    const e = run({
      action: "s3:PutObject",
      identityPolicy: pol(allow("s3:*", "*")),
      bucketPolicy: pol({ Effect: "Deny", NotAction: "s3:GetObject", Resource: `${BUCKET}/*`, Principal: "*" }),
    });
    expect(e.verdict).toBe("denied");
  });

  it("NotResource", () => {
    const e = run({ identityPolicy: pol({ Effect: "Allow", Action: "s3:GetObject", NotResource: `${BUCKET}/secret/*` }), bucketPolicy: pol() });
    expect(e.verdict).toBe("allowed");
    const blocked = run({ resource: `${BUCKET}/secret/x`, identityPolicy: pol({ Effect: "Allow", Action: "s3:GetObject", NotResource: `${BUCKET}/secret/*` }), bucketPolicy: pol() });
    expect(blocked.verdict).toBe("denied");
  });
});

describe("cross account", () => {
  const caller = `arn:aws:iam::${OTHER}:role/Partner`;
  const bp = pol(allow("s3:GetObject", `${BUCKET}/*`, { Principal: { AWS: caller } }));

  it("needs both policies", () => {
    const idp = pol(allow("s3:GetObject", `${BUCKET}/*`));
    expect(run({ principalArn: caller, identityPolicy: idp, bucketPolicy: bp }).verdict).toBe("allowed");
    expect(run({ principalArn: caller, identityPolicy: pol(), bucketPolicy: bp }).verdict).toBe("denied");
    expect(run({ principalArn: caller, identityPolicy: idp, bucketPolicy: pol() }).verdict).toBe("denied");
  });

  it("bucket policy alone is not enough, identity alone is not enough", () => {
    expect(run({ principalArn: caller, identityPolicy: undefined, bucketPolicy: bp }).verdict).toBe("unknown");
    const e = run({ principalArn: caller, identityPolicy: pol(), bucketPolicy: bp });
    expect(e.summary).toMatch(/identity policy has none/);
  });

  it("an account-root principal works cross account when the identity policy allows", () => {
    const rootBp = pol(allow("s3:GetObject", `${BUCKET}/*`, { Principal: { AWS: `arn:aws:iam::${OTHER}:root` } }));
    expect(run({ principalArn: caller, identityPolicy: pol(allow("s3:GetObject", "*")), bucketPolicy: rootBp }).verdict).toBe("allowed");
  });

  it("flags objects owned by another account", () => {
    const e = run({ principalArn: caller, identityPolicy: pol(allow("s3:GetObject", "*")), bucketPolicy: bp, objectOwnerAccount: OTHER });
    expect(ids(e)).toContain("object-owner");
  });
});

describe("Principal forms", () => {
  it('"*" and {"AWS":"*"} behave the same', () => {
    for (const principal of ["*", { AWS: "*" }]) {
      const e = run({ identityPolicy: pol(), bucketPolicy: pol(allow("s3:GetObject", `${BUCKET}/*`, { Principal: principal })) });
      expect(e.verdict).toBe("allowed");
    }
  });

  it("account ID and account root only delegate in the same account", () => {
    for (const p of [ME, `arn:aws:iam::${ME}:root`]) {
      const bp = pol(allow("s3:GetObject", `${BUCKET}/*`, { Principal: { AWS: p } }));
      const none = run({ identityPolicy: pol(), bucketPolicy: bp });
      expect(none.verdict).toBe("denied");
      expect(ids(none)).toContain("principal-root");
      expect(run({ identityPolicy: pol(allow("s3:GetObject", "*")), bucketPolicy: bp }).verdict).toBe("allowed");
    }
  });

  it("role ARN in the policy matches an assumed-role session", () => {
    const e = run({ identityPolicy: pol(), bucketPolicy: pol(allow("s3:GetObject", `${BUCKET}/*`, { Principal: { AWS: `arn:aws:iam::${ME}:role/App` } })) });
    expect(e.verdict).toBe("allowed");
  });

  it("a different role does not match", () => {
    const e = run({ identityPolicy: pol(), bucketPolicy: pol(allow("s3:GetObject", `${BUCKET}/*`, { Principal: { AWS: `arn:aws:iam::${ME}:role/Other` } })) });
    expect(e.verdict).toBe("denied");
  });

  it("flags a wildcard inside a Principal ARN", () => {
    const e = run({ identityPolicy: pol(), bucketPolicy: pol(allow("s3:GetObject", `${BUCKET}/*`, { Principal: { AWS: `arn:aws:iam::${ME}:role/App*` } })) });
    expect(ids(e)).toContain("principal-wildcard");
    expect(e.verdict).toBe("denied");
  });
});

describe("detectors", () => {
  it("bucket ARN used for an object action", () => {
    const e = run({ identityPolicy: pol(allow("s3:GetObject", BUCKET)), bucketPolicy: pol() });
    expect(e.verdict).toBe("denied");
    expect(ids(e)).toContain("arn-mismatch");
    expect(e.findings.find((f) => f.id === "arn-mismatch")!.message).toContain("my-bucket/*");
  });

  it("object ARN used for ListBucket", () => {
    const e = run({ action: "s3:ListBucket", resource: BUCKET, identityPolicy: pol(allow("s3:ListBucket", `${BUCKET}/*`)), bucketPolicy: pol() });
    expect(e.verdict).toBe("denied");
    expect(e.findings.find((f) => f.id === "arn-mismatch")!.title).toMatch(/Object ARN used for a bucket action/);
  });

  it("request itself names the wrong ARN level", () => {
    const e = run({ resource: BUCKET, identityPolicy: pol(allow("s3:GetObject", "*")), bucketPolicy: pol() });
    expect(ids(e)).toContain("request-arn");
  });

  it("missing ListBucket warns about 403 vs 404", () => {
    const e = run({ identityPolicy: pol(allow("s3:GetObject", `${BUCKET}/*`)), bucketPolicy: pol() });
    expect(e.verdict).toBe("allowed");
    const f = e.findings.find((x) => x.id === "missing-listbucket")!;
    expect(f).toBeTruthy();
    expect(f.facts).toContain("R4");
  });

  it("no ListBucket warning when ListBucket is allowed", () => {
    const e = run({ identityPolicy: pol(allow("s3:GetObject", `${BUCKET}/*`), allow("s3:ListBucket", BUCKET)), bucketPolicy: pol() });
    expect(ids(e)).not.toContain("missing-listbucket");
  });
});

describe("KMS", () => {
  const idp = pol(allow("s3:GetObject", `${BUCKET}/*`));
  const keyRoot = pol({ Effect: "Allow", Principal: { AWS: `arn:aws:iam::${ME}:root` }, Action: "kms:*", Resource: "*" });

  it("flags a missing kms:Decrypt", () => {
    const e = run({ identityPolicy: idp, bucketPolicy: pol(), sseKms: true, kmsKeyPolicy: pol() });
    expect(e.verdict).toBe("denied");
    expect(e.findings.find((f) => f.id === "kms-missing")!.title).toContain("kms:Decrypt");
  });

  it("root key policy needs the identity policy to allow kms:Decrypt", () => {
    expect(run({ identityPolicy: idp, bucketPolicy: pol(), sseKms: true, kmsKeyPolicy: keyRoot }).verdict).toBe("denied");
    const withKms = pol(allow("s3:GetObject", `${BUCKET}/*`), allow("kms:Decrypt", "*"));
    expect(run({ identityPolicy: withKms, bucketPolicy: pol(), sseKms: true, kmsKeyPolicy: keyRoot }).verdict).toBe("allowed");
  });

  it("key policy naming the role directly is enough in the same account", () => {
    const key = pol({ Effect: "Allow", Principal: { AWS: `arn:aws:iam::${ME}:role/App` }, Action: "kms:Decrypt", Resource: "*" });
    expect(run({ identityPolicy: idp, bucketPolicy: pol(), sseKms: true, kmsKeyPolicy: key }).verdict).toBe("allowed");
  });

  it("uploads need kms:GenerateDataKey", () => {
    const key = pol({ Effect: "Allow", Principal: { AWS: `arn:aws:iam::${ME}:role/App` }, Action: "kms:Decrypt", Resource: "*" });
    const e = run({ action: "s3:PutObject", identityPolicy: pol(allow("s3:PutObject", `${BUCKET}/*`)), bucketPolicy: pol(), sseKms: true, kmsKeyPolicy: key });
    expect(e.findings.find((f) => f.id === "kms-missing")!.title).toContain("kms:GenerateDataKey");
  });

  it("key policy not provided: S3 allows but verdict is unknown", () => {
    const e = run({ identityPolicy: idp, bucketPolicy: pol(), sseKms: true });
    expect(e.verdict).toBe("unknown");
    expect(ids(e)).toContain("kms-unknown");
  });

  it("AWS managed key from another account", () => {
    const caller = `arn:aws:iam::${OTHER}:role/Partner`;
    const e = run({
      principalArn: caller,
      identityPolicy: pol(allow("s3:GetObject", "*")),
      bucketPolicy: pol(allow("s3:GetObject", `${BUCKET}/*`, { Principal: { AWS: caller } })),
      sseKms: { awsManagedKey: true },
    });
    expect(e.verdict).toBe("denied");
    expect(ids(e)).toContain("kms-managed");
  });
});

describe("Block Public Access and anonymous callers", () => {
  const publicBp = pol(allow("s3:GetObject", `${BUCKET}/*`, { Principal: "*" }));

  it("anonymous is allowed by a public bucket policy", () => {
    expect(run({ isPublicPrincipal: true, bucketPolicy: publicBp }).verdict).toBe("allowed");
  });

  it("RestrictPublicBuckets blocks anonymous callers of a public policy", () => {
    const e = run({ isPublicPrincipal: true, bucketPolicy: publicBp, blockPublicAccess: true });
    expect(e.verdict).toBe("denied");
    expect(e.summary).toMatch(/RestrictPublicBuckets/);
  });

  it("RestrictPublicBuckets does not block the bucket owner's account", () => {
    const e = run({ identityPolicy: pol(allow("s3:GetObject", "*")), bucketPolicy: publicBp, blockPublicAccess: { restrictPublicBuckets: true } });
    expect(e.verdict).toBe("allowed");
  });

  it("anonymous with no allowing statement is denied", () => {
    expect(run({ isPublicPrincipal: true, bucketPolicy: pol() }).verdict).toBe("denied");
  });
});

describe("conditions are never guessed", () => {
  it("a conditional allow is unknown", () => {
    const e = run({
      identityPolicy: pol(allow("s3:GetObject", `${BUCKET}/*`, { Condition: { IpAddress: { "aws:SourceIp": "10.0.0.0/8" } } })),
      bucketPolicy: pol(),
    });
    expect(e.verdict).toBe("unknown");
  });

  it("a policy variable in Resource is unknown", () => {
    const e = run({ identityPolicy: pol(allow("s3:GetObject", "arn:aws:s3:::my-bucket/${aws:username}/*")), bucketPolicy: pol() });
    expect(e.verdict).toBe("unknown");
  });
});
