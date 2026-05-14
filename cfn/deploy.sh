#!/usr/bin/env bash
# =============================================================================
# HireSphere — Application Deploy Script (re-runnable, EKS edition)
#
# Builds + pushes 6 Docker images to ECR, installs the nginx Ingress Controller
# via Helm (idempotent), applies k8s manifests, and forces a rolling restart.
#
# Run this on every code change. Requires the infrastructure to already exist —
# run `bash cfn/setup-infra.sh` first if the CloudFormation stack is missing.
#
# Run from the project root: bash cfn/deploy.sh
# =============================================================================
set -e
sed -i 's/\r//' "$0" 2>/dev/null || true
# Prevent Git Bash MSYS from rewriting /paths into Windows paths for aws.exe
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL='*'

STACK_NAME="hiresphere-minimal"
REGION="ap-south-1"
CLUSTER_NAME="hiresphere-eks"
ENV="prod"

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
REGISTRY="$ACCOUNT.dkr.ecr.$REGION.amazonaws.com"

# ── 0. Verify prerequisites ──────────────────────────────────────────────────
if ! command -v kubectl >/dev/null 2>&1; then
  echo "ERROR: kubectl not installed. Install from https://kubernetes.io/docs/tasks/tools/"
  exit 1
fi
if ! command -v docker >/dev/null 2>&1; then
  echo "ERROR: docker not installed."
  exit 1
fi
STACK_STATUS=$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" --region "$REGION" \
  --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo "")
if [ -z "$STACK_STATUS" ] || [[ "$STACK_STATUS" == *"FAILED"* ]] || [[ "$STACK_STATUS" == *"ROLLBACK"* ]]; then
  echo "ERROR: CloudFormation stack '$STACK_NAME' is missing or in a bad state ($STACK_STATUS)."
  echo "       Run 'bash cfn/setup-infra.sh' first to provision the EKS cluster."
  exit 1
fi

# ── 1. Fetch outputs ─────────────────────────────────────────────────────────
echo ""
echo "=== Step 1: Reading stack outputs ==="
POOL_ID=$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='CognitoUserPoolId'].OutputValue" \
  --output text)
CLIENT_ID=$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='CognitoClientId'].OutputValue" \
  --output text)

SUBMISSIONS_BUCKET="hiresphere-${ENV}-submissions-${ACCOUNT}-${REGION}"

echo "Cluster:          $CLUSTER_NAME"
echo "Cognito Pool ID:  $POOL_ID"
echo "Cognito Client:   $CLIENT_ID"
echo "ECR Registry:     $REGISTRY"
echo "S3 Bucket:        $SUBMISSIONS_BUCKET"

# ── 2. Make sure kubectl points at the EKS cluster ───────────────────────────
echo ""
echo "=== Step 2: Configuring kubectl for $CLUSTER_NAME ==="
aws eks update-kubeconfig --name "$CLUSTER_NAME" --region "$REGION" >/dev/null
kubectl get nodes

# AL2023 EKS nodes default to HttpPutResponseHopLimit=1. Containers need 2
# because the pod veth adds an extra network hop to reach 169.254.169.254.
# Without this pods get "Could not load credentials from any providers".
echo ""
echo "=== Step 2b: Ensuring IMDS hop limit = 2 on all nodes ==="
for PROVIDER_ID in $(kubectl get nodes -o jsonpath='{.items[*].spec.providerID}' 2>/dev/null); do
  INSTANCE_ID="${PROVIDER_ID##*/}"
  HOP=$(aws ec2 describe-instances --instance-ids "$INSTANCE_ID" --region "$REGION" \
    --query 'Reservations[0].Instances[0].MetadataOptions.HttpPutResponseHopLimit' \
    --output text 2>/dev/null || echo "0")
  if [ "$HOP" != "2" ]; then
    echo "  $INSTANCE_ID: hop limit $HOP → 2"
    aws ec2 modify-instance-metadata-options \
      --instance-id "$INSTANCE_ID" \
      --http-put-response-hop-limit 2 \
      --http-tokens required \
      --region "$REGION" >/dev/null
  else
    echo "  $INSTANCE_ID: hop limit already 2 ✓"
  fi
done

# ── 3. Build and push Docker images to ECR ───────────────────────────────────
# Force linux/amd64 — t3.medium nodes are x86_64. If a developer is on Apple
# Silicon, Docker would otherwise build arm64 images that won't run on the node.
echo ""
echo "=== Step 3: Building and pushing Docker images to ECR ==="

