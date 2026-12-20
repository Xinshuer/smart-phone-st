// 帖子是活的 + 发帖的后果（0.26，代号 E）。
//
// 一、帖子是活的
//   时间往后走、回合往后走，帖子上慢慢多出"新回复 +N"（列表上一个小标），浏览数、点赞数跟着涨。N 是代码按公式算的，不花模型：
//     热度 heat（暗格比贴吧、小红书高；露脸、照片多、连载回数多、她男人亲手送去的帖更高；只有字的帖低）
//     × 发了多久（刚发的涨得快，过了大半天就慢下来：按 e^(-发了几分钟/480) 衰减）
//     每过一回合加一点，故事时间每过一分钟也加一点；一帖攒到 12 条为止。
//   他点开那一帖时才把这 N 条写出来：调各板块现成的"更多回复"函数（index.js 接进来的 deps.more），不另写回帖的提示词；
//   常客名单（lib/regulars.js）接在那几个函数里，调它们就带上了。
//   范围：暗格的帖（别人发她的、她用小号发的、他自己发的）；贴吧、小红书上他自己发的和他叫她发的。搬运帖不算。
//   每个板块只有最近的 8 帖会涨（老聊天里一大堆旧帖不会一下子全活过来）。
//
// 二、发帖的后果
//   一帖头一回被看到（发出来以后的头一个回合 / 头一次走时间）时掷骰子定它有没有后果、几件（一般一件，偶尔两件）、各是什么，
//   排进事件调度（Scheduler.add kind:'aftermath'），隔 2–6 回合发生；他一下把时间往后调了一个钟头以上，还没到的改成落在这段时间里。
//   只有发出来不到 6 个钟头（故事时间）的帖才掷骰子：老帖、没有故事时间的老数据不掷。同时排着的后果最多 4 件。
//   种类（TYPES）：
//     recognized  有人在回帖里认出她（露了脸的才有）：帖子下面多一条回复，Notify 一条
//     dm_her      网友摸到她的号私信她（露了脸的才有）：模型写几句私信，ChatShot 画成她手机上的截图，ReachOut.request 让她带着截图来问他
//     befriend    网友来加他好友讨照片（他自己的帖、他回过帖的帖）：Notify 一条，点了走现成的加网友那条路（index.js 的 addNetFriendByNick），
//                 加上以后那个网友来私聊讨照片（ReachOut.request）
//     repost      帖子被搬到别的板块：贴吧或小红书的列表里多一条搬运帖（同一批图，不重画），Notify 一条
//     deleted     暗格上别人的帖被删、楼主的号没了：帖子显示成灰的"已被删除"，Notify 一条；加了好友的楼主来说一声（ReachOut.request）
//     saw         她自己刷到了来质问他（他发她的帖、他把她送去被发的帖）：记进事件记录（她知道了），ReachOut.request
//     op_claims   别的楼主跟帖说他也上过她（暗格）：帖子下面多一条回复，Notify 一条
//   每件都 Journal.log（谁知道）。带 ReachOut 的那几件（dm_her、saw、deleted 的楼主）由她（他）发来消息时 C 那边推通知，这里不重复推。
//   写内容一律走 Backstage.write（不调酒馆的 Generate）；骰子在代码里掷：有没有后果用 Scheduler.roll（设置里关了频率就什么都不发生），
//   挑哪一种、隔几回合用这里的 rand（测试时 setRandom 换成固定的随机数）。
//
// ── 接口（别人会调的）──────────────────────────────────────────────
//   setup(deps)                index.js 启动时调一次，见下面 deps 的说明
//   grow(cs, { turns })        让这个聊天的帖子往前活一步（回合钩子、时间钩子里自己调；测试也可以直接调）
//   pendingOf(post) → 数字      列表上"新回复 +N"的 N
//   badge(post) → html          列表卡片标题行里那一小块（新回复 +N / 已被删除）；没有返回 ''
//   views(post) → html          列表卡片底栏里"浏览 N"那一小块；没有返回 ''
//   goneBlock(post) → html      详情页顶上"这一帖已被删除"那一小块；没删返回 ''
//   viewed(chatId, platform, postId)   他看着哪一帖的详情页（index.js 每次画完界面调；不在详情页传 platform=''）。点开那一下把攒着的新回复写出来
//   trigger(cs, platform, postId, type, { dueTurns }) → 事件 id   排一件指定的后果（测试、调试用）
//   act(open)                  点了带 { app:'aftermath', act, … } 的通知（index.js 的 openNotice 转过来）
//   setRandom(fn|null)         测试用
//
// 存在帖子上的字段：
//   post.live = { born, t, turn, acc, views, vf, lf, heat, planned, events: [事件 id], done: [{ type, at }] }
//     born 发帖的故事时间；t 上回算到的故事时间；acc 攒着的新回复（小数，取整就是 N）；vf/lf 浏览、点赞的零头；
//     planned 掷过后果的骰子了；events 排进调度的后果；done 做完的后果
//   post.gone = { at, why }                 帖子被删了（暗格）
//   post.repostOf = { platform, postId, title }  这一帖是搬运帖（贴吧、小红书上）
//   回帖上：r.aftermath = 'recognized' | 'op_claims'；r.recog = 被认出来的人名；r.claimBy = 跟帖的楼主网名
// 存在 cs 里的：cs.aftermathAsks = { [网名]: { platform, postId, line, at } }  来讨照片、还没点通过的网友
//
// 不 import 酒馆的东西（Journal、State、界面都从 deps 接进来），node 能直接 import 来测。用词一律写"记录"。

import * as Scheduler from './scheduler.js';
import * as Notify from './notify.js';
import * as Clock from './clock.js';
import * as ReachOut from './reach-out.js';
import * as Backstage from './backstage.js';
import * as ChatShot from './chat-shot.js';
import { menOf, affairText } from './dark-facts.js';
import { roster } from './regulars.js';
import { cut } from './text-safe.js';

