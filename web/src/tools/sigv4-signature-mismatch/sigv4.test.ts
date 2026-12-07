import { describe, expect, it } from "vitest";
import { compareCanonical, parseCanonical } from "./canonical.ts";
import { decodeHexBytes, explainStringToSign, parseError } from "./error.ts";
import { parsePresignedUrl } from "./presigned.ts";
import { EXAMPLE_CANONICAL, EXAMPLE_ERROR, EXAMPLE_URL, EXAMPLE_YOURS, renderCompare, renderDecode, renderPresigned } from "./render.ts";

const hexOf = (s: string) => [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, "0")).join(" ");

// Example URL from the S3 query-string auth docs (values recalled, see docs/sigv4-facts.md S4).
const DOCS_URL =
  "https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404";
const ids = (u: string, now: Date) => parsePresignedUrl(u, { now }).findings.map((f) => f.id);
const sign = (u: string, from: string, to: string) => u.replace(from, to);

describe("parseError", () => {
  it("reads the S3 XML sample", () => {
    const p = parseError(EXAMPLE_ERROR);
    expect(p.format).toBe("xml");
    expect(p.code).toBe("SignatureDoesNotMatch");
    expect(p.accessKeyId).toBe("AKIAIOSFODNN7EXAMPLE");
    expect(p.stringToSign?.split("\n")).toHaveLength(4);
    expect(p.canonicalRequest).toBe(EXAMPLE_CANONICAL);
  });
  it("decodes the Bytes forms when plain fields are missing", () => {
    const sts = "AWS4-HMAC-SHA256\n20261201T090000Z\n20261201/eu-west-1/s3/aws4_request\n" + "a".repeat(64);
    const xml = `<Error><Code>SignatureDoesNotMatch</Code><StringToSignBytes>${hexOf(sts)}</StringToSignBytes><CanonicalRequestBytes>${hexOf(EXAMPLE_CANONICAL)}</CanonicalRequestBytes></Error>`;
    const p = parseError(xml);
    expect(p.stringToSign).toBe(sts);
    expect(p.canonicalRequest).toBe(EXAMPLE_CANONICAL);
    expect(p.stringToSignFromBytes).toBe(true);
    expect(p.canonicalRequestFromBytes).toBe(true);
  });
  it("decodes UTF-8 bytes and rejects non-hex", () => {
    expect(decodeHexBytes(hexOf("é"))).toBe("é");
    expect(decodeHexBytes("zz 41")).toBeUndefined();
  });
  it("reads CLI text", () => {
    const p = parseError("An error occurred (SignatureDoesNotMatch) when calling the PutObject operation: The request signature we calculated does not match the signature you provided. Key ASIAIOSFODNN7EXAMPLE");
    expect(p.format).toBe("text");
    expect(p.code).toBe("SignatureDoesNotMatch");
    expect(p.accessKeyId).toBe("ASIAIOSFODNN7EXAMPLE");
  });
  it("handles empty input", () => expect(parseError("  ").format).toBe("empty"));
  it("decodes XML entities", () => {
    expect(parseError("<Error><Code>X</Code><CanonicalRequest>GET\n/a&amp;b\n</CanonicalRequest></Error>").canonicalRequest).toContain("/a&b");
  });
});

describe("explainStringToSign", () => {
  it("splits the four parts", () => {
    const e = explainStringToSign(parseError(EXAMPLE_ERROR).stringToSign!);
    expect(e.algorithm).toBe("AWS4-HMAC-SHA256");
    expect(e.region).toBe("eu-west-1");
    expect(e.service).toBe("s3");
    expect(e.scopeDate).toBe("20261201");
    expect(e.requestDateIso).toBe("2026-12-01T09:00:00.000Z");
    expect(e.problems).toEqual([]);
  });
  it("flags date, scope and hash problems", () => {
    const e = explainStringToSign("AWS4-HMAC-SHA256\n20261201T090000Z\n20261130/eu-west-1/s3/aws4_request\nnothex");
    expect(e.problems.length).toBe(2);
  });
});

