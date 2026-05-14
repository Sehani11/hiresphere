#!/usr/bin/env bash
# =============================================================================
# HireSphere — Infrastructure Setup (one-time per AWS account)
#
# Provisions everything that exists OUTSIDE the application code:
#   A. IAM user + access key (saved to .env and aws-credentials.txt)
#   B. JWT secret in SSM Parameter Store
#   C. Cleans any previous failed CFN stack
#   D. Deploys the CloudFormation stack:
#        VPC + 2 public subnets across 2 AZs, EKS cluster + managed node group,
#        10× DynamoDB tables, Cognito user pool, 7× ECR repos,
#        S3 submissions bucket, IAM roles for cluster + nodes
#   E. Updates local kubeconfig so kubectl talks to the new cluster
#
# After this finishes, run `bash cfn/deploy.sh` to push code (Docker images
# + k8s manifests) to the running cluster.
#
# Re-running this script is safe (idempotent) — useful when you change the
# CFN template (e.g. add a DynamoDB table) and want only the infra updated.
#
# Run from the project root: bash cfn/setup-infra.sh
# =============================================================================
set -e
sed -i 's/\r//' "$0" 2>/dev/null || true
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL='*'
unset AWS_SESSION_TOKEN

REGION="ap-south-1"
IAM_USER="hiresphere-deploy"
STACK_NAME="hiresphere-minimal"
CLUSTER_NAME="hiresphere-eks"
ENV="prod"

echo ""
echo "============================================================"
echo "  HireSphere — Infrastructure Setup (EKS)"
echo "============================================================"

# ── Sanity check: kubectl must be installed locally ──────────────────────────
if ! command -v kubectl >/dev/null 2>&1; then
  echo "ERROR: kubectl is not installed or not on PATH."
  echo "  Install it from https://kubernetes.io/docs/tasks/tools/install-kubectl-windows/"
  echo "  Then re-run this script."
  exit 1
fi

# ── A. Create IAM user ────────────────────────────────────────────────────────
echo ""
echo "=== A: IAM user: $IAM_USER ==="
aws iam create-user --user-name "$IAM_USER" 2>/dev/null \
  && echo "  Created." \
  || echo "  Already exists — continuing."

aws iam attach-user-policy \
  --user-name "$IAM_USER" \
  --policy-arn arn:aws:iam::aws:policy/AdministratorAccess
echo "  AdministratorAccess attached."

# ── B. Create access key ──────────────────────────────────────────────────────
echo ""
echo "=== B: Access key for $IAM_USER ==="
KEY_COUNT=$(aws iam list-access-keys --user-name "$IAM_USER" \
  --query 'length(AccessKeyMetadata)' --output text)
if [ "$KEY_COUNT" -ge 2 ]; then
  echo "  2 keys exist (max) — deleting oldest."
  OLD_KEY=$(aws iam list-access-keys --user-name "$IAM_USER" \
    --query 'AccessKeyMetadata[0].AccessKeyId' --output text)
  aws iam delete-access-key --user-name "$IAM_USER" --access-key-id "$OLD_KEY"
fi

KEY_DATA=$(aws iam create-access-key --user-name "$IAM_USER" \
  --query '[AccessKey.AccessKeyId, AccessKey.SecretAccessKey]' \
  --output text)
ACCESS_KEY_ID=$(echo "$KEY_DATA" | cut -f1)
SECRET_ACCESS_KEY=$(echo "$KEY_DATA" | cut -f2)

echo "  Created: $ACCESS_KEY_ID"

# Update .env so cfn/configure-aws.sh always reflects the live key
ENV_FILE="$(dirname "$0")/../.env"
if [ -f "$ENV_FILE" ]; then
  sed -i "s|^AWS_CLI_ACCESS_KEY_ID=.*|AWS_CLI_ACCESS_KEY_ID=$ACCESS_KEY_ID|"     "$ENV_FILE"
  sed -i "s|^AWS_CLI_SECRET_ACCESS_KEY=.*|AWS_CLI_SECRET_ACCESS_KEY=$SECRET_ACCESS_KEY|" "$ENV_FILE"
  echo "  Wrote to .env."
fi

cat > aws-credentials.txt << EOF
# HireSphere deploy credentials (also written to .env)
AWS_ACCESS_KEY_ID=$ACCESS_KEY_ID
AWS_SECRET_ACCESS_KEY=$SECRET_ACCESS_KEY
AWS_DEFAULT_REGION=$REGION
EOF

# Switch this shell to the new user so subsequent calls use it.
unset AWS_SESSION_TOKEN
export AWS_ACCESS_KEY_ID="$ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION="$REGION"

