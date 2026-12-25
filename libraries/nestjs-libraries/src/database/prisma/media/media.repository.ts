import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import type { AzureUploadRequest } from '@gitroom/helpers/utils/media.upload';
import { ConflictException, Injectable } from '@nestjs/common';
import { SaveMediaInformationDto } from '@gitroom/nestjs-libraries/dtos/media/save.media.information.dto';

const uploadedMediaFields = {
  id: true,
  name: true,
  originalName: true,
  path: true,
  thumbnail: true,
  alt: true,
  status: true,
} as const;

@Injectable()
export class MediaRepository {
  constructor(
    private _media: PrismaRepository<'media' | 'credits' | '$transaction'>
  ) {}

  async saveAzureMedia(
    merchantId: string,
    id: string,
    upload: AzureUploadRequest & { filename: string; path: string }
  ) {
    // Concurrent confirmations share the grant's UUID as the Media primary key.
    const [created] = await this._media.model.media.createManyAndReturn({
      data: {
        id,
        organizationId: merchantId,
        name: upload.filename,
        originalName: upload.name,
        path: upload.path,
        fileSize: upload.size,
        type: upload.contentType.startsWith('video/') ? 'video' : 'image',
      },
      skipDuplicates: true,
      select: uploadedMediaFields,
    });
    if (created) return created;
    const saved = await this._media.model.media.findFirst({
      where: {
        id,
        organizationId: merchantId,
        path: upload.path,
        deletedAt: null,
      },
      select: uploadedMediaFields,
    });
    if (!saved) throw new ConflictException('Upload could not be registered.');
    return saved;
  }

  saveFile(
    org: string,
    fileName: string,
    filePath: string,
    originalName?: string,
    registration?: { id?: string; status: 'processing' | 'ready' }
  ) {
    return this._media.model.media.create({
      data: {
        ...registration,
        organization: {
          connect: {
            id: org,
          },
        },
        name: fileName,
        path: filePath,
        originalName: originalName || null,
      },
      select: uploadedMediaFields,
    });
  }

  // Legacy callers have no operation key. Only an unfinished reservation is
  // eligible for recovery; completed generations with the same prompt stay independent.
  async unfinishedGenerationId(org: string, prefix: string) {
    const credit = await this._media.model.credits.findFirst({
      where: { organizationId: org, mediaId: null, id: { startsWith: prefix } },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    return credit?.id.slice(prefix.length);
  }

  findGeneratedMedia(org: string, id: string) {
    return this._media.model.media.findFirst({
      where: { organizationId: org, id, deletedAt: null },
      select: uploadedMediaFields,
    });
  }

  stageGeneratedMedia(
    org: string,
    id: string,
    creditId: string,
    reservedAt: Date,
    path: string
  ) {
    return this._media.model.$transaction(async (tx) => {
      // Lock and fence this attempt before publishing its stored path. An old
      // worker returning after its lease expired cannot overwrite its successor.
      const lease = await tx.credits.updateMany({
        where: {
          id: creditId,
          organizationId: org,
          mediaId: null,
          updatedAt: reservedAt,
        },
        data: { updatedAt: reservedAt },
      });
      if (!lease.count)
        throw new ConflictException('This generation has a new owner.');
      return tx.media.create({
        data: {
          id,
          organizationId: org,
          path,
          name: path.split('/').pop()!,
          status: 'processing',
        },
        select: uploadedMediaFields,
      });
    });
  }

  finishGeneratedMedia(org: string, id: string, creditId: string) {
    return this._media.model.$transaction(async (tx) => {
      await tx.credits.update({
        where: { id: creditId, organizationId: org },
        data: { mediaId: id },
      });
      return tx.media.update({
        where: { id, organizationId: org, deletedAt: null },
        data: { status: 'ready' },
        select: uploadedMediaFields,
      });
    });
  }

  finishProcessing(
    org: string,
    id: string,
    data: { name?: string; path?: string; fileSize?: number; error?: string }
  ) {
    return this._media.model.media.update({
      where: { id, organizationId: org },
      data: {
        ...(data.name ? { name: data.name } : {}),
        ...(data.path ? { path: data.path } : {}),
        ...(data.fileSize ? { fileSize: data.fileSize } : {}),
        status: data.error ? 'failed' : 'ready',
        processingError: data.error || null,
      },
      select: { id: true, status: true },
    });
  }

  getMediaStatus(org: string, id: string) {
    return this._media.model.media.findFirst({
      where: {
        id,
        organizationId: org,
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        originalName: true,
        path: true,
        thumbnail: true,
        alt: true,
        status: true,
        processingError: true,
      },
    });
  }

  getMediaByPath(org: string, path: string) {
    return this._media.model.media.findFirst({
      where: {
        organizationId: org,
        path,
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        originalName: true,
        path: true,
        thumbnail: true,
        status: true,
      },
    });
  }

  getMediaById(id: string, orgId?: string) {
    if (orgId) {
      return this._media.model.media.findFirst({
        where: {
          id,
          organizationId: orgId,
          deletedAt: null,
        },
      });
    }
    return this._media.model.media.findUnique({
      where: {
        id,
      },
    });
  }

  findOrgMediaByIdsOrPaths(orgId: string, ids: string[], paths: string[]) {
    if (!ids.length && !paths.length) return Promise.resolve([]);
    return this._media.model.media.findMany({
      where: {
        organizationId: orgId,
        deletedAt: null,
        OR: [
          ...(ids.length ? [{ id: { in: ids } }] : []),
          ...(paths.length ? [{ path: { in: paths } }] : []),
        ],
      },
      select: {
        id: true,
        path: true,
      },
    });
  }

  deleteMedia(org: string, id: string) {
    return this._media.model.media.update({
      where: {
        id,
        organizationId: org,
      },
      data: {
        deletedAt: new Date(),
      },
    });
  }

  saveMediaInformation(org: string, data: SaveMediaInformationDto) {
    return this._media.model.media.update({
      where: {
        id: data.id,
        organizationId: org,
      },
      data: {
        alt: data.alt,
        thumbnail: data.thumbnail,
        thumbnailTimestamp: data.thumbnailTimestamp,
      },
      select: {
        id: true,
        name: true,
        originalName: true,
        alt: true,
        thumbnail: true,
        path: true,
        thumbnailTimestamp: true,
      },
    });
  }

  async getMedia(org: string, page: number, search?: string) {
    const pageNum = (page || 1) - 1;
    const trimmedSearch = search?.trim();
    const searchFilter = trimmedSearch
      ? {
          originalName: {
            contains: trimmedSearch,
            mode: 'insensitive' as const,
          },
        }
      : {};
    const query = {
      where: {
        organization: {
          id: org,
        },
        deletedAt: null,
        status: { not: 'processing' },
        ...searchFilter,
      },
    };
    const pages = Math.ceil((await this._media.model.media.count(query)) / 18);
    const results = await this._media.model.media.findMany({
      where: {
        organizationId: org,
        deletedAt: null,
        // still being normalized: it shows up once the workflow releases it
        status: { not: 'processing' },
        ...searchFilter,
      },
      orderBy: {
        createdAt: 'desc',
      },
      select: {
        id: true,
        name: true,
        originalName: true,
        path: true,
        thumbnail: true,
        alt: true,
        thumbnailTimestamp: true,
        createdAt: true,
      },
      skip: pageNum * 18,
      take: 18,
    });

    return {
      pages,
      results,
    };
  }
}
