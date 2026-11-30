# Runbook: the dev environment and the deploy pipeline on AWS

Builds everything the pipeline in [cicd-github-actions.md](cicd-github-actions.md) deploys to. Region **eu-west-1**.

> Since ADR-051, Terraform manages these resources ([terraform.md](terraform.md)). Steps 1 to 11 stay here as the explanation of what exists and why, and for the parts Terraform leaves alone: the secrets in step 3 and MongoDB Atlas in step 7. Make changes through Terraform, not the console. You create each resource yourself in the AWS console; the reasoning for every IAM permission is in the policy's `Sid` and in the design doc.

Names used throughout (they appear in the IAM policies, so keep them or change both):

| Thing                   | Name                                                                      |
| ----------------------- | ------------------------------------------------------------------------- |
| ECR repository          | `streamhub-api`                                                           |
| S3 bucket (revisions)   | `streamhub-dev-deploy-<ACCOUNT_ID>`                                       |
| SSM parameter path      | `/streamhub/dev/`                                                         |
| CodeDeploy application  | `streamhub`, deployment group `streamhub-dev`                             |
| IAM roles               | `streamhub-github-deploy`, `streamhub-dev-server`, `streamhub-codedeploy` |
| S3 bucket (uploads)     | `streamhub-dev-uploads-<ACCOUNT_ID>` (step 10)                            |
| S3 bucket (media)       | `streamhub-dev-media-<ACCOUNT_ID>` (step 11)                              |
| ECR repository (worker) | `streamhub-worker` (step 11)                                              |
| ECS                     | cluster `streamhub-dev`, task definition `streamhub-worker` (step 11)     |
| IAM roles (worker)      | `streamhub-worker-task`, `streamhub-worker-execution` (step 11)           |
| Security group          | `streamhub-worker` (step 11)                                              |
| Log group               | `/streamhub/dev/worker` (step 11)                                         |
| Cloudflare tunnels      | `streamhub-app` (step 12), `streamhub-wordpress` (step 13)                |
| WordPress               | service `streamhub-wordpress`, RDS `streamhub-wordpress`, EFS (step 13)   |
| EC2 tags                | `Application=streamhub`, `Environment=dev`                                |

Policy files are in `infra/aws/`. Before pasting one, replace `<ACCOUNT_ID>` with your 12-digit account ID (top-right menu in the console).

## 0. Budget first

Billing > Budgets > Create budget > Monthly cost budget: **$10**, email alert at 80 % actual and 100 % forecasted. The account belongs to your friend: agree the amount with them.

## 1. ECR repository

ECR > Create repository:

- Name `streamhub-api`, **Image tag mutability: Immutable** (a tag can never point to different bytes), encryption AES-256.
- After creating: **Lifecycle policy** > Edit JSON > paste `infra/aws/ecr-lifecycle-policy.json` (keeps the last 15 images for rollbacks, removes untagged ones).
- Scan on push: basic scanning is on by default and free; Trivy in CI is the gate, ECR's scan is a second opinion.

## 2. S3 bucket for deployment revisions

S3 > Create bucket `streamhub-dev-deploy-<ACCOUNT_ID>`:

- Block **all** public access, Object Ownership **Bucket owner enforced**, default encryption SSE-S3.
- Management > Lifecycle rule: prefix `streamhub-dev/`, expire current versions after **90 days**. Revisions are tiny; rollback needs the previous one, so do not make this much shorter.

## 3. Secrets in SSM Parameter Store

Systems Manager > Parameter Store > Create parameter, four times. Type **SecureString**, KMS key **alias/aws/ssm** (the default), tier Standard (free):

| Name                                | Value                                              |
| ----------------------------------- | -------------------------------------------------- |
| `/streamhub/dev/SESSION_SECRET`     | output of `openssl rand -hex 32`                   |
| `/streamhub/dev/MFA_ENCRYPTION_KEY` | output of `openssl rand -hex 32` (a different one) |
| `/streamhub/dev/REDIS_PASSWORD`     | output of `openssl rand -hex 24`                   |
| `/streamhub/dev/MONGO_URL`          | from step 7 (create it then)                       |

Generate the values in your own terminal and paste them straight into the console. Never put them in chat, files in the repo, or GitHub. Keep `MFA_ENCRYPTION_KEY` stable: changing it breaks every enrolled authenticator.

## 4. IAM

