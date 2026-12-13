// HTML string renderers for the OIDC tool. Used by the browser code and at
// build time, so the static page shows the same output JavaScript produces.

import { codeBlock, esc, richText } from "../../shared/html.ts";
import { icon } from "../../shared/icons.ts";
import type { CheckResult, ConditionResult, StatementResult, Tri } from "./checker.ts";
import { buildCli, buildTerraform, buildTrustPolicy, buildWorkflow, policyJson } from "./policy.ts";
import {
  buildSubjects,
  defaultFormats,
  INFERRED_NOTE,
  type RepoRef,
  type SubjectFormat,
  type SubjectRow,
} from "./subjects.ts";
import { validateAccountId, validateRegion, validateRoleName } from "./validate.ts";

// ---------------------------------------------------------------------------
// Generator

export interface GeneratorState extends RepoRef {
  rows: SubjectRow[];
  /** null means "automatic": both when IDs are given, classic otherwise. */
  format: "both" | "classic" | "immutable" | null;
  accountId: string;
  roleName: string;
  region: string;
  providerExists: boolean;
}

export const EXAMPLE_STATE: GeneratorState = {
  owner: "octo-org",
  repo: "octo-repo",
  ownerId: "123456",
  repoId: "456789",
  rows: [{ kind: "branch", name: "main" }],
  format: null,
  accountId: "123456789012",
  roleName: "github-actions-deploy",
  region: "us-east-1",
  providerExists: false,
};

export function formatsFor(state: GeneratorState): SubjectFormat[] {
  if (state.format === "both") return ["classic", "immutable"];
  if (state.format === "classic") return ["classic"];
  if (state.format === "immutable") return ["immutable"];
  return defaultFormats(state);
}

export interface GeneratorOutput {
  errors: Record<string, string>;
  html: string;
}

const ROW_LABEL: Record<SubjectRow["kind"], string> = {
  branch: "Branch",
  tag: "Tag",
  environment: "Environment",
  pull_request: "Pull requests",
};

export function renderGenerator(state: GeneratorState): GeneratorOutput {
  const formats = formatsFor(state);
  const { subjects, errors, warnings } = buildSubjects(state, state.rows, formats);
  const accountErr = validateAccountId(state.accountId);
  if (accountErr) errors.accountId = accountErr;
  const roleErr = validateRoleName(state.roleName);
  if (roleErr) errors.roleName = roleErr;
  const regionErr = validateRegion(state.region);
  if (regionErr) errors.region = regionErr;

  if (Object.keys(errors).length > 0) {
    const count = Object.keys(errors).length;
    return {
      errors,
      html: `<div class="empty" role="status"><p class="empty-title">Fix ${count === 1 ? "one field" : `${count} fields`} to see the output</p><p>The highlighted fields above explain what’s needed.</p></div>`,
    };
  }

  const accountId = state.accountId.trim();
  const roleName = state.roleName.trim();
  const region = state.region.trim();
  const subs = subjects.map((s) => s.sub);
  const anyInferred = subjects.some((s) => s.inferred);

  const warningHtml = warnings
    .map((w) => `<div class="callout callout-${w.level === "danger" ? "bad" : "warn"}" role="note"><p>${esc(w.message)}</p></div>`)
    .join("");

  const subjectItems = subjects
    .map(
      (s, i) => `<li class="subject">
  <div class="subject-meta"><span class="tag">${s.format === "classic" ? "Classic" : "Immutable"}</span><span class="subject-row">${esc(
        ROW_LABEL[s.row.kind],
      )}${s.row.kind === "pull_request" ? "" : ` <code translate="no">${esc(s.row.name)}</code>`}</span><button type="button" class="copy copy-sm" data-copy="sub-${i}" aria-label="Copy ${esc(s.sub)}">Copy</button></div>
  <code translate="no" class="subject-value" id="sub-${i}">${esc(s.sub)}</code>${
        s.inferred ? `\n  <p class="subject-note">${INFERRED_NOTE}</p>` : ""
      }
</li>`,
    )
    .join("");

  const inferredNote = anyInferred
    ? `<p class="fine">Immutable values for tags, environments and pull requests follow the same pattern as branches: only the repository part changes. GitHub’s docs only show a branch example.</p>`
    : "";

  const panels = [
    {
      id: "policy",
      label: "Trust policy",
      body: codeBlock({ id: "code-policy", label: "trust-policy.json", lang: "json", code: policyJson(buildTrustPolicy(accountId, subs)) }),
    },
    {
      id: "terraform",
      label: "Terraform",
      body: codeBlock({
        id: "code-terraform",
        label: "main.tf",
        lang: "hcl",
        code: buildTerraform({ roleName, subs, providerExists: state.providerExists }),
        note: state.providerExists
          ? undefined
          : "Creating the provider without `thumbprint_list` needs AWS provider 5.81 or newer.",
      }),
    },
    {
      id: "cli",
      label: "AWS CLI",
      body: codeBlock({
        id: "code-cli",
        label: "Shell",
        lang: "shell",
        code: buildCli({ accountId, roleName, subs, providerExists: state.providerExists }),
      }),
    },
    {
      id: "workflow",
      label: "Workflow",
      body: codeBlock({
        id: "code-workflow",
        label: ".github/workflows/deploy.yml",
        lang: "yaml",
        code: buildWorkflow({ accountId, roleName, region, rows: state.rows }),
      }),
    },
  ];

  const tabs = panels
    .map(
      (p, i) =>
        `<button type="button" role="tab" id="tab-${p.id}" aria-controls="panel-${p.id}" aria-selected="${i === 0}"${i === 0 ? "" : ' tabindex="-1"'}>${p.label}</button>`,
    )
    .join("");
  const panelHtml = panels
    .map(
      (p) =>
        `<section class="tabpanel" role="tabpanel" id="panel-${p.id}" aria-labelledby="tab-${p.id}" data-tab="${p.id}">
  <h4 class="panel-title">${p.label}</h4>
  ${p.body}
</section>`,
    )
    .join("");

  return {
    errors,
    html: `${warningHtml}
<div class="out-block">
  <h3 class="out-title">Subjects GitHub sends</h3>
  <ul class="subjects">${subjectItems}</ul>
  ${inferredNote}
</div>
<div class="out-block tabs" data-tabs>
  <div class="tablist" role="tablist" aria-label="Output format">${tabs}</div>
  ${panelHtml}
</div>`,
  };
}

