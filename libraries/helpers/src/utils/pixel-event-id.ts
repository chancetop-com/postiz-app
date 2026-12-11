export function mappedPixelEvent(events: string | undefined, name: string) {
  return events
    ?.split(',')
    .map((entry) => entry.split(':').map((part) => part.trim()))
    .find(([key]) => key === name)?.[1];
}

export function xPixelEventId(
  pixel: string | undefined,
  events: string | undefined,
  name: string
) {
  const id = mappedPixelEvent(events, name)?.split('-').pop();
  return pixel && id ? `tw-${pixel}-${id}` : undefined;
}
