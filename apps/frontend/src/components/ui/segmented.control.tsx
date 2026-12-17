'use client';

import clsx from 'clsx';

export function SegmentedControl<T extends string | boolean>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex max-w-full shrink-0 flex-wrap gap-1 self-start rounded-lg bg-newBgColor p-1 text-sm"
    >
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => {
            if (option.value !== value) onChange(option.value);
          }}
          className={clsx(
            'grow rounded-md px-3 py-2 focus-visible:ring-2 focus-visible:ring-btnPrimary mobile:px-2',
            value === option.value &&
              'bg-newBgColorInner font-semibold shadow-sm'
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
