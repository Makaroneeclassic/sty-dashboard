/**
 * GET /api/drive/users?q=… — รายชื่อผู้ใช้ในบริษัทสำหรับช่องเลือกคนที่จะแชร์ให้
 *
 * แยกจาก /api/employees เพราะที่นี่ต้องการแค่ชื่อกับอีเมลไว้เลือก ไม่ใช่ข้อมูลพนักงาน
 * เต็มรูปแบบซึ่งมีข้อมูลอ่อนไหวและต้องใช้สิทธิ์ employee.view ที่พนักงานทั่วไปไม่มี
 * — พนักงานต้องแชร์ไฟล์ให้เพื่อนร่วมงานได้โดยไม่ต้องมีสิทธิ์ดูข้อมูลบุคคล
 */

import { prisma } from '@/lib/db';
import { authorize, crossCompany } from '@/lib/session';
import { ok, routeError } from '@/lib/json';

export async function GET(request) {
  const { session, response } = await authorize(request, 'document.view');
  if (response) return response;

  const q = new URL(request.url).searchParams.get('q')?.trim();

  try {
    /**
     * คนที่ดูเอกสารได้ "ทุกบริษัท" ต้องเลือกแชร์ให้คนทั้งเครือได้
     *
     * เจ้าของระบบดูแลหลายนิติบุคคลในเครือเดียวกัน การล็อกรายชื่อไว้ที่บริษัทของ
     * ตัวเองทำให้แชร์ไฟล์ให้พนักงานอีกบริษัทไม่ได้เลย ทั้งที่เป็นทีมเดียวกัน
     * ส่วนพนักงานทั่วไปยังเห็นเฉพาะเพื่อนร่วมบริษัทเหมือนเดิม
     */
    const users = await prisma.user.findMany({
      where: {
        ...(crossCompany(session, 'document.view') ? {} : { companyId: session.companyId }),
        deletedAt: null,
        status: 'active',
        id: { not: session.sub }, // แชร์ให้ตัวเองไม่ได้อยู่แล้ว ตัดออกตั้งแต่รายชื่อ
        ...(q
          ? {
              OR: [
                { fullName: { contains: q, mode: 'insensitive' } },
                { email: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        employee: { select: { position: true, department: { select: { name: true } } } },
        // ชื่อบริษัท — จำเป็นตอนเห็นคนทั้งเครือ ไม่งั้นชื่อซ้ำกันแล้วเลือกผิดคน
        company: { select: { code: true, name: true } },
      },
      orderBy: { fullName: 'asc' },
      take: 50,
    });

    return ok({
      users: users.map((u) => ({
        id: u.id,
        fullName: u.fullName,
        email: u.email,
        /**
         * ใส่ชื่อบริษัทไว้หน้าสุดเมื่อเห็นคนทั้งเครือ
         *
         * ชื่อคนซ้ำกันข้ามบริษัทได้ และตำแหน่งอย่าง "ธุรการ" ก็มีทุกที่ — ถ้าไม่บอก
         * บริษัท คนกดแชร์จะเลือกผิดคนโดยไม่รู้ตัว แล้วไฟล์ไปโผล่ผิดบริษัท
         */
        subtitle: [u.company?.code, u.employee?.position, u.employee?.department?.name]
          .filter(Boolean)
          .join(' · '),
        companyCode: u.company?.code ?? null,
      })),
    });
  } catch (err) {
    return routeError('[api/drive/users GET]', err);
  }
}
