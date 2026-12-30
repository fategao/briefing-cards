/**
 * Zero-dependency Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID ES256)
 * using standard Web Crypto API (compatible with Cloudflare Workers & Node 20+).
 */

const TEXT_ENCODER = new TextEncoder();

export function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(input) {
  const std = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = std.length % 4 === 0 ? '' : '='.repeat(4 - (std.length % 4));
  const binary = atob(std + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function concatBytes(...arrays) {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function hmacSha256(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, dataBytes);
  return new Uint8Array(sig);
}

/**
 * Derive the 65-byte uncompressed P-256 public key (base64url) from a VAPID JWK.
 */
export function vapidPublicKeyFromJwk(jwk) {
  const x = base64UrlToBytes(jwk.x);
  const y = base64UrlToBytes(jwk.y);
  if (x.length !== 32 || y.length !== 32) {
    throw new Error('Invalid P-256 JWK coordinates');
  }
  return bytesToBase64Url(concatBytes(new Uint8Array([0x04]), x, y));
}

/**
 * Build RFC 8292 VAPID Authorization header (`vapid t=<jwt>, k=<pub>`).
 */
export async function buildVapidHeaders({ endpoint, subject, vapidJwk, nowSec = Math.floor(Date.now() / 1000) }) {
  const origin = new URL(endpoint).origin;
  const headerB64 = bytesToBase64Url(TEXT_ENCODER.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadB64 = bytesToBase64Url(
    TEXT_ENCODER.encode(
      JSON.stringify({
        aud: origin,
        exp: nowSec + 12 * 3600,
        sub: subject,
      }),
    ),
  );
  const signingInput = `${headerB64}.${payloadB64}`;

  const privateKey = await crypto.subtle.importKey(
    'jwk',
    vapidJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );

  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      privateKey,
      TEXT_ENCODER.encode(signingInput),
    ),
  );

  const jwt = `${signingInput}.${bytesToBase64Url(signature)}`;
  const publicKey = vapidPublicKeyFromJwk(vapidJwk);
  return {
    Authorization: `vapid t=${jwt}, k=${publicKey}`,
  };
}

/**
 * Encrypt UTF-8 payload according to RFC 8291 (aes128gcm).
 */
export async function encryptWebPushPayload({ payload, p256dh, auth }) {
  const uaPubBytes = base64UrlToBytes(p256dh);
  const authSecret = base64UrlToBytes(auth);
  if (uaPubBytes.length !== 65 || uaPubBytes[0] !== 0x04) {
    throw new Error('Invalid subscriber p256dh public key');
  }
  if (authSecret.length !== 16) {
    throw new Error('Invalid subscriber auth secret');
  }

  const ephemeral = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const asPubBytes = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));

  const uaPubKey = await crypto.subtle.importKey(
    'raw',
    uaPubBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPubKey }, ephemeral.privateKey, 256),
  );

  const salt = crypto.getRandomValues(new Uint8Array(16));

  // RFC 8291 Section 3.3
  const prkKey = await hmacSha256(authSecret, sharedSecret);
  const keyInfo = concatBytes(TEXT_ENCODER.encode('WebPush: info\0'), uaPubBytes, asPubBytes, new Uint8Array([0x01]));
  const ikm = await hmacSha256(prkKey, keyInfo);

  // RFC 8188 Section 2.2 / 2.3
  const prk = await hmacSha256(salt, ikm);
  const cekFull = await hmacSha256(
    prk,
    concatBytes(TEXT_ENCODER.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([0x01])),
  );
  const cek = cekFull.slice(0, 16);

  const nonceFull = await hmacSha256(
    prk,
    concatBytes(TEXT_ENCODER.encode('Content-Encoding: nonce\0'), new Uint8Array([0x01])),
  );
  const nonce = nonceFull.slice(0, 12);

  const plaintext = concatBytes(TEXT_ENCODER.encode(payload), new Uint8Array([0x02]));
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, plaintext),
  );

  // aes128gcm header: salt (16) || rs (4, BE) || idlen (1) || keyid (65)
  const rsBytes = new Uint8Array(4);
  new DataView(rsBytes.buffer).setUint32(0, 4096, false);

  return concatBytes(salt, rsBytes, new Uint8Array([asPubBytes.length]), asPubBytes, ciphertext);
}

/**
 * Send an encrypted Web Push message to a PushSubscription.
 */
export async function sendWebPush({ subscription, payloadObj, vapidJwk, subject = 'mailto:briefing-push@local.invalid', ttl = 86400 }) {
  const payload = JSON.stringify(payloadObj);
  const [vapidHeaders, encryptedBody] = await Promise.all([
    buildVapidHeaders({ endpoint: subscription.endpoint, subject, vapidJwk }),
    encryptWebPushPayload({
      payload,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
    }),
  ]);

  const res = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      ...vapidHeaders,
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      TTL: String(ttl),
      Urgency: 'high',
    },
    body: encryptedBody,
  });

  const text = await res.text().catch(() => '');
  return {
    ok: res.ok,
    status: res.status,
    expired: res.status === 404 || res.status === 410,
    detail: text.slice(0, 180),
  };
}
