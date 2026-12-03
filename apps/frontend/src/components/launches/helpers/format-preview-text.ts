import { escape } from 'lodash';

function highlightMention(text: string) {
  return escape(text).replace(
    /\[\[\[([.\s\S]*?)]]]/,
    (_, mention) =>
      `<span class="font-bold font-[arial]" style="color: #ae8afc">${mention}</span>`
  );
}

export function formatPreviewText(text: string, start: number, end: number) {
  const visible = highlightMention(text.slice(start, end));
  const cropped = highlightMention(text.slice(end));
  return `${visible}<mark class="bg-red-500" data-tooltip-id="tooltip" data-tooltip-content="This text will be cropped">${cropped}</mark>`;
}
