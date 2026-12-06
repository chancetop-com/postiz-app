'use client';

import { FC } from 'react';
import { browserPlatforms } from '@gitroom/helpers/utils/browser-publishing';
import { platformLabel } from './merchant-binding-draft';

// The one danger/warning banner style used by the page and its dialogs. Keeping
// it here means a copy change cannot drift between the four places that show a
// warning.
export const dangerNoticeClassName =
  'rounded-[7px] border border-[#f0d7dc] bg-[#fcf4f5] px-[12px] py-[8px] text-[12px] text-[#8b3a4a]';

export const DangerNotice: FC<{
  children: React.ReactNode;
  // Some banners report an action result rather than an error, so callers keep
  // the role they already had.
  role?: 'alert' | 'status';
  className?: string;
}> = ({ children, role = 'alert', className }) => (
  <div
    role={role}
    className={
      className
        ? dangerNoticeClassName + ' ' + className
        : dangerNoticeClassName
    }
  >
    {children}
  </div>
);

// The platform checklist shared by the picker and the binding card: one block
// of markup, so the two can never offer different platforms or labels.
export const PlatformCheckboxes: FC<{
  selected: string[];
  onToggle: (platform: string) => void;
  name?: string;
  disabled?: boolean;
}> = ({ selected, onToggle, name, disabled }) => (
  <>
    {Object.keys(browserPlatforms).map((platform) => (
      <label
        key={platform}
        className="inline-flex items-center gap-[5px] rounded-[5px] border border-newTableBorder px-[7px] py-[2px] text-[11px]"
      >
        <input
          type="checkbox"
          name={name}
          aria-label={platformLabel(platform)}
          checked={selected.includes(platform)}
          disabled={disabled}
          onChange={() => onToggle(platform)}
        />
        {platformLabel(platform)}
      </label>
    ))}
  </>
);