### 4a. GitHub as an identity provider

IAM > Identity providers > Add provider > **OpenID Connect**: provider URL `https://token.actions.githubusercontent.com`, audience `sts.amazonaws.com`.

### 4b. Deploy role (used by GitHub Actions)

IAM > Roles > Create role > **Custom trust policy** > paste `infra/aws/iam/github-deploy-role.trust.json`. Skip managed policies, name it `streamhub-github-deploy`. Then Add permissions > Create inline policy > JSON > paste `infra/aws/iam/github-deploy-role.permissions.json`, name `deploy-dev`.

Read the trust policy before saving: only workflow runs on the `main` branch of `Nirmal1995/ViShark` can assume this role. A fork, another branch or another repository gets "access denied". The subject contains the owner and repository IDs (`Nirmal1995@97385213/ViShark@1452920948`); if a deploy fails with "Not authorized to perform sts:AssumeRoleWithWebIdentity", look up the failed `AssumeRoleWithWebIdentity` event in CloudTrail: its `userIdentity.userName` is the exact subject GitHub sent.

### 4c. Dev server role (used by the EC2 instance)

Create role > AWS service > **EC2** (this creates the trust policy in `dev-server-role.trust.json`) > attach managed policy **AmazonSSMManagedInstanceCore** > name `streamhub-dev-server`. Then add the inline policy `infra/aws/iam/dev-server-role.permissions.json`, name `run-streamhub-dev`.

Check before moving on: the role must show **two** policies, `AmazonSSMManagedInstanceCore` (managed) and `run-streamhub-dev` (inline). Without the managed one the SSM agent never registers, and the system log shows a misleading error about Default Host Management ("instance management role is not configured"). Do not enable Default Host Management to fix it: the deploy hooks use the instance role anyway. Note that `AmazonSSMManagedInstanceCore` allows `ssm:GetParameter` on every parameter in the account; acceptable for an account used only by this project, otherwise replace it with a narrower copy.

SecureString parameters encrypted with the AWS managed key `aws/ssm` need no extra KMS permission. With your own KMS key you would add `kms:Decrypt` on that key, with the condition `kms:ViaService = ssm.eu-west-1.amazonaws.com`.

### 4d. CodeDeploy service role

Create role > AWS service > **CodeDeploy** > use case "CodeDeploy" (attaches **AWSCodeDeployRole**) > name `streamhub-codedeploy`. Optionally replace the trust policy with `infra/aws/iam/codedeploy-service-role.trust.json`, which adds an `aws:SourceAccount` condition (confused-deputy protection).

## 5. Network and the dev server

### 5a. Security group

EC2 > Security groups > Create `streamhub-dev-server` in the default VPC:

- **Inbound: none.** Access is through Systems Manager.
- Outbound: replace "all traffic" with TCP 443 to `0.0.0.0/0` (AWS APIs, ECR, GitHub, Docker Hub) and TCP 27017 to `0.0.0.0/0` (Atlas; its node IPs are not fixed).

### 5b. Launch the instance

EC2 > Launch instance:

