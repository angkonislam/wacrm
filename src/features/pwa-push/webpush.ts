// [CUSTOM — Angkon's fork]
// Minimal Web Push sender with node:crypto only — the `web-push`
// package is NOT in this repo's dependencies and Angkon's rule is
// no new heavy deps, so VAPID (RFC 8292) + aes128gcm payload
// encryption (RFC 8291 / 8188) are implemented here directly.
// Server-only: never import from a client component.

import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  sign as cryptoSign,
} from "node:crypto";
import type { PushPayload, PushSubscriptionInput } from "./logic";

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** Env names only — values live in Hostinger env vars, never in code. */
export function vapidConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): VapidConfig | null {
  const publicKey = env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) return null;
  if (b64urlDecode(publicKey).length !== 65) return null;
  if (b64urlDecode(privateKey).length !== 32) return null;
  if (!/^(mailto:|https:\/\/)/.test(subject)) return null;
  return { publicKey, privateKey, subject };
}

export function b64urlEncode(buf: Buffer): string {
  return buf.toString("base64url");
}

export function b64urlDecode(value: string): Buffer {
  return Buffer.from(value, "base64url");
}

/** One-off key generation (see README) — not used at runtime. */
export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const pubJwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const privJwk = privateKey.export({ format: "jwk" }) as { d: string };
  const rawPub = Buffer.concat([
    Buffer.from([0x04]),
    b64urlDecode(pubJwk.x),
    b64urlDecode(pubJwk.y),
  ]);
  return {
    publicKey: b64urlEncode(rawPub),
    privateKey: b64urlEncode(b64urlDecode(privJwk.d)),
  };
}

function hkdfExtract(salt: Buffer, ikm: Buffer): Buffer {
  return createHmac("sha256", salt).update(ikm).digest();
}

function hkdfExpand(prk: Buffer, info: Buffer, length: number): Buffer {
  const blocks: Buffer[] = [];
  let previous = Buffer.alloc(0);
  let produced = 0;
  for (let counter = 1; produced < length; counter++) {
    previous = createHmac("sha256", prk)
      .update(previous)
      .update(info)
      .update(Buffer.from([counter]))
      .digest();
    blocks.push(previous);
    produced += previous.length;
  }
  return Buffer.concat(blocks).subarray(0, length);
}

/**
 * Encrypt a payload for one subscription (RFC 8291 aes128gcm).
 * Exported for the round-trip test; `salt`/ephemeral key are random
 * in production.
 */
export function encryptPushPayload(
  subscription: PushSubscriptionInput,
  plaintext: Buffer,
  salt: Buffer = randomBytes(16),
): Buffer {
  const uaPublic = b64urlDecode(subscription.keys.p256dh);
  const authSecret = b64urlDecode(subscription.keys.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error("invalid p256dh key");
  }
  if (authSecret.length !== 16) throw new Error("invalid auth secret");

  const ecdh = createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const sharedSecret = ecdh.computeSecret(uaPublic);

  // RFC 8291 §3.3: IKM from ECDH secret + auth secret.
  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0", "utf8"),
    uaPublic,
    asPublic,
  ]);
  const ikm = hkdfExpand(hkdfExtract(authSecret, sharedSecret), keyInfo, 32);

  // RFC 8188 aes128gcm content coding.
  const prk = hkdfExtract(salt, ikm);
  const cek = hkdfExpand(
    prk,
    Buffer.from("Content-Encoding: aes128gcm\0", "utf8"),
    16,
  );
  const nonce = hkdfExpand(
    prk,
    Buffer.from("Content-Encoding: nonce\0", "utf8"),
    12,
  );

  // Single record: payload + 0x02 last-record delimiter.
  const record = Buffer.concat([plaintext, Buffer.from([0x02])]);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(record), cipher.final()]);
  const tag = cipher.getAuthTag();

  const header = Buffer.alloc(16 + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16); // record size
  header[20] = asPublic.length; // key id length
  return Buffer.concat([header, asPublic, ciphertext, tag]);
}

/** VAPID JWT (ES256) for one push-service origin. */
export function buildVapidJwt(
  config: VapidConfig,
  endpoint: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): string {
  const audience = new URL(endpoint).origin;
  const header = b64urlEncode(
    Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" }), "utf8"),
  );
  const claims = b64urlEncode(
    Buffer.from(
      JSON.stringify({
        aud: audience,
        exp: nowSeconds + 12 * 60 * 60,
        sub: config.subject,
      }),
      "utf8",
    ),
  );
  const signingInput = `${header}.${claims}`;
  const pub = b64urlDecode(config.publicKey);
  const key = createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: b64urlEncode(pub.subarray(1, 33)),
      y: b64urlEncode(pub.subarray(33, 65)),
      d: config.privateKey,
    },
    format: "jwk",
  });
  const signature = cryptoSign("sha256", Buffer.from(signingInput, "utf8"), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `${signingInput}.${b64urlEncode(signature)}`;
}

export interface SendResult {
  ok: boolean;
  status: number;
  /** 404/410: subscription is gone, caller should delete the row. */
  gone: boolean;
}

/** Send one notification. Never throws — failure is a result. */
export async function sendPushNotification(
  config: VapidConfig,
  subscription: PushSubscriptionInput,
  payload: PushPayload,
  fetchFn: typeof fetch = fetch,
): Promise<SendResult> {
  try {
    const body = encryptPushPayload(
      subscription,
      Buffer.from(JSON.stringify(payload), "utf8"),
    );
    const jwt = buildVapidJwt(config, subscription.endpoint);
    const res = await fetchFn(subscription.endpoint, {
      method: "POST",
      headers: {
        Authorization: `vapid t=${jwt}, k=${config.publicKey}`,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "86400",
        Urgency: payload.event === "message" ? "high" : "normal",
      },
      body: new Uint8Array(body),
    });
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      gone: res.status === 404 || res.status === 410,
    };
  } catch (err) {
    console.error("[pwa-push] send failed:", err);
    return { ok: false, status: 0, gone: false };
  }
}
