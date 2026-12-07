// Part C: split two canonical requests into their six parts and name what differs.
// Pure; facts in docs/sigv4-facts.md.

export interface CanonicalRequest {
  method: string;
  path: string;
  query: string;
  queryParams: { name: string; value: string }[];
  headers: { name: string; value: string }[];
  signedHeaders: string;
  payloadHash: string;
  /** Structural problems (not enough lines, header line without a colon). */
  problems: string[];
}

export type Part = "method" | "path" | "query" | "headers" | "signed-headers" | "payload-hash";

export interface Diff {
  part: Part;
  /** Header name for header diffs. */
  name?: string;
  expected?: string;
  yours?: string;
  cause: string;
  fix: string;
  facts: string[];
  inferred?: boolean;
}

export interface Row {
  part: Part;
  label: string;
  expected?: string;
  yours?: string;
  same: boolean;
}

export interface Comparison {
  expected: CanonicalRequest;
  yours?: CanonicalRequest;
  rows: Row[];
  diffs: Diff[];
  /** Observations about the AWS side alone (shown even without "yours"). */
  notes: { message: string; facts: string[]; inferred?: boolean }[];
}

export function parseCanonical(text: string): CanonicalRequest {
  const lines = text.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  const problems: string[] = [];
  if (lines.length < 6) problems.push(`A canonical request has at least 6 lines and this one has ${lines.length}.`);
  const [method = "", path = "", query = "", ...rest] = lines;
  let headerLines: string[];
  let signedHeaders = "";
  let payloadHash = "";
  const blank = rest.indexOf("");
  if (blank >= 0) {
    headerLines = rest.slice(0, blank);
    signedHeaders = rest[blank + 1] ?? "";
    payloadHash = rest[blank + 2] ?? "";
  } else {
    payloadHash = rest[rest.length - 1] ?? "";
    signedHeaders = rest[rest.length - 2] ?? "";
    headerLines = rest.slice(0, Math.max(0, rest.length - 2));
    problems.push("There is no blank line after the headers.");
  }
  const headers = headerLines.map((l) => {
    const i = l.indexOf(":");
    if (i < 0) {
      problems.push(`Header line \`${l}\` has no colon.`);
      return { name: l, value: "" };
    }
    return { name: l.slice(0, i), value: l.slice(i + 1) };
  });
  const queryParams = query
    ? query.split("&").map((p) => {
        const i = p.indexOf("=");
        return i < 0 ? { name: p, value: "" } : { name: p.slice(0, i), value: p.slice(i + 1) };
      })
    : [];
  return { method, path, query, queryParams, headers, signedHeaders, payloadHash, problems };
}

const safeDecode = (s: string): string | undefined => {
  try {
    return decodeURIComponent(s.replace(/\+/g, "%2B"));
  } catch {
    return undefined;
  }
};

const EMPTY_SHA = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/** Why two encodings of the same path or query text differ. */
function encodingCause(expected: string, yours: string): { cause: string; fix: string; facts: string[]; inferred?: boolean } | undefined {
  if (yours.includes("+") && !expected.includes("+") && expected.includes("%20")) {
    return {
      cause: "Your signer wrote a space as `+`. In a canonical request a space is always `%20`.",
      fix: "Use a UriEncode that follows the AWS rules (encode everything except A-Z a-z 0-9 - . _ ~, space as %20), not a form encoder such as `URLSearchParams` or Python `quote_plus`.",
      facts: ["C3", "X6"],
    };
  }
  if (expected.includes("%20") && /\s/.test(yours)) {
    return {
      cause: "Your path contains a raw space. It must be percent-encoded as `%20` before signing.",
      fix: "URI-encode each path segment before building the canonical request.",
      facts: ["C2", "C3", "X6"],
    };
  }
  if (yours.includes("%25") && !expected.includes("%25") && safeDecode(yours.replace(/%25/g, "%")) === safeDecode(expected)) {
    return {
      cause: "Your path was encoded twice (`%` became `%25`). S3 encodes the path once. Most other services encode it twice, so this is the usual mistake when a generic signer is used for S3.",
      fix: "For S3, sign the path with a single level of encoding. If your library has a per-service switch for double encoding, turn it off for `s3`.",
      facts: ["C4", "X6"],
      inferred: true,
    };
  }
  if (expected.includes("%25") && !yours.includes("%25") && safeDecode(expected.replace(/%25/g, "%")) === safeDecode(yours)) {
    return {
      cause: "AWS has your path encoded twice (`%25`) and yours is encoded once. This happens when the service is not S3 (most services encode twice), or when the client sent an already-encoded key that was encoded again.",
      fix: "Check the service name in the credential scope. For S3, pass the raw key to the signer and let it encode once.",
      facts: ["C4", "X6"],
      inferred: true,
    };
  }
  if (expected.toLowerCase() === yours.toLowerCase() && expected !== yours) {
    return {
      cause: "Only the letter case differs, usually the hex digits of a percent-encoding (`%2f` vs `%2F`).",
      fix: "Use uppercase hex digits in every `%XX`.",
      facts: ["C3"],
    };
  }
  if (/[^\x00-\x7f]/.test(yours) && /%[0-9A-F]{2}/.test(expected)) {
    return {
      cause: "Your text has non-ASCII characters that AWS has as percent-encoded UTF-8 bytes.",
      fix: "Percent-encode each UTF-8 byte of the key (for example `é` is `%C3%A9`) before signing.",
      facts: ["C3", "X6"],
    };
  }
  if (safeDecode(expected) !== undefined && safeDecode(expected) === safeDecode(yours)) {
    return {
      cause: "The two decode to the same text but are encoded differently. Characters that must be encoded (or must not be) differ.",
      fix: "Encode every byte except A-Z a-z 0-9 - . _ ~ . The `/` in an object key stays as it is.",
      facts: ["C3"],
    };
  }
  return undefined;
}

