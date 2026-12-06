// Builds the trust policy, Terraform, AWS CLI commands and workflow snippet.
// Rules come from docs/oidc-facts.md ("AWS trust policy").

import { hasWildcard } from "./validate.ts";
import type { SubjectRow } from "./subjects.ts";

export const PROVIDER_HOST = "token.actions.githubusercontent.com";
export const PROVIDER_URL = `https://${PROVIDER_HOST}`;
export const AUD_KEY = `${PROVIDER_HOST}:aud`;
export const SUB_KEY = `${PROVIDER_HOST}:sub`;
export const DEFAULT_AUD = "sts.amazonaws.com";
export const ACTION = "sts:AssumeRoleWithWebIdentity";
export const CONFIGURE_ACTION = "aws-actions/configure-aws-credentials@v4";

export const providerArn = (accountId: string): string =>
  `arn:aws:iam::${accountId}:oidc-provider/${PROVIDER_HOST}`;

export const roleArn = (accountId: string, roleName: string): string =>
  `arn:aws:iam::${accountId}:role/${roleName}`;

export interface TrustStatement {
  Effect: "Allow";
  Principal: { Federated: string };
  Action: string;
  Condition: Record<string, Record<string, string | string[]>>;
}

export interface TrustPolicy {
  Version: "2012-10-17";
  Statement: TrustStatement[];
}

/** StringLike when any subject has `*` or `?`, StringEquals otherwise. */
export const subjectOperator = (subs: string[]): "StringEquals" | "StringLike" =>
  subs.some(hasWildcard) ? "StringLike" : "StringEquals";

const oneOrMany = (values: string[]): string | string[] => (values.length === 1 ? values[0]! : values);

function conditionBlock(subs: string[]): TrustStatement["Condition"] {
  const op = subjectOperator(subs);
  // Every subject goes under one operator. Splitting exact values into
  // StringEquals and patterns into StringLike would AND them together.
  if (op === "StringEquals") {
    return { StringEquals: { [AUD_KEY]: DEFAULT_AUD, [SUB_KEY]: oneOrMany(subs) } };
  }
  return {
    StringEquals: { [AUD_KEY]: DEFAULT_AUD },
    StringLike: { [SUB_KEY]: oneOrMany(subs) },
  };
}

export function buildTrustPolicy(accountId: string, subs: string[]): TrustPolicy {
  return {
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Principal: { Federated: providerArn(accountId) },
        Action: ACTION,
        Condition: conditionBlock(subs),
      },
    ],
  };
}

export const policyJson = (policy: TrustPolicy): string => JSON.stringify(policy, null, 2);

// ---------------------------------------------------------------------------
// Terraform

class Raw {
  constructor(readonly expr: string) {}
}

type HclValue = string | Raw | HclValue[] | { [key: string]: HclValue };

function hclString(s: string): string {
  return `"${s
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\$\{/g, () => "$${")
    .replace(/%\{/g, () => "%%{")}"`;
}

const hclKey = (k: string): string => (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(k) ? k : hclString(k));

function hcl(value: HclValue, indent: string): string {
  if (value instanceof Raw) return value.expr;
  if (typeof value === "string") return hclString(value);
  const inner = indent + "  ";
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const single = value.every((v) => typeof v === "string") && value.length === 1;
    if (single) return `[${hcl(value[0]!, indent)}]`;
    return `[\n${value.map((v) => inner + hcl(v, inner)).join(",\n")},\n${indent}]`;
  }
  const entries = Object.entries(value).map(([k, v]) => [hclKey(k), hcl(v, inner)] as const);
  if (entries.length === 0) return "{}";
  // terraform fmt aligns `=` across consecutive single-line attributes.
  const lines: string[] = [];
  let group: (readonly [string, string])[] = [];
  const flush = () => {
    const width = Math.max(...group.map(([k]) => k.length));
    for (const [k, v] of group) lines.push(`${inner}${k.padEnd(width)} = ${v}`);
    group = [];
  };
  for (const entry of entries) {
    if (entry[1].includes("\n")) {
      if (group.length) flush();
      lines.push(`${inner}${entry[0]} = ${entry[1]}`);
    } else group.push(entry);
  }
  if (group.length) flush();
  return `{\n${lines.join("\n")}\n${indent}}`;
}

export interface TerraformOptions {
  roleName: string;
  subs: string[];
  providerExists: boolean;
}

