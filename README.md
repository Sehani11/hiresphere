# HireSphere

A microservices-based hiring platform built with React, Node.js, DynamoDB, and AWS.

## Architecture

```
Browser → nginx (port 3000) → auth-service    :3001
                             → user-service    :3002
                             → booking-service :3003
                             → challenge-service :3004
                             → messaging-service :3005
                             → payment-service  :3006
```

**Infrastructure:** DynamoDB (database) · MinIO/S3 (file uploads) · JWT/Cognito (auth) · Stripe (payments)

---

## Local Development (Docker Compose)

Everything runs in Docker — no AWS account needed.

### Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/)
- [Node.js 18+](https://nodejs.org/) (only needed to run the frontend outside Docker)

### 1. Get Stripe test keys (only required for booking/payment features)

Sign in at [dashboard.stripe.com/test/apikeys](https://dashboard.stripe.com/test/apikeys) and copy your **Secret key** (`sk_test_...`).

For the webhook secret, install the [Stripe CLI](https://stripe.com/docs/stripe-cli) and run:

```bash
stripe listen --forward-to localhost:3000/api/payments/webhook
# prints: whsec_...
```

### 2. Configure environment files

**Backend services** — the `docker-compose.yml` already injects all env vars. You only need `.env` files if you run services outside Docker. Copy from the examples:

```bash
cp backend/auth-service/.env.example       backend/auth-service/.env
cp backend/user-service/.env.example       backend/user-service/.env
cp backend/booking-service/.env.example    backend/booking-service/.env
cp backend/challenge-service/.env.example  backend/challenge-service/.env
cp backend/messaging-service/.env.example  backend/messaging-service/.env
cp backend/payment-service/.env.example    backend/payment-service/.env
```

Then edit `backend/booking-service/.env` and `backend/payment-service/.env` to fill in your real Stripe keys:

```env
STRIPE_SECRET_KEY=sk_test_your_key_here
STRIPE_WEBHOOK_SECRET=whsec_your_secret_here
```

**Frontend** — already configured at `frontend/.env.local` (uses JWT auth, no Cognito needed).

### 3. Start all services

```bash
docker compose up --build
```

| Service | URL |
|---------|-----|
| App (nginx gateway) | http://localhost:3000 |
| DynamoDB Admin UI | http://localhost:8001 |
| MinIO Console (file uploads) | http://localhost:9001 (login: `minioadmin` / `minioadmin`) |

### 4. Run the frontend in dev mode (hot reload)

The frontend is served statically by nginx in Docker. To get hot reload during development, run it separately:

```bash
cd frontend
npm install
npm run dev
# → http://localhost:5173
```

The Vite dev server proxies `/api` to `http://localhost:3000`, so it works alongside Docker Compose.

### Useful commands

```bash
# View logs for a specific service
docker compose logs -f auth-service

# Restart one service after a code change
docker compose up --build auth-service

# Stop everything
docker compose down

# Stop and wipe all local data (DynamoDB + MinIO)
docker compose down -v
```

---

## Environment Variables Reference

All values below are the defaults for local Docker Compose. Only Stripe requires real keys.

| Variable | Used by | Local default | Notes |
|----------|---------|---------------|-------|
| `PROJECT_ENV` | all services | `local` | `local` = JWT auth + MinIO; `cloud` = Cognito + real S3 |
| `NODE_ENV` | all services | `development` | |
| `AWS_REGION` | all services | `us-east-1` | |
| `AWS_ACCESS_KEY_ID` | all services | `local` (`minioadmin` for challenge-service) | Fake value for local DynamoDB/MinIO |
| `AWS_SECRET_ACCESS_KEY` | all services | `local` (`minioadmin` for challenge-service) | |
| `DYNAMODB_ENDPOINT` | all services | `http://dynamodb-local:8000` | Omit in production |
| `JWT_SECRET` | all services | `mock-jwt-secret-change-in-prod` | Change to a 32+ char random string in production |
| `S3_ENDPOINT` | challenge-service | `http://minio:9000` | Omit in production (uses real S3) |
| `SUBMISSIONS_BUCKET` | challenge-service | `hiresphere-submissions` | |
| `STRIPE_SECRET_KEY` | booking-service, payment-service | — | **Required** — get from Stripe Dashboard |
| `STRIPE_WEBHOOK_SECRET` | booking-service, payment-service | — | **Required** — get from Stripe CLI |
| `COGNITO_USER_POOL_ID` | all services | `""` | Required only when `PROJECT_ENV=cloud` |
| `COGNITO_CLIENT_ID` | all services | `""` | Required only when `PROJECT_ENV=cloud` |
| `COGNITO_REGION` | all services | `us-east-1` | |
| `VITE_PROJECT_ENV` | frontend | `local` | |
| `VITE_API_URL` | frontend | `""` (same origin) | Set to your domain in production |
| `VITE_COGNITO_USER_POOL_ID` | frontend | `""` | Required only when `VITE_PROJECT_ENV=cloud` |
| `VITE_COGNITO_CLIENT_ID` | frontend | `""` | Required only when `VITE_PROJECT_ENV=cloud` |
| `VITE_COGNITO_REGION` | frontend | `us-east-1` | |

---

## Cloud Deployment (AWS EKS)

Deploys to **Amazon EKS** (managed Kubernetes) in `ap-south-1` with DynamoDB, Cognito, ECR, S3, and an NLB-fronted nginx gateway. Costs ~$4/day while running, $0 when fully torn down.

See [docs/HOW-TO-DEPLOY.md](docs/HOW-TO-DEPLOY.md) for the full step-by-step guide. TL;DR:

```bash
# 1. One-time: install AWS CLI v2 + kubectl + Docker, fill .env with AWS_CLI_* keys
bash cfn/configure-aws.sh

# 2. Provision EKS cluster + all AWS resources (~15-20 min)
bash cfn/setup-infra.sh

# 3. Build & push images, apply k8s manifests, get the live NLB URL (~10-15 min)
bash cfn/deploy.sh
```

| Common task | Command |
|---|---|
| First-time deploy (steps 2 + 3 in one) | `bash cfn/bootstrap.sh` |
| Code changes (rebuild + redeploy) | `bash cfn/deploy.sh` |
| Pause between sessions (preserves data) | `bash cfn/cluster-power.sh stop` |
| Resume before viva | `bash cfn/cluster-power.sh start` |
| Push frontend to Amplify Hosting | `bash cfn/deploy-frontend.sh` |
| Delete everything | `bash cfn/teardown.sh` |
| Verify nothing's left after teardown | `bash cfn/verify-teardown.sh` |

> **Warning:** `teardown.sh` permanently deletes all DynamoDB data, Cognito users, and AWS resources.

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `docker compose up` hangs | Make sure Docker Desktop is running |
| Port already in use | Change the host port in `docker-compose.yml` (e.g. `"3001:3001"` → `"13001:3001"`) |
| DynamoDB Admin shows no tables | Tables are created on first request — hit any API endpoint first |
| File upload fails locally | Confirm MinIO is healthy: `docker compose ps minio` |
| Cognito email not arriving | Check spam; or manually confirm in Console: Cognito → Users → Confirm |
| Cloud deploy issues | See the troubleshooting table in [docs/HOW-TO-DEPLOY.md](docs/HOW-TO-DEPLOY.md#troubleshooting) |
