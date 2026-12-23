// Part C: read the `users[].user.exec` part of a kubeconfig. Hand-written and scoped to that
// shape. It never keeps or shows the values of token, client-key-data, client-certificate-data
// or password: it only reports that those keys are present. Facts: T7, T8, T10, T2, T3, T5, M7.

import type { Finding, Problem } from "./types.ts";

export const SECRET_KEYS = ["token", "client-key-data", "client-certificate-data", "password"] as const;

/** Environment variables whose values are safe and useful to show. Others are shown by name only. */
const SHOWN_ENV = new Set(["AWS_PROFILE", "AWS_REGION", "AWS_DEFAULT_REGION", "AWS_STS_REGIONAL_ENDPOINTS", "AWS_SDK_LOAD_CONFIG"]);

export interface EnvEntry {
  name: string;
  /** Present only for the variables in the allow list. */
  value?: string;
}

export interface KubeUser {
  name?: string;
  hasExec: boolean;
  apiVersion?: string;
  command?: string;
  getToken: boolean;
  clusterName?: string;
  region?: string;
  role?: string;
  profile?: string;
  env: EnvEntry[];
  /** Arguments that are not one of the ones shown. Their values are never shown. */
  otherArgs: number;
}

export interface KubeResult {
  empty: boolean;
  users: KubeUser[];
  /** Secret key names found, each once. Never the values. */
  secrets: string[];
  findings: Finding[];
  problems: Problem[];
}

export interface KubeExpect {
  cluster?: string;
  region?: string;
}

type Node = string | Node[] | { [k: string]: Node };

interface L {
  no: number;
  indent: number;
  text: string;
}

const isMap = (n: Node | undefined): n is { [k: string]: Node } => typeof n === "object" && n !== null && !Array.isArray(n);

/** Replaces the values of secret keys with REMOVED, including block scalars. Used for share links. */
export function redactSecrets(text: string): string {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  const keyRe = new RegExp(`^(\\s*(?:-\\s+)?"?(?:${SECRET_KEYS.join("|")})"?\\s*:)\\s*(.*)$`);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const m = keyRe.exec(line);
    if (!m) {
      out.push(line);
      continue;
    }
    const indent = line.length - line.trimStart().length;
    out.push(`${m[1]} REMOVED${/,\s*$/.test(line) ? "," : ""}`);
    if (/^[|>][+-]?$/.test((m[2] ?? "").trim())) {
      while (i + 1 < lines.length && (lines[i + 1]!.trim() === "" || lines[i + 1]!.length - lines[i + 1]!.trimStart().length > indent)) i++;
    }
  }
  return out.join("\n");
}

/** Names of secret keys present, found by scanning lines so even unreadable YAML is caught. */
export function findSecretKeys(text: string): string[] {
  const found = new Set<string>();
  const re = new RegExp(`(?:^|[\\s,{])"?(${SECRET_KEYS.join("|")})"?\\s*:`, "gm");
  for (const m of text.matchAll(re)) found.add(m[1]!);
  return SECRET_KEYS.filter((k) => found.has(k));
}

