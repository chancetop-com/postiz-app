type Page = { page?: string; id?: string };
interface PageResult {
  saved: { name: string }[];
  failed: { index: number; error: string }[];
}

export function pageSelectionMessage(
  result: PageResult,
  selections: Page[],
  available: { id: string; name: string }[] = []
) {
  const saved = result.saved.map((item) => item.name).join(', ');
  const failed = result.failed
    .map(({ index, error }) => {
      const id = selections[index]?.page ?? selections[index]?.id;
      const label = available.find(
        (item) => String(item.id) === String(id)
      )?.name;
      return `${label || id || index + 1} (${error})`;
    })
    .join(', ');
  return [
    saved && `Connected: ${saved}.`,
    failed && `Could not connect: ${failed}.`,
  ]
    .filter(Boolean)
    .join(' ');
}
