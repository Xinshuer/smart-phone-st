// 手机和正文接成一个故事（0.19.0）。
//
// 手机里发的每句话，本来就是酒馆同一个聊天里的一楼。原来插件开着时每一回合都只出手机消息，
// 想写正文只能关插件；关了以后正文又看不到手机里聊过什么。现在按回合分：
//   · 从手机界面发出去的（那一楼带着手机指令）是手机回合，只出手机消息；
//   · 在酒馆输入框里打的是正文回合，照预设写正文。
// 这个文件管三件事，都不碰界面，用 node 就能单独跑：
//   1. 认出提示词里哪几条是手机楼层；
//   2. 把它们改成 AI 读得懂的样子 —— 手机回合里这个对话自己的还原成原样，
//      别的对话、正文回合里的都写成一段"手机记录"；
//   3. 正文回合里角色发来的消息：楼层里那一块换成一行读得懂的字。

import { parsePhoneFromMessage, parsePhoneBlock, stripAllPhoneTags } from './protocol.js';
import { cut } from './text-safe.js';
import * as Meet from './meet.js';   // v28-U8 当面相处

/** 用户那一楼是从手机界面发出去的（带手机指令）。 */
export const PHONE_OOC_RE = /实时手机指令|实时群聊生图指令|===\s*user\s*(?:消息|指令|场景)\s*===/;
const BOOKEND_RE = /===\s*user\s*(?:消息|指令|场景)\s*===\s*([\s\S]*?)\s*===\s*完\s*===/;

export const isPhoneRequest = (text) => PHONE_OOC_RE.test(String(text || ''));

/** 她的回复在楼层里只剩一行"📱 …"（老聊天里是单独一个 📱）。前面可能带预设加的"名字："。 */
export function isPhoneStub(text) {
    const t = String(text || '').trim();
    return t.length <= 200 && /^(?:[^\n:：]{1,30}[:：]\s*)?📱/.test(t);
}

function clip(s, n) {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length > n ? `${cut(t, n)}…` : t;
}

/**
 * 从一条手机指令里取出：发给谁、哪一种、用户真说的那句话。
 * 指令发出去之前被压成了一行、去掉了各种括号，所以按"字段名：值 下一个字段名"来取。
 * @returns {{kind:'sms'|'group'|'post'|'grouppic', target?:string, group?:string, platform?:string, text:string}|null}
 */
export function parsePhoneRequest(content) {
    const c = String(content || '');
    if (!PHONE_OOC_RE.test(c)) return null;
    const pick = (re) => ((c.match(re) || [])[1] || '').trim();
    const said = pick(BOOKEND_RE);
    // v28-U8 当面相处（protocol.js 的 buildMeetOOC）：kind 照旧是 sms / group（对话照旧认得上），另带 meet
    if (/当面相处/.test(c)) {
        const meetState = pick(/当面状态：\s*(arrive|leave|with)/) || 'with';
        const text = said || pick(/用户当面说的话、做的动作：\s*([\s\S]+?)\s+\*\*强制规则/);
        if (/群名：/.test(c)) return { kind: 'group', group: pick(/群名：\s*(.+?)\s+时间：/), text, meet: true, meetState };
        return { kind: 'sms', target: pick(/目标角色：\s*(.+?)\s+时间：/), text, meet: true, meetState };
    }
    if (/实时群聊生图指令/.test(c)) {
        return { kind: 'grouppic', group: pick(/手机群聊\s*(.+?)\s*里点击的实时生图命令/), text: said || pick(/任务：\s*(.+?)\s*(?:场景描述|场景|要求)[:：]/) };
    }
    if (/命令角色发帖/.test(c)) {
        return { kind: 'post', target: pick(/目标角色：\s*(.+?)\s+目标平台：/), platform: pick(/目标平台：\s*(\S+)/), text: said || pick(/用户指令：\s*([\s\S]+?)\s*\*\*强制规则/) };
    }
    if (/手机群聊/.test(c)) {
        return { kind: 'group', group: pick(/群名：\s*(.+?)\s+时间：/), text: said || pick(/用户发送的短信内容：\s*([\s\S]+?)\s+\*\*强制规则/) };
    }
    return { kind: 'sms', target: pick(/目标角色：\s*(.+?)\s+时间：/), text: said || pick(/用户发送的短信内容：\s*([\s\S]+?)\s+\*\*强制规则/) };
}

