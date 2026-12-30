import { Role } from '@prisma/client';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';

type Membership = {
  id: string;
  userId: string;
  organizationId: string;
  role: Role;
  disabled: boolean;
};

// Provide membership data, not a second implementation of the API-key policy.
export function authOrganizations(
  users: ReadonlyMap<string, { id: string; isSuperAdmin?: boolean }>,
  orgs: ReadonlyMap<string, { id: string; apiKey?: string }>,
  memberships: ReadonlyMap<string, Membership>
) {
  const members = () => [...memberships.values()];
  return new OrganizationService(
    {
      async getSsoWorkspaces(userId: string | undefined) {
        const owners = members().filter((m) => m.role === 'SUPERADMIN' && !m.disabled);
        return owners
          .filter((m) => m.userId === userId && orgs.has(m.organizationId))
          .map((m) => ({
            id: m.organizationId,
            browserPublishing: null,
            users: owners.filter((owner) => owner.organizationId === m.organizationId)
              .map((owner) => ({ userId: owner.userId, user: users.get(owner.userId) })),
          }));
      },
      async getOrgsByUserId(userId: string) {
        return members()
          .filter((m) => m.userId === userId && orgs.has(m.organizationId))
          .map((m) => ({
            ...orgs.get(m.organizationId),
            users: [{ disabled: m.disabled, role: m.role }],
          }));
      },
      async getActiveMembership(userId: string, organizationId: string) {
        return (
          orgs.has(organizationId) &&
          members().some(
            (m) =>
              m.userId === userId &&
              m.organizationId === organizationId &&
              !m.disabled
          ) && { organizationId }
        );
      },
      async getUserOrg(id: string) {
        const member = memberships.get(id);
        if (!member || member.disabled) return null;
        const user = users.get(member.userId);
        const org = orgs.get(member.organizationId);
        if (!user || !org) return null;
        return {
          user: { ...user },
          organization: {
            ...org,
            users: members()
              .filter((m) => m.organizationId === org.id)
              .map(({ id, userId, role, disabled }) => ({
                id,
                userId,
                role,
                disabled,
              })),
          },
        };
      },
      async getSuperAdminUser(orgId: string) {
        return (
          members().find(
            (m) =>
              m.organizationId === orgId &&
              !m.disabled &&
              m.role === Role.SUPERADMIN &&
              users.get(m.userId)?.isSuperAdmin
          ) ?? null
        );
      },
      async updateApiKey(orgId: string) {
        const org = orgs.get(orgId);
        if (!org) throw new Error('Unknown organization ' + orgId);
        org.apiKey = 'key-' + orgId;
        return { id: orgId };
      },
    } as never,
    undefined!
  );
}
