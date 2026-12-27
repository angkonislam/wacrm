// [CUSTOM — Angkon's fork]
// Crypto round-trip: encrypt like the sender, decrypt like a
// browser push service would (RFC 8291/8188), verify VAPID JWT.
import {
  createDecipheriv,
  createECDH,
  createHmac,
  createPublicKey,
  randomBytes,
  verify as cryptoVerify,
} from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  b64urlDecode,
  b64urlEncode,
  buildVapidJwt,
  encryptPushPayload,
  generateVapidKeys,
  sendPushNotification,
  vapidConfigFromEnv,
} from "./webpush";

function hkdfExtract(salt: Buffer, ikm: Buffer): Buffer {
  return createHmac("sha256", salt).update(ikm).digest();
}
function hkdfExpand(prk: Buffer, info: Buffer, length: number): Buffer {
  const blocks: Buffer[] = [];
  let prev = Buffer.alloc(0);
  let produced = 0;
  for (let c = 1; produced < length; c++) {
    prev = createHmac("sha256", prk)
      .update(prev)
      .update(info)
      .update(Buffer.from([c]))
      .digest();
    blocks.push(prev);
    produced += prev.length;
  }
  return Buffer.concat(blocks).subarray(0, length);
}

/** Decrypt an aes128gcm push body with the UA private key. */
function decryptPushBody(
  body: Buffer,
  uaPrivate: Buffer,
  uaPublic: Buffer,
  authSecret: Buffer,
): Buffer {
  const salt = body.subarray(0, 16);
  const idLen = body[20];
  const asPublic = body.subarray(21, 21 + idLen);
  const ciphertextWithTag = body.subarray(21 + idLen);
  const tag = ciphertextWithTag.subarray(ciphertextWithTag.length - 16);
  const ciphertext = ciphertextWithTag.subarray(0, ciphertextWithTag.length - 16);

  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(uaPrivate);
  const shared = ecdh.computeSecret(asPublic);
  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0", "utf8"),
    uaPublic,
    asPublic,
  ]);
  const ikm = hkdfExpand(hkdfExtract(authSecret, shared), keyInfo, 32);
  const prk = hkdfExtract(salt, ikm);
  const cek = hkdfExpand(prk, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdfExpand(prk, Buffer.from("Content-Encoding: nonce\0"), 12);
  const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(tag);
  const record = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  // Strip 0x02 delimiter (+ any zero padding after it).
  const delim = record.lastIndexOf(0x02);
  return record.subarray(0, delim);
}

describe("encryptPushPayload", () => {
  it("round-trips through browser-style decryption", () => {
    const ua = createECDH("prime256v1");
    const uaPublic = ua.generateKeys();
    const authSecret = randomBytes(16);
    const sub = {
      endpoint: "https://push.example/sub/1",
      keys: {
        p256dh: b64urlEncode(uaPublic),
        auth: b64urlEncode(authSecret),
      },
    };
    const plaintext = Buffer.from(
      JSON.stringify({ title: "New order #1", body: "Rahim — MYR 45" }),
      "utf8",
    );
    const body = encryptPushPayload(sub, plaintext);
    const decrypted = decryptPushBody(
      body,
      ua.getPrivateKey(),
      uaPublic,
      authSecret,
    );
    expect(decrypted.equals(plaintext)).toBe(true);
  });
  it("rejects malformed subscription keys", () => {
    expect(() =>
      encryptPushPayload(
        {
          endpoint: "https://push.example/x",
          keys: { p256dh: b64urlEncode(Buffer.alloc(65, 1)), auth: b64urlEncode(Buffer.alloc(16)) },
        },
        Buffer.from("hi"),
      ),
    ).toThrow();
  });
});

