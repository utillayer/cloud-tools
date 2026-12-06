import { describe, expect, it } from "vitest";
import { checkPolicy, globMatch, isGitHubProviderArn, parseSub } from "./checker.ts";

const PROVIDER = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com";
const AUD = "token.actions.githubusercontent.com:aud";
const SUB = "token.actions.githubusercontent.com:sub";

const CLASSIC = "repo:utillayer/human-only:ref:refs/heads/main";
const IMMUTABLE = "repo:utillayer@330753206/human-only@1469065836:ref:refs/heads/main";

type Cond = Record<string, Record<string, string | string[]>>;

function stmt(condition: Cond, extra: Record<string, unknown> = {}) {
  return {
    Effect: "Allow",
    Principal: { Federated: PROVIDER },
    Action: "sts:AssumeRoleWithWebIdentity",
    Condition: condition,
    ...extra,
  };
}
const doc = (...statements: unknown[]) => JSON.stringify({ Version: "2012-10-17", Statement: statements });
const subEq = (sub: string | string[]): Cond => ({ StringEquals: { [AUD]: "sts.amazonaws.com", [SUB]: sub } });

const kinds = (r: ReturnType<typeof checkPolicy>) => r.diagnoses.map((d) => d.kind);

describe("helpers", () => {
  it("globMatch handles * and ? case-sensitively", () => {
    expect(globMatch("repo:a/*", "repo:a/b:ref:refs/heads/main")).toBe(true);
    expect(globMatch("v?", "v1")).toBe(true);
    expect(globMatch("v?", "v10")).toBe(false);
    expect(globMatch("repo:A/*", "repo:a/b")).toBe(false);
    expect(globMatch("a.b", "aXb")).toBe(false);
    expect(globMatch("sts:*", "STS:AssumeRoleWithWebIdentity", true)).toBe(true);
  });
  it("recognises the GitHub provider ARN in any account and partition", () => {
    expect(isGitHubProviderArn(PROVIDER)).toBe(true);
    expect(isGitHubProviderArn("arn:aws-us-gov:iam::123456789012:oidc-provider/token.actions.githubusercontent.com")).toBe(true);
    expect(isGitHubProviderArn("arn:aws:iam::123456789012:oidc-provider/https://token.actions.githubusercontent.com")).toBe(false);
    expect(isGitHubProviderArn("arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com/")).toBe(false);
  });
  it("parseSub reads both formats", () => {
    expect(parseSub(IMMUTABLE)).toEqual({
      owner: "utillayer",
      ownerId: "330753206",
      repo: "human-only",
      repoId: "1469065836",
      context: "ref:refs/heads/main",
      format: "immutable",
    });
    expect(parseSub(CLASSIC)?.format).toBe("classic");
    expect(parseSub("repo:my-org/*")?.context).toBe("*");
    expect(parseSub("not a sub")).toBeNull();
  });
});

