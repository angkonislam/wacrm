// [CUSTOM — Angkon's fork] Chatwoot-gap #5: Email inbox tests.
// Pure logic only — no real mailbox, no real email, no network.

import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildSmtpMessage,
  decodeEncodedWords,
  dotStuff,
  encodeHeaderValue,
  extractThreadRefs,
  htmlToText,
  isPrivateMailHost,
  mailboxStatus,
  maskSecret,
  normalizeMessageId,
  normalizeSubject,
  parseAddressList,
  parseBrevoInboundEvent,
  parseComposeInput,
  parseEmailAddress,
  parseMailboxConfig,
  parseResendInboundEvent,
  replySubject,
  threadKeyFor,
  verifyBrevoSecret,
  verifyResendSignature,
} from './logic';

describe('address parsing', () => {
  it('parses name + angle address, lowercases the address', () => {
    expect(parseEmailAddress('Rahim Uddin <Rahim@Example.COM>')).toEqual({
      name: 'Rahim Uddin',
      address: 'rahim@example.com',
    });
  });
  it('parses quoted names and bare addresses', () => {
    expect(
      parseEmailAddress('"Miya\'R Dokan" <shop@miyardokan.com>')?.name
    ).toBe("Miya'R Dokan");
    expect(parseEmailAddress('customer@mail.com')).toEqual({
      name: null,
      address: 'customer@mail.com',
    });
  });
  it('rejects junk', () => {
    expect(parseEmailAddress('not-an-email')).toBeNull();
    expect(parseEmailAddress('Name <bad@>')).toBeNull();
    expect(parseEmailAddress('')).toBeNull();
    expect(parseEmailAddress(null)).toBeNull();
  });
  it('parses lists and dedupes', () => {
    const list = parseAddressList(['A <a@x.com>', 'b@y.com, A <a@x.com>']);
    expect(list.map((p) => p.address)).toEqual(['a@x.com', 'b@y.com']);
  });
  it('decodes encoded-word names', () => {
    const encoded = `=?UTF-8?B?${Buffer.from('রহিম', 'utf8').toString('base64')}?= <r@x.com>`;
    expect(parseEmailAddress(encoded)?.name).toBe('রহিম');
    expect(
      decodeEncodedWords('=?UTF-8?Q?Order_=E0=A6=A6=E0=A6=BE=E0=A6=AE?=')
    ).toContain('দাম');
  });
});

describe('subjects + threading', () => {
  it('normalizes Re/Fwd prefixes for thread matching', () => {
    expect(normalizeSubject('Re: Re: Fwd: Order #5  ')).toBe('order #5');
    expect(normalizeSubject('RE[2]: Delivery?')).toBe('delivery?');
    expect(normalizeSubject(null)).toBe('');
  });
  it('reply subject gets exactly one Re:', () => {
    expect(replySubject('Order #5')).toBe('Re: Order #5');
    expect(replySubject('Re: Order #5')).toBe('Re: Order #5');
    expect(replySubject('')).toBe('Re: (no subject)');
  });
  it('thread key is sender + normalized subject', () => {
    expect(threadKeyFor('A@X.com', 'Re: Price?')).toBe(
      threadKeyFor('a@x.com', 'Price?')
    );
    expect(threadKeyFor('a@x.com', 'Price?')).not.toBe(
      threadKeyFor('a@x.com', 'Delivery?')
    );
  });
  it('normalizes Message-IDs', () => {
    expect(normalizeMessageId('<abc@x.com>')).toBe('<abc@x.com>');
    expect(normalizeMessageId('abc@x.com')).toBe('<abc@x.com>');
    expect(normalizeMessageId('junk')).toBeNull();
  });
  it('extracts threading refs from object and array headers', () => {
    const fromObject = extractThreadRefs({
      'Message-ID': '<m2@x.com>',
      'In-Reply-To': '<m1@x.com>',
      References: '<m0@x.com> <m1@x.com>',
    });
    expect(fromObject).toEqual({
      messageId: '<m2@x.com>',
      inReplyTo: '<m1@x.com>',
      references: ['<m0@x.com>', '<m1@x.com>'],
    });
    const fromArray = extractThreadRefs([
      { name: 'references', value: '<m0@x.com> <m1@x.com>' },
    ]);
    expect(fromArray.inReplyTo).toBe('<m1@x.com>');
    expect(extractThreadRefs(null)).toEqual({
      messageId: null,
      inReplyTo: null,
      references: [],
    });
  });
});

