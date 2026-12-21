// v28（代号 U2）：他在私聊 / 群里叫一个网友去暗格发帖，网友答应了，暗格里就真有这一帖。
// 用户原话："让网友/暗格网友发帖不会自己在暗格发帖。"
// 原来：暗格楼主有一条"说话叫他发帖"的路（lib/dark-offer-run.js）；普通网友、暗格上回帖加的网友没有——
//   提示词里没告诉模型这件事能做成，回话里也没有动作标记，模型嘴上答应"这就发"，插件什么都不做。
//
// 两层认法：
//   1. 发之前认他的话（lib/dark-offer.js 的 isOfferAsk / isOfferFollowUp）：认出来了，这一回合给模型一段"应下来、不写帖子内容"的交代，
//      回完以后插件在后台写帖子、存进暗格、排画图、聊天里丢一张帖子卡片（他那一句"发好了"）。
//   2. 话没认出来、网友在回话里应下来要发：提示词里常带一句，叫模型在 PHONE 块最后写 <DARKPOST N="几张" WHO="照片里的人"/>，
//      插件看到这一行照样去发（暗格楼主也认这一行，走 lib/dark-offer-run.js 的 runOffer）。
//
// 两种帖：
//   · 女网友：她用小号发她自己，照片是她照他说的新拍的（跟"让她发帖"发到匿名论坛一样排照片），post.kind = 'her'；
//   · 男网友（油腻下头男）：替他发他女人的照片，post.kind = 'net'、post.mode = 'share'。照片先用他在这个对话（群）里传给网友的那几张，
//     一张都没传过的，插件照他的话排一套（帖子里说是他私下传的）。没说发谁、也没传过照片：这一回合网友问他发哪位、叫他先传照片（cs.netPostTurn 记着"等他说"），
//     他下一句点了名、传了照片，或者回一句"发吧"，就发。
//
// 接口（index.js 调；别人要用也照这几个）：
//   setup(deps)                                  deps 见下面
//   isNetPoster(c)                               这个联系人走这条路（网友、不是暗格楼主、不是还没加好友的评论区网友）
//   beforeSend(chatId, { thread?, groupId?, text, relay? }) → bool   他发一句之前调；true = 这一句是叫网友发帖
//   turnNote(chatId, c, userName) → ''|一段      私聊回合给模型的那一段（认出来了是"这一回合怎么应"，没认出来是 DARKPOST 那一句）
//   groupTurnNote(chatId, groupId, userName) → ''|一段
//   afterReply(chatId, { thread?, groupId?, raw, parsed })   手机回合回完：照这一回合的交代或者回话里的 DARKPOST 发帖；回话里的 DARKPOST 从消息里去掉
//   runNetPost({ chatId, c, plan, place }) → Promise<post|null>
//
// 存在 cs 里：
//   cs.netPostTurn = { [网友名 | 'group:'+群id]: { who, kind:'her'|'share', women:[名字], n, ask, showFace, note, at, fired, wait? } }
//       wait = 男网友问了"发哪位"、等他下一句；fired = 这一回合已经发了（重新生成不重发）。下一句不是叫发帖（也不是在等的那一句）就删。
// 帖子上的字段：post.netBy = 网友联系人名；post.kind 'her'（女网友小号）/ 'net'（男网友代发，mode 'share'）；post.say = 丢卡片时那一句（存完删掉）。

import * as State from './state.js';
import * as Journal from './journal.js';
import * as DarkDraw from './dark-draw.js';
import * as Clock from './clock.js';
import * as Regulars from './regulars.js';
import * as Offer from './dark-offer.js';
import * as DarkOfferRun from './dark-offer-run.js';   // 暗格楼主嘴上应了、话没被认出来：照样叫他发
import { isDarkOp } from './dark-facts.js';
import { generateNetPost, pickShotSet, buildDarkPicTag, DARK_SET_SIZE } from './darkforum-api.js';
import { SELF_SHOTS, buildPicTag, picAttr } from './social.js';
import { postHeat } from './oily-netizen.js';
import { cut } from './text-safe.js';
import { escapeHtml } from './util.js';
import { icon } from './icons.js';

/**
 * deps = {
 *   userName() → 他的名字；darkName() → 卡里这个论坛叫什么；darkForumEntry() → Promise<{ name, rules }>；
 *   darkWomanInfo(chatId, name) → { name, profile }；womenNames() → 卡里的女人（固定角色）的名字；
 *   groupsHere(chatId) → [{ id, name, members: [{ name, contact }] }]；
 *   planShots({ who, instruction, n, platform: '匿名论坛' }) → Promise<pic 标签[]>（index.js 的 planCommandShots）；
 *   imageNote(chatId, images, max) → 照片里是什么；subjectOf(chatId, 图地址或 pic 标签) → 照片里是谁；
 *   rerender()；toast(kind, msg)
 * }
 */
let deps = null;
export function setup(d) { deps = d; }

const running = new Set();
const say = (kind, msg) => { try { deps?.toast?.(kind, msg); } catch { /* 没有 toastr */ } };
const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => cut(flat(s), n);
const isMan = (c) => c?.netData?.gender === '男';

