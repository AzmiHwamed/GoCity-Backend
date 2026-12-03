import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { OrganizationBookingStatus } from '../entities/organization-booking.entity';
import { ProgramChatMembership } from '../chat/program-chat-membership';
import { detectDocumentType, hasDocumentExtension, opensInline } from './document-file-type';
import { ProgramDocumentVisibility } from './organization-program-document.entity';
import { ProgramDocumentsService } from './program-documents.service';

const ORGANIZER = 50;
const PARTICIPANT = 9;
const LEFT = 12;
const OUTSIDER = 99;
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
/** Reads a download to the end, so no stream is left open when the temp folder is removed. */
const drain = (stream: NodeJS.ReadableStream) =>
  new Promise<string>((resolve, reject) => {
    let out = '';
    stream.on('data', (c) => (out += c));
    stream.on('end', () => resolve(out));
    stream.on('error', reject);
  });
const file = (originalname: string, buffer: Buffer) =>
  ({ originalname, buffer, size: buffer.length }) as Express.Multer.File;

function setup(program: Record<string, unknown> = {}) {
  const base = {
    id: 7,
    organizationId: ORGANIZER,
    title: 'Medina walk',
    isPublished: true,
    ...program,
  };
  const programs = {
    findOne: jest.fn(async ({ where }) =>
      where.id === base.id &&
      (where.organizationId === undefined || where.organizationId === base.organizationId)
        ? base
        : null,
    ),
    exists: jest.fn(async ({ where }) => where.id === base.id),
  };
  const bookings = {
    // LEFT has a booking, but with status "left", so only PARTICIPANT counts.
    exists: jest.fn(
      async ({ where }) =>
        where.status === OrganizationBookingStatus.JOINED && where.userId === PARTICIPANT,
    ),
    find: jest.fn(async () => [{ id: 1, userId: PARTICIPANT }]),
  };
  const rows: Record<string, unknown>[] = [];
  let nextId = 0;
  const documents = {
    find: jest.fn(async () =>
      [...rows].sort((a, b) => (a.position as number) - (b.position as number)),
    ),
    findOne: jest.fn(async ({ where, order }) => {
      if (order)
        return [...rows].sort((a, b) => (b.position as number) - (a.position as number))[0] ?? null;
      return rows.find((r) => r.id === where.id && r.programId === where.programId) ?? null;
    }),
    create: jest.fn((v) => v),
    save: jest.fn(async (v) => {
      if (!v.id) {
        Object.assign(v, { id: ++nextId, createdAt: new Date(), updatedAt: new Date() });
        rows.push(v);
      }
      return v;
    }),
    delete: jest.fn(async (ids) => {
      for (const id of [ids].flat())
        rows.splice(
          rows.findIndex((r) => r.id === id),
          1,
        );
    }),
    manager: {
      transaction: jest.fn(async (fn) =>
        fn({
          update: jest.fn(async (_e, where, set) =>
            Object.assign(
              rows.find((r) => r.id === where.id)!,
              set,
            ),
          ),
        }),
      ),
    },
  };
  const notifications = { create: jest.fn(async (...args: [number, unknown]) => ({ args })) };
  const service = new ProgramDocumentsService(
    documents as never,
    programs as never,
    new ProgramChatMembership(programs as never, bookings as never),
    notifications as never,
  );
  service.dir = mkdtempSync(join(tmpdir(), 'program-docs-'));
  return { service, documents, notifications, rows };
}

