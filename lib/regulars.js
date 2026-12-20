// 网友常客 + 主页 + 关注（0.26，代号 F）。
//
// 用户要的：贴吧、小红书、暗格上回帖的人里有一批老面孔，几帖刷下来能看到同一个人又来了、说话还是那副样子；
// 点评论区、帖子上的网名能进这个人的主页（网名、签名、他发过的帖、他留过的言），能加好友、能关注；
// 关注的人发了新帖（暗格楼主出了下一回）进通知。
//
// 做法：
//   · 每个聊天一份常客名单，头一回用到时用词库拼出来（不花模型），存在 cs.regulars 里，以后不变。
//     普通板块（贴吧、小红书共用）一份，暗格一份（暗格的更下流，只有男的）。
//     男的照 oily-netizen.js 那一套是油腻下头男（每人固定一种油腻的路子、一个爱盯的地方、一句口头禅）；
//     女的照 net-stance.js：对他一见钟情那一段由回帖的提示词交代，这里只给口气和爱聊什么。
//   · 回帖的提示词里交一段"这几个常客"（castLine）：六成左右的回帖人从这里出，其余现起。
//     接在 oily-netizen.js 的 oilyReplyRules / oilyFeedLine（贴吧、小红书刷帖和他叫她发的帖下面）、
//     darkforum-api.js 的 rulesBlock（暗格所有回帖）、feed-reply.js（他在帖子下面说了一句以后的回复）。
//   · 主页的东西都从存着的帖子和回复里汇总（profileOf），不花模型。
//
// 接口（别人会调的）：
//   bind(getter)                          index.js 启动时调一次：getter() → { cs, userName, friends }（friends = 这个聊天里加了好友的网友联系人）
//   castLine({ platform, mode, heat, n, cs?, userName?, friends? }) → 给模型的一段字（'' = 不用）
//        platform: 'forum'|'xhs'|'dark'；mode: 'replies'（一帖下面的回复）| 'feed'（一次刷几帖，含回复）
//   roster(cs) → { feed: [...], dark: [...] }        名单（没有就现拼）
//   find(cs, nick) → 常客 | null
//   follow(cs, nick, on, { platform }) / isFollowing(cs, nick) / follows(cs)
//   notePosted(cs, post, platform) → 通知 id | ''   有人发了新帖时调：发帖的是他关注的人就 Notify.push 一条
//   profileOf(cs, nick, { contacts, userName }) → 主页要显示的东西（lib/apps/profile.js 画）
//   friendNote(reg, platform) → 一句话：加了好友以后并进他档案的"他在网上回帖是什么样"
//
// 存在 cs 里的字段：
//   cs.regulars   = { v: 1, seed, feed: [常客], dark: [常客] }
//        常客 = { nick, gender: '男'|'女', board: 'feed'|'dark', voice, likes, habit, word, sign, w（多常来，1–5）}
//   cs.follows    = { [网名]: { platform, since（故事时间 stamp）, last（最近一帖的 stamp）} }
//   cs.followSeen = [postId, …]  已经通知过的帖（最多留 300 个）
//
// 不 import 酒馆的东西，node 能直接跑。

import { OILY_WORDS } from './oily-netizen.js';
import { setCastProvider } from './oily-netizen.js';
import { womenOf } from './dark-facts.js';
import { stamp as clockStamp } from './clock.js';
import { push as notifyPush } from './notify.js';
import { cut } from './text-safe.js';

const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// ───────────────────────── 拼名单用的词 ─────────────────────────

