// v27-R 网友、暗格楼主的族裔（12-20 傍晚用户定）。
//
// 一张图只能用一个模型画：画面里有卡里的女人时跟着她走（亚裔的用亚裔模型，别的用欧美模型，smart-image-gen 的 phoneModel / raceInfo），
// 男人用文字写进同一条提示词。网友原来没有族裔，画图那头一律当东亚人（raceInfo('') 是亚裔），
// 于是"东亚男网友 + 欧美女角色"是欧美模型照"East Asian man"几个字画的，跟他自己在亚裔模型下定下来的形象不是一张脸。
// 用户："给网友加上不同族裔，不仅限亚裔……在暗格发帖的楼主对象是欧美的那楼主也是欧美，对象是亚裔那楼主也是亚裔"；
// 后来又说"不用同族裔，可以是黑人/白人，只要是欧美人就行"。所以这里分的是"哪一边"（亚裔模型那边 / 欧美模型那边），
// 分法以 smart-image-gen 的 raceInfo(...).asian 为准；同一边里具体是哪国人可以不一样，按网名定死抽一个。
// 12-20 晚用户又定亚裔这一边："中国女人配中国楼主，日本女人配日本楼主，也可以互换"——七成跟她同一国（SAME_COUNTRY），
// 三成换成这一边她本国以外的国家；欧美那一边照旧混着抽。见 pickRace 的 her。
//
// 规矩：
//   · 暗格楼主：新开一条连载时跟她同一边（opRaceForNew），记在帖子上 post.opRace，同一条线后面的续帖照抄（opRaceOf 先查记过的）。
//     加他好友时（dark-op.js 的 generateOpProfile）照这个族裔写真名和长相，存进 netData.race。
//     他后来被叫去发别的族裔的女人，族裔不变。
//   · 别的网友（论坛、小红书上加的、评论区的楼主、只回过帖的常客）：他发的帖、他回过的帖里的女人是哪一边就跟着哪一边；
//     没有可跟的按这张卡的人物族裔分布抽。按网名定死（同一个网名永远同一个族裔）。
//     女网友：卡里"NPC生成"条目对族裔有规定的照条目（这里返回 ''，交给模型照条目写）。
//   · 老聊天里已经有的楼主：没有族裔的按他发过的头一个女人补（backfillOps）；只补 netData.race 一个字段，档案和形象不动；
//     补出来跟他的长相 tag、真名明显对不上的不补，记在 netData.raceSkip，并列在 window.__smartPhone_raceBackfill。
//
// 这个文件不 import 酒馆的东西（node 能直接跑）；要用的状态、卡里的人由 index.js 的 setup 给。
//
// 接口：
//   setup({ chatState: () => cs, contacts: () => 联系人数组, cardRaces: async () => [{ name, alias, race, male }] })
//   raceInfo(race) → { asian, phrase }            跟 smart-image-gen 同一张表（画图插件在就直接用它的）
//   sideOf(race) → 'asian' | 'west'
//   async raceOfWoman(name) → 她的族裔（卡里画图条目的"族裔"栏；网友取 netData.race；不知道返回 ''）
//   opRaceOf(cs, nick) → 这个楼主记过的族裔（联系人 netData.race → cs.opRaces[网名] / 他的帖子上的 opRace），没有返回 ''
//   remember(cs)        帖子上的 opRace 抄进 cs.opRaces = { 网名: 族裔 }（帖子清掉以后还记得）
// 存的字段：post.opRace（暗格帖子，楼主的族裔）、contact.netData.race（网友、楼主）、contact.netData.raceSkip（老楼主没补的理由）、cs.opRaces
//   async opRaceFor({ cs, nick, woman }) → 记过的照记过的；没有的按 woman（他发的头一个女人）那一边、按网名抽
//   async opRaceForNew({ woman, seed }) → 新开一条连载时楼主的族裔
//   async netRaceFor({ cs, nick, post, gender, npcRule }) → 网友的族裔（'' = 交给模型照卡里的条目写）
//   raceLine(race, { role }) → 给写档案、写帖子的模型的一两句（race 为空返回 ''）
//   fitLook(look, race) → 长相 tag 跟族裔对上（黑人的肤色、头发）
//   async backfillOps(cs, contacts) → [{ name, race } | { name, skip }]
//   spareNick(race, taken, rand?) → 同批撞了网名时按族裔那一边挑的备用网名（代号 X 加；SPARE_NICKS、spareGroup 见文件末尾）

