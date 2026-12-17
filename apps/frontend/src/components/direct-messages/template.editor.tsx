'use client';

import { Select } from '@gitroom/react/form/select';
import { FiImage } from '@meronex/icons/fi';
import { MAX_UPLOAD_IMAGE_BYTES } from '@gitroom/helpers/utils/media.upload';
import { sniff } from './reply.attachments';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  templateSchema,
  templateUploadSchema,
  templateImageUrl,
  type Template,
  type SavedTemplate,
} from '@gitroom/helpers/utils/message.template';

type Action = Extract<
  Template,
  { type?: 'button' }
>['content']['buttons'][number];
const blankAction = (): Action => ({ type: 'web_url', title: '', url: '' });
function draft(saved?: Template) {
  const generic = saved?.type === 'generic' ? saved.content : undefined;
  return {
    name: saved?.name ?? '',
    type: saved?.type ?? 'button',
    text: saved?.type === 'button' ? saved.content.text : '',
    title: generic?.title ?? '',
    subtitle: generic?.subtitle ?? '',
    imageUrl: generic?.imageUrl ?? '',
    products:
      saved?.type === 'product' ? saved.content.productIds.join(', ') : '',
    buttons: !saved
      ? [blankAction()]
      : saved.type === 'product'
      ? []
      : saved.content.buttons ?? [],
  };
}

function build({
  name,
  type,
  title,
  subtitle,
  imageUrl,
  text,
  products,
  buttons,
}: ReturnType<typeof draft>): Template {
  switch (type) {
    case 'button':
      return { name, type, content: { text, buttons } };
    case 'generic':
      return {
        name,
        type,
        content: {
          title,
          ...(subtitle && { subtitle }),
          ...(imageUrl && { imageUrl }),
          ...(buttons.length > 0 && { buttons }),
        },
      };
    case 'product':
      return {
        name,
        type,
        content: { productIds: products.split(',').map((id) => id.trim()) },
      };
  }
}

export function TemplatePreview({
  item,
  localImage,
}: {
  item: Template;
  localImage?: string;
}) {
  const t = useT();
  const { type, title, subtitle, imageUrl, text, products, buttons } =
    draft(item);
  const image =
    type === 'generic' &&
    (localImage || templateImageUrl.safeParse(imageUrl).success);
  const actions = buttons.filter((button) => button.title.trim());
  const hasText = !!(
    text.trim() ||
    title.trim() ||
    subtitle.trim() ||
    products.replace(/,/g, '').trim()
  );
  const label = t('preview', 'Preview');
  if (!image && !hasText && !actions.length)
    return (
      <section
        aria-label={label}
        className="py-3 text-center text-sm text-newTextColor/70"
      >
        {t('dm_template_preview_empty', 'Add content to see a preview here.')}
      </section>
    );
  return (
    <section
      aria-label={label}
      className="max-w-full overflow-hidden rounded-xl border border-newTableBorder bg-newBgColorInner [overflow-wrap:anywhere]"
    >
      {image && (
        <img
          src={localImage || imageUrl}
          alt=""
          referrerPolicy="no-referrer"
          className="h-32 w-full object-cover"
        />
      )}
      {hasText && (
        <div className="space-y-1 whitespace-pre-wrap px-4 py-3">
          {type === 'product' ? (
            <p>
              {t('dm_product', 'Product')} · {products}
            </p>
          ) : type === 'button' ? (
            <p>{text}</p>
          ) : (
            <>
              {title && <strong>{title}</strong>}
              {subtitle && <p>{subtitle}</p>}
            </>
          )}
        </div>
      )}
      {actions.map((button, i) => (
        <div
          key={i}
          className="border-t border-newTableBorder px-3 py-2 text-center font-medium first:border-t-0"
        >
          {button.title}
        </div>
      ))}
    </section>
  );
}

const input =
  'block min-h-10 w-full rounded-lg border border-newTableBorder bg-newBgColorInner px-3 py-2 text-btnText focus-visible:ring-2 focus-visible:ring-btnPrimary';
export const actionStyle =
  'rounded-lg bg-btnSimple px-3 py-2 text-sm font-medium hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-40';