export const KIND = 'aftermath';
export const TYPES = ['recognized', 'dm_her', 'befriend', 'repost', 'deleted', 'saw', 'op_claims'];
const MAX_NEW = 12;          // 一帖最多攒几条新回复
const TAU = 480;             // 衰减：发了 8 个钟头以后涨得只剩三分之一
const PER_MIN = 0.035;       // 刚发的帖：热度 1 每分钟 0.035 条
const PER_TURN = 0.35;       // 刚发的帖：热度 1 每回合 0.35 条
const LIVE_RECENT = 8;       // 每个板块只有最近几帖会涨
const PLAN_FRESH = 360;      // 发出来不到几分钟（故事时间）的帖才掷后果的骰子
const MAX_QUEUED = 4;        // 同时排着的后果最多几件

const PF_NAME = { dark: '暗格', forum: '贴吧', xhs: '小红书' };
const flat = (s) => String(s ?? '').replace(/<pic\b[^>]*\/?>/gi, '〔照片〕').replace(/\s+/g, ' ').trim();
const clip = (s, n) => cut(flat(s), n);
const isStoryStamp = (s) => typeof s === 'number' && Number.isFinite(s) && s >= 0 && s < 1e8;
const warn = (...a) => { try { console.warn('[smart-phone] 帖子后果', ...a); } catch {} };

let rand = Math.random;
/** 测试用：挑哪一种后果、隔几回合用的随机数；传 null 换回 Math.random。（有没有后果用的是 Scheduler.roll，要另外 Scheduler.setRandom） */
export function setRandom(fn) { rand = typeof fn === 'function' ? fn : Math.random; }

// ── index.js 接进来的东西 ──
// deps = {
//   save()                                   存盘
//   journal(chatId, ev)                      Journal.log
//   more(platform, postId, want) → Promise<几条>   各板块现成的"更多回复"，写 want 条，返回实际写了几条
//   facts(platform, post) → { subject, posterKind }   照片里是谁、帖子是谁发的（index.js 的 forwardFacts）
//   contact(name) → 联系人 | null            contacts() → 联系人数组
//   profile(name) → 一段档案字               userName() → 他的名字      darkName() → 暗格在卡里叫什么
//   befriend(nick, platform, ask?) → Promise<联系人名|''>   加这个网友做好友（addNetFriendByNick）；ask = { gender, line, her, title } 他来加好友时的样子
//   openThread(name)                         打开和这个人的私聊
//   rerender()                               重画手机界面
//   chatIdOf(cs) → chatId
// }
const deps = {
    save: () => {}, journal: () => null, more: async () => 0, facts: () => ({ subject: '', posterKind: '' }),
    contact: () => null, contacts: () => [], profile: () => '', userName: () => '他', darkName: () => '暗格',
    befriend: async () => '', openThread: () => {}, rerender: () => {}, chatIdOf: () => '',
};
export function setup(d = {}) { for (const k of Object.keys(d)) if (typeof d[k] === 'function') deps[k] = d[k]; }
const U = () => { try { return deps.userName() || '他'; } catch { return '他'; } };
const pfName = (pf) => (pf === 'dark' ? (deps.darkName() || PF_NAME.dark) : PF_NAME[pf] || '论坛');
const persist = () => { try { deps.save(); } catch (e) { warn('存盘', e); } };

// ───────────────────────── 帖子 ─────────────────────────

const LISTS = { dark: 'darkForum', forum: 'forum', xhs: 'xhs' };
function listOf(cs, pf) { const a = cs?.[LISTS[pf]]; return Array.isArray(a) ? a : []; }
export function findPost(cs, pf, id) { return listOf(cs, pf).find(p => p && p.id === id) || null; }
const imagesOf = (p) => {
    const a = Array.isArray(p?.images) ? p.images.filter(Boolean) : [];
    if (a.length) return a;
    return p?.pic ? [p.pic] : [];
};
const repliesOf = (pf, p) => (pf === 'xhs' ? (Array.isArray(p.comments) ? p.comments : (p.comments = [])) : (Array.isArray(p.replies) ? p.replies : (p.replies = [])));
const authorOf = (pf, p) => String((pf === 'xhs' ? p.user : p.author) || p.from || '');
const mine = (p) => p?.from === 'user' || p?.kind === 'user';

/** 这一帖算不算"活的"。 */
export function inScope(pf, p) {
    if (!p || !p.id || p.repostOf || p.gone) return false;
    if (pf === 'dark') return true;
    if (pf === 'forum' || pf === 'xhs') return mine(p) || !!p.commandedByUser;
    return false;
}

/** 照片里露没露脸。暗格看 showFace；贴吧、小红书上她自己的号发的算露脸，他自己的帖看帖子上有没有 showFace（没有按露脸算）。 */
function faceShown(pf, p) {
    if (pf === 'dark') return !!p.showFace;
    if (p.selfPosted) return false;
    return p.showFace !== false;
}

/** 照片里的女人（通讯录里有的）：两人帖取头一个。 */
function subjectOf(pf, p) {
    let s = '';
    try { s = deps.facts(pf, p)?.subject || ''; } catch {}
    if (!s && p.woman) s = p.woman;
    if (!s && Array.isArray(p.women) && p.women.length) s = p.women[0];
    if (!s && pf !== 'dark' && p.commandedByUser) s = authorOf(pf, p);
    return s && deps.contact(s) ? s : '';
}