export function isNetPoster(c) {
    return !!(c && c.net && !c.netStranger && !isDarkOp(c));
}
/** 卡里的女人（固定角色）：他叫她去暗格发帖，她用小号发她自己（v28-U2 追加，用户定的）。 */
export function isFixedPoster(c) {
    return !!(c && !c.net && !c.tempOrigin && (deps?.womenNames?.() || []).includes(c.name));
}
/** 走这条路的人：网友，或者卡里的女人。 */
export function isPoster(c) { return isNetPoster(c) || isFixedPoster(c); }

function turns(cs) {
    if (!cs.netPostTurn || typeof cs.netPostTurn !== 'object') cs.netPostTurn = {};
    return cs.netPostTurn;
}
function darkName() { return (deps?.darkName?.() || '暗格'); }

// ─────────────────────────── 认话 ───────────────────────────

const CN_N = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 };
/** 话里说了几张（"发三张""9 张"），没说返回 0。 */
export function countOf(text) {
    const m = String(text || '').match(/(\d{1,2}|十[一二]?|[一两二三四五六七八九])\s*张/);
    if (!m) return 0;
    const k = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : (CN_N[m[1]] || 0);
    return Math.max(0, Math.min(DARK_SET_SIZE, k));
}
const wantsFace = (t) => /露脸|不打码|别打码/.test(t) && !/(不|别|不要)露脸/.test(t);
// 话里说的是别的板块（论坛、小红书、朋友圈），没说暗格：不归这条路（让她发帖的按钮管那几处）
function otherBoard(t) {
    const D = darkName();
    if (/暗格|匿名/.test(t) || (D && t.includes(D))) return false;
    return /(朋友圈|小红书|贴吧|论坛|微博|抖音)/.test(t);
}

/** 话里点了卡里哪个女人（全名、三个字名字的后两个字）。 */
function namedWoman(text, names = []) {
    const t = String(text || '');
    return names.find(n => n && (t.includes(n) || (n.length >= 3 && t.includes(n.slice(-2))))) || '';
}

/**
 * 他在这个对话（群）里传给网友的照片：私聊里他转来的聊天记录里的图、他发的图；群里还有她自己发在群里的。
 * @returns {{img:string, who:string}[]} 从早到晚；who = 照片里是谁（认不出是 ''）
 */
function sentPhotos(chatId, cs, place) {
    const out = [];
    const subj = (x, fallback = '') => { try { return deps?.subjectOf?.(chatId, x) || fallback; } catch { return fallback; } };
    const list = place.kind === 'group' ? (cs.groupThreads?.[place.id] || []) : (cs.threads?.[place.id] || []);
    for (const m of list) {
        if (!m) continue;
        const mine = !!m.me;
        for (const it of (m.relay?.items || [])) if (mine && it?.kind === 'image' && it.url) out.push({ img: it.url, who: subj(it.url, it.who && State.findContact(it.who) && !State.findContact(it.who).net ? it.who : '') });
        if (m.pic && (mine || place.kind === 'group')) {
            const who = /^<pic/i.test(String(m.pic)) ? (picAttr(m.pic, 'SUBJECT') || subj(m.pic)) : subj(m.pic, mine ? '' : m.from);
            if (mine || (who && who === m.from)) out.push({ img: m.pic, who });
        }
        for (const u of (Array.isArray(m.images) ? m.images : [])) if (mine && u) out.push({ img: u, who: subj(u) });
    }
    return out;
}

/**
 * 他这一句（和这个对话里的情况）是叫网友发什么帖。不是返回 null。
 * @returns {{kind:'her'|'share', women:string[], n:number, ask:string, showFace:boolean, photos:string[], named:boolean, wait?:boolean}|null}
 */
