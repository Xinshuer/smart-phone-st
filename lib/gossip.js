// 她们之间传话 + 泄露的聊天截图（0.26，代号 D）。
//
// 一件事记进事件记录（lib/journal.js，每条有"谁知道"）以后，每回合（Scheduler.onTurn）掷骰子：
// 值得传的事（gossip-core.js 的 worth：她挨了骂、他让她发了帖、他把别人的东西转给她看、私聊里亲热露骨……），
// 知道这件事的 A 过几回合把它告诉跟她亲近的 B（住一家、档案里写了关系、同一个大家族）。
// 传的时候：
//   1. 后台写手（Backstage.write，format:'json'）写 A–B 两个人的那段私聊（各人的口气、打字习惯，内容就是那件事）；
//   2. B 加进那件事的"谁知道"、条目上记一笔 told（Journal.spread），另记一条"A 私下跟 B 说了……"（kind:'gossip'）；
//   3. 有时 B 把这段私聊截了图：ChatShot.render 画（viewer 是 B，标题是 A），记进截图记录和照片来历；
//   4. 排一件"B 来找他"（ReachOut.request，由头写明听谁说了什么、她想干什么，带截图就随消息发来）；
//   5. 再掷一次：B 会不会接着告诉跟她亲近的 C（同一件事最多传两手）。
// 他看不到 A–B 的私聊本身，所以传话这一步不发通知；B 来找他那一步由 reach-out.js 发通知。
//
// ── 别人会调的 ──
//   Gossip.KIND = 'gossip'                       调度里的事件种类
//   Gossip.setRandom(fn|null)                     测试用：挑人、几回合后、截不截图用的随机数（"有没有"的骰子走 Scheduler.roll / setRandom）
//   Gossip.schedule(chatId, cs, key, { from, to?, dueTurns?, forceShot? })   直接排一件传话（测试、别的功能想让某件事被传出去时用）
//   Gossip.status(cs)                             { pending, log }：排着的、做过的
//   Gossip.warm()                                 预读卡里的人物名单（谁跟谁住一家），返回 Promise
//
// cs 里存的字段：cs.gossip = { since, seen: { [条目键]: 回合 }, last: 上次排传话的回合, log: [{ key, from, to, hop, st, shot, reach, via, ms, gist }] }
// 事件记录里：被传过的条目带 told: [{ from, to, st, at }]（journal-core.js 的 addKnower），传过去的人加在 who 里；
//   另记一条 { kind:'gossip', who:[A,B], venue:'gossip:A|B', ref:'gossip:<键>:<B>', text:'A 私下跟 B 说了……' }（不带 floor，
//   正文回合和 A、B 以后说话时都会带上）。B 来找他的那几条消息由 reach-out.js 的 deliver 写进对话、记事件、发通知。
// 用词一律写"记录"。

import { getContext } from '../../../../extensions.js';
import * as Scheduler from './scheduler.js';
import * as Journal from './journal.js';
import * as Core from './journal-core.js';
import * as State from './state.js';
import * as WB from './worldbook.js';
import * as Backstage from './backstage.js';
import * as ChatShot from './chat-shot.js';
import * as ReachOut from './reach-out.js';
import * as Clock from './clock.js';
import * as G from './gossip-core.js';
import { scrub } from './robot-scrub.js';
import { cut } from './text-safe.js';
import { conductHead } from './card-conduct.js';

export const KIND = 'gossip';
let rand = Math.random;
/** 测试用：换成固定的随机数；传 null 换回 Math.random。 */
export function setRandom(fn) { rand = typeof fn === 'function' ? fn : Math.random; }

const warn = (...a) => { try { console.warn('[smart-phone] 传话', ...a); } catch { /* 不要紧 */ } };

function gs(cs) {
    if (!cs.gossip || typeof cs.gossip !== 'object') cs.gossip = {};
    const g = cs.gossip;
    if (!Number.isFinite(g.since)) g.since = Date.now() - 15 * 60000;   // 头一回用：只看最近一刻钟以后记下的事，老事不翻出来传
    if (!g.seen || typeof g.seen !== 'object') g.seen = {};
    if (!Number.isFinite(g.last)) g.last = -99;
    if (!Array.isArray(g.log)) g.log = [];
    return g;
}

function userName() { try { return getContext().name1 || '他'; } catch { return '他'; } }
function fill(t) {
    try { const ctx = getContext(); return ctx.substituteParams ? ctx.substituteParams(String(t || '')) : String(t || ''); } catch { return String(t || ''); }
}

// ── 卡里的人、谁跟谁亲近 ──

