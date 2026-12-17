// PROTOTYPE (throwaway) — DM inbox UI prototype root.
//
// Question: 「私信」页面应该长什么样、怎么操作？
// One list page; opening a conversation slides in a right-hand detail
// drawer over the dimmed list (backdrop click / X / Esc close), matching
// the slide-over pattern the user pointed at. Postiz itself has no
// right-drawer component (its standard overlay is the centered
// useModals modal), so the drawer shell here is prototype-local.
// Three radically different layouts switch via ?variant=A|B|C and a
// floating bottom bar (←/→ keys, ignored while a form field is focused).
// All data is fake and in-memory only.
//
// Route: /direct-messages-prototype (list; detail is a drawer)
// Ticket: .scratch/direct-message-management/issues/03-dm-inbox-ui-prototype.md
'use client';

import {
  FC,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import clsx from 'clsx';
import { ToolTip } from '@gitroom/frontend/components/layout/top.tip';
import { ListState } from '@gitroom/frontend/components/collaboration/paginated.list';
import {
  channelOf,
  DM_TEMPLATE_KIND_LABELS,
  DmConversation,
  DmMessage,
  DmSavedTemplate,
  DmTemplateButtonDraft,
  DmTemplateEditorRequest,
  DmTemplateKind,
  PROTO_CHANNELS,
  PROTO_CONVERSATIONS,
} from './dm.prototype.data';
import {
  dmStoreActions,
  getDmStoreSnapshot,
  subscribeDmStore,
} from './dm.prototype.store';
import { Avatar, ChannelBadge, TagChip } from './dm.prototype.shared';
import { VariantA, VariantADetail } from './variant.a.three-column';
import { VariantB, VariantBDetail } from './variant.b.focused';
import { VariantC, VariantCDetail } from './variant.c.drawer';

const VARIANTS = [
  { key: 'A', name: '三栏收件箱', drawerWidth: '880px' },
  { key: 'B', name: '聚焦单栏', drawerWidth: '560px' },
  { key: 'C', name: '列表＋详情抽屉', drawerWidth: '720px' },
] as const;

type VariantKey = (typeof VARIANTS)[number]['key'];

const isFormTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  );
};

// Bridge so the drawer content re-renders when the in-memory store changes.
const DmDetailBridge: FC<{
  convId: string;
  variant: VariantKey;
  simState: 'ready' | 'loading' | 'error';
  onRetrySim: () => void;
  onOpenTemplateEditor: (req: DmTemplateEditorRequest) => void;
}> = ({ convId, variant, simState, onRetrySim, onOpenTemplateEditor }) => {
  const store = useSyncExternalStore(
    subscribeDmStore,
    getDmStoreSnapshot,
    getDmStoreSnapshot
  );
  const conv = PROTO_CONVERSATIONS.find((c) => c.id === convId);
  if (!conv) return null;
  if (simState === 'loading') {
    return (
      <div className="flex h-full items-center justify-center">
        <ListState />
      </div>
    );
  }
  if (simState === 'error') {
    return (
      <div className="flex h-full items-center justify-center">
        <ListState message="加载失败，请重试。" retry={onRetrySim} />
      </div>
    );
  }
  const withTags: DmConversation = {
    ...conv,
    tags: store.tagsById[convId] || conv.tags,
  };
  const detailProps = {
    conv: withTags,
    messages: store.messagesById[convId] || conv.messages,
    tags: store.tagsById[convId] || conv.tags,
    onSend: (text: string) => dmStoreActions.send(convId, text),
    onAddTag: (tag: string) => dmStoreActions.addTag(convId, tag),
    hasOlder: !store.olderExhausted[convId],
    onLoadOlder: () => dmStoreActions.loadOlder(convId),
    onReact: (msgId: string, emoji: string) =>
      dmStoreActions.react(convId, msgId, emoji),
    onQuickReply: (text: string, payload?: string) =>
      dmStoreActions.postback(convId, text, payload),
    onSendMedia: (m: Partial<DmMessage> & { kind: DmMessage['kind'] }) =>
      dmStoreActions.sendMedia(convId, m),
    onOpenTemplateEditor,
  };
  if (variant === 'A') return <VariantADetail {...detailProps} />;
  if (variant === 'B') return <VariantBDetail {...detailProps} />;
  return <VariantCDetail {...detailProps} />;
};

type DmRuleRow = {
  id: string;
  name: string;
  trigger: string;
  scope: string;
  on: boolean;
  sent: number;
  failed: number;
};

const DM_PLATFORMS = [
  { id: 'facebook', name: 'Facebook', sub: 'Page', bg: '#1877f2', glyph: 'f' },
  {
    id: 'instagram',
    name: 'Instagram',
    sub: '2 channels',
    bg: 'linear-gradient(45deg,#f09433,#e6683c,#dc2743,#cc2366,#bc1888)',
    glyph: '◎',
  },
  { id: 'tiktok', name: 'TikTok', sub: 'Business', bg: '#161823', glyph: '♪' },
] as const;

const DM_RULES_SEED: Record<string, DmRuleRow[]> = {
  facebook: [
    {
      id: 'fb-welcome',
      name: '新会话欢迎语',
      trigger: '用户首次发来私信时发送欢迎语',
      scope: '山野咖啡（Facebook Page）',
      on: true,
      sent: 128,
      failed: 2,
    },
    {
      id: 'fb-price',
      name: '关键词「价格」自动回复',
      trigger: '消息包含「价格」时发送报价说明',
      scope: '山野咖啡（Facebook Page）',
      on: true,
      sent: 86,
      failed: 1,
    },
  ],
  instagram: [
    {
      id: 'ig-welcome',
      name: '新会话欢迎语',
      trigger: '用户首次发来私信时发送欢迎语',
      scope: '山野咖啡 / 主理人（Instagram 两个渠道）',
      on: true,
      sent: 42,
      failed: 0,
    },
  ],
  tiktok: [
    {
      id: 'tt-hours',
      name: '关键词「营业时间」自动回复',
      trigger: '消息包含「营业时间」时发送门店时间',
      scope: '山野咖啡官方（TikTok）',
      on: false,
      sent: 0,
      failed: 0,
    },
  ],
};

