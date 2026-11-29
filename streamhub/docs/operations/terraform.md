# Runbook: infrastructure with Terraform

Terraform manages the dev environment on AWS and Cloudflare (ADR-051): everything the manual runbook ([dev-environment-on-aws.md](dev-environment-on-aws.md)) built, plus the domain, the tunnels, Access, SES and WordPress. GitHub Actions runs it: a pull request shows the plan, a merge applies it after you approve.

```
infra/terraform/
  bootstrap/   state bucket, Terraform roles, GitHub OIDC provider (run once, CloudShell)
  envs/dev/    the environment (imports the hand-built resources on the first apply)
infra/aws/     policy and task files, shared with the manual runbook
```

What Terraform does **not** manage, on purpose:

- The four secrets of runbook step 3 (`MONGO_URL`, `SESSION_SECRET`, `MFA_ENCRYPTION_KEY`, `REDIS_PASSWORD`): Terraform would copy them into its state. They stay as they are.
- MongoDB Atlas (step 7) and the monthly budget (step 0).
- Worker task definition revisions: the deploy workflow registers them with the tested image.

## One-time setup

### 1. Cloudflare

1. Sign up (free) and note the **account ID**: dashboard > the account's menu (three dots next to its name) > Copy account ID.
2. Open **Zero Trust** once and pick the **Free** plan (choose a team name). Access needs it; tunnels live there too.
3. If you already added your domain to Cloudflare by hand, note its **zone ID** (domain > Overview, right column). Otherwise Terraform adds the domain.
4. My Profile > API Tokens > Create Token > Custom token, name `streamhub-terraform`:
   - Account: **Cloudflare Tunnel: Edit**, **Access: Apps and Policies: Edit**, **Account Settings: Read**
   - Zone: **Zone: Edit**, **Zone Settings: Edit**, **DNS: Edit**
   - Account resources: your account. Zone resources: **All zones from an account**, your account.
   - Copy the token once; you only paste it into GitHub (step 3).

### 2. Bootstrap (AWS CloudShell, eu-west-1)

```bash
git clone https://github.com/Nirmal1995/ViShark.git && cd ViShark/streamhub
bash infra/terraform/bootstrap/bootstrap.sh
```

It installs Terraform (signature checked), shows a plan (the state bucket, two roles, and an **import** of the existing GitHub OIDC provider) and asks for `yes`. Then it moves its own state into the new bucket and prints two role ARNs for step 3.

### 3. GitHub (repository Settings)

1. **Environments** > New environment:
   - `infra-plan`: no protection rules (plans run for every pull request).
   - `infra`: **Required reviewers** = you; **Deployment branches** = Selected branches > `main`.
