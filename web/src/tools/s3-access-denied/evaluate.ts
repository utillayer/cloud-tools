// Part B: an IAM-like evaluation of an S3 request against an identity policy, a bucket policy
// and (optionally) a KMS key policy. Pure. Facts: docs/s3-access-denied-facts.md.
// Conditions and policy variables are never evaluated: a statement that has one is "maybe".

export interface BlockPublicAccess {
  restrictPublicBuckets?: boolean;
}

export interface EvaluateInput {
  action: string;
  resource: string;
  principalArn: string;
  bucketOwnerAccount: string;
  identityPolicy?: string | object;
  bucketPolicy?: string | object;
  kmsKeyPolicy?: string | object;
  /** Account that owns the KMS key. Defaults to the bucket owner account. */
  kmsKeyAccount?: string;
  sseKms?: boolean | { awsManagedKey?: boolean };
  blockPublicAccess?: boolean | BlockPublicAccess;
  isPublicPrincipal?: boolean;
  /** Informational only: the account that owns the object. */
  objectOwnerAccount?: string;
}

export type Tri = "yes" | "maybe" | "no";

export interface Finding {
  id: string;
  severity: "error" | "warning" | "info";
  title: string;
  message: string;
  facts: string[];
  inferred?: boolean;
}

export interface Trace {
  layer: "identity" | "bucket" | "kms-key" | "kms-identity";
  index: number;
  sid?: string;
  effect: string;
  result: Tri;
  why: string;
}

export interface Evaluation {
  verdict: "allowed" | "denied" | "unknown";
  summary: string;
  sameAccount?: boolean;
  traces: Trace[];
  findings: Finding[];
  error?: string;
}

// ---------------------------------------------------------------------------
// Helpers

const OBJECT_ONLY = new Set(["abortmultipartupload", "listmultipartuploadparts", "restoreobject"]);
export const isObjectAction = (action: string): boolean => {
  const name = action.replace(/^s3:/i, "").toLowerCase();
  return name.includes("object") || OBJECT_ONLY.has(name);
};

function wildcardRegex(pattern: string, flags = ""): RegExp {
  const body = pattern
    .split("")
    .map((c) => (c === "*" ? ".*" : c === "?" ? "." : c.replace(/[.+^${}()|[\]\\]/g, "\\$&")))
    .join("");
  return new RegExp(`^${body}$`, flags + "s");
}
export const wildcardMatch = (pattern: string, value: string, ci = false): boolean =>
  wildcardRegex(pattern, ci ? "i" : "").test(value);

const asList = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

interface Statement {
  Sid?: string;
  Effect?: string;
  Action?: string | string[];
  NotAction?: string | string[];
  Resource?: string | string[];
  NotResource?: string | string[];
  Principal?: unknown;
  NotPrincipal?: unknown;
  Condition?: Record<string, unknown>;
}

function parsePolicy(p: string | object | undefined, label: string): Statement[] | string {
  if (p === undefined) return [];
  let doc: unknown = p;
  if (typeof p === "string") {
    if (!p.trim()) return [];
    try {
      doc = JSON.parse(p);
    } catch {
      return `The ${label} is not valid JSON.`;
    }
  }
  const st = (doc as { Statement?: unknown } | null)?.Statement;
  if (st === undefined) return `The ${label} has no Statement.`;
  return asList(st as Statement | Statement[]).filter((s) => s && typeof s === "object");
}

interface Principal {
  anonymous: boolean;
  arn: string;
  account: string;
  /** The role ARN when the caller is an assumed-role session. */
  roleArn?: string;
  kind: "root" | "user" | "role" | "assumed-role" | "other" | "anonymous";
}

