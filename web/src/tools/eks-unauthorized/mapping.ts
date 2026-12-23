// Part B: find the missing mapping. Normalizes the caller, checks the sources the
// authentication mode reads, detects traps and writes the fix. Pure.
// Facts: N1 to N10, E1 to E14, C1 to C13, B1 to B6, P1 to P11, Q1. See docs/eks-auth-facts.md.

import { entryParts, normalizeCaller, parseArn, type Caller } from "./arn.ts";
import { parseAwsAuth, type AuthEntry, type AwsAuth } from "./awsauth.ts";
import {
  ACCESS_LABEL,
  associatePolicyCmd,
  authGroup,
  awsAuthSnippet,
  createAccessEntryCmd,
  DEFAULT_CLUSTER,
  eksctlCmd,
  getRoleCmd,
  listAssociatedCmd,
  parseNamespaces,
  POLICY_NAME,
  updateModeCmd,
  type Access,
} from "./commands.ts";
import type { Finding, Problem, Step } from "./types.ts";

export type Mode = "CONFIG_MAP" | "API_AND_CONFIG_MAP" | "API" | "unknown";

export interface MappingInput {
  caller: string;
  mode: Mode;
  cluster: string;
  region: string;
  access: Access;
  namespaces: string;
  accessEntries: string;
  awsAuth: string;
}

export type Match = "yes" | "path-hidden" | "path-differs" | "no";

export interface SourceCheck {
  name: "Access entries" | "aws-auth";
  /** Does the mode read this source? */
  reads: boolean;
  provided: boolean;
  match: Match;
  detail: string;
  facts: string[];
  inferred?: boolean;
}

export interface FixItem {
  text: string;
  facts: string[];
  inferred?: boolean;
  code?: { label: string; code: string; lang: "sh" | "yaml" };
}

export interface MappingResult {
  caller: Caller;
  verdict: { kind: "mapped" | "missing" | "unknown" | "error"; title: string; text: string };
  mode: { text: string; facts: string[] };
  sources: SourceCheck[];
  findings: Finding[];
  fix: { title: string; items: FixItem[] } | undefined;
  reminders: Step[];
  problems: { awsAuth: Problem[]; accessEntries: Problem[] };
}

export interface AccessEntryList {
  provided: boolean;
  arns: string[];
  problems: Problem[];
}

/** Reads ARNs one per line, or the JSON from `aws eks list-access-entries`. */
export function parseAccessEntries(text: string): AccessEntryList {
  const t = text.trim();
  if (!t) return { provided: false, arns: [], problems: [] };
  const problems: Problem[] = [];
  if (t.startsWith("{") || t.startsWith("[")) {
    try {
      const doc: unknown = JSON.parse(t);
      const list = Array.isArray(doc) ? doc : (doc as { accessEntries?: unknown })?.accessEntries;
      if (!Array.isArray(list)) throw new Error("no list");
      const arns: string[] = [];
      list.forEach((v, i) => {
        if (typeof v === "string" && parseArn(v)) arns.push(v);
        else problems.push({ line: i + 1, reason: `Item ${i + 1} is not an ARN, so it is ignored.` });
      });
      return { provided: true, arns, problems };
    } catch {
      return { provided: true, arns: [], problems: [{ reason: "This looks like JSON but has no `accessEntries` list, so nothing was read. Paste the output of `aws eks list-access-entries`, or one ARN per line." }] };
    }
  }
  const arns: string[] = [];
  t.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim().replace(/^[-*]\s+/, "").replace(/^["']|["'],?$|,$/g, "");
    if (!line || line.startsWith("#")) return;
    if (parseArn(line)) arns.push(line);
    else problems.push({ line: i + 1, text: raw.trim(), reason: "Not an ARN, so it is ignored." });
  });
  return { provided: true, arns, problems };
}