// 网名：真人随手起的（外号、拼音、英文名加数字、乱打的一串字、带个表情），几种路子掺着
const NICK_MALE = ['老王不在家', '夜猫子阿强', '秃头程序员', '摸鱼大师兄', '东北老铁666', '胖虎本虎', '下班就躺平', '铁柱不吃香菜', '大刘爱吃肉', '社畜一枚', '二狗子来了', '阿伟没死', '中年油腻男', '修车的老张', '跑外卖的小李', '保安大叔', '单身三十年', '路过的老司机', '城南小飞', '包工头老陈', '戒色第一天', '摸摸头', '深夜放毒'];
const NICK_FEMALE = ['小鹿乱撞', '芋圆奶茶', '是只猫呀', 'momo酱', '晚风很甜', '喵了个咪', '一颗柠檬🍋', '甜甜不甜', '不吃早饭', '桃桃乌龙', '小熊软糖', '今天也要瘦', '温柔的风', 'Cherry_77', 'Lily0520', '睡不醒的兔', '奶盖多一点', '鹿鹿鹿', '橘子汽水', '早睡早起'];
const NICK_DARK = ['老汉推车', '夜间冲浪者', '爱看人妻', '绿帽收藏家', '纯爱战士（假）', '专业鉴图', '柜子里的人', '黑丝控老李', '深夜不睡', '只看不说', '楼下保安', '精尽人亡', '老司机带带我', '原图私我', '潜水十年', '隔壁老王本王', '撸到天亮', '人妻杀手', '屌丝逆袭中', '纸巾批发', '坐等更新', '路过的大叔', '小区门卫', '不正经的老张', '想当她内裤'];
const EN = ['Kevin', 'Jason', 'Tony', 'Leo', 'Eric', 'Allen', 'Jack', 'Mike', 'Sam', 'Ray', 'Alex', 'Frank'];
const EN_F = ['Lily', 'Cherry', 'Amy', 'Vivi', 'Coco', 'Nana', 'Yuki', 'Mia', 'Luna', 'Ivy', 'Kiki', 'Zoe'];
const PINYIN = ['zhangwei', 'laoli', 'xiaoqiang', 'dazhuang', 'wangbo', 'liuyang', 'chenhao', 'zhaolei', 'sunpeng', 'huangjie'];
const PINYIN_F = ['xiaoyu', 'tingting', 'jingjing', 'linlin', 'yaoyao', 'xinxin', 'lulu', 'mengmeng', 'qianqian', 'yueyue'];
const MESS = ['asdfg', 'qwer', 'zxcv', 'hjkl', 'aaa', 'jjjj'];
const EMOJI_M = ['🍆', '🤤', '🥵', '🐷', '🦌', '🍌'];
const EMOJI_F = ['🌸', '🍓', '🐱', '🍑', '✨', '🌙'];