export function parsePrincipal(arn: string, anonymous: boolean): Principal | undefined {
  if (anonymous) return { anonymous: true, arn: "", account: "", kind: "anonymous" };
  const m = /^arn:aws[a-z-]*:(?:iam|sts)::(\d{12}):(root|user\/.+|role\/.+|assumed-role\/([^/]+)\/.+|federated-user\/.+)$/.exec(arn.trim());
  if (!m) return undefined;
  const account = m[1]!;
  const rest = m[2]!;
  const kind = rest === "root" ? "root" : rest.startsWith("user/") ? "user" : rest.startsWith("role/") ? "role" : rest.startsWith("assumed-role/") ? "assumed-role" : "other";
  const partition = arn.split(":")[1]!;
  return { anonymous: false, arn: arn.trim(), account, kind, roleArn: m[3] ? `arn:${partition}:iam::${account}:role/${m[3]}` : undefined };
}

type PrincipalMatch = "yes" | "root" | "no";

function principalValues(p: unknown): string[] | "unsupported" {
  if (p === "*") return ["*"];
  if (p && typeof p === "object") {
    const aws = (p as Record<string, unknown>).AWS;
    return asList(aws as string | string[] | undefined).map(String);
  }
  return "unsupported";
}

function matchPrincipalValue(v: string, p: Principal): PrincipalMatch {
  if (v === "*") return "yes";
  if (p.anonymous) return "no";
  if (/^\d{12}$/.test(v)) return v === p.account ? "root" : "no";
  const root = /^arn:aws[a-z-]*:iam::(\d{12}):root$/.exec(v);
  if (root) return root[1] === p.account ? "root" : "no";
  if (v === p.arn) return "yes";
  if (p.roleArn && (v === p.roleArn || (v.startsWith(`arn:`) && v.endsWith(`/${p.roleArn.split("/").pop()}`) && v.includes(`:${p.account}:role/`)))) return "yes";
  return "no";
}

interface StatementOutcome {
  effect: "Allow" | "Deny" | "invalid";
  result: Tri;
  viaRoot: boolean;
  why: string;
  unconditionalPublic: boolean;
}

interface Ctx {
  action: string;
  resource: string;
  principal: Principal;
  /** Skip the Resource check (KMS: the key ARN is not asked for). */
  skipResource?: boolean;
  usePrincipal: boolean;
}

function evalStatement(s: Statement, ctx: Ctx): StatementOutcome {
  const bad = (why: string): StatementOutcome => ({ effect: "invalid", result: "no", viaRoot: false, why, unconditionalPublic: false });
  if (s.Effect !== "Allow" && s.Effect !== "Deny") return bad("Effect must be Allow or Deny.");
  const effect = s.Effect;
  const reasons: string[] = [];

  // Action
  const actions = asList(s.Action ?? s.NotAction).map(String);
  if (actions.length === 0) return bad("No Action or NotAction.");
  const hitAction = actions.some((a) => wildcardMatch(a, ctx.action, true));
  const actionOk = s.NotAction !== undefined ? !hitAction : hitAction;
  if (!actionOk) {
    return { effect, result: "no", viaRoot: false, unconditionalPublic: false, why: s.NotAction !== undefined ? `NotAction lists ${ctx.action}, so this statement skips it.` : `Action does not include ${ctx.action}.` };
  }
  reasons.push(s.NotAction !== undefined ? `NotAction does not list ${ctx.action}` : "Action matches");

  // Resource
  let variable = false;
  if (!ctx.skipResource) {
    const resources = asList(s.Resource ?? s.NotResource).map(String);
    if (resources.length === 0) return bad("No Resource or NotResource.");
    if (resources.some((r) => r.includes("${"))) variable = true;
    const hitRes = resources.some((r) => wildcardMatch(r, ctx.resource));
    const resOk = s.NotResource !== undefined ? !hitRes : hitRes;
    if (!resOk && !variable) {
      return { effect, result: "no", viaRoot: false, unconditionalPublic: false, why: s.NotResource !== undefined ? "NotResource lists this resource, so the statement skips it." : `Resource does not match ${ctx.resource}.` };
    }
    reasons.push(variable ? "Resource uses a policy variable" : "Resource matches");
  }

  // Principal (resource policies only)
  let viaRoot = false;
  let publicPrincipal = false;
  if (ctx.usePrincipal) {
    if (s.NotPrincipal !== undefined) return { effect, result: "maybe", viaRoot: false, unconditionalPublic: false, why: "NotPrincipal is not evaluated; can't tell." };
    const vals = principalValues(s.Principal);
    if (vals === "unsupported") {
      return { effect, result: "no", viaRoot: false, unconditionalPublic: false, why: "Principal is not an AWS principal (service or federated), so it does not match this caller." };
    }
    const ms = vals.map((v) => matchPrincipalValue(v, ctx.principal));
    publicPrincipal = vals.includes("*");
    if (ms.includes("yes")) reasons.push("Principal matches");
    else if (ms.includes("root")) {
      viaRoot = true;
      reasons.push("Principal is the account root, which only delegates to IAM policies");
    } else return { effect, result: "no", viaRoot: false, unconditionalPublic: false, why: "Principal does not include this caller." };
  }

  const hasCondition = s.Condition !== undefined && Object.keys(s.Condition).length > 0;
  if (hasCondition || variable) {
    return { effect, result: "maybe", viaRoot, unconditionalPublic: false, why: `${reasons.join("; ")}, but it ${hasCondition ? "has a Condition" : "uses a policy variable"}: depends on conditions, can't tell.` };
  }
  return { effect, result: "yes", viaRoot, unconditionalPublic: publicPrincipal && effect === "Allow", why: `${reasons.join("; ")}.` };
}