function isMale(c) {
    if (!c) return false;
    if (/<man>/i.test(`${c.note || ''}${c.title || ''}`)) return true;
    const p = String(c.rawContent || WB.personText(c.name) || '');
    return /^\s*(?:<man>|(?:性别|gender)\s*[:：]\s*(?:男|male))/mi.test(p);
}

/** 这张卡里能传话、能听话的人：卡里的女角色（不含网上认识的人、男人）。 */
function cardPeople() {
    const books = new Set(WB.getActiveBookNames() || []);
    return (State.load().contacts || []).filter(c => {
        if (!c || !c.name || c.net || c.isDeleted) return false;
        const sb = Array.isArray(c.sourceBook) ? c.sourceBook : (c.sourceBook ? [c.sourceBook] : []);
        if (books.size && sb.length && !sb.some(b => books.has(b))) return false;
        return !isMale(c);
    });
}

const profileOf = (name) => {
    const c = State.findContact(name);
    return fill(c?.rawContent || WB.personText(name) || '');
};

let closeCache = { key: '', house: new Map(), entries: [], at: 0, busy: null };
/** 预读卡里的名单（谁跟谁住一家）。同一组世界书两分钟内不重读。 */
export function warm(force = false) {
    const key = (WB.getActiveBookNames() || []).join(',');
    if (!force && closeCache.key === key && Date.now() - closeCache.at < 120000) return Promise.resolve(closeCache);
    if (closeCache.busy) return closeCache.busy;
    closeCache.busy = (async () => {
        try {
            const entries = await WB.getActiveWorldbookEntries({ includeDisabled: true });
            const roster = (entries || []).filter(e => /速览|一览|名单|人物表|角色表|人物总览|角色总览|人物列表|角色列表|人物关系|关系表/.test(String(e?.comment || '')));
            const names = cardPeople().map(c => c.name);
            closeCache = { key, house: G.households(roster, names), entries: roster, at: Date.now(), busy: null };
        } catch (e) {
            warn('名单没读出来，只按家族认', e);
            closeCache = { ...closeCache, key, at: Date.now(), busy: null };
        }
        return closeCache;
    })();
    return closeCache.busy;
}

function pickOpts(extra = {}) {
    const people = cardPeople();
    const names = people.map(c => c.name);
    const set = new Set(names);
    const fam = new Map(people.map(c => [c.name, c.family || '']));
    const close = (a, b) => G.closeness(a, b, { family: (n) => fam.get(n) || '', house: closeCache.house, profile: profileOf });
    return { people: names, isCardPerson: (n) => set.has(n), close, rnd: rand, ...extra };
}

// ── 每回合掷骰子 ──

function consider(chatId, cs, turn) {
    const arr = Array.isArray(cs?.journal) ? cs.journal : null;
    if (!arr || !arr.length) return;
    const g = gs(cs);
    warm();
    if (Scheduler.pending(cs, KIND).length >= G.MAX_PENDING) return;
    if (turn - g.last < G.GAP_TURNS) return;
    const fresh = [];
    for (let i = arr.length - 1; i >= 0 && fresh.length < 6; i--) {
        const e = arr[i];
        if (!e) continue;
        if ((e.at || 0) < g.since) break;              // 按时间排的，再往前都是老事
        const k = Core.entryKey(e);
        if (g.seen[k] != null) continue;
        fresh.push([k, e]);
    }
    if (!fresh.length) return;
    let opts = null;
    for (const [k, e] of fresh) {
        g.seen[k] = turn;
        const w = G.worth(e);
        if (w < G.MIN_WORTH) continue;
        if ((e.told || []).length >= G.MAX_HOPS) continue;
        opts ||= pickOpts();
        const pair = G.pickPair(e, opts);
        if (!pair) continue;
        if (!Scheduler.roll(G.P_FIRST * w)) continue;
        schedule(chatId, cs, k, { from: pair.from, to: pair.to, hop: 1, w });
        break;                                           // 一回合最多排一件
    }
    const keys = Object.keys(g.seen);
    if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete g.seen[k];
}

/**
 * 排一件传话。key 是事件记录里那一条的键（journal-core.js 的 entryKey）。
 * @returns {string} 调度里的事件 id
 */
export function schedule(chatId, cs, key, { from, to = '', hop = 1, w = null, dueTurns = null, heardFrom = '', forceShot = null } = {}) {
    const g = gs(cs);
    g.last = cs.sched?.turn ?? g.last;
    const due = dueTurns != null ? dueTurns : (hop > 1 ? 3 : 2) + Math.floor(rand() * 3);
    return Scheduler.add(cs, { kind: KIND, who: from, dueTurns: due, data: { key, from, to, hop, w, heardFrom, ...(forceShot != null ? { forceShot } : {}) } });
}