/** 热度：0.3 – 3 上下。 */
export function heatOf(pf, p) {
    let h = pf === 'dark' ? 1.2 : pf === 'xhs' ? 0.9 : 0.8;
    const n = imagesOf(p).length;
    if (!n && !(Array.isArray(p.chatShots) && p.chatShots.length)) h *= 0.6;
    h += Math.min(12, n) * 0.04;
    if (faceShown(pf, p) && n) h *= 1.35;
    if (pf !== 'dark' && /(裸|胸|奶|屁股|内衣|私房|骚|操|干)/.test(`${p.title || ''}${p.content || p.body || ''}${p.photoNote || ''}`)) h *= 1.3;
    const r = Number(p.series?.n) || 1;
    if (r > 1) h += Math.min(0.6, 0.15 * (r - 1));
    if (p.offer) h *= 1.3;
    if (Array.isArray(p.women) && p.women.length > 1) h *= 1.2;
    return Math.round(Math.min(3.2, Math.max(0.3, h)) * 100) / 100;
}

function liveOf(cs, pf, p) {
    if (p.live && typeof p.live === 'object') return p.live;
    const now = Clock.stamp(cs);
    // 没有故事时间的老帖：当它是半天前发的（涨得慢、也不掷后果的骰子）
    const born = isStoryStamp(p.stamp) && p.stamp <= now ? p.stamp : now - 720;
    p.live = { born, t: now, turn: Number(cs?.sched?.turn) || 0, acc: 0, views: initialViews(pf, p), vf: 0, lf: 0, heat: heatOf(pf, p), planned: false, events: [], done: [] };
    return p.live;
}
function initialViews(pf, p) {
    const likes = Number(p.likes) || 0;
    const replies = (pf === 'xhs' ? p.comments : p.replies) || [];
    return Math.max(likes * 6, replies.length * 40, 30);
}

import { pendingOf } from './aftermath-badge.js';
export { pendingOf };

// 冷却：发了 age 分钟的帖，再过 dt 分钟攒下的（∫ e^(-a/τ) da × 每分钟）
const timeGain = (heat, age, dt) => (dt <= 0 ? 0 : heat * PER_MIN * TAU * (Math.exp(-Math.max(0, age) / TAU) - Math.exp(-Math.max(0, age + dt) / TAU)));
const turnGain = (heat, age, turns) => heat * PER_TURN * Math.exp(-Math.max(0, age) / TAU) * turns;

/** 这一帖往前活一步：攒新回复、涨浏览和点赞。返回这一步加了多少条（小数）。 */
function growOne(cs, pf, p, { turns = 0 } = {}) {
    const L = liveOf(cs, pf, p);
    const now = Clock.stamp(cs);
    const dt = Math.max(0, now - (Number(L.t) || now));
    const age = (Number(L.t) || now) - (Number(L.born) || now);
    const gain = timeGain(L.heat, age, dt) + turnGain(L.heat, age + dt, turns);
    L.t = now;
    L.acc = Math.min(MAX_NEW + 0.99, (Number(L.acc) || 0) + gain);
    // 浏览：一条回复对着三四十个看帖的人；点赞：一条回复对着几个赞
    const vAdd = gain * (30 + 25 * L.heat) + turns * 2 * L.heat + (Number(L.vf) || 0);
    L.views = (Number(L.views) || 0) + Math.floor(vAdd);
    L.vf = vAdd - Math.floor(vAdd);
    const lAdd = gain * (3 + 5 * L.heat) + (Number(L.lf) || 0);
    p.likes = (Number(p.likes) || 0) + Math.floor(lAdd);
    L.lf = lAdd - Math.floor(lAdd);
    return gain;
}

function livePosts(cs) {
    const out = [];
    for (const pf of ['dark', 'forum', 'xhs']) {
        const list = listOf(cs, pf).filter(p => inScope(pf, p));
        for (const p of list.slice(-LIVE_RECENT)) out.push([pf, p]);
    }
    return out;
}

/**
 * 让这个聊天的帖子往前活一步。回合钩子传 { turns: 1 }；时间钩子不传（按故事时间走了多久算）。
 * 新出现的帖掷一回后果的骰子。返回 { grown, planned }（测试看）。
 */
export function grow(cs, { turns = 0, from = null, to = null } = {}) {
    if (!cs) return { grown: 0, planned: 0 };
    let grown = 0, planned = 0;
    for (const [pf, p] of livePosts(cs)) {
        grown += growOne(cs, pf, p, { turns });
        if (!p.live.planned && planned < 2) { if (plan(cs, pf, p, { from, to })) planned++; }
    }
    if (grown || planned) persist();
    return { grown, planned };
}

// ───────────────────────── 后果：掷骰子、排进调度 ─────────────────────────

/** 这一帖能有哪几种后果，各多大的分量。 */
export function candidates(cs, pf, p) {
    const face = faceShown(pf, p) && imagesOf(p).length > 0;
    const her = subjectOf(pf, p);
    const hc = her ? deps.contact(her) : null;
    const fixedHer = !!(hc && !hc.net);
    const own = mine(p);
    const commanded = pf !== 'dark' ? !!p.commandedByUser : p.kind === 'her';
    const userReplied = repliesOf(pf, p).some(r => r?.from === 'user');
    const out = [];
    if (face && her && !commanded) out.push(['recognized', 3]);
    if (face && her) out.push(['dm_her', 2]);
    if ((own || userReplied) && her) out.push(['befriend', 2]);
    if (imagesOf(p).length) out.push(['repost', pf === 'dark' ? 1.2 : 1]);
    if (pf === 'dark' && p.kind === 'npc') out.push(['deleted', 0.6]);
    if (fixedHer && !commanded && (own || p.offer)) out.push(['saw', 2]);
    if (pf === 'dark' && her && p.kind !== 'her') out.push(['op_claims', 1.4]);
    return out;
}

function pickWeighted(list) {
    const sum = list.reduce((a, [, w]) => a + w, 0);
    let t = rand() * sum;
    for (let i = 0; i < list.length; i++) { t -= list[i][1]; if (t <= 0) return i; }
    return list.length - 1;
}

