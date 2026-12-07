// HTML string renderers for the SignatureDoesNotMatch decoder. Used at build time
// (prerendered worked example) and in the browser. No DOM access here.

import { esc, factRefs, richText } from "../../shared/html.ts";
import { compareCanonical, type Comparison, type Diff } from "./canonical.ts";
import { explainStringToSign, keyKind, parseError, type ParsedError } from "./error.ts";
import { parsePresignedUrl, severityOrder, type Finding, type PresignedUrl } from "./presigned.ts";

/** Explainer section for each fact ID in docs/sigv4-facts.md. */
export function sigAnchor(id: string): string | undefined {
  if (/^C\d+$/.test(id)) return "sig-canonical";
  if (/^T\d+$/.test(id)) return "sig-string";
  if (/^P\d+$/.test(id)) return "sig-presigned";
  if (/^E\d+$/.test(id)) return "sig-errors";
  if (/^X\d+$/.test(id)) return "sig-causes";
  return undefined;
}

const refs = (ids: string[]) => factRefs(ids, sigAnchor);
const inferredTag = ' <span class="inferred">Inferred</span>';

const kvList = (rows: [string, string | undefined][]): string => {
  const known = rows.filter(([, v]) => v !== undefined && v !== "");
  return known.length
    ? `<dl class="facts-list">${known.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd><code translate="no" class="wrap-any">${esc(v!)}</code></dd></div>`).join("")}</dl>`
    : "";
};

// ---------------------------------------------------------------------------
// Examples

const STS_HASH = "5c0b8d1e7a3f4b6a9d2c8e1f0a7b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d";

export const EXAMPLE_CANONICAL = [
  "GET",
  "/my%20file.txt",
  "",
  "host:amzn-s3-demo-bucket.s3.eu-west-1.amazonaws.com",
  "x-amz-content-sha256:UNSIGNED-PAYLOAD",
  "x-amz-date:20261201T090000Z",
  "",
  "host;x-amz-content-sha256;x-amz-date",
  "UNSIGNED-PAYLOAD",
].join("\n");

export const EXAMPLE_ERROR = `<?xml version="1.0" encoding="UTF-8"?>
<Error><Code>SignatureDoesNotMatch</Code><Message>The request signature we calculated does not match the signature you provided. Check your key and signing method.</Message><AWSAccessKeyId>AKIAIOSFODNN7EXAMPLE</AWSAccessKeyId><StringToSign>AWS4-HMAC-SHA256
20261201T090000Z
20261201/eu-west-1/s3/aws4_request
${STS_HASH}</StringToSign><SignatureProvided>0f3e1c2b4a5968778695a4b3c2d1e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091</SignatureProvided><CanonicalRequest>${EXAMPLE_CANONICAL}</CanonicalRequest><RequestId>4442587FB7D0A2F9</RequestId></Error>`;

export const EXAMPLE_YOURS = [
  "GET",
  "/my+file.txt",
  "",
  "content-type:application/octet-stream",
  "host:amzn-s3-demo-bucket.s3.eu-west-1.amazonaws.com",
  "x-amz-content-sha256:UNSIGNED-PAYLOAD",
  "x-amz-date:20261201T090000Z",
  "",
  "content-type;host;x-amz-content-sha256;x-amz-date",
  "UNSIGNED-PAYLOAD",
].join("\n");

export const EXAMPLE_URL =
  "https://amzn-s3-demo-bucket.s3.eu-west-1.amazonaws.com/my%20file.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=ASIAIOSFODNN7EXAMPLE%2F20261201%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20261201T090000Z&X-Amz-Expires=3600&X-Amz-SignedHeaders=host&X-Amz-Signature=0f3e1c2b4a5968778695a4b3c2d1e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091";

// ---------------------------------------------------------------------------
// Part A

const CODE_NOTES: Record<string, { text: string; facts: string[]; inferred?: boolean }> = {
  RequestTimeTooSkewed: {
    text: "This is a clock problem, not a signature problem. S3 rejects a request whose time is more than 15 minutes away from its own. Sync the clock of the machine that signs (NTP), and re-sign on every retry.",
    facts: ["X1", "E3"],
    inferred: true,
  },
  ExpiredToken: {
    text: "The session credentials that signed the request have expired. Refresh them and sign again.",
    facts: ["P3"],
  },
};

function causesList(p: ParsedError): { text: string; facts: string[]; inferred?: boolean }[] {
  const out: { text: string; facts: string[]; inferred?: boolean }[] = [];
  const note = p.code ? CODE_NOTES[p.code] : undefined;
  if (note) out.push(note);
  const cmp = p.canonicalRequest ? compareCanonical(p.canonicalRequest) : undefined;
  if (cmp) for (const n of cmp.notes) out.push({ text: n.message, facts: n.facts, inferred: n.inferred });
  if (keyKind(p.accessKeyId) === "temporary") {
    out.push({ text: "The key starts with ASIA, so it is a temporary key. Check the session token is sent (`x-amz-security-token` in the signed headers, or `X-Amz-Security-Token` in a presigned URL).", facts: ["P4", "P5"], inferred: true });
  }
  out.push(
    { text: "Paste the `CanonicalRequest` from this error into Part C next to the one your signer built. The first line that differs is the cause.", facts: ["E4"], inferred: true },
    { text: "Check the Region in the credential scope matches the endpoint you call, and the service is `s3`.", facts: ["T4", "X3"], inferred: true },
    { text: "Look for anything between your signer and S3 that changes the request: a proxy, CloudFront, a gateway that rewrites Host, adds headers or alters the query string.", facts: ["X2", "X5"] },
    { text: "Check a header added after signing, most often `Content-Type`. It must be signed and sent with the same value.", facts: ["C7", "X4"], inferred: true },
    { text: "Check path encoding: space as `%20` and not `+`, uppercase hex, one level of encoding for S3.", facts: ["C3", "C4", "X6"] },
    { text: "Check the host style (virtual-hosted vs path-style) is the same in the signer and in the client.", facts: ["X7"], inferred: true },
    { text: "Check the clock of the signing machine against NTP.", facts: ["X1"] },
    { text: "Last, check the signer reads the secret key that belongs to this access key ID. This tool can’t see it and doesn’t need it.", facts: ["X8", "T5"], inferred: true },
  );
  return out;
}

export function renderDecode(text: string): string {
  const p = parseError(text);
  if (p.format === "empty") {
    return `<div class="empty"><p class="empty-title">Paste an error to decode it</p><p>The S3 XML body works best. CLI text works too, with less detail. Nothing leaves this page.</p></div>`;
  }
  const sts = p.stringToSign !== undefined ? explainStringToSign(p.stringToSign) : undefined;
  const cmp = p.canonicalRequest ? compareCanonical(p.canonicalRequest) : undefined;
  const kind = keyKind(p.accessKeyId);
  const recognized = p.code === "SignatureDoesNotMatch" || !!sts || !!cmp;

  const verdict = recognized
    ? `<div class="verdict verdict-refused"><p class="verdict-title">${esc(p.code ?? "Signature error")}</p><p>The signature S3 calculated from the request it received is not the signature your signer sent. S3 can’t tell which side is wrong, so compare what each side signed.${p.stringToSignFromBytes || p.canonicalRequestFromBytes ? " The hex <code translate='no'>...Bytes</code> fields were decoded for you." : ""}</p></div>`
    : `<div class="verdict verdict-unknown"><p class="verdict-title">${p.code ? esc(p.code) : "Not recognized"}</p><p>${p.code && CODE_NOTES[p.code] ? "This is a different error from SignatureDoesNotMatch. See below." : "No StringToSign or CanonicalRequest found. Paste the full XML body if you have it, or check the steps below."}</p></div>`;

  const summary = kvList([
    ["Error code", p.code],
    ["Access key ID", p.accessKeyId],
    ["Key type", kind === "unknown" ? undefined : kind === "temporary" ? "Temporary (ASIA), needs a session token" : "Long-term IAM user key (AKIA)"],
    ["Request ID", p.requestId],
  ]);

  const stsHtml = sts
    ? `<div class="out-block"><h3 class="out-title">String to sign, explained${p.stringToSignFromBytes ? " (decoded from bytes)" : ""}</h3>
