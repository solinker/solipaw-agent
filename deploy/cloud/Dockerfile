# Docker packages target Linux dependencies. scripts/deploy/cloud.mjs adds the host-built
# package dist directories and Next.js output to the exported artifact.
# Both targets share one deps stage so nested and root node_modules match.
FROM node:24.18.0-bookworm-slim AS base
ENV NEXT_TELEMETRY_DISABLED=1 \
    ELECTRON_SKIP_BINARY_DOWNLOAD=1 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN npm install --global pnpm@11.1.1
# Optional Debian mirror host for networks where deb.debian.org is unreachable; apt still verifies signatures.
ARG DEBIAN_MIRROR
RUN if [ -n "$DEBIAN_MIRROR" ]; then sed -i "s#deb.debian.org#$DEBIAN_MIRROR#g" /etc/apt/sources.list.d/debian.sources; fi && \
    apt-get update && apt-get install --yes --no-install-recommends bzip2 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# Only manifests: source changes keep this stage, and the runtime image, cached.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY patches ./patches
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/browser-mirror/package.json ./packages/browser-mirror/
COPY packages/api/package.json ./packages/api/
COPY packages/ui/package.json ./packages/ui/
COPY apps/cloud/package.json ./apps/cloud/
RUN --mount=type=cache,target=/pnpm/store \
    pnpm install --filter @solipaw/cloud... --frozen-lockfile --ignore-scripts --store-dir /pnpm/store && \
    pnpm rebuild esbuild sharp @swc/core unrs-resolver

FROM deps AS sources
COPY packages/contracts ./packages/contracts
COPY packages/browser-mirror ./packages/browser-mirror
COPY packages/api ./packages/api
COPY packages/ui ./packages/ui
COPY apps/cloud ./apps/cloud

FROM scratch AS artifact
COPY --from=sources /app/apps/cloud /apps/cloud
COPY --from=sources /app/packages /packages

FROM node:24.18.0-bookworm-slim AS runtime
ARG DEPENDENCY_KEY
LABEL solinker.dependencies=$DEPENDENCY_KEY
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
# tsx stays installed for the migration runner (scripts/migrate.ts, run by deploy.sh) and ops commands that run
# against the mounted sources.
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=deps --chown=node:node /app/package.json /app/tsconfig.base.json ./
# Mount points for the release artifact (compose.yaml).
RUN mkdir -p apps packages
USER node
WORKDIR /app/apps/cloud
EXPOSE 3000
CMD ["node", "../../node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