aws ecr get-login-password --region "$REGION" \
  | docker login --username AWS --password-stdin "$REGISTRY"

push_and_cleanup() {
  local tag="$1"
  docker push "$tag"
  docker rmi "$tag" 2>/dev/null || true
  docker builder prune -af >/dev/null 2>&1 || true
  docker image prune -af >/dev/null 2>&1 || true
}

for svc in auth-service user-service booking-service challenge-service messaging-service payment-service; do
  echo "  Building $svc..."
  docker build --platform linux/amd64 \
    -t "$REGISTRY/hiresphere/$svc:latest" \
    "./backend/$svc"
  push_and_cleanup "$REGISTRY/hiresphere/$svc:latest"
done
echo "All images pushed."

# ── 4. Fetch secrets from SSM ─────────────────────────────────────────────────
echo ""
echo "=== Step 4: Fetching secrets from SSM ==="
fetch_ssm() {
  aws ssm get-parameter --name "$1" --with-decryption \
    --query Parameter.Value --output text --region "$REGION" 2>/dev/null || echo ""
}

STRIPE_SECRET=$(fetch_ssm "/hiresphere/stripe-secret-key")
STRIPE_WEBHOOK=$(fetch_ssm "/hiresphere/stripe-webhook-secret")
JWT_SECRET=$(fetch_ssm "/hiresphere/jwt-secret")
if [ -z "$JWT_SECRET" ]; then
  JWT_SECRET=$(openssl rand -base64 32)
  echo "  No /hiresphere/jwt-secret found in SSM — generated a random one."
fi
[ -z "$STRIPE_SECRET" ] && echo "  WARNING: stripe-secret-key not in SSM — payments will fail."

# ── 5. Install nginx Ingress Controller (official AWS manifest) ───────────────
# Uses the pinned AWS-specific static manifest from ingress-nginx releases.
# This manifest already includes the correct NLB service annotations for AWS —
# no Helm required. kubectl apply is idempotent so safe to re-run each deploy.
echo ""
echo "=== Step 5a: nginx Ingress Controller ==="
INGRESS_VERSION="v1.10.1"
INGRESS_MANIFEST="https://raw.githubusercontent.com/kubernetes/ingress-nginx/controller-${INGRESS_VERSION}/deploy/static/provider/aws/deploy.yaml"

if kubectl get deployment ingress-nginx-controller -n ingress-nginx >/dev/null 2>&1; then
  echo "  Already installed — skipping (re-run will patch if needed)."
else
  echo "  Installing ingress-nginx ${INGRESS_VERSION} from official AWS manifest..."
  kubectl apply -f "$INGRESS_MANIFEST"
  echo "  Waiting for controller pod to be Ready..."
  kubectl wait --namespace ingress-nginx \
    --for=condition=ready pod \
    --selector=app.kubernetes.io/component=controller \
    --timeout=180s
fi
echo "  nginx Ingress Controller ready."

# ── 5b. Apply app manifests ───────────────────────────────────────────────────
echo ""
echo "=== Step 5b: Applying app manifests ==="

kubectl apply -f k8s/cloud/00-namespace.yaml

# Remove the old custom nginx-gateway deployment if it still exists from a
# previous deploy (the ingress controller replaces it).
kubectl delete deployment nginx-gateway -n hiresphere --ignore-not-found=true
kubectl delete service nginx-gateway -n hiresphere --ignore-not-found=true

# ECR pull secret — refreshed each deploy.
echo "--- ECR pull secret ---"
TOKEN=$(aws ecr get-login-password --region "$REGION")
kubectl create secret docker-registry ecr-pull-secret \
  --docker-server="$REGISTRY" \
  --docker-username=AWS \
  --docker-password="$TOKEN" \
  --namespace=hiresphere \
  --dry-run=client -o yaml | kubectl apply -f -

echo "--- ConfigMap ---"
kubectl create configmap hiresphere-config \
  --from-literal=PROJECT_ENV=cloud \
  --from-literal=NODE_ENV=production \
  --from-literal=AWS_REGION="$REGION" \
  --from-literal=TABLE_PREFIX="hiresphere-${ENV}-" \
  --from-literal=SUBMISSIONS_BUCKET="$SUBMISSIONS_BUCKET" \
  --from-literal=COGNITO_USER_POOL_ID="$POOL_ID" \
  --from-literal=COGNITO_CLIENT_ID="$CLIENT_ID" \
  --from-literal=COGNITO_REGION="$REGION" \
  --namespace=hiresphere \
  --dry-run=client -o yaml | kubectl apply -f -