describe("VAPID", () => {
  it("generates 65/32-byte keys and a verifiable ES256 JWT", () => {
    const keys = generateVapidKeys();
    expect(b64urlDecode(keys.publicKey).length).toBe(65);
    expect(b64urlDecode(keys.privateKey).length).toBe(32);
    const config = { ...keys, subject: "mailto:admin@example.com" };
    const jwt = buildVapidJwt(config, "https://fcm.googleapis.com/fcm/send/x", 1_700_000_000);
    const [header, claims, signature] = jwt.split(".");
    expect(JSON.parse(b64urlDecode(header).toString()).alg).toBe("ES256");
    const parsed = JSON.parse(b64urlDecode(claims).toString());
    expect(parsed.aud).toBe("https://fcm.googleapis.com");
    expect(parsed.sub).toBe("mailto:admin@example.com");
    expect(parsed.exp).toBeGreaterThan(1_700_000_000);
    const pub = b64urlDecode(keys.publicKey);
    const publicKey = createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: b64urlEncode(pub.subarray(1, 33)),
        y: b64urlEncode(pub.subarray(33, 65)),
      },
      format: "jwk",
    });
    const ok = cryptoVerify(
      "sha256",
      Buffer.from(`${header}.${claims}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      b64urlDecode(signature),
    );
    expect(ok).toBe(true);
  });
  it("vapidConfigFromEnv needs all three valid values", () => {
    const keys = generateVapidKeys();
    expect(vapidConfigFromEnv({})).toBeNull();
    expect(
      vapidConfigFromEnv({
        NEXT_PUBLIC_VAPID_PUBLIC_KEY: keys.publicKey,
        VAPID_PRIVATE_KEY: keys.privateKey,
      }),
    ).toBeNull();
    expect(
      vapidConfigFromEnv({
        NEXT_PUBLIC_VAPID_PUBLIC_KEY: keys.publicKey,
        VAPID_PRIVATE_KEY: keys.privateKey,
        VAPID_SUBJECT: "not-a-subject",
      }),
    ).toBeNull();
    expect(
      vapidConfigFromEnv({
        NEXT_PUBLIC_VAPID_PUBLIC_KEY: keys.publicKey,
        VAPID_PRIVATE_KEY: keys.privateKey,
        VAPID_SUBJECT: "mailto:admin@example.com",
      }),
    ).not.toBeNull();
  });
});

describe("sendPushNotification", () => {
  it("posts encrypted body with vapid auth; 410 = gone", async () => {
    const keys = generateVapidKeys();
    const ua = createECDH("prime256v1");
    const uaPublic = ua.generateKeys();
    let seen: { url: string; init: RequestInit } | null = null;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(null, { status: 410 });
    }) as typeof fetch;
    const result = await sendPushNotification(
      { ...keys, subject: "mailto:admin@example.com" },
      {
        endpoint: "https://push.example/sub/9",
        keys: { p256dh: b64urlEncode(uaPublic), auth: b64urlEncode(randomBytes(16)) },
      },
      { title: "t", body: "b", url: "/inbox", tag: "x", event: "message" },
      fakeFetch,
    );
    expect(result).toEqual({ ok: false, status: 410, gone: true });
    const headers = (seen as unknown as { init: RequestInit }).init
      .headers as Record<string, string>;
    expect(headers.Authorization).toContain("vapid t=");
    expect(headers["Content-Encoding"]).toBe("aes128gcm");
  });
  it("never throws on network failure", async () => {
    const keys = generateVapidKeys();
    const ua = createECDH("prime256v1");
    const uaPublic = ua.generateKeys();
    const result = await sendPushNotification(
      { ...keys, subject: "mailto:admin@example.com" },
      {
        endpoint: "https://push.example/sub/9",
        keys: { p256dh: b64urlEncode(uaPublic), auth: b64urlEncode(randomBytes(16)) },
      },
      { title: "t", body: "b", url: "/inbox", tag: "x", event: "order" },
      (async () => {
        throw new Error("down");
      }) as typeof fetch,
    );
    expect(result.ok).toBe(false);
  });
});
