import type { DirectMessageFolder, DirectMessageSync } from '@prisma/client';

// Imported by both the worker and the deterministic Temporal workflow.
export const recoveryDelays = [60_000, 120_000, 240_000] as const;
export type FolderFailures = Partial<Record<DirectMessageFolder, number>>;

export function latestRecoveryVersion(
  rows: Pick<DirectMessageSync, 'syncSeq'>[]
) {
  return String(
    rows.reduce(
      (latest, row) => (row.syncSeq > latest ? row.syncSeq : latest),
      BigInt(0)
    )
  );
}

export function folderRetry(
  failed: Pick<DirectMessageSync, 'folder' | 'syncSeq'>[],
  failures: FolderFailures,
  providerDelay?: number
) {
  const eligible = failed.filter(
    (row) => (failures[row.folder] ?? 0) <= recoveryDelays.length
  );
  // A provider pause also parks folders that have not made a request.
  // They resume with their own budgets once the pause ends.
  if (!eligible.length) return { retryAfterMs: providerDelay };
  return {
    retryVersion: latestRecoveryVersion(eligible),
    retryAfterMs:
      providerDelay ??
      Math.max(
        ...eligible.map(
          ({ folder }) => recoveryDelays[(failures[folder] ?? 1) - 1] ?? 0
        )
      ),
  };
}
