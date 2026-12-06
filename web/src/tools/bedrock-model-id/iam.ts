// IAM policy (JSON and Terraform) for calling the resolved ID with Converse / InvokeModel.
// Facts: docs/bedrock-facts.md (IAM-1 to IAM-7, ID-4, ID-5).

import { ALL_COMMERCIAL, type Note, type Option, type Resolution } from "./resolve.ts";

export const ACCOUNT_PLACEHOLDER = "ACCOUNT_ID";
const PROFILE_KEY = "bedrock:InferenceProfileArn";
const REGION_KEY = "aws:RequestedRegion";

export type ConditionBlock = Record<string, Record<string, string>>;

export interface PolicyStatement {
  Sid: string;
  Effect: "Allow";
  Action: string[];
  Resource: string[];
  Condition?: ConditionBlock;
}

export interface PolicyDocument {
  Version: "2012-10-17";
  Statement: PolicyStatement[];
}

export interface IamOptions {
  /** 12-digit account that owns the inference profile. Defaults to the ARN's account, else a placeholder. */
  accountId?: string;
  /** Include bedrock:InvokeModelWithResponseStream (ConverseStream). Default true. IAM-1. */
  streaming?: boolean;
  /** Bedrock project ARN, when requests name a project (IAM-7). */
  projectArn?: string;
}

export interface IamResult {
  policy: PolicyDocument | null;
  json: string;
  terraform: string;
  notes: Note[];
}

/** ID-5: GovCloud Regions use the aws-us-gov partition (inferred). */
export const partitionFor = (region: string): string => (region.startsWith("us-gov-") ? "aws-us-gov" : "aws");

export const foundationModelArn = (region: string, modelId: string): string =>
  `arn:${partitionFor(region)}:bedrock:${region}::foundation-model/${modelId}`;

export const inferenceProfileArn = (region: string, account: string, profileId: string): string =>
  `arn:${partitionFor(region)}:bedrock:${region}:${account}:inference-profile/${profileId}`;

/** IAM-3: Region-less, account-less ARN for the global destination evaluation. */
export const globalFoundationModelArn = (modelId: string): string => `arn:aws:bedrock:::foundation-model/${modelId}`;

function statementsFor(res: Resolution, target: Option, account: string, actions: string[]): { st: PolicyStatement[]; notes: Note[] } {
  const r = res.region;
  const notes: Note[] = [];
  const model = res.model;
  switch (target.scope) {
    case "in-region":
      return {
        st: [{ Sid: "InvokeFoundationModel", Effect: "Allow", Action: actions, Resource: [foundationModelArn(r, target.id)] }],
        notes,
      };
    case "geo": {
      // IAM-2: profile ARN in the source Region, model ARN in the source Region and every destination.
      const profileArn = inferenceProfileArn(r, account, target.id);
      const regions = [...new Set([r, ...target.destinations])].sort();
      return {
        st: [
          { Sid: "InvokeGeoInferenceProfile", Effect: "Allow", Action: actions, Resource: [profileArn] },
          {
            Sid: "InvokeModelThroughGeoProfile",
            Effect: "Allow",
            Action: actions,
            Resource: regions.map((x) => foundationModelArn(x, model!.id)),
            Condition: { StringEquals: { [PROFILE_KEY]: profileArn } },
          },
        ],
        notes,
      };
    }
    case "global": {
      // IAM-3: three statements, exactly as AWS documents them.
      const profileArn = inferenceProfileArn(r, account, target.id);
      return {
        st: [
          { Sid: "InvokeGlobalInferenceProfile", Effect: "Allow", Action: actions, Resource: [profileArn], Condition: { StringEquals: { [REGION_KEY]: r } } },
          {
            Sid: "InvokeModelInSourceRegion",
            Effect: "Allow",
            Action: actions,
            Resource: [foundationModelArn(r, model!.id)],
            Condition: { StringEquals: { [REGION_KEY]: r, [PROFILE_KEY]: profileArn } },
          },
          {
            Sid: "InvokeModelGlobalRouting",
            Effect: "Allow",
            Action: actions,
            Resource: [globalFoundationModelArn(model!.id)],
            Condition: { StringEquals: { [REGION_KEY]: "unspecified", [PROFILE_KEY]: profileArn } },
          },
        ],
        notes,
      };
    }
    case "application": {
      // IAM-5 (inferred): application profile ARN plus the model ARNs behind it, no InferenceProfileArn condition.
      const st: PolicyStatement[] = [{ Sid: "InvokeApplicationInferenceProfile", Effect: "Allow", Action: actions, Resource: [target.id] }];
      const appRegion = res.parsed.region || r;
      if (model && target.destinations.length) {
        const global = target.destinations.includes(ALL_COMMERCIAL);
        const resources = global
          ? [foundationModelArn(appRegion, model.id), globalFoundationModelArn(model.id)]
          : [...new Set([appRegion, ...target.destinations])].sort().map((x) => foundationModelArn(x, model.id));
        st.push({ Sid: "InvokeModelBehindApplicationProfile", Effect: "Allow", Action: actions, Resource: resources });
      } else {
        st.push({
          Sid: "InvokeModelBehindApplicationProfile",
          Effect: "Allow",
          Action: actions,
          Resource: [`arn:${partitionFor(appRegion)}:bedrock:*::foundation-model/*`],
        });
        notes.push({
          level: "warning",
          text: "The model behind this application profile is unknown, so the second statement allows every foundation model. Enter the model or system profile it was created from to narrow it.",
          facts: ["IAM-5", "ID-8"],
        });
      }
      return { st, notes };
    }
    case "provisioned":
    case "custom":
      return { st: [{ Sid: "InvokeProvisionedOrCustomModel", Effect: "Allow", Action: actions, Resource: [target.id] }], notes };
  }
}