/** 新帖掷一回：有没有后果、几件、各是什么、什么时候。返回排了几件。 */
export function plan(cs, pf, p, { from = null, to = null } = {}) {
    const L = liveOf(cs, pf, p);
    L.planned = true;
    const now = Clock.stamp(cs);
    if (now - L.born > PLAN_FRESH) return 0;                       // 老帖不掷
    if (Scheduler.pending(cs, KIND).length >= MAX_QUEUED) return 0;
    if (!Scheduler.roll(Math.min(0.9, 0.25 + 0.2 * L.heat))) return 0;
    const cands = candidates(cs, pf, p);
    if (!cands.length) return 0;
    const k = cands.length > 1 && Scheduler.roll(0.25) ? 2 : 1;
    let n = 0;
    for (let i = 0; i < k && cands.length; i++) {
        const [type] = cands.splice(pickWeighted(cands), 1)[0];
        const jump = from != null && to != null && to - from >= 60;
        const at = jump ? Math.round(from + (to - from) * (0.3 + 0.7 * rand())) : null;
        const id = Scheduler.add(cs, { kind: KIND, who: null, dueTurns: jump ? null : 2 + Math.floor(rand() * 5), dueStamp: at, data: { type, platform: pf, postId: p.id } });
        L.events.push(id);
        n++;
    }
    return n;
}

/** 排一件指定的后果（测试、调试用）。dueTurns 不给就是马上做。 */
export function trigger(cs, pf, postId, type, { dueTurns = 0 } = {}) {
    const p = findPost(cs, pf, postId);
    if (!p || !TYPES.includes(type)) return '';
    const L = liveOf(cs, pf, p);
    L.planned = true;
    const id = Scheduler.add(cs, { kind: KIND, dueTurns, data: { type, platform: pf, postId } });
    L.events.push(id);
    return id;
}

// 他一下把时间往后调了一个钟头以上：还在按回合等的后果改成落在这段时间里（按故事时间先后补出来）
function spreadOverJump(cs, from, to) {
    if (!(to - from >= 60)) return;
    for (const it of Scheduler.pending(cs, KIND)) {
        if (it.dueStamp != null || it.tries) continue;
        const at = Math.round(from + (to - from) * (0.2 + 0.8 * rand()));
        Scheduler.cancel(cs, it.id);
        const id = Scheduler.add(cs, { kind: KIND, who: it.who, dueStamp: at, data: it.data });
        const p = findPost(cs, it.data?.platform, it.data?.postId);
        if (p?.live?.events) p.live.events = p.live.events.map(x => (x === it.id ? id : x));
    }
}

Scheduler.onTurn(({ cs }) => { try { grow(cs, { turns: 1 }); } catch (e) { warn('回合', e); } });
Scheduler.onClock(({ cs, from, to }) => {
    try { spreadOverJump(cs, from, to); grow(cs, { from, to }); } catch (e) { warn('走时间', e); }
});

// ───────────────────────── 后果：做出来 ─────────────────────────

function markDone(p, type, at) {
    if (!p.live) return;
    if (!Array.isArray(p.live.done)) p.live.done = [];
    p.live.done.push({ type, at });
}

function postMaterial(pf, p, { replies = 6 } = {}) {
    const rs = repliesOf(pf, p).slice(-replies).map(r => `${r.author || r.user || '？'}${r.isOp ? '（楼主）' : ''}：${clip(r.content ?? r.text, 80)}`);
    return {
        帖子: `板块：${pfName(pf)}\n发帖的人：${mine(p) ? (pf === 'dark' ? `网名「${authorOf(pf, p)}」（就是 ${U()}；暗格上是匿名的，看帖、回帖的人不知道他的真名）` : `${U()}（网名「${authorOf(pf, p)}」）`) : authorOf(pf, p)}\n标题：${clip(p.title, 60)}\n正文：${clip(p.content ?? p.body, 700)}${p.photoNote ? `\n照片：${clip(p.photoNote, 400)}` : ''}\n照片${faceShown(pf, p) ? '露着脸' : '没露脸（眼睛打着黑条或者脸没拍进去）'}`,
        ...(rs.length ? { 帖子下面已经有的回复: rs.join('\n') } : {}),
    };
}

function herMaterial(name) {
    const t = String(deps.profile(name) || '').trim();
    return t ? { [`${name}的档案`]: clip(t, 900) } : {};
}

/** 挑一个回帖的网友（常客名单里的男的优先）。 */
function pickNick(cs, pf, avoid = []) {
    const skip = new Set([...avoid, cs?.darkNick || ''].filter(Boolean));
    let R = null;
    try { R = roster(cs); } catch { R = cs?.regulars; }
    const pool = (pf === 'dark' ? R?.dark : R?.feed)?.filter(x => x?.gender !== '女' && !skip.has(x.nick)) || [];
    if (pool.length) { const r = pool[Math.floor(rand() * pool.length)]; return { nick: r.nick, voice: r.voice || '', reg: r }; }
    const bag = pf === 'dark' ? ['夜里不睡的老李', '专业扒图', '原图私我', '潜水八年', '隔壁装修的'] : ['吃瓜第一线', '路过的大刘', '八卦小分队', '今天也在冲浪'];
    const left = bag.filter(x => !skip.has(x));
    return { nick: left[Math.floor(rand() * left.length)] || bag[0], voice: '', reg: null };
}

const hhmm = (at) => Clock.fromStamp(at).hhmm;

function addReply(pf, p, { author, content, at, extra = {} }) {
    const list = repliesOf(pf, p);
    const r = pf === 'xhs'
        ? { from: `stranger_am${list.length}`, user: author, text: content, time: hhmm(at), replyTo: null, stamp: at, ...extra }
        : { from: `stranger_am${list.length}`, author, content, time: hhmm(at), stamp: at, ...extra };
    list.push(r);
    return r;
}

