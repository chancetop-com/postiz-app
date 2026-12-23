import { createHash } from 'node:crypto';
import { BadGatewayException } from '@nestjs/common';
import type {
  Prisma,
  SocialCommentLookup,
  SocialCommentCheckpoint,
  SocialCommentArchive,
} from '@prisma/client';
import type { PrismaService } from '../prisma.service';

export class CommentRequestRejected extends BadGatewayException {}

export class CommentLimited extends BadGatewayException {
  constructor(readonly reset: number, readonly sent: boolean) {
    super('Comment provider rate limited');
  }
}

function fingerprint(...values: string[]) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

function exhausted(value: any) {
  return [value?.call_count, value?.total_cputime, value?.total_time].some(
    (percent) => Number(percent) >= 100
  );
}

function usage(header: string | null) {
  try {
    return JSON.parse(header ?? '{}');
  } catch {
    return {};
  }
}

function metaUsage(headers: Headers, accountId: string) {
  try {
    const entries = JSON.parse(
      headers.get('x-business-use-case-usage') ?? '{}'
    )[accountId];
    if (Array.isArray(entries))
      return entries.map(
        (entry) =>
          Date.now() + Number(entry?.estimated_time_to_regain_access) * 60000
      );
  } catch {
    // A missing or malformed usage header cannot override a valid reset.
  }
  return [];
}

function providerReset(headers: Headers, accountId: string) {
  const retry = headers.get('retry-after');
  const reset = Number(headers.get('x-ratelimit-reset'));
  const remaining = Number(headers.get('ratelimit-reset'));
  const times = [
    retry &&
      (/^\d+$/.test(retry)
        ? Date.now() + Number(retry) * 1000
        : Date.parse(retry)),
    reset >= 1e12 ? reset : reset * 1000,
    remaining >= 1e9 ? remaining * 1000 : Date.now() + remaining * 1000,
    ...metaUsage(headers, accountId),
  ];
  return Math.max(
    0,
    ...times
      .map(Number)
      .filter((time) => time > Date.now() && Number.isFinite(+new Date(time)))
  );
}

export type CommentWork =
  | SocialCommentLookup[]
  | { page: SocialCommentCheckpoint; target: SocialCommentArchive };

// Charge a leased read before sending. A worker crash can leave a
// conservative charge but cannot grant another four outbound attempts.
async function charge(tx: Prisma.TransactionClient, jobs: CommentWork) {
  if (!Array.isArray(jobs)) {
    const { generation, resource, postId, rootId, cursor, attempts } =
      jobs.page;
    const { importLease, credentialRevision } = jobs.target;
    const { count } = await tx.socialCommentCheckpoint.updateMany({
      where: {
        generation,
        resource,
        postId,
        rootId,
        cursor,
        complete: false,
        attempts: { equals: attempts, lt: 4 },
        archive: {
          importLease,
          credentialRevision,
          read: true,
          subscribed: true,
        },
      },
      data: { attempts: { increment: 1 }, retryAt: null },
    });
    if (!count) throw new BadGatewayException();
    return;
  }
  const { generation, lease, postId } = jobs[0];
  const { count } = await tx.socialCommentLookup.updateMany({
    where: {
      generation,
      postId,
      lease,
      commentId: { in: jobs.map((job) => job.commentId) },
      attempts: { lt: 4 },
    },
    data: { attempts: { increment: 1 }, retryAt: null },
  });
  if (count !== jobs.length) throw new BadGatewayException();
}

// App row serializes reservations across replicas. No transaction or lock
// survives the network call. A rejected reservation rolls back every counter.
async function reserve(
  tx: Prisma.TransactionClient,
  app: string,
  account: string,
  endpoint: string,
  accountsApi: boolean,
  instagramLikes: boolean,
  work?: CommentWork
) {
  const aggregate = await tx.socialCommentQuota.upsert({
    select: { retryAt: true },
    where: { key: app },
    create: { key: app, httpCalls: 1 },
    update: { httpCalls: { increment: 1 } },
  });
  const others = await tx.socialCommentQuota.findMany({
    where: { key: { in: [account, endpoint] } },
  });
  const now = new Date();
  const reset = Math.max(
    ...[aggregate, ...others].map((row) => Number(row.retryAt))
  );
  if (accountsApi) {
    // App quotas vary by tier. Honor app-wide cooldowns from TikTok and
    // enforce the rolling window per authorized account and endpoint.
    const recent = (
      others.find((row) => row.key === endpoint)?.recent ?? []
    ).filter((time) => +time > +now - 60000);
    const earliest = Math.max(
      reset,
      recent.length >= 40 ? +recent[recent.length - 40] + 60000 : 0
    );
    if (earliest > +now) throw new CommentLimited(earliest, false);
    recent.push(now);
    await tx.socialCommentQuota.upsert({
      where: { key: endpoint },
      create: { key: endpoint, recent },
      update: { recent },
    });
  } else if (reset > +now) throw new CommentLimited(reset, false);
  if (instagramLikes) {
    // IG User Likes shares one five-second burst across media, comments,
    // POST and DELETE. Exceeding it can lock the account for an hour.
    const recent = (
      others.find((row) => row.key === endpoint)?.recent ?? []
    ).filter((time) => +time > +now - 5000);
    if (recent.length >= 50) throw new CommentLimited(+recent[0] + 5000, false);
    recent.push(now);
    await tx.socialCommentQuota.upsert({
      where: { key: endpoint },
      create: { key: endpoint, recent },
      update: { recent },
    });
  }
  if (work) await charge(tx, work);
}

// Join only in-flight foreground GETs under the exact same binding and
// grant. Worker pages and event details use their durable leases instead.
const reads = new Map<string, Promise<Response>>();

