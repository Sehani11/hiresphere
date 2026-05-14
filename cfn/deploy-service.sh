#!/usr/bin/env bash
# =============================================================================
# HireSphere — Single-service Deploy (re-runnable)
#
# Builds and pushes only the specified microservice(s) to ECR, then forces
# a rolling restart so the pod pulls the new :latest image.
# All other services, the Ingress Controller, ConfigMaps, and Secrets are
# left completely untouched.
#
# Usage (run from project root):
#   bash cfn/deploy-service.sh auth-service
#   bash cfn/deploy-service.sh user-service payment-service
#   bash cfn/deploy-service.sh all          # rebuild every service
#
# Valid service names:
#   auth-service  user-service  booking-service
#   challenge-service  messaging-service  payment-service
# =============================================================================
set -e
sed -i 's/\r//' "$0" 2>/dev/null || true
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL='*'
export AWS_PAGER=""

REGION="ap-south-1"
CLUSTER_NAME="hiresphere-eks"
VALID_SERVICES=(auth-service user-service booking-service challenge-service messaging-service payment-service)

# ── Validate arguments ────────────────────────────────────────────────────────
if [ $# -eq 0 ]; then
  echo "Usage: bash cfn/deploy-service.sh <service> [service2 ...] | all"
  echo ""
  echo "Valid services:"
  for s in "${VALID_SERVICES[@]}"; do echo "  $s"; done
  exit 1
fi

if [ "$1" = "all" ]; then
  TARGETS=("${VALID_SERVICES[@]}")
else
  TARGETS=()
  for arg in "$@"; do
    valid=false
    for s in "${VALID_SERVICES[@]}"; do
      [ "$arg" = "$s" ] && valid=true && break
    done
    if [ "$valid" = false ]; then
      echo "ERROR: Unknown service '$arg'"
      echo "Valid: ${VALID_SERVICES[*]}"
      exit 1
    fi
    TARGETS+=("$arg")
  done
fi

echo ""
echo "============================================================"
echo "  HireSphere — Service Deploy"
echo "  Target(s): ${TARGETS[*]}"
echo "============================================================"

# ── Prerequisites ─────────────────────────────────────────────────────────────
if ! command -v docker >/dev/null 2>&1; then
  echo "ERROR: docker not installed."
  exit 1
fi
if ! command -v kubectl >/dev/null 2>&1; then
  echo "ERROR: kubectl not installed."
  exit 1
fi

# ── Resolve account + registry ───────────────────────────────────────────────
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
REGISTRY="$ACCOUNT.dkr.ecr.$REGION.amazonaws.com"

# ── Point kubectl at the cluster ─────────────────────────────────────────────
echo ""
echo "=== Configuring kubectl ==="
aws eks update-kubeconfig --name "$CLUSTER_NAME" --region "$REGION" >/dev/null

# ── ECR login ────────────────────────────────────────────────────────────────
echo ""
echo "=== Logging in to ECR ==="
aws ecr get-login-password --region "$REGION" \
  | docker login --username AWS --password-stdin "$REGISTRY"

# ── Build → Push → Restart each target ───────────────────────────────────────
echo ""
echo "=== Building and deploying ==="

push_and_cleanup() {
  local tag="$1"
  docker push "$tag"
  docker rmi "$tag" 2>/dev/null || true
  docker builder prune -af >/dev/null 2>&1 || true
  docker image prune -af >/dev/null 2>&1 || true
}

for svc in "${TARGETS[@]}"; do
  echo ""
  echo "--- $svc ---"
  echo "  Building..."
  docker build \
    --platform linux/amd64 \
    -t "$REGISTRY/hiresphere/$svc:latest" \
    "./backend/$svc"

  echo "  Pushing..."
  push_and_cleanup "$REGISTRY/hiresphere/$svc:latest"

  echo "  Restarting deployment..."
  kubectl rollout restart deployment/"$svc" -n hiresphere

  echo "  Waiting for rollout..."
  kubectl rollout status deployment/"$svc" -n hiresphere --timeout=180s

  echo "  $svc deployed."
done

# ── Summary ───────────────────────────────────────────────────────────────────
echo ""
echo "============================================================"
echo "  Done. Updated: ${TARGETS[*]}"
echo "============================================================"
echo ""
echo "  kubectl get pods -n hiresphere"
kubectl get pods -n hiresphere
