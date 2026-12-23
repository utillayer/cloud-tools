// HTML string renderers for the EKS Unauthorized fixer. Used at build time (prerendered
// worked examples) and in the browser. No DOM access here.

import { codeBlock, esc, factRefs, richText } from "../../shared/html.ts";
import { classifyError, type Classified } from "./classify.ts";
import { ACCESS_LABEL, type Access } from "./commands.ts";
import { checkMapping, type FixItem, type MappingInput, type MappingResult, type Match } from "./mapping.ts";
import { readKubeconfig, type KubeResult, type KubeUser } from "./kubeconfig.ts";
import type { Finding, Problem, Step } from "./types.ts";

/** Explainer section for each fact ID in docs/eks-auth-facts.md. */
export function eksAnchor(id: string): string | undefined {
  if (/^(M[1-6]|M9|M10|Q7)$/.test(id)) return "eks-401-403";
  if (/^(M7|M8|T\d+|Q6)$/.test(id)) return "eks-token";
  if (/^(E[2-5]|C[456]|Q1)$/.test(id)) return "eks-path";
  if (/^B\d+$/.test(id)) return "eks-creator";
  if (/^P\d+$/.test(id)) return "eks-policies";
  if (/^X\d+$/.test(id)) return "eks-scope";
  if (/^(N\d+|E\d+|C\d+|Q[2345])$/.test(id)) return "eks-modes";
  return undefined;
}

const refs = (ids: string[]) => factRefs(ids, eksAnchor);
const INFERRED = ' <span class="inferred">Inferred</span>';

const kvList = (rows: [string, string | undefined][]): string => {
  const known = rows.filter(([, v]) => v !== undefined && v !== "");
  return known.length
    ? `<dl class="facts-list">${known.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd><code translate="no" class="wrap-any">${esc(v!)}</code></dd></div>`).join("")}</dl>`
    : "";
};

const stepList = (steps: Step[]): string =>
  `<ol class="steps">${steps.map((s) => `<li><p>${richText(s.text)}${s.inferred ? INFERRED : ""} ${refs(s.facts)}</p></li>`).join("")}</ol>`;

function findingCards(list: Finding[]): string {
  return list
    .map(
      (f) => `<article class="diag diag-${f.severity}">
  <h4 class="diag-title">${richText(f.title)}</h4>
  <p>${richText(f.message)}${f.inferred ? INFERRED : ""} ${refs(f.facts)}</p>
</article>`,
    )
    .join("");
}

function findingBlocks(findings: Finding[], errorTitle = "Why, and how to fix it"): string {
  const errors = findings.filter((f) => f.severity === "error");
  const rest = findings.filter((f) => f.severity !== "error");
  return `${errors.length ? `<div class="diags"><h3 class="out-title">${esc(errorTitle)}</h3>${findingCards(errors)}</div>` : ""}
${rest.length ? `<div class="diags"><h3 class="out-title">Worth a look</h3>${findingCards(rest)}</div>` : ""}`;
}

function problemList(title: string, problems: Problem[], withText: boolean): string {
  if (!problems.length) return "";
  const items = problems
    .slice(0, 30)
    .map(
      (p) =>
        `<li>${p.line !== undefined ? `<strong>Line ${p.line}:</strong> ` : ""}${richText(p.reason)}${withText && p.text ? ` <code translate="no" class="wrap-any">${esc(p.text)}</code>` : ""}</li>`,
    )
    .join("");
  const more = problems.length > 30 ? `<p class="hint">And ${problems.length - 30} more.</p>` : "";
  return `<div class="out-block"><h3 class="out-title">${esc(title)}</h3><ul class="fix-list">${items}</ul>${more}</div>`;
}

// ---------------------------------------------------------------------------
// Part A

export const EXAMPLE_ERROR = `couldn't get current server API group list: the server has asked for the client to provide credentials
error: You must be logged in to the server (Unauthorized)`;

export const EXAMPLE_FORBIDDEN =
  'Error from server (Forbidden): pods is forbidden: User "arn:aws:sts::111122223333:assumed-role/AWSReservedSSO_PlatformDev_1a2b3c4d5e6f7a8b/jane" cannot list resource "pods" in API group "" in the namespace "payments"';

export function renderClassified(d: Classified): string {
  if (d.kind === "empty") {
    return `<div class="empty"><p class="empty-title">Paste an error to read it</p><p>kubectl and AWS CLI output both work. Nothing leaves this page.</p></div>`;
  }
  const rows: [string, string | undefined][] = [];
  if (d.forbidden) {
    const f = d.forbidden;
    rows.push(
      ["Username Kubernetes sees", f.user],
      ["Action", f.verb],
      ["Resource", f.resource],
      ["API group", f.group === undefined ? undefined : f.group === "" ? "(core group, empty)" : f.group],
      ["Scope", f.namespace === undefined ? undefined : f.namespace === "cluster" ? "Cluster-wide" : `Namespace ${f.namespace}`],
    );
  }
  if (d.describe) rows.push(["Identity", d.describe.principal], ["Cluster", d.describe.cluster], ["Region", d.describe.region]);
  if (d.apiVersion) rows.push(["apiVersion in your kubeconfig", d.apiVersion]);
  const list = kvList(rows);
  const cls = d.recognized && d.kind !== "network" ? "refused" : "unknown";
  const status = d.status ? `<span class="tag">${d.status}</span> ` : "";
  return `<div class="verdict verdict-${cls}"><p class="verdict-title">${status}${esc(d.title)}</p><p>${richText(d.meaning)}${d.inferred ? INFERRED : ""}</p></div>