function planFor({ chatId, cs, c, text, place, relay = null, force = false }) {
    const t = String(text || '');
    const key = place.kind === 'group' ? `group:${place.id}` : c.name;
    const prev = turns(cs)[key];
    const theirs = place.kind === 'group'
        ? Offer.theirLast((cs.groupThreads?.[place.id] || []).filter(m => m?.me || m?.from === c.name))
        : Offer.theirLast(cs.threads?.[c.name]);
    const waiting = prev?.wait && prev.who === c.name;
    const relayPics = (relay?.items || []).some(it => it?.kind === 'image');
    const names = (deps?.womenNames?.() || []).filter(Boolean);
    const named = namedWoman(t, names);
    let ask = force || (Offer.isOfferAsk(t) && !otherBoard(t)) || Offer.isOfferFollowUp(t, theirs);
    // 男网友问了"发哪位、先传照片"，他这一句点了名或者传了照片：接着发
    if (!ask && waiting && (named || relayPics || Offer.isOfferFollowUp(t, '发帖'))) ask = true;
    if (!ask) return null;
    const n0 = countOf(t) || countOf(prev?.ask || '');
    const showFace = wantsFace(t) || (waiting && !!prev.showFace);
    const askText = waiting && prev.ask && !Offer.isOfferAsk(t) ? `${prev.ask}${t && !relayPics ? `；${t}` : ''}` : t;
    if (!isMan(c)) {
        // 她发她自己：话里点的是别的女人（"叫晚晴去发""把清棠发上去"），不是叫她自己发，不归这条路（叫她去叫别人做事那一路，v28-U3）
        if (!force && names.some(n => n !== c.name && namedWoman(t, [n])) && !namedWoman(t, [c.name])) return null;
        return { kind: 'her', women: [c.name], n: n0 || DARK_SET_SIZE, ask: cut(askText, 200), showFace, photos: [], named: true };
    }
    // 男网友：发谁 → 话里点的名；不然他传过的照片里最近那个人
    const sent = sentPhotos(chatId, cs, place);
    if (relayPics) for (const it of relay.items) if (it?.kind === 'image' && it.url) sent.push({ img: it.url, who: (() => { try { return deps?.subjectOf?.(chatId, it.url) || ''; } catch { return ''; } })() || (names.includes(it.who) ? it.who : '') });
    let woman = named || (waiting ? prev.women?.[0] || '' : '');
    if (!woman) woman = [...sent].reverse().map(x => x.who).find(w => w && names.includes(w)) || '';
    if (!woman) {
        // 群里只有一个固定女角色：就是她
        if (place.kind === 'group') {
            const g = (deps?.groupsHere?.(chatId) || []).find(x => x.id === place.id);
            const ws = (g?.members || []).filter(m => m.contact && !m.contact.net && names.includes(m.name)).map(m => m.name);
            if (ws.length === 1) woman = ws[0];
        }
    }
    if (!woman) return { kind: 'share', women: [], n: n0, ask: cut(askText, 200), showFace, photos: [], named: false, wait: true };
    const hers = sent.filter(x => x.who === woman || (!x.who && !named)).map(x => x.img);
    const n = n0 || (hers.length ? Math.min(hers.length, DARK_SET_SIZE) : DARK_SET_SIZE);
    return { kind: 'share', women: [woman], n, ask: cut(askText, 200), showFace, photos: hers.slice(-n), named: !!named || t.includes(woman) || theirs.includes(woman) };
}

// ─────────────────────────── 给模型的交代 ───────────────────────────

function noteFor({ c, plan, userName, inGroup = false }) {
    const U = userName || '他';
    const D = darkName();
    const ask = plan.ask ? `（原话：「${clip(plan.ask, 80)}」）` : '';
    const where = inGroup ? '群里' : '聊天里';
    const tail = `- 不在${where}写帖子的内容，不发照片、不写 pic 标签，也不写 DARKPOST 那一行。帖子插件另外写好发出去，发好以后${where}会出现一张帖子卡片，${isMan(c) ? '他' : '她'}不用说"链接在这"。`;
    if (plan.kind === 'her') {
        return `## 这一回合：${U} 叫 ${c.name} 去${D}发帖
${U} 这一句是叫 ${c.name} 用小号在${D}（匿名论坛）发一帖${ask}。她照办：照片是她照他说的新拍的 ${plan.n} 张${plan.showFace ? '，露着脸' : '，眼睛打着黑条，看不出是谁'}。
- ${c.name} 这一回合只回一两条：照她对 ${U} 的口气应下来（害羞、嗔他一句、说这就去拍、去发都行），说的跟他要的对得上（拍什么、发几张）。
${tail}`;
    }
    if (!plan.women.length) {
        return `## 这一回合：${U} 叫 ${c.name} 去${D}发帖，可没说发谁
${U} 这一句叫 ${c.name} 去${D}（匿名论坛）发一帖${ask}，可没说发哪位，这个对话里也还没传过照片给他。${c.name} 一口答应，兴奋得不行，问 ${U} 发哪位嫂子、叫 ${U} 先传几张照片过来。不发照片、不写 pic 标签，也不写 DARKPOST 那一行。`;
    }
    const w = plan.women[0];
    const callHer = plan.named ? w : '照片里的那位嫂子';
    const src = plan.photos.length ? `（就是 ${U} 在这个${inGroup ? '群' : '对话'}里传给他的那 ${plan.photos.length} 张）` : `（${U} 这就私下传给他 ${plan.n} 张，他手里有了）`;
    return `## 这一回合：${U} 叫 ${c.name} 把${callHer}的照片发到${D}上
${U} 这一句是叫 ${c.name} 在${D}（匿名论坛）发一帖，发的是${callHer}的照片${src}${ask}。他照办，${plan.showFace ? '露着脸' : '照片上她的眼睛打黑条'}。
- ${c.name} 这一回合只回一两条：油腻下头男的口气，兴奋、巴结 ${U}，应下来说马上发，可以顺嘴说一句打算怎么写、等着看兄弟们怎么说。
${tail}`;
}

/** 没认出来时常带的那一句：网友应下来要发帖，就写 DARKPOST。 */
function markHint(c, userName, inGroup = false) {
    const U = userName || '他';
    const D = darkName();
    const ta = isMan(c) ? '他' : '她';
    return `## ${U} 叫 ${c.name} 去${D}发帖时
要是 ${U} ${inGroup ? '在群里' : '这一句'}叫 ${c.name} 去${D}（匿名论坛）发帖，${c.name} 应下来要发：消息照常回（不在聊天里写帖子内容、不发照片），PHONE 块最后另起一行写 <DARKPOST FROM="${c.name}"${isMan(c) ? ' WHO="照片里那个女人的名字（不知道就空着）"' : ''} N="几张（没说就空着）"/>，帖子由插件这就发出去、发好会出现帖子卡片：所以这一回合不再问他发什么、不说"晚点""晚上再发"，照他这句话的意思就发了。${U} 没叫${ta}发帖，就不写这一行。`;
}

