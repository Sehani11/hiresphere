#!/usr/bin/env bash
# =============================================================================
# HireSphere — Frontend Deploy Script (AWS Amplify Hosting, manual deploy)
# Run from the project root: bash cfn/deploy-frontend.sh
#
# What this does:
#   1. Reads stack outputs (Cognito IDs) + the NLB hostname from kubectl
#   2. Writes frontend/.env.production
#   3. npm install + npm run build
#   4. Zips dist/ and uploads to a fresh Amplify deployment
#   5. Prints the live URL
# =============================================================================
set -e
sed -i 's/\r//' "$0" 2>/dev/null || true
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL='*'

REGION="ap-south-1"
STACK_NAME="hiresphere-minimal"
CLUSTER_NAME="hiresphere-eks"
APP_NAME="hiresphere-frontend"
BRANCH_NAME="main"

echo ""
echo "============================================================"
echo "  HireSphere Frontend Deploy (Amplify Hosting)"
echo "============================================================"

# ── 1. Read stack outputs + NLB hostname ─────────────────────────────────────
echo ""
echo "=== Step 1: Reading CloudFormation outputs ==="
POOL_ID=$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='CognitoUserPoolId'].OutputValue" --output text)
CLIENT_ID=$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='CognitoClientId'].OutputValue" --output text)

if [ -z "$POOL_ID" ] || [ -z "$CLIENT_ID" ]; then
  echo "ERROR: Could not read stack outputs. Is the backend deployed?"
  echo "  Run: bash cfn/setup-infra.sh"
  exit 1
fi

# The NLB lives in k8s, not CFN — read it via kubectl.
aws eks update-kubeconfig --name "$CLUSTER_NAME" --region "$REGION" >/dev/null 2>&1 || true
LB_HOST=$(kubectl get svc ingress-nginx-controller -n ingress-nginx \
  -o jsonpath='{.status.loadBalancer.ingress[0].hostname}' 2>/dev/null || echo "")

if [ -z "$LB_HOST" ]; then
  echo "ERROR: nginx-gateway NLB hostname not available."
  echo "  The cluster may not be running or the gateway Service hasn't provisioned an NLB yet."
  echo "  Run 'bash cfn/deploy.sh' first, then re-run this script."
  exit 1
fi

API_URL="__PENDING_CLOUDFRONT__"  # Will be replaced after CloudFront step

echo "  NLB Host         : $LB_HOST"
echo "  Cognito Pool ID  : $POOL_ID"
echo "  Cognito Client ID: $CLIENT_ID"

# ── 1b. CloudFront distribution in front of the NLB (HTTPS → HTTP) ────────────
# Amplify rejects HTTP proxy targets. CloudFront provides an HTTPS endpoint that
# proxies to the HTTP NLB — no Mixed Content, no custom domain needed.
# Tagged by Comment='hiresphere-api-nlb' so it's reused on subsequent runs.
echo ""
echo "=== Step 1b: CloudFront distribution for API (HTTPS → NLB) ==="
CF_DIST_ID=$(aws cloudfront list-distributions \
  --query "DistributionList.Items[?Comment=='hiresphere-api-nlb'].Id | [0]" \
  --output text 2>/dev/null || echo "None")

# AWS-managed policy IDs (stable, documented):
#   CachingDisabled  → no caching, all methods passed through
#   AllViewer        → forward all viewer headers/cookies/query strings to origin
# Using these instead of legacy ForwardedValues lets CloudFront pass through
# hop-by-hop headers (Connection, Upgrade) needed for WebSocket — those headers
# are rejected by the legacy ForwardedValues whitelist.
CACHE_POLICY_DISABLED="4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
ORIGIN_REQUEST_ALL_VIEWER="216adef6-5c7f-47e4-b989-5492eafa07d3"

