# Oficina en Docker: el backend sirve la interfaz web y corre Claude Code. Cada contenedor es una oficina de una persona:
# su sesión de Claude, sus oficinas y su base viven en el volumen /datos (HOME). Ver docker-compose.yml.
FROM node:22-bookworm-slim

# ffmpeg: lo usa la lectura de Instagram; ca-certificates: HTTPS hacia Anthropic
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g @anthropic-ai/claude-code

WORKDIR /app
COPY backend/package.json backend/package-lock.json backend/
RUN cd backend && npm ci
COPY backend backend
COPY oficina oficina
RUN cd backend && npx tsc

# /datos es el HOME de la persona: ~/.claude (sesión de Claude), ~/Oficinas, datos de la app. /modelos: modelo de voz.
RUN mkdir -p /datos /modelos && chown node:node /datos /modelos
USER node
ENV HOME=/datos/home \
    HQ_BIND=0.0.0.0 \
    PORT=8765 \
    HQ_WA_MODELOS=/modelos \
    NODE_ENV=production
VOLUME ["/datos"]
EXPOSE 8765
CMD ["node", "backend/dist/src/dev.js"]