// 男的口气（普通板块）：照 oily-netizen.js 回帖规则里那几种腔调，一人固定一种
const VOICE_MALE = [
    '急吼吼的，一句话带好几个感叹号，话没说完就发出去',
    '慢悠悠地品，拖长音、带波浪号，爱说"啧啧啧~"',
    '猥琐地自言自语，像说给自己听，一个词重复两遍',
    '阴湿装客气，"冒昧问一下""打扰了"开头，拿问句往下流里引',
    '爱给人打分、挑毛病，"脸挡着扣一分"这类',
    '老司机口气，什么都懂，爱科普"这一看就是……"',
    '爱显摆自己，有车有房、一晚五次挂在嘴边',
    '舔狗，见了女的就叫老婆，"老婆我来了"',
    '东北口音，"老铁""整""贼"挂在嘴边',
    '一口一个"宝宝""宝贝"，黏糊得发腻',
    '话少，常常只发几个字',
    '爱抬杠，先酸两句再说自己也想要',
    '中年油腻大叔腔，自称"叔叔我""哥哥我"',
    '假装正经，先说"这种不该发"，下一句就讨原图',
    '句尾爱挂🤤🥵💦这类表情',
    '张口就问同城吗、能约吗、多少钱一晚',
];
// 暗格的口气：更下流
const VOICE_DARK = [
    '开口就骂，骚货、母狗换着叫，越骂越来劲',
    '意淫自己怎么操她，说得一步一步的',
    '追连载的老面孔，每回都来，爱拿她跟前几回比',
    '求教程党，老问楼主是怎么搭上的、怎么摸的',
    '认图党，爱猜她是做哪一行的、在哪个城市',
    '只讨原图、讨无码、讨视频，别的不说',
    '专笑她男人，"她老公知道吗""接盘侠"挂在嘴边',
    '自称爸爸，叫她喊爸爸',
    '爱起哄说几个人一起轮她',
    '阴湿地问细节：她叫没叫、夹得紧不紧、射在哪了',
    '撸了就报数，"第三发了"这类',
    '假客气，叫楼主大佬、求带一个',
    '急吼吼的，满屏感叹号和"啊啊啊"',
    '慢悠悠地品，挑一张照片说上一大段',
    '中年油腻大叔腔，自称"叔叔我"，黏糊又下流',
    '爱打分，从奶子到腿挨个打',
];
// 女的口气（普通板块）
const VOICE_FEMALE = [
    '甜，爱用"呀""啦"和小表情',
    '毒舌闺蜜腔，夸人也带刺',
    '酸溜溜的，夸完补一句"P过吧"',
    '爱问链接、问哪儿买的',
    '温柔姐姐腔，爱叫人"宝"',
    '话痨，一条回好几句',
    '冷淡，几个字就走',
    '活泼搞怪，爱玩梗',
    '自来熟，见谁都叫"姐妹"',
    '害羞，说一半就"算了不说了"',
];
// 爱盯哪儿（男的，普通板块）
const LIKES_MALE = ['她的腿和丝袜', '她的脚', '奶子和领口', '屁股和腰窝', '人妻少妇那股味道', '制服（护士、空姐、OL）', '素颜、邻家那一型', '熟女', '锁骨和肩膀', '嘴唇', '紧身的衣服', '她穿的内衣', '腰和小肚子', '大腿根'];
// 暗格
const LIKES_DARK = ['内射和流出来的精液', '口交、吞精', '后入、屁股上的巴掌印', '她男人不知道的那一层', '在外面露出', '调教、叫主人', '人妻偷吃', '奶子和奶头', '小穴和阴毛', '肛交', '颜射', '事后她瘫着的样子', '高潮翻白眼', '丝袜被撕开', '她穿着上班那一身被干'];
// 女的爱聊什么
const LIKES_FEMALE = ['穿搭', '美妆', '健身', '探店吃喝', '追剧', '养猫', '旅游拍照', '感情话题', '八卦吃瓜', '做饭'];
// 口头禅
const WORD_MALE = ['啧啧', '嘿嘿', '懂的都懂', '这谁受得了', '嘶哈嘶哈', '（狗头）', '老婆~', '好家伙', '绝了', '哥哥我', '求原图', '已存'];
const WORD_FEMALE = ['呜呜', '姐妹', '笑死', '哈哈哈哈', '啊啊啊', '真的会谢', '蹲', '绝绝子', '好家伙', '冲'];
const WORD_DARK = ['已存', '坐等更新', '楼主牛逼', '这谁受得了', '求无码', '懂的都懂', '嘿嘿', '啧啧'];
// 签名（主页上显示）
const SIGN_MALE = ['有车有房 私信必回', '人生苦短 及时行乐', '老实人 只看不说', '坐标本地 可约饭', '专注看图二十年', '单身 求介绍', '下班就躺', '别问 问就是在搬砖', '谁还不是个宝宝', '每天都想谈恋爱'];
const SIGN_FEMALE = ['今天也要好好吃饭', '爱自己是终身浪漫的开始', '晒猫狂魔', '健身打卡中', '穿搭博主（自封）', '只吃瓜不说话', '慢慢来 比较快', '不熬夜（假的）'];
const SIGN_DARK = ['只收藏不说话', '原图私', '追更中', '纯路人', '老司机 带带新人', '每天一冲', '不约 只看', '楼主们辛苦了', '本人已婚 勿扰（狗头）', '看完就删（并没有）'];

const SIZE = { feedMale: 15, feedFemale: 10, dark: 24 };
// 名单的版本：2 = 女的用女的英文名、拼音，网名底子不重（12-20 实测改）。版本不对的名单头一回用到时重拼
const VERSION = 2;