${kvList([
  ["Algorithm", sts.algorithm],
  ["Request time (UTC)", sts.requestDate ? `${sts.requestDate}${sts.requestDateIso ? `  (${sts.requestDateIso})` : ""}` : undefined],
  ["Credential scope", sts.scope],
  ["Scope date", sts.scopeDate],
  ["Region", sts.region],
  ["Service", sts.service],
  ["Hash of the canonical request", sts.canonicalRequestHash],
])}
${sts.problems.length ? `<div class="diags">${sts.problems.map((x) => `<article class="diag diag-error"><p>${richText(x.message)} ${refs(x.facts)}</p></article>`).join("")}</div>` : ""}
<p class="hint">Both sides must agree on all four lines. The last line is a hash, so any change to the canonical request changes it. ${refs(["T1", "T4"])}</p></div>`
    : "";

  const crHtml = cmp
    ? `<div class="out-block"><h3 class="out-title">What AWS signed${p.canonicalRequestFromBytes ? " (decoded from bytes)" : ""}</h3>
${kvList([
  ["Method", cmp.expected.method],
  ["Path", cmp.expected.path],
  ["Query", cmp.expected.query || "(empty)"],
  ...cmp.expected.headers.map((h): [string, string] => [`Header ${h.name}`, h.value]),
  ["Signed headers", cmp.expected.signedHeaders],
  ["Payload hash", cmp.expected.payloadHash],
])}</div>`
    : "";

  const steps = causesList(p)
    .map((s) => `<li><p>${richText(s.text)}${s.inferred ? inferredTag : ""} ${refs(s.facts)}</p></li>`)
    .join("");
  return `${verdict}
