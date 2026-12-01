/**
 * ตรวจว่า API key ของผู้ให้บริการ AI ใช้งานได้จริง
 *
 *   node scripts/check-ai.mjs
 *
 * ยิงคำถามสั้น ๆ ไปจริงหนึ่งครั้งต่อผู้ให้บริการ เพราะการเช็คแค่ว่า "มีค่าใน .env"
 * ไม่ได้บอกว่า key ถูกต้อง หมดอายุ หรือมีสิทธิ์เรียกโมเดลนั้นหรือไม่
 */

import 'dotenv/config';

const PROMPT = 'ตอบสั้นที่สุด: 2+2 เท่ากับเท่าไร';
const line = (label, value) => console.log(`  ${label.padEnd(22)} ${value}`);

console.log('\n=== ตรวจผู้ให้บริการ AI ===\n');

// ---------- xAI (Grok) ----------
console.log('xAI (Grok)');
const xaiKey = process.env.XAI_API_KEY;
if (!xaiKey) {
  line('สถานะ', '· ยังไม่ได้ตั้ง XAI_API_KEY');
} else {
  line('key', `${xaiKey.slice(0, 8)}…${xaiKey.slice(-4)}`);
  for (const model of ['grok-4', 'grok-3-mini']) {
    const started = Date.now();
    try {
      const res = await fetch('https://api.x.ai/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${xaiKey}` },
        body: JSON.stringify({ model, messages: [{ role: 'user', content: PROMPT }], max_tokens: 20 }),
        signal: AbortSignal.timeout(30_000),
      });
      const body = await res.json();
      if (!res.ok) {
        line(model, `✗ HTTP ${res.status} — ${body?.error ?? JSON.stringify(body).slice(0, 100)}`);
      } else {
        const answer = body.choices?.[0]?.message?.content?.trim().slice(0, 40);
        line(model, `✓ ${Date.now() - started} ms — "${answer}"`);
      }
    } catch (err) {
      line(model, `✗ ${err.message}`);
    }
  }
}

// ---------- Google Gemini ----------
console.log('\nGoogle Gemini');
const geminiKey = process.env.GEMINI_API_KEY;
if (!geminiKey) {
  line('สถานะ', '· ยังไม่ได้ตั้ง GEMINI_API_KEY');
} else {
  line('key', `${geminiKey.slice(0, 8)}…${geminiKey.slice(-4)}`);

  for (const model of ['gemini-flash-latest', 'gemini-pro-latest', 'gemini-3.8-flash']) {
    const started = Date.now();
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': geminiKey },
          body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: PROMPT }] }] }),
          signal: AbortSignal.timeout(30_000),
        }
      );
      const body = await res.json();
      if (!res.ok) {
        const msg = body?.error?.message ?? JSON.stringify(body).slice(0, 120);
        line(model, `✗ HTTP ${res.status} — ${msg.slice(0, 110)}`);
      } else {
        const answer = body.candidates?.[0]?.content?.parts?.[0]?.text?.trim().slice(0, 40);
        line(model, `✓ ${Date.now() - started} ms — "${answer}"`);
      }
    } catch (err) {
      line(model, `✗ ${err.message}`);
    }
  }
}

console.log('');
