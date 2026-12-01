# ประวัติแชท AI บน Cloudflare D1

ประวัติการสนทนาของผู้ช่วย AI เก็บบน **Cloudflare D1** (SQLite แบบ managed)
โค้ดที่เกี่ยวข้องอยู่ที่ [`lib/d1.js`](../lib/d1.js) และ [`lib/ai/store.js`](../lib/ai/store.js)

## สถานะปัจจุบัน ✅

| | |
|---|---|
| ฐานข้อมูล | `office` |
| Database ID | `8a47a113-5a67-4b32-8d45-9af5d90ed4be` |
| ภูมิภาค | APAC |
| ตาราง | `ai_conversations`, `ai_messages` — สร้างแล้ว |
| ทดสอบล่าสุด | เชื่อมต่อสำเร็จ ~345 ms |

ตรวจสอบซ้ำได้ทุกเมื่อด้วย `npm run d1:check`

---

## ตั้งค่าจากหน้าเว็บ (แนะนำ)

ไปที่ **ตั้งค่าระบบ → ประวัติแชท AI** แล้วทำได้ครบในหน้าเดียว:

| ปุ่ม | ทำอะไร |
|---|---|
| **ทดสอบการเชื่อมต่อ** | ยิงคำสั่งจริงไปที่ D1 แล้วรายงานเวลาตอบสนอง |
| **สร้างตารางบน D1** | สร้าง `ai_conversations` / `ai_messages` — รันซ้ำได้ ไม่ทับของเดิม |
| **ย้ายประวัติเดิมขึ้น D1** | ย้ายบทสนทนาที่เคยเก็บใน PostgreSQL ขึ้น D1 (ข้ามรายการที่มีอยู่แล้ว) |

ค่าที่กรอกในหน้าเว็บถูกเก็บในตาราง `system_settings`
โดย **API Token ถูกเข้ารหัส AES-256-GCM ก่อนบันทึก** และไม่เคยถูกส่งกลับมาที่เบราว์เซอร์เป็นค่าเต็ม
หน้าจอเห็นแค่ `••••ed9e` เท่านั้น

ค่าที่กรอกในหน้าเว็บมีผลทันทีโดยไม่ต้องรีสตาร์ทเซิร์ฟเวอร์
และ**ถูกใช้ก่อนค่าใน `.env` เสมอ** — `.env` เหลือไว้สำหรับการ deploy อัตโนมัติ

---

## ตั้งค่าผ่าน `.env` (สำหรับ deploy อัตโนมัติ)

```ini
CLOUDFLARE_ACCOUNT_ID=94b8318de917eb51d4793bb3b3cf5226
CLOUDFLARE_API_TOKEN=cfut_…
D1_DATABASE_ID=8a47a113-5a67-4b32-8d45-9af5d90ed4be
```

API Token ต้องมีสิทธิ์ **Account → D1 → Edit** เท่านั้น — อย่าใช้ Global API Key

### สร้าง D1 ใหม่ (ถ้าต้องการอีกฐาน)

```bash
npm install -g wrangler
wrangler login
wrangler d1 create office-ai-chat     # จะพิมพ์ database_id ออกมา
```

---

## คำสั่งบรรทัดคำสั่ง

```powershell
npm run d1:check     # ตรวจการเชื่อมต่อ + รายการตาราง + จำนวนประวัติที่เก็บอยู่
npm run d1:init      # สร้างตาราง (idempotent)
```

## ตาราง

ไม่ต้องรัน migration เอง — `ensureChatSchema()` ใน [`lib/ai/store.js`](../lib/ai/store.js)
สร้างตารางให้ในการเรียกใช้ครั้งแรกของแต่ละ process (`CREATE TABLE IF NOT EXISTS`)

```sql
ai_conversations
  id TEXT PK · company_id · user_id · title · provider · model
  is_pinned · message_count · last_message_at · created_at · updated_at · deleted_at

ai_messages
  id TEXT PK · conversation_id · role · content
  provider · model · prompt_tokens · completion_tokens · latency_ms · error_message · created_at
```

---

