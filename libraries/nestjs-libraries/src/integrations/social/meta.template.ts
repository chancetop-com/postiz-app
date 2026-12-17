import type { SavedTemplate } from '@gitroom/helpers/utils/message.template';

export function templateAttachment({ type, content }: SavedTemplate) {
  const template_type = type;
  if (type === 'product')
    return {
      type: 'template',
      payload: {
        template_type,
        elements: content.productIds.map((id) => ({ id })),
      },
    };
  if (type === 'generic') {
    const { title, subtitle, imageUrl, buttons } = content;
    return {
      type: 'template',
      payload: {
        template_type,
        elements: [
          {
            title,
            subtitle,
            image_url: imageUrl,
            buttons: buttons?.length ? buttons : undefined,
          },
        ],
      },
    };
  }
  return { type: 'template', payload: { template_type, ...content } };
}

// The Page's product_catalogs edge proves ownership. A token may also see
// other Pages' products, so a successful Product Item lookup alone cannot.
export async function pageOwnsProducts(
  version: string,
  accountId: string,
  token: string,
  ids: string[]
) {
  const signal = AbortSignal.timeout(10000);
  async function get(path: string, params: Record<string, string>) {
    const url =
      'https://graph.facebook.com/' +
      version +
      '/' +
      path +
      '?' +
      new URLSearchParams(params);
    const response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + token },
      redirect: 'error',
      signal,
    });
    if (!response.ok) return;
    const body = await response.json();
    return body?.error ? undefined : body;
  }
  try {
    const path = encodeURIComponent(accountId) + '/product_catalogs';
    const owned = new Set<string>();
    let after: string | undefined;
    do {
      const page = await get(path, {
        fields: 'id',
        limit: '100',
        ...(after && { after }),
      });
      if (!Array.isArray(page?.data)) return false;
      for (const item of page.data)
        if (typeof item?.id === 'string' && item.id) owned.add(item.id);
      const next = page.paging?.next && page.paging?.cursors?.after;
      // Never follow an absolute paging URL carrying an access token.
      after = typeof next === 'string' && next !== after ? next : undefined;
    } while (after && !signal.aborted);
    if (!owned.size) return false;
    const products = await get('', {
      ids: ids.join(','),
      fields: 'id,product_catalog{id}',
    });
    return ids.every(
      (id) =>
        products?.[id]?.id === id && owned.has(products[id].product_catalog?.id)
    );
  } catch {
    return false;
  }
}