describe('Resend webhook signature (Svix)', () => {
  const secretBytes = Buffer.from('test-signing-secret-bytes-0123456789');
  const secret = `whsec_${secretBytes.toString('base64')}`;
  const body = JSON.stringify({ type: 'email.received', data: {} });
  const now = 1_800_000_000;
  const sign = (id: string, ts: number, payload: string) =>
    `v1,${createHmac('sha256', secretBytes)
      .update(`${id}.${ts}.${payload}`)
      .digest('base64')}`;

  it('accepts a valid signature', () => {
    expect(
      verifyResendSignature(
        body,
        {
          id: 'msg_1',
          timestamp: String(now),
          signature: sign('msg_1', now, body),
        },
        secret,
        now
      )
    ).toBe(true);
  });
  it('accepts when one of several signatures matches (key rotation)', () => {
    const signature = `v1,${Buffer.alloc(32).toString('base64')} ${sign('msg_1', now, body)}`;
    expect(
      verifyResendSignature(
        body,
        { id: 'msg_1', timestamp: String(now), signature },
        secret,
        now
      )
    ).toBe(true);
  });
  it('rejects tampered body, wrong secret, stale timestamp, missing pieces', () => {
    const headers = {
      id: 'msg_1',
      timestamp: String(now),
      signature: sign('msg_1', now, body),
    };
    expect(verifyResendSignature(`${body} `, headers, secret, now)).toBe(false);
    expect(
      verifyResendSignature(body, headers, 'whsec_d3Jvbmctc2VjcmV0', now)
    ).toBe(false);
    expect(verifyResendSignature(body, headers, secret, now + 3600)).toBe(
      false
    );
    expect(verifyResendSignature(body, headers, null, now)).toBe(false);
    expect(
      verifyResendSignature(body, { ...headers, signature: null }, secret, now)
    ).toBe(false);
    expect(
      verifyResendSignature(body, { ...headers, id: null }, secret, now)
    ).toBe(false);
  });
});

describe('Resend event parsing', () => {
  it('parses email.received metadata', () => {
    const event = parseResendInboundEvent({
      type: 'email.received',
      data: {
        email_id: 'em_123',
        from: 'Customer <c@example.com>',
        to: ['shop@miyardokan.com'],
        cc: [],
        received_for: ['shop@miyardokan.com'],
        subject: 'দাম কত?',
        message_id: '<m1@example.com>',
        attachments: [{ id: 'att_1' }],
      },
    });
    expect(event?.emailId).toBe('em_123');
    expect(event?.from?.address).toBe('c@example.com');
    expect(event?.to.map((t) => t.address)).toEqual(['shop@miyardokan.com']);
    expect(event?.messageId).toBe('<m1@example.com>');
    expect(event?.attachmentCount).toBe(1);
  });
  it('ignores other event types and malformed payloads', () => {
    expect(
      parseResendInboundEvent({ type: 'email.delivered', data: {} })
    ).toBeNull();
    expect(
      parseResendInboundEvent({ type: 'email.received', data: {} })
    ).toBeNull();
    expect(parseResendInboundEvent(null)).toBeNull();
    expect(parseResendInboundEvent('nope')).toBeNull();
  });
  it('html fallback strips tags', () => {
    expect(htmlToText('<p>Hello<br><b>world</b> &amp; all</p>')).toBe(
      'Hello\nworld & all'
    );
  });
});

describe('secret masking + mailbox status', () => {
  it('mask never contains any part of the secret', () => {
    const secret = 'super-secret-password-123';
    const mask = maskSecret(secret);
    expect(mask).toBe('••••••••');
    expect(mask).not.toContain('super');
    expect(maskSecret(null)).toBeNull();
    expect(maskSecret('')).toBeNull();
  });
  it('reply requires enabled + complete SMTP or Resend + from', () => {
    const base = {
      enabled: true,
      fromAddress: 'shop@miyardokan.com',
      smtpHost: null,
      smtpUser: null,
      hasSmtpPassword: false,
      hasResendSigningSecret: true,
      hasResendApiKey: false,
    };
    expect(mailboxStatus(base)).toEqual({
      inboundReady: true,
      replyReady: false,
      replyVia: null,
    });
    expect(mailboxStatus({ ...base, hasResendApiKey: true }).replyVia).toBe(
      'resend'
    );
    expect(
      mailboxStatus({
        ...base,
        smtpHost: 'smtp.example.com',
        smtpUser: 'shop@miyardokan.com',
        hasSmtpPassword: true,
        hasResendApiKey: true,
      }).replyVia
    ).toBe('smtp');
    expect(
      mailboxStatus({ ...base, enabled: false, hasResendApiKey: true })
        .replyReady
    ).toBe(false);
  });
});

