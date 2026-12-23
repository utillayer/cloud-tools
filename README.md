# Cloud tools

Free, open-source tools for AWS errors that are hard to search for, live at https://cloud.utillayer.com. Each tool starts from an error message and ends with the policy, ID or setting that fixes it. Everything runs in your browser: nothing you paste is uploaded.

| Tool | Error it fixes |
| --- | --- |
| [GitHub Actions OIDC trust lab](https://cloud.utillayer.com/github-oidc-aws/) | `Not authorized to perform sts:AssumeRoleWithWebIdentity` |
| [Bedrock model ID resolver](https://cloud.utillayer.com/bedrock-model-id/) | `Invocation of model ID ... with on-demand throughput isn't supported` |
| [CloudFront path and header tester](https://cloud.utillayer.com/cloudfront-behavior/) | A path or header that doesn't reach the origin you expect |
| [S3 Access Denied explainer](https://cloud.utillayer.com/s3-access-denied/) | `AccessDenied when calling the GetObject operation` |
| [SignatureDoesNotMatch decoder](https://cloud.utillayer.com/sigv4-signature-mismatch/) | `The request signature we calculated does not match the signature you provided` |
| [EKS Unauthorized fixer](https://cloud.utillayer.com/eks-unauthorized/) | `error: You must be logged in to the server (Unauthorized)` |

Every rule a tool applies is written down in a facts file in [`docs/`](docs/), with a link to the AWS or GitHub page it comes from. If a tool is wrong or out of date, please [open an issue](https://github.com/utillayer/cloud-tools/issues/new/choose). See [CONTRIBUTING.md](CONTRIBUTING.md).

Made by [UtilLayer](https://utillayer.com), an independent software studio in Bhaktapur, Nepal.

## Layout

- `web/`: the site (Vite + TypeScript, no framework).
  - `web/index.html`, `web/<slug>/index.html`, `web/404.html`: pages. Any `index.html` in a folder under `web/` is picked up as a page and added to `sitemap.xml` (add `<meta name="robots" content="noindex">` to leave one out).
  - `web/src/tools/<slug>/`: each tool's logic as plain TypeScript modules with tests, separate from the DOM code (`page.ts`).
  - `web/src/tools.ts`: the tool list on the home page.
  - `web/src/prerender.ts`: build-time HTML for `<!--@render name arg-->` markers in pages (header, footer, example output).
  - `web/src/shared/`: layout, HTML helpers, copy buttons.
  - `web/public/`: `robots.txt` and `favicon.svg`, copied as is.
- `docs/`: the spec and the facts files every tool rule traces to.
- `infra/`, `scripts/`: hosting and deployment of the live site (S3 and CloudFront with Terraform and Terragrunt). The AWS profile and account they use are the maintainer's; read them as a reference.

## Commands

Run from the repository root:

```sh
npm install
npm run check   # typecheck and unit tests
npm run build   # writes web/dist
```

Inside `web/`: `npm run dev`, `npm run test`, `npm run typecheck`, `npm run preview`.

## Rules

- Nothing a user pastes is sent anywhere. The only network call is the optional GitHub API lookup for public repository IDs. Share links carry state in the URL fragment, which browsers never send to a server.
- No analytics, cookies, third-party scripts or fonts. No inline scripts or styles, so the CSP can stay strict.
- Every rule a tool applies traces to its facts file in `docs/`.

## License

MIT. The Geist fonts in `web/src/fonts/` are under the SIL Open Font License (`web/src/fonts/OFL.txt`).