/** One editable row of the "what may assume the role" list. */
export function renderRow(row: SubjectRow, index: number): string {
  const name = row.kind === "pull_request" ? "" : row.name;
  const opts = (Object.keys(ROW_LABEL) as SubjectRow["kind"][])
    .map((k) => `<option value="${k}"${k === row.kind ? " selected" : ""}>${ROW_LABEL[k]}</option>`)
    .join("");
  const placeholder = row.kind === "tag" ? "v*" : row.kind === "environment" ? "production" : "main";
  return `<li class="row" data-row>
  <label class="sr-only" for="row-kind-${index}">Row ${index + 1} type</label>
  <select id="row-kind-${index}" data-row-kind>${opts}</select>
  <label class="sr-only" for="row-name-${index}">Row ${index + 1} name</label>
  <input id="row-name-${index}" data-row-name type="text" value="${esc(name)}" placeholder="${placeholder}" autocomplete="off" spellcheck="false"${
    row.kind === "pull_request" ? ' disabled aria-describedby="row-pr-hint"' : ` aria-describedby="err-row-${index}"`
  }>
  <button type="button" class="btn-icon" data-row-remove aria-label="Remove row ${index + 1}" title="Remove row">${icon("x")}</button>
  <p class="field-error" id="err-row-${index}" data-error-for="row-${index}"></p>
</li>`;
}

// ---------------------------------------------------------------------------
// Checker

const TRI_TEXT: Record<Tri, string> = { yes: "Match", no: "No match", unknown: "Unknown" };
const triBadge = (t: Tri, text = TRI_TEXT[t]) => `<span class="tri tri-${t}">${text}</span>`;

function renderCondition(c: ConditionResult): string {
  const values = c.values.map((v) => `<code translate="no">${esc(v)}</code>`).join(" ");
  return `<li class="cond">
  <div class="cond-head">${triBadge(c.result)}<span class="cond-op">${esc(c.operator)}</span></div>
  <div class="cond-body"><div class="cond-key"><code translate="no">${esc(c.key)}</code></div><div class="cond-values">${values || "<em>no values</em>"}</div><p>${richText(c.explanation)}</p></div>
</li>`;
}

function renderStatement(s: StatementResult): string {
  const name = s.sid ? `${esc(s.sid)}` : `Statement ${s.index + 1}`;
  const effect = s.effect === "invalid" ? "Invalid" : s.effect;
  const appliesText = s.applies === "yes" ? "Applies" : s.applies === "no" ? "Doesn’t apply" : "Unknown";
  const rows =
    s.effect === "invalid"
      ? ""
      : `<ul class="checks">
    <li>${triBadge(s.principal.result)}<span><strong>Principal.</strong> ${richText(s.principal.detail)}</span></li>
    <li>${triBadge(s.action.result)}<span><strong>Action.</strong> ${richText(s.action.detail)}</span></li>
  </ul>
  ${s.conditions.length ? `<ul class="conds">${s.conditions.map(renderCondition).join("")}</ul>` : `<p class="fine">No conditions.</p>`}`;
  return `<details class="stmt"${s.applies !== "no" || s.effect === "Allow" ? " open" : ""}>
  <summary><span class="stmt-name">${name}</span><span class="stmt-effect stmt-${effect.toLowerCase()}">${effect}</span>${triBadge(s.applies, appliesText)}</summary>
  <p class="stmt-summary">${esc(s.summary)}</p>
  ${rows}
</details>`;
}

export function renderCheck(result: CheckResult): string {
  if (!result.ok) {
    return `<div class="verdict verdict-unknown" role="alert"><p class="verdict-title">Can’t check this yet</p><p>${esc(result.error ?? "")}</p></div>`;
  }
  const headline =
    result.verdict === "allowed"
      ? { title: "Allowed", text: "IAM would let this token assume the role." }
      : result.verdict === "refused"
        ? { title: "Refused", text: "IAM would refuse this token. That’s the AccessDenied you see in the workflow." }
        : { title: "Can’t tell", text: "The policy uses something this checker doesn’t evaluate. The details below show what." };

  const errors = result.diagnoses.filter((d) => d.severity === "error");
  const others = result.diagnoses.filter((d) => d.severity !== "error");
  const diag = (list: typeof result.diagnoses) =>
    list
      .map(
        (d) => `<article class="diag diag-${d.severity}">
  <h4 class="diag-title">${esc(d.title)}</h4>
  <p>${richText(d.detail)}</p>
  ${d.fixes.map((f) => codeBlock({ label: f.label, code: f.code })).join("")}
</article>`,
      )
      .join("");

  return `<div class="verdict verdict-${result.verdict}"><p class="verdict-title">${headline.title}</p><p>${headline.text}</p></div>
${errors.length ? `<div class="diags"><h3 class="out-title">Why, and how to fix it</h3>${diag(errors)}</div>` : ""}
${others.length ? `<div class="diags"><h3 class="out-title">Worth a look</h3>${diag(others)}</div>` : ""}
<div class="stmts"><h3 class="out-title">Statement by statement</h3>${result.statements.map(renderStatement).join("")}</div>`;
}
