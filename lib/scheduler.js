// 事件调度（0.26，代号 S）。签名定死（见 G:\插件\st-test\v27_公共说明.md 第四节）。
// 不 import 酒馆的东西，node 能直接跑；存盘、找聊天 id、刷新界面由 index.js 用 setup() 接进来。
//
// ── 给第二波（主动找他 C、传话 D、帖子后果 E）的用法 ──────────────────────────────
// 这个模块自己不产生内容，只管"什么时候轮到哪件事"。一件事从排进来到做完是这样走的：
//
// 1. 登记处理函数（模块加载时登记一次）：
//      Scheduler.register('reach-out', async ({ item, chatId, cs, at }) => { ... });
//    item 是 add() 时存下的那一件（item.kind / item.who / item.data / item.tries 第几次做）；
//    at 是这件事"发生"的故事时间（stamp）：按故事时间到期的就是 dueStamp，按回合到期的就是执行时的当前时间。
//    处理函数自己写结果（往对话里加消息、改帖子）、自己 Notify.push(cs, {…, stamp: at})。
//    正常返回 = 做完了，从队列里拿掉；抛错（或超过 3 分钟没返回）= 失败，下一回合再试一次，再失败就记进 cs.sched.failed 不再做。
//    处理函数在后台跑，不卡住他正在等的那一回合；同一个聊天里的事一件做完再做下一件，一件失败不影响下一件。
//    写内容请走手机 API（callPhoneApi / Backstage.write），不要调酒馆的 Generate（会跟他正在等的正文、手机回合抢）。
//    做完以后 index.js 会刷新一下手机界面（他正在看的那一页），处理函数不用自己调 rerender。
//
// 2. 每回合掷骰子：
//      Scheduler.onTurn(({ chatId, cs, source, turn }) => {
//          if (!Scheduler.roll(0.15)) return;                       // 这一回合有没有人来找他
//          Scheduler.add(cs, { kind: 'reach-out', who: '顾清棠', dueTurns: 2, data: { why: '…' } });
//      });
//    source 是这一回合怎么来的：'story-user' 正文里他说了一句、'story-ai' 正文回了一楼、
//    'phone-user' 手机上他发了一条、'phone-ai' 手机上回了一批。正文一来一回算两回合，手机一来一回也算两回合。
//    钩子要快（只掷骰子、排事件）；同一楼被重新生成、编辑，不会重复算回合。
//
// 3. 排一件事：add(cs, { kind, who, dueTurns, dueStamp, data }) → id
//      dueTurns：几回合以后（0 = 下一次检查就做）；dueStamp：故事时间到了这一刻（Clock.stamp 的数）。
//      两样都给 = 两样都满足才做；两样都不给 = 下一回合做。data 随便放（要能存成 JSON）。
//    他在设置里把时间一下往后调了几个小时：这段时间里按故事时间到期的事按 dueStamp 先后一件件补出来。
//    pending(cs, kind?) 看还在排队的；cancel(cs, id) 撤掉一件（比如她已经自己找过他了）。
//
// 4. roll(p)：按设置里"后台事件频率"缩放过的概率（关 0、少 ×0.4、中 ×1、多 ×2，封顶 1）。
//    level() 是 'off'|'low'|'mid'|'high'。设成"关"时：roll 一律 false，回合不加、钩子不调、队列不走（排进来的事留着，打开以后接着走）。
//    测试时 setRandom(() => 0.01) 换成固定的随机数，setRandom(null) 换回来。
//
// 5. 时间往后走（Clock.onAdvance）时，除了补出到期的事，还会调 onClock(({ chatId, cs, from, to }) => …)：
//    "他一下调过去几个小时，这段时间里有没有人找过他"这一类可以在这里掷骰子。
//
// 自测用的假事件：kind:'test'（见文件末尾），到期往通知里放一条；data.failTimes 让它前几次故意失败，data.delayMs 让它慢一点。
//
// cs 里存的字段：cs.sched = { turn, queue:[item], done:[最近做完的], failed:[最后失败的], seen:[回合去重], chatId }
//   item = { id, kind, who, data, madeAt, madeTurn, dueTurn, dueStamp, tries, retryTurn?, lastError? }
// 设置里的频率：extension_settings.smartPhone.sched.level（全局，不分聊天）。
// ─────────────────────────────────────────────────────────────────────────────────────

