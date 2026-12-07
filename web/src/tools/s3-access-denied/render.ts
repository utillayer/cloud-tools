// HTML string renderers for the S3 Access Denied explainer. Used at build time
// (prerendered worked example) and in the browser. No DOM access here.

import { esc, factRefs, richText } from "../../shared/html.ts";
import { decodeError, type Decoded } from "./decode.ts";
import { evaluate, type Evaluation, type EvaluateInput, type Trace } from "./evaluate.ts";

/** Explainer section for each fact ID in docs/s3-access-denied-facts.md. */
export function s3Anchor(id: string): string | undefined {
  if (/^M\d+$/.test(id)) return "s3-messages";
  if (/^E\d+$/.test(id)) return "s3-evaluation";
  if (/^R\d+$/.test(id)) return "s3-arns";
  if (/^A\d+$/.test(id)) return "s3-acls";
  if (/^B\d+$/.test(id)) return "s3-bpa";
  if (/^K\d+$/.test(id)) return "s3-kms";
  if (/^[QPL]\d+$/.test(id)) return "s3-other";
  return undefined;
}

const refs = (ids: string[]) => factRefs(ids, s3Anchor);

// ---------------------------------------------------------------------------
// Part A

export const EXAMPLE_ERROR =
  "An error occurred (AccessDenied) when calling the GetObject operation: User: arn:aws:sts::123456789012:assumed-role/App/session1 is not authorized to perform: s3:GetObject on resource: \"arn:aws:s3:::my-bucket/data/file.txt\" because no identity-based policy allows the s3:GetObject action";

export function renderDecode(text: string): string {
  const d: Decoded = decodeError(text);
  if (d.format === "empty") {
    return `<div class="empty"><p class="empty-title">Paste an error to decode it</p><p>CLI text, SDK text and the XML body all work. Nothing leaves this page.</p></div>`;
  }
  const rows: [string, string | undefined][] = [
    ["Caller", d.principal],
    ["Action", d.action],
    ["Resource", d.resource],
    ["Policy that said no", d.policyKind ? `${d.policyKind} policy` : d.special ? "Block Public Access, encryption or URL setting" : undefined],
    ["Kind of denial", d.denyKind ? (d.denyKind === "explicit" ? "Explicit deny" : "Implicit deny (nothing allows it)") : undefined],
    ["Policy ARN", d.policyArn],
  ];
  const known = rows.filter(([, v]) => v);
  const list = known.length
    ? `<dl class="facts-list">${known.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd><code translate="no" class="wrap-any">${esc(v!)}</code></dd></div>`).join("")}</dl>`
    : "";
  const steps = d.steps
    .map((s) => `<li><p>${richText(s.text)} ${refs(s.facts)}</p></li>`)
    .join("");
  return `<div class="verdict verdict-${d.recognized ? "refused" : "unknown"}"><p class="verdict-title">${d.recognized ? "Decoded" : d.checklist ? "No policy named" : "Not recognized"}</p><p>${esc(d.meaning)}${d.inferred ? ' <span class="inferred">Inferred</span>' : ""}</p></div>