describe("parsePresignedUrl findings", () => {
  const ok = new Date("2013-05-24T12:00:00Z");
  it("docs example is clean while valid", () => {
    const p = parsePresignedUrl(DOCS_URL, { now: ok });
    expect(p.valid).toBe(true);
    expect(p.accessKeyId).toBe("AKIAIOSFODNN7EXAMPLE");
    expect(p.scopeDate).toBe("20130524");
    expect(p.region).toBe("us-east-1");
    expect(p.service).toBe("s3");
    expect(p.terminator).toBe("aws4_request");
    expect(p.expires).toBe(86400);
    expect(p.signedHeaders).toEqual(["host"]);
    expect(p.hasToken).toBe(false);
    expect(p.hostStyle).toBe("virtual-hosted");
    expect(p.bucket).toBe("examplebucket");
    expect(p.findings.filter((f) => f.severity !== "info")).toEqual([]);
  });
  it("expired uses the injected now", () => {
    expect(ids(DOCS_URL, new Date("2013-05-24T23:59:59Z"))).not.toContain("expired");
    expect(ids(DOCS_URL, new Date("2013-05-25T00:00:01Z"))).toContain("expired");
    expect(parsePresignedUrl(DOCS_URL, { now: new Date("2013-05-26T00:00:00Z") }).expiresAtIso).toBe("2013-05-25T00:00:00.000Z");
  });
  it("region mismatch with a Regional host", () => {
    const u = sign(DOCS_URL, "examplebucket.s3.amazonaws.com", "examplebucket.s3.eu-west-1.amazonaws.com");
    const f = parsePresignedUrl(u, { now: ok }).findings.find((x) => x.id === "region-mismatch");
    expect(f?.severity).toBe("error");
  });
  it("region mismatch on the global endpoint is a warning", () => {
    const u = sign(DOCS_URL, "us-east-1%2Fs3", "eu-west-1%2Fs3");
    expect(parsePresignedUrl(u, { now: ok }).findings.find((x) => x.id === "region-mismatch")?.severity).toBe("warning");
  });
  it("expires over the maximum, and invalid", () => {
    expect(ids(sign(DOCS_URL, "Expires=86400", "Expires=604801"), ok)).toContain("expires-too-long");
    expect(ids(sign(DOCS_URL, "Expires=86400", "Expires=604800"), ok)).not.toContain("expires-too-long");
    expect(ids(sign(DOCS_URL, "Expires=86400", "Expires=abc"), ok)).toContain("expires-invalid");
  });
  it("credential date vs X-Amz-Date", () => {
    expect(ids(sign(DOCS_URL, "20130524T000000Z", "20130525T000000Z"), ok)).toContain("date-mismatch");
  });
  it("ASIA key without token, and with token", () => {
    const asia = sign(DOCS_URL, "AKIAIOSFODNN7EXAMPLE", "ASIAIOSFODNN7EXAMPLE");
    expect(ids(asia, ok)).toContain("missing-token");
    const withToken = asia + "&X-Amz-Security-Token=abc";
    const p = parsePresignedUrl(withToken, { now: ok });
    expect(p.hasToken).toBe(true);
    expect(p.findings.map((f) => f.id)).not.toContain("missing-token");
    expect(ids(DOCS_URL + "&X-Amz-Security-Token=abc", ok)).toContain("token-with-akia");
  });
  it("host style: path, virtual-hosted and other", () => {
    const path = parsePresignedUrl(sign(DOCS_URL, "examplebucket.s3.amazonaws.com/test.txt", "s3.us-east-1.amazonaws.com/examplebucket/test.txt"), { now: ok });
    expect(path.hostStyle).toBe("path-style");
    expect(path.bucket).toBe("examplebucket");
    const other = parsePresignedUrl(sign(DOCS_URL, "examplebucket.s3.amazonaws.com", "files.example.com"), { now: ok });
    expect(other.hostStyle).toBe("other");
    expect(other.findings.find((f) => f.id === "host-style")?.message).toContain("Host");
  });
  it("host not signed, extra signed headers, missing params", () => {
    expect(ids(sign(DOCS_URL, "SignedHeaders=host", "SignedHeaders=content-type"), ok)).toContain("host-not-signed");
    expect(ids(sign(DOCS_URL, "SignedHeaders=host", "SignedHeaders=content-type%3Bhost"), ok)).toContain("extra-signed-headers");
    expect(ids(DOCS_URL.replace(/&X-Amz-Signature=.*/, ""), ok)).toContain("missing-params");
  });
  it("bad credential and bad input", () => {
    expect(ids(sign(DOCS_URL, "%2Faws4_request", ""), ok)).toContain("credential-scope");
    expect(parsePresignedUrl("not a url").valid).toBe(false);
    expect(parsePresignedUrl("https://x.s3.amazonaws.com/a?b=1").valid).toBe(false);
    expect(parsePresignedUrl("").error).toBe("empty");
  });
});

