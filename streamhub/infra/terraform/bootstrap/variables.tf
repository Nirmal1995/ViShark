variable "region" {
  type    = string
  default = "eu-west-1"
}

# The OIDC subject prefix GitHub sends for this repository, with the owner and
# repository IDs (runbook step 4b). The IDs survive a rename, so a new
# repository with the old name cannot take over the roles.
variable "github_subject_prefix" {
  type    = string
  default = "repo:Nirmal1995@97385213/ViShark@1452920948"
}