// ───────────────────────── 拼名单 ─────────────────────────

function rng(seed) {
    let a = (Number(seed) >>> 0) || 1;
    return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hashStr = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

function shuffled(list, r) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
}

/** 拼一个网名：一半从手写的里拿，一半现拼（英文名加数字、拼音加年份、乱打的、带表情）。 */
function makeNick(r, kind, taken) {
    const hand = kind === 'female' ? NICK_FEMALE : kind === 'dark' ? NICK_DARK : NICK_MALE;
    const emo = kind === 'female' ? EMOJI_F : EMOJI_M;
    const en = kind === 'female' ? EN_F : EN;
    const py = kind === 'female' ? PINYIN_F : PINYIN;
    // taken 里记的是"底子"（去掉数字、下划线、表情以后的那一截）：不出 Kevin_4319 和 Kevin4318 这样只差几个数的两个人
    const base = (s) => String(s).replace(/[\d_]+/g, '').replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '');
    for (let k = 0; k < 60; k++) {
        const t = r();
        let n;
        const h = hand[Math.floor(r() * hand.length)];
        if (t < 0.55) n = h;
        else if (t < 0.68) n = `${en[Math.floor(r() * en.length)]}${r() < 0.5 ? '_' : ''}${Math.floor(r() * 9000) + 10}`;
        else if (t < 0.8) n = `${py[Math.floor(r() * py.length)]}${1975 + Math.floor(r() * 30)}`;
        else if (t < 0.9) n = `${MESS[Math.floor(r() * MESS.length)]}${Math.floor(r() * 999)}`;
        else n = `${emo[Math.floor(r() * emo.length)]}${h}`;
        if (!taken.has(base(n))) { taken.add(base(n)); return n; }
    }
    const n = `网友${Math.floor(r() * 90000) + 10000}`;
    taken.add(n);
    return n;
}

function build(seed) {
    const r = rng(seed);
    const taken = new Set();
    const W = OILY_WORDS || {};
    const habits = [...(W.OILY_A || []), ...(W.OILY_B || [])];
    const wank = W.WANK || [];
    const insults = W.INSULTS || [];
    // 多常来：几个特别常来的（5），一批常来的，剩下偶尔来的
    const weightAt = (i, total) => (i < Math.ceil(total * 0.2) ? 5 : i < Math.ceil(total * 0.55) ? 3 : 1);
    const make = (count, kind) => {
        const voices = shuffled(kind === 'female' ? VOICE_FEMALE : kind === 'dark' ? VOICE_DARK : VOICE_MALE, r);
        const likes = shuffled(kind === 'female' ? LIKES_FEMALE : kind === 'dark' ? LIKES_DARK : LIKES_MALE, r);
        const words = shuffled(kind === 'female' ? WORD_FEMALE : kind === 'dark' ? [...WORD_DARK, ...wank] : WORD_MALE, r);
        const signs = kind === 'female' ? SIGN_FEMALE : kind === 'dark' ? SIGN_DARK : SIGN_MALE;
        const hs = shuffled(habits, r);
        const out = [];
        for (let i = 0; i < count; i++) {
            const reg = {
                nick: makeNick(r, kind, taken),
                gender: kind === 'female' ? '女' : '男',
                board: kind === 'dark' ? 'dark' : 'feed',
                voice: voices[i % voices.length],
                likes: likes[i % likes.length],
                word: words[i % words.length],
                sign: signs[Math.floor(r() * signs.length)],
                w: weightAt(i, count),
            };
            if (kind === 'male' && hs.length) reg.habit = hs[i % hs.length];
            if (kind === 'dark' && insults.length) reg.habit = `骂她用「${insults[Math.floor(r() * insults.length)]}」这一路`;
            out.push(reg);
        }
        return out;
    };
    return {
        v: VERSION, seed,
        feed: [...make(SIZE.feedMale, 'male'), ...make(SIZE.feedFemale, 'female')],
        dark: make(SIZE.dark, 'dark'),
    };
}