describe("compareCanonical", () => {
  it("identical requests have no diffs", () => {
    expect(compareCanonical(EXAMPLE_CANONICAL, EXAMPLE_CANONICAL).diffs).toEqual([]);
  });
  it("parses the six parts", () => {
    const c = parseCanonical(EXAMPLE_CANONICAL);
    expect(c.method).toBe("GET");
    expect(c.path).toBe("/my%20file.txt");
    expect(c.query).toBe("");
    expect(c.headers.map((h) => h.name)).toEqual(["host", "x-amz-content-sha256", "x-amz-date"]);
    expect(c.signedHeaders).toBe("host;x-amz-content-sha256;x-amz-date");
    expect(c.payloadHash).toBe("UNSIGNED-PAYLOAD");
    expect(c.problems).toEqual([]);
  });
  it("names a Content-Type that was added", () => {
    const yours = EXAMPLE_CANONICAL.replace("host:", "content-type:application/octet-stream\nhost:").replace("host;x-amz", "content-type;host;x-amz");
    const c = compareCanonical(EXAMPLE_CANONICAL, yours);
    const d = c.diffs.find((x) => x.part === "headers");
    expect(d?.name).toBe("content-type");
    expect(d?.cause).toMatch(/content-type/i);
    expect(d?.facts).toContain("C7");
    expect(c.diffs.some((x) => x.part === "signed-headers")).toBe(false);
  });
  it("names a Content-Type the request carries but the signer lacks", () => {
    const aws = EXAMPLE_YOURS.replace("/my+file.txt", "/my%20file.txt");
    const c = compareCanonical(aws, EXAMPLE_CANONICAL);
    expect(c.diffs.find((x) => x.name === "content-type")?.cause).toMatch(/after signing/);
  });
  it("path encoding of a space", () => {
    const c = compareCanonical(EXAMPLE_CANONICAL, EXAMPLE_CANONICAL.replace("/my%20file.txt", "/my+file.txt"));
    expect(c.diffs).toHaveLength(1);
    expect(c.diffs[0]!.part).toBe("path");
    expect(c.diffs[0]!.cause).toMatch(/space/);
    expect(c.diffs[0]!.fix).toMatch(/%20/);
  });
  it("double encoded path, lowercase hex", () => {
    const aws = EXAMPLE_CANONICAL.replace("/my%20file.txt", "/a%20b");
    expect(compareCanonical(aws, aws.replace("/a%20b", "/a%2520b")).diffs[0]!.cause).toMatch(/twice/);
    const aws2 = EXAMPLE_CANONICAL.replace("/my%20file.txt", "/a%2Fb");
    expect(compareCanonical(aws2, aws2.replace("%2F", "%2f")).diffs[0]!.cause).toMatch(/case/);
  });
  it("host changed by a proxy", () => {
    const c = compareCanonical(EXAMPLE_CANONICAL, EXAMPLE_CANONICAL.replace("host:amzn-s3-demo-bucket.s3.eu-west-1.amazonaws.com", "host:cdn.example.com"));
    expect(c.diffs[0]!.name).toBe("host");
    expect(c.diffs[0]!.cause).toMatch(/proxy|CloudFront/);
  });
  it("method, query and payload hash", () => {
    const m = compareCanonical(EXAMPLE_CANONICAL, EXAMPLE_CANONICAL.replace("GET", "PUT"));
    expect(m.diffs[0]!.part).toBe("method");
    const q = compareCanonical(EXAMPLE_CANONICAL.replace("\n\nhost", "\nb=2&a=1\nhost"), EXAMPLE_CANONICAL.replace("\n\nhost", "\na=1&b=2\nhost"));
    expect(q.diffs[0]!.cause).toMatch(/order/);
    const extra = compareCanonical(EXAMPLE_CANONICAL.replace("\n\nhost", "\nversionId=1\nhost"), EXAMPLE_CANONICAL);
    expect(extra.diffs[0]!.cause).toMatch(/versionId/);
    const p = compareCanonical(EXAMPLE_CANONICAL, EXAMPLE_CANONICAL.replace(/UNSIGNED-PAYLOAD$/, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"));
    expect(p.diffs.at(-1)!.part).toBe("payload-hash");
    expect(p.diffs.at(-1)!.cause).toMatch(/UNSIGNED-PAYLOAD/);
  });
  it("notes about the AWS side without yours", () => {
    const c = compareCanonical(EXAMPLE_CANONICAL);
    expect(c.diffs).toEqual([]);
    expect(c.notes.some((n) => n.message.includes("UNSIGNED-PAYLOAD"))).toBe(true);
  });
});

describe("render", () => {
  it("renders all three parts for the examples", () => {
    expect(renderDecode(EXAMPLE_ERROR)).toContain("String to sign, explained");
    expect(renderPresigned(EXAMPLE_URL, new Date("2026-12-07T00:00:00Z"))).toContain("has expired");
    expect(renderPresigned(EXAMPLE_URL, new Date("2026-12-07T00:00:00Z"))).toContain("session token");
    expect(renderCompare(EXAMPLE_CANONICAL, EXAMPLE_YOURS)).toContain("Path differs");
  });
  it("escapes pasted input", () => {
    expect(renderDecode("<Error><Code><img src=x></Code></Error>")).not.toContain("<img");
    expect(renderCompare("GET\n/<b>\n\nhost:x\n\nhost\nUNSIGNED-PAYLOAD", "GET\n/a\n\nhost:x\n\nhost\nUNSIGNED-PAYLOAD")).not.toContain("<b>");
  });
  it("empty states", () => {
    expect(renderPresigned("")).toContain("Paste a presigned URL");
    expect(renderCompare(undefined, "x")).toContain("Need the AWS side");
  });
});
