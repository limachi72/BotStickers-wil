FROM node:22-bookworm

ENV DEBIAN_FRONTEND=noninteractive

RUN set -eux; \
    for i in 1 2 3; do \
      apt-get update && apt-get install -y --no-install-recommends \
        ffmpeg \
        webp \
        git \
        ca-certificates \
      && break || sleep 5; \
    done; \
    apt-get clean && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev || npm install

COPY . .

CMD ["node", "index.js"]
