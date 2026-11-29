import { Body, Controller, Get, HttpCode, Injectable, Logger, Param, ParseUUIDPipe, Post, Put, Query, UploadedFile, UploadedFiles, UseInterceptors } from "@nestjs/common";
import { FileFieldsInterceptor, FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsDateString, IsIn, IsOptional, IsString, Length, Matches, MaxLength, ValidateIf } from "class-validator";
import { randomUUID } from "node:crypto";
import { AuditService } from "../../common/audit/audit.service";
import { AuthUser, CurrentUser, Roles } from "../../common/auth/auth.common";
import { Sql } from "../../common/db/database.module";
import { AppError } from "../../common/http/problem";
import { QueueService } from "../../common/queue/queues";
import { StorageService } from "../../common/storage/storage.service";
import { PagedQuery, upperIso } from "../geo/geo.dto";
import { clamdScan } from "../uploads/media.service";
import { ORDER_DOC_KINDS, SHIPMENT_MODES } from "./trade.logic";

export const MAX_DOC_BYTES = 10 * 1024 * 1024;
const LINK_SECONDS = 300;

/** Real file type from the first bytes, not the claimed MIME type (exported for tests). */
export function sniffDocument(buf: Buffer): "application/pdf" | "image/jpeg" | "image/png" | "image/webp" | null {
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}
/** Keeps a safe display name: no paths, no control characters (exported for tests). */
export const safeFileName = (n: string) => (n.split(/[\\/]/).pop() ?? "document").replace(/[^\w.\- ()]/g, "_").slice(0, 120) || "document";

export class ShipmentDto {
  @IsIn(SHIPMENT_MODES) mode: string;
  @IsString() @Length(2, 80) carrier: string;
  @IsString() @Length(2, 80) trackingNumber: string;
  @IsOptional() @ValidateIf((_, v) => v != null && v !== "") @Matches(/^https?:\/\/\S+$/) @MaxLength(500) trackingUrl?: string;
  @IsOptional() @IsDateString() departedAt?: string;
  @IsOptional() @IsDateString() eta?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
export class DocumentDto { @IsIn(ORDER_DOC_KINDS) kind: string }
export class BuyerVerificationDto {
  @IsString() @Length(2, 160) companyName: string;
  @IsString() @Length(2, 60) registrationNumber: string;
  @Transform(upperIso) @Matches(/^[A-Z]{2}$/) companyCountry: string;
  @IsOptional() @ValidateIf((_, v) => v != null && v !== "") @Matches(/^https?:\/\/\S+$/) @MaxLength(300) website?: string;
  @IsOptional() @IsString() @MaxLength(60) importLicence?: string;
}
export class BuyerQueueQuery extends PagedQuery { @IsOptional() @IsIn(["pending", "verified", "rejected"]) status?: "pending" | "verified" | "rejected" }
export class BuyerDecisionDto {
  @IsIn(["approve", "reject"]) decision: "approve" | "reject";
  @ValidateIf((d: BuyerDecisionDto) => d.decision === "reject") @IsString() @Length(5, 500) reason?: string;
}

type Party = "buyer" | "seller" | "admin";

@Injectable()
export class TradeService {
  private readonly log = new Logger(TradeService.name);
  constructor(private readonly sql: Sql, private readonly storage: StorageService, private readonly queue: QueueService, private readonly audit: AuditService) {}

  private async order(user: AuthUser, id: string) {
    const o = await this.sql.one<{ id: string; buyer_id: string; seller_id: string; status: string; trade_type: string }>(
      `SELECT id, buyer_id, seller_id, status, trade_type FROM orders WHERE id = $1`, [id]);
    const party: Party | null = !o ? null : user.role === "admin" ? "admin" : o.buyer_id === user.id ? "buyer" : o.seller_id === user.id ? "seller" : null;
    if (!o || !party) throw AppError.notFound("order");
    return { o, party };
  }

  private notify(userId: string, orderId: string, title: string, body: string, key: string) {
    return this.queue.dispatch({ userId, category: "market_update", templateKey: "order.update", params: { title, body }, data: { orderId, link: `/app/marketplace/orders/${orderId}` },
      channels: ["email", "in_app", "push"], dedupeKey: key });
  }