describe("production example", () => {
  it("refuses the immutable token against a classic-only policy and says what to add", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq(CLASSIC))), sub: IMMUTABLE });
    expect(r.ok).toBe(true);
    expect(r.verdict).toBe("refused");
    const d = r.diagnoses.find((x) => x.kind === "format-mismatch");
    expect(d).toBeDefined();
    expect(d!.title).toMatch(/immutable/);
    expect(d!.fixes[0]!.code).toBe(IMMUTABLE);
    expect(d!.fixes[1]!.code).toContain(CLASSIC);
    expect(d!.fixes[1]!.code).toContain(IMMUTABLE);
  });

  it("explains the failing condition", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq(CLASSIC))), sub: IMMUTABLE });
    const st = r.statements[0]!;
    expect(st.principal.result).toBe("yes");
    expect(st.action.result).toBe("yes");
    expect(st.applies).toBe("no");
    const aud = st.conditions.find((c) => c.key === AUD)!;
    const sub = st.conditions.find((c) => c.key === SUB)!;
    expect(aud.result).toBe("yes");
    expect(sub.result).toBe("no");
    expect(sub.actual).toBe(IMMUTABLE);
  });

  it("allows when the policy lists both forms", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq([CLASSIC, IMMUTABLE]))), sub: IMMUTABLE });
    expect(r.verdict).toBe("allowed");
    expect(r.diagnoses.filter((d) => d.severity === "error")).toEqual([]);
    expect(r.statements[0]!.conditions.find((c) => c.key === SUB)!.matchedValue).toBe(IMMUTABLE);
  });

  it("still allows a classic token with both forms listed", () => {
    expect(checkPolicy({ policy: doc(stmt(subEq([CLASSIC, IMMUTABLE]))), sub: CLASSIC }).verdict).toBe("allowed");
  });

  it("refuses a classic token against an immutable-only policy, the reverse case", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq(IMMUTABLE))), sub: CLASSIC });
    expect(r.verdict).toBe("refused");
    const d = r.diagnoses.find((x) => x.kind === "format-mismatch")!;
    expect(d.title).toMatch(/classic subject/);
    expect(d.fixes[0]!.code).toBe(CLASSIC);
  });

  it("converts a classic StringLike pattern into the immutable pattern", () => {
    const r = checkPolicy({
      policy: doc(stmt({ StringEquals: { [AUD]: "sts.amazonaws.com" }, StringLike: { [SUB]: "repo:utillayer/human-only:*" } })),
      sub: IMMUTABLE,
    });
    expect(r.verdict).toBe("refused");
    const d = r.diagnoses.find((x) => x.kind === "format-mismatch")!;
    expect(d.fixes[0]!.code).toBe("repo:utillayer@330753206/human-only@1469065836:*");
  });

  it("converts an org-wide classic pattern by pinning the owner ID", () => {
    const r = checkPolicy({
      policy: doc(stmt({ StringLike: { [SUB]: "repo:utillayer/*" } })),
      sub: IMMUTABLE,
    });
    expect(r.verdict).toBe("refused");
    expect(r.diagnoses.find((x) => x.kind === "format-mismatch")!.fixes[0]!.code).toBe("repo:utillayer@330753206/*");
  });
});

describe("environment vs ref", () => {
  const ENV = "repo:utillayer/human-only:environment:production";

  it("refuses an environment job against a branch-only policy and explains environment:", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq(CLASSIC))), sub: ENV });
    expect(r.verdict).toBe("refused");
    const d = r.diagnoses.find((x) => x.kind === "environment-mismatch")!;
    expect(d.title).toMatch(/environment/);
    expect(d.detail).toMatch(/environment:/);
    expect(d.fixes).toHaveLength(2);
    expect(d.fixes[0]!.code).toBe(ENV);
    expect(d.fixes[1]!.code).toContain("environment: production");
  });

  it("handles an immutable environment token against a classic branch policy", () => {
    const sub = "repo:utillayer@330753206/human-only@1469065836:environment:production";
    const r = checkPolicy({ policy: doc(stmt(subEq(CLASSIC))), sub });
    expect(r.verdict).toBe("refused");
    expect(kinds(r)).toContain("environment-mismatch");
    expect(r.diagnoses.find((x) => x.kind === "environment-mismatch")!.fixes[0]!.code).toBe(sub);
  });

  it("explains the reverse: policy wants an environment, job has none", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq(ENV))), sub: CLASSIC });
    expect(r.verdict).toBe("refused");
    const d = r.diagnoses.find((x) => x.kind === "environment-mismatch")!;
    expect(d.title).toMatch(/doesn't use one/);
    expect(d.fixes[0]!.code).toContain("environment: production");
    expect(d.fixes[1]!.code).toBe(CLASSIC);
  });
});

