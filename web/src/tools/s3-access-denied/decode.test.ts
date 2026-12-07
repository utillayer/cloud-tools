import { describe, expect, it } from "vitest";
import { decodeError } from "./decode.ts";

const ARN = "arn:aws:iam::123456789012:user/MaryMajor";

describe("decodeError: real message formats from the S3 docs", () => {
  it("implicit identity-based denial (plain text)", () => {
    const d = decodeError(`User: ${ARN} is not authorized to perform: s3:GetObject because no identity-based policy allows the s3:GetObject action`);
    expect(d.recognized).toBe(true);
    expect(d.principal).toBe(ARN);
    expect(d.action).toBe("s3:GetObject");
    expect(d.policyKind).toBe("identity-based");
    expect(d.denyKind).toBe("implicit");
    expect(d.steps.length).toBeGreaterThan(1);
    expect(d.steps.flatMap((s) => s.facts)).toContain("R2");
  });

  it("explicit resource-based denial (CLI, with resource, multi-line)", () => {
    const d = decodeError(`An error occurred (AccessDenied) when calling the GetObject operation: 
User: ${ARN} is not authorized to perform: s3:GetObject on resource: "arn:aws:s3:::amzn-s3-demo-bucket1/object-name" with 
an explicit deny in a resource-based policy`);
    expect(d.format).toBe("cli");
    expect(d.resource).toBe("arn:aws:s3:::amzn-s3-demo-bucket1/object-name");
    expect(d.policyKind).toBe("resource-based");
    expect(d.denyKind).toBe("explicit");
    expect(d.policyArn).toBeUndefined();
    expect(d.steps.flatMap((s) => s.facts)).toContain("B2");
  });

  it("explicit SCP denial carries the policy ARN", () => {
    const d = decodeError(`User: arn:aws:iam::777788889999:user/MaryMajor is not authorized to perform: 
s3:GetObject with an explicit deny in a service control policy, with policy ARN: 
arn:aws:organizations::777788889999:policy/o-exampleorgid/service_control_policy/p-examplepolicyid`);
    expect(d.policyKind).toBe("service control");
    expect(d.denyKind).toBe("explicit");
    expect(d.policyArn).toBe("arn:aws:organizations::777788889999:policy/o-exampleorgid/service_control_policy/p-examplepolicyid");
    expect(d.steps[0]!.text).toContain("p-examplepolicyid");
  });

  it("explicit RCP denial in CLI form", () => {
    const d = decodeError(`An error occurred (AccessDenied) when calling the GetObject operation: 
User: arn:aws:iam::777788889999:user/MaryMajor is not authorized to perform: 
s3:GetObject on resource: "arn:aws:s3:::b/k" 
with an explicit deny in a resource control policy, with policy ARN: 
arn:aws:organizations::777788889999:policy/o-x/resource_control_policy/p-y`);
    expect(d.policyKind).toBe("resource control");
    expect(d.policyArn).toContain("resource_control_policy");
  });

  it.each([
    ["no VPC endpoint policy allows the s3:GetObject action", "VPC endpoint", "implicit"],
    ["no permissions boundary allows the s3:GetObject action", "permissions boundary", "implicit"],
    ["no session policy allows the s3:GetObject action", "session", "implicit"],
    ["no service control policy allows the s3:GetObject action", "service control", "implicit"],
    ["no resource-based policy allows the s3:GetObject action", "resource-based", "implicit"],
    ["an explicit deny in a VPC endpoint policy", "VPC endpoint", "explicit"],
    ["an explicit deny in an identity-based policy, with policy ARN: arn:aws:iam::123456789012:policy/ExampleIdentityBasedPolicy", "identity-based", "explicit"],
  ])("recognizes %s", (tail, kind, deny) => {
    const phrase = tail.startsWith("no ") ? `because ${tail}` : `with ${tail}`;
    const d = decodeError(`User: ${ARN} is not authorized to perform: s3:GetObject ${phrase}`);
    expect(d.policyKind).toBe(kind);
    expect(d.denyKind).toBe(deny);
  });

  it("parses the XML error body", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Error><Code>AccessDenied</Code><Message>User: ${ARN} is not authorized to perform: s3:PutObject on resource: &quot;arn:aws:s3:::b/k&quot; because no identity-based policy allows the s3:PutObject action</Message><RequestId>ABC</RequestId></Error>`;
    const d = decodeError(xml);
    expect(d.format).toBe("xml");
    expect(d.action).toBe("s3:PutObject");
    expect(d.resource).toBe("arn:aws:s3:::b/k");
    expect(d.policyKind).toBe("identity-based");
  });

  it("assumed-role principal", () => {
    const d = decodeError('User: arn:aws:sts::123456789012:assumed-role/Deploy/sess is not authorized to perform: s3:ListBucket on resource: "arn:aws:s3:::b" because no identity-based policy allows the s3:ListBucket action');
    expect(d.principal).toBe("arn:aws:sts::123456789012:assumed-role/Deploy/sess");
    expect(d.action).toBe("s3:ListBucket");
  });

  it("Block Public Access, IgnorePublicAcls and RestrictPublicBuckets messages", () => {
    expect(decodeError(`An error occurred (AccessDenied) when calling the CopyObject operation: User: arn:aws:sts::123456789012:user/MaryMajor is not authorized to perform: s3:CopyObject on resource: "arn:aws:s3:::b/k" because public ACLs are prevented by the BlockPublicAcls setting in S3 Block Public Access.`).special).toBe("block-public-acls");
    expect(decodeError(`An error occurred (AccessDenied) when calling the PutBucketPolicy operation: User: arn:aws:sts::123456789012:user/MaryMajor is not authorized to perform: s3:PutBucketPolicy on resource: "arn:aws:s3:::b/k" because public policies are prevented by the BlockPublicPolicy setting in S3 Block Public Access.`).special).toBe("block-public-policy");
  });

  it("SSE-C blocked message", () => {
    const d = decodeError(`An error occurred (AccessDenied) when calling the PutObject operation: User: ${ARN} is not authorized to perform: s3:PutObject on resource: "arn:aws:s3:::b/k" because this bucket has blocked upload requests that specify Server Side Encryption with Customer provided keys (SSE-C). Please specify a different server-side encryption type`);
    expect(d.special).toBe("sse-c-blocked");
  });

  it("old-style generic Access Denied gives the ordered checklist", () => {
    const d = decodeError("An error occurred (AccessDenied) when calling the GetObject operation: Access Denied");
    expect(d.recognized).toBe(false);
    expect(d.checklist).toBe(true);
    expect(d.action).toBe("s3:GetObject");
    expect(d.steps.length).toBeGreaterThanOrEqual(8);
    expect(d.steps[0]!.text).toMatch(/who is really calling/);
    expect(d.steps.at(-1)!.facts).toContain("R4");
    for (const s of d.steps) expect(s.facts.length).toBeGreaterThan(0);
  });

  it("generic XML Access Denied", () => {
    const d = decodeError("<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>");
    expect(d.format).toBe("xml");
    expect(d.checklist).toBe(true);
  });

  it("expired presigned URL is labelled inferred", () => {
    const d = decodeError("<Error><Code>AccessDenied</Code><Message>Request has expired</Message><X-Amz-Expires>300</X-Amz-Expires></Error>");
    expect(d.special).toBe("request-expired");
    expect(d.inferred).toBe(true);
  });

  it("empty and unrelated input", () => {
    expect(decodeError("   ").format).toBe("empty");
    const d = decodeError("something unrelated");
    expect(d.checklist).toBe(true);
    expect(d.meaning).toMatch(/does not look like/);
  });
});

describe("decodeError: permissions boundary phrasing", () => {
  it("explicit deny without the word policy before the ARN", () => {
    const d = decodeError(`User: ${ARN} is not authorized to perform: s3:GetObject with an explicit deny in a permissions boundary, with policy ARN: arn:aws:iam::123456789012:policy/ExamplePermissionsBoundaryPolicy`);
    expect(d.policyKind).toBe("permissions boundary");
    expect(d.denyKind).toBe("explicit");
    expect(d.policyArn).toBe("arn:aws:iam::123456789012:policy/ExamplePermissionsBoundaryPolicy");
  });
});
