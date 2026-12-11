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
# The .so is compiled for one address, so the keypair has to match it — a fresh
# keypair under a prebuilt artifact deploys bytecode that refuses every call.
# The deployer's own volume is the home for it; the repo copy is a laptop
# convenience and PROGRAM_KEYPAIR_JSON is for a host whose volume starts empty.
PROGRAM_KEYPAIR="${PROGRAM_KEYPAIR:-target/deploy/${PROGRAM_NAME}-keypair.json}"
if [ ! -f "$PROGRAM_KEYPAIR" ]; then
  if [ -n "${PROGRAM_KEYPAIR_JSON:-}" ]; then
    printf '%s' "$PROGRAM_KEYPAIR_JSON" >"$PROGRAM_KEYPAIR"
  elif [ -f "$KEY_DIR/program.json" ]; then
    cp "$KEY_DIR/program.json" "$PROGRAM_KEYPAIR"
  elif [ -f keys/tmb-keypair.json ]; then
    cp keys/tmb-keypair.json "$PROGRAM_KEYPAIR"
  fi
fi

if [ ! -f "$PROGRAM_KEYPAIR" ]; then
  echo "[deploy] no program keypair at $PROGRAM_KEYPAIR, $KEY_DIR/program.json or keys/tmb-keypair.json" >&2
  echo "[deploy] the artifact is compiled for one address; set PROGRAM_KEYPAIR_JSON to the" >&2
  echo "[deploy] 64-byte keypair it was built with (cat anchor/keys/tmb-keypair.json):" >&2
  echo "[deploy]   PROGRAM_KEYPAIR_JSON='[1,2,…]'" >&2
  exit 1
fi

# Remember it on the volume so a wiped chain and the next deploy reuse this id.
if [ ! -f "$KEY_DIR/program.json" ]; then
  cp "$PROGRAM_KEYPAIR" "$KEY_DIR/program.json"
fi

DECLARED_ID="$(grep -oE 'declare_id!\("[1-9A-HJ-NP-Za-km-z]+"\)' \
  programs/twisted-mystery-box/src/lib.rs | head -1 | sed -E 's/.*"(.*)".*/\1/')"
KEYPAIR_ID="$(solana-keygen pubkey "$PROGRAM_KEYPAIR")"
if [ "$DECLARED_ID" != "$KEYPAIR_ID" ]; then
  echo "[deploy] the program was compiled for $DECLARED_ID but this keypair is $KEYPAIR_ID" >&2
  echo "[deploy] deploy the matching keypair, or rebuild the artifact for it:" >&2
  echo "[deploy]   bash anchor/scripts/build-artifacts.sh" >&2
  exit 1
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
