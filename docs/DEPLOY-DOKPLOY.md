# เอาระบบร้าน STY ขึ้น Dokploy

ระบบ build จาก `Dockerfile` ใน repo นี้ และรันที่พอร์ต **3010** ใช้ PostgreSQL ที่สร้างใน Dokploy เมื่อเปิด auto-deploy ไว้ ทุกครั้งที่ push เข้า `main` Dokploy จะ build และ deploy ใหม่ให้เอง

## 1. สร้างฐานข้อมูล

1. Dokploy → **Projects** → สร้างโปรเจกต์ `sty`
2. ในโปรเจกต์ → **Create Service → Database → PostgreSQL** (เลือกเวอร์ชัน 18 ถ้ามี ไม่มีใช้ 16 ขึ้นไปได้)
   - Database name: `sty` · User: `sty` · ตั้งรหัสผ่านยาว ๆ
3. เปิดหน้าฐานข้อมูล → จด **Internal Connection URL** ไว้ (ใช้ในขั้นที่ 3)
4. ชั่วคราวสำหรับย้ายข้อมูลครั้งแรก: ตั้ง **External Port** เช่น `54320` → Save
   (ย้ายข้อมูลเสร็จแล้วให้ลบ External Port ออก)

## 2. สร้างแอป

1. ในโปรเจกต์ → **Create Service → Application** ชื่อ `sty-web`
2. **Provider: GitHub** → เชื่อม GitHub App ของ Dokploy กับ repo `Makaroneeclassic/sty-dashboard` → Branch `main`
3. **Build Type: Dockerfile** · Dockerfile path: `./Dockerfile`
4. **Domains** → Add Domain
   - Host: โดเมนที่จะใช้ เช่น `shop.<โดเมนของร้าน>` (ตั้ง DNS A record ชี้ไป IP เซิร์ฟเวอร์ Dokploy)
   - Container Port: `3010` · HTTPS: เปิด · Certificate: Let's Encrypt
5. **Advanced → Health Check** (ถ้ามีให้ตั้ง): path `/api/health`

## 3. ตัวแปร (Environment)

แท็บ **Environment** ของแอป ใส่ค่าต่อไปนี้ **ห้ามใช้ค่าเดียวกับเครื่อง dev** ให้สุ่มใหม่ด้วย `openssl rand -hex 32`

```env
NODE_ENV=production
APP_NAME=STY Smart Tech Pump
APP_URL=https://shop.<โดเมนของร้าน>
# Internal Connection URL จากขั้นที่ 1 + ต่อท้าย ?sslmode=disable (ต่อกันภายในเครือข่าย Dokploy ไม่มี TLS)
DATABASE_URL=postgresql://sty:<รหัสผ่าน>@<host ภายใน>:5432/sty?sslmode=disable
JWT_SECRET=<สุ่มใหม่>
REFRESH_SECRET=<สุ่มใหม่>
ENCRYPTION_KEY=<สุ่มใหม่ — ห้ามเปลี่ยนหลังใช้งานจริง ข้อมูลที่เข้ารหัสไว้จะอ่านไม่ได้>
ACCESS_TOKEN_TTL=15m
REFRESH_TOKEN_TTL_DAYS=30
INVITATION_TTL_HOURS=72
```

ใส่หรือไม่ใส่ก็ได้:
- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_BASE_URL` ใช้กับการอัปโหลดรูป (โลโก้ ลายเซ็น รูปสินค้า สลิป) ถ้าไม่ใส่ อัปโหลดไม่ได้ แต่ส่วนอื่นใช้งานได้ปกติ
- `NEXT_PUBLIC_TURNSTILE_SITE_KEY` และ `TURNSTILE_SECRET_KEY` เปิด captcha หน้าล็อกอิน
- `LINE_CHANNEL_ACCESS_TOKEN` และ `LINE_CHANNEL_SECRET` ใช้แจ้งเตือนผ่าน LINE
- `AI_ROUTER_BASE_URL` และ `AI_ROUTER_API_KEY` ใช้ต่อ 9router (gateway AI แบบ OpenAI-compatible) ระบบใช้ค่าจาก .env ก็ต่อเมื่อยังไม่ได้กรอกค่านั้นไว้ในหน้าตั้งค่า แต่ถึงจะใส่แล้ว ก็ยังต้องไปที่ **ตั้งค่า → การ์ด 9router** กด **เปิดใช้ 9router** และเลือกโมเดลอย่างน้อย 1 ตัว ไม่อย่างนั้นหน้าแชตจะไม่เห็นโมเดลของ 9router

จากนั้นกด **Deploy** แล้วรอ build ประมาณ 3–5 นาที

## 4. สร้างตารางและย้ายข้อมูล (ครั้งแรก)

ทำจากเครื่องที่มีโค้ดและ Docker (ต้องใช้ Docker เปิดไฟล์ ProMaxx) โดยต่อฐานผ่าน External Port

1. สร้างไฟล์ `.env.cloud.local` ในโฟลเดอร์โปรเจกต์ (ไฟล์นี้ไม่ขึ้น git)
   ```env
   DATABASE_URL=postgresql://sty:<รหัสผ่าน>@<IP เซิร์ฟเวอร์>:54320/sty?sslmode=disable
   STY_OWNER_PASSWORD=<รหัสผ่านเจ้าของระบบที่จะใช้ล็อกอินครั้งแรก>
   ```
2. รันตามลำดับ (ค่าใน `.env.cloud.local` ทับ `.env` ของเครื่อง dev)
   ```bash
   set -a; source .env.cloud.local; set +a
   npx prisma db push                                   # สร้างตาราง
   npm run db:seed:sty                                  # บริษัท STY + บัญชี admin
   npm run import:promaxx -- /path/to/ProMaxx.bak       # สินค้า ลูกค้า ผู้จำหน่าย
   npm run import:promaxx-history -- /path/to/ProMaxx.bak
   npm run check:promaxx -- /path/to/ProMaxx.bak        # ต้องขึ้น ✓ ตรงทุกรายการ
   ```
3. เปิดเว็บแล้วล็อกอิน `admin` ด้วย `STY_OWNER_PASSWORD`
4. **ลบ External Port ของฐานข้อมูลออก** แล้วลบไฟล์ `.env.cloud.local`

วันเริ่มใช้จริง (31 ธ.ค.) ให้รันข้อ 2 ซ้ำกับไฟล์ .bak สุดท้าย โดยเติม `--force` ท้ายคำสั่ง import ทั้งสองคำสั่ง (ข้อมูลทดลองจะถูกทับ)

## 5. หลังจากนี้

- **Auto deploy:** แอป → แท็บ Deployments → เปิด Auto Deploy ทุกครั้งที่ push เข้า `main` Dokploy จะ deploy ใหม่ให้
- **ถ้าโค้ดเพิ่มคอลัมน์หรือตารางใหม่:** ต้องรัน `npx prisma db push` กับฐานจริง**ก่อน**ให้โค้ดใหม่ deploy ถ้าคำสั่งขึ้นเตือนเรื่องข้อมูลหาย ให้หยุดแล้วตรวจก่อน
- **สำรองข้อมูล:** หน้าฐานข้อมูล → Backups → ตั้งปลายทาง S3 หรือ R2 และให้สำรองทุกวัน
- **ดู log:** แอป → Logs · ตรวจสถานะ: `https://<โดเมน>/api/health` ต้องได้ `{"ok":true,"db":"up"}`
