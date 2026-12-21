// 叫她去叫别人做事（v28-U3）：他在 A 的私聊里说"叫晚晴拍张自拍发我"，A 答应把话带给 B。
//
// 原来这件事在事件记录（journal）里只记成"他私聊 A：……"，谁知道 = [A]；B 那边什么都没有，
// 他再去 B 的私聊，B 的提示词里没有这件事，B 完全不知道（12-21 用户反馈）。
// 现在：A 回完那一回合，代码认出"他叫 A 去跟 B 说"，
//   1. 记一件"差事"在 cs.errands 里（谁传的话、传给谁、他的原话、要不要拍照）；
//   2. 事件记录里记一条（kind:'errand'），B 加进"谁知道"、记明是听 A 说的（journal-core 的 told）；
//   3. 他下回打开 B 的私聊：B 的提示词里有一段"A 刚才跟你说了……这件事你还没回他"，要照片的这一回合按要图的回合组提示词；
//   4. 他没去找 B 的话，过几回合 B 自己发消息来交差（走 reach-out.js 的 'reach'，要照片的带 <pic>，点开才画）；
//      B 已经在自己的私聊里回过他了，就不再来。
// 这里的函数只动 cs（手机状态），不碰酒馆；记事件、排事件的那一步（afterTurn）按需加载 journal.js / scheduler.js。
//
// ── 别人会调的 ──
//   detect({ said, reply, teller, people, userName })   → [{ to, ask, photo }]   纯函数：这一句是不是叫 teller 去跟谁说
//   askedOf(said, people)                                → 同上，只看他的话（发出去以前，组 A 那一回合的提示词时用）
//   tellerNote(said, { teller, people, userName })       → '' 或给 A 那一回合的一句（照片是要 B 拍的，A 不用自己发）
//   pendingFor(cs, to)                                   → 还没给他回音的差事（to 是 B）
//   wantsPhoto(cs, to)                                   → B 这儿有没有等着发照片的差事
//   turnNote(cs, to, { userName })                       → { text, refs }：B 那一回合放进提示词的那一段，refs 是事件记录里对应的条目（不再重复放）
//   markReply(cs, to, parsed)                            → B 回过他了：改差事的状态（要照片的，发了照片才算办完；两回合没发就算了）
//   isPending(cs, id) / finish(cs, id)                   reach-out.js 用：到期时还要不要来、来过以后办完
//   afterTurn(chatId, { req, parsed, floorIdx })         index.js 在一回合的回复收进手机以后调（异步，不抛错）
//   backNote(cs, A, { userName })                        → { text, ids, refs }：B 办完（或推掉）以后，A 那一回合的"有了下文"那一段（只提一回）
//   reachSkip(cs, data) / reachDone(chatId, cs, data, stored)   reach-out.js 用：from:'errand'（B 来交差）、'errand-back'（A 来问一句）
//   办完的那一下：e.outcome 记下 B 怎么办的，事件记录里记一条 kind:'errand-done'（谁知道 = B，传给 A），
//   掷一次骰子（P_BACK，按频率缩放）看 A 要不要过几回合主动来问一句。
//
// cs 里的字段：cs.errands = [{ id, from, to, ask, reply, photo, st, at, floor, status:'pending'|'done'|'dropped', tries, ref, reachId }]
//   最多留 20 件。ref 是事件记录里那一条的 ref（'errand:<楼层>:<B>'）。

import { cut } from './text-safe.js';
import { IMAGE_REQUEST_RE } from './image-request.js';

export const KIND = 'errand';
const KEEP = 20;
const PHOTO_TRIES = 2;            // 要照片的差事：B 回了两回合都没发照片，就不再提
export const DUE_TURNS = 3;       // 他没去找 B：几回合以后 B 自己来交差（手机一来一回算两回合）

const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => { const t = flat(s); return t.length > n ? `${cut(t, n)}…` : t; };
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 名字的几种写法：全名、名（三个字的去姓，四个字的去前两个字）。 */
export function nameKeys(name) {
    const n = String(name || '').trim();
    if (!n) return [];
    const keys = [n];
    if (/^[一-鿿]{3}$/.test(n)) keys.push(n.slice(1));
    else if (/^[一-鿿]{4}$/.test(n)) keys.push(n.slice(2));
    return keys;
}