  /** Seller (or admin) records how the goods travel; the buyer is told straight away. */
  async shipment(user: AuthUser, orderId: string, d: ShipmentDto) {
    const { o, party } = await this.order(user, orderId);
    if (party === "buyer") throw AppError.forbidden("seller_only", "Only the seller adds shipment details");
    if (!["accepted", "in_transit", "delivered"].includes(o.status)) throw AppError.conflict("order_state", "Shipment details can be added once the order is accepted");
    if (d.departedAt && d.eta && d.eta < d.departedAt) throw AppError.unprocessable("eta_before_departure", "The arrival date is before the departure date");
    await this.sql.exec(
      `INSERT INTO order_shipments (order_id, mode, carrier, tracking_number, tracking_url, departed_at, eta, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (order_id) DO UPDATE SET mode = EXCLUDED.mode, carrier = EXCLUDED.carrier, tracking_number = EXCLUDED.tracking_number, tracking_url = EXCLUDED.tracking_url,
         departed_at = EXCLUDED.departed_at, eta = EXCLUDED.eta, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [o.id, d.mode, d.carrier.trim(), d.trackingNumber.trim(), d.trackingUrl?.trim() || null, d.departedAt ?? null, d.eta ?? null, user.id]);
    await this.sql.exec(`INSERT INTO order_updates (order_id, kind, body, actor_id, actor_role) VALUES ($1,'shipment',$2,$3,$4)`,
      [o.id, JSON.stringify({ mode: d.mode, carrier: d.carrier.trim(), trackingNumber: d.trackingNumber.trim(), eta: d.eta ?? null, note: d.note?.trim() || null }), user.id, party]);
    await this.notify(o.buyer_id, o.id, "Shipment update", `Your order is with ${d.carrier.trim()} (tracking ${d.trackingNumber.trim()})${d.eta ? `, expected ${d.eta}` : ""}.`, `ship:${o.id}:${Date.now()}`);
    await this.audit.record({ actorId: user.id, action: "order.shipment.update", entity: "order", entityId: o.id, data: { mode: d.mode, carrier: d.carrier } });
  }

  /** Trade documents (invoice, phytosanitary certificate, bill of lading…), stored privately. */
  async upload(user: AuthUser, orderId: string, kind: string, file: Express.Multer.File | undefined) {
    const { o, party } = await this.order(user, orderId);
    if (["pending_payment", "cancelled", "refunded"].includes(o.status)) throw AppError.conflict("order_state", "Documents can be added once the order is paid");
    const type = await this.check(file);
    const key = `orders/${o.id}/${randomUUID()}`;
    await this.storage.put(this.storage.cfg.s3.reportsBucket, key, file!.buffer, type);
    const name = safeFileName(file!.originalname);
    const doc = await this.sql.one<{ id: string }>(
      `INSERT INTO order_documents (order_id, kind, file_key, file_name, content_type, size_bytes, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [o.id, kind, key, name, type, file!.size, user.id]);
    await this.sql.exec(`INSERT INTO order_updates (order_id, kind, body, actor_id, actor_role) VALUES ($1,'document',$2,$3,$4)`,
      [o.id, JSON.stringify({ kind, fileName: name }), user.id, party]);
    const other = party === "buyer" ? o.seller_id : o.buyer_id;
    await this.notify(other, o.id, "New order document", `A ${kind.replace(/_/g, " ")} was added to your order.`, `doc:${doc!.id}`);
    await this.audit.record({ actorId: user.id, action: "order.document.upload", entity: "order", entityId: o.id, data: { kind } });
    return { id: doc!.id };
  }

  async documentLink(user: AuthUser, orderId: string, docId: string) {
    await this.order(user, orderId);
    const d = await this.sql.one<{ file_key: string; file_name: string }>(`SELECT file_key, file_name FROM order_documents WHERE id = $1 AND order_id = $2`, [docId, orderId]);
    if (!d) throw AppError.notFound("document");
    return { url: await this.storage.signedGetUrl(this.storage.cfg.s3.reportsBucket, d.file_key, LINK_SECONDS, d.file_name), expiresInSeconds: LINK_SECONDS };
  }

  private async check(file: Express.Multer.File | undefined) {
    if (!file) throw AppError.unprocessable("file_required", "Attach the document");
    if (file.size > MAX_DOC_BYTES) throw AppError.unprocessable("file_too_large", "Documents must be 10 MB or smaller");
    const type = sniffDocument(file.buffer);
    if (!type) throw AppError.unprocessable("file_type", "Use a PDF, JPEG, PNG or WebP file");
    const host = process.env.CLAMAV_HOST;
    if (host) {
      const r = await clamdScan(file.buffer, host, Number(process.env.CLAMAV_PORT ?? 3310)).catch(() => {
        throw new AppError(503, "scan_unavailable", "Service unavailable", "Uploads are temporarily unavailable");
      });
      if (!r.clean) throw AppError.unprocessable("file_infected", "This file was rejected by the virus scanner");
    } else if (process.env.NODE_ENV === "production") {
      throw new AppError(503, "scan_unavailable", "Service unavailable", "Virus scanning is not configured");
    }
    return type;
  }

  // ── Business check for buyers ──
  async myVerification(user: AuthUser) {
    const v = await this.sql.one<Record<string, any>>(`SELECT * FROM buyer_verifications WHERE user_id = $1`, [user.id]);
    return v ? { status: v.status, companyName: v.company_name, registrationNumber: v.registration_number, companyCountry: v.company_country, website: v.website,
      importLicence: v.import_licence, submittedAt: v.submitted_at.toISOString(), rejectionReason: v.status === "rejected" ? v.rejection_reason : null } : { status: "none" };
  }

  async submitVerification(user: AuthUser, d: BuyerVerificationDto, files: { registrationDoc?: Express.Multer.File; licenceDoc?: Express.Multer.File }) {
    const cur = await this.sql.one<{ status: string }>(`SELECT status FROM buyer_verifications WHERE user_id = $1`, [user.id]);
    if (cur?.status === "pending") throw AppError.conflict("verification_pending", "Your business details are already being checked");
    if (cur?.status === "verified") throw AppError.conflict("already_verified", "Your business is already verified");
    if (!files.registrationDoc) throw AppError.unprocessable("registration_doc_required", "Add your company registration certificate");
    const bucket = this.storage.cfg.s3.reportsBucket;
    const regType = await this.check(files.registrationDoc);
    const regKey = `buyers/${user.id}/${randomUUID()}`;
    await this.storage.put(bucket, regKey, files.registrationDoc.buffer, regType);
    let licKey: string | null = null;
    if (files.licenceDoc) {
      const t = await this.check(files.licenceDoc);
      licKey = `buyers/${user.id}/${randomUUID()}`;
      await this.storage.put(bucket, licKey, files.licenceDoc.buffer, t);
    }
    await this.sql.exec(
      `INSERT INTO buyer_verifications (user_id, company_name, registration_number, company_country, website, import_licence, registration_doc_key, licence_doc_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (user_id) DO UPDATE SET company_name = EXCLUDED.company_name, registration_number = EXCLUDED.registration_number, company_country = EXCLUDED.company_country,
         website = EXCLUDED.website, import_licence = EXCLUDED.import_licence, registration_doc_key = EXCLUDED.registration_doc_key, licence_doc_key = EXCLUDED.licence_doc_key,
         status = 'pending', submitted_at = now(), reviewed_by = NULL, reviewed_at = NULL, rejection_reason = NULL`,
      [user.id, d.companyName.trim(), d.registrationNumber.trim(), d.companyCountry, d.website?.trim() || null, d.importLicence?.trim() || null, regKey, licKey]);
    await this.audit.record({ actorId: user.id, action: "buyer.verification.submitted", data: { companyCountry: d.companyCountry } });
    return this.myVerification(user);
  }

  async queue_(actor: AuthUser, q: BuyerQueueQuery) {
    const status = q.status ?? "pending";
    const rows = await this.sql.many<Record<string, any>>(
      `SELECT bv.*, u.full_name, u.email, u.phone, coalesce(u.residence_country, u.country_iso2) AS residence, r.full_name AS reviewer
       FROM buyer_verifications bv JOIN users u ON u.id = bv.user_id LEFT JOIN users r ON r.id = bv.reviewed_by
       WHERE bv.status = $1 ORDER BY bv.submitted_at ${status === "pending" ? "ASC" : "DESC"} LIMIT $2`, [status, q.limit]);
    const bucket = this.storage.cfg.s3.reportsBucket;
    const data = await Promise.all(rows.map(async (v) => ({
      userId: v.user_id, fullName: v.full_name, email: v.email, phone: v.phone, residence: v.residence, status: v.status,
      companyName: v.company_name, registrationNumber: v.registration_number, companyCountry: v.company_country, website: v.website, importLicence: v.import_licence,
      registrationDocUrl: await this.storage.signedGetUrl(bucket, v.registration_doc_key, LINK_SECONDS),
      licenceDocUrl: v.licence_doc_key ? await this.storage.signedGetUrl(bucket, v.licence_doc_key, LINK_SECONDS) : null,
      submittedAt: v.submitted_at.toISOString(), reviewedAt: v.reviewed_at?.toISOString() ?? null, reviewedBy: v.reviewer, rejectionReason: v.rejection_reason,
    })));
    if (data.length) await this.audit.record({ actorId: actor.id, action: "admin.buyer.view", data: { status, userIds: data.map((d) => d.userId) } });
    return { data, linksExpireInSeconds: LINK_SECONDS };
  }

  async decide(actor: AuthUser, userId: string, d: BuyerDecisionDto) {
    if (userId === actor.id) throw AppError.forbidden("own_application", "Someone else has to review your own application");
    const approve = d.decision === "approve";
    const reason = approve ? null : (d.reason ?? "").trim();
    if (!approve && (!reason || reason.length < 5)) throw AppError.unprocessable("reason_required", "Tell the buyer why, so they can fix it");
    const r = await this.sql.one<{ user_id: string; company_name: string }>(
      `UPDATE buyer_verifications SET status = $2, reviewed_by = $3, reviewed_at = now(), rejection_reason = $4 WHERE user_id = $1 AND status = 'pending' RETURNING user_id, company_name`,
      [userId, approve ? "verified" : "rejected", actor.id, reason]);
    if (!r) throw AppError.notFound("buyer_application", "This application isn't waiting for review");
    await this.queue.dispatch({ userId, category: "system", templateKey: approve ? "buyer.verified" : "buyer.rejected", channels: ["email", "in_app"],
      params: approve ? { title: "Your business is verified", body: `${r.company_name} is now a verified buyer on AgriPrice. You can place large and export orders.` }
        : { title: "Your business check needs changes", body: `We couldn't verify ${r.company_name}: ${reason} You can update your details and send them again.` },
      data: { link: "/app/settings/business" }, dedupeKey: `buyer:${userId}:${Date.now()}` });
    await this.audit.record({ actorId: actor.id, action: approve ? "admin.buyer.approve" : "admin.buyer.reject", entity: "user", entityId: userId, data: reason ? { reason } : {} });
  }
}

const DOC_UPLOAD = { limits: { fileSize: MAX_DOC_BYTES, files: 2 } };

@ApiTags("marketplace")
@ApiBearerAuth()
@Controller("v1/marketplace")
export class TradeController {
  constructor(private readonly t: TradeService) {}

