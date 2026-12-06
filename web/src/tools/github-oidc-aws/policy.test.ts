import { describe, expect, it } from "vitest";
import {
  AUD_KEY,
  SUB_KEY,
  buildCli,
  buildTerraform,
  buildTrustPolicy,
  buildWorkflow,
  policyJson,
  providerArn,
  subjectOperator,
} from "./policy.ts";
import { checkPolicy } from "./checker.ts";

const ACCT = "123456789012";
const classic = "repo:octo-org/octo-repo:ref:refs/heads/main";
const immutable = "repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main";

describe("buildTrustPolicy", () => {
  it("has one Allow statement for the account's GitHub provider", () => {
    const p = buildTrustPolicy(ACCT, [classic]);
    expect(p.Version).toBe("2012-10-17");
    expect(p.Statement).toHaveLength(1);
    const st = p.Statement[0]!;
    expect(st.Effect).toBe("Allow");
    expect(st.Principal.Federated).toBe("arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com");
    expect(st.Action).toBe("sts:AssumeRoleWithWebIdentity");
  });

  it("uses StringEquals for exact subjects, with aud in the same block", () => {
    const st = buildTrustPolicy(ACCT, [classic, immutable]).Statement[0]!;
    expect(Object.keys(st.Condition)).toEqual(["StringEquals"]);
    expect(st.Condition.StringEquals![AUD_KEY]).toBe("sts.amazonaws.com");
    expect(st.Condition.StringEquals![SUB_KEY]).toEqual([classic, immutable]);
  });

  it("uses a plain string for a single subject", () => {
    const st = buildTrustPolicy(ACCT, [classic]).Statement[0]!;
    expect(st.Condition.StringEquals![SUB_KEY]).toBe(classic);
  });

  it("moves every subject to StringLike when any has a wildcard", () => {
    const wild = "repo:octo-org/octo-repo:ref:refs/tags/v*";
    const st = buildTrustPolicy(ACCT, [classic, wild]).Statement[0]!;
    expect(st.Condition.StringEquals).toEqual({ [AUD_KEY]: "sts.amazonaws.com" });
    expect(st.Condition.StringLike![SUB_KEY]).toEqual([classic, wild]);
  });

  it("treats ? as a wildcard too", () => {
    expect(subjectOperator(["repo:a/b:ref:refs/heads/v?"])).toBe("StringLike");
    expect(subjectOperator([classic])).toBe("StringEquals");
  });

  it("produces a policy the checker allows for each subject", () => {
    const subs = [classic, immutable, "repo:octo-org/octo-repo:environment:prod"];
    const json = policyJson(buildTrustPolicy(ACCT, subs));
    for (const sub of subs) expect(checkPolicy({ policy: json, sub }).verdict).toBe("allowed");
    expect(checkPolicy({ policy: json, sub: "repo:octo-org/other:ref:refs/heads/main" }).verdict).toBe("refused");
  });
});