echo "  Waiting for IAM key to propagate..."
for i in $(seq 1 12); do
  CALLER=$(aws sts get-caller-identity --query Arn --output text 2>/dev/null || true)
  if [ -n "$CALLER" ]; then
    echo "  Now: $CALLER"
    break
  fi
  echo "  attempt $i/12 — waiting 5s..."
  sleep 5
  if [ "$i" -eq 12 ]; then
    echo "ERROR: IAM key did not become active after 60s."
    exit 1
  fi
done

# ── C. Secrets in SSM ────────────────────────────────────────────────────────
# JWT_SECRET: auto-generated random 32 bytes (we own it).
# STRIPE_SECRET_KEY + STRIPE_WEBHOOK_SECRET: pulled from .env if present, since
# Stripe keys come from the user's Stripe dashboard, not from us. Re-running
# this script keeps SSM in sync with .env — to rotate, edit .env and re-run.
echo ""
echo "=== C: Secrets in SSM Parameter Store ==="

# Helper: read a value from .env (handles CRLF), returns empty if not found
read_env() {
  local key="$1"
  local file="$(dirname "$0")/../.env"
  [ -f "$file" ] || { echo ""; return; }
  local value
  value=$(grep -E "^${key}=" "$file" | head -1 | cut -d'=' -f2- | tr -d '\r')
  echo "$value"
}

# Helper: store a value in SSM as SecureString (idempotent: overwrite always)
put_ssm() {
  local name="$1"; local value="$2"
  if [ -z "$value" ]; then
    echo "  $name — no value provided, skipping."
    return
  fi
  aws ssm put-parameter \
    --name "$name" \
    --value "$value" \
    --type SecureString \
    --overwrite \
    --region "$REGION" >/dev/null
  echo "  $name stored."
}

# JWT secret — generate once, never overwrite (rotating breaks live sessions)
JWT_EXISTING=$(aws ssm get-parameter --name "/hiresphere/jwt-secret" \
  --region "$REGION" --query 'Parameter.Value' --output text 2>/dev/null || echo "")
if [ -z "$JWT_EXISTING" ]; then
  JWT_SECRET=$(openssl rand -hex 32)
  aws ssm put-parameter \
    --name "/hiresphere/jwt-secret" \
    --value "$JWT_SECRET" \
    --type SecureString \
    --region "$REGION" >/dev/null
  echo "  /hiresphere/jwt-secret generated."
else
  echo "  /hiresphere/jwt-secret already exists — keeping."
fi

# Stripe keys — sync from .env on every run (overwrite if changed)
put_ssm "/hiresphere/stripe-secret-key"     "$(read_env STRIPE_SECRET_KEY)"
put_ssm "/hiresphere/stripe-webhook-secret" "$(read_env STRIPE_WEBHOOK_SECRET)"

# ── D. Clean up failed previous stack ────────────────────────────────────────
echo ""
echo "=== D: Checking for previous failed CFN stack ==="
STACK_STATUS=$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].StackStatus" --output text 2>/dev/null || echo "DOES_NOT_EXIST")

