import { retainedAsset } from '@gitroom/frontend/retained-assets';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ asset: string[] }> }
) {
  const { asset } = await params;
  try {
    const file = await retainedAsset(asset);
    if (file)
      return new Response(new Uint8Array(file.bytes), {
        headers: {
          'Content-Type': file.type,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode !== 404)
      return new Response(null, { status: 503 });
  }
  return new Response(null, { status: 404 });
}
