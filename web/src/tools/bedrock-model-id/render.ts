// HTML string renderers for the Bedrock model ID resolver page. Used at build
// time (prerendered worked example) and in the browser. No DOM access here.

import { codeBlock, esc, factRefs } from "../../shared/html.ts";
import { tabsHtml } from "../../shared/tabs.ts";
import {
  ALL_COMMERCIAL,
  catalog,
  explainError,
  iamPolicy,
  knownRegions,
  resolve,
  SDK_LABELS,
  snippet,
  type Note,
  type Option,
  type Resolution,
  type Sdk,
} from "./index.ts";

export interface BedrockState {
  input: string;
  region: string;
  sdk: Sdk;
  accountId: string;
  streaming: boolean;
  projectArn: string;
  applicationSource: string;
}

export const EXAMPLE_ERROR =
  "ValidationException: Invocation of model ID anthropic.claude-sonnet-4-5-20250929-v1:0 with on-demand throughput isn’t supported. Retry your request with the ID or ARN of an inference profile that contains this model.";

export const EXAMPLE_STATE: BedrockState = {
  input: EXAMPLE_ERROR,
  region: "us-east-1",
  sdk: "python",
  accountId: "",
  streaming: true,
  projectArn: "",
  applicationSource: "",
};

/** Example inputs offered as one-click buttons. */
export const EXAMPLES: { label: string; input: string; region: string }[] = [
  { label: "on-demand error", input: EXAMPLE_ERROR, region: "us-east-1" },
  { label: "typo in a model ID", input: "anthropic.claude-sonet-4-6", region: "us-east-1" },
  { label: "eu. profile called from Mumbai", input: "eu.amazon.nova-lite-v1:0", region: "ap-south-1" },
  { label: "global profile", input: "global.anthropic.claude-opus-5-5", region: "ap-south-1" },
  {
    label: "IAM AccessDenied",
    input:
      "User: arn:aws:iam::123456789012:role/app is not authorized to perform: bedrock:InvokeModel on resource: arn:aws:bedrock:us-west-2::foundation-model/anthropic.claude-sonnet-4-5-20250929-v1:0 because no identity-based policy allows the bedrock:InvokeModel action",
    region: "us-east-1",
  },
];

/** Explainer section for each fact ID prefix (docs/bedrock-facts.md). */
export function bedrockAnchor(id: string): string | undefined {
  if (id.startsWith("ID-")) return "ids";
  if (id.startsWith("RT-")) return "routing";
  if (id.startsWith("IAM-")) return "iam";
  if (id.startsWith("ERR-")) return "errors";
  return undefined;
}

const refs = (ids: string[]) => factRefs(ids, bedrockAnchor);

export const regionOptions = (selected: string): string =>
  knownRegions()
    .map((r) => `<option value="${esc(r)}"${r === selected ? " selected" : ""}>${esc(r)}</option>`)
    .join("");

export const sdkOptions = (selected: Sdk): string =>
  (Object.keys(SDK_LABELS) as Sdk[])
    .map((k) => `<option value="${k}"${k === selected ? " selected" : ""}>${esc(SDK_LABELS[k])}</option>`)
    .join("");

const SCOPE_LABEL: Record<Option["scope"], string> = {
  "in-region": "In-Region (bare model ID)",
  geo: "Geographic cross-Region profile",
  global: "Global cross-Region profile",
  application: "Application inference profile",
  provisioned: "Provisioned Throughput",
  custom: "Custom or imported model",
};

function destinations(o: Option): string {
  if (o.destinations.includes(ALL_COMMERCIAL)) return "Any commercial AWS Region (global routing)";
  if (o.destinations.length === 0) return "Depends on the model behind the profile";
  return o.destinations.map((d) => `<code translate="no" class="rc">${esc(d)}</code>`).join(" ");
}

function noteHtml(n: Note): string {
  const cls = n.level === "error" ? "bad" : n.level === "warning" ? "warn" : "info";
  return `<li class="note note-${cls}"><span class="note-level">${n.level === "error" ? "Problem" : n.level === "warning" ? "Warning" : "Note"}</span><p>${esc(n.text)} ${refs(n.facts)}</p></li>`;
}

