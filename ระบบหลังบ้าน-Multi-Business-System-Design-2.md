# เอกสารออกแบบระบบ (System Design Document)
## ระบบหลังบ้านจัดการธุรกิจหลายบริษัท + AI Assistant

**เวอร์ชัน:** 1.2  
**วันที่:** 18 สิงหาคม 2569  
**ขอบเขต:** ครอบคลุม 2 บริษัท และธุรกิจหลัก 4 ประเภท + ฝ่ายตัดต่อ  
**ผู้จัดทำ:** System Design สำหรับการดำเนินงานจริง  

**สรุปการอัปเดตเวอร์ชัน 1.2**
- เพิ่มโมดูล **ฝ่ายตัดต่อ (Video / Content Production)**
- เพิ่ม **ปฏิทินหน้าแรก** + ระบบวันหยุดประจำปี
- ปรับปรุงระบบลา (ป่วย / ลากิจ / ลาพักร้อน) + แสดงวันคงเหลือ
- กำหนด Role ชัดเจน: **บริหาร / แอดมิน / พนักงานบริษัท**
- เพิ่มระบบแจ้งเตือนไปยัง **กลุ่ม LINE** ด้วย **Flex Message**
- รวมทุกความต้องการก่อนหน้า (Database, Document R2/S3, Security, Turnstile, API Integration ปิ่นโต+รถตู้)

---

## 1. ภาพรวมระบบ (System Overview)

### 1.1 วัตถุประสงค์
สร้างระบบหลังบ้านแบบรวมศูนย์ที่จัดการธุรกิจหลายบริษัทได้อย่างมีประสิทธิภาพ ครอบคลุม:

- HR & Payroll ครบวงจร (รวมระบบลา + วันคงเหลือ + ปฏิทิน)
- การเงิน + เบิกจ่าย
- คลังสินค้า
- โมดูลธุรกิจเฉพาะ (Venue + Marketing Agency)
- **โมดูลฝ่ายตัดต่อ** (อัปโหลดวิดีโอ + วัดผลบน Social Platform)
- AI Assistant (Grok + Gemini)
- Intelligent Dashboard + **ปฏิทินหน้าแรก**
- ระบบเอกสาร (Cloudflare R2 / S3)
- ระบบสมาชิก + ความปลอดภัย (Cloudflare Turnstile)
- **ระบบแจ้งเตือน LINE Group ด้วย Flex Message**
- API Integration กับระบบปิ่นโตและรถตู้ที่มีอยู่แล้ว

### 1.2 ธุรกิจและแผนกที่รองรับ
| ลำดับ | ประเภท / แผนก | สถานะ | แนวทาง |
|-------|--------------|------|--------|
| 1 | ขายอาหารปิ่นโตออนไลน์ | มีระบบอยู่แล้ว | API Integration |
| 2 | รถตู้ให้เช่าพร้อมคนขับ | มีระบบอยู่แล้ว | API Integration |
| 3 | ให้เช่าสถานที่ Private Party & กองถ่าย | สร้างใหม่ | โมดูลในระบบ |
| 4 | เอเจนซี่บริการการตลาด | สร้างใหม่ | โมดูลในระบบ |
| 5 | **ฝ่ายตัดต่อ (Video Production)** | สร้างใหม่ | โมดูลในระบบ |

### 1.3 Role หลักของระบบ (Rule)
ระบบกำหนด Role หลัก 3 ระดับดังนี้:

| Role | ชื่อไทย | สิทธิ์สำคัญ |
|------|---------|------------|
| **management** | บริหาร | ดูภาพรวมทุกบริษัท, อนุมัติทุกอย่าง, กรอก/แก้ไขวันลาของพนักงาน, ตั้งค่าวันหยุด, ดูผลงานวิดีโอทั้งหมด |
| **admin** | แอดมิน | จัดการพนักงาน, อนุมัติลา/เบิก, จัดการเอกสาร, จัดการวิดีโอ, ตั้งค่าบางส่วน, กรอกวันลา |
| **employee** | พนักงานบริษัท | ดูข้อมูลตนเอง, ยื่นลา, เบิกจ่าย, อัปโหลดวิดีโอ (ถ้าเป็นฝ่ายตัดต่อ), ใช้ AI, ดูปฏิทิน |

