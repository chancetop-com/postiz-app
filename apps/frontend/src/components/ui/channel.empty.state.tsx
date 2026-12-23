'use client';

import type { ReactNode } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export function ChannelEmptyState({
  message,
  onRefresh,
  refreshLabel,
  name,
  busy,
}: {
  message: ReactNode;
  refreshLabel?: string;
  onRefresh?: () => void;
  name?: string;
  busy?: boolean;
}) {
  const t = useT();

  return (
    <div className="flex flex-col items-center justify-center py-[48px] px-[24px] bg-newTableHeader border border-newTableBorder rounded-[12px]">
      <div className="w-[48px] h-[48px] mb-[16px] rounded-full bg-[#612bd3]/10 flex items-center justify-center">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="text-[#612bd3]"
        >
          <path d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          <path d="M12 8v4l2 2" />
        </svg>
      </div>
      <p className="text-[15px] text-newTableText text-center mb-[12px]">
        {message}
      </p>
      {onRefresh && (
        <button
          type="button"
          disabled={busy}
          onClick={onRefresh}
          className="inline-flex items-center gap-[6px] px-[16px] py-[8px] text-[14px] font-medium text-white bg-btnPrimary hover:bg-[#5023b8] rounded-[8px] transition-colors disabled:opacity-50"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M23 4v6h-6M1 20v-6h6" />
            <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" />
          </svg>
          {refreshLabel ?? t('reconnect_channel', 'Reconnect channel')}
          {name && <span className="sr-only"> {name}</span>}
        </button>
      )}
    </div>
  );
}