/** 用户从手机发出去的那一楼，在酒馆聊天页里显示的一行（后面跟着看不见的手机指令）。 */
export function requestFloorLabel({ kind, target = '', group = '', platform = '', text = '', meet = '' }) {
    const t = clip(String(text).replace(/[<>]/g, ' '), 60);
    // v28-U8 当面中途、他要走（meet = 'with' | 'leave'）；他刚说"我来了"那一句还是在手机上说的，照短信写
    if (meet === 'with' || meet === 'leave') return kind === 'group' ? `📱 当面（群「${group}」的人）：${t}` : `📱 当面对${target}：${t}`;
    if (kind === 'group') return `📱 在群「${group}」里说：${t}`;
    if (kind === 'post') return `📱 让${target}在${platform}发帖${t ? `：${t}` : ''}`;
    if (kind === 'grouppic') return `📱 在群「${group}」里要照片${t ? `：${t}` : ''}`;
    return `📱 给${target}发短信：${t}`;
}

/** 她回的那一楼，在酒馆聊天页里显示的一行。 */
export function replyFloorSummary(parsed) {
    if (!parsed) return '📱';
    if (parsed.meet?.length) return Meet.floorSummary(parsed.meet);   // v28-U8
    const names = (arr) => [...new Set((arr || []).map(m => m.from).filter(Boolean))].join('、');
    const parts = [];
    const sms = [...(parsed.sms || []), ...(parsed.voice || []), ...(parsed.hongbao || [])].filter(m => !m.me);
    if (sms.length) parts.push(`${names(sms)}回了 ${sms.length} 条`);
    if (parsed.group?.length) parts.push(`群「${parsed.group[0].group || '群聊'}」里来了 ${parsed.group.length} 条`);
    if (parsed.moments?.length) parts.push(`${names(parsed.moments)}发了朋友圈`);
    if (parsed.forum?.length) parts.push(`${names(parsed.forum)}在论坛发了帖`);
    if (parsed.xhs?.length) parts.push(`${names(parsed.xhs)}在小红书发了笔记`);
    return parts.length ? `📱 ${parts.join('，')}` : '📱';
}

/** 用户发出去的那句，写成一行记录。 */
export function requestRecordLines(req, userName) {
    if (!req) return [];
    const u = userName || '他';
    const t = clip(req.text, 300);
    // v28-U8 当面的时候他说的、做的
    if (req.meet && req.meetState !== 'arrive') return t ? [req.kind === 'group' ? `〔当面〕${u} 对群「${req.group}」的人说、做：${t}` : `〔当面〕${u} 对 ${req.target} 说、做：${t}`] : [];
    if (req.kind === 'sms') return t ? [`${u} 发给 ${req.target}：${t}`] : [];
    if (req.kind === 'group') return t ? [`${u} 在群「${req.group}」里说：${t}`] : [];
    if (req.kind === 'post') return [`${u} 让 ${req.target} 在${req.platform || '朋友圈'}发一条帖子${t ? `：${t}` : ''}`];
    if (req.kind === 'grouppic') return [`${u} 在群「${req.group}」里要照片${t ? `：${t}` : ''}`];
    return [];
}

/** 她回的那些（短信、群消息、帖子），每条写成一行记录。 */
export function replyRecordLines(parsed, userName) {
    if (!parsed) return [];
    const u = userName || '他';
    const pic = (m) => (m.pic ? '〔附一张照片〕' : '');
    const at = (m) => (m.time ? ` ${m.time}` : '');
    const lines = [];
    for (const mt of parsed.meet || []) lines.push(...Meet.recordLines(mt, u));   // v28-U8 当面的一回合
    for (const m of parsed.sms || []) {
        lines.push(m.me
            ? `${u} 发给 ${m.from}${at(m)}：${clip(m.content, 300)}`
            : `${m.from} 发给 ${u}${at(m)}：${clip(m.content, 300)}${pic(m)}`);
    }
    for (const m of parsed.voice || []) lines.push(`${m.from} 发给 ${u}${at(m)}：〔语音〕${clip(m.content, 200)}`);
    for (const m of parsed.hongbao || []) lines.push(`${m.from} 给 ${u} 发了红包${m.amount ? ` ${m.amount}` : ''}${m.content && m.content !== '红包' ? `：${clip(m.content, 60)}` : ''}`);
    for (const m of parsed.group || []) lines.push(`群「${m.group || '群聊'}」${m.from}${at(m)}：${clip(m.content, 200)}${pic(m)}`);
    for (const m of parsed.moments || []) lines.push(`${m.from} 发了朋友圈${at(m)}：${clip(m.content, 200)}${pic(m)}`);
    for (const m of parsed.forum || []) lines.push(`${m.from} 在论坛发帖《${clip(m.title, 40)}》：${clip(m.content, 120)}${pic(m)}`);
    for (const m of parsed.xhs || []) lines.push(`${m.from} 在小红书发笔记《${clip(m.title, 40)}》：${clip(m.body, 120)}${pic(m)}`);
    return lines;
}

