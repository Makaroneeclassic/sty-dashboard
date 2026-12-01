/**
 * รายชื่อช่องของฟอร์มเพิ่ม/แก้ไข รถ · คนขับ · ลูกค้า
 *
 * ประกาศเป็นข้อมูลแยกจากหน้าจอ เพื่อให้เห็นได้ในที่เดียวว่าแต่ละอย่างเก็บอะไรบ้าง
 * และเพิ่มช่องใหม่ได้โดยไม่ต้องแตะ JSX (ดู RecordDialog.js)
 */

export const CAR_FIELDS = [
  { key: 'carName', label: 'ชื่อรถ / ทะเบียน', required: true, placeholder: 'Alphard ขาว 1กก-1234', wide: true },
  {
    key: 'carType',
    label: 'ประเภท',
    type: 'select',
    default: 'PETROL',
    options: [
      { value: 'PETROL', label: 'น้ำมัน' },
      { value: 'ELECTRIC', label: 'ไฟฟ้า' },
    ],
  },
  {
    key: 'fuelEfficiency',
    label: 'อัตราสิ้นเปลือง (กม./ลิตร)',
    type: 'number',
    step: '0.1',
    default: '10',
    hint: 'ใช้คิดค่าน้ำมันของแต่ละทริป',
  },
  { key: 'currentFuelPrice', label: 'ราคาน้ำมันที่ใช้คิด (บาท/ลิตร)', type: 'number', step: '0.01', default: '35' },
  { key: 'currentMileage', label: 'เลขไมล์ปัจจุบัน (กม.)', type: 'number', default: '0' },
  {
    key: 'depreciationPerDay',
    label: 'ค่าเสื่อมต่อวัน (บาท)',
    type: 'number',
    step: '0.01',
    default: '0',
    hint: 'ค่างวด + ประกัน + พ.ร.บ. หารเป็นรายวัน',
  },
  {
    key: 'otherDailyCost',
    label: 'ค่าใช้จ่ายอื่นต่อวัน (บาท)',
    type: 'number',
    step: '0.01',
    default: '0',
    hint: 'ค่าบำรุงรักษาเฉลี่ย ค่าที่จอด ฯลฯ',
  },
  { key: 'driverOtRate', label: 'ค่า OT คนขับ (บาท/ชม.)', type: 'number', step: '0.01', default: '0' },
  { key: 'inServiceAt', label: 'วันที่เข้าประจำการ', type: 'date' },
];

export const DRIVER_FIELDS = [
  { key: 'fullName', label: 'ชื่อ-นามสกุล', required: true, wide: true },
  {
    key: 'employmentType',
    label: 'รูปแบบการจ้าง',
    type: 'select',
    default: 'fulltime',
    options: [
      { value: 'fulltime', label: 'พนักงานประจำ' },
      { value: 'parttime', label: 'พาร์ทไทม์ (จ้างเป็นงาน)' },
    ],
    hint: 'มีผลกับวิธีคิดค่าแรงในต้นทุนของทริป',
  },
  { key: 'dailyWage', label: 'ค่าแรงต่อวัน (บาท)', type: 'number', step: '0.01', default: '0' },
  { key: 'phone', label: 'เบอร์โทร' },
  { key: 'licenseNo', label: 'เลขที่ใบขับขี่' },
  {
    key: 'username',
    // ไม่บังคับแล้ว — พาร์ทไทม์ไม่ได้ใช้แอปของคนขับ (ดู POST /api/van/drivers)
    label: 'ชื่อผู้ใช้สำหรับคนขับ',
    hint: 'เว้นว่างได้ถ้าเป็นพาร์ทไทม์ที่ไม่ได้ใช้แอป',
    placeholder: 'somchai',
    hint: 'ใช้ล็อกอินในแอปคนขับ — a-z ตัวเลข จุด ขีดล่าง',
  },
  {
    key: 'password',
    label: 'รหัสผ่านเริ่มต้น',
    hint: 'อย่างน้อย 6 ตัวอักษร · เว้นว่างได้ถ้าเป็นพาร์ทไทม์ที่ไม่ได้ใช้แอป',
  },
  { key: 'note', label: 'หมายเหตุ', type: 'textarea', wide: true },
];

/**
 * ตอนแก้ไขคนขับ รหัสผ่านไม่บังคับ — เว้นว่าง = ไม่เปลี่ยนของเดิม
 * (ค่าเดิมอ่านกลับไม่ได้อยู่แล้วเพราะเก็บเป็น bcrypt hash)
 */
export const DRIVER_EDIT_FIELDS = DRIVER_FIELDS.map((field) =>
  field.key === 'password'
    ? { ...field, label: 'ตั้งรหัสผ่านใหม่', required: false, hint: 'เว้นว่างไว้ถ้าไม่ต้องการเปลี่ยน' }
    : field
);

export const CUSTOMER_FIELDS = [
  { key: 'name', label: 'ชื่อที่ใช้เรียก', required: true, hint: 'ต้องไม่ซ้ำกับลูกค้ารายอื่น' },
  { key: 'fullName', label: 'ชื่อ-นามสกุลเต็ม' },
  { key: 'phone', label: 'เบอร์โทร' },
  { key: 'lineId', label: 'LINE ID' },
  { key: 'email', label: 'อีเมล', type: 'email' },
  {
    key: 'contactChannel',
    label: 'ช่องทางที่ติดต่อมา',
    placeholder: 'LINE / Facebook / โทรศัพท์ / Agency',
  },
  { key: 'organisation', label: 'บริษัท / หน่วยงาน', hint: 'กรณีออกใบเสนอราคาในนามนิติบุคคล' },
  { key: 'taxId', label: 'เลขประจำตัวผู้เสียภาษี' },
  { key: 'address', label: 'ที่อยู่', type: 'textarea', wide: true },
  { key: 'notes', label: 'หมายเหตุ', type: 'textarea', wide: true },
];
