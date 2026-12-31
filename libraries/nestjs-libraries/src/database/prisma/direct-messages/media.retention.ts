// The cutoff is inclusive. Use server receipt/upload time, never the provider's
// message timestamp or the (possibly much later) end of a transfer.
export function mediaRetentionCutoff(now = Date.now()): Date | undefined {
  const days = process.env.DIRECT_MESSAGES_MEDIA_RETENTION_DAYS?.trim();
  if (!days || !/^\d+$/.test(days) || Number(days) === 0) return;
  const cutoff = new Date(now - Number(days) * 86_400_000);
  if (Number.isFinite(cutoff.getTime())) return cutoff;
}

export function scheduledRetentionCutoff() {
  const cron = process.env.RUN_CRON?.trim().toLowerCase();
  if (cron && cron !== 'false' && cron !== '0') return mediaRetentionCutoff();
}