// "叫晚晴……""让晚晴……""告诉晚晴……""跟晚晴说一声……"
const DIRECT = '(?:叫|让|喊|告诉|通知|转告|吩咐|命令|催|催催|去找|帮我找|帮我问|问问|帮我叫|帮我喊|使唤|安排)';
const SAYTO = '(?:跟|和|给|替我跟|帮我跟)';
const SAY = '(?:说|讲|带个话|带句话|捎个话|捎句话|传个话|传句话|传话|打声招呼|打个招呼|知会)';
// 没点名、用称呼指 B 的（"叫你妹拍张照""让她也发一张"）：要靠 A 的回话里点了名来认
const KIN = '(?:她|你(?:家|那)?(?:妹妹?|姐姐?|女儿|闺女|妈|娘|侄女|外甥女|嫂子|弟媳|儿媳)|(?:大|二|三|四|五|六|七|小)(?:姨|姑|妹|姐|嫂))';
const REFUSE = /我(?:才)?不(?:帮|管|传|去|替|给你)|你自己(?:去)?(?:跟|找|问|叫|说)|自己跟她说/;
// A 的回话里说了传过话、或者这就去（没点名的那种靠它认）
const PASSED = /说了|讲了|转给|转告|告诉|喊|叫她|让她|跟她|传给|传话|带到|带过去|通知|吩咐|给她发|发给她|问问?她|找她|电话|这就|马上|回头/;
// 明说已经传到了（A 嘴上不肯、又说了已经传到的，照样算）
// （12-21 实测：A 说"我给你四姨捎了话……你自己跟她讲"，后半句被当成不肯，差事没记下）
const DONE = /说了|讲了|说过了|转给她了|转告了|告诉她了|带到了|带过去了|捎了|捎过|递过去|递给她|打过招呼|发过去了|发给她了|给她发了|发她了|通知(?:她|了)|她说(?:好|行|知道)|话我(?:给你)?(?:带|转|递|捎)/;
// 他这句是连 A 自己也要（"你也拍一张""你们俩一起"）
const SELF_TOO = /你也|你先|你自己也|你们(?:俩|两个)?|你跟她|你和她|一起拍|俩一起/;

function relayRe(key) {
    const k = esc(key);
    return new RegExp(`${DIRECT}[^，。！？!?,\\s]{0,4}?${k}|${SAYTO}${k}[^，。！？!?]{0,6}?${SAY}`);
}

/**
 * 只看他这一句：是不是叫对面的人去跟 people 里的谁说。
 * @param {string} said 他在手机上说的那句
 * @param {string[]} people 可能被叫到的人（不含 A 自己）
 * @returns {{to:string, ask:string, photo:boolean}[]}
 */
export function askedOf(said, people = []) {
    const s = flat(said);
    if (!s) return [];
    const out = [];
    for (const name of people || []) {
        if (!name || out.some(x => x.to === name)) continue;
        if (nameKeys(name).some(k => relayRe(k).test(s))) out.push({ to: name, ask: clip(s, 120), photo: IMAGE_REQUEST_RE.test(s) });
        if (out.length >= 2) break;
    }
    return out;
}

/**
 * 这一回合是不是"他叫 teller 去跟 B 说"、teller 答应了。
 * 他点了 B 的名字 → 认；没点名、用称呼（"叫你妹……"）→ teller 的回话里只点了一个人的名字、又说了传过话，认那个人。
 * teller 明着不肯（"你自己跟她说"）又没说传过话的，不认。
 * @returns {{to:string, ask:string, photo:boolean}[]}
 */
export function detect({ said = '', reply = '', teller = '', people = [] } = {}) {
    const s = flat(said), r = flat(reply);
    if (!s) return [];
    const others = (people || []).filter(n => n && n !== teller);
    let hits = askedOf(s, others);
    if (!hits.length && new RegExp(`${DIRECT}[^，。！？!?,\\s]{0,3}?${KIN}|${SAYTO}${KIN}[^，。！？!?]{0,6}?${SAY}`).test(s) && PASSED.test(r)) {
        const named = others.filter(n => nameKeys(n).some(k => r.includes(k)));
        if (named.length === 1) hits = [{ to: named[0], ask: clip(s, 120), photo: IMAGE_REQUEST_RE.test(s) }];
    }
    if (!hits.length) return [];
    if (r && REFUSE.test(r) && !DONE.test(r)) return [];
    return hits;
}

