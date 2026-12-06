import { describe, expect, it } from "vitest";
import { buildSub, buildSubjects, contextPart, defaultFormats, repoSegment, type RepoRef } from "./subjects.ts";
import {
  validateAccountId,
  validateNumericId,
  validateOwner,
  validateRegion,
  validateRepo,
  validateRoleName,
  validateRowName,
} from "./validate.ts";

const octo: RepoRef = { owner: "octo-org", repo: "octo-repo", ownerId: "123456", repoId: "456789" };
const human: RepoRef = { owner: "utillayer", repo: "human-only", ownerId: "330753206", repoId: "1469065836" };

describe("contextPart", () => {
  it("builds each job context from the facts table", () => {
    expect(contextPart({ kind: "branch", name: "main" })).toBe("ref:refs/heads/main");
    expect(contextPart({ kind: "tag", name: "v1.2.0" })).toBe("ref:refs/tags/v1.2.0");
    expect(contextPart({ kind: "environment", name: "production" })).toBe("environment:production");
    expect(contextPart({ kind: "pull_request" })).toBe("pull_request");
  });
});

describe("buildSub classic", () => {
  it("branch", () => {
    expect(buildSub(octo, { kind: "branch", name: "main" }, "classic")).toBe("repo:octo-org/octo-repo:ref:refs/heads/main");
  });
  it("tag", () => {
    expect(buildSub(octo, { kind: "tag", name: "v1" }, "classic")).toBe("repo:octo-org/octo-repo:ref:refs/tags/v1");
  });
  it("environment", () => {
    expect(buildSub(octo, { kind: "environment", name: "prod" }, "classic")).toBe("repo:octo-org/octo-repo:environment:prod");
  });
  it("pull request", () => {
    expect(buildSub(octo, { kind: "pull_request" }, "classic")).toBe("repo:octo-org/octo-repo:pull_request");
  });
  it("trims whitespace around owner and repo", () => {
    expect(buildSub({ owner: " octo-org ", repo: " octo-repo " }, { kind: "branch", name: "main" }, "classic")).toBe(
      "repo:octo-org/octo-repo:ref:refs/heads/main",
    );
  });
});

describe("buildSub immutable", () => {
  it("matches GitHub's documented example", () => {
    expect(buildSub(octo, { kind: "branch", name: "main" }, "immutable")).toBe(
      "repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main",
    );
  });
  it("matches the value observed in production", () => {
    expect(buildSub(human, { kind: "branch", name: "main" }, "immutable")).toBe(
      "repo:utillayer@330753206/human-only@1469065836:ref:refs/heads/main",
    );
  });
  it("uses @ as the delimiter, never -", () => {
    const sub = buildSub(octo, { kind: "environment", name: "prod" }, "immutable");
    expect(sub).toBe("repo:octo-org@123456/octo-repo@456789:environment:prod");
    expect(sub).not.toContain("octo-org-123456");
  });
  it("keeps a repo wildcard without an ID and pins the owner ID", () => {
    expect(repoSegment({ owner: "my-org", repo: "*", ownerId: "123456" }, "immutable")).toBe("my-org@123456/*");
  });
  it("adds @* to a repo pattern that doesn't end with *", () => {
    expect(repoSegment({ owner: "my-org", repo: "api-?", ownerId: "1" }, "immutable")).toBe("my-org@1/api-?@*");
  });
});

describe("defaultFormats", () => {
  it("is both when IDs are given", () => {
    expect(defaultFormats(octo)).toEqual(["classic", "immutable"]);
  });
  it("is classic without IDs", () => {
    expect(defaultFormats({ owner: "a", repo: "b" })).toEqual(["classic"]);
    expect(defaultFormats({ owner: "a", repo: "b", ownerId: "1" })).toEqual(["classic"]);
  });
  it("only needs the owner ID for a repo wildcard", () => {
    expect(defaultFormats({ owner: "a", repo: "*", ownerId: "1" })).toEqual(["classic", "immutable"]);
  });
});

