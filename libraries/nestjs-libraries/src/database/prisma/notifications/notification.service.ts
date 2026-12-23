import { Injectable, NotFoundException } from '@nestjs/common';
import { NotificationsRepository } from '@gitroom/nestjs-libraries/database/prisma/notifications/notifications.repository';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { TemporalService } from 'nestjs-temporal-core';
import { TypedSearchAttributes } from '@temporalio/common';
import { organizationId } from '@gitroom/nestjs-libraries/temporal/temporal.search.attribute';

export type NotificationType = 'success' | 'fail' | 'info';

@Injectable()
export class NotificationService {
  constructor(
    private _notificationRepository: NotificationsRepository,
    private _emailService: EmailService,
    private _organizationRepository: OrganizationRepository,
    private _temporalService: TemporalService
  ) {}

  getMainPageCount(organizationId: string, userId: string) {
    return this._notificationRepository.getMainPageCount(
      organizationId,
      userId
    );
  }

  getNotificationsPaginated(organizationId: string, page: number) {
    return this._notificationRepository.getNotificationsPaginated(
      organizationId,
      page
    );
  }

  getNotifications(organizationId: string, userId: string, markRead = true) {
    return this._notificationRepository.getNotifications(
      organizationId,
      userId,
      markRead
    );
  }

  async commentChannel(
    organizationId: string,
    userId: string,
    generation: string,
    kind: string
  ) {
    const channel = await this._notificationRepository.commentChannel(
      organizationId,
      userId,
      generation,
      kind
    );
    if (!channel) throw new NotFoundException();
    return { channel };
  }

  async inAppNotification(
    orgId: string,
    subject: string,
    message: string,
    sendEmail = false,
    digest = false,
    type: NotificationType = 'success',
    link?: string
  ) {
    await this._notificationRepository.createNotification(orgId, message, link);
    if (!sendEmail) {
      return;
    }

    if (digest) {
      try {
        await this.queueDigest(orgId, subject, message, type);
      } catch (err) {}

      return;
    }

    await this.sendEmailsToOrg(orgId, subject, message, type);
  }

  async queueDigest(
    orgId: string,
    subject: string,
    message: string,
    type: NotificationType,
    eventId?: string
  ) {
    const client = this._temporalService.client.getRawClient();
    if (!client) throw new Error('Email digest unavailable');
    await client.workflow.signalWithStart('digestEmailWorkflow', {
      workflowId: 'digest_email_workflow_' + orgId,
      signal: 'email',
      signalArgs: [
        [{ title: subject, message, type, ...(eventId && { eventId }) }],
      ],
      taskQueue: 'main',
      workflowIdConflictPolicy: 'USE_EXISTING',
      args: [{ organizationId: orgId }],
      typedSearchAttributes: new TypedSearchAttributes([
        { key: organizationId, value: orgId },
      ]),
    });
  }

  async sendEmailsToOrg(
    orgId: string,
    subject: string,
    message: string,
    type?: NotificationType,
    occurrenceId?: string
  ) {
    const userOrg = await this._organizationRepository.getAllUsersOrgs(
      orgId,
      !!occurrenceId
    );
    for (const user of userOrg?.users || []) {
      // Filter users based on their email preferences
      if (type === 'success' && !user.user.sendSuccessEmails) {
        continue;
      }
      if (type === 'fail' && !user.user.sendFailureEmails) {
        continue;
      }
      if (type === 'info' && !user.user.sendInfoEmails) {
        continue;
      }
      if (occurrenceId) {
        await this._emailService.sendEmail(
          user.user.email,
          subject,
          message,
          'top',
          undefined,
          `browser_review_${occurrenceId}_${user.user.id}`
        );
      } else {
        await this.sendEmail(user.user.email, subject, message);
      }
    }
  }

  async sendEmail(to: string, subject: string, html: string, replyTo?: string) {
    await this._emailService.sendEmail(to, subject, html, 'top', replyTo);
  }

  sendTeamEmail(to: string, subject: string, html: string) {
    return this._emailService.trySendEmail(to, subject, html);
  }

  hasEmailProvider() {
    return this._emailService.hasProvider();
  }
}