describe('mailbox config validation + SSRF guard', () => {
  it('normalizes valid config, nulls invalid fields', () => {
    const cfg = parseMailboxConfig({
      fromAddress: 'Shop@MiyaRDokan.com',
      smtpHost: 'not a host',
      smtpPort: 70000,
    });
    expect(cfg.fromAddress).toBe('shop@miyardokan.com');
    expect(cfg.smtpHost).toBeNull();
    expect(cfg.smtpPort).toBeNull();
  });
  it('blocks private/loopback mail hosts', () => {
    for (const host of [
      'localhost',
      '127.0.0.1',
      '10.0.0.5',
      '192.168.1.1',
      '172.16.0.1',
      '169.254.169.254',
      '::1',
      'fe80::1',
      'printer.local',
    ]) {
      expect(isPrivateMailHost(host), host).toBe(true);
    }
    expect(isPrivateMailHost('smtp.gmail.com')).toBe(false);
    expect(parseMailboxConfig({ smtpHost: '127.0.0.1' }).smtpHost).toBeNull();
  });
});

describe('SMTP message building', () => {
  const email = {
    fromName: "Miya'R Dokan",
    fromAddress: 'shop@miyardokan.com',
    toAddress: 'c@example.com',
    subject: 'Re: দাম কত?',
    text: 'আসসালামু আলাইকুম, দাম RM 25।\n.যত্ন নিন',
    messageId: '<reply1@miyardokan.com>',
    inReplyTo: '<m1@example.com>',
    references: ['<m0@example.com>'],
    date: new Date('2026-12-27T00:00:00Z'),
  };
  it('builds headers with threading + encoded subject + base64 body', () => {
    const raw = buildSmtpMessage(email);
    expect(raw).toContain("From: Miya'R Dokan <shop@miyardokan.com>");
    expect(raw).toContain('To: c@example.com');
    expect(raw).toContain('Subject: =?UTF-8?B?');
    expect(raw).toContain('In-Reply-To: <m1@example.com>');
    expect(raw).toContain('References: <m0@example.com> <m1@example.com>');
    const body = raw.split('\r\n\r\n')[1].replace(/\r\n/g, '');
    expect(Buffer.from(body, 'base64').toString('utf8')).toBe(email.text);
  });
  it('strips CRLF header injection', () => {
    expect(encodeHeaderValue('Hi\r\nBcc: evil@x.com')).not.toContain('\r');
    expect(encodeHeaderValue('Hi\r\nBcc: evil@x.com')).not.toContain('\n');
  });
  it('dot-stuffs leading dots', () => {
    expect(dotStuff('a\r\n.b\r\nc')).toBe('a\r\n..b\r\nc');
    expect(dotStuff('.first')).toBe('..first');
  });
});

