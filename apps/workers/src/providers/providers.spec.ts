import { afterEach, describe, expect, it, vi } from "vitest";
import { buildProviders, emailFrom, PermanentError, smtpTransport, toLocalGhanaFormat } from "./providers";

const log = { info: vi.fn(), warn: vi.fn() } as never;

describe("mNotify phone format", () => {
  it("turns Ghana numbers into the local 0XXXXXXXXX form mNotify expects", () => {
    expect(toLocalGhanaFormat("+233241234567")).toBe("0241234567");
    expect(toLocalGhanaFormat("233241234567")).toBe("0241234567");
    expect(toLocalGhanaFormat("0241234567")).toBe("0241234567");
    expect(toLocalGhanaFormat("241234567")).toBe("0241234567");
    expect(toLocalGhanaFormat("+233 24-123 (4567)")).toBe("0241234567");
  });
  it("refuses numbers outside Ghana and malformed ones (mNotify can't deliver them)", () => {
    expect(toLocalGhanaFormat("+2348031234567")).toBeNull();
    expect(toLocalGhanaFormat("+14155550123")).toBeNull();
    expect(toLocalGhanaFormat("02412")).toBeNull();
    expect(toLocalGhanaFormat("")).toBeNull();
  });
});

describe("mNotify sending", () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; vi.unstubAllGlobals(); });

  function sms() {
    process.env.MNOTIFY_API_KEY = "k3y";
    process.env.MNOTIFY_SENDER_ID = "AgriPrice";
    delete process.env.SMS_PROVIDER;
    return buildProviders(log).sms!;
  }

  it("is chosen automatically when MNOTIFY_API_KEY is set, and posts the documented quick-SMS body", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ status: "success", code: "2000", summary: { _id: "camp1" } }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const p = sms();
    expect(p.name).toBe("mnotify");
    await expect(p.send({ to: "+233241234567", body: "Your AgriPrice code is 123456" })).resolves.toEqual({ provider: "mnotify", messageId: "camp1" });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.mnotify.com/api/sms/quick?key=k3y");
    expect(JSON.parse(String(init.body))).toEqual({ recipient: ["0241234567"], sender: "AgriPrice", message: "Your AgriPrice code is 123456", is_schedule: false, schedule_date: "" });
  });
  it("treats an mNotify 'error' reply (e.g. unregistered sender id) as permanent, so it isn't retried forever", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ status: "error", code: "1003", message: "Sender id not registered" }), { status: 200 })));
    await expect(sms().send({ to: "0241234567", body: "x" })).rejects.toBeInstanceOf(PermanentError);
  });
  it("retries server errors but not client errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    await expect(sms().send({ to: "0241234567", body: "x" })).rejects.not.toBeInstanceOf(PermanentError);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad key", { status: 401 })));
    await expect(sms().send({ to: "0241234567", body: "x" })).rejects.toBeInstanceOf(PermanentError);
  });
  it("doesn't call mNotify for a number outside Ghana", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(sms().send({ to: "+14155550123", body: "x" })).rejects.toBeInstanceOf(PermanentError);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("SMTP settings", () => {
  it("uses SMTP_HOST/PORT/USERNAME/PASSWORD (465 = TLS from the start)", () => {
    expect(smtpTransport({ SMTP_HOST: "smtp.gmail.com", SMTP_PORT: "465", SMTP_USERNAME: "me@gmail.com", SMTP_PASSWORD: "app-pass" }))
      .toEqual({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: "me@gmail.com", pass: "app-pass" } });
    expect(smtpTransport({ SMTP_HOST: "smtp.example.com", SMTP_PORT: "587" })).toEqual({ host: "smtp.example.com", port: 587, secure: false });
  });
  it("still accepts a single SMTP_URL", () => {
    expect(smtpTransport({ SMTP_URL: "smtps://u:p@mail.example.com:465" })).toBe("smtps://u:p@mail.example.com:465");
  });
  it("sends from EMAIL_FROM, else SMTP_FROM with the AgriPrice name", () => {
    expect(emailFrom({ EMAIL_FROM: "AgriPrice <no-reply@agriprice.app>", SMTP_FROM: "me@gmail.com" })).toBe("AgriPrice <no-reply@agriprice.app>");
    expect(emailFrom({ SMTP_FROM: "me@gmail.com" })).toBe("AgriPrice <me@gmail.com>");
    expect(emailFrom({})).toBeUndefined();
  });
});
