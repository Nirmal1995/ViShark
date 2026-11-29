# The bucket name contains the account ID, which stays out of this public
# repository: bootstrap.sh passes it with -backend-config. On the very first
# run the bucket does not exist yet, so bootstrap.sh applies with local state
# and then moves the state here.
terraform {
  backend "s3" {
    key          = "bootstrap/terraform.tfstate"
    region       = "eu-west-1"
    encrypt      = true
    use_lockfile = true
  }
}
