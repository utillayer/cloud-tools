# Contributing

The most useful contribution is telling us when a tool is wrong. AWS changes limits, error messages and defaults, and every rule here has to keep matching the docs.

## Report a wrong or outdated fact

Open an issue with the **A fact is wrong or out of date** template. Link the AWS or GitHub page that shows the current behavior. Remove account IDs, ARNs you don't want public, and any secrets from pasted errors.

## Change a tool

1. Every rule a tool applies is written down in its facts file in `docs/` (for example `docs/oidc-facts.md`), with a link to its source and the date it was checked. Change the facts file first, then the code.
2. Keep the logic in plain TypeScript modules under `web/src/tools/<slug>/`, separate from the DOM code in `page.ts`, and add a test for the case you changed.
3. Run `npm install` and `npm run check` (typecheck and tests) from the repository root. `npm run build` writes the site to `web/dist`.

## Ground rules

- Nothing a user pastes may be sent anywhere. The only network call allowed is the optional GitHub API lookup for public repository IDs.
- No analytics, cookies, third-party scripts or fonts, and no inline scripts or styles (the CSP is strict).
- Plain language in docs and page copy.

## Not in scope

The `infra/` folder deploys the live site at cloud.utillayer.com from the maintainer's AWS account. You can read it as a reference for an S3 and CloudFront static site, but changes to it are usually declined.
