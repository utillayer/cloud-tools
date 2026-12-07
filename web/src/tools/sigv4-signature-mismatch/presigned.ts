// Part B: parse and check a presigned URL. Pure; facts in docs/sigv4-facts.md.
// Only the public parts of a URL are read. The signature value is never verified
// (that needs the secret key, which this tool never asks for).

import { keyKind, parseAmzDate } from "./error.ts";

export const MAX_EXPIRES = 604800;

export interface Finding {
  id: string;
  severity: "error" | "warning" | "info";
  title: string;
  message: string;
  facts: string[];
  inferred?: boolean;
}

export type HostStyle = "virtual-hosted" | "path-style" | "other";

export interface PresignedUrl {
  valid: boolean;
  error?: string;
  host?: string;
  path?: string;
  hostStyle?: HostStyle;
  bucket?: string;
  /** Region read from an S3 endpoint host; "us-east-1" for the global s3.amazonaws.com. */
  hostRegion?: string;
  globalEndpoint?: boolean;
  algorithm?: string;
  credential?: string;
  accessKeyId?: string;
  scopeDate?: string;
  region?: string;
  service?: string;
  terminator?: string;
  amzDate?: string;
  expires?: number;
  signedHeaders: string[];
  hasToken: boolean;
  hasSignature: boolean;
  /** When the URL stops working, from X-Amz-Date plus X-Amz-Expires. */
  expiresAtIso?: string;
  findings: Finding[];
}

const HOST_RE = /^(?:(.+)\.)?s3(?:-fips)?(?:[.-]dualstack)?[.-]([a-z]{2}(?:-[a-z]+)+-\d+)\.amazonaws\.com(?:\.cn)?$/;
const GLOBAL_RE = /^(?:(.+)\.)?s3\.amazonaws\.com$/;

export function parseHost(host: string): { hostStyle: HostStyle; bucket?: string; region?: string; global?: boolean } {
  const h = host.toLowerCase().replace(/:\d+$/, "");
  const m = HOST_RE.exec(h);
  if (m) return { hostStyle: m[1] ? "virtual-hosted" : "path-style", bucket: m[1], region: m[2] };
  const g = GLOBAL_RE.exec(h);
  if (g) return { hostStyle: g[1] ? "virtual-hosted" : "path-style", bucket: g[1], region: "us-east-1", global: true };
  return { hostStyle: "other" };
}

