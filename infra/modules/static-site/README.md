# static-site

A private S3 bucket behind CloudFront, with an ACM certificate for one domain. Built for the cloud tools site, which is plain prerendered HTML with no backend.

## What it creates

- S3 bucket `<name>-site-<account id>`: public access blocked, bucket owner enforced, SSE-S3. The bucket policy lets only this distribution read it, through origin access control (OAC), and refuses requests without TLS.
- ACM certificate in us-east-1 for `domain`, validated by DNS.
- A CloudFront Function on viewer requests:
  - a path ending in `/` gets `index.html` appended (`/about/` reads `/about/index.html`);
  - a path with no file extension and no trailing slash gets a 301 to the same path plus `/`, query string kept (`/about` goes to `/about/`).
- A response headers policy: HSTS (1 year, subdomains, preload), `nosniff`, `X-Frame-Options: DENY`, `strict-origin-when-cross-origin` and the CSP in `content_security_policy`.
- The distribution: HTTP/2 and HTTP/3, IPv6, price class 100, `index.html` as the root object, the managed CachingOptimized policy with compression, HTTP redirected to HTTPS. S3 403 and 404 responses show `/404.html` with status 404.

No WAF, to keep the cost at zero.

## Inputs

| Name | Default | Notes |
|---|---|---|
| `name` | | Prefix for resource names, for example `cloud-tools-prod` |
| `domain` | | For example `cloud.utillayer.com` |
| `certificate_validated` | `false` | Set to `true` once the validation CNAMEs are in DNS |
| `content_security_policy` | strict, self only plus `https://api.github.com` for `connect-src` | |

## Outputs

`bucket_name`, `distribution_id`, `distribution_arn`, `distribution_domain`, `certificate_arn`, `acm_validation_records`.

## Before DNS exists

With `certificate_validated = false` the distribution uses the default `*.cloudfront.net` certificate and has no alias, so the first apply works before any DNS record exists. Add the records from `acm_validation_records`, wait for the certificate to be issued, then set `certificate_validated = true` and apply again. See `infra/README.md`.