> สามารถขยายเป็น Role ย่อยได้ในภายหลัง (เช่น HR Manager, Finance Manager, Video Editor) โดยอิงจาก 3 ระดับหลักนี้

---

## 2. สถาปัตยกรรมระบบ (High-Level Architecture)

```
┌─────────────────────────────────────────────────────────────┐
│                    Frontend Layer                            │
│  Next.js 15 + TypeScript + Tailwind + shadcn/ui + PWA        │
│  + Cloudflare Turnstile + Homepage Calendar                  │
└────────────────────────────┬────────────────────────────────┘
                             │
┌────────────────────────────▼────────────────────────────────┐
│              API Gateway + Auth Middleware                   │
│     JWT + Refresh Token + RBAC + Rate Limit + Turnstile      │
└────────────────────────────┬────────────────────────────────┘
                             │
        ┌────────────────────┼────────────────────┐
        ▼                    ▼                    ▼
┌───────────────┐   ┌─────────────────┐   ┌─────────────────┐
│  Core Services│   │ Business Modules│   │  AI + Notify    │
│  - Company    │   │ - Venue         │   │  - Grok/Gemini  │
│  - HR/Leave   │   │ - Marketing     │   │  - LINE Flex    │
│  - Finance    │   │ - Video Editor  │   │  - Pinto API    │
│  - Document   │   │ - Inventory     │   │  - Van API      │
│  - Calendar   │   │                 │   │                 │
└───────┬───────┘   └────────┬────────┘   └────────┬────────┘
        │                    │                     │
        └────────────────────┼─────────────────────┘
                             ▼
┌─────────────────────────────────────────────────────────────┐
│              Data & Storage + External Services              │
│  PostgreSQL + Redis + Cloudflare R2/S3 + LINE Messaging API  │
└─────────────────────────────────────────────────────────────┘
```

### 2.1 Tech Stack หลัก
| ชั้น | เทคโนโลยี | หมายเหตุ |
|------|----------|---------|
| Frontend | Next.js 15 + TypeScript + Tailwind + shadcn/ui | ปฏิทินหน้าแรกใช้ FullCalendar หรือ custom |
| Backend | NestJS (TypeScript) | Module-based |
| Database | PostgreSQL 16 | Multi-tenant ด้วย company_id |
| File Storage | **Cloudflare R2** (แนะนำ) / AWS S3 | รองรับไฟล์วิดีโอขนาดใหญ่ |
| Notification | **LINE Messaging API** + Flex Message | แจ้งเตือนกลุ่ม LINE |
| AI | xAI Grok API + Google Gemini API | Dual model |
| Security | Cloudflare Turnstile + WAF | Bot protection |
| Cache/Queue | Redis + BullMQ | Job ส่ง LINE, Sync API, AI |

---

## 3. ระบบสมาชิกและ Role (Membership & Access Control)

### 3.1 กฎการเข้าระบบ
- ระบบเป็น **Private** → สมัครเองไม่ได้ ต้องได้รับ **Invitation** จาก บริหาร หรือ แอดมิน เท่านั้น
- Token คำเชิญหมดอายุ (แนะนำ 72 ชั่วโมง)
- รองรับการจำกัดอีเมล Domain
- บัญชีไม่ใช้งานนานสามารถ Suspend ได้

### 3.2 Permission หลักตาม Role

| ฟีเจอร์ | บริหาร | แอดมิน | พนักงาน |
|--------|--------|--------|---------|
| ดู Dashboard ภาพรวม | ✅ | ✅ (บริษัทตนเอง) | ❌ (จำกัด) |
| จัดการวันหยุดประจำปี | ✅ | ✅ | ❌ |
| กรอก/แก้ไขวันลาของผู้อื่น | ✅ | ✅ | ❌ |
| ยื่นลาตนเอง | ✅ | ✅ | ✅ |
| อนุมัติลา / เบิกจ่าย | ✅ | ✅ | ❌ |
| อัปโหลดวิดีโอ | ✅ | ✅ | ✅ (เฉพาะฝ่ายตัดต่อ) |
| บันทึกผลงานวิดีโอ (Platform + คะแนน) | ✅ | ✅ | ✅ (ฝ่ายตัดต่อ) |
| จัดการพนักงาน | ✅ | ✅ | ❌ |
| ตั้งค่า LINE Group | ✅ | ✅ | ❌ |
| ใช้ AI Assistant | ✅ | ✅ | ✅ |

