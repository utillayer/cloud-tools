import { describe, expect, it } from "vitest";
import { entryParts, findArn, normalizeCaller } from "./arn.ts";

describe("normalizeCaller: assumed-role to role (E3, C6)", () => {
  it("converts a session ARN to the IAM role ARN by account and role name", () => {
    const c = normalizeCaller("arn:aws:sts::111122223333:assumed-role/my-role/session-1");
    expect(c.ok).toBe(true);
    expect(c.kind).toBe("role-session");
    expect(c.principalArn).toBe("arn:aws:iam::111122223333:role/my-role");
    expect(c.authArn).toBe("arn:aws:iam::111122223333:role/my-role");
    expect(c.sessionName).toBe("session-1");
    expect(c.notes.some((n) => n.inferred && n.facts.includes("E3"))).toBe(true);
  });

  it("reads the Arn out of get-caller-identity JSON", () => {
    const c = normalizeCaller('{"UserId":"AROA:x","Account":"111122223333","Arn":"arn:aws:sts::111122223333:assumed-role/ops/x"}');
    expect(c.principalArn).toBe("arn:aws:iam::111122223333:role/ops");
  });

  it("handles IAM Identity Center role names (C5)", () => {
    const c = normalizeCaller("arn:aws:sts::111122223333:assumed-role/AWSReservedSSO_PlatformDev_1a2b3c4d5e6f7a8b/jane@example.com");
    expect(c.isSso).toBe(true);
    expect(c.roleName).toBe("AWSReservedSSO_PlatformDev_1a2b3c4d5e6f7a8b");
    expect(c.sessionName).toBe("jane@example.com");
    expect(c.principalArn).toBe("arn:aws:iam::111122223333:role/AWSReservedSSO_PlatformDev_1a2b3c4d5e6f7a8b");
    expect(c.notes.some((n) => n.facts.includes("C5"))).toBe(true);
  });

  it("keeps the path of an IAM role for access entries and drops it for aws-auth (E4, C4)", () => {
    const c = normalizeCaller("arn:aws:iam::111122223333:role/my-team/developers/dev-role");
    expect(c.kind).toBe("role");
    expect(c.rolePath).toBe("/my-team/developers/");
    expect(c.principalArn).toBe("arn:aws:iam::111122223333:role/my-team/developers/dev-role");
    expect(c.authArn).toBe("arn:aws:iam::111122223333:role/dev-role");
  });

  it("recognizes an SSO role ARN with its path", () => {
    const c = normalizeCaller("arn:aws:iam::111122223333:role/aws-reserved/sso.amazonaws.com/AWSReservedSSO_Admin_abc");
    expect(c.isSso).toBe(true);
    expect(c.authArn).toBe("arn:aws:iam::111122223333:role/AWSReservedSSO_Admin_abc");
  });

  it("flags a service-linked role (E5)", () => {
    expect(normalizeCaller("arn:aws:iam::111122223333:role/aws-service-role/eks.amazonaws.com/AWSServiceRoleForAmazonEKS").isServiceLinked).toBe(true);
  });

  it("reads an IAM user", () => {
    const c = normalizeCaller("arn:aws:iam::111122223333:user/ops-admin");
    expect(c.kind).toBe("user");
    expect(c.userName).toBe("ops-admin");
    expect(c.principalArn).toBe("arn:aws:iam::111122223333:user/ops-admin");
  });

  it("explains bad input instead of guessing", () => {
    expect(normalizeCaller("").ok).toBe(false);
    expect(normalizeCaller("hello").error).toContain("No ARN found");
    expect(normalizeCaller("arn:aws:iam::111122223333:root").ok).toBe(false);
  });
});

describe("helpers", () => {
  it("findArn skips ARNs of other services when asked", () => {
    expect(findArn("x arn:aws:eks:us-east-1:111122223333:cluster/c y")).toBe("arn:aws:eks:us-east-1:111122223333:cluster/c");
  });
  it("entryParts splits path and name", () => {
    expect(entryParts("arn:aws:iam::111122223333:role/a/b/c")).toEqual({ account: "111122223333", kind: "role", name: "c", path: "/a/b/" });
    expect(entryParts("arn:aws:sts::111122223333:assumed-role/r/s")?.kind).toBe("session");
  });
});
