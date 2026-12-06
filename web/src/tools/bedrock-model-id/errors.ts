// Plain-language explanations for pasted Bedrock errors. Facts: docs/bedrock-facts.md (ERR-1 to ERR-9).

import { parse, type Parsed } from "./parse.ts";
import { resolve, type Resolution, type ResolveOptions } from "./resolve.ts";

export type ErrorCode =
  | "on-demand-not-supported"
  | "invalid-model-identifier"
  | "no-model-access"
  | "iam-not-authorized"
  | "scp-explicit-deny"
  | "end-of-life"
  | "use-case-form"
  | "marketplace-pending"
  | "throttled-or-capacity"
  | "unrecognised";

export interface ErrorExplanation {
  code: ErrorCode;
  title: string;
  meaning: string;
  fix: string[];
  facts: string[];
  /** ID or ARN found in the message. */
  extracted?: Parsed;
  /** For iam-not-authorized: the action named in the message. */
  action?: string;
  /** Resolution of the extracted ID from `region`, when one was found and a Region given. */
  resolution?: Resolution;
}

interface Rule {
  code: ErrorCode;
  test: RegExp;
  title: string;
  meaning: string;
  fix: string[];
  facts: string[];
}

// Order matters: the SCP rule must come before the generic IAM rule.
const RULES: Rule[] = [
  {
    code: "on-demand-not-supported",
    test: /on-demand throughput is(?:n['’]t| not) supported|inference profile that contains this model/i,
    title: "This model needs an inference profile from your Region",
    meaning: "The bare foundation model ID has no on-demand (In-Region) access in the Region you called.",
    fix: [
      "Call an inference profile ID instead, for example us., eu., apac., jp., au., in. or global. plus the model ID, choosing one whose source Regions include yours.",
      "Give IAM access to the profile ARN and to the model in every destination Region (or the global model ARN for global. profiles).",
    ],
    facts: ["ERR-1", "RT-8", "RT-2", "IAM-2", "IAM-3"],
  },
  {
    code: "invalid-model-identifier",
    test: /provided model identifier is invalid|model identifier is invalid/i,
    title: "Bedrock doesn't recognise that model ID here",
    meaning:
      "The ID is misspelled, not offered in this Region, or a profile that can't be called from this Region. An application inference profile has to be called by its full ARN.",
    fix: ["Check the spelling against the closest matches below.", "Pick an ID that is valid from your Region."],
    facts: ["ERR-2", "RT-2", "ID-6"],
  },
  {
    code: "no-model-access",
    test: /don['’]t have access to the model|do not have access to the model|model access is denied/i,
    title: "Your account doesn't have access to this model yet",
    meaning: "This is model access, not your IAM policy. The Marketplace subscription hasn't finished or failed, the Anthropic use case form is missing, or the model needs extra account-level access.",
    fix: [
      "Make the first call with a role that has aws-marketplace:Subscribe, aws-marketplace:Unsubscribe and aws-marketplace:ViewSubscriptions, and check the account has a valid payment method.",
      "For Anthropic models earlier than Claude Opus 4.7, submit the use case form (console or PutUseCaseForModelAccess).",
      "Wait up to 15 minutes. If it still fails, AWS says to contact AWS Sales for additional access.",
    ],
    facts: ["ERR-3", "IAM-8", "IAM-9"],
  },
  {
    code: "scp-explicit-deny",
    test: /explicit deny in a service control policy/i,
    title: "A service control policy blocks a Region the request needs",
    meaning: "Cross-Region inference needs every destination Region (or \"unspecified\" for global profiles) to be allowed by your SCPs.",
    fix: [
      "Allow the destination Regions in the SCP, or add an exception keyed on bedrock:InferenceProfileArn.",
      "For global. profiles, allow \"aws:RequestedRegion\": \"unspecified\".",
    ],
    facts: ["ERR-5", "IAM-6"],
  },
  {
    code: "iam-not-authorized",
    test: /is not authorized to perform:?\s*bedrock:/i,
    title: "Your IAM policy doesn't allow this resource",
    meaning:
      "The role can't invoke the resource named in the error. With an inference profile, IAM checks the profile, the model in your Region and the model in each destination Region.",
    fix: [
      "If the resource is a foundation-model ARN in another Region, add that Region (use the generated policy).",
      "If it is arn:aws:bedrock:::foundation-model/..., add the global routing statement.",
      "For streaming (ConverseStream), also allow bedrock:InvokeModelWithResponseStream.",
    ],
    facts: ["ERR-4", "IAM-1", "IAM-2", "IAM-3"],
  },
  {
    code: "end-of-life",
    test: /reached the end of its life/i,
    title: "This model has reached end of life",
    meaning: "AWS has retired this model version.",
    fix: ["Move to a newer model from the catalog."],
    facts: ["ERR-6", "RT-12"],
  },
  {
    code: "use-case-form",
    test: /FTUFormNotFilled|use case details have not been submitted/i,
    title: "Anthropic use case form not submitted",
    meaning: "Anthropic models earlier than Claude Opus 4.7 need the first-time use form once per account or organization.",
    fix: ["Submit the form from an Anthropic model in the Bedrock console, or call PutUseCaseForModelAccess."],
    facts: ["ERR-7", "IAM-9"],
  },
  {
    code: "marketplace-pending",
    test: /MPAgreementBeingCreated|subscription for this model is still being processed/i,
    title: "Model subscription still in progress",
    meaning: "The AWS Marketplace subscription started by your first call hasn't finished.",
    fix: ["Retry after 15 minutes."],
    facts: ["ERR-8", "IAM-8"],
  },
  {
    code: "throttled-or-capacity",
    test: /ThrottlingException|ServiceUnavailable|overloaded_error|Too many (requests|tokens)/i,
    title: "Quota or capacity, not the model ID",
    meaning: "The request was throttled or the service was briefly out of capacity.",
    fix: ["Retry with exponential backoff and jitter.", "Cross-Region inference spreads load over more Regions."],
    facts: ["ERR-9"],
  },
];

export function explainError(text: string, region?: string, opts: ResolveOptions = {}): ErrorExplanation {
  const rule = RULES.find((r) => r.test.test(text));
  const extracted = parse(text);
  const hasId = extracted.kind !== "unknown" && extracted.kind !== "empty";
  const out: ErrorExplanation = rule
    ? { code: rule.code, title: rule.title, meaning: rule.meaning, fix: [...rule.fix], facts: rule.facts }
    : {
        code: "unrecognised",
        title: "The tool doesn't recognise this error",
        meaning: "It isn't one of the model ID, access or IAM errors the tool knows.",
        fix: ["Check the AWS troubleshooting guide for Bedrock API error codes."],
        facts: [],
      };
  if (hasId) out.extracted = extracted;
  if (out.code === "iam-not-authorized") {
    out.action = /perform:?\s*(bedrock:[A-Za-z]+)/.exec(text)?.[1];
  }
  // The resource the IAM error names is what to add; resolving it would point at a different ID.
  if (hasId && region && out.code !== "iam-not-authorized" && out.code !== "scp-explicit-deny") {
    const idOrArn = extracted.arn ?? extracted.id!;
    out.resolution = resolve(idOrArn, region, opts);
    const r = out.resolution;
    if (out.code === "on-demand-not-supported" && r.callWith && r.callWith.id !== idOrArn) {
      out.fix.unshift(`From ${region}, call ${r.callWith.id}.`);
    }
    if (out.code === "invalid-model-identifier" && r.suggestions.length) {
      out.fix.unshift(`Did you mean ${r.suggestions.map((s) => s.id).join(", ")}?`);
    } else if (out.code === "invalid-model-identifier" && r.callWith && r.callWith.id !== idOrArn) {
      out.fix.unshift(`From ${region}, call ${r.callWith.id}.`);
    }
  }
  return out;
}
