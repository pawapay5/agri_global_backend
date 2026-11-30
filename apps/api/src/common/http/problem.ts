import {
  ArgumentsHost, BadRequestException, Catch, ExceptionFilter, HttpException, HttpStatus, Logger, ValidationError, ValidationPipe,
} from "@nestjs/common";
import { ThrottlerException } from "@nestjs/throttler";
import type { Request, Response } from "express";

const BASE = "https://agriprice.app/problems/";

/** Domain error with a stable machine code; rendered as RFC 9457 problem+json. */
export class AppError extends HttpException {
  constructor(
    readonly httpStatus: number,
    readonly code: string,
    readonly title: string,
    readonly detail?: string,
    readonly extra?: Record<string, unknown>,
  ) {
    super({ code, title, detail }, httpStatus);
  }
  static notFound(entity: string, detail?: string) { return new AppError(404, `${entity}_not_found`, `${entity} not found`, detail); }
  static unauthorized(code = "unauthorized", detail?: string) { return new AppError(401, code, "Unauthorized", detail); }
  static forbidden(code = "forbidden", detail?: string) { return new AppError(403, code, "Forbidden", detail); }
  static badRequest(code: string, detail?: string) { return new AppError(400, code, "Bad request", detail); }
  static conflict(code: string, detail?: string) { return new AppError(409, code, "Conflict", detail); }
  static tooMany(code: string, detail?: string, retryAfterSeconds?: number) {
    return new AppError(429, code, "Too many requests", detail, retryAfterSeconds ? { retryAfterSeconds } : undefined);
  }
  static unprocessable(code: string, detail: string) { return new AppError(422, code, "Unprocessable entity", detail); }
}

export class ValidationFailed extends BadRequestException {
  constructor(readonly errors: { field: string; message: string }[]) { super("validation_failed"); }
}

function flatten(errors: ValidationError[], prefix = ""): { field: string; message: string }[] {
  return errors.flatMap((e) => {
    const field = prefix ? `${prefix}.${e.property}` : e.property;
    const own = Object.values(e.constraints ?? {}).map((message) => ({ field, message }));
    return [...own, ...flatten(e.children ?? [], field)];
  });
}

export const validationPipe = () =>
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: { enableImplicitConversion: false },
    exceptionFactory: (errors) => new ValidationFailed(flatten(errors)),
  });

@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly log = new Logger("http");

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { id?: string }>();
    const requestId = req.id;
    let body: Record<string, unknown>;
    let status: number;

    if (exception instanceof ValidationFailed) {
      status = 422;
      body = { type: `${BASE}validation`, title: "Validation failed", status, code: "validation_failed", errors: exception.errors };
    } else if (exception instanceof AppError) {
      status = exception.httpStatus;
      body = { type: BASE + exception.code.replace(/_/g, "-"), title: exception.title, status, code: exception.code, detail: exception.detail, ...exception.extra };
      if (exception.extra?.retryAfterSeconds) res.setHeader("Retry-After", String(exception.extra.retryAfterSeconds));
    } else if (exception instanceof ThrottlerException) {
      status = 429;
      body = { type: `${BASE}rate-limited`, title: "Too many requests", status, code: "rate_limited" };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const r = exception.getResponse();
      const detail = typeof r === "string" ? r : (r as { message?: string | string[] }).message;
      const text = Array.isArray(detail) ? detail.join("; ") : detail;
      const known = uploadProblem(text);
      body = known ? { type: BASE + known.code.replace(/_/g, "-"), title: HttpStatus[status] ?? "Error", status, code: known.code, detail: known.detail }
        : { type: "about:blank", title: HttpStatus[status] ?? "Error", status, code: `http_${status}`, detail: text };
    } else if (dbInputProblem(exception)) {
      // Bad input that only the database caught (an unknown currency, a value outside a CHECK): the caller's fault, so a
      // 422 they can act on rather than a 500. Logged so a missing API-level check gets noticed and added.
      const p = dbInputProblem(exception)!;
      status = 422;
      this.log.warn({ requestId, pg: (exception as { code?: string }).code, constraint: (exception as { constraint?: string }).constraint }, "input rejected by database");
      body = { type: BASE + p.code.replace(/_/g, "-"), title: "Unprocessable entity", status, code: p.code, detail: p.detail };
    } else {
      status = 500;
      this.log.error({ err: exception, requestId }, "Unhandled error");
      body = { type: `${BASE}internal`, title: "Internal server error", status, code: "internal_error" };
    }
    res.status(status).type("application/problem+json").json({ ...body, instance: req.originalUrl, requestId });
  }
}

/**
 * File-upload rejections (from the multipart layer, before any handler runs) arrive as plain HTTP errors with English
 * messages. Give them a code and a sentence a person can act on (exported for tests).
 */
export function uploadProblem(message: string | undefined): { code: string; detail: string } | null {
  if (!message) return null;
  if (/too many files/i.test(message)) return { code: "upload_too_many_files", detail: "Too many files were sent with this request." };
  if (/unexpected field/i.test(message)) return { code: "upload_unexpected_field", detail: "A file was sent under a name this form doesn't accept." };
  if (/file too large/i.test(message)) return { code: "file_too_large", detail: "That file is too large. Files must be 10 MB or smaller." };
  if (/too many parts|too many fields|field value too long/i.test(message)) return { code: "upload_invalid", detail: "The upload couldn't be read. Try again with fewer or smaller files." };
  return null;
}

/**
 * Postgres errors that mean "this input isn't valid" rather than "the server broke" (exported for tests). The detail
 * names the column but never echoes the stored row.
 */
export function dbInputProblem(e: unknown): { code: string; detail: string } | null {
  const pg = e as { code?: unknown; column?: string; constraint?: string; detail?: string };
  if (typeof pg?.code !== "string" || !/^[0-9A-Z]{5}$/.test(pg.code)) return null;
  const field = pg.detail?.match(/^Key \(([a-z_]+)\)=/)?.[1] ?? pg.column ?? pg.constraint?.replace(/_(fkey|check)$/, "").replace(/^[a-z]+_/, "");
  switch (pg.code) {
    case "23503": return { code: "invalid_reference", detail: field ? `The ${field.replace(/_/g, " ")} you sent isn't one we know` : "A value you sent refers to something that doesn't exist" };
    case "23514": return { code: "invalid_value", detail: field ? `The ${field.replace(/_/g, " ")} you sent isn't allowed` : "A value you sent isn't allowed" };
    case "22P02": case "22003": case "22007": case "22008": return { code: "invalid_value", detail: "A value you sent isn't in the right format" };
    default: return null;
  }
}
