import { BlockBlobClient } from '@azure/storage-blob';
import { uploadAzureMedia } from '@gitroom/react/helpers/azure.upload';
import { inspect } from 'node:util';
import { expect, it, vi } from 'vitest';

it('keeps the signed PUT request out of errors delivered to the browser uploader', async () => {
  const address = 'https://127.0.0.1/account/postiz/fixture?sig=synthetic';
  const api = async (path: string) =>
    path.endsWith('/confirm')
      ? new Response(null, { status: 404 })
      : Response.json({ uploadId: 'test-upload', uploadUrl: address });
  const put = vi
    .spyOn(BlockBlobClient.prototype, 'uploadData')
    .mockRejectedValue(
      Object.assign(new Error('PUT failed'), { request: { url: address } })
    );
  try {
    const file = new Blob(['fixture'], { type: 'image/png' });
    const failure = await uploadAzureMedia(
      api,
      file,
      'fixture.png',
      'media'
    ).catch((error: unknown) => error);
    expect(failure instanceof Error).toBe(true);
    expect((failure as Error).message).toBe('Could not upload media.');
    expect(inspect(failure, { depth: 8 }).includes('sig=')).toBe(false);
  } finally {
    put.mockRestore();
  }
});
