# SigV4 "SignatureDoesNotMatch": facts the tool relies on

Checked on 2026-12-07 against AWS documentation only. Every rule the tool applies must trace to a line here, and every line here to a source. Each fact has an ID in brackets; the code cites these IDs. Lines marked **Inferred** are not stated on a page that was re-read for this file (or are not stated by AWS at all); the tool labels its output the same way. When AWS changes something, update this file first.

Sources:
- S1: IAM User Guide, "Create a signed AWS API request" (`create-signed-request.html`). Re-read 2026-12-07.
- S2: IAM User Guide, "Elements of an AWS API request signature" (`reference_sigv-signing-elements.html`). Re-read 2026-12-07.
- S3: S3 User Guide, "Download and upload objects with presigned URLs" (`using-presigned-url.html`). Re-read 2026-12-07.
- S4: S3 API Reference, "Authenticating Requests: Using Query Parameters (AWS Signature Version 4)" (`sigv4-query-string-auth.html`). The page could not be fetched on 2026-12-07; facts from it are marked Inferred.
- S5: S3 API Reference, "Error Responses" (`ErrorResponses.html`). The page could not be fetched on 2026-12-07; facts from it are marked Inferred.

## Canonical request (S1, S2)

- [C1] The canonical request is six parts joined by newlines: HTTP method, canonical URI, canonical query string, canonical headers (each ends with a newline, so a blank line follows the block), signed headers, hashed payload. (S1)
- [C2] Canonical URI is the URI-encoded absolute path, starting with the `/` after the domain name. An empty path is `/`. The `/` in the path is not encoded. (S1)
- [C3] UriEncode: encode every byte except `A-Z a-z 0-9 - . _ ~`. A space is `%20`, never `+`. Hex digits are uppercase (`%1A`). `/` is encoded everywhere except in an object key name. (S1)
- [C4] **Inferred** (S1 states the S3 form only): S3 URI-encodes the path once. Most other services encode the path twice. The S3 docs page quoted here shows single encoding, and the other half is from the general SigV4 rules.
- [C5] Canonical query string: URI-encode each name and value, then sort by encoded key name. A subresource such as `?acl` becomes `acl=`. No query string means an empty line. (S1)
- [C6] Canonical headers are `lowercase(name):trim(value)`, sorted by name. Sequential spaces in a value become one space. Multiple values are joined with commas. (S1)
- [C7] The `host` header (HTTP/1.1) or `:authority` (HTTP/2) must be signed, as must every `x-amz-*` header sent, including `x-amz-security-token` with temporary credentials. If `Content-Type` is present in the request it must be in the canonical headers. Other standard headers may be signed. (S1, S2)
- [C8] Do not sign hop-by-hop headers that proxies change: `connection`, `x-amzn-trace-id`, `user-agent`, `keep-alive`, `transfer-encoding`, `TE`, `trailer`, `upgrade`, `proxy-authorization`, `proxy-authenticate`. (S1)
- [C9] Signed headers is the sorted, semicolon-separated list of the lowercase names in the canonical headers, for example `host;x-amz-content-sha256;x-amz-date`. (S1)
- [C10] Hashed payload is lowercase hex SHA-256 of the body. With no body it is the hash of the empty string (`e3b0c442...b855`). (S1)
- [C11] For S3, `x-amz-content-sha256` is required and carries the payload hash. For an unsigned payload, put the literal `UNSIGNED-PAYLOAD` in the canonical request and send the same value in `x-amz-content-sha256`. (S1)

## String to sign and credential scope (S1, S2)

- [T1] String to sign is four lines, with no trailing newline: algorithm, request date time, credential scope, hex SHA-256 of the canonical request. (S1)
- [T2] The SigV4 algorithm is `AWS4-HMAC-SHA256`. SigV4a uses `AWS4-ECDSA-P256-SHA256`. (S1)
- [T3] The request date time is UTC ISO 8601 basic format `YYYYMMDDTHHMMSSZ`, without milliseconds. The date in the credential scope must match the date of the request. AWS reads it from `x-amz-date` (header or query parameter), else the `date` header. (S2)
- [T4] Credential scope is `YYYYMMDD/region/service/aws4_request`, with region, service and terminator in lowercase. The credential is the access key ID followed by `/` and the scope. It restricts the signature to that Region and service. (S1, S2)
- [T5] The signing key is derived by chaining HMAC-SHA256 over `"AWS4"+secret` with the date, region, service and `aws4_request`. The signature is the lowercase hex HMAC of the string to sign. Only the signer needs the secret key; this tool never needs it. (S1)

