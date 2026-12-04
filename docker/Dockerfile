FROM node:24-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl unzip tini \
  && rm -rf /var/lib/apt/lists/*

RUN npm install -g bun@1.4.2 opencode-ai

WORKDIR /app

COPY package.json bun.lock ./
COPY packages ./packages
RUN bun install --frozen-lockfile

COPY tsconfig.json tsconfig.base.json tsconfig.node.json ./
COPY src ./src
COPY scripts ./scripts
COPY resources ./resources

RUN useradd --uid 1000 --user-group --home-dir /data --create-home --shell /bin/bash openbot \
  && install -d -o openbot -g openbot -m 0700 /run/openbot \
  && mkdir -p /data \
  && chown -R openbot:openbot /data /app

ENV LANG=C.UTF-8 \
    HADAM_DATA_DIR=/data \
    XDG_RUNTIME_DIR=/run/openbot \
    HADAM_VERSION=0.0.0 \
    OPENBOT_OPENCODE_PATH=/usr/local/bin/opencode \
    PATH=/data/.local/bin:/usr/local/bin:/usr/bin:/bin

USER openbot
WORKDIR /data
VOLUME /data
STOPSIGNAL SIGTERM
ENTRYPOINT ["tini", "--", "bun", "/app/src/headless/server-main.ts"]