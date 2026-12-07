// Part A: parse a pasted SignatureDoesNotMatch error and explain its string to sign.
// Pure; facts in docs/sigv4-facts.md. Never handles a secret key.

export interface ParsedError {
  format: "xml" | "text" | "empty";
  code?: string;
  message?: string;
  accessKeyId?: string;
  stringToSign?: string;
  canonicalRequest?: string;
  signatureProvided?: string;
  requestId?: string;
  /** True when the value came from the hex `...Bytes` field. */
  stringToSignFromBytes?: boolean;
  canonicalRequestFromBytes?: boolean;
}

export interface StringToSignParts {
  algorithm?: string;
  requestDate?: string;
  /** ISO form of the request date, when it parses. */
  requestDateIso?: string;
  scope?: string;
  scopeDate?: string;
  region?: string;
  service?: string;
  terminator?: string;
  canonicalRequestHash?: string;
  problems: { message: string; facts: string[]; inferred?: boolean }[];
}

const decodeEntities = (s: string): string =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

function xmlField(text: string, tag: string): string | undefined {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text);
  return m ? decodeEntities(m[1]!) : undefined;
}

/** "41 57 53" (hex bytes) to text. Returns undefined when it is not clean hex. */
export function decodeHexBytes(hex: string): string | undefined {
  const tokens = hex.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || !tokens.every((t) => /^[0-9a-fA-F]{2}$/.test(t))) return undefined;
  const bytes = Uint8Array.from(tokens.map((t) => parseInt(t, 16)));
  return new TextDecoder("utf-8").decode(bytes);
}

export function parseError(text: string): ParsedError {
  const raw = text.trim();
  if (!raw) return { format: "empty" };
  if (/<Error>|<Code>/.test(raw)) {
    const out: ParsedError = { format: "xml" };
    out.code = xmlField(raw, "Code");
    out.message = xmlField(raw, "Message");
    out.accessKeyId = xmlField(raw, "AWSAccessKeyId");
    out.signatureProvided = xmlField(raw, "SignatureProvided");
    out.requestId = xmlField(raw, "RequestId");
    let sts = xmlField(raw, "StringToSign");
    if (sts === undefined) {
      const b = xmlField(raw, "StringToSignBytes");
      const d = b === undefined ? undefined : decodeHexBytes(b);
      if (d !== undefined) {
        sts = d;
        out.stringToSignFromBytes = true;
      }
    }
    let cr = xmlField(raw, "CanonicalRequest");
    if (cr === undefined) {
      const b = xmlField(raw, "CanonicalRequestBytes");
      const d = b === undefined ? undefined : decodeHexBytes(b);
      if (d !== undefined) {
        cr = d;
        out.canonicalRequestFromBytes = true;
      }
    }
    out.stringToSign = sts;
    out.canonicalRequest = cr;
    return out;
  }
  const out: ParsedError = { format: "text" };
  const code = /\(([A-Za-z]+)\)/.exec(raw)?.[1] ?? /\b(SignatureDoesNotMatch|RequestTimeTooSkewed|ExpiredToken|InvalidAccessKeyId|AuthorizationQueryParametersError)\b/.exec(raw)?.[1];
  out.code = code;
  const key = /\b((?:AKIA|ASIA)[A-Z0-9]{12,})\b/.exec(raw)?.[1];
  out.accessKeyId = key;
  out.message = raw.split("\n")[0]!.slice(0, 300);
  return out;
}

/** Access key kind from the ID prefix. Inferred (P5). */
export function keyKind(id: string | undefined): "long-term" | "temporary" | "unknown" {
  if (!id) return "unknown";
  if (id.startsWith("ASIA")) return "temporary";
  if (id.startsWith("AKIA")) return "long-term";
  return "unknown";
}

const AMZ_DATE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;

export function parseAmzDate(s: string): Date | undefined {
  const m = AMZ_DATE.exec(s);
  if (!m) return undefined;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!));
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export function explainStringToSign(sts: string): StringToSignParts {
  const lines = sts.replace(/\r\n/g, "\n").split("\n");
  const [algorithm, requestDate, scope, hash] = lines;
  const out: StringToSignParts = { algorithm, requestDate, scope, canonicalRequestHash: hash, problems: [] };
  if (lines.length !== 4) {
    out.problems.push({ message: `The string to sign should have 4 lines and this one has ${lines.length}.`, facts: ["T1"] });
  }
  if (algorithm && algorithm !== "AWS4-HMAC-SHA256") {
    out.problems.push({
      message: algorithm === "AWS4-ECDSA-P256-SHA256" ? "This is SigV4a (ECDSA), not SigV4. The credential scope has no region." : `Algorithm \`${algorithm}\` is not the SigV4 value \`AWS4-HMAC-SHA256\`.`,
      facts: ["T2"],
    });
  }
  const iso = requestDate ? parseAmzDate(requestDate) : undefined;
  if (requestDate) {
    if (iso) out.requestDateIso = iso.toISOString();
    else out.problems.push({ message: `Request date \`${requestDate}\` is not in the form YYYYMMDDTHHMMSSZ.`, facts: ["T3"] });
  }
  if (scope) {
    const parts = scope.split("/");
    if (algorithm === "AWS4-ECDSA-P256-SHA256") {
      [out.scopeDate, out.service, out.terminator] = parts;
    } else {
      [out.scopeDate, out.region, out.service, out.terminator] = parts;
    }
    const expectedParts = algorithm === "AWS4-ECDSA-P256-SHA256" ? 3 : 4;
    if (parts.length !== expectedParts || out.terminator !== "aws4_request") {
      out.problems.push({ message: `Credential scope \`${scope}\` should look like YYYYMMDD/region/service/aws4_request.`, facts: ["T4"] });
    }
    if (requestDate && out.scopeDate && requestDate.slice(0, 8) !== out.scopeDate) {
      out.problems.push({ message: `The date in the scope (${out.scopeDate}) is not the date of the request (${requestDate.slice(0, 8)}).`, facts: ["T3", "T4"] });
    }
  }
  if (hash !== undefined && !/^[0-9a-f]{64}$/.test(hash)) {
    out.problems.push({ message: "The last line should be 64 lowercase hex characters, the SHA-256 of the canonical request.", facts: ["T1"] });
  }
  return out;
}
