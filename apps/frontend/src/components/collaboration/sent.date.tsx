'use client';

import { useState } from 'react';
import { Modal } from '@mantine/core';
import { CalendarIcon } from '@gitroom/frontend/components/ui/icons';
import { DatePickerPanel } from '@gitroom/frontend/components/launches/helpers/date.picker';
import '@gitroom/frontend/components/launches/helpers/date.locales';
import {
  getTimezone,
  newDayjs,
  toPickerDate,
} from '@gitroom/frontend/components/layout/set.timezone';
import {
  useT,
  useTranslationSettings,
} from '@gitroom/react/translation/get.transation.service.client';

export function SentDate({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: string;
  min?: string;
  max?: string;
  onChange: (value: string) => void;
}) {
  const t = useT();
  const locale = useTranslationSettings().resolvedLanguage || 'en';
  const [opened, setOpened] = useState(false);
  const date = newDayjs(value || min || max || undefined);
  const change = (next: string) => {
    onChange(next);
    setOpened(false);
  };
  return (
    <>
      <button
        type="button"
        className="flex h-[42px] items-center gap-2 rounded-lg border border-newTableBorder px-3 text-sm hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary"
        aria-haspopup="dialog"
        aria-expanded={opened}
        onClick={() => setOpened(true)}
      >
        <CalendarIcon aria-hidden="true" />
        <span className={value ? 'sr-only' : ''}>{label}</span>
        {value &&
          date.toDate().toLocaleDateString(locale, { timeZone: getTimezone() })}
      </button>
      <Modal
        title={label}
        opened={opened}
        onClose={() => setOpened(false)}
        centered
        withCloseButton={false}
        size="fit-content"
        transitionDuration={0}
        classNames={{
          inner: '!p-2',
          header: '!m-0 pb-2',
          modal:
            '!bg-newBgColorInner !text-newTextColor !p-3 max-w-full max-h-[calc(100dvh-1rem)] overflow-y-auto [&_button:focus-visible]:ring-2 [&_button:focus-visible]:ring-btnPrimary',
        }}
      >
        <DatePickerPanel
          date={date}
          dateOnly={{
            locale,
            empty: !value,
            minDate: min ? toPickerDate(newDayjs(min)) : undefined,
            maxDate: max ? toPickerDate(newDayjs(max)) : undefined,
          }}
          onChange={(day) => change(day.format('YYYY-MM-DD'))}
        />
        <div className="mt-2 flex justify-end gap-3 text-sm">
          {value && (
            <button
              type="button"
              className="rounded-lg p-2 hover:bg-boxHover"
              onClick={() => change('')}
            >
              {t('collaboration_clear_date', 'Clear date')}
            </button>
          )}
          <button
            type="button"
            className="rounded-lg p-2 hover:bg-boxHover"
            onClick={() => setOpened(false)}
          >
            {t('close', 'Close')}
          </button>
        </div>
      </Modal>
    </>
  );
}
