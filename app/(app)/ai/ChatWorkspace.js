'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import * as Icons from 'lucide-react';
import {
  Bot,
  CircleStop,
  Copy,
  FileText,
  FileUp,
  ImagePlus,
  Loader2,
  MessageSquarePlus,
  Menu,
  Pencil,
  Pin,
  PinOff,
  RefreshCw,
  SendHorizontal,
  Sparkles,
  Trash2,
  TriangleAlert,
  User,
  X,
} from 'lucide-react';
import { FileType2, Printer } from 'lucide-react';
import ChatMarkdown from '@/components/ChatMarkdown';
import SlipViewer from '@/components/SlipViewer';
import { timeAgoTh } from '@/lib/thai';

/**
 * ชนิดไฟล์ที่ปุ่ม "แนบไฟล์เอกสาร" รับ — PDF + ไฟล์ Office/ข้อความ รวมเป็นชุดเดียว
 *
 * ตรงกับ ATTACHMENT_TYPES.files + .documents ใน lib/ai/providers.js ซึ่งเป็นตัวตรวจ
 * จริงฝั่งเซิร์ฟเวอร์ — เขียนซ้ำที่นี่เพราะ import ข้ามมาไม่ได้ (ไฟล์นั้นมี dynamic
 * import ของ lib/settings ซึ่งลาก Prisma เข้าบันเดิลของเบราว์เซอร์แล้วบิลด์ล้ม)
 *
 * ค่านี้มีผลแค่ "กล่องเลือกไฟล์กรองอะไรให้" ถ้าหลุดไม่ตรงกัน เซิร์ฟเวอร์ยังตีกลับอยู่ดี
 */
const FILE_ACCEPT = [
  'application/pdf',
  '.docx,.xlsx,.txt,.md,.csv,.tsv,.rtf,.doc,.json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain,text/markdown,text/csv,application/rtf',
].join(',');

/**
 * The whole chat app: conversation rail on the left, thread on the right.
 *
 * Streaming is read straight off the SSE body rather than through a library —
 * the wire format is three JSON shapes (delta / error / done) and a reader loop
 * is shorter than the adapter would be. The in-flight reply lives in its own
 * `streamingText` state instead of being pushed into `messages`, so an abort
 * or an error never leaves a half-written bubble in the persisted list.
 */
