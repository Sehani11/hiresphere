#!/usr/bin/env bash
# =============================================================================
# HireSphere — Full Teardown Script (EKS edition)
#
# Removes ALL AWS resources: NLB (via kubectl), ECR images, S3 objects,
# SSM params, Amplify app, and the CloudFormation stack
# (VPC, EKS cluster, node group, DynamoDB, Cognito, S3 bucket, IAM roles).
#
# Order matters: the NLB must be deleted *before* CloudFormation tries to
# tear down the VPC/subnets — otherwise lingering ENIs block subnet delete
# and the stack ends up in DELETE_FAILED.
#
# Run from the project root: bash cfn/teardown.sh
# =============================================================================
set -e
sed -i 's/\r//' "$0" 2>/dev/null || true
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL='*'
export AWS_PAGER=""

STACK_NAME="hiresphere-minimal"
CLUSTER_NAME="hiresphere-eks"
REGION="ap-south-1"
ENV="prod"
AMPLIFY_APP_NAME="hiresphere-frontend"

ACCOUNT=$(aws sts get-caller-identity --query Account --output text 2>/dev/null || echo "")
if [ -z "$ACCOUNT" ]; then
  echo "ERROR: Could not determine AWS account. Is the CLI configured?"
  exit 1
fi

SUBMISSIONS_BUCKET="hiresphere-${ENV}-submissions-${ACCOUNT}-${REGION}"

echo ""
echo "========================================================"
echo "  HireSphere — Full Teardown (EKS)"
echo "========================================================"
echo ""
echo "  Account: $ACCOUNT  Region: $REGION"
echo "  This will permanently delete:"
echo "    - NLB and all k8s resources in the hiresphere + ingress-nginx namespaces"
echo "    - All ECR images (6 repositories)"
echo "    - All S3 objects in: $SUBMISSIONS_BUCKET"
echo "    - SSM parameters under /hiresphere/"
echo "    - Amplify app: $AMPLIFY_APP_NAME"
echo "    - CloudFormation stack: $STACK_NAME"
echo "      (includes EKS cluster, node group, DynamoDB, Cognito, S3, VPC)"
echo "    - CloudWatch log groups for hiresphere-*"
echo "    - IAM user 'hiresphere-deploy' (incl. all access keys)"
echo "    - Local file: aws-credentials.txt"
echo ""
echo "  WARNING: After this, the AWS account has NO trace of HireSphere."
echo "           To redeploy you'll need to recreate the IAM user from scratch"
echo "           via the AWS Console (or use root creds for bootstrap.sh)."
echo ""
read -p "  Type 'NUKE' (case sensitive) to confirm full wipe: " CONFIRM
if [ "$CONFIRM" != "NUKE" ]; then
  echo "Aborted."
  exit 0
fi

# ── 1. Delete NLB by removing the LoadBalancer Service ───────────────────────
# This must happen BEFORE the CFN stack is deleted, otherwise the NLB's ENIs
# block VPC/subnet delete and the stack lands in DELETE_FAILED.
echo ""
echo "=== Step 1: Deleting NLB (via kubectl) ==="
if aws eks describe-cluster --name "$CLUSTER_NAME" --region "$REGION" >/dev/null 2>&1; then
  aws eks update-kubeconfig --name "$CLUSTER_NAME" --region "$REGION" >/dev/null 2>&1 || true
  if kubectl get ns hiresphere >/dev/null 2>&1; then
    # Deleting the namespace removes the Service which triggers NLB tear-down.
    kubectl delete namespace hiresphere --ignore-not-found --timeout=120s || true
    echo "  hiresphere namespace deleted."
  else
    echo "  hiresphere namespace not found — skipping."
  fi
  # Also delete the ingress-nginx namespace — its LoadBalancer Service owns
  # the NLB for the Ingress Controller. Must be gone before VPC is deleted.
  if kubectl get ns ingress-nginx >/dev/null 2>&1; then
    echo "  Deleting ingress-nginx namespace (removes Ingress Controller NLB)..."
    kubectl delete namespace ingress-nginx --ignore-not-found --timeout=120s || true
    echo "  ingress-nginx namespace deleted."
  else
    echo "  ingress-nginx namespace not found — skipping."
  fi
  echo "  Waiting for NLBs to clear (ENIs must detach before VPC delete)..."
  for i in $(seq 1 24); do
    ORPHAN=$(aws ec2 describe-network-interfaces --region "$REGION" \
      --filters "Name=description,Values=*kubernetes.io/cluster/$CLUSTER_NAME*" \
      --query 'NetworkInterfaces[].NetworkInterfaceId' --output text 2>/dev/null || echo "")
    if [ -z "$ORPHAN" ] || [ "$ORPHAN" = "None" ]; then
      echo "  NLBs cleared."
      break
    fi
    echo "  attempt $i/24 — NLB ENIs still attached, waiting 10s..."
    sleep 10
  done
