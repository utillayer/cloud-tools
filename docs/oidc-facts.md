# GitHub Actions OIDC: facts the tool relies on

Checked on 2026-12-06. Every rule the tool applies must trace to a line here, and every line here to a source. When GitHub changes something, update this file first.

## Subject (`sub`) claim formats

Classic format (docs.github.com, OIDC reference, "Example subject claims"):

| Job context | `sub` |
|---|---|
| Job with an `environment:` | `repo:OWNER/REPO:environment:ENV` |
| `pull_request` event, no environment | `repo:OWNER/REPO:pull_request` |
| Branch, no environment, not a PR | `repo:OWNER/REPO:ref:refs/heads/BRANCH` |
| Tag | `repo:OWNER/REPO:ref:refs/tags/TAG` |

Immutable format: the repository segment carries numeric IDs.

- Documented example: `repo:octo-org@123456/octo-repo@456789:ref:refs/heads/main`, syntax `repo:OWNER@OWNER-ID/REPO@REPO-ID:ref:refs/heads/BRANCH`.
- Observed in production on 2026-11-23 (AWS CloudTrail, `AssumeRoleWithWebIdentity` event, `userIdentity.userName`): `repo:utillayer@330753206/human-only@1469065836:ref:refs/heads/main`.
- For environment, pull_request and tag jobs, GitHub's docs show no immutable example. The tool assumes the same rule (only the repository segment changes) and labels those outputs "same pattern, not shown in GitHub's docs".
- The delimiter is `@`. An earlier announcement used `-`; GitHub changed it on 2026-06-10.

## Which repositories use the immutable format

- Repositories created after 2026-07-15 use it by default. Repositories renamed or transferred after that date switch to it.
- Older repositories keep the classic format unless the organization or repository opts in.
- github.com only, not GitHub Enterprise Server.
- Settings API: `GET/PUT /orgs/{org}/actions/oidc/customization/sub` and `GET/PUT /repos/{owner}/{repo}/actions/oidc/customization/sub`, boolean `use_immutable_subject`. The repository PUT also needs `use_default`. The repository GET returns `sub_claim_prefix`.
- With the immutable format, the IDs are always in the repository segment, even with a custom `include_claim_keys` template. They cannot be removed.

## Finding the IDs

- Repository ID and owner ID: `gh api repos/OWNER/REPO --jq '.id, .owner.id'`, or the `id` and `owner.id` fields of `https://api.github.com/repos/OWNER/REPO` (public repositories need no auth).
- The token also carries `repository_id` and `repository_owner_id` claims.
- The `sub` GitHub actually sent appears in CloudTrail: event `AssumeRoleWithWebIdentity`, field `userIdentity.userName`, in the region of the STS endpoint the action used. Failed attempts show `errorCode: AccessDenied` with the same field.

## AWS trust policy

- Principal: `arn:aws:iam::ACCOUNT_ID:oidc-provider/token.actions.githubusercontent.com`, action `sts:AssumeRoleWithWebIdentity`.
- Audience: `aws-actions/configure-aws-credentials` requests `sts.amazonaws.com`; check it with `StringEquals` on `token.actions.githubusercontent.com:aud`.
- Subject: `StringEquals` for exact values, `StringLike` when a value has `*` or `?`. A list of values matches if any one matches, so a policy can accept both formats during a migration.
- Pin the numeric owner ID instead of wildcarding it (`repo:my-org@123456/*`), so a renamed or recreated org or repository cannot take over the trust.
- A job that sets `environment:` gets the environment form, not the branch form, so a policy that only allows `ref:refs/heads/main` rejects it. This is the most common mismatch after the format change.

## Other clouds (from the same docs table)

- Azure federated credential subject: `repo:octo-org@123456/octo-repo@456789:ref:refs/heads/demo-branch` (matched as an exact string). Default audience of `azure/login`: `api://AzureADTokenExchange`.
- Google Cloud attribute condition: `assertion.sub=='repo:octo-org@123456/octo-repo@456789:ref:refs/heads/demo-branch'`.

## Sources

- https://github.blog/changelog/2026-04-23-immutable-subject-claims-for-github-actions-oidc-tokens
- https://docs.github.com/en/actions/reference/security/oidc (section "Immutable subject claims")
- https://docs.github.com/actions/security-for-github-actions/security-hardening-your-deployments/about-security-hardening-with-openid-connect
- https://docs.github.com/en/rest/actions/oidc
- https://dev.to/aws-builders/github-changed-its-oidc-subject-claims-and-broke-my-aws-deploys-for-new-repos-2cfp (third party)