function useTemplateError(item: Template, hasUpload: boolean) {
  const t = useT();
  const result = (hasUpload ? templateUploadSchema : templateSchema).safeParse(
    item
  );
  if (result.success) return '';
  const path = result.error.issues[0].path;
  const key = path[path.length - 1];
  if (path.includes('productIds'))
    return t(
      'dm_invalid_products',
      'Enter 1–10 distinct numeric product IDs from this Page’s catalog.'
    );
  if (path.includes('buttons')) {
    if (key === 'title')
      return t(
        'dm_invalid_button',
        'Give every button a label of 1–20 characters.'
      );
    if (key === 'payload')
      return t(
        'dm_invalid_payload',
        'Enter a postback payload of 1–1,000 characters.'
      );
    if (key === 'url')
      return t(
        'dm_invalid_url',
        'Each URL button needs an HTTPS link without credentials or access tokens.'
      );
    return t('dm_invalid_actions', 'Add 1–3 buttons to this message.');
  }
  switch (key) {
    case 'name':
      return t('dm_invalid_name', 'Enter a template name of 1–100 characters.');
    case 'text':
      return t('dm_invalid_text', 'Enter message text of 1–640 characters.');
    case 'title':
      return t('dm_invalid_title', 'Enter a card title of 1–80 characters.');
    case 'subtitle':
      return t(
        'dm_invalid_subtitle',
        'Use up to 80 characters for the subtitle or clear it.'
      );
    case 'imageUrl':
      return t(
        'dm_invalid_image',
        'Use an HTTPS image URL without credentials or access tokens.'
      );
    default:
      return t(
        'dm_invalid_card',
        'Add a subtitle, an image or at least one button.'
      );
  }
}