else
  echo "  EKS cluster not found — skipping kubectl cleanup."
fi

# ── 2. Empty ECR repositories ────────────────────────────────────────────────
echo ""
echo "=== Step 2: Deleting ECR images ==="
ECR_REPOS=(
  hiresphere/auth-service
  hiresphere/user-service
  hiresphere/booking-service
  hiresphere/challenge-service
  hiresphere/messaging-service
  hiresphere/payment-service
)

for repo in "${ECR_REPOS[@]}"; do
  if aws ecr describe-repositories --repository-names "$repo" --region "$REGION" > /dev/null 2>&1; then
    aws ecr delete-repository --repository-name "$repo" --force --region "$REGION" > /dev/null 2>&1 \
      && echo "  Deleted $repo" \
      || echo "  Could not delete $repo (will try via CFN)"
  else
    echo "  $repo — not found, skipping."
  fi
done

# ── 3. Empty S3 submissions bucket ───────────────────────────────────────────
echo ""
echo "=== Step 3: Emptying S3 bucket ($SUBMISSIONS_BUCKET) ==="
if aws s3api head-bucket --bucket "$SUBMISSIONS_BUCKET" --region "$REGION" 2>/dev/null; then
  aws s3 rm "s3://$SUBMISSIONS_BUCKET" --recursive --region "$REGION" > /dev/null 2>&1 || true

  # Delete any object versions / delete markers (versioned buckets)
  while true; do
    KEYS=$(aws s3api list-object-versions --bucket "$SUBMISSIONS_BUCKET" --region "$REGION" \
      --max-items 500 \
      --query "Versions[].[Key,VersionId] | [0:500]" --output text 2>/dev/null || echo "")
    [ -z "$KEYS" ] || [ "$KEYS" = "None" ] && break
    echo "$KEYS" | while IFS=$'\t' read -r key vid; do
      [ -z "$key" ] && continue
      aws s3api delete-object --bucket "$SUBMISSIONS_BUCKET" --region "$REGION" \
        --key "$key" --version-id "$vid" > /dev/null 2>&1 || true
    done
  done
  while true; do
    MARKS=$(aws s3api list-object-versions --bucket "$SUBMISSIONS_BUCKET" --region "$REGION" \
      --max-items 500 \
      --query "DeleteMarkers[].[Key,VersionId] | [0:500]" --output text 2>/dev/null || echo "")
    [ -z "$MARKS" ] || [ "$MARKS" = "None" ] && break
    echo "$MARKS" | while IFS=$'\t' read -r key vid; do
      [ -z "$key" ] && continue
      aws s3api delete-object --bucket "$SUBMISSIONS_BUCKET" --region "$REGION" \
        --key "$key" --version-id "$vid" > /dev/null 2>&1 || true
    done
  done
  echo "  S3 bucket emptied."
else
  echo "  Bucket not found — skipping."
fi

