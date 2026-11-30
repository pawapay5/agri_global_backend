import { SendEmailCommand, SESv2Client } from "@aws-sdk/client-sesv2";
import { importPKCS8, SignJWT } from "jose";
import nodemailer from "nodemailer";
import type { Logger } from "pino";

export type Channel = "push" | "email" | "sms" | "whatsapp";
export interface Message { to: string; subject?: string; body: string; data?: Record<string, unknown>; providerTemplate?: string | null; locale?: string }
export interface SendResult { provider: string; messageId: string | null }

/** Error that should NOT be retried (bad number, unregistered token, …). */
export class PermanentError extends Error {}

export interface Provider { name: string; channel: Channel; send(m: Message): Promise<SendResult> }

const env = process.env;

async function postJson(url: string, body: unknown, headers: Record<string, string>): Promise<any> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (res.status >= 400 && res.status < 500 && res.status !== 429) throw new PermanentError(`${res.status}: ${text.slice(0, 300)}`);
  if (!res.ok) throw new Error(`${res.status}: ${text.slice(0, 300)}`);
  return json;
}

// ── Push: FCM HTTP v1 ──
class FcmProvider implements Provider {
  name = "fcm"; channel = "push" as const;
  private token?: { value: string; exp: number };
  private sa = JSON.parse(env.FCM_SERVICE_ACCOUNT_JSON || "{}") as { client_email?: string; private_key?: string };

  private async accessToken(): Promise<string> {
    if (this.token && this.token.exp > Date.now() + 60_000) return this.token.value;
    const key = await importPKCS8(this.sa.private_key!, "RS256");
    const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/firebase.messaging" })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" }).setIssuer(this.sa.client_email!).setAudience("https://oauth2.googleapis.com/token")
      .setIssuedAt().setExpirationTime("1h").sign(key);
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    });
    const j = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: j.access_token, exp: Date.now() + j.expires_in * 1000 };
    return j.access_token;
  }

  async send(m: Message): Promise<SendResult> {
    const data = Object.fromEntries(Object.entries(m.data ?? {}).map(([k, v]) => [k, String(v)]));
    try {
      const j = await postJson(`https://fcm.googleapis.com/v1/projects/${env.FCM_PROJECT_ID}/messages:send`,
        { message: { token: m.to, notification: { title: m.subject, body: m.body }, data, android: { priority: "high" } } },
        { Authorization: `Bearer ${await this.accessToken()}` });
      return { provider: this.name, messageId: j.name ?? null };
    } catch (e) {
      if (e instanceof PermanentError && /UNREGISTERED|INVALID_ARGUMENT/.test(e.message)) throw new PermanentError(`token_invalid: ${e.message}`);
      throw e;
    }
  }
}