  @Put("orders/:id/shipment") @HttpCode(204) @ApiOperation({ operationId: "market_order_shipment" })
  async shipment(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() d: ShipmentDto) { await this.t.shipment(u, id, d); }

  @Post("orders/:id/documents") @ApiOperation({ operationId: "market_order_document_upload" }) @ApiConsumes("multipart/form-data")
  @UseInterceptors(FileInterceptor("file", DOC_UPLOAD))
  upload(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() d: DocumentDto, @UploadedFile() f?: Express.Multer.File) { return this.t.upload(u, id, d.kind, f); }

  @Get("orders/:id/documents/:docId") @ApiOperation({ operationId: "market_order_document_link" })
  link(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Param("docId", ParseUUIDPipe) docId: string) { return this.t.documentLink(u, id, docId); }

  @Get("buyer-verification") @ApiOperation({ operationId: "market_buyer_verification_get" })
  mine(@CurrentUser() u: AuthUser) { return this.t.myVerification(u); }

  @Post("buyer-verification") @HttpCode(202) @ApiOperation({ operationId: "market_buyer_verification_submit" }) @ApiConsumes("multipart/form-data")
  @UseInterceptors(FileFieldsInterceptor([{ name: "registrationDoc", maxCount: 1 }, { name: "licenceDoc", maxCount: 1 }], DOC_UPLOAD))
  submit(@CurrentUser() u: AuthUser, @Body() d: BuyerVerificationDto, @UploadedFiles() f: { registrationDoc?: Express.Multer.File[]; licenceDoc?: Express.Multer.File[] } = {}) {
    return this.t.submitVerification(u, d, { registrationDoc: f.registrationDoc?.[0], licenceDoc: f.licenceDoc?.[0] });
  }
}

@ApiTags("admin")
@ApiBearerAuth()
@Roles("admin")
@Controller("v1/admin/buyers")
export class BuyerReviewController {
  constructor(private readonly t: TradeService) {}

  @Get() @ApiOperation({ operationId: "admin_buyers_list" })
  list(@CurrentUser() u: AuthUser, @Query() q: BuyerQueueQuery) { return this.t.queue_(u, q); }

  @Post(":userId/decision") @HttpCode(204) @ApiOperation({ operationId: "admin_buyers_decide" })
  async decide(@CurrentUser() u: AuthUser, @Param("userId", ParseUUIDPipe) id: string, @Body() d: BuyerDecisionDto) { await this.t.decide(u, id, d); }
}