# ── 4. Delete SSM parameters ─────────────────────────────────────────────────
echo ""
echo "=== Step 4: Deleting SSM parameters under /hiresphere/ ==="
SSM_PARAMS=$(aws ssm describe-parameters \
  --region "$REGION" \
  --parameter-filters "Key=Path,Option=Recursive,Values=/hiresphere" \
  --query 'Parameters[*].Name' \
  --output text 2>/dev/null || echo "")

if [ -n "$SSM_PARAMS" ] && [ "$SSM_PARAMS" != "None" ]; then
  for param in $SSM_PARAMS; do
    echo "  Deleting $param"
    aws ssm delete-parameter --name "$param" --region "$REGION" > /dev/null 2>&1 || true
  done
else
  echo "  No /hiresphere/ parameters — skipping."
fi

# ── 5. Delete Amplify app ────────────────────────────────────────────────────
echo ""
echo "=== Step 5: Deleting Amplify app ($AMPLIFY_APP_NAME) ==="
APP_ID=$(aws amplify list-apps --region "$REGION" \
  --query "apps[?name=='$AMPLIFY_APP_NAME'].appId | [0]" --output text 2>/dev/null || echo "None")

if [ "$APP_ID" != "None" ] && [ -n "$APP_ID" ]; then
  aws amplify delete-app --app-id "$APP_ID" --region "$REGION" > /dev/null 2>&1 \
    && echo "  Amplify app $APP_ID deleted." \
    || echo "  Could not delete Amplify app."
else
  echo "  Amplify app not found — skipping."
fi

# ── 5b. Delete CloudFront distribution (hiresphere-api-nlb) ──────────────────
echo ""
echo "=== Step 5b: Deleting CloudFront distribution (hiresphere-api-nlb) ==="
CF_DIST_ID=$(aws cloudfront list-distributions \
  --query "DistributionList.Items[?Comment=='hiresphere-api-nlb'].Id | [0]" \
  --output text 2>/dev/null || echo "")

if [ -n "$CF_DIST_ID" ] && [ "$CF_DIST_ID" != "None" ]; then
  echo "  Found distribution: $CF_DIST_ID"

  # Step 1: disable it (CloudFront requires Enabled=false before delete)
  CF_ETAG=$(aws cloudfront get-distribution --id "$CF_DIST_ID" \
    --query 'ETag' --output text)
  CF_CONFIG_DISABLED=$(aws cloudfront get-distribution-config --id "$CF_DIST_ID" \
    --query 'DistributionConfig' --output json | \
    sed 's/"Enabled"[[:space:]]*:[[:space:]]*true/"Enabled":false/')

  echo "  Disabling distribution..."
  CF_ETAG=$(aws cloudfront update-distribution \
    --id "$CF_DIST_ID" \
    --if-match "$CF_ETAG" \
    --distribution-config "$CF_CONFIG_DISABLED" \
    --query 'ETag' --output text)

  echo "  Waiting for distribution to reach Deployed state (this takes a few minutes)..."
  aws cloudfront wait distribution-deployed --id "$CF_DIST_ID" 2>/dev/null || true

  # Step 2: delete
  CF_ETAG=$(aws cloudfront get-distribution --id "$CF_DIST_ID" \
    --query 'ETag' --output text)
  aws cloudfront delete-distribution --id "$CF_DIST_ID" --if-match "$CF_ETAG"
  echo "  CloudFront distribution $CF_DIST_ID deleted."
else
  echo "  No hiresphere-api-nlb CloudFront distribution found — skipping."
fi

# ── 6. Delete CloudFormation stack ───────────────────────────────────────────
echo ""
echo "=== Step 6: Deleting CloudFormation stack ($STACK_NAME) ==="
echo "  Deleting EKS cluster and node group..."

if aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" > /dev/null 2>&1; then
  # ECR repos already gone, so retain them in CFN to avoid spurious "delete failed".
  aws cloudformation delete-stack \
    --stack-name "$STACK_NAME" \
    --region "$REGION" \
    --retain-resources AuthServiceRepo UserServiceRepo BookingServiceRepo \
                       ChallengeServiceRepo MessagingServiceRepo PaymentServiceRepo 2>/dev/null || \
  aws cloudformation delete-stack --stack-name "$STACK_NAME" --region "$REGION"

  echo "  Waiting for stack deletion..."
  if aws cloudformation wait stack-delete-complete \
       --stack-name "$STACK_NAME" --region "$REGION" 2>/dev/null; then
    echo "  Stack deleted."
  else
    echo "  Stack delete may have failed — retry with: bash cfn/verify-teardown.sh"
  fi
else
  echo "  Stack not found — skipping."
fi

# ── 7. Delete CloudWatch log groups ──────────────────────────────────────────
echo ""
echo "=== Step 7: Deleting CloudWatch log groups ==="
LOG_GROUPS=$(aws logs describe-log-groups --region "$REGION" \
  --log-group-name-prefix "/aws/" \
  --query "logGroups[?contains(logGroupName, 'hiresphere') || contains(logGroupName, '$CLUSTER_NAME')].logGroupName" \
  --output text 2>/dev/null || echo "")
if [ -n "$LOG_GROUPS" ] && [ "$LOG_GROUPS" != "None" ]; then
  for lg in $LOG_GROUPS; do
    aws logs delete-log-group --log-group-name "$lg" --region "$REGION" 2>/dev/null \
      && echo "  Deleted $lg" || echo "  Could not delete $lg"
  done
else
  echo "  No matching log groups."
fi

# ── 8. Delete IAM user ───────────────────────────────────────────────────────
echo ""
echo "=== Step 8: Deleting IAM user 'hiresphere-deploy' ==="
if aws iam get-user --user-name hiresphere-deploy > /dev/null 2>&1; then
  # Detach all managed policies
  aws iam list-attached-user-policies --user-name hiresphere-deploy \
    --query 'AttachedPolicies[].PolicyArn' --output text 2>/dev/null \
  | tr '\t' '\n' | while read -r arn; do
    [ -z "$arn" ] && continue
    aws iam detach-user-policy --user-name hiresphere-deploy --policy-arn "$arn" 2>/dev/null \
      && echo "  Detached $arn" || true
  done

  # Delete inline policies
  aws iam list-user-policies --user-name hiresphere-deploy \
    --query 'PolicyNames[]' --output text 2>/dev/null \
  | tr '\t' '\n' | while read -r pol; do
    [ -z "$pol" ] && continue
    aws iam delete-user-policy --user-name hiresphere-deploy --policy-name "$pol" 2>/dev/null || true
  done

  # Delete all access keys
  aws iam list-access-keys --user-name hiresphere-deploy \
    --query 'AccessKeyMetadata[].AccessKeyId' --output text 2>/dev/null \
  | tr '\t' '\n' | while read -r key; do
    [ -z "$key" ] && continue
    aws iam delete-access-key --user-name hiresphere-deploy --access-key-id "$key" 2>/dev/null \
      && echo "  Deleted access key $key" || true
  done

  # Finally delete the user
  aws iam delete-user --user-name hiresphere-deploy 2>/dev/null \
    && echo "  IAM user deleted." \
    || echo "  Could not delete IAM user (check AWS console)."
else
  echo "  IAM user not found — skipping."
fi

# ── 9. Local file cleanup ────────────────────────────────────────────────────
echo ""
echo "=== Step 9: Cleaning local files ==="
rm -f aws-credentials.txt && echo "  Removed aws-credentials.txt" || true
# Legacy from k3s/EC2 era — remove if it's still hanging around.
[ -f hiresphere-key.pem ] && rm -f hiresphere-key.pem && echo "  Removed legacy hiresphere-key.pem"

echo ""
echo "========================================================"
echo "  NUKE complete. Run 'bash cfn/verify-teardown.sh' to confirm."
echo "  Note: AWS_CLI_* values in your .env are now invalid keys —"
echo "        update them after recreating the IAM user."
echo "========================================================"
