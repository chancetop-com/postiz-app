// PROTOTYPE (throwaway) — fake data for the DM inbox UI prototype ticket
// (.scratch/direct-message-management/issues/03-dm-inbox-ui-prototype.md).
// Nothing here talks to a real API; window/media facts follow the research
// conclusions in .scratch/direct-message-management/research/04 and 07.

export type DmPlatform = 'facebook' | 'instagram' | 'tiktok';

export interface DmChannel {
  id: string;
  platform: DmPlatform;
  platformLabel: string;
  name: string;
  handle: string;
  // why this channel may appear at all: only channels granted DM permission
  note: string;
  // whether user-profile fields (locale/timezone/gender) may be shown:
  // only when the corresponding permissions were granted at connect
  profileFieldsGranted?: boolean;
  // OPTIONAL capability: Human Agent feature approved/enabled for the app.
  // May well not be applied for / granted — absent means expired Meta
  // windows are read-only (no human reply, automation still blocked);
  // when true, expired-window human sends carry the HUMAN_AGENT tag.
  humanAgent?: boolean;
  // first-backfill state (demo): 'syncing' shows the sync-in-progress
  // banner; undefined = idle/done (incl. genuinely empty)
  syncState?: 'syncing' | 'failed';
  // fake channel avatar tile (stands in for the connected account picture)
  tileBg: string;
  tileFg: string;
}

export type DmWindow =
  | { kind: 'meta_open'; remainingLabel: string }
  | { kind: 'meta_ad'; remainingLabel: string }
  | { kind: 'meta_expired_human'; remainingLabel: string }
  | {
      kind: 'tiktok_initial';
      used: number;
      limit: number;
      remainingLabel: string;
    }
  | { kind: 'tiktok_active'; remainingLabel: string }
  | {
      kind: 'tiktok_inactive';
      used: number;
      limit: number;
      remainingLabel: string;
    };

export interface DmMessage {
  id: string;
  from: 'user' | 'me';
  kind: 'text' | 'image' | 'video' | 'audio' | 'template' | 'share_post' | 'expired' | 'sticker' | 'file' | 'other' | 'fallback';
  text?: string;
  caption?: string;
  duration?: string;
  quote?: string;
  reactions?: string[];
  templateTitle?: string;
  templateSubtitle?: string;
  templateButtons?: string[];
  time: string;
  // outbound receipt shown under own bubbles
  status?: string;
  quickReplies?: string[];
  postbackPayload?: string;
  templateImage?: boolean;
  // local object URL for files picked in the prototype picker (not uploaded)
  localUrl?: string;
  sizeLabel?: string;
  // Meta marketing message marker (marketing_message_id present)
  marketing?: boolean;
  // Instagram story reply context (reply_to.story in the webhook; the
  // story media itself is never archived — only its URL/id are kept and
  // it expires, after which the card shows a placeholder)
  storyId?: string;
  storyLabel?: string;
  storyExpired?: boolean;
  // sent by a DM automation rule instead of a human
  automation?: string;
  // system line inside the thread (e.g. automation fired)
  systemNote?: string;
}

// A saved quick template: classic Send API structured templates are
// assembled at send time (no Meta-side pre-registration), so the product
// stores reusable payloads per channel in its own library.
export interface DmSavedTemplate {
  id: string;
  channelId: string;
  name: string;
  typeLabel: string;
  templateImage?: boolean;
  templateTitle: string;
  templateSubtitle?: string;
  templateButtons: string[];
  // button kind/destination kept so the library editor can re-open a
  // saved template with its buttons intact (bubble only shows titles)
  templateButtonDetails?: DmTemplateButtonDraft[];
}

export type DmTemplateKind = 'generic' | 'button' | 'media';

export interface DmTemplateButtonDraft {
  title: string;
  kind: 'url' | 'postback';
  value: string;
}

export const DM_TEMPLATE_KIND_LABELS: Record<DmTemplateKind, string> = {
  generic: '商品卡',
  button: '按钮消息',
  media: '图文卡',
};

// Request to open the independent template library page (owned by the
// prototype root, like the automation config preview).
export interface DmTemplateEditorRequest {
  channelId: string;
  mode: 'new' | 'manage';
  templateId?: string;
}