import { shortEthnic } from './contact-tagline.js';

// ── 跟 smart-image-gen 的 lib/scene-compose.js 里 raceInfo 同一张表（那边改了这里跟着改；画图插件在的时候直接用它的）──
const TABLE = [
    [/日本|和裔|日裔/, true, 'japanese woman'],
    [/韩|朝鲜/, true, 'korean woman'],
    [/华|中国|汉人|汉族|台湾|香港|新加坡|亚裔|东亚|越南|泰国|蒙古/, true, 'chinese woman'],
    [/爱尔兰/, false, 'irish woman, caucasian'],
    [/俄|斯拉夫|乌克兰|东欧/, false, 'russian woman, slavic'],
    [/墨西哥|拉丁|拉美|西班牙|巴西/, false, 'latina woman, mexican'],
    [/阿拉伯|中东|波斯|土耳其/, false, 'arab woman, middle eastern'],
    [/黑人|非裔|非洲/, false, 'black woman, african'],
    [/印度|南亚/, false, 'indian woman, south asian'],
    [/白人|欧|美国|英|法|德|意大利|北欧/, false, 'caucasian woman'],
];
function localRaceInfo(race) {
    const r = String(race || '').trim();
    if (!r) return { asian: true, phrase: '' };
    for (const [re, asian, phrase] of TABLE) if (re.test(r)) return { asian, phrase };
    return { asian: false, phrase: '' };
}
export function raceInfo(race) {
    try {
        const f = globalThis.smartImageGen?.raceInfo;
        if (typeof f === 'function') { const x = f(race); if (x && typeof x.asian === 'boolean') return x; }
    } catch { /* 用自己这一份 */ }
    return localRaceInfo(race);
}
export const sideOf = (race) => (raceInfo(race).asian ? 'asian' : 'west');
/** 表里认得的族裔（不是空、不是精灵狐族这类）。 */
const known = (race) => !!String(race || '').trim() && !!raceInfo(race).phrase;