export function turnNote(chatId, c, userName) {
    if (!deps || !isPoster(c)) return '';
    const t = turns(State.getChatState(chatId))[c.name];
    if (t && !t.fired) return t.note;
    return markHint(c, userName);
}

export function groupTurnNote(chatId, groupId, userName) {
    if (!deps) return '';
    const t = turns(State.getChatState(chatId))[`group:${groupId}`];
    if (t && !t.fired) return t.note;
    const g = (deps.groupsHere?.(chatId) || []).find(x => x.id === groupId);
    const nets = (g?.members || []).filter(m => isPoster(m.contact));
    if (!nets.length) return '';
    const U = userName || '他';
    const D = darkName();
    // 群里有暗格楼主：叫人发帖归楼主那条路（lib/dark-offer-run.js），这一句不放
    if ((g?.members || []).some(m => isDarkOp(m.contact))) return '';
    return `## ${U} 在群里叫谁去${D}发帖时
要是 ${U} 点名叫群里的 ${nets.map(m => m.name).join('、')} 里的一个人去${D}（匿名论坛）发帖、那个人应下来要发：群消息照常回（不写帖子内容、不发照片），PHONE 块最后另起一行写 <DARKPOST FROM="那个人的名字" WHO="照片里那个女人的名字（女的发她自己就写她自己）" N="几张（没说就空着）"/>，帖子由插件这就发出去：那个人这一回合不再问发什么、不说"晚点再发"。没叫谁发帖就不写这一行。`;
}

// ─────────────────────────── 发之前 ───────────────────────────

/** 他发一句之前调。见文件开头。 */
export function beforeSend(chatId, { thread = '', groupId = '', text = '', relay = null } = {}) {
    if (!deps) return false;
    const cs = State.getChatState(chatId);
    const userName = deps.userName?.() || '他';
    if (groupId) {
        const key = `group:${groupId}`;
        const g = (deps.groupsHere?.(chatId) || []).find(x => x.id === groupId);
        const nets = (g?.members || []).filter(m => isPoster(m.contact));
        const prev = turns(cs)[key];
        const t = String(text || '');
        // 叫的是谁：话里点了名（名字、三个字名字的后两个字、网名），群里只有一个能发的就是他；在等的那个人接着算
        let who = nets.find(m => t.includes(m.name) || (m.name.length >= 3 && t.includes(m.name.slice(-2))) || (m.contact.netData?.nick && t.includes(m.contact.netData.nick)));
        if (!who && prev?.wait) who = nets.find(m => m.name === prev.who);
        if (!who && nets.length === 1) who = nets[0];
        // 群里有暗格楼主：叫人发帖归楼主那条路（lib/dark-offer-run.js），这里不管（不然两条路各发一帖）
        const hasOp = (g?.members || []).some(m => isDarkOp(m.contact));
        // 男网友要发的是"她"：点到的名字是群里的女人时，叫的是男网友替他发她（只有一个男网友时）
        if (who && isFixedPoster(who.contact)) { const men = nets.filter(m => isMan(m.contact)); if (men.length === 1 && men.some(m => t.includes(m.name) || (m.contact.netData?.nick && t.includes(m.contact.netData.nick)))) who = men[0]; }
        const plan = who && !hasOp ? planFor({ chatId, cs, c: who.contact, text: t, place: { kind: 'group', id: groupId }, relay }) : null;
        if (!plan) { if (prev) { delete turns(cs)[key]; State.save(); } return false; }
        turns(cs)[key] = { who: who.name, ...plan, at: Date.now(), fired: !!plan.wait, note: noteFor({ c: who.contact, plan, userName, inGroup: true }) };
        State.save();
        return true;
    }
    const c = State.findContact(thread);
    if (!isPoster(c)) return false;
    const plan = planFor({ chatId, cs, c, text, place: { kind: 'sms', id: c.name }, relay });
    if (!plan) { if (turns(cs)[c.name]) { delete turns(cs)[c.name]; State.save(); } return false; }
    turns(cs)[c.name] = { who: c.name, ...plan, at: Date.now(), fired: !!plan.wait, note: noteFor({ c, plan, userName }) };
    State.save();
    return true;
}

// ─────────────────────────── 回完以后 ───────────────────────────