${summary ? `<div class="out-block"><h3 class="out-title">What the message says</h3>${summary}</div>` : ""}
${stsHtml}
${crHtml}
<div class="out-block"><h3 class="out-title">Likely causes, most useful check first</h3><ol class="steps">${steps}</ol></div>`;
}

// ---------------------------------------------------------------------------
// Part B

const SEV_CLASS = { error: "error", warning: "warning", info: "info" } as const;

function findingCards(list: Finding[]): string {
  return list
    .map(
      (f) => `<article class="diag diag-${SEV_CLASS[f.severity]}">
  <h4 class="diag-title">${esc(f.title)}</h4>
  <p>${richText(f.message)}${f.inferred ? inferredTag : ""} ${refs(f.facts)}</p>
</article>`,
    )
    .join("");
}

export function renderPresigned(url: string, now: Date = new Date()): string {
  const p: PresignedUrl = parsePresignedUrl(url, { now });
  if (p.error === "empty") {
    return `<div class="empty"><p class="empty-title">Paste a presigned URL to check it</p><p>The URL is read in this page. Only its public parts are used, and the signature is never checked.</p></div>`;
  }
  if (!p.valid) {
    return `<div class="verdict verdict-unknown" role="alert"><p class="verdict-title">Not a SigV4 URL</p><p>${esc(p.error ?? "")}</p></div>`;
  }
  const sorted = [...p.findings].sort((a, b) => severityOrder(a) - severityOrder(b));
  const problems = sorted.filter((f) => f.severity === "error");
  const warn = sorted.filter((f) => f.severity === "warning");
  const info = sorted.filter((f) => f.severity === "info");
  const head = problems.length
    ? { cls: "refused", title: `${problems.length} problem${problems.length > 1 ? "s" : ""} found`, text: "This URL can’t work as it is. Fix these first." }
    : warn.length
      ? { cls: "unknown", title: "Possible problems", text: "Nothing is certainly wrong, but check the warnings." }
      : { cls: "allowed", title: "No problem found in the URL", text: "The URL looks well formed. A signature error can still come from the secret key, the headers you send or the clock, which a URL can’t show." };
  const parts = kvList([
    ["Algorithm", p.algorithm],
    ["Access key ID", p.accessKeyId],
    ["Credential date", p.scopeDate],
    ["Region in scope", p.region],
    ["Service in scope", p.service],
    ["X-Amz-Date", p.amzDate],
    ["X-Amz-Expires", p.expires !== undefined ? `${p.expires} seconds` : undefined],
    ["Stops working at (UTC)", p.expiresAtIso],
    ["Signed headers", p.signedHeaders.join(";")],
    ["Session token", p.hasToken ? "present" : "absent"],
    ["Host", p.host],
    ["Host style", p.hostStyle],
    ["Bucket", p.bucket],
    ["Region of the host", p.hostRegion ? `${p.hostRegion}${p.globalEndpoint ? " (global endpoint)" : ""}` : undefined],
  ]);
  return `<div class="verdict verdict-${head.cls}"><p class="verdict-title">${head.title}</p><p>${head.text}</p></div>