export function status(cs) {
    return { pending: Scheduler.pending(cs, KIND), log: gs(cs).log };
}

// ── 写那段私聊 ──

/** 她平时给他发消息的样子：私聊里她最近发的几条原话。 */
function samples(cs, name, n = 6) {
    const th = cs?.threads?.[name];
    if (!Array.isArray(th)) return '';
    const mine = th.filter(m => m && !m.me && typeof m.content === 'string' && m.content.trim() && m.type !== 'voice').slice(-n);
    return mine.map(m => `- ${cut(m.content.replace(/\s+/g, ' ').trim(), 60)}`).join('\n');
}

/** 这件事那边的原话：私聊、群聊的最近几条；帖子取标题和开头。 */
function sourceText(cs, e, u) {
    const v = String(e.venue || '');
    try {
        if (v.startsWith('sms:')) {
            const r = Backstage.readChat(cs, v.slice(4), { limit: 10, userName: u });
            return r.found ? r.lines.join('\n') : '';
        }
        if (v.startsWith('group:')) {
            const r = Backstage.readChat(cs, v.slice(6), { limit: 10, userName: u, groups: State.load().groups || [] });
            return r.found ? `（群「${r.name}」）\n${r.lines.join('\n')}` : '';
        }
        if (v.startsWith('post:')) {
            const id = v.split(':').slice(2).join(':');
            const p = Backstage.readPost(cs, id);
            return p.found ? `《${p.title}》（${p.author || '楼主'}）${cut(p.content, 300)}` : '';
        }
    } catch (err) { warn('原话没取出来', err); }
    return '';
}

function relationText(A, B) {
    const lines = [G.rosterLine(closeCache.entries, A), G.rosterLine(closeCache.entries, B)].filter(Boolean).map(fill);
    const ha = closeCache.house.get(A), hb = closeCache.house.get(B);
    if (ha && ha === hb) lines.push(`${A} 和 ${B} 住在一家（${ha.split(':').pop()}）。`);
    return lines.join('\n');
}

async function writeChat({ chatId, cs, e, A, B, heardFrom }) {
    const u = userName();
    const ago = (() => { try { return Number.isFinite(e.st) ? Clock.ago(cs, e.st) : ''; } catch { return ''; } })();
    const traits = (n) => fill(WB.personTraits(n) || '');
    const material = {
        '这件事': `${ago ? `${ago}：` : ''}${e.text}`,
        [`${A} 跟 ${u} 那边的原话`]: sourceText(cs, e, u),
        [`${A} 是谁`]: [G.profileBrief(profileOf(A)), traits(A)].filter(Boolean).join('\n'),
        [`${B} 是谁`]: [G.profileBrief(profileOf(B)), traits(B)].filter(Boolean).join('\n'),
        '她们俩的关系': relationText(A, B),
        [`她平时给 ${u} 发消息的样子`]: [
            samples(cs, A) ? `${A}：\n${samples(cs, A)}` : '',
            samples(cs, B) ? `${B}：\n${samples(cs, B)}` : '',
        ].filter(Boolean).join('\n') || '（没有现成的，照档案里的脾气和年纪定）',
        '现在': Clock.promptLine(cs),
    };
    // v28-U7 卡里"她们怎么对他、彼此怎么排"的规矩（宠溺、位次、嫌弃……）
    try { const rules = await WB.getConductRules({ userName: u, fill, budget: 6000 }); if (rules) material['卡里定下的规矩'] = `${conductHead(u)}\n\n${rules}`; } catch { /* 没有就不带 */ }
    const task = G.chatTask({ from: A, to: B, userName: u, heardFrom });
    const r = await Backstage.write({ chatId, task, material, format: 'json', who: [A, B] });
    const parsed = r?.ok ? G.parseChat(r.data, A, B, (s) => scrub(s)) : null;
    try {
        const L = (window.__smartPhone_gossipRuns ||= []);
        L.push({ at: Date.now(), A, B, via: r?.via, ms: r?.ms, ok: !!parsed, task, material: Backstage.materialText(material), raw: r?.data ?? null });
        if (L.length > 10) L.splice(0, L.length - 10);
    } catch { /* node 里没有 window */ }
    if (!parsed) throw new Error(`那段私聊没写出来（${r?.via || 'none'}${r?.error ? `：${r.error}` : ''}）`);
    return { ...parsed, via: r.via, ms: r.ms };
}

