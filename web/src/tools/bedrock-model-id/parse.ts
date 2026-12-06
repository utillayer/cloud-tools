// Recognises what the user pasted: a model ID, an inference profile ID, a Bedrock ARN,
// or an error message containing one. Facts: docs/bedrock-facts.md (ID-1 to ID-8).

export type InputKind =
  | "foundation-model-id"
  | "foundation-model-arn"
  | "inference-profile-id"
  | "inference-profile-arn"
  | "application-inference-profile-arn"
  | "provisioned-model-arn"
  | "custom-model-deployment-arn"
  | "imported-model-arn"
  | "empty"
  | "unknown";

export interface Parsed {
  /** Trimmed input as given. */
  input: string;
  kind: InputKind;
  /** The identifier the tool works with: model ID, profile ID, or ARN resource ID. */
  id?: string;
  /** Foundation model ID, when derivable (ID-2). */
  modelId?: string;
  /** Profile prefix (`us`, `global`, ...) for system-defined profiles. */
  prefix?: string;
  /** True when the prefix is not one of the documented ones (ID-3). */
  unknownPrefix?: boolean;
  /** From an ARN. Empty string for the Region-less global foundation-model ARN (IAM-3). */
  region?: string;
  account?: string;
  partition?: string;
  /** Full ARN when the input was (or contained) one. */
  arn?: string;
  /** True when the identifier was pulled out of a longer text such as an error message. */
  fromText?: boolean;
  /** True when the input had upper-case letters and was lower-cased. IDs are lower case (ID-1). */
  lowercased?: boolean;
}

/** Documented prefixes seen on the model cards on 2026-12-06 (ID-3). Longest first. */
export const KNOWN_PREFIXES = ["us-gov", "global", "apac", "us", "eu", "jp", "au", "ca", "in"] as const;

// ID-1: provider.rest, lower-case letters, digits, '-', '.', optional ':N'.
const MODEL_ID_RE = /^[a-z0-9-]{1,63}\.[a-z0-9][a-z0-9.-]*(?::\d+)?$/;
// ID-4 / ID-5: arn:PARTITION:bedrock:REGION:ACCOUNT:TYPE/RESOURCE
const ARN_RE = /^arn:(aws(?:-[a-z-]+)?):bedrock:([a-z0-9-]*):(\d{12})?:([a-z-]+)\/(.+)$/;
const ARN_IN_TEXT_RE = /arn:aws(?:-[a-z-]+)?:bedrock:[a-z0-9-]*:\d{0,12}:[a-z-]+\/[A-Za-z0-9.:_-]+/g;

const isKnownPrefix = (s: string): boolean => (KNOWN_PREFIXES as readonly string[]).includes(s);

/** Splits `us.anthropic.x` into prefix and model ID when the first segment is a documented prefix (ID-2, ID-3). */
export function splitProfileId(id: string): { prefix: string; modelId: string } | undefined {
  for (const p of KNOWN_PREFIXES) {
    if (id.startsWith(p + ".")) {
      const rest = id.slice(p.length + 1);
      if (MODEL_ID_RE.test(rest)) return { prefix: p, modelId: rest };
    }
  }
  return undefined;
}

export const looksLikeModelId = (s: string): boolean => MODEL_ID_RE.test(s);

function parseArn(arn: string): Parsed | undefined {
  const m = ARN_RE.exec(arn);
  if (!m) return undefined;
  const [, partition, region, account, type, resource] = m as unknown as [string, string, string, string | undefined, string, string];
  const base = { input: arn, arn, partition, region, account: account || undefined, id: resource };
  switch (type) {
    case "foundation-model":
      return { ...base, kind: "foundation-model-arn", modelId: resource };
    case "inference-profile": {
      const split = splitProfileId(resource);
      return split
        ? { ...base, kind: "inference-profile-arn", prefix: split.prefix, modelId: split.modelId }
        : { ...base, kind: "inference-profile-arn" };
    }
    case "application-inference-profile":
      return { ...base, kind: "application-inference-profile-arn" };
    case "provisioned-model":
      return { ...base, kind: "provisioned-model-arn" };
    case "custom-model-deployment":
      return { ...base, kind: "custom-model-deployment-arn" };
    case "imported-model":
      return { ...base, kind: "imported-model-arn" };
    default:
      return { ...base, kind: "unknown" };
  }
}