export default function ChatWorkspace({ models, hasProvider, storeMode, starters, userName }) {
  const [conversations, setConversations] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [model, setModel] = useState(
    () => models.find((m) => m.available && m.default)?.id ?? models.find((m) => m.available)?.id ?? models[0]?.id
  );
  const [streamingText, setStreamingText] = useState('');
  /** เครื่องมือค้นข้อมูลที่ AI กำลังเรียกอยู่ เช่น "ค้นเอกสารขาย…" */
  const [toolStatus, setToolStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [railOpen, setRailOpen] = useState(false);

  // ไฟล์ที่อัปโหลดแล้วแต่ยังไม่ได้กดส่ง — ค้างอยู่เหนือช่องพิมพ์จนกว่าจะส่งหรือกดเอาออก
  const [pending, setPending] = useState([]);
  const [uploading, setUploading] = useState(false);
  // โหมดสร้างภาพ: ข้อความที่พิมพ์กลายเป็นคำสั่งวาดภาพแทนคำถาม
  const [imageMode, setImageMode] = useState(false);

  const abortRef = useRef(null);
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const imageInputRef = useRef(null);
  // ปุ่มแนบไฟล์เอกสารมีปุ่มเดียว รับทั้ง PDF และไฟล์ Office/ข้อความ
  const fileInputRef = useRef(null);

  // ---- load the conversation rail -----------------------------------------
  const loadConversations = useCallback(async () => {
    try {
      const res = await fetch('/api/ai/conversations');
      if (!res.ok) return;
      const data = await res.json();
      setConversations(data.conversations ?? []);
    } catch {
      /* the rail is not worth a toast */
    }
  }, []);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  // ---- load one thread -----------------------------------------------------
  async function openConversation(id) {
    if (busy) stop();
    setActiveId(id);
    setRailOpen(false);
    setStreamingText('');
    setPending([]);
    setLoadingThread(true);
    try {
      const res = await fetch(`/api/ai/conversations/${id}`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      setMessages(data.messages ?? []);
      if (data.conversation?.model) setModel(data.conversation.model);
    } catch {
      toast.error('เปิดการสนทนาไม่สำเร็จ');
      setMessages([]);
    } finally {
      setLoadingThread(false);
    }
  }

  function startNewChat() {
    if (busy) stop();
    setActiveId(null);
    setMessages([]);
    setStreamingText('');
    setPending([]);
    setRailOpen(false);
    inputRef.current?.focus();
  }

  /**
   * รหัสบทสนทนาที่ใช้งานอยู่ สร้างใหม่ให้ถ้ายังไม่มี
   *
   * ต้องมีก่อนอัปโหลดไฟล์ ไม่ใช่แค่ก่อนส่งข้อความ — key ของไฟล์ฝัง conversationId
   * ไว้เพื่อใช้ตัดสินสิทธิ์และเพื่อให้ลบยกห้องได้ในทีเดียว
   */
  const ensureConversation = useCallback(async () => {
    if (activeId) return activeId;
    const res = await fetch('/api/ai/conversations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? 'สร้างการสนทนาไม่สำเร็จ');
    setActiveId(data.conversation.id);
    return data.conversation.id;
  }, [activeId, model]);

  // ---- attachments ---------------------------------------------------------
  async function uploadFiles(fileList) {
    const files = Array.from(fileList ?? []);
    if (files.length === 0) return;

    setUploading(true);
    try {
      const conversationId = await ensureConversation();
      for (const file of files) {
        const form = new FormData();
        form.append('file', file);
        form.append('conversationId', conversationId);
        form.append('model', model);

        const res = await fetch('/api/ai/attachments', { method: 'POST', body: form });
        const data = await res.json();
        if (!res.ok) {
          toast.error(data.error ?? `อัปโหลด ${file.name} ไม่สำเร็จ`);
          continue;
        }
        setPending((prev) => [...prev, data]);
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setUploading(false);
    }
  }

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, streamingText]);

  // ---- send ----------------------------------------------------------------
  async function send(text) {
    const content = (text ?? input).trim();
    const files = pending;
    if ((!content && files.length === 0) || busy) return;
    if (!hasProvider) {
      toast.error('ยังไม่ได้ตั้งค่า API key ของ AI');
      return;
    }
    if (imageMode) return generate(content);

    setInput('');
    setPending([]);
    setBusy(true);
    setStreamingText('');

    // Optimistic user bubble — the server has already stored it by the time the
    // first delta arrives, so this never desyncs.
    const localUser = {
      id: `local-${Date.now()}`,
      role: 'user',
      content,
      attachments: files,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, localUser]);

    let conversationId = activeId;
    try {
      if (!conversationId) conversationId = await ensureConversation();

      const controller = new AbortController();
      abortRef.current = controller;

      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversationId, content, model, attachments: files }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? 'เรียกผู้ช่วย AI ไม่สำเร็จ');
      }

      let answer = '';
      let failed = null;

      for await (const payload of readSse(res, controller.signal)) {
        if (payload.delta) {
          answer += payload.delta;
          setStreamingText(answer);
          setToolStatus('');
        }
        if (payload.status) setToolStatus(payload.status);
        // ระบบสลับโมเดลให้เอง (เช่น โมเดลหลักถูกบล็อกตามพื้นที่) — บอกให้รู้ ไม่ใช่ error
        if (payload.notice) toast(payload.notice, { icon: 'ℹ️' });
        if (payload.error) failed = payload.error;
        if (payload.done) break;
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `done-${Date.now()}`,
          role: 'assistant',
          content: answer || `⚠️ ${failed ?? 'ไม่ได้รับคำตอบ'}`,
          model,
          errorMessage: failed,
          createdAt: new Date().toISOString(),
        },
      ]);
      setStreamingText('');
      loadConversations();
    } catch (err) {
      if (err?.name === 'AbortError') {
        // Keep whatever was generated before the user pressed หยุด.
        if (streamingText) {
          setMessages((prev) => [
            ...prev,
            { id: `stopped-${Date.now()}`, role: 'assistant', content: streamingText, createdAt: new Date().toISOString() },
          ]);
        }
        setStreamingText('');
        loadConversations();
      } else {
        toast.error(err.message);
        setStreamingText('');
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
      setToolStatus('');
    }
  }

  /**
   * สร้างภาพจากคำสั่ง
   *
   * ไม่ใช่การสตรีม — ปลายทางคืนภาพมาทั้งก้อนเมื่อวาดเสร็จ ระหว่างรอจึงโชว์จุดกระพริบ
   * เหมือนตอนรอคำตอบ เพื่อให้สองโหมดรู้สึกเป็นระบบเดียวกัน
   */
  async function generate(text) {
    const prompt = (text ?? input).trim();
    if (!prompt || busy) return;

    setInput('');
    setBusy(true);
    setMessages((prev) => [
      ...prev,
      { id: `local-${Date.now()}`, role: 'user', content: `🎨 สร้างภาพ: ${prompt}`, createdAt: new Date().toISOString() },
    ]);

    try {
      const conversationId = await ensureConversation();
      const controller = new AbortController();
      abortRef.current = controller;

      const res = await fetch('/api/ai/image', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversationId, prompt }),
        signal: controller.signal,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'สร้างภาพไม่สำเร็จ');

      setMessages((prev) => [...prev, data.message]);
      if (data.error) toast.error(data.error);
      loadConversations();
    } catch (err) {
      if (err?.name !== 'AbortError') toast.error(err.message);
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  }

  function stop() {
    abortRef.current?.abort();
  }

  async function regenerate() {
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    setMessages((prev) => {
      const idx = prev.map((m) => m.role).lastIndexOf('assistant');
      return idx === -1 ? prev : prev.slice(0, idx);
    });
    await send(lastUser.content);
  }

  // ---- rail actions --------------------------------------------------------
  async function renameConversation(id, currentTitle) {
    const title = prompt('ตั้งชื่อการสนทนา', currentTitle);
    if (title == null) return;
    await fetch(`/api/ai/conversations/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title }),
    });
    loadConversations();
  }

  async function togglePin(id, isPinned) {
    await fetch(`/api/ai/conversations/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ isPinned: !isPinned }),
    });
    loadConversations();
  }

  async function removeConversation(id, title) {
    if (!confirm(`ลบการสนทนา "${title}"?`)) return;
    await fetch(`/api/ai/conversations/${id}`, { method: 'DELETE' });
    if (id === activeId) startNewChat();
    loadConversations();
    toast.success('ลบการสนทนาแล้ว');
  }

  const activeModel = models.find((m) => m.id === model);
  const can = activeModel?.capabilities ?? { vision: false, files: false, image: false };
  const isEmpty = messages.length === 0 && !streamingText;

  // สลับไปโมเดลที่ทำไม่ได้แล้วต้องไม่ค้างอยู่ในโหมดสร้างภาพ ไม่งั้นกดส่งแล้วเจอ error
  // ทั้งที่หน้าจอยังบอกว่าอยู่โหมดวาดภาพ
  useEffect(() => {
    if (!can.image) setImageMode(false);
  }, [can.image]);

  return (
    <div className="flex h-[calc(100dvh-3.5rem-3rem)] -m-4 sm:-m-6 border-t border-[var(--color-line)]">
      {/* ---------- conversation rail ---------- */}
      <div
        className={`fixed inset-0 z-20 bg-slate-900/40 lg:hidden ${railOpen ? '' : 'hidden'}`}
        onClick={() => setRailOpen(false)}
      />
      <aside
        className={`fixed lg:static inset-y-0 start-0 z-30 w-64 shrink-0 flex flex-col
                    bg-[var(--color-surface)] border-e border-[var(--color-line)]
                    ${railOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'} transition-transform`}
      >
        <div className="p-3">
          <button className="btn btn-primary w-full" onClick={startNewChat}>
            <MessageSquarePlus size={16} /> เริ่มการสนทนาใหม่
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-3">
          {conversations.length === 0 ? (
            <p className="px-2 py-6 text-xs text-center text-[var(--color-ink-muted)]">
              ยังไม่มีประวัติการสนทนา
            </p>
          ) : (
            <ul className="space-y-0.5">
              {conversations.map((c) => (
                <li key={c.id} className="group relative">
                  <button
                    onClick={() => openConversation(c.id)}
                    className={`w-full text-start px-2.5 py-2 rounded-lg pe-16 transition-colors ${
                      c.id === activeId
                        ? 'bg-[var(--color-brand-soft)] text-[var(--color-brand)]'
                        : 'hover:bg-[var(--color-surface-muted)]'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      {c.isPinned ? <Pin size={11} className="shrink-0" /> : null}
                      <span className="block text-sm truncate">{c.title}</span>
                    </span>
                    <span className="block text-[0.6875rem] text-[var(--color-ink-muted)]">
                      {c.messageCount} ข้อความ · {timeAgoTh(c.updatedAt)}
                    </span>
                  </button>

                  <span className="absolute end-1.5 top-2 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                    <RailAction icon={c.isPinned ? PinOff : Pin} label="ปักหมุด" onClick={() => togglePin(c.id, c.isPinned)} />
                    <RailAction icon={Pencil} label="เปลี่ยนชื่อ" onClick={() => renameConversation(c.id, c.title)} />
                    <RailAction icon={Trash2} label="ลบ" danger onClick={() => removeConversation(c.id, c.title)} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="px-3 py-2.5 border-t border-[var(--color-line)]">
          <p className="text-[0.6875rem] text-[var(--color-ink-muted)] leading-relaxed">
            ประวัติเก็บบน{' '}
            <span className="font-medium">
              {storeMode === 'd1' ? 'Cloudflare D1' : 'MySQL (สำรอง)'}
            </span>
            <br />
            เห็นได้เฉพาะบัญชีของคุณเท่านั้น
          </p>
        </div>
      </aside>

      {/* ---------- thread ---------- */}
      <section className="flex-1 min-w-0 flex flex-col bg-[var(--color-page)]">
        <div className="h-12 shrink-0 flex items-center gap-2 px-3 sm:px-4 border-b border-[var(--color-line)] bg-[var(--color-surface)]">
          <button className="btn btn-ghost btn-sm px-2 lg:hidden" onClick={() => setRailOpen(true)} aria-label="เปิดรายการสนทนา">
            <Menu size={16} />
          </button>

          <select
            className="select h-8 py-0 text-sm w-56"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            disabled={busy}
          >
            {(() => {
              const option = (m) => (
                <option key={m.id} value={m.id} disabled={!m.available}>
                  {m.label}
                  {m.available ? '' : ' (ยังไม่ได้ตั้งค่า)'}
                </option>
              );
              const routed = models.filter((m) => m.provider === 'router');
              if (routed.length === 0) return models.map(option);
              // แยกกลุ่มให้เห็นว่าตัวไหนวิ่งผ่าน 9router ตัวไหนเรียกผู้ให้บริการตรง
              return (
                <>
                  <optgroup label="9router">{routed.map(option)}</optgroup>
                  <optgroup label="Grok / Gemini">
                    {models.filter((m) => m.provider !== 'router').map(option)}
                  </optgroup>
                </>
              );
            })()}
          </select>

          {activeModel?.description ? (
            <span className="hidden md:block text-xs text-[var(--color-ink-muted)] truncate">
              {activeModel.description}
            </span>
          ) : null}
        </div>

        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl w-full px-4 py-6">
            {!hasProvider ? (
              <div className="card border-[var(--color-warn)]/30 mb-5">
                <div className="card-body flex gap-3 text-sm">
                  <TriangleAlert size={18} className="text-[var(--color-warn)] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium">ยังใช้งาน AI ไม่ได้</p>
                    <p className="mt-1 text-[var(--color-ink-soft)] leading-relaxed">
                      ใส่ <code>XAI_API_KEY</code> (Grok) หรือ <code>GEMINI_API_KEY</code> (Gemini)
                      ในไฟล์ <code>.env</code> แล้วรีสตาร์ทเซิร์ฟเวอร์ ระบบรองรับทั้งสองค่าย
                      และสลับโมเดลได้จากเมนูด้านบน
                    </p>
                  </div>
                </div>
              </div>
            ) : null}

            {isEmpty && !loadingThread ? (
              <div className="pt-6">
                <div className="flex flex-col items-center text-center gap-2 mb-8">
                  <span className="w-12 h-12 rounded-xl bg-[var(--color-brand-soft)] text-[var(--color-brand)] grid place-items-center">
                    <Bot size={24} />
                  </span>
                  <h2 className="text-lg font-bold">สวัสดีครับคุณ{(userName ?? '').split(' ')[0]}</h2>
                  <p className="text-sm text-[var(--color-ink-soft)] max-w-md">
                    ผมคือผู้ช่วยออฟฟิศ ถามเรื่องวันลา วันหยุด งานในระบบ
                    หรือให้ช่วยร่างข้อความและสรุปข้อมูลได้เลย
                  </p>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  {starters.map((s) => {
                    const Icon = Icons[s.icon] ?? Icons.Sparkles;
                    return (
                      <button
                        key={s.title}
                        onClick={() => send(s.prompt)}
                        disabled={!hasProvider}
                        className="card text-start p-3.5 hover:border-[var(--color-brand)] transition-colors disabled:opacity-50"
                      >
                        <span className="flex items-center gap-2 text-sm font-medium">
                          <Icon size={16} className="text-[var(--color-brand)]" />
                          {s.title}
                        </span>
                        <span className="block mt-1 text-xs text-[var(--color-ink-muted)] line-clamp-2">
                          {s.prompt}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {loadingThread ? (
              <div className="space-y-4">
                <div className="skeleton h-16 w-2/3" />
                <div className="skeleton h-24 w-full" />
              </div>
            ) : null}

            <div className="space-y-5">
              {messages.map((m) => (
                <Bubble key={m.id} message={m} />
              ))}

              {streamingText ? (
                <Bubble message={{ role: 'assistant', content: streamingText }} streaming />
              ) : null}

              {busy && !streamingText ? (
                <div className="flex gap-3">
                  <Avatar role="assistant" />
                  <div className="flex items-center gap-1 pt-2.5">
                    {[0, 150, 300].map((delay) => (
                      <span
                        key={delay}
                        className="w-1.5 h-1.5 rounded-full bg-[var(--color-ink-muted)] animate-bounce"
                        style={{ animationDelay: `${delay}ms` }}
                      />
                    ))}
                    {toolStatus ? (
                      <span className="ms-2 text-xs text-[var(--color-ink-muted)]">🔎 {toolStatus}</span>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>

            <div ref={bottomRef} />
          </div>
        </div>

        {/* ---------- composer ---------- */}
        <div className="shrink-0 border-t border-[var(--color-line)] bg-[var(--color-surface)]">
          <div className="mx-auto max-w-3xl w-full px-4 py-3">
            {pending.length > 0 || uploading ? (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                {pending.map((file) => (
                  <PendingChip
                    key={file.key}
                    file={file}
                    onRemove={() => setPending((prev) => prev.filter((f) => f.key !== file.key))}
                  />
                ))}
                {uploading ? (
                  <span className="inline-flex items-center gap-1.5 text-xs text-[var(--color-ink-muted)]">
                    <Loader2 size={13} className="animate-spin" /> กำลังอัปโหลด…
                  </span>
                ) : null}
              </div>
            ) : null}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
              className="flex items-end gap-2"
            >
              {/* ปุ่มแนบไฟล์และสร้างภาพ อยู่ติดช่องพิมพ์ตามที่ผู้ใช้ขอ
                  แต่ละปุ่มขึ้นกับความสามารถของโมเดลที่เลือก — Grok อ่าน PDF ไม่ได้
                  ปุ่มจึงเทาและบอกเหตุผลไว้ที่ title แทนที่จะหายไปเฉย ๆ */}
              <div className="flex items-center gap-0.5 pb-0.5">
                <ComposerTool
                  icon={ImagePlus}
                  label="แนบรูปภาพเพื่อวิเคราะห์"
                  disabled={!hasProvider || busy || uploading || !can.vision}
                  reason={can.vision ? null : 'โมเดลที่เลือกอ่านรูปภาพไม่ได้'}
                  onClick={() => imageInputRef.current?.click()}
                />
{/**
                 * ปุ่มแนบไฟล์เอกสาร — ปุ่มเดียวรับทั้ง PDF และ Word/Excel/ข้อความ
                 *
                 * เดิมแยกเป็นสองปุ่มตามวิธีที่ระบบจัดการเบื้องหลัง (PDF ส่งให้โมเดลอ่านเอง
                 * ส่วนไฟล์ Office ระบบแกะเป็นข้อความก่อน) ซึ่งเป็นรายละเอียดภายในที่
                 * คนใช้ไม่ควรต้องรู้ — คนที่มีไฟล์อยู่ในมือคิดแค่ว่า "แนบไฟล์" ไม่ได้คิดว่า
                 * ไฟล์ของตัวเองเข้าข่ายปุ่มไหน
                 *
                 * ไม่ปิดปุ่มเมื่อโมเดลอ่าน PDF ไม่ได้ เพราะไฟล์เอกสารอื่นยังใช้ได้อยู่ —
                 * ถ้าเลือก PDF มาจริง เซิร์ฟเวอร์จะตีกลับพร้อมบอกให้เปลี่ยนโมเดล
                 * (validateAttachment ใน lib/ai/attachments.js)
                 */}
                <ComposerTool
                  icon={FileUp}
                  label={
                    can.files
                      ? 'แนบไฟล์เอกสาร (PDF, Word, Excel, .txt, .csv)'
                      : 'แนบไฟล์เอกสาร (Word, Excel, .txt, .csv) — โมเดลนี้อ่าน PDF ไม่ได้'
                  }
                  disabled={!hasProvider || busy || uploading}
                  onClick={() => fileInputRef.current?.click()}
                />
                <ComposerTool
                  icon={Sparkles}
                  label={imageMode ? 'ออกจากโหมดสร้างภาพ' : 'สร้างภาพจากคำสั่ง'}
                  active={imageMode}
                  disabled={!hasProvider || busy || !can.image}
                  reason={can.image ? null : 'โมเดลที่เลือกสร้างภาพไม่ได้ — เปลี่ยนเป็น Gemini'}
                  onClick={() => {
                    setImageMode((v) => !v);
                    inputRef.current?.focus();
                  }}
                />
              </div>

              <input
                ref={imageInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/heic,image/heif"
                multiple
                hidden
                onChange={(e) => {
                  uploadFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              {/* รายการชนิดไฟล์มาจากตารางเดียวกับที่เซิร์ฟเวอร์ใช้ตรวจ — เพิ่มชนิดใหม่
                  ที่ ATTACHMENT_TYPES แล้วกล่องเลือกไฟล์เห็นเองโดยไม่ต้องมาแก้ที่นี่ */}
              <input
                ref={fileInputRef}
                type="file"
                accept={FILE_ACCEPT}
                multiple
                hidden
                onChange={(e) => {
                  uploadFiles(e.target.files);
                  e.target.value = '';
                }}
              />

              <textarea
                ref={inputRef}
                className={`textarea min-h-11 max-h-48 py-2.5 ${
                  imageMode ? 'border-[var(--color-brand)]' : ''
                }`}
                rows={1}
                placeholder={
                  imageMode
                    ? 'อธิบายภาพที่ต้องการ… เช่น โลโก้ร้านอาหารไทยสไตล์มินิมอล'
                    : 'พิมพ์คำถาม… (Enter ส่ง, Shift+Enter ขึ้นบรรทัดใหม่)'
                }
                value={input}
                disabled={!hasProvider}
                onChange={(e) => {
                  setInput(e.target.value);
                  e.target.style.height = 'auto';
                  e.target.style.height = `${Math.min(192, e.target.scrollHeight)}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
              />

              {busy ? (
                <button type="button" className="btn btn-secondary h-11" onClick={stop}>
                  <CircleStop size={16} /> หยุด
                </button>
              ) : (
                <>
                  {messages.length > 0 ? (
                    <button
                      type="button"
                      className="btn btn-ghost h-11 px-2.5"
                      onClick={regenerate}
                      title="สร้างคำตอบใหม่"
                    >
                      <RefreshCw size={16} />
                    </button>
                  ) : null}
                  <button
                    type="submit"
                    className="btn btn-primary h-11"
                    disabled={(!input.trim() && pending.length === 0) || !hasProvider || uploading}
                  >
                    {imageMode ? <Sparkles size={16} /> : <SendHorizontal size={16} />}
                    <span className="hidden sm:inline">{imageMode ? 'สร้างภาพ' : 'ส่ง'}</span>
                  </button>
                </>
              )}
            </form>

            <p className="mt-1.5 text-[0.6875rem] text-[var(--color-ink-muted)] text-center">
              {imageMode
                ? 'โหมดสร้างภาพ — ภาพที่ได้เก็บไว้ในห้องแชทนี้ และถูกลบเมื่อลบประวัติการสนทนา'
                : 'ผู้ช่วย AI อาจให้ข้อมูลคลาดเคลื่อน — ตรวจสอบตัวเลขสำคัญกับหน้าที่เกี่ยวข้องก่อนใช้งานจริง'}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}

function RailAction({ icon: Icon, label, onClick, danger }) {
  return (
    <button
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`p-1 rounded hover:bg-[var(--color-surface-muted)] ${
        danger ? 'text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]' : 'text-[var(--color-ink-muted)]'
      }`}
    >
      <Icon size={13} />
    </button>
  );
}

/** ปุ่มเครื่องมือข้างช่องพิมพ์ — แนบรูป · แนบ PDF · สร้างภาพ */
function ComposerTool({ icon: Icon, label, onClick, disabled, active, reason }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={reason ?? label}
      aria-label={label}
      aria-pressed={active ? 'true' : undefined}
      className={`w-9 h-9 grid place-items-center rounded-lg transition-colors disabled:opacity-40
                  disabled:cursor-not-allowed ${
                    active
                      ? 'bg-[var(--color-brand-soft)] text-[var(--color-brand)]'
                      : 'text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-muted)] hover:text-[var(--color-ink)]'
                  }`}
    >
      <Icon size={18} />
    </button>
  );
}

/** ไฟล์ที่อัปโหลดแล้วรอกดส่ง */
function PendingChip({ file, onRemove }) {
  const isImage = file.mimeType?.startsWith('image/');
  return (
    <span className="inline-flex items-center gap-2 ps-1 pe-1.5 py-1 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-muted)]">
      {isImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={file.url} alt={file.name} className="w-8 h-8 rounded object-cover" />
      ) : (
        <span className="w-8 h-8 rounded grid place-items-center bg-[var(--color-danger-soft)] text-[var(--color-danger)]">
          <FileText size={15} />
        </span>
      )}
      <span className="max-w-[9rem] truncate text-xs">{file.name}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`เอา ${file.name} ออก`}
        className="p-0.5 rounded text-[var(--color-ink-muted)] hover:text-[var(--color-danger)]"
      >
        <X size={13} />
      </button>
    </span>
  );
}

/**
 * ไฟล์แนบที่อยู่ในข้อความแล้ว
 *
 * รูป (ทั้งที่ผู้ใช้แนบมาและที่ AI สร้างให้) กดแล้วเปิดดูในกล่องซ้อนบนหน้าเดิม
 * ไม่ใช่เด้งไปแท็บใหม่ — ภาพที่เพิ่งสร้างมักต้องดูใหญ่ ๆ แล้วสั่งแก้ต่อในบทสนทนาเดิม
 * การหลุดไปอีกแท็บทำให้ต้องกดกลับมาทุกครั้ง ใช้ตัวดูไฟล์ตัวเดียวกับใบเสร็จและสลิป
 * (มีปุ่มเต็มจอ · ดาวน์โหลด · ปิด และเลื่อนดูหลายรูปต่อกันได้ในตัว)
 */
function AttachmentList({ files, onDark, spaced = true }) {
  const [preview, setPreview] = useState(null);
  if (!files?.length) return null;

  const images = files.filter((f) => f.mimeType?.startsWith('image/'));

  return (
    <div className={`flex flex-wrap gap-2 ${spaced ? 'mb-2' : ''}`}>
      {preview ? (
        <SlipViewer
          files={images.map((f) => ({ url: f.url, fileName: f.name, mimeType: f.mimeType }))}
          startIndex={Math.max(images.findIndex((f) => f.key === preview), 0)}
          label="รูปภาพ"
          onClose={() => setPreview(null)}
        />
      ) : null}

      {files.map((file) =>
        file.mimeType?.startsWith('image/') ? (
          <button
            key={file.key}
            type="button"
            onClick={() => setPreview(file.key)}
            title={`${file.name} — กดเพื่อดูขนาดเต็ม`}
            className="rounded-lg"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={file.url}
              alt={file.name}
              className="max-h-64 max-w-full rounded-lg border border-[var(--color-line)] object-contain bg-[var(--color-surface)] cursor-zoom-in"
            />
          </button>
        ) : (
          <a
            key={file.key}
            href={file.url}
            target="_blank"
            rel="noreferrer"
            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs border ${
              onDark ? 'border-white/30 text-white hover:bg-white/10' : 'border-[var(--color-line)] hover:bg-[var(--color-surface-muted)]'
            }`}
          >
            <FileText size={13} /> <span className="max-w-[12rem] truncate">{file.name}</span>
          </a>
        )
      )}
    </div>
  );
}

function Avatar({ role }) {
  const assistant = role === 'assistant';
  return (
    <span
      className={`w-7 h-7 rounded-lg grid place-items-center shrink-0 ${
        assistant
          ? 'bg-[var(--color-brand-soft)] text-[var(--color-brand)]'
          : 'bg-[var(--color-surface-muted)] text-[var(--color-ink-soft)]'
      }`}
    >
      {assistant ? <Bot size={15} /> : <User size={15} />}
    </span>
  );
}

function Bubble({ message, streaming }) {
  const isUser = message.role === 'user';

  return (
    <div className={`flex gap-3 ${isUser ? 'flex-row-reverse' : ''}`}>
      <Avatar role={message.role} />
      <div className={`min-w-0 max-w-[85%] ${isUser ? 'text-end' : ''}`}>
        <div
          className={`inline-block text-start rounded-xl px-3.5 py-2.5 ${
            isUser
              ? 'bg-[var(--color-brand)] text-white'
              : message.errorMessage
                ? 'bg-[var(--color-danger-soft)] border border-[var(--color-danger)]/20'
                : 'bg-[var(--color-surface)] border border-[var(--color-line)]'
          }`}
        >
          <AttachmentList
            files={message.attachments}
            onDark={isUser}
            spaced={Boolean(message.content?.trim())}
          />
          {isUser ? (
            message.content ? (
              <p className="whitespace-pre-wrap text-sm leading-relaxed">{message.content}</p>
            ) : null
          ) : (
            <ChatMarkdown>{message.content}</ChatMarkdown>
          )}
          {streaming ? (
            <span className="inline-block w-1.5 h-4 -mb-0.5 ms-0.5 bg-[var(--color-brand)] animate-pulse" />
          ) : null}
        </div>

        {!isUser && !streaming ? (
          <div className="mt-1 flex items-center gap-2 text-[0.6875rem] text-[var(--color-ink-muted)]">
            {message.model ? <span>{message.model}</span> : null}
            <button
              className="inline-flex items-center gap-1 hover:text-[var(--color-ink)]"
              onClick={() => {
                navigator.clipboard.writeText(message.content);
                toast.success('คัดลอกแล้ว');
              }}
            >
              <Copy size={11} /> คัดลอก
            </button>

            {/* บันทึกคำตอบเป็นเอกสารจริง — ไฟล์ Word เปิดได้ทั้ง Word, Google Docs และ Pages
                ส่วน PDF ใช้กล่องพิมพ์ของเบราว์เซอร์เหมือนใบเสนอราคาและสลิปเงินเดือน
                ซึ่งตัดคำภาษาไทยได้ถูกต้องกว่าตัวแปลงฝั่งเซิร์ฟเวอร์ */}
            <button
              className="inline-flex items-center gap-1 hover:text-[var(--color-ink)]"
              onClick={() => downloadDocument(message.content, 'docx')}
            >
              <FileType2 size={11} /> บันทึกเป็น Word
            </button>
            <button
              className="inline-flex items-center gap-1 hover:text-[var(--color-ink)]"
              onClick={() => printAsPdf(message.content)}
            >
              <Printer size={11} /> พิมพ์ / PDF
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * บันทึกคำตอบเป็นไฟล์เอกสาร
 *
 * ให้เซิร์ฟเวอร์ประกอบไฟล์ .docx จาก Markdown (ดู lib/office.js) แล้วดาวน์โหลด
 * ผ่าน blob — ใช้ลิงก์ตรงไม่ได้เพราะต้องส่งเนื้อหาไปด้วยและเนื้อหายาวเกินจะใส่ใน URL
 */
async function downloadDocument(content, format) {
  const id = toast.loading('กำลังสร้างไฟล์…');
  try {
    const res = await fetch('/api/ai/document', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content, format }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      toast.error(data.error ?? 'สร้างไฟล์ไม่สำเร็จ', { id });
      return;
    }

    const blob = await res.blob();
    const name = fileNameFrom(res.headers.get('content-disposition')) ?? `เอกสาร.${format}`;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success(`บันทึก ${name} แล้ว`, { id });
  } catch {
    toast.error('ติดต่อเซิร์ฟเวอร์ไม่ได้', { id });
  }
}

/** ดึงชื่อไฟล์ภาษาไทยออกจากหัว content-disposition */
function fileNameFrom(header) {
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(header ?? '');
  if (utf8) return decodeURIComponent(utf8[1]);
  const plain = /filename="([^"]+)"/i.exec(header ?? '');
  return plain?.[1] ?? null;
}

/**
 * เปิดกล่องพิมพ์ของเบราว์เซอร์พร้อมเนื้อหาที่จัดหน้าแบบ A4
 *
 * ใช้หน้าต่างใหม่แทนการพิมพ์หน้าปัจจุบัน เพื่อไม่ให้แถบเมนูและรายการแชท
 * ติดไปในกระดาษ และเพื่อให้ผู้ใช้ยังคุยต่อได้ระหว่างสั่งพิมพ์
 */
function printAsPdf(markdown) {
  const win = window.open('', '_blank', 'width=900,height=1000');
  if (!win) {
    toast.error('เบราว์เซอร์บล็อกหน้าต่างใหม่ — อนุญาต pop-up ของเว็บนี้แล้วลองอีกครั้ง');
    return;
  }

  const title = (/^\s*#{1,3}\s+(.+)$/m.exec(markdown)?.[1] ?? 'เอกสาร').trim();
  win.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
  @page { size: A4; margin: 20mm; }
  body { font-family: 'Sarabun', 'Tahoma', sans-serif; font-size: 15px; line-height: 1.8; color: #0f172a; }
  h1 { font-size: 24px; margin: 0 0 16px; }
  h2 { font-size: 19px; margin: 22px 0 8px; }
  h3 { font-size: 16px; margin: 18px 0 6px; }
  p, li { margin: 0 0 8px; }
  table { border-collapse: collapse; width: 100%; margin: 12px 0; }
  th, td { border: 1px solid #c9d2dc; padding: 6px 10px; text-align: left; font-size: 14px; }
  th { background: #eef2f7; }
  hr { border: none; border-top: 1px solid #c9d2dc; margin: 16px 0; }
  code { font-family: Consolas, monospace; background: #f1f5f9; padding: 1px 4px; border-radius: 3px; }
</style></head><body>${markdownToHtml(markdown)}</body></html>`);
  win.document.close();
  win.focus();
  // รอให้เบราว์เซอร์จัดหน้าเสร็จก่อน ไม่งั้นบางเครื่องพิมพ์ออกมาเป็นหน้าว่าง
  setTimeout(() => win.print(), 350);
}

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

/** Markdown ชุดย่อย -> HTML สำหรับหน้าพิมพ์ (ชุดเดียวกับที่ฝั่ง .docx รองรับ) */
function markdownToHtml(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let list = null;
  let table = null;

  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  const closeTable = () => {
    if (table) out.push('</table>');
    table = null;
  };

  const inline = (text) =>
    escapeHtml(text)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');

  for (const raw of lines) {
    const line = raw.trimEnd();

    if (/^\s*\|.*\|\s*$/.test(line)) {
      const cells = line.trim().slice(1, -1).split('|').map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
      closeList();
      if (!table) {
        out.push('<table>');
        table = 'head';
        out.push(`<tr>${cells.map((c) => `<th>${inline(c)}</th>`).join('')}</tr>`);
        continue;
      }
      out.push(`<tr>${cells.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`);
      continue;
    }
    closeTable();

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      closeList();
      const level = Math.min(heading[1].length, 3);
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      if (list !== 'ul') {
        closeList();
        out.push('<ul>');
        list = 'ul';
      }
      out.push(`<li>${inline(line.replace(/^\s*[-*+]\s+/, ''))}</li>`);
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      if (list !== 'ol') {
        closeList();
        out.push('<ol>');
        list = 'ol';
      }
      out.push(`<li>${inline(line.replace(/^\s*\d+[.)]\s+/, ''))}</li>`);
      continue;
    }
    closeList();

    if (/^\s*(---|___|\*\*\*)\s*$/.test(line)) {
      out.push('<hr>');
      continue;
    }
    if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }

  closeList();
  closeTable();
  return out.join('\n');
}

/** Reads `data: {...}` frames off the response body. */
async function* readSse(response, signal) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      if (signal?.aborted) return;
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });

      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        for (const line of frame.split('\n')) {
          if (!line.startsWith('data:')) continue;
          try {
            yield JSON.parse(line.slice(5).trim());
          } catch {
            /* ignore a malformed frame rather than killing the stream */
          }
        }
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}