// ── 抽 ──
function hash(s) { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
/** 按权重抽一个，同一个 seed 永远抽到同一个。list: [[值, 权重]] */
function pickW(list, seed, slot) {
    const items = list.filter(([, w]) => w > 0);
    if (!items.length) return '';
    const total = items.reduce((s, [, w]) => s + w, 0);
    let x = (hash(`${seed}|${slot}`) % 10000) / 10000 * total;
    for (const [v, w] of items) { if (x < w) return v; x -= w; }
    return items[items.length - 1][0];
}
// 欧美这一边：用户说"白人、黑人、拉丁裔都可以……别都抽成白人"
const WEST_POOL = [['美国白人', 2], ['英国白人', 1], ['美国黑人', 2], ['墨西哥裔美国人', 1], ['巴西人', 1], ['俄裔美国人', 1]];
const ASIAN_BASE = [['中国人', 1], ['日本人', 1], ['韩国人', 1]];

/** 族裔收成联系人卡片上那种短说法（"美国白人（爱尔兰裔）"→"爱尔兰裔美国人"）；没写的亚裔当中国人。 */
function label(race) {
    const s = shortEthnic(race);
    return s || '中国人';
}

/** 卡里人物的族裔分布：[[短说法, 人数]] */
function distCount(races) {
    const m = new Map();
    for (const r of races) { const k = label(r); m.set(k, (m.get(k) || 0) + 1); }
    return [...m.entries()];
}

/**
 * 在一边里抽一个具体的族裔。
 * @param {'asian'|'west'} side
 * @param {string} seed 网名（新开一条连载、还没有网名的用她的名字 + 时间）
 * @param {string[]} dist 卡里人物的族裔（每人一项）
 */
// 亚裔这一边跟着她的国家走（12-20 晚用户定："中国女人配中国楼主，日本女人配日本楼主，也可以互换"）：
// 七成跟她同一国，三成换成这一边她本国以外的国家（按网名定死抽）。欧美那一边不按国家，照旧混着抽。
export const SAME_COUNTRY = 0.7;
/**
 * @param {string} [her] 跟着的那个女人的族裔（亚裔这一边才用：多数跟她同一国）；不给就照卡里这一边的分布抽
 */
export function pickRace({ side, seed, dist = [], her = '' }) {
    const mine = dist.filter(r => sideOf(r) === side);
    const cnt = distCount(mine);
    if (side === 'asian') {
        // 卡里这一边的人是什么人就多半是什么人；中日韩各垫一点，具体哪国人可以不一样
        const base = ASIAN_BASE.map(([v]) => [v, Math.max(1, Math.round(mine.length / 8))]);
        const list = [...cnt, ...base.filter(([v]) => !cnt.some(([k]) => k === v))];
        const pool = list.length ? list : ASIAN_BASE;
        const own = String(her || '').trim() && sideOf(her) === 'asian' ? label(her) : '';
        if (own) {
            if ((hash(`${seed}|same-country`) % 10000) / 10000 < SAME_COUNTRY) return own;
            const others = pool.filter(([v]) => v !== own);
            return others.length ? pickW(others, seed, 'asian-swap') : own;
        }
        return pickW(pool, seed, 'asian');
    }
    // 欧美这一边：卡里写的是精灵、狐族这类表里不认得的，照卡里的；认得的，一半照卡里的分布、一半从白人黑人拉丁裔里抽
    if (mine.length && !mine.some(known)) return pickW(cnt, seed, 'west-odd');
    if (cnt.length && hash(`${seed}|west-from`) % 2 === 0) return pickW(cnt, seed, 'west-card');
    return pickW(WEST_POOL, seed, 'west');
}

// ── 状态、卡里的人（index.js 给）──
const deps = { chatState: () => null, contacts: () => [], cardRaces: async () => [] };
export function setup(d) { Object.assign(deps, d || {}); cardCache = { at: 0, list: null }; }

let cardCache = { at: 0, list: null };
async function cardPeople() {
    if (cardCache.list && Date.now() - cardCache.at < 60_000) return cardCache.list;
    let list = [];
    try { list = (await deps.cardRaces()) || []; } catch { list = []; }
    cardCache = { at: Date.now(), list };
    return list;
}
/** 卡里人物的族裔（每人一项，男女都算）。 */
export async function cardDist() {
    return (await cardPeople()).map(p => String(p.race || ''));
}

/** 她的族裔：卡里画图条目的"族裔"栏 → 网友的 netData.race；都没有返回 ''（画图那头当亚裔）。 */
export async function raceOfWoman(name) {
    const n = String(name || '').trim();
    if (!n) return '';
    const people = await cardPeople();
    const hit = people.find(p => p.name === n) || people.find(p => (p.alias || []).includes(n));
    if (hit) return String(hit.race || '');
    const c = (deps.contacts() || []).find(x => x?.name === n);
    return String(c?.netData?.race || '');
}

const isOp = (c) => !!(c && c.net && c.netFrom?.platform === 'dark');
const darkPostsOf = (cs) => (Array.isArray(cs?.darkForum) ? cs.darkForum : []);

/**
 * 帖子上记着的楼主族裔抄进 cs.opRaces（{ 网名: 族裔 }）：帖子清掉以后（只剩摘要）这条线的楼主还是那个族裔。
 * 每回定楼主族裔前、换聊天时都抄一遍。
 */
export function remember(cs) {
    if (!cs) return;
    for (const p of darkPostsOf(cs)) {
        if (!p?.author || !p.opRace) continue;
        if (!cs.opRaces || typeof cs.opRaces !== 'object') cs.opRaces = {};
        if (!cs.opRaces[p.author]) cs.opRaces[p.author] = String(p.opRace);
    }
}

/** 这个楼主记过的族裔：加了好友的看联系人，没加的看 cs.opRaces、他的帖子。没有返回 ''。 */
export function opRaceOf(cs, nick) {
    if (!nick) return '';
    const c = (deps.contacts() || []).find(x => isOp(x) && (x.netFrom?.nick === nick || x.netData?.nick === nick));
    if (c?.netData?.race) return String(c.netData.race);
    remember(cs);
    return String(cs?.opRaces?.[nick] || '');
}

/** 他发过的头一个女人（帖子从早到晚，第一帖里的头一个；帖子清掉了的看加好友时记的那个）。 */
function firstWomanOf(cs, nick, fallback = '') {
    const p = darkPostsOf(cs).find(x => x?.kind === 'npc' && x.author === nick && (x.woman || x.women?.length));
    if (p) return String(p.women?.[0]?.name || p.women?.[0] || p.woman || '');
    return fallback;
}

/** 楼主的族裔：记过的照记过的；没记过的按他发的头一个女人那一边、按网名抽（同一个网名永远一样）。 */
export async function opRaceFor({ cs = deps.chatState(), nick = '', woman = '' } = {}) {
    const had = opRaceOf(cs, nick);
    if (had) return had;
    const w = firstWomanOf(cs, nick, woman) || woman;
    const her = await raceOfWoman(w);
    return pickRace({ side: sideOf(her), seed: nick || w, dist: await cardDist(), her });
}

/** 新开一条连载（还没有楼主网名）：跟她同一边，现抽一个。 */
export async function opRaceForNew({ woman, seed = '' } = {}) {
    remember(deps.chatState());
    const her = await raceOfWoman(woman);
    return pickRace({ side: sideOf(her), seed: seed || `${woman}|${Date.now()}|${Math.random()}`, dist: await cardDist(), her });
}

// 帖子、图上记着的女人
const SUBJ_RE = /\sSUBJECTS?\s*=\s*"([^"]*)"/gi;
function womenInPost(p) {
    if (!p) return [];
    const out = [];
    const add = (n) => { for (const x of String(n || '').split(/[,，、+]/)) { const t = x.trim(); if (t && !out.includes(t)) out.push(t); } };
    add(p.woman); add(p.subject);
    if (Array.isArray(p.women)) for (const w of p.women) add(w?.name || w);
    for (const k of ['pic', 'img', 'image']) if (typeof p[k] === 'string') for (const m of p[k].matchAll(SUBJ_RE)) add(m[1]);
    for (const k of ['images', 'pics']) if (Array.isArray(p[k])) for (const t of p[k]) if (typeof t === 'string') for (const m of t.matchAll(SUBJ_RE)) add(m[1]);
    return out;
}
const replyAuthors = (p) => [...(p?.replies || []), ...(p?.comments || [])].map(r => r?.author || r?.user || r?.authorName || '');

