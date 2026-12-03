import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { createReadStream } from 'fs';
import { mkdir, unlink, writeFile } from 'fs/promises';
import { basename, extname, join } from 'path';
import { Repository } from 'typeorm';
import { NotificationsService } from '../../notifications/notifications.service';
import {
  OrganizationProgram,
  OrganizationProgramType,
} from '../entities/organization-program.entity';
import { ProgramChatMembership } from '../chat/program-chat-membership';
import {
  OrganizationProgramDocument,
  ProgramDocumentVisibility,
} from './organization-program-document.entity';
import {
  ALLOWED_DOCUMENT_LABEL,
  detectDocumentType,
  MAX_DOCUMENT_MB,
  PROGRAM_DOCUMENTS_DIR,
} from './document-file-type';
import {
  ReorderProgramDocumentsDto,
  UpdateProgramDocumentDto,
  UploadProgramDocumentsDto,
} from './program-document.dto';

/** A participant gets at most one "new documents" notification per program in this window. */
export const DOCUMENT_NOTIFY_INTERVAL_MS = 10 * 60_000;

export interface ProgramDocumentView {
  id: number;
  programId: number;
  title: string;
  description: string | null;
  category: string | null;
  visibility: ProgramDocumentVisibility;
  position: number;
  mimeType: string;
  extension: string;
  size: number;
  createdAt: Date;
  updatedAt: Date;
  /** True when the viewer may only see that the document exists (participants-only, not joined). */
  locked: boolean;
}

@Injectable()
export class ProgramDocumentsService {
  private readonly logger = new Logger(ProgramDocumentsService.name);
  private readonly lastNotified = new Map<string, number>();
  /** Where files are kept; tests point it at a temporary folder. */
  dir = PROGRAM_DOCUMENTS_DIR;

  constructor(
    @InjectRepository(OrganizationProgramDocument)
    private readonly documents: Repository<OrganizationProgramDocument>,
    @InjectRepository(OrganizationProgram)
    private readonly programs: Repository<OrganizationProgram>,
    private readonly membership: ProgramChatMembership,
    private readonly notifications: NotificationsService,
  ) {}

  /** Everyone who can see the program sees the list; participants-only items are locked for non-members. */
  async list(programId: number, viewerId: number) {
    const program = await this.visibleProgram(programId, viewerId);
    const member = !!(await this.membership.check(program.id, viewerId));
    const rows = await this.documents.find({
      where: { programId },
      order: { position: 'ASC', id: 'ASC' },
    });
    return rows.map((doc) =>
      this.view(doc, !member && doc.visibility !== ProgramDocumentVisibility.PUBLIC),
    );
  }

  /** Counts per program, for cards (e.g. My programs). */
  async counts(programIds: number[]): Promise<Map<number, number>> {
    if (!programIds.length) return new Map();
    const rows = await this.documents
      .createQueryBuilder('doc')
      .select('doc.program_id', 'programId')
      .addSelect('COUNT(*)', 'count')
      .where('doc.program_id IN (:...programIds)', { programIds })
      .groupBy('doc.program_id')
      .getRawMany<{ programId: number; count: string }>();
    return new Map(rows.map((r) => [Number(r.programId), Number(r.count)]));
  }

  async upload(
    programId: number,
    organizationId: number,
    files: Express.Multer.File[],
    dto: UploadProgramDocumentsDto,
  ) {
    const program = await this.owned(programId, organizationId);
    if (program.programType === OrganizationProgramType.ACTIVITY)
      throw new BadRequestException('Single activities don’t have participant documents.');
    if (!files.length) throw new BadRequestException('Choose at least one file.');
    // Check every file before writing any, so a bad selection is all-or-nothing.
    const checked = files.map((file) => {
      if (file.size > MAX_DOCUMENT_MB * 1024 * 1024)
        throw new BadRequestException(
          `“${file.originalname}” is larger than ${MAX_DOCUMENT_MB} MB.`,
        );
      const type = detectDocumentType(file.buffer, file.originalname);
      if (!type)
        throw new UnsupportedMediaTypeException(
          `“${file.originalname}” isn't a supported document. Use ${ALLOWED_DOCUMENT_LABEL}.`,
        );
      return { file, type };
    });
    await mkdir(this.dir, { recursive: true });
    const last = await this.documents.findOne({
      where: { programId },
      order: { position: 'DESC' },
      select: { id: true, position: true },
    });
    let position = (last?.position ?? -1) + 1;
    const saved: OrganizationProgramDocument[] = [];
    try {
      for (const { file, type } of checked) {
        const filename = `${randomUUID()}${type.ext}`;
        await writeFile(join(this.dir, filename), file.buffer);
        const originalName = basename(file.originalname).slice(0, 255);
        saved.push(
          await this.documents.save(
            this.documents.create({
              programId,
              uploadedById: organizationId,
              title: (checked.length === 1 && dto.title?.trim()) || this.titleFrom(originalName),
              description: dto.description?.trim() || null,
              category: dto.category?.trim() || null,
              visibility: dto.visibility ?? ProgramDocumentVisibility.PARTICIPANTS,
              position: position++,
              filename,
              originalName,
              mimeType: type.mime,
              size: file.size,
            }),
          ),
        );
      }
    } catch (error) {
      // Don't leave files or rows behind for a half-finished upload.
      await Promise.all(saved.map((doc) => this.deleteFile(doc.filename)));
      if (saved.length) await this.documents.delete(saved.map((d) => d.id));
      throw error;
    }
    await this.notifyParticipants(program, saved);
    return saved.map((doc) => this.view(doc, false));
  }

