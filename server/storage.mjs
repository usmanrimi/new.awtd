import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { put, get, del } from '@vercel/blob';

const ALLOWED_EXTENSIONS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.txt', '.csv', '.png', '.jpg', '.jpeg', '.webp'
]);

const MAX_BYTES_DEFAULT = 10 * 1024 * 1024; // 10 MB

export function getStorageStatus() {
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    return { configured: true, provider: 'vercel_blob_private' };
  }
  if (!process.env.VERCEL) {
    return { configured: true, provider: 'local_dev' };
  }
  return { configured: false, provider: 'none' };
}

export function validateUpload(filename, mimeType, buffer, maxMb = 10) {
  const safeName = path.basename(String(filename || 'document')).replace(/[^a-zA-Z0-9._ -]/g, '_');
  const ext = path.extname(safeName).toLowerCase();
  if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
    return { ok: false, error: `Unsupported file type (${ext || 'unknown'}). Allowed: PDF, Word, Excel, PowerPoint, CSV, TXT, and standard images.` };
  }
  const maxBytes = Math.min(Math.max(Number(maxMb) || 10, 1), 25) * 1024 * 1024;
  if (!buffer || buffer.length === 0) {
    return { ok: false, error: 'Uploaded file is empty.' };
  }
  if (buffer.length > maxBytes) {
    return { ok: false, error: `File exceeds the maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB.` };
  }
  return { ok: true, safeName, ext, mimeType: mimeType || 'application/octet-stream' };
}

export async function storePrivateDocument({ folder, filename, mimeType, buffer }) {
  const cleanFolder = String(folder || 'General').replace(/[^a-zA-Z0-9_-]/g, '_');
  const uniquePrefix = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const blobPathname = `awtd-docs/${cleanFolder}/${uniquePrefix}-${filename}`;

  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const result = await put(blobPathname, buffer, {
      access: 'private',
      contentType: mimeType || 'application/octet-stream',
      addRandomSuffix: false
    });
    return {
      storageProvider: 'vercel_blob',
      blobPathname: result.pathname,
      blobUrl: result.url
    };
  }

  if (process.env.VERCEL) {
    throw new Error('BLOB_READ_WRITE_TOKEN is not configured on Vercel.');
  }

  // Local development fallback outside Vercel
  const localDir = path.resolve(process.cwd(), 'uploads-dev', cleanFolder);
  await fs.mkdir(localDir, { recursive: true });
  const localFile = path.join(localDir, `${uniquePrefix}-${filename}`);
  await fs.writeFile(localFile, buffer);
  return {
    storageProvider: 'local_dev',
    blobPathname: path.relative(process.cwd(), localFile).replace(/\\/g, '/'),
    blobUrl: ''
  };
}

export async function readPrivateDocument(docRow) {
  if (docRow.storage_provider === 'vercel_blob' || process.env.BLOB_READ_WRITE_TOKEN) {
    const result = await get(docRow.blob_pathname, { access: 'private' });
    if (!result || result.statusCode !== 200 || !result.stream) {
      return null;
    }
    const chunks = [];
    for await (const chunk of result.stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  const localPath = path.resolve(process.cwd(), docRow.blob_pathname);
  const root = path.resolve(process.cwd(), 'uploads-dev');
  if (!localPath.startsWith(root)) return null;
  try {
    return await fs.readFile(localPath);
  } catch {
    return null;
  }
}

export async function deletePrivateDocument(docRow) {
  try {
    if (docRow.storage_provider === 'vercel_blob' && process.env.BLOB_READ_WRITE_TOKEN) {
      await del(docRow.blob_url || docRow.blob_pathname);
      return;
    }
    if (docRow.storage_provider === 'local_dev') {
      const localPath = path.resolve(process.cwd(), docRow.blob_pathname);
      const root = path.resolve(process.cwd(), 'uploads-dev');
      if (localPath.startsWith(root)) {
        await fs.unlink(localPath).catch(() => {});
      }
    }
  } catch (err) {
    console.error('[storage] Delete warning:', err.message);
  }
}

export { MAX_BYTES_DEFAULT };