/** Does this principal ARN from a mapping source name the caller? */
export function matchArn(entryArn: string, caller: Caller, source: "entry" | "auth"): Match {
  const e = entryParts(entryArn);
  if (!e || !caller.ok || e.account !== caller.account) return "no";
  if (caller.kind === "user") {
    if (e.kind !== "user" || e.name !== caller.userName) return "no";
    return entryArn === caller.inputArn ? "yes" : "path-differs";
  }
  if (e.kind !== "role" || e.name !== caller.roleName) return "no";
  if (source === "auth") return e.path === "/" ? "yes" : "path-differs";
  if (caller.kind === "role") return e.path === caller.rolePath ? "yes" : "path-differs";
  return e.path === "/" ? "yes" : "path-hidden";
}

const best = (ms: Match[]): Match => (["yes", "path-hidden", "path-differs", "no"] as Match[]).find((m) => ms.includes(m)) ?? "no";

const RESERVED = ["system:", "eks:", "aws:", "amazon:", "iam:"];
const reserved = (s: string) => RESERVED.some((p) => s.startsWith(p));
const SESSION_VAR = /\{\{\s*SessionName(?:Raw)?\s*\}\}/;

const MODE_TEXT: Record<Mode, { text: string; facts: string[] }> = {
  CONFIG_MAP: { text: "`CONFIG_MAP` reads only the `aws-auth` ConfigMap. Access entries are not used.", facts: ["N1", "N2"] },
  API_AND_CONFIG_MAP: {
    text: "`API_AND_CONFIG_MAP` reads both access entries and `aws-auth`, which store separate entries. If the same role is in both, the access entry wins.",
    facts: ["N2", "N7"],
  },
  API: { text: "`API` reads only access entries. The `aws-auth` ConfigMap is never read.", facts: ["N2", "N8"] },
  unknown: {
    text: "The mode is not known, so both sources are checked. New clusters made in the console default to `API_AND_CONFIG_MAP`; clusters made with the API, SDKs or CloudFormation default to `CONFIG_MAP`. Other tools may differ, so read the real mode from the cluster.",
    facts: ["N3", "N11"],
  },
};