  async update(
    programId: number,
    organizationId: number,
    documentId: number,
    dto: UpdateProgramDocumentDto,
  ) {
    await this.owned(programId, organizationId);
    const doc = await this.find(programId, documentId);
    if (dto.title !== undefined) {
      if (!dto.title.trim()) throw new BadRequestException('A document needs a title.');
      doc.title = dto.title.trim();
    }
    if (dto.description !== undefined) doc.description = dto.description?.trim() || null;
    if (dto.category !== undefined) doc.category = dto.category?.trim() || null;
    if (dto.visibility) doc.visibility = dto.visibility;
    return this.view(await this.documents.save(doc), false);
  }

  async reorder(programId: number, organizationId: number, dto: ReorderProgramDocumentsDto) {
    await this.owned(programId, organizationId);
    const rows = await this.documents.find({
      where: { programId },
      select: { id: true, position: true },
    });
    const ids = new Set(rows.map((r) => r.id));
    if (
      dto.ids.length !== rows.length ||
      new Set(dto.ids).size !== rows.length ||
      dto.ids.some((id) => !ids.has(id))
    )
      throw new BadRequestException('Send every document of this program exactly once.');
    await this.documents.manager.transaction(async (em) => {
      for (const [position, id] of dto.ids.entries())
        await em.update(OrganizationProgramDocument, { id, programId }, { position });
    });
    return (await this.documents.find({ where: { programId }, order: { position: 'ASC' } })).map(
      (d) => this.view(d, false),
    );
  }

  async remove(programId: number, organizationId: number, documentId: number) {
    await this.owned(programId, organizationId);
    const doc = await this.find(programId, documentId);
    await this.documents.delete(doc.id);
    await this.deleteFile(doc.filename);
  }

  /** Deletes every document file of a program (its rows go with the program). */
  async removeAllFiles(programId: number) {
    const rows = await this.documents.find({
      where: { programId },
      select: { id: true, filename: true },
    });
    await Promise.all(rows.map((r) => this.deleteFile(r.filename)));
  }

  /**
   * The file to send, after checking access: public documents for anyone who can see the program,
   * participants-only documents for the organizer and current participants.
   */
  async open(programId: number, documentId: number, viewerId: number) {
    const program = await this.visibleProgram(programId, viewerId);
    const doc = await this.find(program.id, documentId);
    if (
      doc.visibility !== ProgramDocumentVisibility.PUBLIC &&
      !(await this.membership.check(program.id, viewerId))
    )
      throw new ForbiddenException('Join this program to open its documents.');
    return { doc, stream: createReadStream(join(this.dir, doc.filename)) };
  }

  private async visibleProgram(programId: number, viewerId: number) {
    const program = await this.programs.findOne({ where: { id: programId } });
    if (!program || (!program.isPublished && program.organizationId !== viewerId))
      throw new NotFoundException(`Program #${programId} not found`);
    return program;
  }

  private async owned(programId: number, organizationId: number) {
    const program = await this.programs.findOne({ where: { id: programId, organizationId } });
    if (!program) throw new NotFoundException(`Program #${programId} not found`);
    return program;
  }

  private async find(programId: number, documentId: number) {
    const doc = await this.documents.findOne({ where: { id: documentId, programId } });
    if (!doc) throw new NotFoundException(`Document #${documentId} not found`);
    return doc;
  }

  private titleFrom(name: string) {
    const stem = name
      .slice(0, name.length - extname(name).length)
      .replace(/[_-]+/g, ' ')
      .trim();
    return (stem || name).slice(0, 200);
  }

  private async deleteFile(filename: string) {
    await unlink(join(this.dir, filename)).catch(() => undefined);
  }

  private async notifyParticipants(
    program: OrganizationProgram,
    added: OrganizationProgramDocument[],
  ) {
    try {
      const members = (await this.membership.memberIds(program)).filter(
        (id) => id !== program.organizationId,
      );
      const now = Date.now();
      const due = members.filter(
        (id) =>
          now - (this.lastNotified.get(`${program.id}:${id}`) ?? 0) >= DOCUMENT_NOTIFY_INTERVAL_MS,
      );
      await Promise.all(
        due.map((id) => {
          this.lastNotified.set(`${program.id}:${id}`, now);
          return this.notifications.create(id, {
            type: 'program_document',
            title: `New document${added.length === 1 ? '' : 's'} for “${program.title}”`.slice(
              0,
              150,
            ),
            body: (added.length === 1
              ? added[0].title
              : `${added.length} documents, including ${added[0].title}`
            ).slice(0, 150),
            data: { programId: String(program.id), url: `/programs/${program.id}?tab=documents` },
          });
        }),
      );
    } catch (error) {
      this.logger.warn(`Document notification failed: ${(error as Error).message}`);
    }
  }

  private view(doc: OrganizationProgramDocument, locked: boolean): ProgramDocumentView {
    return {
      id: doc.id,
      programId: doc.programId,
      title: doc.title,
      description: doc.description,
      category: doc.category,
      visibility: doc.visibility,
      position: doc.position,
      mimeType: doc.mimeType,
      extension: extname(doc.filename).slice(1),
      size: doc.size,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      locked,
    };
  }
}
