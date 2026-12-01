// What may be uploaded, and how names are cleaned. The type is decided by the FIRST BYTES of the file
// (never by what the browser or the file name claims), and the file name must agree with it.
import path from 'path';
import crypto from 'crypto';
import { fileTypeFromBuffer } from 'file-type';

export const LIMITS = {
  maxFileBytes: 10 * 1024 * 1024, // 10 MB
  maxFilesPerRequest: 5,
  maxFilesPerTask: 25,
  maxBytesPerWorkspace: 1024 * 1024 * 1024, // 1 GB
};

// detected type -> allowed file name endings
const BINARY_TYPES = {
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/gif': ['.gif'],
  'image/webp': ['.webp'],
  'application/pdf': ['.pdf'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['.pptx'],
};
const TEXT_TYPES = { '.txt': 'text/plain', '.csv': 'text/csv', '.md': 'text/markdown' };

export const ALLOWED_EXTENSIONS = [...Object.values(BINARY_TYPES).flat(), ...Object.keys(TEXT_TYPES)];

// Keep it readable for people, and harmless for every system that sees it
export const sanitizeFileName = (name) => {
  let base = path.basename(String(name || '').replace(/\\/g, '/'));
  base = base
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '') // control characters and text-direction tricks
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  if (!base) base = 'file';
  if (base.length > 100) {
    const ext = path.extname(base).slice(0, 10);
    base = base.slice(0, 100 - ext.length) + ext;
  }
  return base;
};

// Part of the storage key: letters, digits, dot, dash, underscore only
export const keySafeName = (name) => sanitizeFileName(name).replace(/[^A-Za-z0-9._-]/g, '_').replace(/_{2,}/g, '_').slice(0, 80) || 'file';

export const makeStorageKey = ({ workspaceId, projectId, taskId, name }) =>
  `${workspaceId}/${projectId}/${taskId}/${crypto.randomBytes(12).toString('hex')}-${keySafeName(name)}`;

const isPlainText = (buffer) => {
  if (buffer.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return true;
  } catch {
    return false;
  }
};

export class UploadRejected extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// Returns { name, mimeType, size } or throws UploadRejected with a plain-language reason
export const checkUpload = async (file) => {
  const name = sanitizeFileName(file.originalname);
  const ext = path.extname(name).toLowerCase();
  const size = file.buffer?.length || 0;
  if (!size) throw new UploadRejected(`"${name}" is empty.`);
  if (size > LIMITS.maxFileBytes) throw new UploadRejected(`"${name}" is bigger than 10 MB.`, 413);
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    throw new UploadRejected(`"${name}" is a kind of file we do not accept. You can add pictures, PDF files, Word, Excel, PowerPoint, and text files (.txt, .csv, .md).`, 415);
  }

  if (TEXT_TYPES[ext]) {
    // No signature exists for plain text, so check that it really is text. Anything that looks like a program or a web page is refused.
    const sniff = await fileTypeFromBuffer(file.buffer);
    if (sniff || !isPlainText(file.buffer)) {
      throw new UploadRejected(`"${name}" says it is a text file but its content is something else.`, 415);
    }
    return { name, mimeType: TEXT_TYPES[ext], size };
  }

  const detected = await fileTypeFromBuffer(file.buffer);
  const allowedEndings = detected ? BINARY_TYPES[detected.mime] : null;
  if (!allowedEndings) {
    throw new UploadRejected(`"${name}" does not look like the kind of file its name says. We only accept pictures, PDF files, Word, Excel, PowerPoint and text files.`, 415);
  }
  if (!allowedEndings.includes(ext)) {
    throw new UploadRejected(`"${name}" has the wrong ending for what is inside it.`, 415);
  }
  return { name, mimeType: detected.mime, size };
};
