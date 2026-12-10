// Manual Page ID entry (a Facebook Page ID, also used as an Instagram
// location) is shared by every Location and Collaborator form, so the input
// styling and the numeric-ID rule live in one place.
export const MANUAL_INPUT_CLASS =
  'h-[38px] w-full bg-newBgColor border-newTableBorder border rounded-[6px] outline-none px-[12px] text-[14px] text-textColor placeholder:text-textItemBlur';

// Facebook Page IDs are numeric strings.
export const FACEBOOK_PAGE_ID_PATTERN = /^\d+$/;