const MARK_RE = /<\s*DARKPOST\b([^>]*?)\/?\s*>(?:\s*<\/DARKPOST>)?/gi;
function marksIn(raw) {
    const out = [];
    for (const m of String(raw || '').matchAll(MARK_RE)) {
        const a = {};
        for (const x of String(m[1]).matchAll(/([A-Za-z]+)\s*=\s*"([^"]*)"/g)) a[x[1].toUpperCase()] = x[2].trim();
        out.push(a);
    }
    return out;
}
/** 回话里的 DARKPOST 从消息正文里去掉（模型偶尔写进 SMS 里面）。 */
function stripMarks(parsed) {
    for (const k of ['sms', 'group']) for (const m of (parsed?.[k] || [])) if (m && typeof m.content === 'string' && /DARKPOST/i.test(m.content)) m.content = m.content.replace(MARK_RE, '').trim();
    for (const k of ['sms', 'group']) if (Array.isArray(parsed?.[k])) parsed[k] = parsed[k].filter(m => m.pic || m.type === 'sticker' || String(m.content || '').trim() || m.forward);
}

/** 回话原文里的 DARKPOST 去掉（存进楼层以前；不去掉的话以后几回合模型看着历史又写一遍）。 */
export function stripRaw(raw) {
    return typeof raw === 'string' && /DARKPOST/i.test(raw) ? raw.replace(MARK_RE, '').replace(/\n{3,}/g, '\n\n') : raw;
}
/** 这个对话（私聊名或群 id）这一回合是不是叫网友发帖、还没发（组提示词时不按"要图"的回合组）。 */
export function pendingFor(chatId, thread) {
    const ts = State.getChatState(chatId).netPostTurn || {};
    const t = ts[thread] || ts[`group:${thread}`];
    return !!(t && !t.fired);
}

/** 手机回合回完。见文件开头。 */
export function afterReply(chatId, { thread = '', groupId = '', raw = '', parsed = null } = {}) {
    if (!deps) return;
    const marks = marksIn(raw);
    if (parsed) stripMarks(parsed);
    const cs = State.getChatState(chatId);
    const key = groupId ? `group:${groupId}` : thread;
    if (!key) return;
    const t = turns(cs)[key];
    const place = groupId ? { kind: 'group', id: groupId } : { kind: 'sms', id: thread };
    const lastSaid = () => {
        const list = groupId ? (cs.groupThreads?.[groupId] || []) : (cs.threads?.[thread] || []);
        for (let i = list.length - 1; i >= 0; i--) if (list[i]?.me && list[i].content) return String(list[i].content);
        return '';
    };
    if (t && !t.fired) {
        const c = State.findContact(t.who);
        if (!isPoster(c)) return;
        t.fired = true;
        // 照片在帖子里：这一回合他（她）在聊天里写了图的，图拿掉、字留着
        if (parsed) for (const k of ['sms', 'group']) {
            for (const m of (parsed[k] || [])) if (m && m.from === c.name && m.pic) { m.pic = null; m.subjects = []; }
            if (Array.isArray(parsed[k])) parsed[k] = parsed[k].filter(m => m.pic || m.type === 'sticker' || String(m.content || '').trim() || m.forward);
        }
        State.save();
        setTimeout(() => { runNetPost({ chatId, c, plan: t, place }).catch(e => console.error('[smart-phone] 网友发帖', e)); }, 300);
        return;
    }
    if (!marks.length || t) return;     // 这一回合认出来过（发了，或者在等他说发谁）：回话里的标记不再算
    const mk = marks[0];
    const name = mk.FROM || (groupId ? '' : thread);
    const c = State.findContact(name) || (groupId ? null : State.findContact(thread));
    if (!c) return;
    // 暗格楼主：走楼主发帖那条路（这一回合他的话没被认出来，楼主嘴上应了）
    if (isDarkOp(c)) {
        if (cs.darkOfferTurn?.[c.name] || groupId) return;
        const women = [mk.WHO && (deps.womenNames?.() || []).includes(mk.WHO) ? mk.WHO : c.netData?.woman].filter(Boolean);
        if (women.length) setTimeout(() => { DarkOfferRun.runOffer({ chatId, op: c, women, ask: cut(lastSaid(), 200), showFace: false, place, quiet: true }).catch(e => console.error('[smart-phone] 楼主发帖', e)); }, 300);
        return;
    }
    if (!isPoster(c)) return;
    const said = lastSaid();
    let plan = planFor({ chatId, cs, c, text: said, place, force: true });
    if (!plan) return;
    const n = Math.max(0, Math.min(DARK_SET_SIZE, parseInt(mk.N, 10) || 0));
    if (n) plan.n = n;
    if (plan.kind === 'share' && !plan.women.length && mk.WHO && (deps.womenNames?.() || []).includes(mk.WHO)) {
        plan = { ...plan, women: [mk.WHO], wait: false, n: plan.n || DARK_SET_SIZE, photos: sentPhotos(chatId, cs, place).filter(x => x.who === mk.WHO).map(x => x.img).slice(-(plan.n || DARK_SET_SIZE)) };
    }
    if (plan.kind === 'share' && !plan.women.length) return;    // 不知道发谁：不发（下回合他说了再认）
    if (!plan.n) plan.n = DARK_SET_SIZE;
    turns(cs)[key] = { who: c.name, ...plan, at: Date.now(), fired: true, note: '', viaMark: true };
    State.save();
    setTimeout(() => { runNetPost({ chatId, c, plan, place }).catch(e => console.error('[smart-phone] 网友发帖', e)); }, 300);
}