${list ? `<div class="out-block"><h3 class="out-title">What the message says</h3>${list}</div>` : ""}
<div class="out-block"><h3 class="out-title">${d.checklist ? "Checklist, most likely cause first" : "How to fix it"}</h3><ol class="steps">${steps}</ol></div>`;
}

// ---------------------------------------------------------------------------
// Part B

export interface EvalFormState {
  action: string;
  resource: string;
  principalArn: string;
  bucketOwnerAccount: string;
  identityPolicy: string;
  bucketPolicy: string;
  kmsKeyPolicy: string;
  sse: "none" | "kms" | "managed";
  restrictPublicBuckets: boolean;
  anonymous: boolean;
}

const pretty = (o: object) => JSON.stringify(o, null, 2);

export const EXAMPLE_EVAL: EvalFormState = {
  action: "s3:GetObject",
  resource: "arn:aws:s3:::my-bucket/data/file.txt",
  principalArn: "arn:aws:sts::123456789012:assumed-role/App/session1",
  bucketOwnerAccount: "123456789012",
  identityPolicy: pretty({
    Version: "2012-10-17",
    Statement: [{ Effect: "Allow", Action: ["s3:GetObject", "s3:ListBucket"], Resource: "arn:aws:s3:::my-bucket" }],
  }),
  bucketPolicy: pretty({
    Version: "2012-10-17",
    Statement: [
      { Effect: "Allow", Principal: { AWS: "arn:aws:iam::123456789012:role/Auditor" }, Action: "s3:GetObject", Resource: "arn:aws:s3:::my-bucket/*" },
    ],
  }),
  kmsKeyPolicy: "",
  sse: "none",
  restrictPublicBuckets: false,
  anonymous: false,
};

export function toInput(s: EvalFormState): EvaluateInput {
  return {
    action: s.action,
    resource: s.resource,
    principalArn: s.principalArn,
    bucketOwnerAccount: s.bucketOwnerAccount,
    identityPolicy: s.identityPolicy.trim() ? s.identityPolicy : undefined,
    bucketPolicy: s.bucketPolicy.trim() ? s.bucketPolicy : undefined,
    kmsKeyPolicy: s.kmsKeyPolicy.trim() ? s.kmsKeyPolicy : undefined,
    sseKms: s.sse === "kms" ? true : s.sse === "managed" ? { awsManagedKey: true } : undefined,
    blockPublicAccess: s.restrictPublicBuckets ? { restrictPublicBuckets: true } : undefined,
    isPublicPrincipal: s.anonymous,
  };
}

const LAYER_NAME: Record<Trace["layer"], string> = {
  identity: "Identity policy",
  bucket: "Bucket policy",
  "kms-key": "KMS key policy",
  "kms-identity": "Identity policy (KMS action)",
};
const TRI = { yes: ["yes", "Match"], maybe: ["unknown", "Can’t tell"], no: ["no", "No match"] } as const;

function renderTrace(t: Trace): string {
  const [cls, label] = TRI[t.result];
  const name = `${LAYER_NAME[t.layer]}: ${t.sid ? esc(t.sid) : `statement ${t.index + 1}`}`;
  return `<details class="stmt"${t.result !== "no" ? " open" : ""}>
  <summary><span class="stmt-name">${name}</span><span class="stmt-effect stmt-${esc(t.effect.toLowerCase())}">${esc(t.effect)}</span><span class="tri tri-${cls}">${label}</span></summary>
  <p class="stmt-summary">${esc(t.why)}</p>
</details>`;
}

export function renderEvaluation(e: Evaluation): string {
  if (e.error) {
    return `<div class="verdict verdict-unknown" role="alert"><p class="verdict-title">Can’t check this yet</p><p>${esc(e.error)}</p></div>`;
  }
  const head =
    e.verdict === "allowed"
      ? { cls: "allowed", title: "Allowed", text: "These policies let the request through." }
      : e.verdict === "denied"
        ? { cls: "refused", title: "Denied", text: "S3 would answer 403 Access Denied." }
        : { cls: "unknown", title: "Can’t tell", text: "Something is missing or depends on conditions this tool doesn’t evaluate." };
  const errors = e.findings.filter((f) => f.severity === "error");
  const rest = e.findings.filter((f) => f.severity !== "error");
  const card = (list: typeof e.findings) =>
    list
      .map(
        (f) => `<article class="diag diag-${f.severity}">
  <h4 class="diag-title">${esc(f.title)}</h4>
  <p>${richText(f.message)}${f.inferred ? ' <span class="inferred">Inferred</span>' : ""} ${refs(f.facts)}</p>
</article>`,
      )
      .join("");
  return `<div class="verdict verdict-${head.cls}"><p class="verdict-title">${head.title}</p><p>${head.text} ${esc(e.summary)}</p></div>
${errors.length ? `<div class="diags"><h3 class="out-title">Why, and how to fix it</h3>${card(errors)}</div>` : ""}
${rest.length ? `<div class="diags"><h3 class="out-title">Worth a look</h3>${card(rest)}</div>` : ""}
${e.traces.length ? `<div class="stmts"><h3 class="out-title">Statement by statement</h3>${e.traces.map(renderTrace).join("")}</div>` : ""}`;
}

export const renderEval = (s: EvalFormState): string => renderEvaluation(evaluate(toInput(s)));
