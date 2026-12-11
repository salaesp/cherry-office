# Oficina en Docker: el backend sirve la interfaz web y corre Claude Code. Cada contenedor es una oficina de una persona:
# su sesión de Claude, sus oficinas y su base viven en el volumen /datos (HOME). Ver docker-compose.yml.
FROM node:22-bookworm-slim

# ffmpeg: lo usa la lectura de Instagram; ca-certificates: HTTPS hacia Anthropic; git: clonar y trabajar en repos
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates git \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g @anthropic-ai/claude-code

WORKDIR /app
COPY backend/package.json backend/package-lock.json backend/
RUN cd backend && npm ci
COPY backend backend
COPY oficina oficina
# solo para saber la versión de las releases (/api/estado)
COPY desktop/package.json desktop/package.json
RUN cd backend && npx tsc

# /datos es el HOME de la persona: ~/.claude (sesión de Claude), ~/Oficinas, datos de la app (y el modelo de voz local, si no se usa HQ_VOZ_URL).
RUN mkdir -p /datos && chown node:node /datos
USER node
ENV HOME=/datos/home \
    HQ_DOCKER=1 \
    HQ_BIND=0.0.0.0 \
    PORT=8765 \
    NODE_ENV=production
VOLUME ["/datos"]
EXPOSE 8765
CMD ["node", "backend/dist/src/dev.js"]