describe('detectDocumentType', () => {
  const zip = (...names: string[]) =>
    Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(names.join('....'))]);
  const cfb = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0]);
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
  const type = (buffer: Buffer, name: string) => detectDocumentType(buffer, name)?.mime ?? null;

  it('accepts PDF, Office, OpenDocument, RTF, text, ZIP and images when the content matches', () => {
    expect(type(PDF, 'itinerary.PDF')).toBe('application/pdf');
    expect(type(zip('[Content_Types].xml', 'word/document.xml'), 'Waiver.DOCX')).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(type(zip('xl/workbook.xml'), 'budget.xlsx')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(type(zip('ppt/presentation.xml'), 'briefing.pptx')).toBe(
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    );
    expect(type(zip('mimetypeapplication/vnd.oasis.opendocument.text'), 'notes.odt')).toBe(
      'application/vnd.oasis.opendocument.text',
    );
    expect(type(zip('mimetype'), 'sheet.ods')).toBe(
      'application/vnd.oasis.opendocument.spreadsheet',
    );
    expect(type(zip('slides'), 'deck.odp')).toBe('application/vnd.oasis.opendocument.presentation');
    expect(type(zip('photos/1.jpg'), 'photos.zip')).toBe('application/zip');
    expect(type(cfb, 'old-waiver.doc')).toBe('application/msword');
    expect(type(cfb, 'old.xls')).toBe('application/vnd.ms-excel');
    expect(type(cfb, 'old.ppt')).toBe('application/vnd.ms-powerpoint');
    expect(type(Buffer.from('{\\rtf1\\ansi Hello}'), 'letter.rtf')).toBe('application/rtf');
    expect(type(PNG, 'map.png')).toBe('image/png');
    expect(type(JPEG, 'meeting-point.jpeg')).toBe('image/jpeg');
    expect(type(JPEG, 'meeting-point.jpg')).toBe('image/jpeg');
  });

  it('accepts text files, which have no signature, as long as they read as text', () => {
    expect(type(Buffer.from('Bring water\nHat\n'), 'packing.txt')).toBe(
      'text/plain; charset=utf-8',
    );
    expect(type(Buffer.from('name;price\nCafé;4\n'), 'menu.csv')).toBe('text/csv; charset=utf-8');
    // An Excel CSV export in Windows-1252 ("Café" with é = 0xE9) isn't valid UTF-8 but is still text.
    expect(type(Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x3b, 0x34, 0x0a]), 'export.csv')).toBe(
      'text/csv; charset=windows-1252',
    );
    expect(type(Buffer.from([0xff, 0xfe, 0x48, 0x00, 0x69, 0x00]), 'utf16.txt')).toBe(
      'text/plain; charset=utf-16',
    );
    expect(type(Buffer.from([0x48, 0x69, 0x00, 0x01, 0x02]), 'binary.txt')).toBeNull();
  });

  it('refuses executables, unknown extensions and content that does not match its extension', () => {
    expect(type(Buffer.from([0x4d, 0x5a, 0x90, 0x00]), 'setup.pdf')).toBeNull();
    expect(type(Buffer.from([0x4d, 0x5a, 0x90, 0x00]), 'readme.txt')).toBeNull();
    expect(type(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2]), 'tool.zip')).toBeNull();
    expect(type(Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), 'app.docx')).toBeNull();
    expect(type(Buffer.from('<script>alert(1)</script>'), 'page.html')).toBeNull();
    expect(type(PDF, 'setup.exe')).toBeNull();
    expect(type(PDF, 'renamed.docx')).toBeNull();
    expect(type(zip('word/document.xml'), 'waiver.pdf')).toBeNull();
    expect(type(PNG, 'photo.jpg')).toBeNull();
    expect(type(Buffer.from('plain words'), 'fake.xlsx')).toBeNull();
    expect(type(Buffer.alloc(0), 'empty.pdf')).toBeNull();
  });

  it('lets the upload filter through by extension only, and opens only safe types inline', () => {
    expect(
      ['a.pdf', 'b.DOCX', 'c.odp', 'd.rtf', 'e.zip', 'f.webp'].every(hasDocumentExtension),
    ).toBe(true);
    expect(['a.exe', 'b.html', 'c.svg', 'd', 'e.js'].some(hasDocumentExtension)).toBe(false);
    expect(opensInline('application/pdf')).toBe(true);
    expect(opensInline('text/csv; charset=utf-8')).toBe(true);
    expect(opensInline('application/vnd.ms-excel')).toBe(false);
    expect(opensInline('application/zip')).toBe(false);
  });
});

