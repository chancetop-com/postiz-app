'use strict';
// The database and simulated provider must agree on public IDs and parent edges.
const fb = '100200300400';
const ig = '178955000000001';
const tt = 'tt-openid-mock-1';
const callbackOrigin = 'https://preview.invalid';
const metaScopes = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_read_user_content',
  'pages_manage_engagement',
  'pages_manage_metadata',
  'pages_messaging',
  'instagram_basic',
  'instagram_manage_comments',
  'instagram_manage_messages',
  'instagram_manage_engagement',
];
const tiktokScopes = [
  'message.list.read',
  'message.list.send',
  'message.list.manage',
  'user.account.type',
  'comment.list',
  'comment.list.manage',
  'biz.brand.insights',
];
const media = (file) => 'http://localhost:4200/uploads/ui-preview/' + file;
const image = (file) => ({ type: 'image', url: media(file + '.png') });
const video = (file) => ({
  type: 'video',
  url: media(file + '.mp4'),
  thumbnail: media(file + '.png'),
});
const shop = 'Mock Shop';
const channels = [
  {
    id: 'mockintfacebook01',
    internalId: fb,
    providerIdentifier: 'facebook',
    posts: [
      {
        id: '987654321098765',
        title: '春日出海计划 🌊',
        caption: '春日出海计划 🌊 轻量防风衣新色上架 · Spring launch',
        media: [video('sail-bay')],
        days: 3,
        threads: [
          [
            '20101',
            '林小满',
            '周五之前能送到杭州吗？周末准备去海边。',
            4,
            { likes: 18 },
          ],
          [
            '20102',
            'Iris Chen',
            'Is the shell waterproof or just windproof?',
            78,
            {
              likes: 6,
              liked: true,
              replies: [
                [
                  shop,
                  'It handles light rain. For a downpour we recommend the trail jacket.',
                  61,
                ],
                [
                  'Iris Chen',
                  'Thanks! Can I try both in the Shanghai store?',
                  12,
                ],
              ],
            },
          ],
          [
            '20103',
            '周舟',
            '浅蓝色的 M 码什么时候补货？',
            245,
            {
              handled: true,
              replies: [[shop, '周四下午补货，可以点到货提醒。', 222]],
            },
          ],
          [
            '20104',
            'Shop Deals',
            '加群领券，扫码返现！',
            38,
            { hidden: true, keyword: '扫码返现' },
          ],
          [
            '20105',
            'Leo Yu',
            'Can this fit in a 10L daypack?',
            1660,
            { likes: 42 },
          ],
          [
            '20106',
            'Morgan Lee',
            '衣服背后的反光条夜跑时很实用。',
            131,
            { replies: [[shop, '谢谢反馈！这款在袖口也加了反光条。', 125]] },
          ],
        ],
      },
      {
        id: '987654321098766',
        caption: '线下试穿日 · 周六下午两点，上海门店见！',
        media: [image('coast')],
        days: 2,
        threads: [
          [
            '20201',
            '夏雨',
            '可以带小朋友来吗？',
            67,
            {
              replies: [
                [shop, '可以的，现场有儿童休息区。', 62],
                ['夏雨', '需要预约吗？', 53],
                [shop, '两人以内直接到店就好。', 48],
                ['夏雨', '我们一家三口，怎样登记呢？', 33],
                [shop, '在活动页填写随行人数就行。', 22],
                ['夏雨', '已登记，谢谢！', 14],
              ],
            },
          ],
          ['20202', 'Avery Lin', 'Would love a session in Taipei!', 88],
        ],
      },
      {
        id: '987654321098767',
        caption: '上季清仓 · 活动已结束',
        days: 12,
        muted: true,
        media: [image('ridge')],
        threads: [['20301', 'Noah Chen', '旧款还有库存吗？', 4860]],
      },
      {
        id: '987654321098768',
        caption: '下周预告 · 城市骑行路线征集',
        days: 1,
        media: [image('light')],
        threads: [],
      },
    ],
    mentions: [
      [
        'post',
        'Mira Studio',
        '和 @Mock FB Page 一起拍了这组海边大片，看看你最喜欢哪一张？',
        23,
      ],
      [
        'comment',
        'Leo Yu',
        '这就是上次问的那款外套，@Mock FB Page 可以介绍下尺码吗？',
        145,
      ],
    ],
  },
  {
    id: 'mockintinstagram1',
    internalId: ig,
    providerIdentifier: 'instagram',
    posts: [
      {
        id: '18012345678901234',
        title: 'Winter lookbook',
        caption: 'Winter lookbook · 冬日海岸穿搭，和 @mira 一起去看海 📸',
        media: [image('coast'), image('ridge')],
        days: 2,
        threads: [
          [
            '30101',
            'Nora Kim',
            '这套叠穿太好看了！模特身高和外套尺码是多少？',
            7,
            { likes: 91, liked: true },
          ],
          [
            '30102',
            'Ella Park',
            'Do you ship to Singapore?',
            56,
            {
              replies: [
                [shop, 'Yes! Standard delivery takes 5–7 business days.', 35],
              ],
              handled: true,
            },
          ],
          [
            '30103',
            '露露',
            '有没有这条围巾的近照？',
            75,
            {
              replies: [
                [shop, '第二张是细节图，左右滑动就能看到。', 61],
                ['露露', '灰色款也是羊毛的吗？', 17],
              ],
            },
          ],
          [
            '30104',
            'Flash Promo',
            '扫码返现！私信我领优惠',
            130,
            { hidden: true, keyword: '扫码返现' },
          ],
        ],
      },
      {
        id: '18012345678905678',
        caption: 'Morning routine · 日出前的准备工作 🌅',
        media: [video('light')],
        days: 1,
        threads: [
          [
            '30201',
            'Juno Xu',
            '在山顶等到日出的那一瞬间太美了。',
            36,
            { likes: 23 },
          ],
          ['30202', 'Max Wu', 'Which lens did you use?', 105],
        ],
      },
      {
        id: '18012345678901111',
        caption: '联名拍摄 · 山野手记，主创 @mira.studio',
        media: [image('ridge')],
        days: 6,
        access: 'collaborator',
        threads: [
          [
            '30301',
            'Ana Flores',
            'Love this collaboration! Can you share the trail map?',
            182,
          ],
        ],
      },
      {
        id: '18012345678902222',
        caption: '归档图集 · 秋天的山谷',
        media: [image('dusk-balloon')],
        days: 16,
        muted: true,
        threads: [['30401', 'Cora Mills', '还有这一季的画册吗？', 15120]],
      },
    ],
    mentions: [
      [
        'caption',
        'mira.studio',
        '今天的拍摄搭档是 @mockshop.studio，海风和冬日阳光刚刚好。',
        8,
      ],
      [
        'comment',
        'avery.lin',
        '@mockshop.studio Can I order this colour online?',
        28,
      ],
      ['tag', 'juno.travel', '周末徒步装备清单 · 已标记 @mockshop.studio', 60],
      [
        'comment',
        'noah.chen',
        '@mockshop.studio 收到啦，刚好赶上旅行！',
        189,
        true,
      ],
    ],
  },
];

