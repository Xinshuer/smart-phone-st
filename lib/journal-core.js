// 手机上的事的索引（0.23）：不碰酒馆和状态的那一半，node 能直接跑（st-test/agentA_journal_test.mjs）。
//
// 每条：{ at, kind, who, venue, text, ref?, floor? }
//   at    ：真实时间（毫秒）。消息上的 TIME 是故事里的 HH:MM，跨板块排不出先后，这里用真实时间。
//   who   ：知道这件事的人（联系人名字）；'*' = 这张卡里的熟人都看得到（朋友圈）；[] = 没有熟人知道（匿名论坛）
//   venue ：'sms:<联系人名>' | 'group:<群id>' | 'post:<moments|forum|xhs|dark>:<帖子id>'
//   ref   ：同一件事再记一次时（重新生成、换一条）按它换掉旧的，不另记一条
//   floor ：这件事在酒馆的楼层里（私聊、群聊、让她发帖）。正文回合里这些已经以〔手机记录〕出现，不再重复放。

import { parsePhoneFromMessage } from './protocol.js';
import { isPhoneRequest, parsePhoneRequest } from './story-link.js';
import { cut } from './text-safe.js';
import { agoBetween } from './clock.js';   // 故事时间（v27-T）
import { journalText as meetJournalText } from './meet.js';   // v28-U8 当面相处

export const MAX_ENTRIES = 300;

const PF_NAME = { moments: '朋友圈', forum: '贴吧', xhs: '小红书', dark: '匿名论坛' };
const PF_KEY = { 朋友圈: 'moments', 论坛: 'forum', 贴吧: 'forum', 小红书: 'xhs' };

export function clip(s, n) {
    const t = String(s ?? '').replace(/<pic\b[^>]*\/?>/gi, '〔照片〕').replace(/\s+/g, ' ').trim();
    return t.length > n ? `${cut(t, n)}…` : t;
}

/**
 * 往一份索引里加一条。返回记下的那条（被当成重复丢掉的返回已有的那条）。
 * 同一个 ref 的换掉旧的（时间留旧的）；同一场合、同一句话、两秒内又记一次的不重复记。
 */
export function addEntry(arr, ev, now = Date.now()) {
    if (!Array.isArray(arr) || !ev) return null;
    const text = clip(ev.text, 320);
    if (!text) return null;
    const who = Array.isArray(ev.who) ? [...new Set(ev.who.map(x => String(x ?? '').trim()).filter(Boolean))] : [];
    const entry = {
        at: Number.isFinite(ev.at) ? ev.at : now,
        kind: String(ev.kind || 'note'),
        who,
        venue: String(ev.venue || ''),
        text,
    };
    if (ev.ref) entry.ref = String(ev.ref);
    if (ev.floor) entry.floor = true;
    if (entry.ref) {
        const i = arr.findIndex(e => e && e.ref === entry.ref);
        if (i >= 0) { const old = arr[i]; arr[i] = { ...entry, at: old.at || entry.at }; carryTold(old, arr[i]); return arr[i]; }
    }
    const last = arr[arr.length - 1];
    if (last && last.venue === entry.venue && last.text === entry.text && Math.abs(entry.at - last.at) < 2000) return last;
    // 一般是按先后加在后面；回填的老事件时间更早，插到该在的位置
    let pos = arr.length;
    while (pos > 0 && (arr[pos - 1]?.at || 0) > entry.at) pos--;
    arr.splice(pos, 0, entry);
    if (arr.length > MAX_ENTRIES) arr.splice(0, arr.length - MAX_ENTRIES);
    return entry;
}

// ───────────── 传话（v27-D lib/gossip.js）：这件事又传给了谁 ─────────────
// 条目上加一个字段 told: [{ from, to, st?, at }]——from 把这件事告诉了 to。to 同时加进 who（她也知道了）。
// 同一个 ref 换掉旧条目（重新生成那一回合）时，told 和传过去的人照留着。

/** 一条的键：有 ref 用 ref，没有用"时间|场合"。传话那边按它找回这一条。 */
export function entryKey(e) {
    if (!e) return '';
    return e.ref ? `ref:${e.ref}` : `at:${e.at || 0}|${e.venue || ''}`;
}

/** 按键找一条（找不到返回 null）。 */
export function findByKey(arr, key) {
    if (!Array.isArray(arr) || !key) return null;
    for (let i = arr.length - 1; i >= 0; i--) if (arr[i] && entryKey(arr[i]) === key) return arr[i];
    return null;
}

