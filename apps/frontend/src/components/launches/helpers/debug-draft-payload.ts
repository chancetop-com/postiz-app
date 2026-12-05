import { normalizeStoredAiDisclosure } from '@gitroom/helpers/utils/ai-disclosure';

export interface DebugPostData {
  type: string;
  date: string;
  shortLink: boolean;
  tags: Array<{ value: string; label: string }>;
  posts: Array<{
    integration: { id: string };
    group: string;
    settings: { __type: string; [key: string]: any };
    value: Array<{
      content: string;
      image: Array<{
        id: string;
        path: string;
        alt?: string;
        thumbnail?: string;
      }>;
      delay: number;
    }>;
  }>;
  _debug: {
    providerIdentifier: string;
    providerName: string;
    state: string;
    error: string | null;
    errors: Array<{
      message: string;
      platform: string;
      body: string;
      createdAt: string;
    }>;
    originalGroup: string;
    originalPublishDate: string;
    exportedAt: string;
  };
}

export function debugDraftPayload(data: DebugPostData, integrationId: string) {
  return {
    type: 'draft' as const,
    date: new Date().toISOString(),
    shortLink: false,
    tags: [] as DebugPostData['tags'],
    posts: data.posts.map((post) => ({
      integration: { id: integrationId },
      settings: normalizeStoredAiDisclosure(
        data._debug.providerIdentifier,
        post.settings
      ),
      value: post.value.map(({ content, image, delay }) => ({
        content,
        image,
        delay,
      })),
    })),
  };
}