export function checkMapping(input: MappingInput): MappingResult {
  const caller = normalizeCaller(input.caller);
  const mode = input.mode;
  const entries = parseAccessEntries(input.accessEntries);
  const auth: AwsAuth = parseAwsAuth(input.awsAuth);
  const authProvided = auth.format !== "empty";
  const cluster = input.cluster.trim() || DEFAULT_CLUSTER;
  const region = input.region.trim();
  const namespaces = parseNamespaces(input.namespaces);
  const result: MappingResult = {
    caller,
    verdict: { kind: "error", title: "", text: "" },
    mode: MODE_TEXT[mode],
    sources: [],
    findings: [],
    fix: undefined,
    reminders: [],
    problems: { awsAuth: auth.problems, accessEntries: entries.problems },
  };
  if (!caller.ok) {
    result.verdict = { kind: "error", title: "Can’t check this yet", text: caller.error ?? "" };
    return result;
  }

  const readsEntries = mode !== "CONFIG_MAP";
  const readsAuth = mode !== "API";

  // Matches in each source.
  const entryMatch = best(entries.arns.map((a) => matchArn(a, caller, "entry")));
  const authMatches = auth.entries.map((e) => ({ e, m: matchArn(e.arn, caller, "auth") }));
  const authMatch = best(authMatches.map((x) => x.m));
  const matchedAuth = authMatches.filter((x) => x.m === "yes").map((x) => x.e);

  const entrySource: SourceCheck = {
    name: "Access entries",
    reads: readsEntries,
    provided: entries.provided,
    match: entryMatch,
    facts: ["N2", "E1"],
    detail: !readsEntries
      ? "Not read in this mode."
      : !entries.provided
        ? "Not provided. Paste the output of `aws eks list-access-entries` to check."
        : entryMatch === "yes"
          ? "An access entry names this principal."
          : entryMatch === "path-hidden"
            ? "An access entry has this role's name with a path. The session ARN hides the path, so this is probably the same role."
            : entryMatch === "path-differs"
              ? "An access entry has the same name but a different path, so it names a different role."
              : "No access entry names this principal.",
  };
  if (entryMatch === "path-hidden") {
    entrySource.facts = ["E3", "E4"];
    entrySource.inferred = true;
  }
  const authSource: SourceCheck = {
    name: "aws-auth",
    reads: readsAuth,
    provided: authProvided,
    match: authMatch,
    facts: ["N2", "C3"],
    detail: !readsAuth
      ? "Not read in this mode."
      : !authProvided
        ? "Not provided. Paste the ConfigMap from `kubectl get configmap aws-auth -n kube-system -o yaml` to check. A locked-out user can't run it; ask someone who has access."
        : authMatch === "yes"
          ? "An `aws-auth` entry names this principal."
          : authMatch === "path-differs"
            ? "An `aws-auth` entry has this role's name but with a path in `rolearn`. `aws-auth` can't match it."
            : auth.entries.length === 0 && auth.problems.length
              ? "No entries could be read from the pasted text."
              : "No `aws-auth` entry names this principal.",
  };
  if (authMatch === "path-differs") {
    authSource.facts = ["C4", "Q1"];
  }
  result.sources = [entrySource, authSource];

  // Verdict.
  const usedMatches: Match[] = [];
  if (readsEntries && entries.provided) usedMatches.push(entryMatch);
  if (readsAuth && authProvided) usedMatches.push(authMatch);
  const mapped = usedMatches.some((m) => m === "yes" || m === "path-hidden");
  const allChecked = (!readsEntries || entries.provided) && (!readsAuth || authProvided);
  const anyChecked = usedMatches.length > 0;
  const notProvided = [readsEntries && !entries.provided ? "access entries" : "", readsAuth && !authProvided ? "`aws-auth`" : ""].filter(Boolean).join(" and ");

  if (mapped) {
    const via =
      readsEntries && (entryMatch === "yes" || entryMatch === "path-hidden") ? "an access entry" : "an `aws-auth` entry";
    result.verdict = {
      kind: "mapped",
      title: "Mapped",
      text: `This principal has ${via} in the data you pasted, so the cluster should accept who you are. If you still get \`Unauthorized\`, check the kubeconfig in Part C and that the credentials in use are really this principal. If you get \`Forbidden\`, the mapping works but gives too little access.`,
    };
  } else if (allChecked) {
    result.verdict = {
      kind: "missing",
      title: "Not mapped",
      text: `Nothing in the sources this mode reads names ${caller.principalArn ? `\`${caller.principalArn}\`` : "this principal"}. That matches \`Unauthorized\`. One exception: on a cluster that was set up with \`CONFIG_MAP\`, the principal that created the cluster has admin rights that do not show in \`aws-auth\`.`,
    };
  } else {
    result.verdict = {
      kind: "unknown",
      title: "Can’t tell yet",
      text: `${anyChecked ? "What you pasted has no match, but" : "Nothing to check against:"} ${notProvided} ${notProvided.includes(" and ") ? "were" : "was"} not provided. Paste ${notProvided.includes(" and ") ? "them" : "it"} to get a verdict.`,
    };
  }

  // Findings: notes from the caller, then traps.
  const F = result.findings;
  for (const n of caller.notes) F.push({ severity: "info", title: "About this ARN", message: n.text, facts: n.facts, inferred: n.inferred });

  if (caller.isServiceLinked) {
    F.push({
      severity: "error",
      title: "Service-linked role",
      message: "Access entries do not support service-linked roles. The ARN format `arn:aws:iam::*:role/aws-service-role/*` is not allowed. A person can't log in with one.",
      facts: ["E5"],
    });
  }

  // Traps in the pasted access entries.
  for (const arn of entries.arns) {
    const p = parseArn(arn)!;
    if (p.service === "sts" && p.resource.startsWith("assumed-role/")) {
      const e = entryParts(arn)!;
      F.push({
        severity: "error",
        title: "Session ARN used as an access entry",
        message: `\`${arn}\` is a role session. Access entries can't use the STS session principal. Use the role: \`arn:${p.partition}:iam::${p.account}:role/${e.name}\`.`,
        facts: ["E2", "E3"],
      });
    } else if (/^role\/aws-service-role\//.test(p.resource)) {
      F.push({
        severity: "error",
        title: "Service-linked role in an access entry",
        message: `\`${arn}\` is a service-linked role. Access entries do not support them.`,
        facts: ["E5"],
      });
    }
  }

  // Traps in aws-auth entries.
  const authLabel = (e: AuthEntry) => `\`${e.arn}\``;
  for (const e of auth.entries) {
    const p = parseArn(e.arn);
    const parts = entryParts(e.arn);
    if (!p || !parts) {
      F.push({ severity: "warning", title: "Entry is not an ARN", message: `${authLabel(e)} (line ${e.line}) is not a valid IAM ARN, so it can't match anyone.`, facts: ["C3"] });
      continue;
    }
    if (parts.kind === "session") {
      F.push({
        severity: "error",
        title: "Session ARN in aws-auth",
        message: `${authLabel(e)} is a role session, not a role. Use \`arn:${p.partition}:iam::${p.account}:role/${parts.name}\`.`,
        facts: ["C6", "E2"],
        inferred: true,
      });
    } else if (e.arnKey === "rolearn" && parts.path !== "/") {
      const sso = parts.name.startsWith("AWSReservedSSO_") || parts.path.startsWith("/aws-reserved/sso.amazonaws.com/");
      F.push({
        severity: "error",
        title: "Path in an aws-auth rolearn",
        message: `${authLabel(e)} has a path. \`aws-auth\` does not accept one, so this entry can't match. Use \`arn:${p.partition}:iam::${p.account}:role/${parts.name}\`.${sso ? " IAM Identity Center roles live under `/aws-reserved/sso.amazonaws.com/`; the path must be dropped here." : ""}`,
        facts: sso ? ["C4", "Q1", "C5"] : ["C4", "Q1"],
        inferred: sso,
      });
      if (readsEntries && entries.arns.some((a) => entryParts(a)?.name === parts.name && entryParts(a)?.account === parts.account && entryParts(a)?.path !== "/")) {
        F.push({
          severity: "info",
          title: "Same role in both systems",
          message: `\`${parts.name}\` has a path in an access entry, which is allowed, and in \`aws-auth\`, which is not. Keep the path in the access entry and drop it in \`aws-auth\`.`,
          facts: ["Q1", "E4", "C4"],
        });
      }
    }
    if ((e.username && SESSION_VAR.test(e.username)) || e.groups.some((g) => SESSION_VAR.test(g))) {
      F.push({
        severity: "warning",
        title: "Caller-controlled name in an aws-auth entry",
        message: `${authLabel(e)} uses \`{{SessionName}}\` in its ${e.username && SESSION_VAR.test(e.username) ? "username" : "groups"}. Whoever can assume the role chooses that value. Use it only if you trust every principal that can assume the role.`,
        facts: ["C8", "C7"],
      });
    }
  }

  // aws-auth entries on an API-only cluster.
  if (mode === "API" && authProvided && auth.entries.length > 0) {
    F.push({
      severity: matchedAuth.length ? "error" : "warning",
      title: "aws-auth has no effect in API mode",
      message: `In \`API\` mode \`aws-auth\` is never read.${matchedAuth.length ? " It has an entry for this principal, but that entry does nothing." : ""} Create an access entry instead.`,
      facts: ["N8", "N2"],
    });
  }
  if (mode === "CONFIG_MAP" && entries.provided && entries.arns.length) {
    F.push({
      severity: "warning",
      title: "Access entries are not read in CONFIG_MAP mode",
      message: "These access entries have no effect while the cluster is in `CONFIG_MAP` mode. Change the mode to `API_AND_CONFIG_MAP` for them to count.",
      facts: ["N2", "N4"],
    });
  }

  // What a matching mapping grants.
  for (const e of matchedAuth) {
    if (!readsAuth) break;
    if (e.groups.length === 0) {
      F.push({
        severity: "warning",
        title: "Maps in, but grants nothing",
        message: `${authLabel(e)} has no groups. It should log in, but it gets only API discovery permissions, so real work returns \`Forbidden\`. A mapping needs groups that a role binding names.`,
        facts: ["M2", "P11"],
        inferred: true,
      });
    } else if (!e.groups.includes("system:masters")) {
      F.push({
        severity: "info",
        title: "Groups need a binding",
        message: `${authLabel(e)} maps to ${e.groups.map((g) => `\`${g}\``).join(", ")}. Each group must be the subject of a \`RoleBinding\` or \`ClusterRoleBinding\`. Kubernetes gives no error if none exists, and you get \`Forbidden\`.`,
        facts: ["M2", "C3", "E10"],
        inferred: true,
      });
    }
    const bad = [...(e.username && reserved(e.username) ? [e.username] : []), ...e.groups.filter(reserved)];
    if (bad.length && mode !== "CONFIG_MAP") {
      F.push({
        severity: "info",
        title: "Can't be copied to an access entry as is",
        message: `${authLabel(e)} uses ${bad.map((b) => `\`${b}\``).join(", ")}. Access entries don't accept names starting with ${RESERVED.map((r) => `\`${r}\``).join(", ")}. ${bad.includes("system:masters") ? "For `system:masters`, create a `STANDARD` access entry with no groups and associate `AmazonEKSClusterAdminPolicy` at cluster scope." : ""}`.trim(),
        facts: bad.includes("system:masters") ? ["E8", "E10", "C9", "E13"] : ["E8", "E10"],
      });
    }
  }

  // A matching access entry: the list can't show its policies.
  if (readsEntries && (entryMatch === "yes" || entryMatch === "path-hidden") && caller.principalArn) {
    F.push({
      severity: "info",
      title: "The entry exists, so check what it grants",
      message: `The list shows only ARNs. To see its policies run \`${listAssociatedCmd(cluster, entries.arns.find((a) => matchArn(a, caller, "entry") !== "no") ?? caller.principalArn, region)}\`. An entry with no policy and no groups logs in but gets only API discovery permissions, so you would see \`Forbidden\`, not \`Unauthorized\`.`,
      facts: ["P5", "P11", "E10"],
      inferred: true,
    });
  }
  if (readsEntries && readsAuth && entryMatch === "yes" && authMatch === "yes") {
    F.push({
      severity: "info",
      title: "In both sources",
      message: "This role is in an access entry and in `aws-auth`. The access entry's mapping is the one used.",
      facts: ["N7"],
    });
  }

  // Fix.
  const needsFix = result.verdict.kind !== "mapped";
  const principal = caller.principalArn;
  if (needsFix && principal && !caller.isServiceLinked) {
    const items: FixItem[] = [];
    const policy = POLICY_NAME[input.access];
    const scopeText = input.access === "cluster-admin" || namespaces.length === 0 ? "all namespaces" : `the namespaces ${namespaces.map((n) => `\`${n}\``).join(", ")}`;
    const entryCmds = (): FixItem[] => {
      const out: FixItem[] = [];
      if (caller.isSso || caller.kind === "role-session") {
        out.push({
          text: caller.isSso
            ? "Get the exact role ARN first. IAM Identity Center roles have a path, and an access entry may include it. Copy the `Arn` from the output, and use it below in place of the one shown if it differs."
            : "If this role has a path, the session ARN hid it. Check the role's real ARN first, and use it below in place of the one shown if it differs.",
          facts: caller.isSso ? ["C5", "E3", "E4"] : ["E3", "E4"],
          inferred: true,
          code: { label: "Look up the role ARN", code: getRoleCmd(caller.roleName!), lang: "sh" },
        });
      }
      out.push({
        text: "Create the access entry for the role.",
        facts: ["E11", "E1"],
        code: { label: "Create the access entry", code: createAccessEntryCmd(cluster, principal, region), lang: "sh" },
      });
      out.push({
        text: `Give it ${ACCESS_LABEL[input.access].split(" (")[0]!.toLowerCase()} access on ${scopeText} with \`${policy}\`. Run it again later to change the scope. EKS does not check that the namespaces exist or are spelled right.`,
        facts: ["P2", "P5", "P6"],
        code: { label: "Associate the access policy", code: associatePolicyCmd(cluster, principal, input.access, namespaces, region), lang: "sh" },
      });
      return out;
    };
    const authFix = (): FixItem[] => {
      const group = authGroup(input.access);
      const username = caller.kind === "user" ? caller.userName! : caller.roleName!;
      const arn = caller.authArn!;
      const kind = caller.kind === "user" ? "user" : "role";
      return [
        {
          text: `Or, to stay on \`aws-auth\`, add this entry (the ARN has no path). Access policies can't attach to \`aws-auth\` entries, so access comes from a group${group === "system:masters" ? ": `system:masters` is cluster admin." : `: \`${group}\` needs a \`RoleBinding\` or \`ClusterRoleBinding\` that names it, and EKS does not check that one exists.`}`,
          facts: group === "system:masters" ? ["C3", "C4", "C9", "E13"] : ["C3", "C4", "E10", "E13"],
          code: { label: "aws-auth entry", code: awsAuthSnippet(kind, arn, username, group), lang: "yaml" },
        },
        {
          text: "`eksctl` can add the same mapping without hand editing the ConfigMap.",
          facts: ["C12"],
          code: { label: "Add it with eksctl", code: eksctlCmd(cluster, region, arn, username, group), lang: "sh" },
        },
      ];
    };

    if (mode === "CONFIG_MAP") {
      items.push({
        text: "Switch the cluster to `API_AND_CONFIG_MAP` first, so access entries work. The cluster goes to `UPDATING`, then back to `Active`. This can't be undone: once access entries are on, they can't be turned off.",
        facts: ["N4", "N5", "B6"],
        code: { label: "Change the authentication mode", code: updateModeCmd(cluster, region), lang: "sh" },
      });
      items.push(...entryCmds());
      items.push(...authFix());
    } else if (mode === "API") {
      items.push(...entryCmds());
    } else if (mode === "API_AND_CONFIG_MAP") {
      items.push(...entryCmds());
      items.push(...authFix());
    } else {
      items.push({
        text: "Read the cluster's real authentication mode before you choose. The commands below are for an access entry, which needs `API_AND_CONFIG_MAP` or `API`. On a `CONFIG_MAP` cluster, change the mode first.",
        facts: ["N3", "N11", "N5"],
        inferred: true,
        code: { label: "Change the mode (only if it is CONFIG_MAP)", code: updateModeCmd(cluster, region), lang: "sh" },
      });
      items.push(...entryCmds());
      items.push(...authFix());
    }
    result.fix = { title: mode === "API" ? "The fix for an API cluster" : mode === "CONFIG_MAP" ? "The fix for a CONFIG_MAP cluster" : "The fix", items };
  }

  if (needsFix) {
    result.reminders.push(
      { text: "Someone who still has access has to run the fix: the cluster creator, or any principal that can already manage access entries. If a role created the cluster, assume that role: `aws eks update-kubeconfig --name NAME --role-arn ROLE_ARN`.", facts: ["B1", "B4", "B5"], inferred: true },
      { text: "Locked out of a `CONFIG_MAP`-only cluster? The mode change goes through the EKS API, not the Kubernetes API, so it works without cluster access if you can call `update-cluster-config`.", facts: ["B6"], inferred: true },
      { text: "Access entry changes can take a few seconds to take effect. Wait a moment, then retry.", facts: ["N10"] },
    );
  }

  // Unreadable input is reported, not guessed.
  if (auth.problems.length || entries.problems.length) {
    F.push({
      severity: "warning",
      title: "Some of what you pasted could not be read",
      message: "The lines are listed below. They were not used and nothing was guessed from them.",
      facts: ["C2", "C3"],
    });
  }

  if (input.access === "cluster-admin" && namespaces.length) {
    F.push({ severity: "info", title: "Namespaces ignored", message: "Cluster admin is written with cluster scope, so the namespaces are left out.", facts: ["P2", "P6"] });
  }
  return result;
}
