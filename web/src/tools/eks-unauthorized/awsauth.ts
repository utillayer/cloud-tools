// Parser for the aws-auth ConfigMap. Hand-written and small on purpose: it reads only the
// aws-auth shape (data.mapRoles and data.mapUsers, list items with rolearn or userarn,
// username and groups). Anything else is reported in `problems` and never guessed.
// Facts: C2, C3.

import type { Problem } from "./types.ts";

export interface AuthEntry {
  section: "mapRoles" | "mapUsers";
  arn: string;
  /** The key the ARN was under: rolearn or userarn. */
  arnKey: "rolearn" | "userarn";
  username?: string;
  groups: string[];
  /** Line in the block this entry started on, 1-based. */
  line: number;
}

export interface AwsAuth {
  format: "empty" | "yaml" | "json" | "block";
  entries: AuthEntry[];
  problems: Problem[];
  /** True when a mapRoles or mapUsers section (or a bare list) was found. */
  found: boolean;
}

type Section = "mapRoles" | "mapUsers" | "block";

interface BlockLine {
  /** 1-based line number inside the pasted text or decoded string. */
  no: number;
  indent: number;
  text: string;
}

const unquote = (v: string): string => {
  const s = v.trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) return s.slice(1, -1);
  return stripComment(s);
};

