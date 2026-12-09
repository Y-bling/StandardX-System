import { pool } from '../db/pool';

/** 允许上传的图片类型（公众号式内容只用图片） */
export const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

/** 单文件上限 2MB —— 2C4G 服务器内存有限，图片存库不宜过大 */
export const MAX_MEDIA_BYTES = 2 * 1024 * 1024;

export interface MediaMeta {
  id: number;
  filename: string;
  mimeType: string;
  byteSize: number;
  createdAt: string;
}

export interface MediaWithBytes extends MediaMeta {
  content: Buffer;
}

export async function saveMedia(input: {
  filename: string;
  mimeType: string;
  content: Buffer;
  uploadedBy: number | null;
}): Promise<MediaMeta> {
  if (!ALLOWED_IMAGE_TYPES.has(input.mimeType)) {
    throw new Error('只允许上传 PNG / JPEG / WebP / GIF 图片');
  }
  if (input.content.length === 0) {
    throw new Error('文件内容为空');
  }
  if (input.content.length > MAX_MEDIA_BYTES) {
    throw new Error('图片超过 2MB 上限');
  }
  const { rows } = await pool.query(
    `INSERT INTO media_files (filename, mime_type, byte_size, content, uploaded_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING id, filename, mime_type, byte_size, created_at`,
    [input.filename, input.mimeType, input.content.length, input.content, input.uploadedBy],
  );
  const row = rows[0] as {
    id: string;
    filename: string;
    mime_type: string;
    byte_size: number;
    created_at: string;
  };
  return {
    id: Number(row.id),
    filename: row.filename,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size),
    createdAt: String(row.created_at),
  };
}

export async function getMedia(id: number): Promise<MediaWithBytes | null> {
  const { rows } = await pool.query(
    'SELECT id, filename, mime_type, byte_size, content, created_at FROM media_files WHERE id = $1',
    [id],
  );
  if (rows.length === 0) return null;
  const row = rows[0] as {
    id: string;
    filename: string;
    mime_type: string;
    byte_size: number;
    content: Buffer;
    created_at: string;
  };
  return {
    id: Number(row.id),
    filename: row.filename,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size),
    content: row.content,
    createdAt: String(row.created_at),
  };
}