/** 这个聊天的常客名单（没有就现拼一份存进 cs）。 */
export function roster(cs) {
    if (!cs) return { feed: [], dark: [] };
    const R = cs.regulars;
    if (!R || R.v !== VERSION || !Array.isArray(R.feed) || !Array.isArray(R.dark)) {
        cs.regulars = build(Math.floor(Math.random() * 2 ** 31) + 1);
    }
    return cs.regulars;
}

/** 按网名找常客（两份名单都找）。 */
export function find(cs, nick) {
    if (!cs || !nick) return null;
    const R = roster(cs);
    return R.feed.find(x => x.nick === nick) || R.dark.find(x => x.nick === nick) || null;
}

// ───────────────────────── 交给模型的那一段 ─────────────────────────

let getter = null;
/** index.js 启动时调一次：getter() → { cs, userName, friends }。 */
export function bind(fn) { getter = typeof fn === 'function' ? fn : null; }
function current() {
    try { return getter ? getter() : null; } catch { return null; }
}

/** 按多常来、关没关注挑 n 个（不放回）。 */
export function pickCast(cs, { board = 'feed', n = 6, heat = '', avoid = [] } = {}) {
    const R = roster(cs);
    const fol = follows(cs);
    const skip = new Set(avoid.filter(Boolean));
    let pool = (board === 'dark' ? R.dark : R.feed).filter(x => !skip.has(x.nick));
    if (!pool.length) return [];
    // 照片露得多的帖下面几乎全是男的：女的最多一个
    const menOnly = board === 'dark' || heat === 'lewd';
    const fewWomen = heat === 'spicy';
    const out = [];
    const take = (list, k) => {
        const bag = list.filter(x => !out.includes(x));
        for (let i = 0; i < k && bag.length; i++) {
            const ws = bag.map(x => (x.w || 1) * (fol[x.nick] ? 3 : 1));
            let t = Math.random() * ws.reduce((a, b) => a + b, 0);
            let j = 0;
            while (j < bag.length - 1 && (t -= ws[j]) > 0) j++;
            out.push(bag.splice(j, 1)[0]);
        }
    };
    const men = pool.filter(x => x.gender === '男');
    const women = pool.filter(x => x.gender === '女');
    if (menOnly) take(men, n);
    else {
        const kw = fewWomen ? Math.min(1, women.length) : Math.min(women.length, Math.round(n * 0.4));
        take(women, kw);
        take(men, n - out.length);
    }
    return out.sort(() => Math.random() - 0.5);
}

/** 一个常客写成一行。 */
function describe(reg, { friend = null, userName = '' } = {}) {
    const parts = [`「${reg.nick}」${reg.gender}`, `口气：${reg.voice}`];
    parts.push(reg.gender === '女' ? `爱聊：${reg.likes}` : `爱盯：${reg.likes}`);
    if (reg.habit) parts.push(`老一套：${reg.habit}`);
    parts.push(`口头禅"${reg.word}"（三四条里带一回）`);
    let line = parts.join('｜');
    if (friend && userName) line += `｜就是 ${userName} 加了好友的 ${friend.name}，认得 ${userName}`;
    return line;
}

/**
 * 回帖的提示词里"这几个常客"那一段。
 * @param {object} o
 * @param {'forum'|'xhs'|'dark'|'moments'} o.platform
 * @param {'replies'|'feed'} [o.mode] replies = 一帖下面的回复；feed = 一次刷出几帖、回复跟着帖子一起写
 * @param {string} [o.heat] oily-netizen.js 的 postHeat：lewd / spicy / plain
 * @param {number} [o.n] 交几个常客给模型
 * @param {string[]} [o.avoid] 不交的网名（楼主自己这类）
 * @returns {string} 以"- "开头的几行；没有 cs 或是朋友圈时返回 ''
 */