interface LayerResult {
  provided: boolean;
  deny: Tri;
  /** Allow that grants by itself. */
  allowDirect: Tri;
  /** Allow through the account root principal (needs the identity policy too). */
  allowRoot: Tri;
  publicAllow: Tri;
  traces: Trace[];
}

const better = (a: Tri, b: Tri): Tri => (a === "yes" || b === "yes" ? "yes" : a === "maybe" || b === "maybe" ? "maybe" : "no");
const both = (a: Tri, b: Tri): Tri => (a === "no" || b === "no" ? "no" : a === "yes" && b === "yes" ? "yes" : "maybe");

function evalLayer(
  statements: Statement[] | undefined,
  layer: Trace["layer"],
  ctx: Ctx,
): LayerResult {
  const r: LayerResult = { provided: statements !== undefined, deny: "no", allowDirect: "no", allowRoot: "no", publicAllow: "no", traces: [] };
  (statements ?? []).forEach((s, index) => {
    const o = evalStatement(s, ctx);
    r.traces.push({ layer, index, sid: s.Sid, effect: o.effect === "invalid" ? "Invalid" : o.effect, result: o.result, why: o.why });
    if (o.effect === "Deny") r.deny = better(r.deny, o.result);
    else if (o.effect === "Allow") {
      if (o.viaRoot) r.allowRoot = better(r.allowRoot, o.result);
      else r.allowDirect = better(r.allowDirect, o.result);
      if (o.unconditionalPublic) r.publicAllow = "yes";
    }
  });
  return r;
}

// ---------------------------------------------------------------------------
// Core decision for one action on one resource

interface Decision {
  result: "allowed" | "denied" | "unknown";
  /** Why, in a short phrase. */
  reason: string;
  traces: Trace[];
  /** True when a missing policy (not provided) is what makes the result unknown. */
  missing: boolean;
  identity: LayerResult;
  bucket: LayerResult;
}