/** 跟他有关的帖子里的女人：他发的这一帖，再加上他回过帖的那些帖。 */
function womenAround(cs, nick, post) {
    const names = womenInPost(post);
    if (nick && cs) {
        const all = [...(cs.forum || []), ...(cs.xhs || []), ...darkPostsOf(cs)];
        for (const p of all) {
            if (!p || p === post) continue;
            const mine = (p.author || p.user || p.authorName) === nick;
            if (mine || replyAuthors(p).includes(nick)) for (const w of womenInPost(p)) if (!names.includes(w)) names.push(w);
        }
    }
    return names;
}

// 卡里"NPC生成"条目对族裔有规定（写了族裔、国籍、人种，或者直接点了哪国人）
const RULE_RACE = /族裔|国籍|人种|种族|混血|白人|黑人|拉丁|华人|日本人|韩国人|欧美|亚裔/;

/**
 * 网友的族裔。
 * @returns {Promise<{race:string, from:string}>} from：'post'（跟着帖子里的女人那一边）| 'card'（按卡里的分布）| 'rule'（卡里条目管，race 为空）
 */
export async function netRaceFor({ cs = deps.chatState(), nick = '', post = null, gender = '', npcRule = '' } = {}) {
    if (gender !== '男' && npcRule && RULE_RACE.test(npcRule)) return { race: '', from: 'rule' };
    const dist = await cardDist();
    const seed = nick || post?.title || String(Date.now());
    const women = womenAround(cs, nick, post);
    const sides = [], races = [];
    for (const w of women) { const r = await raceOfWoman(w); races.push(r); sides.push(sideOf(r)); }
    if (sides.length) {
        const a = sides.filter(s => s === 'asian').length;
        const side = a * 2 > sides.length ? 'asian' : a * 2 < sides.length ? 'west' : sides[0];
        // 亚裔这一边跟着这一边头一个女人的国家（七成同一国，pickRace 的 her）
        const her = races[sides.indexOf(side)] || '';
        return { race: pickRace({ side, seed, dist, her }), from: 'post' };
    }
    // 没有可跟的：按卡里人物的族裔分布抽（多半是华人的卡多半抽到华人）
    if (!dist.length) return { race: '中国人', from: 'card' };
    const side = pickW([['asian', dist.filter(r => sideOf(r) === 'asian').length], ['west', dist.filter(r => sideOf(r) === 'west').length]], seed, 'side');
    return { race: pickRace({ side, seed, dist }), from: 'card' };
}

