// [CUSTOM — Angkon's fork] Chatwoot-gap #5: Email inbox.
// Minimal built-in SMTP sender (node:net / node:tls only —
// nodemailer is NOT in deps and no heavy native dependency
// was added for shared hosting). Supports implicit TLS
// (port 465 style) and STARTTLS upgrade (587 style), AUTH
// LOGIN, one recipient, plain-text message from logic.ts.
// Deliberately small: no attachments, no HTML, no pooling —
// one short connection per reply.
//
// SSRF guard: admin-supplied host is checked against
// private/loopback ranges literally (logic.ts) AND after DNS
// resolution here before dialing. Residual DNS-rebinding
// TOCTOU is accepted for this single-tenant, admin-only
// setting and noted in the feature README.

import { connect as netConnect, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { lookup } from 'node:dns/promises';
import {
  buildSmtpMessage,
  dotStuff,
  isPrivateMailHost,
  type OutboundEmail,
} from './logic';

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  /** true = implicit TLS from the first byte (465). */
  secure: boolean;
}

const TIMEOUT_MS = 20_000;

class SmtpSession {
  private socket: Socket;
  private buffer = '';
  private waiters: Array<{
    resolve: (line: string) => void;
    reject: (err: Error) => void;
  }> = [];
  private lines: string[] = [];
  private failure: Error | null = null;

  constructor(socket: Socket) {
    this.socket = socket;
    this.attach(socket);
  }

  private attach(socket: Socket) {
    this.socket = socket;
    socket.setEncoding('utf8');
    socket.setTimeout(TIMEOUT_MS, () => {
      this.fail(new Error('smtp_timeout'));
      socket.destroy();
    });
    socket.on('data', (chunk: string) => {
      this.buffer += chunk;
      let idx: number;
      while ((idx = this.buffer.indexOf('\r\n')) >= 0) {
        const line = this.buffer.slice(0, idx);
        this.buffer = this.buffer.slice(idx + 2);
        const waiter = this.waiters.shift();
        if (waiter) waiter.resolve(line);
        else this.lines.push(line);
      }
    });
    socket.on('error', (err) => this.fail(err));
    socket.on('close', () => {
      if (!this.failure) this.fail(new Error('smtp_connection_closed'));
    });
  }

  private fail(err: Error) {
    if (this.failure) return;
    this.failure = err;
    for (const waiter of this.waiters.splice(0)) waiter.reject(err);
  }

  private nextLine(): Promise<string> {
    const line = this.lines.shift();
    if (line !== undefined) return Promise.resolve(line);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  /** Read a (possibly multi-line) SMTP reply; returns code + text. */
  async readReply(): Promise<{ code: number; text: string }> {
    const parts: string[] = [];
    for (;;) {
      const line = await this.nextLine();
      parts.push(line);
      // "250-text" continues, "250 text" (or bare "250") ends.
      if (/^\d{3}( |$)/.test(line)) {
        return { code: Number(line.slice(0, 3)), text: parts.join('\n') };
      }
      if (!/^\d{3}-/.test(line)) {
        throw new Error(`smtp_bad_reply: ${line.slice(0, 120)}`);
      }
    }
  }

  async command(
    line: string,
    expect: number[]
  ): Promise<{ code: number; text: string }> {
    this.socket.write(`${line}\r\n`);
    const reply = await this.readReply();
    if (!expect.includes(reply.code)) {
      throw new Error(
        `smtp_rejected_${reply.code}: ${reply.text.slice(0, 200)}`
      );
    }
    return reply;
  }

  /** STARTTLS upgrade: swap the plain socket for a TLS one. */
  async upgradeTls(host: string): Promise<void> {
    const plain = this.socket;
    plain.removeAllListeners('data');
    plain.removeAllListeners('error');
    plain.removeAllListeners('close');
    plain.setTimeout(0);
    const secure = tlsConnect({ socket: plain, servername: host });
    await new Promise<void>((resolve, reject) => {
      secure.once('secureConnect', resolve);
      secure.once('error', reject);
    });
    this.buffer = '';
    this.lines = [];
    this.failure = null;
    this.attach(secure);
  }

  writeRaw(data: string) {
    this.socket.write(data);
  }

  close() {
    this.socket.destroy();
  }
}

async function assertPublicHost(host: string): Promise<void> {
  if (isPrivateMailHost(host)) throw new Error('smtp_host_not_allowed');
  const records = await lookup(host, { all: true }).catch(() => []);
  if (records.length === 0) throw new Error('smtp_host_unresolved');
  for (const record of records) {
    if (isPrivateMailHost(record.address)) {
      throw new Error('smtp_host_not_allowed');
    }
  }
}

/**
 * Send one plain-text email via SMTP. Throws with a short
 * machine-readable message on any failure; never logs the
 * password. Caller stores the reply as failed on throw.
 */
export async function sendViaSmtp(
  config: SmtpConfig,
  email: OutboundEmail
): Promise<void> {
  await assertPublicHost(config.host);
  const socket = config.secure
    ? tlsConnect({
        host: config.host,
        port: config.port,
        servername: config.host,
      })
    : netConnect({ host: config.host, port: config.port });
  await new Promise<void>((resolve, reject) => {
    const event = config.secure ? 'secureConnect' : 'connect';
    socket.once(event, resolve);
    socket.once('error', reject);
  });
  const session = new SmtpSession(socket);
  try {
    const greeting = await session.readReply();
    if (greeting.code !== 220) {
      throw new Error(`smtp_bad_greeting_${greeting.code}`);
    }
    const ehloName = email.fromAddress.split('@')[1] || 'localhost';
    let ehlo = await session.command(`EHLO ${ehloName}`, [250]);
    if (!config.secure) {
      if (!/STARTTLS/i.test(ehlo.text)) {
        // Refuse to send credentials over a plaintext socket.
        throw new Error('smtp_starttls_unavailable');
      }
      await session.command('STARTTLS', [220]);
      await session.upgradeTls(config.host);
      ehlo = await session.command(`EHLO ${ehloName}`, [250]);
    }
    if (!/AUTH[^\n]*LOGIN/i.test(ehlo.text)) {
      throw new Error('smtp_auth_login_unavailable');
    }
    await session.command('AUTH LOGIN', [334]);
    await session.command(
      Buffer.from(config.user, 'utf8').toString('base64'),
      [334]
    );
    await session.command(
      Buffer.from(config.password, 'utf8').toString('base64'),
      [235]
    );
    await session.command(`MAIL FROM:<${email.fromAddress}>`, [250]);
    await session.command(`RCPT TO:<${email.toAddress}>`, [250, 251]);
    await session.command('DATA', [354]);
    session.writeRaw(`${dotStuff(buildSmtpMessage(email))}.\r\n`);
    const done = await session.readReply();
    if (done.code !== 250) {
      throw new Error(`smtp_rejected_${done.code}: ${done.text.slice(0, 200)}`);
    }
    await session.command('QUIT', [221]).catch(() => undefined);
  } finally {
    session.close();
  }
}