function stripComment(v: string): string {
  const i = v.search(/\s#/);
  return (i === -1 ? v : v.slice(0, i)).trim();
}

/** Splits `[a, "b"]` into items. Returns undefined when it is not a flat flow list. */
function flowList(v: string): string[] | undefined {
  const s = stripComment(v.trim());
  if (!s.startsWith("[") || !s.endsWith("]")) return undefined;
  const inner = s.slice(1, -1).trim();
  if (!inner) return [];
  if (/\[|(^|,)\s*\{(?!\{)/.test(inner)) return undefined;
  return inner.split(",").map((x) => unquote(x));
}

function toLines(text: string, firstLine = 1): BlockLine[] {
  return text.split(/\r?\n/).map((raw, i) => ({
    no: firstLine + i,
    indent: raw.length - raw.trimStart().length,
    text: raw.trim(),
  }));
}

const isBlank = (l: BlockLine) => l.text === "" || l.text.startsWith("#");

const KEYS = new Set(["rolearn", "userarn", "username", "groups"]);

/** Parses one block of list items: `- rolearn: ...` with username and groups. */
function parseItems(lines: BlockLine[], section: Section, entries: AuthEntry[], problems: Problem[]): void {
  let cur: { arn?: string; arnKey?: "rolearn" | "userarn"; username?: string; groups: string[]; line: number; keys: Set<string> } | undefined;
  let itemIndent = -1;
  let keyIndent = -1;
  let inGroups = false;

  const finish = () => {
    if (!cur) return;
    if (!cur.arn) {
      problems.push({ line: cur.line, reason: `This entry has no ${section === "mapUsers" ? "userarn" : "rolearn"}, so it is ignored.` });
    } else {
      const want = section === "mapUsers" ? "userarn" : section === "mapRoles" ? "rolearn" : undefined;
      if (want && cur.arnKey !== want) {
        problems.push({ line: cur.line, text: `${cur.arnKey}: ${cur.arn}`, reason: `${section} entries use ${want}, not ${cur.arnKey}. The entry is read as written.` });
      }
      entries.push({
        section: section === "block" ? (cur.arnKey === "userarn" ? "mapUsers" : "mapRoles") : section,
        arn: cur.arn,
        arnKey: cur.arnKey!,
        username: cur.username,
        groups: cur.groups,
        line: cur.line,
      });
    }
    cur = undefined;
  };

  const setKey = (l: BlockLine, body: string) => {
    const m = /^([A-Za-z_][\w-]*)\s*:(?:\s+(.*)|\s*)$/.exec(body);
    if (!m) {
      problems.push({ line: l.no, text: l.text, reason: "Not a `key: value` line. This tool cannot read it." });
      return;
    }
    const key = m[1]!;
    const val = (m[2] ?? "").trim();
    inGroups = false;
    if (!KEYS.has(key)) {
      problems.push({ line: l.no, text: l.text, reason: `\`${key}\` is not read by this tool (it reads rolearn, userarn, username and groups).` });
      return;
    }
    if (cur!.keys.has(key)) {
      problems.push({ line: l.no, text: l.text, reason: `\`${key}\` appears twice in this entry. The later value is used.` });
    }
    cur!.keys.add(key);
    if (key === "groups") {
      if (val === "") inGroups = true;
      else {
        const list = flowList(val);
        if (list) cur!.groups = list;
        else problems.push({ line: l.no, text: l.text, reason: "`groups` must be a list, either one `- name` per line or `[a, b]`." });
      }
    } else if (val === "") {
      problems.push({ line: l.no, text: l.text, reason: `\`${key}\` has no value.` });
    } else if (key === "username") cur!.username = unquote(val);
    else {
      cur!.arn = unquote(val);
      cur!.arnKey = key as "rolearn" | "userarn";
    }
  };

  for (const l of lines) {
    if (isBlank(l)) continue;
    const dash = /^-(?:\s+(.*)|\s*)$/.exec(l.text);
    if (dash) {
      if (itemIndent === -1) itemIndent = l.indent;
      if (inGroups && cur && l.indent > itemIndent) {
        const g = unquote(dash[1] ?? "");
        if (g) cur.groups.push(g);
        else problems.push({ line: l.no, text: l.text, reason: "Empty group name." });
        continue;
      }
      if (l.indent !== itemIndent) {
        problems.push({ line: l.no, text: l.text, reason: "Unexpected indentation for a list item." });
        continue;
      }
      finish();
      cur = { groups: [], line: l.no, keys: new Set() };
      inGroups = false;
      const rest = dash[1] ?? "";
      keyIndent = l.indent + (l.text.length - rest.length);
      if (rest) setKey(l, rest);
      continue;
    }
    if (!cur) {
      problems.push({ line: l.no, text: l.text, reason: "This line is outside any list item. Each entry must start with `- `." });
      continue;
    }
    if (l.indent < keyIndent) {
      problems.push({ line: l.no, text: l.text, reason: "Unexpected indentation. Keys of one entry must line up." });
      continue;
    }
    setKey(l, l.text);
  }
  finish();
}

/** Parses one mapRoles/mapUsers string: a YAML list, or a JSON array. */
function parseSectionText(text: string, section: Section, firstLine: number, entries: AuthEntry[], problems: Problem[]): void {
  const t = text.trim();
  if (!t) return;
  if (t.startsWith("[")) {
    try {
      const arr: unknown = JSON.parse(t);
      if (!Array.isArray(arr)) throw new Error("not an array");
      arr.forEach((item, i) => {
        const o = item as Record<string, unknown>;
        const arnKey = typeof o?.rolearn === "string" ? "rolearn" : typeof o?.userarn === "string" ? "userarn" : undefined;
        if (!o || typeof o !== "object" || !arnKey) {
          problems.push({ line: i + 1, reason: `${section} item ${i + 1} has no rolearn or userarn string, so it is ignored.` });
          return;
        }
        const groups = Array.isArray(o.groups) && o.groups.every((g) => typeof g === "string") ? (o.groups as string[]) : [];
        if (o.groups !== undefined && groups.length !== (o.groups as unknown[])?.length) {
          problems.push({ line: i + 1, reason: `${section} item ${i + 1} has a groups value that is not a list of strings.` });
        }
        entries.push({
          section: section === "mapUsers" ? "mapUsers" : arnKey === "userarn" ? "mapUsers" : "mapRoles",
          arn: o[arnKey] as string,
          arnKey,
          username: typeof o.username === "string" ? o.username : undefined,
          groups,
          line: i + 1,
        });
      });
    } catch {
      problems.push({ line: firstLine, reason: `${section} looks like JSON but is not valid JSON, so none of it was read.` });
    }
    return;
  }
  parseItems(toLines(text, firstLine), section, entries, problems);
}

/** Reads `kubectl get configmap aws-auth -n kube-system -o yaml` or `-o json` output, or a bare mapRoles or mapUsers list. */
export function parseAwsAuth(text: string): AwsAuth {
  const t = text.trim();
  const entries: AuthEntry[] = [];
  const problems: Problem[] = [];
  if (!t) return { format: "empty", entries, problems, found: false };

  if (t.startsWith("{")) {
    let doc: unknown;
    try {
      doc = JSON.parse(t);
    } catch {
      problems.push({ reason: "This starts like JSON but is not valid JSON, so none of it was read. Check for a cut-off paste." });
      return { format: "json", entries, problems, found: false };
    }
    const data = (doc as { data?: Record<string, unknown> }).data;
    let found = false;
    for (const section of ["mapRoles", "mapUsers"] as const) {
      const v = data?.[section];
      if (v === undefined) continue;
      found = true;
      if (typeof v !== "string") {
        problems.push({ reason: `data.${section} is not a string. In a ConfigMap it should hold YAML or JSON text.` });
        continue;
      }
      parseSectionText(v, section, 1, entries, problems);
    }
    if (data?.mapAccounts !== undefined) problems.push({ reason: "`mapAccounts` is not read by this tool." });
    if (!found) problems.push({ reason: "No `data.mapRoles` or `data.mapUsers` found in this JSON." });
    return { format: "json", entries, problems, found };
  }

  const lines = toLines(text);
  const first = lines.find((l) => !isBlank(l));
  if (first?.text.startsWith("-")) {
    parseItems(lines, "block", entries, problems);
    return { format: "block", entries, problems, found: true };
  }

  // YAML ConfigMap: find mapRoles: | and mapUsers: | and read the indented block under each.
  let found = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    const m = /^(mapRoles|mapUsers|mapAccounts):\s*(.*)$/.exec(l.text);
    if (!m) continue;
    const name = m[1] as "mapRoles" | "mapUsers" | "mapAccounts";
    const inline = stripComment(m[2] ?? "");
    if (name === "mapAccounts") {
      problems.push({ line: l.no, text: l.text, reason: "`mapAccounts` is not read by this tool." });
      continue;
    }
    found = true;
    const block: BlockLine[] = [];
    let j = i + 1;
    while (j < lines.length && (lines[j]!.text === "" || lines[j]!.indent > l.indent)) block.push(lines[j++]!);
    if (/^[|>][+-]?$/.test(inline)) {
      const base = Math.min(...block.filter((b) => b.text !== "").map((b) => b.indent), Infinity);
      const dedented = block.map((b) => ({ ...b, indent: b.text === "" ? 0 : b.indent - base }));
      const joined = dedented.map((b) => " ".repeat(b.indent) + b.text).join("\n");
      if (joined.trim().startsWith("[")) parseSectionText(joined, name, block[0]?.no ?? l.no, entries, problems);
      else parseItems(dedented, name, entries, problems);
    } else if (inline === "" && block.length === 0) {
      // Empty section: nothing to read.
    } else if (inline.startsWith("[")) {
      parseSectionText(inline, name, l.no, entries, problems);
    } else {
      problems.push({ line: l.no, text: l.text, reason: `The value of \`${name}\` is not a \`|\` block or a JSON list, so it was not read.` });
    }
    i = j - 1;
  }
  if (!found) {
    problems.push({
      line: first?.no,
      text: first?.text,
      reason: "No `mapRoles` or `mapUsers` found. Paste the output of `kubectl get configmap aws-auth -n kube-system -o yaml`, or the list that starts with `- rolearn:`.",
    });
  }
  return { format: "yaml", entries, problems, found };
}
