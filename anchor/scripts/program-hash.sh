#!/usr/bin/env bash
# Fingerprint of everything that changes the compiled program.
#
# The same command runs in both Dockerfile stages — the one that compiles and
# the one that only deploys a committed artifact — so a stale artifact fails the
# image build instead of shipping old bytecode. Paths are relative to /work in
# both, which is what makes the digest comparable.
set -euo pipefail
cd "$(dirname "$0")/.."

{
  find programs -type f -name '*.rs' -print0 | sort -z | xargs -0 sha256sum
  sha256sum Cargo.toml Cargo.lock
} | sha256sum | cut -d' ' -f1
