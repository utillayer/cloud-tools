output "acm_validation_records" {
  description = "CNAME records to add at the DNS provider to validate the certificate"
  value = [
    for o in aws_acm_certificate.main.domain_validation_options : {
      domain = o.domain_name
      name   = o.resource_record_name
      type   = o.resource_record_type
      value  = o.resource_record_value
    }
  ]
}

output "bucket_name" {
  description = "Name of the S3 bucket that holds the built site"
  value       = aws_s3_bucket.site.bucket
}

output "certificate_arn" {
  description = "ARN of the ACM certificate in us-east-1"
  value       = aws_acm_certificate.main.arn
}

output "distribution_arn" {
  description = "ARN of the CloudFront distribution"
  value       = aws_cloudfront_distribution.main.arn
}

output "distribution_domain" {
  description = "CloudFront domain name. Point the site's CNAME here"
  value       = aws_cloudfront_distribution.main.domain_name
}

output "distribution_id" {
  description = "ID of the CloudFront distribution"
  value       = aws_cloudfront_distribution.main.id
}
