import {
  settingsForSave,
  publicationReceipt,
  type PublicationAttempt,
  type SubmittedPost,
  currentSubmission,
  samePublicationTime,
  editablePost,
  rescheduledSettings,
} from '../collaboration/invitation-history';
import { supportsInvitations } from '@gitroom/helpers/utils/collaboration';
import {
  browserPublishContent,
  SelectedBrowserMedia,
} from '../browser-publishing/browser-publish-content';
import { isBrowserChannel } from '@gitroom/helpers/utils/browser-publishing';
import {
  browserClaimDeadline,
  browserReasonMessage,
} from '../browser-publishing/occurrence';
import { postableChannel } from '../browser-publishing/channel-access';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CreatePostDto,
  Post as PostBody,
} from '@gitroom/nestjs-libraries/dtos/posts/create.post.dto';
import {
  APPROVED_SUBMIT_FOR_ORDER,
  CreationMethod,
  Integration,
  Prisma,
  Post,
  State,
} from '@prisma/client';
import { GetPostsDto } from '@gitroom/nestjs-libraries/dtos/posts/get.posts.dto';
import { GetPostsListDto } from '@gitroom/nestjs-libraries/dtos/posts/get.posts.list.dto';
import { SearchPostsDto } from '@gitroom/nestjs-libraries/dtos/posts/search.posts.dto';
import striptags from 'striptags';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import weekOfYear from 'dayjs/plugin/weekOfYear';
import isSameOrAfter from 'dayjs/plugin/isSameOrAfter';
import utc from 'dayjs/plugin/utc';
import { v4 as uuidv4 } from 'uuid';
import { capitalize } from 'lodash';
import { CreateTagDto } from '@gitroom/nestjs-libraries/dtos/posts/create.tag.dto';
import {
  EncryptionService,
  integrationEncryptedFields,
} from '@gitroom/nestjs-libraries/services/encryption.service';

dayjs.extend(isoWeek);
dayjs.extend(weekOfYear);
dayjs.extend(isSameOrAfter);
dayjs.extend(utc);

@Injectable()
export class PostsRepository {
  constructor(
    private _post: PrismaRepository<
      'post' | 'browserPostOccurrence' | 'media' | '$transaction' | '$queryRaw'
    >,
    private _popularPosts: PrismaRepository<'popularPosts'>,
    private _comments: PrismaRepository<'comments'>,
    private _tags: PrismaRepository<'tags'>,
    private _tagsPosts: PrismaRepository<'tagsPosts'>,
    private _errors: PrismaRepository<'errors'>,
    private _encryptionService: EncryptionService
  ) {}

  browserPublishContent(
    org: string,
    identifier: string,
    content: string,
    settings: Record<string, unknown>,
    media: SelectedBrowserMedia[]
  ) {
    return browserPublishContent(
      this._post.model,
      org,
      identifier,
      content,
      settings,
      media
    );
  }

  // A post that was loaded with its whole channel carries the tokens of the
  // channel the way they are stored, so they are decrypted like in the
  // integration repository
  private async decryptIntegration<
    T extends { integration?: Integration | null }
  >(post: T | null) {
    return post?.integration
      ? {
          ...post,
          integration: await this._encryptionService.decryptFields(
            post.integration,
            integrationEncryptedFields
          ),
        }
      : post;
  }

  searchForMissingThreeHoursPosts() {
    const window = {
      gte: dayjs.utc().subtract(2, 'day').toDate(),
      lt: dayjs.utc().toDate(),
    };
    return this._post.model.post.findMany({
      where: {
        OR: [
          // Recurring browser posts retain the first publishDate as their calendar anchor.
          { browserWorkflowId: { not: null }, browserDueAt: window },
          {
            browserWorkflowId: null,
            publishDate: window,
            integration: {
              refreshNeeded: false,
              inBetweenSteps: false,
              disabled: false,
              deletedAt: null,
            },
          },
        ],
        state: 'QUEUE',
        deletedAt: null,
        parentPostId: null,
      },
      select: {
        id: true,
        organizationId: true,
        integration: {
          select: {
            providerIdentifier: true,
          },
        },
        publishDate: true,
        browserWorkflowId: true,
      },
    });
  }

  getPostState(id: string) {
    return this._post.model.post.findUnique({
      where: {
        id,
        deletedAt: null,
      },
      select: {
        state: true,
        browserWorkflowId: true,
      },
    });
  }

  getOldPosts(orgId: string, date: string) {
    return this._post.model.post.findMany({
      where: {
        integration: {
          refreshNeeded: false,
          inBetweenSteps: false,
          disabled: false,
        },
        organizationId: orgId,
        publishDate: {
          lte: dayjs(date).toDate(),
        },
        deletedAt: null,
        parentPostId: null,
      },
      orderBy: {
        publishDate: 'desc',
      },
      select: {
        id: true,
        content: true,
        publishDate: true,
        releaseURL: true,
        state: true,
        integration: {
          select: {
            id: true,
            name: true,
            providerIdentifier: true,
            picture: true,
            type: true,
          },
        },
      },
    });
  }

  updateImages(
    id: string,
    images: string,
    organizationId: string,
    snapshot: string | null
  ) {
    return this._post.model.post.updateMany({
      where: {
        id,
        organizationId,
        deletedAt: null,
        browserLocked: false,
        image: snapshot,
      },
      data: { image: images },
    });
  }

  getImageSnapshot(id: string, organizationId: string) {
    return this._post.model.post.findFirst({
      where: { id, organizationId, deletedAt: null },
      select: { image: true },
    });
  }

  getPostUrls(orgId: string, ids: string[]) {
    return this._post.model.post.findMany({
      where: {
        organizationId: orgId,
        id: {
          in: ids,
        },
      },
      select: {
        id: true,
        releaseURL: true,
      },
    });
  }

  // Post.error persists the raw serialized workflow failure; only curated
  // provider messages are surfaced to the calendar and the public API —
  // explicitly marked partial releases and bad_body failures from a provider handleErrors
  // mapping or a hand-written provider throw (unmapped API responses carry
  // the 'Unknown Error' placeholder instead). Internal debug strings (e.g.
  // 'No Post') and unmapped failures come out as null, except the two
  // unconfirmed-post strings, which get the notification's text, and the
  // reconnect / disabled channel stops, which get a fixed text.
  private curatedError(
    error?: string | null,
    integration?: { providerIdentifier: string; name: string }
  ): string | null {
    if (!error) {
      return null;
    }
    // the post may be live, but the platform never gave a final status
    if (
      error === 'Could not confirm the post status' ||
      error === 'Could not publish after several attempts'
    ) {
      return `Your post was sent to ${capitalize(
        integration?.providerIdentifier
      )}, but we couldn't confirm it was published. Please check your ${
        integration?.name
      } account before posting again to avoid duplicates.`;
    }
    const reconnect = `We couldn't post to ${capitalize(
      integration?.providerIdentifier
    )} because your ${
      integration?.name
    } channel needs to be reconnected.`;
    if (error === 'Refresh channel needed') {
      return reconnect;
    }
    if (error === 'Channel disabled') {
      return `We couldn't post to ${capitalize(
        integration?.providerIdentifier
      )} because your ${integration?.name} channel is disabled.`;
    }
    try {
      const parsed = JSON.parse(error);
      // Scoped publications keep the release and failure together. Never
      // expose the raw exception message or the platform response here.
      if (parsed?.cause?.type === 'published_with_error') {
        const display = parsed.cause.details?.[0]?.displayMessage;
        return typeof display === 'string' && display ? display : null;
      }
      const [type, message] = parsed?.cause?.failure?.message
        ? [parsed?.cause?.type, parsed?.cause?.failure?.message]
        : [
            parsed?.failure?.cause?.applicationFailureInfo?.type,
            parsed?.failure?.cause?.message,
          ];
      if (type === 'refresh_token') {
        return reconnect;
      }
      return type === 'bad_body' && message && message !== 'Unknown Error'
        ? message
        : null;
    } catch (err) {
      return null;
    }
  }

