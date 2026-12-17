export function rememberPosition(list: HTMLElement) {
  const top = list.getBoundingClientRect().top;
  const row = Array.from(list.children).find(
    (child) =>
      !child.hasAttribute('data-scroll-control') &&
      child.getBoundingClientRect().bottom > top
  );
  if (row) return { row, offset: row.getBoundingClientRect().top - top };
}

export function restorePosition(
  list: HTMLElement,
  anchor: ReturnType<typeof rememberPosition>
) {
  if (!anchor || !list.contains(anchor.row)) return false;
  list.scrollTop +=
    anchor.row.getBoundingClientRect().top -
    list.getBoundingClientRect().top -
    anchor.offset;
  return true;
}