// Add at the end so old fixture indices and existing moderation state stay stable.
for (const channel of channels) {
  const page = channel.internalId === fb;
  const account = page ? '@Mock FB Page' : '@mockshop.studio';
  const prefix = page ? '205' : '305';
  channel.posts.push({
    id: page ? '987654321098769' : '18012345678903333',
    days: 0.125,
    title: '雪线之下的第一场冬季露营',
    caption:
      '在雪线下，等山头亮起来。冬季轻装清单已经整理好，留言「清单」领取完整装备表。',
    media: [image('snow-camp'), image('coast'), image('light')],
    threads: [
      [
        prefix + '01',
        'mia.lin',
        '想要清单！第一次冬天露营，睡袋要选多少度的？',
        5,
        {
          likes: 8,
          replies: [
            [shop, '清单里有分温度的装备建议，请留意私信。', 4],
            ['mia.lin', '还没收到，能再确认一下吗？', 1],
          ],
        },
      ],
      [
        prefix + '02',
        'Rui',
        '这周末湖边还有营位吗？想订两个相邻的位置。',
        3,
        { likes: 3 },
      ],
      [
        prefix + '03',
        'June Wang',
        '照片太美了，是在哪个营地拍的？',
        38,
        {
          likes: 12,
          liked: true,
          replies: [[shop, '在北坡的白桦林营地，步行十分钟就能到湖边。', 32]],
        },
      ],
    ],
  });
  const reference = {
    id: page ? '9800291' : '18022191',
    media: [image('lake-night')],
  };
  channel.mentions.push(
    [
      page ? 'post' : 'caption',
      'river.lin',
      '湖边的第一晚\n在湖边等到了银河，第一次和家人一起露营。帐篷来自 ' +
        account +
        '。',
      16,
      false,
      reference,
    ],
    [
      'comment',
      '小山慢走',
      '这片营地是 ' + account + ' 家的吗？周末还能预约吗？',
      2,
      false,
      reference,
    ]
  );
}

