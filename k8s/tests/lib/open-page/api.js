import { readFile, writeFile } from 'node:fs/promises';

export async function POST(request) {
  const { type, posts } = await request.json();
  if (
    type !== 'draft' ||
    posts.length !== 1 ||
    posts[0]?.integration?.id !== 'fixture'
  ) {
    return new Response(null, { status: 400 });
  }
  const [value] = posts[0].value;
  await writeFile(process.env.TEST_DRAFT, value.content);
  return Response.json([{ id: 'fixture' }], { status: 201 });
}

export async function GET() {
  const content = await readFile(process.env.TEST_DRAFT, 'utf8');
  return Response.json({ state: 'DRAFT', creationMethod: 'WEB', content });
}
