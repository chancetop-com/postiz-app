// Only for labels that stand in for message content. Keep sender text verbatim.
export function messagePlaceholder(label: string) {
  return `[${label}]`;
}
