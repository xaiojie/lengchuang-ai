FROM node:22-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    curl \
    python3 \
    make \
    g++ \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/sandbox-template
COPY template/package.json ./package.json
RUN npm install --no-audit --no-fund

COPY template/ ./
COPY entrypoint.sh /usr/local/bin/sandbox-entrypoint.sh
RUN chmod +x /usr/local/bin/sandbox-entrypoint.sh

ENV NODE_ENV=development
ENV VITE_PORT=5173
ENV API_PORT=3001
ENV HOST=0.0.0.0

WORKDIR /workspace
EXPOSE 5173 3001

ENTRYPOINT ["/usr/local/bin/sandbox-entrypoint.sh"]