describe("buildTerraform", () => {
  it("creates the provider resource and references it", () => {
    const tf = buildTerraform({ roleName: "deploy", subs: [classic], providerExists: false });
    expect(tf).toContain('resource "aws_iam_openid_connect_provider" "github"');
    expect(tf).toContain('url            = "https://token.actions.githubusercontent.com"');
    expect(tf).toContain('client_id_list = ["sts.amazonaws.com"]');
    expect(tf).toContain("Federated = aws_iam_openid_connect_provider.github.arn");
    expect(tf).not.toContain("data \"aws_iam_openid_connect_provider\"");
  });

  it("uses a data lookup when the provider exists", () => {
    const tf = buildTerraform({ roleName: "deploy", subs: [classic], providerExists: true });
    expect(tf).toContain('data "aws_iam_openid_connect_provider" "github"');
    expect(tf).toContain("Federated = data.aws_iam_openid_connect_provider.github.arn");
    expect(tf).not.toContain('resource "aws_iam_openid_connect_provider"');
  });

  it("wraps the policy in jsonencode with the right operator and values", () => {
    const tf = buildTerraform({ roleName: "github-actions-deploy", subs: [classic, immutable], providerExists: false });
    expect(tf).toContain('resource "aws_iam_role" "github_actions_deploy"');
    expect(tf).toContain('name = "github-actions-deploy"');
    expect(tf).toContain("assume_role_policy = jsonencode({");
    expect(tf).toContain('Action = "sts:AssumeRoleWithWebIdentity"');
    expect(tf).toContain('"token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"');
    expect(tf).toContain(`"${classic}",`);
    expect(tf).toContain(`"${immutable}",`);
    expect(tf).toContain("StringEquals = {");
    expect(tf).not.toContain("StringLike");
  });

  it("uses StringLike for wildcard subjects", () => {
    const tf = buildTerraform({ roleName: "r", subs: ["repo:a/*:ref:refs/heads/main"], providerExists: true });
    expect(tf).toContain("StringLike = {");
    expect(tf).toContain('"token.actions.githubusercontent.com:sub" = ["repo:a/*:ref:refs/heads/main"]');
  });

  it("escapes Terraform template sequences", () => {
    const tf = buildTerraform({ roleName: "r", subs: ["repo:a/b:environment:${x}"], providerExists: true });
    expect(tf).toContain("$${x}");
  });

  it("has balanced braces", () => {
    const tf = buildTerraform({ roleName: "r", subs: [classic, immutable], providerExists: false });
    const body = tf.replace(/#.*$/gm, "");
    expect(body.split("{").length).toBe(body.split("}").length);
    expect(body.split("[").length).toBe(body.split("]").length);
  });
});

describe("buildCli", () => {
  it("creates the provider, writes the policy and creates the role", () => {
    const cli = buildCli({ accountId: ACCT, roleName: "deploy", subs: [classic], providerExists: false });
    expect(cli).toContain("aws iam create-open-id-connect-provider");
    expect(cli).toContain("--client-id-list sts.amazonaws.com");
    expect(cli).toContain("aws iam create-role");
    expect(cli).toContain("--role-name deploy");
    expect(cli).toContain("file://trust-policy.json");
    expect(cli).toContain("aws iam update-assume-role-policy");
    const json = cli.split("<<'EOF'\n")[1]!.split("\nEOF")[0]!;
    expect(JSON.parse(json)).toEqual(buildTrustPolicy(ACCT, [classic]));
  });

  it("skips provider creation when it exists", () => {
    const cli = buildCli({ accountId: ACCT, roleName: "deploy", subs: [classic], providerExists: true });
    expect(cli).not.toContain("create-open-id-connect-provider");
    expect(cli).toContain(providerArn(ACCT));
  });
});

describe("buildWorkflow", () => {
  const base = { accountId: ACCT, roleName: "deploy", region: "ap-south-1" };

  it("has the permissions and the configure-aws-credentials step", () => {
    const wf = buildWorkflow({ ...base, rows: [{ kind: "branch", name: "main" }] });
    expect(wf).toContain("permissions:\n  id-token: write");
    expect(wf).toContain("  contents: read");
    expect(wf).toContain("uses: aws-actions/configure-aws-credentials@v4");
    expect(wf).toContain("role-to-assume: arn:aws:iam::123456789012:role/deploy");
    expect(wf).toContain("aws-region: ap-south-1");
    expect(wf).toContain("branches: [main]");
  });

  it("explains that environment: changes the subject", () => {
    const wf = buildWorkflow({ ...base, rows: [{ kind: "branch", name: "main" }] });
    expect(wf).toMatch(/environment:.*changes the sub claim/s);
    expect(wf).not.toMatch(/^\s+environment: /m);
  });

  it("sets the environment when a row uses one", () => {
    const wf = buildWorkflow({ ...base, rows: [{ kind: "environment", name: "production" }] });
    expect(wf).toMatch(/^    environment: production$/m);
    expect(wf).toContain("workflow_dispatch:");
  });

  it("adds tag and pull request triggers", () => {
    const wf = buildWorkflow({ ...base, rows: [{ kind: "tag", name: "v*" }, { kind: "pull_request" }] });
    expect(wf).toContain('tags: ["v*"]');
    expect(wf).toContain("  pull_request:");
  });
});