echo "--- Secrets ---"
kubectl create secret generic hiresphere-secrets \
  --from-literal=JWT_SECRET="$JWT_SECRET" \
  --from-literal=STRIPE_SECRET_KEY="$STRIPE_SECRET" \
  --from-literal=STRIPE_WEBHOOK_SECRET="$STRIPE_WEBHOOK" \
  --namespace=hiresphere \
  --dry-run=client -o yaml | kubectl apply -f -

echo "--- Microservice Deployments & Services ---"
sed "s|REGISTRY_PLACEHOLDER|$REGISTRY|g" k8s/cloud/02-deployments-services.yaml \
  | kubectl apply -f -

echo "--- Ingress routing rules ---"
kubectl apply -f k8s/cloud/03-ingress.yaml

# Force a rolling restart so pods pull the freshly-pushed :latest images.
echo "--- Forcing rolling restart so pods pull new :latest images ---"
for svc in auth-service user-service booking-service challenge-service messaging-service payment-service; do
  kubectl rollout restart deployment/"$svc" -n hiresphere
done

echo "--- Waiting for rollouts ---"
for svc in auth-service user-service booking-service challenge-service messaging-service payment-service; do
  kubectl rollout status deployment/"$svc" -n hiresphere --timeout=180s
done

echo "--- Pod status ---"
kubectl get pods -n hiresphere
kubectl get pods -n ingress-nginx

# ── 6. Wait for the ingress controller NLB hostname ──────────────────────────
# The ingress-nginx-controller LoadBalancer Service gets the NLB hostname.
echo ""
echo "=== Step 6: Waiting for ingress NLB DNS ==="
LB_HOST=""
for i in $(seq 1 30); do
  LB_HOST=$(kubectl get svc ingress-nginx-controller -n ingress-nginx \
    -o jsonpath='{.status.loadBalancer.ingress[0].hostname}' 2>/dev/null || echo "")
  if [ -n "$LB_HOST" ]; then
    echo "  NLB ready: $LB_HOST"
    break
  fi
  echo "  attempt $i/30 — waiting 10s..."
  sleep 10
done
if [ -z "$LB_HOST" ]; then
  echo "ERROR: NLB did not get a public hostname in time."
  echo "  Check: kubectl describe svc ingress-nginx-controller -n ingress-nginx"
  exit 1
fi

# ── 7. Write frontend .env.production for any downstream Amplify deploy ──────
echo ""
echo "=== Step 7: Writing frontend/.env.production ==="
cat > frontend/.env.production << EOF
VITE_API_URL=http://$LB_HOST
VITE_PROJECT_ENV=cloud
VITE_COGNITO_USER_POOL_ID=$POOL_ID
VITE_COGNITO_CLIENT_ID=$CLIENT_ID
VITE_COGNITO_REGION=$REGION
EOF
echo "frontend/.env.production written."

# ── 8. Smoke test ─────────────────────────────────────────────────────────────
# NLB takes another ~60s after DNS appears before the targets are healthy.
echo ""
echo "=== Step 8: Smoke test ==="
for i in $(seq 1 12); do
  HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 \
    "http://$LB_HOST/api/auth/signup" \
    -X POST -H "Content-Type: application/json" \
    -d '{"email":"smoke@test.com","password":"Smoke1234","name":"Smoke","userType":"candidate"}' \
    2>/dev/null || echo "000")
  if [ "$HTTP_CODE" = "201" ] || [ "$HTTP_CODE" = "409" ]; then
    echo "API is up (HTTP $HTTP_CODE)"
    break
  fi
  echo "  attempt $i/12 — got HTTP $HTTP_CODE, waiting 10s..."
  sleep 10
done

# ── Summary ───────────────────────────────────────────────────────────────────
echo ""
echo "========================================================"
echo "  Deployment complete!"
echo "========================================================"
echo ""
echo "  API (NLB)          : http://$LB_HOST"
echo "  Cluster            : $CLUSTER_NAME"
echo ""
echo "  Cognito Pool       : $POOL_ID"
echo "  Cognito Client     : $CLIENT_ID"
echo ""
echo "  Useful kubectl commands:"
echo "    kubectl get pods -n hiresphere"
echo "    kubectl get svc  -n hiresphere"
echo "    kubectl logs -n hiresphere deploy/<service-name>"
echo "    kubectl rollout restart deploy/<service-name> -n hiresphere"
echo "========================================================"
