# Bun API. The build context is the repo root so the `shared/` workspace is
# available (server imports the instruction encoders from it).
FROM oven/bun:1

WORKDIR /app

# Workspace manifests first so dependency installation is cached independently
# of source edits.
COPY package.json package-lock.json* ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY client/package.json ./client/
RUN bun install

COPY shared ./shared
COPY server ./server

WORKDIR /app/server

EXPOSE 3001
CMD ["bun", "run", "src/index.ts"]