/** 给写档案、写帖子的模型的话。role：'op'（暗格楼主发帖）| 'profile'（写网友档案，JSON 里有 race 栏）| 'opProfile'（写楼主档案，没有 race 栏） */
// nickFixed：续帖，网名已经定了，不再交代怎么起网名
export function raceLine(race, { role = 'profile', nickFixed = false } = {}) {
    const r = String(race || '').trim();
    if (!r) return '';
    const asian = raceInfo(r).asian;
    const cn = /中国|华|汉/.test(r);
    if (role === 'op') {
        const nick = nickFixed ? '' : `他的网名照一个${r}男人会起的样子起${cn ? '' : `，一看就不是中国人起的（${asian ? '可以是他那边的说法、罗马字，或者中文写的他那边的名字' : '多半是英文网名，或者洋名的中文音译'}），不带中国人的姓，不用"老陈""老王"这种叫法`}；`;
        return `- 楼主是${r}（插件定的，照这个写）。${nick}他住在这边、讲中文，帖子正文照旧用中文写，口气是他自己的${cn ? '' : '，可以带一两处他那边的说法'}。帖子里不用特地交代他是哪国人，提一句、让人看得出来就行。`;
    }
    return `- 这个人是${r}（插件定的，比上面"这个世界的底子"优先）：真名照${r}的起名习惯起${cn ? '' : asian ? '，照他本来的汉字写' : '，写成中文音译的全名'}；look 里的肤色、发色、眼睛颜色、脸上的特征照${r}写${/黑人|非裔/.test(r) ? '（dark skin，头发是黑人的发质和发型：short curly hair、buzz cut、cornrows、dreadlocks 这一类）' : ''}${role === 'profile' ? `；race 栏就写"${r}"` : ''}。`;
}

/** 长相 tag 跟族裔对上：黑人一定写 dark skin（把 pale/fair/light skin 换掉）。 */
export function fitLook(look, race) {
    let tags = String(look || '').split(',').map(t => t.trim()).filter(Boolean);
    if (/黑人|非裔|非洲/.test(String(race || ''))) {
        tags = tags.filter(t => !/^(pale|fair|light|white) skin$/.test(t));
        if (!tags.some(t => /dark skin|dark-skinned|brown skin|black skin/.test(t))) tags.splice(Math.min(1, tags.length), 0, 'dark skin', 'dark-skinned male');
    }
    return [...new Set(tags)].join(', ');
}

// ── 老楼主补族裔 ──
const HAN_NAME = /^[一-龥]{2,4}$/;
// 常见的中国姓（真名是这些姓开头的两到三个字，像中国人）
const CN_SURNAME = /^(王|李|张|刘|陈|杨|黄|赵|吴|周|徐|孙|马|朱|胡|郭|何|高|林|罗|郑|梁|谢|宋|唐|许|韩|冯|邓|曹|彭|曾|肖|田|董|袁|潘|于|蒋|蔡|余|杜|叶|程|苏|魏|吕|丁|任|沈|姚|卢|姜|崔|钟|谭|陆|汪|范|金|石|廖|贾|夏|韦|付|方|白|邹|孟|熊|秦|邱|江|尹|薛|闫|段|雷|侯|龙|史|陶|黎|贺|顾|毛|郝|龚|邵|万|钱|严|覃|武|戴|莫|孔|向|汤)/;
/**
 * 看他的长相 tag 和真名猜他是哪一边的什么人。
 * @returns {{race?:string, clash?:string}} race 看得出来的族裔；clash 跟这一边明显对不上的理由
 */
