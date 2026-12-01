import "dotenv/config";
import { presignR2 } from "../lib/storage.js";
const BASE = "http://localhost:3010";
const r = await fetch(`${BASE}/api/auth/login`, { method:"POST", headers:{"content-type":"application/json"}, body: JSON.stringify({ email:"staff@rustybkk.com", password:"Office@2569" }) });
const cookie = (r.headers.getSetCookie?.() ?? []).map(c=>c.split(";")[0]).join("; ");
console.log("login:", r.status);

const t = await fetch(`${BASE}/api/files/target`, { method:"POST", headers:{cookie,"content-type":"application/json"}, body: JSON.stringify({ filename:"slip-test.txt", contentType:"text/plain", category:"receipt" }) });
const target = await t.json();
console.log("target:", t.status, target.mode, "fallback:", Boolean(target.fallbackUrl));

const body = "สลิปทดสอบ " + Date.now();
const up = await fetch(`${BASE}${target.fallbackUrl}`, { method:"POST", headers:{cookie,"content-type":"text/plain"}, body });
const upData = await up.json();
console.log("อัปโหลดผ่านเซิร์ฟเวอร์:", up.status, JSON.stringify(upData));

if (up.ok) {
  const get = await fetch(presignR2("GET", target.key, { expiresIn: 300 }));
  const text = await get.text();
  console.log("อ่านกลับจาก R2:", get.status, text === body ? "เนื้อหาตรงกัน ✓" : "เนื้อหาไม่ตรง: " + text.slice(0,40));
  const del = await fetch(presignR2("DELETE", target.key, { expiresIn: 300 }), { method: "DELETE" });
  console.log("ลบไฟล์ทดสอบ:", del.status);
}