async function bs(chatId, opts) {
    const r = await Backstage.write({ chatId, ...opts });
    if (!r?.ok || r.data == null) throw new Error(`后台没写出来（${r?.via || 'none'}${r?.error ? `：${r.error}` : ''}）`);
    return r.data;
}
const textOf = (v) => String((typeof v === 'string' ? v : v?.content ?? v?.text ?? '') || '').trim();

const DO = {};

// 有人在回帖里认出她
DO.recognized = async ({ chatId, cs, pf, p, at }) => {
    const her = subjectOf(pf, p);
    if (!her || !faceShown(pf, p)) return 'skip';
    const who = pickNick(cs, pf, repliesOf(pf, p).map(r => r.author || r.user));
    const d = await bs(chatId, {
        format: 'json', who: [her], lookups: false,
        task: `${pfName(pf)}上这一帖下面新来了一条回复：回帖的人认出了照片里的女人是谁。
回帖的人网名「${who.nick}」，男的${who.voice ? `，口气：${who.voice}` : '，网上那种油腻下头男'}。
写他这一条回复：他说出她是谁（她的名字，或者外人眼里她那个身份），在哪儿见过她（照她的档案：她上班、住、常去的地方），拿她平时在外人面前的样子对上照片里这副样子说。照网上回帖的样子，一到三句，口语，下流话照直说。他不知道她跟发帖的人是什么关系，只认得她这个人。
只交回 JSON：{"content":"这条回复"}`,
        material: { ...postMaterial(pf, p), ...herMaterial(her) },
    });
    const content = clip(textOf(d), 240);
    if (!content) throw new Error('回复是空的');
    addReply(pf, p, { author: who.nick, content, at, extra: { aftermath: 'recognized', recog: her } });
    deps.journal(chatId, {
        kind: pf === 'dark' ? 'dark' : 'comment', who: [], venue: `post:${pf}:${p.id}`,
        text: `${pfName(pf)}上那一帖《${clip(p.title, 30)}》下面，网友「${who.nick}」认出了照片里的女人是 ${her}：${clip(content, 80)}`,
    });
    Notify.push(cs, { kind: 'aftermath', title: `${pfName(pf)} · 《${clip(p.title, 16)}》`, text: `有人在回帖里认出了照片里是 ${her}`, open: { app: pf === 'dark' ? 'darkforum' : pf, postId: p.id }, stamp: at });
};

// 网友摸到她的号私信她，她截图来问他
DO.dm_her = async ({ chatId, cs, pf, p, at }) => {
    const her = subjectOf(pf, p);
    if (!her || !faceShown(pf, p)) return 'skip';
    const who = pickNick(cs, pf, [authorOf(pf, p)]);
    const d = await bs(chatId, {
        format: 'json', who: [her], lookups: false,
        task: `网友「${who.nick}」（男的${who.voice ? `，口气：${who.voice}` : '，网上那种油腻下头男'}）在${pfName(pf)}上刷到了下面这一帖，照片露着脸，他认出照片里的女人是 ${her}，摸到了她的社交账号，私信她。
写他们俩私信里的几条：先是他发的两三条（说在哪儿看到了她的照片、哪一帖、照片里她什么样，下流话照直说，要更多照片或者想约她），她回一两条（照她的脾气：又羞又恼地骂他、问他在哪儿看到的、叫他删掉），他再回一条。一共五到七条，一条一个意思，照手机上打字的样子，短。
from 只写「${who.nick}」或「${her}」。
只交回 JSON：{"lines":[{"from":"${who.nick}","text":"一条消息"}]}`,
        material: { ...postMaterial(pf, p, { replies: 3 }), ...herMaterial(her) },
    });
    const raw = Array.isArray(d) ? d : (Array.isArray(d?.lines) ? d.lines : (Array.isArray(d?.messages) ? d.messages : []));
    const lines = raw.map((m, i) => ({ from: String(m?.from || '').includes(her) ? her : who.nick, text: clip(m?.text ?? m?.content, 200), time: hhmm(at - Math.max(0, raw.length - i) * 2) })).filter(m => m.text);
    if (lines.length < 2) throw new Error('私信写得太少');
    let pic = '';
    try {
        const shot = await ChatShot.render({ viewer: her, title: who.nick, lines, clock: hhmm(at), keep: { cs, by: 'aftermath', note: `${her} 手机上跟网友「${who.nick}」的私信` } });
        pic = shot?.url || '';
    } catch (e) { warn('截图', e); }
    if (pic) {
        try {
            const Prov = await import('./photo-prov.js');
            Prov.note(cs, pic, { by: 'shot', who: [her], src: { type: 'shot', thread: who.nick }, stamp: at, text: `${her} 跟网友「${who.nick}」的私信截图（那人在${pfName(pf)}上认出了她）` });
        } catch { /* 照片来历那个文件不在也照常走 */ }
    }
    const said = lines.filter(m => m.from === who.nick).slice(0, 2).map(m => m.text).join('；');
    const whyBy = mine(p) ? `那一帖是 ${U()} 发的，她来问他是不是他发的、为什么把露脸的照片发上去`
        : p.offer ? `那一帖是楼主「${authorOf(pf, p)}」发的，写着是她男人把她送过去的；她来问 ${U()} 这帖怎么会被人认出来、现在怎么办`
            : p.kind === 'her' || p.commandedByUser ? `那一帖是 ${U()} 叫她发的，她来跟他抱怨被人认出来了、被人私信骚扰`
                : `那一帖是「${authorOf(pf, p)}」拍她发的；她跟 ${U()} 说有人私信骚扰她、说在网上看到了她的照片，心虚、慌，帖子里的事不主动讲，他追问才支支吾吾地说`;
    const rid = ReachOut.request(cs, {
        who: her, dueTurns: 0, pic, from: 'aftermath',
        why: `有个网友（网名「${who.nick}」）在${pfName(pf)}上刷到了《${clip(p.title, 30)}》那一帖，认出照片里是她，摸到她的号私信她，说了这些：${clip(said, 120)}。她${pic ? '把跟这个人的私信截图发给他，' : ''}来找他：${whyBy}。她又羞又恼，嘴上骂，照旧由着他，不跟他翻脸。`,
    });
    deps.journal(chatId, {
        kind: 'forward', who: [her], venue: `post:${pf}:${p.id}`,
        text: `${her} 被网友「${who.nick}」私信，知道了${pfName(pf)}上那一帖《${clip(p.title, 30)}》（照片里是她，露着脸）；她${pic ? '把私信截图发给了' : '去找了'} ${U()}`,
    });
    return { reach: rid, pic };
};