const RECORD_HEAD = (u) => `〔手机记录：${u || '他'}的手机上收发的消息，只有收发的两方知道，别人不知道〕`;
const RECORD_OLD = '〔手机记录：更早的手机聊天，从略〕';

/**
 * 改写提示词里的手机楼层。直接改 promptChat（改内容、把连着的几条并成一条）。
 *
 * 怎么把提示词里的消息对回酒馆的楼层：
 *   · 用户那句自己带着全部信息（发给谁、说了什么），不用对；
 *   · 她的回复在提示词里只是一行"📱 …"，原文在楼层的 extra 里。聊天太长时前面的楼层进不了提示词，
 *     所以从后往前对：提示词里最后一条"📱 …"对最后一个这样的楼层，依次往前。
 *
 * @param {Array<{role:string, content:any}>} promptChat
 * @param {Array<object>} floors 酒馆的楼层（getContext().chat）
 * @param {object} o
 * @param {'phone'|'story'} o.mode
 * @param {string} [o.currentTid] 手机回合：现在开着的对话（联系人名，或群的 id）
 * @param {string} [o.currentGroupName] 手机回合、开着的是群：群名
 * @param {number} [o.skipIdx] 手机回合：这一回合用户那条在 promptChat 里的下标，不动它
 * @param {string} [o.userName]
 * @param {number} [o.budget] 记录最多带多少字，超出的更早的记录只留一行
 * @returns {{restored:number, said:number, records:number, dropped:number}}
 */
export function rewritePhoneHistory(promptChat, floors, { mode, currentTid = '', currentGroupName = '', skipIdx = -1, userName = '', budget = 4000 } = {}) {
    const stats = { restored: 0, said: 0, records: 0, dropped: 0 };
    if (!Array.isArray(promptChat)) return stats;

    // 她的回复：从后往前对楼层
    const stubFloors = (floors || []).filter(f => f && !f.is_user && !f.is_system && isPhoneStub(f.mes));
    const stubIdx = [];
    for (let i = 0; i < promptChat.length; i++) {
        const m = promptChat[i];
        if (m?.role === 'assistant' && typeof m.content === 'string' && isPhoneStub(m.content)) stubIdx.push(i);
    }
    const floorOf = new Map();
    for (let k = 1; k <= stubIdx.length && k <= stubFloors.length; k++) {
        floorOf.set(stubIdx[stubIdx.length - k], stubFloors[stubFloors.length - k]);
    }

    // 每条手机消息怎么处理：keep = 换成这段文字、角色不变；lines = 写进手机记录
    const plan = new Map();
    for (let i = 0; i < promptChat.length; i++) {
        const m = promptChat[i];
        if (!m || typeof m.content !== 'string' || i === skipIdx) continue;
        if (m.role === 'user' && isPhoneRequest(m.content)) {
            const req = parsePhoneRequest(m.content);
            const mine = mode === 'phone' && (
                (req.kind === 'sms' && req.target && req.target === currentTid)
                || ((req.kind === 'group' || req.kind === 'grouppic') && req.group && req.group === currentGroupName));
            if (mine) plan.set(i, { keep: `${req.kind === 'grouppic' ? '[群聊生图] ' : ''}${clip(req.text, 500) || '[手机指令]'}` });
            else plan.set(i, { lines: requestRecordLines(req, userName) });
        } else if (floorOf.has(i)) {
            const f = floorOf.get(i);
            const original = f.extra?.smartPhoneOriginal;
            if (!original) continue;                      // 没存原文的（出错那几楼）：不动
            const parsed = parsePhoneFromMessage(original);
            const feedOnly = parsed && !(parsed.sms?.length || parsed.voice?.length || parsed.hongbao?.length || parsed.group?.length || parsed.meet?.length);
            const mine = mode === 'phone' && (f.extra?.smartPhoneThread || '__global__') === (currentTid || '__global__') && !feedOnly;
            if (mine) plan.set(i, { keep: original });
            else plan.set(i, { lines: replyRecordLines(parsed, userName) });
        }
    }

    // 连着的几条记录并成一段
    const runs = [];
    let run = null;
    for (let i = 0; i < promptChat.length; i++) {
        const p = plan.get(i);
        if (p?.keep !== undefined) {
            promptChat[i].content = p.keep;
            if (promptChat[i].role === 'assistant') stats.restored++; else stats.said++;
            run = null;
        } else if (p?.lines) {
            if (!run) { run = { idx: [], lines: [] }; runs.push(run); }
            run.idx.push(i);
            run.lines.push(...p.lines);
        } else {
            run = null;
        }
    }
    // 从最近的往前数字数，超出的更早的只留一行
    let used = 0;
    const remove = new Set();
    let oldMarked = false;
    for (let r = runs.length - 1; r >= 0; r--) {
        const { idx, lines } = runs[r];
        const body = lines.join('\n');
        const [first, ...rest] = idx;
        rest.forEach(i => remove.add(i));
        if (!body) { remove.add(first); continue; }
        if (used + body.length <= budget) {
            used += body.length;
            promptChat[first] = { role: 'system', content: `${RECORD_HEAD(userName)}\n${body}` };
            stats.records += lines.length;
        } else {
            used = budget;                                  // 再往前的都从略
            stats.dropped += lines.length;
            if (oldMarked) remove.add(first);
            else { promptChat[first] = { role: 'system', content: RECORD_OLD }; oldMarked = true; }
        }
    }
    if (remove.size) {
        for (let i = promptChat.length - 1; i >= 0; i--) if (remove.has(i)) promptChat.splice(i, 1);
    }
    return stats;
}

