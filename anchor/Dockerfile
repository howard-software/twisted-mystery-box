# Anchor toolchain image, three targets:
#
#   builder   compiles the program — the only stage that needs Rust, and the only
#             one a change to the program invalidates. It is how
#             `anchor/artifacts/` gets produced.
#   prebuilt  the deploy path for a PaaS: copies the committed artifact, proves
#             it was built from this checkout, and deploys. Seconds, no Rust.
#   deployer  builder + entrypoint (the default): laptop iteration.
FROM solanafoundation/anchor:v1.0.2 AS builder

WORKDIR /work

ENV PATH="/root/.local/share/solana/install/active_release/bin:/root/.cargo/bin:${PATH}" \
    RUST_LOG=warn

# Sources first (this layer is small), then dependency metadata.
COPY anchor/Anchor.toml anchor/Cargo.toml anchor/Cargo.lock ./
COPY anchor/programs ./programs
COPY anchor/keys ./keys
COPY anchor/scripts ./scripts

# The program ID is pinned by a keypair and the .so is compiled against it:
# declare_id!, Anchor.toml and the keypair must agree. That keypair is a real
# ed25519 secret and stays out of git, so a fresh clone has none — mint one with
# `bash anchor/scripts/build-artifacts.sh --new-keypair`, which rewrites the two
# declarations to match. A mismatch is a hard error here, not a silent rewrite:
# a rewritten declare_id! would no longer match the committed artifact.
RUN set -eu; \
    KEYPAIR=keys/tmb-keypair.json; \
    if [ ! -f "$KEYPAIR" ]; then \
      echo "no program keypair at anchor/keys/tmb-keypair.json" >&2; \
      echo "run: bash anchor/scripts/build-artifacts.sh --new-keypair" >&2; \
      exit 1; \
    fi; \
    mkdir -p target/deploy; \
    cp "$KEYPAIR" target/deploy/twisted_mystery_box-keypair.json; \
    ID="$(solana-keygen pubkey "$KEYPAIR")"; \
    DECLARED="$(grep -oE 'declare_id!\("[1-9A-HJ-NP-Za-km-z]+"\)' \
      programs/twisted-mystery-box/src/lib.rs | head -1 | sed -E 's/.*"(.*)".*/\1/')"; \
    if [ "$ID" != "$DECLARED" ]; then \
      echo "anchor/keys/tmb-keypair.json is $ID but declare_id! is $DECLARED" >&2; \
      echo "build the artifact for this keypair, or mint a matching one with:" >&2; \
      echo "  bash anchor/scripts/build-artifacts.sh --new-keypair" >&2; \
      exit 1; \
    fi; \
    echo "program id $ID"

COPY anchor/package.json ./
RUN npm install --omit=dev --no-audit --no-fund

RUN anchor build

# ---------------------------------------------------------------------------
# Deploy-only image. Same toolchain (it ships the solana CLI `anchor deploy`
# needs) but no compiler step: the artifact comes from git.
# ---------------------------------------------------------------------------
FROM solanafoundation/anchor:v1.0.2 AS prebuilt

WORKDIR /work

ENV PATH="/root/.local/share/solana/install/active_release/bin:/root/.cargo/bin:${PATH}" \
    RUST_LOG=warn

COPY anchor/Anchor.toml anchor/Cargo.toml anchor/Cargo.lock ./
COPY anchor/programs ./programs
COPY anchor/artifacts ./artifacts
COPY anchor/scripts ./scripts
COPY anchor/package.json ./

RUN npm install --omit=dev --no-audit --no-fund

# Fails the build when anchor/artifacts is older than the sources it would ship.
RUN bash scripts/check-artifacts.sh

ENTRYPOINT ["bash", "scripts/deploy-and-init.sh"]

FROM builder AS deployer

ENTRYPOINT ["bash", "scripts/deploy-and-init.sh"]