  async getPosts(
    orgId: string,
    query: GetPostsDto,
    includeAttachments = false
  ) {
    // Use the provided start and end dates directly
    const startDate = dayjs.utc(query.startDate).toDate();
    const endDate = dayjs.utc(query.endDate).toDate();

    const window = { gte: startDate, lte: endDate };
    const occurrenceWindow = {
      OR: [{ calendarDate: window }, { calendarDate: null, dueAt: window }],
    };
    const receiptFields = {
      workflowId: true,
      dueAt: true,
      calendarDate: true,
      status: true,
      settledAt: true,
      reason: true,
      releaseId: true,
      url: true,
    } as const;
    const list = await this._post.model.post.findMany({
      where: {
        AND: [
          {
            OR: [
              {
                organizationId: orgId,
              },
            ],
          },
          {
            OR: [
              {
                publishDate: {
                  gte: startDate,
                  lte: endDate,
                },
              },
              {
                browserOccurrences: {
                  some: {
                    settledAt: { not: null },
                    ...occurrenceWindow,
                  },
                },
              },
              {
                intervalInDays: {
                  not: null,
                },
              },
            ],
          },
        ],
        integration: {
          OR: [{ deletedAt: null }, { browserBindingId: { not: null } }],
          organizationId: orgId,
          ...(query.customer ? { customerId: query.customer } : {}),
        },
        deletedAt: null,
        parentPostId: null,
      },
      select: {
        id: true,
        content: true,
        publishDate: true,
        releaseURL: true,
        releaseId: true,
        state: true,
        error: true,
        note: true,
        browserWorkflowId: true,
        browserDueAt: true,
        browserOccurrences: {
          where: occurrenceWindow,
          select: receiptFields,
          orderBy: { settledAt: { sort: 'desc', nulls: 'last' } },
        },
        intervalInDays: true,
        group: true,
        creationMethod: true,
        settings: true,
        ...(includeAttachments ? { image: true } : {}),
        tags: {
          where: {
            tag: {
              deletedAt: null,
            },
          },
          select: {
            tag: true,
          },
        },
        integration: {
          select: {
            id: true,
            providerIdentifier: true,
            name: true,
            picture: true,
          },
        },
      },
    });

    // This runs on the request thread, so keep it linear: push into one array
    // (spreading the accumulator on every post was quadratic and blocked the
    // event loop for seconds on large orgs), and expand repeating posts only
    // inside [startDate, endDate] instead of from their first publish date.
    const rangeStart = dayjs.utc(startDate);
    const rangeEnd = dayjs.utc(endDate);
    const result: any[] = [];

    // Pre-upgrade date edits changed only Post.publishDate. Fetch those
    // current receipts by primary key if their recorded due date is outside the view.
    const missing = list.filter(
      (row) =>
        row.state === 'PUBLISHED' &&
        row.browserWorkflowId &&
        row.publishDate >= startDate &&
        row.publishDate <= endDate &&
        !row.browserOccurrences.some(
          (run) => run.workflowId === row.browserWorkflowId
        )
    );
    const legacy = new Map(
      (missing.length
        ? await this._post.model.browserPostOccurrence.findMany({
            where: {
              workflowId: { in: missing.map((row) => row.browserWorkflowId!) },
            },
            select: receiptFields,
          })
        : []
      ).map((run) => [run.workflowId, run])
    );

    for (const row of list) {
      const { browserOccurrences, browserWorkflowId, browserDueAt, ...item } =
        row;
      const post = {
        ...item,
        // the stored error stays on the row after a retry succeeds
        error:
          row.state === 'ERROR'
            ? this.curatedError(row.error, row.integration)
            : null,
      };
      // Several saves can have the same scheduled instant. Only the current run
      // or an actually settled historical run may supply that card's state.
      const browser = isBrowserChannel(row.integration.providerIdentifier);
      const settledPublications: Array<{
        date: Date;
        run: (typeof browserOccurrences)[number];
      }> = [];
      const byInstant = new Map<number, (typeof browserOccurrences)[number]>();
      const extra = legacy.get(browserWorkflowId!);
      const occurrences = extra
        ? [...browserOccurrences, extra]
        : browserOccurrences;
      const active = occurrences.find(
        (run) => run.workflowId === browserWorkflowId
      );
      for (const run of occurrences) {
        const date =
          run.calendarDate ??
          (run === active && row.state === 'PUBLISHED' && !post.intervalInDays
            ? post.publishDate
            : run.dueAt);
        if (date < startDate || date > endDate) continue;
        if (run.settledAt && run.status === 'published')
          settledPublications.push({ date, run });
        const instant = date.getTime();
        if (run === active || (run.settledAt && !byInstant.has(instant)))
          byInstant.set(instant, run);
      }
      const card = (date: Date, run?: (typeof browserOccurrences)[number]) => ({
        ...post,
        publishDate: date,
        ...(browser &&
          post.state !== 'PUBLISHED' && { releaseId: null, releaseURL: null }),
        ...(post.intervalInDays && { actualDate: post.publishDate }),
        ...(run && {
          browserStatus: run.status === 'unknown' ? 'needs_review' : run.status,
          browserWorkflowId: run.workflowId,
          releaseId:
            run.releaseId ??
            (run === active &&
            post.state === 'PUBLISHED' &&
            run.status === 'published'
              ? post.releaseId
              : null),
          releaseURL:
            run.url ??
            (run === active &&
            post.state === 'PUBLISHED' &&
            run.status === 'published'
              ? post.releaseURL
              : null),
          error: browserReasonMessage(run.reason),
          state:
            run.status === 'published'
              ? 'PUBLISHED'
              : run.status === 'prepared'
              ? 'DRAFT'
              : ['failed', 'unknown', 'needs_review', 'timed_out'].includes(
                  run.status
                )
              ? 'ERROR'
              : 'QUEUE',
        }),
      });
      // A reschedule can change both the anchor and the interval. Settled runs
      // have their own durable dates, including when the author turns repetition off.
      for (const { date, run } of settledPublications)
        result.push(card(date, run));
      for (const [instant, run] of byInstant) {
        if (run.settledAt && run.status !== 'published')
          result.push(card(new Date(instant), run));
      }
      if (browser && row.state === 'PUBLISHED') {
        if (
          !active &&
          post.publishDate >= startDate &&
          post.publishDate <= endDate
        )
          result.push(card(post.publishDate));
        continue;
      }
      // A settled historical publication can be displayed at the same
      // instant as a pending delivery. Only its own run describes the queue.
      const scheduledRun = (instant: number) => {
        if (browser && row.state === 'QUEUE')
          return active && +active.dueAt === instant ? active : undefined;
        return byInstant.get(instant);
      };
      if (
        !post.intervalInDays ||
        post.intervalInDays < 1 ||
        (browser && row.state !== 'QUEUE')
      ) {
        const due = browserDueAt ?? row.publishDate;
        const run = scheduledRun(+due);
        if (due >= startDate && due <= endDate && !run?.settledAt)
          result.push(card(due, run));
        continue;
      }

      const firstDate = dayjs.utc(
        browser ? browserDueAt ?? post.publishDate : post.publishDate
      );
      let occurrence = firstDate;
      if (rangeStart.isAfter(firstDate)) {
        const skip = Math.ceil(
          rangeStart.diff(firstDate, 'day', true) / post.intervalInDays
        );
        occurrence = firstDate.add(skip * post.intervalInDays, 'day');
      }

      while (!occurrence.isAfter(rangeEnd)) {
        const run = scheduledRun(occurrence.valueOf());
        if (!run?.settledAt) result.push(card(occurrence.toDate(), run));
        occurrence = occurrence.add(post.intervalInDays, 'day');
      }
    }

    return result;
  }

