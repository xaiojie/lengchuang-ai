FROM node:24-bookworm-slim
WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=docker:26-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --chown=node:node bootstrap.js ./
COPY --chown=node:node dist/ ./dist/
COPY --chown=node:node public/ ./public/
ENV NODE_ENV=production LC_ADMIN_CONTAINER=1 LC_ADMIN_DATA_DIR=/tmp/lc-admin MIDWAY_LOGGER_WRITEABLE_DIR=/tmp PORT=18981
USER node
CMD ["node", "bootstrap.js"]
