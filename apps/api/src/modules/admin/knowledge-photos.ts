import { Body, Controller, Delete, Get, Injectable, Param, ParseIntPipe, ParseUUIDPipe, Post, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength } from "class-validator";
import { AuthUser, CurrentUser, Roles } from "../../common/auth/auth.common";
import { AuditService } from "../../common/audit/audit.service";
import { Sql } from "../../common/db/database.module";
import { AppError } from "../../common/http/problem";
import { refreshWebContent } from "../../common/http/web-revalidate";
import { MediaService } from "../uploads/media.service";

export const MAX_PEST_PHOTOS = 8;

class PhotoDto {
  @IsOptional() @IsString() @MaxLength(200) caption?: string;
  @IsOptional() @IsString() @MaxLength(120) credit?: string;
}

type StoredPhoto = { variants: Record<string, string>; caption?: Record<string, string>; credit?: string };

/**
 * Photos for pest and disease entries (admin console). Same access as editing the entry: admins anywhere, org admins
 * and agronomists only for their own country. Like any edit, adding or removing a photo clears the agronomist's
 * sign-off (the table's versioning trigger), so the entry is checked again before farmers see the change.
 */
@Injectable()
export class KnowledgePhotosService {
  constructor(private readonly sql: Sql, private readonly media: MediaService, private readonly audit: AuditService) {}

  private scope(actor: AuthUser) {
    return actor.role === "admin" ? { where: "", args: [] as unknown[] } : { where: " AND country_iso2 = $3", args: [actor.country] };
  }

  private dto(id: string, photos: StoredPhoto[]) {
    return { id, photos: photos.map((p, index) => ({ index, urls: this.media.urls(p.variants), caption: p.caption ?? {}, credit: p.credit ?? null })) };
  }

  async list(actor: AuthUser, id: string) {
    const row = await this.sql.one<{ photos: StoredPhoto[]; country_iso2: string | null }>(`SELECT photos, country_iso2 FROM pest_diseases WHERE id = $1`, [id]);
    if (!row || (actor.role !== "admin" && row.country_iso2 !== actor.country)) throw AppError.notFound("pest_disease");
    return this.dto(id, row.photos);
  }

  async add(actor: AuthUser, id: string, file: Express.Multer.File | undefined, d: PhotoDto) {
    const row = await this.sql.one<{ photos: StoredPhoto[]; country_iso2: string | null }>(`SELECT photos, country_iso2 FROM pest_diseases WHERE id = $1`, [id]);
    if (!row || (actor.role !== "admin" && row.country_iso2 !== actor.country)) throw AppError.notFound("pest_disease");
    if (row.photos.length >= MAX_PEST_PHOTOS) throw AppError.unprocessable("photo_limit", `An entry can have up to ${MAX_PEST_PHOTOS} photos`);
    const img = await this.media.processImage(file, `knowledge/pests/${id}`);
    const photo: StoredPhoto = { variants: img.variants, ...(d.caption?.trim() ? { caption: { en: d.caption.trim() } } : {}), ...(d.credit?.trim() ? { credit: d.credit.trim() } : {}) };
    const s = this.scope(actor);
    const out = await this.sql.one<{ photos: StoredPhoto[] }>(
      `UPDATE pest_diseases SET photos = photos || $2::jsonb WHERE id = $1${s.where} RETURNING photos`, [id, JSON.stringify([photo]), ...s.args]);
    if (!out) throw AppError.notFound("pest_disease");
    await this.audit.record({ actorId: actor.id, action: "knowledge.photo.added", entity: "pest_diseases", entityId: id });
    void refreshWebContent();
    return this.dto(id, out.photos);
  }

  async remove(actor: AuthUser, id: string, index: number) {
    const s = this.scope(actor);
    const before = await this.sql.one<{ photos: StoredPhoto[] }>(`SELECT photos FROM pest_diseases WHERE id = $1${s.where.replace("$3", "$2")}`, [id, ...s.args]);
    if (!before || index < 0 || index >= before.photos.length) throw AppError.notFound("photo");
    const out = await this.sql.one<{ photos: StoredPhoto[] }>(
      `UPDATE pest_diseases SET photos = photos - $2::int WHERE id = $1${s.where} RETURNING photos`, [id, index, ...s.args]);
    if (!out) throw AppError.notFound("pest_disease");
    await this.media.removeVariants(before.photos[index]!.variants).catch(() => undefined);
    await this.audit.record({ actorId: actor.id, action: "knowledge.photo.removed", entity: "pest_diseases", entityId: id });
    void refreshWebContent();
    return this.dto(id, out.photos);
  }
}

@ApiTags("admin")
@ApiBearerAuth()
@Roles("admin", "org_admin", "agronomist")
@Controller("v1/admin/knowledge/pest_diseases")
export class KnowledgePhotosController {
  constructor(private readonly p: KnowledgePhotosService) {}

  @Get(":id/photos") @ApiOperation({ operationId: "admin_pest_photos" })
  list(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string) { return this.p.list(u, id); }

  @Post(":id/photos") @ApiOperation({ operationId: "admin_pest_photo_upload" }) @ApiConsumes("multipart/form-data")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  add(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() d: PhotoDto, @UploadedFile() f?: Express.Multer.File) { return this.p.add(u, id, f, d); }

  @Delete(":id/photos/:index") @ApiOperation({ operationId: "admin_pest_photo_remove" })
  remove(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Param("index", ParseIntPipe) index: number) { return this.p.remove(u, id, index); }
}
