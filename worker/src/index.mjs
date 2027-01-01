import { sendWebPush, vapidPublicKeyFromJwk } from './webpush.mjs';

const SUB_PREFIX = 'sub:v2:';
const REM_PREFIX = 'rem:v2:';
const MAX_SENT_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_RETRY_ATTEMPTS = 3;

const ALLOWED_ORIGINS = new Set([
  'https://fategao.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
]);

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : 'https://fategao.github.io';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(request),
    },
  });
}

function parseVapidJwk(env) {
  if (!env.VAPID_PRIVATE_JWK) {
    throw new Error('VAPID_PRIVATE_JWK secret is not configured');
  }
  return JSON.parse(env.VAPID_PRIVATE_JWK);
}

function normalizeRole(value) {
  return value === 'partner' ? 'partner' : 'me';
}

function normalizeTarget(value) {
  if (value === 'partner' || value === 'both') return value;
  return 'me';
}

async function hashKey(input) {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < 12; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function isAuthorized(request, env) {
  const expected = env.PUSH_AUTH_TOKEN;
  if (!expected) return false;
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  const token = auth.slice('Bearer '.length).trim();
  const maxLen = Math.max(token.length, expected.length);
  let diff = token.length ^ expected.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (token.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  }
  return diff === 0;
}

async function listByPrefix(env, prefix) {
  const items = [];
  let cursor;
  do {
    const page = await env.BRIEFING_PUSH_KV.list({ prefix, cursor });
    for (const key of page.keys) {
      const value = await env.BRIEFING_PUSH_KV.get(key.name, 'json');
      if (value && typeof value === 'object') {
        items.push({ key: key.name, value });
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return items;
}

async function broadcastPush(env, payloadObj, target = 'me') {
  const subEntries = await listByPrefix(env, SUB_PREFIX);
  if (subEntries.length === 0) {
    return { sent: 0, total: 0, matched: 0, results: [] };
  }
  const matchedEntries = subEntries.filter((entry) => {
    if (target === 'both') return true;
    return normalizeRole(entry.value.role) === target;
  });
  if (matchedEntries.length === 0) {
    return { sent: 0, total: subEntries.length, matched: 0, results: [] };
  }

  const vapidJwk = parseVapidJwk(env);
  const subject = env.VAPID_SUBJECT || 'mailto:briefing-push@local.invalid';
  const results = [];

  for (const entry of matchedEntries) {
    const sub = entry.value;
    let host = 'unknown';
    try {
      host = new URL(sub.endpoint).host;
    } catch {
      // Keep unknown host
    }
    try {
      const res = await sendWebPush({
        subscription: sub,
        payloadObj,
        vapidJwk,
        subject,
      });
      results.push({
        endpointHost: host,
        role: normalizeRole(sub.role),
        ok: res.ok,
        status: res.status,
        expired: res.expired,
      });
      if (res.expired) {
        await env.BRIEFING_PUSH_KV.delete(entry.key);
      }
    } catch (err) {
      results.push({ endpointHost: host, ok: false, status: 0, detail: String(err).slice(0, 120) });
    }
  }

  const sent = results.filter((r) => r.ok).length;
  return { sent, total: subEntries.length, matched: matchedEntries.length, results };
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'GET' && pathname === '/health') {
      return jsonResponse(request, {
        ok: true,
        service: 'briefing-cards-push',
        configured: Boolean(env.VAPID_PRIVATE_JWK && env.PUSH_AUTH_TOKEN),
        mode: 'couple-per-key-v3',
      });
    }

    if (request.method === 'GET' && pathname === '/apk/version') {
      const ghRes = await fetch(
        `https://github.com/fategao/briefing-cards/releases/download/apk-latest/app-version.json?cb=${Date.now()}`,
        { headers: { 'User-Agent': 'briefing-cards-worker/1.0', 'Cache-Control': 'no-cache' }, cf: { cacheTtl: 0 } },
      );
      if (!ghRes.ok) {
        return jsonResponse(request, { ok: false, error: `Upstream HTTP ${ghRes.status}` }, 502);
      }
      const meta = await ghRes.json();
      const vCode = Number(meta.versionCode) || 0;
      return jsonResponse(request, {
        ok: true,
        versionCode: vCode,
        versionName: String(meta.versionName || ''),
        updatedAt: String(meta.updatedAt || ''),
        downloadUrl: `${url.origin}/apk/latest.apk?v=${vCode}`,
      });
    }

    if (request.method === 'GET' && pathname === '/apk/latest.apk') {
      const ghRes = await fetch(
        `https://github.com/fategao/briefing-cards/releases/download/apk-latest/briefing-cards-latest.apk?cb=${Date.now()}`,
        { headers: { 'User-Agent': 'briefing-cards-worker/1.0', 'Cache-Control': 'no-cache' }, cf: { cacheTtl: 0 } },
      );
      if (!ghRes.ok || !ghRes.body) {
        return jsonResponse(request, { ok: false, error: `Upstream HTTP ${ghRes.status}` }, 502);
      }
      const headers = new Headers(corsHeaders(request));
      headers.set('Content-Type', 'application/vnd.android.application.package-archive');
      headers.set('Content-Disposition', 'attachment; filename="briefing-cards-latest.apk"');
      headers.set('Cache-Control', 'no-store');
      const len = ghRes.headers.get('content-length');
      if (len) headers.set('Content-Length', len);
      return new Response(ghRes.body, { status: 200, headers });
    }

    if (!isAuthorized(request, env)) {
      return jsonResponse(request, { ok: false, error: 'Unauthorized' }, 401);
    }

    try {
      if (request.method === 'GET' && pathname === '/vapid-public-key') {
        const jwk = parseVapidJwk(env);
        return jsonResponse(request, { ok: true, publicKey: vapidPublicKeyFromJwk(jwk) });
      }

      if (request.method === 'POST' && pathname === '/subscribe') {
        const body = await request.json();
        const sub = body?.subscription || body;
        const role = normalizeRole(body?.role);
        if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
          return jsonResponse(request, { ok: false, error: 'Invalid PushSubscription' }, 400);
        }
        const keyName = `${SUB_PREFIX}${await hashKey(String(sub.endpoint))}`;
        await env.BRIEFING_PUSH_KV.put(
          keyName,
          JSON.stringify({
            endpoint: String(sub.endpoint),
            keys: {
              p256dh: String(sub.keys.p256dh),
              auth: String(sub.keys.auth),
            },
            role,
            updatedAt: new Date().toISOString(),
          }),
        );
        const all = await env.BRIEFING_PUSH_KV.list({ prefix: SUB_PREFIX });
        console.log(JSON.stringify({ event: 'subscribe', role, count: all.keys.length }));
        return jsonResponse(request, { ok: true, role, count: all.keys.length });
      }

      if (request.method === 'POST' && pathname === '/reminders') {
        const body = await request.json();
        const id = String(body?.id || '').trim();
        const title = String(body?.title || '').trim();
        const noteBody = String(body?.body || '').trim();
        const remindAt = String(body?.remindAt || '').trim();
        const remindTo = normalizeTarget(body?.remindTo);
        const remindMs = Date.parse(remindAt);
        if (!id || !title || Number.isNaN(remindMs)) {
          return jsonResponse(request, { ok: false, error: 'Missing id, title, or valid remindAt' }, 400);
        }
        const record = {
          id,
          title: title.slice(0, 120),
          body: noteBody.slice(0, 240),
          remindAt: new Date(remindMs).toISOString(),
          remindTo,
          sent: false,
          attempts: 0,
          updatedAt: new Date().toISOString(),
        };
        await env.BRIEFING_PUSH_KV.put(`${REM_PREFIX}${id}`, JSON.stringify(record));
        console.log(JSON.stringify({ event: 'reminder_upsert', id, remindTo, remindAt: record.remindAt }));
        return jsonResponse(request, { ok: true, id, remindTo, remindAt: record.remindAt });
      }

      if (request.method === 'DELETE' && pathname.startsWith('/reminders/')) {
        const id = decodeURIComponent(pathname.slice('/reminders/'.length)).trim();
        if (!id) {
          return jsonResponse(request, { ok: false, error: 'Missing reminder id' }, 400);
        }
        const keyName = `${REM_PREFIX}${id}`;
        const existing = await env.BRIEFING_PUSH_KV.get(keyName);
        if (existing !== null) {
          await env.BRIEFING_PUSH_KV.delete(keyName);
        }
        console.log(JSON.stringify({ event: 'reminder_delete', id, existed: existing !== null }));
        return jsonResponse(request, { ok: true, id, existed: existing !== null });
      }

      if (request.method === 'POST' && pathname === '/test-push') {
        let target = 'me';
        try {
          const body = await request.json();
          if (body?.role === 'me' || body?.role === 'partner' || body?.role === 'both') {
            target = body.role;
          }
        } catch {
          // Default to 'me' if empty body
        }
        const summary = await broadcastPush(
          env,
          {
            title: '随记后台推送已连通',
            body: '退出 Edge 后，到点也会收到这条系统通知。',
            tag: `test-${Date.now()}`,
            url: './',
          },
          target,
        );
        console.log(JSON.stringify({ event: 'test_push', target, ...summary }));
        return jsonResponse(request, { ok: summary.sent > 0, target, ...summary });
      }

      return jsonResponse(request, { ok: false, error: 'Not Found' }, 404);
    } catch (err) {
      console.error(JSON.stringify({ event: 'worker_error', error: String(err) }));
      return jsonResponse(request, { ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  },

  async scheduled(_controller, env) {
    const nowMs = Date.now();
    const remEntries = await listByPrefix(env, REM_PREFIX);
    let firedCount = 0;

    for (const entry of remEntries) {
      const item = entry.value;
      const targetMs = Date.parse(item.remindAt);
      if (Number.isNaN(targetMs)) {
        await env.BRIEFING_PUSH_KV.delete(entry.key);
        continue;
      }
      if (item.sent) {
        if (nowMs - targetMs > MAX_SENT_AGE_MS) {
          await env.BRIEFING_PUSH_KV.delete(entry.key);
        }
        continue;
      }
      if (targetMs <= nowMs + 20_000) {
        // Re-check latest KV entry right before sending to avoid firing a just-deleted reminder
        const latest = await env.BRIEFING_PUSH_KV.get(entry.key, 'json');
        if (!latest || latest.sent || latest.remindAt !== item.remindAt) {
          continue;
        }
        const remindTo = normalizeTarget(latest.remindTo);
        const summary = await broadcastPush(
          env,
          {
            title: `随记提醒：${latest.title}`,
            body: latest.body || '打开随记查看或勾选完成',
            tag: `note-${latest.id}@${latest.remindAt}`,
            noteId: latest.id,
            url: './',
          },
          remindTo,
        );
        const attempts = (Number(latest.attempts) || 0) + 1;
        const deliveredOrFinal =
          summary.sent > 0 || summary.matched === 0 || attempts >= MAX_RETRY_ATTEMPTS;

        const postCheck = await env.BRIEFING_PUSH_KV.get(entry.key, 'json');
        if (!postCheck || postCheck.remindAt !== latest.remindAt) {
          continue;
        }
        await env.BRIEFING_PUSH_KV.put(
          entry.key,
          JSON.stringify({
            ...postCheck,
            attempts,
            sent: deliveredOrFinal,
            ...(deliveredOrFinal ? { sentAt: new Date(nowMs).toISOString() } : {}),
          }),
        );
        if (deliveredOrFinal) firedCount += 1;
        console.log(
          JSON.stringify({
            event: 'cron_push',
            id: latest.id,
            remindTo,
            sent: summary.sent,
            matched: summary.matched,
            attempts,
            done: deliveredOrFinal,
          }),
        );
      }
    }

    if (firedCount > 0) {
      console.log(JSON.stringify({ event: 'cron_done', firedCount }));
    }
  },
};