import * as Clock from './clock.js';
import * as Notify from './notify.js';

const handlers = new Map();
const turnHooks = new Set();
const clockHooks = new Set();
const cfg = { settings: null, save: null, chatIdOf: null, refresh: null };
const chains = new WeakMap();          // cs → 这个聊天正在跑的那条 Promise（一件做完再做下一件）
const running = new Set();             // 正在做的 item.id
let rand = Math.random;
let memLevel = 'mid';                  // 没接 setup 时（node 里）用这个

export const LEVELS = ['off', 'low', 'mid', 'high'];
export const LEVEL_NAMES = { off: '关', low: '少', mid: '中', high: '多' };
const SCALE = { off: 0, low: 0.4, mid: 1, high: 2 };
const MAX_TRIES = 2;                   // 头一次 + 重试一次
const TIMEOUT_MS = 180000;
const KEEP = 30;

const warn = (...a) => { try { console.warn('[smart-phone] 事件调度', ...a); } catch {} };

/** index.js 接进来：settings() 拿插件设置（读频率）、save() 存盘、chatIdOf(cs) 找聊天 id、refresh(chatId) 做完一件刷新界面。 */
export function setup({ settings, save, chatIdOf, refresh } = {}) {
    if (settings) cfg.settings = settings;
    if (save) cfg.save = save;
    if (chatIdOf) cfg.chatIdOf = chatIdOf;
    if (refresh) cfg.refresh = refresh;
}

function persist() { try { cfg.save?.(); } catch (e) { warn('存盘', e); } }

function st(cs) {
    if (!cs) return { turn: 0, queue: [], done: [], failed: [], seen: [] };
    if (!cs.sched || typeof cs.sched !== 'object') cs.sched = {};
    const s = cs.sched;
    if (!Number.isFinite(s.turn)) s.turn = 0;
    if (!Array.isArray(s.queue)) s.queue = [];
    if (!Array.isArray(s.done)) s.done = [];
    if (!Array.isArray(s.failed)) s.failed = [];
    if (!Array.isArray(s.seen)) s.seen = [];
    return s;
}

function chatIdFor(cs) {
    const s = st(cs);
    if (s.chatId) return s.chatId;
    try { const id = cfg.chatIdOf?.(cs); if (id) { s.chatId = id; return id; } } catch {}
    return '';
}

function hashKey(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
    return h.toString(36) + ':' + str.length.toString(36);
}

// ── 频率 ──
export function level() {
    let v;
    try { v = cfg.settings?.()?.sched?.level; } catch {}
    if (v === undefined) v = memLevel;
    return LEVELS.includes(v) ? v : 'mid';
}
/** 设置页用：改频率并存盘。 */
export function setLevel(v) {
    if (!LEVELS.includes(v)) return;
    memLevel = v;
    try {
        const s = cfg.settings?.();
        if (s) { if (!s.sched || typeof s.sched !== 'object') s.sched = {}; s.sched.level = v; }
    } catch {}
    persist();
}
export function roll(p) {
    const k = SCALE[level()] || 0;
    if (!k) return false;
    const q = Math.min(1, Math.max(0, Number(p) || 0) * k);
    return rand() < q;
}
/** 测试用：换成固定的随机数；传 null 换回 Math.random。 */
export function setRandom(fn) { rand = typeof fn === 'function' ? fn : Math.random; }

// ── 登记、排队 ──
/** 登记一种事怎么处理：handler({ item, chatId, cs, at }) → Promise。 */
export function register(kind, handler) { if (kind && typeof handler === 'function') handlers.set(kind, handler); }

