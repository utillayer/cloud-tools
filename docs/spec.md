# Cloud tools: spec

UtilLayer's free AWS fix-it tools at `https://cloud.utillayer.com`. Each tool answers one error or question engineers search for. Everything runs in the browser: no accounts, no backend, nothing a user pastes leaves their device.

## Site

| URL | Page |
|---|---|
| `/` | Collection home: what this is, the list of tools, by UtilLayer |
| `/github-oidc-aws/` | Tool 1: GitHub Actions OIDC trust lab |
| `/cloudfront-behavior/` | Tool 3 |
| `/s3-access-denied/` | Tool 4: S3 Access Denied explainer |
| `/about/`, `/privacy/` | Who builds it; "nothing you paste leaves your browser, no analytics, no cookies" |
| `/404.html` | Not found |

Every page is prerendered HTML with real, readable content (crawlers and no-JS readers get the full explanation); JavaScript adds the interactive parts. Each page has a title, meta description, canonical URL, Open Graph tags, and is listed in `sitemap.xml`. `robots.txt` allows everything and points to the sitemap.

### Share links

Every part of every tool has a "Copy link to this result" button at the end of its form (`web/src/shared/share.ts`, codec in `share-codec.ts`).

- The link is the page URL plus `#<part>=<payload>`. The payload is the part's form state as JSON, deflate-raw compressed and base64url encoded (`z…`), or plain base64url JSON (`j…`) in browsers without `CompressionStream`. Only fields that differ from the page defaults are stored.
- The fragment is never sent to a server, so sharing keeps the "nothing you paste leaves your browser" rule. Nothing is written to the address bar until the person presses the button, so pasted policies don't land in history by accident.
- Opening a link restores that part's fields, re-runs the tool and scrolls to it. Payloads over 400,000 characters, or that inflate past 1 MB, are rejected; a damaged link shows a message and leaves the defaults.
- Tool-specific state goes in `extra`: OIDC subject rows, format choice and output tab; CloudFront behavior rows (the pasted distribution config is left out); the Bedrock output tab; the SigV4 error box for the comparison part.
- Part names: `generate`, `check` (OIDC); `resolve` (Bedrock); `paths`, `origin` (CloudFront); `decode`, `evaluate` (S3); `decode`, `presigned`, `compare` (SigV4). Renaming one breaks links already shared.

## Tool 1: GitHub Actions OIDC trust lab (`/github-oidc-aws/`)

Target searches: "Not authorized to perform sts:AssumeRoleWithWebIdentity" with GitHub Actions; "GitHub OIDC sub claim"; "GitHub immutable subject claims AWS"; "token.actions.githubusercontent.com:sub trust policy". The page H1 and the first paragraph use this wording naturally.

Facts: `docs/oidc-facts.md`. Every generated value follows it; outputs that rely on the inferred immutable form for tags, environments and PRs carry a small note saying so.

### Part A: generator

Inputs:
- Owner and repository (text); owner ID and repository ID (optional, numbers), with a "how to find these" hint (`gh api repos/OWNER/REPO --jq '.id, .owner.id'`). A "Fetch IDs" button may call `https://api.github.com/repos/OWNER/REPO` from the browser for public repositories (the only network call the site makes; say so next to the button; handle rate limit and 404).
- What may assume the role (one or more rows): branch (name, `*` allowed), tag (name or pattern), environment (name), pull requests.
- Format: classic, immutable, or both (default: both when IDs are given, classic otherwise).
- AWS account ID (12 digits), role name, region (for the workflow snippet), whether the account already has the GitHub OIDC provider.

