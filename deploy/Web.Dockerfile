FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=127.0.0.1 PORT=18753
# Install the locked Linux packages, including native Next/image modules, when the build came from a Mac.
COPY package.json package-lock.json ./
# Keep runtime versions and integrity hashes from the root lock. Omit the development dependency graph.
RUN node -e 'const fs=require("node:fs");for (const file of ["package.json","package-lock.json"]) {const data=JSON.parse(fs.readFileSync(file));delete (data.packages?.[""] ?? data).devDependencies;fs.writeFileSync(file,JSON.stringify(data));}' \
    && npm ci --omit=dev --include=optional --no-audit --no-fund \
    && node -e 'require("sharp");require("mysql2/promise");require("next");require("parse5");require("esbuild").transformSync("1")' \
    && npm cache clean --force

FROM dependencies AS runtime
COPY --from=docker:26-cli /usr/local/bin/docker /usr/local/bin/docker
COPY app/ ./
LABEL io.lengchuang.threads="mysql-v1"
LABEL io.lengchuang.web-apps="v1"
USER node
CMD ["node", "server.js"]