export interface BedrockOutput {
  html: string;
  /** True when the input is an application inference profile ARN, so the source field matters. */
  needsApplicationSource: boolean;
  errors: Record<string, string>;
}

function verdict(res: Resolution): string {
  const r = esc(res.region);
  switch (res.status) {
    case "ok":
      return `<div class="verdict verdict-allowed"><p class="verdict-title">Callable from ${r}</p><p>Use the ID below as <code translate="no">modelId</code>.</p></div>`;
    case "use-other-id":
      return `<div class="verdict verdict-unknown"><p class="verdict-title">Use a different ID from ${r}</p><p>The model is available, but not under the ID you have. Call it with the ID below.</p></div>`;
    case "unavailable":
      return `<div class="verdict verdict-refused"><p class="verdict-title">Not callable from ${r}</p><p>The details below say why, and where it is available.</p></div>`;
    default:
      return `<div class="verdict verdict-refused"><p class="verdict-title">Not a Bedrock ID the catalog knows</p><p>Check the spelling. The closest catalog IDs are below, if there are any.</p></div>`;
  }
}

export function renderBedrock(state: BedrockState, today?: string): BedrockOutput {
  const errors: Record<string, string> = {};
  const account = state.accountId.trim();
  if (account && !/^\d{12}$/.test(account)) errors.accountId = "An AWS account ID is exactly 12 digits.";
  const project = state.projectArn.trim();
  if (project && !/^arn:aws(-[a-z-]+)?:bedrock:[a-z0-9-]+:\d{12}:project\/\S+$/.test(project)) {
    errors.projectArn = "A project ARN looks like arn:aws:bedrock:REGION:ACCOUNT:project/ID.";
  }

  if (state.input.trim() === "") {
    return {
      html: `<div class="empty"><p class="empty-title">Paste something to start</p><p>A model ID, an inference profile ID, an ARN or the whole error message all work.</p></div>`,
      needsApplicationSource: false,
      errors,
    };
  }

  const opts = { ...(today ? { today } : {}), applicationSource: state.applicationSource.trim() || undefined };
  const res = resolve(state.input, state.region, opts);
  const needsApplicationSource = res.parsed.kind === "application-inference-profile-arn";
  const explained = res.parsed.fromText ? explainError(state.input, state.region, today ? { today } : {}) : undefined;
  const iamError = explained && (explained.code === "iam-not-authorized" || explained.code === "scp-explicit-deny");

  // The ARN-Region warning compares the ARN with the chosen Region. For an IAM error
  // the ARN is the resource being refused, often in a destination Region, so skip it.
  const notes = res.notes.filter((n) => !(iamError && n.text.startsWith("The ARN is for")));

  const parts: string[] = [verdict(res)];

  if (explained && explained.code !== "unrecognised") {
    parts.push(`<section class="out-block explain" aria-labelledby="explain-title">
  <h3 class="out-title" id="explain-title">What the error means</h3>
  <div class="diag diag-error">
    <h4 class="diag-title">${esc(explained.title)}</h4>
    <p>${esc(explained.meaning)} ${refs(explained.facts)}</p>
    <ul class="fix-list">${explained.fix.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
  </div>
</section>`);
  }

  const model = res.model;
  const rows: string[] = [];
  rows.push(
    `<div><dt>You entered</dt><dd>${esc(res.kindLabel)}${model ? `: ${esc(model.name)} <span class="muted">(${esc(model.provider)})</span>` : ""}${
      res.parsed.fromText ? ` <span class="muted">found in the text you pasted</span>` : ""
    }${res.parsed.id && res.parsed.kind !== "unknown" ? `<br><code translate="no" class="wrap-any">${esc(res.parsed.arn ?? res.parsed.id)}</code>` : ""}</dd></div>`,
  );
  if (res.callWith) {
    rows.push(
      `<div><dt>Call with</dt><dd><div class="callwith"><code translate="no" id="callwith" class="wrap-any">${esc(res.callWith.id)}</code><button type="button" class="copy copy-sm" data-copy="callwith" aria-label="Copy the ID to call with">Copy</button></div><span class="muted">${esc(SCOPE_LABEL[res.callWith.scope])}</span></dd></div>`,
      `<div><dt>Runs in</dt><dd>${destinations(res.callWith)}${
        res.callWith.routesInferred ? `<br><span class="muted">Usual routes for this prefix. AWS publishes no table for this model. ${refs(["RT-13"])}</span>` : ""
      }</dd></div>`,
    );
  }
  if (model && res.status === "unavailable" && res.availableFrom.length) {
    rows.push(`<div><dt>Available from</dt><dd class="region-list">${res.availableFrom.map((r) => `<code translate="no" class="rc">${esc(r)}</code>`).join(" ")}</dd></div>`);
  }
  if (model) {
    rows.push(
      `<div><dt>Model card</dt><dd><a href="${esc(model.sourceUrl)}">AWS model card for ${esc(model.name)}</a><br><span class="muted">${esc(model.lifecycle)}${
        model.eolDate ? `, end of life ${esc(model.eolDate)}` : ""
      }. Data checked on ${esc(model.checkedOn)}.</span></dd></div>`,
    );
  }
  parts.push(`<dl class="facts-list">${rows.join("")}</dl>`);

  if (res.suggestions.length) {
    parts.push(`<div class="out-block"><h3 class="out-title">Closest catalog IDs</h3><ul class="suggest">${res.suggestions
      .map((s) => `<li><button type="button" class="suggest-btn" data-suggest="${esc(s.id)}"><code translate="no">${esc(s.id)}</code></button></li>`)
      .join("")}</ul></div>`);
  }

  if (notes.length) {
    parts.push(`<div class="out-block"><h3 class="out-title">Details</h3><ul class="notes">${notes.map(noteHtml).join("")}</ul></div>`);
  }

  const others = res.options.filter((o) => o.id !== res.callWith?.id);
  if (others.length) {
    parts.push(`<div class="out-block"><h3 class="out-title">Other IDs that work from ${esc(res.region)}</h3><ul class="options">${others
      .map(
        (o) =>
          `<li><code translate="no" class="wrap-any">${esc(o.id)}</code><span class="muted">${esc(SCOPE_LABEL[o.scope])}</span><span class="option-dest">${destinations(o)}</span></li>`,
      )
      .join("")}</ul></div>`);
  }

  if (res.callWith) {
    const iam = iamPolicy(res, { accountId: account || undefined, streaming: state.streaming, projectArn: project || undefined });
    const tabs = [];
    if (iam.policy) {
      tabs.push(
        { id: "bedrock-iam", label: "IAM policy", body: codeBlock({ id: "code-bedrock-iam", label: "policy.json", lang: "json", code: iam.json }) },
        { id: "bedrock-tf", label: "Terraform", body: codeBlock({ id: "code-bedrock-tf", label: "iam.tf", lang: "hcl", code: iam.terraform }) },
      );
    }
    tabs.push({
      id: "bedrock-code",
      label: "Code",
      body: codeBlock({ id: "code-bedrock-snippet", label: SDK_LABELS[state.sdk], code: snippet(state.sdk, res.callWith.id, res.parsed.region || state.region) }),
    });
    parts.push(tabsHtml("bedrock-out", "Output format", tabs));
    if (iam.notes.length) parts.push(`<ul class="notes notes-compact">${iam.notes.map(noteHtml).join("")}</ul>`);
  }

  return { html: parts.join("\n"), needsApplicationSource, errors };
}

export const CATALOG_CHECKED_ON = catalog.checkedOn;
export const CATALOG_MODEL_COUNT = catalog.models.length;

/** Prefix table for the explainer, from the catalog's prefix list (ID-3). */
export function prefixTable(): string {
  const rows = Object.entries(catalog.prefixes)
    .map(([p, name]) => `<tr><td><code translate="no">${esc(p)}.</code></td><td>${esc(name)}</td></tr>`)
    .join("");
  return `<div class="table-wrap" tabindex="0" role="region" aria-label="Inference profile prefixes"><table><thead><tr><th scope="col">Prefix</th><th scope="col">Geography</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