// 网友来加他好友讨照片
DO.befriend = async ({ chatId, cs, pf, p, at }) => {
    const her = subjectOf(pf, p);
    const who = pickNick(cs, pf, repliesOf(pf, p).filter(r => r.from === 'user').map(r => r.author || r.user));
    // 暗格上是匿名的：网友只认得他的网名，给模型的话里不写他的真名（不然验证消息里会冒出真名）
    const him = pf === 'dark' ? `网名「${mine(p) ? authorOf(pf, p) : (cs.darkNick || '楼主')}」的那个人` : U();
    const line = clip(textOf(await bs(chatId, {
        format: 'text', who: her ? [her] : [], lookups: false,
        task: `网友「${who.nick}」（男的${who.voice ? `，口气：${who.voice}` : '，网上那种油腻下头男'}）在${pfName(pf)}上看到了 ${mine(p) ? `${him} 发的帖` : `${him} 回过帖的那一帖`}《${clip(p.title, 30)}》，照片里是${her || '一个女人'}。他想加 ${him} 好友，讨更多照片。
写他发好友申请时附的那一句验证消息：一句话，三十个字以内，开口就要照片、原图或者她的联系方式。只交回这一句。`,
        material: postMaterial(pf, p, { replies: 3 }),
    })), 60);
    if (!line) throw new Error('验证消息是空的');
    if (!cs.aftermathAsks || typeof cs.aftermathAsks !== 'object') cs.aftermathAsks = {};
    cs.aftermathAsks[who.nick] = { platform: pf, postId: p.id, line, at, her, gender: who.reg?.gender || '男', title: clip(p.title, 30) };
    deps.journal(chatId, {
        kind: 'friend', who: [], venue: `post:${pf}:${p.id}`,
        text: `网友「${who.nick}」看了${pfName(pf)}上那一帖《${clip(p.title, 30)}》，来加 ${U()} 好友讨照片：${line}`,
    });
    Notify.push(cs, { kind: 'aftermath', title: `「${who.nick}」想加你好友`, text: line, open: { app: 'aftermath', act: 'befriend', nick: who.nick, platform: pf, postId: p.id }, stamp: at });
};

// 帖子被搬到别的板块
DO.repost = async ({ chatId, cs, pf, p, at }) => {
    const dst = pf === 'forum' ? 'xhs' : 'forum';
    if (!Array.isArray(cs[LISTS[dst]])) cs[LISTS[dst]] = [];
    const face = faceShown(pf, p);
    const d = await bs(chatId, {
        format: 'json', lookups: false,
        task: `有人把${pfName(pf)}上的一帖搬到了${pfName(dst)}${dst === 'forum' ? '的八卦吧' : ''}，发成一帖搬运帖，带了原帖的几张图。
写：title 搬运帖的标题（像${pfName(dst)}上的标题，可以带"搬运""转""扒"这类字）；author 搬运的人的网名；content 正文（搬运的人说从哪儿看到的，转述原帖讲了什么，两到四句；照片${face ? '露着脸，有人在猜她是谁' : '没露脸'}）；replies 三到五条回复（${pfName(dst)}上的网友：起哄、问出处、要原帖、猜是谁，男网友油腻下头）。
只交回 JSON：{"title":"…","author":"…","content":"…","replies":[{"author":"网名","content":"回复"}]}`,
        material: postMaterial(pf, p, { replies: 4 }),
    });
    const title = (clip(d?.title, 40) || `【搬运】${clip(p.title, 30)}`).replace(/[，,、；;\s]+$/, '');
    const content = clip(d?.content, 500);
    if (!content) throw new Error('搬运帖是空的');
    const author = clip(d?.author, 20) || pickNick(cs, dst).nick;
    const images = imagesOf(p).slice(0, 3);
    const id = `${dst}_repost_${Date.now().toString(36)}`;
    const rs = (Array.isArray(d?.replies) ? d.replies : []).filter(r => r && (r.author || r.user) && (r.content || r.text)).slice(0, 5);
    const base = { id, from: 'stranger', repostOf: { platform: pf, postId: p.id, title: clip(p.title, 40) }, images, photoNote: p.photoNote || '', likes: 20 + Math.floor(rand() * 200), time: hhmm(at), stamp: at };
    const np = dst === 'xhs'
        ? { ...base, user: author, title, body: content, tag: '八卦', comments: rs.map((r, i) => ({ from: `stranger_${i}`, user: clip(r.author || r.user, 20), text: clip(r.content || r.text, 200), time: hhmm(at), replyTo: null })) }
        : { ...base, author, title, content, board: '八卦吧', replies: rs.map((r, i) => ({ from: `stranger_${i}`, author: clip(r.author || r.user, 20), content: clip(r.content || r.text, 200), time: hhmm(at) })) };
    cs[LISTS[dst]].push(np);
    if (!p.live.reposts) p.live.reposts = [];
    p.live.reposts.push({ platform: dst, postId: id });
    const her = subjectOf(pf, p);
    deps.journal(chatId, {
        kind: 'post', who: [], venue: `post:${dst}:${id}`,
        text: `${pfName(pf)}上那一帖《${clip(p.title, 30)}》${her ? `（照片里是 ${her}${face ? '，露着脸' : ''}）` : ''}被「${author}」搬到了${pfName(dst)}：《${clip(title, 30)}》`,
    });
    Notify.push(cs, { kind: 'aftermath', title: `${pfName(dst)} · 有人搬运了${mine(p) ? '你的帖' : `${pfName(pf)}上的帖`}`, text: `《${clip(title, 24)}》`, open: { app: dst, postId: id }, stamp: at });
    return { postId: id, platform: dst };
};

