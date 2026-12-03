FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production

COPY package.json ./
COPY scripts/ ./scripts/
RUN npm install --omit=dev --no-audit --no-fund

COPY src/ ./src/
CMD ["node", "src/index.js"]
