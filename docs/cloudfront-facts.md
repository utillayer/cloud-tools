# CloudFront cache behaviors and origin requests: facts the tool relies on

Checked on 2026-12-06 against the Amazon CloudFront Developer Guide (and one API reference page). Every rule the tool applies must trace to a line here, and every line here to a source. Each fact has an ID in brackets; the code cites these IDs. Lines marked **Inferred** are not stated by AWS; the tool labels its output the same way. When AWS changes something, update this file first.

## Path patterns (source: S1)

- [P1] Requested paths are compared with path patterns in the order the cache behaviors are listed in the distribution (console order, or the order in `DistributionConfig` for the API). The first match determines the behavior. A later pattern is not used even if it also matches.
- [P2] The default cache behavior is always processed last. Its path pattern is `*` (all files) and can't be changed. A request that matches no other pattern gets the default behavior.
- [P3] The leading `/` is optional. CloudFront treats `/images/*.jpg` and `images/*.jpg` the same; if it's missing, it is implied.
- [P4] Path patterns are case-sensitive: `*.jpg` doesn't apply to `LOGO.JPG`.
- [P5] `*` matches 0 or more characters. `?` matches exactly 1 character. `*.doc?` does not match `.doc` files because `?` needs one character.
- [P6] A pattern applies to the directory and its subdirectories: `images/*.jpg` matches `images/product1/x.jpg`. So `*` crosses `/`. `a*.jpg` matches `abra/cadabra/magic.jpg`.
- [P7] CloudFront does not consider query strings or cookies when evaluating the path pattern.
- [P8] Maximum length of a path pattern: 255 characters.
- [P9] Allowed characters: `A-Z`, `a-z`, `0-9`, and `_ - . * $ / ~ " ' @ : +`, plus `&` (passed and returned as `&amp;`). AWS's character list does not include `?`, but [P5] documents `?` as a wildcard, so the tool accepts it.
- [P10] Path normalization: CloudFront normalizes URI paths consistent with RFC 3986 and then matches the behavior. Multiple slashes (`//`) and dot segments (`..`) are removed. Example: with `/a/b*` and `/a*`, `/a/b?c=1` matches `/a/b*`, but `/a/b/..?c=1` matches `/a*`. After matching, CloudFront sends the raw URI path to the origin.
- [P11] **Inferred**: AWS does not say how percent-encoded characters (`%20`, `%2F`) are compared to patterns. The tool compares the path as typed (after [P10] steps) and warns when a path contains `%`.
- [P12] **Inferred**: because of [P10], a pattern that itself contains `//`, `/./` or `/../` can never match a normalized path. The tool warns about it.
- [P13] **Inferred**: `?` in a pattern matches any one character, including `/`. AWS only says "exactly 1 character".
- [P14] Order matters for security: if a request matches a behavior without signed URLs before one with signed URLs, viewers get the content without signing. To give a subdirectory its own behavior, place it above the broader one.
- [P15] Quota: 75 cache behaviors per distribution by default (S12).

### Shadowing (how the tool applies P1 to P6)

- [P16] **Inferred** from [P1]: a behavior can never be used if an earlier behavior's pattern matches every path the later one matches. The tool only flags this when it can prove it by matching the earlier pattern against the later pattern symbol by symbol: an earlier `*` may stand for any run of the later pattern (literals, `?` or `*`), an earlier `?` for one later literal or `?`, and an earlier literal only for the same literal (case-sensitive). If that proof fails, the tool says nothing, even if shadowing might still be true. Example: `/api/*` before `/api/v1/*` shadows the second.
- [P17] **Inferred** from [P2]: if a non-default behavior uses `*` or `/*`, the default behavior is never used.

## Cache policy vs origin request policy