export function parsePresignedUrl(input: string, opts: { now?: Date } = {}): PresignedUrl {
  const now = opts.now ?? new Date();
  const empty: PresignedUrl = { valid: false, signedHeaders: [], hasToken: false, hasSignature: false, findings: [] };
  const raw = input.trim().replace(/\s+/g, "");
  if (!raw) return { ...empty, error: "empty" };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ...empty, error: "That doesn't look like a full URL. Paste it starting with https://." };
  }
  const q = url.searchParams;
  const get = (n: string) => q.get(n) ?? undefined;
  const findings: Finding[] = [];
  const out: PresignedUrl = { ...empty, findings, host: url.host, path: url.pathname };

  out.algorithm = get("X-Amz-Algorithm");
  out.credential = get("X-Amz-Credential");
  out.amzDate = get("X-Amz-Date");
  const expiresRaw = get("X-Amz-Expires");
  out.signedHeaders = (get("X-Amz-SignedHeaders") ?? "").split(";").filter(Boolean);
  out.hasToken = q.has("X-Amz-Security-Token");
  out.hasSignature = !!get("X-Amz-Signature");

  if (!out.algorithm && !out.credential && !out.amzDate) {
    return { ...out, error: "No X-Amz-Algorithm, X-Amz-Credential or X-Amz-Date in this URL. It isn't a SigV4 presigned URL (an old Signature Version 2 URL uses AWSAccessKeyId, Expires and Signature)." };
  }
  out.valid = true;

  const missing = ["X-Amz-Algorithm", "X-Amz-Credential", "X-Amz-Date", "X-Amz-Expires", "X-Amz-SignedHeaders", "X-Amz-Signature"].filter((n) => !q.get(n));
  if (missing.length) {
    findings.push({
      id: "missing-params",
      severity: "error",
      title: "Required query parameters are missing",
      message: `Missing: ${missing.map((m) => `\`${m}\``).join(", ")}. A link copied from a chat or email may have been cut at an \`&\`.`,
      facts: ["P1"],
    });
  }
  if (out.algorithm && out.algorithm !== "AWS4-HMAC-SHA256") {
    findings.push({
      id: "algorithm",
      severity: "warning",
      title: "Not the usual SigV4 algorithm",
      message: `\`X-Amz-Algorithm\` is \`${out.algorithm}\`. Plain SigV4 uses \`AWS4-HMAC-SHA256\`.`,
      facts: ["T2"],
    });
  }

  // Credential
  if (out.credential) {
    const parts = out.credential.split("/");
    if (parts.length === 5) {
      [out.accessKeyId, out.scopeDate, out.region, out.service, out.terminator] = parts;
      if (out.terminator !== "aws4_request") {
        findings.push({
          id: "credential-scope",
          severity: "error",
          title: "Credential scope must end in aws4_request",
          message: `The scope ends in \`${out.terminator}\`. It must be \`YYYYMMDD/region/service/aws4_request\`, all lowercase.`,
          facts: ["T4"],
        });
      }
    } else {
      out.accessKeyId = parts[0];
      findings.push({
        id: "credential-scope",
        severity: "error",
        title: "Credential has the wrong number of parts",
        message: `\`X-Amz-Credential\` should be 5 parts separated by \`/\`: access key ID, date, region, service, \`aws4_request\`. This one has ${parts.length}. If you built the URL by hand, check the \`/\` characters were encoded as \`%2F\` and not turned into something else.`,
        facts: ["T4"],
      });
    }
  }

  // Dates and expiry
  const signedAt = out.amzDate ? parseAmzDate(out.amzDate) : undefined;
  if (out.amzDate && !signedAt) {
    findings.push({
      id: "amz-date-format",
      severity: "error",
      title: "X-Amz-Date is not in the right format",
      message: `\`${out.amzDate}\` must be UTC in the form \`YYYYMMDDTHHMMSSZ\`, with no dashes, colons or milliseconds.`,
      facts: ["T3"],
    });
  }
  if (signedAt && out.scopeDate && out.amzDate && out.amzDate.slice(0, 8) !== out.scopeDate) {
    findings.push({
      id: "date-mismatch",
      severity: "error",
      title: "Credential date and X-Amz-Date disagree",
      message: `The credential scope says ${out.scopeDate} but \`X-Amz-Date\` is ${out.amzDate}. The date in the scope must match the date of the request. This usually means the URL was assembled from two different clocks or a cached scope.`,
      facts: ["T3", "T4"],
    });
  }
  if (expiresRaw !== undefined) {
    const n = /^\d+$/.test(expiresRaw) ? Number(expiresRaw) : NaN;
    if (Number.isNaN(n) || n < 1) {
      findings.push({
        id: "expires-invalid",
        severity: "error",
        title: "X-Amz-Expires is not a positive number of seconds",
        message: `\`X-Amz-Expires\` is \`${expiresRaw}\`. It is a whole number of seconds.`,
        facts: ["P1", "P2"],
        inferred: true,
      });
    } else {
      out.expires = n;
      if (n > MAX_EXPIRES) {
        findings.push({
          id: "expires-too-long",
          severity: "error",
          title: "Expiry is over the 7 day maximum",
          message: `\`X-Amz-Expires\` is ${n} seconds. The maximum is ${MAX_EXPIRES} (7 days). Ask your signer for 604800 or less.`,
          facts: ["P2"],
        });
      }
    }
  }
  if (signedAt && out.expires !== undefined) {
    const end = new Date(signedAt.getTime() + out.expires * 1000);
    out.expiresAtIso = end.toISOString();
    if (now.getTime() > end.getTime()) {
      findings.push({
        id: "expired",
        severity: "error",
        title: "The URL has expired",
        message: `Signed at ${signedAt.toISOString()} for ${out.expires} seconds, so it stopped working at ${end.toISOString()}. S3 checks this when the request arrives. Sign a new URL. If you did sign a long expiry and it still died early, the signing credentials probably expired first.`,
        facts: ["P3", "P6"],
      });
    }
  }
  if (signedAt && signedAt.getTime() - now.getTime() > 15 * 60 * 1000) {
    findings.push({
      id: "future-date",
      severity: "warning",
      title: "X-Amz-Date is in the future",
      message: `The URL says it was signed at ${signedAt.toISOString()}, more than 15 minutes ahead of this device's clock. Either the signer's clock runs fast or this device's runs slow. Sync both with NTP.`,
      facts: ["X1", "E3"],
      inferred: true,
    });
  }

  // Host, region, style
  const host = parseHost(url.host);
  out.hostStyle = host.hostStyle;
  out.bucket = host.bucket;
  out.hostRegion = host.region;
  out.globalEndpoint = host.global;
  if (host.hostStyle === "path-style") out.bucket = url.pathname.split("/")[1] || undefined;

  if (host.hostStyle === "other") {
    findings.push({
      id: "host-style",
      severity: "info",
      title: "The host is not a plain S3 endpoint",
      message: `\`${url.host}\` is a custom domain, CloudFront distribution, access point or another endpoint. The signature covers the host, so the request must reach S3 with exactly the host the signer used. A proxy or CDN that rewrites Host breaks it.`,
      facts: ["C7", "X5"],
      inferred: true,
    });
  } else {
    findings.push({
      id: "host-style",
      severity: "info",
      title: host.hostStyle === "virtual-hosted" ? "Virtual-hosted style host" : "Path-style host",
      message:
        host.hostStyle === "virtual-hosted"
          ? `The bucket \`${host.bucket}\` is in the host and the path is the key. Changing to path style (\`s3.${host.region}.amazonaws.com/${host.bucket}/key\`) changes both the host and the path, so the URL must be used as signed.`
          : `The bucket is the first path segment. Switching to virtual-hosted style changes the host and the path, so the URL must be used as signed.`,
      facts: ["C2", "C7", "X7"],
      inferred: true,
    });
  }
  if (host.region && out.region && host.region !== out.region) {
    const globalNote = host.global ? " The global endpoint `s3.amazonaws.com` is us-east-1, so for a bucket in another Region use a Regional endpoint and sign for that Region." : "";
    findings.push({
      id: "region-mismatch",
      severity: host.global ? "warning" : "error",
      title: "Region in the credential does not match the host",
      message: `The credential scope says \`${out.region}\` but the host is in \`${host.region}\`. A scope is valid for one Region only, so S3 recomputes the signature for the host's Region and it doesn't match.${globalNote} Sign with the bucket's Region.`,
      facts: ["T4", "X3"],
      inferred: true,
    });
  }
  if (out.service && host.hostStyle !== "other" && out.service !== "s3") {
    findings.push({
      id: "service-mismatch",
      severity: "error",
      title: "Service in the credential is not s3",
      message: `The scope says service \`${out.service}\` but this is an S3 host. It must be \`s3\`.`,
      facts: ["T4"],
    });
  }

  // Signed headers
  if (out.signedHeaders.length > 0 && !out.signedHeaders.includes("host")) {
    findings.push({
      id: "host-not-signed",
      severity: "error",
      title: "host is not in the signed headers",
      message: "`X-Amz-SignedHeaders` must include `host`.",
      facts: ["C7", "C9"],
    });
  }
  const extra = out.signedHeaders.filter((h) => h !== "host");
  if (extra.length) {
    findings.push({
      id: "extra-signed-headers",
      severity: "info",
      title: "Extra headers are signed and must be sent unchanged",
      message: `The URL signs ${extra.map((h) => `\`${h}\``).join(", ")} besides \`host\`. The request must send each of them with exactly the value used when signing${extra.includes("content-type") ? ". For `content-type` that means the same MIME type, spelled the same way, on the PUT or GET" : ""}. Any other header added later, or a different value, gives SignatureDoesNotMatch.`,
      facts: ["C7", "P8", "X4"],
    });
  }

  // Credentials kind and token
  const kind = keyKind(out.accessKeyId);
  if (kind === "temporary" && !out.hasToken) {
    findings.push({
      id: "missing-token",
      severity: "error",
      title: "Temporary key without X-Amz-Security-Token",
      message: `\`${out.accessKeyId}\` starts with ASIA, which marks temporary credentials from STS (an assumed role, SSO or instance profile). Those URLs must carry \`X-Amz-Security-Token\`. Without it the key is not valid on its own. Check the link was not cut, or re-sign with the session token set.`,
      facts: ["P4", "P5"],
      inferred: true,
    });
  } else if (kind === "temporary") {
    findings.push({
      id: "temporary-session",
      severity: "info",
      title: "Signed with temporary credentials",
      message: "The URL stops working when the session credentials expire, even before `X-Amz-Expires`.",
      facts: ["P3"],
    });
  } else if (kind === "long-term" && out.hasToken) {
    findings.push({
      id: "token-with-akia",
      severity: "warning",
      title: "Session token with a long-term key",
      message: `\`${out.accessKeyId}\` starts with AKIA (an IAM user key) but the URL has a security token. A token belongs with an ASIA key. The signer may have mixed credentials from two sources.`,
      facts: ["P4", "P5"],
      inferred: true,
    });
  }
  return out;
}

export function severityOrder(f: Finding): number {
  return f.severity === "error" ? 0 : f.severity === "warning" ? 1 : 2;
}
