import { extname, join } from 'path';
import { ALLOWED_IMAGE_TYPES, detectImageType } from '../../media/media.constants';

/** Private folder for program documents. Not served statically: files go out only via the download endpoint. */
export const PROGRAM_DOCUMENTS_DIR = join(process.cwd(), 'storage', 'program-documents');
export const MAX_DOCUMENT_MB = 20;
export const MAX_DOCUMENTS_PER_UPLOAD = 10;

/** Extensions a program document may have, and the type each is served with. */
export const DOCUMENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odp': 'application/vnd.oasis.opendocument.presentation',
  '.rtf': 'application/rtf',
  '.csv': 'text/csv',
  '.txt': 'text/plain',
  '.zip': 'application/zip',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};
export const ALLOWED_DOCUMENT_EXTENSIONS = Object.keys(DOCUMENT_TYPES).map((e) => e.slice(1));
export const ALLOWED_DOCUMENT_LABEL =
  'PDF, Word (doc, docx), Excel (xls, xlsx, csv), PowerPoint (ppt, pptx), OpenDocument (odt, ods, odp), RTF, TXT, ZIP or images (JPG, PNG, WebP)';

const ZIP_BASED = new Set(['.docx', '.xlsx', '.pptx', '.odt', '.ods', '.odp', '.zip']);
const CFB_BASED = new Set(['.doc', '.xls', '.ppt']);
const TEXT_BASED = new Set(['.txt', '.csv']);
const starts = (buffer: Buffer, bytes: number[]) =>
  buffer.length >= bytes.length && buffer.subarray(0, bytes.length).equals(Buffer.from(bytes));

/** Windows (MZ), Linux (ELF) and macOS (Mach-O) programs are never accepted, whatever their name. */
export function isExecutable(buffer: Buffer) {
  return (
    starts(buffer, [0x4d, 0x5a]) ||
    starts(buffer, [0x7f, 0x45, 0x4c, 0x46]) ||
    [
      [0xfe, 0xed, 0xfa, 0xce],
      [0xfe, 0xed, 0xfa, 0xcf],
      [0xce, 0xfa, 0xed, 0xfe],
      [0xcf, 0xfa, 0xed, 0xfe],
      [0xca, 0xfe, 0xba, 0xbe],
    ].some((m) => starts(buffer, m))
  );
}

/** Upload filter: only the extension is known at this point; the content is checked after. */
export const hasDocumentExtension = (name: string) =>
  !!DOCUMENT_TYPES[extname(name || '').toLowerCase()];

/**
 * The real type of an uploaded document, or null when it isn't allowed. The file's first bytes
 * must match its extension: PDF and images by their signature, Office/OpenDocument/ZIP files
 * as ZIP or OLE containers, text files as readable text without binary data.
 */
export function detectDocumentType(
  buffer: Buffer,
  originalName: string,
): { mime: string; ext: string } | null {
  if (!buffer?.length || isExecutable(buffer)) return null;
  const ext = extname(originalName || '').toLowerCase();
  const declared = DOCUMENT_TYPES[ext];
  if (!declared) return null;
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-')
    return ext === '.pdf' ? { mime: declared, ext } : null;
  const image = detectImageType(buffer);
  if (image) {
    // A photo renamed to .jpeg/.jpg keeps its real type; other renames are refused.
    const imageExt = ALLOWED_IMAGE_TYPES[image];
    return declared.startsWith('image/') &&
      (imageExt === ext || DOCUMENT_TYPES[imageExt] === declared)
      ? { mime: image, ext }
      : null;
  }
  if (ZIP_BASED.has(ext))
    return starts(buffer, [0x50, 0x4b, 0x03, 0x04]) ? { mime: declared, ext } : null;
  if (CFB_BASED.has(ext))
    return starts(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
      ? { mime: declared, ext }
      : null;
  if (ext === '.rtf')
    return buffer.subarray(0, 5).toString('latin1') === '{\\rtf' ? { mime: declared, ext } : null;
  if (TEXT_BASED.has(ext)) {
    const charset = textCharset(buffer);
    return charset ? { mime: `${declared}; charset=${charset}`, ext } : null;
  }
  return null;
}

/**
 * Text files have no signature, so they're accepted when they read as text: UTF-8, UTF-16 with a
 * byte-order mark, or a single-byte encoding (e.g. a CSV exported from Excel) without binary data.
 */
function textCharset(buffer: Buffer): string | null {
  if (starts(buffer, [0xff, 0xfe]) || starts(buffer, [0xfe, 0xff])) return 'utf-16';
  const sample = buffer.subarray(0, 64 * 1024);
  let control = 0;
  for (const byte of sample) {
    if (byte === 0) return null;
    if (byte < 0x09 || (byte > 0x0d && byte < 0x20 && byte !== 0x1b)) control++;
  }
  if (control > sample.length * 0.01) return null;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return 'utf-8';
  } catch {
    return 'windows-1252';
  }
}

/** PDFs, images and text open in the browser; everything else downloads. */
export const opensInline = (mime: string) =>
  mime === 'application/pdf' || mime.startsWith('image/') || mime.startsWith('text/');
