/**
 * GET /api/wht-certificates/prefill?source=…&id=…|ids=a,b&agentId=… — ข้อมูลตั้งต้นของฟอร์ม 50 ทวิ
 * (ดู lib/wht.whtPrefill) — ยังไม่บันทึกอะไร ฟอร์มบนหน้าจอให้แก้ก่อนกดออก
 */
import { authorize } from '@/lib/session';
import { whtPrefill } from '@/lib/wht';
import { ok, badRequest, forbidden, routeError } from '@/lib/json';
import { canIssueFor } from '../_auth';

export async function GET(request) {
  const { session, response } = await authorize(request);
  if (response) return response;
  const sp = new URL(request.url).searchParams;
  try {
    const source = sp.get('source');
    const prefill = await whtPrefill({
      source,
      id: source === 'manual' ? sp.get('companyId') || session.companyId : sp.get('id'),
      ids: (sp.get('ids') ?? '').split(',').filter(Boolean),
      agentId: sp.get('agentId'),
    });
    if (prefill.error) return badRequest(prefill.error);
    if (!canIssueFor(session, prefill.direction, prefill.companyId)) return forbidden('ไม่มีสิทธิ์ออก 50 ทวิ ของบริษัทนี้');
    return ok({ prefill });
  } catch (err) {
    return routeError('[api/wht-certificates/prefill GET]', err);
  }
}