---

## 4. ระบบปฏิทินและวันลา (Calendar & Leave System)

### 4.1 ปฏิทินหน้าแรก (Homepage Calendar)
- แสดงบนหน้าแรกหลัง Login
- แสดงข้อมูลรวม:
  - **วันหยุดประจำปี** ของบริษัท (และวันหยุดราชการ)
  - วันลาของพนักงานในทีม / แผนก (ตามสิทธิ์)
  - วันจองสถานที่ / งานสำคัญ (ถ้ามี)
- สามารถ Filter ตามบริษัท / แผนก / ประเภท
- สีแยกประเภทชัดเจน (วันหยุด, ลาป่วย, ลากิจ, ลาพักร้อน, อื่นๆ)

### 4.2 ประเภทการลาที่รองรับ
| ประเภท | โค้ด | หมายเหตุ |
|--------|------|---------|
| ลาป่วย | sick | ตามกฎหมายสูงสุด 30 วัน/ปี |
| ลากิจ | personal | มีจำนวนวันคงเหลือ |
| ลาพักร้อน | annual | มีจำนวนวันคงเหลือ (ขั้นต่ำ 6 วันหลังครบ 1 ปี) |
| ลาคลอด | maternity | 120 วัน (ตามกฎหมายใหม่) |
| ลาช่วยภรรยาคลอด | paternity | 15 วัน |
| อื่นๆ | other | กำหนดเองได้ |

### 4.3 ระบบวันคงเหลือ (Leave Balance)
- ทุกพนักงานมี **Leave Balance** แยกตามประเภท (โดยเฉพาะ ลากิจ และ ลาพักร้อน)
- เมื่อยื่นลาและได้รับการอนุมัติ → หักยอดอัตโนมัติ
- **บริหาร และ แอดมิน** มีสิทธิ์:
  - กรอก/แก้ไขจำนวนวันคงเหลือ
  - กรอกวันลาย้อนหลัง
  - ปรับยอด (Adjust) พร้อมระบุเหตุผล
- พนักงานทั่วไปเห็นได้เฉพาะยอดคงเหลือของตนเอง

### 4.4 Flow การยื่นลา
1. พนักงานเลือกประเภทลา + วันที่ + เหตุผล (+ แนบเอกสารถ้าเป็นลาป่วย)
2. ระบบเช็คยอดคงเหลืออัตโนมัติ
3. ส่งเข้า Workflow อนุมัติ
4. เมื่ออนุมัติ → หักยอด + แจ้งเตือนกลุ่ม LINE (Flex Message)
5. ปรากฏบนปฏิทินหน้าแรก

---

## 5. โมดูลฝ่ายตัดต่อ (Video / Content Production)

### 5.1 คุณสมบัติหลัก
- อัปโหลดไฟล์วิดีโอเข้าสู่ระบบ (เก็บบน Cloudflare R2 / S3)
- รองรับไฟล์ขนาดใหญ่ (ใช้ Multipart / Chunked Upload + Progress bar)
- สร้าง Thumbnail อัตโนมัติ (หรืออัปโหลดเอง)
- เก็บ Metadata: ชื่อวิดีโอ, ผู้ตัดต่อ, โครงการที่เกี่ยวข้อง, ระยะเวลา, ความละเอียด, วันที่สร้าง

### 5.2 การวัดผลลัพธ์ (Performance Tracking)
หลังจากนำวิดีโอไปลงแพลตฟอร์ม สามารถบันทึกผลได้ดังนี้:

| ฟิลด์ | รายละเอียด |
|------|-----------|
| Platform | TikTok, Facebook, Instagram, YouTube, Lemon8, อื่นๆ |
| Post URL | ลิงก์โพสต์ |
| Posted At | วันที่ลง |
| Views | จำนวนการรับชม |
| Likes | ถูกใจ |
| Comments | ความคิดเห็น |
| Shares | การแชร์ |
| Score / Rating | คะแนนประเมินผลงาน (1-10 หรือเกณฑ์ที่กำหนด) |
| Note | หมายเหตุเพิ่มเติม |