export function TemplateEditor({
  rows,
  initial,
  products,
  write,
}: {
  rows: SavedTemplate[];
  initial?: string;
  products: boolean;
  write: (
    id?: string,
    body?: Template,
    image?: File
  ) => Promise<SavedTemplate | undefined>;
}) {
  const t = useT();
  const start =
    initial === undefined ? rows[0] : rows.find((row) => row.id === initial);
  const [selected, select] = useState(start);
  const [form, update] = useState(() => draft(start));
  const [edited, setEdited] = useState(false);
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const [confirm, ask] = useState(false);
  const item = build(form);
  const [image, setImage] = useState<{ file: File; url: string }>();
  const validation = useTemplateError(item, !!image);
  const valid = !validation;
  useEffect(() => {
    if (image) return () => URL.revokeObjectURL(image.url);
  }, [image]);
  const picker = useRef<HTMLInputElement>(null);
  const [checkingImage, setCheckingImage] = useState(false);
  const [imageError, setImageError] = useState('');
  async function chooseImage(file: File) {
    if (busy || checkingImage) return;
    setCheckingImage(true);
    setImageError('');
    try {
      if (
        !['image/jpeg', 'image/png'].includes(file.type) ||
        file.size > MAX_UPLOAD_IMAGE_BYTES ||
        (await sniff(file)) !== file.type
      ) {
        setImageError(
          t('dm_image_format', 'Choose a JPG or PNG image up to 10 MB.')
        );
        return;
      }
      change({ imageUrl: '' });
      setImage({ file, url: URL.createObjectURL(file) });
    } catch {
      setImageError(t('dm_upload_failed', 'Upload failed. Try again.'));
    } finally {
      setCheckingImage(false);
    }
  }

  const change = (fields: Partial<typeof form>) => {
    if ('imageUrl' in fields || 'type' in fields) {
      setImageError('');
      setImage(undefined);
    }
    setEdited(true);
    update({ ...form, ...fields });
    fail('');
    ask(false);
  };
  const open = (row?: SavedTemplate) => {
    select(row);
    setImage(undefined);
    setEdited(false);
    update(draft(row));
    setImageError('');
    ask(false);
    fail('');
  };
  const actions = (buttons: Action[]) => change({ buttons });
  const replace = (index: number, button: Action) =>
    actions(form.buttons.map((other, i) => (i === index ? button : other)));
  const remove = (index: number) =>
    actions(form.buttons.filter((_, i) => i !== index));
  async function submit(deleting = false) {
    if (busy || checkingImage || (!deleting && !valid)) return;
    wait(true);
    try {
      open(
        await write(
          selected?.id,
          deleting ? undefined : item,
          deleting ? undefined : image?.file
        )
      );
    } catch (e) {
      fail(
        e instanceof Error && e.message === 'product_unverified'
          ? t(
              'dm_product_failed',
              'Could not verify these products in the Page catalog.'
            )
          : t(
              'dm_template_failed',
              'Could not save changes. Check channel access and try again.'
            )
      );
    } finally {
      wait(false);
    }
  }
  const field = (
    key: 'name' | 'title' | 'subtitle' | 'imageUrl' | 'products',
    label: string,
    max?: number
  ) => (
    <label className="block space-y-1">
      {label}
      {max && (
        <span aria-hidden className="float-end text-xs text-newTextColor/70">
          {Array.from(form[key]).length}/{max}
        </span>
      )}
      <input
        className={input}
        aria-label={label}
        value={form[key]}
        onChange={(event) => change({ [key]: event.target.value })}
      />
    </label>
  );
  const productIds = t('dm_product_ids', 'Product IDs');
  const title = t('title', 'Title');
  const buttonLabel = t('dm_template_button_label', 'Button label');
  const text = t('dm_template_text', 'Button text');
  const type = t('type', 'Type');
  const url = t('url', 'URL');
  const payload = t('dm_template_payload', 'Postback payload');
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row">
      <aside className="flex max-h-44 shrink-0 flex-col gap-2 overflow-y-auto border-b border-newTableBorder p-4 md:max-h-none md:w-60 md:border-b-0 md:border-e">
        <button
          type="button"
          disabled={busy || checkingImage}
          className={actionStyle}
          onClick={() => open()}
        >
          {t('dm_template_new', 'New')}
        </button>
        {rows.map((row) => (
          <button
            key={row.id}
            type="button"
            disabled={busy || checkingImage}
            onClick={() => open(row)}
            aria-pressed={row.id === selected?.id}
            className="shrink-0 truncate rounded-lg px-3 py-2 text-start hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary aria-pressed:bg-boxFocused"
          >
            {row.name}
          </button>
        ))}
      </aside>
      <form
        className="min-w-0 flex-1 p-5 md:overflow-y-auto"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset
          disabled={busy || checkingImage}
          className="min-w-0 space-y-4"
        >
          <p className="text-sm text-newTextColor/80">
            {t(
              'dm_template_scope',
              'Save reusable replies for this channel. Give each template a name, such as Order tracking. Preview it before sending.'
            )}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {field('name', t('name', 'Name'), 100)}
            <Select
              disableForm
              hideErrors
              name="templateType"
              label={type}
              aria-label={type}
              value={form.type}
              onChange={(event) =>
                change({
                  type: event.target.value as Template['type'],
                  buttons:
                    event.target.value === 'button' ? [blankAction()] : [],
                })
              }
            >
              <option value="button">
                {t('dm_template_button', 'Button')}
              </option>
              <option value="generic">
                {t('dm_template_generic', 'Generic')}
              </option>
              {products && (
                <option value="product">{t('dm_product', 'Product')}</option>
              )}
            </Select>
          </div>
          {item.type !== 'product' && (
            <p className="text-xs text-newTextColor/80">
              {item.type === 'button'
                ? t('dm_hint_button', 'Enter a message and add 1–3 buttons.')
                : t(
                    'dm_hint_generic',
                    'Enter a title and add a subtitle, an image or a button.'
                  )}{' '}
              {t(
                'dm_hint_action',
                'A URL opens a webpage. A Postback sends the button’s payload back to your channel.'
              )}
            </p>
          )}
          {item.type === 'product' ? (
            <>
              {field('products', productIds)}
              <p className="text-xs text-newTextColor/80">
                {t(
                  'dm_products_note',
                  'Enter 1–10 IDs from this Page’s catalog, separated by commas.'
                )}
              </p>
            </>
          ) : item.type === 'button' ? (
            <label className="block space-y-1">
              {text}
              <span className="float-end text-xs text-newTextColor/70">
                {Array.from(form.text).length}/640
              </span>
              <textarea
                rows={3}
                aria-label={text}
                className={input}
                value={form.text}
                onChange={(event) => change({ text: event.target.value })}
              />
            </label>
          ) : (
            <>
              {field('title', title, 80)}
              {field('subtitle', t('dm_template_subtitle', 'Subtitle'), 80)}
              {field('imageUrl', t('dm_template_image', 'Image URL'))}
              <div className="space-y-2">
                <p className="text-xs text-newTextColor/80">
                  {t(
                    'dm_public_image',
                    'Choose a JPG or PNG up to 10 MB or paste an HTTPS link. Saving uploads the image and makes it visible to anyone with the link. Removing or replacing an upload deletes it when you save.'
                  )}
                </p>
                <div className="flex items-center gap-2">
                  <input
                    ref={picker}
                    hidden
                    type="file"
                    accept="image/jpeg,image/png"
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0];
                      e.currentTarget.value = '';
                      if (file) void chooseImage(file);
                    }}
                  />
                  <button
                    type="button"
                    className={actionStyle + ' flex items-center gap-2'}
                    onClick={() => picker.current?.click()}
                  >
                    <FiImage size={16} />
                    {checkingImage
                      ? t('loading', 'Loading')
                      : t('dm_choose_image', 'Choose image')}
                  </button>
                  {(form.imageUrl || image) && (
                    <button
                      type="button"
                      className={actionStyle}
                      onClick={() => change({ imageUrl: '' })}
                    >
                      {t('dm_remove_image', 'Remove image')}
                    </button>
                  )}
                </div>
                {imageError && (
                  <p
                    role="alert"
                    className="text-sm text-red-700 dark:text-red-300"
                  >
                    {imageError}
                  </p>
                )}
              </div>
            </>
          )}
          {item.type !== 'product' && (
            <>
              {form.buttons.map((button, i) => (
                <fieldset
                  key={i}
                  className="grid min-w-0 gap-2 rounded-xl bg-newBgColor p-3 sm:grid-cols-2"
                >
                  <label>
                    {buttonLabel}{' '}
                    <span className="float-end text-xs">
                      {Array.from(button.title).length}/20
                    </span>
                    <input
                      aria-label={buttonLabel}
                      className={input}
                      value={button.title}
                      onChange={(event) =>
                        replace(i, { ...button, title: event.target.value })
                      }
                    />
                  </label>
                  <Select
                    disableForm
                    hideErrors
                    name={'buttonType' + i}
                    label={type + ' ' + (i + 1)}
                    aria-label={type + ' ' + (i + 1)}
                    value={button.type}
                    onChange={(event) =>
                      replace(
                        i,
                        event.target.value === 'web_url'
                          ? { ...blankAction(), title: button.title }
                          : {
                              type: 'postback',
                              title: button.title,
                              payload: '',
                            }
                      )
                    }
                  >
                    <option value="web_url">{url}</option>
                    <option value="postback">Postback</option>
                  </Select>
                  <label className="sm:col-span-2">
                    {button.type === 'web_url' ? url : payload}
                    <input
                      aria-label={button.type === 'web_url' ? url : payload}
                      placeholder={
                        button.type === 'web_url' ? 'https://' : undefined
                      }
                      className={input}
                      value={
                        button.type === 'web_url' ? button.url : button.payload
                      }
                      onChange={(event) =>
                        replace(
                          i,
                          button.type === 'web_url'
                            ? { ...button, url: event.target.value }
                            : { ...button, payload: event.target.value }
                        )
                      }
                    />
                  </label>
                  <button
                    type="button"
                    className="justify-self-start underline"
                    disabled={
                      form.type === 'button' && form.buttons.length === 1
                    }
                    onClick={() => remove(i)}
                  >
                    {t('remove', 'Remove')}
                  </button>
                </fieldset>
              ))}
              <button
                type="button"
                className={actionStyle}
                disabled={form.buttons.length >= 3}
                onClick={() => actions([...form.buttons, blankAction()])}
              >
                {t('dm_template_add', 'Add button')} · {form.buttons.length}/3
              </button>
            </>
          )}
          <div className="space-y-2 rounded-xl bg-newBgColor p-4">
            <h3 className="font-medium">{t('preview', 'Preview')}</h3>
            <TemplatePreview item={item} localImage={image?.url} />
          </div>
          {(edited || selected) && validation && (
            <p
              className="text-sm text-amber-800 dark:text-amber-300"
              role="status"
            >
              {validation}
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {selected && (
              <button
                type="button"
                className={actionStyle}
                onClick={() => (confirm ? void submit(true) : ask(true))}
              >
                {confirm
                  ? t('dm_template_confirm', 'Confirm deletion')
                  : t('delete', 'Delete')}
              </button>
            )}
            <button
              type="submit"
              disabled={!valid}
              className={actionStyle + ' !bg-btnPrimary text-white'}
            >
              {t('save', 'Save')}
            </button>
          </div>
        </fieldset>
      </form>
    </div>
  );
}
