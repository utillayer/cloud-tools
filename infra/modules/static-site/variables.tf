variable "certificate_validated" {
  description = "Set to true once the ACM validation CNAMEs are in DNS. Attaches the certificate and the domain alias to the distribution."
  type        = bool
  default     = false
}

variable "content_security_policy" {
  description = "Content-Security-Policy header sent with every response"
  type        = string
  default     = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://api.github.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'"
}

variable "domain" {
  description = "Domain the site is served on, for example cloud.utillayer.com"
  type        = string
}

variable "name" {
  description = "Prefix for resource names, for example cloud-tools-prod"
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9-]{1,40}$", var.name))
    error_message = "Name must be lowercase letters, digits and hyphens, at most 41 characters."
  }
}
