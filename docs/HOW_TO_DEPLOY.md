# HireSphere — Deploy Guide (EKS)

End-to-end guide for deploying HireSphere to AWS from a Windows + Git Bash environment.

## What gets created

| Resource | Service | Cost |
|---|---|---|
| 1× EKS managed cluster (Kubernetes 1.31) | EKS | $0.10/hr |
| 1× t3.medium worker node (managed node group) | EC2 | ~$0.042/hr |
| 1× Network Load Balancer (auto-provisioned by nginx-gateway Service) | NLB | ~$0.0225/hr |
| 10× DynamoDB tables | DynamoDB | Free tier |
| 1× Cognito User Pool + App Client | Cognito | Free (50k MAU) |
| 7× ECR repositories | ECR | Free (500 MB) |
| 1× S3 bucket (challenge submissions) | S3 | Free tier |
| VPC + 2 public subnets across 2 AZs + IGW + SG | VPC | Free |
| 1× Amplify app (optional, for frontend hosting) | Amplify | Free tier |
| **Total when fully running** | | **~$0.165/hr ≈ $4/day** |

> Use `cfn/cluster-power.sh stop` between sessions to bring it down to ~$2.40/day (control plane only). For $0/day, use `cfn/teardown.sh` to fully delete everything.

---

## Prerequisites

