# Cloud tools

UtilLayer's free AWS fix-it tools at cloud.utillayer.com. Static site, everything runs in the browser. Read `docs/spec.md` and `docs/oidc-facts.md` before changing a tool.

## Layout

- `web/`: the site (Vite + TypeScript, no framework, multi-page, prerendered HTML).
- `infra/modules/static-site`: S3 + CloudFront + ACM. `infra/live/`: Terragrunt for prod.
- `scripts/deploy.sh`: build and sync the site, then invalidate CloudFront.

## Rules

- Nothing a user pastes is sent anywhere. The only allowed network call is the optional GitHub API ID lookup for public repositories.
- Every rule a tool applies traces to `docs/oidc-facts.md` (or the facts file for that tool), and that file cites its sources.
- No analytics, cookies or third-party scripts.
- Docs and UI copy: plain language, no em dashes.
- Commit messages: one line, conventional format.
- AWS: profile `anil-personal`, app region ap-south-1, certificate in us-east-1. Terragrunt is pinned to Terraform (OpenTofu is also installed).
