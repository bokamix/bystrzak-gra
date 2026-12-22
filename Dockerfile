# Bystrzak — obraz na serwer (011). Opis: docs/HOSTING.md.
#   docker build -t bystrzak .
#   docker run --rm -p 3300:3300 -e PUBLIC_URL=https://gra.example.com/ bystrzak

# ───────── WILGA i głos (014) ─────────
# Lektor na żywo (imię zwycięzcy, przemowa) czyta WILGA (lion-ai/wilga, CC BY-NC 4.0 — tylko niekomercyjnie), głos `zosia`.
# Ta sama baza co obraz końcowy, bo venv zależy od ścieżki i wersji Pythona. Piper w obrazie nie jest potrzebny:
# próba syntezy na końcu budowania gwarantuje działającą WILGĘ, a bez niej TV i tak czyta głosem przeglądarki.
FROM node:22-bookworm-slim AS glos
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# Te same wersje co lokalnie przy nagraniu public/lektor/ (README, „Lektor”).
RUN python3 -m venv /opt/lektor/venv \
 && /opt/lektor/venv/bin/pip install --no-cache-dir wilga==0.3.0 onnxruntime==1.19.2 numpy==2.0.2 huggingface_hub==1.3.1
# Model przypięty do rewizji repozytorium lion-ai/wilga, którą nagrano public/lektor/. Niezgodna suma przerywa budowanie.
ARG REWIZJA=21dc156d4550354d88b2d47da02da6f18b86a87c
RUN mkdir -p /opt/lektor/wilga/pl && cd /opt/lektor/wilga/pl \
 && URL="https://huggingface.co/lion-ai/wilga/resolve/${REWIZJA}/pl" \
 && curl -fsSL --retry 3 -O "$URL/model.onnx" -O "$URL/config.json" \
 && echo "8302b4e8cef3c98b63e65d339495c73caf459a03b5291ba168db78106773f601  model.onnx" > /tmp/sumy \
 && echo "2e78ce2db60dd4142bf1df96b20d23e48c00b7e286afb5812f5c3ec0cac8d7c8  config.json" >> /tmp/sumy \
 && sha256sum -c /tmp/sumy && rm /tmp/sumy

# ───────── zależności Node (bez dev) ─────────
FROM node:22-bookworm-slim AS zaleznosci
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# ───────── obraz końcowy ─────────
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 ffmpeg \
 && rm -rf /var/lib/apt/lists/* \
 && ffmpeg -hide_banner -encoders | grep -q libmp3lame
ENV NODE_ENV=production \
    PORT=3300 \
    LEKTOR_WILGA_PY=/opt/lektor/venv/bin/python \
    LEKTOR_WILGA_MODEL=/opt/lektor/wilga/pl \
    HF_HUB_OFFLINE=1 \
    LEKTOR_FFMPEG=/usr/bin/ffmpeg \
    LOGI_DIR=/data/logi
# (013) Log gier (JSONL, plik na dzień): podłącz wolumen pod /data/logi, inaczej znika z kontenerem.
RUN mkdir -p /data/logi && chown node:node /data/logi
VOLUME /data/logi
COPY --from=glos /opt/lektor /opt/lektor
WORKDIR /app
COPY --from=zaleznosci /app/node_modules ./node_modules
COPY package.json server.js ./
COPY serwer ./serwer
COPY shared ./shared
COPY scripts/lektor.js scripts/lektor-wilga.py scripts/lektor-tts.py scripts/logi.js ./scripts/
COPY lektor ./lektor
COPY pytania ./pytania
COPY public ./public
USER node
# Próba syntezy na koniec budowania: obraz bez działającej WILGI ma się nie zbudować (Pipera tu nie ma, więc plik
# może dać tylko WILGA).
RUN node -e "const L = require('./scripts/lektor'); L.nagrajTeraz('Wygrywa Ola!', { limitMs: 120000 }).then((p) => { const fs = require('fs'); if (!p || fs.statSync(p).size < 1000 || !L.jestWilga()) { console.error('Lektor WILGA nie działa w obrazie'); process.exit(1); } fs.unlinkSync(p); L.zatrzymajNaZywo(); })"
EXPOSE 3300
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3300) + '/zdrowie').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.js"]