- [C1] Values (query strings, headers, cookies) in the cache key, set by a cache policy, are automatically included in origin requests (S4, S5, S6).
- [C2] An origin request policy adds values to origin requests without adding them to the cache key (S5, S6).
- [C3] To use an origin request policy, the cache behavior must also use a cache policy (S6, S7).
- [C4] With no origin request policy, the origin request includes the values in the cache policy and nothing more (S7). Every origin request always includes the URL path (without query string), the body, and the headers CloudFront adds to every origin request, including `Host`, `User-Agent` and `X-Amz-Cf-Id` (S5).
- [C5] Cache policy header options: `none` or include specified headers. You cannot specify all headers in a cache policy, or a header block list (S4, S6).
- [C6] Cache policy cookie and query string options: none, all, include specified, all except (S4).
- [C7] Origin request policy header options (API names): `none`, `whitelist`, `allViewer`, `allViewerAndWhitelistCloudFront`, `allExcept`. Cookies and query strings: none, all, include specified (`whitelist`), all except (`allExcept`) (S8, S13).
- [C8] How the two combine (S6 table): cache none + origin X = X. Cache all + origin anything = all. Cache allow list + origin allow list = union. Cache allow list + origin block list = the cache list is forwarded even if blocked. Cache block list + origin allow list = the origin list is forwarded even if blocked. Cache block list + origin block list = all except the union. Origin all = all.
- [C9] In a cache policy, `*` in header and query string names is literal. In cookie names (both policy types) `*` is a wildcard for 0 or more characters, and a cookie name can't be only asterisks (S4, S8).
- [C10] Compression: if the cache policy enables Gzip or Brotli, CloudFront includes a normalized `Accept-Encoding` (for example `br,gzip`) in the cache key and the origin request, and adding `Accept-Encoding` to an origin request policy has no effect (S4).
- [C11] TTLs: if min, default and max TTL are all 0, caching is disabled. A min TTL above 0 caches even when the origin sends `no-cache`, `no-store` or `private` (S4).
- [C12] Quotas: 10 headers, 10 cookies, 10 query strings per cache policy and per origin request policy, total names length 1024. 20 custom policies of each kind per account (S12).

## Headers

- [H1] `Host`: if not forwarded, CloudFront sets it to the origin's domain name. You can't cache based on `Host` for Amazon S3 or MediaStore origins (S9).
- [H2] When an origin request policy removes the viewer's `Host` (all viewer headers except `Host`), CloudFront adds a new `Host` with the origin's domain name (S3, S8).
- [H3] `User-Agent`: if not forwarded, CloudFront replaces it with `Amazon CloudFront` (S9).
- [H4] `X-Amz-Cf-Id` is always added. `X-Forwarded-For` is added or appended with the viewer IP (S9).
- [H5] `Authorization` when not configured: removed for GET and HEAD; for OPTIONS removed if OPTIONS responses are cached; not removed for DELETE, PATCH, POST, PUT (S9 table).
- [H6] `Authorization` forwarding, current docs (S10, checked 2026-12-06): three options: put it in the cache policy; add it individually in an origin request policy; or use an origin request policy that forwards all viewer headers (Managed-AllViewer). If it is forwarded without being in the cache key, CloudFront can serve the same cached response to authorized and unauthorized viewers.
- [H7] Earlier wording of the same page (archived awsdocs GitHub copy, S11) said "You cannot forward the `Authorization` header individually in an origin request policy". The live page no longer says this. The tool reports an individually listed `Authorization` as allowed by current docs and adds a note about the change.
- [H8] With OAC "Do not override authorization header" (`no-override`), to pass the viewer's `Authorization` you must add it to a cache policy for every behavior using that origin (S14, S15). With the recommended `always` signing, CloudFront signs every origin request (adds its own signature).
- [H9] Headers CloudFront can't add as origin custom headers: `Cache-Control`, `Connection`, `Content-Length`, `Cookie`, `Host`, `If-Match`, `If-Modified-Since`, `If-None-Match`, `If-Range`, `If-Unmodified-Since`, `Max-Forwards`, `Pragma`, `Proxy-Authenticate`, `Proxy-Authorization`, `Proxy-Connection`, `Range`, `Request-Range`, `TE`, `Trailer`, `Transfer-Encoding`, `Upgrade`, `Via`, headers starting `X-Amz-`, headers starting `X-Edge-`, `X-Real-Ip` (S10). This list is about origin custom headers, not policies.
- [H10] Headers for which "caching based on header values" is not supported (S9 table): `Cache-Control`, `Connection`, `Content-Length`, `Cookie`, `Max-Forwards`, `Pragma`, `Proxy-Authenticate`, `Proxy-Authorization`, `Proxy-Connection`, `Request-Range`, `TE`, `Trailer`, `Transfer-Encoding`, `Upgrade` (except WebSocket), `X-Amz-Cf-Id`, `X-Edge-*`, `X-Forwarded-Proto`, `X-Real-IP`. `Host` is not supported for S3 and MediaStore.
- [H11] CloudFront request headers it can add (S16): device type `CloudFront-Is-Android-Viewer`, `-Desktop-`, `-IOS-`, `-Mobile-`, `-SmartTV-`, `-Tablet-Viewer`; location `CloudFront-Viewer-Address`, `-ASN`, `-ISP`, `-Country`, `-City`, `-Country-Name`, `-Country-Region`, `-Country-Region-Name`, `-Latitude`, `-Longitude`, `-Metro-Code`, `-Postal-Code`, `-Time-Zone`; header structure `CloudFront-Viewer-Header-Order`, `-Header-Count`; TLS `CloudFront-Viewer-JA3-Fingerprint`, `-JA4-Fingerprint`, `-TLS`, `-TLS-Details`; other `CloudFront-Error-Uri`, `CloudFront-Error-Args`, `CloudFront-Forwarded-Proto`, `CloudFront-Viewer-Http-Version`. Use a cache policy to put them in the cache key, an origin request policy to only forward them.
- [H12] Origin request policy only, not cache policy: `CloudFront-Viewer-Address`, `CloudFront-Viewer-ASN`, `CloudFront-Viewer-ISP`, and the TLS headers (`JA3`, `JA4`, `TLS`, `TLS-Details`) (S16).
- [H13] `x-amz-content-sha256` in an origin request policy: AWS docs have no page that lists it as disallowed. **Observed** by the operator (2026): creating an origin request policy that lists it fails with `The parameter Headers contains x-amz-content-sha256 that is not allowed`. The same error text appears in several public GitHub pull requests (third party, not used as a source of rules). The tool treats it as an error in any custom policy header list.
- [H14] **Inferred** from [H9] and [H13]: other `X-Amz-*` names in a policy header list are likely rejected the same way. The tool warns (not errors) about them.

