'use client';

import { SegmentedControl } from '@gitroom/frontend/components/ui/segmented.control';
import { Button } from '@gitroom/react/form/button';
import {
  useCollaborationRequest,
  collaborationFailure,
} from './use.collaboration.request';
import { useEffect, useState } from 'react';
import {
  newestAcceptedFirst,
  type AcceptedInvitation,
  type CollaborationDecision,
  type PendingInvitation,
} from '@gitroom/helpers/utils/collaboration';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { PostPreview } from './post.preview';
import { PaginatedList, ReconnectChannel } from './paginated.list';
import {
  CollaboratorName,
  StatusBadge,
  MediaType,
  PostLink,
  PostTime,
} from './post.info';

type Decision = CollaborationDecision & {
  orgId?: string;
  channelId: string;
  row: PendingInvitation;
  state: 'submitting' | 'confirmed' | 'failed' | 'quota' | 'reconnect';
};

// Only pending requests outlive the route. A reopened page adopts them and
// receives their result, while every completed decision stays page-local.
const submitting = new Map<string, Decision>();
const listeners = new Set<(decision: Decision) => void>();

export function useInvitationDecisions(orgId?: string) {
  const request = useCollaborationRequest();
  const [decisions, setDecisions] = useState<Decision[]>([]);
  useEffect(() => {
    const receive = (decision: Decision) => {
      if (decision.orgId !== orgId) return;
      setDecisions((previous) => [
        decision,
        ...previous.filter(
          (item) =>
            item.channelId !== decision.channelId ||
            item.postId !== decision.postId
        ),
      ]);
    };
    submitting.forEach(receive);
    listeners.add(receive);
    return () => {
      listeners.delete(receive);
    };
  }, [orgId]);

  async function respond(
    channelId: string,
    row: PendingInvitation,
    accept: boolean
  ) {
    const postId = row.postId;
    const key = JSON.stringify([orgId, channelId, postId]);
    if (submitting.has(key)) return;
    const update = (state: Decision['state']) => {
      const decision = { orgId, channelId, row, postId, accept, state };
      if (state === 'submitting') submitting.set(key, decision);
      else submitting.delete(key);
      listeners.forEach((receive) => receive(decision));
    };
    update('submitting');
    try {
      const result = await request(`/collaborations/${channelId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ postId, accept }),
      });
      if (result?.success !== true) throw result;
      update('confirmed');
    } catch (error) {
      update(collaborationFailure(error, 'instagram'));
    }
  }

  return { decisions, respond };
}

export function ReceivedInvitations({
  channelId,
  session: { decisions, respond },
  showAccepted,
  onTabChange,
}: {
  channelId: string;
  session: ReturnType<typeof useInvitationDecisions>;
  showAccepted: boolean;
  onTabChange: (accepted: boolean) => void;
}) {
  const t = useT();
  const quotaMessage = t(
    'collaboration_quota',
    'Instagram request limit reached. Try again later.'
  );
  // Fetch only the restored tab on entry. Keep both lists mounted after switching.
  const [visitedBoth, setVisitedBoth] = useState(false);
  const local = decisions.filter((item) => item.channelId === channelId);
  const confirmed = local.filter((item) => item.state === 'confirmed');
  const removed = new Set(confirmed.map((item) => item.postId));
  const accepted = confirmed
    .filter((item) => item.accept)
    .map((item) => item.row);

  return (
    <>
      <SegmentedControl
        label={t('collaboration_received', 'Received invitations')}
        value={showAccepted}
        onChange={(accepted) => {
          setVisitedBoth(true);
          onTabChange(accepted);
        }}
        options={[
          { value: false, label: t('collaboration_awaiting', 'Pending') },
          { value: true, label: t('collaboration_accepted', 'Accepted') },
        ]}
      />
      {(!showAccepted || visitedBoth) && (
        <div
          hidden={showAccepted}
          className={showAccepted ? 'hidden' : 'contents'}
        >
          <PaginatedList<PendingInvitation>
            empty={t(
              'collaboration_empty_pending',
              'No invitations are awaiting your decision.'
            )}
            path={`/collaborations/${channelId}/pending`}
            source="instagram"
            active={!showAccepted}
            transformRows={(rows) =>
              rows.filter((row) => !removed.has(row.postId))
            }
            renderRow={invitationRow}
            renderDetail={(row) => {
              const decision = local.find((item) => item.postId === row.postId);
              const busy = decision?.state === 'submitting';
              return (
                <>
                  <InvitationDetails row={row} accepted={false} />
                  <div className="mt-2 flex flex-wrap gap-3 sm:mt-3">
                    {[true, false].map((accept) => {
                      const loading = busy && decision.accept === accept;
                      const label = accept
                        ? t('collaboration_accept', 'Accept invitation')
                        : t('collaboration_decline', 'Decline');
                      return (
                        <Button
                          key={label}
                          onClick={() => respond(channelId, row, accept)}
                          disabled={busy}
                          loading={loading}
                          aria-busy={loading}
                          aria-label={label}
                          className={
                            accept
                              ? 'rounded-lg !bg-btnPrimary'
                              : 'rounded-lg !bg-red-700'
                          }
                        >
                          {label}
                        </Button>
                      );
                    })}
                  </div>
                  {decision?.state === 'reconnect' && <ReconnectChannel />}
                  {(decision?.state === 'failed' ||
                    decision?.state === 'quota') && (
                    <p role="alert" className="mt-3 text-sm">
                      {decision.state === 'quota'
                        ? quotaMessage
                        : t(
                            'collaboration_respond_error',
                            'Could not send your response. Try again.'
                          )}
                    </p>
                  )}
                </>
              );
            }}
          />
        </div>
      )}
      {(showAccepted || visitedBoth) && (
        <div
          hidden={!showAccepted}
          className={showAccepted ? 'contents' : 'hidden'}
        >
          <PaginatedList<
            AcceptedInvitation | PendingInvitation,
            AcceptedInvitation
          >
            source="instagram"
            active={showAccepted}
            path={`/collaborations/${channelId}/accepted`}
            empty={t(
              'collaboration_empty_accepted',
              'No accepted collaborations yet.'
            )}
            transformRows={(rows) => {
              rows.sort(newestAcceptedFirst);
              // The edge may already include the local decision. Keep its position
              // but use the platform's timestamp and link as soon as available.
              const byId = new Map(
                [...accepted, ...rows].map((row) => [row.postId, row])
              );
              return [...byId.values()];
            }}
            renderRow={invitationRow}
            renderDetail={(row) => <InvitationDetails row={row} accepted />}
          />
        </div>
      )}
    </>
  );
}

function InvitationDetails({
  row,
  accepted,
}: {
  row: PendingInvitation | AcceptedInvitation;
  accepted: boolean;
}) {
  const t = useT();
  return (
    <>
      {'mediaUrl' in row ? (
        <PostPreview src={row.mediaUrl} pending caption={row.caption} />
      ) : (
        <PostPreview
          caption={row.caption}
          src={row.thumbnailUrl}
          videoSrc={row.videoUrl}
          imageSrc={row.imageUrl}
        />
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-3 text-sm">
        <dt className="text-newTextColor/70">
          {t('collaboration_inviter', 'Invited by')}
        </dt>
        <dd className="min-w-0 [overflow-wrap:anywhere]">
          <CollaboratorName name={row.counterpartyName} instagram />
        </dd>
        <dt className="text-newTextColor/70">{t('status', 'Status:')}</dt>
        <dd>
          <StatusBadge status={accepted ? 'Accepted' : 'Pending'} />
        </dd>
        {'publishedAt' in row && (
          <>
            <dt className="text-newTextColor/70">{t('media', 'Media')}</dt>
            <dd>
              <MediaType type={row.mediaType} />
            </dd>
            <dt className="text-newTextColor/70">
              {t('collaboration_published_at', 'Published at')}
            </dt>
            <dd>
              <PostTime publishedAt={row.publishedAt} />
            </dd>
          </>
        )}
      </dl>
      {'permalink' in row && row.permalink && (
        <p className="mt-4">
          <PostLink permalink={row.permalink} />
        </p>
      )}
    </>
  );
}

function invitationRow(row: PendingInvitation | AcceptedInvitation) {
  return (
    <>
      <span className="block truncate font-semibold">
        <bdi className="lbox">@{row.counterpartyName}</bdi>
      </span>
      <span className="block truncate text-sm">{row.caption}</span>
      {'publishedAt' in row && (
        <span className="mt-1 block text-xs">
          <PostTime publishedAt={row.publishedAt} />
        </span>
      )}
    </>
  );
}
