# Client image, three ways:
#
#   dev    the Vite dev server the README uses locally (last stage, default)
#   build  intermediate: a production `vite build` with the URLs baked in
#   static nginx + dist, for the hosted demo behind the Caddy edge
#
# Build context is the repo root so `shared/` can be resolved through the
# `@shared` alias configured in vite.config.ts.
FROM oven/bun:1 AS deps

WORKDIR /app

COPY package.json package-lock.json* ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY client/package.json ./client/
RUN bun install

COPY shared ./shared
COPY client ./client

FROM deps AS build

WORKDIR /app/client

# Empty API base = same origin (the edge proxies /api). A relative RPC path is
# resolved against the page in client/src/lib/solana.ts.
ARG VITE_API_URL=""
ARG VITE_RPC_URL="/rpc"
ENV VITE_API_URL=$VITE_API_URL \
    VITE_RPC_URL=$VITE_RPC_URL
RUN bun run build

FROM nginx:1.27-alpine AS static

COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/client/dist /usr/share/nginx/html

EXPOSE 80

FROM deps AS dev

WORKDIR /app/client

EXPOSE 5173
CMD ["bun", "run", "dev"]
