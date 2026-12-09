#!/usr/bin/env bash
# Deploys the Anchor program to Surfpool and initialises GlobalConfig.
# Runs once per `docker compose up`; the service exits when done.
set -euo pipefail

cd "$(dirname "$0")/.."

RPC_URL="${RPC_URL:-http://surfpool:8899}"
export RPC_URL
PROGRAM_NAME="${PROGRAM_NAME:-twisted_mystery_box}"
PROGRAM_KEYPAIR="target/deploy/${PROGRAM_NAME}-keypair.json"
# Keys live on the deployer's own volume in compose: the provider wallet owns
# the program's upgrade authority, so it must survive container rebuilds and
# must not be readable by the API container.
KEY_DIR="${KEY_DIR:-/keys}"
SHARED_DIR="${SHARED_DIR:-/shared}"
WALLET="$KEY_DIR/provider.json"

# Volumes created before the keys were split keep the keypairs inside
# /shared/keys. Move them out on the first run so the API loses access to the
# provider key (the backend key is republished to /shared by init-config).
mkdir -p "$KEY_DIR"
for key in provider.json backend-authority.json; do
  if [ ! -f "$KEY_DIR/$key" ] && [ -f "$SHARED_DIR/keys/$key" ]; then
    echo "[deploy] moving $key out of the shared volume into $KEY_DIR"
    mv "$SHARED_DIR/keys/$key" "$KEY_DIR/$key"
  fi
done

mkdir -p target/deploy
if [ ! -f "$PROGRAM_KEYPAIR" ]; then
  if [ -f keys/tmb-keypair.json ]; then
    cp keys/tmb-keypair.json "$PROGRAM_KEYPAIR"
  else
    # The image normally creates one at build time (see anchor/Dockerfile).
    echo "[deploy] no program keypair at $PROGRAM_KEYPAIR and none at keys/tmb-keypair.json" >&2
    echo "[deploy] rebuild the deployer so it can mint one against declare_id!:" >&2
    echo "[deploy]   docker compose build anchor-deployer && docker compose up -d" >&2
    exit 1
  fi
fi

echo "──────────────────────────────────────────────────────────────"
echo " Twisted Mystery Box · deploy"
echo " rpc:     $RPC_URL"
echo " program: $PROGRAM_NAME"
echo "──────────────────────────────────────────────────────────────"

# 1. Wait for Surfpool's RPC to answer.
for attempt in $(seq 1 120); do
  if solana cluster-version --url "$RPC_URL" >/dev/null 2>&1; then
    echo "[deploy] surfpool is up (attempt $attempt)"
    break
  fi
  if [ "$attempt" -eq 120 ]; then
    echo "[deploy] surfpool did not become ready at $RPC_URL" >&2
    exit 1
  fi
  sleep 1
done

# 2. Create + fund the deployment wallet.
node scripts/init-config.cjs --fund-only

# 3. Deploy (or upgrade) the program.
anchor deploy \
  --provider.cluster "$RPC_URL" \
  --provider.wallet "$WALLET" \
  --program-name "$PROGRAM_NAME" \
  --program-keypair "$PROGRAM_KEYPAIR"

# 4. Initialise GlobalConfig and publish /shared/program.json.
node scripts/init-config.cjs
