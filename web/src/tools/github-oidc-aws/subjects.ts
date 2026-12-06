// Builds the `sub` claim values GitHub sends, per docs/oidc-facts.md
// ("Subject (`sub`) claim formats").

import {
  hasWildcard,
  validateNumericId,
  validateOwner,
  validateRepo,
  validateRowName,
} from "./validate.ts";

export type SubjectFormat = "classic" | "immutable";

export type SubjectRow =
  | { kind: "branch"; name: string }
  | { kind: "tag"; name: string }
  | { kind: "environment"; name: string }
  | { kind: "pull_request" };

export interface RepoRef {
  owner: string;
  repo: string;
  ownerId?: string;
  repoId?: string;
}

export interface Subject {
  sub: string;
  format: SubjectFormat;
  row: SubjectRow;
  /** True when the immutable form is inferred, not shown in GitHub's docs (tag, environment, pull_request). */
  inferred: boolean;
  wildcard: boolean;
}

export interface Warning {
  level: "danger" | "caution";
  message: string;
}

export interface SubjectsResult {
  subjects: Subject[];
  errors: Record<string, string>;
  warnings: Warning[];
}

export const INFERRED_NOTE = "Same pattern, not shown in GitHub's docs";

/** The job-context part after the repository segment. */
export function contextPart(row: SubjectRow): string {
  switch (row.kind) {
    case "branch":
      return `ref:refs/heads/${row.name}`;
    case "tag":
      return `ref:refs/tags/${row.name}`;
    case "environment":
      return `environment:${row.name}`;
    case "pull_request":
      return "pull_request";
  }
}

/**
 * Classic: `OWNER/REPO`. Immutable: `OWNER@OWNER-ID/REPO@REPO-ID`.
 * A wildcard part carries no ID. A repository pattern that doesn't end in `*`
 * gets `@*` so it still matches the `@ID` GitHub appends.
 */
export function repoSegment(ref: RepoRef, format: SubjectFormat): string {
  const owner = ref.owner.trim();
  const repo = ref.repo.trim();
  if (format === "classic") return `${owner}/${repo}`;
  const ownerPart = hasWildcard(owner) ? owner : `${owner}@${(ref.ownerId ?? "").trim()}`;
  let repoPart: string;
  if (!hasWildcard(repo)) repoPart = `${repo}@${(ref.repoId ?? "").trim()}`;
  else repoPart = repo.endsWith("*") ? repo : `${repo}@*`;
  return `${ownerPart}/${repoPart}`;
}

export function buildSub(ref: RepoRef, row: SubjectRow, format: SubjectFormat): string {
  return `repo:${repoSegment(ref, format)}:${contextPart(row)}`;
}

/** Default format: both when IDs are given, classic otherwise (spec, Part A). */
export function defaultFormats(ref: RepoRef): SubjectFormat[] {
  const owner = ref.owner.trim();
  const repo = ref.repo.trim();
  const ownerOk = hasWildcard(owner) || (ref.ownerId ?? "").trim() !== "";
  const repoOk = hasWildcard(repo) || (ref.repoId ?? "").trim() !== "";
  return ownerOk && repoOk && !(hasWildcard(owner) && hasWildcard(repo)) ? ["classic", "immutable"] : ["classic"];
}

export function buildSubjects(ref: RepoRef, rows: SubjectRow[], formats: SubjectFormat[]): SubjectsResult {
  const errors: Record<string, string> = {};
  const warnings: Warning[] = [];

  const ownerErr = validateOwner(ref.owner);
  if (ownerErr) errors.owner = ownerErr;
  const repoErr = validateRepo(ref.repo);
  if (repoErr) errors.repo = repoErr;
  const ownerIdErr = validateNumericId(ref.ownerId ?? "", "owner ID");
  if (ownerIdErr) errors.ownerId = ownerIdErr;
  const repoIdErr = validateNumericId(ref.repoId ?? "", "repository ID");
  if (repoIdErr) errors.repoId = repoIdErr;

  const owner = ref.owner.trim();
  const repo = ref.repo.trim();

  if (formats.includes("immutable")) {
    if (!hasWildcard(owner) && (ref.ownerId ?? "").trim() === "" && !errors.ownerId) {
      errors.ownerId = "The immutable format needs the owner ID.";
    }
    if (!hasWildcard(repo) && (ref.repoId ?? "").trim() === "" && !errors.repoId) {
      errors.repoId = "The immutable format needs the repository ID.";
    }
  }
  if (formats.length === 0) errors.format = "Pick at least one format.";
  if (rows.length === 0) errors.rows = "Add at least one row: a branch, tag, environment or pull requests.";

  rows.forEach((row, i) => {
    if (row.kind === "pull_request") return;
    const err = validateRowName(row.name, row.kind);
    if (err) errors[`row-${i}`] = err;
  });

  if (!errors.owner && hasWildcard(owner)) {
    warnings.push({
      level: "danger",
      message:
        "The owner is a wildcard, so workflows in repositories owned by anyone on GitHub could match. Use your own user or organization name.",
    });
  } else if (!errors.repo && hasWildcard(repo)) {
    warnings.push({
      level: "caution",
      message: formats.includes("immutable")
        ? "The repository is a wildcard, so every matching repository in this owner can assume the role. The immutable form pins the owner ID, which keeps a renamed or recreated owner out."
        : "The repository is a wildcard, so every matching repository in this owner can assume the role. If you can, pin the numeric owner ID with the immutable format so a renamed or recreated owner can't take over the trust.",
    });
  }

  const seen = new Set<string>();
  const subjects: Subject[] = [];
  if (Object.keys(errors).length === 0) {
    for (const format of formats) {
      for (const row of rows) {
        const sub = buildSub(ref, row, format);
        if (seen.has(sub)) continue;
        seen.add(sub);
        subjects.push({
          sub,
          format,
          row,
          inferred: format === "immutable" && row.kind !== "branch",
          wildcard: hasWildcard(sub),
        });
      }
    }
  }
  return { subjects, errors, warnings };
}