function avatarOf(name) {
    const c = State.findContact(name);
    return c?.anchor?.referenceImage || '';
}

async function drawShot({ cs, A, B, chat, at, gist }) {
    const hm = (st) => { try { return Clock.fromStamp(Math.max(0, st)).hhmm; } catch { return ''; } };
    const t0 = hm(at - 4);
    const avatars = {};
    for (const n of [A, B]) { const a = avatarOf(n); if (a) avatars[n] = a; }
    const lines = chat.map(m => ({ from: m.from, text: m.text, time: t0 }));
    const shot = await ChatShot.render({
        viewer: B, title: A, lines, avatars, clock: hm(at),
        keep: { cs, thread: A, by: 'gossip', note: `${B} 跟 ${A} 的私聊：${cut(gist, 80)}` },
    });
    if (!shot?.url) return null;
    try {
        const Prov = await import('./photo-prov.js');
        Prov.note?.(cs, shot.url, {
            by: 'shot', byName: B, who: [A, B], src: { type: 'shot', thread: A },
            text: `${B} 手机上她跟 ${A} 的私聊截图（${B} 截下来发给了${userName()}），截到的是：${cut(gist, 80)}`,
        });
        Prov.addHolder?.(cs, shot.url, userName(), 'relay');
    } catch (err) { warn('截图的来历没记上', err); }
    return shot;
}

// ── 到期：真的传 ──

Scheduler.register(KIND, async ({ item, chatId, cs, at }) => {
    const d = item.data || {};
    const g = gs(cs);
    const e = Journal.byKey(chatId, d.key);
    if (!e) return;                                       // 那件事已经不在记录里了（被挤掉、被删）
    const A = d.from;
    if (!A || !(e.who || []).includes(A)) return;          // 她不知道的事不传
    if ((e.told || []).length >= G.MAX_HOPS) return;
    await warm();
    let B = d.to;
    const opts = pickOpts({ teller: A });
    if (!B || (e.who || []).includes(B) || !opts.isCardPerson(B)) B = G.pickPair(e, opts)?.to || '';
    if (!B) return;
    const w = Number.isFinite(d.w) ? d.w : G.worth(e);
    const res = await writeChat({ chatId, cs, e, A, B, heardFrom: d.heardFrom || '' });
    // 写出来了才算她知道
    if (!Journal.spread(chatId, e, { from: A, to: B })) return;
    const u = userName();
    const gist = res.gist || cut(e.text, 100);
    Journal.log(chatId, {
        kind: 'gossip', who: [A, B], venue: `gossip:${A}|${B}`, ref: `gossip:${d.key}:${B}`,
        text: `${A} 私下跟 ${B} 说了 ${u} 的事${d.heardFrom ? `（${A} 是听 ${d.heardFrom} 说的）` : ''}：${gist}`,
    });
    const leak = d.forceShot != null ? !!d.forceShot : rand() < G.P_LEAK;
    let shot = null;
    if (leak) {
        try { shot = await drawShot({ cs, A, B, chat: res.chat, at, gist }); } catch (err) { warn('截图没画出来', err); }
    }
    // B 发给他的消息（带不带截图）由 reach-out.js 写进她的私聊、记事件、发通知；这里只排事
    const why = G.whyText({ from: A, to: B, userName: u, event: e.text, gist, want: res.want, chat: res.chat, shot: !!shot?.url });
    let reach = '';
    try { reach = ReachOut.request(cs, { who: B, why, pic: shot?.url || '', from: 'gossip', dueTurns: 1 }); } catch (err) { warn('排"她来找他"没排上', err); }
    g.log.push({ key: d.key, from: A, to: B, hop: d.hop || 1, st: at, shot: shot?.url || '', reach, via: res.via, ms: res.ms, gist, chat: res.chat, want: res.want });
    if (g.log.length > 30) g.log.splice(0, g.log.length - 30);
    // 再往下传一手
    if ((e.told || []).length < G.MAX_HOPS && w >= G.MIN_WORTH && Scheduler.roll(G.P_HOP2 * w)) {
        const p2 = G.pickPair(e, pickOpts({ teller: B, avoid: [A] }));
        if (p2) schedule(chatId, cs, d.key, { from: B, to: p2.to, hop: 2, w, heardFrom: A });
    }
    State.save();
});

Scheduler.onTurn(({ chatId, cs, turn }) => {
    try { consider(chatId, cs, turn); } catch (e) { warn('掷骰子', e); }
});
