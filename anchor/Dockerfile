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
# ed25519 secret and stays out of git, so a build context created from a clone —
# which is what a PaaS builds — has none. A local checkout keeps it at
# anchor/keys/tmb-keypair.json and this stage checks it against declare_id!.
#
# Without it the build still has to succeed, because `target: deployer` is the
# compile-in-the-platform path: `anchor build` needs *a* keypair in
# target/deploy, not the right one (the program id is baked into the .so by
# declare_id!), and `scripts/deploy-and-init.sh` supplies the real one at
# runtime from /keys/program.json or PROGRAM_KEYPAIR_JSON and refuses to deploy
# unless it matches declare_id!. So mint a throwaway here and let the deploy
# step be the guard that matters.
RUN set -eu; \
    KEYPAIR=keys/tmb-keypair.json; \
    mkdir -p target/deploy; \
    if [ -f "$KEYPAIR" ]; then \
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
      echo "program id $ID"; \
    else \
      echo "no anchor/keys/tmb-keypair.json (gitignored) — building against declare_id! only"; \
      echo "the deploy step must supply the matching keypair (/keys/program.json or PROGRAM_KEYPAIR_JSON)"; \
      printf '%s\n' "--ignore-keys" > .anchor-build-flags; \
    fi

COPY anchor/package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# A checkout that has the keypair builds normally; a clone (what a PaaS builds)
# has none and passes --ignore-keys, so the id comes from declare_id! alone.
# `--ignore-keys` still leaves a *throwaway* keypair in target/deploy, which the
# deploy script would prefer over the real one it is handed — remove it, or the
# deploy refuses with "compiled for X but this keypair is Y".
RUN FLAGS="$(cat .anchor-build-flags 2>/dev/null || echo '')"; \
    echo "anchor build $FLAGS"; \
    anchor build $FLAGS; \
    if [ -n "$FLAGS" ]; then \
      rm -f target/deploy/twisted_mystery_box-keypair.json; \
      echo "removed the throwaway build keypair — the deploy step supplies the real one"; \
    fi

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
