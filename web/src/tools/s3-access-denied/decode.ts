// Part A: decode a pasted S3 AccessDenied message. Pure; facts in docs/s3-access-denied-facts.md.

export type PolicyKind =
  | "identity-based"
  | "resource-based"
  | "service control"
  | "resource control"
  | "permissions boundary"
  | "session"
  | "VPC endpoint";

export type Special = "block-public-acls" | "block-public-policy" | "sse-c-blocked" | "request-expired";

export interface Step {
  text: string;
  facts: string[];
}

export interface Decoded {
  format: "xml" | "cli" | "text" | "empty";
  recognized: boolean;
  principal?: string;
  action?: string;
  resource?: string;
  policyKind?: PolicyKind;
  denyKind?: "explicit" | "implicit";
  policyArn?: string;
  special?: Special;
  /** Plain-language meaning. */
  meaning: string;
  steps: Step[];
  /** True when the steps are the generic checklist rather than a targeted fix. */
  checklist: boolean;
  inferred?: boolean;
}

const KINDS: Record<string, PolicyKind> = {
  "identity-based": "identity-based",
  "resource-based": "resource-based",
  "service control": "service control",
  "resource control": "resource control",
  "permissions boundary": "permissions boundary",
  session: "session",
  "vpc endpoint": "VPC endpoint",
};

const decodeEntities = (s: string): string =>
  s.replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

function xmlField(text: string, tag: string): string | undefined {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i").exec(text);
  return m ? decodeEntities(m[1]!.trim()) : undefined;
}

export const GENERIC_CHECKLIST: Step[] = [
  { text: "Find out who is really calling: run `aws sts get-caller-identity` or read the principal in CloudTrail. A wrong profile or role is the most common cause.", facts: ["M1"] },
  { text: "Check the identity policy allows the action on the right ARN: the bucket ARN (`arn:aws:s3:::bucket`) for bucket actions like `s3:ListBucket`, the object ARN (`arn:aws:s3:::bucket/*`) for `s3:GetObject` and `s3:PutObject`.", facts: ["R1", "R2", "E2"] },
  { text: "Check the bucket policy has no `Deny` that matches, and, for another account's bucket, that both the bucket policy and your identity policy allow the action.", facts: ["E2", "E3"] },
  { text: "Look for explicit denies outside the two policies: service control and resource control policies, a permissions boundary, a session policy, a VPC endpoint policy. For cross-account requests outside your organization S3 hides which one.", facts: ["M2", "M4", "M5"] },
  { text: "If the object uses SSE-KMS, check the caller can `kms:Decrypt` (download) or `kms:GenerateDataKey` (upload), in both the key policy and the identity policy.", facts: ["K2", "K3", "K6"] },
  { text: "Check S3 Block Public Access, especially `RestrictPublicBuckets` for anonymous or cross-account callers of a public bucket.", facts: ["B1", "B2"] },
  { text: "Check Object Ownership. If the object belongs to another account, the bucket policy does not grant it; use Bucket owner enforced or fix the ACL.", facts: ["A1", "A3", "E4"] },
  { text: "If the bucket has Requester Pays, send `--request-payer requester` (CLI) or `x-amz-request-payer: requester`.", facts: ["Q1"] },
  { text: "For a presigned URL, check it has not expired, that the credentials that signed it are still valid, and that the signer has the permission.", facts: ["P1", "P2"] },
  { text: "A 403 on GetObject can also mean the object does not exist and you lack `s3:ListBucket`. Add `s3:ListBucket` on the bucket ARN to see 404 instead.", facts: ["R4"] },
];

const policyMeaning = (kind: PolicyKind, deny: "explicit" | "implicit", action: string): string =>
  deny === "explicit"
    ? `A ${kind} policy has a Deny statement that matches ${action}. An explicit deny beats every Allow, so no other policy can fix it.`
    : `No ${kind} policy allows ${action}. Nothing denied it explicitly; the request is refused because nothing allows it.`;

