'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as Icons from 'lucide-react';
import {
  ChevronRight,
  FolderPlus,
  Upload,
  LoaderCircle,
  Star,
  Share2,
  Trash2,
  Pencil,
  Download,
  Grid3x3,
  List,
  X,
  Link as LinkIcon,
  Users,
  Lock,
  Building2,
  Search,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { uploadToTarget } from '@/lib/upload-client';
import { DRIVE_VIEWS, VISIBILITY, fileKind, KIND_META } from '@/lib/drive';
import { formatFileSize, formatDateTh } from '@/lib/thai';
import ShareDialog from './ShareDialog';

/**
 * ไดรฟ์เอกสาร — แถบมุมมองด้านซ้าย + ตารางไฟล์แบบกริดหรือรายการ
 *
 * ทุกอย่างโหลดผ่าน /api/drive ฝั่ง client เพื่อให้เปลี่ยนโฟลเดอร์/มุมมองแล้วไม่ต้อง
 * โหลดหน้าใหม่ทั้งหน้า — คนใช้ไดรฟ์กดเข้า-ออกโฟลเดอร์ถี่มาก
 *
 * ป้ายบนไอคอนโฟลเดอร์บอกสถานะการแชร์ทันทีโดยไม่ต้องเปิดดู: กุญแจ = ส่วนตัว,
 * คน = แชร์เฉพาะคน, ลิงก์ = มีลิงก์สาธารณะ, ตึก = ทั้งบริษัท
 */
export default function DriveWorkspace({ isAdmin }) {
  const fileInput = useRef(null);
  const [view, setView] = useState('all');
  const [folderId, setFolderId] = useState(null);
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [layout, setLayout] = useState('grid');
  const [uploading, setUploading] = useState(null);
  const [sharing, setSharing] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [previewing, setPreviewing] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ view });
      if (folderId) params.set('folderId', folderId);
      if (q.trim()) params.set('q', q.trim());

      const res = await fetch(`/api/drive?${params}`);
      const body = await res.json();
      if (!res.ok) {
        toast.error(body.error ?? 'โหลดไม่สำเร็จ');
        return;
      }
      setData(body);
    } catch {
      toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    } finally {
      setLoading(false);
    }
  }, [view, folderId, q]);

  useEffect(() => {
    const timer = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, q]);

  function openView(key) {
    setView(key);
    setFolderId(null);
    setQ('');
  }

  // ---- อัปโหลด ----
  async function upload(files) {
    if (!files?.length) return;

    for (const file of files) {
      setUploading({ name: file.name, percent: 0 });
      try {
        const targetRes = await fetch('/api/files/target', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ filename: file.name, contentType: file.type, category: 'general' }),
        });
        const target = await targetRes.json();
        if (!targetRes.ok) {
          toast.error(target.error ?? 'ขอปลายทางอัปโหลดไม่สำเร็จ');
          continue;
        }
        if (file.size > target.maxSizeMb * 1024 * 1024) {
          toast.error(`${file.name} ใหญ่เกิน ${target.maxSizeMb} MB`);
          continue;
        }

        const put = await uploadToTarget(file, target);
        if (!put.ok) {
          toast.error(put.error ?? `อัปโหลด ${file.name} ไม่สำเร็จ`);
          continue;
        }

        const saved = await fetch('/api/drive', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            kind: 'file',
            title: file.name,
            storageKey: target.key,
            mimeType: file.type,
            fileSize: file.size,
            folderId,
          }),
        });
        const savedBody = await saved.json();
        if (!saved.ok) {
          toast.error(savedBody.error ?? 'บันทึกไฟล์ไม่สำเร็จ');
          continue;
        }
        toast.success(`อัปโหลด ${file.name} แล้ว`);
      } finally {
        setUploading(null);
        if (fileInput.current) fileInput.current.value = '';
      }
    }
    load();
  }

  async function createFolder(name) {
    const res = await fetch('/api/drive', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'folder', name, parentId: folderId }),
    });
    const body = await res.json();
    if (!res.ok) {
      toast.error(body.error ?? 'สร้างโฟลเดอร์ไม่สำเร็จ');
      return false;
    }
    toast.success('สร้างโฟลเดอร์แล้ว');
    load();
    return true;
  }

  async function act(node, payload, successMessage) {
    const res = await fetch(`/api/drive/${node.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    if (!res.ok) {
      toast.error(body.error ?? 'ทำรายการไม่สำเร็จ');
      return false;
    }
    if (successMessage) toast.success(successMessage);
    load();
    return true;
  }

  async function remove(node) {
    const name = node.title ?? node.name;
    if (!confirm(`ลบ "${name}"?`)) return;
    const res = await fetch(`/api/drive/${node.id}`, { method: 'DELETE' });
    const body = await res.json();
    if (!res.ok) {
      toast.error(body.error ?? 'ลบไม่สำเร็จ');
      return;
    }
    toast.success('ลบแล้ว');
    load();
  }

  /**
   * กดที่ไฟล์ = เปิดตัวอย่างในหน้าเดียวกัน ไม่ใช่เด้งแท็บใหม่
   *
   * ขอ URL ก่อนแล้วค่อยเปิดกล่อง เพราะทั้งรูป PDF และปุ่มดาวน์โหลดในกล่องล้วนต้องใช้
   * URL เดียวกัน — ขอครั้งเดียวจบ ไม่ต้อง presign ซ้ำตอนกดปุ่มในกล่อง
   */
  async function openFile(node) {
    const res = await fetch(`/api/drive/${node.id}`);
    const body = await res.json();
    if (!res.ok || !body.downloadUrl) {
      toast.error(body.error ?? 'เปิดไฟล์ไม่ได้');
      return;
    }
    setPreviewing({ node, url: body.downloadUrl });
  }

  const views = DRIVE_VIEWS.filter((v) => !v.adminOnly || isAdmin);
  const items = [...(data?.folders ?? []), ...(data?.files ?? [])];

  return (
    <div className="grid gap-5 lg:grid-cols-[13rem_minmax(0,1fr)] items-start">
      {/* ---------- แถบมุมมอง ---------- */}
      <nav className="card lg:sticky lg:top-4">
        <div className="card-body p-2">
          <ul className="space-y-0.5">
            {views.map((v) => {
              const Icon = Icons[v.icon] ?? Icons.Folder;
              const active = view === v.key;
              return (
                <li key={v.key}>
                  <button
                    type="button"
                    onClick={() => openView(v.key)}
                    title={v.hint}
                    className={`w-full flex items-center gap-2 rounded-md px-2.5 py-2 text-sm text-start transition-colors ${
                      active
                        ? 'bg-[var(--color-brand)] text-white font-medium'
                        : 'text-[var(--color-ink-soft)] hover:bg-[var(--color-surface-muted)]'
                    }`}
                  >
                    <Icon size={15} className="shrink-0" />
                    <span className="truncate">{v.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>

          {data?.usage ? (
            <div className="mt-3 pt-3 border-t border-[var(--color-line)] px-2.5 pb-1">
              <p className="text-xs text-[var(--color-ink-muted)]">พื้นที่ที่ใช้</p>
              <p className="text-sm font-medium tnum">{formatFileSize(data.usage.bytes)}</p>
              <p className="text-xs text-[var(--color-ink-muted)]">{data.usage.files} ไฟล์</p>
            </div>
          ) : null}
        </div>
      </nav>

      {/* ---------- เนื้อหา ---------- */}
      <div className="space-y-3 min-w-0">
        {/* แถบเครื่องมือ */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-48">
            <Search
              size={15}
              className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-muted)]"
            />
            <input
              className="input ps-9"
              placeholder="ค้นหาชื่อไฟล์…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            {q ? (
              <button
                className="absolute end-2 top-1/2 -translate-y-1/2 p-1 text-[var(--color-ink-muted)]"
                onClick={() => setQ('')}
                aria-label="ล้างคำค้น"
              >
                <X size={14} />
              </button>
            ) : null}
          </div>

          <button className="btn btn-secondary btn-sm" onClick={() => setCreatingFolder(true)}>
            <FolderPlus size={15} /> โฟลเดอร์ใหม่
          </button>

          <input
            ref={fileInput}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => upload([...(e.target.files ?? [])])}
          />
          <button
            className="btn btn-primary btn-sm"
            onClick={() => fileInput.current?.click()}
            disabled={Boolean(uploading)}
          >
            {uploading ? <LoaderCircle size={15} className="animate-spin" /> : <Upload size={15} />}
            {uploading ? `กำลังอัปโหลด ${uploading.name}` : 'อัปโหลดไฟล์'}
          </button>

          <div className="flex rounded-md border border-[var(--color-line)] overflow-hidden">
            {[
              { key: 'grid', Icon: Grid3x3, label: 'มุมมองกริด' },
              { key: 'list', Icon: List, label: 'มุมมองรายการ' },
            ].map(({ key, Icon, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => setLayout(key)}
                aria-label={label}
                className={`p-2 ${
                  layout === key
                    ? 'bg-[var(--color-brand)] text-white'
                    : 'text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-muted)]'
                }`}
              >
                <Icon size={15} />
              </button>
            ))}
          </div>
        </div>

        {/* breadcrumb */}
        {data?.breadcrumb?.length > 0 ? (
          <nav className="flex items-center gap-1 text-sm flex-wrap">
            <button className="text-[var(--color-brand)]" onClick={() => setFolderId(null)}>
              {views.find((v) => v.key === view)?.label ?? 'ไฟล์ทั้งหมด'}
            </button>
            {data.breadcrumb.map((b, i) => (
              <span key={b.id} className="flex items-center gap-1">
                <ChevronRight size={13} className="text-[var(--color-ink-muted)]" />
                {i === data.breadcrumb.length - 1 ? (
                  <span className="font-medium">{b.name}</span>
                ) : (
                  <button className="text-[var(--color-brand)]" onClick={() => setFolderId(b.id)}>
                    {b.name}
                  </button>
                )}
              </span>
            ))}
          </nav>
        ) : null}

        {/* รายการ */}
        <div className="card">
          <div className="card-body">
            {loading ? (
              <p className="flex items-center gap-2 text-sm text-[var(--color-ink-muted)] py-8 justify-center">
                <LoaderCircle size={16} className="animate-spin" /> กำลังโหลด…
              </p>
            ) : items.length === 0 ? (
              <div className="text-center py-10">
                <p className="text-sm font-medium">
                  {q ? `ไม่พบไฟล์ที่ตรงกับ "${q}"` : 'ยังไม่มีอะไรที่นี่'}
                </p>
                <p className="text-sm text-[var(--color-ink-muted)] mt-1">
                  {view === 'sharedWithMe'
                    ? 'เมื่อมีคนแชร์ไฟล์มาให้ จะขึ้นที่นี่'
                    : 'กดอัปโหลดไฟล์ หรือสร้างโฟลเดอร์เพื่อเริ่มต้น'}
                </p>
              </div>
            ) : layout === 'grid' ? (
              <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {items.map((item) => (
                  <GridTile
                    key={item.id}
                    item={item}
                    onOpen={() => (item.type === 'folder' ? setFolderId(item.id) : openFile(item))}
                    onFavourite={() =>
                      act(item, { action: 'favourite', value: !item.isFavourite })
                    }
                    onShare={() => setSharing(item)}
                    onRename={() => {
                      setRenaming(item);
                      setRenameValue(item.title ?? item.name);
                    }}
                    onDelete={() => remove(item)}
                  />
                ))}
              </div>
            ) : (
              <div className="table-wrap -mx-4 -mb-4">
                <table className="table">
                  <thead>
                    <tr>
                      <th>ชื่อ</th>
                      <th>เจ้าของ</th>
                      <th>การแชร์</th>
                      <th className="num">ขนาด</th>
                      <th>แก้ไขล่าสุด</th>
                      <th style={{ width: '8rem' }} />
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item) => (
                      <ListRow
                        key={item.id}
                        item={item}
                        onOpen={() => (item.type === 'folder' ? setFolderId(item.id) : openFile(item))}
                        onFavourite={() => act(item, { action: 'favourite', value: !item.isFavourite })}
                        onShare={() => setSharing(item)}
                        onRename={() => {
                          setRenaming(item);
                          setRenameValue(item.title ?? item.name);
                        }}
                        onDelete={() => remove(item)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {sharing ? (
        <ShareDialog node={sharing} onClose={() => setSharing(null)} onChanged={load} />
      ) : null}

      {renaming ? (
        <RenameDialog
          value={renameValue}
          onChange={setRenameValue}
          onClose={() => setRenaming(null)}
          onSave={async () => {
            const done = await act(renaming, { name: renameValue }, 'เปลี่ยนชื่อแล้ว');
            if (done) setRenaming(null);
          }}
        />
      ) : null}

      {creatingFolder ? (
        <NewFolderDialog
          parentName={data?.breadcrumb?.at(-1)?.name}
          onClose={() => setCreatingFolder(false)}
          onCreate={createFolder}
        />
      ) : null}

      {previewing ? (
        <PreviewDialog
          node={previewing.node}
          url={previewing.url}
          onClose={() => setPreviewing(null)}
        />
      ) : null}
    </div>
  );
}

// ---------- สร้างโฟลเดอร์ ------------------------------------------------------

/**
 * กล่องสร้างโฟลเดอร์ — แทน prompt() ของเบราว์เซอร์
 *
 * prompt() ใช้ไม่ได้จริงบนหน้าเว็บสมัยใหม่: หน้าตาไม่เข้ากับระบบ บอกไม่ได้ว่าจะสร้าง
 * ในโฟลเดอร์ไหน เตือนชื่อผิดกติกาไม่ได้ และบางเบราว์เซอร์ปิดมันทิ้งไปเลย
 */
function NewFolderDialog({ parentName, onClose, onCreate }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    const done = await onCreate(trimmed);
    setBusy(false);
    if (done) onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 grid place-items-center p-4"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form onSubmit={submit} className="card w-full max-w-sm">
        <div className="card-header">
          <h3 className="card-title flex items-center gap-2">
            <FolderPlus size={16} /> โฟลเดอร์ใหม่
          </h3>
        </div>
        <div className="card-body space-y-3">
          <div className="field mb-0">
            <label className="label" htmlFor="new-folder-name">
              ชื่อโฟลเดอร์
            </label>
            <input
              id="new-folder-name"
              className="input"
              placeholder="เช่น สัญญาปี 2569"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              autoFocus
            />
            <p className="hint">
              {parentName ? `จะถูกสร้างใน "${parentName}"` : 'จะถูกสร้างที่ระดับบนสุดของไดรฟ์คุณ'}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              ยกเลิก
            </button>
            <button className="btn btn-primary btn-sm" disabled={busy || !name.trim()}>
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : <FolderPlus size={14} />}
              สร้างโฟลเดอร์
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

// ---------- ดูตัวอย่างไฟล์ -----------------------------------------------------

/**
 * ดูไฟล์ในหน้าเดียวกัน
 *
 * รูปกับ PDF เปิดจาก presigned URL ตรง ๆ ผ่าน <img>/<iframe> ได้ — สองแท็กนี้ไม่ติด
 * CORS เพราะไม่ใช่ fetch (ต่างจากตอนอัปโหลดที่ต้องมีทางสำรอง ดู lib/upload-client.js)
 *
 * ส่วน Word/Excel/CSV เบราว์เซอร์เปิดเองไม่ได้ จึงให้เซิร์ฟเวอร์แกะข้อความมาให้แทน
 * ผ่าน /api/drive/:id/preview — ไม่ได้ส่งไฟล์ออกไปให้ตัวแสดงผลของเจ้าอื่นเรนเดอร์
 */
function PreviewDialog({ node, url, onClose }) {
  const name = node.title ?? node.name;
  const kind = fileKind(node.mimeType, name);
  const [text, setText] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const inline = kind === 'image' || kind === 'pdf' || kind === 'video' || kind === 'audio';

  useEffect(() => {
    if (inline || kind === 'archive') return;
    setLoading(true);
    fetch(`/api/drive/${node.id}/preview`)
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok: fine, body }) => {
        if (fine) setText(body);
        else setError(body.error ?? 'ดูตัวอย่างไฟล์นี้ไม่ได้');
      })
      .catch(() => setError('ติดต่อเซิร์ฟเวอร์ไม่ได้'))
      .finally(() => setLoading(false));
  }, [node.id, kind, inline]);

  // Esc ปิดกล่อง — คนดูไฟล์ทีละหลายอันจะได้ไม่ต้องเล็งปุ่มกากบาททุกครั้ง
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 grid place-items-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`ดูตัวอย่าง ${name}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="card w-full max-w-4xl max-h-[92dvh] flex flex-col">
        <div className="card-header shrink-0">
          <div className="min-w-0">
            <h3 className="card-title truncate">{name}</h3>
            <p className="text-xs text-[var(--color-ink-muted)]">
              {KIND_META[kind]?.label ?? 'ไฟล์'} · {formatFileSize(Number(node.fileSize ?? 0))}
              {' · '}
              {formatDateTh(node.createdAt)}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary btn-sm"
              download={name}
            >
              <Download size={14} /> ดาวน์โหลด
            </a>
            <button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="ปิด">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="card-body overflow-auto grow bg-[var(--color-surface-muted)]">
          {kind === 'image' ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={name} className="max-w-full mx-auto rounded-lg" />
          ) : kind === 'pdf' ? (
            <iframe src={url} title={name} className="w-full h-[70dvh] rounded-lg bg-white" />
          ) : kind === 'video' ? (
            <video src={url} controls className="max-w-full mx-auto rounded-lg" />
          ) : kind === 'audio' ? (
            <audio src={url} controls className="w-full" />
          ) : loading ? (
            <p className="flex items-center justify-center gap-2 py-10 text-sm text-[var(--color-ink-muted)]">
              <LoaderCircle size={15} className="animate-spin" /> กำลังอ่านเนื้อหาไฟล์…
            </p>
          ) : text ? (
            <>
              <pre className="whitespace-pre-wrap break-words text-sm leading-relaxed font-[inherit] bg-[var(--color-surface)] rounded-lg p-4">
                {text.text}
              </pre>
              {text.truncated ? (
                <p className="hint mt-2">
                  แสดงเฉพาะส่วนต้นของไฟล์ — กดดาวน์โหลดเพื่อดูทั้งหมด
                </p>
              ) : null}
            </>
          ) : (
            <div className="py-10 text-center space-y-3">
              <p className="text-sm text-[var(--color-ink-soft)]">
                {error ?? 'ไฟล์ชนิดนี้ดูตัวอย่างในเบราว์เซอร์ไม่ได้'}
              </p>
              <a href={url} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-sm" download={name}>
                <Download size={14} /> ดาวน์โหลดไปเปิดบนเครื่อง
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- ชิ้นส่วน ----------------------------------------------------------

function ShareBadge({ item }) {
  const hasLink = (item._count?.links ?? 0) > 0;
  const hasShares = (item._count?.shares ?? 0) > 0;

  if (item.visibility === 'company') {
    return <Building2 size={13} className="text-[var(--color-warn)]" aria-label="ทั้งบริษัทเห็น" />;
  }
  if (hasLink) return <LinkIcon size={13} className="text-[var(--color-info)]" aria-label="มีลิงก์สาธารณะ" />;
  if (hasShares) return <Users size={13} className="text-[var(--color-brand)]" aria-label="แชร์เฉพาะคน" />;
  return <Lock size={13} className="text-[var(--color-ink-muted)]" aria-label="ส่วนตัว" />;
}

function GridTile({ item, onOpen, onFavourite, onShare, onRename, onDelete }) {
  const isFolder = item.type === 'folder';
  const kind = isFolder ? null : fileKind(item.mimeType, item.title);
  const meta = kind ? KIND_META[kind] : null;
  const Icon = isFolder ? Icons.Folder : (Icons[meta.icon] ?? Icons.File);
  const name = item.title ?? item.name;

  return (
    <div className="group relative rounded-lg border border-[var(--color-line)] p-3 hover:border-[var(--color-brand)] transition-colors">
      <button type="button" onClick={onOpen} className="block w-full text-start" title={name}>
        <span className="relative block">
          <Icon
            size={44}
            strokeWidth={1.25}
            className={isFolder ? 'text-[var(--color-brand)]' : meta.tone}
            fill={isFolder ? 'currentColor' : 'none'}
          />
          <span className="absolute top-0 start-9">
            <ShareBadge item={item} />
          </span>
          {item.isFavourite ? (
            <Star
              size={13}
              className="absolute top-0 end-0 text-[var(--color-warn)]"
              fill="currentColor"
            />
          ) : null}
        </span>
        <span className="block text-sm font-medium truncate mt-2">{name}</span>
        <span className="block text-xs text-[var(--color-ink-muted)]">
          {isFolder
            ? `${item._count?.documents ?? 0} ไฟล์`
            : formatFileSize(Number(item.fileSize ?? 0))}
          {' · '}
          {formatDateTh(item.createdAt)}
        </span>
      </button>

      <RowActions
        item={item}
        onFavourite={onFavourite}
        onShare={onShare}
        onRename={onRename}
        onDelete={onDelete}
        className="absolute top-1.5 end-1.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 bg-[var(--color-surface)] rounded-md shadow-sm"
      />
    </div>
  );
}

function ListRow({ item, onOpen, onFavourite, onShare, onRename, onDelete }) {
  const isFolder = item.type === 'folder';
  const kind = isFolder ? null : fileKind(item.mimeType, item.title);
  const meta = kind ? KIND_META[kind] : null;
  const Icon = isFolder ? Icons.Folder : (Icons[meta.icon] ?? Icons.File);
  const name = item.title ?? item.name;

  return (
    <tr>
      <td>
        <button type="button" onClick={onOpen} className="flex items-center gap-2 text-start min-w-0">
          <Icon
            size={17}
            className={`shrink-0 ${isFolder ? 'text-[var(--color-brand)]' : meta.tone}`}
            fill={isFolder ? 'currentColor' : 'none'}
          />
          <span className="font-medium truncate">{name}</span>
          {item.isFavourite ? (
            <Star size={12} className="text-[var(--color-warn)] shrink-0" fill="currentColor" />
          ) : null}
        </button>
      </td>
      <td className="text-xs">{item.isOwner ? 'คุณ' : (item.owner?.fullName ?? '-')}</td>
      <td>
        <span className="flex items-center gap-1.5 text-xs">
          <ShareBadge item={item} />
          {VISIBILITY[item.visibility]?.label ?? item.visibility}
        </span>
      </td>
      <td className="num tnum text-xs">
        {isFolder ? `${item._count?.documents ?? 0} ไฟล์` : formatFileSize(Number(item.fileSize ?? 0))}
      </td>
      <td className="text-xs whitespace-nowrap">{formatDateTh(item.createdAt)}</td>
      <td>
        <RowActions
          item={item}
          onFavourite={onFavourite}
          onShare={onShare}
          onRename={onRename}
          onDelete={onDelete}
          className="justify-end"
        />
      </td>
    </tr>
  );
}

function RowActions({ item, onFavourite, onShare, onRename, onDelete, className = '' }) {
  return (
    <div className={`flex items-center gap-0.5 ${className}`}>
      <IconButton onClick={onFavourite} label={item.isFavourite ? 'เอาออกจากรายการโปรด' : 'ปักดาว'}>
        <Star
          size={14}
          className={item.isFavourite ? 'text-[var(--color-warn)]' : ''}
          fill={item.isFavourite ? 'currentColor' : 'none'}
        />
      </IconButton>

      {item.access?.share ? (
        <IconButton onClick={onShare} label="แชร์">
          <Share2 size={14} />
        </IconButton>
      ) : null}

      {item.access?.write ? (
        <>
          <IconButton onClick={onRename} label="เปลี่ยนชื่อ">
            <Pencil size={14} />
          </IconButton>
          <IconButton onClick={onDelete} label="ลบ" danger>
            <Trash2 size={14} />
          </IconButton>
        </>
      ) : null}
    </div>
  );
}

function IconButton({ onClick, label, danger, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`p-1.5 rounded text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-muted)] ${
        danger ? 'hover:text-[var(--color-danger)]' : 'hover:text-[var(--color-ink)]'
      }`}
    >
      {children}
    </button>
  );
}

function RenameDialog({ value, onChange, onClose, onSave }) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 grid place-items-center p-4"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="card w-full max-w-sm">
        <div className="card-header">
          <h3 className="card-title">เปลี่ยนชื่อ</h3>
        </div>
        <div className="card-body space-y-3">
          <input
            className="input"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSave();
            }}
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <button className="btn btn-ghost btn-sm" onClick={onClose}>
              ยกเลิก
            </button>
            <button className="btn btn-primary btn-sm" onClick={onSave}>
              บันทึก
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
