FROM node:24-bookworm-slim
WORKDIR /srv/lengchuang/services/harness
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY inference-failure.mjs web-build.mjs web-bundle.mjs job-activity.mjs thread-goal.mjs browser-check.mjs /srv/lengchuang/shared/
COPY lc-agent.mjs lc-llm.mjs lc-responses.mjs lc-tools.mjs lc-prompt.mjs start.mjs profile.mjs project.mjs source.mjs access.mjs activity.mjs check-app.mjs source-check.mjs models.json local-broker.mjs editor-proxy.mjs isolated-units.mjs unit-entry.mjs ./
# Retain the entry points used by deployed brokers and unit managers.
RUN ln -s /srv/lengchuang/services/harness /opt/lingchuang && mkdir -p /workspace /state && chown node:node /workspace /state && chmod 700 /workspace /state
ENV NODE_ENV=production LC_WORKSPACE=/workspace DSH_HOME=/state LC_BIND_HOST=container LC_PORT=3080 DSH_TELEMETRY_MODE=DISABLED
LABEL io.lengchuang.isolation="unix-v1" io.lengchuang.web-apps="v1"
USER node
EXPOSE 3080
CMD ["node", "/opt/lingchuang/start.mjs"]