/** 加了好友的这个网名的暗格楼主（联系人）。 */
// 联系人是全局的，网友按 netChat 分聊天：别的聊天里也有同网名的楼主时，只认这个聊天里加的那个（Q1）
function opContact(nick, chatId = '') {
    if (!nick) return null;
    return (deps.contacts() || []).find(c => c?.net && c.netFrom?.platform === 'dark' && (c.netFrom?.nick === nick || c.netData?.nick === nick) && (!chatId || !c.netChat || c.netChat === chatId)) || null;
}

// 暗格上别人的帖被删、楼主的号没了
DO.deleted = async ({ chatId, cs, pf, p, at }) => {
    if (pf !== 'dark' || p.kind !== 'npc' || p.gone) return 'skip';
    const why = rand() < 0.5 ? '违规被管理删了，楼主的号也被封了' : '楼主自己删了帖、注销了号';
    p.gone = { at, why };
    const op = opContact(p.author, chatId);
    let rid = '';
    if (op) {
        rid = ReachOut.request(cs, {
            who: op.name, dueTurns: 0, from: 'aftermath',
            why: `他在暗格上发的那一帖《${clip(p.title, 30)}》${why.startsWith('违规') ? '被管理删了，号也被封了' : '他自己删了、号也注销了（怕被人认出来）'}。他来跟 ${U()} 说一声：帖子没了、原来那个号没了，骂几句（管理、多嘴的网友），说图他手里还留着，问 ${U()} 还要不要、以后在哪儿接着发。照他平时跟 ${U()} 说话的口气。`,
        });
    }
    deps.journal(chatId, {
        kind: 'dark', who: op ? [op.name] : [], venue: `post:dark:${p.id}`,
        text: `暗格上「${clip(p.author, 16)}」那一帖《${clip(p.title, 30)}》${why}`,
    });
    Notify.push(cs, { kind: 'aftermath', title: `${pfName('dark')} · 《${clip(p.title, 16)}》`, text: `这一帖已被删除，${why.replace(/^违规被管理删了，/, '')}`, open: { app: 'darkforum', postId: p.id }, stamp: at });
    return { reach: rid };
};

// 她自己刷到了来质问他
DO.saw = async ({ chatId, cs, pf, p, at }) => {
    const her = subjectOf(pf, p);
    const hc = her ? deps.contact(her) : null;
    if (!her || !hc || hc.net) return 'skip';
    const face = faceShown(pf, p);
    const how = mine(p) ? `${U()} 发的那一帖` : p.offer ? `楼主「${authorOf(pf, p)}」发她的那一帖（帖子里写着是她男人亲手把她送过去的）` : `「${authorOf(pf, p)}」发的那一帖`;
    const ask = mine(p) ? '是不是他发的、发到哪儿了、让多少人看了、照片哪来的'
        : '是不是他让人发的、他怎么能把她送过去还让人发出来、帖子底下那些人都在说什么';
    const rid = ReachOut.request(cs, {
        who: her, dueTurns: 0, from: 'aftermath',
        why: `她自己在${pfName(pf)}上刷到了${how}《${clip(p.title, 30)}》，照片里是她（${face ? '露着脸' : '脸挡着，可她认得出是自己'}），还看了帖子下面的回复。她来质问他：${ask}。又羞又恼，嘴上骂他，可照旧由着他，不跟他翻脸。`,
    });
    deps.journal(chatId, {
        kind: 'forward', who: [her], venue: `post:${pf}:${p.id}`,
        text: `${her} 自己在${pfName(pf)}上刷到了${how}《${clip(p.title, 30)}》（照片里是她），来找 ${U()} 问`,
    });
    return { reach: rid };
};

// 别的楼主跟帖说他也上过她
DO.op_claims = async ({ chatId, cs, pf, p, at }) => {
    const her = subjectOf(pf, p) || p.woman || '';
    if (pf !== 'dark' || !her) return 'skip';
    const others = menOf(cs, her).filter(m => m.nick && m.nick !== p.author && m.nick !== cs.darkNick);
    const real = others.length ? others[Math.floor(rand() * others.length)] : null;
    const nick = real?.nick || pickNick(cs, pf, [p.author]).nick;
    const past = real ? affairText(cs, real.nick, her, { max: 900 }) : '';
    const d = await bs(chatId, {
        format: 'json', who: [her], lookups: false,
        task: `${pfName(pf)}上「${p.author}」发的这一帖下面，另一个楼主「${nick}」来跟帖：他说照片里这个女人他也上过。
写他这一条跟帖：说他是什么时候、在哪儿、怎么上的她（${past ? '他上她的那几回就是下面"他发过的帖"里写的事：在哪儿认识的、在哪儿干的、她什么样，照那几帖说，不搬这一帖里楼主的地方和经过' : '现编一回说得通的，跟这一帖里楼主的那一回是两回事，地方、经过都不一样'}），拿她身上一处跟照片对得上的地方证明是同一个人；口气是显摆、跟楼主比谁玩得狠，下流话照直说。两到四句。他不说她的真名。
只交回 JSON：{"content":"这条跟帖"}`,
        material: { ...postMaterial(pf, p), ...herMaterial(her), ...(past ? { 他发过的帖: past } : {}) },
    });
    const content = clip(textOf(d), 300);
    if (!content) throw new Error('跟帖是空的');
    addReply(pf, p, { author: nick, content, at, extra: { aftermath: 'op_claims', claimBy: nick } });
    const op = opContact(p.author, chatId);
    deps.journal(chatId, {
        kind: 'dark', who: op ? [op.name] : [], venue: `post:dark:${p.id}`,
        text: `暗格上「${clip(p.author, 16)}」那一帖《${clip(p.title, 30)}》下面，另一个楼主「${nick}」跟帖说他也上过照片里的女人（${her}）：${clip(content, 80)}`,
    });
    Notify.push(cs, { kind: 'aftermath', title: `${pfName('dark')} · 《${clip(p.title, 16)}》`, text: `「${nick}」跟帖说他也上过她`, open: { app: 'darkforum', postId: p.id }, stamp: at });
    return { nick, real: !!real };
};

