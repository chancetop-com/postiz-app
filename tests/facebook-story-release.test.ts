// @vitest-environment node
import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';
import { PublishedWithError } from '@gitroom/nestjs-libraries/integrations/social.abstract';

/**
 * The provider raises PublishedWithError when a later Story item fails after
 * earlier items are live. The activity, not the workflow, is what turns that
 * into a persisted release id/URL plus a terminal BadBody - so this is tested
 * at the activity boundary, where the conversion happens.
 */
const integration = {
  internalId: 'account',
  token: 'token',
  organizationId: 'org-a',
  providerIdentifier: 'facebook',
} as any;

const build = (finalize: () => Promise<never>) => {
  const provider = {
    identifier: 'facebook',
    refreshRepeat: false,
    finalizePost: vi.fn(finalize),
  } as any;
  const manager = { getSocialIntegration: () => provider } as any;
  const updateResolvedRelease = vi.fn(async () => undefined);
  const posts = { updateResolvedRelease } as any;
  const activity = new PostActivity(
    posts,
    null,
    manager,
    { decryptTokens: (i: any) => i } as any,
    null,
    null,
    null,
    null
  );
  return { activity, updateResolvedRelease };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('finalizePost activity release preservation', () => {
  it('persists the last published Story item and fails as a terminal body error', async () => {
    const { activity, updateResolvedRelease } = build(async () => {
      throw new PublishedWithError(
        'facebook',
        'post-db-1',
        'story-post-0',
        'https://www.facebook.com/stories/story-post-0',
        'Facebook published 1 of 2 story items but the next item failed: boom'
      );
    });

    await expect(
      activity.finalizePost(integration, { postType: 'story' })
    ).rejects.toMatchObject({
      type: 'bad_body',
      message: expect.stringMatching(/published 1 of 2 story items/i),
    });

    expect(updateResolvedRelease).toHaveBeenCalledWith(
      'post-db-1',
      'org-a',
      'story-post-0',
      'https://www.facebook.com/stories/story-post-0'
    );
  });

  it('keeps a provider rejection that carries no published result', async () => {
    const { activity, updateResolvedRelease } = build(async () => {
      throw new Error('plain failure');
    });

    await expect(activity.finalizePost(integration, {})).rejects.toThrow(
      'plain failure'
    );
    expect(updateResolvedRelease).not.toHaveBeenCalled();
  });
});
