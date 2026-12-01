# ระบบร้าน STY + การนำเข้าจาก ProMaxx

ระบบนี้ปรับจาก office_thongkorn ให้เป็นระบบร้านของ **บริษัท เอสทีวาย สมาร์ทเทคปั๊ม จำกัด** (บริษัทเดียว สาขาเดียว) และรับข้อมูลจากไฟล์สำรองของ ProMaxx ทุกวัน แผนงานทั้งหมดดูได้ในเอกสาร "แผนปรับโปรแกรม office_thongkorn ให้ใช้กับข้อมูล ProMaxx"

## สถานะ

| เฟส | งาน | สถานะ |
| --- | --- | --- |
| 0 | บริษัท STY ใน seed, ซ่อนโมดูลที่ไม่ใช้ | เสร็จ |
| 1 | ตารางสินค้า/คู่ค้า/บาร์โค้ด, `import:promaxx` ข้อมูลหลัก, หน้าสินค้าและคู่ค้า | เสร็จ |
| 2 | POS ยิงบาร์โค้ด ตัดสต็อก พิมพ์บิล/ฉลาก | ยังไม่เริ่ม |
| 3 | เอกสารซื้อ เจ้าหนี้/ลูกหนี้ นำเข้าเอกสารย้อนหลัง + สต็อก | ยังไม่เริ่ม |
| 4 | รายงาน + หน้าอัปโหลด .bak + ซิงค์รายวัน | ยังไม่เริ่ม |

## ตั้งเครื่องพัฒนา

ต้องมี Node 22+ และ Docker (ใช้รัน Postgres และ Firebird 2.5 สำหรับอ่านไฟล์ ProMaxx)

```bash
# 1. Postgres 18 สำหรับ dev
docker run -d --name sty-pg -e POSTGRES_USER=sty -e POSTGRES_PASSWORD=sty_dev \
  -e POSTGRES_DB=sty_dev -p 5433:5432 -v sty-pg-data:/var/lib/postgresql postgres:18

# 2. .env (ฐานในเครื่องไม่มี TLS จึงต้องมี sslmode=disable)
#    DATABASE_URL=postgresql://sty:sty_dev@localhost:5433/sty_dev?sslmode=disable
#    JWT_SECRET / REFRESH_SECRET / ENCRYPTION_KEY = สุ่มด้วย openssl rand -hex 32

npm install
npx prisma db push && npx prisma generate   # Prisma 7: db push ไม่ generate client ให้เอง
npm run db:seed:sty                          # บริษัท STY + บัญชี owner (พิมพ์รหัสผ่านชั่วคราวให้ครั้งเดียว)
npm run import:promaxx -- /path/to/20261128_ProMaxx.bak
npm run check:promaxx  -- /path/to/20261128_ProMaxx.bak
npm run dev                                  # http://localhost:3010
```

แยกฐานข้อมูล dev / ทดสอบ (ฝึก POS) / จริง ด้วย `DATABASE_URL` คนละตัว ห้ามรัน `db:seed` (ข้อมูลตัวอย่างของระบบเดิม) กับฐานของ STY

## การนำเข้า ProMaxx (`scripts/import-promaxx.mjs`)

- ไฟล์ `.bak` คือฐาน Firebird 2.5 ทั้งก้อนที่มีหัว "SeniorSoft90" 24 ไบต์ สคริปต์ตรวจหัวไฟล์และ ODS ก่อน ถ้ารูปแบบเปลี่ยนจะหยุดพร้อมข้อความ
- คัดลอกแบบตัดหัวไปไว้ในโฟลเดอร์ชั่วคราว แล้วเปิดด้วย Firebird ใน Docker (`jacobalberty/firebird:2.5-ss`, ผูกกับ 127.0.0.1) ไฟล์ต้นฉบับไม่ถูกแตะ คอนเทนเนอร์และไฟล์ชั่วคราวถูกลบเมื่อจบ
- ในสำเนา จะเขียน `COLL-VERSION` ของ collation UNICODE_CI ให้ตรงกับ ICU ในคอนเทนเนอร์ ไม่อย่างนั้นทุกคอลัมน์ข้อความจะ error ผลข้างเคียงคือ index ของคอลัมน์ข้อความเชื่อไม่ได้ **ห้าม `WHERE` ด้วยคอลัมน์ข้อความ** ให้อ่านทั้งตารางแล้วกรองในโค้ด
- รันซ้ำได้ทุกวัน: upsert ตาม `(companyId, sourceSystem='promaxx', sourceRef)` ด้วย `INSERT … ON CONFLICT` ทีละ 500 แถวใน transaction เดียว ใช้เวลาประมาณ 5 วินาที
- ไม่ทับ `quantity` และ `reorderPoint` ของสินค้า สินค้าที่หายไปจาก ProMaxx จะถูกปิด (`isActive=false`) ไม่ใช่ลบ
- แถวที่สร้างเองในระบบนี้ด้วยรหัสเดียวกัน (SKU, รหัสคู่ค้า) จะถูกผูกเข้ากับแถวของ ProMaxx แทนการสร้างซ้ำ
- ผลแต่ละรอบบันทึกใน `integration_sync_logs` (external system slug `promaxx`) หน้าสินค้าแสดงเวลาซิงค์ล่าสุด

| ProMaxx | ระบบนี้ |
| --- | --- |
| ITEMGROUPL1 / L2 | `item_groups` (L1 = ผู้จำหน่าย/แบรนด์ มี `codePrefix` เช่น SAK) |
| PERSON + PERSONADDRESS | `partners` + `partner_addresses` |
| ITEMS + ITEMUNIT + ITEMPRICELEVEL(0) + ITEMLASTCOSTAVG | `inventory_items` (`itemType='product'`) |
| ITEMBARCODE | `item_barcodes` |
| PERSONMEMLASTPRICE | `partner_last_prices` |

ช่วงที่ ProMaxx ยังเป็นระบบหลัก การซิงค์ทุกคืนจะทับชื่อ ราคา ต้นทุน และข้อมูลคู่ค้า หน้าจอจึงเตือนให้แก้ที่ ProMaxx บาร์โค้ดที่เพิ่มในระบบนี้จะไม่ถูกลบตอนซิงค์

## ข้อสังเกตจากข้อมูลจริง (ไฟล์ 28 พ.ย. 2569)

- สินค้า 873 จาก 3,893 รายการมีราคาขายเป็น 0 ใน ProMaxx (คีย์ราคาตอนขาย) หน้า POS ต้องให้กรอกราคาได้
- บิลขายใช้ราคารวม VAT (TRANTAXTYPE `I`) seed จึงตั้ง `priceIncludesVat = true`
- รหัสคู่ค้าเป็น `CM-ปปเลขรัน4หลัก` / `SP-ปปเลขรัน4หลัก` (ปป = พ.ศ. 2 หลัก) ระบบออกรหัสใหม่ต่อจากเลขสูงสุดที่มี
- เลขเอกสารเป็น `คำนำหน้า + ปป + ดด + เลขรัน4หลัก` เช่น ORVM69110033 ใช้ตอนทำเฟส 3

## โมดูลที่ปิด

กำหนดที่ `DISABLED_PERMISSION_PREFIXES` ใน `lib/rbac.js`: รถตู้ หม้อโปรด ฝ่ายตัดต่อ สถานที่ให้เช่า เอเจนซี่ ฟิล์ม AI คอนเทนต์ และ integration เมนู ด่านหน้า และ API ปฏิเสธพร้อมกัน สิทธิ์รายบุคคลเปิดคืนไม่ได้ ถ้าจะเปิดคืนให้ลบ prefix ออกจากรายการนี้
