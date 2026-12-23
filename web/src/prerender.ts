// Build-time HTML for `<!--@render name arg-->` markers in the pages.
// vite.config.ts calls these while transforming each HTML file.

import { footer, header } from "./shared/layout.ts";
import { codeBlock, esc } from "./shared/html.ts";
import { icon, type IconName } from "./shared/icons.ts";
import { TOOLS } from "./tools.ts";
import {
  CATALOG_CHECKED_ON,
  CATALOG_MODEL_COUNT,
  EXAMPLE_STATE as BEDROCK_EXAMPLE,
  EXAMPLES as BEDROCK_EXAMPLES,
  prefixTable,
  regionOptions,
  renderBedrock,
  sdkOptions,
} from "./tools/bedrock-model-id/render.ts";
import {
  behaviorRowsHtml,
  cachePolicyOptions,
  EXAMPLE_PATHS as CF_PATHS,
  EXAMPLE_POLICY as CF_POLICY,
  MANAGED_CHECKED_ON,
  managedPolicyTables,
  originRequestPolicyOptions,
  originTypeOptions,
  renderPaths,
  renderPolicy,
} from "./tools/cloudfront-behavior/render.ts";
import {
  EXAMPLE_ERROR as EKS_ERROR,
  EXAMPLE_KUBECONFIG as EKS_KUBE,
  EXAMPLE_MAPPING as EKS_MAP,
  renderDecode as renderEksDecode,
  renderKubeconfig as renderEksKube,
  renderMapping as renderEksMapping,
} from "./tools/eks-unauthorized/render.ts";
import { ACCESS_LABEL as EKS_ACCESS_LABEL } from "./tools/eks-unauthorized/commands.ts";
import { EXAMPLE_ERROR as S3_ERROR, EXAMPLE_EVAL as S3_EVAL, renderDecode as renderS3Decode, renderEval as renderS3Eval } from "./tools/s3-access-denied/render.ts";
import { EXAMPLE_CANONICAL as SIG_CANONICAL, EXAMPLE_ERROR as SIG_ERROR, EXAMPLE_URL as SIG_URL, EXAMPLE_YOURS as SIG_YOURS, renderCompare as renderSigCompare, renderDecode as renderSigDecode, renderPresigned as renderSigPresigned } from "./tools/sigv4-signature-mismatch/render.ts";
import { buildTrustPolicy, policyJson } from "./tools/github-oidc-aws/policy.ts";
import { EXAMPLE_STATE, renderGenerator, renderRow } from "./tools/github-oidc-aws/render.ts";

/** Keeps the arrow on the same line as the last word of the title. */
function titleWithArrow(name: string): string {
  const cut = name.lastIndexOf(" ");
  const head = cut === -1 ? "" : `${esc(name.slice(0, cut))} `;
  return `${head}<span class="nowrap">${esc(name.slice(cut + 1))}${icon("arrow-right")}</span>`;
}