describe("StringLike and wildcards", () => {
  it("matches * across the rest of the subject", () => {
    const r = checkPolicy({ policy: doc(stmt({ StringLike: { [SUB]: "repo:utillayer/human-only:*" } })), sub: CLASSIC });
    expect(r.verdict).toBe("allowed");
  });
  it("matches ? as exactly one character", () => {
    const p = doc(stmt({ StringLike: { [SUB]: "repo:utillayer/human-only:ref:refs/tags/v?" } }));
    expect(checkPolicy({ policy: p, sub: "repo:utillayer/human-only:ref:refs/tags/v1" }).verdict).toBe("allowed");
    expect(checkPolicy({ policy: p, sub: "repo:utillayer/human-only:ref:refs/tags/v10" }).verdict).toBe("refused");
  });
  it("is case-sensitive on values", () => {
    const r = checkPolicy({ policy: doc(stmt({ StringLike: { [SUB]: "repo:Utillayer/*" } })), sub: CLASSIC });
    expect(r.verdict).toBe("refused");
  });
  it("lets * in the repository segment match the @ID suffix", () => {
    const r = checkPolicy({ policy: doc(stmt({ StringLike: { [SUB]: "repo:utillayer@330753206/*" } })), sub: IMMUTABLE });
    expect(r.verdict).toBe("allowed");
  });
  it("flags StringEquals with a wildcard and says StringLike would match", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq("repo:utillayer/human-only:*"))), sub: CLASSIC });
    expect(r.verdict).toBe("refused");
    const d = r.diagnoses.find((x) => x.kind === "stringequals-wildcard")!;
    expect(d.severity).toBe("error");
    expect(d.detail).toMatch(/would match/);
    expect(d.fixes[0]!.code).toContain('"StringLike"');
  });
  it("warns about an owner wildcard in an allow", () => {
    const r = checkPolicy({ policy: doc(stmt({ StringLike: { [SUB]: "repo:*" } })), sub: CLASSIC });
    expect(r.verdict).toBe("allowed");
    expect(kinds(r)).toContain("broad-wildcard");
  });
});

describe("Deny precedence", () => {
  it("an explicit deny wins over a matching allow", () => {
    const deny = {
      Effect: "Deny",
      Principal: { Federated: PROVIDER },
      Action: "sts:AssumeRoleWithWebIdentity",
      Condition: { StringLike: { [SUB]: "repo:utillayer/*:pull_request" } },
    };
    const allow = stmt({ StringLike: { [SUB]: "repo:utillayer/*" } });
    const pr = checkPolicy({ policy: doc(allow, deny), sub: "repo:utillayer/human-only:pull_request" });
    expect(pr.verdict).toBe("refused");
    expect(kinds(pr)).toContain("deny");
    expect(pr.statements[1]!.applies).toBe("yes");
    const main = checkPolicy({ policy: doc(allow, deny), sub: CLASSIC });
    expect(main.verdict).toBe("allowed");
  });
  it("a deny with StringNotEquals blocks everything else", () => {
    const deny = {
      Effect: "Deny",
      Principal: "*",
      Action: "*",
      Condition: { StringNotEquals: { [SUB]: CLASSIC } },
    };
    const allow = stmt({ StringLike: { [SUB]: "repo:utillayer/*" } });
    expect(checkPolicy({ policy: doc(allow, deny), sub: CLASSIC }).verdict).toBe("allowed");
    expect(checkPolicy({ policy: doc(allow, deny), sub: "repo:utillayer/other:ref:refs/heads/main" }).verdict).toBe("refused");
  });
});