function guessFromLook(name, look, side) {
    const t = String(look || '').toLowerCase();
    const darkSkin = /dark skin|dark-skinned|black skin|very dark skin/.test(t);
    const westHair = /(?<!dyed )(blonde|platinum blonde|red|ginger|auburn) hair|blue eyes|green eyes|grey eyes|gray eyes/.test(t);
    const cnName = HAN_NAME.test(name) && CN_SURNAME.test(name) && !/·/.test(name);
    const foreignName = /·|•/.test(name);
    if (side === 'asian') {
        if (darkSkin) return { clash: '长相写的是黑皮肤，她是亚裔' };
        if (foreignName) return { clash: `真名「${name}」是洋名音译，她是亚裔` };
        if (/blue eyes|green eyes/.test(t)) return { clash: '长相写的是蓝眼睛/绿眼睛，她是亚裔' };
        if (cnName) return { race: '中国人' };
        return {};
    }
    if (cnName) return { clash: `真名「${name}」是中国人的名字，她是欧美那边的` };
    if (darkSkin) return { race: '美国黑人' };
    if (westHair) return { race: '美国白人' };
    return {};
}

/**
 * 老聊天里加了好友、还没有族裔的楼主：按他发过的头一个女人那一边补 netData.race（只补这一个字段）。
 * 明显对不上的不补，记 netData.raceSkip（下回不再试）。改了的返回列表，调的地方存档。
 */
export async function backfillOps(cs, contacts) {
    remember(cs);
    const out = [];
    for (const c of contacts || []) {
        if (!isOp(c) || !c.netData || c.netData.race || c.netData.raceSkip) continue;
        const nick = c.netFrom?.nick || c.netData.nick || '';
        const w = firstWomanOf(cs, nick, c.netData.woman || '');
        if (!w) continue;
        const side = sideOf(await raceOfWoman(w));
        const g = guessFromLook(c.name, c.netData.look || c.anchor?.prompt || '', side);
        if (g.clash) { c.netData.raceSkip = g.clash; out.push({ name: c.name, nick, woman: w, skip: g.clash }); continue; }
        c.netData.race = g.race || pickRace({ side, seed: nick || c.name, dist: await cardDist() });
        out.push({ name: c.name, nick, woman: w, race: c.netData.race, by: g.race ? 'look' : 'pick' });
    }
    return out;
}

// ── 同批两帖楼主撞了网名时的备用网名（代号 X 加）──
// index.js 的 darkWriteOne：后写好的那帖网名撞了，换成这里的一个。按这一帖的 post.opRace 分哪一边挑，
// 欧美楼主不拿"城西老李"这种中国人的网名；日本、韩国楼主用罗马字加数字这类，不用中国人的姓。
export const SPARE_NICKS = {
    cn: ['夜里不睡觉', '城西老李', '跑夜车的', '今晚又加班', '潜水好几年', '老烟枪一个', '晚归的人', '楼下修车的', '不爱说话的', '出差在外', '路过随手发', '老实巴交的'],
    jp: ['kenji_77', 'yuuto0412', 'hiro_88', 'taku_night', 'ryo2525', 'shota_1203', 'kaito_x', 'daiki77', 'naoki_09', 'souta_lurk'],
    kr: ['minjun_92', 'jiho0717', 'seojun_k', 'donghyun88', 'sungmin_01', 'jaewon_x', 'hyunwoo77', 'taeyang_09', 'joon_lurk', 'kyung_88'],
    west: ['nightowl_77', 'Jake_R', 'lonewolf88', 'mike_on_tour', 'DarkHorse_23', 'quiet_guy_9', 'Tom_Drifter', 'latenight_dan', 'carlos_v', 'Big_Rick', 'midnight_mark', 'trucker_joe'],
};
/** 楼主的族裔该用哪一组备用网名：欧美那边 west；亚裔那边日本 jp、韩国 kr，别的（含没写族裔的）cn。 */
export function spareGroup(race) {
    if (sideOf(race) === 'west') return 'west';
    const ph = String(raceInfo(race).phrase || '');
    return /japanese/.test(ph) ? 'jp' : /korean/.test(ph) ? 'kr' : 'cn';
}
/**
 * 挑一个备用网名：按 race 分组，避开 taken（这一批、最近几帖、这个聊天里已经用掉的网名）。都用掉了返回 ''。
 * rand 默认 Math.random（测试时换成固定的）。
 */
export function spareNick(race, taken = [], rand = Math.random) {
    const used = taken instanceof Set ? taken : new Set(taken || []);
    const pool = SPARE_NICKS[spareGroup(race)].filter(n => !used.has(n));
    return pool.length ? pool[Math.floor(rand() * pool.length) % pool.length] : '';
}

export const __test = { localRaceInfo, pickW, label, womenInPost, womenAround, guessFromLook, WEST_POOL, hash };