export function castLine({ platform = 'forum', mode = 'replies', heat = '', n = 0, avoid = [], cs = null, userName = '', friends = null } = {}) {
    if (platform === 'moments') return '';
    const ctx = cs ? { cs, userName, friends: friends || [] } : current();
    if (!ctx?.cs) return '';
    const board = platform === 'dark' ? 'dark' : 'feed';
    const k = n || (mode === 'feed' ? 10 : 6);
    const fr = Array.isArray(ctx.friends) ? ctx.friends : [];
    // 他自己在暗格上的网名、加了好友的人的真名不当常客交出去
    const skip = [...avoid, ctx.cs.darkNick || ''];
    const regs = pickCast(ctx.cs, { board, n: k, heat, avoid: skip });
    if (!regs.length) return '';
    const uname = ctx.userName || userName || '';
    // 加了好友的常客认得他：只在贴吧、小红书（他用真名回帖）；暗格上他用的是匿名网名，谁也不知道是他
    const lines = regs.map(r => `  · ${describe(r, { friend: mode === 'replies' && board === 'feed' ? fr.find(c => c?.netData?.nick === r.nick && !c.netStranger) : null, userName: uname })}`);
    const where = board === 'dark' ? '这个论坛' : platform === 'xhs' ? '小红书这一片' : '这个吧';
    const head = mode === 'feed'
        ? `- ${where}有一批常来的老面孔（常客）。这几帖的回复里六成左右是他们说的（十条里六条上下，别的四条是现起网名的新面孔）：从下面挑跟每一帖对得上的人，网名一字不差照抄；同一个常客可以在好几帖下面出现，口气、爱盯的地方、口头禅每回都一样（照他那一行）。其余的回复现起网名，不跟常客重名。`
        : `- ${where}有一批常来的老面孔（常客）。这回回帖的人里六成左右是他们（十条里六条上下，别的是现起网名的新面孔）：从下面挑跟这一帖对得上的人，网名一字不差照抄；他们在哪一帖下面说话都是同一副口气、盯同样的地方、说同样的口头禅（照各人那一行）。其余的回帖人现起网名，不跟常客重名。别处说"这些网名用过了、回过了，不要再用"的那一条，不管常客：常客可以接着来。`;
    // 12-20 实测：男常客的"老一套"（叫老婆、夸腿）在猫、食堂、图书馆的帖下面也照说。只在女的晒自己的帖下面用
    let tail = board === 'feed'
        ? `\n- 男常客"爱盯""老一套"那两样只用在女的发的、图里是她自己的帖下面；吃的、风景、猫狗、东西、男的发的帖下面，他像平常网友那样接着帖子说事，只有口气照他那一行。`
        : '';
    if (mode === 'feed' && board === 'feed' && Math.random() < 0.6) {
        // 一次刷几帖：有一帖是常客自己发的（关注了的优先），他主页上才有帖
        const fol = follows(ctx.cs);
        const mine = regs.filter(r => fol[r.nick]);
        const poster = (mine.length && Math.random() < 0.7 ? mine : regs)[Math.floor(Math.random() * (mine.length && Math.random() < 0.7 ? mine.length : regs.length))] || regs[0];
        tail += `\n- 这几帖里有一帖是常客「${poster.nick}」自己发的（author 照抄这个网名，gender 写${poster.gender}）：发的东西合他的口气和爱${poster.gender === '女' ? '聊' : '盯'}的东西，是平常能发在这里的帖。`;
    }
    return `${head}\n${lines.join('\n')}${tail}`;
}

// oily-netizen.js 的回帖规则自己带上这一段（那边不 import 这里，免得两个文件互相 import）
setCastProvider((o) => castLine(o));

// ───────────────────────── 关注 ─────────────────────────

/** 关注的人：{ [网名]: { platform, since, last } }。 */
export function follows(cs) {
    if (!cs) return {};
    if (!cs.follows || typeof cs.follows !== 'object' || Array.isArray(cs.follows)) cs.follows = {};
    return cs.follows;
}
export const isFollowing = (cs, nick) => !!(nick && follows(cs)[nick]);