describe("buildSubjects", () => {
  const rows = [
    { kind: "branch", name: "main" },
    { kind: "tag", name: "v*" },
    { kind: "environment", name: "production" },
    { kind: "pull_request" },
  ] as const;

  it("builds every row in every format, classic first", () => {
    const r = buildSubjects(octo, [...rows], ["classic", "immutable"]);
    expect(r.errors).toEqual({});
    expect(r.subjects.map((s) => s.sub)).toEqual([
      "repo:octo-org/octo-repo:ref:refs/heads/main",
      "repo:octo-org/octo-repo:ref:refs/tags/v*",
      "repo:octo-org/octo-repo:environment:production",
      "repo:octo-org/octo-repo:pull_request",
      "repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main",
      "repo:octo-org@123456/octo-repo@456789:ref:refs/tags/v*",
      "repo:octo-org@123456/octo-repo@456789:environment:production",
      "repo:octo-org@123456/octo-repo@456789:pull_request",
    ]);
  });

  it("flags inferred immutable forms for tag, environment and pull_request only", () => {
    const r = buildSubjects(octo, [...rows], ["classic", "immutable"]);
    const inferred = r.subjects.filter((s) => s.inferred).map((s) => s.row.kind);
    expect(inferred).toEqual(["tag", "environment", "pull_request"]);
    expect(r.subjects.filter((s) => s.format === "classic").every((s) => !s.inferred)).toBe(true);
    expect(r.subjects.find((s) => s.format === "immutable" && s.row.kind === "branch")!.inferred).toBe(false);
  });

  it("marks wildcard subjects", () => {
    const r = buildSubjects(octo, [{ kind: "tag", name: "v*" }], ["classic"]);
    expect(r.subjects[0]!.wildcard).toBe(true);
  });

  it("requires IDs for the immutable format", () => {
    const r = buildSubjects({ owner: "a", repo: "b" }, [{ kind: "branch", name: "main" }], ["immutable"]);
    expect(r.errors.ownerId).toMatch(/owner ID/);
    expect(r.errors.repoId).toMatch(/repository ID/);
    expect(r.subjects).toEqual([]);
  });

  it("rejects non-numeric IDs", () => {
    const r = buildSubjects({ ...octo, repoId: "12ab" }, [{ kind: "branch", name: "main" }], ["classic"]);
    expect(r.errors.repoId).toBeDefined();
  });

  it("needs at least one row and one format", () => {
    expect(buildSubjects(octo, [], ["classic"]).errors.rows).toBeDefined();
    expect(buildSubjects(octo, [{ kind: "pull_request" }], []).errors.format).toBeDefined();
  });

  it("reports empty row names by index", () => {
    const r = buildSubjects(octo, [{ kind: "branch", name: "main" }, { kind: "environment", name: "" }], ["classic"]);
    expect(r.errors["row-1"]).toMatch(/environment/);
  });

  it("removes duplicates", () => {
    const r = buildSubjects(octo, [{ kind: "branch", name: "main" }, { kind: "branch", name: "main" }], ["classic"]);
    expect(r.subjects).toHaveLength(1);
  });

  it("warns on an org-wide repository wildcard", () => {
    const r = buildSubjects({ owner: "my-org", repo: "*" }, [{ kind: "branch", name: "main" }], ["classic"]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]!.level).toBe("caution");
    expect(r.subjects[0]!.sub).toBe("repo:my-org/*:ref:refs/heads/main");
  });

  it("warns loudly on an owner wildcard", () => {
    const r = buildSubjects({ owner: "*", repo: "*" }, [{ kind: "branch", name: "main" }], ["classic"]);
    expect(r.warnings[0]!.level).toBe("danger");
  });

  it("doesn't warn for a branch wildcard in a named repository", () => {
    const r = buildSubjects(octo, [{ kind: "branch", name: "*" }], ["classic"]);
    expect(r.warnings).toEqual([]);
  });
});

describe("validation", () => {
  it("account ID is exactly 12 digits", () => {
    expect(validateAccountId("123456789012")).toBeNull();
    expect(validateAccountId(" 123456789012 ")).toBeNull();
    expect(validateAccountId("12345678901")).not.toBeNull();
    expect(validateAccountId("1234567890123")).not.toBeNull();
    expect(validateAccountId("12345678901a")).not.toBeNull();
    expect(validateAccountId("")).not.toBeNull();
  });
  it("owner charset", () => {
    expect(validateOwner("octo-org")).toBeNull();
    expect(validateOwner("a")).toBeNull();
    expect(validateOwner("-bad")).not.toBeNull();
    expect(validateOwner("bad-")).not.toBeNull();
    expect(validateOwner("has space")).not.toBeNull();
    expect(validateOwner("under_score")).not.toBeNull();
    expect(validateOwner("a".repeat(40))).not.toBeNull();
    expect(validateOwner("*")).toBeNull();
  });
  it("repo charset", () => {
    expect(validateRepo("human-only")).toBeNull();
    expect(validateRepo("my.repo_name-2")).toBeNull();
    expect(validateRepo("bad/repo")).not.toBeNull();
    expect(validateRepo("..")).not.toBeNull();
    expect(validateRepo("")).not.toBeNull();
  });
  it("IDs are numeric and optional", () => {
    expect(validateNumericId("", "owner ID")).toBeNull();
    expect(validateNumericId("330753206", "owner ID")).toBeNull();
    expect(validateNumericId("0", "owner ID")).not.toBeNull();
    expect(validateNumericId("12.5", "owner ID")).not.toBeNull();
    expect(validateNumericId("abc", "owner ID")).not.toBeNull();
  });
  it("role name and region", () => {
    expect(validateRoleName("github-actions-deploy")).toBeNull();
    expect(validateRoleName("bad role")).not.toBeNull();
    expect(validateRoleName("x".repeat(65))).not.toBeNull();
    expect(validateRegion("ap-south-1")).toBeNull();
    expect(validateRegion("us-gov-west-1")).toBeNull();
    expect(validateRegion("Mumbai")).not.toBeNull();
  });
  it("row names", () => {
    expect(validateRowName("main", "branch")).toBeNull();
    expect(validateRowName("release/*", "branch")).toBeNull();
    expect(validateRowName("my branch", "branch")).not.toBeNull();
    expect(validateRowName("Staging EU", "environment")).toBeNull();
    expect(validateRowName(" prod", "environment")).not.toBeNull();
    expect(validateRowName("", "tag")).not.toBeNull();
  });
});
