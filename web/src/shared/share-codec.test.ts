import { describe, expect, it } from "vitest";
import { MAX_PAYLOAD_CHARS, decodeShare, encodeShare, splitShare } from "./share-codec.ts";

const policy = JSON.stringify(
  {
    Version: "2012-10-17",
    Statement: [{ Effect: "Allow", Principal: { AWS: "arn:aws:iam::123456789012:role/App" }, Action: "s3:GetObject", Resource: "arn:aws:s3:::my-bucket/*" }],
  },
  null,
  2,
);

async function roundTrip(part: string, state: Parameters<typeof encodeShare>[1]) {
  const fragment = await encodeShare(part, state);
  const split = splitShare(`#${fragment}`);
  expect(split?.part).toBe(part);
  return decodeShare(split!.payload);
}

describe("share links", () => {
  it("round-trips fields and extra state", async () => {
    const state = { f: { "s3-identity": policy, "s3-anon": true, "s3-sse": "kms" }, x: { rows: [{ kind: "branch", name: "main" }], tab: "tab-cli" } };
    expect(await roundTrip("evaluate", state)).toEqual(state);
  });

  it("keeps non-ASCII text intact", async () => {
    const state = { f: { input: "résumé ✓ 日本語 “quotes”" } };
    expect(await roundTrip("resolve", state)).toEqual(state);
  });

  it("compresses: a pasted policy makes a link shorter than the raw JSON", async () => {
    const big = { f: { "s3-identity": policy.repeat(20) } };
    const fragment = await encodeShare("evaluate", big);
    expect(fragment.startsWith("evaluate=z")).toBe(true);
    expect(fragment.length).toBeLessThan(JSON.stringify(big).length / 4);
  });

  it("produces only URL-safe characters", async () => {
    const fragment = await encodeShare("check", { f: { "check-policy": policy, "check-sub": "repo:o/r:ref:refs/heads/main" } });
    expect(fragment).toMatch(/^check=[zj][A-Za-z0-9_-]+$/);
  });

  it("reads the plain JSON form too", async () => {
    const json = JSON.stringify({ f: { a: "b" } });
    const b64 = btoa(json).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(await decodeShare(`j${b64}`)).toEqual({ f: { a: "b" } });
  });

  it("ignores fragments that aren't share links", () => {
    expect(splitShare("")).toBeNull();
    expect(splitShare("#sources")).toBeNull();
    expect(splitShare("#check=xabc")).toBeNull();
    expect(splitShare("#Check=zabc")).toBeNull();
    expect(splitShare("#check=z<script>")).toBeNull();
  });

  it("rejects damaged or cut-short links", async () => {
    const fragment = await encodeShare("check", { f: { "check-policy": policy } });
    const payload = splitShare(fragment)!.payload;
    await expect(decodeShare(payload.slice(0, payload.length / 2))).rejects.toThrow();
    await expect(decodeShare("zAAAA")).rejects.toThrow();
    await expect(decodeShare("q")).rejects.toThrow();
  });

  it("rejects oversized payloads and decompression bombs", async () => {
    await expect(decodeShare("z" + "A".repeat(MAX_PAYLOAD_CHARS))).rejects.toThrow(/too large/);
    const bomb = await encodeShare("check", { f: { a: "a".repeat(5_000_000) } });
    const payload = splitShare(bomb)!.payload;
    expect(payload.length).toBeLessThan(MAX_PAYLOAD_CHARS);
    await expect(decodeShare(payload)).rejects.toThrow(/too large/);
  });

  it("drops fields with odd names or non-primitive values", async () => {
    const json = JSON.stringify({ f: { ok: "yes", "bad name": "x", __proto__x: 1, nested: { a: 1 }, flag: false }, x: [1] });
    const b64 = btoa(json).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(await decodeShare(`j${b64}`)).toEqual({ f: { ok: "yes", flag: false }, x: [1] });
  });

  it("rejects a payload that isn't a state object", async () => {
    for (const json of ["[]", '"text"', "{}", '{"f":[]}']) {
      const b64 = btoa(json).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      await expect(decodeShare(`j${b64}`)).rejects.toThrow();
    }
  });

  it("refuses part names that would break the link", async () => {
    await expect(encodeShare("Check", { f: {} })).rejects.toThrow();
    await expect(encodeShare("a=b", { f: {} })).rejects.toThrow();
  });
});