## หมายเหตุด้านสถาปัตยกรรม

**ทำไมใช้ REST API ไม่ใช่ binding** — แอปนี้รันบน Node ไม่ใช่ Cloudflare Workers
จึงไม่มี D1 binding ให้ import ทุก statement ยิงผ่าน
`POST /accounts/{account}/d1/database/{database}/query` ด้วย API token
ผลคือทุกคำสั่งมีค่า round trip หนึ่งครั้ง — โค้ดจึงรวม insert ข้อความกับ update ตัวนับ
ของบทสนทนาไว้ในฟังก์ชันเดียว (`addMessage`) แทนที่จะเรียกแยก

**ที่เก็บสำรอง** — ถ้า D1 ยังไม่ได้ตั้งค่า ระบบจะเก็บประวัติลง PostgreSQL
ในตาราง `ai_conversations` / `ai_messages` ที่มีคอลัมน์เหมือนกันทุกช่อง
แชทจึงใช้งานได้ตั้งแต่วันแรก และการย้ายไป D1 เป็นการเปลี่ยนค่าตั้งค่า ไม่ใช่การแก้โค้ด
ปุ่ม "ย้ายประวัติเดิมขึ้น D1" ในหน้าตั้งค่ามีไว้สำหรับกรณีนี้โดยเฉพาะ

**ความปลอดภัยของข้อมูล** — ทุก query กรองด้วย `user_id` ในตัว WHERE เสมอ
พนักงานคนหนึ่งเปิดบทสนทนาของอีกคนไม่ได้แม้จะรู้ id
การลบเป็น soft delete (`deleted_at`) เพื่อให้ยังตรวจสอบย้อนหลังได้

**สิ่งที่ไม่ถูกบันทึกลง audit log** — ข้อความที่ผู้ใช้พิมพ์ไม่ถูกเขียนลง `audit_logs`
เพราะอาจมีข้อมูลส่วนบุคคล และตัวประวัติแชทเองก็เก็บอยู่แล้วภายใต้บัญชีเจ้าของ
audit log บันทึกเพียงว่ามีการใช้ AI เมื่อไร โมเดลอะไร ตอบยาวกี่ตัวอักษร (PDPA)

**บริบทที่ AI ได้รับ** — ก่อนตอบทุกครั้ง ระบบอ่านข้อมูลจริงจากฐานข้อมูลตามสิทธิ์ของผู้ถาม
(วันลาคงเหลือ วันหยุดที่จะถึง คิวอนุมัติ ผลงานวิดีโอ) แล้วใส่ลง system prompt
เงินเดือน เลขบัตรประชาชน และเลขบัญชีธนาคาร **ไม่ถูกใส่** แม้ผู้ถามจะเป็นระดับบริหาร
รายละเอียดดูที่ [`lib/ai/context.js`](../lib/ai/context.js)

---

## โมเดลที่ใช้ได้จริง

ตรวจด้วย `npm run ai:check` — ยิงคำถามจริงหนึ่งครั้งต่อโมเดล
เพราะการมีค่าใน `.env` ไม่ได้แปลว่า key ใช้ได้หรือมีสิทธิ์เรียกโมเดลนั้น

| ผู้ให้บริการ | โมเดล | สถานะล่าสุด |
|---|---|---|
| xAI | `grok-4` | ✅ ~2.0 วินาที |
| xAI | `grok-3-mini` | ✅ ~2.1 วินาที |
| Google | `gemini-flash-latest` | ✅ ~2.5 วินาที |
| Google | `gemini-pro-latest` | ✅ ~2.7 วินาที |
| Google | `gemini-3.7-flash` | ✅ ~1.6 วินาที |

> ชื่อรุ่นของ Gemini เปลี่ยนบ่อยและรุ่นเก่าถูกปิดไม่ให้ผู้ใช้ใหม่เรียก
> (`gemini-2.5-pro` ตอบ 404 "no longer available to new users")
> ระบบจึงใช้ alias `-latest` ที่ Google ชี้ไปยังรุ่นที่ใช้ได้เสมอเป็นตัวหลัก
