'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Copy, LoaderCircle, PenLine, Printer, RefreshCw, X } from 'lucide-react';
import ContractDoc from '@/components/ContractDoc';
import ContractSignPanel from '@/components/ContractSignPanel';
import { CONTRACT_KINDS } from '@/lib/contract-kinds';
import { callApi } from './shared';

/**
 * สัญญาของใบงานหนึ่งชนิด (สัญญาช่าง / ใบส่งมอบงาน)
 *
 * ยังไม่มี → ออกฉบับ · รอเซ็น → เซ็นบนเครื่องนี้ หรือส่งลิงก์ · เซ็นแล้ว → ดู/พิมพ์ หรือยกเลิก
 */
export default function FilmContractDialog({ job, kind, onClose }) {
  const router = useRouter();
  const spec = CONTRACT_KINDS[kind];
  const current = (job.contracts ?? []).find((c) => c.kind === kind) ?? null;
  const [contract, setContract] = useState(null);
  const [loading, setLoading] = useState(Boolean(current));
  const [link, setLink] = useState(null);
  const [signing, setSigning] = useState(false);
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    if (!current) return;
    callApi(`/api/film/jobs/${job.id}/contracts/${current.id}`, 'GET')
      .then((d) => setContract(d.contract))
      .catch((e) => toast.error(e.message))
      .finally(() => setLoading(false));
  }, [job.id, current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function issue() {
    setBusy('issue');
    try {
      const d = await callApi(`/api/film/jobs/${job.id}/contracts`, 'POST', { kind });
      setContract(d.contract);
      setLink(d.url);
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  }

  async function newLink() {
    setBusy('link');
    try {
      const d = await callApi(`/api/film/jobs/${job.id}/contracts/${contract.id}`, 'PATCH', { action: 'link' });
      setLink(d.url);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  }

  async function copy(url) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('คัดลอกลิงก์แล้ว — ส่งทางไลน์/SMS ให้ผู้เซ็นได้เลย');
    } catch {
      toast('คัดลอกไม่ได้ — กดค้างที่ลิงก์เพื่อคัดลอกเอง');
    }
  }

  async function voidIt() {
    const reason = window.prompt('เหตุผลที่ยกเลิกฉบับนี้ (เช่น ข้อมูลใบงานเปลี่ยน ต้องออกฉบับใหม่)');
    if (!reason?.trim()) return;
    setBusy('void');
    try {
      await callApi(`/api/film/jobs/${job.id}/contracts/${contract.id}`, 'PATCH', { action: 'void', reason });
      toast.success('ยกเลิกฉบับนี้แล้ว');
      setContract(null);
      setLink(null);
      router.refresh();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  }

  const pending = contract?.status === 'pending';
  const signed = contract?.status === 'signed';
  const defaultSigner = spec.signerRole === 'installer' ? job.installerName ?? '' : job.contactPerson || job.customerName || '';

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div className="w-full max-w-4xl max-h-[92dvh] overflow-y-auto rounded-2xl bg-[var(--color-page)] shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <div className="min-w-0">
            <h3 className="font-semibold truncate">
              {spec.label} · {job.jobNumber}
              {signed ? <span className="badge badge-ok ms-2">เซ็นแล้ว</span> : pending ? <span className="badge badge-warn ms-2">รอเซ็น</span> : null}
            </h3>
            <p className="text-xs text-[var(--color-ink-muted)]">{spec.hint}</p>
          </div>
          <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {loading ? (
            <p className="flex items-center justify-center gap-2 py-10 text-sm text-[var(--color-ink-muted)]">
              <LoaderCircle size={16} className="animate-spin" /> กำลังโหลด…
            </p>
          ) : !contract ? (
            <div className="card">
              <div className="card-body space-y-3 text-sm">
                <p>
                  ยังไม่ได้ออก{spec.short}ของงานนี้ — ระบบจะเติมข้อมูลจากใบงาน (ลูกค้า สถานที่ ฟิล์ม ช่าง วันนัด) ลงในแบบสัญญาที่ตั้งไว้ที่เมนู{' '}
                  <Link href="/contracts" className="text-[var(--color-brand)] hover:underline">
                    จัดการ → สัญญา
                  </Link>
                </p>
                {spec.signerRole === 'installer' && !job.installerName ? (
                  <p className="text-[var(--color-warn)]">ใบงานนี้ยังไม่ได้ระบุชื่อช่าง — แก้ใบงานก่อน</p>
                ) : null}
                <button type="button" className="btn btn-primary" onClick={issue} disabled={busy === 'issue'}>
                  {busy === 'issue' ? <LoaderCircle size={16} className="animate-spin" /> : null} ออก{spec.short}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-2 no-print">
                {pending ? (
                  <>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setSigning((v) => !v)}>
                      <PenLine size={14} /> เซ็นบนเครื่องนี้
                    </button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={link ? () => copy(link) : newLink} disabled={busy === 'link'}>
                      {busy === 'link' ? <LoaderCircle size={14} className="animate-spin" /> : <Copy size={14} />} {link ? 'คัดลอกลิงก์ให้เซ็น' : 'สร้างลิงก์ให้เซ็น'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={issue} disabled={busy === 'issue'} title="ดึงข้อมูลใบงานล่าสุดมาออกฉบับใหม่ (ฉบับนี้ถูกยกเลิก)">
                      <RefreshCw size={14} /> ออกฉบับใหม่ตามใบงานล่าสุด
                    </button>
                  </>
                ) : null}
                {signed ? (
                  <>
                    <Link href={`/contracts/${contract.id}`} target="_blank" className="btn btn-secondary btn-sm">
                      <Printer size={14} /> พิมพ์ / บันทึก PDF
                    </Link>
                    <button type="button" className="btn btn-ghost btn-sm text-[var(--color-danger)]" onClick={voidIt} disabled={busy === 'void'}>
                      ยกเลิกฉบับที่เซ็น
                    </button>
                  </>
                ) : null}
              </div>
              {link && pending ? (
                <p className="rounded-lg bg-[var(--color-brand-soft)] px-3 py-2 text-xs break-all no-print">
                  ลิงก์ให้เซ็น (ใช้ได้ 30 วัน · ขอใหม่ได้ ลิงก์เก่าจะใช้ไม่ได้): <span className="font-medium">{link}</span>
                </p>
              ) : null}

              {signing && pending ? (
                <ContractSignPanel
                  defaultName={defaultSigner}
                  signerLabel={spec.signerLabel}
                  submit={async (payload) => {
                    const d = await callApi(`/api/film/jobs/${job.id}/contracts/${contract.id}`, 'PATCH', { action: 'sign', ...payload });
                    if (d.completedJob) toast.success('ลูกค้าเซ็นส่งมอบแล้ว — ปิดงานติดตั้งและเริ่มนับประกันให้แล้ว');
                  }}
                  onDone={async () => {
                    setSigning(false);
                    const d = await callApi(`/api/film/jobs/${job.id}/contracts/${contract.id}`, 'GET');
                    setContract(d.contract);
                    router.refresh();
                  }}
                />
              ) : null}

              <ContractDoc contract={contract} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