/** 排一件事：dueTurns 几回合后；dueStamp 故事时间到了。返回 id。 */
export function add(cs, { kind, who = null, dueTurns = null, dueStamp = null, data = null } = {}) {
    const s = st(cs);
    const turnsGiven = dueTurns != null && Number.isFinite(Number(dueTurns));
    const stampGiven = dueStamp != null && Number.isFinite(Number(dueStamp));
    const item = {
        id: `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        kind, who, data,
        madeAt: Clock.stamp(cs), madeTurn: s.turn,
        dueTurn: turnsGiven ? s.turn + Math.max(0, Math.round(Number(dueTurns))) : (stampGiven ? null : s.turn + 1),
        dueStamp: stampGiven ? Math.round(Number(dueStamp)) : null,
        tries: 0,
    };
    s.queue.push(item);
    persist();
    // 已经到期的（dueTurns:0、dueStamp 比现在早）不用等下一回合
    if (isDue(item, s.turn, Clock.stamp(cs)) && level() !== 'off') kick(cs);
    return item.id;
}

/** 还在排队的（没做、没撤）。 */
export const pending = (cs, kind) => st(cs).queue.filter(x => !kind || x.kind === kind);

export function cancel(cs, id) {
    const q = st(cs).queue;
    const i = q.findIndex(x => x.id === id);
    if (i < 0) return false;
    q.splice(i, 1);
    persist();
    return true;
}

/** 每回合调一次的钩子：fn({ chatId, cs, source, turn })。返回取消函数。 */
export function onTurn(fn) { turnHooks.add(fn); return () => turnHooks.delete(fn); }
/** 故事时间往后走时调：fn({ chatId, cs, from, to })。返回取消函数。 */
export function onClock(fn) { clockHooks.add(fn); return () => clockHooks.delete(fn); }

/** 看一眼这个聊天的调度情况（排查用）。 */
export function stats(cs) {
    const s = st(cs);
    return { turn: s.turn, pending: s.queue.length, done: s.done.length, failed: s.failed.length, level: level() };
}

// ── 过了一回合（index.js 在正文、手机收发的地方各调一次）──
/**
 * @param {string} chatId
 * @param {object} cs
 * @param {'story-user'|'story-ai'|'phone-user'|'phone-ai'} source
 * @param {string} [key] 同一个 key 只算一回（重新生成、编辑同一楼不重复算）
 * @returns {boolean} 这一回合算没算
 */
export function turn(chatId, cs, source, key = null) {
    if (!cs) return false;
    const s = st(cs);
    if (chatId) s.chatId = chatId;
    if (level() === 'off') return false;
    if (key != null) {
        const h = hashKey(String(key));
        if (s.seen.includes(h)) return false;
        s.seen.push(h);
        if (s.seen.length > 80) s.seen.splice(0, s.seen.length - 80);
    }
    s.turn += 1;
    for (const fn of turnHooks) {
        try {
            const r = fn({ chatId: chatId || chatIdFor(cs), cs, source, turn: s.turn });
            if (r && typeof r.catch === 'function') r.catch(e => warn('回合钩子', e));
        } catch (e) { warn('回合钩子', e); }
    }
    persist();
    kick(cs);
    return true;
}

// ── 到期、执行 ──
function isDue(x, t, now) {
    if (x.dueTurn != null && x.dueTurn > t) return false;
    if (x.dueStamp != null && x.dueStamp > now) return false;
    if (x.retryTurn != null && x.retryTurn > t) return false;
    return true;
}
const orderKey = (x) => (x.dueStamp != null ? x.dueStamp : x.madeAt ?? 0);

function nextDue(cs) {
    const s = st(cs);
    const now = Clock.stamp(cs);
    const due = s.queue.filter(x => !running.has(x.id) && handlers.has(x.kind) && isDue(x, s.turn, now));
    if (!due.length) return null;
    due.sort((a, b) => orderKey(a) - orderKey(b) || (a.dueTurn ?? 0) - (b.dueTurn ?? 0) || s.queue.indexOf(a) - s.queue.indexOf(b));
    return due[0];
}

/** 让这个聊天的到期事件在后台跑起来（排在正在跑的后面）。返回那条 Promise（测试可以 await）。 */
export function kick(cs) {
    if (!cs) return Promise.resolve();
    const prev = chains.get(cs) || Promise.resolve();
    const next = prev.then(() => drain(cs)).catch(e => warn('队列', e));
    chains.set(cs, next);
    return next;
}
/** 等这个聊天手上的事做完（测试用）。 */
export function idle(cs) { return chains.get(cs) || Promise.resolve(); }

async function drain(cs) {
    // 让出去一下：调用的地方（发消息、收回复）先把自己的事做完
    await new Promise(r => setTimeout(r, 30));
    for (let guard = 0; guard < 60; guard++) {
        if (level() === 'off') return;
        const item = nextDue(cs);
        if (!item) return;
        await runOne(cs, item);
    }
}

function withTimeout(p, ms) {
    let t;
    return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`超过 ${Math.round(ms / 1000)} 秒没做完`)), ms); })])
        .finally(() => clearTimeout(t));
}

async function runOne(cs, item) {
    const s = st(cs);
    const h = handlers.get(item.kind);
    const chatId = chatIdFor(cs);
    const at = item.dueStamp != null ? item.dueStamp : Clock.stamp(cs);
    running.add(item.id);
    item.tries = (item.tries || 0) + 1;
    let ok = false, err = null;
    try {
        await withTimeout(Promise.resolve().then(() => h({ item, chatId, cs, at })), TIMEOUT_MS);
        ok = true;
    } catch (e) { err = e; }
    running.delete(item.id);
    const i = s.queue.findIndex(x => x.id === item.id);
    const brief = { id: item.id, kind: item.kind, who: item.who, at, turn: s.turn, tries: item.tries };
    if (ok) {
        if (i >= 0) s.queue.splice(i, 1);
        s.done.unshift(brief);
        if (s.done.length > KEEP) s.done.length = KEEP;
    } else {
        const msg = String(err?.message || err || '失败').slice(0, 300);
        warn(`「${item.kind}」第 ${item.tries} 次没做成：`, msg);
        if (item.tries < MAX_TRIES && i >= 0) {
            item.lastError = msg;
            item.retryTurn = s.turn + 1;       // 下一回合再试一次
        } else {
            if (i >= 0) s.queue.splice(i, 1);
            s.failed.unshift({ ...brief, error: msg, data: item.data });
            if (s.failed.length > KEEP) s.failed.length = KEEP;
        }
    }
    persist();
    try { cfg.refresh?.(chatId, { item, ok }); } catch (e) { warn('刷新界面', e); }
}

// 故事时间往后走：补出这段时间里到期的事（按 dueStamp 先后），再给 onClock 的钩子掷骰子
Clock.onAdvance((cs, from, to) => {
    if (!cs || level() === 'off') return;
    const chatId = chatIdFor(cs);
    for (const fn of clockHooks) {
        try {
            const r = fn({ chatId, cs, from, to });
            if (r && typeof r.catch === 'function') r.catch(e => warn('时间钩子', e));
        } catch (e) { warn('时间钩子', e); }
    }
    const s = st(cs);
    if (s.queue.some(x => x.dueStamp != null && x.dueStamp <= to)) kick(cs);
});

// ── 自测用的假事件 ──
// data: { title?, text?, open?, failTimes?（前几次故意失败）, delayMs?（慢一点） }
register('test', async ({ item, cs, at }) => {
    const d = item.data || {};
    if (d.delayMs) await new Promise(r => setTimeout(r, d.delayMs));
    if (d.failTimes && item.tries <= d.failTimes) throw new Error('测试用：故意失败');
    Notify.push(cs, {
        kind: 'test',
        title: d.title || '测试事件',
        text: d.text || `排在第 ${item.madeTurn} 回合，第 ${item.tries} 次做成`,
        open: d.open || { app: 'notify' },
        stamp: at,
    });
});
