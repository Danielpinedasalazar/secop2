variable "developer_email" {
  description = "Google accounts granted impersonating rights on the service accounts"
  type        = string
}

variable "project_id" {
  description = "secop2-project"
  type        = string
}

variable "api_image_tag" {
  description = <<-EOT
    Tag of secop-api in Artifact Registry. Bumped explicitly rather than using
    :latest, so a `terraform apply` cannot quietly ship whatever was pushed
    last and a rollback is a one-line revert.
  EOT
  type        = string
  default     = "0.1.0"
}