## Presigned URLs (S1, S3, S4)

- [P1] A SigV4 query-string request carries `X-Amz-Algorithm`, `X-Amz-Credential`, `X-Amz-Date`, `X-Amz-SignedHeaders` and `X-Amz-Signature`. A presigned S3 URL also carries `X-Amz-Expires`. (S1 for the first five; `X-Amz-Expires` is from S4, Inferred.)
- [P2] With the AWS CLI or SDKs the expiry can be as high as 7 days (S3). In seconds that is 604800, the documented `X-Amz-Expires` maximum (S4, Inferred for the number). The S3 console allows 1 minute to 12 hours. (S3)
- [P3] A URL signed with temporary credentials stops working when those credentials expire, even if a longer expiry was requested. IAM user keys can sign for up to 7 days. (S3)
- [P4] With temporary credentials, `X-Amz-Security-Token` must be in the query string (or header). Some services want it in the canonical request, others add it after signing. (S1)
- [P5] **Inferred** (IAM identifier docs, not re-read): access key IDs starting `AKIA` are long-term keys and `ASIA` are temporary keys, so an `ASIA` key without a token can't work.
- [P6] S3 checks the expiry when the HTTP request arrives. A download started before expiry continues. (S3)
- [P7] The signature depends on the HTTP method, the headers and the query string being exactly what was signed. (S3 FAQ)
- [P8] If the URL signs more headers than `host` (listed in `X-Amz-SignedHeaders`), the request must send those headers with the signed values. (S1, S3 FAQ)
- [P9] The access key's principal needs permission for the operation, or the request fails with AccessDenied rather than a signature error. (S3)

## S3 error response (S5, Inferred)

- [E1] **Inferred**: `SignatureDoesNotMatch` is HTTP 403. The XML error body includes `Code`, `Message`, `AWSAccessKeyId`, `StringToSign`, `SignatureProvided`, `StringToSignBytes`, `CanonicalRequest`, `CanonicalRequestBytes`, `RequestId` and `HostId`. Which fields appear varies; presigned and SDK errors often include them.
- [E2] **Inferred**: the `...Bytes` fields hold the same text as space-separated hex bytes (UTF-8), so the tool decodes them when the plain field is missing.
- [E3] **Inferred**: `RequestTimeTooSkewed` is returned when the request time differs from S3's by more than 15 minutes.
- [E4] **Inferred**: S3 builds the `CanonicalRequest` in the error from the request it received, using the signed headers the client listed. Compare it with the one your signer built.

## Common causes (X)

- [X1] Clock skew: S3 FAQ says to sync the system clock with NTP because small drifts can invalidate signatures. (S3) The 15 minute window is E3 (Inferred).
- [X2] Proxies can modify headers or query strings after signing; test without the proxy. (S3 FAQ)
- [X3] Wrong region in the credential scope: the scope restricts the signature to one Region (T4, S1), so a URL signed for `us-east-1` and sent to a `eu-west-1` endpoint fails. **Inferred** for the exact error.
- [X4] A header present in the signed set but changed or missing at send time (for example `Content-Type`) fails, because the canonical headers no longer match (C7, P8). **Inferred** for the exact error.
- [X5] The `host` value is signed (C7). A proxy, CDN or custom domain that sends a different Host to S3 fails. **Inferred** for CloudFront specifics.
- [X6] Path encoding: space must be `%20` and not `+`, hex uppercase, non-ASCII bytes percent-encoded once for S3 (C2, C3, C4).
- [X7] Virtual-hosted style (`bucket.s3.region.amazonaws.com/key`) and path style (`s3.region.amazonaws.com/bucket/key`) give different host and path, so a signature made for one fails on the other. **Inferred** from C2 and C7.
- [X8] Wrong secret key or a signer reading the wrong profile. **Inferred**: the docs describe the derivation (T5) but not this symptom.

## Sources

- https://docs.aws.amazon.com/IAM/latest/UserGuide/create-signed-request.html
- https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-signing-elements.html
- https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html
- https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
- https://docs.aws.amazon.com/AmazonS3/latest/API/ErrorResponses.html