- หนึ่งวิดีโอสามารถลงได้หลายแพลตฟอร์ม (บันทึกหลายรายการ)
- สามารถสรุป Performance รวมของแต่ละคลิป / แต่ละ Editor / แต่ละเดือน
- แสดงบน Dashboard และให้ AI วิเคราะห์แนวโน้มได้

### 5.3 สิทธิ์การใช้งาน
- พนักงานฝ่ายตัดต่อ → อัปโหลด + บันทึกผลงานของตนเอง
- แอดมิน / บริหาร → ดูและจัดการทั้งหมด + ให้คะแนน

---

## 6. ระบบแจ้งเตือน LINE Group ด้วย Flex Message

### 6.1 ภาพรวม
- ใช้ **LINE Messaging API**
- แจ้งเตือนไปยัง **กลุ่ม LINE** ที่กำหนดไว้ (ไม่ใช่แชทส่วนตัวเพียงอย่างเดียว)
- ใช้ **Flex Message** เพื่อให้ข้อความสวยงาม มีปุ่มกด และข้อมูลครบ

### 6.2 เหตุการณ์ที่ควรแจ้งเตือน (ตัวอย่าง)
| เหตุการณ์ | ผู้รับหลัก | เนื้อหา Flex Message |
|----------|----------|---------------------|
| พนักงานยื่นลา | กลุ่ม HR / หัวหน้า | ชื่อ, ประเภทลา, วันที่, เหตุผล, ปุ่ม “อนุมัติ / ปฏิเสธ” |
| อนุมัติ / ปฏิเสธการลา | กลุ่มที่เกี่ยวข้อง + ผู้ยื่น | สถานะ + รายละเอียด |
| มีการเบิกจ่ายใหม่ | กลุ่มการเงิน | จำนวนเงิน, ผู้เบิก, หมวด |
| อัปโหลดวิดีโอใหม่ | กลุ่มฝ่ายตัดต่อ / บริหาร | ชื่อคลิป, ผู้ตัดต่อ, Thumbnail |
| บันทึกผลงานวิดีโอ | กลุ่มที่เกี่ยวข้อง | Platform + ยอดวิว / คะแนน |
| จองสถานที่ใหม่ | กลุ่มปฏิบัติการ | รายละเอียดการจอง |
| วันหยุดใกล้ถึง | กลุ่มบริษัท | แจ้งเตือนล่วงหน้า |
| เอกสารหมดอายุ | กลุ่ม HR | รายชื่อเอกสารที่ใกล้หมดอายุ |

### 6.3 การตั้งค่า
- บริหาร / แอดมิน สามารถผูก **LINE Group ID** กับแต่ละประเภทการแจ้งเตือนได้
- รองรับหลายกลุ่ม (เช่น กลุ่ม HR, กลุ่มการเงิน, กลุ่มตัดต่อ, กลุ่มรวม)
- มี Template Flex Message ให้เลือกและปรับแต่งได้
- บันทึก Log การส่งทุกครั้ง (สำเร็จ / ล้มเหลว)

### 6.4 ตัวอย่างโครงสร้าง Flex Message (แนวทาง)
- Header สีตามประเภท (ลา = สีส้ม, อนุมัติ = เขียว, วิดีโอ = ม่วง ฯลฯ)
- Body แสดงข้อมูลสำคัญเป็นแถว
- Footer มีปุ่ม Action (เปิดในระบบ / อนุมัติด่วน)

---

## 7. ระบบเอกสาร (Document Management)

- อัปโหลดไปยัง **Cloudflare R2** หรือ AWS S3 ด้วย Presigned URL
- รองรับทั้งเอกสารทั่วไปและไฟล์วิดีโอ
- มี Versioning, Metadata, Soft Delete, Access Control
- วิดีโอขนาดใหญ่ใช้ Multipart Upload

---

## 8. ออกแบบฐานข้อมูล (Database Design) — ส่วนที่เพิ่ม/ปรับปรุง

### 8.1 ตารางที่เกี่ยวข้องกับวันลาและปฏิทิน

**company_holidays**
```sql
id              UUID PRIMARY KEY
company_id      UUID REFERENCES companies(id)
title           VARCHAR(255) NOT NULL
holiday_date    DATE NOT NULL
is_recurring    BOOLEAN DEFAULT false          -- วันหยุดประจำปีที่ซ้ำทุกปี
year            INTEGER                        -- null = ทุกปี
created_by      UUID REFERENCES users(id)
created_at      TIMESTAMPTZ
```

