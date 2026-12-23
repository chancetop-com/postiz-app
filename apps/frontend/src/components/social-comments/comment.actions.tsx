import { Popover } from '@mantine/core';
import {
  FiFilter,
  FiLoader,
  FiMoreHorizontal,
  FiUserMinus,
  FiUserCheck,
} from '@meronex/icons/fi';
import { type KeyboardEvent, useContext, useRef, useState } from 'react';
import { InboxConfirmation } from './inbox.dialog';
import type { SocialComment } from '@gitroom/helpers/utils/social-comments';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { FilterContext } from './comment.filters';
import { useVisitorBlock } from './comment.blocks';

const action =
  'flex w-full items-center gap-2 rounded-md px-3 py-2 text-start hover:bg-boxHover focus-visible:ring-2 focus-visible:ring-btnPrimary disabled:opacity-60';

export function CommentActions({
  item,
  name,
}: {
  item: SocialComment;
  name: string;
}) {
  const t = useT();
  const filter = useContext(FilterContext);
  const block = useVisitorBlock(item);
  const trigger = useRef<HTMLButtonElement>(null);
  const [panel, setPanel] = useState<'menu' | 'confirm' | null>(null);
  const open = panel === 'menu';
  const authorId = item.author?.id;
  if (!authorId || (!filter && !block)) return null;
  const label = t('more_actions_for', 'More actions for {{name}}', {
    name,
    interpolation: { escapeValue: false },
  });
  function close() {
    setPanel(null);
    trigger.current?.focus({ preventScroll: true });
  }
  function onKeyDown(event: KeyboardEvent) {
    if (!open) return;
    event.stopPropagation();
    if (event.key === 'Escape') close();
  }
  async function changeBlock(dialog?: HTMLDialogElement | null) {
    if (await block?.execute(dialog)) close();
  }
  return (
    <>
      <Popover
        opened={open}
        onChange={(opened) => {
          if (!opened && open) setPanel(null);
        }}
        position="bottom-end"
        transitionDuration={0}
        withinPortal
        withRoles={false}
        closeOnEscape={false}
        unstyled
      >
        <Popover.Target ref={trigger}>
          <button
            type="button"
            aria-label={label}
            aria-expanded={open}
            onClick={() => setPanel(open ? null : 'menu')}
            onKeyDown={onKeyDown}
            className="order-last rounded-md p-1.5 hover:bg-boxHover hover:text-btnPrimary focus-visible:ring-2 focus-visible:ring-btnPrimary"
          >
            <FiMoreHorizontal size={17} aria-hidden="true" />
          </button>
        </Popover.Target>
        {open && (
          <Popover.Dropdown
            role="group"
            aria-label={label}
            onKeyDown={onKeyDown}
            onBlur={(event) => {
              if (
                event.relatedTarget &&
                event.relatedTarget !== trigger.current &&
                !event.currentTarget.contains(event.relatedTarget)
              )
                setPanel(null);
            }}
            className="absolute min-w-[168px] max-w-[calc(100vw-24px)] rounded-lg border border-newTableBorder bg-newBgColorInner p-1 text-[13px] text-newTextColor shadow-menu"
          >
            {filter && (
              <button
                type="button"
                autoFocus
                className={action}
                onClick={() => {
                  close();
                  filter.byAuthor(
                    authorId,
                    item.author?.username || item.author?.name || authorId
                  );
                }}
              >
                <FiFilter aria-hidden="true" size={15} />
                {t('social_comments_by_commenter', 'Filter by commenter')}
              </button>
            )}
            {block && (
              <button
                type="button"
                autoFocus={!filter}
                className={action}
                disabled={block.isMutating}
                aria-busy={block.isMutating}
                aria-haspopup={item.blocked ? undefined : 'dialog'}
                onClick={() => {
                  if (item.blocked) return changeBlock();
                  trigger.current?.focus({ preventScroll: true });
                  setPanel('confirm');
                }}
              >
                {block.isMutating ? (
                  <FiLoader
                    aria-hidden="true"
                    size={15}
                    className="animate-spin"
                  />
                ) : item.blocked ? (
                  <FiUserCheck aria-hidden="true" size={15} />
                ) : (
                  <FiUserMinus aria-hidden="true" size={15} />
                )}
                {item.blocked
                  ? t('social_comments_unblock', 'Unblock')
                  : t('social_comments_block', 'Block user')}
              </button>
            )}
          </Popover.Dropdown>
        )}
      </Popover>
      {panel === 'confirm' && block && !item.blocked && (
        <InboxConfirmation
          title={t('social_comments_block', 'Block user')}
          icon={<FiUserMinus size={17} aria-hidden="true" />}
          label={t('social_comments_confirm_block', 'Confirm block')}
          busy={block.isMutating}
          onConfirm={changeBlock}
          dismiss={close}
        >
          <p>
            <bdi className="mb-1 block font-semibold text-newTextColor">
              {name}
            </bdi>
            {t(
              'social_comments_block_effect',
              'Block this person on the entire Facebook Page? Their past and future comments will leave the default inbox.'
            )}
          </p>
        </InboxConfirmation>
      )}
    </>
  );
}
