FROM node:24-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl unzip tini git libatomic1 \
  && rm -rf /var/lib/apt/lists/*

# Pin opencode-ai: rebuild selalu pasang versi ini persis (tak auto-update),
# supaya perilaku stabil & login tak mendadak wajib lagi. Naikkan angka di sini
# secara sadar saat ingin update, lalu rebuild.
ARG OPENCODE_AI_VERSION=1.19.6
RUN npm install -g bun@1.4.2 opencode-ai@${OPENCODE_AI_VERSION}

# F0 spike (opsi B): Playwright + Chromium headless untuk tool browser nyata.
# Pin versi; `playwright install --with-deps chromium` menarik Chromium + lib OS.
# PLAYWRIGHT_BROWSERS_PATH = lokasi tetap (bukan $HOME/.cache) agar user openbot
# menemukan browser yang di-install sebagai root. PLAYWRIGHT_GLOBAL utk createRequire.
ARG PLAYWRIGHT_VERSION=1.49.1
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright
RUN npm install -g playwright@${PLAYWRIGHT_VERSION} \
  && playwright install --with-deps chromium \
  && chmod -R a+rX /opt/ms-playwright
ENV PLAYWRIGHT_GLOBAL=/usr/local/lib/node_modules

WORKDIR /app

COPY package.json bun.lock ./
COPY packages ./packages
RUN bun install --frozen-lockfile

COPY tsconfig.json tsconfig.base.json tsconfig.node.json ./
# provider-runtime-manager mengimpor lock runtime dari root repo (Slice B) — tanpa
# salinan ini container crash-loop "Cannot find module ...native-runtime.lock.json".
COPY native-runtime.lock.json ./
COPY src ./src
COPY scripts ./scripts
COPY resources ./resources

RUN useradd --uid 1001 --user-group --home-dir /data --create-home --shell /bin/bash openbot \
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