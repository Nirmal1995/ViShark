# WordPress (the public site)

How the site on the main domain is built, deployed and run (ADR-056).

## Layout

| Part                                                             | Where                                                                        | Changes through                                   |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------- |
| WordPress core, theme, hardening plugin, Apache and PHP settings | The image, built from `streamhub/wordpress/`                                 | A pull request                                    |
| Uploads (images in posts and pages)                              | EFS, access point `/uploads`                                                 | The admin                                         |
| Pages, posts, settings, users                                    | RDS MySQL                                                                    | The admin                                         |
| Task definition                                                  | `infra/aws/ecs/wordpress-task-definition.json`, registered by the deploy job | A pull request                                    |
| Network, EFS, RDS, roles, ECR, secrets, task count               | Terraform (`wordpress.tf`, `cloudflare.tf`)                                  | A pull request, applied by the Terraform workflow |

## Going live (once)

1. Cloudflare API token (the one in the GitHub `infra` environment secret): add **Zone > Zone WAF: Edit** and **Zone > Cache Rules: Edit**.
2. Merge the pull request. The Terraform workflow plans it; approve the apply. Expect creates (ECR repository, access point, SSM parameters, two rulesets), updates (policies) and one "forget" (the old task definition, kept in AWS).
3. GitHub: Settings > Secrets and variables > Actions > Variables: add `WORDPRESS_DEPLOY` = `true`.
4. Actions > Deploy (dev) > Run workflow on `main`. The WordPress job pushes the image, rolls the service and checks the site answers.
5. Sign in: open `https://<domain>/wp-admin` (Cloudflare Access first), user `streamhub-admin`, password from CloudShell:

   ```bash
   aws ssm get-parameter --name /streamhub/dev/wordpress/ADMIN_PASSWORD \
     --with-decryption --query Parameter.Value --output text
   ```

   Change it in the admin afterwards if you like; the SSM value is only used on the first install.

## Everyday tasks

- **Edit pages:** in the admin. The home page is the theme's `front-page` template; the course list comes from the app and updates itself within ten minutes.
- **See a change at once:** Cloudflare caches pages for visitors for five minutes. Purge the URL in Cloudflare (Caching > Configuration > Purge) if it cannot wait.
- **Add a plugin:** not from the admin (installs are off). Add it to the image in `wordpress/Dockerfile` (a pinned version with a checksum), open a pull request, and activate it in the admin after the deploy.
- **Update WordPress:** bump the `FROM` tag in `wordpress/Dockerfile`. The entrypoint runs the database upgrade on the next start.
- **Pause the site:** `TF_VAR_wordpress_enabled=false` (desired count 0); the database keeps running.

## Rotating secrets

- Salt (signs everyone out): bump `wordpress_salt_version` in `wordpress.tf`, apply, then run the deploy (new tasks read the new value).
- Database password: bump `db_password_version`, apply, then run the deploy.

## When something is wrong

- **Deploy job failed, "ECS rolled back":** the new task never became healthy. The job prints the service events. Logs: CloudWatch `/streamhub/dev/wordpress`, stream prefix `wordpress` (the entrypoint logs each step with `[streamhub]`).
- **"wp-config: X is not set"** in the log: a variable or secret is missing from the task definition or SSM.
- **Course list says it cannot be shown:** the app's `/api/v1/catalogue` did not answer and there is no earlier copy; the log has `streamhub catalogue: refresh failed (...)`.
- **The front page ignores a theme change:** someone edited the template in the Site Editor, which saved a copy in the database. Appearance > Editor > Templates > Front Page > Reset.