const unq = (v: string): string => {
  const s = v.trim();
  if (s.length >= 2 && ((s[0] === '"' && s.endsWith('"')) || (s[0] === "'" && s.endsWith("'")))) return s.slice(1, -1);
  const i = s.search(/\s#/);
  return (i === -1 ? s : s.slice(0, i)).trim();
};

function flow(v: string): Node | undefined {
  const s = v.trim();
  if (!s.startsWith("[") || !s.endsWith("]")) return undefined;
  const inner = s.slice(1, -1).trim();
  if (!inner) return [];
  if (/[{[]/.test(inner)) return undefined;
  return inner.split(",").map(unq);
}

class Reader {
  problems: Problem[] = [];
  private pos = 0;
  constructor(private lines: L[]) {}

  parse(): Node | undefined {
    this.skipBlank();
    const first = this.lines[this.pos];
    if (!first) return undefined;
    const node = this.block(first.indent);
    this.skipBlank();
    while (this.pos < this.lines.length) {
      this.bad(this.lines[this.pos]!, "Unexpected indentation. This line was not read.");
      this.pos++;
      this.skipBlank();
    }
    return node;
  }

  private bad(l: L, reason: string) {
    // The line text is never echoed: a kubeconfig line may hold a secret.
    this.problems.push({ line: l.no, reason });
  }

  private skipBlank() {
    while (this.pos < this.lines.length && (this.lines[this.pos]!.text === "" || this.lines[this.pos]!.text.startsWith("#"))) this.pos++;
  }

  private block(indent: number): Node {
    const l = this.lines[this.pos]!;
    return /^-(\s|$)/.test(l.text) ? this.list(indent) : this.map(indent);
  }

  private list(indent: number): Node[] {
    const out: Node[] = [];
    for (;;) {
      this.skipBlank();
      const l = this.lines[this.pos];
      if (!l || l.indent !== indent || !/^-(\s|$)/.test(l.text)) break;
      const rest = l.text.replace(/^-\s*/, "");
      const width = l.text.length - rest.length;
      if (rest === "") {
        this.pos++;
        this.skipBlank();
        const next = this.lines[this.pos];
        out.push(next && next.indent > indent ? this.block(next.indent) : "");
      } else if (/^[^\s"'[{][^:]*:(\s|$)/.test(rest) || /^["'][^"']*["']\s*:(\s|$)/.test(rest)) {
        // `- key: value` starts a map whose keys line up after the dash.
        this.lines[this.pos] = { no: l.no, indent: indent + width, text: rest };
        out.push(this.map(indent + width));
      } else {
        this.pos++;
        out.push(unq(rest));
      }
    }
    return out;
  }

  private map(indent: number): { [k: string]: Node } {
    const out: { [k: string]: Node } = {};
    for (;;) {
      this.skipBlank();
      const l = this.lines[this.pos];
      if (!l || l.indent !== indent || /^-(\s|$)/.test(l.text)) break;
      const m = /^("[^"]*"|'[^']*'|[^\s:"'][^:]*?)\s*:(?:\s+(.*)|\s*)$/.exec(l.text);
      if (!m) {
        this.bad(l, "Not a `key: value` line. This line was not read.");
        this.pos++;
        continue;
      }
      const key = unq(m[1]!);
      const val = (m[2] ?? "").trim();
      this.pos++;
      if (val === "" || val.startsWith("#")) {
        this.skipBlank();
        const next = this.lines[this.pos];
        if (next && (next.indent > indent || (next.indent === indent && /^-(\s|$)/.test(next.text)))) out[key] = this.block(next.indent);
        else out[key] = "";
      } else if (/^[|>][+-]?$/.test(val)) {
        // Block scalar: skip its lines without keeping them.
        while (this.pos < this.lines.length && (this.lines[this.pos]!.text === "" || this.lines[this.pos]!.indent > indent)) this.pos++;
        out[key] = "(block)";
      } else {
        const f = flow(val);
        if (f) out[key] = f;
        else if (val.startsWith("[") || val.startsWith("{")) {
          this.bad(l, "This value is a flow list or map this tool cannot read. Put it on separate lines.");
          out[key] = "";
        } else out[key] = unq(val);
      }
    }
    return out;
  }
}

function toNode(text: string, problems: Problem[]): Node | undefined {
  const t = text.trim();
  if (t.startsWith("{")) {
    try {
      return JSON.parse(t) as Node;
    } catch {
      problems.push({ reason: "This starts like JSON but is not valid JSON, so none of it was read." });
      return undefined;
    }
  }
  const lines: L[] = text.split(/\r?\n/).map((raw, i) => ({ no: i + 1, indent: raw.length - raw.trimStart().length, text: raw.trim() }));
  if (/^\t/m.test(text)) {
    problems.push({ reason: "The text is indented with tabs. YAML allows only spaces, so it may not be read correctly." });
  }
  const r = new Reader(lines);
  const node = r.parse();
  problems.push(...r.problems);
  return node;
}

const str = (n: Node | undefined): string | undefined => (typeof n === "string" && n !== "" ? n : undefined);

function readUser(item: Node): KubeUser | undefined {
  if (!isMap(item)) return undefined;
  const user = item.user;
  const exec = isMap(user) ? user.exec : undefined;
  const u: KubeUser = { name: str(item.name), hasExec: isMap(exec), getToken: false, env: [], otherArgs: 0 };
  if (!isMap(exec)) return u;
  u.apiVersion = str(exec.apiVersion);
  u.command = str(exec.command);
  const args = Array.isArray(exec.args) ? exec.args.filter((a): a is string => typeof a === "string") : [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    const eq = /^(--[\w-]+)=(.*)$/.exec(a);
    const flag = eq ? eq[1]! : a;
    const takeValue = (): string | undefined => {
      if (eq) return eq[2];
      const v = args[i + 1];
      if (v !== undefined && !v.startsWith("--")) {
        i++;
        return v;
      }
      return undefined;
    };
    if (flag === "get-token") {
      u.getToken = true;
    } else if (flag === "eks") {
      // Part of the get-token command.
    } else if (flag === "--cluster-name") {
      u.clusterName = takeValue();
    } else if (flag === "--region") {
      u.region = takeValue();
    } else if (flag === "--role" || flag === "--role-arn") {
      u.role = takeValue();
    } else if (flag === "--profile") {
      u.profile = takeValue();
    }
  }
  u.otherArgs = countOther(args);
  const env = Array.isArray(exec.env) ? exec.env : [];
  for (const e of env) {
    if (!isMap(e)) continue;
    const name = str(e.name);
    if (!name) continue;
    u.env.push(SHOWN_ENV.has(name) ? { name, value: str(e.value) } : { name });
  }
  return u;
}

function countOther(args: string[]): number {
  let other = 0;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    const eq = /^(--[\w-]+)=/.exec(a);
    const flag = eq ? eq[1]! : a;
    if (flag === "get-token" || flag === "eks") continue;
    if (["--cluster-name", "--region", "--role", "--role-arn", "--profile"].includes(flag)) {
      if (!eq && args[i + 1] !== undefined && !args[i + 1]!.startsWith("--")) i++;
      continue;
    }
    other++;
  }
  return other;
}

const OK_VERSIONS = ["client.authentication.k8s.io/v1", "client.authentication.k8s.io/v1beta1"];

export function readKubeconfig(text: string, expect: KubeExpect = {}): KubeResult {
  const t = text.trim();
  const result: KubeResult = { empty: !t, users: [], secrets: [], findings: [], problems: [] };
  if (!t) return result;
  result.secrets = findSecretKeys(text);
  const root = toNode(text, result.problems);

  let items: Node[] | undefined;
  if (Array.isArray(root)) items = root;
  else if (isMap(root)) {
    if (Array.isArray(root.users)) items = root.users;
    else if (isMap(root.user) || isMap(root.exec)) items = [isMap(root.exec) ? { user: { exec: root.exec } } : root];
  }
  if (!items) {
    if (!result.problems.length) result.problems.push({ reason: "No `users` list found. Paste the `users:` block of your kubeconfig, or the whole file." });
  } else {
    for (const it of items) {
      const u = readUser(it);
      if (u) result.users.push(u);
    }
  }

  const F = result.findings;
  if (result.secrets.length) {
    F.push({
      severity: "warning",
      title: "Your paste contains secrets",
      message: `It has ${result.secrets.map((k) => `\`${k}\``).join(", ")}. Their values are not shown or read here. Remove them before you paste this anywhere else. An EKS kubeconfig should sign in through the \`exec\` block and needs none of them.`,
      facts: ["T8", "T1"],
      inferred: true,
    });
  }

  const cluster = expect.cluster?.trim();
  const region = expect.region?.trim();
  for (const u of result.users) {
    const short = u.name ? u.name.split("/").pop() : undefined;
    const who = short ? `User \`${short}\`` : "A user";
    if (!u.hasExec) {
      F.push({ severity: "info", title: `${who} has no exec block`, message: "This user signs in some other way. EKS kubeconfigs from `aws eks update-kubeconfig` use an `exec` block that runs `aws eks get-token`.", facts: ["T1", "T7"] });
      continue;
    }
    if (!u.apiVersion) {
      F.push({ severity: "warning", title: `${who}: no apiVersion`, message: "The `exec` block has no `apiVersion`. It should be `client.authentication.k8s.io/v1beta1`.", facts: ["T10", "T7"] });
    } else if (u.apiVersion.endsWith("/v1alpha1")) {
      F.push({
        severity: "error",
        title: `${who}: v1alpha1`,
        message: `\`${u.apiVersion}\` is not supported: kubectl accepts only \`client.authentication.k8s.io/v1\` and \`client.authentication.k8s.io/v1beta1\`. Update the AWS CLI and rerun \`aws eks update-kubeconfig --name NAME\`, or change the \`apiVersion\` to \`client.authentication.k8s.io/v1beta1\`.`,
        facts: ["T10", "M7", "T12"],
        inferred: true,
      });
    } else if (!OK_VERSIONS.includes(u.apiVersion)) {
      F.push({
        severity: "error",
        title: `${who}: unsupported apiVersion`,
        message: `\`${u.apiVersion}\` is not one of the supported versions, \`client.authentication.k8s.io/v1\` and \`client.authentication.k8s.io/v1beta1\`.`,
        facts: ["T10"],
      });
    }
    const isAws = u.command === "aws" || /(^|\/)aws(\.exe)?$/.test(u.command ?? "");
    if (u.command && !isAws) {
      F.push({ severity: "info", title: `${who}: command is ${u.command}`, message: "This tool checks only the `aws eks get-token` form that `aws eks update-kubeconfig` writes, so it skips the rest of this block.", facts: ["T7"] });
      continue;
    }
    if (!u.command) {
      F.push({ severity: "warning", title: `${who}: no command`, message: "The `exec` block has no `command`. `update-kubeconfig` writes `command: aws`.", facts: ["T7"] });
    }
    if (isAws && !u.getToken) {
      F.push({ severity: "warning", title: `${who}: no get-token`, message: "The arguments do not include `eks get-token`. That is what `aws eks update-kubeconfig` writes.", facts: ["T7", "T2"] });
    }
    if (u.getToken && !u.clusterName) {
      F.push({
        severity: "error",
        title: `${who}: no --cluster-name`,
        message: "`aws eks get-token` needs `--cluster-name`. The cluster name is signed into the token, so without it the cluster can't accept the token.",
        facts: ["T2", "T3", "T5"],
        inferred: true,
      });
    }
    if (cluster && u.clusterName && u.clusterName !== cluster) {
      F.push({
        severity: "error",
        title: `${who}: a different cluster`,
        message: `The token is signed for \`${u.clusterName}\`, but the cluster you entered is \`${cluster}\`. A token signed with the wrong cluster name is rejected.`,
        facts: ["T3", "T5"],
        inferred: true,
      });
    }
    if (region && u.region && u.region !== region) {
      F.push({
        severity: "error",
        title: `${who}: a different Region`,
        message: `The \`--region\` is \`${u.region}\`, but the Region you entered is \`${region}\`. The token would be signed for a different Region.`,
        facts: ["T8", "T5"],
        inferred: true,
      });
    }
    if (u.role) {
      F.push({
        severity: "info",
        title: `${who}: signs in as a role`,
        message: `\`--role\` makes \`get-token\` assume \`${u.role}\`, so that role (not your own identity) is the one that needs an access entry or \`aws-auth\` mapping. The cluster creator, if a role, needs this same role.`,
        facts: ["T2", "B4"],
      });
    }
    const profile = u.profile ?? u.env.find((e) => e.name === "AWS_PROFILE")?.value;
    if (profile) {
      F.push({
        severity: "info",
        title: `${who}: uses the profile ${profile}`,
        message: `The token is signed with the AWS profile \`${profile}\`, not your default credentials. Compare \`aws sts get-caller-identity --profile ${profile}\` with the identity you meant.`,
        facts: ["T8", "T1", "T6"],
        inferred: true,
      });
    }
  }
  return result;
}