  async getPostsList(orgId: string, query: GetPostsListDto) {
    const page = query.page || 0;
    const limit = query.limit || 20;
    const skip = page * limit;

    const stateFilter = query.state || 'all';
    const stateAndDate =
      stateFilter === 'scheduled'
        ? {
            state: State.QUEUE,
          }
        : stateFilter === 'draft'
        ? { state: State.DRAFT }
        : stateFilter === 'published'
        ? { state: State.PUBLISHED }
        : {
            state: {
              in: [State.QUEUE, State.DRAFT, State.PUBLISHED, State.ERROR],
            },
          };

    const orderDirection: 'asc' | 'desc' =
      stateFilter === 'published' ? 'desc' : 'asc';

    const where = {
      AND: [
        {
          OR: [
            {
              organizationId: orgId,
            },
          ],
        },
      ],
      ...stateAndDate,
      // Published posts were already posted (publishDate in the past), so fetch
      // all of them; everything else stays upcoming. Ordering handles the rest.
      ...(stateFilter === 'published'
        ? {}
        : { publishDate: { gte: dayjs.utc().toDate() } }),
      deletedAt: null as Date | null,
      parentPostId: null as string | null,
      intervalInDays: null as number | null,

      integration: {
        OR: [{ deletedAt: null }, { browserBindingId: { not: null } }],
        organizationId: orgId,
        ...(query.customer
          ? {
              customerId: query.customer,
            }
          : {}),
        ...(query.integrations
          ? {
              id: { in: query.integrations },
            }
          : {}),
      },
    };

    const [posts, total] = await Promise.all([
      this._post.model.post.findMany({
        where,
        skip,
        take: limit,
        orderBy: {
          publishDate: orderDirection,
        },
        select: {
          id: true,
          content: true,
          publishDate: true,
          releaseURL: true,
          releaseId: true,
          state: true,
          intervalInDays: true,
          group: true,
          creationMethod: true,
          browserWorkflowId: true,
          tags: {
            where: {
              tag: {
                deletedAt: null,
              },
            },
            select: {
              tag: true,
            },
          },
          integration: {
            select: {
              id: true,
              providerIdentifier: true,
              name: true,
              picture: true,
            },
          },
        },
      }),
      this._post.model.post.count({ where }),
    ]);

    return {
      posts: await this.withBrowserStatus(posts),
      total,
      page,
      limit,
      hasMore: skip + posts.length < total,
    };
  }

  private async withBrowserStatus<
    T extends { browserWorkflowId: string | null }
  >(posts: T[]) {
    const workflowIds = posts
      .map((post) => post.browserWorkflowId)
      .filter(Boolean);
    const runs = workflowIds.length
      ? await this._post.model.browserPostOccurrence.findMany({
          where: { workflowId: { in: workflowIds } },
          select: { workflowId: true, status: true, reason: true },
        })
      : [];
    const statuses = new Map(runs.map((run) => [run.workflowId, run]));
    return posts.map(({ browserWorkflowId, ...post }) => {
      const run = statuses.get(browserWorkflowId);
      return run
        ? {
            ...post,
            browserWorkflowId,
            browserStatus:
              run.status === 'unknown' ? 'needs_review' : run.status,
            error: browserReasonMessage(run.reason),
          }
        : post;
    });
  }

  async searchPosts(orgId: string, query: SearchPostsDto) {
    const limit = 20;
    const batch = 1000;
    const keywords = query.keywords.toLowerCase();
    // Inline markup can split even one word. A bounded LIKE pattern uses only
    // literal letters/digits in order; the decoded text decides the exact match.
    const letters = Array.from(keywords).filter((c) => /[\p{L}\p{N}]/u.test(c));
    const candidate = letters.slice(0, 32).join('%');
    // drops matches that only hit the HTML markup of the content
    const isMatch = (p: { content?: string | null }) =>
      striptags(p.content || '')
        .replace(/&gt;/gi, '>')
        .replace(/&lt;/gi, '<')
        .replace(/&amp;/gi, '&')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .toLowerCase()
        .includes(keywords);

    // Replies can retain their old date after a drag. Join their actual root
    // before filtering and ordering so a thread also stays together at page boundaries.
    const contentFilter = candidate
      ? Prisma.sql`AND part.content ILIKE ${'%' + candidate + '%'}`
      : Prisma.empty;
    const rows = (skip: number) => this._post.model.$queryRaw<
      { id: string; group: string; integrationId: string; content: string }[]
    >`
      WITH candidates AS (
        SELECT part.id, part."group", part."integrationId", part."publishDate", part."parentPostId", part.content
        FROM "Post" part
        WHERE part."organizationId" = ${orgId} AND part."deletedAt" IS NULL ${contentFilter}
      ), dated AS (
        SELECT id, "group", "integrationId", "publishDate", content FROM candidates
        WHERE "parentPostId" IS NULL
        UNION ALL
        SELECT part.id, root."group", root."integrationId", root."publishDate", part.content
        FROM candidates part JOIN "Post" root ON root."group" = part."group"
          AND root."integrationId" = part."integrationId" AND root."organizationId" = ${orgId}
          AND root."parentPostId" IS NULL AND root."deletedAt" IS NULL
        WHERE part."parentPostId" IS NOT NULL
      )
      SELECT root.id, root."group", root."integrationId", root.content
      FROM dated root JOIN "Integration" channel ON channel.id = root."integrationId"
      WHERE channel."organizationId" = ${orgId}
        AND (channel."deletedAt" IS NULL OR channel."browserBindingId" IS NOT NULL)
        ${
          query.startDate
            ? Prisma.sql`AND root."publishDate" >= ${dayjs
                .utc(query.startDate)
                .toDate()}`
            : Prisma.empty
        }
        ${
          query.endDate
            ? Prisma.sql`AND root."publishDate" <= ${dayjs
                .utc(query.endDate)
                .toDate()}`
            : Prisma.empty
        }
        ${
          query.customer
            ? Prisma.sql`AND channel."customerId" = ${query.customer}`
            : Prisma.empty
        }
        ${
          query.integrations
            ? Prisma.sql`AND channel.id = ANY(${query.integrations}::text[])`
            : Prisma.empty
        }
      ORDER BY root."publishDate" DESC, root."group", root."integrationId", root.id
      OFFSET ${skip} LIMIT ${batch}
    `;

    const keys: { group: string; integrationId: string }[] = [];
    const seen = new Set<string>();
    let lastKey = '';
    let cursor = query.cursor || 0;
    let hasMore = true;
    let done = false;
    const batchRows = await rows(cursor);
    for (const row of batchRows) {
      const key = `${row.group}:${row.integrationId}`;
      if (keys.length === limit && key !== lastKey) {
        done = true;
        break;
      }
      cursor++;
      if (!seen.has(key) && isMatch(row)) {
        seen.add(key);
        lastKey = key;
        keys.push({ group: row.group, integrationId: row.integrationId! });
      }
    }
    if (!done && batchRows.length < batch) {
      hasMore = false;
    } else if (!done) {
      const last = batchRows[batchRows.length - 1];
      if (seen.has(`${last.group}:${last.integrationId}`)) {
        // The next cursor must skip the rest of a thread already returned.
        // Count just its remaining candidate rows without loading their bodies.
        const [tail] = await this._post.model.$queryRaw<{ count: number }[]>`
          SELECT count(*)::int AS count FROM "Post" part
          WHERE part."organizationId" = ${orgId} AND part."group" = ${last.group}
            AND part."integrationId" = ${last.integrationId} AND part."deletedAt" IS NULL
            AND part.id > ${last.id} ${contentFilter}
        `;
        cursor += tail.count;
      }
    }

    const roots = keys.length
      ? await this._post.model.post.findMany({
          where: {
            organizationId: orgId,
            deletedAt: null,
            parentPostId: null,
            publishDate: {
              gte: query.startDate
                ? dayjs.utc(query.startDate).toDate()
                : undefined,
              lte: query.endDate
                ? dayjs.utc(query.endDate).toDate()
                : undefined,
            },
            OR: keys,
          },
          select: {
            id: true,
            content: true,
            publishDate: true,
            releaseURL: true,
            releaseId: true,
            state: true,
            intervalInDays: true,
            group: true,
            integrationId: true,
            creationMethod: true,
            browserWorkflowId: true,
            tags: {
              where: {
                tag: {
                  deletedAt: null,
                },
              },
              select: {
                tag: true,
              },
            },
            integration: {
              select: {
                id: true,
                providerIdentifier: true,
                name: true,
                picture: true,
              },
            },
          },
        })
      : [];

    const posts = keys
      .map((k) =>
        roots.find(
          (p) => p.group === k.group && p.integrationId === k.integrationId
        )
      )
      .filter((p) => p);

    return { posts: await this.withBrowserStatus(posts), hasMore, cursor };
  }