// ─────────────────────────── 写帖子 ───────────────────────────

/** 画图插件排的比说好的少（姿势库连不上时常这样）：后面用匿名论坛自己那几套构图补够，张数跟聊天里答应的对得上。 */
function fillUp(tags, who, plan) {
    if (tags.length >= plan.n) return tags;
    const stamp = Date.now().toString(36);
    const more = pickShotSet(DARK_SET_SIZE, [], { showFace: !!plan.showFace }).slice(1, 1 + plan.n - tags.length);
    return [...tags, ...more.map((x, i) => buildDarkPicTag(who, x, `npf_${stamp}_${i + 1}`, { outfit: '平时', showFace: !!plan.showFace }))];
}
/** 女网友的照片：照他的话新排 n 张（画图插件排不出来就用匿名论坛自己那几套构图）。 */
async function herShots(c, plan) {
    let tags = [];
    try { tags = (await deps.planShots?.({ who: c.name, instruction: plan.ask || '在家里拍几张私房照发上去', n: plan.n, platform: '匿名论坛' })) || []; } catch { tags = []; }
    if (tags.length) return fillUp(tags.slice(0, plan.n), c.name, plan);
    const stamp = Date.now().toString(36);
    const sh0 = SELF_SHOTS[Math.floor(Math.random() * SELF_SHOTS.length)];
    const first = buildPicTag({ subject: c.name, outfit: sh0.outfit, pose: sh0.pose, zh: sh0.zh, tags: sh0.tags, n: `np_${stamp}_0`, hide: plan.showFace ? '' : 'bar' });
    if (plan.n <= 1) return [first];
    const set = pickShotSet(DARK_SET_SIZE, [], { showFace: !!plan.showFace });
    return [first, ...set.slice(1, plan.n).map((x, i) => buildDarkPicTag(c.name, x, `np_${stamp}_${i + 1}`, { outfit: '平时', showFace: !!plan.showFace }))];
}
/** 男网友代发的照片：他传过的那几张；一张没有就照他的话给她排一套。 */
async function shareShots(woman, plan) {
    if (plan.photos?.length) return plan.photos.slice(-DARK_SET_SIZE);
    let tags = [];
    try { tags = (await deps.planShots?.({ who: woman, instruction: plan.ask || '', n: plan.n, platform: '匿名论坛' })) || []; } catch { tags = []; }
    if (tags.length) return fillUp(tags.slice(0, plan.n), woman, plan);
    const stamp = Date.now().toString(36);
    const set = pickShotSet(DARK_SET_SIZE, [], { showFace: !!plan.showFace });
    return set.slice(0, plan.n).map((x, i) => buildDarkPicTag(woman, x, `nps_${stamp}_${i + 1}`, { outfit: '平时', showFace: !!plan.showFace }));
}

/**
 * 叫这个网友发一帖（说话、回话里的 DARKPOST 两条路都走它）。
 * @param {object} p
 * @param {string} p.chatId
 * @param {object} p.c 网友联系人
 * @param {{kind:'her'|'share', women:string[], n:number, ask:string, showFace:boolean, photos?:string[]}} p.plan
 * @param {{kind:'sms'|'group', id:string}} p.place 帖子卡片丢回哪儿
 * @returns {Promise<object|null>}
 */