// DM automation config living inside the existing Automations page:
// shared platform rail, rules split by trigger type (comments vs DMs).
const DmAutomationConfigPage: FC<{
  initialPlatform: string;
  onClose: () => void;
}> = ({ initialPlatform, onClose }) => {
  const [platform, setPlatform] = useState(initialPlatform);
  const [tab, setTab] = useState<'all' | 'live' | 'paused'>('all');
  const [nativeOn, setNativeOn] = useState<Record<string, boolean>>({
    CHAT_PROMPT: true,
  });
  const [directReplyOn, setDirectReplyOn] = useState(false);
  const [rules, setRules] = useState(DM_RULES_SEED);
  const list = rules[platform] || [];
  const shown = list.filter((r) =>
    tab === 'all' ? true : tab === 'live' ? r.on : !r.on
  );
  const current = DM_PLATFORMS.find((x) => x.id === platform) || DM_PLATFORMS[0];

  const toggle = (id: string) =>
    setRules((prev) => ({
      ...prev,
      [platform]: (prev[platform] || []).map((r) =>
        r.id === id ? { ...r, on: !r.on } : r
      ),
    }));

  return (
    <div className="fixed inset-0 z-[350] flex flex-col bg-newBgLineColor text-newTextColor">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-2.5">
        <button
          type="button"
          onClick={onClose}
          className="flex shrink-0 items-center gap-1 rounded-[8px] bg-btnSimple px-2.5 py-1.5 text-[13px] text-btnText hover:bg-boxHover"
        >
          ← 返回私信列表
        </button>
        <div className="ms-auto flex rounded-[8px] border border-newTableBorder bg-newBgColorInner p-[3px] text-[12px]">
          <span
            title="原型示意：现有评论自动化页签"
            className="cursor-default rounded-[6px] px-2.5 py-1 text-textItemBlur"
          >
            评论触发
          </span>
          <span className="rounded-[6px] bg-boxFocused px-2.5 py-1 font-[500] text-textItemFocused">
            私信触发
          </span>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 gap-[1px]">
        <aside
          aria-label="平台"
          className="flex w-[260px] shrink-0 flex-col gap-[15px] overflow-y-auto bg-newBgColorInner p-[20px]"
        >
          <h2 className="text-[20px] font-[500]">平台</h2>
          <div className="flex flex-col gap-[15px]">
            {DM_PLATFORMS.map((pf) => {
              const active = pf.id === platform;
              const count = (rules[pf.id] || []).length;
              return (
                <button
                  key={pf.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setPlatform(pf.id);
                    setTab('all');
                  }}
                  className={
                    'flex items-center gap-2 rounded-e-[8px] px-2 py-1 text-start hover:bg-boxHover ' +
                    (active
                      ? 'bg-boxHover shadow-[inset_4px_0_0_#612bd3]'
                      : 'opacity-50 hover:opacity-100')
                  }
                >
                  <span
                    aria-hidden="true"
                    style={{ background: pf.bg }}
                    className="flex size-9 shrink-0 items-center justify-center rounded-[8px] text-[16px] font-[700] text-white"
                  >
                    {pf.glyph}
                  </span>
                  <span className="min-w-0 overflow-hidden">
                    <span className="block truncate whitespace-nowrap">
                      {pf.name}
                    </span>
                    <span className="block truncate whitespace-nowrap text-[12px] opacity-60">
                      {pf.sub} · {count} 条规则
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </aside>
        <section
          aria-label="私信自动化规则"
          className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto bg-newBgColorInner p-[20px]"
        >
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-[20px] font-[600]">{current.name}</h2>
              <p className="truncate text-[13px] text-textItemBlur">
                入站私信触发欢迎语/关键词回复；与同页的评论触发自动化分开运行，只对所选渠道生效。
              </p>
            </div>
            <button
              type="button"
              title="原型按钮，不会真的新建"
              className="shrink-0 rounded-[8px] bg-btnPrimary px-4 py-2 text-[14px] font-[500] text-white"
            >
              新建规则（原型）
            </button>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-[8px] border border-newTableBorder p-[3px] text-[13px]">
              {(
                [
                  ['all', '全部'],
                  ['live', '生效中'],
                  ['paused', '已暂停'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={tab === key}
                  onClick={() => setTab(key)}
                  className={
                    'min-w-[72px] rounded-[6px] px-3 py-1 text-center ' +
                    (tab === key
                      ? 'bg-boxFocused font-[500] text-textItemFocused'
                      : 'text-textItemBlur hover:text-newTextColor')
                  }
                >
                  {label}{' '}
                  <span className="tabular-nums">
                    {key === 'all'
                      ? list.length
                      : key === 'live'
                        ? list.filter((r) => r.on).length
                        : list.filter((r) => !r.on).length}
                  </span>
                </button>
              ))}
            </div>
            <span className="text-[12px] text-textItemBlur">
              结果为最近 30 天（原型假数据）
            </span>
          </div>
          {shown.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <p className="text-[15px] font-[600]">
                {tab === 'live'
                  ? '没有生效中的规则'
                  : tab === 'paused'
                    ? '没有已暂停的规则'
                    : '暂无私信自动化规则'}
              </p>
              <p className="text-[13px] text-textItemBlur">
                新建一条欢迎语或关键词规则，对该渠道的入站私信生效。
              </p>
            </div>
          ) : (
            <ul className="flex flex-col divide-y divide-newTableBorder overflow-hidden rounded-[12px] border border-newTableBorder bg-newTableHeader">
              {shown.map((r) => (
                <li key={r.id} className="flex items-center gap-4 px-4 py-3.5">
                  <span className="flex w-[120px] shrink-0 items-center gap-2.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={r.on}
                      aria-label={`${r.name} 启停`}
                      onClick={() => toggle(r.id)}
                      className={
                        'relative h-6 w-11 shrink-0 rounded-full transition-colors ' +
                        (r.on ? 'bg-btnPrimary' : 'bg-textItemBlur/40')
                      }
                    >
                      <span
                        className={
                          'absolute top-[3px] size-[18px] rounded-full bg-white transition-all ' +
                          (r.on ? 'right-[3px]' : 'left-[3px]')
                        }
                      />
                    </button>
                    <span
                      className={
                        'text-[13px] ' +
                        (r.on ? 'font-[500]' : 'text-textItemBlur')
                      }
                    >
                      {r.on ? '生效中' : '已暂停'}
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-[600]">
                      {r.name}
                    </span>
                    <span className="block truncate text-[13px] text-textItemBlur">
                      {r.trigger} · {r.scope}
                    </span>
                  </span>
                  <span className="flex shrink-0 gap-4">
                    <span className="flex min-w-[56px] flex-col items-end">
                      <span className="text-[11px] font-[500] uppercase tracking-wide text-textItemBlur">
                        已发送
                      </span>
                      <span className="text-[18px] tabular-nums">{r.sent}</span>
                    </span>
                    <span className="flex min-w-[56px] flex-col items-end">
                      <span className="text-[11px] font-[500] uppercase tracking-wide text-textItemBlur">
                        失败
                      </span>
                      <span
                        className={
                          'text-[18px] tabular-nums ' +
                          (r.failed > 0 ? 'text-red-400' : '')
                        }
                      >
                        {r.failed}
                      </span>
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {platform === 'tiktok' && (
            <div className="flex flex-col gap-3 rounded-[12px] border border-newTableBorder bg-newTableHeader p-4">
              <div>
                <h3 className="text-[14px] font-[600]">
                  TikTok 原生自动消息（平台侧配置）
                </h3>
                <p className="text-[12px] text-textItemBlur">
                  由 TikTok 平台直接发送（有审核期），与上方自建规则并存使用时注意防双发。
                </p>
              </div>
              {[
                ['WELCOME_MESSAGE', '欢迎语', '新会话首条消息时平台发送'],
                ['SUGGESTED_QUESTION', '推荐问题', '向用户提问以引导回复'],
                ['CHAT_PROMPT', '开场提示', '会话开场快捷问题'],
                ['FOLLOW_WELCOME', '关注欢迎', '新关注者每日一次'],
              ].map(([key, label, desc]) => (
                <div key={key} className="flex items-center gap-3">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!nativeOn[key]}
                    aria-label={`${label} 开关`}
                    onClick={() =>
                      setNativeOn((prev) => ({ ...prev, [key]: !prev[key] }))
                    }
                    className={
                      'relative h-6 w-11 shrink-0 rounded-full transition-colors ' +
                      (nativeOn[key] ? 'bg-btnPrimary' : 'bg-textItemBlur/40')
                    }
                  >
                    <span
                      className={
                        'absolute top-[3px] size-[18px] rounded-full bg-white transition-all ' +
                        (nativeOn[key] ? 'right-[3px]' : 'left-[3px]')
                      }
                    />
                  </button>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-[500]">{label}</span>
                    <span className="block text-[12px] text-textItemBlur">
                      {desc} · {key}
                    </span>
                  </span>
                </div>
              ))}
              <div className="flex items-start gap-3 border-t border-newTableBorder pt-3">
                <button
                  type="button"
                  role="switch"
                  aria-checked={directReplyOn}
                  aria-label="评论转私信开关"
                  onClick={() => setDirectReplyOn(!directReplyOn)}
                  className={
                    'relative mt-[2px] h-6 w-11 shrink-0 rounded-full transition-colors ' +
                    (directReplyOn ? 'bg-btnPrimary' : 'bg-textItemBlur/40')
                  }
                >
                  <span
                    className={
                      'absolute top-[3px] size-[18px] rounded-full bg-white transition-all ' +
                      (directReplyOn ? 'right-[3px]' : 'left-[3px]')
                    }
                  />
                </button>
                <span>
                  <span className="block text-[13px] font-[500]">
                    评论转私信（direct_reply）
                  </span>
                  <span className="block text-[12px] leading-[18px] text-textItemBlur">
                    对高意愿评论主动发第一条私信，五条件须全满足：一级评论、评论后 48
                    小时内、未以任何方式回复过、评论者 24 小时内无私信往来、评论者年满
                    18 岁；仅 US/VN/ID/TH 注册账号可开通。
                  </span>
                </span>
              </div>
            </div>
          )}
          <p className="text-[12px] leading-[18px] text-textItemBlur">
            自动化执行受窗口与退订规则约束（超窗/零额度跳过，STOP
            退订沿用现有名单），细节在会话数据模型与自动化语义票定版。会话详情里只显示自动化发送标记，不在此页之外重复配置入口。
          </p>
        </section>
      </div>
    </div>
  );
};

// Independent template library drawer (same slide-in pattern as the
// conversation detail drawer): templates are per-channel reusable
// assets, edited here (not inside the conversation composer). The composer
// only picks an existing template to send. Classic structured templates
// are assembled into the send payload at send time — no Meta-side
// pre-registration; Utility templates live in the Page template library
// via API and are a separate track.
const TPL_KINDS: DmTemplateKind[] = ['generic', 'button', 'media'];
const tplLibInputCls =
  'rounded-[6px] border border-newTableBorder bg-newBgColorInner px-2 py-1.5 text-[13px] text-newTextColor focus:border-btnPrimary focus:outline-none';

type TplDraft = {
  name: string;
  kind: DmTemplateKind;
  title: string;
  subtitle: string;
  hasImage: boolean;
  buttons: DmTemplateButtonDraft[];
};

const kindFromLabel = (label: string): DmTemplateKind =>
  label === '按钮消息' ? 'button' : label === '图文卡' ? 'media' : 'generic';

const blankTplDraft = (): TplDraft => ({
  name: '',
  kind: 'generic',
  title: '',
  subtitle: '',
  hasImage: true,
  buttons: [{ title: '', kind: 'url', value: '' }],
});

const draftFromSavedTemplate = (t: DmSavedTemplate): TplDraft => ({
  name: t.name,
  kind: kindFromLabel(t.typeLabel),
  title: t.templateTitle,
  subtitle: t.templateSubtitle || '',
  hasImage: t.templateImage !== false,
  buttons: t.templateButtonDetails?.length
    ? t.templateButtonDetails.map((b) => ({ ...b }))
    : t.templateButtons.map((title) => ({
        title,
        kind: 'url' as const,
        value: '',
      })),
});

const DmTemplateLibraryPage: FC<{
  initialChannelId: string;
  initialMode: 'new' | 'manage';
  editTemplateId?: string;
  onClose: () => void;
}> = ({ initialChannelId, initialMode, editTemplateId, onClose }) => {
  const store = useSyncExternalStore(
    subscribeDmStore,
    getDmStoreSnapshot,
    getDmStoreSnapshot
  );
  const metaChannels = PROTO_CHANNELS.filter((c) => c.platform !== 'tiktok');
  const initialChannel = metaChannels.some((c) => c.id === initialChannelId)
    ? initialChannelId
    : metaChannels[0].id;
  const initialTemplates = store.savedTemplates.filter(
    (t) => t.channelId === initialChannel
  );
  const initialSelectedId =
    editTemplateId ??
    (initialMode === 'manage' ? initialTemplates[0]?.id ?? null : null);
  // Locked to the channel the drawer was opened from: templates are
  // per-channel (same single-channel context as the inbox), switching
  // channels happens in the inbox rail, not inside this drawer.
  const channelId = initialChannel;
  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelectedId
  );
  const [draft, setDraft] = useState<TplDraft>(() => {
    const t = store.savedTemplates.find((x) => x.id === initialSelectedId);
    return t ? draftFromSavedTemplate(t) : blankTplDraft();
  });
  const [savedHint, setSavedHint] = useState('');
  // Slide-in like the conversation detail drawer.
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() =>
      requestAnimationFrame(() => setVisible(true))
    );
    return () => cancelAnimationFrame(raf);
  }, []);
  const handleClose = () => {
    setVisible(false);
    setTimeout(onClose, 280);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onClose]);
  const channelTemplates = store.savedTemplates.filter(
    (t) => t.channelId === channelId
  );
  const currentChannel =
    PROTO_CHANNELS.find((c) => c.id === channelId) || PROTO_CHANNELS[0];

  const selectTemplate = (t: DmSavedTemplate) => {
    setSelectedId(t.id);
    setDraft(draftFromSavedTemplate(t));
    setSavedHint('');
  };
  const newTemplate = () => {
    setSelectedId(null);
    setDraft(blankTplDraft());
    setSavedHint('');
  };
  const setButton = (idx: number, patch: Partial<DmTemplateButtonDraft>) => {
    setSavedHint('');
    setDraft((prev) => ({
      ...prev,
      buttons: prev.buttons.map((b, j) =>
        j === idx ? { ...b, ...patch } : b
      ),
    }));
  };
  const tplValid =
    draft.title.trim().length > 0 &&
    draft.buttons.length > 0 &&
    draft.buttons.every(
      (b) => b.title.trim() && (b.kind === 'postback' || b.value.trim())
    );
  const saveDraft = () => {
    if (!tplValid) return;
    const payload: Omit<DmSavedTemplate, 'id'> = {
      channelId,
      name: draft.name.trim() || draft.title.trim(),
      typeLabel: DM_TEMPLATE_KIND_LABELS[draft.kind],
      templateImage: draft.kind === 'button' ? false : draft.hasImage,
      templateTitle: draft.title.trim(),
      templateSubtitle:
        draft.kind === 'button'
          ? undefined
          : draft.subtitle.trim() || undefined,
      templateButtons: draft.buttons.map((b) => b.title.trim()).filter(Boolean),
      templateButtonDetails: draft.buttons.map((b) => ({
        ...b,
        title: b.title.trim(),
      })),
    };
    if (selectedId) {
      dmStoreActions.updateSavedTemplate(selectedId, payload);
      setSavedHint(`已保存「${payload.name}」`);
    } else {
      const id = dmStoreActions.saveSavedTemplate(payload);
      setSelectedId(id);
      setSavedHint(`已保存到模板库「${payload.name}」`);
    }
  };
  const deleteDraft = () => {
    if (!selectedId) return;
    dmStoreActions.deleteSavedTemplate(selectedId);
    const rest = store.savedTemplates.filter(
      (t) => t.channelId === channelId && t.id !== selectedId
    );
    if (rest[0]) {
      selectTemplate(rest[0]);
    } else {
      setSelectedId(null);
      setDraft(blankTplDraft());
    }
    setSavedHint('');
  };

  return (
    <>
      <button
        type="button"
        aria-label="关闭模板库"
        onClick={handleClose}
        className={
          'fixed inset-0 z-[340] cursor-default bg-black/50 transition-opacity duration-300 ' +
          (visible ? 'opacity-100' : 'opacity-0')
        }
      />
      <aside
        aria-label="消息模板库"
        style={{ width: '920px' }}
        className={
          'fixed right-0 top-0 z-[350] flex h-full max-w-[96vw] flex-col bg-newBgColorInner text-newTextColor shadow-menu transition-transform duration-300 ease-out ' +
          (visible ? 'translate-x-0' : 'translate-x-full')
        }
      >
        <header className="flex shrink-0 items-center gap-3 border-b border-newTableBorder px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-[600]">消息模板库</h2>
            <div className="truncate text-[12px] text-textItemBlur">
              {currentChannel.name}（{currentChannel.platformLabel}） ·
              会话里只负责选一条发送，模板在这里集中编辑
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="关闭模板库"
            className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-btnSimple text-btnText hover:bg-boxHover"
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              aria-hidden="true"
            >
              <path
                d="M3 3L13 13M13 3L3 13"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </header>
        <div className="flex min-h-0 flex-1">
        <section
          aria-label="消息模板库"
          className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto bg-newBgColorInner p-[20px]"
        >
          <p className="text-[13px] leading-[20px] text-textItemBlur">
            本渠道的模板在这里新建与编辑，会话输入框里只能选择发送；切换渠道请
            关闭后在收件箱左侧选其他渠道再打开。经典模板发送时组装 payload，
            不需要在 Meta 后台预建。TikTok 的 QA 卡模板另行规划，不在此页。
          </p>
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
            <div className="flex w-full shrink-0 flex-col gap-2 lg:w-[260px]">
              <div className="flex items-center gap-2">
                <span className="flex-1 text-[13px] font-[600]">
                  模板（{channelTemplates.length}）
                </span>
                <button
                  type="button"
                  onClick={newTemplate}
                  className="shrink-0 rounded-[8px] bg-btnPrimary px-3 py-1.5 text-[13px] font-[500] text-white"
                >
                  + 新建模板
                </button>
              </div>
              {channelTemplates.length === 0 && (
                <div className="rounded-[8px] border border-dashed border-newTableBorder px-3 py-4 text-[12px] leading-[18px] text-textItemBlur">
                  本渠道还没有模板，点「新建模板」创建第一条。
                </div>
              )}
              {channelTemplates.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={selectedId === t.id}
                  onClick={() => selectTemplate(t)}
                  className={
                    'rounded-[8px] border px-3 py-2 text-start ' +
                    (selectedId === t.id
                      ? 'border-btnPrimary bg-boxFocused'
                      : 'border-newTableBorder hover:bg-boxHover')
                  }
                >
                  <span className="block truncate text-[13px] font-[500]">
                    {t.name}
                  </span>
                  <span className="block truncate text-[12px] text-textItemBlur">
                    {t.typeLabel} · {t.templateButtons.join(' / ') || '无按钮'}
                  </span>
                </button>
              ))}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3 rounded-[12px] border border-newTableBorder p-4">
              <h3 className="text-[14px] font-[600]">
                {selectedId ? '编辑模板' : '新建模板'}
              </h3>
              <label className="flex flex-col gap-1 text-[12px] text-textItemBlur">
                模板名称
                <input
                  value={draft.name}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, name: e.target.value }));
                    setSavedHint('');
                  }}
                  placeholder="如：新产季商品卡（可空，默认取标题）"
                  aria-label="模板名称"
                  className={tplLibInputCls}
                />
              </label>
              <div className="flex gap-1" role="group" aria-label="模板类型">
                {TPL_KINDS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={draft.kind === k}
                    onClick={() => {
                      setDraft((prev) => ({ ...prev, kind: k }));
                      setSavedHint('');
                    }}
                    className={
                      'rounded-full px-2.5 py-1 text-[12px] ' +
                      (draft.kind === k
                        ? 'bg-btnPrimary text-white'
                        : 'bg-btnSimple text-btnText hover:bg-boxHover')
                    }
                  >
                    {DM_TEMPLATE_KIND_LABELS[k]}
                  </button>
                ))}
              </div>
              <label className="flex flex-col gap-1 text-[12px] text-textItemBlur">
                {draft.kind === 'button' ? '文本（按钮上方显示）' : '标题'}
                <input
                  value={draft.title}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, title: e.target.value }));
                    setSavedHint('');
                  }}
                  placeholder={
                    draft.kind === 'button'
                      ? '输入文本，最多 640 字'
                      : '卡片标题'
                  }
                  aria-label="模板标题"
                  className={tplLibInputCls}
                />
              </label>
              {draft.kind !== 'button' && (
                <>
                  <label className="flex flex-col gap-1 text-[12px] text-textItemBlur">
                    副标题
                    <input
                      value={draft.subtitle}
                      onChange={(e) => {
                        setDraft((prev) => ({
                          ...prev,
                          subtitle: e.target.value,
                        }));
                        setSavedHint('');
                      }}
                      placeholder="可选"
                      aria-label="模板副标题"
                      className={tplLibInputCls}
                    />
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 text-[13px] text-textItemBlur">
                    <input
                      type="checkbox"
                      checked={draft.hasImage}
                      onChange={(e) => {
                        setDraft((prev) => ({
                          ...prev,
                          hasImage: e.target.checked,
                        }));
                        setSavedHint('');
                      }}
                    />
                    显示图片（原型占位头，正式实现选图上传）
                  </label>
                </>
              )}
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] text-textItemBlur">
                  按钮（{draft.buttons.length}/3）
                </span>
                {draft.buttons.map((b, i) => (
                  <div key={i} className="flex flex-wrap gap-1.5">
                    <input
                      value={b.title}
                      onChange={(e) => setButton(i, { title: e.target.value })}
                      placeholder="按钮文字"
                      aria-label={`按钮 ${i + 1} 文字`}
                      className={tplLibInputCls + ' w-[130px] shrink-0'}
                    />
                    <select
                      value={b.kind}
                      onChange={(e) =>
                        setButton(i, {
                          kind: e.target.value as DmTemplateButtonDraft['kind'],
                        })
                      }
                      aria-label={`按钮 ${i + 1} 类型`}
                      className={tplLibInputCls + ' shrink-0'}
                    >
                      <option value="url">URL 跳转</option>
                      <option value="postback">Postback</option>
                    </select>
                    <input
                      value={b.value}
                      onChange={(e) => setButton(i, { value: e.target.value })}
                      placeholder={
                        b.kind === 'url' ? 'https://…' : 'payload（可空）'
                      }
                      aria-label={`按钮 ${i + 1} 链接或 payload`}
                      className={tplLibInputCls + ' min-w-[140px] flex-1'}
                    />
                    <button
                      type="button"
                      aria-label={`移除按钮 ${i + 1}`}
                      disabled={draft.buttons.length <= 1}
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          buttons: prev.buttons.filter((_, j) => j !== i),
                        }))
                      }
                      className="flex size-8 shrink-0 items-center justify-center rounded-full text-textItemBlur hover:bg-boxHover disabled:opacity-40"
                    >
                      ×
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  disabled={draft.buttons.length >= 3}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      buttons: [
                        ...prev.buttons,
                        { title: '', kind: 'url', value: '' },
                      ],
                    }))
                  }
                  className="self-start text-[13px] text-textItemFocused disabled:opacity-40"
                >
                  + 添加按钮
                </button>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-[12px] text-textItemBlur">预览</span>
                <div className="w-[240px] max-w-full overflow-hidden rounded-[8px] border border-newTableBorder bg-newTableHeader text-newTextColor">
                  {draft.kind !== 'button' && draft.hasImage && (
                    <div className="flex h-[64px] items-end bg-gradient-to-br from-amber-800 to-stone-900 p-2 text-[11px] text-white/80">
                      商品图片（原型占位）
                    </div>
                  )}
                  <div className="p-3">
                    <div className="text-[14px] font-[600]">
                      {draft.title.trim() || '标题预览'}
                    </div>
                    {draft.kind !== 'button' && draft.subtitle.trim() && (
                      <div className="mt-[2px] text-[12px] text-textItemBlur">
                        {draft.subtitle}
                      </div>
                    )}
                    <div className="mt-2 flex flex-col gap-1">
                      {draft.buttons
                        .filter((b) => b.title.trim())
                        .map((b, i) => (
                          <span
                            key={i}
                            className="rounded-[6px] border border-newTableBorder py-1 text-center text-[13px] text-textItemFocused"
                          >
                            {b.title}
                          </span>
                        ))}
                    </div>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 border-t border-newTableBorder pt-3">
                <button
                  type="button"
                  disabled={!tplValid}
                  onClick={saveDraft}
                  className="rounded-[8px] bg-btnPrimary px-4 py-2 text-[13px] font-[500] text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  保存模板
                </button>
                {selectedId && (
                  <button
                    type="button"
                    onClick={deleteDraft}
                    className="rounded-[8px] bg-red-500/10 px-3 py-2 text-[13px] text-red-400 hover:bg-red-500/20"
                  >
                    删除模板
                  </button>
                )}
                {!tplValid && (
                  <span className="text-[12px] text-orange-500">
                    标题不能为空，每个按钮要填文字，URL 按钮要填链接
                  </span>
                )}
                {savedHint && (
                  <span className="text-[12px] text-emerald-500">
                    {savedHint}
                  </span>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>
      </aside>
    </>
  );
};