## Origins

- [O1] Lambda function URL with OAC: the function URL's `AuthType` must be `AWS_IAM` (S2, S14).
- [O2] Lambda function URL with OAC: for `PUT` or `POST`, viewers must compute the SHA256 of the body and send it in `x-amz-content-sha256` to CloudFront. Lambda doesn't support unsigned payloads (S14).
- [O3] **Inferred** from [O2] and [H13]: the viewer sends `x-amz-content-sha256` to CloudFront and CloudFront uses it when signing. You do not (and cannot) list it in an origin request policy. If a client can't send it, the fix is on the client or a different auth model, not the policy.
- [O4] `AllViewerExceptHostHeader` is intended for API Gateway, Lambda function URL and Lambda Web Function origins. They expect `Host` to be the origin domain, and forwarding the viewer's `Host` "can prevent them from working" (S3).
- [O5] Lambda Web Function (a different origin type from function URLs) with OAC: use an origin request policy that excludes `Host`, otherwise the endpoint returns 404. It supports only the `always-amz-auth` signing behavior and signs `PUT`/`POST`/`PATCH` with `UNSIGNED-PAYLOAD`, so viewers do not need `x-amz-content-sha256` there. `always-amz-auth` is not supported for function URL origins (S17).
- [O6] S3 with OAC: the bucket must be a regular bucket, not a website endpoint (website endpoints are custom origins and can't use OAC). OAC supports SSE-KMS and `PUT`/`DELETE` (S15).
- [O7] **Inferred** for S3: AWS states you can't cache on `Host` for S3 [H1] and that origins that expect their own domain in `Host` break when the viewer's `Host` is forwarded [O4]. S3 REST endpoints address the bucket by `Host`, so the tool warns when the viewer's `Host` reaches an S3 origin.
- [O8] Managed origin request policies `AllViewer`, `AllViewerAndCloudFrontHeaders-2022-06`, `AllViewerExceptHostHeader` and `Elemental-MediaTailor-PersonalizedManifests` don't forward `response-content-type`, `response-content-disposition`, `response-content-encoding` to S3 origins. Custom policies forward them as configured (S3).
- [O9] S3 doesn't process cookies; forwarding cookies to S3 only lowers the cache hit ratio (S1, S18).

## Legacy cache settings

- [L1] A behavior can use legacy cache settings (`ForwardedValues`, `MinTTL` and so on in the behavior) instead of policies. With legacy settings, CloudFront forwards other-defined headers to the origin by default (S5, S9). AWS recommends cache and origin request policies instead (S12). The tool does not model legacy behaviors; it reports them as legacy.

## AWS managed policies

The full data, with IDs and exact lists, is in `web/src/tools/cloudfront-behavior/managed-policies.json` (same check date). Summary:

Cache policies (S19):

| Name | ID | Headers in key | Cookies | Query strings | Gzip/Brotli | TTL min/default/max |
|---|---|---|---|---|---|---|
| Amplify | 2e54312d-136d-493c-8eb9-b001f22f67d2 | Authorization, CloudFront-Viewer-Country, Host | all | all | on | 2 / 2 / 600 |
| CachingDisabled | 4135ea2d-6df8-44a3-9df3-4b5a84be39ad | none | none | none | off | 0 / 0 / 0 |
| CachingOptimized | 658327ea-f89d-4fab-a63d-7e88639e58f6 | none | none | none | on | 1 / 86400 / 31536000 |
| CachingOptimizedForUncompressedObjects | b2884449-e4de-46a7-ac36-70bc7f1ddd6d | none | none | none | off | 1 / 86400 / 31536000 |
| Elemental-MediaPackage | 08627262-05a9-4f76-9ded-b50ca2e3a84f | Origin | none | aws.manifestfilter, start, end, m | Gzip only | 0 / 86400 / 31536000 |
| UseOriginCacheControlHeaders | 83da9c7e-98b4-4e11-a168-04f0df8e2c65 | Host, Origin, X-HTTP-Method-Override, X-HTTP-Method, X-Method-Override | all | none | on | 0 / 0 / 31536000 |
| UseOriginCacheControlHeaders-QueryStrings | 4cc15a8a-d715-48a4-82b8-cc0b614638fe | same as above | all | all | on | 0 / 0 / 31536000 |

Amplify Hosting also uses Amplify-Default, Amplify-DefaultNoCookies, Amplify-ImageOptimization and Amplify-StaticContent; AWS says not to use them for your own distributions and does not publish their settings.

Origin request policies (S3):

| Name | ID | Headers | Cookies | Query strings |
|---|---|---|---|---|
| AllViewer | 216adef6-5c7f-47e4-b989-5492eafa07d3 | all viewer headers | all | all |
| AllViewerAndCloudFrontHeaders-2022-06 | 33f36d7e-f396-46d9-90e0-52428a34d9dc | all viewer headers plus 21 CloudFront headers (see JSON) | all | all |
| AllViewerExceptHostHeader | b689b0a8-53d0-40ab-baf2-68738e2966ac | all viewer headers except `Host`, plus CloudFront headers for protocol, HTTP version, TLS version, device type and viewer location (not listed by name) | all | all |
| CORS-CustomOrigin | 59781a5b-3903-41f3-afcb-af62929ccde1 | Origin | none | none |
| CORS-S3Origin | 88a5eaf4-2fd4-4709-b370-b4c650ea3fcf | Origin, Access-Control-Request-Headers, Access-Control-Request-Method | none | none |
| Elemental-MediaTailor-PersonalizedManifests | 775133bc-15f2-49f9-abea-afb2e0bf67d2 | Origin, Access-Control-Request-Headers, Access-Control-Request-Method, User-Agent, X-Forwarded-For | none | all |
| HostHeaderOnly | bf0718e1-ba1e-49d1-88b1-f726733018ae | Host | none | none |
| UserAgentRefererHeaders | acba4595-bd28-49b8-b9fe-13317c0390fa | User-Agent, Referer | none | none |

Response headers policies (S20), briefly: CORS-and-SecurityHeadersPolicy `e61eb60c-9c35-4d20-a928-2b84e02af89c`, CORS-With-Preflight `5cc3b908-e619-4b99-88e5-2cf7f45965bd`, CORS-with-preflight-and-SecurityHeadersPolicy `eaab4381-ed33-4a86-88ca-d9558dc6cd63`, SecurityHeadersPolicy `67f7725c-6f97-4210-82d7-5512b31e9d03`, SimpleCORS `60669652-455b-4ae9-85a4-c4c02393f86c`. They change responses to viewers, not what reaches the origin.

## Sources

- S1: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/DownloadDistValuesCacheBehavior.html (sections "Path pattern", "Path normalization", "Forward cookies")
- S2: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/DownloadDistS3AndCustomOrigins.html ("Use a Lambda function URL")
- S3: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-origin-request-policies.html
- S4: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cache-key-understand-cache-policy.html
- S5: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/controlling-origin-requests.html
- S6: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/understanding-how-origin-request-policies-and-cache-policies-work-together.html
- S7: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/origin-request-create-origin-request-policy.html
- S8: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/origin-request-understand-origin-request-policy.html
- S9: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/RequestAndResponseBehaviorCustomOrigin.html ("HTTP request headers and CloudFront behavior (custom and Amazon S3 origins)")
- S10: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/add-origin-custom-headers.html
- S11: https://github.com/awsdocs/amazon-cloudfront-developer-guide/blob/main/doc_source/add-origin-custom-headers.md (archived copy, older wording)
- S12: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-limits.html
- S13: https://docs.aws.amazon.com/cloudfront/latest/APIReference/API_OriginRequestPolicyHeadersConfig.html
- S14: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-lambda.html
- S15: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html
- S16: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/adding-cloudfront-headers.html
- S17: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-lambda-web.html
- S18: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/RequestAndResponseBehaviorS3Origin.html
- S19: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-cache-policies.html
- S20: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-response-headers-policies.html
