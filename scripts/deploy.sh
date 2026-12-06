#!/usr/bin/env bash
# Builds the site and publishes it to the site bucket behind CloudFront.
#
# AWS profile and region come from your environment (AWS_PROFILE, AWS_REGION),
# for example: AWS_PROFILE=anil-personal scripts/deploy.sh
#
# Optional (set these to skip reading Terragrunt outputs):
#   SITE_BUCKET      defaults to the site stack's bucket_name output
#   DISTRIBUTION_ID  defaults to the site stack's distribution_id output
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SITE_STACK="${ROOT}/infra/live/prod/ap-south-1/site"
DIST="${ROOT}/web/dist"

# Terragrunt must run Terraform, not OpenTofu (both are installed).
export TERRAGRUNT_TFPATH="${TERRAGRUNT_TFPATH:-terraform}"

site_output() {
  (cd "${SITE_STACK}" && terragrunt output -raw "$1")
}

if [[ -z "${SITE_BUCKET:-}" ]]; then
  echo "Reading bucket_name from the site stack..."
  SITE_BUCKET="$(site_output bucket_name)"
fi
if [[ -z "${DISTRIBUTION_ID:-}" ]]; then
  echo "Reading distribution_id from the site stack..."
  DISTRIBUTION_ID="$(site_output distribution_id)"
fi
echo "Bucket: ${SITE_BUCKET}"
echo "Distribution: ${DISTRIBUTION_ID}"

echo "Building the site..."
(cd "${ROOT}" && npm run build -w web)

if [[ ! -f "${DIST}/index.html" ]]; then
  echo "Build did not produce ${DIST}/index.html" >&2
  exit 1
fi

# 1. Hashed assets first, cached for a year. Old assets stay for now so pages
#    that are already open keep working.
echo "Uploading hashed assets..."
aws s3 sync "${DIST}" "s3://${SITE_BUCKET}" \
  --exclude "*" --include "assets/*" \
  --cache-control "public, max-age=31536000, immutable"

# 2. Everything else (HTML, sitemap.xml, robots.txt and so on), revalidated on
#    every load. Removes stale files outside assets/.
echo "Uploading HTML and other files..."
aws s3 sync "${DIST}" "s3://${SITE_BUCKET}" \
  --exclude "assets/*" \
  --cache-control "no-cache" \
  --delete

# 3. Now that the new HTML is live, remove assets the build no longer has.
if [[ -d "${DIST}/assets" ]]; then
  echo "Removing stale assets..."
  aws s3 sync "${DIST}/assets" "s3://${SITE_BUCKET}/assets" \
    --cache-control "public, max-age=31536000, immutable" \
    --delete
fi

echo "Invalidating the CloudFront cache..."
INVALIDATION_ID="$(aws cloudfront create-invalidation \
  --distribution-id "${DISTRIBUTION_ID}" --paths "/*" \
  --query Invalidation.Id --output text)"
echo "Invalidation ${INVALIDATION_ID} started."

echo "Done."