export const DmPrototype: FC = () => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const rawVariant = searchParams.get('variant') || 'A';
  const variant: VariantKey = VARIANTS.some((v) => v.key === rawVariant)
    ? (rawVariant as VariantKey)
    : 'A';

  const store = useSyncExternalStore(
    subscribeDmStore,
    getDmStoreSnapshot,
    getDmStoreSnapshot
  );

  const [openId, setOpenId] = useState<string | null>(null);
  const [drawerVisible, setDrawerVisible] = useState(false);
  const [barOpen, setBarOpen] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [tagEditing, setTagEditing] = useState(false);
  const [simState, setSimState] = useState<'ready' | 'loading' | 'error'>('ready');
  const [configOpen, setConfigOpen] = useState(false);
  const [tplLib, setTplLib] = useState<{
    req: DmTemplateEditorRequest;
    nonce: number;
  } | null>(null);
  const openTemplateEditor = (req: DmTemplateEditorRequest) =>
    setTplLib((prev) => ({ req, nonce: (prev?.nonce || 0) + 1 }));
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const conversations: DmConversation[] = useMemo(
    () =>
      PROTO_CONVERSATIONS.map((c) => ({
        ...c,
        tags: store.tagsById[c.id] || c.tags,
        unread: store.unreadById[c.id] ?? c.unread,
      })),
    [store.tagsById, store.unreadById]
  );

  const closeDrawer = useCallback(() => {
    setDrawerVisible(false);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpenId(null), 280);
  }, []);

  const goToVariant = useCallback(
    (key: VariantKey) => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
      setDrawerVisible(false);
      setOpenId(null);
      const params = new URLSearchParams(searchParams.toString());
      params.set('variant', key);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams]
  );

  const cycle = useCallback(
    (dir: 1 | -1) => {
      const idx = VARIANTS.findIndex((v) => v.key === variant);
      const next = VARIANTS[(idx + dir + VARIANTS.length) % VARIANTS.length];
      goToVariant(next.key);
    },
    [variant, goToVariant]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[data-dm-lightbox]')) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (isFormTarget(e.target)) return;
      cycle(e.key === 'ArrowRight' ? 1 : -1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cycle]);

  // slide-in animation on open
  useEffect(() => {
    if (!openId) return;
    const raf = requestAnimationFrame(() =>
      requestAnimationFrame(() => setDrawerVisible(true))
    );
    return () => cancelAnimationFrame(raf);
  }, [openId]);

  // Esc closes the drawer
  useEffect(() => {
    if (!openId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeDrawer();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openId, closeDrawer]);

  const onOpen = useCallback((id: string) => {
    dmStoreActions.select(id);
    dmStoreActions.markSeen(id);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setDrawerVisible(false);
    setOpenId(id);
  }, []);

  const current = VARIANTS.find((v) => v.key === variant) || VARIANTS[0];
  // The floating bar is prototype chrome; never ship it in production.
  const showSwitcher = process.env.NODE_ENV !== 'production';

  const listProps = {
    conversations,
    tagsById: store.tagsById,
    activeId: store.selectedId,
    onOpen,
    noChannels: store.noChannels,
  };

  const openConv = openId
    ? PROTO_CONVERSATIONS.find((c) => c.id === openId)
    : undefined;
  const openChannel = openConv ? channelOf(openConv) : undefined;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col text-newTextColor">
      {/* Real pages get ToolTip from the (site) LayoutComponent; this
          standalone prototype route mounts it itself. */}
      <ToolTip />
      {simState === 'loading' ? (
        <div className="relative flex-1 bg-newBgColorInner">
          <div className="absolute inset-0 flex">
            <ListState />
          </div>
        </div>
      ) : simState === 'error' ? (
        <div className="relative flex-1 bg-newBgColorInner">
          <div className="absolute inset-0 flex">
            <ListState message="加载失败，请重试。" retry={() => setSimState('ready')} />
          </div>
        </div>
      ) : (
        <>
          {variant === 'A' && <VariantA {...listProps} />}
          {variant === 'B' && <VariantB {...listProps} />}
          {variant === 'C' && <VariantC {...listProps} />}
        </>
      )}

      {openConv && openChannel && (
        <>
          <button
            type="button"
            aria-label="关闭详情抽屉"
            onClick={closeDrawer}
            className={clsx(
              'fixed inset-0 z-[290] cursor-default bg-black/50 transition-opacity duration-300',
              drawerVisible ? 'opacity-100' : 'opacity-0'
            )}
          />
          <aside
            aria-label="会话详情抽屉"
            style={{ width: current.drawerWidth }}
            className={clsx(
              'fixed right-0 top-0 z-[300] flex h-full max-w-[94vw] flex-col bg-newBgColorInner shadow-menu transition-transform duration-300 ease-out',
              drawerVisible ? 'translate-x-0' : 'translate-x-full'
            )}
          >
            <header className="flex shrink-0 items-center gap-3 border-b border-newTableBorder px-4 py-3">
              <Avatar conv={openConv} size="lg" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-[17px] font-[600]">
                    {openChannel.platform === 'instagram' ? (
                      <a
                        href={`https://www.instagram.com/${openConv.handle.replace(/^@/, '')}/`}
                        target="_blank"
                        rel="noreferrer"
                        title="在 Instagram 打开主页"
                        className="hover:text-textItemFocused hover:underline"
                      >
                        {openConv.userName}
                      </a>
                    ) : (
                      openConv.userName
                    )}
                  </h2>
                  <ChannelBadge channel={openChannel} />
                </div>
                <div className="truncate text-[12px] text-textItemBlur">
                  {openConv.handle} · {openChannel.name}（
                  {openChannel.platformLabel}）
                </div>
                <div className="truncate text-[12px] text-textItemBlur">
                  来源：{openConv.source}
                </div>
                {((openChannel.profileFieldsGranted && openConv.profile) ||
                  openConv.followRelation) && (
                  <div className="truncate text-[12px] text-textItemBlur">
                    {[
                      ...(openChannel.profileFieldsGranted && openConv.profile
                        ? [
                            openConv.profile.locale,
                            openConv.profile.timezone,
                            openConv.profile.gender,
                          ].filter(Boolean)
                        : []),
                      ...(openConv.followRelation
                        ? [
                            openConv.followRelation === 'mutual'
                              ? '已互关'
                              : '未互关',
                          ]
                        : []),
                    ].join(' · ')}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
                  {(store.tagsById[openConv.id] || openConv.tags).map((t) => (
                    <TagChip key={t} label={t} />
                  ))}
                  {tagEditing ? (
                    <span className="flex items-center gap-1">
                      <input
                        autoFocus
                        value={tagDraft}
                        onChange={(e) => setTagDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && tagDraft.trim()) {
                            dmStoreActions.addTag(openConv.id, tagDraft.trim());
                            setTagDraft('');
                            setTagEditing(false);
                          }
                        }}
                        placeholder="标签名，回车添加"
                        aria-label="新标签名"
                        className="w-[110px] rounded-[6px] border border-newTableBorder bg-newTableHeader px-2 py-1 text-[12px] focus:border-btnPrimary focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setTagEditing(false)}
                        className="text-[12px] text-textItemBlur hover:text-newTextColor"
                      >
                        取消
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setTagEditing(true)}
                      className="rounded-full border border-dashed border-newTableBorder px-2 py-[2px] text-[12px] text-textItemBlur hover:text-newTextColor"
                    >
                      + 添加标签
                    </button>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={closeDrawer}
                aria-label="关闭详情抽屉"
                className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-btnSimple text-btnText hover:bg-boxHover"
              >
                <svg
                  viewBox="0 0 16 16"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  width="14"
                  height="14"
                  aria-hidden="true"
                >
                  <path
                    d="M3 3L13 13M13 3L3 13"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </header>
            <div className="min-h-0 flex-1">
              <DmDetailBridge convId={openConv.id} variant={variant} simState={simState} onRetrySim={() => setSimState('ready')} onOpenTemplateEditor={openTemplateEditor} />
            </div>
          </aside>
        </>
      )}

      {configOpen && (
        <DmAutomationConfigPage
          initialPlatform={
            channelOf(
              PROTO_CONVERSATIONS.find((c) => c.id === store.selectedId) ||
                PROTO_CONVERSATIONS[0]
            ).platform
          }
          onClose={() => setConfigOpen(false)}
        />
      )}
      {tplLib && (
        <DmTemplateLibraryPage
          key={tplLib.nonce}
          initialChannelId={tplLib.req.channelId}
          initialMode={tplLib.req.mode}
          editTemplateId={tplLib.req.templateId}
          onClose={() => setTplLib(null)}
        />
      )}

      {showSwitcher && !barOpen && (
        <button
          type="button"
          onClick={() => setBarOpen(true)}
          title="展开原型版本切换（也可按 ←/→ 切换版本）"
          className={clsx(
            'fixed left-4 z-[999] rounded-full bg-black/70 px-2.5 py-1.5 text-[11px] text-white shadow-menu backdrop-blur',
            openConv ? 'top-4' : 'bottom-4'
          )}
        >
          原型切换
        </button>
      )}
      {showSwitcher && barOpen && (
        <div
          className={clsx(
            'fixed bottom-5 z-[999] flex items-center gap-1 rounded-full bg-black p-1.5 text-white shadow-menu',
            // keep the switcher off the drawer composer (drawer is on the right)
            openConv ? 'left-4' : 'left-1/2 -translate-x-1/2'
          )}
          role="group"
          aria-label="原型版本切换（非正式界面）"
        >
          <button
            type="button"
            aria-label="上一个版本"
            onClick={() => cycle(-1)}
            className="flex size-8 items-center justify-center rounded-full hover:bg-white/15"
          >
            ←
          </button>
          <div className="px-1 text-center text-[13px] leading-[17px]">
            <div className="font-[600] whitespace-nowrap">
              {current.key} · {current.name}
            </div>
            <div className="hidden whitespace-nowrap text-[11px] text-white/60 sm:block">
              列表页 · 详情为右滑抽屉 · ←/→ 切换
            </div>
          </div>
          <button
            type="button"
            aria-label="下一个版本"
            onClick={() => cycle(1)}
            className="flex size-8 items-center justify-center rounded-full hover:bg-white/15"
          >
            →
          </button>
          <button
            type="button"
            aria-label="收起原型切换条"
            title="收起"
            onClick={() => setBarOpen(false)}
            className="flex size-7 shrink-0 items-center justify-center rounded-full text-white/70 hover:bg-white/15 hover:text-white"
          >
            ⌄
          </button>
          <span aria-hidden="true" className="mx-1 h-6 w-px bg-white/20" />
          <button
            type="button"
            onClick={() =>
              setSimState((v) =>
                v === 'ready' ? 'loading' : v === 'loading' ? 'error' : 'ready'
              )
            }
            title="模拟页面状态（原型）"
            className="whitespace-nowrap rounded-full bg-white/10 px-3 py-1.5 text-[12px] hover:bg-white/20"
          >
            状态：{simState === 'ready' ? '正常' : simState === 'loading' ? '加载中' : '失败'}
          </button>
          <button
            type="button"
            onClick={() => setConfigOpen(true)}
            title="预览整合后的自动化配置页（原型脚手架，非产品界面）"
            className="whitespace-nowrap rounded-full bg-white/10 px-3 py-1.5 text-[12px] hover:bg-white/20"
          >
            预览自动化配置页
          </button>
          <button
            type="button"
            onClick={() =>
              openTemplateEditor({
                channelId: channelOf(
                  PROTO_CONVERSATIONS.find((c) => c.id === store.selectedId) ||
                    PROTO_CONVERSATIONS[0]
                ).id,
                mode: 'manage',
              })
            }
            title="预览独立的消息模板库页（原型脚手架，非产品界面）"
            className="whitespace-nowrap rounded-full bg-white/10 px-3 py-1.5 text-[12px] hover:bg-white/20"
          >
            预览模板库
          </button>
          <button
            type="button"
            aria-pressed={store.noChannels}
            onClick={() =>
              dmStoreActions.setNoChannels(!store.noChannels)
            }
            title="切换到「暂无可用渠道」空状态预览"
            className={clsx(
              'whitespace-nowrap rounded-full px-3 py-1.5 text-[12px]',
              store.noChannels
                ? 'bg-amber-400 font-[600] text-black'
                : 'bg-white/10 hover:bg-white/20'
            )}
          >
            {store.noChannels ? '恢复有渠道' : '无可用渠道'}
          </button>
          <div className="hidden items-center gap-1 pl-1 pr-2 sm:flex">
            {VARIANTS.map((v) => (
              <button
                key={v.key}
                type="button"
                aria-label={`版本 ${v.key}：${v.name}`}
                aria-pressed={v.key === variant}
                onClick={() => goToVariant(v.key)}
                className={clsx(
                  'flex size-6 items-center justify-center rounded-full text-[12px] font-[600]',
                  v.key === variant
                    ? 'bg-white text-black'
                    : 'bg-white/10 hover:bg-white/20'
                )}
              >
                {v.key}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