  // Content changes and the worker's upload grant take the same post row lock.
  // Lock all editor rows before writing, including the old group on a channel switch.
  private async lockEditable(
    tx: Prisma.TransactionClient,
    org: string,
    ids: string[],
    groups: string[] = []
  ) {
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${org} FOR KEY SHARE`;
    const rows = await tx.$queryRaw<
      { id: string; group: string; name: string; browserLocked: boolean }[]
    >`
      SELECT p.id, p."group", p."browserLocked", i.name FROM "Post" p
      JOIN "Integration" i ON i.id = p."integrationId" WHERE p."organizationId" = ${org}
      AND (p."group" IN (${
        groups.length ? Prisma.join(groups) : Prisma.sql`NULL`
      })
           OR p.id IN (${ids.length ? Prisma.join(ids) : Prisma.sql`NULL`}))
      AND p."deletedAt" IS NULL ORDER BY p.id FOR UPDATE OF p`;
    const locked = rows.find((row) => row.browserLocked);
    if (locked)
      throw new ConflictException(locked.name + ': Publishing has started');
    return rows;
  }

  async updateUnpublishedPost(
    orgId: string,
    post: Post,
    settings: Record<string, unknown>,
    image?: unknown[]
  ) {
    return this._post.model.$transaction(async (tx) => {
      await this.lockEditable(
        tx,
        orgId,
        [post.id],
        image === undefined ? [post.group] : []
      );
      if (post.state === 'QUEUE' && !post.browserWorkflowId) {
        const [clock] = await tx.$queryRaw<
          { now: Date }[]
        >`SELECT clock_timestamp() AS now`;
        if (post.publishDate <= clock.now) return false;
      }
      // The public attachment/settings editor receives only editable fields.
      // Preserve the locked schedule generation, never a client-supplied one.
      const prior = supportsInvitations(settings.__type)
        ? await tx.post.findUnique({
            where: { id: post.id, organizationId: orgId },
          })
        : undefined;
      // Validation used this version of the content, settings and channel. A
      // concurrent edit, authorization or revocation must win before this write.
      const updated = await tx.post.updateMany({
        where: {
          id: post.id,
          organizationId: orgId,
          deletedAt: null,
          state: post.state,
          updatedAt: post.updatedAt,
          integrationId: post.integrationId,
          integration: postableChannel,
          browserWorkflowId: post.browserWorkflowId,
        },
        data: {
          settings: settingsForSave(settings, prior),
          ...(image !== undefined && {
            image: JSON.stringify(image),
            ...(post.state === 'DRAFT' &&
              post.browserDraftEditor && {
                browserDraftEditor: JSON.stringify({
                  ...JSON.parse(post.browserDraftEditor),
                  overridesShared: true,
                }),
              }),
          }),
        },
      });
      if (updated.count && image === undefined) {
        // The publisher reads routing settings from each reply (Slack/Discord).
        await tx.post.updateMany({
          where: {
            organizationId: orgId,
            integrationId: post.integrationId,
            group: post.group,
            parentPostId: { not: null },
            deletedAt: null,
            state: { in: ['DRAFT', 'QUEUE'] },
          },
          data: { settings: settingsForSave(settings) },
        });
      }
      return updated.count > 0;
    });
  }

  async deletePost(orgId: string, group: string) {
    return this._post.model.$transaction(async (tx) => {
      await this.lockEditable(tx, orgId, [], [group]);
      await tx.post.updateMany({
        where: {
          organizationId: orgId,
          group,
        },
        data: {
          deletedAt: new Date(),
        },
      });

      return tx.post.findFirst({
        where: {
          organizationId: orgId,
          group,
          parentPostId: null,
        },
        select: {
          id: true,
        },
      });
    });
  }

  async getPostsByGroup(orgId: string, group: string) {
    const posts = await this._post.model.post.findMany({
      where: {
        group,
        ...(orgId ? { organizationId: orgId } : {}),
        deletedAt: null,
      },
      include: {
        integration: true,
        tags: {
          where: {
            tag: {
              deletedAt: null,
            },
          },
          select: {
            tag: true,
          },
        },
      },
    });

    return Promise.all(posts.map((p) => this.decryptIntegration(p)));
  }

  // the posts of the other channels in the batch, without the given group
  getPostsByBatch(orgId: string, batchId: string, exceptGroup: string) {
    return this._post.model.post.findMany({
      where: {
        organizationId: orgId,
        batchId,
        group: {
          not: exceptGroup,
        },
        deletedAt: null,
        integration: {
          deletedAt: null,
        },
      },
      orderBy: {
        createdAt: 'asc',
      },
    });
  }

  async getPost(
    id: string,
    includeIntegration = false,
    orgId?: string,
    isFirst?: boolean,
    publishing = false
  ) {
    const read = (db: Pick<Prisma.TransactionClient, 'post'>) =>
      db.post.findUnique({
        where: {
          id,
          ...(orgId ? { organizationId: orgId } : {}),
          deletedAt: null,
        },
        include: {
          ...(includeIntegration
            ? {
                integration: true,
                tags: {
                  where: {
                    tag: {
                      deletedAt: null,
                    },
                  },
                  select: {
                    tag: true,
                  },
                },
              }
            : {}),
          childrenPost: true,
        },
      });

    // An edit admitted before the deadline may still be committing when the
    // workflow wakes. Wait for that writer before reading the publish snapshot.
    const post = publishing
      ? await this._post.model.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Post" WHERE id = ${id} AND "organizationId" = ${orgId} FOR SHARE`;
          return read(tx);
        })
      : await read(this._post.model);

    return this.decryptIntegration(post);
  }

  // Serialize receipt and error writes with local edits and rescheduling.
  private async publishingRoot(
    tx: Prisma.TransactionClient,
    id: string,
    expected: PublicationAttempt
  ) {
    const { organizationId, integrationId } = expected;
    await tx.$queryRaw`SELECT id FROM "Post" WHERE id = ${id} AND "organizationId" = ${organizationId} FOR UPDATE`;
    const current = await tx.post.findUnique({
      where: {
        id,
        organizationId,
        integrationId,
        parentPostId: null,
        deletedAt: null,
      },
      include: expected.retrying
        ? { integration: { select: { providerIdentifier: true } } }
        : undefined,
    });
    return current && currentSubmission(current, expected) ? current : null;
  }

  async updatePost(
    id: string,
    postId: string,
    releaseURL: string,
    submitted?: SubmittedPost
  ) {
    const data = {
      state: 'PUBLISHED' as const,
      releaseURL,
      releaseId: postId,
      publishedAt: new Date(submitted?.facebookPublishedAt ?? Date.now()),
    };
    if (!submitted)
      return this._post.model.post.update({ where: { id }, data });

    return this._post.model.$transaction(async (tx) => {
      const current = await this.publishingRoot(tx, id, submitted);
      if (!current) return false;
      // Retried activities must not advance the original publication time.
      // Repeating posts share a schedule but replace the previous release.
      if (current.releaseId === postId && current.publishedAt) return current;
      if (
        current.releaseId !== submitted.releaseId ||
        !samePublicationTime(current, submitted)
      )
        return false;
      return tx.post.update({
        where: { id },
        data: {
          ...data,
          ...publicationReceipt(current.settings, {
            ...submitted,
            ...data,
          }),
        },
      });
    });
  }

  async channelHasOtherNote(id: string) {
    const post = await this._post.model.post.findUnique({
      where: {
        id,
      },
      select: {
        integrationId: true,
      },
    });

    if (!post?.integrationId) {
      return false;
    }

    return !!(await this._post.model.post.findFirst({
      where: {
        integrationId: post.integrationId,
        id: {
          not: id,
        },
        note: {
          not: null,
        },
        deletedAt: null,
      },
      select: {
        id: true,
      },
    }));
  }

  setNote(id: string, note: string) {
    return this._post.model.post.update({
      where: {
        id,
      },
      data: {
        note,
      },
      select: {
        id: true,
      },
    });
  }

  updateReleaseId(
    id: string,
    orgId: string,
    releaseId: string,
    releaseURL?: string
  ) {
    return this._post.model.post.update({
      where: {
        id,
        organizationId: orgId,
        releaseId: 'missing',
      },
      data: {
        releaseId: String(releaseId),
        ...(releaseURL ? { releaseURL } : {}),
      },
    });
  }

  updateResolvedRelease(
    id: string,
    orgId: string,
    releaseId: string,
    releaseURL: string,
    expected?: Pick<Post, 'releaseId' | 'releaseURL'>
  ) {
    return this._post.model.post.updateMany({
      where: {
        id,
        organizationId: orgId,
        ...expected,
      },
      data: {
        releaseId,
        releaseURL,
      },
    });
  }

  changeScheduledState(
    id: string,
    org: string,
    state: 'QUEUE' | 'DRAFT',
    browser: boolean
  ) {
    return this._post.model.$transaction(async (tx) => {
      await this.lockEditable(tx, org, [id]);
      const post = await tx.post.findUniqueOrThrow({
        where: { id, organizationId: org, deletedAt: null },
        include: { integration: { select: { providerIdentifier: true } } },
      });
      if (browser && state === 'QUEUE' && post.state === 'PUBLISHED')
        throw new ConflictException('This post has already been published');
      return tx.post.update({
        where: { id },
        data: {
          state,
          ...(state === 'QUEUE' && { note: null }),
          ...(supportsInvitations(post.integration?.providerIdentifier) && {
            settings: rescheduledSettings(
              post,
              post.integration.providerIdentifier
            ),
            ...(state === 'QUEUE' && {
              releaseId: null,
              releaseURL: null,
              publishedAt: null,
            }),
          }),
          ...(browser
            ? {
                browserWorkflowId:
                  state === 'DRAFT' ? null : 'post_' + uuidv4(),
                browserDueAt: state === 'DRAFT' ? null : post.publishDate,
                browserClaimDeadlineAt:
                  state === 'DRAFT'
                    ? null
                    : browserClaimDeadline(post.publishDate),
                browserImmediate: false,
              }
            : {}),
        },
      });
    });
  }

  async changeState(
    id: string,
    state: State,
    err?: any,
    body?: any,
    expected?: PublicationAttempt
  ) {
    // A token failure or timeout has no PublishedWithError payload. The
    // workflow can still have a confirmed public video from an earlier step.
    const partialRelease = expected?.partialRelease;
    const facebookVideo = expected?.facebookVideo;
    const release =
      partialRelease ??
      (facebookVideo && {
        releaseId: facebookVideo.releaseId,
        releaseURL: facebookVideo.releaseURL,
      });
    const write = (
      db: Pick<Prisma.TransactionClient, 'post'>,
      receipt?: Pick<Prisma.PostUpdateInput, 'publishedAt' | 'settings'>
    ) =>
      db.post.update({
        where: { id },
        data: {
          state,
          ...release,
          ...receipt,
          ...(err
            ? { error: typeof err === 'string' ? err : JSON.stringify(err) }
            : {}),
        },
        include: {
          integration: {
            select: {
              providerIdentifier: true,
            },
          },
        },
      });

    const update = expected
      ? await this._post.model.$transaction(async (tx) => {
          const current = await this.publishingRoot(tx, id, expected);
          if (!current) return false;
          // Older finalize workers save the ID and URL before raising BadBody.
          // Only settle the same queued video, never a newer publication.
          const legacyVideo =
            !partialRelease &&
            facebookVideo &&
            !expected.releaseId &&
            current.state === 'QUEUE' &&
            !current.publishedAt &&
            current.releaseId === facebookVideo.releaseId &&
            current.releaseURL === facebookVideo.releaseURL;
          if (
            (!legacyVideo && current.releaseId !== expected.releaseId) ||
            ((partialRelease || facebookVideo) &&
              !samePublicationTime(current, expected))
          )
            return false;
          // Check for replacement and log each failed attempt, but leave
          // the submission eligible for its retry until a terminal failure.
          if (expected.retrying) return current;
          if (!facebookVideo || release?.releaseId !== facebookVideo.releaseId)
            return write(tx);
          return write(
            tx,
            publicationReceipt(
              current.settings,
              {
                ...facebookVideo,
                integrationId: current.integrationId,
                publishedAt: new Date(
                  expected.facebookPublishedAt ?? Date.now()
                ),
              },
              facebookVideo
            )
          );
        })
      : await write(this._post.model);
    if (!update) return false;
    if (state === 'ERROR' && err && body) {
      try {
        await this._errors.model.errors.create({
          data: {
            message: typeof err === 'string' ? err : JSON.stringify(err),
            organizationId: update.organizationId,
            platform: update.integration.providerIdentifier,
            postId: update.id,
            body: typeof body === 'string' ? body : JSON.stringify(body),
          },
        });
      } catch (err) {}
    }

    return update;
  }

  getErrorsByPostIds(postIds: string[]) {
    return this._errors.model.errors.findMany({
      where: {
        postId: { in: postIds },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  private movePublishedOccurrence(
    tx: Prisma.TransactionClient,
    postId: string,
    workflowId: string,
    calendarDate: Date
  ) {
    return tx.browserPostOccurrence.updateMany({
      where: {
        postId,
        workflowId,
        status: 'published',
        settledAt: { not: null },
      },
      data: { calendarDate },
    });
  }

  private async preservePublishedDate(
    tx: Prisma.TransactionClient,
    post: Post | null,
    edit?: Date
  ) {
    if (post?.state !== 'PUBLISHED' || !post.browserWorkflowId) return;
    // Older one-off posts recorded a display edit only on the Post row. Save
    // that date on the receipt before a republish replaces the current row.
    const legacy =
      !post.intervalInDays &&
      post.browserDueAt &&
      +post.publishDate !== +post.browserDueAt;
    if (edit || legacy)
      await this.movePublishedOccurrence(
        tx,
        post.id,
        post.browserWorkflowId,
        edit ?? post.publishDate
      );
  }

  async changeDate(
    orgId: string,
    id: string,
    date: string,
    isDraft: boolean,
    action: 'schedule' | 'update' = 'schedule',
    republish = false,
    assertScheduleAllowed?: () => Promise<void>,
    workflowId?: string
  ) {
    return this._post.model.$transaction(async (tx) => {
      await this.lockEditable(tx, orgId, [id]);
      const current = await tx.post.findUnique({
        where: { id, organizationId: orgId, deletedAt: null },
        include: { integration: { select: { providerIdentifier: true } } },
      });
      if (!current) throw new NotFoundException('Post not found');
      const nextDate = dayjs(date).toDate();
      const browser = isBrowserChannel(current.integration.providerIdentifier);
      if (
        browser &&
        action === 'update' &&
        workflowId &&
        workflowId !== current.browserWorkflowId
      ) {
        const moved = await this.movePublishedOccurrence(
          tx,
          id,
          workflowId,
          nextDate
        );
        if (!moved.count)
          throw new ConflictException(
            'The selected publication is no longer editable'
          );
        return { post: current, startWorkflow: false };
      }
      if (
        current.state === 'QUEUE' &&
        action === 'update' &&
        nextDate.getTime() < Date.now()
      ) {
        throw new BadRequestException(
          'A scheduled post cannot be moved to a date that already passed'
        );
      }
      if (browser) {
        isDraft = current.state === 'DRAFT';
        if (!isDraft && (action === 'schedule' || current.state === 'QUEUE'))
          await assertScheduleAllowed?.();
      }
      if (browser)
        await this.preservePublishedDate(
          tx,
          current,
          action === 'update' ? nextDate : undefined
        );
      const post = await tx.post.update({
        where: {
          organizationId: orgId,
          id,
        },
        data: {
          publishDate: nextDate,
          ...(browser &&
          !isDraft &&
          (action === 'schedule' || current.state === 'QUEUE')
            ? {
                browserWorkflowId: 'post_' + uuidv4(),
                browserDueAt: nextDate,
                browserClaimDeadlineAt: browserClaimDeadline(nextDate),
                browserImmediate: false,
              }
            : {}),
          // schedule: set state to QUEUE (or DRAFT if it was a draft)
          // update: don't change the state
          ...(action === 'schedule'
            ? {
                state: isDraft ? 'DRAFT' : 'QUEUE',
                settings: rescheduledSettings(
                  current,
                  current.integration.providerIdentifier
                ),
                releaseId: null,
                releaseURL: null,
                publishedAt: null,
                note: null,
              }
            : {}),
        },
      });
      // The locked original date determines whether an ordinary run may already
      // be submitting. A due edit must leave that run free to commit its receipt.
      return {
        post,
        startWorkflow:
          action === 'schedule' ||
          (current.state === 'QUEUE' &&
            (browser || current.publishDate.getTime() > Date.now())),
      };
    });
  }

  countPostsFromDay(orgId: string, date: Date) {
    return this._post.model.post.count({
      where: {
        organizationId: orgId,
        publishDate: {
          gte: date,
        },
        OR: [
          {
            deletedAt: null,
            state: {
              in: ['QUEUE'],
            },
          },
          {
            state: 'PUBLISHED',
          },
        ],
      },
    });
  }

  countPostsOfOtherOrganizations(orgId: string, ids: string[]) {
    return this._post.model.post.count({
      where: {
        organizationId: {
          not: orgId,
        },
        id: {
          in: ids,
        },
      },
    });
  }

  async createOrUpdatePosts(
    orgId: string,
    submission: CreatePostDto,
    creationMethod: CreationMethod,
    keepGroup: boolean
  ) {
    const batchId = uuidv4();
    const { posts: bodies } = submission;
    return this._post.model.$transaction(async (tx) => {
      const groups = bodies.map((body) => body.group).filter(Boolean);
      const ids = bodies.flatMap((body) =>
        body.value.map((v) => v.id).filter(Boolean)
      );
      const rows = await this.lockEditable(tx, orgId, ids, groups);
      if (bodies.some((body) => isBrowserChannel(body.settings.__type))) {
        const channels = await tx.integration.findMany({
          where: {
            organizationId: orgId,
            id: { in: bodies.map((body) => body.integration.id) },
            ...postableChannel,
          },
          select: { id: true, browserBindingId: true },
        });
        const claimed = new Set<string>();
        for (const body of bodies) {
          const channel = channels.find((c) => c.id === body.integration.id);
          if (
            !channel ||
            (body.integration.bindingId !== undefined &&
              channel.browserBindingId !== body.integration.bindingId)
          ) {
            throw new BadRequestException(
              body.integration.id + ': Channel is no longer available'
            );
          }
          const ids = new Set(body.value.map((value) => value.id));
          for (const row of rows.filter(
            (row) => row.group === body.group || ids.has(row.id)
          )) {
            if (claimed.has(row.id)) {
              throw new BadRequestException(
                row.name +
                  ': A saved post belongs to one account per submission'
              );
            }
            claimed.add(row.id);
          }
        }
      }
      const results: Post[][] = [];
      for (const channel of bodies) {
        results.push(
          await this.saveChannelPosts(
            tx,
            orgId,
            submission,
            channel,
            creationMethod,
            keepGroup,
            batchId
          )
        );
      }
      return results;
    });
  }

  private async saveChannelPosts(
    tx: Prisma.TransactionClient,
    orgId: string,
    submission: CreatePostDto,
    body: PostBody,
    creationMethod: CreationMethod,
    keepGroup: boolean,
    batchId: string
  ) {
    const { type: state, tags, inter } = submission;
    const posts: Post[] = [];
    const uuid = uuidv4();
    const group = keepGroup && body.group ? body.group : uuid;

    // an edited post stays in the batch it was created in, even when it is
    // saved on its own or with a group that was rotated since
    const ids = body.value.map((value) => value.id).filter(Boolean);
    const isBrowser = isBrowserChannel(body.settings?.__type);
    const date =
      state !== 'now'
        ? body.date || submission.date
        : isBrowser
        ? submission.date
        : dayjs(submission.date).format('YYYY-MM-DDTHH:mm:00');
    const saveDate = dayjs(date).toDate();
    const prior = ids[0]
      ? await tx.post.findUnique({
          where: { id: ids[0], organizationId: orgId },
          include: { integration: { select: { providerIdentifier: true } } },
        })
      : null;
    if (isBrowser)
      await this.preservePublishedDate(
        tx,
        prior,
        state === 'update' ? saveDate : undefined
      );
    const meta = supportsInvitations(body.settings?.__type);
    if (
      state === 'update' &&
      prior &&
      prior.integrationId !== body.integration.id &&
      (meta || supportsInvitations(prior.integration?.providerIdentifier)) &&
      (prior.releaseId ||
        (prior.state === 'QUEUE' && prior.publishDate.getTime() <= Date.now()))
    )
      throw new BadRequestException();
    const sameDueAndChannel =
      prior?.publishDate.getTime() === saveDate.getTime() &&
      prior.integrationId === body.integration.id;
    // Re-saving the scheduled editor with revised copy/media keeps its cache,
    // claim deadline and pending workflow. A new schedule gets its own identity.
    const scheduleChanged =
      state === 'update'
        ? prior?.state === 'QUEUE' && !sameDueAndChannel
        : !(
            state === 'schedule' &&
            prior?.state === 'QUEUE' &&
            prior.browserWorkflowId &&
            !prior.browserImmediate &&
            sameDueAndChannel
          );
    const browserSchedule =
      !isBrowser || state === 'draft'
        ? {
            browserWorkflowId: null,
            browserDueAt: null,
            browserClaimDeadlineAt: null,
            browserImmediate: false,
          }
        : scheduleChanged
        ? {
            browserWorkflowId: 'post_' + uuidv4(),
            browserDueAt: saveDate,
            browserClaimDeadlineAt: browserClaimDeadline(saveDate),
            browserImmediate: state === 'now',
          }
        : {};
    const existingBatchId =
      body.group || ids.length
        ? (
            await tx.post.findFirst({
              where: {
                organizationId: orgId,
                deletedAt: null,
                batchId: {
                  not: null,
                },
                OR: [
                  ...(body.group ? [{ group: body.group }] : []),
                  ...(ids.length ? [{ id: { in: ids } }] : []),
                ],
              },
              select: {
                batchId: true,
              },
            })
          )?.batchId
        : undefined;

    for (const value of body.value) {
      // only the first post of the thread is commented on, it carries the
      // automation. Left as it is when the caller doesn't send one.
      const automation =
        !posts.length && body.automationId !== undefined
          ? { automationId: body.automationId || null }
          : {};
      const updateData = (type: 'create' | 'update') => ({
        publishDate: saveDate,
        ...(!posts.length ? browserSchedule : {}),
        browserDraftEditor:
          (state === 'draft' ||
            (state === 'update' && prior?.state === 'DRAFT')) &&
          !posts.length &&
          body.draftEditor
            ? JSON.stringify(body.draftEditor)
            : null,
        integration: {
          connect: {
            ...postableChannel,
            id: body.integration.id,
            organizationId: orgId,
          },
        },
        ...(posts?.[posts.length - 1]?.id
          ? {
              parentPost: {
                connect: {
                  id: posts[posts.length - 1]?.id,
                },
              },
            }
          : type === 'update'
          ? {
              parentPost: {
                disconnect: true,
              },
            }
          : {}),
        content: value.content,
        delay: value.delay || 0,
        group,
        batchId: existingBatchId || batchId,
        intervalInDays: inter ? +inter : null,
        approvedSubmitForOrder: APPROVED_SUBMIT_FOR_ORDER.NO,
        ...(type === 'create' ? { creationMethod } : {}),
        ...(state === 'update'
          ? {}
          : {
              state:
                state === 'draft' ? ('DRAFT' as const) : ('QUEUE' as const),
              ...(type === 'update' && (state === 'schedule' || state === 'now')
                ? {
                    releaseId: null,
                    releaseURL: null,
                    publishedAt: null,
                    note: null,
                  }
                : {}),
            }),
        image: JSON.stringify(value.image),
        settings: settingsForSave(
          body.settings,
          type === 'update' && meta && !posts.length && value.id === prior?.id
            ? prior
            : undefined,
          type === 'update' && meta && !posts.length && state !== 'update'
        ),
        ...automation,
        organization: {
          connect: {
            id: orgId,
          },
        },
      });

      posts.push(
        await tx.post.upsert({
          where: {
            id: value.id || uuidv4(),
            organizationId: orgId,
          },
          create: { ...updateData('create') },
          update: {
            ...updateData('update'),
            lastMessage: {
              disconnect: true,
            },
            submittedForOrder: {
              disconnect: true,
            },
          },
        })
      );

      if (posts.length === 1) {
        await tx.tagsPosts.deleteMany({
          where: {
            post: {
              id: posts[0].id,
            },
          },
        });

        if (tags.length) {
          const tagsList = await tx.tags.findMany({
            where: {
              orgId: orgId,
              deletedAt: null,
              name: {
                in: tags.map((tag) => tag.label).filter((f) => f),
              },
            },
          });

          if (tagsList.length) {
            await tx.post.update({
              where: {
                id: posts[posts.length - 1].id,
              },
              data: {
                tags: {
                  createMany: {
                    data: tagsList.map((tag) => ({
                      tagId: tag.id,
                    })),
                  },
                },
              },
            });
          }
        }
      }
    }

    if (body.group && !keepGroup) {
      await tx.post.updateMany({
        where: {
          organizationId: orgId,
          group: body.group,
          deletedAt: null,
        },
        data: {
          parentPostId: null,
          deletedAt: new Date(),
        },
      });
    }

    // keepGroup: the updated rows still carry the old group, so sweep only the
    // rows dropped from it (removed comments) by id instead of by group.
    if (body.group && keepGroup) {
      await tx.post.updateMany({
        where: {
          organizationId: orgId,
          group: body.group,
          deletedAt: null,
          id: {
            notIn: posts.map((p) => p.id),
          },
        },
        data: {
          parentPostId: null,
          deletedAt: new Date(),
        },
      });
    }

    return posts.map((post) => editablePost(post));
  }

  async submit(id: string, order: string, buyerOrganizationId: string) {
    return this._post.model.post.update({
      where: {
        id,
      },
      data: {
        submittedForOrderId: order,
        approvedSubmitForOrder: 'WAITING_CONFIRMATION',
        submittedForOrganizationId: buyerOrganizationId,
      },
      select: {
        id: true,
        description: true,
        submittedForOrder: {
          select: {
            messageGroupId: true,
          },
        },
      },
    });
  }

  updateMessage(id: string, messageId: string) {
    return this._post.model.post.update({
      where: {
        id,
      },
      data: {
        lastMessageId: messageId,
      },
    });
  }

  async getPostById(id: string, org?: string) {
    const post = await this._post.model.post.findUnique({
      where: {
        id,
        ...(org ? { organizationId: org } : {}),
      },
      include: {
        integration: true,
        submittedForOrder: {
          include: {
            posts: {
              where: {
                state: 'PUBLISHED',
              },
            },
            ordersItems: true,
            seller: {
              select: {
                id: true,
                account: true,
              },
            },
          },
        },
      },
    });

    return this.decryptIntegration(post);
  }

  private get postTimelineSelect() {
    return {
      id: true,
      state: true,
      publishDate: true,
      createdAt: true,
      updatedAt: true,
      deletedAt: true,
      releaseId: true,
      releaseURL: true,
      error: true,
      creationMethod: true,
      group: true,
      parentPostId: true,
    } as const;
  }

  getPostTimeline(id: string, org: string) {
    return this._post.model.post.findFirst({
      where: {
        id,
        organizationId: org,
      },
      select: {
        ...this.postTimelineSelect,
        integration: {
          select: {
            id: true,
            name: true,
            providerIdentifier: true,
            disabled: true,
            refreshNeeded: true,
            deletedAt: true,
          },
        },
        childrenPost: {
          select: this.postTimelineSelect,
          orderBy: { publishDate: 'asc' as const },
        },
        errors: {
          select: {
            id: true,
            platform: true,
            message: true,
            body: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' as const },
        },
      },
    });
  }

  findAllExistingCategories() {
    return this._popularPosts.model.popularPosts.findMany({
      select: {
        category: true,
      },
      distinct: ['category'],
    });
  }

  findAllExistingTopicsOfCategory(category: string) {
    return this._popularPosts.model.popularPosts.findMany({
      where: {
        category,
      },
      select: {
        topic: true,
      },
      distinct: ['topic'],
    });
  }

  findPopularPosts(category: string, topic?: string) {
    return this._popularPosts.model.popularPosts.findMany({
      where: {
        category,
        ...(topic ? { topic } : {}),
      },
      select: {
        content: true,
        hook: true,
      },
    });
  }

  createPopularPosts(post: {
    category: string;
    topic: string;
    content: string;
    hook: string;
  }) {
    return this._popularPosts.model.popularPosts.create({
      data: {
        category: 'category',
        topic: 'topic',
        content: 'content',
        hook: 'hook',
      },
    });
  }

  async getPostsCountsByDates(
    orgId: string,
    times: number[],
    date: dayjs.Dayjs
  ) {
    const dates = await this._post.model.post.findMany({
      where: {
        deletedAt: null,
        organizationId: orgId,
        publishDate: {
          in: times.map((time) => {
            return date.clone().add(time, 'minutes').toDate();
          }),
        },
      },
    });

    return times.filter(
      (time) =>
        date.clone().add(time, 'minutes').isAfter(dayjs.utc()) &&
        !dates.find((dateFind) => {
          return (
            dayjs
              .utc(dateFind.publishDate)
              .diff(date.clone().startOf('day'), 'minutes') == time
          );
        })
    );
  }

  getCommentsForPosts(postIds: string[]) {
    return this._comments.model.comments.findMany({
      where: {
        postId: {
          in: postIds,
        },
        deletedAt: null,
      },
      include: {
        user: {
          select: {
            name: true,
            lastName: true,
          },
        },
      },
      orderBy: {
        createdAt: 'asc',
      },
    });
  }

  getCommentById(id: string) {
    return this._comments.model.comments.findFirst({
      where: {
        id,
        deletedAt: null,
      },
      include: {
        post: {
          select: {
            id: true,
            organizationId: true,
          },
        },
      },
    });
  }

  setCommentResolved(id: string, resolvedAt: Date | null) {
    return this._comments.model.comments.update({
      where: {
        id,
      },
      data: {
        resolvedAt,
      },
    });
  }

  getAnchoredCommentsForPost(postId: string) {
    return this._comments.model.comments.findMany({
      where: {
        postId,
        deletedAt: null,
        anchorStart: {
          not: null,
        },
      },
    });
  }

  detachAnchorsForPost(postId: string, ids: string[]) {
    return this._comments.model.comments.updateMany({
      where: {
        postId,
        id: {
          in: ids,
        },
      },
      data: {
        anchorStart: null,
        anchorEnd: null,
      },
    });
  }

  async getTags(orgId: string) {
    return this._tags.model.tags.findMany({
      where: {
        orgId,
        deletedAt: null,
      },
    });
  }

  createTag(orgId: string, body: CreateTagDto) {
    return this._tags.model.tags.create({
      data: {
        orgId,
        name: body.name,
        color: body.color,
      },
    });
  }

  editTag(id: string, orgId: string, body: CreateTagDto) {
    return this._tags.model.tags.update({
      where: {
        id,
        orgId,
      },
      data: {
        name: body.name,
        color: body.color,
      },
    });
  }

  async deleteTag(id: string, orgId: string) {
    const tag = await this._tags.model.tags.update({
      where: {
        id,
        orgId,
      },
      data: {
        deletedAt: new Date(),
      },
    });

    await this._tagsPosts.model.tagsPosts.deleteMany({
      where: {
        tagId: tag.id,
      },
    });

    return tag;
  }

  createComment(
    orgId: string,
    userId: string | null,
    postId: string,
    content: string,
    extra: {
      displayName?: string;
      parentId?: string;
      anchorStart?: number;
      anchorEnd?: number;
      anchorQuote?: string;
    } = {}
  ) {
    return this._comments.model.comments.create({
      data: {
        organizationId: orgId,
        userId,
        postId,
        content,
        displayName: extra.displayName ?? null,
        parentId: extra.parentId ?? null,
        anchorStart: extra.anchorStart ?? null,
        anchorEnd: extra.anchorEnd ?? null,
        anchorQuote: extra.anchorQuote ?? null,
      },
    });
  }

  async getPostByForWebhookId(postId: string, integrationId: string) {
    const select = {
      id: true,
      content: true,
      publishDate: true,
      releaseURL: true,
      state: true,
      note: true,
      integration: {
        select: {
          id: true,
          name: true,
          providerIdentifier: true,
          picture: true,
          type: true,
        },
      },
    };

    const posts = await this._post.model.post.findMany({
      where: {
        id: postId,
        deletedAt: null,
        parentPostId: null,
      },
      select,
    });

    if (posts.length) {
      return posts;
    }

    // The running workflows pass the platform's post id, which updatePost
    // already stored on the row as releaseId before the webhook is sent.
    return this._post.model.post.findMany({
      where: {
        releaseId: postId,
        integrationId,
        deletedAt: null,
        parentPostId: null,
      },
      orderBy: {
        updatedAt: 'desc' as const,
      },
      take: 1,
      select,
    });
  }

  // The channel's latest published posts that are linked to their post on
  // the platform, newest first
  async getPublishedPostsByIntegration(
    orgId: string,
    integrationId: string,
    since: Date,
    take: number
  ) {
    return this._post.model.post.findMany({
      where: {
        organizationId: orgId,
        integrationId,
        state: 'PUBLISHED',
        publishDate: {
          gte: since,
        },
        deletedAt: null,
        parentPostId: null,
        releaseId: {
          not: null,
        },
        NOT: {
          releaseId: 'missing',
        },
      },
      orderBy: {
        publishDate: 'desc',
      },
      take,
      select: {
        id: true,
        content: true,
        image: true,
        publishDate: true,
        releaseURL: true,
      },
    });
  }

  async getPostsSince(orgId: string, since: string) {
    return this._post.model.post.findMany({
      where: {
        organizationId: orgId,
        publishDate: {
          gte: new Date(since),
        },
        deletedAt: null,
        parentPostId: null,
      },
      select: {
        id: true,
        content: true,
        publishDate: true,
        releaseURL: true,
        state: true,
        integration: {
          select: {
            id: true,
            name: true,
            providerIdentifier: true,
            picture: true,
            type: true,
          },
        },
      },
    });
  }

  sentInvitationPosts(
    organizationId: string,
    integrationId: string,
    take: number,
    {
      after,
      postId,
      keywords,
      startDate,
      endDate,
    }: {
      after?: Pick<Post, 'publishedAt' | 'id'>;
      postId?: string;
      keywords?: string;
      startDate?: Date;
      endDate?: Date;
    }
  ) {
    let caption = Prisma.empty;
    if (keywords) {
      // A word may span tags. Keep probable matches, encoded references and
      // either title fallback; the rendered caption decides the exact match.
      // Use only uncased letters/digits and ASCII that cannot also come
      // from lowercasing a non-ASCII character (İ and K become i + dot and k).
      const letters = Array.from(keywords).filter(
        (c) =>
          /[a-hjl-z]/.test(c) ||
          (/[\p{L}\p{N}]/u.test(c) && !/\p{Cased}/u.test(c))
      );
      const pattern = '%' + letters.slice(0, 32).join('%') + '%';
      const hasTitle = String.raw`"title"\s*:`;
      const escapedUnicode = String.raw`\\u`;
      caption = Prisma.sql`AND (
            content ILIKE ${pattern}
            OR content ~ '&(?!amp;|nbsp;|quot;|lt;|gt;)[#a-zA-Z]'
            OR title ILIKE ${pattern}
            OR (settings ~ ${hasTitle} AND (settings ILIKE ${pattern} OR settings ~ ${escapedUnicode}))
          )`;
    }
    // The same scope applies to search, browsing and detail. ERROR is only
    // a candidate: the service also verifies the matching release receipt.
    // Avoid casting legacy settings that may contain invalid JSON.
    const invited = String.raw`"collaborators"\s*:\s*\[(?!\s*\])`;
    return this._post.model.$queryRaw<
      Pick<
        Post,
        | 'id'
        | 'integrationId'
        | 'state'
        | 'content'
        | 'title'
        | 'image'
        | 'settings'
        | 'publishedAt'
        | 'releaseId'
        | 'releaseURL'
      >[]
    >(Prisma.sql`
        SELECT id, "integrationId", state, content, title, image, settings, "publishedAt", "releaseId", "releaseURL"
        FROM "Post"
        WHERE "organizationId" = ${organizationId} AND "integrationId" = ${integrationId}
          AND (state = 'PUBLISHED' OR (state = 'ERROR' AND settings ~ '"__sentInvitation"'))
          AND "deletedAt" IS NULL AND "parentPostId" IS NULL
          AND "publishedAt" IS NOT NULL AND "releaseId" IS NOT NULL
          AND settings ~ ${invited}
          ${caption}
          ${postId ? Prisma.sql`AND "releaseId" = ${postId}` : Prisma.empty}
          ${
            startDate
              ? Prisma.sql`AND "publishedAt" >= ${startDate}`
              : Prisma.empty
          }
          ${
            endDate ? Prisma.sql`AND "publishedAt" <= ${endDate}` : Prisma.empty
          }
          ${
            after
              ? Prisma.sql`AND ("publishedAt", id) < (${after.publishedAt}, ${after.id})`
              : Prisma.empty
          }
        ORDER BY "publishedAt" DESC, id DESC
        LIMIT ${take}
      `);
  }
}