function stepsFor(kind: PolicyKind, deny: "explicit" | "implicit", action: string, arn?: string): Step[] {
  const where: Record<PolicyKind, string> = {
    "identity-based": "the identity-based policies attached to the user or role (and its groups)",
    "resource-based": "the bucket policy (or the access point policy if you use an access point)",
    "service control": "the service control policies (SCPs) that apply to the caller's account",
    "resource control": "the resource control policies (RCPs) that apply to the bucket's account",
    "permissions boundary": "the permissions boundary set on the user or role",
    session: "the session policy passed when the role was assumed",
    "VPC endpoint": "the policy on the VPC endpoint the request goes through",
  };
  const steps: Step[] = [];
  if (deny === "explicit") {
    steps.push({
      text: arn
        ? `Open the policy named in the message (${arn}) and find the Deny statement that covers ${action}.`
        : `Look in ${where[kind]} for a Deny statement that covers ${action}.`,
      facts: arn ? ["M2", "M3", "M11"] : ["M2", "M11"],
    });
    steps.push({
      text: "Change the Deny so this principal is exempt, for example with `aws:PrincipalAccount` and `StringNotEquals`, or remove it if it is not needed. Adding an Allow elsewhere does not help.",
      facts: ["E1", "M11"],
    });
  } else {
    steps.push({ text: `Look in ${where[kind]} for an Allow that covers ${action} on this resource.`, facts: ["M2", "M11"] });
    steps.push({ text: `Add an Allow for ${action} to that policy, using the right ARN: bucket ARN for bucket actions, \`bucket/*\` for object actions.`, facts: ["R1", "R2", "M11"] });
  }
  if (kind === "resource-based") {
    steps.push(
      deny === "explicit"
        ? { text: "Also check the account, bucket and access point Block Public Access setting `RestrictPublicBuckets`: it produces this same message for anonymous and cross-account callers of a public policy.", facts: ["B2", "M8"] }
        : { text: "Also check `IgnorePublicAcls`: if only a public ACL was granting access, it produces this same message.", facts: ["B3", "M8"] },
    );
  }
  if (kind === "identity-based" && deny === "implicit") {
    steps.push({ text: "Same account: an allow in either the identity policy or the bucket policy is enough. Cross account: both must allow.", facts: ["E2", "E3"] });
  }
  if (kind === "service control" || kind === "resource control") {
    steps.push({ text: "Policies in AWS Organizations are edited in the management account (or by a delegated administrator), not in the S3 console.", facts: ["M11"] });
  }
  return steps;
}

const ARN_RE = "(arn:[^\\s\"]+)";

