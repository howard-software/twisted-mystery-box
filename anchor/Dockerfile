# Anchor toolchain image: builds the program at image-build time, then
# `deploy-and-init.sh` deploys it to the Surfpool service and initialises config.
FROM solanafoundation/anchor:v1.0.2

WORKDIR /work

ENV PATH="/root/.local/share/solana/install/active_release/bin:/root/.cargo/bin:${PATH}" \
    RUST_LOG=warn

# Sources first (this layer is small), then dependency metadata.
COPY anchor/Anchor.toml anchor/Cargo.toml anchor/Cargo.lock ./
COPY anchor/programs ./programs

# The program ID is pinned by a local keypair: declare_id!, Anchor.toml and
# target/deploy/<program>-keypair.json must agree. That keypair is a real
# ed25519 secret and is gitignored, so a fresh clone has none - it generates one
# and rewrites declare_id!/Anchor.toml so the checkout builds and deploys under
# its own address. Drop your own anchor/keys/tmb-keypair.json in place to keep a
# published program ID.
COPY anchor/keys ./keys
RUN mkdir -p target/deploy \
    && if [ -f keys/tmb-keypair.json ]; then \
         cp keys/tmb-keypair.json target/deploy/twisted_mystery_box-keypair.json; \
       else \
         solana-keygen new --no-bip39-passphrase --silent \
           --outfile target/deploy/twisted_mystery_box-keypair.json; \
         ID="$(solana-keygen pubkey target/deploy/twisted_mystery_box-keypair.json)"; \
         sed -i "s/declare_id!(\"[1-9A-HJ-NP-Za-km-z]*\")/declare_id!(\"$ID\")/" \
           programs/twisted-mystery-box/src/lib.rs; \
         sed -i "s/^twisted_mystery_box = \".*\"/twisted_mystery_box = \"$ID\"/" Anchor.toml; \
         echo "generated a fresh local program id: $ID"; \
       fi

COPY anchor/package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY anchor/scripts ./scripts

RUN anchor build

ENTRYPOINT ["bash", "scripts/deploy-and-init.sh"]