/** 给 A 那一回合的一句（他叫 A 去叫 B 拍照：照片是要 B 拍的）。没有返回 ''。 */
export function tellerNote(said, { teller = '', people = [], userName = '' } = {}) {
    const hits = askedOf(said, (people || []).filter(n => n && n !== teller));
    if (!hits.length) return '';
    const u = userName || '他';
    const A = teller || '她';
    const names = hits.map(h => h.to).join('、');
    const photo = hits.some(h => h.photo) && !SELF_TOO.test(flat(said));
    return `〔${u} 这一句是叫 ${A} 去跟 ${names} 说。${A} 这一回照 ${A} 的性子回他（可以嗔他使唤人），把话带给 ${names}，回他一声话带到了、${names} 会照办（她们之间谁听谁的，照卡里的规矩）；${names} 自己会回他${photo ? '、照片她拍了会发给他' : ''}，${A} 不替 ${names} 回话，也不说 ${names} 办不办由她自己。${photo ? `照片是要 ${names} 拍的，${A} 自己这一回不发照片。` : ''}〕`;
}

/** 他这句里叫 A 去叫的照片是给 B 的、不是要 A 自己拍（A 那一回合不按要图的回合组）。 */
export function photoIsForOther(said, { teller = '', people = [] } = {}) {
    const hits = askedOf(said, (people || []).filter(n => n && n !== teller));
    return hits.some(h => h.photo) && !SELF_TOO.test(flat(said));
}

function list(cs) {
    if (!cs) return [];
    if (!Array.isArray(cs.errands)) cs.errands = [];
    return cs.errands;
}

