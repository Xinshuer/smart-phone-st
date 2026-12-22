// lib/backstage.js —— v27-W 后台写手
//
// 后台的事（有人主动找他、她们之间传话、帖子发出去以后的动静）由这里写。他正在等回话的地方（手机回合、刷帖）不走这里。
// 两条路：
//   agent   ：TauriTavern 上（window.__TAURITAVERN__.api.agent.sessions 在、设置里"后台用 Agent"开着）用一个 Session：
//             材料随话给它，它调"交回"工具把结果交回来；lookups 开着时再给它几个查东西的工具，让它自己查代码猜不到的材料。
//   oneshot ：别的酒馆上、设置关着、或者 Agent 那条路失败 / 超时，退回 callPhoneApi 一次调用。
//
// ── 用法（第二波 C、D、E 照这个调）──────────────────────────────────────────
//   import * as Backstage from './backstage.js';
//   const r = await Backstage.write({
//       chatId,                                   // 这个聊天的 id（查东西的工具从这个聊天的手机状态里查）
//       task: '沈清禾主动给他发消息。由头：……。写两到三条，照她平时发消息的样子。',   // 这件事怎么写
//       material: { 她的档案: '……', 她跟他上次的聊天: '……' },   // 插件给的材料：字符串，或 { 标题: 正文 }
//       format: 'messages',                       // 'messages' → data = [{ from: 角色名, text: 一条消息的字 }]
//                                                 // 'json'     → data = 对象（要什么形状写在 task 里；要数组就包一层，如 { items: [...] }）
//                                                 // 'text'     → data = 字符串
//       lookups: true,                            // 可选。Agent 路上给它查东西的工具：某人的档案、他跟某人（或某个群）最近的聊天、
//                                                 //   事件记录（lib/journal.js）、某一帖。一次调用的路上没有工具：给了 who 就把这几个人的档案和最近聊天直接附进材料。
//       who: ['沈清禾'],                          // 可选。这件事主要是谁（查东西时先查谁；一次调用的路上附谁的材料；messages 缺 from 时默认第一个）
//       timeoutMs: 90000,                         // 可选。Agent 路多久没交回就放弃、改走一次调用
//   });
//   // r = { ok, data, via: 'agent' | 'oneshot' | 'none', ms, requests?, error? }
//   // 不抛错。两条路都没写出来时 ok=false、data=null，调用的地方照常往下走（这回就不发）。
//
// 规矩：
//   - 开头那段"成人向互动小说……照直写"的说明从 live-style.js 的 adultNote 取，三条路一样；最前面是 live-style.js 的 PLAIN_JAILBREAK（狐神抚的普通破限）。
//     一次调用那条路的破限由 callPhoneApi 加，Agent 那条路在 agentInstructions 里加。
//   - task 里自己写清楚写法（可以直接拼 live-style.js 里现成的 STYLE_* / styleSms）；这里只加"后台写手"的身份和交回的办法。
//   - 可以并发调。一次调用那条路各走各的；Agent 那条路同一时刻只跑一件、在 write 里面排队
//     （TauriTavern 的 Session 配置是全局共用的一份；见下面 withProfile）。
//   - Session 每件事新建一个、写完删掉（理由见汇报和 SESSION_MODE 那一行）。
//
// 设置：State.load().api.backstageAgent（没有这一项按开着算）。
// 调试：window.__smartPhone_backstageLog 存最近 30 件的 { at, via, ms, requests, ok, format, err }。
// 启动时清残余 Session：cleanupStaleSessions()（index.js 调；结果放在 window.__smartPhone_backstageCleanup）。

import { adultNote, PLAIN_JAILBREAK } from './live-style.js';

export const EXT_ID = 'smart-phone';
export const PROFILE_ID = 'smart-phone-backstage';
export const PRESET_NAME = 'smart-phone-backstage';
export const CONNECTION_ID = 'smart-phone-backstage';
const TOOL = {
    messages: 'phone_deliver_messages',
    json: 'phone_deliver_result',
    text: 'phone_deliver_text',
    profile: 'phone_read_profile',
    chat: 'phone_read_chat',
    events: 'phone_read_events',
    post: 'phone_read_post',
};
const LOOKUP_TOOLS = [TOOL.profile, TOOL.chat, TOOL.events, TOOL.post];
// 'fresh'：每件事新建一个 Session，写完删掉；'chat'：每个聊天复用一个。实测后定 fresh（见汇报）。
export let SESSION_MODE = 'fresh';
export function _setSessionMode(m) { SESSION_MODE = m === 'chat' ? 'chat' : 'fresh'; }

// ── 写给模型的字（纯函数，node 能跑）──────────────────────────────────────────

const ROLE = `你是这部手机的后台写手：他不在跟前的时候，手机里的人自己做的事——主动给他发消息、彼此之间传话、帖子发出去以后的动静——由你写出来。每次交给你一件事：要写什么、写法、材料、交回的格式。
- 照材料写。材料里的人是什么脾气、怎么说话、彼此什么关系，照材料来；材料里没有的大事不编。
- 只写这件事要的东西，不写小说正文，不写旁白，不写动作和心理，不替他说话。`;

