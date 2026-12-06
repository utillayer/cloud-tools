import { describe, expect, it } from "vitest";
import { findShadowed, matchPath, normalizePath, patternCovers, resolveBehavior, validatePattern } from "./paths.ts";

describe("matchPath", () => {
  it("is case-sensitive [P4]", () => {
    expect(matchPath("/Images/*", "/images/a.png")).toBe(false);
    expect(matchPath("/images/*", "/images/a.png")).toBe(true);
    expect(matchPath("*.jpg", "/LOGO.JPG")).toBe(false);
  });

  it("treats the leading slash as optional [P3]", () => {
    expect(matchPath("images/*.jpg", "/images/a.jpg")).toBe(true);
    expect(matchPath("/images/*.jpg", "images/a.jpg")).toBe(true);
  });

  it("? matches exactly one character [P5]", () => {
    expect(matchPath("a??.jpg", "/ant.jpg")).toBe(true);
    expect(matchPath("a??.jpg", "/an.jpg")).toBe(false);
    expect(matchPath("a??.jpg", "/antt.jpg")).toBe(false);
    expect(matchPath("*.doc?", "/file.doc")).toBe(false);
    expect(matchPath("*.doc*", "/file.doc")).toBe(true);
  });

  it("* matches zero or more characters across directories [P5] [P6]", () => {
    expect(matchPath("images/*.jpg", "/images/product1/x.jpg")).toBe(true);
    expect(matchPath("a*.jpg", "/abra/cadabra/magic.jpg")).toBe(true);
    expect(matchPath("/api/*", "/api/")).toBe(true);
    expect(matchPath("/api/*", "/api")).toBe(false);
  });

  it("ignores the query string [P7]", () => {
    expect(matchPath("/a/b*", "/a/b?c=1")).toBe(true);
    expect(matchPath("*.jpg", "/x.jpg?size=large")).toBe(true);
    expect(matchPath("*.jpg", "/x.png?f=a.jpg")).toBe(false);
  });

  it("normalizes dot segments and double slashes before matching [P10]", () => {
    expect(matchPath("/a/b*", "/a/b/..?c=1")).toBe(false);
    expect(matchPath("/a*", "/a/b/..?c=1")).toBe(true);
    expect(normalizePath("//a//b/./c").path).toBe("/a/b/c");
  });
});

describe("resolveBehavior", () => {
  const behaviors = [
    { pathPattern: "images/*.jpg", origin: "a" },
    { pathPattern: "images/*", origin: "b" },
    { pathPattern: "*.gif", origin: "c" },
  ];

  it("uses the first match in order [P1] (AWS example)", () => {
    const r = resolveBehavior(behaviors, "/images/sample.gif");
    expect(r.index).toBe(1);
    expect(r.behavior.origin).toBe("b");
    expect(r.tested.map((t) => t.matched)).toEqual([false, true]);
    expect(r.reason).toMatch(/first pattern/);
  });

  it("falls back to the default behavior [P2]", () => {
    const r = resolveBehavior(behaviors, "/docs/readme.txt");
    expect(r.isDefault).toBe(true);
    expect(r.index).toBe(-1);
    expect(r.behavior.pathPattern).toBe("*");
    expect(r.tested).toHaveLength(3);
  });

  it("hints at case mismatches when falling back", () => {
    const r = resolveBehavior([{ pathPattern: "/Images/*" }], "/images/a.png");
    expect(r.isDefault).toBe(true);
    expect(r.findings.map((f) => f.code)).toContain("CASE_MISMATCH");
  });

  it("reports that the query string was ignored", () => {
    const r = resolveBehavior([{ pathPattern: "/search" }], "/search?q=x");
    expect(r.index).toBe(0);
    expect(r.query).toBe("q=x");
    expect(r.findings.map((f) => f.code)).toContain("QUERY_IGNORED");
  });
});

describe("findShadowed", () => {
  it("flags /api/v1/* after /api/* [P16]", () => {
    const r = findShadowed([{ pathPattern: "/api/*" }, { pathPattern: "/api/v1/*" }]);
    expect(r.shadowed).toHaveLength(1);
    expect(r.shadowed[0]).toMatchObject({ index: 1, shadowedByIndex: 0 });
  });

  it("does not flag the correct order", () => {
    expect(findShadowed([{ pathPattern: "/api/v1/*" }, { pathPattern: "/api/*" }]).shadowed).toHaveLength(0);
  });

  it("does not flag patterns that differ only in case", () => {
    expect(findShadowed([{ pathPattern: "/images/*" }, { pathPattern: "/Images/*" }]).shadowed).toHaveLength(0);
  });

  it("flags duplicates and leading-slash variants", () => {
    const r = findShadowed([{ pathPattern: "images/*" }, { pathPattern: "/images/*" }]);
    expect(r.shadowed).toHaveLength(1);
  });

  it("handles ? and * conservatively", () => {
    expect(patternCovers("/a?c", "/abc")).toBe(true);
    expect(patternCovers("/a?c", "/a*c")).toBe(false);
    expect(patternCovers("*.jpg", "/images/*.jpg")).toBe(true);
    expect(patternCovers("/images/*.jpg", "*.jpg")).toBe(false);
    expect(patternCovers("*", "/anything/?/*")).toBe(true);
  });

  it("notes when a catch-all makes the default unreachable [P17]", () => {
    const r = findShadowed([{ pathPattern: "*" }, { pathPattern: "/x" }]);
    expect(r.defaultUnreachable).toBe(true);
    expect(r.shadowed).toHaveLength(1);
  });
});

describe("validatePattern", () => {
  it("accepts documented examples", () => {
    for (const p of ["*.jpg", "images/*.jpg", "a??.jpg", "*.doc*", "/api/v1/*"]) {
      expect(validatePattern(p).filter((f) => f.severity === "error")).toEqual([]);
    }
  });

  it("rejects empty, too long and bad characters [P8] [P9]", () => {
    expect(validatePattern("")[0]?.code).toBe("PATTERN_EMPTY");
    expect(validatePattern(`/${"a".repeat(255)}`).map((f) => f.code)).toContain("PATTERN_TOO_LONG");
    expect(validatePattern("/files/my file").map((f) => f.code)).toContain("PATTERN_BAD_CHARS");
    expect(validatePattern("/a#b").map((f) => f.code)).toContain("PATTERN_BAD_CHARS");
  });

  it("warns about patterns normalization would never match [P12]", () => {
    expect(validatePattern("/a//b/*").map((f) => f.code)).toContain("PATTERN_NOT_NORMALIZED");
  });
});
