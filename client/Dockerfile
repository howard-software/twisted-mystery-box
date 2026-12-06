# Vite dev server. Build context is the repo root so `shared/` can be resolved
# through the `@shared` alias configured in vite.config.ts.
FROM oven/bun:1

WORKDIR /app

COPY package.json package-lock.json* ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY client/package.json ./client/
RUN bun install

COPY shared ./shared
COPY client ./client

WORKDIR /app/client

EXPOSE 5173
CMD ["bun", "run", "dev"]