// ── SMS: mNotify / Africa's Talking / log ──
class AfricasTalkingProvider implements Provider {
  name = "africastalking"; channel = "sms" as const;
  async send(m: Message): Promise<SendResult> {
    const host = env.AT_USERNAME === "sandbox" ? "api.sandbox.africastalking.com" : "api.africastalking.com";
    const res = await fetch(`https://${host}/version1/messaging`, {
      method: "POST",
      headers: { apiKey: env.AT_API_KEY!, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ username: env.AT_USERNAME!, to: m.to, message: m.body, ...(env.AT_SENDER_ID ? { from: env.AT_SENDER_ID } : {}) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw res.status < 500 ? new PermanentError(`AT ${res.status}`) : new Error(`AT ${res.status}`);
    const j = (await res.json()) as { SMSMessageData?: { Recipients?: { messageId: string; status: string; statusCode: number }[] } };
    const r = j.SMSMessageData?.Recipients?.[0];
    if (!r || r.statusCode >= 400) throw new PermanentError(`AT rejected: ${r?.status ?? "no recipient"}`);
    return { provider: this.name, messageId: r.messageId };
  }
}

/**
 * mNotify wants recipients in local Ghana format (0XXXXXXXXX), as in its own docs ('0241234567'), not E.164.
 * Returns null for numbers outside Ghana, which mNotify doesn't deliver to (exported for tests).
 */
export function toLocalGhanaFormat(phone: string): string | null {
  const n = phone.replace(/[\s\-()]/g, "");
  const local = n.startsWith("+233") ? `0${n.slice(4)}` : n.startsWith("233") ? `0${n.slice(3)}` : n.startsWith("0") ? n : /^[2-5]\d{8}$/.test(n) ? `0${n}` : null;
  return local && /^0\d{9}$/.test(local) ? local : null;
}

class MnotifyProvider implements Provider {
  name = "mnotify"; channel = "sms" as const;
  async send(m: Message): Promise<SendResult> {
    const key = env.MNOTIFY_API_KEY;
    if (!key) throw new PermanentError("mnotify: MNOTIFY_API_KEY is not set");
    const recipient = toLocalGhanaFormat(m.to);
    if (!recipient) throw new PermanentError("mnotify: only Ghana numbers can be reached");
    const res = await fetch(`https://api.mnotify.com/api/sms/quick?key=${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      // The sender id must be registered (and approved) on the mNotify account; max 11 characters.
      body: JSON.stringify({ recipient: [recipient], sender: env.MNOTIFY_SENDER_ID || "AgriPrice", message: m.body, is_schedule: false, schedule_date: "" }),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    if (!res.ok) {
      // 4xx (bad key, bad request) won't succeed on retry; 429 and 5xx might.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) throw new PermanentError(`mnotify ${res.status}: ${text.slice(0, 200)}`);
      throw new Error(`mnotify ${res.status}`);
    }
    const j = (text ? JSON.parse(text) : {}) as { status?: string; code?: string | number; message?: string; summary?: { _id?: string } };
    // mNotify answers 200 with status "error" for problems like an unregistered sender id or no credit.
    if (j.status !== "success") throw new PermanentError(`mnotify ${j.code ?? "error"}: ${j.message ?? "rejected"}`);
    return { provider: this.name, messageId: j.summary?._id ?? null };
  }
}

class LogProvider implements Provider {
  constructor(public channel: Channel, private log: Logger) {}
  name = "log";
  async send(m: Message): Promise<SendResult> {
    // Development only: never enabled when NODE_ENV=production (see buildProviders).
    this.log.info({ channel: this.channel, to: m.to, subject: m.subject, body: m.body }, "DEV message (not sent)");
    return { provider: this.name, messageId: null };
  }
}

// ── Email: SES / Postmark / SMTP ──
class SesProvider implements Provider {
  name = "ses"; channel = "email" as const;
  private client = new SESv2Client({ region: env.AWS_SES_REGION });
  async send(m: Message): Promise<SendResult> {
    const r = await this.client.send(new SendEmailCommand({
      FromEmailAddress: env.EMAIL_FROM, Destination: { ToAddresses: [m.to] },
      Content: { Simple: { Subject: { Data: m.subject ?? "AgriPrice" }, Body: { Text: { Data: m.body } } } },
    }));
    return { provider: this.name, messageId: r.MessageId ?? null };
  }
}

class PostmarkProvider implements Provider {
  name = "postmark"; channel = "email" as const;
  async send(m: Message): Promise<SendResult> {
    const j = await postJson("https://api.postmarkapp.com/email",
      { From: env.EMAIL_FROM, To: m.to, Subject: m.subject ?? "AgriPrice", TextBody: m.body, MessageStream: "outbound" },
      { "X-Postmark-Server-Token": env.POSTMARK_TOKEN!, Accept: "application/json" });
    return { provider: this.name, messageId: j.MessageID ?? null };
  }
}

/**
 * SMTP settings: SMTP_HOST / SMTP_PORT / SMTP_USERNAME / SMTP_PASSWORD (e.g. Gmail: smtp.gmail.com, 465, an app password),
 * or a single SMTP_URL. Port 465 uses TLS from the start; other ports upgrade with STARTTLS. Exported for tests.
 */
export function smtpTransport(e: NodeJS.ProcessEnv): string | { host: string; port: number; secure: boolean; auth?: { user: string; pass: string } } {
  if (e.SMTP_HOST) {
    const port = Number(e.SMTP_PORT || 587);
    return { host: e.SMTP_HOST, port, secure: port === 465, ...(e.SMTP_USERNAME ? { auth: { user: e.SMTP_USERNAME, pass: e.SMTP_PASSWORD ?? "" } } : {}) };
  }
  return e.SMTP_URL || "smtp://localhost:1025";
}

/** Sender address: EMAIL_FROM, else SMTP_FROM (Gmail only sends as the signed-in account or its verified aliases). */
export function emailFrom(e: NodeJS.ProcessEnv): string | undefined {
  if (e.EMAIL_FROM) return e.EMAIL_FROM;
  if (!e.SMTP_FROM) return undefined;
  return e.SMTP_FROM.includes("<") ? e.SMTP_FROM : `AgriPrice <${e.SMTP_FROM}>`; // show a name, not just the address
}

class SmtpProvider implements Provider {
  name = "smtp"; channel = "email" as const;
  private t = nodemailer.createTransport(smtpTransport(env) as Parameters<typeof nodemailer.createTransport>[0]);
  async send(m: Message): Promise<SendResult> {
    try {
      const info = await this.t.sendMail({ from: emailFrom(env), to: m.to, subject: m.subject ?? "AgriPrice", text: m.body });
      return { provider: this.name, messageId: info.messageId ?? null };
    } catch (e) {
      // 5xx SMTP replies (bad address, rejected login) won't succeed on retry.
      const code = (e as { responseCode?: number }).responseCode;
      if (code && code >= 500) throw new PermanentError(`smtp ${code}: ${(e as Error).message.slice(0, 200)}`);
      throw e;
    }
  }
}

// ── WhatsApp Cloud API ──
class WhatsAppProvider implements Provider {
  name = "whatsapp"; channel = "whatsapp" as const;
  async send(m: Message): Promise<SendResult> {
    // Business-initiated messages must use an approved template. Free text is only allowed in the 24 h session window.
    const payload = m.providerTemplate
      ? { messaging_product: "whatsapp", to: m.to.replace("+", ""), type: "template",
          template: { name: m.providerTemplate, language: { code: m.locale ?? "en" }, components: [{ type: "body", parameters: [{ type: "text", text: m.body.slice(0, 1024) }] }] } }
      : { messaging_product: "whatsapp", to: m.to.replace("+", ""), type: "text", text: { body: m.body } };
    const j = await postJson(`https://graph.facebook.com/v19.0/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, payload, { Authorization: `Bearer ${env.WHATSAPP_TOKEN}` });
    return { provider: this.name, messageId: j.messages?.[0]?.id ?? null };
  }
}

export function buildProviders(log: Logger): Partial<Record<Channel, Provider>> {
  const prod = env.NODE_ENV === "production";
  const out: Partial<Record<Channel, Provider>> = {};
  if (env.FCM_PROJECT_ID && env.FCM_SERVICE_ACCOUNT_JSON) out.push = new FcmProvider();
  else if (!prod) out.push = new LogProvider("push", log);

  // mNotify when its key is set (unless another provider is chosen), Africa's Talking on request; dev logs otherwise.
  const sms = env.SMS_PROVIDER || (env.MNOTIFY_API_KEY ? "mnotify" : "log");
  if (sms === "mnotify") out.sms = new MnotifyProvider();
  else if (sms === "africastalking") out.sms = new AfricasTalkingProvider();
  else if (!prod) out.sms = new LogProvider("sms", log);
  else log.warn({ sms }, "no SMS provider configured: SMS notifications and phone codes won't be sent");

  const email = env.EMAIL_PROVIDER ?? "smtp";
  out.email = email === "ses" ? new SesProvider() : email === "postmark" ? new PostmarkProvider() : new SmtpProvider();

  if (env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_TOKEN) out.whatsapp = new WhatsAppProvider();
  else if (!prod) out.whatsapp = new LogProvider("whatsapp", log);
  return out;
}