const hclString = (s: string): string => JSON.stringify(s);
const hclList = (xs: string[], indent: string): string =>
  xs.length === 1 ? `[${hclString(xs[0]!)}]` : `[\n${xs.map((x) => `${indent}  ${hclString(x)},`).join("\n")}\n${indent}]`;

export function toTerraform(doc: PolicyDocument, name = "bedrock_invoke"): string {
  const blocks = doc.Statement.map((s) => {
    const lines = [
      `  statement {`,
      `    sid       = ${hclString(s.Sid)}`,
      `    effect    = "Allow"`,
      `    actions   = ${hclList(s.Action, "    ")}`,
      `    resources = ${hclList(s.Resource, "    ")}`,
    ];
    for (const [test, kv] of Object.entries(s.Condition ?? {})) {
      for (const [variable, value] of Object.entries(kv)) {
        lines.push(``, `    condition {`, `      test     = ${hclString(test)}`, `      variable = ${hclString(variable)}`, `      values   = [${hclString(value)}]`, `    }`);
      }
    }
    lines.push(`  }`);
    return lines.join("\n");
  });
  return `data "aws_iam_policy_document" "${name}" {\n${blocks.join("\n\n")}\n}\n`;
}

/** Policy for the ID the resolution recommends (callWith). */
export function iamPolicy(res: Resolution, opts: IamOptions = {}): IamResult {
  const target = res.callWith;
  if (!target || (!res.model && (target.scope === "in-region" || target.scope === "geo" || target.scope === "global"))) {
    return { policy: null, json: "", terraform: "", notes: [{ level: "info", text: "No policy: there is no ID to call from this Region.", facts: [] }] };
  }
  const account = opts.accountId?.trim() || res.parsed.account || ACCOUNT_PLACEHOLDER;
  const actions = ["bedrock:InvokeModel", ...(opts.streaming === false ? [] : ["bedrock:InvokeModelWithResponseStream"])];
  const { st, notes } = statementsFor(res, target, account, actions);
  if (opts.projectArn?.trim()) {
    st.push({ Sid: "UseBedrockProject", Effect: "Allow", Action: actions, Resource: [opts.projectArn.trim()] });
  } else {
    notes.push({
      level: "info",
      text: "If your requests name a Bedrock project, also allow its project ARN. AWS now says InvokeModel needs permission on the project too, but its cross-Region examples don't include one.",
      facts: ["IAM-7"],
    });
  }
  if (account === ACCOUNT_PLACEHOLDER && st.some((s) => s.Resource.some((x) => x.includes(ACCOUNT_PLACEHOLDER)))) {
    notes.push({ level: "info", text: "Replace ACCOUNT_ID with your 12-digit account ID.", facts: ["ID-4"] });
  }
  if (target.scope === "geo" || target.scope === "global") {
    notes.push({
      level: "info",
      text:
        target.scope === "geo"
          ? `If an SCP blocks Regions, it must allow ${target.destinations.join(", ")} or exempt this profile with bedrock:InferenceProfileArn.`
          : `If an SCP blocks Regions, it must allow "aws:RequestedRegion": "unspecified" or exempt this profile with bedrock:InferenceProfileArn.`,
      facts: ["IAM-6"],
    });
  }
  const policy: PolicyDocument = { Version: "2012-10-17", Statement: st };
  return { policy, json: JSON.stringify(policy, null, 2), terraform: toTerraform(policy), notes };
}