function headerDiff(name: string, expected: string | undefined, yours: string | undefined): Diff {
  const lname = name.toLowerCase();
  if (expected === undefined) {
    if (lname === "content-type") {
      return {
        part: "headers", name, yours,
        cause: "Your signer included `content-type`, but the request AWS received did not sign it. If you set Content-Type after signing, or only on one side, AWS and your signer see different header sets.",
        fix: "Either sign `content-type` and then send exactly that value, or leave it out of the signed headers and make sure the signer and the HTTP client agree about whether the header is sent.",
        facts: ["C7", "X4"],
        inferred: true,
      };
    }
    return {
      part: "headers", name, yours,
      cause: `Your canonical request signs \`${lname}\` but AWS's does not. The header was dropped, renamed or never sent with the request.`,
      fix: `Send \`${lname}\` with the request, or remove it from your signed headers.`,
      facts: ["C7", "P8"],
    };
  }
  if (yours === undefined) {
    if (lname === "content-type") {
      return {
        part: "headers", name, expected,
        cause: "The request carries a `Content-Type` header that your signer did not include. Many HTTP clients add Content-Type after signing (for example a default `application/octet-stream` or `application/x-www-form-urlencoded`). When it is present it must be in the canonical headers.",
        fix: "Set Content-Type explicitly before signing and sign it, or stop the client from adding its own. The value must be identical byte for byte.",
        facts: ["C7", "X4"],
        inferred: true,
      };
    }
    if (lname === "x-amz-security-token") {
      return {
        part: "headers", name, expected,
        cause: "The request carries a session token that your signer did not include in the canonical headers.",
        fix: "With temporary credentials, add `x-amz-security-token` to the signed headers.",
        facts: ["C7", "P4"],
      };
    }
    return {
      part: "headers", name, expected,
      cause: `AWS saw a \`${lname}\` header that your signer did not sign. A client, SDK or proxy added it after signing.`,
      fix: `Add \`${lname}\` to the signed headers with its final value, or stop whatever adds it. Do not sign headers that proxies rewrite.`,
      facts: ["C7", "C8", "X2"],
    };
  }
  // both present, values differ
  if (lname === "host") {
    return {
      part: "headers", name, expected, yours,
      cause: "The Host AWS received is not the Host you signed. A proxy, CDN (CloudFront), load balancer or a custom domain changed it, or you signed virtual-hosted style and sent path style (or the reverse).",
      fix: "Sign the same host the request is sent to. If a proxy rewrites Host, sign the host S3 will see, or send directly to the S3 endpoint. Keep path and host style consistent.",
      facts: ["C7", "X5", "X7"],
      inferred: true,
    };
  }
  if (lname === "x-amz-date") {
    return {
      part: "headers", name, expected, yours,
      cause: "The `x-amz-date` value differs, so the string to sign differs too. The request was signed at one time and sent with another date header (a retry reusing an old signature, or two clocks).",
      fix: "Re-sign on every attempt, including retries, and set the header from the same timestamp you signed.",
      facts: ["T3"],
    };
  }
  if (lname === "x-amz-content-sha256") {
    return {
      part: "headers", name, expected, yours,
      cause: "The payload hash header differs from the one you signed.",
      fix: "Send the same `x-amz-content-sha256` value you signed: the real SHA-256 of the body, or `UNSIGNED-PAYLOAD` on both sides.",
      facts: ["C11"],
    };
  }
  if (yours.replace(/\s+/g, " ").trim() === expected) {
    return {
      part: "headers", name, expected, yours,
      cause: "Your value has extra leading, trailing or repeated spaces. AWS trims it and collapses runs of spaces.",
      fix: "Trim the value and replace runs of spaces with one space before signing.",
      facts: ["C6"],
    };
  }
  if (yours.toLowerCase() === expected.toLowerCase()) {
    return {
      part: "headers", name, expected, yours,
      cause: `The value of \`${lname}\` differs only in letter case. Values are signed exactly as sent.`,
      fix: "Send the header with the same capitalization you signed.",
      facts: ["C6"],
    };
  }
  return {
    part: "headers", name, expected, yours,
    cause: `The value of \`${lname}\` is different at send time than at signing time.${lname === "content-type" ? " Content-Type is a common one: the client picked its own value (for example a charset suffix or a different MIME type)." : ""}`,
    fix: `Send \`${lname}: ${expected}\` or sign the value you really send.`,
    facts: ["C6", "C7", "X4"],
    inferred: lname === "content-type",
  };
}