export function decodeError(input: string): Decoded {
  const raw = input.trim();
  if (!raw) {
    return { format: "empty", recognized: false, meaning: "Paste an error message to decode it.", steps: [], checklist: false };
  }
  const isXml = /<Error[\s>]/i.test(raw) || /<Code>/i.test(raw);
  const code = isXml ? xmlField(raw, "Code") : undefined;
  const xmlMessage = isXml ? xmlField(raw, "Message") : undefined;
  const format: Decoded["format"] = isXml ? "xml" : /An error occurred \(/i.test(raw) ? "cli" : "text";
  const text = (xmlMessage ?? raw).replace(/\s+/g, " ").trim();
  const base = { format, steps: [] as Step[], checklist: false };

  // Block Public Access and SSE-C block messages come first: they have no policy type.
  const principalMatch = new RegExp(`User:\\s*${ARN_RE}`, "i").exec(text);
  const principal = principalMatch?.[1];
  let action = /perform:?\s+(s3:[A-Za-z*?]+)/i.exec(text)?.[1];
  const op = /calling the (\w+) operation/i.exec(text)?.[1];
  if (!action && op) action = `s3:${op}`;
  const resource = /on resource:\s*"([^"]+)"/i.exec(text)?.[1];
  const common = { principal, action, resource };
  const act = action ?? "the action";

  if (/prevented by the BlockPublicAcls setting/i.test(text)) {
    return {
      ...base, ...common, recognized: true, special: "block-public-acls",
      meaning: "S3 Block Public Access refused the request because it carried a public ACL and the BlockPublicAcls setting is on.",
      steps: [
        { text: "Send the request without a public ACL (drop `--acl public-read` or the public grant).", facts: ["M7"] },
        { text: "Or, if public ACLs are intended, turn off `BlockPublicAcls` on the access point, bucket and account. The most restrictive of the three applies. Prefer Bucket owner enforced and a bucket policy.", facts: ["B1", "A1"] },
      ],
    };
  }
  if (/prevented by the BlockPublicPolicy setting/i.test(text)) {
    return {
      ...base, ...common, recognized: true, special: "block-public-policy",
      meaning: "S3 Block Public Access refused to save the bucket policy because it would make the bucket public and BlockPublicPolicy is on.",
      steps: [
        { text: "Narrow the policy so it names specific principals instead of `*` (or add conditions that make it non-public).", facts: ["M7", "E6"] },
        { text: "Or turn off `BlockPublicPolicy` on the bucket and account, if a public bucket is really intended.", facts: ["B1"] },
      ],
    };
  }
  if (/blocked upload requests that specify Server Side Encryption with Customer provided keys/i.test(text)) {
    return {
      ...base, ...common, recognized: true, special: "sse-c-blocked",
      meaning: "The bucket blocks uploads that use SSE-C (customer-provided keys), and this request used it.",
      steps: [
        { text: "Upload with SSE-S3 or SSE-KMS instead of SSE-C.", facts: ["M9", "K1", "K2"] },
        { text: "Or unblock SSE-C in the bucket's default encryption configuration (needs `s3:PutEncryptionConfiguration`).", facts: ["M9"] },
      ],
    };
  }

  const explicit = /with an explicit deny in (?:a|an)\s+(.+?)(?:\s+policy)?(?:,\s*with policy ARN:\s*(arn:\S+)|$|\s*\.?$)/i.exec(text);
  const implicit = /because no\s+(.+?)(?:\s+policy)?\s+allows the\s+(\S+)\s+action/i.exec(text);
  const hit = explicit ?? implicit;
  const kind = hit ? KINDS[hit[1]!.toLowerCase()] : undefined;
  if (hit && kind) {
    const deny: "explicit" | "implicit" = explicit ? "explicit" : "implicit";
    const a = implicit?.[2] ?? action;
    return {
      ...base, principal, action: a, resource, recognized: true,
      policyKind: kind, denyKind: deny, policyArn: explicit?.[2],
      meaning: policyMeaning(kind, deny, a ?? act),
      steps: stepsFor(kind, deny, a ?? act, explicit?.[2]),
    };
  }

  if (/request has expired/i.test(text)) {
    return {
      ...base, ...common, recognized: true, special: "request-expired", inferred: true,
      meaning: "The presigned URL has expired, or the credentials that signed it have.",
      steps: [
        { text: "Create a new presigned URL. If it was signed with role or STS credentials, it ends with that session even if you asked for a longer expiry.", facts: ["P2"] },
        { text: "The exact message text is not quoted in the S3 docs, so treat this reading as likely rather than certain.", facts: ["P3"] },
      ],
    };
  }

  // Anything else, including the old generic "Access Denied".
  const generic = /access\s*denied/i.test(text) || code === "AccessDenied" || /\b403\b/.test(text);
  return {
    ...base, ...common, recognized: false, checklist: true,
    meaning: generic
      ? "This message does not say which policy refused the request. S3 gives only a generic Access Denied for cross-account requests outside your organization, for directory buckets, for VPC endpoint denials, and for older tooling. The checklist below is ordered by how often each cause turns out to be the one."
      : "This does not look like an S3 AccessDenied message. The checklist below covers the usual causes of an S3 403.",
    steps: GENERIC_CHECKLIST,
  };
}