/** from 把这件事告诉了 to：把 to 加进"谁知道"，记一笔"传给谁了"。to 本来就知道的返回 false。 */
export function addKnower(entry, to, { from = '', st = null, at = Date.now() } = {}) {
    if (!entry || !to) return false;
    if (!Array.isArray(entry.who)) entry.who = [];
    if (entry.who.includes(to)) return false;
    entry.who.push(to);
    if (!Array.isArray(entry.told)) entry.told = [];
    entry.told.push({ from: String(from || ''), to: String(to), ...(Number.isFinite(st) ? { st } : {}), at });
    return true;
}

function carryTold(old, fresh) {
    if (!Array.isArray(old?.told) || !old.told.length) return;
    fresh.told = old.told.slice();
    for (const t of fresh.told) if (t?.to && !fresh.who.includes(t.to)) fresh.who.push(t.to);
}

/** 这几个人里谁是听别人说的："（顾书瑶 是听 顾晚晴 说的）"；没有返回 ''。 */
function heardLabel(entry, names) {
    const told = Array.isArray(entry?.told) ? entry.told : [];
    if (!told.length || !names?.length) return '';
    const parts = told.filter(t => names.includes(t.to)).map(t => `${t.to} 是听 ${t.from || '别人'} 说的`);
    return parts.length ? `（${parts.join('；')}，当时不在场）` : '';
}

/**
 * 这个人知不知道这件事。net = 她是网上认识的人：只知道点了她名字的事，'*'（熟人都看得到的）不算她。
 * venues = 她自己发的那几帖（posterVenues 算的）：帖子下面的事她是楼主，都看得到——
 * 网友加好友以前、暗格楼主加好友以前，他在她帖子下面说的话记的时候还没有她的名字（12-20）。
 */
export function knows(entry, name, { net = false, venues = null } = {}) {
    const who = entry?.who || [];
    if (name && who.includes(name)) return true;
    if (venues && entry?.venue && venues.includes(entry.venue)) return true;
    return !net && who.includes('*');
}

/**
 * 这个人自己发的帖（楼主是她）：返回 'post:<平台>:<id>' 的数组。
 * 网友、暗格楼主按网名（nick）认；卡里的人按名字认（她自己发的、他叫她发的、她用小号发的）。
 * 匿名论坛上别人拍她的帖（woman 是她、楼主不是她）不算：那种帖她不知道。
 * @param {object} cs 这个聊天的手机状态（moments / forum / xhs / darkForum）
 * @param {{name?:string, nick?:string, platform?:string, postId?:string}} who
 */
export function posterVenues(cs = {}, { name = '', nick = '', platform = '', postId = '' } = {}) {
    const out = new Set();
    if (platform && postId) out.add(`post:${platform}:${postId}`);
    const feeds = [['moments', cs.moments], ['forum', cs.forum], ['xhs', cs.xhs], ['dark', cs.darkForum]];
    for (const [pf, posts] of feeds) {
        for (const p of posts || []) {
            if (!p || !p.id || p.from === 'user' || p.kind === 'user') continue;
            const author = pf === 'xhs' ? p.user : pf === 'moments' ? (p.authorName || p.from) : p.author;
            const byNick = !!nick && author === nick;
            const byName = !!name && (pf === 'dark'
                ? (p.kind === 'her' && p.woman === name)
                : (author === name || p.from === name || (p.selfPosted && p.woman === name)));
            if (byNick || byName) out.add(`post:${pf}:${p.id}`);
        }
    }
    return [...out];
}

/** 真实时间写成"刚才 / 12 分钟前 / 3 小时前 / 昨天 / 4 天前"。 */
export function relTime(at, now = Date.now()) {
    if (!at) return '之前';
    const d = Math.max(0, now - at);
    const min = Math.floor(d / 60000);
    if (min < 3) return '刚才';
    if (min < 60) return `${min} 分钟前`;
    const a = new Date(at), b = new Date(now);
    const sameDay = a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    if (sameDay) return `${Math.floor(min / 60)} 小时前`;
    const y = new Date(now); y.setDate(y.getDate() - 1);
    if (a.getFullYear() === y.getFullYear() && a.getMonth() === y.getMonth() && a.getDate() === y.getDate()) return '昨天';
    const days = Math.max(2, Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000));
    return `${days} 天前`;
}

/** 这条后面括号里写谁知道（群聊、正文用）。 */
function whoLabel(entry, knowers) {
    const who = entry.who || [];
    if (knowers && knowers.length) return knowers.length > 1 ? `${knowers.join('、')}知道` : `只有${knowers[0]}知道`;
    if (who.includes('*')) return '熟人都看得到';
    if (!who.length) return '只有他自己知道';
    return `${who.join('、')}知道`;
}