const FORMAT_ONESHOT = {
    messages: '只返回 JSON：{"messages":[{"from":"发消息的人的名字","text":"一条消息的字"}]}。按先后排，一条一个意思。前后不加任何说明。',
    json: '只返回任务要求的那个 JSON 对象，前后不加任何说明。',
    text: '只返回写好的文字本身，前后不加任何说明。',
};

/** Agent 那条路的工作说明（Session 配置里的 agentSystemPrompt）。lookups = 有没有查东西的工具。 */
export function agentInstructions({ format = 'messages', lookups = false } = {}) {
    const tool = TOOL[format] || TOOL.text;
    const look = lookups
        ? `\n- 材料不够时（她是谁、他们最近聊了什么、出过什么事、那一帖写的什么），先用 ${TOOL.profile}、${TOOL.chat}、${TOOL.events}、${TOOL.post} 查，查到的照着写；查不到就照手上的材料写。`
        : '';
    return `${PLAIN_JAILBREAK}

${adultNote()}

${ROLE}${look}
- 写好以后调用 ${tool} 交回。写的内容只放在这个工具的参数里，不要直接回复出来。交回以后只回"好了"两个字。`;
}

/** 一次调用那条路的系统提示词。 */
export function oneshotSystem({ format = 'messages' } = {}) {
    return `${adultNote()}

${ROLE}
- ${FORMAT_ONESHOT[format] || FORMAT_ONESHOT.text}`;
}

/** 材料：字符串原样；对象写成"【标题】正文"几段。 */
export function materialText(material) {
    if (!material) return '';
    if (typeof material === 'string') return material.trim();
    if (Array.isArray(material)) return material.map(x => String(x || '').trim()).filter(Boolean).join('\n\n');
    return Object.entries(material)
        .filter(([, v]) => v != null && String(v).trim())
        .map(([k, v]) => `【${k}】\n${String(v).trim()}`)
        .join('\n\n');
}

/** 发给它的那句话（两条路的 user 消息一样）。 */
export function userText({ task = '', material = '', extra = '' } = {}) {
    const m = [materialText(material), extra].filter(Boolean).join('\n\n');
    return `【这件事】\n${String(task || '').trim()}${m ? `\n\n${m}` : ''}`;
}

/** 把交回来的东西理成约定的样子。messages: [{from,text}]；json: 对象；text: 字符串。不合格返回 null。 */
export function normalize(format, raw, { who = [] } = {}) {
    if (raw == null) return null;
    if (format === 'text') {
        const t = typeof raw === 'string' ? raw : (raw.text ?? raw.content ?? '');
        return String(t || '').trim() || null;
    }
    let v = raw;
    if (typeof v === 'string') v = parseLoose(v);
    if (format === 'json') return v && typeof v === 'object' ? (v.result && typeof v.result === 'object' && Object.keys(v).length === 1 ? v.result : v) : null;
    // messages
    let arr = Array.isArray(v) ? v : (Array.isArray(v?.messages) ? v.messages : null);
    if (!arr) return null;
    const def = who[0] || '';
    arr = arr.map((m) => {
        if (typeof m === 'string') return { from: def, text: m.trim() };
        const text = String(m?.text ?? m?.content ?? m?.message ?? '').trim();
        return { from: String(m?.from ?? m?.name ?? m?.sender ?? def).trim(), text };
    }).filter(m => m.text);
    return arr.length ? arr : null;
}