export interface DmConversation {
  id: string;
  channelId: string;
  userName: string;
  handle: string;
  initials: string;
  color: string;
  unread: number;
  preview: string;
  time: string;
  tags: string[];
  // sender profile fields (shown only when channel has the permission)
  profile?: { locale?: string; timezone?: string; gender?: string };
  // sender avatar (only populated when BAUPA/equivalent permission granted;
  // otherwise the UI renders the initial tile)
  avatarUrl?: string;
  // TikTok follow relation (affects whether quota tiers apply)
  followRelation?: 'mutual' | 'non_mutual';
  // platform folder (Meta inbox/requests/spam); undefined = inbox.
  // TikTok has no folders: its stranger-first-contact maps to requests.
  folder?: 'inbox' | 'requests' | 'spam';
  source: string;
  window: DmWindow;
  // TikTok only: capabilities/IMAGE_SEND for this conversation
  imageCapable?: boolean;
  messages: DmMessage[];
}

export const PROTO_CHANNELS: DmChannel[] = [
  {
    id: 'fb-page',
    platform: 'facebook',
    platformLabel: 'Facebook Page',
    name: '山野咖啡',
    handle: 'facebook.com/wildcoffee',
    note: '消息权限已授予',
    profileFieldsGranted: true,
    humanAgent: true,
    tileBg: '#F6C453',
    tileFg: '#7A4A00',
  },
  {
    id: 'ig-fb',
    platform: 'instagram',
    platformLabel: 'Instagram · Facebook 登录',
    name: '山野咖啡',
    handle: '@wildcoffee.co',
    note: '消息权限已授予',
    // demo: Human Agent feature not applied/granted for this channel
    humanAgent: false,
    tileBg: '#D62976',
    tileFg: '#FFFFFF',
  },
  {
    id: 'ig-ig',
    platform: 'instagram',
    platformLabel: 'Instagram · Instagram 登录',
    name: '山野咖啡主理人',
    handle: '@wildcoffee',
    note: '消息权限已授予',
    humanAgent: true,
    // demo: first backfill still running for this channel
    syncState: 'syncing',
    tileBg: '#833AB4',
    tileFg: '#FFFFFF',
  },
  {
    id: 'tiktok-biz',
    platform: 'tiktok',
    platformLabel: 'TikTok Business',
    name: '山野咖啡官方',
    handle: '@wildcoffee.tok',
    note: 'Business Messaging 准入已通过',
    tileBg: '#161823',
    tileFg: '#FFFFFF',
  },
];