/**
 * 取出这回要说话的人知道的、不在眼前这个场合的那些事，写成一小段。没有就返回 ''。
 * @param {object[]} arr 索引
 * @param {object} o
 * @param {'one'|'group'|'story'} o.mode one = 一个人（私聊、她的帖子下面回他）；group = 群里几个人；story = 正文回合（不按人挑）
 * @param {{name:string, net?:boolean}[]} [o.speakers]
 * @param {string[]} [o.excludeVenues] 这些场合自己的记录已经整段在提示词里，不重复放
 * @param {boolean} [o.skipFloor] 正文回合：楼层里已经有的（私聊、群聊、让她发帖）不放
 * @param {number} [o.budget] 字数上限，最近的优先
 * @param {string} [o.userName]
 */
export function recallBlock(arr, { mode = 'one', speakers = [], excludeVenues = [], excludeRefs = [], skipFloor = false, budget = 1100, maxLines = 20, userName = '', now = Date.now(), storyNow = null, until = null } = {}) {
    // until：故事时间，只取那一刻以前的事（后台补写调时间那段里的事用，v28-U3）；没记 st 的老条目照取
    // storyNow：故事时间的"现在"（v27-T lib/clock.js 的 stamp）；条目记了 st 的按故事时间写"多久以前"，老条目照旧按真实时间
    const ex = new Set(excludeVenues.filter(Boolean));
    const exRef = new Set(excludeRefs.filter(Boolean));
    // 先挑点了她名字的事（私聊、她在的群、她帖子下面的），再拿熟人都看得到的（朋友圈上的）补满：
    // 12-20 原来一律按新旧挑，朋友圈上的事一多，几个回合以前他单独跟她说的就被挤出去了
    const cand = [];
    for (let i = (arr || []).length - 1; i >= 0; i--) {
        const e = arr[i];
        if (!e || !e.text) continue;
        if (e.venue && ex.has(e.venue)) continue;
        if (e.ref && exRef.has(e.ref)) continue;          // 这一回合自己（发出去时先记的那条）
        if (skipFloor && e.floor) continue;
        if (until != null && Number.isFinite(e.st) && e.st > until) continue;
        let knowers = null;
        let own = true;
        if (mode !== 'story') {
            knowers = speakers.filter(s => knows(e, s.name, s)).map(s => s.name);
            if (!knowers.length) continue;
            own = speakers.some(s => (e.who || []).includes(s.name) || (s.venues && e.venue && s.venues.includes(e.venue)));
        }
        const label = mode === 'one' ? '' : `（${whoLabel(e, mode === 'group' ? knowers : null)}）`;
        const heard = e.told ? heardLabel(e, knowers || (e.told || []).map(t => t.to)) : '';   // v27-D 传过来的事写明是听谁说的
        cand.push({ i, own, line: `- ${(storyNow != null && agoBetween(e.st, storyNow)) || relTime(e.at, now)}｜${e.text}${label}${heard}` });
    }
    const chosen = [];
    let used = 0;
    for (const pass of [true, false]) {
        for (const c of cand) {
            if (c.own !== pass || chosen.length >= maxLines) continue;
            if (used + c.line.length > budget) continue;
            used += c.line.length;
            chosen.push(c);
        }
    }
    if (!chosen.length) return '';
    const picked = chosen.sort((a, b) => a.i - b.i).map(c => c.line);
    const u = userName || '他';
    const one = speakers[0]?.name || '她';
    // 网友、暗格楼主在帖子上挂的是网名：写明哪个网名是谁，不然她认不出"在「网名」的帖子下面评论"说的是她自己（12-20）
    const nickNote = speakers.filter(s => mode !== 'story' && s.nick && s.nick !== s.name).map(s => `「${s.nick}」是 ${s.name} 自己在网上用的网名，下面写到「${s.nick}」的帖子就是 ${s.name} 自己发的。`).join('');
    const head = mode === 'one'
        ? `〔手机上别处的事：${one} 自己经历过、看到过的那些（按先后排，最后一条离现在最近；前面写的是多久以前）。${one} 记得这些事。${u}这回说的话里没说全的（那条评论、那个帖子、那边、那天、说好的这类），指的就是这里面的事：${one} 照着那件事接话，说出里面具体的地方、时间或东西，看得出记得；话题没碰到的不用每件都提。这里没有的、别处的事 ${one} 不知道〕${nickNote ? `\n${nickNote}` : ''}`
        : mode === 'group'
            ? `〔手机上别处的事（按先后排，最后一条离现在最近）。每条后面写着谁知道，只有写到的人知道，别人不知道、不会提起。知道的人记得这件事；跟${u}私下的事不在群里当众说出来，最多含糊带一句〕${nickNote ? `\n${nickNote}` : ''}`
            : `〔${u}的手机上不在楼层里的事（发帖、评论、转发、加好友这些，按先后排，最后一条离现在最近）。每条后面写着谁知道，没写到的人不知道、不会提起〕`;
    return `${head}\n${picked.join('\n')}`;
}