export async function runNetPost({ chatId, c, plan, place }) {
    if (!deps || !isPoster(c) || !plan) return null;
    const woman = plan.kind === 'her' ? c.name : plan.women?.[0];
    if (!woman) return null;
    const runKey = `${chatId}::${c.name}`;
    if (running.has(runKey)) { say('info', `${c.name} 还在写上一帖`); return null; }
    running.add(runKey);
    try {
        const cs = State.getChatState(chatId);
        const userName = deps.userName?.() || '他';
        const forum = await deps.darkForumEntry();
        const D = forum?.name || darkName();
        say('info', `${c.name} 正在${D}上发帖…`);
        const images = plan.kind === 'her' ? await herShots(c, plan) : await shareShots(woman, plan);
        const photoNote = images.length ? (deps.imageNote?.(chatId, images, DARK_SET_SIZE) || '') : '';
        const heat = postHeat({ photoNote, content: plan.ask }) || 'lewd';
        const usedNames = (cs.darkForum || []).slice(-3).flatMap(p => [p.author, ...(p.replies || []).map(r => r.author)]).filter(Boolean);
        const list = place.kind === 'group' ? (cs.groupThreads?.[place.id] || []) : (cs.threads?.[c.name] || []);
        const chat = list.slice(-4).map(m => `${m.me ? userName : (m.from || c.name)}：${clip(m.content, 80)}`).filter(x => !/：$/.test(x)).join('\n');
        const nd = c.netData || {};
        // 卡里的女人：小号网名记在 cs.darkAlts（联系人上不加 netData，免得被当成网友）；档案照暗格写帖时读的那一份
        const fixed = isFixedPoster(c);
        if (fixed && (!cs.darkAlts || typeof cs.darkAlts !== 'object')) cs.darkAlts = {};
        const poster = plan.kind === 'her'
            ? { name: c.name, nick: (fixed ? cs.darkAlts[c.name] : nd.darkAlt) || '', profile: fixed ? (deps.darkWomanInfo?.(chatId, c.name)?.profile || '') : String(c.rawContent || '').slice(0, 900) }
            : { name: c.name, nick: nd.nick || c.name, profile: String(c.rawContent || '').slice(0, 600) };
        const wInfo = plan.kind === 'her' ? null : (deps.darkWomanInfo?.(chatId, woman) || { name: woman, profile: '' });
        const j = await generateNetPost({
            kind: plan.kind, poster, woman: wInfo, userName, ask: plan.ask, photoNote, n: images.length, forum,
            showFace: !!plan.showFace, heat, usedNames, chat,
        });
        if (!j) { say('warning', `${c.name} 这一帖没写出来（看看手机 API 设置，或者再叫一次）`); return null; }
        if (plan.kind === 'her' && j.nick) {
            if (fixed) { if (!cs.darkAlts[c.name]) cs.darkAlts[c.name] = j.nick; }
            else if (!nd.darkAlt) { nd.darkAlt = j.nick; c.netData = nd; }
        }
        const ts = Date.now();
        const id = plan.kind === 'her' ? `dark_her_${ts}` : `dark_net_${ts}`;
        const time = Clock.hhmm(cs);
        const post = {
            id, kind: plan.kind === 'her' ? 'her' : 'net', from: plan.kind === 'her' ? 'her' : 'stranger',
            author: j.nick, title: j.title, content: j.content,
            woman, mode: plan.kind === 'her' ? '' : 'share', showFace: !!plan.showFace,
            ...(plan.kind === 'her' ? { commandedByUser: true, commandInstruction: cut(plan.ask || '', 300) } : {}),
            netBy: c.name, photoNote: j.photoNote || photoNote, pic: null, images, heat,
            replies: j.replies.map(r => ({ ...r, time })), time, stamp: Clock.stamp(cs),
            likes: Math.floor(Math.random() * 900) + 80,
        };
        if (!Array.isArray(cs.darkForum)) cs.darkForum = [];
        cs.darkForum.push(post);
        try { Regulars.notePosted(cs, post, 'dark'); } catch (e) { console.warn('[smart-phone] 关注通知', e); }
        State.save();
        try { DarkDraw.enqueuePost(chatId, post.id); } catch (e) { console.warn('[smart-phone] 排画图队列', e); }
        dropCard({ chatId, cs, c, post, place, darkName: D, line: j.say, userName });
        say('success', `${c.name} 在${D}发好了`);
        return post;
    } finally {
        running.delete(runKey);
        try { deps.rerender?.(); } catch { /* 界面没开 */ }
    }
}

/** 帖子卡片丢进他叫网友发帖的那个对话，记事件，几回合里网友记得自己发了什么。 */
function dropCard({ chatId, cs, c, post, place, darkName: D, line, userName }) {
    const forward = {
        platform: 'dark', postId: post.id, pfName: D, author: post.author,
        title: cut(post.title || '', 60), snippet: cut(String(post.content || '').replace(/\s+/g, ' '), 70), thumb: '', n: (post.images || []).length,
    };
    const msg = { from: c.name, type: 'text', content: line || (isMan(c) ? '哥，发好了' : '发好了…'), time: Clock.hhmm(cs), me: false, forward };
    const what = post.kind === 'her'
        ? `${userName} 叫 ${c.name} 用小号在${D}发了一帖《${clip(post.title, 30)}》，照片是她自己（${post.images.length} 张，${post.showFace ? '露着脸' : '没露脸'}）`
        : `${userName} 叫网友 ${c.name}（「${post.author}」）在${D}发了一帖《${clip(post.title, 30)}》，照片是 ${post.woman}（${post.images.length} 张，${post.showFace ? '露着脸' : '没露脸'}），说是网上一个大哥传给他的`;
    let members = [];
    if (place.kind === 'group') {
        const g = (deps.groupsHere?.(chatId) || []).find(x => x.id === place.id);
        members = (g?.members || []).map(m => m.name);
        State.appendGroupMessages(chatId, place.id, [msg]);
        Journal.log(chatId, { kind: 'forward', who: members, venue: `group:${place.id}`, ref: `post:dark:${post.id}`, text: `${what}；帖子卡片丢在了群里，群里的人都看见了` });
    } else {
        State.activateChatThread(chatId, c.name);
        State.appendMessages(chatId, [msg]);
        Journal.log(chatId, { kind: post.kind === 'her' ? 'post' : 'dark', who: [c.name], venue: `sms:${c.name}`, ref: `post:dark:${post.id}`, text: what });
    }
    if (!cs.threadNotes || typeof cs.threadNotes !== 'object') cs.threadNotes = {};
    const ta = isMan(c) ? '他' : '她';
    cs.threadNotes[place.kind === 'group' ? place.id : c.name] = {
        left: 3,
        text: `## 刚才的事：${c.name} 在${D}上发了帖
${c.name} 应 ${userName} 的要求，在${D}上发了《${clip(post.title, 30)}》（网名「${post.author}」，${post.images.length} 张照片${post.kind === 'her' ? '，是她自己' : `，是 ${post.woman}`}），帖子卡片${place.kind === 'group' ? '在群里，群里的人都看见了' : '在这个聊天里'}。${ta}记得帖子里写了什么，提到就照帖子说：${clip(post.content, 160)}${members.includes(post.woman) && post.kind !== 'her' ? `\n${post.woman} 知道自己的照片被发上去了：又羞又恼，嘴上骂，照旧由着他们。` : ''}`,
    };
    State.save();
}

