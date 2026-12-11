import { HttpException } from '@nestjs/common';
import { SocialProvider } from '../../../integrations/social/social.integrations.interface';

export function selectedPageId(selection: any): string {
  const id = selection?.page ?? selection?.id;
  if (
    (typeof id !== 'string' && typeof id !== 'number') ||
    !String(id).trim()
  ) {
    throw new HttpException('Select an available page', 400);
  }
  return String(id);
}

export async function confirmSelectedPage(
  provider: SocialProvider,
  token: string,
  selection: any
) {
  if (!provider.fetchPageInformation) {
    throw new HttpException('Provider does not support page selection', 400);
  }
  const selected = selectedPageId(selection);
  const info = await provider.fetchPageInformation(token, selection);
  if (!info?.id || !info.access_token || String(info.id) !== selected) {
    throw new HttpException(
      'The selected page changed. Please select it again.',
      409
    );
  }
  return info;
}

export async function runPageBatch(
  pages: unknown[],
  save: (
    selection: any,
    firstSuccess: boolean
  ) => Promise<{ id: string; name: string }>
) {
  if (!pages.length || pages.length > 100) {
    throw new HttpException('Select between 1 and 100 pages', 400);
  }
  const saved: { index: number; id: string; name: string }[] = [];
  const failed: { index: number; error: string }[] = [];
  const seen = new Set<string>();
  for (const [index, page] of pages.entries()) {
    try {
      const id = selectedPageId(page);
      if (seen.has(id)) continue;
      seen.add(id);
      saved.push({ index, ...(await save(page, !saved.length)) });
    } catch (err) {
      failed.push({
        index,
        error:
          err instanceof HttpException ? err.message : 'Could not add page',
      });
    }
  }
  return { success: !failed.length, saved, failed };
}
