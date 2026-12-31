import { sendWebPush, vapidPublicKeyFromJwk } from './webpush.mjs';

const SUBS_KEY = 'sub:list';
const REMS_KEY = 'rem:list';
const MAX_SENT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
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

function isAuthorized(request, env) {
  const expected = env.PUSH_AUTH_TOKEN;
  if (!expected) return false;
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  const token = auth.slice('Bearer '.length).trim();
  if (token.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i += 1) {
    diff |= token.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

async function readSubscriptions(env) {
  const raw = await env.BRIEFING_PUSH_KV.get(SUBS_KEY, 'json');
  return Array.isArray(raw) ? raw : [];
}

async function writeSubscriptions(env, subs) {
  await env.BRIEFING_PUSH_KV.put(SUBS_KEY, JSON.stringify(subs));
}

async function readReminders(env) {
  const raw = await env.BRIEFING_PUSH_KV.get(REMS_KEY, 'json');
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

async function writeReminders(env, rems) {
  await env.BRIEFING_PUSH_KV.put(REMS_KEY, JSON.stringify(rems));
}

async function broadcastPush(env, payloadObj, target = 'both') {
  const subs = await readSubscriptions(env);
  if (subs.length === 0) {
    return { sent: 0, total: 0, matched: 0, results: [] };
  }
  const matchedSubs = subs.filter((s) => {
    if (target === 'both') return true;
    return normalizeRole(s.role) === target;
  });
  if (matchedSubs.length === 0) {
    return { sent: 0, total: subs.length, matched: 0, results: [] };
  }

  const vapidJwk = parseVapidJwk(env);
  const subject = env.VAPID_SUBJECT || 'mailto:briefing-push@local.invalid';
  const results = [];
  const expiredEndpoints = new Set();

  for (const sub of matchedSubs) {
    try {
      const res = await sendWebPush({
        subscription: sub,
        payloadObj,
        vapidJwk,
        subject,
      });
      results.push({
        endpointHost: new URL(sub.endpoint).host,
        role: normalizeRole(sub.role),
        ok: res.ok,
        status: res.status,
        expired: res.expired,
      });
      if (res.expired) {
        expiredEndpoints.add(sub.endpoint);
      }
    } catch (err) {
      results.push({ endpointHost: 'unknown', ok: false, status: 0, detail: String(err).slice(0, 120) });
    }
  }

  if (expiredEndpoints.size > 0) {
    await writeSubscriptions(env, subs.filter((s) => !expiredEndpoints.has(s.endpoint)));
  }

  const sent = results.filter((r) => r.ok).length;
  return { sent, total: subs.length, matched: matchedSubs.length, results };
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
        mode: 'couple-role-v2',
      });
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
        const subs = await readSubscriptions(env);
        const filtered = subs.filter((s) => s.endpoint !== sub.endpoint);
        filtered.push({
          endpoint: String(sub.endpoint),
          keys: {
            p256dh: String(sub.keys.p256dh),
            auth: String(sub.keys.auth),
          },
          role,
          updatedAt: new Date().toISOString(),
        });
        await writeSubscriptions(env, filtered);
        console.log(JSON.stringify({ event: 'subscribe', role, count: filtered.length }));
        return jsonResponse(request, { ok: true, role, count: filtered.length });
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
        const rems = await readReminders(env);
        rems[id] = {
          id,
          title: title.slice(0, 120),
          body: noteBody.slice(0, 240),
          remindAt: new Date(remindMs).toISOString(),
          remindTo,
          sent: false,
          updatedAt: new Date().toISOString(),
        };
        await writeReminders(env, rems);
        console.log(JSON.stringify({ event: 'reminder_upsert', id, remindTo, remindAt: rems[id].remindAt }));
        return jsonResponse(request, { ok: true, id, remindTo, remindAt: rems[id].remindAt });
      }

      if (request.method === 'DELETE' && pathname.startsWith('/reminders/')) {
        const id = decodeURIComponent(pathname.slice('/reminders/'.length)).trim();
        if (!id) {
          return jsonResponse(request, { ok: false, error: 'Missing reminder id' }, 400);
        }
        const rems = await readReminders(env);
        const existed = Object.prototype.hasOwnProperty.call(rems, id);
        if (existed) {
          delete rems[id];
          await writeReminders(env, rems);
        }
        console.log(JSON.stringify({ event: 'reminder_delete', id, existed }));
        return jsonResponse(request, { ok: true, id, existed });
      }

      if (request.method === 'POST' && pathname === '/test-push') {
        let target = 'both';
        try {
          const body = await request.json();
          if (body?.role === 'me' || body?.role === 'partner') {
            target = body.role;
          }
        } catch {
          // Allow empty POST body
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
    const rems = await readReminders(env);
    let dirty = false;
    let firedCount = 0;

    for (const [id, item] of Object.entries(rems)) {
      const targetMs = Date.parse(item.remindAt);
      if (Number.isNaN(targetMs)) {
        delete rems[id];
        dirty = true;
        continue;
      }
      if (item.sent) {
        if (nowMs - targetMs > MAX_SENT_AGE_MS) {
          delete rems[id];
          dirty = true;
        }
        continue;
      }
      // Fire reminders due now or within the next 20s window to avoid 1-minute cron jitter lag
      if (targetMs <= nowMs + 20_000) {
        const remindTo = normalizeTarget(item.remindTo || 'both');
        const summary = await broadcastPush(
          env,
          {
            title: `随记提醒：${item.title}`,
            body: item.body || '打开随记查看或勾选完成',
            tag: `note-${item.id}@${item.remindAt}`,
            noteId: item.id,
            url: './',
          },
          remindTo,
        );
        item.sent = true;
        item.sentAt = new Date(nowMs).toISOString();
        dirty = true;
        firedCount += 1;
        console.log(JSON.stringify({ event: 'cron_push', id, remindTo, sent: summary.sent, matched: summary.matched }));
      }
    }

    if (dirty) {
      await writeReminders(env, rems);
    }
    if (firedCount > 0) {
      console.log(JSON.stringify({ event: 'cron_done', firedCount }));
    }
  },
};