describe('Brevo inbound parsing', () => {
  const payload = {
    event: 'inboundEmailProcessed',
    items: [
      {
        Uuid: 'uuid-1',
        MessageId: '<m9@example.com>',
        InReplyTo: '<m8@example.com>',
        From: { Address: 'Customer@Example.com', Name: 'Rahim' },
        To: [{ Address: 'support@miyardokan.com', Name: 'Support' }],
        Cc: [],
        Subject: 'Re: Order #5',
        RawTextBody: 'দাম কত?',
        RawHtmlBody: '<p>ignored</p>',
        Attachments: [{ Name: 'a.pdf' }],
        Headers: { References: '<m7@example.com> <m8@example.com>' },
      },
    ],
  };
  it('parses items with body, threading headers, namespaced dedupe id', () => {
    const [item] = parseBrevoInboundEvent(payload);
    expect(item.emailId).toBe('brevo:uuid-1');
    expect(item.from).toEqual({ address: 'customer@example.com', name: 'Rahim' });
    expect(item.to.map((t) => t.address)).toEqual(['support@miyardokan.com']);
    expect(item.text).toBe('দাম কত?');
    expect(item.attachmentCount).toBe(1);
    expect(extractThreadRefs(item.headers)).toEqual({
      messageId: '<m9@example.com>',
      inReplyTo: '<m8@example.com>',
      references: ['<m7@example.com>', '<m8@example.com>'],
    });
  });
  it('falls back to HTML body and MessageId dedupe', () => {
    const [item] = parseBrevoInboundEvent({
      items: [
        {
          MessageId: 'm10@example.com',
          From: 'a@x.com',
          To: 'support@miyardokan.com',
          RawHtmlBody: '<p>Hello<br>world</p>',
        },
      ],
    });
    expect(item.emailId).toBe('brevo:<m10@example.com>');
    expect(item.text).toBe('Hello\nworld');
    expect(item.subject).toBe('(no subject)');
  });
  it('ignores other events and malformed payloads', () => {
    expect(parseBrevoInboundEvent({ event: 'delivered', items: [{}] })).toEqual([]);
    expect(parseBrevoInboundEvent({ items: 'nope' })).toEqual([]);
    expect(parseBrevoInboundEvent(null)).toEqual([]);
    expect(parseBrevoInboundEvent({ items: [{ From: 'a@x.com' }] })).toEqual([]);
  });
  it('secret check is exact and fail-closed', () => {
    expect(verifyBrevoSecret('s3cret', 's3cret')).toBe(true);
    expect(verifyBrevoSecret('wrong', 's3cret')).toBe(false);
    expect(verifyBrevoSecret(null, 's3cret')).toBe(false);
    expect(verifyBrevoSecret('s3cret', null)).toBe(false);
    expect(verifyBrevoSecret('', '')).toBe(false);
  });
});

describe('compose input', () => {
  it('accepts contact-style recipient, subject, body', () => {
    expect(parseComposeInput({ to: 'Rahim <Rahim@Example.com>', subject: ' Order update ', text: ' Hello ' }))
      .toEqual({ ok: true, value: { to: { name: 'Rahim', address: 'rahim@example.com' }, subject: 'Order update', text: 'Hello' } });
  });
  it('rejects bad address / empty subject / empty body by field', () => {
    expect(parseComposeInput({ to: 'nope', subject: 'x', text: 'y' })).toEqual({ ok: false, field: 'to' });
    expect(parseComposeInput({ to: 'a@b.com', subject: ' ', text: 'y' })).toEqual({ ok: false, field: 'subject' });
    expect(parseComposeInput({ to: 'a@b.com', subject: 'x', text: '' })).toEqual({ ok: false, field: 'text' });
  });
  it('strips header injection from subject', () => {
    const r = parseComposeInput({ to: 'a@b.com', subject: 'Hi\r\nBcc: x@y.com', text: 'y' });
    expect(r.ok && r.value.subject).toBe('Hi Bcc: x@y.com');
  });
});

// [CUSTOM EDIT] Attachments
describe('email attachments', () => {
  it('builds multipart/mixed SMTP message with file part', () => {
    const raw = buildSmtpMessage({
      fromName: "Miya'R Dokan",
      fromAddress: 'support@miyardokan.com',
      toAddress: 'customer@example.com',
      subject: 'Price list',
      text: 'Attached.',
      messageId: '<test@miyardokan.com>',
      inReplyTo: null,
      references: [],
      date: new Date('2026-12-29T12:00:00Z'),
      attachments: [
        { name: 'price.pdf', mime: 'application/pdf', content: Buffer.from('%PDF-fake') },
      ],
    });
    expect(raw).toContain('multipart/mixed');
    expect(raw).toContain('filename="price.pdf"');
    expect(raw).toContain(Buffer.from('%PDF-fake').toString('base64'));
    expect(raw).toContain(Buffer.from('Attached.').toString('base64'));
  });
  it('parses Brevo attachment metadata', () => {
    const [item] = parseBrevoInboundEvent({
      event: 'inboundEmailProcessed',
      items: [{
        Uuid: 'u1',
        From: { Address: 'a@x.com' },
        Subject: 'Photo',
        RawTextBody: 'see attached',
        Attachments: [{
          Name: 'shot.jpg', ContentType: 'image/jpeg',
          ContentLength: 123, DownloadToken: 'tok1',
        }],
      }],
    });
    expect(item.attachments).toEqual([{
      name: 'shot.jpg', mime: 'image/jpeg', size: 123,
      downloadToken: 'tok1', downloadUrl: null,
    }]);
  });
});
