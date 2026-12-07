import { prisma } from '@/lib/db';
import { verifyWarrantySig, hasWarrantyPage, CLAIM_STATUS } from '@/lib/warranty';
import { formatDateTh } from '@/lib/thai';
import { isUuid } from '@/lib/json';
import { SALES_DOC_TYPES } from '@/lib/tax';
import ClaimForm from './ClaimForm';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'ใบรับประกันสินค้า',
  robots: { index: false, follow: false }, // ลิงก์ส่วนตัวของลูกค้า ไม่ให้ค้นเจอ
};

/**
 * หน้าที่ลูกค้าเปิดจาก QR บนใบเสร็จ — ไม่ต้องล็อกอิน
 *
 * แสดงบิล (ไม่มีราคา — ไม่จำเป็นต่อการเคลม) รูปใบรับประกันที่ร้านแนบไว้ และปุ่มแจ้งเคลม
 * ลิงก์ผิดหรือบิลถูกยกเลิก เห็นข้อความกลาง ๆ ไม่บอกว่ามีบิลอยู่จริงไหม
 */
export default async function WarrantyPage({ params }) {
  const { id, sig } = await params;
  const valid = isUuid(id) && verifyWarrantySig(id, sig);

  const doc = valid
    ? await prisma.salesDocument.findUnique({
        where: { id },
        include: {
          items: { orderBy: { sortOrder: 'asc' }, select: { id: true, name: true, quantity: true, unitLabel: true } },
          warrantyPhotos: { orderBy: { createdAt: 'asc' } },
          warrantyClaims: { orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, status: true, createdAt: true } },
        },
      })
    : null;

  if (!doc || doc.deletedAt || !hasWarrantyPage(doc)) {
    return (
      <main className="min-h-dvh grid place-items-center p-6 bg-[var(--color-page)]">
        <div className="card max-w-md w-full">
          <div className="card-body text-center space-y-2">
            <h1 className="text-lg font-bold">เปิดใบรับประกันนี้ไม่ได้</h1>
            <p className="text-sm text-[var(--color-ink-soft)] leading-relaxed">
              ลิงก์อาจไม่ถูกต้อง หรือบิลนี้ถูกยกเลิกแล้ว
              <br />
              กรุณาติดต่อร้านที่ซื้อสินค้า
            </p>
          </div>
        </div>
      </main>
    );
  }

  const issuer = doc.issuerSnapshot ?? {};
  const shopName = issuer.name ?? issuer.companyName ?? 'ร้านค้า';
  const shopPhone = issuer.phone ?? null;
  const photoSrc = (p) => `/api/public/warranty/${id}/${sig}/photo/${p.id}`;
  const itemName = new Map(doc.items.map((i) => [i.id, i.name]));

  return (
    <main className="min-h-dvh bg-[var(--color-page)] py-6 px-4">
      <div className="mx-auto max-w-lg space-y-4">
        <header className="text-center">
          <p className="text-sm text-[var(--color-ink-muted)]">{shopName}</p>
          <h1 className="text-xl font-bold">ใบรับประกันสินค้า</h1>
          {shopPhone ? (
            <a href={`tel:${shopPhone.replace(/[^0-9+]/g, '')}`} className="text-sm text-[var(--color-brand)]">
              โทรหาร้าน {shopPhone}
            </a>
          ) : null}
        </header>

        <section className="card">
          <div className="card-body space-y-3">
            <div className="flex justify-between gap-3 text-sm">
              <span className="text-[var(--color-ink-muted)]">{SALES_DOC_TYPES[doc.docType]?.labelTh ?? 'บิล'}</span>
              <span className="font-medium tnum">{doc.docNumber}</span>
            </div>
            <div className="flex justify-between gap-3 text-sm">
              <span className="text-[var(--color-ink-muted)]">วันที่ซื้อ</span>
              <span>{formatDateTh(doc.issueDate)}</span>
            </div>
            <div className="border-t border-[var(--color-line)] pt-3">
              <p className="text-sm font-medium mb-1.5">สินค้าในบิล</p>
              <ul className="text-sm space-y-1">
                {doc.items.map((i) => (
                  <li key={i.id} className="flex justify-between gap-3">
                    <span>{i.name}</span>
                    <span className="tnum text-[var(--color-ink-muted)] shrink-0">
                      {Number(i.quantity).toLocaleString('th-TH')} {i.unitLabel}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <h2 className="card-title">รูปใบรับประกัน</h2>
          </div>
          <div className="card-body">
            {doc.warrantyPhotos.length === 0 ? (
              <p className="text-sm text-[var(--color-ink-muted)]">ร้านยังไม่ได้แนบรูปใบรับประกันของบิลนี้ — สอบถามร้านได้</p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {doc.warrantyPhotos.map((p) => (
                  <a key={p.id} href={photoSrc(p)} target="_blank" rel="noreferrer" className="block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photoSrc(p)}
                      alt={p.fileName ?? 'ใบรับประกัน'}
                      className="w-full aspect-[3/4] object-cover rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-muted)]"
                    />
                    {p.itemId && itemName.get(p.itemId) ? (
                      <span className="block mt-1 text-xs text-[var(--color-ink-muted)] truncate">{itemName.get(p.itemId)}</span>
                    ) : null}
                  </a>
                ))}
              </div>
            )}
            <p className="mt-3 text-xs text-[var(--color-ink-muted)] leading-relaxed">
              การรับประกันเป็นไปตามเงื่อนไขของบริษัทผู้ผลิตสินค้า ร้านช่วยประสานงานเคลมให้ — แตะรูปเพื่อดูขนาดเต็ม
            </p>
          </div>
        </section>

        {doc.warrantyClaims.length ? (
          <section className="card">
            <div className="card-body text-sm space-y-1">
              <p className="font-medium">เรื่องเคลมที่แจ้งไว้</p>
              {doc.warrantyClaims.map((c) => (
                <div key={c.id} className="flex justify-between gap-3">
                  <span className="text-[var(--color-ink-muted)]">{formatDateTh(c.createdAt)}</span>
                  <span className={`badge ${CLAIM_STATUS[c.status]?.tone ?? 'badge-neutral'}`}>
                    {CLAIM_STATUS[c.status]?.label ?? c.status}
                  </span>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <ClaimForm documentId={id} sig={sig} />
      </div>
    </main>
  );
}