/** 这一回合用户那条在提示词里的下标：内容里带着酒馆最后一楼用户消息原文的那条；找不到取最后一条 user。 */
export function findUserTurnIdx(promptChat, userFloorText) {
    const key = String(userFloorText || '').trim().slice(0, 200);
    let lastUser = -1;
    for (let i = promptChat.length - 1; i >= 0; i--) {
        const m = promptChat[i];
        if (m?.role !== 'user' || typeof m.content !== 'string') continue;
        if (lastUser < 0) lastUser = i;
        if (key && m.content.includes(key)) return i;
    }
    return lastUser;
}

/** 最近几条熟人发的帖子，给正文和手机回合当背景。 */
export function feedDigest(cs, contactNames, userName, max = 5) {
    const known = new Set(contactNames || []);
    const pick = (arr, fmt) => (arr || []).filter(p => p && known.has(p.from)).slice(-2).map(fmt);
    const lines = [
        ...pick(cs?.moments, p => `${p.from} 的朋友圈${p.time ? ` ${p.time}` : ''}：${clip(p.content, 80)}${p.pic || p.images?.length ? '〔配了照片〕' : ''}`),
        ...pick(cs?.xhs, p => `${p.from} 的小红书笔记《${clip(p.title, 30)}》：${clip(p.body, 60)}`),
        ...pick(cs?.forum, p => `${p.from} 在论坛「${p.board || ''}」发帖《${clip(p.title, 30)}》：${clip(p.content, 60)}`),
    ];
    return lines.slice(-max);
}

/**
 * 正文回合放进提示词的一小段：手机记录怎么看、有人发消息时怎么附手机块。
 * @param {object} o
 * @param {string} o.userName
 * @param {string[]} o.contactNames 这张卡的联系人（多于 40 个不列）
 * @param {string[]} [o.digest] feedDigest 的结果
 * @param {boolean} [o.hasRecords] 这回合的提示词里有没有手机记录
 */
