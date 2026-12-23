export function Highlight({
  text,
  search,
  compact,
}: {
  text: string;
  search?: string;
  compact?: boolean;
}) {
  const start = search ? text.toLowerCase().indexOf(search.toLowerCase()) : -1;
  if (!search || start < 0) return <>{text}</>;
  return (
    <>
      {compact && start > 32
        ? '…' + text.slice(start - 32, start)
        : text.slice(0, start)}
      <mark>{text.slice(start, start + search.length)}</mark>
      {text.slice(start + search.length)}
    </>
  );
}
