# syntax=docker/dockerfile:1.7
FROM node:24-bookworm

ENV PNPM_HOME=/pnpm
ENV PNPM_STORE_PATH=/pnpm/store
ENV PATH=/pnpm:/app/node_modules/.bin:$PATH
ENV NODE_ENV=production
ENV VITE_OPENCODE_BASE_PATH=/opencode

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches

RUN npm install --global pnpm@10.11.0 \
  && pnpm config set store-dir "$PNPM_STORE_PATH"

RUN --mount=type=cache,id=vela-pnpm-store,target=/pnpm/store \
  pnpm fetch --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
COPY scripts ./scripts

RUN --mount=type=cache,id=vela-pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile --offline \
  && pnpm run build

COPY conduit-realworld-example-app /app/repos/conduit-realworld-example-app
COPY deploy/cloud/start-vela-cloud.sh /usr/local/bin/start-vela-cloud
COPY deploy/cloud/vela-cloud-proxy.mjs /usr/local/bin/vela-cloud-proxy.mjs

RUN chmod +x /usr/local/bin/start-vela-cloud

EXPOSE 8080

CMD ["/usr/local/bin/start-vela-cloud"]
