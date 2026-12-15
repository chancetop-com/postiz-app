import type { Role } from '@prisma/client';

// Customer identifiers follow billing visibility, independent of API key access.
export function canSeeBillingAccount(
  platformAdmin: boolean,
  role: Role | undefined
): boolean {
  return platformAdmin || role === 'ADMIN' || role === 'SUPERADMIN';
}
