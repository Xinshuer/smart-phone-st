// 帖子之外的几样来往（0.22.0）：
//   · 网友：在论坛、小红书的帖子里私信发帖的人，认识以后她/他有自己的档案、性格、长相，跟卡里的固定角色分开放；
//   · 把帖子转给她看：问她怎么看，或者拿给照片里的她本人看；
//   · 帖子、评论里的图是什么：写成一句话给回帖的模型看（原来回帖的人"看不见图"）；
//   · 她自己用小号在论坛上发私房照（刷帖时有一定机会刷到）。
// 这里只有写提示词、解析结果的部分，不碰界面和状态。
import { callPhoneApi } from './phone-api.js';

const clean = (s, n) => String(s || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const attr = (s) => String(s || '').replace(/["<>]/g, '').replace(/\s+/g, ' ').trim();
function nowHHMM() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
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
/** 一个 pic 标签里画的是什么（中文一句）。 */
export function describePicTag(tag) {
    const zh = picAttr(tag, 'zh');
    const subj = picAttr(tag, 'SUBJECT') || picAttr(tag, 'SUBJECTS');
    const tags = String(picAttr(tag, 'prompt') || '').toLowerCase();
    const bar = picAttr(tag, 'hide') === 'bar' ? '（眼睛打着黑条）' : '';
    let what = zh;
    if (!what) {
        const hits = TAG_ZH.filter(([re]) => re.test(tags)).map(x => x[1]).slice(0, 5);
        what = hits.length ? hits.join('、') : (tags ? '画面：' + tags.split(',').slice(0, 8).join(', ') : '');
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
    return list.map((it, i) => {
        const tag = /^<pic\b/i.test(String(it).trim()) ? it : lookup(it);
        return `图${i + 1}：${tag ? describePicTag(tag) : '一张照片（看不出细节，照帖子正文里写的理解）'}`;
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
    if (male) return `1boy, ${h('hc', HAIR_C)}, short hair, ${h('e', EYES)}`;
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
export async function generateNetFriend({ post, platform, userName, world = '', taken = [], npcRule = '' }) {
    const P = PLATFORM_ZH[platform] || '网上';
    const ruleBlock = npcRule ? `
这张卡对新出场的女人有规定。发帖的是女人时，她的岁数、身高、身材、阴毛、起名都照它来（规定里要挑一型的，照她的职业和性格挑一型）：
${npcRule}
` : '';
    const sysMsg = `${userName} 在${P}上刷到一帖，想私信发帖的这个人。照帖子的内容和口气，把发帖的这个人设计出来：一个有名有姓、有自己日子的成年人。只返回 JSON，不写别的字。
${world ? `\n这个世界的底子（起名、职业、说话的习惯照它来）：\n${clean(world, 1500)}\n` : ''}${ruleBlock}
要写的栏：
- name：真名。照这个世界的起名习惯；不跟这些名字重：${taken.slice(0, 80).join('、') || '（无）'}
- gender：男 或 女。${post.gender ? `这一帖的发帖人是${post.gender}的。` : '帖子里看得出来的照帖子；看不出来的，十个里七个是女的。'}
- age：岁数，整数。${npcRule ? '女的照上面的规定，不小于 20；男的 20 到 45' : '20 到 45 之间'}
- job：做什么的，一句
- persona：性格，两三个词
- talk：打字的习惯，一句（爱用什么语气词、标点、表情，句子长还是短）
- life：现状，两三句：住哪儿、感情状况（单身、有对象、结了婚里挑一个）、最近在烦什么或者高兴什么。跟这一帖的内容对得上。
- stance：陌生人私信过来，头几句是什么态度；聊到什么份上会松口（加好友、发照片、约出来、上床）。照这个人的性格写，有快有慢：有的聊几句就敢发照片，有的要见过面才肯。
${npcRule ? '- figure：（女的才写）身材，中文一句：身高多少、几杯、腰臀多少、最突出的是哪里。照上面的规定。\n' : ''}- look：长相，英文 danbooru tag 一串：发色、头发长短、发型、眼睛颜色、肤色、身高体型、（女的）胸的大小、腰、屁股、腿。例：black hair, long hair, wavy hair, brown eyes, pale skin, tall female, large breasts, narrow waist, long legs。男的以 1boy 开头，女的以 1girl 开头。${npcRule ? `女的身材那几个 tag 要跟 figure 写的对上：胸按杯数写（C、D 是 medium breasts，E 到 G 是 large breasts，H 到 J 是 huge breasts，K 往上是 gigantic breasts），腰细写 narrow waist，屁股大写 wide hips、huge ass，腿粗写 thick thighs，个子高写 tall female、long legs，有腹肌写 abs、toned。` : ''}
- nude：（女的才写）私处的 tag：乳头乳晕的颜色大小、阴毛${npcRule ? '（有没有阴毛照上面的规定：没有写 hairless pussy，有写 female pubic hair）' : ''}。例：pink nipples, small areolae, female pubic hair
- race：族裔，照这个世界写（中国人、日本人、美国白人……）

只返回 JSON：{"name":"","gender":"","age":0,"job":"","persona":"","talk":"","life":"","stance":"",${npcRule ? '"figure":"",' : ''}"look":"","nude":"","race":""}`;
    const prompt = `${P}上的这一帖（发帖人的网名：${clean(post.author, 30)}）：\n${post.title ? clean(post.title, 60) + '\n' : ''}${clean(post.content, 500)}`;
    const resp = await callPhoneApi(prompt, sysMsg, { temperature: 0.95, maxTokens: 32000, noHead: false });
    const j = parseJson(resp);
    if (!j || !j.name) return null;
    const male = /男/.test(String(j.gender || post.gender || ''));
    let age = parseInt(j.age, 10) || 0;
    if (age < 20 || age > 55) age = 20 + (hash(j.name) % 16);
    let look = String(j.look || '').replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim();
    if (!/hair/.test(look)) look = fallbackLook(j.name, male);
    if (male && !/1boy/.test(look)) look = `1boy, ${look.replace(/1girl,?\s*/g, '')}`;
    if (!male && !/1girl/.test(look)) look = `1girl, ${look.replace(/1boy,?\s*/g, '')}`;
    if (!male && npcRule) look = fitLookToRule(look, npcRule);
    return {
        name: clean(j.name, 12).replace(/[（(].*$/, ''),
        nick: clean(post.author, 30),
        gender: male ? '男' : '女', age,
        job: clean(j.job, 60), persona: clean(j.persona, 40), talk: clean(j.talk, 100),
        life: clean(j.life, 240), stance: clean(j.stance, 240),
        figure: male ? '' : clean(j.figure, 80),
        look, nude: male ? '' : String(j.nude || '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 200),
        race: clean(j.race, 20),
    };
}

/** 网友的档案正文（放进联系人，发短信时给模型看）。 */
export function netFriendText(nf, { userName = '他', platform = 'forum', postTitle = '', postContent = '' } = {}) {
    const P = PLATFORM_ZH[platform] || '网上';
    const ta = nf.gender === '男' ? '他' : '她';
    return `【网友】${nf.name}（${P}上的网名「${nf.nick}」），${nf.gender}，${nf.age} 岁，${nf.job}。${nf.figure ? `\n身材：${nf.figure}` : ''}
性格：${nf.persona}
打字的习惯：${nf.talk}
现状：${nf.life}
怎么认识的：${userName} 在${P}上刷到${ta}发的帖${postTitle ? `《${clean(postTitle, 40)}》` : ''}${postContent ? `（${clean(postContent, 120)}）` : ''}，私信了${ta}。在这之前两个人完全不认识：${ta}不知道 ${userName} 的名字、长相、身份，只看得到他发来的话。${ta}跟这张卡里别的人也都不认识。
对私信的态度：${nf.stance}
两个人的关系从陌生人开始，靠聊天一步一步走：${ta}记得聊过的每一句，熟了口气就变，答应过的事（加好友、发照片、见面）会照做；没聊到那个份上不会自己贴上来。${ta}有自己的日子要过，回话里带着${ta}此刻在干什么。`;
}

/** 网友联系人 → 画图用的条目（长相、裸体、岁数、族裔；衣服由画图插件的服装库配）。 */
export function netFriendAnchor(c) {
    const d = c?.netData || {};
    if (!d.look) return null;
    return { name: c.name, alias: [d.nick].filter(Boolean), base: d.look, nude: d.nude || '', male: d.gender === '男', age: d.age || 0, race: d.race || '', outfits: {} };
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
export function forwardStance({ isSubject, faceHidden = true, userName = '他', womanName = '她', subjectName = '', isNetFriend = false, platformName = '匿名论坛', ownPost = false }) {
    if (isSubject && ownPost) {
        return `## 这一回合
${userName} 把${platformName}上的一帖转给了 ${womanName}。这一帖是她自己用小号发的：照片是她自己拍、自己贴上去的私房照，眼睛打了黑条，她以为没人认得出来，更没想到会被 ${userName} 刷到。
${userName} 转给她不是来兴师问罪的，也没有生气：他有那个癖好，是拿这帖来臊她、逗她、看她什么反应。
${womanName} 这一回合的反应照她的性格和她平时对 ${userName} 的态度来：先是被自己的帖子堵住话（认还是装傻、怎么找补，她自己拿主意；小号是她的，发帖的由头她自己清楚），再回他那句话。她又羞又臊是真的，可不会翻脸、不会哭诉、不会长篇解释；他越是拿帖子下面那些回复臊她，她越是嘴上硬。`;
    }
    if (isSubject) {
        return `## 这一回合
${userName} 把${platformName}上的一帖转给了 ${womanName}。帖子里的照片拍的就是她：那是别的男人玩她的时候拍下来、发到网上的${faceHidden ? '（眼睛打着黑条或者脸没拍进去，可她自己的身子、那天穿的衣服、那个房间，她一眼就认得出来）' : '（脸都露着）'}。
${userName} 转给她不是来兴师问罪的，也没有生气：他有那个癖好，是拿这帖来臊她、逗她、看她什么反应。
${womanName} 这一回合的反应照她的性格和她平时对 ${userName} 的态度来：先是被自己的照片堵住话（认还是不认、怎么找补，她自己拿主意），再回他那句话。她又羞又臊是真的，可不会翻脸、不会哭诉、不会长篇解释；他越是拿帖子里的回复和照片里的细节臊她，她越是嘴上硬、身上软。照片里的事她记得（哪天、跟谁、怎么被拍的），被问到就漏出一两样真事。`;
    }
    return `## 这一回合
${userName} 把${platformName}上的一帖转给了 ${womanName}，想听听她怎么说。帖子里的照片拍的${subjectName && !isNetFriend ? `是 ${subjectName}（${faceHidden ? `眼睛打着黑条或者脸没拍进去，${womanName} 跟她熟，看身形、看那一身衣服认不认得出来，照她们的关系定` : '脸露着，她一眼就认出来了'}）` : '是别的女人'}，不是 ${womanName} 自己。
${userName} 转给她看也是带着那个癖好来的：拿这种帖子臊她、逗她，看她看了脸红不红、嘴上怎么说。
${womanName} 照她的性格回：看了照片是什么反应（嫌弃、吃惊、偷着多看两眼、嘴上骂他变态），对帖子里的女人和下面那些回复怎么看，再回他那句话。她看得出他不怀好意，可以反过来问他"你给我看这个想干嘛"。`;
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
- replies：5 条陌生网友的回复，男的居多：夸的、撩的、问约不约的、猜她是干什么的、发酸的各不一样，都只盯着照片里看得见的说，没人知道她是谁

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
        time: nowHHMM(), date: `${now.getMonth() + 1}-${now.getDate()}`,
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