export function buildStoryNote({ userName = '', contactNames = [], digest = [], hasRecords = false, happened = '' } = {}) {
    const u = userName || '他';
    const names = contactNames.length && contactNames.length <= 40 ? `\n- FROM、TO 写全名，照这份名单：${contactNames.join('、')}。名单里没有的人写正文里用的名字。` : '\n- FROM、TO 写全名。';
    const feeds = digest.length ? `\n${u}手机上最近能刷到的帖子（发帖的人和看过的人知道）：\n${digest.map(l => `- ${l}`).join('\n')}` : '';
    return `<手机>
这个故事里的人都用手机，${u}的手机是真东西：上面收发过的消息算进剧情。${hasRecords ? `前面标着〔手机记录〕的几段就是，它们发生在记录所在的那个位置。短信只有收发的两个人知道，群消息只有群里的人知道；没看过的人不知道内容，不会提起。` : ''}
这一回合照常写正文，格式照旧。只有下面两种情况，才在正文里写到那条消息的地方另起一行写一个手机块（没有这两种情况就不写，一个字都不写）：
1. 正文里有人在这一刻给${u}的手机发来了消息；
2. ${u}在正文里用手机把消息发了出去。
<PHONE>
<SMS FROM="发消息的人" TIME="HH:MM">消息的原话</SMS>
<SMS FROM="${u}" TO="收消息的人" TIME="HH:MM">${u}发出去的原话</SMS>
</PHONE>
- 一条消息一个 SMS，里面只写发出去的那句原话，不写动作、旁白、引号。面对面说的话、打电话说的话不写进去。${names}
- 她随消息发来一张照片时，在那条 SMS 里原话后面加 <pic prompt="英文 booru tag 十个左右：镜头、她的姿势、表情、身上穿的、所在的地方"/>，不写她的发色、眼睛、身材。
- 这一回合里发出去的、收到的回复，每一条都写进手机块；消息的原话只写在手机块里，正文里不用再抄一遍。
- 前面楼层里〔📱 …〕那样的行，是以前的手机块收进手机以后留在正文里的记号，你不要自己写这种行。
- TIME 写正文里此刻的时间。${feeds}${happened ? `\n${happened}` : ''}
</手机>`;
}

/**
 * 正文回合：把回复里解析出来的短信整理一下。
 *   · FROM 是用户自己、带 TO 的：算他发出去的，归到收的人那个对话里；
 *   · 名字对到联系人的全名上（只差称呼、只写了一半的）。
 * 直接改 parsed.sms。
 */
export function normalizeStorySms(parsed, { userName = '', contactNames = [] } = {}) {
    if (!parsed?.sms?.length) return;
    const meNames = new Set([userName, '我', 'user', 'User', '用户', '{{user}}'].filter(Boolean));
    const full = (name) => {
        const n = String(name || '').trim();
        if (!n || contactNames.includes(n)) return n;
        const hits = contactNames.filter(c => c.includes(n) || n.includes(c));
        return hits.length === 1 ? hits[0] : n;
    };
    const out = [];
    for (const m of parsed.sms) {
        if (meNames.has(m.from)) {
            const to = full(m.to);
            if (!to || meNames.has(to)) continue;          // 不知道发给谁：不进手机
            out.push({ ...m, from: to, me: true, pic: null, subject: '' });
        } else {
            const from = full(m.from);
            if (!from) continue;
            out.push({ ...m, from });
        }
    }
    parsed.sms = out;
}

/** 正文楼层里替换手机块的那几行字（读的人和 AI 都看得懂）。 */
export function storyInlineText(parsed, userName) {
    const u = userName || '他';
    const lines = [];
    const pic = (m) => (m.pic ? '〔附一张照片〕' : '');
    for (const m of parsed.sms || []) {
        lines.push(m.me ? `〔📱 ${u}发给${m.from}：${clip(m.content, 300)}〕` : `〔📱 ${m.from}发来短信：${clip(m.content, 300)}${pic(m)}〕`);
    }
    for (const m of parsed.voice || []) lines.push(`〔📱 ${m.from}发来语音：${clip(m.content, 200)}〕`);
    for (const m of parsed.hongbao || []) lines.push(`〔📱 ${m.from}发来红包${m.amount ? ` ${m.amount}` : ''}〕`);
    for (const m of parsed.group || []) lines.push(`〔📱 群「${m.group || '群聊'}」${m.from}：${clip(m.content, 200)}${pic(m)}〕`);
    for (const m of parsed.moments || []) lines.push(`〔📱 ${m.from}发了朋友圈：${clip(m.content, 200)}${pic(m)}〕`);
    for (const m of parsed.forum || []) lines.push(`〔📱 ${m.from}在论坛发帖《${clip(m.title, 40)}》〕`);
    for (const m of parsed.xhs || []) lines.push(`〔📱 ${m.from}在小红书发了笔记《${clip(m.title, 40)}》〕`);
    return lines.join('\n\n');      // 每条单独一段：聊天页上各占一行，点一下能打开手机里那个对话
}

/**
 * 聊天页上的一行手机字，点了该去手机的哪里。
 * 认三种：正文里的〔📱 …〕行、她回的那一楼（"📱 顾清澜回了 2 条"）、用户发的那一楼（"📱 给顾清澜发短信：…"）。
 * @returns {{contact?:string, group?:string, app?:string}|null} null = 不是手机行
 */