export function compareCanonical(expectedText: string, yoursText?: string): Comparison {
  const expected = parseCanonical(expectedText);
  const yours = yoursText && yoursText.trim() ? parseCanonical(yoursText) : undefined;
  const notes: Comparison["notes"] = [];
  const rows: Row[] = [];
  const diffs: Diff[] = [];

  if (expected.payloadHash === "UNSIGNED-PAYLOAD") {
    notes.push({ message: "The payload is unsigned (`UNSIGNED-PAYLOAD`). The client must send `x-amz-content-sha256: UNSIGNED-PAYLOAD` as well.", facts: ["C11"] });
  } else if (expected.payloadHash === EMPTY_SHA) {
    notes.push({ message: "The payload hash is the hash of an empty body. A request that sends a body, or an SDK that streams one, can't match it.", facts: ["C10"] });
  }
  const ct = expected.headers.find((h) => h.name.toLowerCase() === "content-type");
  if (ct) notes.push({ message: `AWS signed \`content-type:${ct.value}\`. The request must send exactly that Content-Type.`, facts: ["C7", "X4"] });
  const host = expected.headers.find((h) => h.name.toLowerCase() === "host");
  if (host) notes.push({ message: `AWS saw the host \`${host.value}\`. If that is not the host in your client's URL, something in between rewrote it.`, facts: ["C7", "X5"], inferred: true });
  if (!expected.path.startsWith("/")) notes.push({ message: "The path should start with `/`.", facts: ["C2"] });

  if (!yours) {
    return { expected, rows, diffs, notes };
  }

  const push = (part: Part, label: string, e: string | undefined, y: string | undefined) =>
    rows.push({ part, label, expected: e, yours: y, same: e === y });

  // method
  push("method", "Method", expected.method, yours.method);
  if (expected.method !== yours.method) {
    diffs.push({
      part: "method", expected: expected.method, yours: yours.method,
      cause: `AWS received a ${expected.method} request but you signed ${yours.method}. A presigned URL is tied to one method.`,
      fix: `Sign for ${expected.method}, or send ${yours.method} to a URL signed for ${yours.method}.`,
      facts: ["C1", "P7"],
    });
  }

  // path
  push("path", "Path", expected.path, yours.path);
  if (expected.path !== yours.path) {
    const enc = encodingCause(expected.path, yours.path);
    const bucketPrefix = (a: string, b: string) => a.startsWith("/") && b !== a && a.endsWith(b) && a.slice(0, a.length - b.length).split("/").length === 2;
    if (enc) {
      diffs.push({ part: "path", expected: expected.path, yours: yours.path, ...enc });
    } else if (bucketPrefix(yours.path, expected.path) || bucketPrefix(expected.path, yours.path)) {
      diffs.push({
        part: "path", expected: expected.path, yours: yours.path,
        cause: "One path starts with the bucket name and the other does not. That is path-style vs virtual-hosted style, and the Host header changes with it.",
        fix: "Pick one style and use it for signing and sending. With virtual-hosted style the bucket is in the host and not in the path.",
        facts: ["C2", "X7"],
        inferred: true,
      });
    } else {
      diffs.push({
        part: "path", expected: expected.path, yours: yours.path,
        cause: "The path is different. The key, a prefix or the bucket in the URL is not what you signed, or a proxy rewrote the path.",
        fix: "Compare the two paths character by character, then check redirects, URL rewriting and base paths in your client.",
        facts: ["C2", "X2"],
      });
    }
  }

  // query
  push("query", "Query string", expected.query || "(empty)", yours.query || "(empty)");
  if (expected.query !== yours.query) {
    const en = new Map(expected.queryParams.map((p) => [p.name, p.value]));
    const yn = new Map(yours.queryParams.map((p) => [p.name, p.value]));
    const onlyE = [...en.keys()].filter((k) => !yn.has(k));
    const onlyY = [...yn.keys()].filter((k) => !en.has(k));
    const changed = [...en.keys()].filter((k) => yn.has(k) && yn.get(k) !== en.get(k));
    if (onlyE.length) {
      diffs.push({
        part: "query", expected: onlyE.join(", "), yours: "(not in yours)",
        cause: `AWS saw query parameter${onlyE.length > 1 ? "s" : ""} ${onlyE.map((k) => `\`${k}\``).join(", ")} that you did not sign. A client, SDK or proxy added ${onlyE.length > 1 ? "them" : "it"} after signing.`,
        fix: "Add the parameters before signing, or stop whatever appends them.",
        facts: ["C5", "X2"],
      });
    }
    if (onlyY.length) {
      diffs.push({
        part: "query", expected: "(not in AWS)", yours: onlyY.join(", "),
        cause: `You signed query parameter${onlyY.length > 1 ? "s" : ""} ${onlyY.map((k) => `\`${k}\``).join(", ")} that AWS did not receive. A proxy may have stripped ${onlyY.length > 1 ? "them" : "it"}, or the client never sent ${onlyY.length > 1 ? "them" : "it"}.`,
        fix: "Send exactly the parameters you signed.",
        facts: ["C5", "X2"],
      });
    }
    for (const k of changed) {
      const enc = encodingCause(en.get(k)!, yn.get(k)!);
      diffs.push({
        part: "query", name: k, expected: `${k}=${en.get(k)}`, yours: `${k}=${yn.get(k)}`,
        cause: enc ? `Parameter \`${k}\`: ${enc.cause}` : `Parameter \`${k}\` has a different value than the one you signed.`,
        fix: enc ? enc.fix : "Send the value you signed, encoded with the AWS UriEncode rules.",
        facts: enc ? enc.facts : ["C5"],
        inferred: enc?.inferred,
      });
    }
    if (!onlyE.length && !onlyY.length && !changed.length) {
      diffs.push({
        part: "query", expected: expected.query, yours: yours.query,
        cause: "The same parameters are in a different order. The canonical query string is sorted by encoded name.",
        fix: "Sort parameters by name after encoding, not before.",
        facts: ["C5"],
      });
    }
  }

  // headers
  const names = [...new Set([...expected.headers.map((h) => h.name), ...yours.headers.map((h) => h.name)])];
  const ev = (list: CanonicalRequest["headers"], n: string) => list.find((h) => h.name === n)?.value;
  let headerCountDiff = 0;
  for (const n of names) {
    const e = ev(expected.headers, n);
    const y = ev(yours.headers, n);
    push("headers", n, e === undefined ? undefined : e, y === undefined ? undefined : y);
    if (e !== y) {
      diffs.push(headerDiff(n, e, y));
      if (e === undefined || y === undefined) headerCountDiff++;
    }
  }

  // signed headers
  push("signed-headers", "Signed headers", expected.signedHeaders, yours.signedHeaders);
  if (expected.signedHeaders !== yours.signedHeaders && headerCountDiff === 0) {
    diffs.push({
      part: "signed-headers", expected: expected.signedHeaders, yours: yours.signedHeaders,
      cause: "The signed headers list differs even though the headers match: usually the names are not lowercase or not sorted.",
      fix: "Lowercase every name and sort the list alphabetically, joined by `;`.",
      facts: ["C6", "C9"],
    });
  }

  // payload
  push("payload-hash", "Payload hash", expected.payloadHash, yours.payloadHash);
  if (expected.payloadHash !== yours.payloadHash) {
    const e = expected.payloadHash;
    const y = yours.payloadHash;
    let cause = "The payload hash differs. The body that was sent is not the body that was hashed (re-encoded, re-serialized or modified by a proxy).";
    let fix = "Hash the exact bytes that go on the wire, and set `x-amz-content-sha256` to the same value.";
    const facts = ["C10", "C11"];
    if (e === "UNSIGNED-PAYLOAD" || y === "UNSIGNED-PAYLOAD") {
      cause = `One side uses \`UNSIGNED-PAYLOAD\` and the other a real hash (${e === "UNSIGNED-PAYLOAD" ? "AWS" : "yours"} is unsigned).`;
      fix = "Use the same mode on both sides: `UNSIGNED-PAYLOAD` in the canonical request and in `x-amz-content-sha256`, or the real hash in both.";
    } else if (e === EMPTY_SHA || y === EMPTY_SHA) {
      cause = `One side hashed an empty body (${e === EMPTY_SHA ? "AWS" : "yours"}) while the other had a body.`;
      fix = "Hash the body you actually send. For a GET the empty hash is right.";
    }
    diffs.push({ part: "payload-hash", expected: e, yours: y, cause, fix, facts });
  }

  return { expected, yours, rows, diffs, notes };
}