- Name `streamhub-dev`, tags `Application=streamhub`, `Environment=dev` (CodeDeploy finds the server by these tags).
- AMI **Amazon Linux 2023** (x86_64), type **t3.micro**.
- Key pair: **Proceed without a key pair**.
- Network: default VPC, a public subnet, auto-assign public IP **on**, security group `streamhub-dev-server`.
- Storage: 16 GiB gp3, **encrypted**.
- Advanced details:
  - IAM instance profile `streamhub-dev-server`.
  - Metadata version **V2 only**, metadata response **hop limit 1** (containers cannot reach the instance's credentials). Phase 4b raises it to 2, see step 10.
  - User data: paste `infra/aws/dev-server/user-data.sh`.

After about 3 minutes: select the instance > Connect > **Session Manager** > Connect, then check:

```bash
sudo tail -3 /var/log/cloud-init-output.log   # "bootstrap complete"
docker compose version
```

### 5c. A fixed public IP

EC2 > Elastic IPs > Allocate > Associate with `streamhub-dev`. Atlas allows connections by IP, and an auto-assigned IP changes on every stop/start. Costs about the same as the auto-assigned IP while running, plus about $3.60 a month if you keep it while the instance is stopped. (Alternative exercise: no Elastic IP, and update the Atlas access list after each start.)

## 6. CodeDeploy

CodeDeploy > Applications > Create application `streamhub`, compute platform **EC2/On-premises**. Then Create deployment group:

- Name `streamhub-dev`, service role `streamhub-codedeploy`, deployment type **In-place**.
- Environment: **Amazon EC2 instances**, tags `Application=streamhub` and `Environment=dev` ("1 unique matched instance").
- Agent configuration with Systems Manager: **Now and schedule updates** (every 14 days). CodeDeploy installs the agent through SSM; no curl-to-shell on the server.
- Deployment settings **CodeDeployDefault.AllAtOnce** (one instance; the deploy role may only read this config).
- Load balancer: off.
- Advanced > Rollbacks: **Roll back when a deployment fails**.

## 7. MongoDB Atlas

In your M0 cluster (preferably in AWS eu-west-1):

1. Database Access > Add user `streamhub-dev`, password authentication with a generated password of **letters and digits only** (no URL encoding needed). Built-in role: **readWrite** on database `streamhub` only ("Specific privileges"), not "Atlas admin".
2. Network Access > Add IP address: the Elastic IP, `/32`. Nothing else, and never `0.0.0.0/0`.
3. Connect > Drivers > copy the `mongodb+srv://` string. Insert the user and password and the database name:
   `mongodb+srv://streamhub-dev:<password>@<cluster>.mongodb.net/streamhub?retryWrites=true&w=majority&appName=streamhub-dev`
4. Store it as the SecureString `/streamhub/dev/MONGO_URL` (step 3).

TLS is on by default for `mongodb+srv` connections to Atlas.

## 8. GitHub

Repository > Settings:

1. **Actions > General > Workflow permissions: Read repository contents** (the workflows ask for more only where needed).
2. **Secrets and variables > Actions > Variables** (not secrets; none of these is secret):

   | Variable                 | Value                                                    |
   | ------------------------ | -------------------------------------------------------- |
   | `AWS_REGION`             | `eu-west-1`                                              |
   | `AWS_DEPLOY_ROLE_ARN`    | `arn:aws:iam::<ACCOUNT_ID>:role/streamhub-github-deploy` |
   | `ECR_REPOSITORY`         | `streamhub-api`                                          |
   | `DEPLOY_BUCKET`          | `streamhub-dev-deploy-<ACCOUNT_ID>`                      |
   | `CODEDEPLOY_APPLICATION` | `streamhub`                                              |
   | `CODEDEPLOY_GROUP`       | `streamhub-dev`                                          |

3. **Secrets** tab: `AWS_ACCOUNT_ID` = your 12-digit account ID. It is not really a secret, but the deploy job references it so the runner masks it (`***`) in every line of the public logs, including the step headers that the AWS action's own masking cannot reach.

## 9. First deployment

1. Commit the pipeline on a branch, open a pull request to `main`. The **CI** workflow runs; wait for both jobs to be green.
2. Merge. **Deploy (dev)** runs: CI again, then the deploy job. The run summary shows the image digest and a link to the CodeDeploy deployment.
3. On the server (Session Manager):

   ```bash
   curl -s localhost:4000/health/ready; echo
   sudo docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}'
   ```

4. From your laptop (needs the AWS CLI and the Session Manager plugin), open Swagger and Mailpit:

   ```bash
   aws ssm start-session --region eu-west-1 --target <instance-id> \
     --document-name AWS-StartPortForwardingSession \
     --parameters '{"portNumber":["4000"],"localPortNumber":["4000"]}'
   # second terminal, for Mailpit on http://localhost:8025
   aws ssm start-session --region eu-west-1 --target <instance-id> \
     --document-name AWS-StartPortForwardingSession \
     --parameters '{"portNumber":["8025"],"localPortNumber":["8025"]}'
   ```

   Then http://localhost:4000/api/docs. Stop your local `dev:api` first: both use port 4000.

5. First admin on dev (Session Manager shell):

   ```bash
   sudo docker exec -it streamhub-api-1 node apps/api/dist/cli/create-admin.js --email you@example.com --name "Your Name"
   ```

6. Prove the rollback works once: on a branch, change the readiness URL in `deploy/dev/hooks/validate-service.sh` to a path that does not exist, merge, and watch the deployment fail and roll back while the old version keeps serving. Revert afterwards.

## 10. Uploads bucket (Phase 4b)

Do all of this **before merging Phase 4b**: until `S3_BUCKET_UPLOADS` exists in SSM the deploy stops at AfterInstall (by design), and without the IAM statements and hop limit the API cannot reach the bucket.

1. **Bucket.** S3 > Create bucket `streamhub-dev-uploads-<ACCOUNT_ID>`: Block **all** public access, Object Ownership **Bucket owner enforced**, encryption SSE-S3, versioning off.
2. **CORS** (the browser PUTs parts straight to the bucket and must read the `ETag` header): bucket > Permissions > Cross-origin resource sharing > Edit > paste `infra/aws/s3/uploads-bucket.cors.json`. The only allowed origin is the dev web origin (`WEB_ORIGIN`); update both together when the web app gets a real domain.
3. **Lifecycle** (safety net for abandoned uploads if the API's own expiry never runs): Management > Create lifecycle rule `abort-incomplete-uploads`, apply to all objects, action **Delete expired object delete markers or incomplete multipart uploads** > **Delete incomplete multipart uploads** after **1** day.
4. **IAM.** Roles > `streamhub-dev-server` > inline policy `run-streamhub-dev` > Edit > JSON: replace it with the updated `infra/aws/iam/dev-server-role.permissions.json` (account ID filled in). The new statements allow object access under `videos/` only; no `s3:CreateBucket`, `s3:PutBucketPolicy` or access to other buckets.
5. **SSM.** Create parameter `/streamhub/dev/S3_BUCKET_UPLOADS`, type **String** (not secret, but it holds the account ID and the repository is public), value: the bucket name.
6. **Metadata hop limit 2** (ADR-045). EC2 > `streamhub-dev` > Actions > Instance settings > Modify instance metadata options: IMDSv2 **Required**, hop limit **2** > Save. The API container then gets the instance role's temporary credentials; there are no S3 keys anywhere. Known gap: every container on the host can now use the role. The production design gives only the API a role (ECS task role).

Check from a Session Manager shell after the next deploy:

```bash
sudo docker logs streamhub-api-1 2>&1 | grep -E '"msg":"storage (reachable|not reachable)"'
```

## 11. Worker on ECS Fargate Spot (Phase 6b)

The worker runs as Fargate tasks that the API starts when transcode jobs wait, and that stop after two idle minutes (ADR-048). Merging Phase 6b before this step is safe: the worker steps in the deploy are skipped until the GitHub variables exist, and the API keeps queueing jobs. Use **CloudShell** in eu-west-1 for the commands; replace `<ACCOUNT_ID>` with your 12-digit ID.

1. **Fargate Spot quota.** Service Quotas > AWS Fargate > "Fargate Spot vCPU resource count": the applied value must be at least 2 (one task uses 2 vCPUs). Request 8 if it is lower.
2. **ECR repository** `streamhub-worker`: same settings as `streamhub-api` (immutable tags, AES-256, the same lifecycle policy from `infra/aws/ecr-lifecycle-policy.json`).
3. **Media bucket** `streamhub-dev-media-<ACCOUNT_ID>`: same settings as the uploads bucket (block all public access, bucket owner enforced, SSE-S3, no versioning). CORS: paste `infra/aws/s3/media-bucket.cors.json` (GET from the web origin, for HLS players).
4. **Log group** (14 days keeps the cost near zero):

   ```bash
   aws logs create-log-group --log-group-name /streamhub/dev/worker
   aws logs put-retention-policy --log-group-name /streamhub/dev/worker --retention-in-days 14
   ```

5. **Two roles**, both with the trust policy `infra/aws/iam/ecs-tasks.trust.json` (IAM > Roles > Create role > Custom trust policy), each with one inline policy:
   - `streamhub-worker-execution`, inline `pull-and-log`: `infra/aws/iam/worker-execution-role.permissions.json`. ECS uses it to pull the image, write logs and inject the Redis password.
   - `streamhub-worker-task`, inline `transcode`: `infra/aws/iam/worker-task-role.permissions.json`. The worker itself: read sources, write HLS output, nothing else.
6. **Security groups.**
   - New group `streamhub-worker` (default VPC): no inbound rules; outbound **HTTPS 443 to 0.0.0.0/0** and **Custom TCP 6379 to the security group `streamhub-dev-server`** (delete the default "All traffic" rule).
   - Group `streamhub-dev-server`: add one inbound rule, **Custom TCP 6379 from the security group `streamhub-worker`**. Nothing else gets in; Redis still needs its password.
   - Check (the rule belongs on the server's group, the one that receives the connection): `streamhub-dev-server` must list the worker group, `streamhub-worker` nothing.

     ```bash
     aws ec2 describe-security-groups --filters Name=group-name,Values=streamhub-worker,streamhub-dev-server \
       --query "SecurityGroups[].{name:GroupName, in6379:IpPermissions[?FromPort==\`6379\`].UserIdGroupPairs[].GroupId}"
     ```
7. **Cluster** (Fargate only, no instances to manage; Container Insights off to keep costs at zero):

   ```bash
   aws ecs create-cluster --cluster-name streamhub-dev --capacity-providers FARGATE FARGATE_SPOT \
     --default-capacity-provider-strategy capacityProvider=FARGATE_SPOT,weight=1
   ```

8. **Task definition, first revision.** Look up the dev server's private IP (EC2 > `streamhub-dev` > Details > Private IPv4 address), then:

   ```bash
   curl -fsSLo td.json https://raw.githubusercontent.com/Nirmal1995/ViShark/main/streamhub/infra/aws/ecs/worker-task-definition.json
   sed -i 's/<ACCOUNT_ID>/123456789012/g; s/<DEV_SERVER_PRIVATE_IP>/172.31.0.10/g' td.json
   grep -c '<' td.json   # must print 0
   aws ecs register-task-definition --cli-input-json file://td.json --query taskDefinition.taskDefinitionArn
   ```

   The image in this first revision (`streamhub-worker:bootstrap`) does not exist yet; the next deploy registers revision 2 with the tested image digest.

9. **Permissions for the API and the pipeline.** Replace the inline policies with the updated files (account ID filled in):
   - `streamhub-dev-server` / `run-streamhub-dev`: `infra/aws/iam/dev-server-role.permissions.json` (adds: read the media bucket, start and count worker tasks in `streamhub-dev`, pass the two worker roles to ECS).
   - `deploy-dev` (the GitHub role) / its inline policy: `infra/aws/iam/github-deploy-role.permissions.json` (adds: push to `streamhub-worker`, read and register the worker task definition, pass the two worker roles to ECS).
10. **SSM parameters** (all type **String**; they hold account-specific IDs, not secrets):

    | Name                                 | Value                                                          |
    | ------------------------------------ | -------------------------------------------------------------- |
    | `/streamhub/dev/S3_BUCKET_MEDIA`     | `streamhub-dev-media-<ACCOUNT_ID>`                             |
    | `/streamhub/dev/WORKER_LAUNCHER`     | `ecs`                                                          |
    | `/streamhub/dev/ECS_CLUSTER`         | `streamhub-dev`                                                |
    | `/streamhub/dev/ECS_TASK_FAMILY`     | `streamhub-worker`                                             |
    | `/streamhub/dev/ECS_SUBNETS`         | two or more default-VPC subnet IDs, comma-separated, no spaces |
    | `/streamhub/dev/ECS_SECURITY_GROUPS` | the ID of `streamhub-worker` (`sg-...`)                        |

    Subnet IDs: `aws ec2 describe-subnets --filters Name=default-for-az,Values=true --query 'Subnets[].SubnetId' --output text | tr '\t' ','`.

11. **GitHub variables** (Settings > Secrets and variables > Actions > Variables): `WORKER_ECR_REPOSITORY` = `streamhub-worker`, `WORKER_TASK_FAMILY` = `streamhub-worker`.
12. **Deploy:** Actions > Deploy (dev) > Run workflow (`main`). The run pushes the worker image, registers revision 2, and redeploys the API with the new settings.

Check it end to end with `scripts/dev/upload-and-play.sh` (Day-to-day below): within about a minute of the upload a task appears in ECS > `streamhub-dev` > Tasks, its logs show in CloudWatch under `/streamhub/dev/worker`, the video becomes READY, playback reports `kind: hls`, and about two minutes later the task stops by itself.

## 12 to 14. Domain, tunnels, WordPress and email: Terraform

These parts are built by Terraform, not by hand: [terraform.md](terraform.md) (ADR-051). Terraform also adopts everything from steps 1 to 11 on its first apply, so later changes to those resources go through Terraform too. What it creates:

- **Cloudflare:** the zone for `<DOMAIN>` (or uses the one you added), HTTPS-only and TLS 1.2 settings, two remotely managed tunnels (`streamhub-app` for `app.<DOMAIN>` to `http://api:4000`; `streamhub-wordpress` for `<DOMAIN>` and `www` to the WordPress task), their DNS records, and Access (email one-time code) in front of `wp-admin`, `wp-login.php` and `/api/docs`.
- **Dev server:** the tunnel token in `/streamhub/dev/CLOUDFLARE_TUNNEL_TOKEN`, `WEB_ORIGIN`, `MAIL_TRANSPORT` and `MAIL_FROM` in SSM, outbound port 7844 (TCP and UDP, the tunnel's port) on the server's security group, the SES statement on its role, bucket CORS for `https://app.<DOMAIN>`. The next deploy starts `cloudflared` (Compose profile `tunnel`).
- **WordPress:** security groups (task outbound only; EFS and MySQL only from the task), EFS with an access point (uid 33, transit encryption, IAM authorisation), RDS MySQL 8.4 (`db.t4g.micro`, private, encrypted, deletion protection), the database password (generated during apply and written only to RDS and SSM), the two task roles, the ECR repository, the site secrets in SSM and the Fargate Spot service. The task definition (`infra/aws/ecs/wordpress-task-definition.json`) is registered by the deploy workflow with each tested image (ADR-056).
- **SES:** the domain identity with DKIM, SPF and DMARC records in Cloudflare.

- **Observability (ADR-052):** the server is a t3.small; Grafana's admin password in `/streamhub/dev/GRAFANA_ADMIN_PASSWORD` (generated, never in the state) and `GRAFANA_ROOT_URL`; the tunnel route `grafana.<DOMAIN>` to `http://grafana:3000` behind Access. The next deploy starts Prometheus, Grafana and the exporters ([observability.md](observability.md)).
- **Sign-up (ADR-053):** `STAFF_EMAIL_DOMAIN` in SSM. Optional, by hand: `TURNSTILE_SITE_KEY` (String) and `TURNSTILE_SECRET_KEY` (SecureString) from a Cloudflare Turnstile widget for `app.<DOMAIN>` turn on the bot check on the sign-up forms.

Still by hand, because no API does it: the registrar's nameservers, the Zero Trust team name, SES production access, and the WordPress installer. [terraform.md](terraform.md) lists them in order.

## Day-to-day

**Check uploads and playback end to end** (no web app needed): from a Session Manager shell on the server, fetch `scripts/dev/upload-and-play.sh` from the repository and run it with an administrator account and any MP4. It signs in, uploads the file in parts straight to S3 with the pre-signed URLs, completes and verifies the upload, checks a range request (`206`) and prints a signed URL you can open in a browser to watch the video.

```bash
curl -fsSLo upload-and-play.sh https://raw.githubusercontent.com/Nirmal1995/ViShark/main/streamhub/scripts/dev/upload-and-play.sh
bash upload-and-play.sh admin@example.com ./clip.mp4
```

**Check courses, roles and invitations end to end (Phase 7a)** with the same clip: the script invites a teacher and two students (links read from Mailpit), creates a course, lets the teacher upload and publish a lesson, and checks that only the enrolled student can watch it. Demo accounts get random passwords that are never shown.

```bash
curl -fsSLo course-demo.sh https://raw.githubusercontent.com/Nirmal1995/ViShark/main/streamhub/scripts/dev/course-demo.sh
bash course-demo.sh admin@example.com ./clip.mp4
```

- **Pause WordPress**: see Day to day in [terraform.md](terraform.md) (a change to the ECS service by hand would be undone by the next apply).
- **Stop the instance** when you are not working (EC2 > Instance state > Stop). Containers restart on boot (`restart: unless-stopped`); a merge while it is stopped fails at the deploy step: start it and re-run the workflow.
- Redeploy without a code change: Actions > Deploy (dev) > Run workflow.
- Rotate a secret: update the parameter, then redeploy (the hook rewrites `/etc/streamhub/secrets.env`).
- Tear everything down: remove the `prevent_destroy` lines, then run the Terraform workflow with allow-destroy and a change that removes the resources (or `terraform destroy` from CloudShell with the apply role's permissions); afterwards delete the four secrets of step 3, the Atlas user and access-list entry, and finally the bootstrap stack (state bucket, Terraform roles, OIDC provider).
