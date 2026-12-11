#!/usr/bin/env bash
# Compiles the program once and records what the deploy path ships.
#
#   bash anchor/scripts/build-artifacts.sh                 # sources changed
#   bash anchor/scripts/build-artifacts.sh --new-keypair   # fresh clone
#
# Commit anchor/artifacts/ afterwards: Coolify (and anything else that builds
# the deploy-only target) then deploys in seconds instead of compiling Rust on
# every push. The toolchain remains available as the default target for laptop
# work.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

PROGRAM_NAME="twisted_mystery_box"
KEYPAIR="anchor/keys/tmb-keypair.json"
LIB_RS="anchor/programs/twisted-mystery-box/src/lib.rs"
IMAGE="tmb-anchor-builder"
BASE_IMAGE="solanafoundation/anchor:v1.0.2"

say() { printf '[build] %s\n' "$*"; }

if [ "${1:-}" = "--new-keypair" ]; then
  tmp="tmb-keygen-$$"
  say "minting a program keypair"
  docker create --name "$tmp" "$BASE_IMAGE" \
    solana-keygen new --no-bip39-passphrase --silent --outfile /tmp/program.json >/dev/null
  docker start -a "$tmp" >/dev/null
  mkdir -p anchor/keys
  docker cp "$tmp:/tmp/program.json" "$KEYPAIR" >/dev/null
  docker rm -f "$tmp" >/dev/null

  id="$(docker run --rm --entrypoint solana-keygen \
    -v "$ROOT/$KEYPAIR:/program.json:ro" "$BASE_IMAGE" pubkey /program.json)"
  sed -i -E "s/declare_id!\(\"[1-9A-HJ-NP-Za-km-z]+\"\)/declare_id!(\"$id\")/" "$LIB_RS"
  sed -i -E "s/^twisted_mystery_box = \"[1-9A-HJ-NP-Za-km-z]+\"/twisted_mystery_box = \"$id\"/" \
    anchor/Anchor.toml
  printf '%s\n' "$id" >anchor/keys/program-id.txt
  say "new program id $id (commit declare_id!, Anchor.toml and program-id.txt)"
fi

if [ ! -f "$KEYPAIR" ]; then
  say "no program keypair at $KEYPAIR"
  say "re-run with --new-keypair to mint one, or restore your existing keypair"
  exit 1
fi

say "building the program (Rust, a few minutes)"
docker build -f anchor/Dockerfile --target builder -t "$IMAGE" .

say "extracting the artifact"
mkdir -p anchor/artifacts
container="$(docker create "$IMAGE")"
docker cp "$container:/work/target/deploy/$PROGRAM_NAME.so" "anchor/artifacts/$PROGRAM_NAME.so"
docker cp "$container:/work/target/idl/$PROGRAM_NAME.json" "anchor/artifacts/$PROGRAM_NAME.json"
docker rm "$container" >/dev/null

id="$(docker run --rm --entrypoint solana-keygen "$IMAGE" \
  pubkey "target/deploy/$PROGRAM_NAME-keypair.json")"
hash="$(docker run --rm --entrypoint bash "$IMAGE" scripts/program-hash.sh)"
built="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

cat >anchor/artifacts/manifest.json <<JSON
{
  "programId": "$id",
  "sourceHash": "$hash",
  "builtAt": "$built"
}
JSON

say "wrote anchor/artifacts ($PROGRAM_NAME.so $(( $(stat -c%s "anchor/artifacts/$PROGRAM_NAME.so") / 1024 )) KiB, id $id)"
say "commit anchor/artifacts/ — the deploy target ships exactly this file"
