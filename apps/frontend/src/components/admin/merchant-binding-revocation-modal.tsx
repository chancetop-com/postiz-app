'use client';

import { FC, useCallback } from 'react';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { DangerNotice } from './admin-merchant-binding-ui.component';

export interface RevocationDialogLabels {
  description: string;
  warning: string;
  affectedLabel: string;
  confirmLabel: string;
  cancelLabel: string;
  dialogLabel: string;
}

// The dialog lists names only. The removal lines are built by removalSummary()
// from the draft diff (window name · provider · localised platforms), so no
// merchant/profile/binding identifier ever reaches the DOM.
export const RevocationDialogBody: FC<
  RevocationDialogLabels & {
    lines: string[];
    onConfirm: () => void;
    onCancel: () => void;
  }
> = ({
  description,
  warning,
  affectedLabel,
  confirmLabel,
  cancelLabel,
  dialogLabel,
  lines,
  onConfirm,
  onCancel,
}) => (
  <div
    role="dialog"
    aria-modal="true"
    aria-label={dialogLabel}
    className="flex max-w-[560px] flex-col gap-[12px] text-textColor"
  >
    <p className="m-0 text-[14px] leading-[1.5]">{description}</p>
    <DangerNotice className="m-0 text-[13px]">{warning}</DangerNotice>
    <div>
      <div className="mb-[6px] text-[12px] font-[600] uppercase tracking-[0.04em] text-newTableText">
        {affectedLabel}
      </div>
      <ul className="m-0 flex list-none flex-col gap-[4px] p-0">
        {lines.map((line, index) => (
          <li
            key={line + '-' + index}
            className="rounded-[7px] border border-newTableBorder bg-newTableHeader px-[10px] py-[6px] text-[13px]"
          >
            {line}
          </li>
        ))}
      </ul>
    </div>
    <div className="mt-[4px] flex justify-end gap-[8px]">
      <Button
        secondary
        onClick={onCancel}
        aria-label={cancelLabel}
        className="h-[36px] rounded-[8px] px-[16px]"
      >
        {cancelLabel}
      </Button>
      <Button
        onClick={onConfirm}
        aria-label={confirmLabel}
        className="h-[36px] rounded-[8px] px-[16px] !bg-red-800"
      >
        {confirmLabel}
      </Button>
    </div>
  </div>
);

// Opens the revocation confirmation and resolves true only when the operator
// confirms. Closing by Cancel, Escape or the backdrop resolves false, so the
// caller can leave the draft and the server authorization untouched.
export const useRevocationConfirmation = () => {
  const { openModal } = useModals();
  const t = useT();

  return useCallback(
    (lines: string[]) =>
      new Promise<boolean>((resolve) => {
        openModal({
          title: t(
            'merchant_profiles_revocation_title',
            'Save changes and revoke access?'
          ),
          destructive: true,
          withCloseButton: false,
          onClose: () => resolve(false),
          children: (close) => (
            <RevocationDialogBody
              description={t(
                'merchant_profiles_revocation_description',
                'Removing platforms or unbinding windows revokes the affected authorization for this merchant.'
              )}
              warning={t(
                'merchant_profiles_revocation_warning',
                'Schedules that have not started uploading may be terminated.'
              )}
              affectedLabel={t(
                'merchant_profiles_revocation_affected',
                'Affected windows and platforms'
              )}
              confirmLabel={t(
                'merchant_profiles_revocation_confirm',
                'Save and revoke'
              )}
              cancelLabel={t('cancel', 'Cancel')}
              dialogLabel={t(
                'merchant_profiles_revocation_dialog_label',
                'Revocation confirmation'
              )}
              lines={lines}
              onConfirm={() => {
                resolve(true);
                close();
              }}
              onCancel={() => {
                resolve(false);
                close();
              }}
            />
          ),
        });
      }),
    [openModal, t]
  );
};