// ─────────────────────────── 男网友私聊页上的"让他发帖"按钮（v28-U2 追加，用户定的） ───────────────────────────

/**
 * 男网友的"让他发帖"弹窗：选发谁（卡里的女人，默认是他转给网友的照片里最近那个）、露不露脸、一句要求。
 * 照片先用他转给这个网友的那几张，一张没有就照他的话新排一套。点了以后聊天里留他一句话，帖子在后台写（runNetPost）。
 * deps 里要有 chatId()、modalHost()（index.js 的 setup 给）。
 */
export function openShareModal({ thread = '' } = {}) {
    if (!deps || document.getElementById('sp-netpost-modal')) return;
    const c = State.findContact(thread);
    if (!isNetPoster(c) || !isMan(c)) return;
    const chatId = deps.chatId?.() || 'default';
    const cs = State.getChatState(chatId);
    const place = { kind: 'sms', id: c.name };
    const names = (deps.womenNames?.() || []).filter(Boolean);
    if (!names.length) { say('info', '这张卡里没认出能发的人'); return; }
    const sent = sentPhotos(chatId, cs, place);
    const countOfHer = (w) => sent.filter(x => x.who === w).length;
    const last = [...sent].reverse().map(x => x.who).find(w => w && names.includes(w)) || '';
    const order = [...(last ? [last] : []), ...names.filter(n => n !== last)];
    const D = darkName();
    const modal = document.createElement('div');
    modal.id = 'sp-netpost-modal';
    modal.className = 'phone-forward-modal';
    modal.innerHTML = `
        <div class="phone-forward-card">
            <div class="phone-forward-header"><span>让 ${escapeHtml(c.name)} 在${escapeHtml(D)}发帖</span><button type="button" class="phone-forward-close">${icon('close', 18)}</button></div>
            <div class="phone-forward-body">
                <div class="sp-show-hint">他替你发：帖子里说是网上一个大哥私下传给他的。照片先用你转给他的那几张；一张没转过的，照你写的新拍 ${DARK_SET_SIZE} 张。</div>
                <div class="pf-cmd-section-label">发谁</div>
                <div class="sp-offer-list">${order.map((w, i) => { const k = countOfHer(w); return `<label class="sp-offer-row"><input type="radio" name="sp-netpost-w" class="sp-netpost-w" value="${escapeHtml(w)}"${i === 0 ? ' checked' : ''}><b>${escapeHtml(w)}</b><small>${k ? `你转给他 ${k} 张` : `没转过，新拍 ${DARK_SET_SIZE} 张`}</small></label>`; }).join('')}</div>
                <label class="sp-offer-row"><input type="checkbox" id="sp-netpost-face"> 露脸（不勾就是眼睛打黑条）</label>
                <div class="pf-cmd-section-label">一句要求（可以不写）</div>
                <textarea id="sp-netpost-ask" class="pf-textarea" rows="2" maxlength="200" placeholder="比如：标题写骚一点"></textarea>
            </div>
            <div class="phone-forward-footer">
                <button type="button" class="phone-forward-cancel">取消</button>
                <button type="button" class="phone-forward-submit">叫他发</button>
            </div>
        </div>`;
    (deps.modalHost?.() || document.body).appendChild(modal);
    const close = () => modal.remove();
    modal.querySelector('.phone-forward-close').addEventListener('click', close);
    modal.querySelector('.phone-forward-cancel').addEventListener('click', close);
    modal.querySelector('.phone-forward-submit').addEventListener('click', () => {
        const w = modal.querySelector('.sp-netpost-w:checked')?.value || '';
        if (!w) { say('warning', '选一个要发的人'); return; }
        const showFace = !!modal.querySelector('#sp-netpost-face').checked;
        const ask = modal.querySelector('#sp-netpost-ask').value.trim();
        close();
        // 聊天里先留他一句话（写成他会打的话，不写成按钮字）
        const line = `把${w}的照片发${D}上去${showFace ? '，露脸' : ''}${ask ? `，${ask}` : ''}`;
        State.activateChatThread(chatId, c.name);
        State.appendMessages(chatId, [{ from: c.name, type: 'text', content: line, time: Clock.hhmm(cs), me: true }]);
        State.save();
        try { deps.rerender?.(); } catch { /* 界面没开 */ }
        const plan = planFor({ chatId, cs, c, text: line, place, force: true });
        if (!plan || !plan.women.length) return;
        plan.showFace = showFace;
        turns(cs)[c.name] = { who: c.name, ...plan, at: Date.now(), fired: true, note: '', viaButton: true };
        State.save();
        runNetPost({ chatId, c, plan, place }).catch(e => console.error('[smart-phone] 网友发帖', e));
    });
}
