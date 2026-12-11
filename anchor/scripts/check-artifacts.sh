#!/usr/bin/env bash
# Deploy-path guard: place the committed artifact where `anchor deploy` looks
# for it, after proving it was built from these sources and for this address.
#
# Runs inside the image at build time, so a stale artifact fails the Coolify
# build with the fix in the message rather than deploying bytecode that does not
# match the checkout.
set -euo pipefail
cd "$(dirname "$0")/.."

MANIFEST="artifacts/manifest.json"
PROGRAM_NAME="twisted_mystery_box"

[ -f "$MANIFEST" ] || {
  echo "[artifacts] $MANIFEST is missing — run: bash anchor/scripts/build-artifacts.sh" >&2
  exit 1
}
for file in "artifacts/$PROGRAM_NAME.so" "artifacts/$PROGRAM_NAME.json"; do
  [ -f "$file" ] || {
    echo "[artifacts] $file is missing — run: bash anchor/scripts/build-artifacts.sh" >&2
    exit 1
  }
done

read -r WANT_HASH WANT_ID < <(node -e '
  const m = require("/work/artifacts/manifest.json");
  process.stdout.write(`${m.sourceHash} ${m.programId}\n`);
')

HAVE_HASH="$(bash scripts/program-hash.sh)"
DECLARED="$(grep -oE 'declare_id!\("[1-9A-HJ-NP-Za-km-z]+"\)' \
  "programs/twisted-mystery-box/src/lib.rs" | head -1 | sed -E 's/.*"(.*)".*/\1/')"

if [ "$HAVE_HASH" != "$WANT_HASH" ]; then
  echo "[artifacts] the committed program does not match these sources." >&2
  echo "[artifacts]   built from: $WANT_HASH" >&2
  echo "[artifacts]   checkout  : $HAVE_HASH" >&2
  echo "[artifacts] rebuild it once (needs the Anchor toolchain, a few minutes)," >&2
  echo "[artifacts] commit anchor/artifacts/, then redeploy:" >&2
  echo "[artifacts]   bash anchor/scripts/build-artifacts.sh" >&2
  exit 1
fi

if [ "$DECLARED" != "$WANT_ID" ]; then
  echo "[artifacts] artifacts/manifest.json says $WANT_ID but declare_id! says $DECLARED" >&2
  echo "[artifacts] rebuild: bash anchor/scripts/build-artifacts.sh" >&2
  exit 1
fi

mkdir -p target/deploy target/idl
cp "artifacts/$PROGRAM_NAME.so" "target/deploy/$PROGRAM_NAME.so"
cp "artifacts/$PROGRAM_NAME.json" "target/idl/$PROGRAM_NAME.json"
echo "[artifacts] $PROGRAM_NAME $WANT_ID · built from $WANT_HASH"
