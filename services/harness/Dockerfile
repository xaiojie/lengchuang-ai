FROM node:24-bookworm-slim
WORKDIR /opt/lingchuang
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY start.mjs profile.mjs project.mjs access.mjs models.json local-broker.mjs editor-proxy.mjs isolated-units.mjs unit-entry.mjs ./
RUN mkdir -p /workspace /state && chown node:node /workspace /state && chmod 700 /workspace /state
ENV NODE_ENV=production LC_WORKSPACE=/workspace DSH_HOME=/state LC_BIND_HOST=container LC_PORT=3080 DSH_TELEMETRY_MODE=DISABLED
LABEL io.lengchuang.isolation="unix-v1"
USER node
EXPOSE 3080
CMD ["node", "/opt/lingchuang/start.mjs"]