if [[ "$STACK_STATUS" == *"FAILED"* ]] || [[ "$STACK_STATUS" == *"ROLLBACK_COMPLETE"* ]]; then
  echo "  Stack in $STACK_STATUS — deleting first..."
  aws cloudformation delete-stack --stack-name "$STACK_NAME" --region "$REGION"
  aws cloudformation wait stack-delete-complete --stack-name "$STACK_NAME" --region "$REGION" 2>/dev/null || true

  # Check if the delete itself failed (e.g. non-empty ECR repos, subnet deps)
  RETRY_STATUS=$(aws cloudformation describe-stacks \
    --stack-name "$STACK_NAME" --region "$REGION" \
    --query "Stacks[0].StackStatus" --output text 2>/dev/null || echo "DOES_NOT_EXIST")

  if [ "$RETRY_STATUS" = "DELETE_FAILED" ]; then
    echo "  DELETE_FAILED — cleaning up stuck resources..."

    # Force-delete ECR repos that still contain images
    for REPO in hiresphere/auth-service hiresphere/user-service \
                hiresphere/booking-service hiresphere/challenge-service \
                hiresphere/messaging-service hiresphere/payment-service \
                hiresphere/nginx; do
      if aws ecr describe-repositories --repository-names "$REPO" --region "$REGION" >/dev/null 2>&1; then
        echo "    Deleting ECR repo: $REPO (force)"
        aws ecr delete-repository --repository-name "$REPO" --region "$REGION" --force >/dev/null 2>&1 || true
      fi
    done

    # Delete any leftover ENIs in the VPC subnets (from previous EKS cluster)
    VPC_ID=$(aws cloudformation describe-stack-resources \
      --stack-name "$STACK_NAME" --region "$REGION" \
      --query "StackResources[?ResourceType=='AWS::EC2::VPC'].PhysicalResourceId" \
      --output text 2>/dev/null || echo "")
    if [ -n "$VPC_ID" ] && [ "$VPC_ID" != "None" ]; then
      echo "    Cleaning ENIs in VPC $VPC_ID..."
      ENI_IDS=$(aws ec2 describe-network-interfaces \
        --filters "Name=vpc-id,Values=$VPC_ID" \
        --region "$REGION" \
        --query "NetworkInterfaces[].NetworkInterfaceId" --output text 2>/dev/null || echo "")
      for ENI in $ENI_IDS; do
        ATTACH_ID=$(aws ec2 describe-network-interfaces \
          --network-interface-ids "$ENI" --region "$REGION" \
          --query "NetworkInterfaces[0].Attachment.AttachmentId" --output text 2>/dev/null || echo "None")
        if [ -n "$ATTACH_ID" ] && [ "$ATTACH_ID" != "None" ]; then
          aws ec2 detach-network-interface --attachment-id "$ATTACH_ID" --force --region "$REGION" 2>/dev/null || true
          sleep 2
        fi
        aws ec2 delete-network-interface --network-interface-id "$ENI" --region "$REGION" 2>/dev/null || true
        echo "      Deleted ENI: $ENI"
      done
    fi

    # Retry the stack delete
    echo "  Retrying stack delete..."
    aws cloudformation delete-stack --stack-name "$STACK_NAME" --region "$REGION"
    aws cloudformation wait stack-delete-complete --stack-name "$STACK_NAME" --region "$REGION" 2>/dev/null || true

    # Final check — if still stuck, retain remaining resources and move on
    FINAL_STATUS=$(aws cloudformation describe-stacks \
      --stack-name "$STACK_NAME" --region "$REGION" \
      --query "Stacks[0].StackStatus" --output text 2>/dev/null || echo "DOES_NOT_EXIST")
    if [ "$FINAL_STATUS" = "DELETE_FAILED" ]; then
      echo "  Still stuck — retaining remaining resources to unblock..."
      STUCK=$(aws cloudformation describe-stack-events \
        --stack-name "$STACK_NAME" --region "$REGION" \
        --query "StackEvents[?ResourceStatus=='DELETE_FAILED'].LogicalResourceId" \
        --output text 2>/dev/null | tr '\t' ' ')
      aws cloudformation delete-stack --stack-name "$STACK_NAME" --region "$REGION" \
        --retain-resources $STUCK
      aws cloudformation wait stack-delete-complete --stack-name "$STACK_NAME" --region "$REGION"
    fi
  fi
  echo "  Old stack deleted."
elif [ "$STACK_STATUS" = "DOES_NOT_EXIST" ]; then
  echo "  No existing stack — fresh deploy."
else
  echo "  Stack exists in $STACK_STATUS — proceeding with update."
fi

# ── E. Deploy CloudFormation stack ───────────────────────────────────────────
echo ""
echo "=== E: Deploying CloudFormation stack ($STACK_NAME) ==="
echo "  Provisioning EKS control plane and node group..."
aws cloudformation deploy \
  --stack-name "$STACK_NAME" \
  --template-file cfn/hiresphere-minimal.yaml \
  --capabilities CAPABILITY_NAMED_IAM \
  --region "$REGION" \
  --disable-rollback \
  --parameter-overrides \
      Env="$ENV" \
      ClusterName="$CLUSTER_NAME" \
      NodeInstanceType="t3.medium" \
      NodeDesiredSize=1
echo "  Stack deployed."

# ── F. Update local kubeconfig ───────────────────────────────────────────────
echo ""
echo "=== F: Configuring local kubectl for the new cluster ==="
aws eks update-kubeconfig \
  --name "$CLUSTER_NAME" \
  --region "$REGION"

# Quick sanity check — node should already be Ready by the time CFN finishes,
# but give it up to 2 min just in case.
echo "  Waiting for at least one node to be Ready..."
for i in $(seq 1 24); do
  if kubectl get nodes 2>/dev/null | grep -q " Ready"; then
    echo "  Node ready."
    break
  fi
  sleep 5
done
kubectl get nodes || true

# ── Print outputs ────────────────────────────────────────────────────────────
echo ""
echo "============================================================"
echo "  Infrastructure ready. Stack outputs:"
echo "============================================================"

POOL_ID=$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='CognitoUserPoolId'].OutputValue" --output text)
CLIENT_ID=$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='CognitoClientId'].OutputValue" --output text)

echo ""
echo "  EKS Cluster     : $CLUSTER_NAME"
echo "  Cognito Pool ID : $POOL_ID"
echo "  Cognito Client  : $CLIENT_ID"
echo ""
echo "  Useful commands:"
echo "    kubectl get nodes"
echo "    kubectl get pods -A"
echo ""
echo "  Next: deploy the application code (Docker images + k8s manifests):"
echo "    bash cfn/deploy.sh"
echo "============================================================"