function parseBareId(raw: string, input: string): Parsed {
  const lower = raw.toLowerCase();
  const lowercased = lower !== raw;
  const extra = lowercased ? { lowercased } : {};
  if (!MODEL_ID_RE.test(lower)) return { input, kind: "unknown", id: lower, ...extra };
  const split = splitProfileId(lower);
  if (split) return { input, kind: "inference-profile-id", id: lower, prefix: split.prefix, modelId: split.modelId, ...extra };
  // A short first segment followed by a full model ID may be a newer, undocumented prefix (ID-3).
  const dot = lower.indexOf(".");
  const first = lower.slice(0, dot);
  const rest = lower.slice(dot + 1);
  if (/^[a-z]{2}(-[a-z]+)?$/.test(first) && !isKnownPrefix(first) && rest.includes(".") && MODEL_ID_RE.test(rest)) {
    return { input, kind: "inference-profile-id", id: lower, prefix: first, modelId: rest, unknownPrefix: true, ...extra };
  }
  return { input, kind: "foundation-model-id", id: lower, modelId: lower, ...extra };
}

/** Candidate IDs inside free text (an error message): ARNs first, then "model ID X", then any ID-shaped token. */
function extractFromText(text: string): string | undefined {
  const arns = text.match(ARN_IN_TEXT_RE);
  if (arns && arns.length) {
    // Prefer the resource the error is about ("on resource: ARN") over the caller's ARN.
    return arns.find((a) => !/:(user|role|assumed-role)\//.test(a)) ?? arns[0];
  }
  const named = /model (?:ID|identifier)[:\s]+["'`]?([A-Za-z0-9.:-]+?)["'`]?(?:[\s,]|$)/i.exec(text);
  if (named?.[1] && MODEL_ID_RE.test(named[1].toLowerCase())) return named[1];
  const tokens = text.split(/[\s"'`,()\[\]{}<>]+/).map((t) => t.replace(/[.;]+$/, ""));
  return tokens.find((t) => MODEL_ID_RE.test(t) && t.includes(".") && /[a-z]/.test(t) && !/^\d/.test(t) && !/^https?:/.test(t));
}

export function parse(input: string): Parsed {
  const trimmed = input.trim().replace(/^["'`]+|["'`]+$/g, "");
  if (trimmed === "") return { input: "", kind: "empty" };
  if (!/\s/.test(trimmed)) {
    if (trimmed.startsWith("arn:")) return parseArn(trimmed) ?? { input: trimmed, kind: "unknown", id: trimmed };
    return parseBareId(trimmed, trimmed);
  }
  const found = extractFromText(trimmed);
  if (!found) return { input: trimmed, kind: "unknown", fromText: true };
  const p = found.startsWith("arn:") ? (parseArn(found) ?? { input: found, kind: "unknown" as const }) : parseBareId(found, found);
  return { ...p, input: trimmed, fromText: true };
}

export const KIND_LABELS: Record<InputKind, string> = {
  "foundation-model-id": "Foundation model ID",
  "foundation-model-arn": "Foundation model ARN",
  "inference-profile-id": "Cross-Region inference profile ID",
  "inference-profile-arn": "Cross-Region inference profile ARN",
  "application-inference-profile-arn": "Application inference profile ARN",
  "provisioned-model-arn": "Provisioned Throughput ARN",
  "custom-model-deployment-arn": "Custom model deployment ARN",
  "imported-model-arn": "Imported model ARN",
  empty: "Nothing entered",
  unknown: "Not recognised",
};