export function phoneLineTarget(text) {
    const t = String(text || '').trim();
    let m;
    if (t.startsWith('〔📱')) {
        if ((m = t.match(/^〔📱\s*群「(.+?)」/))) return { group: m[1] };
        if (/发了朋友圈/.test(t)) return { app: 'moments' };
        if (/在论坛发帖/.test(t)) return { app: 'forum' };
        if (/在小红书发了笔记/.test(t)) return { app: 'xhs' };
        if ((m = t.match(/^〔📱\s*[^：]+?发给(.+?)：/))) return { contact: m[1] };
        if ((m = t.match(/^〔📱\s*(.+?)发来(?:短信|语音|红包)/))) return { contact: m[1] };
        return {};
    }
    if (!t.startsWith('📱')) return null;
    if ((m = t.match(/^📱\s*给(.+?)发短信：/))) return { contact: m[1] };
    if ((m = t.match(/^📱\s*当面对(.+?)：/))) return { contact: m[1] };          // v28-U8
    if ((m = t.match(/^📱\s*当面（群「(.+?)」的人）/))) return { group: m[1] };
    if ((m = t.match(/^📱\s*当面(?:（[^）]*）)?：([^、\s]+?)(?:说了|没说话)/))) return { contact: m[1] };
    if ((m = t.match(/^📱\s*在群「(.+?)」里/))) return { group: m[1] };
    if ((m = t.match(/^📱\s*让.+?在(朋友圈|论坛|小红书)发帖/))) return { app: { 朋友圈: 'moments', 论坛: 'forum', 小红书: 'xhs' }[m[1]] };
    if ((m = t.match(/^📱\s*群「(.+?)」里来了/))) return { group: m[1] };
    if (/发了朋友圈/.test(t)) return { app: 'moments' };
    if (/在论坛发了帖/.test(t)) return { app: 'forum' };
    if (/在小红书发了笔记/.test(t)) return { app: 'xhs' };
    if ((m = t.match(/^📱\s*(.+?)回了 \d+ 条/))) return { contact: m[1].split('、')[0] };
    return {};
}

const UNIT_RE = /<PHONE>[\s\S]*?<\/PHONE>|<(SMS|GMSG|GVOICE|VOICE|MOMENTS|FORUM_POST|XHS_POST)\b[\s\S]*?<\/\1>|<HONGBAO\b[^>]*\/?>/gi;
const STORY_KINDS = ['sms', 'voice', 'hongbao', 'group', 'moments', 'forum', 'xhs'];

/**
 * 正文回合的回复：把里面的手机内容取出来，楼层里每一块原地换成读得懂的字。
 * 一次回复里可能不止一个手机块（他发出去一条写一块、她回过来又写一块），也可能忘了包 PHONE、只写了散着的标签；
 * 回复被截断、最后一块没写完的，写完整的几条照收。
 * @returns {{parsed: object|null, text: string}} parsed 为 null = 没有手机内容，text 就是原文
 */
export function takeStoryPhone(body, { userName = '', contactNames = [] } = {}) {
    let s = String(body || '');
    if (!/<PHONE>|<(?:SMS|GMSG|GVOICE|VOICE|MOMENTS|FORUM_POST|XHS_POST|HONGBAO)\b/i.test(s)) return { parsed: null, text: s };
    if ((s.match(/<PHONE>/gi) || []).length > (s.match(/<\/PHONE>/gi) || []).length) s += '</PHONE>';
    const all = Object.fromEntries(STORY_KINDS.map(k => [k, []]));
    const replaced = s.replace(UNIT_RE, (unit) => {
        const p = parsePhoneBlock(unit);
        normalizeStorySms(p, { userName, contactNames });
        for (const k of STORY_KINDS) all[k].push(...(p[k] || []));
        return storyInlineText(p, userName);
    });
    const text = stripAllPhoneTags(replaced).replace(/<\/?PHONE>/gi, '').replace(/\n{3,}/g, '\n\n').trim();
    const has = STORY_KINDS.some(k => all[k].length);
    return { parsed: has ? all : null, text: has ? text : String(body || '') };
}

/** 取回复里的手机内容时先去掉思考的部分（模型在思考里打草稿写的标签不算）。不改原文。 */
export function withoutThinking(mes) {
    return String(mes || '')
        .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
        .replace(/```(?:thinking|reasoning|thought)[\s\S]*?```/gi, '');
}