function decide(
  action: string,
  resource: string,
  principal: Principal,
  owner: string,
  idStatements: Statement[] | undefined,
  bpStatements: Statement[] | undefined,
  bpa: BlockPublicAccess,
): Decision {
  const idCtx: Ctx = { action, resource, principal, usePrincipal: false };
  const bpCtx: Ctx = { action, resource, principal, usePrincipal: true };
  const identity = principal.anonymous ? evalLayer([], "identity", idCtx) : evalLayer(idStatements, "identity", idCtx);
  const bucket = evalLayer(bpStatements, "bucket", bpCtx);
  const traces = [...identity.traces, ...bucket.traces];
  const out = (result: Decision["result"], reason: string, missing = false): Decision => ({ result, reason, traces, missing, identity, bucket });

  // Block Public Access: RestrictPublicBuckets with a public bucket policy.
  const sameAccount = !principal.anonymous && principal.account === owner;
  if (bpa.restrictPublicBuckets && !sameAccount && bucket.publicAllow !== "no") {
    if (bucket.publicAllow === "yes") return out("denied", "Block Public Access (RestrictPublicBuckets) blocks anonymous and cross-account callers of a public bucket policy. S3 reports it as an explicit deny in a resource-based policy.");
  }

  if (identity.deny === "yes" || bucket.deny === "yes") {
    return out("denied", `An explicit Deny in the ${identity.deny === "yes" ? "identity policy" : "bucket policy"} matches. A Deny always wins.`);
  }
  const denyMaybe = identity.deny === "maybe" || bucket.deny === "maybe";

  if (principal.anonymous) {
    // Only a bucket policy with Principal "*" can allow an unsigned request.
    const a = bucket.publicAllow === "yes" ? "yes" : bucket.allowDirect === "maybe" ? "maybe" : "no";
    if (a === "yes" && !denyMaybe) return out("allowed", 'The bucket policy allows Principal "*".');
    if (a === "no") return bpStatements === undefined ? out("unknown", "Paste the bucket policy: only it can allow an anonymous request.", true) : out("denied", "Nothing in the bucket policy allows an anonymous caller.");
    return out("unknown", "Depends on conditions, can't tell.");
  }

  if (sameAccount) {
    // Either policy is enough, but a bucket policy naming the account root only delegates to the identity policy.
    const allow = better(identity.allowDirect, bucket.allowDirect);
    // A root-principal allow in the bucket policy delegates; it counts only together with an identity allow, which is already `allow`.
    if (allow === "yes" && !denyMaybe) return out("allowed", "Same account: an Allow in the identity policy or the bucket policy is enough, and nothing denies.");
    if (allow === "no") {
      const unprovided = !identity.provided || !bucket.provided;
      if (unprovided) return out("unknown", `Nothing allows it in what you pasted, but the ${!identity.provided ? "identity" : "bucket"} policy was not provided.`, true);
      return out("denied", "Same account, but nothing allows this action on this resource (implicit deny).");
    }
    return out("unknown", "Depends on conditions, can't tell.");
  }

  // Cross account: both sides must allow. The bucket side may be a root principal, the identity side must be a direct allow.
  const bucketSide = better(bucket.allowDirect, bucket.allowRoot);
  const identitySide = identity.allowDirect;
  const allow = both(identitySide, bucketSide);
  if (allow === "yes" && !denyMaybe) return out("allowed", "Cross account: both the requester's identity policy and the bucket policy allow, and nothing denies.");
  if (allow === "no") {
    const missingSide = identitySide === "no" ? (identity.provided ? undefined : "identity") : bucketSide === "no" ? (bucket.provided ? undefined : "bucket") : undefined;
    const noSide = identitySide === "no" ? "requester's identity policy" : "bucket policy";
    if (missingSide) return out("unknown", `Cross account needs both policies; the ${missingSide} policy was not provided.`, true);
    return out("denied", `Cross account needs an Allow in both policies, and the ${noSide} has none (implicit deny).`);
  }
  return out("unknown", "Depends on conditions, can't tell.");
}

// ---------------------------------------------------------------------------
// KMS

function kmsAction(action: string): string | undefined {
  const a = action.replace(/^s3:/i, "").toLowerCase();
  if (a === "getobject" || a === "getobjectversion") return "kms:Decrypt";
  if (a === "putobject") return "kms:GenerateDataKey";
  return undefined;
}

interface KmsResult {
  state: "ok" | "denied" | "unknown";
  message: string;
  traces: Trace[];
}