Outputs (each in a copyable code block):
1. The exact `sub` values GitHub sends for each row, in each selected format.
2. The IAM trust policy JSON: `Allow`, federated principal for `token.actions.githubusercontent.com`, `sts:AssumeRoleWithWebIdentity`, `StringEquals` on `:aud` = `sts.amazonaws.com`, and the subjects under `StringEquals` (no wildcards) or `StringLike` (any wildcard). Never a bare `repo:*` or org-wide wildcard unless the user typed it; warn when they do.
3. Terraform: the role with `jsonencode` of the same policy, plus the `aws_iam_openid_connect_provider` resource (or a `data` lookup when the provider exists).
4. AWS CLI commands as an alternative to Terraform.
5. A GitHub Actions workflow snippet: `permissions: id-token: write, contents: read`, `aws-actions/configure-aws-credentials` with `role-to-assume` and `aws-region`, and a comment that adding `environment:` to the job changes the subject.

### Part B: checker ("why is AWS refusing my role?")

Inputs: the trust policy JSON (pasted), the `sub` GitHub sent (with a hint on finding it in CloudTrail: event `AssumeRoleWithWebIdentity`, field `userIdentity.userName`), and the `aud` (default `sts.amazonaws.com`).

Evaluate like IAM for this case:
- Statements with `Effect: Allow`, principal `Federated` naming the GitHub OIDC provider (any account), action `sts:AssumeRoleWithWebIdentity` (or `sts:*` / `*`).
- Condition operators: `StringEquals`, `StringLike` (`*` and `?` wildcards, case-sensitive values), `StringNotEquals`, `StringNotLike`, with `ForAnyValue:` / `ForAllValues:` prefixes accepted for single-valued claims. Condition key names are case-insensitive. A value list matches if any value matches. All conditions in a statement must match. An explicit `Deny` that matches wins.

Output: allowed or refused, per statement and per condition, in plain language, plus a specific fix:
- Same repository but the policy has the classic form and the token has the immutable one (or the reverse): show the exact value to add.
- Branch form in the policy but environment form in the token (or the reverse): explain the `environment:` rule and show both fixes.
- Audience mismatch, wrong provider ARN, missing action, `StringEquals` used with a wildcard value: name it and show the corrected snippet.

### Part C: explainer (static, crawlable)

Short sections: what changed (immutable subject claims, July 15, 2026, `@` delimiter); who is affected (new, renamed and transferred repositories; opt-in for older ones); how to find what GitHub sends (CloudTrail); a safe migration policy that accepts both formats; the `environment:` gotcha; Azure and Google Cloud notes; sources with links. Facts only from `docs/oidc-facts.md`.

## Tool 2: Bedrock model ID resolver (`/bedrock-model-id/`)

Target searches: "Invocation of model ID ... with on-demand throughput isn't supported. Retry your request with the ID or ARN of an inference profile"; "The provided model identifier is invalid"; "Bedrock inference profile ID vs model ID"; "us. eu. apac. global. model ID prefix"; "AccessDeniedException bedrock:InvokeModel inference profile".

Facts: `docs/bedrock-facts.md` (a dated model and inference profile catalog with sources). The catalog is data in `web/src/tools/bedrock-model-id/catalog.json`, so updating it needs no code change.

Inputs: anything the user has (a model ID, an inference profile ID, a full ARN, or a pasted error message), the region they call from, and optionally the SDK (Converse API, InvokeModel, boto3, JS SDK v3, Terraform IAM).

Outputs:
1. What the input is: foundation model ID, cross-region (geographic) inference profile, global inference profile, application inference profile ARN, provisioned throughput ARN, or unknown/misspelled (closest catalog matches).
2. Which ID to call with from that region, and the regions the request may be routed to.
3. The IAM policy statements needed (inference profile ARN plus the foundation model ARNs in every destination region), as JSON and Terraform.
4. A short code snippet for the chosen SDK.
5. Plain-language fix for the pasted error.

## Tool 3: CloudFront path and header tester (`/cloudfront-behavior/`)

Target searches: "CloudFront path pattern not matching"; "CloudFront cache behavior order precedence"; "CloudFront origin request policy forward Host header S3 Lambda function URL"; "x-amz-content-sha256 origin request policy"; "CloudFront 403 Lambda function URL OAC".

Facts: `docs/cloudfront-facts.md`.