Scheduler.register(KIND, async ({ item, chatId, cs, at }) => {
    const d = item?.data || {};
    const pf = d.platform, p = findPost(cs, pf, d.postId);
    const fn = DO[d.type];
    if (!p || !fn) return;                                    // 帖子清掉了：这件事不做了
    if (p.gone && d.type !== 'deleted') return;
    const res = await fn({ chatId: chatId || deps.chatIdOf(cs), cs, pf, p, at });
    if (res !== 'skip') markDone(p, d.type, at);
    if (p.live?.events) p.live.events = p.live.events.filter(x => x !== item.id);
    if (res && typeof res === 'object') { if (!p.live.results) p.live.results = {}; p.live.results[d.type] = res; }
    persist();
});

// ───────────────────────── 点开才写 ─────────────────────────

const writing = new Set();
let viewingKey = '';

/**
 * 他正看着哪一帖的详情页（index.js 每次画完界面调；不在详情页时 platform 传 ''）。
 * 点开那一下（从别处进到这一帖）把攒着的新回复写出来；同一帖重画界面不再写。
 * @returns {Promise<number>} 这回写了几条
 */
export async function viewed(chatId, platform, postId, cs = null) {
    const key = platform && postId ? `${chatId}|${platform}|${postId}` : '';
    if (key === viewingKey) return 0;
    viewingKey = key;
    if (!key) return 0;
    const st = cs || (Clock.current && Clock.current());
    const p = st ? findPost(st, platform, postId) : null;
    if (!p || p.gone || !p.live) return 0;
    const want = pendingOf(p);
    if (!want || writing.has(key)) return 0;
    writing.add(key);
    let added = 0;
    try {
        for (let round = 0; round < 2 && added < want; round++) {
            const k = Number(await deps.more(platform, postId, want - added)) || 0;
            if (!k) break;
            added += k;
        }
        if (added) {
            p.live.acc = Math.max(0, (Number(p.live.acc) || 0) - added);   // 写的时候又攒下的留着，下回点开再写
            p.live.wrote = (Number(p.live.wrote) || 0) + added;
            persist();
        }
    } catch (e) {
        warn('写新回复', e);
    } finally {
        writing.delete(key);
    }
    return added;
}
/** 测试用：当作他没在看任何一帖（下一次 viewed 算点开）。 */
export function _resetViewing() { viewingKey = ''; }

// ───────────────────────── 列表上的小标、详情页的"已删除" ─────────────────────────

// 画法在 lib/aftermath-badge.js（列表页直接 import 那个小文件，不带上调度这些）
export { badge, views, goneBlock, goneClass } from './aftermath-badge.js';

// ───────────────────────── 点了通知 ─────────────────────────

/** 点了 { app:'aftermath', act, … } 的通知。act='befriend'：加这个网友做好友，加上以后他来私聊讨照片。 */
export async function act(open, cs = null) {
    if (!open || open.app !== KIND) return '';
    const st = cs || (Clock.current && Clock.current());
    if (open.act === 'befriend') {
        const ask = st?.aftermathAsks?.[open.nick] || {};
        // 来讨照片的是男网友：性别、申请里那句话、他看的那一帖一路带到写档案那一步（不带的话写档案的模型十个里七个写成女的）
        // （没有这条申请记录的——别处借这条路加常客——不定性别，照常客名单上记的）
        const name = await deps.befriend(open.nick, open.platform || ask.platform || 'dark', ask.line ? { gender: ask.gender || '男', line: ask.line, her: ask.her || '', title: ask.title || '' } : null);
        if (!name) return '';
        if (st?.aftermathAsks) delete st.aftermathAsks[open.nick];
        const p = st ? findPost(st, open.platform, open.postId) : null;
        if (st) {
            // 暗格上是匿名的：这个网友只知道他在暗格上的网名，不知道真名
            const anon = open.platform === 'dark' ? `他不知道 ${U()} 的真名，只知道 ${U()} 在暗格上的网名「${p && mine(p) ? authorOf('dark', p) : (st.darkNick || '楼主')}」，叫他"兄弟""楼主"这类，不叫真名。` : '';
            ReachOut.request(st, {
                who: name, dueTurns: 0, from: 'aftermath',
                why: `他（网名「${open.nick}」）在${pfName(open.platform)}上看了${p ? `《${clip(p.title, 30)}》那一帖` : '一帖'}${ask.her ? `（照片里是 ${ask.her}）` : ''}，加 ${U()} 好友就是为了讨照片，申请里写的是"${clip(ask.line, 60)}"。刚通过，他马上来私聊：缠着要原图、要更多照片${ask.her ? '、打听她' : ''}，油腻下头男的口气。${anon}`,
            });
            deps.journal(deps.chatIdOf(st), {
                kind: 'friend', who: [name], venue: `sms:${name}`,
                text: `${U()} 通过了网友「${open.nick}」（${name}）的好友申请；他是看了${pfName(open.platform)}上${p ? `《${clip(p.title, 30)}》` : '那一帖'}来讨照片的`,
            });
            persist();
        }
        try { deps.openThread(name); } catch {}
        return name;
    }
    return '';
}