/** 宽松解析：去掉代码块围栏，取第一个 { … } 或 [ … ]。 */
export function parseLoose(s) {
    const t = String(s || '').replace(/```(?:json)?/gi, '').trim();
    try { return JSON.parse(t); } catch { /* 往下找 */ }
    const i = t.search(/[[{]/);
    if (i < 0) return null;
    const open = t[i], close = open === '{' ? '}' : ']';
    const j = t.lastIndexOf(close);
    if (j <= i) return null;
    try { return JSON.parse(t.slice(i, j + 1)); } catch { return null; }
}

// ── 查东西（Agent 的工具和一次调用的附带材料共用；只读手机状态）────────────────

function clip(s, n) {
    const t = String(s || '').trim();
    return t.length > n ? `${t.slice(0, n)}…` : t;
}

/** 某人的档案正文。deps: { State, WB } */
export function readProfile(name, { State, WB, userName = '' } = {}) {
    const c = State?.findContact?.(name);
    let text = String(c?.rawContent || WB?.personText?.(name) || '');
    // 卡里的档案带着 {{user}} {{char}}，换成真名
    if (userName) text = text.replace(/\{\{user\}\}/gi, userName);
    text = text.replace(/\{\{char\}\}/gi, name);
    if (!text && c?.netData) {
        const d = c.netData;
        text = [d.nick && `网名：${d.nick}`, d.gender && `性别：${d.gender}`, d.age && `年龄：${d.age}`, d.job && `职业：${d.job}`, d.look && `样子：${d.look}`].filter(Boolean).join('\n');
    }
    if (!text) return { found: false, name };
    return { found: true, name, note: c?.note || '', profile: clip(text, 3500) };
}

/** 他跟某人（私聊）或某个群最近的聊天，原话。 */
export function readChat(cs, name, { limit = 20, userName = '他', groups = [] } = {}) {
    limit = Math.max(1, Math.min(60, Number(limit) || 20));
    const line = (m, speaker) => {
        const body = m.content ?? m.text ?? '';
        const t = typeof body === 'string' ? body : JSON.stringify(body);
        const pic = m.type === 'image' || m.image || m.pic ? '〔照片〕' : '';
        return `${m.time ? `[${m.time}] ` : ''}${speaker}：${clip(t, 300) || pic || '〔非文字消息〕'}`;
    };
    const th = cs?.threads?.[name];
    if (Array.isArray(th) && th.length) {
        return { found: true, kind: 'private', name, lines: th.slice(-limit).map(m => line(m, m.me ? userName : (m.from || name))) };
    }
    const g = (groups || []).find(x => x && (x.name === name || x.id === name) && !x.deletedAt);
    const gt = g && cs?.groupThreads?.[g.id];
    if (Array.isArray(gt) && gt.length) {
        return { found: true, kind: 'group', name: g.name, lines: gt.slice(-limit).map(m => line(m, m.me ? userName : (m.from || '？'))) };
    }
    return { found: false, name, known: Object.keys(cs?.threads || {}).slice(0, 40) };
}

/** 事件记录：给了名字就取这个人知道的，不给就取最近几条。Core = journal-core.js */
export function readEvents(cs, { name = '', limit = 15, userName = '', Core = null, now = Date.now() } = {}) {
    const arr = Array.isArray(cs?.journal) ? cs.journal : [];
    if (!arr.length) return { found: false, text: '' };
    if (name && Core?.recallBlock) {
        const text = Core.recallBlock(arr, { mode: 'one', speakers: [{ name }], userName, budget: 1800, maxLines: Math.min(30, Number(limit) || 15), now });
        if (text) return { found: true, name, text };
    }
    const rel = (at) => (Core?.relTime ? Core.relTime(at, now) : '');
    const lines = arr.slice(-Math.min(30, Number(limit) || 15)).map(e => `${rel(e.at) ? `${rel(e.at)}：` : ''}${e.text}`);
    return { found: true, name: '', text: lines.join('\n') };
}

/** 某一帖（暗格、论坛、小红书、朋友圈）：标题、谁发的、正文、最近的回帖。 */
export function readPost(cs, id) {
    const lists = [['dark', cs?.darkForum], ['forum', cs?.forum], ['xhs', cs?.xhs], ['moments', cs?.moments]];
    for (const [pf, list] of lists) {
        const p = (Array.isArray(list) ? list : []).find(x => x && String(x.id) === String(id));
        if (!p) continue;
        const replies = p.comments || p.replies || [];
        return {
            found: true, platform: pf, id: p.id,
            title: p.title || '', author: p.author || p.authorName || p.from || '',
            content: clip(p.content || p.body || p.text || '', 2500),
            replies: (Array.isArray(replies) ? replies : []).slice(-15).map(r => `${r.author || r.user || r.authorName || r.from || '？'}：${clip(r.content || r.text || '', 200)}`),
        };
    }
    return { found: false, id };
}

// ── 浏览器里的部分 ─────────────────────────────────────────────────────────

let deps = null;
async function loadDeps() {
    if (deps) return deps;
    const [State, WB, Core, phone, ext] = await Promise.all([
        import('./state.js'), import('./worldbook.js'), import('./journal-core.js'), import('./phone-api.js'), import('../../../../extensions.js'),
    ]);
    deps = { State, WB, Core, callPhoneApi: phone.callPhoneApi, getContext: ext.getContext };
    return deps;
}

function ttApi() {
    const api = (typeof window !== 'undefined') ? window.__TAURITAVERN__?.api : null;
    return api?.agent?.sessions && api?.agent?.tools && api?.llmConnections ? api : null;
}

/** Agent 这条路现在能不能走。 */
export async function agentAvailable() {
    if (!ttApi()) return false;
    try {
        const { State } = await loadDeps();
        return State.load().api?.backstageAgent !== false;
    } catch { return false; }
}

function logRun(e) {
    try {
        const L = (window.__smartPhone_backstageLog ||= []);
        L.push({ at: Date.now(), ...e });
        if (L.length > 30) L.splice(0, L.length - 30);
    } catch { /* 不要紧 */ }
}

// 同一时间只跑一件
let chain = Promise.resolve();
function serial(fn) {
    const p = chain.then(fn, fn);
    chain = p.catch(() => {});
    return p;
}

/**
 * 写一件后台的事。见文件开头的用法。可以同时调好几个：一次调用那条路各走各的；
 * Agent 那条路同一时刻只跑一件（Session 配置全局共用一份），在这里面排队。
 */
export async function write({ chatId = '', task = '', material = '', format = 'messages', lookups = false, who = [], timeoutMs = 90000 } = {}) {
    if (!['messages', 'json', 'text'].includes(format)) format = 'text';
    who = (Array.isArray(who) ? who : [who]).filter(Boolean);
    const t0 = Date.now();
    let agentErr = '';
    if (await agentAvailable()) {
        try {
            const r = await serial(() => runAgent({ chatId, task, material, format, lookups, who, timeoutMs }));
            if (r.data != null) {
                const out = { ok: true, data: r.data, via: 'agent', ms: Date.now() - t0, requests: r.requests };
                logRun({ via: 'agent', ms: out.ms, requests: r.requests, ok: true, format });
                return out;
            }
            agentErr = r.error || '没有交回';
        } catch (e) {
            agentErr = String(e?.message || e);
        }
        console.warn('[smart-phone] 后台写手：Agent 那条路没写出来，改走一次调用：', agentErr);
        // 连接、预设可能被用户删了或改了：下一件重新建
        try { window.__smartPhoneBackstageConn = ''; window.__smartPhoneBackstagePreset = false; } catch { /* 不要紧 */ }
    }
    try {
        const data = await runOneshot({ chatId, task, material, format, lookups, who });
        const out = { ok: data != null, data, via: data != null ? 'oneshot' : 'none', ms: Date.now() - t0, requests: 1, ...(agentErr ? { agentError: agentErr } : {}) };
        logRun({ via: out.via, ms: out.ms, requests: 1, ok: out.ok, format, err: agentErr || undefined });
        return out;
    } catch (e) {
        logRun({ via: 'none', ms: Date.now() - t0, ok: false, format, err: String(e?.message || e) });
        return { ok: false, data: null, via: 'none', ms: Date.now() - t0, error: String(e?.message || e) };
    }
}

// ── 一次调用 ──
async function runOneshot({ chatId, task, material, format, lookups, who }) {
    const d = await loadDeps();
    let extra = '';
    if (lookups && who.length) {
        // 没有工具可调：把主要那几个人的档案和最近的聊天直接附上
        const cs = d.State.getChatState(chatId || d.getContext().chatId || 'default');
        const userName = d.getContext().name1 || '他';
        const parts = [];
        for (const n of who.slice(0, 3)) {
            const p = readProfile(n, { ...d, userName });
            if (p.found) parts.push(`【${n}的档案】\n${p.profile}`);
            const c = readChat(cs, n, { limit: 12, userName, groups: d.State.load().groups || [] });
            if (c.found) parts.push(`【${userName}跟${n}最近的聊天】\n${c.lines.join('\n')}`);
        }
        extra = parts.join('\n\n');
    }
    const resp = await d.callPhoneApi(userText({ task, material, extra }), oneshotSystem({ format }), { temperature: 0.9, maxTokens: 8000, noHead: true });
    return normalize(format, format === 'text' ? resp : parseLoose(resp), { who });
}

// ── Agent ──

// 交回、查东西的工具每页注册一次；函数体经 window 上的分派转到正在跑的那件事
const jobs = new Map();   // sessionId → job
const ending = new Map(); // sessionId → 这一轮跑完的 Promise
let currentJob = null;
async function ensureTools(api) {
    const w = window;
    w.__smartPhoneBackstageDispatch = dispatch;
    if (w.__smartPhoneBackstageTools) return;
    const listed = new Set(((await api.agent.tools.list({ context: 'session' }))?.tools || []).map(t => t.id || t.toolId));
    const reg = async (name, description, inputSchema) => {
        if (listed.has(`extension/${EXT_ID}:${name}`)) return;
        await api.agent.tools.register({ extensionId: EXT_ID, name, description, inputSchema, contexts: ['session'], enabled: true },
            async (args, context) => window.__smartPhoneBackstageDispatch(name, args || {}, context || {}));
    };
    await reg(TOOL.messages, '把写好的消息交回手机。messages 按先后排，每条是 { from: 发消息的人的名字, text: 这一条消息的字 }。',
        { type: 'object', properties: { messages: { type: 'array', items: { type: 'object', properties: { from: { type: 'string' }, text: { type: 'string' } }, required: ['from', 'text'] } } }, required: ['messages'] });
    await reg(TOOL.json, '把写好的结果交回手机。result 是任务要求的那个 JSON 对象。',
        { type: 'object', properties: { result: { type: 'object', description: '任务要求的 JSON 对象' } }, required: ['result'] });
    await reg(TOOL.text, '把写好的文字交回手机。text 是写好的文字本身。',
        { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] });
    await reg(TOOL.profile, '读手机里一个联系人的档案（她是谁、什么脾气、怎么说话）。name 是联系人的名字。',
        { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] });
    await reg(TOOL.chat, '读他跟一个联系人的私聊、或者一个群最近的聊天原话。name 是联系人名字或群名；limit 是条数（默认 20，最多 60）。',
        { type: 'object', properties: { name: { type: 'string' }, limit: { type: 'integer' } }, required: ['name'] });
    await reg(TOOL.events, '读手机上发生过的事的记录（谁跟谁聊过什么、发过什么帖、转过什么）。给 name 就只取这个人知道的；limit 是条数（默认 15）。',
        { type: 'object', properties: { name: { type: 'string' }, limit: { type: 'integer' } } });
    await reg(TOOL.post, '读一帖（匿名论坛、论坛、小红书、朋友圈）：标题、谁发的、正文、最近的回帖。id 是帖子的 id。',
        { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] });
    w.__smartPhoneBackstageTools = true;
}

async function dispatch(name, args, context) {
    const sid = context?.target?.kind === 'session' ? context.target.sessionId : '';
    const job = (sid && jobs.get(sid)) || currentJob;
    if (!job) return { ok: false, error: '这件事已经结束了，不用再交。' };
    job.calls.push(name);
    const d = await loadDeps();
    if (name === TOOL.messages || name === TOOL.json || name === TOOL.text) {
        const raw = name === TOOL.messages ? args.messages : name === TOOL.json ? args.result : args.text;
        const fmt = name === TOOL.messages ? 'messages' : name === TOOL.json ? 'json' : 'text';
        const data = normalize(fmt, raw, { who: job.who });
        if (data == null) return { ok: false, error: '交回的内容是空的或者格式不对，照工具说明重新交一次。' };
        job.deliver(data);
        return { ok: true, delivered: Array.isArray(data) ? data.length : 1 };
    }
    const cs = d.State.getChatState(job.chatId || d.getContext().chatId || 'default');
    const userName = d.getContext().name1 || '他';
    if (name === TOOL.profile) return readProfile(String(args.name || ''), { ...d, userName });
    if (name === TOOL.chat) return readChat(cs, String(args.name || ''), { limit: args.limit, userName, groups: d.State.load().groups || [] });
    if (name === TOOL.events) return readEvents(cs, { name: String(args.name || ''), limit: args.limit, userName, Core: d.Core });
    if (name === TOOL.post) return readPost(cs, String(args.id || ''));
    return { ok: false, error: `不认识的工具 ${name}` };
}

/** 手机 API 的地址是不是酒馆内置的某个来源（DeepSeek、Moonshot、OpenAI）。 */
export function builtinSource(url = '') {
    const u = String(url || '').toLowerCase();
    if (/^https?:\/\/api\.deepseek\.com(\/|$)/.test(u)) return { source: 'deepseek', secret: 'api_key_deepseek' };
    if (/^https?:\/\/api\.moonshot\.(cn|ai)(\/|$)/.test(u)) return { source: 'moonshot', secret: 'api_key_moonshot' };
    if (/^https?:\/\/api\.openai\.com(\/|$)/.test(u)) return { source: 'openai', secret: 'api_key_openai' };
    return null;
}

function fnv(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16);
}

async function stFetch(url, body) {
    const { getContext } = await loadDeps();
    const r = await fetch(url, { method: 'POST', headers: getContext().getRequestHeaders(), body: JSON.stringify(body || {}) });
    if (!r.ok) throw new Error(`${url} ${r.status}`);
    return r.json().catch(() => ({}));
}

/**
 * 模型连接：照设置里手机 API 的地址、密钥、模型建一个（custom 来源，密钥写进酒馆的密钥库、连接里钉住这一把，
 * 写完把原来选中的那把 custom 密钥换回去，不动正文用的设置）；"帖子和评论用主聊天的模型"开着、或者手机 API 没填，
 * 就用主聊天现在的来源和模型（密钥用那个来源当前选中的）。
 */
async function ensureConnection(api) {
    const d = await loadDeps();
    const s = d.State.load();
    const cfg = s.api || {};
    const ctx = d.getContext();
    let def, modelId;
    if (!cfg.useMainPreset && cfg.url && cfg.key) {
        // 酒馆内置的来源（地址写死在宿主里）不用授权；别的地址走 custom，TauriTavern 要用户先在原生对话框里授权过这个地址，
        // 没授权时 Agent 的模型请求直接被拒（不弹框），这里就会退回一次调用。
        const src = builtinSource(cfg.url);
        const secretKey = src ? src.secret : 'api_key_custom';
        const fp = fnv(`${secretKey}|${cfg.url}|${cfg.key}`);
        let sec = cfg.backstageSecret;
        if (!sec || sec.fp !== fp) {
            const before = await stFetch('/api/secrets/read').catch(() => ({}));
            const prevActive = (Array.isArray(before?.[secretKey]) ? before[secretKey] : []).find(x => x.active)?.id || '';
            const { id } = await stFetch('/api/secrets/write', { key: secretKey, value: cfg.key, label: 'smart-phone 后台' });
            if (!id) throw new Error('密钥没写进去');
            // 写进去的这把会变成这个来源当前选中的：把原来选中的换回去，不动正文用的设置
            if (prevActive) await stFetch('/api/secrets/rotate', { key: secretKey, id: prevActive }).catch(() => {});
            if (sec?.id && sec.id !== id && sec.key) await stFetch('/api/secrets/delete', { key: sec.key, id: sec.id }).catch(() => {});
            sec = { id, fp, key: secretKey };
            cfg.backstageSecret = sec;
            d.State.save();
        }
        def = {
            schemaVersion: 1, kind: 'tauritavern.llmConnection', id: CONNECTION_ID, displayName: '手机后台（smart-phone）',
            provider: { chatCompletionSource: src ? src.source : 'custom' },
            ...(src ? {} : { endpoint: { baseUrl: cfg.url.replace(/\/+$/, '') } }),
            auth: { secretRef: { key: secretKey, id: sec.id, labelSnapshot: 'smart-phone 后台' } },
        };
        modelId = cfg.model || 'deepseek-chat';
    } else {
        const cc = ctx.chatCompletionSettings || {};
        const source = cc.chat_completion_source || 'openai';
        def = {
            schemaVersion: 1, kind: 'tauritavern.llmConnection', id: CONNECTION_ID, displayName: '手机后台（smart-phone，跟主聊天）',
            provider: { chatCompletionSource: source }, auth: {},
            ...(source === 'custom' && cc.custom_url ? { endpoint: { baseUrl: cc.custom_url } } : {}),
        };
        modelId = (typeof ctx.getChatCompletionModel === 'function' ? ctx.getChatCompletionModel() : '') || cfg.model || '';
    }
    const want = JSON.stringify(def);
    if (window.__smartPhoneBackstageConn !== want) {
        await api.llmConnections.save(def);
        window.__smartPhoneBackstageConn = want;
    }
    return { connectionRef: CONNECTION_ID, modelId };
}

/** 一份很小的专用预设：只留 Agent 预设的空架子（工作说明、任务、历史、结果的位置），没有文风内容。 */
async function ensurePreset() {
    if (window.__smartPhoneBackstagePreset) return PRESET_NAME;
    const on = (identifier) => ({ identifier, enabled: true });
    const sys = (identifier, name, extra = {}) => ({ identifier, name, role: 'system', system_prompt: true, content: '', ...extra });
    const preset = {
        openai_max_context: 64000, openai_max_tokens: 8192, use_sysprompt: true, media_inlining: false,
        new_chat_prompt: '', new_group_chat_prompt: '', new_example_chat_prompt: '', continue_nudge_prompt: '', group_nudge_prompt: '', impersonation_prompt: '',
        prompts: [
            sys('agentSystemPrompt', 'Agent System Prompt', { marker: true }),
            sys('main', 'Main Prompt'),
            { identifier: 'agentTask', name: 'Agent Task', role: 'user', system_prompt: true, marker: true, content: '' },
            { identifier: 'chatHistory', name: 'Chat History', system_prompt: true, marker: true },
            sys('agentResults', 'Agent Results', { marker: true }),
        ],
        prompt_order: [100000, 100001].map(character_id => ({ character_id, order: [on('agentSystemPrompt'), on('agentTask'), on('chatHistory'), on('agentResults')] })),
        extensions: {},
    };
    await stFetch('/api/presets/save', { apiId: 'openai', name: PRESET_NAME, preset });
    window.__smartPhoneBackstagePreset = true;
    return PRESET_NAME;
}

/** 这件事用的 Session 配置。 */
async function buildProfile(api, { format, lookups, conn, presetName }) {
    const base = (await api.agent.profiles.load('default-writer'))?.profile;
    if (!base) throw new Error('读不到默认 Agent 配置');
    const p = structuredClone(base);
    p.id = PROFILE_ID;
    p.displayName = '手机后台写手（smart-phone）';
    p.description = 'smart-phone 插件写后台的事（主动找他、传话、帖子后果）用。';
    p.preset = { mode: 'ref', ref: { apiId: 'openai', name: presetName }, required: true };
    p.model = { mode: 'connectionRef', connectionRef: conn.connectionRef, modelId: conn.modelId };
    p.context = { ...(p.context || {}), initialChatHistoryMessages: -1, includeActivatedWorldInfo: false };
    p.instructions = { ...(p.instructions || {}), agentSystemPrompt: agentInstructions({ format, lookups }) };
    const allow = [`extension/${EXT_ID}:${TOOL[format] || TOOL.text}`, ...(lookups ? LOOKUP_TOOLS.map(n => `extension/${EXT_ID}:${n}`) : [])];
    p.tools = { ...(p.tools || {}), allow, deny: [] };
    if (p.delegation) { p.delegation.canDelegate = false; p.delegation.canHandoff = false; p.delegation.callable = false; }
    p.skills = { visible: [], deny: [] };
    p.output = { artifacts: [] };
    p.workspace = { visibleRoots: ['work', 'tmp'], writableRoots: ['work', 'tmp'] };
    p.run = { ...(p.run || {}), stream: false };
    return p;
}

/**
 * Session 的配置是所有 Session 共用的一份（应用内助手也用它）。借用：存上自己的 → 发出去（准备输入时读配置）→
 * 马上把原来那份存回去。原来没有配置的就留着自己的（没法"删掉"）。
 */
async function withProfile(api, profile, fn) {
    let prev = null;
    try { prev = (await api.agent.sessions.profile.load())?.profile || null; } catch { prev = null; }
    await api.agent.sessions.profile.save(profile);
    try {
        return await fn();
    } finally {
        if (prev && prev.id !== PROFILE_ID) {
            try { await api.agent.sessions.profile.save(prev); } catch (e) { console.warn('[smart-phone] 后台写手：原来的 Session 配置没存回去', e); }
        }
    }
}

// ── 启动时清掉残余的 Session（代号 X）──
// 每件事新建的 Session 标题是 FRESH_TITLE，写完就删；写到一半页面刷新了就删不到，会一直留在 TauriTavern 的 Session 列表里。
// 插件启动时列一遍，把这种标题、又没在跑的删掉。普通酒馆上没有这些接口，什么都不做。
// 每个聊天复用的那种（标题"手机后台·聊天名"）不在这里删。
export const FRESH_TITLE = '手机后台（写完会删）';

/** 从 sessions.list() 的结果里挑出该删的（纯函数）：标题是 FRESH_TITLE，不在跑，也不是这个页面正在用的（busy）。 */
export function staleSessionIds(listed, { busy = [] } = {}) {
    const sessions = Array.isArray(listed?.sessions) ? listed.sessions : [];
    const runs = Array.isArray(listed?.activeRuns) ? listed.activeRuns : [];
    const hold = new Set([...(busy || []), ...runs.map(r => r?.sessionId).filter(Boolean)]);
    return sessions.filter(s => s && s.id && String(s.title || '').trim() === FRESH_TITLE && !hold.has(s.id)).map(s => s.id);
}

/**
 * 删掉残余的后台 Session。不抛错。返回 { ran, found, removed, failed }；ran=false 表示这里没有 Agent 接口（普通酒馆）。
 * index.js 启动时调一次。
 */
export async function cleanupStaleSessions() {
    const out = { ran: false, found: 0, removed: 0, failed: [] };
    try {
        const api = (typeof window !== 'undefined') ? window.__TAURITAVERN__?.api : null;
        const S = api?.agent?.sessions;
        if (typeof S?.list !== 'function' || typeof S?.delete !== 'function') return out;
        out.ran = true;
        try { await (window.__TAURITAVERN__?.ready ?? window.__TAURITAVERN_MAIN_READY__); } catch { /* 不要紧 */ }
        const ids = staleSessionIds(await S.list(), { busy: [...jobs.keys()] });
        out.found = ids.length;
        for (const id of ids) {
            try { await S.delete({ sessionId: id }); out.removed++; } catch (e) { out.failed.push(id); }
        }
        if (out.found) console.log(`[smart-phone] 后台写手：清掉了上回没删的 Session ${out.removed} 个${out.failed.length ? `，${out.failed.length} 个没删掉` : ''}`);
    } catch (e) {
        console.warn('[smart-phone] 后台写手：清残余 Session 没做成', e);
    }
    try { window.__smartPhone_backstageCleanup = out; } catch { /* 不要紧 */ }
    return out;
}

async function getSession(api, chatId) {
    if (SESSION_MODE === 'chat') {
        const d = await loadDeps();
        const cs = d.State.getChatState(chatId || 'default');
        const sid = cs.backstage?.sessionId;
        if (sid) {
            // 上一件交回以后它还在回"好了"：等那一轮跑完
            if (ending.has(sid)) await Promise.race([ending.get(sid), new Promise(r => setTimeout(r, 30000))]);
            try { const r = await api.agent.sessions.read({ sessionId: sid, limit: 1 }); if (r?.session && !r.activeRun) return { id: sid, reuse: true }; } catch { /* 没了就新建 */ }
        }
        const { session } = await api.agent.sessions.create();
        cs.backstage = { sessionId: session.id };
        d.State.save();
        try { await api.agent.sessions.rename({ sessionId: session.id, title: `手机后台·${String(chatId || '').slice(0, 40) || '默认'}` }); } catch { /* 不要紧 */ }
        return { id: session.id, reuse: false };
    }
    const { session } = await api.agent.sessions.create();
    try { await api.agent.sessions.rename({ sessionId: session.id, title: FRESH_TITLE }); } catch { /* 不要紧 */ }
    return { id: session.id, reuse: false };
}

const TERMINAL = /^run_(completed|failed|cancelled|partial_success)$/;

// ── 用过的 Session 什么时候删 ──
// TauriTavern 自己对每一次 Session 运行也挂着一个轮询（重组提示词用的桥：sessions.send 的时候挂上，每 0.5 秒读一次事件，
// 读到 run_* 终态才摘掉）。这边一读到终态就删 Session 的话，它那一头可能还没读到，下一次读就找不到这次运行的索引，
// 手机上弹"后端错误 Failed to read agent run events … session-runs/run_xxx.json"；它又摘不掉，会一直读、一直报，到页面刷新为止。
// 所以：跑完以后等一会儿（它那头至少又读过几轮）再删；没等到跑完的先不删，隔一阵看它停了再删，页面刷新了就留给启动时的 cleanupStaleSessions。
export const RETIRE_GRACE_MS = 5000;
const RETIRE_RECHECK_MS = 60000;
const RETIRE_RECHECKS = 5;
const napMs = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * 删掉一个用过的后台 Session。不抛错。返回 'deleted' | 'left'（还在跑，没删）| 'failed' | 'skip'。
 * ended：这边有没有读到它的终态。nap、recheckMs、rechecks 给测试用。
 */
export async function retireSession(api, { sessionId = '', runId = '', ended = true, graceMs = RETIRE_GRACE_MS, recheckMs = RETIRE_RECHECK_MS, rechecks = RETIRE_RECHECKS, nap = napMs } = {}) {
    if (!sessionId) return 'skip';
    if (!ended) {
        // 没读到终态（超时、取消没生效）：等它自己停。还在跑就删，TauriTavern 那头的轮询会一直报错
        let idle = false;
        for (let i = 0; i < rechecks && !idle; i++) {
            await nap(recheckMs);
            try { const r = await api.agent.sessions.read({ sessionId, limit: 1 }); if (!r?.session) return 'skip'; idle = !r.activeRun; } catch { return 'skip'; }
        }
        if (!idle) { console.warn('[smart-phone] 后台写手：Session 一直在跑，先不删，留到下次启动再清', sessionId); return 'left'; }
    }
    if (runId) {
        await nap(graceMs);
        // 再走一趟后端：页面从后台回来时到点的计时器会挤在一起跑，这一趟排在 TauriTavern 那一轮读事件的后面
        try { await api.agent.readEvents({ runId, afterSeq: 0, limit: 1 }); } catch { /* 不要紧 */ }
        await nap(Math.min(600, graceMs));
    }
    try { await api.agent.sessions.delete({ sessionId }); return 'deleted'; }
    catch (e) { console.warn('[smart-phone] 后台写手：用过的 Session 没删掉', e); return 'failed'; }
}

async function runAgent({ chatId, task, material, format, lookups, who, timeoutMs }) {
    const api = ttApi();
    await (window.__TAURITAVERN__?.ready ?? window.__TAURITAVERN_MAIN_READY__);
    await ensureTools(api);
    const conn = await ensureConnection(api);
    if (!conn.modelId) throw new Error('没有模型名');
    const presetName = await ensurePreset();
    const profile = await buildProfile(api, { format, lookups, conn, presetName });

    let delivered = null;
    let resolveDone;
    const done = new Promise(r => { resolveDone = r; });
    const job = { chatId, who, calls: [], deliver: (data) => { if (delivered == null) { delivered = data; resolveDone('delivered'); } } };

    const sess = await getSession(api, chatId);
    jobs.set(sess.id, job);
    currentJob = job;
    let runId = '';
    let requests = 0;
    let unsub = () => {};
    let ended = false;
    const endedP = new Promise((res) => {
        const cleanup = () => { ended = true; try { unsub(); } catch { /* 不要紧 */ } res(); };
        job.markEnded = cleanup;
    });
    ending.set(sess.id, endedP);
    try {
        const run = await withProfile(api, profile, () => api.agent.sessions.send({ sessionId: sess.id, text: userText({ task, material }) }));
        runId = run.runId;
        unsub = api.agent.subscribe(runId, (ev) => {
            if (ev.type === 'model_request_created') requests++;
            if (TERMINAL.test(ev.type)) { resolveDone(ev.type); job.markEnded(); }
        }, { onError: (e) => console.warn('[smart-phone] 后台写手：订阅出错', e) });
        const timer = new Promise(r => setTimeout(() => r('timeout'), timeoutMs));
        const why = await Promise.race([done, timer]);
        if (delivered != null) return { data: delivered, requests: Math.max(requests, 1), calls: job.calls, sessionId: sess.id, runId };
        if (why === 'timeout' && runId) { try { await api.agent.cancel(runId); } catch { /* 不要紧 */ } }
        return { data: null, error: why === 'timeout' ? `超时（${timeoutMs} 毫秒）` : `跑完了没有交回（${why}）`, requests };
    } finally {
        // 交回以后它还要回一句"好了"才算跑完：等它跑完再收拾（不挡着调用的地方）
        if (!runId) job.markEnded();   // 没发出去（配置存不进、发送被拒）：不用等
        const tidy = async () => {
            await Promise.race([endedP, new Promise(r => setTimeout(r, 60000))]);
            if (!ended) { try { unsub(); } catch { /* 不要紧 */ } }
            jobs.delete(sess.id);
            if (ending.get(sess.id) === endedP) ending.delete(sess.id);
            if (currentJob === job) currentJob = null;
            if (SESSION_MODE !== 'chat') await retireSession(api, { sessionId: sess.id, runId, ended });
        };
        tidy();
    }
}
