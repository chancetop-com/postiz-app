// PROTOTYPE (throwaway) — in-memory store for the DM inbox prototype.
//
// The prototype has two pages (list -> detail). This module-level store
// keeps fake sends/tags alive across client-side navigation between them.
// Nothing is persisted: a hard reload resets everything, by design.
import {
  DmMessage,
  DmSavedTemplate,
  PROTO_CONVERSATIONS,
} from './dm.prototype.data';

export interface DmStoreState {
  messagesById: Record<string, DmMessage[]>;
  tagsById: Record<string, string[]>;
  selectedId: string;
  noChannels: boolean;
  olderExhausted: Record<string, boolean>;
  unreadById: Record<string, number>;
  savedTemplates: DmSavedTemplate[];
}

const initialState: DmStoreState = {
  messagesById: Object.fromEntries(
    PROTO_CONVERSATIONS.map((c) => [c.id, c.messages])
  ),
  tagsById: Object.fromEntries(
    PROTO_CONVERSATIONS.map((c) => [c.id, [...c.tags]])
  ),
  selectedId: PROTO_CONVERSATIONS[0].id,
  noChannels: false,
  olderExhausted: {},
  unreadById: Object.fromEntries(
    PROTO_CONVERSATIONS.map((c) => [c.id, c.unread])
  ),
  savedTemplates: [
    {
      id: 'proto-tpl-seed-1',
      channelId: 'fb-page',
      name: '新产季商品卡',
      typeLabel: '商品卡',
      templateImage: true,
      templateTitle: '新产季 · 耶加雪菲',
      templateSubtitle: '花香与柑橘调性 · 227g · ¥68',
      templateButtons: ['查看详情', '立即下单'],
      templateButtonDetails: [
        { title: '查看详情', kind: 'url', value: '' },
        { title: '立即下单', kind: 'postback', value: 'ORDER_YJG' },
      ],
    },
    {
      id: 'proto-tpl-seed-2',
      channelId: 'fb-page',
      name: '周末体验课',
      typeLabel: '按钮消息',
      templateImage: false,
      templateTitle: '周末门店有手冲体验课，点下面报名 👇',
      templateButtons: ['立即报名', '查看时间表'],
    },
    {
      id: 'proto-tpl-seed-3',
      channelId: 'ig-fb',
      name: '门店新品图文卡',
      typeLabel: '图文卡',
      templateImage: true,
      templateTitle: '门店新品上市',
      templateSubtitle: '本周限定 · 到店试饮',
      templateButtons: ['导航到店'],
    },
  ],
};

let state: DmStoreState = initialState;
const listeners = new Set<() => void>();
let sendSeq = 0;
let tplSeq = 0;

const emit = () => {
  listeners.forEach((cb) => cb());
};

export const subscribeDmStore = (cb: () => void): (() => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

export const getDmStoreSnapshot = (): DmStoreState => state;

export const dmStoreActions = {
  select(id: string) {
    if (state.selectedId === id) return;
    state = { ...state, selectedId: id };
    emit();
  },
  setNoChannels(noChannels: boolean) {
    if (state.noChannels === noChannels) return;
    state = { ...state, noChannels };
    emit();
  },
  send(convId: string, text: string) {
    sendSeq += 1;
    const msg: DmMessage = {
      id: `proto-send-${sendSeq}`,
      from: 'me',
      kind: 'text',
      text,
      time: '刚刚',
      status: '已发送（原型，未真实发送）',
    };
    state = {
      ...state,
      messagesById: {
        ...state.messagesById,
        [convId]: [...(state.messagesById[convId] || []), msg],
      },
    };
    emit();
  },
  markSeen(convId: string) {
    if (!state.unreadById[convId]) return;
    state = {
      ...state,
      unreadById: { ...state.unreadById, [convId]: 0 },
    };
    emit();
  },
  react(convId: string, msgId: string, emoji: string) {
    const list = state.messagesById[convId] || [];
    const next = list.map((m) => {
      if (m.id !== msgId) return m;
      const reactions = m.reactions || [];
      return {
        ...m,
        reactions: reactions.includes(emoji)
          ? reactions.filter((r) => r !== emoji)
          : [...reactions, emoji],
      };
    });
    state = {
      ...state,
      messagesById: { ...state.messagesById, [convId]: next },
    };
    emit();
  },
  sendMedia(
    convId: string,
    media: Partial<DmMessage> & { kind: DmMessage['kind'] }
  ) {
    sendSeq += 1;
    const msg: DmMessage = {
      id: `proto-media-${sendSeq}`,
      from: 'me',
      time: '刚刚',
      status: '已发送（原型，未真实发送）',
      ...media,
    };
    state = {
      ...state,
      messagesById: {
        ...state.messagesById,
        [convId]: [...(state.messagesById[convId] || []), msg],
      },
    };
    emit();
  },
  postback(convId: string, text: string, payload?: string) {
    sendSeq += 1;
    const msg: DmMessage = {
      id: `proto-postback-${sendSeq}`,
      from: 'user',
      kind: 'text',
      text,
      postbackPayload: payload,
      time: '刚刚',
    };
    state = {
      ...state,
      messagesById: {
        ...state.messagesById,
        [convId]: [...(state.messagesById[convId] || []), msg],
      },
    };
    emit();
  },
  loadOlder(convId: string) {
    if (state.olderExhausted[convId]) return;
    const older: DmMessage[] = [
      {
        id: `proto-older-${convId}-1`,
        from: 'user',
        kind: 'text',
        text: '之前在帖子下面问过，这边私信再确认一下来意。',
        time: '更早',
      },
      {
        id: `proto-older-${convId}-2`,
        from: 'me',
        kind: 'text',
        text: '您好，这边收到了，马上为您处理，请稍等。',
        time: '更早',
        status: '对方已读',
      },
      {
        id: `proto-older-${convId}-3`,
        from: 'user',
        kind: 'text',
        text: '好的，谢谢。',
        time: '更早',
      },
    ];
    state = {
      ...state,
      messagesById: {
        ...state.messagesById,
        [convId]: [...older, ...(state.messagesById[convId] || [])],
      },
      olderExhausted: { ...state.olderExhausted, [convId]: true },
    };
    emit();
  },
  saveSavedTemplate(tpl: Omit<DmSavedTemplate, 'id'>): string {
    tplSeq += 1;
    const id = `proto-tpl-${tplSeq}`;
    state = {
      ...state,
      savedTemplates: [...state.savedTemplates, { ...tpl, id }],
    };
    emit();
    return id;
  },
  updateSavedTemplate(id: string, tpl: Omit<DmSavedTemplate, 'id'>) {
    state = {
      ...state,
      savedTemplates: state.savedTemplates.map((t) =>
        t.id === id ? { ...tpl, id } : t
      ),
    };
    emit();
  },
  deleteSavedTemplate(id: string) {
    state = {
      ...state,
      savedTemplates: state.savedTemplates.filter((t) => t.id !== id),
    };
    emit();
  },
  addTag(convId: string, tag: string) {
    const current = state.tagsById[convId] || [];
    if (current.includes(tag)) return;
    state = {
      ...state,
      tagsById: { ...state.tagsById, [convId]: [...current, tag] },
    };
    emit();
  },
};