export const PROTO_CONVERSATIONS: DmConversation[] = [
  {
    id: 'mia',
    channelId: 'fb-page',
    userName: '小满',
    handle: 'Mia Chen',
    initials: '满',
    color: '#e76624',
    unread: 2,
    preview: '那我直接下单两袋可以吗？',
    time: '10:24',
    tags: ['新客', '高意向'],
    profile: { locale: '美国', timezone: '太平洋时间', gender: '女' },
    avatarUrl:
      'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="%23e76624"/><circle cx="48" cy="38" r="18" fill="%23ffffff" opacity="0.85"/><rect x="24" y="60" width="48" height="28" rx="14" fill="%23ffffff" opacity="0.85"/></svg>',
    source: '主页私信进入',
    window: { kind: 'meta_open', remainingLabel: '剩余 14 小时 22 分' },
    messages: [
      {
        id: 'expired-video',
        from: 'user',
        kind: 'expired',
        caption: '探店视频.mp4',
        time: '上个月',
      },
      {
        id: 'm1',
        from: 'user',
        kind: 'text',
        text: '你好，请问埃塞俄比亚的豆子还新鲜吗？上次买的那袋已经喝完了，想再囤一点。',
        time: '10:02',
      },
      {
        id: 'm2',
        from: 'me',
        kind: 'text',
        text: '您好，刚到了一批新产季的耶加雪菲，烘焙日期就在这周，香气很好。我发您看看？',
        quickReplies: ['查看新产季豆种', '直接下单两袋'],
        time: '10:05',
        status: '对方已读',
        reactions: ['❤️'],
      },
      {
        id: 'm3',
        from: 'user',
        kind: 'image',
        caption: '这是上次那袋的图片，色泽很均匀',
        time: '10:09',
      },
      {
        id: 'm4',
        from: 'user',
        kind: 'text',
        quote: '刚到了一批新产季的耶加雪菲',
        text: '哦就是这个！我中午下单可以今天发吗？',
        time: '10:12',
      },
      {
        id: 'm5',
        from: 'me',
        kind: 'template',
        templateTitle: '耶加雪菲 · 水洗处理',
        templateSubtitle: '花香与柑橘调性 · 227g · ¥68',
        templateButtons: ['查看详情', '立即下单'],
        time: '10:18',
        status: '已送达',
      },
      {
        id: 'm6',
        from: 'user',
        kind: 'text',
        text: '那我直接下单两袋可以吗？',
        time: '10:24',
      },
    ],
  },
  {
    id: 'ajie',
    channelId: 'tiktok-biz',
    userName: '阿杰',
    handle: '@ajie.kicks',
    initials: '杰',
    color: '#338ced',
    unread: 1,
    preview: '多少钱一袋？包邮吗',
    time: '09:41',
    tags: ['咨询中'],
    followRelation: 'non_mutual',
    source: 'TikTok 私信进入',
    window: {
      kind: 'tiktok_initial',
      used: 3,
      limit: 10,
      remainingLabel: '48 小时内',
    },
    imageCapable: true,
    messages: [
      {
        id: 't1',
        from: 'user',
        kind: 'text',
        text: '主播还在吗，想问下你们那款深烘的豆子',
        time: '09:12',
      },
      {
        id: 'm-auto',
        from: 'me',
        kind: 'text',
        text: '您好，欢迎来到山野咖啡！深烘拼配正在售卖中，有什么想了解的直接问我～',
        time: '09:12',
        status: '已送达',
        automation: '欢迎语规则',
      },
      {
        id: 't2',
        from: 'user',
        kind: 'text',
        text: '多少钱一袋？包邮吗',
        time: '09:41',
      },
      {
        id: 't3',
        from: 'me',
        kind: 'image',
        caption: '深烘拼配装袋图（该会话支持图片）',
        time: '09:43',
        status: '已送达',
      },
      {
        id: 't-sticker',
        from: 'user',
        kind: 'sticker',
        text: '🧸',
        time: '09:44',
      },
      {
        id: 't-other',
        from: 'user',
        kind: 'other',
        caption: '引用了一条消息',
        time: '09:45',
      },
    ],
  },
  {
    id: 'lena',
    channelId: 'ig-fb',
    userName: 'Lena',
    handle: '@lena.coffee',
    initials: 'L',
    color: '#7c3aed',
    unread: 0,
    preview: '刚看到你们快拍的磨豆机特价，还能下单吗？',
    time: '昨天',
    tags: ['售后'],
    source: 'Instagram 私信进入',
    window: { kind: 'meta_expired_human', remainingLabel: '剩余 6 天' },
    messages: [
      {
        id: 'l1',
        from: 'user',
        kind: 'text',
        text: 'Hi, the grinder I bought last week makes a strange noise, could you check?',
        time: '昨天 15:20',
      },
      {
        id: 'l2',
        from: 'me',
        kind: 'text',
        text: '您好，方便拍一下机器运转时的声音吗？我帮您判断一下是不是豆仓没卡紧。',
        time: '昨天 15:26',
        status: '已送达',
      },
      {
        id: 'l3',
        from: 'user',
        kind: 'audio',
        duration: '0:12',
        caption: '由用户发送的语音消息',
        time: '昨天 15:31',
      },
      {
        id: 'l4',
        from: 'user',
        kind: 'text',
        text: '好的，谢谢你的回复！我试试看',
        time: '昨天 15:40',
      },
      {
        id: 'l-story-expired',
        from: 'user',
        kind: 'text',
        text: '刚看到你们快拍的磨豆机特价，还能下单吗？',
        storyId: 'story-grinder-sale',
        storyLabel: '磨豆机限时特价快拍',
        storyExpired: true,
        time: '昨天 16:02',
      },
    ],
  },
  {
    id: 'aqiang',
    channelId: 'fb-page',
    userName: '阿强',
    handle: 'Qiang Wu',
    initials: '强',
    color: '#0f766e',
    unread: 1,
    preview: '上次买的挂耳咖啡机漏水，能维修吗？',
    time: '昨天',
    tags: ['售后'],
    source: 'Facebook Page 私信进入',
    window: { kind: 'meta_expired_human', remainingLabel: '剩余 3 天' },
    messages: [
      {
        id: 'q1',
        from: 'user',
        kind: 'text',
        text: '上次买的挂耳咖啡机漏水，能维修吗？',
        time: '昨天 11:20',
      },
      {
        id: 'q2',
        from: 'me',
        kind: 'text',
        text: '可以维修，我先为您登记，师傅明早联系您。',
        time: '昨天 11:26',
        status: '已送达',
      },
      {
        id: 'q3',
        from: 'user',
        kind: 'text',
        text: '好，那我等师傅电话，谢谢。',
        time: '昨天 11:30',
      },
    ],
  },
  {
    id: 'laozhou',
    channelId: 'tiktok-biz',
    userName: '老周',
    handle: '@laozhou.home',
    initials: '周',
    color: '#0a8a5f',
    unread: 0,
    preview: '我再想想，晚点回你',
    time: '周一',
    tags: ['已搁置'],
    followRelation: 'non_mutual',
    source: 'TikTok 私信进入',
    window: {
      kind: 'tiktok_inactive',
      used: 3,
      limit: 3,
      remainingLabel: '静默期额度已用完',
    },
    imageCapable: false,
    messages: [
      {
        id: 'z1',
        from: 'user',
        kind: 'text',
        text: '你们这款挂耳咖啡有大包装吗？',
        time: '周一 11:03',
      },
      {
        id: 'z2',
        from: 'me',
        kind: 'text',
        text: '有的，12 盒装的更划算，我把商品发您看看。',
        time: '周一 11:10',
        status: '已送达',
      },
      {
        id: 'z3',
        from: 'me',
        kind: 'share_post',
        caption: '山野咖啡｜挂耳咖啡测评（官方帖）',
        time: '周一 11:11',
        status: '已送达',
      },
      {
        id: 'z4',
        from: 'user',
        kind: 'text',
        text: '我再想想，晚点回你',
        time: '周一 11:20',
      },
    ],
  },
  {
    id: 'xiaochen',
    channelId: 'fb-page',
    userName: '游客小陈',
    handle: 'Xiaochen Liu',
    initials: '陈',
    color: '#d28e05',
    unread: 1,
    preview: '广告里那款冰美式套餐还有吗',
    time: '昨天',
    tags: ['广告进入', '新客'],
    folder: 'requests',
    profile: { locale: '美国', timezone: '东部时间' },
    avatarUrl:
      'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="%23d28e05"/><circle cx="48" cy="38" r="18" fill="%23ffffff" opacity="0.85"/><rect x="24" y="60" width="48" height="28" rx="14" fill="%23ffffff" opacity="0.85"/></svg>',
    source: 'Click-to-Messenger 广告',
    window: { kind: 'meta_ad', remainingLabel: '剩余 5 天 3 小时' },
    messages: [
      {
        id: 'a1',
        from: 'me',
        kind: 'text',
        text: '欢迎来到山野咖啡！您是看到我们的广告过来的吧，今天下单咖啡豆可享包邮。',
        quickReplies: ['查看冰美式套餐', '预约到店'],
        time: '昨天 20:01',
        status: '已送达',
        automation: '广告欢迎流',
      },
      {
        id: 'a2',
        from: 'user',
        kind: 'video',
        duration: '0:32',
        caption: '用户分享的探店视频',
        time: '昨天 20:14',
      },
      {
        id: 'a3',
        from: 'user',
        kind: 'text',
        text: '广告里那款冰美式套餐还有吗',
        time: '昨天 20:15',
        marketing: true,
      },
    ],
  },
  {
    id: 'sofia',
    channelId: 'ig-ig',
    userName: 'Sofia',
    handle: '@sofia.bakes',
    initials: 'S',
    color: '#e24d8b',
    unread: 0,
    preview: '下周的课我报名了！',
    time: '周日',
    tags: ['已下单'],
    source: 'Instagram 私信进入',
    window: { kind: 'meta_open', remainingLabel: '剩余 3 小时 05 分' },
    messages: [
      {
        id: 's-getstarted',
        from: 'user',
        kind: 'text',
        text: '通过主页「开始咨询」进来',
        postbackPayload: 'GET_STARTED_WELCOME',
        time: '周日 13:00',
      },
      {
        id: 's-story',
        from: 'user',
        kind: 'text',
        text: '这期体验课是几点开始呀？',
        storyId: 'story-pour-over-class',
        storyLabel: '周六手冲体验课快拍',
        time: '周日 13:01',
      },
      {
        id: 's1',
        from: 'user',
        kind: 'text',
        text: '想报名下周六的手冲体验课，请问还有名额吗？',
        time: '周日 13:02',
      },
      {
        id: 's2',
        from: 'me',
        kind: 'text',
        text: '还有 2 个名额，我帮您留位，课前一天会再提醒您。',
        time: '周日 13:08',
        status: '对方已读',
      },
      {
        id: 's3',
        from: 'user',
        kind: 'text',
        text: '下周的课我报名了！',
        time: '周日 13:12',
      },
      {
        id: 's-fallback',
        from: 'user',
        kind: 'fallback',
        text: 'https://example.com/share/abc123',
        caption: '分享的链接',
        time: '周日 13:15',
      },
    ],
  },
  {
    id: 'kiki',
    channelId: 'tiktok-biz',
    userName: 'Kiki',
    handle: '@kiki.daily',
    initials: 'K',
    color: '#0891b2',
    unread: 0,
    preview: '好的收到，谢谢！',
    time: '周六',
    tags: ['咨询中'],
    followRelation: 'mutual',
    source: 'TikTok 评论转私信',
    window: { kind: 'tiktok_active', remainingLabel: '用户回复后 48 小时内' },
    imageCapable: true,
    messages: [
      {
        id: 'k1',
        from: 'user',
        kind: 'text',
        text: '请问你们门店在哪里呀，周末去打卡',
        time: '周六 10:00',
      },
      {
        id: 'k2',
        from: 'me',
        kind: 'text',
        text: '我们在市中心的花园路 88 号，周末 9 点开门，可以直接过来。',
        time: '周六 10:06',
        status: '已送达',
      },
      {
        id: 'k3',
        from: 'user',
        kind: 'text',
        text: '好的收到，谢谢！',
        time: '周六 10:20',
      },
      {
        id: 'k-qa',
        from: 'me',
        kind: 'template',
        templateImage: false,
        templateTitle: '要帮您留一份现磨的吗？',
        templateSubtitle: '周末门店现磨体验 · 免费试喝',
        templateButtons: ['要，帮我留', '不用了'],
        time: '周六 10:21',
        status: '已送达',
      },
    ],
  },
];

export interface DmAutomationRule {
  id: string;
  name: string;
  trigger: string;
  scope: string;
  on: boolean;
}

export const PROTO_AUTOMATIONS: DmAutomationRule[] = [
  {
    id: 'r1',
    name: '新会话欢迎语',
    trigger: '用户首次发来私信时发送',
    scope: '全部可用渠道',
    on: true,
  },
  {
    id: 'r2',
    name: '关键词「价格」自动回复',
    trigger: '消息包含「价格」时发送报价说明',
    scope: 'Facebook Page / Instagram',
    on: true,
  },
  {
    id: 'r3',
    name: '关键词「营业时间」自动回复',
    trigger: '消息包含「营业时间」时发送门店时间',
    scope: 'TikTok',
    on: false,
  },
];

export const channelOf = (conv: DmConversation): DmChannel =>
  PROTO_CHANNELS.find((c) => c.id === conv.channelId) || PROTO_CHANNELS[0];

export const allTags = (): string[] =>
  Array.from(new Set(PROTO_CONVERSATIONS.flatMap((c) => c.tags)));
