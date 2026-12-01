/**
 * LINE Messaging API dispatch (§6).
 *
 * `notify(eventType, companyId, message)` looks up every enabled binding for
 * the event, pushes the Flex message to each group, and writes one
 * notification_logs row per attempt — success or failure. A notification is
 * never allowed to fail the business action that triggered it, so callers do
 * not await it in the critical path; nothing here throws.
 *
 * With LINE_CHANNEL_ACCESS_TOKEN unset the send is skipped and logged with
 * status=skipped, which keeps the settings and log screens meaningful before
 * the LINE channel exists.
 */

import { decrypt } from './crypto';
import { getSetting } from './settings';

const PUSH_URL = 'https://api.line.me/v2/bot/message/push';

/** token ระดับระบบ — อ่านจากหน้าตั้งค่าก่อน แล้วค่อย .env */
async function systemChannelToken() {
  return (await getSetting('line.channelAccessToken')) || process.env.LINE_CHANNEL_ACCESS_TOKEN || null;
}

export async function lineEnabled() {
  return Boolean(await systemChannelToken());
}

/**
 * Push one Flex message to one group.
 * @returns {Promise<{ok: boolean, status: 'success'|'failed'|'skipped', response?: object, error?: string}>}
 */
export async function pushToGroup({ lineGroupId, channelToken, message }) {
  const token = channelToken ? decrypt(channelToken) : await systemChannelToken();
  if (!token) {
    return { ok: false, status: 'skipped', error: 'ยังไม่ได้ตั้งค่า LINE Channel Access Token' };
  }

  try {
    const res = await fetch(PUSH_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ to: lineGroupId, messages: [message] }),
      signal: AbortSignal.timeout(10_000),
    });

    const text = await res.text();
    let body;
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = { raw: text };
    }

    if (!res.ok) {
      return { ok: false, status: 'failed', response: body, error: body?.message || `HTTP ${res.status}` };
    }
    return { ok: true, status: 'success', response: body };
  } catch (err) {
    return { ok: false, status: 'failed', error: err?.message ?? 'network error' };
  }
}

// การกระจายข้อความไปหลายช่องทางย้ายไปอยู่ที่ lib/notify.js แล้ว — ไฟล์นี้เหลือเฉพาะ
// การส่งเข้า LINE อย่างเดียว เพื่อให้เพิ่มช่องทางใหม่ได้โดยไม่ต้องแก้ไฟล์ของช่องทางเดิม