describe("operators and keys", () => {
  it("accepts ForAnyValue: and ForAllValues: prefixes", () => {
    expect(checkPolicy({ policy: doc(stmt({ "ForAnyValue:StringEquals": { [SUB]: CLASSIC } })), sub: CLASSIC }).verdict).toBe("allowed");
    expect(checkPolicy({ policy: doc(stmt({ "ForAllValues:StringLike": { [SUB]: "repo:utillayer/*" } })), sub: CLASSIC }).verdict).toBe("allowed");
    expect(checkPolicy({ policy: doc(stmt({ "ForAnyValue:StringEquals": { [SUB]: "x" } })), sub: CLASSIC }).verdict).toBe("refused");
  });
  it("StringNotLike matches when nothing is excluded", () => {
    const p = doc(stmt({ StringLike: { [SUB]: "repo:utillayer/*" }, StringNotLike: { [SUB]: "*:pull_request" } }));
    expect(checkPolicy({ policy: p, sub: CLASSIC }).verdict).toBe("allowed");
    expect(checkPolicy({ policy: p, sub: "repo:utillayer/human-only:pull_request" }).verdict).toBe("refused");
  });
  it("condition key names are case-insensitive", () => {
    const p = doc(stmt({ StringEquals: { "Token.Actions.GitHubUserContent.com:SUB": CLASSIC, "TOKEN.actions.githubusercontent.com:Aud": "sts.amazonaws.com" } }));
    expect(checkPolicy({ policy: p, sub: CLASSIC }).verdict).toBe("allowed");
  });
  it("a value list matches if any value matches", () => {
    const p = doc(stmt(subEq(["repo:x/y:ref:refs/heads/main", CLASSIC])));
    expect(checkPolicy({ policy: p, sub: CLASSIC }).verdict).toBe("allowed");
  });
  it("every condition must match", () => {
    const p = doc(stmt({ StringEquals: { [SUB]: CLASSIC }, StringLike: { [SUB]: "*:environment:*" } }));
    expect(checkPolicy({ policy: p, sub: CLASSIC }).verdict).toBe("refused");
  });
  it("flags a case-only difference in the value", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq("repo:Utillayer/Human-Only:ref:refs/heads/main"))), sub: CLASSIC });
    expect(r.verdict).toBe("refused");
    expect(kinds(r)).toContain("case-mismatch");
  });
  it("returns unknown for keys and operators it can't evaluate", () => {
    const r = checkPolicy({ policy: doc(stmt({ StringEquals: { [SUB]: CLASSIC }, Bool: { "aws:SecureTransport": "true" } })), sub: CLASSIC });
    expect(r.verdict).toBe("unknown");
    expect(r.statements[0]!.conditions.find((c) => c.operator === "Bool")!.result).toBe("unknown");
    const r2 = checkPolicy({ policy: doc(stmt({ StringEquals: { [SUB]: CLASSIC, "token.actions.githubusercontent.com:actor": "me" } })), sub: CLASSIC });
    expect(r2.verdict).toBe("unknown");
  });
  it("accepts IfExists operators", () => {
    expect(checkPolicy({ policy: doc(stmt({ StringEqualsIfExists: { [SUB]: CLASSIC } })), sub: CLASSIC }).verdict).toBe("allowed");
  });
});

describe("audience, provider and action", () => {
  it("diagnoses an audience mismatch", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq(CLASSIC))), sub: CLASSIC, aud: "api://AzureADTokenExchange" });
    expect(r.verdict).toBe("refused");
    const d = r.diagnoses.find((x) => x.kind === "aud-mismatch")!;
    expect(d.severity).toBe("error");
    expect(d.fixes[0]!.code).toContain("api://AzureADTokenExchange");
  });
  it("defaults aud to sts.amazonaws.com", () => {
    expect(checkPolicy({ policy: doc(stmt(subEq(CLASSIC))), sub: CLASSIC, aud: "" }).verdict).toBe("allowed");
  });
  it("diagnoses a provider ARN with https://", () => {
    const bad = stmt(subEq(CLASSIC), { Principal: { Federated: "arn:aws:iam::123456789012:oidc-provider/https://token.actions.githubusercontent.com" } });
    const r = checkPolicy({ policy: doc(bad), sub: CLASSIC });
    expect(r.verdict).toBe("refused");
    const d = r.diagnoses.find((x) => x.kind === "wrong-provider")!;
    expect(d.fixes[0]!.code).toContain(PROVIDER);
  });
  it("diagnoses an AWS principal instead of Federated", () => {
    const bad = stmt(subEq(CLASSIC), { Principal: { AWS: "arn:aws:iam::123456789012:root" } });
    const r = checkPolicy({ policy: doc(bad), sub: CLASSIC });
    expect(r.verdict).toBe("refused");
    expect(kinds(r)).toContain("wrong-provider");
  });
  it("accepts any account's GitHub provider and a Federated list", () => {
    const other = stmt(subEq(CLASSIC), { Principal: { Federated: ["cognito-identity.amazonaws.com", "arn:aws:iam::999999999999:oidc-provider/token.actions.githubusercontent.com"] } });
    expect(checkPolicy({ policy: doc(other), sub: CLASSIC }).verdict).toBe("allowed");
  });
  it("diagnoses sts:AssumeRole instead of the web identity action", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq(CLASSIC), { Action: "sts:AssumeRole" })), sub: CLASSIC });
    expect(r.verdict).toBe("refused");
    expect(kinds(r)).toContain("missing-action");
  });
  it("accepts sts:*, * and action lists", () => {
    for (const Action of ["sts:*", "*", ["sts:TagSession", "sts:AssumeRoleWithWebIdentity"], "STS:assumerolewithwebidentity"]) {
      expect(checkPolicy({ policy: doc(stmt(subEq(CLASSIC), { Action })), sub: CLASSIC }).verdict).toBe("allowed");
    }
  });
  it("warns when no condition checks sub", () => {
    const r = checkPolicy({ policy: doc(stmt({ StringEquals: { [AUD]: "sts.amazonaws.com" } })), sub: CLASSIC });
    expect(r.verdict).toBe("allowed");
    expect(kinds(r)).toContain("no-sub-condition");
  });
});