/** 记一件差事（同一层楼、同一个 B 的换掉旧的：重新生成那一回合）。返回记下的那件。 */
export function record(cs, { from, to, ask, reply = '', photo = false, st = null, floor = null, at = Date.now() } = {}) {
    if (!cs || !from || !to || !ask) return null;
    const arr = list(cs);
    const ref = `errand:${floor ?? at}:${to}`;
    const i = arr.findIndex(e => e && e.ref === ref);
    const e = {
        id: i >= 0 ? arr[i].id : `er_${at.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        from, to, ask: clip(ask, 120), reply: clip(reply, 120), photo: !!photo,
        st: Number.isFinite(st) ? st : null, at, floor, status: 'pending', tries: 0, ref,
        ...(i >= 0 && arr[i].reachId ? { reachId: arr[i].reachId } : {}),
    };
    if (i >= 0) arr[i] = e; else arr.push(e);
    if (arr.length > KEEP) arr.splice(0, arr.length - KEEP);
    return e;
}

export const pendingFor = (cs, to) => list(cs).filter(e => e && e.status === 'pending' && e.to === to);
export const wantsPhoto = (cs, to) => !!to && pendingFor(cs, to).some(e => e.photo);
export const isPending = (cs, id) => list(cs).some(e => e && e.id === id && e.status === 'pending');
export function finish(cs, id, status = 'done', { text = '', pic = false, how = 'reach' } = {}) {
    const e = list(cs).find(x => x && x.id === id);
    if (e && e.status === 'pending') { e.status = status; setOutcome(e, { text, pic, how }); }
    return e || null;
}

// ───────────── 办完以后回到 A 那边（v28-U3 追加，用户定的"要"）─────────────
// B 办完（在私聊里回了他、发了照片，或者自己来交差）或者推掉了，A 那边要知道：
//   e.outcome = { status, text, pic, how:'chat'|'reach', at }   B 办成什么样（她回他的话、有没有照片）
//   e.logged     这一笔已经记进事件记录（谁知道 = B，再传给 A：B 回头跟 A 说了一声）
//   e.backShownAt 他打开 A 的私聊时 A 的提示词里放过"B 那边有了下文"那一段（组提示词时记）
//   e.backTold   A 已经在一回合里看到过、或者 A 主动来问过了：以后不再单独提（事件记录里那一条照留）
function setOutcome(e, { text = '', pic = false, how = 'chat' } = {}) {
    if (!e || e.outcome) return;
    e.outcome = { status: e.status, text: clip(text, 90), pic: !!pic, how, at: Date.now() };
}

/** 事件记录里"B 办了/没办"那一条的字。 */
export function outcomeText(e, userName = '') {
    const u = userName || '他';
    const o = e?.outcome || {};
    const said = o.text ? `，跟 ${u} 说「${o.text}」` : '';
    if (o.status === 'dropped') {
        return e.photo
            ? `${e.to} 没照 ${e.from} 传的话给 ${u} 发照片${said}；${e.to} 回头跟 ${e.from} 说了一声`
            : `${e.to} 没照 ${e.from} 传的话办${said}；${e.to} 回头跟 ${e.from} 说了一声`;
    }
    const what = e.photo ? (o.pic ? `给 ${u} 发了照片` : `回了 ${u}`) : `回了 ${u}`;
    return `${e.to} 照 ${e.from} 传的话（${u} 的原话：「${e.ask}」）${o.how === 'reach' ? '自己发消息来交差，' : ''}${what}${said}；${e.to} 回头跟 ${e.from} 说了一声`;
}

/** 有了下文、还没告诉 A 的差事（from 是 A）。 */
export const backFor = (cs, teller) => list(cs).filter(e => e && e.from === teller && e.outcome && !e.backTold);

/**
 * A 那一回合放进提示词的那一段（B 那边有了下文）。组提示词时调：记下 backShownAt，A 这一回合回完（afterTurn）就算提过了。
 * @returns {{text:string, ids:string[]}}
 */
export function backNote(cs, teller, { userName = '' } = {}) {
    const es = backFor(cs, teller).slice(-2);
    if (!es.length) return { text: '', ids: [], refs: [] };
    const u = userName || '他';
    const lines = es.map(e => `- ${outcomeText(e, u)}。`);
    for (const e of es) e.backShownAt = Date.now();
    const text = `〔${teller} 托过话的那件事有了下文（${es.map(e => e.to).join('、')} 回头跟 ${teller} 说了一声，${teller} 知道了）：\n${lines.join('\n')}\n${teller} 这一回可以顺口提一句这件事，照 ${teller} 的性子来；话头对不上就不提。只提这一回，以后不再专门说〕`;
    return { text, ids: es.map(e => e.id), refs: es.map(e => `${e.ref}:done`) };
}

/** A 主动来问一句的由头（reach-out.js 的 why，from:'errand-back'）。 */
export function backWhy(e, userName = '') {
    const u = userName || '他';
    return `${e.from} 托 ${e.to} 办的那件事有了下文：${outcomeText(e, u)}。${e.from} 来跟 ${u} 说一句这事：问他收到没有、看了怎么样，或者说说 ${e.to} 跟她说了什么，照 ${e.from} 的性子和跟 ${u} 的关系来，可以拿他使唤人这件事打趣他。`;
}

/** reach-out.js 到期时调：这一件还要不要来；返回不来的缘故（'' = 照常来）。 */
export function reachSkip(cs, data = {}) {
    if (!data?.errandId) return '';
    const e = list(cs).find(x => x && x.id === data.errandId);
    if (data.from === 'errand-back') return !e || e.backTold ? '这件事她已经知道下文、跟他提过了' : '';
    if (data.from === 'errand') return !e || e.status !== 'pending' ? '这件差事她已经在私聊里回过他了' : '';
    return '';
}

/** reach-out.js 写进对话以后调：B 来交过差了 → 记下下文、让 A 知道；A 来问过了 → 算提过了。 */
export async function reachDone(chatId, cs, data = {}, stored = []) {
    if (!data?.errandId || !stored?.length) return;
    const e = list(cs).find(x => x && x.id === data.errandId);
    if (!e) return;
    if (data.from === 'errand-back') { e.backTold = true; return; }
    if (data.from !== 'errand') return;
    const pic = stored.some(m => m.pic);
    finish(cs, e.id, (!e.photo || pic) ? 'done' : 'dropped', { text: stored.map(m => m.content).filter(Boolean).join(' / '), pic, how: 'reach' });
    await closeOut(chatId, cs);
}

const P_BACK = 0.35;     // 办完以后 A 主动来问一句的概率（经 Scheduler.roll 按频率缩放）

/** 有了下文、还没记进事件记录的：记一条（B 知道，传给 A），掷一次骰子看 A 要不要主动来问一句。 */
export async function closeOut(chatId, cs) {
    try {
        const todo = list(cs).filter(e => e && e.outcome && !e.logged);
        if (!todo.length) return 0;
        const d = await D();
        let u = '他';
        try { u = d.getContext().name1 || '他'; } catch { /* 不要紧 */ }
        for (const e of todo) {
            e.logged = true;
            e.outcome.st = d.Clock.stamp(cs);
            const entry = d.Journal.log(chatId, { kind: 'errand-done', who: [e.to], venue: `sms:${e.to}`, ref: `${e.ref}:done`, text: outcomeText(e, u) });
            if (entry) d.Journal.spread(chatId, entry, { from: e.to, to: e.from });
            if (d.Scheduler.roll(P_BACK)) {
                e.backReachId = d.Scheduler.add(cs, { kind: 'reach', who: e.from, dueTurns: 2 + Math.floor(Math.random() * 3), data: { asked: true, from: 'errand-back', why: backWhy(e, u), errandId: e.id } });
            }
        }
        d.State.save();
        return todo.length;
    } catch (err) {
        try { console.warn('[smart-phone] 差事的下文没记下', err); } catch { /* 不要紧 */ }
        return 0;
    }
}

/** 事件记录里那一条的字。 */
export function journalText(e, userName = '') {
    const u = userName || '他';
    return `${u} 在跟 ${e.from} 的私聊里叫 ${e.from} 去跟 ${e.to} 说（他的原话：「${e.ask}」）${e.reply ? `；${e.from} 回他：「${clip(e.reply, 60)}」` : ''}。${e.from} 把话带给了 ${e.to}${e.photo ? `：${u} 要 ${e.to} 拍照片发给他` : ''}`;
}

/**
 * B 那一回合放进提示词的那一段：还没给他回音的差事。
 * @returns {{text:string, refs:string[]}}
 */
export function turnNote(cs, to, { userName = '', ago = null } = {}) {
    const es = pendingFor(cs, to);
    if (!es.length) return { text: '', refs: [] };
    const u = userName || '他';
    const lines = es.slice(-2).map(e => {
        const when = (typeof ago === 'function' && e.st != null && ago(e.st)) || '刚才';
        return `- ${when}，${e.from} 在手机上跟 ${to} 说了：${u} 叫 ${to}……（${u} 跟 ${e.from} 说的原话：「${e.ask}」${e.reply ? `；${e.from} 当时回 ${u}：「${clip(e.reply, 60)}」` : ''}）。`;
    });
    const photo = es.some(e => e.photo);
    const text = `〔${to} 刚听人传过来的话（${to} 知道这是 ${u} 的意思、是谁传的话）：\n${lines.join('\n')}\n这件事 ${to} 还没给 ${u} 回音。这一回 ${to} 先接 ${u} 这句话，再顺着提起这件事、照 ${u} 要的办${photo ? `：拍了照片，随消息发给 ${u}（照下面发照片的规矩写图片标签，画面照 ${u} 要的那样）` : ''}。${to} 照自己的性子和跟 ${u} 的关系来：可以嗔他托人传话、使唤人，但照着做〕`;
    return { text, refs: es.map(e => e.ref) };
}

/** B 自己来交差时的由头（reach-out.js 的 why）。 */
export function reachWhy(e, userName = '') {
    const u = userName || '他';
    return `${e.from} 刚才跟 ${e.to} 说了：${u} 在跟 ${e.from} 的私聊里叫 ${e.from} 去跟 ${e.to} 说（他的原话：「${e.ask}」）。${e.to} 照着办了，自己来给 ${u} 回话：先说一句是 ${e.from} 跟她说的，`
        + (e.photo
            ? `再发她拍的照片：在其中一条消息的字后面加 <pic prompt="英文 booru tag 十个左右：镜头、她的姿势、表情、身上穿的、所在的地方，照 ${u} 要的那样拍"/>，不写她的发色、眼睛、身材。`
            : `再说她办了没有、怎么办的。`)
        + `可以嗔他托人传话、使唤人。`;
}

/** B 回过他了（他在 B 的私聊里说了话、B 回了这一批）。parsed 是这一回合的回复。返回改了几件。 */
export function markReply(cs, to, parsed) {
    const es = pendingFor(cs, to);
    if (!es.length) return 0;
    const hers = [...(parsed?.sms || []), ...(parsed?.voice || [])].filter(m => m && !m.me && (!m.from || m.from === to || nameKeys(to).includes(m.from)));
    if (!hers.length) return 0;
    const pic = hers.some(m => m.pic);
    const text = hers.map(m => m.content || '').filter(Boolean).join(' / ');
    let n = 0;
    for (const e of es) {
        if (!e.photo || pic) { e.status = 'done'; setOutcome(e, { text, pic, how: 'chat' }); n++; continue; }
        e.tries = (e.tries || 0) + 1;
        if (e.tries >= PHOTO_TRIES) { e.status = 'dropped'; setOutcome(e, { text, pic, how: 'chat' }); n++; }
    }
    return n;
}

// ───────────── 接到酒馆（浏览器里） ─────────────

let deps = null;
/** 测试用：换掉酒馆那一头。 */
export function _setDeps(d) { deps = d; }
async function D() {
    if (deps) return deps;
    const [State, Journal, Scheduler, Clock, ext] = await Promise.all([
        import('./state.js'), import('./journal.js'), import('./scheduler.js'), import('./clock.js'), import('../../../../extensions.js'),
    ]);
    deps = { State, Journal, Scheduler, Clock, getContext: ext.getContext };
    return deps;
}

/** 这张卡里可能被叫到的人：联系人里没删的（网友只算这个聊天里加的）。 */
export function peopleOf(State, chatId) {
    try {
        return (State.load().contacts || []).filter(c => c && c.name && !c.isDeleted && (!c.net || !c.netChat || c.netChat === chatId)).map(c => c.name);
    } catch { return []; }
}

/**
 * 一回合的回复收进手机以后调（index.js onMessageReceived，记完事件记录那一步后面）。
 * 私聊：先看 B 是不是回过他了（改差事状态），再看这一句是不是叫对面的人去跟别人说。
 * 群聊：叫群里的人去跟不在群里的人说，回话的第一个人传话。
 * @param {string} chatId
 * @param {{req:object, parsed:object, floorIdx:number}} o req 是 Story.parsePhoneRequest 的结果
 */
export async function afterTurn(chatId, { req, parsed, floorIdx = null } = {}) {
    try {
        if (!req || !parsed) return [];
        const d = await D();
        const cs = d.State.getChatState(chatId || 'default');
        let u = '他';
        try { u = d.getContext().name1 || '他'; } catch { /* 不要紧 */ }
        const people = peopleOf(d.State, chatId);
        let teller = '', reply = '', exclude = [];
        if (req.kind === 'sms' && req.target) {
            if (markReply(cs, req.target, parsed)) { d.State.save(); await closeOut(chatId, cs); }
            // A 这一回合的提示词里放过"B 那边有了下文"：她回完了就算提过了
            let told = 0;
            for (const e of list(cs)) if (e && e.from === req.target && e.backShownAt && !e.backTold) { e.backTold = true; told++; }
            if (told) d.State.save();
            teller = req.target;
            reply = [...(parsed.sms || []), ...(parsed.voice || [])].filter(m => m && !m.me).map(m => m.content || '').join(' / ');
            exclude = [teller];
        } else if (req.kind === 'group') {
            const g = (d.State.load().groups || []).find(x => x.name === req.group && !x.deletedAt);
            exclude = g ? d.State.resolveGroupMembers(g).filter(m => !m.isDeleted).map(m => m.nameSnapshot) : [];
            const first = (parsed.group || []).find(m => m && m.from && !m.me);
            if (!first) return [];
            teller = first.from;
            reply = (parsed.group || []).filter(m => m.from === teller).map(m => m.content || '').join(' / ');
        } else return [];
        const hits = detect({ said: req.text, reply, teller, people: people.filter(n => !exclude.includes(n)) });
        const made = [];
        for (const h of hits) {
            const st = d.Clock.stamp(cs);
            const e = record(cs, { from: teller, to: h.to, ask: h.ask, reply, photo: h.photo, st, floor: floorIdx });
            if (!e) continue;
            const entry = d.Journal.log(chatId, { kind: KIND, who: [teller], venue: req.kind === 'group' ? `group:${req.group}` : `sms:${teller}`, ref: e.ref, text: journalText(e, u) });
            if (entry) d.Journal.spread(chatId, entry, { from: teller, to: h.to });
            if (!e.reachId) {
                e.reachId = d.Scheduler.add(cs, { kind: 'reach', who: h.to, dueTurns: DUE_TURNS, data: { asked: true, from: 'errand', why: reachWhy(e, u), photo: e.photo, errandId: e.id } });
            }
            made.push(e);
        }
        if (made.length) d.State.save();
        try { window.__smartPhone_lastErrand = { at: Date.now(), req: { kind: req.kind, text: req.text }, teller, made }; } catch { /* node */ }
        return made;
    } catch (e) {
        try { console.warn('[smart-phone] 差事没记下', e); } catch { /* 不要紧 */ }
        return [];
    }
}