if [ "$CF_DIST_ID" = "None" ] || [ -z "$CF_DIST_ID" ]; then
  echo "  Creating CloudFront distribution..."
  CF_DIST_ID=$(aws cloudfront create-distribution --distribution-config "{
    \"CallerReference\": \"hiresphere-api-$(date +%s)\",
    \"Comment\": \"hiresphere-api-nlb\",
    \"DefaultCacheBehavior\": {
      \"TargetOriginId\": \"nlb-origin\",
      \"ViewerProtocolPolicy\": \"redirect-to-https\",
      \"AllowedMethods\": {
        \"Quantity\": 7,
        \"Items\": [\"GET\",\"HEAD\",\"OPTIONS\",\"PUT\",\"POST\",\"PATCH\",\"DELETE\"],
        \"CachedMethods\": {\"Quantity\": 2, \"Items\": [\"GET\",\"HEAD\"]}
      },
      \"CachePolicyId\": \"$CACHE_POLICY_DISABLED\",
      \"OriginRequestPolicyId\": \"$ORIGIN_REQUEST_ALL_VIEWER\",
      \"Compress\": false
    },
    \"Origins\": {
      \"Quantity\": 1,
      \"Items\": [{
        \"Id\": \"nlb-origin\",
        \"DomainName\": \"$LB_HOST\",
        \"CustomOriginConfig\": {
          \"HTTPPort\": 80,
          \"HTTPSPort\": 443,
          \"OriginProtocolPolicy\": \"http-only\",
          \"OriginSslProtocols\": {\"Quantity\": 1, \"Items\": [\"TLSv1.2\"]},
          \"OriginReadTimeout\": 60,
          \"OriginKeepaliveTimeout\": 5
        }
      }]
    },
    \"Enabled\": true,
    \"PriceClass\": \"PriceClass_200\"
  }" --query 'Distribution.Id' --output text)
  echo "  Created: $CF_DIST_ID — waiting for Deployed status..."
  aws cloudfront wait distribution-deployed --id "$CF_DIST_ID"
  echo "  CloudFront distribution is live."
