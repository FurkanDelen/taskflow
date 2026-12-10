
FROM node:24-bookworm-slim

WORKDIR /app

# SQLite için derleme araçlarını kur
RUN apt-get update && apt-get install -y \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

# Paket dosyalarını kopyala
COPY package*.json ./

# Üretim paketlerini yükle
RUN npm ci --omit=dev

# Uygulamayı kopyala
COPY app.js ./

EXPOSE 3000

CMD ["node", "app.js"]