function evalKms(
  action: string,
  principal: Principal,
  keyAccount: string,
  keyStatements: Statement[] | undefined,
  idStatements: Statement[] | undefined,
): KmsResult {
  const need = action;
  const keyLayer = evalLayer(keyStatements, "kms-key", { action: need, resource: "*", principal, usePrincipal: true, skipResource: true });
  const idLayer = evalLayer(idStatements, "kms-identity", { action: need, resource: "*", principal, usePrincipal: false, skipResource: true });
  const traces = [...keyLayer.traces.filter((t) => t.result !== "no"), ...idLayer.traces.filter((t) => t.result !== "no")];
  if (keyLayer.deny === "yes" || idLayer.deny === "yes") return { state: "denied", message: `An explicit Deny covers ${need}.`, traces };
  const same = principal.account === keyAccount;
  const direct = keyLayer.allowDirect;
  const root = keyLayer.allowRoot;
  const idAllow = idLayer.allowDirect;
  const ok = same ? better(direct, both(root, idAllow)) : both(better(direct, root), idAllow);
  if (ok === "yes") return { state: "ok", message: `The key policy and identity policy together allow ${need}.`, traces };
  if (ok === "maybe") return { state: "unknown", message: `Depends on conditions, can't tell, for ${need}.`, traces };
  if (!keyLayer.provided) return { state: "unknown", message: `Paste the KMS key policy to check ${need}.`, traces };
  const parts: string[] = [];
  if (direct === "no" && root === "no") parts.push("the key policy does not name this caller or its account");
  else if (root !== "no" && direct === "no" && idAllow === "no") parts.push("the key policy only names the account root, so the identity policy must allow it");
  if (idAllow === "no" && (!same || root !== "no" || direct === "no")) parts.push(`the identity policy has no ${need}`);
  return { state: "denied", message: `${need} is not allowed: ${parts.join(" and ") || "no Allow found"}.`, traces };
}

// ---------------------------------------------------------------------------
// Findings

const bucketArnOf = (resource: string): string | undefined => {
  const m = /^(arn:aws[a-z-]*:s3:::[^/]+)(?:\/.*)?$/.exec(resource);
  return m?.[1];
};

function arnMismatchFindings(
  layers: { name: string; statements: Statement[] | undefined; usePrincipal: boolean }[],
  action: string,
  resource: string,
  principal: Principal,
  bucketArn: string,
): Finding[] {
  const objectLevel = isObjectAction(action);
  const alt = objectLevel ? bucketArn : `${bucketArn}/example-key`;
  const out: Finding[] = [];
  for (const layer of layers) {
    (layer.statements ?? []).forEach((s, i) => {
      if (s.Effect !== "Allow") return;
      const base: Ctx = { action, resource, principal, usePrincipal: layer.usePrincipal };
      const here = evalStatement(s, base);
      if (here.result !== "no") return;
      const there = evalStatement(s, { ...base, resource: alt });
      if (there.result === "no" || there.effect !== "Allow") return;
      out.push(
        objectLevel
          ? {
              id: "arn-mismatch", severity: "error", facts: ["R1", "R2"],
              title: "Bucket ARN used for an object action",
              message: `Statement ${i + 1} in the ${layer.name} allows ${action}, but its Resource is the bucket ARN. Object actions need the object ARN: ${bucketArn}/* (the slash and the star matter).`,
            }
          : {
              id: "arn-mismatch", severity: "error", facts: ["R1", "R3"],
              title: "Object ARN used for a bucket action",
              message: `Statement ${i + 1} in the ${layer.name} allows ${action}, but its Resource is an object ARN (${bucketArn}/*). Bucket actions like s3:ListBucket need the bucket ARN: ${bucketArn}.`,
            },
      );
    });
  }
  return out;
}

