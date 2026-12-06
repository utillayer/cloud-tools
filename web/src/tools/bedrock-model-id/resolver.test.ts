import { describe, expect, it } from "vitest";
import { catalog, findModel } from "./catalog.ts";
import { closestMatches, editDistance } from "./distance.ts";
import { explainError } from "./errors.ts";
import { globalFoundationModelArn, iamPolicy } from "./iam.ts";
import { parse } from "./parse.ts";
import { resolve } from "./resolve.ts";
import { snippet } from "./snippet.ts";

const TODAY = "2026-12-06";
const SONNET_45 = "anthropic.claude-sonnet-4-5-20250929-v1:0";
const APAC_NOVA_LITE_DESTS = ["ap-northeast-1", "ap-northeast-2", "ap-northeast-3", "ap-south-1", "ap-southeast-1", "ap-southeast-2"];

describe("catalog", () => {
  it("has the main providers, each entry dated and sourced", () => {
    const providers = new Set(catalog.models.map((m) => m.provider));
    for (const p of ["Anthropic", "Amazon", "Meta", "Mistral AI", "Cohere", "AI21 Labs", "DeepSeek", "OpenAI", "Qwen"]) {
      expect(providers).toContain(p);
    }
    for (const m of catalog.models) {
      expect(m.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(m.sourceUrl).toMatch(/^https:\/\/docs\.aws\.amazon\.com\/bedrock\//);
    }
  });

  it("every profile ID is a prefix plus its model ID (ID-2)", () => {
    for (const m of catalog.models) for (const p of m.profiles) expect(p.id).toBe(`${p.prefix}.${m.id}`);
  });
});

describe("parse", () => {
  it("recognises foundation model and profile IDs", () => {
    expect(parse("amazon.nova-lite-v1:0")).toMatchObject({ kind: "foundation-model-id", modelId: "amazon.nova-lite-v1:0" });
    expect(parse("apac.amazon.nova-lite-v1:0")).toMatchObject({ kind: "inference-profile-id", prefix: "apac", modelId: "amazon.nova-lite-v1:0" });
    expect(parse("us-gov.openai.gpt-oss-120b-1:0")).toMatchObject({ kind: "inference-profile-id", prefix: "us-gov" });
    expect(parse("global.anthropic.claude-opus-5-5")).toMatchObject({ kind: "inference-profile-id", prefix: "global" });
    expect(parse("openai.gpt-5.4")).toMatchObject({ kind: "foundation-model-id" });
  });

  it("recognises each ARN type", () => {
    expect(parse("arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-pro-v1:0")).toMatchObject({
      kind: "foundation-model-arn",
      region: "us-east-1",
      modelId: "amazon.nova-pro-v1:0",
    });
    expect(parse("arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.anthropic.claude-sonnet-4-6")).toMatchObject({
      kind: "inference-profile-arn",
      prefix: "eu",
      account: "111122223333",
    });
    expect(parse("arn:aws:bedrock:us-east-1:111122223333:provisioned-model/abcdef123456")).toMatchObject({ kind: "provisioned-model-arn" });
  });

  it("recognises an application inference profile ARN", () => {
    const p = parse("arn:aws:bedrock:ap-south-1:111122223333:application-inference-profile/a1b2c3d4e5f6");
    expect(p).toMatchObject({ kind: "application-inference-profile-arn", region: "ap-south-1", account: "111122223333", id: "a1b2c3d4e5f6" });
    const r = resolve(p.input, "ap-south-1", { today: TODAY });
    expect(r.status).toBe("ok");
    expect(r.callWith?.scope).toBe("application");
    expect(r.kindLabel).toBe("Application inference profile ARN");
  });

  it("flags an undocumented prefix", () => {
    expect(parse("sa.amazon.nova-lite-v1:0")).toMatchObject({ kind: "inference-profile-id", prefix: "sa", unknownPrefix: true });
  });

  it("pulls the model ID out of an error message", () => {
    const msg = `An error occurred (ValidationException) when calling the Converse operation: Invocation of model ID ${SONNET_45} with on-demand throughput isn’t supported. Retry your request with the ID or ARN of an inference profile that contains this model.`;
    expect(parse(msg)).toMatchObject({ kind: "foundation-model-id", modelId: SONNET_45, fromText: true });
  });
});

describe("resolve", () => {
  it("Claude foundation ID called on-demand where it needs a profile gives the us. fix", () => {
    const r = resolve(SONNET_45, "us-east-1", { today: TODAY });
    expect(r.status).toBe("use-other-id");
    expect(r.callWith?.id).toBe(`us.${SONNET_45}`);
    expect(r.callWith?.destinations).toEqual(["us-east-1", "us-east-2", "us-west-2"]);
    expect(r.options.map((o) => o.id)).toContain(`global.${SONNET_45}`);
    expect(r.notes[0]?.facts).toContain("ERR-1");
    expect(r.notes[0]?.text).toMatch(/on-demand throughput/);
  });

  it("from ap-south-1 the same Claude model needs the global. profile", () => {
    const r = resolve(SONNET_45, "ap-south-1", { today: TODAY });
    expect(r.status).toBe("use-other-id");
    expect(r.callWith).toMatchObject({ id: `global.${SONNET_45}`, scope: "global", destinations: ["*"] });
  });

  it("an older Claude model in APAC gets the apac. profile (past end of life is reported too)", () => {
    const model = "anthropic.claude-sonnet-4-20250514-v1:0";
    const r = resolve(model, "ap-south-1", { today: "2026-10-01" });
    expect(r.callWith?.id).toBe(`apac.${model}`);
    const later = resolve(model, "ap-south-1", { today: TODAY });
    expect(later.status).toBe("unavailable");
    expect(later.notes.some((n) => n.facts.includes("ERR-6"))).toBe(true);
  });

  it("apac.amazon.nova-lite-v1:0 from ap-south-1 is valid", () => {
    const r = resolve("apac.amazon.nova-lite-v1:0", "ap-south-1", { today: TODAY });
    expect(r.status).toBe("ok");
    expect(r.callWith?.id).toBe("apac.amazon.nova-lite-v1:0");
    expect(r.callWith?.destinations).toEqual(APAC_NOVA_LITE_DESTS);
  });

  it("a profile called from a Region it doesn't serve is rejected with alternatives", () => {
    const r = resolve("jp.anthropic.claude-opus-5-5", "ap-south-1", { today: TODAY });
    expect(r.status).toBe("use-other-id");
    expect(r.callWith?.id).toBe("global.anthropic.claude-opus-5-5");
    expect(r.notes[0]?.text).toMatch(/ap-northeast-1, ap-northeast-3/);
  });

  it("a prefix the model doesn't have is explained", () => {
    const r = resolve("apac.anthropic.claude-opus-5-5", "ap-south-1", { today: TODAY });
    expect(r.notes[0]?.facts).toContain("ERR-2");
    expect(r.callWith?.id).toBe("global.anthropic.claude-opus-5-5");
  });

  it("the bare ID works where the model is In-Region", () => {
    const r = resolve("anthropic.claude-opus-5-5", "eu-west-2", { today: TODAY });
    expect(r.status).toBe("ok");
    expect(r.callWith).toMatchObject({ id: "anthropic.claude-opus-5-5", scope: "in-region", destinations: ["eu-west-2"] });
  });

  it("a typo gets a suggestion", () => {
    const r = resolve("amazon.nova-lite-v1", "us-east-1", { today: TODAY });
    expect(r.status).toBe("unknown");
    expect(r.suggestions[0]?.id).toBe("amazon.nova-lite-v1:0");
    const r2 = resolve("anthropic.claude-sonet-4-5-20250929-v1:0", "us-east-1", { today: TODAY });
    expect(r2.suggestions.map((s) => s.id)).toContain(SONNET_45);
  });

  it("mantle-only models are reported as not callable with Converse", () => {
    const r = resolve("xai.grok-4.3", "us-east-1", { today: TODAY });
    expect(r.status).toBe("unavailable");
    expect(r.notes.some((n) => n.facts.includes("RT-11"))).toBe(true);
  });

  it("marks inferred routes", () => {
    const r = resolve("us.openai.gpt-5.5", "us-east-1", { today: TODAY });
    expect(r.callWith?.routesInferred).toBe(true);
    expect(r.notes.some((n) => n.facts.includes("RT-13"))).toBe(true);
  });

  it("warns when an ARN's Region differs from the chosen Region", () => {
    const r = resolve("arn:aws:bedrock:us-west-2::foundation-model/amazon.nova-lite-v1:0", "us-east-1", { today: TODAY });
    expect(r.notes.some((n) => /us-west-2/.test(n.text) && n.level === "warning")).toBe(true);
  });

  it("rejects a bad Region code", () => {
    expect(resolve("amazon.nova-lite-v1:0", "mumbai", { today: TODAY }).notes[0]?.level).toBe("error");
  });
});

describe("iamPolicy", () => {
  it("apac.amazon.nova-lite-v1:0 from ap-south-1 lists the foundation-model ARNs for every destination", () => {
    const r = resolve("apac.amazon.nova-lite-v1:0", "ap-south-1", { today: TODAY });
    const { policy, json, terraform } = iamPolicy(r, { accountId: "111122223333" });
    const [profileSt, modelSt] = policy!.Statement;
    expect(profileSt!.Resource).toEqual(["arn:aws:bedrock:ap-south-1:111122223333:inference-profile/apac.amazon.nova-lite-v1:0"]);
    expect(modelSt!.Resource).toEqual(APAC_NOVA_LITE_DESTS.map((d) => `arn:aws:bedrock:${d}::foundation-model/amazon.nova-lite-v1:0`));
    expect(modelSt!.Condition).toEqual({
      StringEquals: { "bedrock:InferenceProfileArn": "arn:aws:bedrock:ap-south-1:111122223333:inference-profile/apac.amazon.nova-lite-v1:0" },
    });
    expect(modelSt!.Action).toEqual(["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"]);
    expect(JSON.parse(json)).toEqual(policy);
    expect(terraform).toContain('data "aws_iam_policy_document" "bedrock_invoke"');
    expect(terraform).toContain('"arn:aws:bedrock:ap-northeast-3::foundation-model/amazon.nova-lite-v1:0"');
    expect(terraform).toContain('variable = "bedrock:InferenceProfileArn"');
  });

  it("global profiles get the three documented statements", () => {
    const r = resolve(`global.${SONNET_45}`, "ap-south-1", { today: TODAY });
    const { policy } = iamPolicy(r, { accountId: "111122223333", streaming: false });
    expect(policy!.Statement).toHaveLength(3);
    expect(policy!.Statement[2]!.Resource).toEqual([globalFoundationModelArn(SONNET_45)]);
    expect(policy!.Statement[2]!.Condition!.StringEquals!["aws:RequestedRegion"]).toBe("unspecified");
    expect(policy!.Statement[0]!.Action).toEqual(["bedrock:InvokeModel"]);
  });

  it("builds the policy for the recommended ID, not the failing one", () => {
    const r = resolve(SONNET_45, "us-east-1", { today: TODAY });
    const { policy } = iamPolicy(r);
    expect(policy!.Statement[0]!.Resource[0]).toBe(`arn:aws:bedrock:us-east-1:ACCOUNT_ID:inference-profile/us.${SONNET_45}`);
  });

  it("uses the aws-us-gov partition in GovCloud", () => {
    const r = resolve("us-gov.openai.gpt-oss-120b-1:0", "us-gov-west-1", { today: TODAY });
    const { policy } = iamPolicy(r, { accountId: "111122223333" });
    expect(policy!.Statement[1]!.Resource.every((a) => a.startsWith("arn:aws-us-gov:bedrock:us-gov-"))).toBe(true);
  });

  it("an application profile with a known source lists the models behind it", () => {
    const arn = "arn:aws:bedrock:ap-south-1:111122223333:application-inference-profile/a1b2c3d4e5f6";
    const r = resolve(arn, "ap-south-1", { today: TODAY, applicationSource: "apac.amazon.nova-lite-v1:0" });
    const { policy } = iamPolicy(r);
    expect(policy!.Statement[0]!.Resource).toEqual([arn]);
    expect(policy!.Statement[1]!.Resource).toHaveLength(APAC_NOVA_LITE_DESTS.length);
  });

  it("returns no policy when nothing can be called", () => {
    expect(iamPolicy(resolve("nope.nothing-here", "us-east-1", { today: TODAY })).policy).toBeNull();
  });
});

describe("snippet", () => {
  it("puts the ID and Region into each SDK snippet", () => {
    for (const sdk of ["js", "python", "cli"] as const) {
      const s = snippet(sdk, "apac.amazon.nova-lite-v1:0", "ap-south-1");
      expect(s).toContain("apac.amazon.nova-lite-v1:0");
      expect(s).toContain("ap-south-1");
    }
    expect(snippet("js", "x.y", "us-east-1")).toContain("ConverseCommand");
    expect(snippet("python", "x.y", "us-east-1")).toContain("client.converse(");
    expect(snippet("cli", "x.y", "us-east-1")).toContain("aws bedrock-runtime converse");
  });
});

describe("explainError", () => {
  it("on-demand throughput error gives the profile to use", () => {
    const e = explainError(
      `ValidationException: Invocation of model ID ${SONNET_45} with on-demand throughput isn't supported. Retry your request with the ID or ARN of an inference profile that contains this model.`,
      "eu-west-1",
      { today: TODAY },
    );
    expect(e.code).toBe("on-demand-not-supported");
    expect(e.fix[0]).toBe(`From eu-west-1, call eu.${SONNET_45}.`);
  });

  it("invalid identifier error suggests the closest match", () => {
    const e = explainError("ValidationException: The provided model identifier is invalid. modelId: amazon.nova-pro-v1", "us-east-1", { today: TODAY });
    expect(e.code).toBe("invalid-model-identifier");
    expect(e.fix[0]).toMatch(/amazon\.nova-pro-v1:0/);
  });

  it("IAM error on a destination-Region model ARN", () => {
    const e = explainError(
      "AccessDeniedException: User: arn:aws:sts::111122223333:assumed-role/app/x is not authorized to perform: bedrock:InvokeModel on resource: arn:aws:bedrock:us-east-2::foundation-model/amazon.nova-lite-v1:0 because no identity-based policy allows the bedrock:InvokeModel action",
    );
    expect(e.code).toBe("iam-not-authorized");
    expect(e.action).toBe("bedrock:InvokeModel");
    expect(e.extracted).toMatchObject({ kind: "foundation-model-arn", region: "us-east-2" });
  });

  it("SCP deny, model access, end of life and throttling", () => {
    expect(explainError("... is not authorized to perform: bedrock:InvokeModel on resource: X with an explicit deny in a service control policy").code).toBe("scp-explicit-deny");
    expect(explainError("AccessDeniedException: You don't have access to the model with the specified model ID.").code).toBe("no-model-access");
    expect(explainError("ResourceNotFoundException: This model version has reached the end of its life.").code).toBe("end-of-life");
    expect(explainError("ThrottlingException: Too many tokens, please wait before trying again.").code).toBe("throttled-or-capacity");
    expect(explainError("something else entirely").code).toBe("unrecognised");
  });
});

describe("distance", () => {
  it("computes edit distance", () => {
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("", "abc")).toBe(3);
  });
  it("finds nothing for unrelated input", () => {
    expect(closestMatches("zzzzzzzzzzzzzzzzzzzzzzzzzzzzzz")).toEqual([]);
    expect(findModel("amazon.nova-lite-v1:0")?.name).toBe("Nova Lite");
  });
});
