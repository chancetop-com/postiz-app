import {
  BadRequestException,
  HttpException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';
import { OpenaiService } from '@gitroom/nestjs-libraries/openai/openai.service';
import { generationError } from '@gitroom/nestjs-libraries/openai/generation.error';
import { GENERATION_CREDIT_PREFIX } from '../subscriptions/generation-credit';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { Organization, Prisma } from '@prisma/client';
import { SaveMediaInformationDto } from '@gitroom/nestjs-libraries/dtos/media/save.media.information.dto';
import { VideoManager } from '@gitroom/nestjs-libraries/videos/video.manager';
import { VideoDto } from '@gitroom/nestjs-libraries/dtos/videos/video.dto';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import {
  AuthorizationActions,
  Sections,
  SubscriptionException,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { TemporalService } from 'nestjs-temporal-core';
import {
  TypedSearchAttributes,
  WorkflowExecutionAlreadyStartedError,
  WorkflowNotFoundError,
} from '@temporalio/common';
import { organizationId } from '@gitroom/nestjs-libraries/temporal/temporal.search.attribute';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { MediaProcessorJob } from '@gitroom/nestjs-libraries/upload/media.processor.interface';
import { extname } from 'path';
import axios from 'axios';
import sharp from 'sharp';
import { AzureBlobStorage } from '@gitroom/nestjs-libraries/upload/azure.storage';
import {
  abortMultipartUpload,
  assertCompletedParts,
  completeMultipartUpload,
  createMultipartUpload,
  listParts,
  type MultipartCompletion,
  type MultipartOperation,
  parsePartNumber,
  prepareUploadParts,
  signMultipartUploadId,
  signPart,
  verifyMultipartUploadId,
} from '@gitroom/nestjs-libraries/upload/r2.uploader';
import { multipartMediaId } from '@gitroom/helpers/utils/multipart.media.id';
import {
  type AzureUploadRequest,
  isUploadPurpose,
  isTiffPath,
  MAX_UPLOAD_IMAGE_BYTES,
} from '@gitroom/helpers/utils/media.upload';
import { randomBytes, randomUUID } from 'crypto';
import { v5 as uuidv5 } from 'uuid';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { isSafePublicHttpsUrl } from '@gitroom/nestjs-libraries/dtos/webhooks/webhook.url.validator';
import { ssrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import {
  UPLOAD_EXTENSIONS,
  getMaxSize,
  uploadStreamToStorage,
} from '@gitroom/nestjs-libraries/upload/custom.upload.validation';

// What every upload is normalized to before a provider ever sees it. The
// service applies exactly these, so a platform-specific need belongs in the
// provider, not here.
const VIDEO_RULES: MediaProcessorJob['rules'] = {
  short_side_min: 1080,
  short_side_max: 1080,
  long_side_max: 1920,
  video: {
    container: 'mp4',
    video_codec: 'h264',
    profile: 'high',
    pixel_format: 'yuv420p',
    fps_max: 60,
    quality: 23,
    audio_codec: 'aac',
    audio_bitrate_kbps: 128,
    audio_sample_rate: 48000,
    faststart: true,
  },
};
const IMAGE_RULES: MediaProcessorJob['rules'] = {
  short_side_min: 1,
  short_side_max: 1080,
  long_side_max: 1920,
  image: { jpeg_quality: 90, keep_format: true },
};
const LIMITS: MediaProcessorJob['limits'] = {
  max_input_bytes: 1073741824,
  max_duration_seconds: 900,
  timeout_seconds: 1200,
};
// Extension of the normalized file and the content type the presigned PUT is
// minted for; anything else (gif, avif, ...) is stored as uploaded
const PROCESSABLE: Record<
  string,
  { type: 'video' | 'image'; ext: string; contentType: string }
> = {
  '.mp4': { type: 'video', ext: 'mp4', contentType: 'video/mp4' },
  '.mov': { type: 'video', ext: 'mp4', contentType: 'video/mp4' },
  '.jpg': { type: 'image', ext: 'jpg', contentType: 'image/jpeg' },
  '.jpeg': { type: 'image', ext: 'jpg', contentType: 'image/jpeg' },
  '.png': { type: 'image', ext: 'png', contentType: 'image/png' },
  '.webp': { type: 'image', ext: 'webp', contentType: 'image/webp' },
};
// Formats a post can carry without normalization; anything else only exists to be converted
const USABLE_AS_IS = new Set([
  '.mp4',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
]);

@Injectable()
export class MediaService {
  private storage = UploadFactory.createStorage();
  private processor = UploadFactory.createProcessor();

  constructor(
    private _mediaRepository: MediaRepository,
    private _openAi: OpenaiService,
    private _subscriptionService: SubscriptionService,
    private _videoManager: VideoManager,
    private _temporalService: TemporalService
  ) {}

  isStoredUrl(url: string) {
    return this.storage.isStoredUrl(url);
  }

  private azureUploadExtension(request: AzureUploadRequest) {
    const extension = UPLOAD_EXTENSIONS.get(request?.contentType);
    if (
      !extension ||
      !isUploadPurpose(request.purpose) ||
      (request.purpose === 'thumbnail' &&
        !request.contentType.startsWith('image/'))
    ) {
      throw new BadRequestException('Unsupported file type or upload purpose.');
    }
    if (
      !Number.isSafeInteger(request.size) ||
      request.size <= 0 ||
      request.size > getMaxSize(request.contentType)
    ) {
      throw new BadRequestException('Invalid upload size.');
    }
    if (
      typeof request.name !== 'string' ||
      !request.name.trim() ||
      request.name.length > 255
    ) {
      throw new BadRequestException('Invalid file name.');
    }
    return extension;
  }

  async createAzureUpload(merchantId: string, request: AzureUploadRequest) {
    if (!(this.storage instanceof AzureBlobStorage))
      throw new HttpException('Azure uploads are unavailable', 404);
    return this.storage.createDirectUpload(
      merchantId,
      request,
      this.azureUploadExtension(request)
    );
  }

  async confirmAzureUpload(
    merchantId: string,
    uploadId: string,
    request: AzureUploadRequest
  ) {
    if (!(this.storage instanceof AzureBlobStorage))
      throw new HttpException('Azure uploads are unavailable', 404);
    const upload = await this.storage.confirmDirectUpload(
      merchantId,
      uploadId,
      request,
      this.azureUploadExtension(request)
    );
    if (request.purpose === 'thumbnail') return { path: upload.path };
    const media = await this._mediaRepository.saveAzureMedia(
      merchantId,
      uploadId,
      upload
    );
    if (request.creditIds) {
      await this._subscriptionService.linkCreditsToMedia(
        merchantId,
        request.creditIds.split(','),
        media.id
      );
    }
    return media;
  }

  async tiffPreview(org: string, id: string) {
    const media = await this.getMediaStatus(org, id);
    if (!isTiffPath(media.path))
      throw new BadRequestException('Expected a TIFF image.');
    const url = new URL(media.path);
    const sources = [
      this.storage.publicUrl?.(''),
      process.env.CLOUDFLARE_BUCKET_URL,
      process.env.FRONTEND_URL && process.env.FRONTEND_URL + '/uploads/',
    ];
    // Only fetch a saved object under a configured media root. Disable redirects
    // so an upstream cannot redirect the preview service to another destination.
    if (
      url.username ||
      url.password ||
      !sources.some(
        (base) => base && url.href.startsWith(base.replace(/\/+$/, '') + '/')
      )
    )
      throw new BadRequestException('Unknown media source.');

    const { data } = await axios.get<Buffer>(url.href, {
      responseType: 'arraybuffer',
      maxContentLength: MAX_UPLOAD_IMAGE_BYTES,
      maxRedirects: 0,
      timeout: 15_000,
      signal: AbortSignal.timeout(15_000),
    });
    try {
      // Keep Sharp's pixel limit when decoding compressed originals for display.
      const image = sharp(data);
      if ((await image.metadata()).format !== 'tiff')
        throw new Error('Expected TIFF');
      const preview = await image
        .autoOrient()
        .resize({
          width: 1280,
          height: 1280,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp()
        .toBuffer();
      return { src: 'data:image/webp;base64,' + preview.toString('base64') };
    } catch {
      throw new BadRequestException('Could not render this TIFF preview.');
    }
  }

  async deleteMedia(org: string, id: string) {
    return this._mediaRepository.deleteMedia(org, id);
  }

  getMediaByPath(org: string, path: string) {
    return this._mediaRepository.getMediaByPath(org, path);
  }

  getMediaById(id: string, orgId?: string) {
    return this._mediaRepository.getMediaById(id, orgId);
  }

  findOrgMediaByIdsOrPaths(orgId: string, ids: string[], paths: string[]) {
    return this._mediaRepository.findOrgMediaByIdsOrPaths(orgId, ids, paths);
  }

  async generateImage(
    prompt: string,
    org: Organization,
    generatePromptFirst?: boolean
  ) {
    try {
      const generating = await this._subscriptionService.useCredit(
        org,
        'ai_images',
        async (creditId) => {
          if (generatePromptFirst) {
            prompt = await this._openAi.generatePromptForPicture(prompt);
            console.log('Prompt:', prompt);
          }
          return {
            output: await this._openAi.generateImage(prompt),
            creditId,
          };
        },
        !!process.env.STRIPE_PUBLISHABLE_KEY
      );

      return generating;
    } catch (err) {
      throw generationError(err);
    }
  }

  async generateSavedImage(
    org: Organization,
    prompt: string,
    elaborate: boolean,
    requestKey?: string
  ) {
    return this.generateSavedMedia(
      org,
      'ai_images',
      [prompt, elaborate],
      requestKey,
      async () => {
        const description = elaborate
          ? await this._openAi.generatePromptForPicture(prompt)
          : prompt;
        return (
          'data:image/png;base64,' +
          (await this._openAi.generateImage(description))
        );
      }
    );
  }

  private generationIdentity(
    org: string,
    type: string,
    input: unknown,
    requestKey?: string
  ) {
    // A keyless retry may recover only unfinished work with exactly this input.
    // A supplied operation key also identifies a completed response after a timeout.
    const fingerprint = JSON.stringify(
      [org, type, input, requestKey || null],
      (_key, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(
              Object.keys(value)
                .sort()
                .map((k) => [k, value[k]])
            )
          : value
    );
    const prefix = GENERATION_CREDIT_PREFIX + uuidv5(fingerprint, uuidv5.URL) + ':';
    const keyedId = requestKey ? uuidv5(prefix, uuidv5.URL) : undefined;
    return { prefix, keyedId };
  }

  private async generateSavedMedia(
    org: Organization,
    type: 'ai_images' | 'ai_videos',
    input: unknown,
    requestKey: string | undefined,
    generate: () => Promise<string>,
    workflowMediaId?: string
  ) {
    const { prefix, keyedId } = this.generationIdentity(
      org.id,
      type,
      input,
      requestKey
    );
    const mediaId =
      keyedId ||
      workflowMediaId ||
      (await this._mediaRepository.unfinishedGenerationId(org.id, prefix)) ||
      randomUUID();
    const previous = () =>
      this._mediaRepository.findGeneratedMedia(org.id, mediaId);
    let staged = await previous();
    if (!staged) {
      const receipt = { creditId: prefix + mediaId, mediaId };
      try {
        staged = await this._subscriptionService.useCredit(
          org,
          type,
          async (creditId, reservedAt) => {
            const path = await this.storage.uploadSimple(
              await generate(),
              org.id
            );
            return this._mediaRepository.stageGeneratedMedia(
              org.id,
              mediaId,
              creditId,
              reservedAt,
              path
            );
          },
          type === 'ai_videos' || !!process.env.STRIPE_PUBLISHABLE_KEY,
          receipt
        );
      } catch (error) {
        // A concurrent attempt may already have staged the file, or the
        // database may have committed registration before losing its response.
        staged = await previous();
        if (!staged) throw generationError(error);
      }
    }
    if (staged.status === 'ready') return staged;
    try {
      return await this._mediaRepository.finishGeneratedMedia(
        org.id,
        staged.id,
        prefix + staged.id
      );
    } catch {
      const committed = await previous();
      if (committed?.status === 'ready') return committed;
      throw new ServiceUnavailableException(
        'Your media was generated. Retry this request to finish saving it with the reserved credit.'
      );
    }
  }

  // Streams the remote body straight into storage: only the sniffing prefix
  // and a few upload parts are ever in memory, so a 1 GB video does not cost
  // 1 GB of heap
  async uploadFromUrl(org: string, url: string, adjust = false, name?: string) {
    const response = await this.fetchImportSource(url);
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new BadRequestException('Failed to fetch URL');
    }

    // Cheap early exit when the server declares the size; Content-Length may
    // be absent or wrong, so the stream cap below is what really enforces it.
    // The type isn't known yet (sniffed below), so this uses the largest cap
    const declaredSize = Number(response.headers.get('content-length'));
    if (declaredSize && declaredSize > getMaxSize('video/mp4')) {
      await response.body.cancel();
      throw new BadRequestException('File is too large.');
    }

    const uploaded = await uploadStreamToStorage(
      this.storage,
      response.body,
      declaredSize,
      org
    );
    const fileName = name || uploaded.originalname;
    return adjust
      ? this.saveUploadedFile(org, fileName, uploaded.path)
      : this.saveFile(org, fileName, uploaded.path);
  }

  private async fetchImportSource(url: string) {
    try {
      for (let redirects = 0; redirects <= 5; redirects++) {
        if (!(await isSafePublicHttpsUrl(url))) break;
        const response = await fetch(url, {
          redirect: 'manual',
          // @ts-ignore — undici option, not in lib.dom fetch types
          dispatcher: ssrfSafeDispatcher,
        });
        if (![301, 302, 303, 307, 308].includes(response.status))
          return response;
        await response.body?.cancel();
        const location = response.headers.get('location');
        if (!location) break;
        url = new URL(location, url).href;
      }
    } catch (cause) {
      throw new BadRequestException('Failed to fetch URL', { cause });
    }
    throw new BadRequestException('Failed to fetch URL');
  }

  async storeMedia(merchantId: string, source: string) {
    const path = await this.storage.uploadSimple(source, merchantId);
    return this.saveFile(merchantId, path.split('/').pop()!, path);
  }

  saveFile(
    org: string,
    fileName: string,
    filePath: string,
    originalName?: string
  ) {
    return this._mediaRepository.saveFile(
      org,
      fileName,
      filePath,
      originalName
    );
  }

  async r2UploadOperation(
    org: string,
    endpoint: string,
    request: MultipartOperation
  ) {
    const storageId = (identity?: { key?: string; uploadId?: string }) =>
      verifyMultipartUploadId(org, identity?.key, identity?.uploadId);
    switch (endpoint) {
      case 'create-multipart-upload': {
        const { key, uploadId } = await createMultipartUpload(
          request.file?.name,
          request.fileHash
        );
        return { key, uploadId: signMultipartUploadId(org, key, uploadId) };
      }
      case 'prepare-upload-parts': {
        const parts = request?.partData;
        const id = storageId(parts);
        return prepareUploadParts(parts.key, id, parts.parts);
      }
      case 'list-parts':
        return listParts(request?.key, storageId(request));
      case 'abort-multipart-upload':
        return abortMultipartUpload(request?.key, storageId(request));
      case 'sign-part':
        return signPart(
          request?.key,
          storageId(request),
          parsePartNumber(request?.partNumber)
        );
      default:
        throw new NotFoundException('Unknown multipart upload operation.');
    }
  }

  async completeR2Upload(org: string, request: MultipartCompletion) {
    const { key, uploadId } = request || {};
    const storageId = verifyMultipartUploadId(org, key, uploadId);
    assertCompletedParts(request?.parts);
    const id = multipartMediaId(key, uploadId);
    const previous = await this._mediaRepository.getMediaStatus(org, id);
    if (previous) {
      const saved = await this.dispatchMediaProcessing(org, previous);
      return { Location: saved.path, saved };
    }

    const upload = await completeMultipartUpload(request, storageId);
    try {
      const saved = await this.saveUploadedFile(
        org,
        key,
        upload.Location,
        request.file?.name || undefined,
        id
      );
      return { ...upload, Location: saved.path, saved };
    } catch (error) {
      // The inserting request may have stopped before it dispatched the job.
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2002'
      ) {
        throw error;
      }
      const registered = await this.getMediaStatus(org, id);
      const saved = await this.dispatchMediaProcessing(org, registered);
      return { Location: saved.path, saved };
    }
  }

  // Saves an upload and, when a normalizer is configured, hands it to the
  // processing workflow; the caller polls getMediaStatus until it is ready
  async saveUploadedFile(
    org: string,
    fileName: string,
    filePath: string,
    originalName?: string,
    id?: string
  ) {
    const client = this._temporalService.client.getRawClient();
    const shouldProcess =
      this.processor && PROCESSABLE[extname(fileName).toLowerCase()] && client;
    // Status readers can arrive before the completion response. Publish the
    // initial processing state atomically with the record.
    const media = await this._mediaRepository.saveFile(
      org,
      fileName,
      filePath,
      originalName,
      { id, status: shouldProcess ? 'processing' : 'ready' }
    );
    if (!shouldProcess) return media;
    return this.dispatchMediaProcessing(org, media, !!id);
  }

  // R2 confirmation is replayable even after an API restart. All attempts
  // join the same workflow, including when Temporal accepted a start but its
  // response was lost. A completed workflow is never restarted.
  private async dispatchMediaProcessing(
    org: string,
    media: Awaited<ReturnType<MediaRepository['saveFile']>>,
    replayable = true
  ) {
    if (media.status !== 'processing') return media;
    const client = this._temporalService.client.getRawClient();
    try {
      if (!client) throw new Error('Temporal client unavailable');
      await client.workflow.start('processMediaWorkflow', {
        workflowId: `media_${media.id}`,
        workflowIdConflictPolicy: 'USE_EXISTING',
        workflowIdReusePolicy: 'REJECT_DUPLICATE',
        taskQueue: 'main',
        args: [{ mediaId: media.id }],
        typedSearchAttributes: new TypedSearchAttributes([
          {
            key: organizationId,
            value: org,
          },
        ]),
      });
    } catch (error) {
      if (!(error instanceof WorkflowExecutionAlreadyStartedError)) {
        if (!replayable) {
          return this.releaseUnprocessed(org, media.id, media.name);
        }
        throw new ServiceUnavailableException(
          'Could not confirm media processing.',
          { cause: error }
        );
      }
    }
    // The worker may already have written the terminal status and final path.
    return this.getMediaStatus(org, media.id);
  }

  // Lets go of a media the normalizer will not touch. A source the platforms
  // accept as-is (mp4, png, ...) becomes ready; one that only exists to be
  // converted (mov) is failed, since nothing downstream can use it
  private async releaseUnprocessed(org: string, id: string, name: string) {
    const convertOnly = !USABLE_AS_IS.has(extname(name).toLowerCase());
    await this._mediaRepository.finishProcessing(org, id, {
      ...(convertOnly
        ? { error: 'No media processor is available to convert this file' }
        : {}),
    });
    return this._mediaRepository.getMediaStatus(org, id);
  }

  // Upload widget (MCP Apps): the session id is what the model sees and polls,
  // the ticket is the credential the widget uploads with. It is handed to the
  // widget only, so it doesn't end up in the conversation
  async createUploadSession(org: string) {
    const sessionId = randomBytes(16).toString('hex');
    await ioRedis.set(`uploadSession:${sessionId}`, org, 'EX', 3600);
    return sessionId;
  }

  private async checkUploadSession(org: string, sessionId: string) {
    if ((await ioRedis.get(`uploadSession:${sessionId}`)) !== org) {
      throw new HttpException('Upload session not found or expired', 404);
    }
  }

  async createUploadTicket(org: string, sessionId: string) {
    await this.checkUploadSession(org, sessionId);
    const ticket = randomBytes(32).toString('hex');
    await ioRedis.set(
      `uploadTicket:${ticket}`,
      JSON.stringify({ org, sessionId }),
      'EX',
      600
    );
    return ticket;
  }

  // A ticket never outlives its session: the file is streamed to storage right
  // after this check, so an expired session has to be refused here
  async getUploadTicket(ticket: string) {
    const found = JSON.parse(
      (await ioRedis.get(`uploadTicket:${ticket}`)) || 'null'
    ) as { org: string; sessionId: string } | null;
    if (
      !found ||
      (await ioRedis.get(`uploadSession:${found.sessionId}`)) !== found.org
    ) {
      return null;
    }
    return found;
  }

  async saveUploadSessionFile(
    org: string,
    sessionId: string,
    fileName: string,
    filePath: string,
    originalName?: string,
    adjust?: boolean
  ) {
    await this.checkUploadSession(org, sessionId);
    const media = adjust
      ? await this.saveUploadedFile(org, fileName, filePath, originalName)
      : await this.saveFile(org, fileName, filePath, originalName);
    // a list, so parallel uploads of the same session can't overwrite each other
    await ioRedis.rpush(`uploadSessionMedia:${sessionId}`, media.id);
    await ioRedis.expire(`uploadSessionMedia:${sessionId}`, 3600);
    return media;
  }

  async getUploadSession(org: string, sessionId: string) {
    await this.checkUploadSession(org, sessionId);
    const list = await ioRedis.lrange(`uploadSessionMedia:${sessionId}`, 0, -1);
    return (
      await Promise.all(
        list.map((id) => this._mediaRepository.getMediaStatus(org, id))
      )
    ).filter((f) => f);
  }

  async getMediaStatus(org: string, id: string) {
    const media = await this._mediaRepository.getMediaStatus(org, id);
    if (!media) {
      throw new HttpException('Media not found', 404);
    }

    return media;
  }

  // What API and MCP callers see: a failed adjustment of a file the
  // platforms accept as-is is not a failed upload, the original stays in
  // place and is what gets published
  toUploadStatus(media: {
    id: string;
    name: string;
    path: string;
    status: string;
  }) {
    if (media.status !== 'failed') {
      return { id: media.id, path: media.path, status: media.status };
    }

    return USABLE_AS_IS.has(extname(media.name).toLowerCase())
      ? {
          id: media.id,
          path: media.path,
          status: 'ready',
          warning:
            'Adjustment failed, the original file was kept and will be used for publishing',
        }
      : {
          id: media.id,
          path: media.path,
          status: 'failed',
          error: 'Processing failed and the original file cannot be used',
        };
  }

  async getMediaUploadStatus(org: string, id: string) {
    return this.toUploadStatus(await this.getMediaStatus(org, id));
  }

  // The normalized file overwrites the original in place; only a container
  // change (mov -> mp4, jpeg -> jpg) lands under a new key. Either way the
  // polling side needs nothing but the media record to know where it is
  private normalizedName(name: string) {
    const ext = extname(name).toLowerCase();
    return `${name.slice(0, -ext.length)}.${PROCESSABLE[ext].ext}`;
  }

  // Returns the processor job id; when this process has nothing to run the
  // media (already marked processing by the upload) is released as ready, so
  // a worker without the processor configured never leaves an upload hanging
  async submitProcessing(mediaId: string) {
    const media = await this._mediaRepository.getMediaById(mediaId);
    if (!media) {
      return null;
    }

    const processable = PROCESSABLE[extname(media.name).toLowerCase()];
    if (
      !this.processor ||
      !processable ||
      !this.storage.signDownloadUrl ||
      !this.storage.signUploadUrl
    ) {
      await this.releaseUnprocessed(media.organizationId, media.id, media.name);
      return null;
    }

    const outputName = this.normalizedName(media.name);
    return this.processor.submit({
      version: 1,
      type: processable.type,
      reference: media.id,
      source: { url: await this.storage.signDownloadUrl(media.name) },
      output: {
        url: await this.storage.signUploadUrl(
          outputName,
          processable.contentType
        ),
        content_type: processable.contentType,
      },
      rules: processable.type === 'video' ? VIDEO_RULES : IMAGE_RULES,
      limits: LIMITS,
    });
  }

  // Returns true once the record is final. A transport error throws so the
  // activity retries the poll; a terminal answer from the queue or the service
  // marks the media failed and keeps the original usable
  async checkProcessing(mediaId: string, jobId: string) {
    const media = await this._mediaRepository.getMediaById(mediaId);
    if (!media) {
      return true;
    }

    // a retried activity after the record was already finalized must not
    // derive the output key a second time from the rewritten name
    if (media.status !== 'processing') {
      return true;
    }

    const org = media.organizationId;
    if (!this.processor) {
      await this.releaseUnprocessed(org, mediaId, media.name);
      return true;
    }

    const job = await this.processor.status(jobId);
    if (job.status === 'pending') {
      return false;
    }

    if (job.status === 'failed') {
      await this._mediaRepository.finishProcessing(org, mediaId, {
        error: job.error,
      });
      return true;
    }

    const { result } = job;
    if (
      !result ||
      !['completed', 'unchanged', 'failed'].includes(result.status)
    ) {
      await this._mediaRepository.finishProcessing(org, mediaId, {
        error: `Unexpected processor result: ${JSON.stringify(result).slice(
          0,
          500
        )}`,
      });
      return true;
    }

    if (result.status === 'failed') {
      // the stderr tail is the only way to know what ffmpeg objected to
      await this._mediaRepository.finishProcessing(org, mediaId, {
        error: [
          `${result.failure?.code || 'FAILED'}: ${
            result.failure?.message || ''
          }`,
          result.failure?.stderr_tail,
        ]
          .filter(Boolean)
          .join('\n')
          .slice(0, 4000),
      });
      return true;
    }

    if (result.status === 'unchanged') {
      await this._mediaRepository.finishProcessing(org, mediaId, {});
      return true;
    }

    const outputName = this.normalizedName(media.name);
    await this._mediaRepository.finishProcessing(org, mediaId, {
      name: outputName,
      path: media.path.slice(0, media.path.lastIndexOf('/') + 1) + outputName,
      fileSize: result.output?.bytes,
    });

    // a same-key output already replaced the original; a stray object after a
    // container change is harmless, so a failed delete never fails the media
    if (outputName !== media.name) {
      try {
        await this.storage.removeFile(media.name);
      } catch (err) {
        console.error(`Could not remove original media ${media.name}:`, err);
      }
    }
    return true;
  }

  async failProcessing(mediaId: string, error: string) {
    const media = await this._mediaRepository.getMediaById(mediaId);
    if (!media) {
      return;
    }

    return this._mediaRepository.finishProcessing(
      media.organizationId,
      mediaId,
      {
        error,
      }
    );
  }

  getMedia(org: string, page: number, search?: string) {
    return this._mediaRepository.getMedia(org, page, search);
  }

  saveMediaInformation(org: string, data: SaveMediaInformationDto) {
    return this._mediaRepository.saveMediaInformation(org, data);
  }

  getVideoOptions() {
    return this._videoManager.getAllVideos();
  }

  async generateVideoAllowed(org: Organization, type: string) {
    const video = this._videoManager.getVideoByName(type);
    if (!video || !video.available) {
      throw new HttpException(`Video type ${type} is not available`, 400);
    }

    if (!video.trial && org.isTrailing) {
      throw new HttpException(
        `This video is not available in trial mode. To use it now, open ${process.env.FRONTEND_URL}/billing and click "End trial and pay now" (this charges the plan immediately). Only an admin or the super admin of the organization can end the trial and pay`,
        406
      );
    }

    return true;
  }

  private async validateVideoRequest(org: Organization, body: VideoDto) {
    const video = this._videoManager.getVideoByName(body.type);
    if (!video || !video.available) {
      throw new HttpException(`Video type ${body.type} is not available`, 400);
    }

    if (!video.trial && org.isTrailing) {
      throw new HttpException(
        `This video is not available in trial mode. To use it now, open ${process.env.FRONTEND_URL}/billing and click "End trial and pay now" (this charges the plan immediately). Only an admin or the super admin of the organization can end the trial and pay`,
        406
      );
    }

    await video.instance.processAndValidate(body.customParams);
    return video;
  }

  async generateVideo(
    org: Organization,
    body: VideoDto,
    requestKey?: string,
    workflowMediaId?: string
  ) {
    try {
      const video = await this.validateVideoRequest(org, body);
      return await this.generateSavedMedia(
        org,
        'ai_videos',
        body,
        requestKey,
        () => video.instance.process(body.output, body.customParams, org.id),
        workflowMediaId
      );
    } catch (err) {
      throw generationError(err);
    }
  }

  // Generating a video takes minutes, longer than an MCP request can stay open,
  // so the generation runs in a workflow and the caller polls its status by job id
  async startGenerateVideo(
    org: Organization,
    body: VideoDto,
    requestKey?: string
  ) {
    await this.validateVideoRequest(org, body);
    const client = this._temporalService.client.getRawClient();
    if (!client)
      throw new ServiceUnavailableException(
        'Video generation is not available'
      );

    const { prefix, keyedId } = this.generationIdentity(
      org.id,
      'ai_videos',
      body,
      requestKey
    );
    const unfinishedId = await this._mediaRepository.unfinishedGenerationId(
      org.id,
      prefix
    );
    const mediaId = keyedId || unfinishedId || randomUUID();
    const previous = await this._mediaRepository.findGeneratedMedia(
      org.id,
      mediaId
    );
    const jobId = `video_${org.id}_${mediaId}`;
    if (previous || requestKey || unfinishedId) {
      try {
        const { status } = await client.workflow.getHandle(jobId).describe();
        if (status.name === 'RUNNING' || status.name === 'COMPLETED')
          return { jobId };
      } catch (error) {
        if (!(error instanceof WorkflowNotFoundError)) throw error;
      }
    }
    if (
      !previous &&
      !unfinishedId &&
      (await this._subscriptionService.checkCredits(org, 'ai_videos'))
        .credits <= 0
    ) {
      throw new SubscriptionException({
        action: AuthorizationActions.Create,
        section: Sections.VIDEOS_PER_MONTH,
      });
    }
    try {
      await client.workflow.start('generateVideoWorkflow', {
        workflowId: jobId,
        workflowIdConflictPolicy: 'USE_EXISTING',
        workflowIdReusePolicy: 'ALLOW_DUPLICATE_FAILED_ONLY',
        taskQueue: 'main',
        args: [
          {
            organizationId: org.id,
            body,
            requestKey,
            mediaId,
          },
        ],
        typedSearchAttributes: new TypedSearchAttributes([
          {
            key: organizationId,
            value: org.id,
          },
        ]),
      });
    } catch (error) {
      if (!(error instanceof WorkflowExecutionAlreadyStartedError)) throw error;
    }

    return { jobId };
  }

  async getGenerateVideoStatus(
    org: Organization,
    jobId: string
  ): Promise<{
    status: 'pending' | 'completed' | 'failed';
    id?: string;
    path?: string;
    error?: string;
  }> {
    // the job id carries the organization, so one org can't poll another's job
    if (!jobId.startsWith(`video_${org.id}_`)) {
      throw new HttpException('Video job not found', 404);
    }

    const handle = await this._temporalService.client.getWorkflowHandle(jobId);
    let status: string;
    try {
      status = (await handle.describe()).status.name;
    } catch (err) {
      throw new HttpException('Video job not found', 404);
    }

    if (status === 'RUNNING') {
      return { status: 'pending' };
    }

    try {
      const media = (await handle.result()) as Awaited<
        ReturnType<MediaService['saveFile']>
      >;
      return { status: 'completed', id: media.id, path: media.path };
    } catch (err) {
      // the workflow failure wraps the activity failure which wraps the actual error
      let cause: any = err;
      while (cause?.cause && cause.cause !== cause) {
        cause = cause.cause;
      }
      return {
        status: 'failed',
        error: cause?.message || String(err),
      };
    }
  }

  async videoFunction(identifier: string, functionName: string, body: any) {
    const video = this._videoManager.getVideoByName(identifier);
    if (!video) {
      throw new Error(`Video with identifier ${identifier} not found`);
    }

    // @ts-ignore
    const functionToCall = video.instance[functionName];
    if (
      typeof functionToCall !== 'function' ||
      this._videoManager.checkAvailableVideoFunction(functionToCall)
    ) {
      throw new HttpException(
        `Function ${functionName} not found on video instance`,
        400
      );
    }

    return functionToCall(body);
  }
}
