'use client';

import { DetailedHTMLProps, FC, forwardRef, SelectHTMLAttributes } from 'react';
import { clsx } from 'clsx';
import { useFormContext } from 'react-hook-form';
import { RegisterOptions } from 'react-hook-form/dist/types/validator';
import { TranslatedLabel } from '../translation/translated-label';

// The same control is also used outside react-hook-form in inbox toolbars.
export const SelectControl = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement> & {
    plain?: boolean;
    picker?: boolean;
  }
>(function SelectControl({ plain, picker, style, className, ...rest }, ref) {
  const showArrow = !rest.multiple && !(rest.size && rest.size > 1);
  return (
    <span
      className={clsx(
        'relative inline-flex min-w-0 items-center rounded-lg has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-btnPrimary',
        plain
          ? 'h-8 text-[13px] font-medium text-[#555969] hover:bg-boxHover dark:text-zinc-300'
          : 'overflow-hidden bg-newBgColorInner border-newTableBorder border text-[14px] text-textColor',
        showArrow && !plain && (picker ? 'h-10' : 'h-[42px]'),
        className
      )}
    >
      <select
        ref={ref}
        style={style}
        className={clsx(
          picker && 'postiz-picker',
          'peer w-full min-w-0 h-full [background-color:inherit] outline-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
          plain
            ? 'appearance-none truncate ps-1 pe-7'
            : showArrow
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
            'pointer-events-none absolute top-1/2 -translate-y-1/2 peer-disabled:opacity-50',
            plain ? 'end-2' : 'end-3',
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
    </span>
  );
});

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
  const err =
    error ||
    (props.name &&
      (form?.formState.errors[props.name]?.message as string | undefined));
  return (
    <div
      className={clsx(
        'flex min-w-0 max-w-full flex-col',
        label ? 'gap-[6px]' : ''
      )}
    >
      <div className={`text-[14px]`}>
        <TranslatedLabel
          label={label}
          translationKey={translationKey}
          translationParams={translationParams}
        />
      </div>
      <SelectControl
        ref={ref}
        {...(disableForm ? {} : form.register(props.name, extraForm))}
        style={style}
        className={className}
        {...rest}
      />
      {!hideErrors && (
        <div className="text-red-400 text-[12px]">{err || <>&nbsp;</>}</div>
      )}
    </div>
  );
});