else
  echo "  Reusing existing distribution: $CF_DIST_ID"

  # Fetch current config + ETag, sync origin hostname if the NLB changed.
  ETAG=$(aws cloudfront get-distribution-config --id "$CF_DIST_ID" --query 'ETag' --output text)
  DIST_CONFIG=$(aws cloudfront get-distribution-config --id "$CF_DIST_ID" --query 'DistributionConfig' --output json)

  CURRENT_ORIGIN=$(echo "$DIST_CONFIG" | sed -n 's/.*"DomainName"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)

  if [ "$CURRENT_ORIGIN" != "$LB_HOST" ]; then
    echo "  NLB hostname changed ($CURRENT_ORIGIN → $LB_HOST). Updating..."
    UPDATED_CONFIG=$(echo "$DIST_CONFIG" \
      | sed "s|\"DomainName\"[[:space:]]*:[[:space:]]*\"[^\"]*\"|\"DomainName\":\"$LB_HOST\"|")
    aws cloudfront update-distribution --id "$CF_DIST_ID" \
      --distribution-config "$UPDATED_CONFIG" --if-match "$ETAG" >/dev/null
    echo "  Waiting for deployment..."
    aws cloudfront wait distribution-deployed --id "$CF_DIST_ID"
    echo "  Done."
  fi
fi

CF_DOMAIN=$(aws cloudfront get-distribution --id "$CF_DIST_ID" \
  --query 'Distribution.DomainName' --output text)
API_URL="https://$CF_DOMAIN"
echo "  API URL: $API_URL"

# ── 2. Write frontend/.env.production ────────────────────────────────────────
echo ""
echo "=== Step 2: Writing frontend/.env.production ==="
cat > frontend/.env.production << EOF
VITE_API_URL=$API_URL
VITE_PROJECT_ENV=cloud
VITE_COGNITO_USER_POOL_ID=$POOL_ID
VITE_COGNITO_CLIENT_ID=$CLIENT_ID
VITE_COGNITO_REGION=$REGION
EOF
echo "  Written."

# ── 3. Build frontend ────────────────────────────────────────────────────────
echo ""
echo "=== Step 3: Installing deps and building ==="
(
  cd frontend
  # Clear previous build + Vite cache so updated .env.production is picked up
  rm -rf dist node_modules/.vite
  if [ ! -d node_modules ]; then
    npm ci --quiet
  fi
  npm run build
)
echo "  Build complete: frontend/dist/"

# ── 4. Zip the dist directory ────────────────────────────────────────────────
echo ""
echo "=== Step 4: Zipping dist/ ==="
ZIP_FILE="frontend-dist.zip"
rm -f "$ZIP_FILE"
(
  cd frontend/dist
  # Use python instead of zip — works on Git Bash without extra installs
  python -c "
import zipfile, os
with zipfile.ZipFile('../../$ZIP_FILE', 'w', zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk('.'):
        for f in files:
            p = os.path.join(root, f)
            z.write(p, os.path.relpath(p, '.'))
" 2>/dev/null \
  || (command -v zip >/dev/null && zip -qr "../../$ZIP_FILE" .) \
  || { echo "ERROR: Need either python or zip installed"; exit 1; }
)
echo "  Zipped to $ZIP_FILE ($(du -h "$ZIP_FILE" | cut -f1))"

# ── 5. Find or create the Amplify app ────────────────────────────────────────
echo ""
echo "=== Step 5: Finding or creating Amplify app: $APP_NAME ==="
APP_ID=$(aws amplify list-apps --region "$REGION" \
  --query "apps[?name=='$APP_NAME'].appId | [0]" --output text 2>/dev/null || echo "None")

if [ "$APP_ID" = "None" ] || [ -z "$APP_ID" ]; then
  echo "  Creating new Amplify app..."
  APP_ID=$(aws amplify create-app \
    --name "$APP_NAME" \
    --platform WEB \
    --region "$REGION" \
    --query 'app.appId' --output text)
  echo "  Created app: $APP_ID"
else
  echo "  Reusing existing app: $APP_ID"
fi

# ── 6. Find or create the branch ─────────────────────────────────────────────
echo ""
echo "=== Step 6: Finding or creating branch: $BRANCH_NAME ==="
BRANCH_EXISTS=$(aws amplify get-branch \
  --app-id "$APP_ID" --branch-name "$BRANCH_NAME" \
  --region "$REGION" \
  --query 'branch.branchName' --output text 2>/dev/null || echo "")

if [ -z "$BRANCH_EXISTS" ]; then
  echo "  Creating branch $BRANCH_NAME..."
  aws amplify create-branch \
    --app-id "$APP_ID" --branch-name "$BRANCH_NAME" \
    --region "$REGION" >/dev/null
  echo "  Branch created."
else
  echo "  Branch already exists."
fi

# ── 6b. SPA rewrite rule ─────────────────────────────────────────────────────
# API is handled via CloudFront (step 1b) — Amplify only needs the SPA fallback.
echo ""
echo "=== Step 6b: Setting SPA rewrite rule ==="
aws amplify update-app \
  --app-id "$APP_ID" --region "$REGION" \
  --custom-rules '[{"source":"/<*>","target":"/index.html","status":"404-200"}]' \
  >/dev/null
echo "  Rewrite rule applied."

# ── 7. Create deployment + upload zip ────────────────────────────────────────
echo ""
echo "=== Step 7: Creating deployment ==="
DEPLOY_JSON=$(aws amplify create-deployment \
  --app-id "$APP_ID" --branch-name "$BRANCH_NAME" \
  --region "$REGION")
JOB_ID=$(echo "$DEPLOY_JSON" | grep -o '"jobId":[[:space:]]*"[^"]*"' | head -1 | sed 's/.*"\([^"]*\)"$/\1/')
ZIP_UPLOAD_URL=$(echo "$DEPLOY_JSON" | grep -o '"zipUploadUrl":[[:space:]]*"[^"]*"' | sed 's/.*"\([^"]*\)"$/\1/')

if [ -z "$JOB_ID" ] || [ -z "$ZIP_UPLOAD_URL" ]; then
  echo "ERROR: Failed to create deployment. Response was:"
  echo "$DEPLOY_JSON"
  exit 1
fi

echo "  Job ID: $JOB_ID"
echo "  Uploading $ZIP_FILE..."
curl -s -H "Content-Type: application/zip" --upload-file "$ZIP_FILE" "$ZIP_UPLOAD_URL"
echo "  Upload complete."

# ── 8. Start deployment ──────────────────────────────────────────────────────
echo ""
echo "=== Step 8: Starting deployment ==="
aws amplify start-deployment \
  --app-id "$APP_ID" --branch-name "$BRANCH_NAME" --job-id "$JOB_ID" \
  --region "$REGION" >/dev/null

# ── 9. Poll until done ───────────────────────────────────────────────────────
echo ""
echo "=== Step 9: Waiting for deployment to complete ==="
for i in $(seq 1 30); do
  STATUS=$(aws amplify get-job \
    --app-id "$APP_ID" --branch-name "$BRANCH_NAME" --job-id "$JOB_ID" \
    --region "$REGION" \
    --query 'job.summary.status' --output text 2>/dev/null || echo "UNKNOWN")
  case "$STATUS" in
    SUCCEED)
      echo "  Deployment SUCCEEDED!"
      break
      ;;
    FAILED|CANCELLED)
      echo "  Deployment $STATUS. Check the Amplify console for details."
      exit 1
      ;;
    *)
      echo "  attempt $i/30 — status: $STATUS, waiting 10s..."
      sleep 10
      ;;
  esac
done

# ── 10. Show URLs ────────────────────────────────────────────────────────────
DEFAULT_DOMAIN=$(aws amplify get-app --app-id "$APP_ID" --region "$REGION" \
  --query 'app.defaultDomain' --output text)
LIVE_URL="https://${BRANCH_NAME}.${DEFAULT_DOMAIN}"

echo ""
echo "============================================================"
echo "  Frontend deployed!"
echo "============================================================"
echo ""
echo "  Live URL : $LIVE_URL"
echo "  API URL  : $API_URL"
echo ""
echo "  Amplify console:"
echo "    https://${REGION}.console.aws.amazon.com/amplify/apps/${APP_ID}"
echo ""
echo "  To redeploy after code changes, just run this script again."
echo "============================================================"

# Cleanup
rm -f "$ZIP_FILE"