**leave_balances**
```sql
id              UUID PRIMARY KEY
company_id      UUID REFERENCES companies(id)
employee_id     UUID REFERENCES employees(id)
leave_type_id   UUID REFERENCES leave_types(id)
year            INTEGER NOT NULL
total_quota     DECIMAL(5,1) NOT NULL          -- โควต้าทั้งปี
used            DECIMAL(5,1) DEFAULT 0
remaining       DECIMAL(5,1) NOT NULL
adjusted_by     UUID REFERENCES users(id)      -- คนที่ปรับยอดล่าสุด
note            TEXT
updated_at      TIMESTAMPTZ
UNIQUE(employee_id, leave_type_id, year)
```

**leave_requests** (ปรับปรุง)
```sql
id              UUID PRIMARY KEY
company_id      UUID REFERENCES companies(id)
employee_id     UUID REFERENCES employees(id)
leave_type_id   UUID REFERENCES leave_types(id)
start_date      DATE NOT NULL
end_date        DATE NOT NULL
total_days      DECIMAL(4,1) NOT NULL
reason          TEXT
status          VARCHAR(20) NOT NULL           -- pending, approved, rejected, cancelled
is_manual_entry BOOLEAN DEFAULT false          -- true = แอดมิน/บริหารกรอกให้
created_by      UUID REFERENCES users(id)      -- คนที่กดบันทึก (อาจไม่ใช่เจ้าของลา)
approved_by     UUID REFERENCES users(id)
approved_at     TIMESTAMPTZ
created_at      TIMESTAMPTZ
updated_at      TIMESTAMPTZ
```

### 8.2 ตารางฝ่ายตัดต่อ (Video Module)

**videos**
```sql
id              UUID PRIMARY KEY
company_id      UUID REFERENCES companies(id)
title           VARCHAR(255) NOT NULL
description     TEXT
editor_id       UUID REFERENCES employees(id)  -- ผู้ตัดต่อ
project_id      UUID                           -- เชื่อมโครงการเอเจนซี่ (ถ้ามี)
duration_seconds INTEGER
resolution      VARCHAR(20)
file_size       BIGINT
storage_key     VARCHAR(500) NOT NULL          -- path ใน R2/S3
thumbnail_key   VARCHAR(500)
status          VARCHAR(20) DEFAULT 'ready'    -- processing, ready, archived
metadata        JSONB DEFAULT '{}'
created_at      TIMESTAMPTZ
updated_at      TIMESTAMPTZ
deleted_at      TIMESTAMPTZ
```

**video_performances**
```sql
id              UUID PRIMARY KEY
video_id        UUID REFERENCES videos(id)
platform        VARCHAR(50) NOT NULL            -- tiktok, facebook, instagram, youtube, lemon8, other
post_url        VARCHAR(1000)
posted_at       TIMESTAMPTZ
views           BIGINT DEFAULT 0
likes           INTEGER DEFAULT 0
comments        INTEGER DEFAULT 0
shares          INTEGER DEFAULT 0
score           DECIMAL(3,1)                   -- คะแนน 1.0 - 10.0
scored_by       UUID REFERENCES users(id)
note            TEXT
created_at      TIMESTAMPTZ
updated_at      TIMESTAMPTZ
```

### 8.3 ตารางการแจ้งเตือน LINE

**line_groups**
```sql
id              UUID PRIMARY KEY
company_id      UUID REFERENCES companies(id)
name            VARCHAR(100) NOT NULL           -- เช่น "กลุ่ม HR", "กลุ่มตัดต่อ"
line_group_id   VARCHAR(100) NOT NULL          -- Group ID จาก LINE
is_active       BOOLEAN DEFAULT true
created_at      TIMESTAMPTZ
```

**notification_settings**
```sql
id              UUID PRIMARY KEY
company_id      UUID REFERENCES companies(id)
event_type      VARCHAR(50) NOT NULL           -- leave_requested, leave_approved, video_uploaded ...
line_group_id   UUID REFERENCES line_groups(id)
is_enabled      BOOLEAN DEFAULT true
flex_template   JSONB                          -- Template Flex Message ที่ใช้
```

