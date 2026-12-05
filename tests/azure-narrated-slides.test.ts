import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'fs';
import { ValidationPipe } from '@nestjs/common';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { VideoManager } from '@gitroom/nestjs-libraries/videos/video.manager';
import { VideoDto } from '@gitroom/nestjs-libraries/dtos/videos/video.dto';
import { ImagesSlides } from '@gitroom/nestjs-libraries/videos/images-slides/images.slides';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';

const ORIGINAL_ENV = { ...process.env };

function restoreEnv() {
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) {
      delete process.env[key];
    }
  }
  Object.assign(process.env, ORIGINAL_ENV);
}

function setAzureConfig() {
  process.env.STORAGE_PROVIDER = 'azure';
  process.env.AZURE_CONNECTIONURL =
    'DefaultEndpointsProtocol=https;AccountName=devstoreaccount1;AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;BlobEndpoint=https://127.0.0.1:10000/devstoreaccount1;';
  process.env.AZURE_CONTAINER = 'postiz';
  process.env.ELEVENSLABS_API_KEY = 'test-eleven';
  process.env.OPENAI_API_KEY = 'test-openai';
  process.env.FAL_KEY = 'test-fal';
  delete process.env.RUNPOD_API_KEY;
  delete process.env.RUNPOD_ENDPOINT_ID;
}

function setCloudflareRunPodConfig() {
  process.env.STORAGE_PROVIDER = 'cloudflare';
  process.env.CLOUDFLARE_ACCOUNT_ID = 'cf-acc';
  process.env.CLOUDFLARE_ACCESS_KEY = 'cf-key';
  process.env.CLOUDFLARE_SECRET_ACCESS_KEY = 'cf-secret';
  process.env.CLOUDFLARE_REGION = 'auto';
  process.env.CLOUDFLARE_BUCKETNAME = 'cf-bucket';
  process.env.CLOUDFLARE_BUCKET_URL = 'https://cdn.example.invalid';
  process.env.RUNPOD_API_KEY = 'rp-key';
  process.env.RUNPOD_ENDPOINT_ID = 'rp-endpoint';
  process.env.ELEVENSLABS_API_KEY = 'test-eleven';
  process.env.OPENAI_API_KEY = 'test-openai';
  process.env.FAL_KEY = 'test-fal';
}

