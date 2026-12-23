// ARN helpers: read the caller, turn an assumed-role session ARN into the IAM role ARN
// that access entries and aws-auth need. Pure. Facts: E2, E3, E4, E5, C4, C5, C6.

import type { Step } from "./types.ts";

export interface ParsedArn {
  partition: string;
  service: string;
  region: string;
  account: string;
  resource: string;
}

export function parseArn(arn: string): ParsedArn | undefined {
  const m = /^arn:(aws[a-z-]*):([a-z0-9-]+):([a-z0-9-]*):(\d{12}|aws|):(.+)$/.exec(arn.trim());
  if (!m) return undefined;
  return { partition: m[1]!, service: m[2]!, region: m[3]!, account: m[4]!, resource: m[5]! };
}

/** Finds the first ARN in pasted text (a bare ARN, or `aws sts get-caller-identity` output). */
export function findArn(text: string, service?: string): string | undefined {
  const re = /arn:aws[a-z-]*:[a-z0-9-]+:[a-z0-9-]*:(?:\d{12}|aws)?:[^\s",'\\}]+/g;
  for (const m of text.matchAll(re)) {
    if (!service || parseArn(m[0])?.service === service) return m[0];
  }
  return undefined;
}

export const SSO_PREFIX = "AWSReservedSSO_";
export const SSO_PATH = "/aws-reserved/sso.amazonaws.com/";

export type CallerKind = "role-session" | "role" | "user" | "other";

export interface Caller {
  ok: boolean;
  error?: string;
  /** The ARN as pasted. */
  inputArn: string;
  kind: CallerKind;
  partition: string;
  account: string;
  roleName?: string;
  /** Path of a role named in an `iam` ARN, like `/team/dev/`. Unknown for assumed-role ARNs. */
  rolePath?: string;
  userName?: string;
  sessionName?: string;
  isSso: boolean;
  isServiceLinked: boolean;
  /** The IAM ARN to use in an access entry. For a session ARN the path is unknown (E3). */
  principalArn?: string;
  /** The IAM ARN to use in aws-auth: no path (C4, C6). */
  authArn?: string;
  notes: Step[];
}

const blank = (inputArn: string, error: string): Caller => ({
  ok: false,
  error,
  inputArn,
  kind: "other",
  partition: "aws",
  account: "",
  isSso: false,
  isServiceLinked: false,
  notes: [],
});

/** Reads `arn:aws:sts::A:assumed-role/ROLE/SESSION`, `arn:aws:iam::A:role/PATH/ROLE` or `arn:aws:iam::A:user/NAME`. */
export function normalizeCaller(text: string): Caller {
  const arn = findArn(text);
  if (!text.trim()) return blank("", "Paste the caller ARN or the output of `aws sts get-caller-identity`.");
  if (!arn) return blank("", "No ARN found. Paste the `Arn` from `aws sts get-caller-identity`, which looks like `arn:aws:sts::111122223333:assumed-role/my-role/session`.");
  const p = parseArn(arn)!;
  const base = { inputArn: arn, partition: p.partition, account: p.account, isSso: false, isServiceLinked: false, notes: [] as Step[] };

  if (p.service === "sts" && p.resource.startsWith("assumed-role/")) {
    const [, roleName, ...rest] = p.resource.split("/");
    if (!roleName) return blank(arn, "The assumed-role ARN has no role name.");
    const isSso = roleName.startsWith(SSO_PREFIX);
    const c: Caller = {
      ...base,
      ok: true,
      kind: "role-session",
      roleName,
      sessionName: rest.join("/") || undefined,
      isSso,
      principalArn: `arn:${p.partition}:iam::${p.account}:role/${roleName}`,
      authArn: `arn:${p.partition}:iam::${p.account}:role/${roleName}`,
    };
    c.notes.push({
      text: `This is a role session. Access entries and \`aws-auth\` use the role, not the session: \`arn:${p.partition}:iam::${p.account}:role/${roleName}\`.`,
      facts: ["E2", "E3", "C6"],
      inferred: true,
    });
    c.notes.push({
      text: "The session ARN hides the role's path. If the role has one, look up the real role ARN in the IAM console before you build an access entry.",
      facts: ["E3"],
      inferred: true,
    });
    if (isSso) {
      c.notes.push({
        text: `IAM Identity Center roles start with \`${SSO_PREFIX}\` and live under \`${SSO_PATH}\`. In \`aws-auth\` the path must be left out. For an access entry, copy the full ARN from the IAM console or \`aws iam get-role\`.`,
        facts: ["C5", "E4", "C4"],
        inferred: true,
      });
    }
    return c;
  }

  if (p.service === "iam" && p.resource.startsWith("role/")) {
    const parts = p.resource.slice("role/".length).split("/");
    const roleName = parts.pop()!;
    const path = parts.length ? `/${parts.join("/")}/` : "/";
    const c: Caller = {
      ...base,
      ok: true,
      kind: "role",
      roleName,
      rolePath: path,
      isSso: roleName.startsWith(SSO_PREFIX) || path.startsWith(SSO_PATH),
      isServiceLinked: path.startsWith("/aws-service-role/"),
      principalArn: arn,
      authArn: `arn:${p.partition}:iam::${p.account}:role/${roleName}`,
    };
    if (c.isSso)
      c.notes.push({
        text: `This is an IAM Identity Center role. In \`aws-auth\` the entry must be \`${c.authArn}\`, without the path. In an access entry, copy the ARN exactly as IAM shows it.`,
        facts: ["C5", "C4", "E4"],
        inferred: true,
      });
    else if (path !== "/")
      c.notes.push({
        text: `This role has the path \`${path}\`. An access entry may include it, an \`aws-auth\` entry may not.`,
        facts: ["E4", "C4", "Q1"],
      });
    return c;
  }

  if (p.service === "iam" && p.resource.startsWith("user/")) {
    const parts = p.resource.slice("user/".length).split("/");
    const userName = parts.pop()!;
    return { ...base, ok: true, kind: "user", userName, principalArn: arn, authArn: arn };
  }

  return blank(
    arn,
    p.resource === "root"
      ? "This is the account root user. Access entries and `aws-auth` take an IAM role or user ARN."
      : "This ARN is not an IAM user, an IAM role or an assumed-role session. Access entries take an IAM role or user ARN.",
  );
}

export interface EntryParts {
  account: string;
  kind: "role" | "user" | "session" | "other";
  name: string;
  path: string;
}

/** Splits any principal ARN into account, kind, name and path. */
export function entryParts(arn: string): EntryParts | undefined {
  const p = parseArn(arn);
  if (!p) return undefined;
  if (p.service === "sts" && p.resource.startsWith("assumed-role/")) {
    return { account: p.account, kind: "session", name: p.resource.split("/")[1] ?? "", path: "/" };
  }
  const m = /^(role|user)\/(.+)$/.exec(p.resource);
  if (p.service !== "iam" || !m) return { account: p.account, kind: "other", name: p.resource, path: "/" };
  const parts = m[2]!.split("/");
  const name = parts.pop()!;
  return { account: p.account, kind: m[1] as "role" | "user", name, path: parts.length ? `/${parts.join("/")}/` : "/" };
}