// Both the platform responses and the local archive use the same TikTok IDs.
const tiktokUsernames = new Map([
  [shop, 'mockshop'],
  ['Lily Xu', 'lily.trails'],
  ['Mo Chen', 'mo.creates'],
]);
const tiktok = {
  id: 'mockinttiktokbus1',
  internalId: tt,
  providerIdentifier: 'tiktok-business',
  posts: [
    {
      id: '7500000000000000001',
      caption: 'Morning light • studio diary',
      days: 1,
      media: [video('light')],
      threads: [
        ['50101', 'Lily Xu', '晨光这段是几点拍的？', 5, { likes: 56 }],
        [
          '50102',
          'Mo Chen',
          '能出一期拍摄花絮吗？',
          24,
          {
            likes: 12,
            replies: [
              [shop, '已经在剪了，周末见！', 20, '50103', 4],
              ['Mo Chen', '期待！记得分享设备清单。', 15, '50104', 5],
            ],
          },
        ],
        [
          '50105',
          'Ari Wu',
          'Does the jacket come in olive?',
          34,
          { likes: 82 },
        ],
      ],
    },
    {
      id: '7500000000000000002',
      caption: 'Our newest collection',
      days: 2,
      media: [video('dusk-balloon')],
      threads: [
        [
          '50201',
          'Drew Park',
          '这件是朋友限定配色吗？',
          43,
          { likes: 28, visibility: 'friends_only' },
        ],
        [
          '50202',
          'Daily Promo',
          '批量广告，限时领取',
          153,
          { hidden: true, keyword: '批量广告' },
        ],
      ],
    },
    {
      id: '7500000000000000003',
      caption: 'Field notes from the coast',
      days: 3,
      media: [video('sail-bay')],
      threads: [
        ['50301', '张可', '海岸步道的起点在哪里呀？', 127, { likes: 29 }],
      ],
    },
  ],
  mentions: [
    {
      type: 'caption',
      postId: '75991001',
      commentId: '',
      author: 'coastal.hike',
      text: '日出穿搭分享 @mockshop',
      age: 86,
      media: [image('light')],
    },
    {
      type: 'comment',
      postId: '75991002',
      commentId: '75991003',
      author: 'Jing Wu',
      text: '@mockshop 这个系列有背包吗？',
      age: 21,
      media: [image('ridge')],
    },
  ],
};

// Only these fixture authors have a public handle. Others exercise the text fallback.
const instagramUsernames = new Map([
  [ig, 'mockshop.studio'],
  ['88030501', 'mia.lin'],
  ['88030101', 'nora.trails'],
]);

function messages(channel, post, now) {
  return post.threads.flatMap(([rootId, name, text, age, flags = {}]) => {
    const replies = flags.replies || [];
    const rows = [[name, text, age], ...replies].map(
      ([author, text, minutes, replyId, likes], index) => {
        const own = author === shop;
        const authorId = own
          ? channel.internalId
          : channel.internalId === tt
          ? 'visitor-' + author
          : '880' + rootId;
        const at = new Date(now - minutes * 60000);
        return {
          platformPostId: post.id,
          platformCommentId: replyId ?? (index ? rootId + '0' + index : rootId),
          parentId: index ? rootId : null,
          rootId,
          text,
          authorId,
          username:
            channel.internalId === tt
              ? tiktokUsernames.get(author)
              : channel.internalId === ig
              ? instagramUsernames.get(authorId)
              : undefined,
          displayName:
            own && channel.internalId !== tt
              ? channel.internalId === fb
                ? 'Mock FB Page'
                : 'mockshop.studio'
              : author,
          authorObservedAt: at,
          publishedAt: at,
          occurredAt: at,
          receivedAt: at,
          ownership: own ? 'channel' : 'visitor',
          origin: own ? 'manual' : 'unknown',
          visibility: flags.hidden ? 'hidden' : flags.visibility || 'public',
          replyCount: index ? 0 : replies.length,
          repliesComplete: true,
          liked: !index && !!flags.liked,
          likeCount: index ? likes || 0 : flags.likes || 0,
          reactionObservedAt: at,
          source: 'webhook',
        };
      }
    );
    const root = rows[0];
    const lastVisitor = rows.findLast((row) => row.ownership === 'visitor');
    if (!flags.hidden)
      root.latestVisitorCommentId = lastVisitor.platformCommentId;
    if (flags.handled) {
      root.handled = true;
      root.handlingChangedAt = rows.at(-1).publishedAt;
    } else root.unhandledSince = root.receivedAt;
    if (flags.keyword) {
      root.matchedKeywords = [flags.keyword];
      root.keywordState = 'hidden';
    }
    return rows;
  });
}
module.exports = {
  // Allow older previews to replace only the original placeholder gallery.
  placeholderGallery: [image('ridge'), image('coast'), image('light')],
  channels,
  tiktok,
  tiktokUsernames,
  callbackOrigin,
  instagramUsernames,
  fb,
  ig,
  tt,
  metaScopes,
  tiktokScopes,
  shop,
  messages,
};