/** 关注 / 取消关注。返回现在关没关注。 */
export function follow(cs, nick, on = true, { platform = '' } = {}) {
    if (!cs || !nick) return false;
    const F = follows(cs);
    if (on) {
        if (!F[nick]) F[nick] = { platform, since: clockStamp(cs), last: 0 };
        // 关注之前他已经发过的帖不再通知
        for (const p of postsOf(cs, nick)) markSeen(cs, p.id);
        return true;
    }
    delete F[nick];
    return false;
}

function markSeen(cs, id) {
    if (!id) return;
    if (!Array.isArray(cs.followSeen)) cs.followSeen = [];
    if (!cs.followSeen.includes(id)) cs.followSeen.push(id);
    if (cs.followSeen.length > 300) cs.followSeen.splice(0, cs.followSeen.length - 300);
}

const APP_OF = { dark: 'darkforum', forum: 'forum', xhs: 'xhs', moments: 'moments' };
const PF_ZH = { dark: '暗格', forum: '贴吧', xhs: '小红书', moments: '朋友圈' };
const posterOf = (platform, p) => String((platform === 'xhs' ? p?.user : platform === 'moments' ? (p?.authorName || p?.from) : p?.author) || '');

/**
 * 有人发了新帖：发帖的是他关注的人，就放一条通知（同一帖只放一次）。他自己发的、他叫她发的不算。
 * 调用的地方：暗格刷帖（index.js 的 handleDarkRefresh）、暗格楼主发帖（lib/dark-offer.js）、贴吧和小红书刷帖。
 * @returns {string} 通知 id；没放返回 ''
 */
export function notePosted(cs, post, platform = 'dark') {
    try {
        if (!cs || !post?.id) return '';
        if (post.from === 'user' || post.kind === 'user') return '';
        const nick = posterOf(platform, post);
        if (!nick || !isFollowing(cs, nick)) return '';
        if (Array.isArray(cs.followSeen) && cs.followSeen.includes(post.id)) return '';
        markSeen(cs, post.id);
        const F = follows(cs);
        F[nick].last = clockStamp(cs);
        const n = Number(post.series?.n) || 0;
        const women = Array.isArray(post.women) && post.women.length ? post.women : (post.woman ? [post.woman] : []);
        const title = platform === 'dark' && n > 1
            ? `你关注的「${nick}」更新了第 ${n} 回`
            : `你关注的「${nick}」发了新帖`;
        const text = `${PF_ZH[platform] || ''}《${cut(flat(post.title || post.content || post.body || ''), 30)}》${platform === 'dark' && women.length ? `（${women.join('、')}）` : ''}`;
        return notifyPush(cs, { kind: 'follow', title, text, open: { app: APP_OF[platform] || platform, postId: post.id } });
    } catch (e) {
        console.warn('[smart-phone] 关注通知没放成', e);
        return '';
    }
}

/** 一次刷出来好几帖：挨个过一遍。返回放了几条。 */
export function notePostedAll(cs, posts, platform) {
    let k = 0;
    for (const p of (Array.isArray(posts) ? posts : [])) if (notePosted(cs, p, platform)) k++;
    return k;
}

// ───────────────────────── 主页 ─────────────────────────

const LISTS = [['forum', 'forum', 'replies'], ['xhs', 'xhs', 'comments'], ['dark', 'darkForum', 'replies'], ['moments', 'moments', 'comments']];
const replyAuthor = (platform, r) => String((platform === 'xhs' ? r?.user : platform === 'moments' ? (r?.authorName || r?.from) : r?.author) || '');
const replyText = (platform, r) => String((platform === 'xhs' ? r?.text : r?.content) || '');

/** 这个网名发的帖（各板块，从早到晚）。 */
function postsOf(cs, nick) {
    const out = [];
    for (const [pf, key] of LISTS) {
        for (const p of (Array.isArray(cs?.[key]) ? cs[key] : [])) {
            if (p && p.from !== 'user' && p.kind !== 'user' && posterOf(pf, p) === nick) out.push({ ...p, _pf: pf });
        }
    }
    return out;
}