export const renderers: Record<string, (arg: string) => string> = {
  header: (active) => header(active),
  footer: () => footer(),
  icon: (name) => icon(name as IconName),

  "tool-list": () => {
    const live = TOOLS.filter((t) => t.live);
    const soon = TOOLS.filter((t) => !t.live);
    const rows = live
      .map(
        (t) => `<li>
  <a class="index-row" href="/${t.slug}/">
    <span class="index-main">
      <span class="index-problem">${esc(t.problem)}</span>
      <span class="index-title">${titleWithArrow(t.name)}</span>
    </span>
    <span class="index-summary">${esc(t.summary)}</span>
  </a>
</li>`,
      )
      .join("");
    const later = soon
      .map((t) => `<li><span class="index-title">${esc(t.name)}</span> <span class="index-summary">${esc(t.summary)}</span></li>`)
      .join("");
    return `<ul class="index">${rows}</ul>${later ? `<h3 class="index-later-title">Coming later</h3><ul class="index-later">${later}</ul>` : ""}`;
  },

  "bedrock-count": () => String(CATALOG_MODEL_COUNT),
  "bedrock-checked": () => CATALOG_CHECKED_ON,
  "bedrock-example-input": () => esc(BEDROCK_EXAMPLE.input),
  "bedrock-regions": () => regionOptions(BEDROCK_EXAMPLE.region),
  "bedrock-sdks": () => sdkOptions(BEDROCK_EXAMPLE.sdk),
  "bedrock-examples": () =>
    BEDROCK_EXAMPLES.map((e, i) => `<button type="button" class="link-btn" data-example="${i}">${esc(e.label)}</button>`).join(""),
  "bedrock-output": () => renderBedrock(BEDROCK_EXAMPLE).html,
  "bedrock-prefixes": () => prefixTable(),

  "cf-rows": () => behaviorRowsHtml(CF_PATHS.behaviors),
  "cf-example-paths": () => esc(CF_PATHS.paths),
  "cf-paths-output": () => renderPaths(CF_PATHS),
  "cf-cache-options": () => cachePolicyOptions(CF_POLICY.cachePolicy),
  "cf-orp-options": () => originRequestPolicyOptions(CF_POLICY.originRequestPolicy),
  "cf-origin-options": () => originTypeOptions(CF_POLICY.originType),
  "cf-policy-output": () => renderPolicy(CF_POLICY),
  "cf-checked": () => MANAGED_CHECKED_ON,
  "cf-managed-tables": () => managedPolicyTables(),

  "s3-example-error": () => esc(S3_ERROR),
  "s3-decode-output": () => renderS3Decode(S3_ERROR),
  "s3-example": (field) => esc(String(S3_EVAL[field as keyof typeof S3_EVAL] ?? "")),
  "s3-eval-output": () => renderS3Eval(S3_EVAL),

  "eks-example-error": () => esc(EKS_ERROR),
  "eks-decode-output": () => renderEksDecode(EKS_ERROR),
  "eks-example": (field) => esc(String(EKS_MAP[field as keyof typeof EKS_MAP] ?? "")),
  "eks-mode-options": () =>
    (
      [
        ["CONFIG_MAP", "CONFIG_MAP (aws-auth only)"],
        ["API_AND_CONFIG_MAP", "API_AND_CONFIG_MAP (both)"],
        ["API", "API (access entries only)"],
        ["unknown", "I don’t know"],
      ] as const
    )
      .map(([v, l]) => `<option value="${v}"${v === EKS_MAP.mode ? " selected" : ""}>${esc(l)}</option>`)
      .join(""),
  "eks-access-options": () =>
    Object.entries(EKS_ACCESS_LABEL)
      .map(([v, l]) => `<option value="${v}"${v === EKS_MAP.access ? " selected" : ""}>${esc(l)}</option>`)
      .join(""),
  "eks-mapping-output": () => renderEksMapping(EKS_MAP),
  "eks-example-kube": () => esc(EKS_KUBE.text),
  "eks-kube-output": () => renderEksKube(EKS_KUBE, EKS_MAP),

  "sig-example-error": () => esc(SIG_ERROR),
  "sig-decode-output": () => renderSigDecode(SIG_ERROR),
  "sig-example-url": () => esc(SIG_URL),
  "sig-url-output": () => renderSigPresigned(SIG_URL),
  "sig-example-yours": () => esc(SIG_YOURS),
  "sig-compare-output": () => renderSigCompare(SIG_CANONICAL, SIG_YOURS),

  "oidc-rows": () => EXAMPLE_STATE.rows.map(renderRow).join(""),
  "oidc-output": () => renderGenerator(EXAMPLE_STATE).html,
  "oidc-migration-policy": () =>
    codeBlock({
      label: "Trust policy that accepts both formats",
      lang: "json",
      code: policyJson(
        buildTrustPolicy("123456789012", [
          "repo:octo-org/octo-repo:ref:refs/heads/main",
          "repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main",
        ]),
      ),
    }),
};
