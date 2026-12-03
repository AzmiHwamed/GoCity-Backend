import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Res,
  UnsupportedMediaTypeException,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ResponseTitle } from '../../../common/response/api-response';
import { CurrentUser, Roles } from '../../auth/decorators';
import { UserRole } from '../../users/entities/user.entity';
import {
  ALLOWED_DOCUMENT_LABEL,
  hasDocumentExtension,
  MAX_DOCUMENT_MB,
  MAX_DOCUMENTS_PER_UPLOAD,
  opensInline,
} from './document-file-type';
import {
  ReorderProgramDocumentsDto,
  UpdateProgramDocumentDto,
  UploadProgramDocumentsDto,
} from './program-document.dto';
import { ProgramDocumentsService } from './program-documents.service';

/**
 * Files stay in memory until every one has been checked; only then are they written to disk.
 * This route sets its own fileFilter: without one, Nest merges in the image/video-only filter
 * that MediaModule shares, and every PDF or Office file was refused before reaching the service.
 * The filter only looks at the extension; the service checks the content.
 */
const uploadOptions = {
  limits: { fileSize: MAX_DOCUMENT_MB * 1024 * 1024, files: MAX_DOCUMENTS_PER_UPLOAD },
  fileFilter: (
    _req: unknown,
    file: Express.Multer.File,
    cb: (error: Error | null, accept: boolean) => void,
  ) =>
    hasDocumentExtension(file.originalname)
      ? cb(null, true)
      : cb(
          new UnsupportedMediaTypeException(
            `“${file.originalname}” isn't a supported document. Use ${ALLOWED_DOCUMENT_LABEL}.`,
          ),
          false,
        ),
};

@ApiTags('Program documents')
@ApiBearerAuth()
@Controller('organizations/programs/:id/documents')
export class OrganizerProgramDocumentsController {
  constructor(private readonly documents: ProgramDocumentsService) {}

  @Post()
  @Roles(UserRole.ORGANIZATION)
  @UseInterceptors(FilesInterceptor('files', MAX_DOCUMENTS_PER_UPLOAD, uploadOptions))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: `Upload up to ${MAX_DOCUMENTS_PER_UPLOAD} documents (max ${MAX_DOCUMENT_MB} MB each)`,
  })
  @ResponseTitle('Documents added')
  upload(
    @Param('id', ParseIntPipe) programId: number,
    @CurrentUser('id') organizationId: number,
    @Body() dto: UploadProgramDocumentsDto,
    @UploadedFiles() files?: Express.Multer.File[],
  ) {
    return this.documents.upload(programId, organizationId, files ?? [], dto);
  }

  @Put('order')
  @Roles(UserRole.ORGANIZATION)
  @ApiOperation({ summary: 'Reorder the program documents' })
  @ResponseTitle('Documents reordered')
  reorder(
    @Param('id', ParseIntPipe) programId: number,
    @CurrentUser('id') organizationId: number,
    @Body() dto: ReorderProgramDocumentsDto,
  ) {
    return this.documents.reorder(programId, organizationId, dto);
  }

  @Patch(':documentId')
  @Roles(UserRole.ORGANIZATION)
  @ApiOperation({ summary: 'Rename a document or change its category, description or visibility' })
  @ResponseTitle('Document updated')
  update(
    @Param('id', ParseIntPipe) programId: number,
    @Param('documentId', ParseIntPipe) documentId: number,
    @CurrentUser('id') organizationId: number,
    @Body() dto: UpdateProgramDocumentDto,
  ) {
    return this.documents.update(programId, organizationId, documentId, dto);
  }

  @Delete(':documentId')
  @Roles(UserRole.ORGANIZATION)
  @HttpCode(HttpStatus.OK)
  @ResponseTitle('Document deleted')
  remove(
    @Param('id', ParseIntPipe) programId: number,
    @Param('documentId', ParseIntPipe) documentId: number,
    @CurrentUser('id') organizationId: number,
  ) {
    return this.documents.remove(programId, organizationId, documentId);
  }
}

@ApiTags('Program documents')
@ApiBearerAuth()
@Controller('programs/:id/documents')
export class ProgramDocumentsController {
  constructor(private readonly documents: ProgramDocumentsService) {}

  @Get()
  @ApiOperation({
    summary: 'Program documents; participants-only ones are locked for non-participants',
  })
  list(@Param('id', ParseIntPipe) programId: number, @CurrentUser('id') userId: number) {
    return this.documents.list(programId, userId);
  }

  @Get(':documentId/file')
  @ApiProduces('application/octet-stream')
  @ApiOperation({
    summary: 'Open or download a document (access is checked; there is no public URL)',
  })
  async file(
    @Param('id', ParseIntPipe) programId: number,
    @Param('documentId', ParseIntPipe) documentId: number,
    @CurrentUser('id') userId: number,
    @Res() res: Response,
  ) {
    const { doc, stream } = await this.documents.open(programId, documentId, userId);
    const name = doc.originalName.replace(/[\r\n"]/g, '');
    const ascii = name.replace(/[^\x20-\x7e]/g, '_');
    res.set({
      'Content-Type': doc.mimeType,
      'Content-Length': String(doc.size),
      'Content-Disposition': `${opensInline(doc.mimeType) ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    stream.on('error', () => {
      if (!res.headersSent)
        res.status(HttpStatus.NOT_FOUND).json({
          status_code: 404,
          response_title: 'Not Found',
          response_body: null,
          response_error: 'This file is no longer available.',
        });
      else res.destroy();
    });
    stream.pipe(res);
  }
}