afterEach(() => {
  restoreEnv();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Azure narrated slides & video-options gating', () => {
  it('hides image-text-slides in video-options on Azure and shows it on Cloudflare + RunPod', () => {
    const moduleRef = { get: vi.fn(() => ({})) } as any;
    const manager = new VideoManager(moduleRef);

    setAzureConfig();
    expect(UploadFactory.processorEnabled()).toBe(false);
    expect(
      manager.getAllVideos().map((v) => v.identifier)
    ).not.toContain('image-text-slides');

    // Even if RunPod keys happen to be set, Azure storage must still disable it
    process.env.RUNPOD_API_KEY = 'rp-key';
    process.env.RUNPOD_ENDPOINT_ID = 'rp-endpoint';
    expect(UploadFactory.processorEnabled()).toBe(false);
    expect(
      manager.getAllVideos().map((v) => v.identifier)
    ).not.toContain('image-text-slides');

    setCloudflareRunPodConfig();
    expect(UploadFactory.processorEnabled()).toBe(true);
    expect(
      manager.getAllVideos().map((v) => v.identifier)
    ).toContain('image-text-slides');
  });

  it('rejects image-text-slides on Azure in VideoDto validation, generateVideoAllowed, generateVideo, and startGenerateVideo without consuming credits or starting workflows', async () => {
    setAzureConfig();

    const pipe = new ValidationPipe({ transform: true });
    await expect(
      pipe.transform(
        {
          type: 'image-text-slides',
          output: 'vertical',
          customParams: { voice: 'v1', prompt: 'hello' },
        },
        { type: 'body', metatype: VideoDto }
      )
    ).rejects.toThrow();

    const slidesInstance = new ImagesSlides({} as any, {} as any);
    const processSpy = vi.spyOn(slidesInstance, 'process');
    const moduleRef = { get: vi.fn(() => slidesInstance) } as any;
    const manager = new VideoManager(moduleRef);

    const checkCredits = vi.fn().mockResolvedValue({ credits: 10 });
    const useCredit = vi.fn();
    const workflowStart = vi.fn();

    const mediaService = new MediaService(
      {} as any,
      {} as any,
      { checkCredits, useCredit } as any,
      manager,
      { client: { getRawClient: () => ({ workflow: { start: workflowStart } }) } } as any
    );

    const org = { id: 'org-azure', isTrailing: false } as any;

    await expect(
      mediaService.generateVideoAllowed(org, 'image-text-slides')
    ).rejects.toThrow('Video type image-text-slides is not available');

    await expect(
      mediaService.generateVideo(org, {
        type: 'image-text-slides',
        output: 'vertical',
        customParams: { voice: 'v1', prompt: 'hello' },
      })
    ).rejects.toThrow('Video type image-text-slides is not available');

    await expect(
      mediaService.startGenerateVideo(org, {
        type: 'image-text-slides',
        output: 'vertical',
        customParams: { voice: 'v1', prompt: 'hello' },
      })
    ).rejects.toThrow('Video type image-text-slides is not available');

    expect(useCredit).not.toHaveBeenCalled();
    expect(workflowStart).not.toHaveBeenCalled();
    expect(processSpy).not.toHaveBeenCalled();
  });

  it('preserves Cloudflare + RunPod image-text-slides generation when configured', async () => {
    setCloudflareRunPodConfig();
    const mp3 = readFileSync(
      new URL('./fixtures/short-silence.mp3', import.meta.url)
    );

    const openai = {
      generateSlidesFromText: vi
        .fn()
        .mockResolvedValue([{ imagePrompt: 'a sailboat', voiceText: 'Sail away' }]),
    } as any;
    const fal = {
      generateImageFromText: vi
        .fn()
        .mockResolvedValue('https://fal.example.invalid/slide-1.png'),
    } as any;

    const slides = new ImagesSlides(openai, fal);
    const storage = (slides as any).storage;
    vi.spyOn(storage, 'uploadSimple').mockImplementation(async (url: string) =>
      url.endsWith('.png')
        ? 'https://cdn.example.invalid/org-cf/slide-1.png'
        : 'https://cdn.example.invalid/org-cf/voice-1.mp3'
    );
    vi.spyOn(storage, 'uploadFile').mockResolvedValue({
      path: 'https://cdn.example.invalid/org-cf/voice-1.mp3',
    });
    vi.spyOn(storage, 'signDownloadUrl').mockImplementation(
      async (key: string) => `https://signed.example.invalid/get/${key}`
    );
    vi.spyOn(storage, 'signUploadUrl').mockImplementation(
      async (key: string) => `https://signed.example.invalid/put/${key}`
    );

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://api.elevenlabs.io/v1/text-to-speech/')) {
        return new Response(new Uint8Array(mp3), { status: 200 });
      }
      if (url === 'https://api.runpod.ai/v2/rp-endpoint/run') {
        return new Response(JSON.stringify({ id: 'rp-job-1' }), { status: 200 });
      }
      if (url === 'https://api.runpod.ai/v2/rp-endpoint/status/rp-job-1') {
        return new Response(
          JSON.stringify({ status: 'COMPLETED', output: { status: 'completed' } }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const resultUrl = await slides.process(
      'vertical',
      { voice: 'voice-1', prompt: 'sailboat' },
      'org-cf'
    );

    expect(resultUrl).toMatch(/^https:\/\/cdn\.example\.invalid\/.+\.mp4$/);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.runpod.ai/v2/rp-endpoint/run',
      expect.objectContaining({ method: 'POST' })
    );
  }, 10_000);
});
