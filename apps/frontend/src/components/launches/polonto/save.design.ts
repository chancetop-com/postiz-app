import type { useMediaUpload } from '@gitroom/react/helpers/use.media.upload';

interface DesignElement {
  custom?: { creditId?: string };
  children?: DesignElement[];
}

export async function saveDesign(
  store: {
    toBlob(options?: { pageId?: string }): Promise<Blob>;
    toJSON(): { pages: (DesignElement & { id?: string })[] };
  },
  upload: ReturnType<typeof useMediaUpload>
) {
  const creditIds = new Set<string>();
  function collect(elements: DesignElement[]) {
    for (const element of elements) {
      if (element.custom?.creditId) creditIds.add(element.custom.creditId);
      if (element.children) collect(element.children);
    }
  }
  const [page] = store.toJSON().pages;
  collect(page?.children || []);
  return upload(
    await store.toBlob({ pageId: page?.id }),
    'media.png',
    'media',
    {
      creditIds: [...creditIds],
    }
  );
}
