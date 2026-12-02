# ระบบร้าน STY — image สำหรับ Dokploy (หรือ Docker ทั่วไป)
#
#   docker build -t sty-dashboard .
#   docker run -p 3010:3010 --env-file .env.production sty-dashboard
#
# ตัวแปรที่ต้องตั้งตอนรัน: ดู docs/DEPLOY-DOKPLOY.md
# ไม่รัน prisma db push อัตโนมัติตอนบูต — การเปลี่ยนโครงฐานข้อมูลต้องตั้งใจทำเอง (ดูคู่มือ)

FROM node:22-bookworm-slim AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# npm รุ่นเดียวกับที่สร้าง package-lock.json (npm 10 ที่มากับ node 22 อ่าน lock ของ npm 11 ไม่ตรง)
RUN npm install -g npm@11.6.2
WORKDIR /app

# ---- build ------------------------------------------------------------------
FROM base AS build
# lib/db.js อ่าน DATABASE_URL ตอน import — ใส่ค่าหลอกให้ขั้น build ผ่าน (ไม่มีการต่อฐานข้อมูลจริงตอน build)
ENV DATABASE_URL="postgresql://build:build@localhost:5432/build?sslmode=disable" \
    NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
# postinstall = prisma generate
RUN npm ci
COPY . .
RUN npx next build && rm -rf .next/cache

# ---- run --------------------------------------------------------------------
FROM base AS run
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3010 \
    HOSTNAME=0.0.0.0
COPY --from=build /app /app
EXPOSE 3010
# ใช้ next โดยตรง (ไม่ผ่าน npm) ให้สัญญาณหยุดจาก Docker ถึงตัวเซิร์ฟเวอร์
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3010", "-H", "0.0.0.0"]