Part A, path matching: the user lists cache behaviors in order (path pattern, origin label) plus the default, and types request paths. The tool shows which behavior serves each path and why (first match in order, case-sensitive, `*` and `?`, leading slash handling, query string ignored, default `*`), and flags patterns that can never match because an earlier one shadows them.

Part B, what reaches the origin: the user picks the cache policy and origin request policy (AWS managed ones by name, or custom lists of headers, cookies and query strings) and the origin type (S3 with OAC, Lambda function URL with OAC, custom origin). The tool shows what is in the cache key, what is forwarded, and warns about known traps (forwarding Host to S3 or Lambda URLs, headers CloudFront does not allow in an origin request policy, Authorization handling, query strings dropped by CachingOptimized).

Part C, explainer: static, crawlable sections for each trap, with sources.

## Tool 4: S3 Access Denied explainer (`/s3-access-denied/`)

Target searches: "S3 Access Denied (403)"; "AccessDenied when calling the GetObject operation"; "because no identity-based policy allows the s3:GetObject action"; "with an explicit deny in a resource-based policy"; "S3 403 instead of 404".

Facts: `docs/s3-access-denied-facts.md` (AWS documentation only, with IDs; inferences are marked).

Part A, decode an error: the user pastes an AccessDenied message (CLI text or XML). The tool extracts the principal ARN, action, resource, the named policy type and whether the deny is explicit or implicit, then explains it in plain language with ordered fix steps that cite fact IDs. Unknown or generic "Access Denied" messages get a checklist ordered by likelihood.

Part B, evaluate policies: the user gives the action, resource, principal ARN, bucket owner account, and optionally the identity policy, bucket policy, KMS key policy, whether SSE-KMS is used, whether Block Public Access restricts public buckets, and whether the caller is anonymous. The tool evaluates Effect, Action/NotAction, Resource/NotResource, Principal (account, ARN, `*`) and wildcards. Explicit deny wins. Same account: an allow in either policy is enough. Cross account: both must allow. It evaluates no conditions: a statement with a Condition (or a policy variable) is reported as "depends on conditions, can't tell". Detectors: bucket ARN vs object ARN, missing `s3:ListBucket` (403 instead of 404), missing KMS permissions, account root vs role principal, wildcard in a Principal ARN.

Part C, explainer: static, crawlable sections for each cause with fact links and sources. Everything runs in the browser.

## Tool 5: SignatureDoesNotMatch decoder (`/sigv4-signature-mismatch/`)

Target searches: "SignatureDoesNotMatch: The request signature we calculated does not match the signature you provided"; "S3 presigned URL SignatureDoesNotMatch"; "SigV4 canonical request mismatch"; "RequestTimeTooSkewed".

Facts: `docs/sigv4-facts.md` (AWS documentation only, with IDs; inferences are marked). The tool never asks for or handles a secret key, and the page says so.

Part A, decode an error: the user pastes the S3 XML error (or CLI text). The tool extracts the access key ID, `StringToSign` and `CanonicalRequest` (decoding the `...Bytes` hex forms when only those are present), explains the string to sign (algorithm, date, credential scope, hash) and the canonical request, and lists likely causes with fact IDs.

Part B, check a presigned URL: the user pastes the URL. The tool reads algorithm, credential (key ID, date, region, service, terminator), `X-Amz-Date`, `X-Amz-Expires`, signed headers and token presence, and reports findings: expired (against the current time), region in the scope vs the host, expiry over 604800, credential date vs `X-Amz-Date`, `ASIA` key without `X-Amz-Security-Token`, host not signed, host style (virtual-hosted, path-style, other), and extra signed headers that must be sent unchanged.

Part C, diff canonical requests (optional): the user pastes the canonical request their signer built. The tool splits both into method, path, query, headers, signed headers and payload hash, and names each differing part with a likely cause and fix (path encoding, header added or changed, host changed, payload hash, query order).

Part D, explainer: static, crawlable sections for the signing steps and each cause, with fact links and sources. Everything runs in the browser.

## Non-goals for now

No accounts, no saving, no analytics, no ads.
