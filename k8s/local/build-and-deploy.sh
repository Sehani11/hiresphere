#!/usr/bin/env bash
# ── HireSphere — local Kubernetes deploy (Docker Desktop) ────────────────────
# Run from the project root:  bash k8s/local/build-and-deploy.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

echo "==> Building Docker images (tagged :local) ..."

# Each service Dockerfile lives in backend/<service>/
for svc in auth-service user-service booking-service challenge-service messaging-service payment-service; do
  echo "    Building hiresphere/${svc}:local"
  docker build -t "hiresphere/${svc}:local" "${ROOT}/backend/${svc}"
done

# nginx image — use Dockerfile.local (HTTP-only, no TLS certs required)
echo "    Building hiresphere/nginx:local"
docker build \
  -f "${ROOT}/docker/nginx/Dockerfile.local" \
  -t "hiresphere/nginx:local" \
  "${ROOT}"

echo ""
echo "==> Applying Kubernetes manifests ..."
kubectl apply -f "${ROOT}/k8s/local/00-namespace.yaml"
kubectl apply -f "${ROOT}/k8s/local/01-dynamodb.yaml"
kubectl apply -f "${ROOT}/k8s/local/01-minio.yaml"
kubectl apply -f "${ROOT}/k8s/local/02-config.yaml"
kubectl apply -f "${ROOT}/k8s/local/03-deployments-services.yaml"
kubectl apply -f "${ROOT}/k8s/local/04-gateway.yaml"

echo ""
echo "==> Waiting for deployments to become ready ..."
kubectl rollout status deployment/dynamodb-local    -n hiresphere --timeout=120s
kubectl rollout status deployment/minio             -n hiresphere --timeout=120s
kubectl rollout status deployment/auth-service      -n hiresphere --timeout=120s
kubectl rollout status deployment/user-service      -n hiresphere --timeout=120s
kubectl rollout status deployment/booking-service   -n hiresphere --timeout=120s
kubectl rollout status deployment/challenge-service -n hiresphere --timeout=120s
kubectl rollout status deployment/messaging-service -n hiresphere --timeout=120s
kubectl rollout status deployment/payment-service   -n hiresphere --timeout=120s
kubectl rollout status deployment/nginx-gateway     -n hiresphere --timeout=120s

echo ""
echo "==> Pod status:"
kubectl get pods -n hiresphere

echo ""
echo "==> Services:"
kubectl get svc -n hiresphere

echo ""
echo "✔  HireSphere is running at http://localhost:3000"
echo "   API health: http://localhost:3000/health"
