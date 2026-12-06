# Shared Terragrunt settings. Every stack includes this file.

locals {
  env_vars    = read_terragrunt_config(find_in_parent_folders("env.hcl"))
  region_vars = read_terragrunt_config(find_in_parent_folders("region.hcl"))

  env    = local.env_vars.locals
  region = local.region_vars.locals.aws_region

  account_id        = get_aws_account_id()
  state_bucket_name = "utillayer-tfstate-${local.account_id}"
}

# Always use Terraform, even when OpenTofu is also installed (the modules need Terraform 1.14+).
terraform_binary = "terraform"

# The state bucket already exists (shared with other UtilLayer products) in us-east-1.
# Terraform's native S3 locking (use_lockfile) replaces a DynamoDB lock table.
generate "backend" {
  path      = "backend.tf"
  if_exists = "overwrite_terragrunt"
  contents  = <<-EOT
    terraform {
      backend "s3" {
        bucket       = "${local.state_bucket_name}"
        key          = "cloud-tools/${path_relative_to_include()}/terraform.tfstate"
        region       = "us-east-1"
        encrypt      = true
        use_lockfile = true
      }
    }
  EOT
}

generate "provider" {
  path      = "provider.tf"
  if_exists = "overwrite_terragrunt"
  contents  = <<-EOT
    provider "aws" {
      region = "${local.region}"

      default_tags {
        tags = {
          project    = "${local.env.project}"
          stage      = "${local.env.stage}"
          managed_by = "terraform"
        }
      }
    }
  EOT
}
