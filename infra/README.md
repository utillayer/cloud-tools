# Infrastructure

The cloud tools site is static: a private S3 bucket behind CloudFront, with an ACM certificate for `cloud.utillayer.com`. DNS lives in Cloudflare.

- `modules/static-site`: the Terraform module (bucket, certificate, CloudFront, function, headers). See its README.
- `live/root.hcl`: shared Terragrunt settings. State goes to the existing bucket `utillayer-tfstate-<account id>` in us-east-1, under `cloud-tools/`, with S3 native locking.
- `live/prod/ap-south-1/site`: the one stack.

Terragrunt is pinned to Terraform in `root.hcl` (`terraform_binary = "terraform"`), because OpenTofu is also installed.

## First apply

```sh
export AWS_PROFILE=anil-personal
cd infra/live/prod/ap-south-1/site
terragrunt plan
terragrunt apply
```

`certificate_validated` is `false`, so the distribution uses the default `*.cloudfront.net` certificate and has no alias. The apply works before any DNS record exists. You can already open `https://<distribution_domain>/` after the first deploy.

## DNS in Cloudflare

1. Get the validation records:

   ```sh
   terragrunt output acm_validation_records
   ```

2. In Cloudflare (zone `utillayer.com`, DNS, Records), add each one as a CNAME: name is the `name` value, target is the `value` value. Set proxy status to **DNS only** (grey cloud).
3. Wait until the certificate shows as issued in ACM (us-east-1). This usually takes a few minutes:

   ```sh
   aws acm describe-certificate --region us-east-1 \
     --certificate-arn "$(terragrunt output -raw certificate_arn)" \
     --query Certificate.Status --output text
   ```

4. In `live/prod/ap-south-1/site/terragrunt.hcl`, set `certificate_validated = true` and apply again. This attaches the certificate and adds `cloud.utillayer.com` as an alias.
5. In Cloudflare, add a CNAME: name `cloud`, target the value of `terragrunt output -raw distribution_domain` (something like `d1234abcd.cloudfront.net`), proxy status **DNS only** (grey cloud). The orange cloud would put Cloudflare's proxy in front of CloudFront and break the certificate and caching setup.
6. Check: `curl -sI https://cloud.utillayer.com/` should answer 200 with the security headers.

Keep the validation CNAMEs in Cloudflare. ACM uses them to renew the certificate.

## Deploy

```sh
AWS_PROFILE=anil-personal scripts/deploy.sh
```

The script builds `web/`, reads the bucket and distribution from the site stack, uploads hashed files in `assets/` with a one year immutable cache and everything else with `no-cache`, removes stale files, then invalidates `/*`. Set `SITE_BUCKET` and `DISTRIBUTION_ID` to skip the Terragrunt lookup.

## Cost

About $0 a month. CloudFront's always-free tier covers 1 TB of transfer, 10 million requests and 2 million CloudFront Function calls a month. The site is a few megabytes in S3, the ACM certificate is free, and there is no WAF. Invalidations are free up to 1,000 paths a month, and `/*` counts as one.

## Checks

```sh
terraform fmt -check -recursive infra/modules
(cd infra/modules/static-site && terraform init -backend=false -input=false && terraform validate)
(cd infra/live && terragrunt hclfmt --terragrunt-check)
```