describe('ProgramDocumentsService', () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup();
  });
  afterEach(() => rmSync(ctx.service.dir, { recursive: true, force: true }));

  const seed = async () => {
    await ctx.service.upload(7, ORGANIZER, [file('Packing_list.pdf', PDF)], {});
    await ctx.service.upload(7, ORGANIZER, [file('brochure.pdf', PDF)], {
      visibility: ProgramDocumentVisibility.PUBLIC,
      title: 'Brochure',
    });
  };

  it('stores uploads privately, titled from the file name, participants-only by default, and notifies participants', async () => {
    const [doc] = await ctx.service.upload(7, ORGANIZER, [file('Packing_list.pdf', PDF)], {
      category: 'Packing',
    });
    expect(doc).toMatchObject({
      title: 'Packing list',
      category: 'Packing',
      visibility: 'participants',
      mimeType: 'application/pdf',
      extension: 'pdf',
      locked: false,
    });
    expect(readdirSync(ctx.service.dir)).toHaveLength(1);
    expect(ctx.notifications.create).toHaveBeenCalledWith(
      PARTICIPANT,
      expect.objectContaining({ type: 'program_document' }),
    );
    expect(ctx.notifications.create).not.toHaveBeenCalledWith(ORGANIZER, expect.anything());
  });

  it('throttles document notifications per participant', async () => {
    await seed();
    expect(ctx.notifications.create).toHaveBeenCalledTimes(1);
  });

  it('only lets the organization that runs the program upload, edit, reorder or delete', async () => {
    await expect(
      ctx.service.upload(7, PARTICIPANT, [file('a.pdf', PDF)], {}),
    ).rejects.toBeInstanceOf(NotFoundException);
    await seed();
    await expect(ctx.service.update(7, OUTSIDER, 1, { title: 'x' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(ctx.service.remove(7, PARTICIPANT, 1)).rejects.toBeInstanceOf(NotFoundException);
    await expect(ctx.service.reorder(7, PARTICIPANT, { ids: [2, 1] })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses unsupported files without writing anything', async () => {
    await expect(
      ctx.service.upload(
        7,
        ORGANIZER,
        [file('ok.pdf', PDF), file('virus.pdf', Buffer.from('MZ....'))],
        {},
      ),
    ).rejects.toBeInstanceOf(UnsupportedMediaTypeException);
    expect(readdirSync(ctx.service.dir)).toHaveLength(0);
    expect(ctx.rows).toHaveLength(0);
  });

  it('shows the list to anyone who can see the program, locking participants-only items for non-members', async () => {
    await seed();
    const locks = async (viewer: number) =>
      (await ctx.service.list(7, viewer)).map((d) => [d.title, d.locked]);
    expect(await locks(ORGANIZER)).toEqual([
      ['Packing list', false],
      ['Brochure', false],
    ]);
    expect(await locks(PARTICIPANT)).toEqual([
      ['Packing list', false],
      ['Brochure', false],
    ]);
    expect(await locks(OUTSIDER)).toEqual([
      ['Packing list', true],
      ['Brochure', false],
    ]);
    expect(await locks(LEFT)).toEqual([
      ['Packing list', true],
      ['Brochure', false],
    ]);
  });

  it('opens participants-only files for the organizer and current participants only', async () => {
    await seed();
    for (const viewer of [ORGANIZER, PARTICIPANT]) {
      const { doc, stream } = await ctx.service.open(7, 1, viewer);
      expect(doc.title).toBe('Packing list');
      expect(await drain(stream)).toBe(PDF.toString());
    }
    await expect(ctx.service.open(7, 1, OUTSIDER)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctx.service.open(7, 1, LEFT)).rejects.toBeInstanceOf(ForbiddenException);
    await drain((await ctx.service.open(7, 2, OUTSIDER)).stream);
  });

  it('hides everything of an unpublished program from everyone but its organizer', async () => {
    ctx = setup({ isPublished: false });
    await seed();
    await expect(ctx.service.list(7, PARTICIPANT)).rejects.toBeInstanceOf(NotFoundException);
    await expect(ctx.service.open(7, 2, OUTSIDER)).rejects.toBeInstanceOf(NotFoundException);
    await expect(ctx.service.list(7, ORGANIZER)).resolves.toHaveLength(2);
  });

  it('edits, reorders and deletes documents, removing the file from disk', async () => {
    await seed();
    await expect(
      ctx.service.update(7, ORGANIZER, 1, {
        visibility: ProgramDocumentVisibility.PUBLIC,
        category: 'Before you go',
      }),
    ).resolves.toMatchObject({ visibility: 'public', category: 'Before you go' });
    await expect(ctx.service.update(7, ORGANIZER, 1, { title: '  ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(ctx.service.reorder(7, ORGANIZER, { ids: [2] })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect((await ctx.service.reorder(7, ORGANIZER, { ids: [2, 1] })).map((d) => d.id)).toEqual([
      2, 1,
    ]);
    const filename = ctx.rows.find((r) => r.id === 1)!.filename as string;
    await ctx.service.remove(7, ORGANIZER, 1);
    expect(existsSync(join(ctx.service.dir, filename))).toBe(false);
    expect(ctx.rows.map((r) => r.id)).toEqual([2]);
  });
});
