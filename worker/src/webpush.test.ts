import { describe, expect, it } from 'vitest';
import {
  base64UrlToBytes,
  buildVapidHeaders,
  bytesToBase64Url,
  concatBytes,
  encryptWebPushPayload,
  vapidPublicKeyFromJwk,
} from './webpush.mjs';

async function hmacSha256(keyBytes: Uint8Array, dataBytes: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, dataBytes));
}

describe('Web Push RFC 8291 & RFC 8292', () => {
  it('signs a valid ES256 VAPID JWT verifiable by its exported public key', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const headers = await buildVapidHeaders({
      endpoint: 'https://fcm.googleapis.com/fcm/send/example-token',
      subject: 'mailto:test@example.invalid',
      vapidJwk: privateJwk,
      nowSec: 1_760_000_000,
    });

    expect(headers.Authorization.startsWith('vapid t=')).toBe(true);
    const match = headers.Authorization.match(/^vapid t=([^,]+), k=(.+)$/);
    expect(match).not.toBeNull();
    const [, jwt, pubB64] = match!;
    expect(pubB64).toBe(vapidPublicKeyFromJwk(privateJwk));

    const [hB64, pB64, sigB64] = jwt.split('.');
    const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(pB64)));
    expect(payload.aud).toBe('https://fcm.googleapis.com');
    expect(payload.exp).toBe(1_760_000_000 + 12 * 3600);

    const verified = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pair.publicKey,
      base64UrlToBytes(sigB64),
      new TextEncoder().encode(`${hB64}.${pB64}`),
    );
    expect(verified).toBe(true);
  });

  it('encrypts payload into a valid RFC 8291 aes128gcm packet that decrypts back identically', async () => {
    // Simulate subscriber (browser push service) keypair + auth secret
    const uaPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const uaPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', uaPair.publicKey));
    const authSecret = crypto.getRandomValues(new Uint8Array(16));

    const original = JSON.stringify({ title: '随记提醒', body: '今晚 8 点交实验材料' });
    const packet = await encryptWebPushPayload({
      payload: original,
      p256dh: bytesToBase64Url(uaPubRaw),
      auth: bytesToBase64Url(authSecret),
    });

    // Parse aes128gcm header: salt(16) || rs(4) || idlen(1) || asPub(65) || ciphertext
    const salt = packet.slice(0, 16);
    const rs = new DataView(packet.buffer, packet.byteOffset + 16, 4).getUint32(0, false);
    const idlen = packet[20];
    expect(rs).toBe(4096);
    expect(idlen).toBe(65);
    const asPubRaw = packet.slice(21, 21 + idlen);
    const ciphertext = packet.slice(21 + idlen);

    // Subscriber-side decryption
    const asPubKey = await crypto.subtle.importKey('raw', asPubRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const sharedSecret = new Uint8Array(
      await crypto.subtle.deriveBits({ name: 'ECDH', public: asPubKey }, uaPair.privateKey, 256),
    );
    const enc = new TextEncoder();
    const prkKey = await hmacSha256(authSecret, sharedSecret);
    const ikm = await hmacSha256(
      prkKey,
      concatBytes(enc.encode('WebPush: info\0'), uaPubRaw, asPubRaw, new Uint8Array([0x01])),
    );
    const prk = await hmacSha256(salt, ikm);
    const cek = (await hmacSha256(prk, concatBytes(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([0x01])))).slice(0, 16);
    const nonce = (await hmacSha256(prk, concatBytes(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([0x01])))).slice(0, 12);

    const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
    const decrypted = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aesKey, ciphertext));

    // Strip final 0x02 delimiter
    expect(decrypted[decrypted.length - 1]).toBe(0x02);
    const decodedText = new TextDecoder().decode(decrypted.slice(0, -1));
    expect(decodedText).toBe(original);
  });
});