${list ? `<div class="out-block"><h3 class="out-title">What the message says</h3>${list}</div>` : ""}
<div class="out-block"><h3 class="out-title">${d.checklist ? "Checklist, most likely cause first" : "What to do, in order"}</h3>${stepList(d.steps)}</div>`;
}

export const renderDecode = (text: string): string => renderClassified(classifyError(text));

// ---------------------------------------------------------------------------
// Part B

export interface MappingFormState {
  caller: string;
  mode: MappingInput["mode"];
  cluster: string;
  region: string;
  access: Access;
  namespaces: string;
  accessEntries: string;
  awsAuth: string;
}

export const EXAMPLE_MAPPING: MappingFormState = {
  caller: `{
    "UserId": "AROAEXAMPLEID1234567:jane",
    "Account": "111122223333",
    "Arn": "arn:aws:sts::111122223333:assumed-role/AWSReservedSSO_PlatformDev_1a2b3c4d5e6f7a8b/jane"
}`,
  mode: "API_AND_CONFIG_MAP",
  cluster: "payments-prod",
  region: "us-east-1",
  access: "edit",
  namespaces: "payments, checkout",
  accessEntries: `{
    "accessEntries": [
        "arn:aws:iam::111122223333:role/ci-deployer",
        "arn:aws:iam::111122223333:user/ops-admin"
    ]
}`,
  awsAuth: `apiVersion: v1
data:
  mapRoles: |
    - groups:
      - system:bootstrappers
      - system:nodes
      rolearn: arn:aws:iam::111122223333:role/payments-node-group
      username: system:node:{{EC2PrivateDNSName}}
    - groups:
      - k8s-editors
      rolearn: arn:aws:iam::111122223333:role/aws-reserved/sso.amazonaws.com/AWSReservedSSO_PlatformDev_1a2b3c4d5e6f7a8b
      username: platform-dev
kind: ConfigMap
metadata:
  name: aws-auth
  namespace: kube-system`,
};

const MATCH_TRI: Record<Match, [string, string]> = {
  yes: ["yes", "Found"],
  "path-hidden": ["yes", "Probably found"],
  "path-differs": ["no", "Path differs"],
  no: ["no", "Not found"],
};

function fixBlock(items: FixItem[]): string {
  return `<ol class="steps">${items
    .map(
      (it) =>
        `<li><p>${richText(it.text)}${it.inferred ? INFERRED : ""} ${refs(it.facts)}</p>${it.code ? codeBlock({ label: it.code.label, code: it.code.code, lang: it.code.lang }) : ""}</li>`,
    )
    .join("")}</ol>`;
}

export function renderMappingResult(r: MappingResult): string {
  if (r.verdict.kind === "error") {
    return `<div class="verdict verdict-unknown" role="alert"><p class="verdict-title">${esc(r.verdict.title)}</p><p>${richText(r.verdict.text)}</p></div>`;
  }
  const cls = r.verdict.kind === "mapped" ? "allowed" : r.verdict.kind === "missing" ? "refused" : "unknown";
  const c = r.caller;
  const who = kvList([
    ["You pasted", c.inputArn],
    ["Role or user to map", c.principalArn],
    ["In aws-auth (no path)", c.authArn && c.authArn !== c.principalArn ? c.authArn : undefined],
    ["Session name", c.sessionName],
  ]);
  const sources = `<dl class="facts-list">${r.sources
    .map((s) => {
      const [tc, tl] = !s.reads ? ["unknown", "Not read"] : !s.provided ? ["unknown", "Not provided"] : MATCH_TRI[s.match];
      return `<div><dt>${esc(s.name)}</dt><dd><span class="tri tri-${tc}">${tl}</span> ${richText(s.detail)}${s.inferred ? INFERRED : ""} ${refs(s.facts)}</dd></div>`;
    })
    .join("")}</dl>`;
  return `<div class="verdict verdict-${cls}"><p class="verdict-title">${esc(r.verdict.title)}</p><p>${richText(r.verdict.text)}</p></div>
