include "root" {
  path   = find_in_parent_folders("root.hcl")
  expose = true
}

terraform {
  source = "${get_repo_root()}/infra/modules//static-site"
}

inputs = {
  name   = include.root.locals.env.name_prefix
  domain = include.root.locals.env.domain

  # Leave false for the first apply: the distribution then uses the default
  # *.cloudfront.net certificate and no alias, so it works before DNS exists.
  # Then, in Cloudflare:
  #   1. Add the CNAMEs from `terragrunt output acm_validation_records`
  #      (DNS only, grey cloud) and wait until ACM shows the certificate as issued.
  #   2. Set this to true and apply again to attach the certificate and the alias.
  #   3. Add CNAME `cloud` -> `terragrunt output -raw distribution_domain`
  #      (DNS only, grey cloud).
  # Full steps in infra/README.md.
  certificate_validated = true
}