- **AWS CLI v2** ([download for Windows](https://awscli.amazonaws.com/AWSCLIV2.msi))
- **kubectl** ([install for Windows](https://kubernetes.io/docs/tasks/tools/install-kubectl-windows/))
- **Docker Desktop** (must be running before the deploy script)
- **Git Bash** (comes with Git for Windows)
- An AWS account with sufficient permissions to create IAM users (root or admin user for first-time bootstrap)

> The repo includes a `.gitattributes` that forces LF line endings on shell scripts. If you ever see `Parameter name must be a fully qualified name` or similar weirdness, run `sed -i 's/\r//' cfn/*.sh`.

---

## Step 1 — Install AWS CLI + kubectl

Run `AWSCLIV2.msi` from the link above, install kubectl, then in Git Bash:

```bash
export PATH="$PATH:/c/Program Files/Amazon/AWSCLIV2"
echo 'export PATH="$PATH:/c/Program Files/Amazon/AWSCLIV2"' >> ~/.bashrc
aws --version       # aws-cli/2.x.x ...
kubectl version --client
```

## Step 2 — Get an IAM access key

If this is the first time deploying to this AWS account, create an IAM user with `AdministratorAccess` (Console → IAM → Users → Create user). Copy the access key ID and secret.

Open the project's root `.env` and fill in:

```
AWS_CLI_ACCESS_KEY_ID=AKIA...
AWS_CLI_SECRET_ACCESS_KEY=...
AWS_CLI_REGION=ap-south-1
AWS_CLI_OUTPUT=json
```

Then run:

```bash
bash cfn/configure-aws.sh
```

This reads from `.env`, populates `~/.aws/credentials` and `~/.aws/config`, then prints `aws sts get-caller-identity` to confirm.

## Step 3 — Start Docker Desktop

Wait until it shows **Engine running**.

```bash
docker info     # should print server info, not an error
```

## Step 4 — Deploy

The deploy is split into two scripts so you only re-run what changed:

```bash
# 1. One-time AWS setup + EKS cluster (~15-20 min)
bash cfn/setup-infra.sh

# 2. Build & push code, apply k8s manifests (~10-15 min)
bash cfn/deploy.sh
```

Or use the all-in-one wrapper for first-time deploys:

```bash
bash cfn/bootstrap.sh    # = setup-infra.sh + deploy.sh
```

### When to use which script

| Script | Run it when… | Time |
|---|---|---|
| `cfn/setup-infra.sh` | First deploy, or after editing `hiresphere-minimal.yaml` (added a table, IAM rule, etc.) | 15-20 min |
| `cfn/deploy.sh` | After any code change in `backend/`, `frontend/`, `docker/nginx/`, or k8s manifests | 10-15 min |
| `cfn/bootstrap.sh` | All-in-one first-time deploy (just calls the two above) | ~30 min |

### `cfn/setup-infra.sh` — what it does (idempotent)

| Phase | What happens |
|---|---|
| A | Creates IAM user `hiresphere-deploy` (skipped if exists), attaches AdminAccess |
| B | Creates new access key, writes to `aws-credentials.txt` + `.env` |
| C | Stores JWT secret + Stripe keys in SSM Parameter Store |
| D | If a previous CFN stack is `ROLLBACK_COMPLETE` or `DELETE_FAILED`, deletes it first |
| E | Deploys the CloudFormation stack: VPC, 2 subnets, EKS cluster + node group, DynamoDB, Cognito, ECR, S3, IAM roles |
| F | Runs `aws eks update-kubeconfig` to point local kubectl at the new cluster |

### `cfn/deploy.sh` — what it does (re-runnable)

| Step | What it does | Time |
|---|---|---|
| 0 | Verifies CFN stack exists, kubectl + docker installed | instant |
| 1 | Reads stack outputs (Cognito IDs, S3 bucket) | instant |
| 2 | Refreshes kubeconfig and confirms node is Ready | instant |
| 3 | Builds & pushes 7 Docker images to ECR (`--platform linux/amd64` for arm Macs) | ~10 min |
| 4 | Fetches JWT + Stripe secrets from SSM | instant |
| 5 | Applies namespace, ECR pull secret, ConfigMap, Secrets, Deployments, gateway Service. Forces rolling restart so pods pull new `:latest` | ~2 min |
| 6 | Waits up to 5 min for the NLB to receive a public hostname | ~1-2 min |
| 7 | Writes `frontend/.env.production` with the NLB DNS | instant |
| 8 | Smoke test against the live API (retries up to 2 min for NLB target health) | ~30s |

Final output:
```
API + frontend URL : http://<random>.elb.ap-south-1.amazonaws.com
Cluster            : hiresphere-eks
```

> The **frontend is bundled inside the nginx Docker image**, so `http://<NLB-DNS>/` serves both the React app and the API on the same origin. No CORS, no mixed content. You only need Step 5 below if you want a separate Amplify-hosted frontend.

## Step 5 — Deploy frontend to Amplify (optional)

The frontend is already served from the NLB, so this is only needed if you want a stable HTTPS URL on `*.amplifyapp.com`.

```bash
bash cfn/deploy-frontend.sh
```

What it does:
1. Reads stack outputs + the live NLB DNS
2. Writes `frontend/.env.production`
3. `npm ci` (first run only) + `npm run build`
4. Zips `frontend/dist/`
5. Creates Amplify app `hiresphere-frontend` (idempotent)
6. Uploads zip + starts deployment
7. Polls until `SUCCEED`
8. Prints the live `https://main.<random>.amplifyapp.com` URL

Re-run any time you change frontend code.

> ⚠️ **Mixed-content limitation**: the Amplify URL is HTTPS but the NLB is HTTP. Modern browsers block HTTPS pages from making HTTP API calls. For demos, just use the NLB URL directly (same-origin: NLB serves both bundle + API). For HTTPS end-to-end you'd put CloudFront or an ALB+ACM in front of the NLB (requires a custom domain or accept the AWS-managed certificate flow).

---

## How env vars flow

There are 4 distinct paths — they don't overlap.

| Type | Example | Source | Lands in |
|---|---|---|---|
| AWS CLI creds | `AWS_CLI_ACCESS_KEY_ID` | root `.env` | `~/.aws/credentials` (your laptop only) |
| Frontend (`VITE_*`) | `VITE_COGNITO_USER_POOL_ID` | CFN outputs → docker `--build-arg` | baked into JS bundle inside nginx image |
| Backend non-secret | `PROJECT_ENV`, `TABLE_PREFIX`, `COGNITO_USER_POOL_ID` | CFN outputs → kubectl ConfigMap | `process.env.*` in pods |
| Backend secret | `JWT_SECRET`, `STRIPE_SECRET_KEY` | SSM Parameter Store → kubectl Secret | `process.env.*` in pods |

Pods get AWS credentials from the **EKS node IAM role** via IMDS (no static keys baked into images).

The deployed pods **never see your local `.env`** — local and cloud are kept fully separate by design.

---

## Useful commands after deployment

```bash
# Pod status (no SSH needed — kubectl talks to the EKS API directly)
kubectl get pods -n hiresphere

# Logs
kubectl logs -n hiresphere deploy/auth-service

# Force pod to pull the latest image (pods don't auto-refresh on `:latest` tag)
kubectl rollout restart deploy/auth-service -n hiresphere

# Get the public NLB hostname
kubectl get svc nginx-gateway -n hiresphere \
  -o jsonpath='{.status.loadBalancer.ingress[0].hostname}'

# Save money between sessions (keeps cluster + data, drops nodes + NLB)
bash cfn/cluster-power.sh stop      # ~$2.40/day while stopped
bash cfn/cluster-power.sh start     # bring it back up before viva
bash cfn/cluster-power.sh status    # check current state
```

> ⚠️ **`cluster-power.sh start` provisions a NEW NLB** with a different DNS hostname. Re-run `bash cfn/deploy.sh` afterwards so `frontend/.env.production` reflects the new URL (only matters if you separately host the frontend on Amplify).

---

## Cost-saving strategy

Three modes ranked by cost vs convenience:

| Mode | While "off" | Recovery time | Data preserved? |
|---|---|---|---|
| **Fully running** | n/a — ~$4/day | n/a | yes |
| **`cluster-power.sh stop`** | ~$2.40/day (control plane only) | ~5 min | yes (Cognito, DynamoDB, ECR images, k8s manifests) |
| **`cfn/teardown.sh`** | $0 | ~30 min full redeploy | NO — DynamoDB tables + Cognito users wiped |

For viva preparation: deploy once with `bootstrap.sh`, seed your demo data, then `cluster-power.sh stop` between practice sessions and `cluster-power.sh start` ~10 min before each demo.

For long breaks (a week+): full teardown is cheaper. You'll need to re-seed any demo data on next deploy.

---

## SPA routing (deploying to other hosts)

The React app uses client-side routing. On a hard refresh of `/dashboard`, the host needs to serve `/index.html` (so React Router can take over) instead of returning 404. The frontend bundle is identical across platforms — only the host config differs.

### Already configured

| Host | How |
|---|---|
| Local Vite dev (`npm run dev`) | Built-in, no config |
| Local Docker Compose | `try_files $uri $uri/ /index.html;` in `docker/nginx/nginx.local.conf` |
| EKS nginx-gateway (cloud deploy) | Same `try_files` directive in `docker/nginx/nginx.conf` |
| AWS Amplify Hosting | `cfn/deploy-frontend.sh` calls `aws amplify update-app --custom-rules '[{"source":"/<*>","target":"/index.html","status":"404-200"}]'` |

### For other platforms (recipes)

**S3 + CloudFront** — set up two CloudFront error responses:

```
HTTP 403 → Response page path: /index.html → Response code: 200
HTTP 404 → Response page path: /index.html → Response code: 200
```

(or via CFN: `CustomErrorResponses` in the Distribution.)

**Vercel** — add `vercel.json` to the project root:

```json
{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }
```

**Netlify** — add `frontend/public/_redirects`:

```
/*    /index.html   200
```

(Vite copies anything in `public/` to the build output.)

**Apache** — add `frontend/public/.htaccess`:

```
RewriteEngine On
RewriteRule ^index\.html$ - [L]
RewriteCond %{REQUEST_FILENAME} !-f
RewriteCond %{REQUEST_FILENAME} !-d
RewriteRule . /index.html [L]
```

**Caddy** — add to your Caddyfile:

```
try_files {path} /index.html
```

### Why this matters

```
User hits  /dashboard
   │
   ▼
Host receives GET /dashboard
   │
   ├── Without SPA fallback:  Host says "no such file" → 404
   │
   └── With SPA fallback:     Host serves /index.html → React boots
                                       → React Router sees URL is /dashboard
                                       → renders <Dashboard />  ✓
```

The fallback is also why API calls go to `/api/*` (handled before the catchall) — the order matters in nginx/Vercel rewrites.

---

## Cognito email verification

The signup flow uses the **standard Cognito verification code** flow:

1. User submits the register form → Amplify `signUp()` creates an UNCONFIRMED user
2. Cognito emails a 6-digit code
3. Frontend redirects to `/verify-email`
4. User enters the code → `confirmSignUp()` confirms the user
5. App auto-signs them in (using the password stashed in route state) and calls `/api/auth/update-type` to set `custom:userType`
6. Navigates to `/dashboard`

If a user lands on `/verify-email` directly (e.g., browser refresh), they can manually type their email + code, or click **Resend code**.

> Cognito's default email sender is limited to 50 emails/day. For higher volume, configure SES.

If you want **auto-confirm without email codes** (handy for hands-free demos), revert `cfn/hiresphere-minimal.yaml` to add a PreSignUp Lambda — see git history for the snippet.

---

## Adding secrets (e.g. Stripe)

```bash
aws ssm put-parameter \
  --name "/hiresphere/stripe-secret-key" \
  --value "sk_test_..." \
  --type SecureString \
  --region ap-south-1

aws ssm put-parameter \
  --name "/hiresphere/stripe-webhook-secret" \
  --value "whsec_..." \
  --type SecureString \
  --region ap-south-1
```

Then re-run `bash cfn/deploy.sh` — it pulls the values from SSM and pushes them as a k8s Secret.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `aws: command not found` | Add `/c/Program Files/Amazon/AWSCLIV2` to PATH (Step 1) |
| `kubectl: command not found` | Install kubectl (Step 1 link) |
| `Invalid value for key: newline/carriage return` | `sed -i 's/\r//' cfn/*.sh` — VS Code added CRLFs |
| `Parameter name must be a fully qualified name` (SSM) | MSYS path conversion — scripts now `export MSYS_NO_PATHCONV=1`, but if it still happens run `sed -i 's/\r//' cfn/*.sh` |
| `InvalidClientTokenId` from any AWS call | The IAM access key in `.env` is dead. Re-create one in the AWS Console → IAM → Users → hiresphere-deploy → Security credentials, paste it into `.env`, then `bash cfn/configure-aws.sh` |
| `error: You must be logged in to the server (Unauthorized)` from kubectl | The IAM identity calling kubectl wasn't the one that created the cluster. Re-run `aws eks update-kubeconfig --name hiresphere-eks --region ap-south-1` as the user that created the stack |
| EKS stack stuck in `DELETE_FAILED` on subnet/SG | NLB ENIs still attached. Check `aws elbv2 describe-load-balancers` in the region, delete any leftover LB, then retry the stack delete |
| Pod in `ImagePullBackOff` with `no basic auth credentials` | ECR pull secret expired (12h TTL). Re-run `bash cfn/deploy.sh` to refresh it |
| Pod in `CrashLoopBackOff` with `[DB] Not ready ... security token included in the request is invalid` | Hardcoded `'local'` credentials in `dynamodb.ts` are blocking IMDS fallback. The repo is patched, but if you re-introduce, re-apply the fix in all 6 services |
| Pod in `CrashLoopBackOff` with `ResourceNotFoundException` for a table | The table name in `tables.ts` doesn't match what CFN created. The code uses `TABLE_PREFIX=hiresphere-prod-` from the ConfigMap — make sure all `*_TABLE` constants prefix correctly |
| `unchanged` on `kubectl apply` after a rebuild | k8s doesn't notice `:latest` tag changes. Force restart: `kubectl rollout restart deploy/<svc> -n hiresphere` |
| NLB hostname empty after `kubectl get svc nginx-gateway` | NLB takes 60-120s to provision. Wait, then check `kubectl describe svc nginx-gateway -n hiresphere` for events |
| `Cannot POST /signup` (404) | Auth service in cloud mode only mounts `/me`, `/update-type`, `/signout` — signup goes through Cognito directly via Amplify SDK, not through the backend |
| `User needs to be authenticated to call this API` | The Cognito user is UNCONFIRMED. Either go through `/verify-email` or run `aws cognito-idp admin-confirm-sign-up --user-pool-id ... --username ...` |
| Image runs but with `exec format error` in the pod | The image was built for arm64 (M-series Mac default). `deploy.sh` already passes `--platform linux/amd64` — re-run it |
| Browser shows old JS after redeploy | Hard refresh: Ctrl+Shift+R |
| Live WebRTC session never connects (peers stuck on "connecting") | One of the peers is on a symmetric NAT (mobile data, corporate VPN). Default config uses Open Relay free TURN as fallback — if that's also blocked, switch to Coturn or a paid TURN provider |

---

## Teardown — `NUKE` (delete everything)

```bash
bash cfn/teardown.sh
```

Type `NUKE` (case sensitive) to confirm. Takes ~15–25 min.

| # | What gets deleted |
|---|---|
| 1 | k8s namespace `hiresphere` (triggers NLB tear-down so VPC can be deleted later) |
| 2 | All 7 ECR repos with their images (`delete-repository --force`) |
| 3 | S3 submissions bucket contents (objects + versions + delete markers) |
| 4 | All `/hiresphere/*` SSM parameters |
| 5 | Amplify app `hiresphere-frontend` |
| 6 | CloudFormation stack (EKS cluster, node group, DynamoDB, Cognito, VPC, S3 bucket, IAM roles) |
| 7 | CloudWatch log groups containing `hiresphere` or the cluster name |
| 8 | IAM user `hiresphere-deploy` (incl. all access keys + policies) |
| 9 | Local `aws-credentials.txt` |

> The default VPC and your `.env` file are untouched. The `AWS_CLI_*` keys in `.env` will be invalid after the nuke — you'll need a fresh IAM key to redeploy.

### Verify the nuke

```bash
bash cfn/verify-teardown.sh
```

Walks every resource type and prints `[OK]` or `[LEFT]`. Exits 0 if clean, 1 if anything remains.

### Redeploy after a nuke

You no longer have an IAM key. Two options:

1. **AWS Console**: log in as root, IAM → Users → Create user `hiresphere-deploy` with `AdministratorAccess`, generate an access key. Paste into `.env`. Then:
   ```bash
   bash cfn/configure-aws.sh
   bash cfn/bootstrap.sh
   ```

2. **Use root creds temporarily**: put your root account's access key into `.env` `AWS_CLI_*`, run `bash cfn/configure-aws.sh`, then `bash cfn/bootstrap.sh` will create the `hiresphere-deploy` user fresh and switch to it. Remove the root key from `.env` afterwards.

---

## Script reference

| Script | Purpose |
|---|---|
| `cfn/configure-aws.sh` | Read `AWS_CLI_*` from `.env` → set up `~/.aws/credentials` |
| `cfn/setup-infra.sh` | One-time AWS infra setup: IAM user, SSM secrets, EKS CloudFormation stack, kubeconfig |
| `cfn/deploy.sh` | Re-runnable application deploy: Docker build/push + kubectl apply + rolling restart |
| `cfn/bootstrap.sh` | Convenience wrapper that runs `setup-infra.sh` then `deploy.sh` |
| `cfn/cluster-power.sh` | Stop/start the cluster's compute (preserves data, control plane keeps running at $0.10/hr) |
| `cfn/deploy-frontend.sh` | Build + zip + push frontend to AWS Amplify Hosting |
| `cfn/teardown.sh` | NUKE — delete everything (requires typing `NUKE` to confirm) |
| `cfn/verify-teardown.sh` | Lists any HireSphere resources still on AWS — exit 0 if clean |
| `cfn/hiresphere-minimal.yaml` | The CloudFormation template (VPC, EKS cluster + node group, DynamoDB, Cognito, ECR, S3, IAM) |
