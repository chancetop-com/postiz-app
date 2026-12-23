import { commentAlertsEnabled } from '@gitroom/helpers/utils/automations.enabled';
import { commentAlerts } from '../social-comments/comment-alerts';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';

@Injectable()
export class NotificationsRepository {
  constructor(
    private _notifications: PrismaRepository<'notifications' | '$queryRaw'>,
    private _user: PrismaRepository<'user'>
  ) {}

  getLastReadNotification(userId: string) {
    return this._user.model.user.findFirst({
      where: {
        id: userId,
      },
      select: {
        lastReadNotifications: true,
      },
    });
  }

  async getMainPageCount(organizationId: string, userId: string) {
    const { lastReadNotifications } = (await this.getLastReadNotification(
      userId
    ))!;

    const alerts = await commentAlerts(
      this._notifications.model,
      organizationId,
      userId
    );
    return {
      ...(commentAlertsEnabled() && { commentAlerts: true }),
      total:
        alerts.filter(({ createdAt }) => createdAt > lastReadNotifications)
          .length +
        (await this._notifications.model.notifications.count({
          where: {
            organizationId,
            createdAt: {
              gt: lastReadNotifications!,
            },
          },
        })),
    };
  }

  async commentChannel(
    organizationId: string,
    userId: string,
    generation: string,
    kind: string
  ) {
    const alerts = await commentAlerts(
      this._notifications.model,
      organizationId,
      userId
    );
    return alerts.find(
      ({ commentAlert }) =>
        commentAlert.generation === generation && commentAlert.kind === kind
    )?.commentAlert.channel;
  }

  async createNotification(
    organizationId: string,
    content: string,
    link?: string
  ) {
    await this._notifications.model.notifications.create({
      data: {
        organizationId,
        content,
        link,
      },
    });
  }

  async getNotificationsSince(organizationId: string, since: string) {
    return this._notifications.model.notifications.findMany({
      where: {
        organizationId,
        createdAt: {
          gte: new Date(since),
        },
      },
    });
  }

  async getNotificationsPaginated(organizationId: string, page: number) {
    const limit = 100;
    const skip = page * limit;

    const where = {
      organizationId,
      deletedAt: null as Date | null,
    };

    const [notifications, total] = await Promise.all([
      this._notifications.model.notifications.findMany({
        where,
        orderBy: {
          createdAt: 'desc',
        },
        skip,
        take: limit,
        select: {
          id: true,
          content: true,
          link: true,
          createdAt: true,
        },
      }),
      this._notifications.model.notifications.count({ where }),
    ]);

    return {
      notifications,
      total,
      page,
      limit,
      hasMore: skip + notifications.length < total,
    };
  }

  async getNotifications(
    organizationId: string,
    userId: string,
    markRead = true
  ) {
    const { lastReadNotifications } = (await this.getLastReadNotification(
      userId
    ))!;

    if (markRead)
      await this._user.model.user.update({
        where: {
          id: userId,
        },
        data: {
          lastReadNotifications: new Date(),
        },
      });

    const alerts = await commentAlerts(
      this._notifications.model,
      organizationId,
      userId
    );
    const notifications =
      await this._notifications.model.notifications.findMany({
        orderBy: {
          createdAt: 'desc',
        },
        take: 10,
        where: {
          organizationId,
        },
        select: {
          createdAt: true,
          content: true,
          link: true,
        },
      });
    return {
      lastReadNotifications,
      notifications: [...notifications, ...alerts].sort(
        (a, b) => +b.createdAt - +a.createdAt
      ),
    };
  }
}