${problems.length ? `<div class="diags"><h3 class="out-title">Problems</h3>${findingCards(problems)}</div>` : ""}
${warn.length ? `<div class="diags"><h3 class="out-title">Worth a look</h3>${findingCards(warn)}</div>` : ""}
<div class="out-block"><h3 class="out-title">What the URL says</h3>${parts}</div>
${info.length ? `<div class="diags"><h3 class="out-title">Good to know</h3>${findingCards(info)}</div>` : ""}`;
}

// ---------------------------------------------------------------------------
// Part C

function diffCard(d: Diff): string {
  const where = d.part === "headers" ? `Header ${d.name ?? ""}` : d.part === "signed-headers" ? "Signed headers" : d.part === "payload-hash" ? "Payload hash" : d.part === "query" ? `Query string${d.name ? `: ${d.name}` : ""}` : d.part === "path" ? "Path" : "Method";
  const vals =
    d.expected !== undefined || d.yours !== undefined
      ? `<dl class="facts-list">${d.expected !== undefined ? `<div><dt>AWS</dt><dd><code translate="no" class="wrap-any">${esc(d.expected)}</code></dd></div>` : ""}${d.yours !== undefined ? `<div><dt>Yours</dt><dd><code translate="no" class="wrap-any">${esc(d.yours)}</code></dd></div>` : ""}</dl>`
      : "";
  return `<article class="diag diag-error">
  <h4 class="diag-title">${esc(where)} differs</h4>
  ${vals}
  <p>${richText(d.cause)}${d.inferred ? inferredTag : ""} ${refs(d.facts)}</p>
  <p><strong>Fix:</strong> ${richText(d.fix)}</p>
</article>`;
}

export function renderComparison(c: Comparison): string {
  const rows = c.rows
    .map(
      (r) =>
        `<tr class="${r.same ? "same" : "differs"}"><th scope="row">${esc(r.label)}</th><td><code translate="no" class="wrap-any">${r.expected === undefined ? "(absent)" : esc(r.expected)}</code></td><td><code translate="no" class="wrap-any">${r.yours === undefined ? "(absent)" : esc(r.yours)}</code></td><td><span class="tri tri-${r.same ? "yes" : "no"}">${r.same ? "Same" : "Differs"}</span></td></tr>`,
    )
    .join("");
  const head = c.diffs.length
    ? `<div class="verdict verdict-refused"><p class="verdict-title">${c.diffs.length} difference${c.diffs.length > 1 ? "s" : ""}</p><p>Fix these and the signatures will line up. The first one is usually the cause, the rest follow from it or sit next to it.</p></div>`
    : `<div class="verdict verdict-allowed"><p class="verdict-title">Identical</p><p>Your canonical request matches the one AWS built. Then the difference is in the string to sign (date or scope), the secret key or the signing key derivation.</p></div>`;
  return `${head}
<div class="diags">${c.diffs.map(diffCard).join("")}</div>
<div class="out-block"><h3 class="out-title">Side by side</h3><div class="table-wrap" tabindex="0" role="region" aria-label="Canonical requests side by side"><table class="results"><thead><tr><th scope="col">Part</th><th scope="col">AWS saw</th><th scope="col">You signed</th><th scope="col">Result</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

/** `awsText` is the canonical request from AWS (Part A); `yours` is what the user pasted. */
export function renderCompare(awsText: string | undefined, yours: string): string {
  if (!yours.trim()) {
    return `<div class="empty"><p class="empty-title">Paste your canonical request to compare</p><p>This is optional. It needs the AWS canonical request from Part A, or paste both here. Never paste a secret key.</p></div>`;
  }
  if (!awsText || !awsText.trim()) {
    return `<div class="verdict verdict-unknown" role="alert"><p class="verdict-title">Need the AWS side</p><p>Paste the full S3 error in Part A first. The comparison uses its <code translate="no">CanonicalRequest</code> (or <code translate="no">CanonicalRequestBytes</code>).</p></div>`;
  }
  return renderComparison(compareCanonical(awsText, yours));
}