// ───────────── 酒馆楼层里的一回合（私聊、群聊、让她发帖）写成一条 ─────────────

/**
 * @param {object} o
 * @param {object} o.req parsePhoneRequest 的结果
 * @param {object} o.parsed 她这一回合的回复（parsePhoneFromMessage 的结果）
 * @param {string} o.userName
 * @param {{id:string, name:string, members:string[]}|null} [o.group] 群聊回合：这个群
 * @param {object} [o.post] 让她发帖的回合：收进手机的那一帖（有 id）
 * @returns {object|null} 一条（还没加进索引）
 */
export function turnEntry({ req, parsed, userName = '', group = null, post = null, ref = '', at } = {}) {
    if (!req) return null;
    const u = userName || '他';
    const said = clip(req.text, 90);
    const pic = (m) => (m?.pic ? '〔照片〕' : '');
    // v28-U8 当面相处的一回合：记的是当面说的、做的（lib/meet.js 的 journalText）
    if (parsed?.meet?.length && (req.kind === 'sms' || req.kind === 'group')) {
        const mt = parsed.meet[0];
        const X = req.kind === 'sms' ? req.target : (group?.name || req.group || '');
        if (!X) return null;
        const who = req.kind === 'sms' ? [X] : (group?.members?.length ? group.members : [...new Set((mt.says || []).map(s => s.from).filter(Boolean))]);
        return { kind: req.kind, who, venue: req.kind === 'sms' ? `sms:${X}` : `group:${group?.id || X}`, floor: true, ref, at, text: meetJournalText(mt, { userName: u, said: req.meetState === 'arrive' ? `（到了她那儿）${req.text || ''}` : req.text, target: req.kind === 'sms' ? X : `群「${X}」的人` }) };
    }
    if (req.kind === 'sms') {
        const X = req.target;
        if (!X) return null;
        const hers = [...(parsed?.sms || []), ...(parsed?.voice || [])].filter(m => !m.me);
        const herText = hers.map(m => `${m.from && m.from !== X ? `${m.from}：` : ''}${clip(m.content, 60)}${pic(m)}`).join(' / ');
        const hb = (parsed?.hongbao || []).length ? '，还发了红包' : '';
        return {
            kind: 'sms', who: [X], venue: `sms:${X}`, floor: true, ref, at,
            text: `${u} 私聊 ${X}：${said || '〔发了照片〕'}${herText ? `｜${X} 回：${clip(herText, 170)}${hb}` : ''}`,
        };
    }
    if (req.kind === 'group' || req.kind === 'grouppic') {
        const gname = group?.name || req.group || '群聊';
        const members = group?.members?.length ? group.members : [...new Set((parsed?.group || []).map(m => m.from).filter(Boolean))];
        const msgs = (parsed?.group || []).map(m => `${m.from}：${clip(m.content, 40)}${pic(m)}`).join('；');
        return {
            kind: 'group', who: members, venue: `group:${group?.id || gname}`, floor: true, ref, at,
            text: `${u} 在群「${gname}」里${req.kind === 'grouppic' ? '要照片' : '说'}：${said}${msgs ? `｜${clip(msgs, 200)}` : ''}`,
        };
    }
    if (req.kind === 'post') {
        const X = req.target;
        if (!X) return null;
        const pfKey = PF_KEY[req.platform] || 'moments';
        const p = post || [...(parsed?.moments || []), ...(parsed?.forum || []), ...(parsed?.xhs || [])][0] || null;
        const body = p ? `${p.title ? `《${clip(p.title, 30)}》` : ''}${clip(p.content || p.body || '', 80)}${p.pic || p.images?.length ? '（配了照片）' : ''}` : '';
        return {
            kind: 'post', who: pfKey === 'moments' ? [X, '*'] : [X], venue: `post:${pfKey}:${p?.id || ''}`, floor: true, ref, at,
            text: `${u} 叫 ${X} 在${PF_NAME[pfKey]}发帖（他说：${said}）${body ? `｜她发了：${body}` : ''}`,
        };
    }
    return null;
}

