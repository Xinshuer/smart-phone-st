// 帖子之外的几样来往（0.22.0）：
//   · 网友：在论坛、小红书的帖子里私信发帖的人，认识以后她/他有自己的档案、性格、长相，跟卡里的固定角色分开放；
//   · 把帖子转给她看：问她怎么看，或者拿给照片里的她本人看；
//   · 帖子、评论里的图是什么：写成一句话给回帖的模型看（原来回帖的人"看不见图"）；
//   · 她自己用小号在论坛上发私房照（刷帖时有一定机会刷到）。
// 这里只有写提示词、解析结果的部分，不碰界面和状态。
import { callPhoneApi } from './phone-api.js';
import { cut } from './text-safe.js';
import { oilyReplyRules, oilyManProfile, oilyManGroupLine, OILY_MAN_AGE, OILY_MAN_LOOK, OILY_MAN_FALLBACK } from './oily-netizen.js';
import { netWomanStance, netManStance } from './net-stance.js';   // 网友怎么对他：私聊、帖子下面共用（代理 B）
import { isDarkOp, opGroupProfile } from './dark-group.js';      // 暗格楼主进群（代理 E）
import * as NetRace from './net-race.js';                         // 网友的族裔（v27-R）

const clean = (s, n) => cut(String(s || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim(), n);
const attr = (s) => String(s || '').replace(/["<>]/g, '').replace(/\s+/g, ' ').trim();
import * as StoryClock from './clock.js';   // v27-T 故事时间，不跟现实走
function nowHHMM() { return StoryClock.hhmm(StoryClock.current()); }
function parseJson(resp, kind = 'object') {
    if (!resp) return null;
    try {
        const m = kind === 'array' ? resp.match(/\[[\s\S]*\]/) : resp.match(/\{[\s\S]*\}/);
        return m ? JSON.parse(m[0]) : null;
    } catch (e) {
        console.warn('[smart-phone] JSON 没解析出来：', e);
        return null;
    }
}

// ───────────────────────── 图里是什么 ─────────────────────────

/** pic 标签上的一个属性。 */
export function picAttr(tag, name) {
    const m = String(tag || '').match(new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i'));
    return m ? m[1] : '';
}

/** 给一张图配一个 pic 标签（相册里现拍的、她自己发的）。 */
export function buildPicTag({ subject = '', outfit = '', pose = '', zh = '', tags = '', n = '', hide = '' } = {}) {
    const parts = [];
    if (subject) parts.push(`SUBJECT="${attr(subject).slice(0, 30)}"`);
    parts.push(`outfit="${attr(outfit)}"`);
    if (pose) parts.push(`pose="${attr(pose)}"`);
    if (hide) parts.push(`hide="${attr(hide)}"`);
    if (zh) parts.push(`zh="${attr(zh).slice(0, 80)}"`);
    parts.push(`n="${attr(n) || Date.now().toString(36) + Math.random().toString(36).slice(2, 6)}"`, `prompt="${attr(tags)}"`);
    return `<pic ${parts.join(' ')}/>`;
}

const TAG_ZH = [
    [/mirror selfie/, '对镜自拍'], [/selfie/, '自拍'], [/completely nude|(?<![a-z])nude(?![a-z])|naked/, '全裸'], [/topless|breasts out/, '露着奶子'],
    [/underwear only|lingerie|(?<![a-z])bra(?![a-z])/, '只穿内衣'], [/spread legs|m legs|spread pussy/, '张着腿'], [/(?<![a-z])pussy(?![a-z])/, '露着小穴'],
    [/fellatio|oral/, '口交'], [/paizuri/, '乳交'], [/cowgirl|girl on top/, '女上位'], [/doggystyle|sex from behind/, '后入'], [/missionary/, '正常位'],
    [/(?<![a-z])anal(?![a-z])/, '肛交'], [/cumdrip|cum in pussy|creampie/, '小穴流着精液'], [/cum on face|facial/, '脸上是精液'], [/after sex/, '事后'],
    [/skirt lift|dress lift|shirt lift|clothes lift/, '撩着衣服'], [/swimsuit|bikini/, '泳装'], [/sportswear|sports bra|yoga pants|gym/, '运动装'],
    [/food|meal|dessert|cake|coffee|drink/, '吃的喝的'], [/scenery|landscape|cityscape|sky|mountain|beach|ocean/, '风景'], [/no humans|still life|object focus/, '没有人，拍的是东西'],
    [/(?<![a-z])cat(?![a-z])|(?<![a-z])dog(?![a-z])|animal/, '宠物'], [/1boy|hetero|penis/, '有个男人在里面'],
];
// 画图用的词里跟"图上看得见什么"无关的：人数、画质、取景、拿手机这些
const PLAIN_TAG = /^(\d(girl|boy|woman|man)s?|solo|(mirror )?selfie|holding (cell ?)?phone|(amateur |candid )?photo|candid|realistic|photorealistic|masterpiece|best quality|high ?res|absurdres|indoors?|outdoors?|from front|(medium|close|long|cowboy) shot|upper body|looking at viewer|mature female|single view|handheld photo|slightly blurry)$/;
/** 一个 pic 标签里画的是什么（中文一句）。maxTags：画面里的东西最多带几个词。 */
export function describePicTag(tag, maxTags = 12) {
    const zh = picAttr(tag, 'zh');
    const subj = picAttr(tag, 'SUBJECT') || picAttr(tag, 'SUBJECTS');
    const tags = String(picAttr(tag, 'prompt') || '').toLowerCase();
    const bar = picAttr(tag, 'hide') === 'bar' ? '（眼睛打着黑条）' : '';
    let what = zh;
    if (!what) {
        const hits = TAG_ZH.filter(([re]) => re.test(tags)).map(x => x[1]).slice(0, 5);
        // 12-18 真机上看到：短信里的图只中了"自拍"一个词，回帖的人只知道"是张自拍"，穿什么、在哪儿、什么姿势都不知道，
        // 就自己编（"背景那个插座歪了"）。认出来的词后面一律带上画面里的东西（画图用的英文词，去掉跟画面无关的）。
        const scene = tags.split(',').map(t => t.trim()).filter(t => t && !PLAIN_TAG.test(t)).slice(0, maxTags);
        what = [hits.join('、'), scene.length ? `画面里有：${scene.join(', ')}` : ''].filter(Boolean).join('；');
    }
    const who = subj ? `${subj} 的照片` : (/no humans|still life|scenery|food/.test(tags) ? '一张图' : '一张照片');
    return `${who}${what ? '——' + what : ''}${bar}`;
}

/**
 * 一组图（地址或 pic 标签）写成几行中文，给回帖、回话的模型看。
 * @param {string[]} images
 * @param {(url:string)=>string|null} lookup 图片地址 → 当初画它的 pic 标签（查不到返回 null）
 */
export function describeImages(images, lookup = () => null, max = 9) {
    const list = (Array.isArray(images) ? images : []).filter(Boolean).slice(0, max);
    if (!list.length) return '';
    // 图多的时候每张少带几个词，整段不至于太长
    const maxTags = list.length <= 2 ? 14 : list.length <= 4 ? 9 : 6;
    return list.map((it, i) => {
        const tag = /^<pic\b/i.test(String(it).trim()) ? it : lookup(it);
        return `图${i + 1}：${tag ? describePicTag(tag, maxTags) : '一张照片（看不出细节，照帖子正文里写的理解）'}`;
    }).join('；');
}

// ───────────────────────── 网友 ─────────────────────────

const PLATFORM_ZH = { forum: '贴吧', xhs: '小红书', dark: '匿名论坛', moments: '朋友圈' };

// 模型没给长相时兜底：按名字配一套
const HAIR_C = ['black hair', 'dark brown hair', 'brown hair', 'light brown hair', 'black hair', 'dark brown hair'];
const HAIR_L = ['long hair', 'very long hair', 'medium hair', 'short hair', 'long hair'];
const HAIR_S = ['straight hair', 'wavy hair', 'ponytail', 'bob cut', 'hair bun', 'curly hair', 'low ponytail'];
const EYES = ['black eyes', 'brown eyes', 'dark brown eyes'];
const BODY = ['slim, narrow waist, long legs', 'curvy, wide hips, thick thighs', 'petite, slim', 'tall female, long legs, narrow waist', 'voluptuous, wide hips'];
const BUST = ['medium breasts', 'large breasts', 'large breasts', 'huge breasts', 'small breasts'];
function hash(s) { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
export function fallbackLook(name, male = false) {
    const h = (k, arr) => arr[hash(`${name}|${k}`) % arr.length];
    // 男的是油腻下头男（oily-netizen.js）：长相也照那个样子配
    if (male) return `1boy, ${h('hc', HAIR_C)}, short hair, ${h('e', EYES)}, ${h('oily', OILY_MAN_FALLBACK)}`;
    return `1girl, ${h('hc', HAIR_C)}, ${h('hl', HAIR_L)}, ${h('hs', HAIR_S)}, ${h('e', EYES)}, ${h('bu', BUST)}, ${h('bo', BODY)}`;
}

// 胸的大小五档，跟杯数对着
const BUST_TAGS = ['small breasts', 'medium breasts', 'large breasts', 'huge breasts', 'gigantic breasts'];
const bustTierOfCup = (cup) => { const i = String(cup).toUpperCase().charCodeAt(0) - 65; return i <= 1 ? 0 : i <= 3 ? 1 : i <= 6 ? 2 : i <= 9 ? 3 : 4; };
/**
 * 模型写的长相 tag 跟卡里的规定对不上时，照规定改过来（只管规定里写了下限的几样）：
 *   "F 杯起" → 胸不小于 large breasts；"腰 58 以下" → 带上 narrow waist；"臀 94 以上" → 带上 wide hips。
 */
export function fitLookToRule(look, rule) {
    let tags = String(look || '').split(',').map(t => t.trim()).filter(Boolean);
    const cup = (String(rule).match(/([A-Z])\s*(?:罩)?杯\s*(?:起|以上|往上|及以上)/i) || [])[1];
    if (cup) {
        const min = bustTierOfCup(cup);
        const at = tags.findIndex(t => BUST_TAGS.includes(t) || t === 'flat chest');
        const have = at < 0 ? -1 : Math.max(0, BUST_TAGS.indexOf(tags[at]));
        if (at < 0) tags.push(BUST_TAGS[min]);
        else if (have < min) tags[at] = BUST_TAGS[min];
    }
    if (/腰\s*围?\s*\d{2}\s*(?:以下|以内)/.test(rule) && !tags.some(t => /narrow waist|slim waist/.test(t))) tags.push('narrow waist');
    const hip = parseInt((String(rule).match(/臀\s*围?\s*(\d{2,3})\s*(?:以上|往上|起)/) || [])[1], 10);
    if (hip >= 90 && !tags.some(t => /wide hips|huge ass|large ass|big ass/.test(t))) tags.push('wide hips');
    // 规定要大胸宽臀的，"娇小、平、瘦小"这类跟它顶着的词拿掉
    if (cup && bustTierOfCup(cup) >= 2) tags = tags.filter(t => !/^(petite|flat chest|small breasts|medium breasts|skinny)$/.test(t));
    return [...new Set(tags)].join(', ');
}

/**
 * 照一帖的内容，把发帖的这个人设计出来（用户要私信他/她）。
 * @param {object} p
 * @param {{title?:string, content:string, author:string, gender?:string}} p.post
 * @param {'forum'|'xhs'} p.platform
 * @param {string} p.userName
 * @param {string} [p.world] 这个世界的底子（裁短的）
 * @param {string[]} [p.taken] 已经有人用了的名字
 * @param {string} [p.npcRule] 卡里管"新出场的女人"的那几行（岁数、身高、身材、阴毛、起名），见 worldbook.js 的 getNpcBodyRule
 * @returns {Promise<object|null>} {name, nick, gender, age, job, persona, talk, life, stance, figure, look, nude, race}
 */
// race（v27-R，lib/net-race.js 的 netRaceFor 定的）：这个人是哪里人；给了就照它起名、写长相，空的照旧让模型照这个世界写
// anon（代号 X 加）：暗格上加的，这个人只知道他的网名、不知道他是谁（lib/anon-name.js）
export async function generateNetFriend({ post, platform, userName, world = '', taken = [], npcRule = '', attitude = '', race = '', anon = false }) {
    const P = PLATFORM_ZH[platform] || '网上';
    const ruleBlock = npcRule ? `
这张卡对新出场的女人有规定。发帖的是女人时，她的岁数、身高、身材、阴毛、起名都照它来（规定里要挑一型的，照她的职业和性格挑一型）：
${npcRule}
` : '';
    const sysMsg = `${userName} 在${P}上刷到一帖，给发帖的这个人发了好友申请，对方通过了。照帖子的内容和口气，把发帖的这个人设计出来：一个有名有姓、有自己日子的成年人。只返回 JSON，不写别的字。
${world ? `\n这个世界的底子（起名、职业、说话的习惯照它来）：\n${clean(world, 1500)}\n` : ''}${ruleBlock}${attitude ? `\n这张卡对新出场的女人"她怎么对 ${userName}"有规定（写的是当面遇到，放到网上聊天里也照这个来）：\n${clean(attitude, 700)}\n` : ''}
要写的栏：
- name：真名。照这个世界的起名习惯；不跟这些名字重：${taken.slice(0, 80).join('、') || '（无）'}
- gender：男 或 女。${post.gender ? `这一帖的发帖人是${post.gender}的。` : '帖子里看得出来的照帖子；看不出来的，十个里七个是女的。'}
- age：岁数，整数。${npcRule ? '女的照上面的规定，不小于 20' : '女的 20 到 45'}；男的 ${OILY_MAN_AGE[0]} 到 ${OILY_MAN_AGE[1]}
- job：做什么的，一句
- jobTitle：职业的叫法，两到六个字（护士、外贸业务员、健身教练、大三学生），跟 job 对得上
- persona：性格，两三个词
- talk：打字的习惯，一句（爱用什么语气词、标点、表情，句子长还是短）
- life：现状，两三句：住哪儿、感情状况（单身、有对象、结了婚里挑一个）、最近在烦什么或者高兴什么。跟这一帖的内容对得上。
- stance：通过好友申请以后，${anon ? `这个人只知道他在暗格上的网名 ${userName}，不知道他的真名、家世和身份，也没看过他的主页（档案里不写"知道了他是谁""知道他是谁家的少爷"这类话）` : `这个人点开了 ${userName} 的主页，知道了他是谁`}。女的：对他一见钟情${attitude ? '（照上面"她怎么对他"的规定）' : ''}，写她动了心以后在聊天里是什么样子，照她的性格一两句（话多还是话少、敢不敢主动找他、害羞的时候怎么打字）。男的：他是网上那种油腻下头男，巴结他、羡慕得发酸，说话半句不离他身边那些女人（可他一个都不认识，得缠着他介绍、讨照片）。写他怎么巴结他、怎么把话拐到他的女人身上、怎么开口讨照片，照他的性格一两句。
${npcRule ? '- figure：（女的才写）身材，中文一句：身高多少、几杯、腰臀多少、最突出的是哪里。照上面的规定。\n' : ''}- look：长相，英文 danbooru tag 一串：发色、头发长短、发型、眼睛颜色、肤色、身高体型、（女的）胸的大小、腰、屁股、腿。例：black hair, long hair, wavy hair, brown eyes, pale skin, tall female, large breasts, narrow waist, long legs。女的以 1girl 开头。${OILY_MAN_LOOK}。${npcRule ? `女的身材那几个 tag 要跟 figure 写的对上：胸按杯数写（C、D 是 medium breasts，E 到 G 是 large breasts，H 到 J 是 huge breasts，K 往上是 gigantic breasts），腰细写 narrow waist，屁股大写 wide hips、huge ass，腿粗写 thick thighs，个子高写 tall female、long legs，有腹肌写 abs、toned。` : ''}
- nude：（女的才写）私处的 tag：乳头乳晕的颜色大小、阴毛${npcRule ? '（有没有阴毛照上面的规定：没有写 hairless pussy，有写 female pubic hair）' : ''}。例：pink nipples, small areolae, female pubic hair
- race：族裔，照这个世界写（中国人、日本人、美国白人……）
${race ? NetRace.raceLine(race, { role: 'profile' }) + '\n' : ''}
只返回 JSON：{"name":"","gender":"","age":0,"job":"","jobTitle":"","persona":"","talk":"","life":"","stance":"",${npcRule ? '"figure":"",' : ''}"look":"","nude":"","race":""}`;
    const prompt = `${P}上的这一帖（发帖人的网名：${clean(post.author, 30)}）：\n${post.title ? clean(post.title, 60) + '\n' : ''}${clean(post.content, 500)}`;
    const resp = await callPhoneApi(prompt, sysMsg, { temperature: 0.95, maxTokens: 32000, noHead: false });
    const j = parseJson(resp);
    if (!j || !j.name) return null;
    // 插件给定了性别（帖子上记着的、来加好友的男网友）就照给的，模型写的只在没给的时候用
    const male = /男/.test(String(post.gender || j.gender || ''));
    let age = parseInt(j.age, 10) || 0;
    if (age < 20 || age > 55) age = 20 + (hash(j.name) % 16);
    // 男网友是中年的油腻下头男（oily-netizen.js 的 OILY_MAN_AGE）
    if (male && (age < OILY_MAN_AGE[0] || age > OILY_MAN_AGE[1])) age = OILY_MAN_AGE[0] + (hash(j.name) % (OILY_MAN_AGE[1] - OILY_MAN_AGE[0] + 1));
    let look = String(j.look || '').replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim();
    if (!/hair/.test(look)) look = fallbackLook(j.name, male);
    if (male && !/1boy/.test(look)) look = `1boy, ${look.replace(/1girl,?\s*/g, '')}`;
    if (!male && !/1girl/.test(look)) look = `1girl, ${look.replace(/1boy,?\s*/g, '')}`;
    if (!male && npcRule) look = fitLookToRule(look, npcRule);
    if (race) look = NetRace.fitLook(look, race);
    return {
        name: clean(j.name, 12).replace(/[（(].*$/, ''),
        nick: clean(post.author, 30),
        gender: male ? '男' : '女', age,
        job: clean(j.job, 60), persona: clean(j.persona, 40), talk: clean(j.talk, 100),
        life: clean(j.life, 240), stance: clean(j.stance, 240),
        figure: male ? '' : clean(j.figure, 80),
        look, nude: male ? '' : String(j.nude || '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 200),
        race: race || clean(j.race, 20),
        jobTitle: clean(j.jobTitle, 12),     // 联系人卡片上"族裔 · 职业"那一句用
    };
}

/**
 * 网友的档案正文（放进联系人，发短信时给模型看）。
 * 12-18 用户定：网友分男女——女的像卡里 NPC生成 条目写的那样对他一见钟情；男的崇拜他、兴奋，盼着他发他女人的私房照。
 * @param {string} [o.attitude] 卡里对新出场的女人"怎么对他"的规定（worldbook.js 的 getNpcAttitudeRule）；没有就用通用的一见钟情
 */
export function netFriendText(nf, { userName = '他', platform = 'forum', postTitle = '', postContent = '', attitude = '' } = {}) {
    const P = PLATFORM_ZH[platform] || '网上';
    const male = nf.gender === '男';
    const ta = male ? '他' : '她';
    const head = `【网友】${nf.name}（${P}上的网名「${nf.nick}」），${nf.gender}，${nf.age} 岁，${nf.race ? `${clean(nf.race, 20)}，` : ''}${nf.job}。${nf.figure ? `\n身材：${nf.figure}` : ''}
性格：${nf.persona}
打字的习惯：${nf.talk}
现状：${nf.life}
怎么认识的：${userName} 在${P}上刷到${ta}发的帖${postTitle ? `《${clean(postTitle, 40)}》` : ''}${postContent ? `（${clean(postContent, 120)}）` : ''}，给${ta}发了好友申请。${ta}点了通过，顺手点开他的主页和朋友圈，知道了他是谁。在这之前两个人没说过话，${ta}不编跟他打过交道的旧事。${ta}跟这张卡里别的人也都不认识。`;
    if (male) {
        // 12-19 用户：男网友是油腻下头男，半句不离 user 身边的女人；user 不介绍的他一个也不认识
        return `${head}
${netManStance(userName)}
他缠人、讨照片时的样子（照他的性格）：${nf.stance}
他是男人的口气，黏糊、猥琐，不撒娇。他自己在干什么不单独拿出来说，提到了也是往她们身上拐的由头；聊过的每一句、看过的每一张照片他都记得。`;
    }
    return `${head}
${netWomanStance(userName, attitude)}
她的心思写在打字的样子上：回得很快、话说一半又补一句、他随口一句她记半天、会找由头跟他多聊。她动了心以后的样子（照她的性格）：${nf.stance}
她有自己的日子要过，回话里带着她此刻在干什么；聊过的每一句她都记得。`;
}

/** 网友联系人 → 画图用的条目（长相、裸体、岁数、族裔；衣服由画图插件的服装库配）。 */
export function netFriendAnchor(c) {
    const d = c?.netData || {};
    if (!d.look) return null;
    // oily：男网友都是网上那种油腻下头男，画图那边照这个画（smart-image-gen 的 lib/man-look.js 补发福、油头、胡茬这几样）
    return { name: c.name, alias: [d.nick].filter(Boolean), base: d.look, nude: d.nude || '', male: d.gender === '男', oily: d.gender === '男', age: d.age || 0, race: d.race || '', outfits: {} };
}

// ───────────────────────── 把帖子转给她看 ─────────────────────────

/**
 * 转给她的那一帖写成一段话（放在用户这句话里，她看得到）。
 * @param {object} post {title, content, author, photoNote?, replies?}
 * @param {string} platformName
 * @param {string} imageNote 图里是什么
 */
export function forwardBrief(post, platformName, imageNote = '') {
    const replies = (post.replies || post.comments || []).slice(0, 3)
        .map(r => `${clean(r.author || r.authorName || r.user || r.from, 12)}：${clean(r.content || r.text, 40)}`).join(' / ');
    return `〔转发${platformName}的帖子〕楼主「${clean(post.author || post.user || post.authorName, 20)}」《${clean(post.title || '', 40)}》：${clean(post.content || post.body || '', 150)}`
        + `${post.photoNote || imageNote ? ` 配的照片：${clean(post.photoNote || imageNote, 150)}` : ''}`
        + `${replies ? ` 下面的回复：${replies}` : ''}`;
}

/**
 * 这一回合给模型的交代：他为什么把这一帖转给她、她该站在什么位置上回。
 * @param {object} p
 * @param {boolean} p.isSubject 照片里的人就是她
 * @param {boolean} p.faceHidden 照片里看不到脸
 * @param {boolean} p.isNetFriend 收到的人是网友（不是卡里的固定角色）
 */
export function forwardStance({ isSubject, faceHidden = true, userName = '他', womanName = '她', subjectName = '', isNetFriend = false, platformName = '匿名论坛', ownPost = false, posterKind = '', anon = false }) {
    // 12-18 用户定：看到帖子的女角色是娇羞、嗔怒的（先说"支支吾吾的，害羞的"，看了效果又说"应该是更加娇羞，嗔怒的感觉"）
    const coy = `${womanName} 这一回合又羞又恼，是娇嗔：
- 先是羞得话说不利索（"你……""这、这个……"），紧跟着恼羞成怒地嗔他："讨厌""坏死了""变态""还看！""不许念"。这是撒娇式的生气，句子短，带着哼、呀、嘛、啦这样的语气词。
- 叫他把帖子关掉、不许再看、不许往下翻，拿"再提我不理你了""今晚别想碰我"这样的话吓唬他，可一句真狠的都没有，也不是真要翻脸。
- 不求饶、不哭诉、不讲道理、不长篇解释，也不冷着脸教训他、不反过来审他。平时再强势、再端着的人，这一回合在他面前也只剩又羞又气的小女人样子。`;
    // 12-19：四个平台的帖都能转。帖子是谁发的不一样，她知道的事也不一样（posterKind 见 postFact）
    if (isSubject && ['commanded', 'own', 'user'].includes(posterKind)) {
        return `## 这一回合
${userName} 把${platformName}上的一帖转给了 ${womanName}。${postFact({ posterKind, womanName, userName, platformName, faceHidden, anon })}
${userName} 转给她不是来兴师问罪的，也没有生气：他有那个癖好，是拿这帖（照片、配文、下面那些人的回复）来臊她、逗她、看她什么反应。
${coy}
- ${posterKind === 'commanded'
        ? `帖子是她照他说的发的，她清楚，不装傻说"不是我"。她臊的是下面那些人怎么说她、是他还特地转回来给她看（"你自己叫我发的，还拿来笑我""都怪你"）。他越拿回复里的话念给她听，她越羞越恼。`
        : posterKind === 'own'
            ? `帖子是她自己用自己的号发的，不装傻。她臊的是他盯着照片看、把下面的回复念给她听。`
            : `照片是他拍的、帖子是他发的，她知道：嗔他怎么把这种照片发出去（"你怎么发出去了""快删掉"），下面的回复越难听她越羞越恼。`}`;
    }
    if (isSubject && ownPost) {
        return `## 这一回合
${userName} 把${platformName}上的一帖转给了 ${womanName}。这一帖是她自己用小号发的：照片是她自己拍、自己贴上去的私房照，眼睛打了黑条，她以为没人看得出是谁，更没想到会被 ${userName} 刷到。
${userName} 转给她不是来兴师问罪的，也没有生气：他有那个癖好，是拿这帖来臊她、逗她、看她什么反应。
${coy}
- 帖子是她自己发的这件事：先装傻（"什么帖子""不是我"），被他点破了就哼一声承认，还要倒打一耙怪他乱翻。他越是拿帖子下面那些回复臊她，她越羞越恼。`;
    }
    if (isSubject) {
        return `## 这一回合
${userName} 把${platformName}上的一帖转给了 ${womanName}。帖子里的照片拍的就是她：那是别的男人玩她的时候拍下来、发到网上的${faceHidden ? '（眼睛打着黑条或者脸没拍进去，可她自己的身子、那天穿的衣服、那个房间，她一眼就看得出来）' : '（脸都露着）'}。
${userName} 转给她不是来兴师问罪的，也没有生气：他有那个癖好，是拿这帖来臊她、逗她、看她什么反应。
${coy}
- 照片里是不是她：不痛快承认，也不咬死不是；被他点破了就哼一声、把话岔开，或者嘴硬一句"像又怎么样"，下一句又羞得改口。照片里的事她记得（哪天、在哪儿、跟谁、怎么被拍的）。他问那天是怎么回事、她怎么跟那个人搞上的，她红着脸照实讲（她跟那个男人的经过下面另有一段的，照那一段讲），不另编理由。他越是拿帖子里的回复和照片里的细节臊她，她越羞越恼。`;
    }
    return `## 这一回合
${userName} 把${platformName}上的一帖转给了 ${womanName}，想听听她怎么说。帖子里的照片拍的${subjectName && !isNetFriend ? `是 ${subjectName}（${faceHidden ? `眼睛打着黑条或者脸没拍进去，${womanName} 跟她熟，看身形、看那一身衣服看不看得出来，照她们的关系定` : '脸露着，她一眼就看出来了'}）` : '是别的女人'}，不是 ${womanName} 自己。
${userName} 转给她看也是带着那个癖好来的：拿这种帖子臊她、逗她，看她看了脸红不红、嘴上怎么说。
${womanName} 这一回合是娇羞带嗔：看了照片脸红，嗔他一句（"你给我看这个干嘛呀""讨厌，谁要看这种东西""变态"），是撒娇式的生气，句子短，带语气词。嘴上说不看了，过一会儿又小声问一两句帖子里的事（这女的是谁、下面那些人怎么说得这么难听）。她看得出他不怀好意，可不真骂他、不训他、不长篇评论。`;
}

/**
 * 转帖以后接着聊的那几回合给模型的交代：那一帖里的事还作数。
 * 12-18 真机上看到：转帖那一回合她又羞又恼，下一句他问"下面有人说要替我用你"，她回"我只伺候一个人，别人凑上来我嫌脏"，
 * 跟照片里的事对不上——转帖那一回合的交代只管一回合，后面模型只看得到帖子的字，不知道那是她的真事。
 */
export function forwardAfter({ isSubject, userName = '他', womanName = '她', subjectName = '', platformName = '匿名论坛', ownPost = false, title = '', posterKind = '', anon = false }) {
    const t = title ? `《${clean(title, 40)}》` : '';
    const fact = isSubject && ['commanded', 'own', 'user'].includes(posterKind)
        ? `${postFact({ posterKind, womanName, userName, platformName, anon })}这是真事，她自己清楚。`
        : isSubject && ownPost
        ? `那一帖是 ${womanName} 自己用小号发的，照片是她自己拍的私房照。这是真事，她自己清楚。`
        : isSubject
            ? `那一帖里的照片拍的就是 ${womanName}：是别的男人玩她的时候拍下来、发到网上的。这是真事，哪天、跟谁、怎么被拍的她都记得。`
            : `那一帖里的照片拍的${subjectName ? `是 ${subjectName}` : '是别的女人'}，不是 ${womanName} 自己。`;
    return `## 前面他转给她看的那一帖（这几回合还作数）
${userName} 前面把${platformName}上的一帖${t}转给了 ${womanName}。${fact}${userName} 没有生气，他有那个癖好，是拿这帖来臊她、逗她。
- 他接着问那一帖、照片、下面的回复：${womanName} 还是又羞又恼的娇嗔样子（"还问！""讨厌""不许说了"），${isSubject ? '被问到细节、问那天是怎么回事，就红着脸照实讲（她跟那个男人的经过下面另有一段的，照那一段讲），不另编理由；不改口说没有这回事，不说"只伺候他一个人""别人碰都没碰过"这种跟照片对不上的话。' : '嗔他两句，再小声接他的话。'}
- 他拿回帖里难听的话来臊她（有人说要替他用她、问她多少钱一晚）：她是又羞又气地嗔（"呸""谁稀罕""他们也配"），气的是那些人、臊的是自己。不伤感、不说心凉委屈，不搬出自己的身份地位讲道理，也不反过来问他是不是不舒服了。
- 他不提了、换了话题：她哼一声带过，照平时的样子接新话题。`;
}

/**
 * 这一帖是谁发的、照片怎么来的（一两句，给转帖时的交代用）。照片里的人是 womanName。
 * posterKind：
 *   commanded 他叫她发的（她照他说的发了，她知道）
 *   own       她自己用自己的号发的（朋友圈、她自己的笔记）
 *   user      他自己发的，照片拍的是她
 *   secret    她自己用没人知道的小号发的，以为没人看得出
 *   other     别的男人发的（匿名论坛上刷到的那种），照片是那人玩她时拍的
 */
export function postFact({ posterKind = 'other', womanName = '她', userName = '他', platformName = '论坛', faceHidden = true, anon = false }) {
    const bar = faceHidden ? '眼睛打了黑条，别人看不出是谁，' : '';
    if (posterKind === 'commanded') return `这一帖是 ${womanName} 在${platformName}上自己发的：${userName} 叫她发，她照他说的发了，${anon ? `用的是匿名小号，${bar}` : ''}这件事她自己清楚。`;
    if (posterKind === 'own') return `这一帖是 ${womanName} 自己用自己的号发的，照片是她的。`;
    if (posterKind === 'user') return `这一帖是 ${userName} 自己发的，照片拍的是 ${womanName}${faceHidden ? '（眼睛打着黑条，别人不知道是谁，可她自己一眼就看得出）' : ''}：他把她的照片发出去给人看了，下面的人在评论她。`;
    if (posterKind === 'secret') return `这一帖是 ${womanName} 自己用小号偷偷发的私房照，${bar}她以为没人知道。`;
    return `帖子里的照片拍的是 ${womanName}：那是别的男人玩她的时候拍下来、发到网上的${faceHidden ? '（眼睛打着黑条或者脸没拍进去，可她自己的身子、那天穿的衣服、那个房间，她一眼就看得出来）' : '（脸露着）'}。`;
}

/**
 * 把一帖转进群里，这一回合给模型的交代（12-19 用户："帖子不能分享到群组里"）。
 * 口径照单聊的转帖（12-18 定）：一句话 + 卡片；看到帖子的女人娇羞、嗔怒；照片里的人就在群里时她本人最羞最恼，
 * 别的人照各自的性子和彼此的关系起哄、拆台、替她脸红；这一回合只回文字；网友不知道卡里的人是谁。
 * @param {object} p
 * @param {string} p.subjectName 照片里的人（没有就是 ''）
 * @param {boolean} p.subjectInGroup 照片里的人就在这个群里
 * @param {string[]} p.netNames 群里的网友
 */
export function groupForwardStance({ userName = '他', groupName = '', platformName = '论坛', subjectName = '', subjectInGroup = false, faceHidden = true, posterKind = 'other', netNames = [], anon = false }) {
    const who = subjectName && subjectInGroup
        ? postFact({ posterKind, womanName: subjectName, userName, platformName, faceHidden, anon })
        : subjectName ? `帖子里的照片拍的是 ${subjectName}，她不在这个群里。` : '帖子里的照片拍的是别的女人，不是群里的人。';
    const netLine = netNames.length
        ? `\n- 群里的网友（${netNames.join('、')}）不认识卡里的人，只看得见照片和帖子里的字：看不出照片里是谁，不叫出名字；${subjectInGroup ? `看群里别人的反应才猜到几分的，可以问一句"这是……？"，不替别人说破。` : '跟着看热闹、问这是谁。'}`
        : '';
    return `## 这一回合
${userName} 把${platformName}上的一帖转进了群「${groupName}」，群里的人都看得到（帖子的内容跟在他这句话后面）。${who}
${userName} 转进群里不是来兴师问罪的，也没有生气：他有那个癖好，是拿这帖来臊她们、逗她们，看她们什么反应。
群里这一回合：
- 女人们看了是娇羞、嗔怒：脸红，嗔他（"讨厌""你发这个干嘛""变态""快撤回"），是撒娇式的生气，句子短，带哼、呀、嘛、啦这样的语气词；不真骂他、不训他、不长篇评论帖子。${subjectInGroup ? `
- ${subjectName} 本人最羞最恼：先羞得话说不利索（"你……""这、这个……"），紧跟着恼羞成怒地嗔他，叫他撤回、不许别人看，拿"再发我退群了""今晚别想碰我"吓唬他，一句真狠的都没有。${posterKind === 'commanded' || posterKind === 'own' ? '帖子是她自己发的，她不装傻；臊的是被他拿到群里给大家看。' : posterKind === 'user' ? '照片是他拍的、他发的，她嗔他怎么还转到群里来。' : '照片是不是她，不痛快地说是，也不咬死不是；被人点破了就哼一声把话岔开。'}
- 别的人照各自的性子和跟 ${subjectName} 的关系来：有人起哄（"这不是 ${subjectName} 吗"），有人拆台、揭她的短，有人替她脸红、帮她说话叫他撤回，有人装没看见、过一会儿又偷着问一句；跟她亲的、跟她不对付的、辈分高的、辈分低的，反应都不一样。` : `
- 她们照各自的性子来：有人嗔他、有人起哄、有人小声问这女的是谁、有人嫌下面的回复难听；彼此之间也拆台、帮腔。`}${netLine}
- 不是每个人都说话；说话的人反应落在帖子里具体的东西上（照片里的姿势和衣服、配文、下面的回复），不说"看到了""收到"这样的空话。
- 这一回合只回文字，不发照片。`;
}

/** 转进群以后接着聊的几回合：那一帖的事还作数。 */
export function groupForwardAfter({ userName = '他', groupName = '', platformName = '论坛', subjectName = '', subjectInGroup = false, posterKind = 'other', title = '', anon = false }) {
    const t = title ? `《${clean(title, 40)}》` : '';
    const fact = subjectName && subjectInGroup
        ? `${postFact({ posterKind, womanName: subjectName, userName, platformName, anon })}这是真事，${subjectName} 自己清楚。`
        : subjectName ? `照片里是 ${subjectName}，她不在这个群里。` : '照片里是别的女人。';
    return `## 前面他转进群「${groupName}」的那一帖（这几回合还作数）
${userName} 前面把${platformName}上的一帖${t}转进了群里。${fact}
- 他接着提那一帖：${subjectInGroup ? `${subjectName} 还是又羞又恼的娇嗔样子，被问到细节就红着脸说一两样真的，不改口说没有这回事；别人接着起哄、拆台、替她说话。` : '她们嗔他两句，再接他的话。'}
- 他不提了、换了话题：哼一声带过，照平时的样子接新话题。`;
}

/** 群里的网友：给群聊回合看的档案（短，群里人多）。 */
export function netFriendGroupProfile(c, userName = '他', cs = null) {
    // 暗格上加的楼主：他的档案另写（他认识群里他发过的女人，见 dark-group.js）
    if (isDarkOp(c)) return opGroupProfile(c, userName, cs);
    const d = c?.netData || {};
    const P = PLATFORM_ZH[c?.netFrom?.platform] || '网上';
    const male = d.gender === '男';
    return `【网友】${c.name}（${P}上的网名「${d.nick || ''}」），${d.gender || '女'}，${d.age || '?'} 岁，${d.job || ''}。${d.figure ? `身材：${d.figure}。` : ''}
性格：${d.persona || ''}。打字的习惯：${d.talk || ''}
现状：${clean(d.life, 120)}
跟 ${userName}：${userName} 在${P}上加了${male ? '他' : '她'}的好友，两个人只在网上聊过。${male ? `他是网上那种油腻下头男：巴结 ${userName}（一口一个"哥""大佬"），眼睛只盯着 ${userName} 身边的女人，半句不离她们；在群里缠着群里的女人发照片。` : `她对 ${userName} 一见钟情：${clean(d.stance, 100)}`}`;
}

/**
 * 群里有网友时给群聊回合的交代（12-19 用户："群聊应该可以添加私聊的网友"）。
 * 网友只知道自己跟他私聊过的、这个群里说过的（12-18 定：网友看不到正文和别的对话）。
 * @param {{name:string, gender:string, said:number}[]} nets 群里的网友；said = 在这个群里说过几条
 * @param {string[]} fixed 群里卡里的人
 * @param {string[]} [ops] 群里的暗格楼主（他认识谁、怎么说话另见 dark-group.js 的那一段；这里只把他算成"外人"）
 */
export function groupNetNote({ userName = '他', nets = [], fixed = [], ops = [] }) {
    if (!nets.length && !ops.length) return '';
    const fresh = nets.filter(n => !n.said).map(n => n.name);
    const girls = nets.filter(n => n.gender !== '男').map(n => n.name);
    const boys = nets.filter(n => n.gender === '男').map(n => n.name);
    const outsiders = [...nets.map(n => n.name), ...ops];
    const head = nets.length ? `## 群里的网友
${nets.map(n => `${n.name}（${n.gender}）`).join('、')} 是 ${userName} 在网上认识、拉进这个群的。${fixed.length ? `他们跟群里卡里的人（${fixed.join('、')}）互不认识。` : ''}${fresh.length ? `${fresh.join('、')} 刚被拉进来，还没在群里说过话。` : ''}
- 网友知道的只有：自己跟 ${userName} 私聊过的话、${userName} 网上主页上能看到的、这个群里发过的消息。手机之外发生的事（前面"最近发生的事"那一段）、${userName} 跟别人的私聊、卡里的人是谁、她们之间的关系和旧事，网友都不知道：网友说话不提这些；别人提到了，网友只能问"什么事""谁啊"，不接着往下说。
${girls.length ? `- ${girls.join('、')}：对 ${userName} 一见钟情，在群里也向着他、找由头跟他搭话、他说什么都捧场；刚进一群陌生人的群，对别人客客气气，带点拘谨；看出群里这些女人跟他亲近，会有点酸，嘴上不说破。\n` : ''}${oilyManGroupLine(boys, userName)}` : `## 群里有外人
`;
    return `${head}- 群里有外人（${outsiders.join('、')}）的时候，${userName} 叫卡里的谁发私房照、露着的照片：她嫌弃、嗔怒——骂他变态、不要脸、有外人在还来这一套，嫌那个外人恶心${ops.length ? `（暗格楼主跟她有过事的，她对楼主的口气照"群里的暗格楼主"那一段）` : ''}，照档案里"怎么嫌弃他"那一行的口气来（这正是露给外人看的时候）——可不拒绝：这一回合照片照发，发的就是他要的那一种，不拿遮着的顶替，不推到私聊，不说下回，不反过来问他凭什么。别的女人跟着嫌、跟着嗔，轮到自己被点到也一样照发。${nets.length ? '网友' : '外人'}开口讨的不算，她们不给；${userName} 开口才算。${nets.length ? `
- 卡里的人看到 ${userName} 拉进来${girls.length ? '一个陌生女人' : ''}${girls.length && boys.length ? '、' : ''}${boys.length ? '一个陌生男人' : ''}：照各自的性子有反应——${girls.length ? '对陌生女人：吃味、上下打量、问"这位是谁""你们怎么认识的"、阴阳怪气两句，或者大方打个招呼' : ''}${girls.length && boys.length ? '；' : ''}${boys.length ? '对陌生男人：嫌他、防着他、问他是谁，他黏上来就骂回去或者不理' : ''}。卡里的人知道的事照旧，只是网友不知道。` : ''}`;
}

// ───────────────────────── 他叫她在匿名论坛发的帖 ─────────────────────────

/**
 * 他叫她用匿名小号在匿名论坛发一帖（12-19 用户："能够命令角色在匿名论坛发帖"）。
 * 跟她偷偷发的不一样：这件事她自己知道，是他叫她发的。照片眼睛打黑条。
 * @param {object} p
 * @param {{name:string, profile:string}} p.woman
 * @param {string} p.instruction 他的原话
 * @param {string} p.photoNote 这一帖配的照片里是什么
 * @param {{name:string, rules:string}} p.forum 卡里这个论坛的条目
 * @param {string} p.heat plain / spicy / lewd（照片露到什么份上，见 oily-netizen.js 的 postHeat）
 */
export async function generateCommandedDarkPost({ woman, userName, instruction, photoNote = '', forum = { name: '匿名论坛', rules: '' }, heat = 'lewd', usedNames = [] }) {
    const sysMsg = `你在写匿名成人论坛「${forum.name}」上的一帖。只写帖子本身，照最后的格式返回 JSON，不写别的字。
${forum.rules ? `\n这张卡里对「${forum.name}」的写法（口气、禁忌照它来；里面讲正文、〈记要〉、变量的部分这回用不上；{{user}} 就是 ${userName}）：\n${clean(String(forum.rules).replace(/\{\{user\}\}/g, userName), 2500)}\n` : ''}
发帖的是 ${woman.name}，用的是一个匿名小号。是 ${userName} 叫她发的，她照他说的发：
${userName} 的原话：${clean(instruction, 300)}
她的档案：${clean(woman.profile, 700)}

这一帖：
- 照片：${clean(photoNote, 1200) || '她自己的照片'}。眼睛上打了黑条，看不出是谁。
- nick：她小号的网名，像真人随手起的，跟她的真名、职业都不沾边
- title：标题一行，照论坛上真人起标题的样子
- content：配文两三句。照他要的写——他叫她说什么、露什么、写成什么口气，就照办，不改成稳妥的版本；口气还是她自己的（她平时怎么说话，小号上也改不了）；不写真名、不写只有她有的头衔，不在帖子里说是谁叫她发的。
- replies：6 条陌生网友的回复，照下面"回复怎么写"

回复怎么写（照片说明就是上面"照片"那一行）：
${oilyReplyRules({ heat: heat || 'lewd', platform: 'dark', ownPost: true, count: 6 })}
${usedNames.length ? `- 这些网名前面用过了，不要再用：${usedNames.slice(0, 20).join('、')}\n` : ''}
人物都是成年人；不提小孩。
只返回 JSON：{"nick":"","title":"","content":"","replies":[{"author":"","content":""}]}`;
    const resp = await callPhoneApi(`写这一帖。`, sysMsg, { temperature: 0.95, maxTokens: 32000 });
    const j = parseJson(resp);
    if (!j || !(j.title || j.content)) return null;
    return {
        nick: clean(j.nick, 24) || '夜里不睡',
        title: clean(j.title, 60) || clean(j.content, 20),
        content: clean(j.content, 500),
        replies: (Array.isArray(j.replies) ? j.replies : []).filter(r => r?.author && r?.content).slice(0, 9)
            .map((r, i) => ({ from: 'stranger_' + i, author: clean(r.author, 30), content: clean(r.content, 300), time: nowHHMM() })),
    };
}

/** 他叫她发的那一帖：点"看看有没有新回复"再来几条。 */
export async function generateCommandedDarkReplies({ post, forum = { name: '匿名论坛', rules: '' }, heat = 'lewd' }) {
    const had = (post.replies || []).filter(r => r.from !== 'user');
    const sysMsg = `你在写匿名成人论坛「${forum.name}」上一帖下面新冒出来的回复。只写回复，照最后的格式返回 JSON 数组，不写别的字。

这一帖是一个女人用小号自己发的，照片是她自己（眼睛打着黑条，看不出是谁）。
回复怎么写：
${oilyReplyRules({ heat: heat || 'lewd', platform: 'dark', ownPost: true, count: 5 })}
- 有晚到头一回看到的，有接着楼上说的；已经有人说过的话不再说一遍。
- 网名不重样${had.length ? `，这些网名已经回过了不要再用：${had.map(r => r.author).slice(-16).join('、')}` : ''}。

人物都是成年人；不提小孩。
只返回 JSON 数组：[{"author":"网名","content":"回复"}]`;
    const prompt = `标题：${clean(post.title, 80)}\n配文：${clean(post.content, 400)}\n照片：${clean(post.photoNote, 500)}${had.length ? `\n\n已经有的回复：\n${had.slice(-8).map(r => `${r.author}：${clean(r.content, 100)}`).join('\n')}` : ''}`;
    const resp = await callPhoneApi(prompt, sysMsg, { temperature: 0.95, maxTokens: 32000 });
    const arr = parseJson(resp, 'array');
    return (Array.isArray(arr) ? arr : []).filter(r => r?.author && r?.content).slice(0, 7)
        .map((r, i) => ({ from: 'stranger_' + i, author: clean(r.author, 30), content: clean(r.content, 300), time: nowHHMM() }));
}

// ───────────────────────── 联系人之间转发聊天记录 ─────────────────────────

/**
 * 转发的那几条聊天记录写成一段话（放在用户这句话后面，收到的人看得到）。
 * @param {{kind:'text'|'image', who:string, text?:string, note?:string}[]} items note = 照片里是什么
 */
export function relayBrief(items, fromName, userName = '他') {
    const lines = (items || []).slice(0, 9).map(it => `${clean(it.who, 12)}：${it.kind === 'image' ? `［照片］${clean(it.note || '一张照片', 140)}` : clean(it.text, 160)}`);
    return `〔转发聊天记录〕${userName} 跟「${clean(fromName, 12)}」的聊天里的 ${lines.length} 条——${lines.join(' / ')}`;
}

/**
 * 这一回合给模型的交代：他把跟别人的聊天记录（话、照片）转给了这个人，这个人对转来的东西有反应。
 * @param {object} p
 * @param {string} p.fromNote 被转发的那个人是谁（一句话身份）
 * @param {boolean} p.fromIsNet 被转发的那个人是网友
 * @param {boolean} p.targetIsNet 收到的人是网友；targetGender 收到的人的性别
 */
export function relayStance({ userName = '他', targetName = '她', fromName = '', fromNote = '', fromIsNet = false, fromGender = '女', hasImage = false, hasText = false, targetIsNet = false, targetGender = '女' }) {
    const what = hasImage && hasText ? '几句话和照片' : hasImage ? '照片' : '几句话';
    const who = fromIsNet
        ? `${fromName} 是 ${userName} 在网上认识的${fromGender === '男' ? '男人' : '女人'}${fromNote ? `（${fromNote}）` : ''}，${targetName} 不认识这个人。`
        : `${fromName}${fromNote ? `（${fromNote}）` : ''}是 ${userName} 身边的人；${targetName} 跟 ${fromName} 是什么关系、平时怎么相处，照${targetName}自己的档案和这个世界来。`;
    const head = `## 这一回合
${userName} 把他跟 ${fromName} 聊天里的${what}转发给了 ${targetName}，就像在微信里长按一条消息点"转发"。转来的内容原样跟在他这句话后面，${targetName} 都看得到；除了转来的这几条，他跟 ${fromName} 还聊了什么，${targetName} 不知道。
${who}`;
    if (targetIsNet && targetGender === '男') {
        return `${head}
${targetName} 是网上那种油腻下头男。这一回合他先对转来的东西有反应，再回他那句话：${hasImage ? '看到照片兴奋得不行——盯住照片里看得见的一处往下流里说（穿的什么、什么姿势、露了哪儿），说自己想闻、想舔、想摸，问这是哥的哪一位、叫什么，接着讨下一张、讨别的人的' : '看到那几句话兴奋得不行——照那几句话往下流里问（这是哥的哪一位、后来怎么样了、床上是不是也这么说话），讨她的照片'}。转来的这个女人他这才头一回知道，之前不认识。口气黏糊猥琐，一口一个"哥""大佬"，带"啧啧""嘿嘿"。`;
    }
    return `${head}
${targetName} 这一回合先对转来的东西有反应，再回他那句话：
${hasImage ? `- 转来的照片：她看了，说得出照片里的东西（穿的什么、什么姿势、露了哪儿）。那是别的${fromGender === '男' ? '人' : '女人'}发给他的，照她的性格和她跟那个人的关系来——吃味、不服气要比一比、嫌人家不害臊、替人家脸红、偷着多看两眼、问他为什么拿给自己看，挑她会有的那一两样。\n` : ''}${hasText ? `- 转来的话：她看得出那几句是谁说的、什么口气，接着那几句说——帮腔、拆台、吃醋、笑话人家、问他是怎么回的，挑她会有的那一两样。\n` : ''}- 她的反应落在转来的具体内容上，不说"我看到了""收到了"这样的空话。`;
}

// ───────────────────────── 她自己用小号发的帖 ─────────────────────────

// 她自己拍的私房照（论坛是公开的，不到露点；眼睛打黑条）
export const SELF_SHOTS = [
    { pose: 'mirror_underwear', zh: '对镜自拍：只穿着内衣站在卧室镜子前', tags: 'mirror selfie, underwear only, standing, holding phone, cowboy shot, bedroom', outfit: '内衣' },
    { pose: 'mirror_back', zh: '对镜自拍：背对镜子扭头拍自己的后背和屁股，只穿着内衣', tags: 'mirror selfie, from behind, looking back, ass, back, holding phone, underwear only', outfit: '内衣' },
    { pose: 'selfie_cleavage', zh: '自拍：手机举高往领口里拍，穿着睡衣', tags: 'selfie, from above, cleavage, leaning forward, upper body, downblouse', outfit: '私下' },
    { pose: 'selfie_legs', zh: '自拍：躺在床上往下拍自己的腿，只穿着内衣', tags: 'pov, lying, on bed, legs, thighs, from above, crossed legs, lower body, head out of frame, underwear only', outfit: '内衣' },
    { pose: 'selfie_bath', zh: '自拍：泡在浴缸里，泡沫遮着胸口', tags: 'selfie, bathtub, bathing, bubble bath, wet hair, bare shoulders, from above, knees up', outfit: '' },
    { pose: 'mirror_sit', zh: '对镜自拍：穿着睡裙坐在床沿上', tags: 'mirror selfie, sitting, on bed, holding phone, crossed legs, full body, nightgown', outfit: '私下' },
];

/**
 * 她自己用小号在论坛上发了一张私房照。
 * @param {object} p
 * @param {{name:string, profile:string}} p.woman
 * @returns {Promise<object|null>} 论坛帖子（还没放进状态）
 */
export async function generateWomanSelfPost({ woman, userName, world = '' }) {
    const shot = SELF_SHOTS[Math.floor(Math.random() * SELF_SHOTS.length)];
    const sysMsg = `你在写贴吧上的一帖。只写帖子本身，照最后的格式返回 JSON，不写别的字。

发帖的是 ${woman.name}，用的是没人知道的小号，贴了一张自己拍的私房照。${userName} 不知道她有这个号，她也没想到会被他刷到。
她的档案：${clean(woman.profile, 800)}
${world ? `这个世界的底子：${clean(world, 800)}\n` : ''}
这一帖：
- 照片：${shot.zh}。眼睛上打了黑条，看不出是谁。
- 她为什么发：照她的性格和眼下的处境挑一个合她的由头（想听人夸、夜里一个人闷得慌、跟谁赌气、刚买了新内衣、好奇别人怎么看她的身子……），不写进帖子里，只让配文带出那个味道。
- nick：她给小号起的网名，像真人随手起的，跟她的真名、职业都不沾边
- board：发在哪个吧
- title：标题一行
- content：配文一两句，照她自己的口气写（她平时怎么说话，小号上也改不了），不露名字和身份
- replies：5 条陌生网友的回复，照下面"回复怎么写"

回复怎么写（照片说明就是上面"照片"那一行）：
${oilyReplyRules({ heat: 'spicy', platform: 'forum', ownPost: true, count: 5 })}

人物都是成年人；不提小孩。
只返回 JSON：{"nick":"","board":"","title":"","content":"","replies":[{"author":"","content":""}]}`;
    const resp = await callPhoneApi(`写这一帖。`, sysMsg, { temperature: 0.95, maxTokens: 32000, style: 'forum' });
    const j = parseJson(resp);
    if (!j || !(j.title || j.content)) return null;
    const id = `tb_self_${Date.now()}`;
    const now = new Date();
    return {
        id, from: 'stranger', selfPosted: true, woman: woman.name,
        board: clean(j.board, 12) || '日常吧',
        author: clean(j.nick, 24) || '夜里不睡',
        title: clean(j.title, 60) || clean(j.content, 20),
        content: clean(j.content, 400),
        photoNote: `${shot.zh}（眼睛打着黑条）`,
        pic: buildPicTag({ subject: woman.name, outfit: shot.outfit, pose: shot.pose, zh: shot.zh, tags: shot.tags, n: id, hide: 'bar' }),
        likes: Math.floor(Math.random() * 3000) + 200,
        replies: (Array.isArray(j.replies) ? j.replies : []).filter(r => r?.author && r?.content).slice(0, 8)
            .map((r, i) => ({ from: 'stranger_' + i, author: clean(r.author, 30), content: clean(r.content, 200), time: nowHHMM() })),
        time: nowHHMM(), date: `${now.getMonth() + 1}-${now.getDate()}`, stamp: StoryClock.stamp(StoryClock.current()),
    };
}

/** 给固定角色看的一段：他在网上认识了谁（她察觉了会吃醋）。 */
export function jealousyBlock(friends, { userName = '他', womanName = '她' } = {}) {
    const girls = (friends || []).filter(f => f.gender !== '男');
    if (!girls.length) return '';
    const lines = girls.slice(0, 6).map(f => `- ${f.name}（${f.age} 岁，${f.job}；${f.platform}上认识的）：聊了 ${f.count} 条${f.last ? `，最近一回：${clean(f.last, 50)}` : ''}`);
    return `## ${userName} 最近在网上认识的女人
${lines.join('\n')}
${womanName} 不认识这些人，也看不到他跟她们聊了什么。可要是 ${userName} 自己提起、说漏嘴，或者她从别处察觉他在跟别的女人聊得热乎（回她的消息慢了、话里带出一个生名字、朋友圈和帖子下面的互动），${womanName} 会吃醋：照她的性格来——有的阴阳怪气、有的直接问是谁、有的闷着不回、有的跟那个女人比、有的拿自己的身子把他的心思抢回来。没有由头的时候不凭空提这些人。`;
}
