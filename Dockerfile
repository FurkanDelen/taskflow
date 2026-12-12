
# ============================================================
# 1. aşama (deps): better-sqlite3'ü derlemek için gereken
#    araçları kur ve üretim paketlerini yükle.
#    Bu araçlar son imaja GİRMEZ, imaj küçük kalır.
# ============================================================
FROM node:24-bookworm-slim AS deps

WORKDIR /app

# SQLite için derleme araçlarını kur
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

# Paket dosyalarını kopyala
COPY package*.json ./

# Üretim paketlerini yükle (test araçları hariç)
RUN npm ci --omit=dev && npm cache clean --force

# ============================================================
# 2. aşama (çalışma imajı): sadece uygulama ve hazır paketler
# ============================================================
FROM node:24-bookworm-slim

ENV NODE_ENV=production
# Veritabanı varsayılan olarak data klasöründe tutulur
ENV DB_PATH=/app/data/taskflow.db

WORKDIR /app

# Derlenmiş paketleri 1. aşamadan al
COPY --from=deps --chown=node:node /app/node_modules ./node_modules

# Uygulamayı kopyala
COPY --chown=node:node package.json app.js logger.js ./

# Veritabanı klasörünü oluştur ve "node" kullanıcısına ver
RUN mkdir -p /app/data && chown node:node /app/data

# Güvenlik: uygulamayı root yerine yetkisiz "node" kullanıcısıyla çalıştır
USER node

EXPOSE 3000

# Docker, uygulamanın sağlıklı olup olmadığını /health ile kontrol etsin
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://localhost:3000/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "app.js"]
