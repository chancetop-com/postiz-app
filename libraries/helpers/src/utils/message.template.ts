import { z } from 'zod';

const visible = (max: number) =>
  z
    .string()
    .refine(
      (value) =>
        !!value.trim() &&
        !/[\u0000\uD800-\uDFFF]/u.test(value) &&
        Array.from(value).length <= max
    );

export const templateUrl = visible(2048).refine((value) => {
  if (!/^https:\/\/[^\s\\]+$/i.test(value) || !URL.canParse(value))
    return false;
  const url = new URL(value);
  return (
    !url.username &&
    !url.password &&
    ![...url.searchParams.keys()].some(
      (key) => key.toLowerCase() === 'access_token'
    )
  );
});

// Only development builds can preview cards served by Postiz local storage.
// Button URLs and production card images always require HTTPS.
export const templateImageUrl =
  process.env.NODE_ENV === 'development'
    ? z.union([
        templateUrl,
        z
          .string()
          .regex(
            /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?\/public\/direct-messages\/template-images\/[a-f0-9-]{36}\.(?:png|jpg)$/
          ),
        z
          .string()
          .regex(
            /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?\/uploads\/\d{4}\/\d{2}\/\d{2}\/[a-f0-9]{32,64}\.(?:png|jpg|jpeg)$/
          ),
      ])
    : templateUrl;

const action = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('web_url'),
      title: visible(20),
      url: templateUrl,
    })
    .strict(),
  z
    .object({
      type: z.literal('postback'),
      title: visible(20),
      payload: visible(1000),
    })
    .strict(),
]);

const name = visible(100);
const buttons = z.array(action).max(3);

const cardFields = z
  .object({
    title: visible(80),
    subtitle: visible(80).optional(),
    buttons: buttons.optional(),
  })
  .strict();

// The image in a multipart request counts as card content. Its permanent
// URL is assigned by the server only after the file passes validation.
export const templateUploadSchema = z
  .object({
    name,
    type: z.literal('generic'),
    content: cardFields,
  })
  .strict();

export const templateSchema = z.discriminatedUnion('type', [
  z
    .object({
      name,
      type: z.literal('product'),
      content: z
        .object({
          productIds: z
            .array(z.string().regex(/^[1-9][0-9]{0,31}$/))
            .min(1)
            .max(10)
            .refine((ids) => new Set(ids).size === ids.length),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      name,
      type: z.literal('button'),
      content: z
        .object({ text: visible(640), buttons: buttons.min(1) })
        .strict(),
    })
    .strict(),
  z
    .object({
      name,
      type: z.literal('generic'),
      content: cardFields
        .extend({ imageUrl: templateImageUrl.optional() })
        .refine(
          (card) => !!(card.subtitle || card.imageUrl || card.buttons?.length)
        ),
    })
    .strict(),
]);
export type Template = z.infer<typeof templateSchema>;

export const templateRef = z
  .object({ id: z.string().uuid(), revision: z.string().uuid() })
  .strict();
export type TemplateRef = z.infer<typeof templateRef>;
export type SavedTemplate = Template & TemplateRef;