2. **Secrets and variables > Actions > Secrets** (repository):

   | Secret                 | Value                                                          |
   | ---------------------- | -------------------------------------------------------------- |
   | `CLOUDFLARE_API_TOKEN` | the token from step 1.4                                        |
   | `TF_ACCESS_EMAILS`     | who may pass Cloudflare Access, as JSON: `["you@example.com"]` |

   (`AWS_ACCOUNT_ID` and `AWS_DEPLOY_ROLE_ARN` exist already: the first names the state bucket and masks the account ID in logs, the second tells the import the deploy role's real name.)

3. **Variables** (repository):

   | Variable                | Value                                                  |
   | ----------------------- | ------------------------------------------------------ |
   | `AWS_TF_PLAN_ROLE_ARN`  | printed by bootstrap.sh                                |
   | `AWS_TF_APPLY_ROLE_ARN` | printed by bootstrap.sh                                |
   | `TF_DOMAIN`             | your domain, for example `example.ie`                  |
   | `CLOUDFLARE_ACCOUNT_ID` | from step 1.1                                          |
   | `CLOUDFLARE_ZONE_ID`    | only if the domain is already in Cloudflare (step 1.3) |

### 4. The first plan (pull request)

Open the pull request that adds Terraform. The **Terraform (dev)** workflow plans; the run page shows a summary table and the full plan. Expect:

- **import**: 48 resources (ECR, buckets, roles, the server, its Elastic IP, CodeDeploy, the cluster, settings). An import changes nothing by itself.
- **update in place**: small differences between the console and the code: tags (`ManagedBy=terraform`), security group rule descriptions, the bucket CORS origin (`https://app.<domain>`), the SES statement on the server role, the tunnel ports (7844) on the server's group, the worker's Redis rule.
- **create**: the Cloudflare zone (unless you gave its ID), tunnels, DNS, Access, SES, WordPress (EFS, RDS, roles, task, service), new settings (`WEB_ORIGIN`, `MAIL_*`, the tunnel token).
- **replace / delete: 0.** The workflow fails if there is any. If it does, do not work around it: send me the lines it lists, and I adjust the code to match the real resource.

The first run also prints the **provider lock file** in the summary: save it as `streamhub/infra/terraform/envs/dev/.terraform.lock.hcl` and commit it to the same pull request.

### 5. Apply (merge)

Merge. The workflow plans again on `main`, and the **Apply** job waits for you: Actions > the run > Review deployments > `infra` > Approve. It applies exactly the plan it just made (the guard runs again) and prints the outputs:

- `cloudflare_name_servers`: set these at your registrar, replacing its own. DNS moves within minutes to a few hours.
- `app_url`, `wordpress_url`, `ses_identity_status`.

### 6. After DNS has moved

1. **Redeploy the app** (Actions > Deploy (dev) > Run workflow): the deploy hook now finds the tunnel token and `WEB_ORIGIN`, and starts `cloudflared`. Check with `curl -fsS https://app.<domain>/health/ready`, and that the audit log records your real IP (sign in as an administrator, open `https://app.<domain>/api/v1/admin/audit-logs?pageSize=1`).
2. **Install WordPress**: open `https://<domain>/wp-admin/install.php`, pass the Access code sent to your email, choose a strong admin password (a password manager) and an admin email you read. Then Settings > General: both addresses `https://<domain>`.
3. **SES**: `ses_identity_status` turns true once the DKIM records resolve (re-run the workflow to refresh the output). New accounts are in the SES sandbox: verify your test inboxes (SES > Identities > Create identity > Email address), and request production access (Account dashboard > Request production access; transactional invitations and password emails only). Then set the variable `TF_MAIL_TRANSPORT` = `ses`, run the Terraform workflow, and redeploy the app.

## Day to day

- **Change infrastructure:** edit `infra/terraform` (or a policy file in `infra/aws`) on a branch, open a pull request, read the plan, merge, approve.
- **Pause WordPress** when you are not working: variable `TF_WORDPRESS_ENABLED` = `false`, run the workflow (desired count 0). Stop the database by hand: `aws rds stop-db-instance --db-instance-identifier streamhub-wordpress` (it starts again by itself after 7 days; Terraform does not track the stopped state). Resume: start the database, wait until available, set the variable back to `true`, run the workflow.
- **Rotate the WordPress database password:** increase `db_password_version` in `wordpress.tf`; the next apply writes a new password to RDS and SSM, then force a new deployment of the service.
- **Deliberately remove something:** Actions > Terraform (dev) > Run workflow with **allow-destroy**. Resources holding data (buckets, the server, its address, EFS, RDS, the zone) also have `prevent_destroy`: remove that line in the code first, which makes the intent visible in review.
- **Drift:** if someone changes a managed resource in the console, the next plan shows it. Put it in code or let the apply undo it.

## Security notes

- No AWS keys anywhere: GitHub OIDC roles. `streamhub-terraform-plan` is read-only (plus the state lock); `streamhub-terraform-apply` can only be assumed by the `infra` environment (your approval, `main` only).
- Known gap: the apply role is broad (PowerUserAccess plus all `streamhub-*` roles). It cannot change the Terraform roles, the OIDC provider or the state bucket's policy. A narrower role per service is the next step.
- The state bucket is private, versioned, encrypted and TLS only. The state contains the tunnel tokens (unavoidable with Cloudflare's provider); the WordPress database password is never in it (write-only arguments).
- Saved plans hold secrets, so the apply job plans again instead of downloading a plan file (artifacts of a public repository are public).
- Terraform itself is downloaded only after HashiCorp's signature on the checksums is verified.
