/**
 * การ์ดสรุปบนหน้าแรก — ตัวเชื่อมระหว่างนิยามการ์ดกับฐานข้อมูลจริง
 *
 * นิยามและกติกาสิทธิ์อยู่ใน lib/dashboard-cards.js ซึ่งไม่ import prisma
 * เพื่อให้สคริปต์ตรวจสิทธิ์รันได้โดยไม่ต้องต่อฐานข้อมูล ไฟล์นี้จึงมีหน้าที่เดียว
 * คือเติม prisma เข้าไปให้
 */

import { prisma } from './db';
import { loadCards } from './dashboard-cards';

export { isVisible, visibleCardKeys } from './dashboard-cards';

export function dashboardCards(session, options) {
  return loadCards(prisma, session, options);
}
