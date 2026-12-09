#!/usr/bin/env bash
# Demo clock — one cron tick per invocation.
#
#   tick 1..30    advance the chain by a day
#   tick 31       wipe Surfpool and redeploy, so the demo starts over
#
# Driven by a `* * * * *` cron (see README, "Demo clock"). State lives in
# .demo-clock/ next to the repo so the count survives between ticks.
#
# The target stack is named in deploy/demo-clock.env (gitignored), e.g. for a
# hosted demo:
#
#   COMPOSE_ARGS="-p tmb-demo -f docker-compose.yml -f docker-compose.demo.yml"
#   DEMO_HOST=demo.example.com
#   TICKS=30
#   RESEED=1
#
# Without that file this script exits immediately: an unattended cron must not
# wipe a stack nobody pointed it at.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ENV_FILE="${DEMO_CLOCK_ENV:-deploy/demo-clock.env}"
[ -f "$ENV_FILE" ] || exit 0
# shellcheck disable=SC1090
set -a; . "$ENV_FILE"; set +a

COMPOSE_ARGS="${COMPOSE_ARGS:-}"
TICKS="${TICKS:-30}"
SECONDS_PER_TICK="${SECONDS_PER_TICK:-86400}"
RESEED="${RESEED:-1}"
STATE_DIR="$ROOT/.demo-clock"
mkdir -p "$STATE_DIR"

say() { printf 'demo clock: %s\n' "$*"; }

# A reset takes longer than the cron interval; never overlap ticks.
exec 9>"$STATE_DIR/lock"
if ! flock -n 9; then
  exit 0
fi

compose() { docker compose $COMPOSE_ARGS "$@"; }

advance() {
  local seconds="$1"
  if out=$(compose exec -T server bun run scripts/demo-clock.ts advance "$seconds" 2>&1); then
    rm -f "$STATE_DIR/last-error"
    return 0
  fi
  # Report a broken clock once, not once a minute.
  if [ "$(cat "$STATE_DIR/last-error" 2>/dev/null)" != "$out" ]; then
    printf '%s\n' "$out" >"$STATE_DIR/last-error"
    say "advance failed — ${out##*$'\n'}"
  fi
  return 1
}

reset_chain() {
  say "wiping the chain and redeploying"
  compose exec -T server bun run scripts/demo-clock.ts reset 2>&1 | tail -2 || true

  compose up -d --force-recreate anchor-deployer >/dev/null 2>&1 || {
    say "redeploy could not start"
    return 1
  }

  # anchor-deployer is a one-shot service: wait for it to exit before touching
  # the API, otherwise it boots against a half-initialised chain.
  local container status
  container=$(compose ps -q anchor-deployer 2>/dev/null)
  for _ in $(seq 1 90); do
    status=$(docker inspect -f '{{.State.Status}}' "$container" 2>/dev/null || echo missing)
    [ "$status" = "exited" ] && break
    sleep 2
  done
  local code
  code=$(docker inspect -f '{{.State.ExitCode}}' "$container" 2>/dev/null || echo 1)
  if [ "$code" != "0" ]; then
    say "redeploy failed (exit $code) — check 'docker compose logs anchor-deployer'"
    return 1
  fi

  # The API caches boxes, names and prices; a restart is the cheapest reset.
  compose restart server >/dev/null 2>&1
  sleep 4

  if [ "$RESEED" = "1" ]; then
    # SMOKE_TIME_TRAVEL=0: seed data without pushing the chain clock forward,
    # so the cycle really does restart at "now".
    if compose exec -T -e SMOKE_TIME_TRAVEL=0 server bun run scripts/smoke.ts >"$STATE_DIR/last-reseed" 2>&1; then
      say "reseeded ($(grep -c PASS "$STATE_DIR/last-reseed") checks passed)"
    else
      say "reseed failed — see .demo-clock/last-reseed"
    fi
  fi
  return 0
}

ticks=$(cat "$STATE_DIR/ticks" 2>/dev/null || echo 0)
case "$ticks" in ''|*[!0-9]*) ticks=0 ;; esac

if [ "$ticks" -ge "$TICKS" ]; then
  if reset_chain; then
    echo 0 >"$STATE_DIR/ticks"
  else
    # Stay at the threshold so the next tick retries the reset.
    echo "$ticks" >"$STATE_DIR/ticks"
  fi
  exit 0
fi

if advance "$SECONDS_PER_TICK"; then
  ticks=$((ticks + 1))
  echo "$ticks" >"$STATE_DIR/ticks"
  # Only speak every few ticks, so a watchful demo does not spam the chat.
  case "$ticks" in
    1|"$TICKS") say "day $ticks of $TICKS" ;;
  esac
fi