describe("other mismatches", () => {
  it("names a different repository", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq("repo:someone/else:ref:refs/heads/main"))), sub: CLASSIC });
    expect(r.verdict).toBe("refused");
    const d = r.diagnoses.find((x) => x.kind === "different-repo")!;
    expect(d.fixes[0]!.code).toBe(CLASSIC);
  });
  it("names a missing branch in the same repository", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq("repo:utillayer/human-only:ref:refs/heads/dev"))), sub: CLASSIC });
    expect(kinds(r)).toContain("sub-not-listed");
  });
  it("spots changed numeric IDs", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq("repo:utillayer@330753206/human-only@1111:ref:refs/heads/main"))), sub: IMMUTABLE });
    expect(kinds(r)).toContain("id-mismatch");
  });
  it("warns about a sub that isn't GitHub's shape", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq(CLASSIC))), sub: "main" });
    expect(kinds(r)).toContain("unsupported");
  });
});

describe("input shapes", () => {
  it("reports invalid JSON", () => {
    const r = checkPolicy({ policy: "{ not json", sub: CLASSIC });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/valid JSON/);
  });
  it("requires a policy and a sub", () => {
    expect(checkPolicy({ policy: "", sub: CLASSIC }).ok).toBe(false);
    expect(checkPolicy({ policy: doc(stmt(subEq(CLASSIC))), sub: " " }).ok).toBe(false);
  });
  it("reports a policy without statements", () => {
    expect(checkPolicy({ policy: '{"Version":"2012-10-17"}', sub: CLASSIC }).error).toMatch(/no Statement/);
    expect(checkPolicy({ policy: '{"Statement":[]}', sub: CLASSIC }).error).toMatch(/empty/);
  });
  it("accepts Statement as a single object", () => {
    const p = JSON.stringify({ Version: "2012-10-17", Statement: stmt(subEq(CLASSIC)) });
    expect(checkPolicy({ policy: p, sub: CLASSIC }).verdict).toBe("allowed");
  });
  it("accepts a single statement pasted on its own", () => {
    expect(checkPolicy({ policy: JSON.stringify(stmt(subEq(CLASSIC))), sub: CLASSIC }).verdict).toBe("allowed");
  });
  it("accepts aws iam get-role output", () => {
    const p = JSON.stringify({ Role: { RoleName: "x", AssumeRolePolicyDocument: { Version: "2012-10-17", Statement: [stmt(subEq(CLASSIC))] } } });
    expect(checkPolicy({ policy: p, sub: CLASSIC }).verdict).toBe("allowed");
  });
  it("accepts a URL-encoded AssumeRolePolicyDocument string", () => {
    const inner = encodeURIComponent(doc(stmt(subEq(CLASSIC))));
    expect(checkPolicy({ policy: JSON.stringify({ AssumeRolePolicyDocument: inner }), sub: CLASSIC }).verdict).toBe("allowed");
  });
  it("accepts single condition values as string or array", () => {
    expect(checkPolicy({ policy: doc(stmt({ StringEquals: { [SUB]: [CLASSIC] } })), sub: CLASSIC }).verdict).toBe("allowed");
    expect(checkPolicy({ policy: doc(stmt({ StringEquals: { [SUB]: CLASSIC } })), sub: CLASSIC }).verdict).toBe("allowed");
  });
  it("skips statements with an invalid Effect", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq(CLASSIC), { Effect: "allow" })), sub: CLASSIC });
    expect(r.verdict).toBe("refused");
    expect(r.statements[0]!.effect).toBe("invalid");
  });
  it("keeps the Sid in results", () => {
    const r = checkPolicy({ policy: doc(stmt(subEq(CLASSIC), { Sid: "GitHubDeploy" })), sub: CLASSIC });
    expect(r.statements[0]!.sid).toBe("GitHubDeploy");
  });
});
