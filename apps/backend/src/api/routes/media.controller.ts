import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Param,
  Post,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { Request } from 'express';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { Organization } from '@prisma/client';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { ApiTags } from '@nestjs/swagger';
import type {
  MultipartCompletion,
  MultipartOperation,
} from '@gitroom/nestjs-libraries/upload/r2.uploader';
import { FileInterceptor } from '@nestjs/platform-express';
import { streamUploadOptions } from '@gitroom/nestjs-libraries/upload/multer.stream.engine';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { SaveMediaInformationDto } from '@gitroom/nestjs-libraries/dtos/media/save.media.information.dto';
import { VideoDto } from '@gitroom/nestjs-libraries/dtos/videos/video.dto';
import { VideoFunctionDto } from '@gitroom/nestjs-libraries/dtos/videos/video.function.dto';
import type { AzureUploadRequest } from '@gitroom/helpers/utils/media.upload';

@ApiTags('Media')
@Controller('/media')
export class MediaController {
  constructor(
    private _mediaService: MediaService,
    private _subscriptionService: SubscriptionService
  ) {}

  @Delete('/:id')
  deleteMedia(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    return this._mediaService.deleteMedia(org.id, id);
  }

  @Post('/generate-video')
  generateVideo(
    @GetOrgFromRequest() org: Organization,
    @Body() body: VideoDto,
    @Headers('idempotency-key') key?: string
  ) {
    return this._mediaService.generateVideo(org, body, key);
  }

  @Post('/generate-image')
  async generateImage(
    @GetOrgFromRequest() org: Organization,
    @Req() req: Request,
    @Body('prompt') prompt: string,
    isPicturePrompt = false
  ) {
    const total = await this._subscriptionService.checkCredits(org);
    if (process.env.STRIPE_PUBLISHABLE_KEY && total.credits <= 0) {
      return false;
    }

    try {
      const image = await this._mediaService.generateImage(
        prompt,
        org,
        isPicturePrompt
      );

      // only the design editor calls this route directly, and it keeps the
      // image on its canvas until the design is saved
      if (!isPicturePrompt) {
        await this._subscriptionService.setCreditSource(
          org.id,
          image.creditId,
          'design_editor'
        );
      }

      return {
        output: 'data:image/png;base64,' + image.output,
        creditId: image.creditId,
      };
    } catch (err) {
      // the last credit went to a request that was running at the same moment
      if (err instanceof HttpException && err.getStatus() === 402) {
        return false;
      }
      throw err;
    }
  }

  @Post('/generate-image-with-prompt')
  async generateImageFromText(
    @GetOrgFromRequest() org: Organization,
    @Req() req: Request,
    @Body('prompt') prompt: string
  ) {
    try {
      return await this._mediaService.generateSavedImage(
        org,
        prompt,
        true,
        req.get('idempotency-key')
      );
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === 402)
        return false;
      throw error;
    }
  }

  @Post('/azure/uploads')
  createAzureUpload(
    @GetOrgFromRequest() { id: merchantId }: Organization,
    @Body() body: AzureUploadRequest
  ) {
    return this._mediaService.createAzureUpload(merchantId, body);
  }

  @Post('/azure/uploads/:id/confirm')
  confirmAzureUpload(
    @GetOrgFromRequest() { id: merchantId }: Organization,
    @Param('id') id: string,
    @Body() body: AzureUploadRequest
  ) {
    return this._mediaService.confirmAzureUpload(merchantId, id, body);
  }

  @Post('/upload-server')
  @UseInterceptors(FileInterceptor('file', streamUploadOptions()))
  async uploadServer(
    @GetOrgFromRequest() org: Organization,
    @UploadedFile() file: Express.Multer.File
  ) {
    if (!file) {
      throw new BadRequestException('No file provided');
    }
    return this._mediaService.saveFile(
      org.id,
      file.filename,
      file.path,
      file.originalname
    );
  }

  @Post('/save-media')
  async saveMedia(
    @GetOrgFromRequest() org: Organization,
    @Req() req: Request,
    @Body('name') name: string,
    @Body('originalName') originalName: string
  ) {
    if (!name) {
      return false;
    }

    // the uploader only sends the bare object name the bucket upload returned,
    // anything else would make the stored path point outside the bucket
    if (
      !process.env.CLOUDFLARE_BUCKET_URL ||
      typeof name !== 'string' ||
      /[\\/]/.test(name) ||
      name === '.' ||
      name === '..'
    ) {
      throw new BadRequestException('Invalid file name');
    }

    return this._mediaService.saveFile(
      org.id,
      name,
      process.env.CLOUDFLARE_BUCKET_URL + '/' + name,
      originalName || undefined
    );
  }

  @Post('/information')
  saveMediaInformation(
    @GetOrgFromRequest() org: Organization,
    @Body() body: SaveMediaInformationDto
  ) {
    return this._mediaService.saveMediaInformation(org.id, body);
  }

  @Post('/upload-simple')
  @UseInterceptors(FileInterceptor('file', streamUploadOptions()))
  async uploadSimple(
    @GetOrgFromRequest() org: Organization,
    @UploadedFile('file') file: Express.Multer.File,
    @Body('preventSave') preventSave: string = 'false',
    @Body('creditIds') creditIds?: string
  ) {
    if (!file) {
      throw new BadRequestException('No file provided');
    }

    if (preventSave === 'true') {
      return { path: file.path };
    }

    const media = await this._mediaService.saveFile(
      org.id,
      file.filename,
      file.path,
      file.originalname
    );

    // the AI images the design editor generated and kept in this design
    if (creditIds) {
      await this._subscriptionService.linkCreditsToMedia(
        org.id,
        creditIds.split(','),
        media.id
      );
    }

    return media;
  }

  @Post('/complete-multipart-upload')
  @HttpCode(200)
  completeR2Upload(
    @GetOrgFromRequest() org: Organization,
    @Body() body: MultipartCompletion
  ) {
    return this._mediaService.completeR2Upload(org.id, body);
  }

  @Post('/:endpoint')
  @HttpCode(200)
  uploadFile(
    @GetOrgFromRequest() org: Organization,
    @Body() body: MultipartOperation,
    @Param('endpoint') endpoint: string
  ) {
    return this._mediaService.r2UploadOperation(org.id, endpoint, body);
  }

  @Get('/:id/tiff-preview')
  tiffPreview(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    return this._mediaService.tiffPreview(org.id, id);
  }

  @Get('/:id/status')
  getMediaStatus(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string
  ) {
    return this._mediaService.getMediaStatus(org.id, id);
  }

  @Get('/')
  getMedia(
    @GetOrgFromRequest() org: Organization,
    @Query('page') page: number,
    @Query('search') search?: string
  ) {
    return this._mediaService.getMedia(org.id, page, search);
  }

  @Get('/video-options')
  getVideos() {
    return this._mediaService.getVideoOptions();
  }

  @Post('/video/function')
  videoFunction(@Body() body: VideoFunctionDto) {
    return this._mediaService.videoFunction(
      body.identifier,
      body.functionName,
      body.params
    );
  }

  @Get('/generate-video/:type/allowed')
  generateVideoAllowed(
    @GetOrgFromRequest() org: Organization,
    @Param('type') type: string
  ) {
    return this._mediaService.generateVideoAllowed(org, type);
  }
}