/** 酒馆楼层上的时间（send_date）读成毫秒；读不出来返回 0。 */
export function floorTime(f) {
    const d = f?.send_date;
    if (typeof d === 'number') return d;
    if (!d) return 0;
    const t = Date.parse(String(d).replace(/(\d)(am|pm)\b/i, '$1 $2'));
    return Number.isFinite(t) ? t : 0;
}

/** 帖子上的"M-D"和"HH:MM"读成毫秒（今年的；比现在晚就算去年）。 */
export function postTime(date, time, now = Date.now()) {
    const m = String(date || '').match(/(\d{1,2})-(\d{1,2})/);
    const h = String(time || '').match(/(\d{1,2})[:：](\d{2})/);
    if (!m) return 0;
    const y = new Date(now).getFullYear();
    let t = new Date(y, Number(m[1]) - 1, Number(m[2]), h ? Number(h[1]) : 12, h ? Number(h[2]) : 0).getTime();
    if (t > now + 3600000) t = new Date(y - 1, Number(m[1]) - 1, Number(m[2]), h ? Number(h[1]) : 12, h ? Number(h[2]) : 0).getTime();
    return t;
}

/**
 * 老聊天头一回用索引：从酒馆楼层和手机里存着的帖子把以前的事补出来。
 * @param {object} o
 * @param {object[]} o.floors 酒馆楼层
 * @param {object} o.cs 这个聊天的手机状态（moments / forum / xhs / darkForum）
 * @param {{id:string,name:string,members:string[]}[]} o.groups
 * @param {string} o.userName
 */
export function backfill({ floors = [], cs = {}, groups = [], userName = '', now = Date.now() } = {}) {
    const out = [];
    const u = userName || '他';
    let req = null, reqAt = 0;
    for (let i = 0; i < floors.length; i++) {
        const f = floors[i];
        if (!f || f.is_system) continue;
        if (f.is_user) {
            req = isPhoneRequest(f.mes) ? parsePhoneRequest(f.mes) : null;
            reqAt = floorTime(f);
            continue;
        }
        const original = f.extra?.smartPhoneOriginal;
        if (!req || !original) continue;
        const parsed = parsePhoneFromMessage(original);
        const g = (req.kind === 'group' || req.kind === 'grouppic') ? (groups.find(x => x.name === req.group) || null) : null;
        let post = null;
        if (req.kind === 'post') {
            const all = [...(cs.moments || []), ...(cs.forum || []), ...(cs.xhs || [])];
            post = all.find(p => p.commandedByUser && p.from === req.target) || null;
        }
        const e = turnEntry({ req, parsed, userName: u, group: g, post, ref: `floor:${i}`, at: floorTime(f) || reqAt || 0 });
        if (e) out.push(e);
        req = null;
    }
    // 不在楼层里的：他自己发的帖、他在帖子下面说的话
    const feeds = [
        ['moments', cs.moments || []], ['forum', cs.forum || []], ['xhs', cs.xhs || []], ['dark', cs.darkForum || []],
    ];
    for (const [pf, posts] of feeds) {
        for (const p of posts) {
            if (!p) continue;
            const at = postTime(p.date, p.time, now);
            const author = p.authorName || p.author || p.user || p.from;
            const mine = p.from === 'user' || p.kind === 'user';
            if (mine) {
                out.push({
                    kind: pf === 'dark' ? 'dark' : 'post', who: pf === 'dark' ? [] : ['*'], venue: `post:${pf}:${p.id}`, at, ref: `post:${pf}:${p.id}`,
                    text: pf === 'dark'
                        ? `${u} 用网名在匿名论坛发帖《${clip(p.title, 30)}》${p.woman ? `，拍的是 ${p.woman}` : ''}`
                        : `${u} 在${PF_NAME[pf]}发了${p.title ? `《${clip(p.title, 30)}》` : '一条'}：${clip(p.content || p.body, 80)}`,
                });
            }
            const cmts = pf === 'moments' || pf === 'xhs' ? (p.comments || []) : (p.replies || []);
            const userSaid = cmts.filter(c => c && c.from === 'user').map(c => clip(c.content ?? c.text, 50));
            if (userSaid.length && !mine) {
                const her = pf === 'dark' ? '' : author;
                out.push({
                    kind: pf === 'dark' ? 'dark' : 'comment', who: pf === 'moments' ? ['*'] : (her ? [her] : []), venue: `post:${pf}:${p.id}`, at, ref: `cmt:${pf}:${p.id}`,
                    text: `${u} 在 ${author || '别人'} ${PF_NAME[pf]}的帖子下面评论：${userSaid.slice(-2).join(' / ')}`,
                });
            }
        }
    }
    out.sort((a, b) => (a.at || 0) - (b.at || 0));
    return out;
}