export function buildTerraform({ roleName, subs, providerExists }: TerraformOptions): string {
  const ref = providerExists
    ? "data.aws_iam_openid_connect_provider.github.arn"
    : "aws_iam_openid_connect_provider.github.arn";
  const op = subjectOperator(subs);
  const condition: Record<string, HclValue> =
    op === "StringEquals"
      ? { StringEquals: { [AUD_KEY]: DEFAULT_AUD, [SUB_KEY]: subs } }
      : { StringEquals: { [AUD_KEY]: DEFAULT_AUD }, StringLike: { [SUB_KEY]: subs } };
  const doc: HclValue = {
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Principal: { Federated: new Raw(ref) },
        Action: ACTION,
        Condition: condition,
      },
    ],
  };

  const provider = providerExists
    ? `# The account already has the GitHub OIDC provider, so look it up.
data "aws_iam_openid_connect_provider" "github" {
  url = "${PROVIDER_URL}"
}`
    : `# One per AWS account. Skip this and use a data lookup if it already exists.
resource "aws_iam_openid_connect_provider" "github" {
  url            = "${PROVIDER_URL}"
  client_id_list = ["${DEFAULT_AUD}"]
}`;

  const resourceName = roleName.replace(/[^A-Za-z0-9_]/g, "_").replace(/^(\d)/, "_$1") || "github_actions";
  return `${provider}

resource "aws_iam_role" "${resourceName}" {
  name = ${hclString(roleName)}

  assume_role_policy = jsonencode(${hcl(doc, "  ")})
}

# Attach the permissions the workflow needs, for example:
# resource "aws_iam_role_policy_attachment" "${resourceName}" {
#   role       = aws_iam_role.${resourceName}.name
#   policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
# }
`;
}

// ---------------------------------------------------------------------------
// AWS CLI

export interface CliOptions {
  accountId: string;
  roleName: string;
  subs: string[];
  providerExists: boolean;
}

export function buildCli({ accountId, roleName, subs, providerExists }: CliOptions): string {
  const policy = policyJson(buildTrustPolicy(accountId, subs));
  const providerStep = providerExists
    ? `# 1. The account already has the GitHub OIDC provider. Check it with:
aws iam get-open-id-connect-provider \\
  --open-id-connect-provider-arn ${providerArn(accountId)}`
    : `# 1. Create the GitHub OIDC provider (once per account)
aws iam create-open-id-connect-provider \\
  --url ${PROVIDER_URL} \\
  --client-id-list ${DEFAULT_AUD}`;
  return `${providerStep}

# 2. Save the trust policy
cat > trust-policy.json <<'EOF'
${policy}
EOF

# 3. Create the role
aws iam create-role \\
  --role-name ${roleName} \\
  --assume-role-policy-document file://trust-policy.json

# Or replace the trust policy on a role that already exists
aws iam update-assume-role-policy \\
  --role-name ${roleName} \\
  --policy-document file://trust-policy.json
`;
}

// ---------------------------------------------------------------------------
// GitHub Actions workflow

export interface WorkflowOptions {
  accountId: string;
  roleName: string;
  region: string;
  rows: SubjectRow[];
}

const yamlItem = (s: string): string => (/^[A-Za-z0-9._\/-]+$/.test(s) ? s : JSON.stringify(s));

export function buildWorkflow({ accountId, roleName, region, rows }: WorkflowOptions): string {
  const branches = rows.flatMap((r) => (r.kind === "branch" ? [r.name] : []));
  const tags = rows.flatMap((r) => (r.kind === "tag" ? [r.name] : []));
  const prs = rows.some((r) => r.kind === "pull_request");
  const env = rows.find((r): r is { kind: "environment"; name: string } => r.kind === "environment");

  const on: string[] = [];
  if (branches.length || tags.length) {
    on.push("  push:");
    if (branches.length) on.push(`    branches: [${branches.map(yamlItem).join(", ")}]`);
    if (tags.length) on.push(`    tags: [${tags.map(yamlItem).join(", ")}]`);
  }
  if (prs) on.push("  pull_request:");
  if (on.length === 0) on.push("  workflow_dispatch:");

  const envLines = env
    ? [
        `    # This job uses an environment, so GitHub sends the environment form of sub`,
        `    # (...:environment:${env.name}), not the branch form.`,
        `    environment: ${yamlItem(env.name)}`,
      ]
    : [
        `    # Adding "environment:" to this job changes the sub claim to`,
        `    # repo:OWNER/REPO:environment:NAME, so the trust policy must list that form too.`,
      ];

  return `name: Deploy

on:
${on.join("\n")}

permissions:
  id-token: write   # lets the job request the OIDC token
  contents: read

jobs:
  deploy:
    runs-on: ubuntu-latest
${envLines.join("\n")}
    steps:
      - uses: actions/checkout@v4
      - uses: ${CONFIGURE_ACTION}
        with:
          role-to-assume: ${roleArn(accountId, roleName)}
          aws-region: ${region}
      - run: aws sts get-caller-identity
`;
}
