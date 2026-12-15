'use client';

import {
  DetailedHTMLProps,
  FC,
  forwardRef,
  SelectHTMLAttributes,
  useMemo,
} from 'react';
import { clsx } from 'clsx';
import { useFormContext } from 'react-hook-form';
import { RegisterOptions } from 'react-hook-form/dist/types/validator';
import { TranslatedLabel } from '../translation/translated-label';

export const Select: FC<
  DetailedHTMLProps<
    SelectHTMLAttributes<HTMLSelectElement>,
    HTMLSelectElement
  > & {
    error?: any;
    extraForm?: RegisterOptions<any>;
    disableForm?: boolean;
    label: string;
    name: string;
    hideErrors?: boolean;
    translationKey?: string;
    translationParams?: Record<string, string | number>;
  }
> = forwardRef((props, ref) => {
  const {
    label,
    className,
    hideErrors,
    disableForm,
    error,
    extraForm,
    translationKey,
    translationParams,
    style,
    ...rest
  } = props;
  const form = useFormContext();
  const err = useMemo(() => {
    if (error) return error;
    if (!form || !form.formState.errors[props?.name!]) return;
    return form?.formState?.errors?.[props?.name!]?.message! as string;
  }, [form?.formState?.errors?.[props?.name!]?.message, error]);
  const showArrow = !rest.multiple && !(rest.size && rest.size > 1);
  return (
    <div className={clsx('flex min-w-0 max-w-full flex-col', label ? 'gap-[6px]' : '')}>
      <div className={`text-[14px]`}>
        <TranslatedLabel
          label={label}
          translationKey={translationKey}
          translationParams={translationParams}
        />
      </div>
      <div
        className={clsx(
          'relative flex min-w-0 items-center overflow-hidden bg-newBgColorInner border-newTableBorder border rounded-[8px] text-[14px] text-textColor has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-btnPrimary',
          showArrow && 'h-[42px]',
          className
        )}
      >
        <select
          ref={ref}
          {...(disableForm ? {} : form.register(props.name, extraForm))}
          style={style}
          className={clsx(
            'peer w-full min-w-0 h-full [background-color:inherit] outline-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
            showArrow
              ? 'appearance-none truncate ps-[16px] pe-[36px]'
              : 'px-[16px] py-[8px]'
          )}
          {...rest}
        />
        {showArrow && (
          <svg
            aria-hidden="true"
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            style={style?.color ? { color: style.color } : undefined}
            className={clsx(
              'pointer-events-none absolute end-[12px] top-1/2 -translate-y-1/2 peer-disabled:opacity-50',
              !style?.color && 'opacity-70'
            )}
          >
            <path
              d="M4 6L8 10L12 6"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </div>
      {!hideErrors && (
        <div className="text-red-400 text-[12px]">{err || <>&nbsp;</>}</div>
      )}
    </div>
  );
});
