/**
 * POST /api/sales/ai-draft — ให้ AI ร่างใบเสนอราคาจากข้อความที่พิมพ์
 *
 * คืน "ร่าง" อย่างเดียว ไม่บันทึกอะไรลงฐานข้อมูล — คนต้องกดตรวจแล้วสร้างเอง
 * ผ่าน POST /api/sales ตามปกติ (ดูเหตุผลใน lib/ai/quotation.js)
 *
 * ต้องมีสิทธิ์ทั้ง sales.create และ ai.use: คนที่ออกเอกสารไม่ได้ ไม่ควรใช้ AI
 * ร่างเอกสารได้ และคนที่ถูกปิดการใช้ AI ก็ไม่ควรอ้อมมาทางนี้
 */

import { prisma } from '@/lib/db';
import { authorize, crossCompany } from '@/lib/session';
import { can } from '@/lib/rbac';
import { completeChat, getModel } from '@/lib/ai/providers';
import { taskModel } from '@/lib/ai/router';
import { AI_DRAFT_DOC_TYPES, buildSystem, parseDraft, draftWarnings } from '@/lib/ai/quotation';
import { defaultVatFor } from '@/lib/tax';
import { detectBusinessLine } from '@/lib/business-line';
import { writeAudit } from '@/lib/audit';
import { badRequest, forbidden, ok, readJson, routeError } from '@/lib/json';

export async function POST(request) {
  const { session, response } = await authorize(request, 'sales.create');
  if (response) return response;
  if (!can(session, 'ai.use')) return forbidden('บัญชีนี้ไม่ได้เปิดใช้ผู้ช่วย AI');

  const body = await readJson(request);
  const prompt = body?.prompt?.trim();
  if (!prompt) return badRequest('กรุณาพิมพ์รายละเอียดของงานที่จะเสนอราคา');
  if (prompt.length > 6_000) return badRequest('ข้อความยาวเกินไป (สูงสุด 6,000 ตัวอักษร)');

  /**
   * ต้องระบุชนิดเอกสารมาเสมอ ไม่มีค่าเริ่มต้น
   *
   * เดิมร่างเป็นใบเสนอราคาอย่างเดียว การเดาให้แทนคนกรอกจะทำให้ได้เอกสารผิดชนิด
   * แบบที่รู้ตัวตอนสร้างไปแล้ว — ฝั่งหน้าจอบังคับให้เลือกก่อนกดปุ่มอยู่แล้ว
   * ที่นี่ตรวจซ้ำเพราะปลายทางเรียกจากที่อื่นได้
   */
  const docType = body?.docType;
  if (!AI_DRAFT_DOC_TYPES[docType]) {
    return badRequest('กรุณาเลือกก่อนว่าจะให้ร่างใบเสนอราคาหรือใบแจ้งหนี้');
  }

  try {
    const canPickCompany = crossCompany(session, 'sales.create');
    const companies = await prisma.company.findMany({
      where: canPickCompany ? { isActive: true } : { id: session.companyId },
      select: {
        id: true,
        code: true,
        name: true,
        vatRegistered: true,
        vatRate: true,
        priceIncludesVat: true,
        withholdingRate: true,
        quotationTerms: true,
      },
      orderBy: { code: 'asc' },
    });

    const own = companies.find((c) => c.id === session.companyId) ?? companies[0];
    // ไม่ได้เลือกโมเดลมา → ใช้โมเดลของงานร่างใบเสนอราคาบน 9router ถ้าตั้งไว้
    const model = await getModel(body?.model || (await taskModel('quotation')) || undefined);

    const result = await completeChat({
      model: model.id,
      system: buildSystem({ companies, docType }),
      messages: [{ role: 'user', content: prompt }],
      signal: request.signal,
    });

    if (result.error) return badRequest(result.error);

    const draft = parseDraft(result.text);
    if (!draft) {
      return badRequest('อ่านคำตอบของ AI ไม่ออก — ลองเขียนรายละเอียดให้ชัดขึ้นแล้วสั่งใหม่อีกครั้ง');
    }

    // จับคู่รหัสบริษัทที่โมเดลเลือกกับบริษัทจริง — ถ้าไม่ตรงใครเลยใช้ของผู้เรียก
    const company = companies.find((c) => c.code === draft.companyCode) ?? own;

    writeAudit({
      session,
      action: 'sales.aiDraft',
      entityType: 'sales_document',
      // ไม่บันทึกข้อความที่ผู้ใช้พิมพ์ลง audit — มีชื่อและเบอร์ลูกค้าอยู่ในนั้น
      after: { model: model.id, docType, items: draft.items.length, chars: prompt.length },
      request,
    }).catch(() => {});

    // ภาษีมาจากโปรไฟล์บริษัท ด้วยฟังก์ชันเดียวกับที่ฟอร์มกรอกมือใช้ (lib/tax.js)
    // ใบที่ออกจากบริษัทเดียวกันจึงคิดภาษีเหมือนกันเสมอ ไม่ว่าจะกรอกเองหรือให้ AI ร่าง
    // ค่าที่ผู้ใช้พิมพ์มาเองยังชนะค่าตั้งต้นได้ เผื่องานที่ตกลงกันเป็นกรณีพิเศษ
    const companyVat = defaultVatFor(company);
    const vatFromCompany = draft.vatMode == null;
    const companyWithholding = company?.withholdingRate == null ? null : Number(company.withholdingRate);

    // สายธุรกิจ: เชื่อโมเดลก่อน ถ้าโมเดลไม่ตอบค่อยเดาจากคำในรายการ
    // (ตัวเดาเป็นฟังก์ชันธรรมดา อธิบายได้ว่าจับคำไหน — ดู lib/business-line.js)
    const guess = detectBusinessLine({ items: draft.items, notes: draft.notes, terms: draft.terms });
    const businessLine = draft.businessLine ?? (guess.confident ? guess.line : null);

    return ok({
      draft: {
        ...draft,
        companyId: company?.id ?? null,
        companyCode: company?.code ?? null,
        companyName: company?.name ?? null,
        vatMode: draft.vatMode ?? companyVat.vatMode,
        vatRate: draft.vatMode ? (draft.vatRate ?? Number(company?.vatRate ?? 0)) : companyVat.vatRate,
        withholdingRate: draft.withholdingRate ?? companyWithholding,
        terms: draft.terms ?? company?.quotationTerms ?? null,
        vatFromCompany,
        businessLine,
        // บอกที่มาให้คนตรวจรู้ว่าควรเชื่อแค่ไหน
        businessLineSource: draft.businessLine ? 'ai' : guess.confident ? 'keyword' : null,
        businessLineMatched: draft.businessLine ? [] : guess.matched.slice(0, 4),
      },
      warnings: [
        ...draftWarnings(draft),
        ...(businessLine ? [] : ['ยังระบุสายธุรกิจไม่ได้ — เลือกเองก่อนสร้าง ไม่งั้นใบนี้จะไม่ขึ้นในรายการเปิดงานของธุรกิจไหนเลย']),
      ],
      model: model.id,
    });
  } catch (err) {
    return routeError('[api/sales/ai-draft POST]', err);
  }
}

export const maxDuration = 120;
