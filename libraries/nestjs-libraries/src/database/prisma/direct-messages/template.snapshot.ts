import {
  templateRef,
  templateSchema,
  type SavedTemplate,
  type TemplateRef,
} from '@gitroom/helpers/utils/message.template';

export function readSnapshot(
  value: unknown,
  platform: string
): SavedTemplate | undefined {
  if (
    !value ||
    typeof value !== 'object' ||
    !['facebook', 'instagram', 'instagram-standalone'].includes(platform)
  )
    return;
  const { id, revision, name, type, content } = value as Record<
    string,
    unknown
  >;
  const ref = templateRef.safeParse({ id, revision });
  const draft = templateSchema.safeParse({ name, type, content });
  if (
    !ref.success ||
    !draft.success ||
    (draft.data.type === 'product' && platform !== 'facebook')
  )
    return;
  return { ...ref.data, ...draft.data };
}

export function matchesTemplate(value: unknown, ref: TemplateRef) {
  const saved = value as TemplateRef | null;
  return saved?.id === ref.id && saved?.revision === ref.revision;
}

function displayButton(button: {
  title?: string;
  type?: string;
  url?: string;
}) {
  return button.type === 'web_url' && button.url
    ? { title: button.title, url: button.url }
    : button.title;
}

export function templateEvent(template: SavedTemplate) {
  if (template.type === 'generic') {
    const { title, subtitle, imageUrl, buttons } = template.content;
    return {
      type: 'template' as const,
      text: title,
      display: {
        cards: [
          {
            kind: 'card' as const,
            title,
            subtitle,
            imageUrl,
            buttons: buttons?.map(displayButton),
          },
        ],
      },
    };
  }
  if (template.type === 'product')
    return {
      type: 'template' as const,
      text: template.name,
      display: {
        cards: template.content.productIds.map((title) => ({
          kind: 'product' as const,
          title,
        })),
      },
    };
  const { text, buttons } = template.content;
  return {
    type: 'template' as const,
    text,
    display: {
      cards: [
        {
          kind: 'card' as const,
          title: text,
          buttons: buttons.map(displayButton),
        },
      ],
    },
  };
}