<div class="out-block"><h3 class="out-title">Who you are to the cluster</h3>${who}</div>
<div class="out-block"><h3 class="out-title">What this mode reads</h3><p class="fine">${richText(r.mode.text)} ${refs(r.mode.facts)}</p>${sources}</div>
${findingBlocks(r.findings, "Problems found")}
${r.fix ? `<div class="out-block"><h3 class="out-title">${esc(r.fix.title)}</h3>${fixBlock(r.fix.items)}</div>` : ""}
${r.reminders.length ? `<div class="out-block"><h3 class="out-title">Before you run it</h3>${stepList(r.reminders)}</div>` : ""}
${problemList("Lines in aws-auth it could not read", r.problems.awsAuth, true)}
${problemList("Lines in the access entries it could not read", r.problems.accessEntries, true)}`;
}

export const renderMapping = (s: MappingFormState): string => renderMappingResult(checkMapping(s));

// ---------------------------------------------------------------------------
// Part C

export interface KubeFormState {
  text: string;
  /** Cluster and Region you meant. Empty means use Part B's. */
  cluster: string;
  region: string;
}

export const EXAMPLE_KUBECONFIG: KubeFormState = {
  text: `users:
- name: arn:aws:eks:us-east-1:111122223333:cluster/payments-staging
  user:
    exec:
      apiVersion: client.authentication.k8s.io/v1alpha1
      args:
      - --region
      - eu-west-1
      - eks
      - get-token
      - --cluster-name
      - payments-staging
      command: aws
      env:
      - name: AWS_PROFILE
        value: staging-admin
- name: legacy-admin
  user:
    client-certificate-data: ZXhhbXBsZQ==
    client-key-data: ZXhhbXBsZQ==`,
  cluster: "",
  region: "",
};

function userBlock(u: KubeUser): string {
  const env = u.env.map((e) => (e.value !== undefined ? `${e.name}=${e.value}` : `${e.name} (value not shown)`)).join(", ");
  const rows: [string, string | undefined][] = [
    ["Command", u.command],
    ["apiVersion", u.apiVersion],
    ["Cluster name", u.clusterName],
    ["Region", u.region],
    ["Role", u.role],
    ["Profile", u.profile],
    ["Environment", env || undefined],
    ["Other arguments", u.otherArgs ? `${u.otherArgs} not shown` : undefined],
  ];
  return `<div class="out-block"><h3 class="out-title">${u.name ? `User ${esc(u.name)}` : "User"}</h3>${u.hasExec ? kvList(rows) : `<p class="fine">No <code translate="no">exec</code> block.</p>`}</div>`;
}

export function renderKube(r: KubeResult): string {
  if (r.empty) {
    return `<div class="empty"><p class="empty-title">Paste your kubeconfig to read it</p><p>The <code translate="no">users</code> block is enough. Tokens, keys and passwords are never shown. Nothing leaves this page.</p></div>`;
  }
  const secretFinding = r.findings.find((f) => f.title === "Your paste contains secrets");
  const others = r.findings.filter((f) => f !== secretFinding);
  const hasError = others.some((f) => f.severity === "error");
  const execUsers = r.users.filter((u) => u.hasExec);
  const verdict = hasError
    ? { cls: "refused", title: "Problems found", text: "At least one thing in this kubeconfig will stop the login. Details below." }
    : execUsers.length
      ? { cls: "allowed", title: "Nothing wrong found", text: "The `exec` block looks right for what this tool checks. Compare the identity and cluster with the ones you meant." }
      : { cls: "unknown", title: "No exec user found", text: "No user with an `exec` block was found in what you pasted." };
  const callout = secretFinding
    ? `<div class="callout callout-warn" role="alert"><p class="callout-title">${esc(secretFinding.title)}</p><p>${richText(secretFinding.message)} ${refs(secretFinding.facts)}</p></div>`
    : "";
  return `${callout}<div class="verdict verdict-${verdict.cls}"><p class="verdict-title">${verdict.title}</p><p>${richText(verdict.text)}</p></div>
${r.users.map(userBlock).join("")}
${findingBlocks(others, "Problems found")}
${problemList("Lines it could not read", r.problems, false)}`;
}

export const renderKubeconfig = (s: KubeFormState, partB: { cluster: string; region: string }): string =>
  renderKube(readKubeconfig(s.text, { cluster: s.cluster.trim() || partB.cluster, region: s.region.trim() || partB.region }));

export { ACCESS_LABEL };