/**
 * 主页上显示的东西，全从存着的帖子和回复里汇总。
 * @param {object} cs
 * @param {string} nick
 * @param {object} [o]
 * @param {object[]} [o.contacts] 这个聊天里网上认识的联系人（找"加没加好友"）
 * @returns {{nick, gender, sign, regular, boards:string[], posts:object[], comments:object[], friend, stranger, following:boolean, selfOf:string, series:object[], fans:number}}
 */
export function profileOf(cs, nick, { contacts = [] } = {}) {
    const reg = find(cs, nick);
    const posts = postsOf(cs, nick).map(p => ({
        platform: p._pf, id: p.id,
        title: flat(p.title || '') || cut(flat(p.content || p.body || ''), 24),
        preview: cut(flat(p.content || p.body || ''), 70),
        time: p.time || '', date: p.date || '',
        n: Number(p.series?.n) || 0,
        women: Array.isArray(p.women) && p.women.length ? p.women : (p.woman ? [p.woman] : []),
        kind: p.kind || '', self: !!p.selfPosted || p.kind === 'her', woman: p.woman || '',
        replies: (p.replies || p.comments || []).length,
        gender: p.gender || '',
    })).reverse();
    const comments = [];
    for (const [pf, key, field] of LISTS) {
        for (const p of (Array.isArray(cs?.[key]) ? cs[key] : [])) {
            for (const r of (Array.isArray(p?.[field]) ? p[field] : [])) {
                if (!r || r.from === 'user' || replyAuthor(pf, r) !== nick || r.isUpdate) continue;
                comments.push({
                    platform: pf, postId: p.id,
                    postTitle: cut(flat(p.title || p.content || p.body || ''), 24),
                    postBy: posterOf(pf, p),
                    content: cut(flat(replyText(pf, r)), 120),
                    time: r.time || '', op: !!r.isOp,
                });
            }
        }
    }
    comments.reverse();
    const boards = [...new Set([...posts.map(p => p.platform), ...comments.map(c => c.platform)])].map(pf => PF_ZH[pf]).filter(Boolean);
    const mine = (contacts || []).filter(c => c?.net && c.netData?.nick === nick);
    const friend = mine.find(c => !c.netStranger) || null;
    const stranger = mine.find(c => c.netStranger) || null;
    const gender = reg?.gender || friend?.netData?.gender || posts.find(p => p.gender)?.gender || (posts.some(p => p.platform === 'dark' && p.kind === 'npc') ? '男' : '');
    const h = hashStr(nick);
    const signs = reg ? null : (posts.some(p => p.platform === 'dark') || comments.some(c => c.platform === 'dark') ? SIGN_DARK : gender === '女' ? SIGN_FEMALE : SIGN_MALE);
    const darkSeries = posts.some(p => p.platform === 'dark' && p.kind === 'npc') ? womenOf(cs, nick).map(w => ({ name: w.name, n: w.n })) : [];
    return {
        nick, gender,
        sign: reg?.sign || signs[h % signs.length],
        regular: reg,
        boards,
        posts, comments,
        friend, stranger,
        following: isFollowing(cs, nick),
        selfOf: posts.find(p => p.self)?.woman || '',
        series: darkSeries,
        fans: 30 + (h % 900) + (reg ? reg.w * 120 : 0),
    };
}

/** 加了好友以后并进他档案的一句：他在网上回帖是什么样（私聊里还是这个人）。 */
export function friendNote(reg, platform = '', userName = '他') {
    if (!reg) return '';
    const P = reg.board === 'dark' ? '暗格' : (PF_ZH[platform] || '网上');
    const ta = reg.gender === '女' ? '她' : '他';
    return `${ta}是${P}上常来回帖的老面孔「${reg.nick}」：回帖的口气${reg.voice}，爱${reg.gender === '女' ? '聊' : '盯'}${reg.likes}${reg.habit ? `，${reg.habit}` : ''}，口头禅"${reg.word}"（偶尔带一回）。私聊里还是这个人、这副口气；对 ${userName} 本人怎么称呼照上面的，不拿回帖时叫别人的叫法叫他。`;
}
