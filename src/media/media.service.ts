import { Injectable, Logger } from '@nestjs/common';
import { del, put } from '@vercel/blob';
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { Database } from '../common/database.service';
import { configuration } from '../common/config';
import { fail } from '../common/http';
import { mediaUrl } from '../common/presenters';
export interface UploadedImage {
  buffer: Buffer;
  size: number;
  mimetype: string;
}
@Injectable()
export class MediaService {
  constructor(private readonly db: Database) {}
  async upload(file: UploadedImage | undefined, userId: string, avatar = false) {
    if (!file || file.size > 5 * 1024 * 1024)
      fail(400, 'INVALID_FILE', 'An image no larger than 5 MB is required');
    const formats: Record<string, string> = {
      'image/png': 'png',
      'image/jpeg': 'jpeg',
      'image/webp': 'webp',
    };
    if (!formats[file.mimetype])
      fail(400, 'INVALID_FILE_TYPE', 'PNG, JPEG and WebP images are supported');
    let buffer: Buffer;
    try {
      const image = sharp(file.buffer, { limitInputPixels: 20_000_000 });
      const metadata = await image.metadata();
      if (metadata.format !== formats[file.mimetype] || (metadata.pages ?? 1) > 1)
        throw new Error('Invalid format');
      buffer = await image.rotate().webp({ quality: 85 }).toBuffer();
    } catch {
      fail(400, 'INVALID_FILE', 'Image data is invalid or exceeds image limits');
    }
    if (buffer.length > 10 * 1024 * 1024)
      fail(400, 'INVALID_FILE', 'Processed image exceeds size limit');
    const filename = randomUUID() + '.webp';
    const discard = await this.saveImage(filename, buffer);
    try {
      const media = await this.db.transaction(async (tx) => {
        const item = await tx.media.create({
          data: { filename, mimeType: 'image/webp', size: buffer.length, uploaderId: userId },
        });
        if (avatar) await tx.user.update({ where: { id: userId }, data: { avatarId: item.id } });
        return item;
      });
      return {
        id: media.id,
        url: mediaUrl(media.filename),
        mimeType: media.mimeType,
        size: media.size,
      };
    } catch (error) {
      await discard().catch(() =>
        Logger.error('Failed to remove an unreferenced image: ' + filename, MediaService.name),
      );
      throw error;
    }
  }

  private async saveImage(filename: string, buffer: Buffer) {
    const { blobStoreId, mediaDir } = configuration();
    if (blobStoreId) {
      const blob = await put(filename, buffer, {
        storeId: blobStoreId,
        access: 'public',
        addRandomSuffix: false,
        allowOverwrite: false,
        contentType: 'image/webp',
        cacheControlMaxAge: 31536000,
        abortSignal: AbortSignal.timeout(6000),
      }).catch(() =>
        fail(503, 'MEDIA_UNAVAILABLE', 'Image storage is unavailable. Try again later.'),
      );
      return () => del(blob.url, { storeId: blobStoreId, abortSignal: AbortSignal.timeout(5000) });
    }

    // Serverless scratch space cannot retain uploads across deployments.
    if (process.env.VERCEL === '1')
      fail(503, 'MEDIA_UNAVAILABLE', 'Image storage is not configured.');
    const path = join(mediaDir, filename);
    await mkdir(mediaDir, { recursive: true, mode: 0o700 });
    await writeFile(path, buffer, { flag: 'wx', mode: 0o600 });
    return () => unlink(path);
  }
}
