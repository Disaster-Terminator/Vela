FROM node:24-bookworm

ENV PNPM_HOME=/pnpm
ENV PATH=/pnpm:/app/node_modules/.bin:$PATH
ENV NODE_ENV=production

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY tsconfig.base.json ./
COPY patches ./patches
COPY packages ./packages
COPY apps ./apps
COPY scripts ./scripts

RUN corepack enable \
  && corepack prepare pnpm@10.11.0 --activate \
  && pnpm install --frozen-lockfile \
  && pnpm run build

COPY conduit-realworld-example-app /app/repos/conduit-realworld-example-app
COPY deploy/cloud/start-vela-cloud.sh /usr/local/bin/start-vela-cloud
COPY deploy/cloud/vela-cloud-proxy.mjs /usr/local/bin/vela-cloud-proxy.mjs

RUN chmod +x /usr/local/bin/start-vela-cloud

EXPOSE 8080

CMD ["/usr/local/bin/start-vela-cloud"]