export function evaluate(input: EvaluateInput): Evaluation {
  const fail = (error: string): Evaluation => ({ verdict: "unknown", summary: error, traces: [], findings: [], error });
  const findings: Finding[] = [];

  const action = input.action.trim();
  if (!/^s3:[A-Za-z*?]+$/.test(action) || action.includes("*") || action.includes("?")) return fail("Enter one S3 action such as s3:GetObject (no wildcards).");
  const resource = input.resource.trim();
  const bucketArn = bucketArnOf(resource);
  if (!bucketArn) return fail("Enter a bucket or object ARN such as arn:aws:s3:::my-bucket/path/file.txt. Access point ARNs are not supported.");
  const anonymous = !!input.isPublicPrincipal;
  const principal = parsePrincipal(input.principalArn, anonymous);
  if (!principal) return fail("Enter the caller's ARN, such as arn:aws:iam::123456789012:role/MyRole or arn:aws:sts::123456789012:assumed-role/MyRole/session, or tick the anonymous option.");
  const owner = input.bucketOwnerAccount.trim();
  if (!/^\d{12}$/.test(owner)) return fail("Enter the 12-digit AWS account ID that owns the bucket.");

  const idParsed = input.identityPolicy === undefined || (typeof input.identityPolicy === "string" && !input.identityPolicy.trim()) ? undefined : parsePolicy(input.identityPolicy, "identity policy");
  const bpParsed = input.bucketPolicy === undefined || (typeof input.bucketPolicy === "string" && !input.bucketPolicy.trim()) ? undefined : parsePolicy(input.bucketPolicy, "bucket policy");
  const kmsParsed = input.kmsKeyPolicy === undefined || (typeof input.kmsKeyPolicy === "string" && !input.kmsKeyPolicy.trim()) ? undefined : parsePolicy(input.kmsKeyPolicy, "KMS key policy");
  for (const p of [idParsed, bpParsed, kmsParsed]) if (typeof p === "string") return fail(p);
  const idSt = idParsed as Statement[] | undefined;
  const bpSt = bpParsed as Statement[] | undefined;
  const kmsSt = kmsParsed as Statement[] | undefined;

  const bpa: BlockPublicAccess = typeof input.blockPublicAccess === "object" ? input.blockPublicAccess : input.blockPublicAccess ? { restrictPublicBuckets: true } : {};
  const sameAccount = !anonymous && principal.account === owner;

  // The request itself names the wrong level of ARN for the action.
  const objectLevel = isObjectAction(action);
  const resourceIsObject = resource.length > bucketArn.length + 1 && resource[bucketArn.length] === "/";
  if (objectLevel && !resourceIsObject) {
    findings.push({ id: "request-arn", severity: "warning", facts: ["R2"], title: "Resource is a bucket ARN", message: `${action} acts on an object, so the resource to check is ${bucketArn}/KEY, not the bucket ARN.` });
  } else if (!objectLevel && resourceIsObject) {
    findings.push({ id: "request-arn", severity: "warning", facts: ["R1"], title: "Resource is an object ARN", message: `${action} acts on the bucket, so the resource to check is ${bucketArn}, not an object ARN.` });
  }

  const main = decide(action, resource, principal, owner, idSt, bpSt, bpa);
  const traces = [...main.traces];
  let verdict: Evaluation["verdict"] = main.result;
  let summary = main.reason;

  // Detector: bucket ARN vs object ARN.
  findings.push(
    ...arnMismatchFindings(
      [
        { name: "identity policy", statements: idSt, usePrincipal: false },
        { name: "bucket policy", statements: bpSt, usePrincipal: true },
      ],
      action, resource, principal, bucketArn,
    ),
  );

  // Detector: Principal root vs role, and wildcard in Principal ARN.
  (bpSt ?? []).forEach((s, i) => {
    if (s.Effect !== "Allow") return;
    const vals = principalValues(s.Principal);
    if (vals === "unsupported") return;
    for (const v of vals) {
      if (v !== "*" && /[*?]/.test(v)) {
        findings.push({ id: "principal-wildcard", severity: "error", facts: ["E7"], title: "Wildcard inside a Principal", message: `Statement ${i + 1} uses ${v} as Principal. A wildcard can't match part of a principal ARN. Name the exact ARN, or use "*" with a Condition.` });
      }
    }
    const root = vals.some((v) => matchPrincipalValue(v, principal) === "root");
    const direct = vals.some((v) => matchPrincipalValue(v, principal) === "yes");
    if (root && !direct && main.result !== "allowed") {
      findings.push({
        id: "principal-root", severity: "warning", facts: ["E5", "E3"],
        title: "Principal is the account root, not the role",
        message: `Statement ${i + 1} names the account root (or just the account ID). That does not grant anything by itself: ${sameAccount ? "this caller's identity policy must also allow the action, or the bucket policy must name the caller's user or role ARN" : "the caller's identity policy in its own account must also allow the action"}.`,
      });
    }
  });

  // Detector: missing ListBucket means 403 instead of 404.
  if (action.toLowerCase() === "s3:getobject" && !anonymous) {
    const lb = decide("s3:ListBucket", bucketArn, principal, owner, idSt, bpSt, bpa);
    if (lb.result === "denied") {
      findings.push({
        id: "missing-listbucket", severity: main.result === "allowed" ? "warning" : "info", facts: ["R4", "R3"],
        title: "No s3:ListBucket, so a missing object also shows as 403",
        message: `This caller can't s3:ListBucket on ${bucketArn}. S3 then returns 403 Access Denied, not 404 Not Found, when the key doesn't exist. If the policies above look right, check the key name and region first. Add s3:ListBucket on the bucket ARN to see 404.`,
      });
    }
  }

  // KMS.
  if (input.sseKms) {
    const needed = kmsAction(action);
    const awsManaged = typeof input.sseKms === "object" && input.sseKms.awsManagedKey;
    if (needed) {
      if (awsManaged) {
        if (!sameAccount) {
          findings.push({ id: "kms-managed", severity: "error", facts: ["K4"], title: "AWS managed key and a caller from another account", message: "Objects encrypted with the AWS managed key aws/s3 can only be read by principals in the account that owns the key. Re-encrypt with a customer managed key and grant the other account." });
          if (verdict === "allowed") { verdict = "denied"; summary = "S3 permissions allow it, but the object is encrypted with aws/s3 and the caller is in another account."; }
        }
      } else {
        const keyAccount = input.kmsKeyAccount?.trim() || owner;
        const k = evalKms(needed, principal, keyAccount, kmsSt, idSt);
        traces.push(...k.traces);
        if (k.state === "denied") {
          findings.push({ id: "kms-missing", severity: "error", facts: ["K2", "K3", "K6"], title: `${needed} is missing`, message: `${k.message} S3 also needs this on the KMS key for SSE-KMS objects; without it the request is refused even when S3 permissions are right.`, inferred: true });
          if (verdict === "allowed") { verdict = "denied"; summary = `S3 permissions allow it, but KMS refuses: ${k.message}`; }
        } else if (k.state === "unknown") {
          findings.push({ id: "kms-unknown", severity: "warning", facts: ["K2", "K3"], title: "KMS permission not confirmed", message: `${k.message} For SSE-KMS the caller needs ${needed} on the key.` });
          if (verdict === "allowed") { verdict = "unknown"; summary = `S3 permissions allow it. KMS could not be confirmed: ${k.message}`; }
        }
      }
    }
  }

  if (input.objectOwnerAccount && input.objectOwnerAccount.trim() && input.objectOwnerAccount.trim() !== owner) {
    findings.push({ id: "object-owner", severity: "warning", facts: ["E4", "A2", "A3"], title: "Object owned by another account", message: "Allow statements in the bucket policy apply only to objects owned by the bucket owner's account. Deny statements apply to all objects. Access to this object can only be granted through its ACL, unless you switch to Bucket owner enforced or copy the object." });
  }

  // Conditions note.
  if (traces.some((t) => t.result === "maybe")) {
    findings.push({ id: "conditions", severity: "info", facts: ["E10"], title: "Some statements depend on conditions", message: "This tool does not evaluate Condition blocks or policy variables. Statements marked Can't tell could change the answer.", inferred: true });
  }

  return { verdict, summary, sameAccount, traces, findings };
}