**notification_logs**
```sql
id              UUID PRIMARY KEY
company_id      UUID
event_type      VARCHAR(50)
reference_type  VARCHAR(50)
reference_id    UUID
line_group_id   UUID
status          VARCHAR(20)                    -- success, failed
request_payload JSONB
response        JSONB
error_message   TEXT
created_at      TIMESTAMPTZ
```

---

## 9. ความปลอดภัย (Security) — สรุป

- Cloudflare Turnstile บน Login + ฟอร์มสำคัญ
- JWT + Refresh Token Rotation + 2FA
- RBAC ตาม Role บริหาร / แอดมิน / พนักงาน
- Rate Limiting
- Encryption ข้อมูลสำคัญ
- Audit Log ครบ
- Presigned URL สำหรับอัปโหลดไฟล์ (รวมวิดีโอ)
- PDPA Compliance

---

## 10. แผนการพัฒนา (Roadmap) — อัปเดต

**Phase 1 — Foundation + Leave + Calendar (2.5-3 เดือน)**
- Auth + Role (บริหาร/แอดมิน/พนักงาน) + Turnstile
- ระบบ Invitation
- ระบบวันหยุด + Leave Balance + ยื่นลา + อนุมัติ
- ปฏิทินหน้าแรก
- Document + R2
- แจ้งเตือน LINE Group พื้นฐาน (Flex Message)

**Phase 2 — Finance + Video + Operations**
- Payroll + เบิกจ่าย
- โมดูลฝ่ายตัดต่อ (อัปโหลดวิดีโอ + Performance Tracking)
- Inventory + Venue Booking
- Integration Layer (ปิ่นโต + รถตู้)

**Phase 3 — Intelligence**
- Marketing Agency
- AI Assistant
- Intelligent Dashboard เต็มรูปแบบ
- วิเคราะห์ผลงานวิดีโอด้วย AI

**Phase 4 — Optimization**
- Advanced Flex Message Template
- Monitoring, Alerting, Mobile Experience

---

## 11. สรุปสิ่งที่ระบบครอบคลุมทั้งหมด (เวอร์ชัน 1.2)

✅ Multi-Company  
✅ Role ชัดเจน: **บริหาร / แอดมิน / พนักงานบริษัท**  
✅ ระบบสมาชิกแบบ Invitation  
✅ ความปลอดภัยครบ (Turnstile, 2FA, Audit, Encryption)  
✅ ระบบเอกสาร + อัปโหลดไปยัง Cloudflare R2 / S3  
✅ **ปฏิทินหน้าแรก** แสดงวันหยุดประจำปี  
✅ ระบบลา (ป่วย / ลากิจ / ลาพักร้อน) + **แสดงวันคงเหลือ**  
✅ บริหารและแอดมินมีสิทธิ์กรอก/แก้ไขวันลา  
✅ **โมดูลฝ่ายตัดต่อ** — อัปโหลดวิดีโอ + วัดผลบน Social Platform  
✅ **แจ้งเตือนกลุ่ม LINE ด้วย Flex Message**  
✅ HR + Payroll (รองรับกฎหมาย 2569)  
✅ การเงิน + เบิกจ่าย  
✅ คลังสินค้า  
✅ Venue Booking + Marketing Agency  
✅ API Integration ปิ่นโต + รถตู้  
✅ AI Assistant (Grok + Gemini)  
✅ Database Design ครบตารางหลัก  

---

**หมายเหตุท้ายเอกสาร**  
เอกสารเวอร์ชัน 1.2 นี้รวมทุกความต้องการที่ระบุมาทั้งหมดแล้ว รวมถึงฝ่ายตัดต่อ, ปฏิทิน+วันลาคงเหลือ, Role 3 ระดับ, และระบบแจ้งเตือน LINE Flex Message

พร้อมนำไปต่อยอดเป็น:
- Database Migration / Prisma Schema
- API Specification
- Flex Message Template ตัวอย่าง
- UI Wireframe หน้าปฏิทินและหน้าวิดีโอ

หากต้องการให้ขยายส่วนใดเป็นพิเศษ (เช่น ตัวอย่าง Flex Message JSON, Schema เพิ่ม, หรือ Flow การอัปโหลดวิดีโอขนาดใหญ่) แจ้งได้เลยครับ