export function withLimits<
  T extends {
    id: string;
    credentialRevision: string | null;
    scopes: string | null;
    providerIdentifier: string;
    internalId: string;
  }
>(
  db: PrismaService,
  channel: T,
  work?:
    | CommentWork
    | { previousMentionAttempts: number }
    | { subscriptionAttempts: number }
) {
  const checkingSubscription = !!work && 'subscriptionAttempts' in work;
  const { providerIdentifier, internalId } = channel;
  const tiktok = providerIdentifier === 'tiktok-business';
  const appId = tiktok
    ? process.env.TIKTOK_BUSINESS_CLIENT_ID
    : providerIdentifier === 'instagram-standalone'
    ? process.env.INSTAGRAM_APP_ID
    : process.env.FACEBOOK_APP_ID;
  const app = fingerprint(tiktok ? 'tiktok' : 'meta', appId ?? '');
  const account = fingerprint(app, internalId);
  async function send(input: string | URL, init?: RequestInit) {
    const instagramLikes =
      providerIdentifier === 'instagram' &&
      new URL(input).pathname.endsWith('/likes');
    const endpoint =
      tiktok || instagramLikes
        ? fingerprint(account, new URL(input).pathname)
        : account;
    const accountsApi =
      tiktok &&
      /\/business\/(video|comment|mention)\//.test(new URL(input).pathname);
    // Mention claims already charge the leased page in their own transaction.
    // Share the cooldown calculation without charging the same call twice.
    const chargeable =
      work && (Array.isArray(work) || 'page' in work) ? work : undefined;
    await db.$transaction((tx) =>
      reserve(
        tx,
        app,
        account,
        endpoint,
        accountsApi,
        instagramLikes,
        chargeable
      )
    );
    const attempts = Array.isArray(work)
      ? Math.max(...work.map((job) => job.attempts))
      : checkingSubscription
      ? work.subscriptionAttempts
      : work && 'previousMentionAttempts' in work
      ? work.previousMentionAttempts
      : work && 'page' in work
      ? work.page.attempts
      : 0;
    const response = await fetch(input, init).catch(() => {
      throw new BadGatewayException();
    });
    const body = await response
      .clone()
      .json()
      .catch(() => null);
    const { headers } = response;
    const units = headers.get('x-ratelimit-cost');
    if (units && /^\d{1,10}$/.test(units)) {
      await db.$executeRaw`UPDATE "SocialCommentQuota" SET "quotaUnits"=COALESCE("quotaUnits",0)+${BigInt(
        units
      )} WHERE "key"=${app}`;
    }
    const code = Number(tiktok ? body?.code : body?.error?.code);
    const hint = tiktok
      ? [
          body?.message,
          body?.data?.limit_type,
          headers.get('x-ratelimit-scope'),
        ].join(' ')
      : '';
    const daily = /\bQPD\b|daily|per day/i.test(hint);
    const limited =
      response.status === 429 ||
      (tiktok
        ? [40016, 40100, 40133]
        : [4, 17, 32, 341, 613, 80001, 80002]
      ).includes(code);
    const appLimited =
      (limited && (daily || /\bapp(?:lication)?\b/i.test(hint))) ||
      code === 4 ||
      exhausted(usage(headers.get('x-app-usage')));
    const business = usage(headers.get('x-business-use-case-usage'))?.[
      internalId
    ];
    const accountLimited =
      exhausted(usage(headers.get('x-page-usage'))) ||
      (Array.isArray(business) && business.some(exhausted));
    if (limited || appLimited || accountLimited) {
      const key = appLimited
        ? app
        : accountLimited || /\baccount\b/i.test(hint)
        ? account
        : endpoint;
      const required = daily
        ? (Math.floor(Date.now() / 86400000) + 1) * 86400000
        : /\bQPM\b|per minute/i.test(hint)
        ? Date.now() + 300000
        : 0;
      const reset =
        Math.max(providerReset(response.headers, internalId), required) ||
        Date.now() + 60000 * 2 ** Math.min(2, attempts);
      const retryAt = new Date(reset);
      await db.$executeRaw`INSERT INTO "SocialCommentQuota" ("key","retryAt")
        VALUES (${key},${retryAt})
        ON CONFLICT ("key") DO UPDATE SET "retryAt"=GREATEST("SocialCommentQuota"."retryAt",EXCLUDED."retryAt")`;
      if (limited) throw new CommentLimited(reset, true);
    }
    if (
      work &&
      !checkingSubscription &&
      tiktok &&
      response.status < 500 &&
      code === 40002
    )
      throw new CommentRequestRejected();
    if (
      work &&
      !checkingSubscription &&
      !tiktok &&
      !body?.error?.is_transient &&
      response.status < 500 &&
      [10, 100, 200, 283].includes(code) &&
      !(code === 100 && body.error.error_subcode === 33) &&
      (code === 100 ||
        !/missing|requires?|not granted|instagram_business_|ads_/i.test(
          body.error.message ?? ''
        ))
    )
      throw new CommentRequestRejected();
    return response;
  }
  return {
    ...channel,
    checkingSubscription,
    async commentFetch(input: string | URL, init?: RequestInit) {
      if (work || (init?.method ?? 'GET') !== 'GET') return send(input, init);
      const key = fingerprint(
        account,
        channel.id,
        channel.credentialRevision ?? '',
        channel.scopes ?? '',
        String(input),
        JSON.stringify(init?.headers)
      );
      let pending = reads.get(key);
      if (!pending) {
        pending = send(input, init).finally(() => reads.delete(key));
        reads.set(key, pending);
      }
      return (await pending).clone();
    },
  };
}
