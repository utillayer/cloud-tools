// Build-time HTML for `<!--@render name arg-->` markers in the pages.
// vite.config.ts calls these while transforming each HTML file.

import { footer, header } from "./shared/layout.ts";
import { codeBlock, esc } from "./shared/html.ts";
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
import { EXAMPLE_ERROR as S3_ERROR, EXAMPLE_EVAL as S3_EVAL, renderDecode as renderS3Decode, renderEval as renderS3Eval } from "./tools/s3-access-denied/render.ts";
import { EXAMPLE_CANONICAL as SIG_CANONICAL, EXAMPLE_ERROR as SIG_ERROR, EXAMPLE_URL as SIG_URL, EXAMPLE_YOURS as SIG_YOURS, renderCompare as renderSigCompare, renderDecode as renderSigDecode, renderPresigned as renderSigPresigned } from "./tools/sigv4-signature-mismatch/render.ts";
import { buildTrustPolicy, policyJson } from "./tools/github-oidc-aws/policy.ts";
import { EXAMPLE_STATE, renderGenerator, renderRow } from "./tools/github-oidc-aws/render.ts";

export const renderers: Record<string, (arg: string) => string> = {
  header: (active) => header(active),
  footer: () => footer(),

  "tool-list": () => {
    const live = TOOLS.filter((t) => t.live);
    const soon = TOOLS.filter((t) => !t.live);
    const cards = live
      .map(
        (t) => `<li class="tool-card">
  <a href="/${t.slug}/">
    <span class="tool-problem"><code>${esc(t.problem)}</code></span>
    <span class="tool-name">${esc(t.name)}</span>
    <span class="tool-summary">${esc(t.summary)}</span>
    <span class="tool-go">Open the tool</span>
  </a>
</li>`,
      )
      .join("");
    const later = soon
      .map(
        (t) => `<li class="tool-soon"><span class="tool-name">${esc(t.name)}</span><span class="tool-summary">${esc(t.summary)}</span><span class="tag">Coming soon</span></li>`,
      )
      .join("");
    return `<ul class="tool-cards">${cards}</ul>${later ? `<ul class="tool-soon-list" aria-label="Coming soon">${later}</ul>` : ""}`;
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
