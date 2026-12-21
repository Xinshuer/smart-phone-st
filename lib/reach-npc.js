// 主动发来的消息里提到了联系人以外的人（v28-U4）
//
// 源头：主动找他（lib/reach-out.js 的 handleReach）走 Backstage.write，交回来的只有 [{from,text}]；
// 聊天里介绍新人那条路（模型写 <NPC_PROFILE> → 存进 cs.strangerAnchors → 消息挂 SUBJECT → "一键保存"按钮）它一样都没经过，
// 所以她说"我闺蜜小雅"，手机里就只有这几个字：没有人设、画不出同一张脸、加不了联系人。
//
// 现在的办法（复用那条现成的路，不另写一套格式）：
//   ① 写消息时（mentionNote 拼进 task）：提到了联系人以外的具体的人，就在 messages 末尾另交一条 from=「提到的人」，text=「名字｜她是谁」。
//   ② split 把这一条从消息里拿出来；settle 在消息存进对话以后：
//      名字是联系人 / 群成员 / 这个聊天里已有的陌生人 → 不再生成，只把提到她的那条消息挂上 subject；
//      不是 → 另调一次 Backstage.write(format:'text') 照 lib/npc-profile.js 的 npcProfileRules() 写一个 <NPC_PROFILE>，
//      Protocol.extractNpcProfiles 解析，NpcProfile.saveNpcProfiles 存进 cs.strangerAnchors（重名、不合格的那里会跳过），
//      再给提到她的那条消息挂 subject（messages.js 的"新认识 X · 一键保存"按钮就出来了），记一条事件记录。
//   ③ promptNote：以后他在这个对话里回她时，提示词里那几条主动消息前面带上"她提到的 X 是谁"（lib/reach-out.js 的 promptItems 调）。
//
// cs.strangerAnchors[名字] 上另加的字段（别的地方不读，升级成联系人时不带）：
//   via: 'reach'，by: 谁提到的，said: 她在消息里怎么说的那一句，at: 故事时间
//
// 导出：mentionNote、split、settle、promptNote、profileBrief（纯函数，node 能测；settle 要 deps）。

import { extractNpcProfiles } from './protocol.js';
import * as Scheduler from './scheduler.js';
import * as Backstage from './backstage.js';

// 酒馆的东西按需加载（node 里测纯函数不用）
let deps = null;
/** 测试用：换掉酒馆那一头。 */
export function _setDeps(x) { deps = x; }
async function D() {
    if (deps) return deps;
    const [State, WB, Journal] = await Promise.all([import('./state.js'), import('./worldbook.js'), import('./journal.js')]);
    deps = { State, WB, Journal };
    return deps;
}

/**
 * handleReach 存好消息以后调：写人设这一步单独排成一件 kind:'reach-npc'（马上做），
 * 不跟写消息挤在同一件里——Agent 那条路两次加起来可能超过调度的 3 分钟，超了会把已经发出去的消息再发一遍。
 * @returns {{ said?:string, queued?:boolean }}
 */
export function queue(cs, { who, u = '他', mentions = [], stored = [], at = null, senderProfile = '', groupId = '', groupName = '', members = [] } = {}) {
    const bgId = stored[0]?.bgId;
    if (!cs || !bgId) return {};
    // 没交「提到的人」：这几条里叫到了已有的陌生人（她以前提过的人）就直接挂上 subject，不用排
    if (!mentions.length) { const n = tagKnown(cs, stored); return n ? { said: n, name: n, known: true } : {}; }
    Scheduler.add(cs, { kind: 'reach-npc', who, dueTurns: 0, data: { mentions: mentions.slice(0, 1), bgId, at, u, senderProfile: String(senderProfile || '').slice(0, 1500), ...(groupId ? { groupId, groupName, members } : {}) } });
    return { said: mentions[0].name, queued: true };
}

/** 消息里叫到了已有的陌生人（全名、名、小名，或者她当初怎么称呼的）：给那一条挂 subject。返回挂上的名字。 */
export function tagKnown(cs, stored = []) {
    for (const [name, a] of Object.entries(cs?.strangerAnchors || {})) {
        const said = flat(String(a?.said || '').split(/[｜|]/)[0]);
        const keys = [...nameKeysOf(name), ...(said && said.length <= 8 ? [said] : [])].filter(k => k && k.length >= 2);
        const m = stored.find(x => x && !x.pic && x.content && !x.subject && keys.some(k => x.content.includes(k)));
        if (m) { m.subject = name; return name; }
    }
    return '';
}

async function handleReachNpc({ item, chatId, cs }) {
    const d = await D();
    const data = item.data || {};
    const group = !!data.groupId;
    const stored = ((group ? cs.groupThreads?.[data.groupId] : cs.threads?.[item.who]) || []).filter(m => m && m.bgId === data.bgId);
    if (!stored.length) return;
    // 群里：说起她的是哪一个（提到她的那一条是谁发的），档案用这个人的
    let who = item.who, senderProfile = data.senderProfile || '';
    if (group) {
        const m0 = data.mentions?.[0] || { name: '' };
        const hit = pickMsg(stored, [...nameKeysOf(m0.name), m0.name], `${m0.name}${m0.desc || ''}`);
        const speakers = [...new Set(stored.map(m => m.from).filter(Boolean))];
        const byDesc = speakers.find(n => String(m0.desc || '').startsWith(n) || String(m0.desc || '').includes(`${n}说`));   // 「名字｜顾清棠说起的……」
        who = byDesc || hit?.from || stored[0].from;
        const c = d.State.findContact?.(who);
        senderProfile = String(c?.rawContent || d.WB.personText?.(who) || c?.note || '').slice(0, 1500);
    }
    const r = await settle({ d, Backstage, chatId, cs, who, u: data.u || '他', mentions: data.mentions || [], stored, at: data.at, senderProfile, groupId: data.groupId || '', groupName: data.groupName || '', members: data.members || [] });
    if (!cs.reach || typeof cs.reach !== 'object') cs.reach = {};
    if (!Array.isArray(cs.reach.npc)) cs.reach.npc = [];
    cs.reach.npc.unshift({ who, ...(group ? { group: data.groupId } : {}), said: data.mentions?.[0]?.name || '', name: r.name || '', made: !!r.made, why: r.reason || '', at: data.at });
    if (cs.reach.npc.length > 20) cs.reach.npc.length = 20;
    try { d.State.save(); } catch { /* 不要紧 */ }
    if (/^没写出来/.test(r.reason || '')) throw new Error(r.reason);   // 调度下一回合再试一次
}
Scheduler.register('reach-npc', handleReachNpc);

export const MENTION_FROM = '提到的人';
const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => { const t = flat(s); return t.length > n ? `${t.slice(0, n)}…` : t; };
const warn = (...a) => { try { console.warn('[smart-phone] 主动消息里的新人物', ...a); } catch { /* 不要紧 */ } };

/** 这个聊天里已有的陌生人：[{ name, brief }]（by 给了就把她提到过的排前面）。 */
export function knownStrangers(cs, by = '') {
    const all = Object.entries(cs?.strangerAnchors || {}).map(([name, a]) => ({ name, by: a?.by || '', brief: profileBrief(a, { name }) }));
    return all.sort((a, b) => (b.by === by) - (a.by === by)).slice(0, 8);
}

/** 写消息的那一段（拼在 task 后面）。 */
export function mentionNote({ who, u = '他', cs = null, group = false } = {}) {
    const known = knownStrangers(cs, group ? '' : who);
    const knownLine = known.length
        ? `\n- 这个聊天里已经出现过的人（不是联系人）：${known.map(k => `${k.name}（${clip(k.brief, 40)}）`).join('；')}。再提到她们用这个名字，照这个身份说，不另加那一条。`
        : '';
    return `

## 提到别人
- 写完回头看一遍：这几条里只要出现了一个材料里没有档案的人（聊天记录里说起过、这几条里才说出名字的也算）——叫了全名的、只叫小名或"小X""老X""X姐"的、只说了身份的（新来的同事、楼下的邻居、碰到的谁）——就在 messages 最后另加一条：from 就写「${MENTION_FROM}」这四个字（不写这个人的名字），text 写${group ? `「名字｜谁说起的、这个人是谁、跟说起她的人什么关系，一句」。消息里没叫名字的，名字那里写说起她的人怎么称呼她` : `「名字｜这个人是谁、跟 ${who} 什么关系，一句」。消息里没叫名字的，名字那里写 ${who} 怎么称呼这个人`}（比如"楼下新搬来的那个女人"）。最多一个人。${group ? `群里的人自己（${who}）、${u} 不算。` : ''}
- 这一条不是${group ? '群里谁' : ` ${who} `}发的消息，${u} 看不到；消息里只照平常的样子提这个人，不交代她的长相身材。${knownLine}
- 没提到别人就不加这一条，不要为了加它硬提一个人。`;
}

/** 把「提到的人」那一条拿出来。返回 { msgs, mentions: [{ name, desc }] }。 */
export function split(data = [], who = '') {
    const msgs = [];
    const mentions = [];
    for (const m of data || []) {
        const from = flat(m?.from).replace(/[「」〔〕【】]/g, '');
        const t0 = flat(m?.text);
        // 模型有时把 from 写成那个人自己的名字（{"from":"林姗","text":"林姗｜……"}）：不是她发的、字是"名字｜是谁"的样子，也算
        const selves = (Array.isArray(who) ? who : [who]).filter(Boolean);
        const shaped = /^[^｜|]{1,20}[｜|]/.test(t0) && !!from && !selves.some(w => w === from || w.includes(from));
        if (from === MENTION_FROM || /^提到(的人|别人|谁)$/.test(from) || shaped) {
            const t = flat(m.text);
            const [name, ...rest] = t.split(/[｜|]/);
            const n = flat(name).replace(/^名字[:：]\s*/, '');
            if (n) mentions.push({ name: n.slice(0, 20), desc: clip(rest.join('｜'), 80) });
        } else msgs.push(m);
    }
    // 模型没交那一条、可消息里明明白白介绍了一个人（"她叫苏蔓""叫林晓，新来的实习生"）：照这一句补一条（十来次里漏过一两次）
    if (!mentions.length) { const g = guessMention(msgs); if (g) mentions.push(g); }
    return { msgs, mentions: mentions.slice(0, 1) };
}

const SURNAMES = '王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘于蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔向汤常温康施文牛樊葛邢安齐易乔伍庞颜倪庄聂章鲁岳翟殷詹申欧耿关兰焦俞左柳甘祝包宁尚符舒阮柯纪梅童凌毕单季裴霍涂成苗谷盛曲翁冉骆蓝路游辛靳管柴蒙鲍华喻祁蒲房滕屈饶解牟艾尤阳时穆司卓古吉缪简车项连麦褚娄窦戚岑景党宫费卜冷晏席卫米柏宗瞿桂全佟应臧闵苟邬边卞姬师仇栾隋商刁沙荣巫寇桑郎甄丛仲虞敖巩明佘池查麻苑迟邝慕楚';
/** 消息里"叫 + 姓名"的那一句（姓在常见姓里、两三个字）。没有返回 null。 */
export function guessMention(msgs = []) {
    for (const m of msgs || []) {
        const t = flat(m?.text ?? m?.content);
        const hit = /(?:她叫|他叫|名叫|叫做|叫)([一-鿿]{2,3}?)(?=[，,。！!？?、\s~～…]|$|[，,]?(?:是|在|做|人|大学|我))/.exec(t);
        if (hit && SURNAMES.includes(hit[1][0]) && !/[了没吗呢吧的啊来去过着他她你我们]/.test(hit[1])) return { name: hit[1], desc: clip(t, 60), guessed: true };
    }
    return null;
}

/** 人设里的几栏拼成一句：身份、岁数、跟谁什么关系。 */
export function profileBrief(anchor, { name = '', userName = '' } = {}) {
    const p = String(anchor?.profile || '');
    const get = (re) => { const m = p.match(re); return m ? flat(m[1]).slice(0, 60) : ''; };
    const age = get(/(?:^|\n)\s*年龄\s*[：:]\s*([^\n]+)/);
    const job = get(/(?:^|\n)\s*身份\s*[：:]\s*([^\n]+)/);
    const rel = anchor?.by ? get(new RegExp(`(?:^|\\n)\\s*(?:与|跟)\\s*${escapeRe(anchor.by)}\\s*(?:的)?关系\\s*[：:]\\s*([^\\n]+)`)) : '';
    const relU = get(/(?:^|\n)\s*与\s*\{\{user\}\}\s*关系\s*[：:]\s*([^\n]+)/);
    const parts = [age && `${age.replace(/岁$/, '')} 岁`, job, rel && `跟${anchor.by}：${rel}`, relU && `跟${userName || '他'}：${relU}`].filter(Boolean);
    let s = parts.join('，');
    if (!s && anchor?.said) s = anchor.said;
    return (userName ? s.replace(/\{\{user\}\}/g, userName) : s) || (name ? `${name}` : '');
}
function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** 这几条里是谁提到的陌生人：给 promptItems 用的一句（没有返回 ''）。 */
export function promptNote(cs, msgs = [], { userName = '' } = {}) {
    const names = [...new Set((msgs || []).map(m => m?.subject).filter(Boolean))];
    const out = [];
    for (const n of names) {
        const a = cs?.strangerAnchors?.[n];
        if (!a) continue;
        // 长相 tag 也带上：他要她的照片时，回话里的 pic 照这一套写，不另编发色（实测模型自己编成了黑发，锚里是栗色）
        const look = String(a.core || '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 14).join(', ');
        out.push(`${n}（${clip(profileBrief(a, { name: n, userName }), 90)}${look ? `；长相 tag：${look}` : ''}）`);
    }
    return out.length ? `这几条里提到的 ${out.join('；')}：她的人设已经有了，以后提到她照这个写，不再另写 NPC_PROFILE；要发她的照片，那条消息写 SUBJECT="${names[0]}"，pic 里她的长相照上面的 tag 写。` : '';
}

/** 提到她的那一条（不带图的）：名字或称呼出现在字里的优先。 */
function pickMsg(stored, keys, said = '') {
    const text = stored.filter(m => m && !m.pic && m.content);
    const hit = text.find(m => keys.some(k => k && m.content.includes(k)));
    if (hit) return hit;
    // 消息里没叫名字（"我大学最好的那个闺蜜"）：拿她怎么称呼这个人的那几个字，两个字两个字地比，重得最多的那条
    const grams = [];
    const s = flat(said).replace(/[的那个这一位]/g, '');
    for (let i = 0; i + 2 <= s.length; i++) grams.push(s.slice(i, i + 2));
    let best = null, bestN = 0;
    for (const m of text) {
        const n = grams.filter(g => m.content.includes(g)).length;
        if (n > bestN) { best = m; bestN = n; }
    }
    return best;
}
function nameKeysOf(name) {
    const n = flat(name);
    const keys = [n];
    if (/^[一-鿿]{3}$/.test(n)) keys.push(n.slice(1));
    if (/^[一-鿿]{4}$/.test(n)) keys.push(n.slice(2));
    if (/^[一-鿿]{2,4}$/.test(n)) keys.push(`小${n.slice(-1)}`, `${n.slice(-1)}${n.slice(-1)}`);
    return keys;
}

/**
 * 消息存进对话以后：提到的人有人设就挂上，没有就照现成的 NPC_PROFILE 路写一份、存进陌生人。不抛错。
 * @param {object} p
 * @param {object} p.d reach-out.js 的 deps（State、WB、Journal、getContext）
 * @param {object} p.Backstage lib/backstage.js
 * @param {{name:string, desc:string}[]} p.mentions split 拿出来的
 * @param {object[]} p.stored deliver 存进对话的消息（就是 cs.threads 里那几个对象）
 * @returns {Promise<{ name?:string, made?:boolean, reason?:string }>}
 */
export async function settle({ d, Backstage, chatId, cs, who, u = '他', mentions = [], stored = [], at = null, senderProfile = '', groupId = '', groupName = '', members: groupMembers = [] } = {}) {
    const m0 = mentions[0];
    if (!m0 || !stored.length) return {};
    try {
        const said = m0.desc ? `${m0.name}｜${m0.desc}` : m0.name;
        const s = d.State.load();
        const contacts = (s.contacts || []).map(c => c.name);
        const members = (s.groups || []).flatMap(g => (g.members || []).map(x => x.nameSnapshot)).filter(Boolean);
        const strangers = Object.keys(cs.strangerAnchors || {});
        const same = (a, b) => a === b || (a.length >= 2 && b.length >= 2 && (a.includes(b) || b.includes(a)));
        const hitIn = (list) => list.find(n => same(n, m0.name));
        // 是联系人、群成员、她自己、他：不生成
        if (same(m0.name, who) || same(m0.name, u)) return { reason: '提到的是她自己或他' };
        const asContact = hitIn(contacts) || hitIn(members);
        if (asContact) return { name: asContact, reason: '是联系人' };
        // 卡里世界书写着的人物（还没进通讯录的也算；"豪子"是卡里黄子豪的叫法，条目关键词里有）：不另起一个
        const card = await cardNames(d);
        const asCard = card.find(n => same(n, m0.name));
        if (asCard) return { name: asCard, reason: '是卡里的人物' };
        // 这个聊天里已有的陌生人：不重复生成，挂上 subject
        const asStranger = hitIn(strangers);
        if (asStranger) {
            attach(d, stored, asStranger, m0);
            return { name: asStranger, reason: '已有陌生人' };
        }
        // ── 新人：照 NPC_PROFILE 那条路写一份 ──
        let NP = null;
        try { NP = await import('./npc-profile.js'); } catch (e) { warn('lib/npc-profile.js 没加载上', e); return { reason: 'npc-profile.js 不在' }; }
        let world = '';
        try {
            const entries = await d.WB.getEffectiveWorldContextEntries(d.State.getWorldContext());
            if (entries.length) world = await d.WB.fetchWorldContextText(entries, { maxCharsPerEntry: 600 });
        } catch { /* 没有世界书 */ }
        let body = '', attitude = '';
        try { body = await d.WB.getNpcBodyRule(u); } catch { /* 没有这种条目 */ }
        try { attitude = await d.WB.getNpcAttitudeRule(u); } catch { /* 没有这种条目 */ }
        const taken = [...new Set([...contacts, ...members, ...strangers, ...card.filter(n => n.length <= 4)])];
        const task = profileTask({ who, u, mention: m0, taken, body, attitude, rules: NP.npcProfileRules(), groupName: groupId ? groupName || '群' : '' });
        const material = {
            [groupId ? `群「${groupName}」里刚才这几条` : `${who} 发给 ${u} 的这几条`]: stored.map(m => `${m.from}：${m.content || ''}${m.pic ? '〔照片〕' : ''}`).join('\n'),
            [`${who}的档案（她是谁、身边有什么人）`]: clip(String(senderProfile || '').replace(/\{\{user\}\}/gi, u), 1500),
            ...(world ? { '这个世界的底子（起名、职业、说话的习惯照它来）': clip(world, 1800) } : {}),
        };
        const res = await Backstage.write({ chatId, task, material, format: 'text', who: [who] });
        if (!res?.ok || !res.data) return { reason: `没写出来（${res?.via || '?'}：${res?.error || '空的'}）` };
        try { window.__smartPhone_lastReachNpc = { at: Date.now(), who, mention: m0, task, material, raw: res.data, via: res.via, name: '' }; } catch { /* node */ }
        const profiles = extractNpcProfiles(userBack(String(res.data), u));
        if (!profiles.length) { warn('写回来的不是 NPC_PROFILE', String(res.data).slice(0, 200)); return { reason: '没有 NPC_PROFILE 块' }; }
        const p = profiles[0];
        // 模型把名字改了也照它写的（"楼下那个女人"本来就没名字）；但不能跟已有的人重
        if (taken.includes(p.name) || card.includes(p.name)) return { reason: `写出来的名字 ${p.name} 跟已有的人重了` };
        const saved = NP.saveNpcProfiles(chatId, [p], { quiet: true }) || [];
        const name = saved[0];
        if (!name) return { reason: `人设没存上（${(p.validation?.missing || []).join('、') || '重名或缺外貌'}）` };
        try { d.State.updateStrangerAnchor(chatId, name, { via: 'reach', by: who, said: clip(said, 100), at }); } catch { /* 不要紧 */ }
        attach(d, stored, name, m0);
        try {
            const a = cs.strangerAnchors?.[name] || d.State.getStrangerAnchor?.(chatId, name);
            d.Journal.log(chatId, {
                kind: 'npc', who: groupId ? (groupMembers.length ? groupMembers : [who]) : [who], venue: groupId ? `group:${groupId}` : `sms:${who}`,
                text: `${groupId ? `群「${groupName}」里 ${who} 说起了` : `${who} 发消息时跟 ${u} 提到了`} ${name}（${clip(profileBrief(a, { name, userName: u }), 80)}）`,
            });
        } catch (e) { warn('记事件', e); }
        try { window.__smartPhone_lastReachNpc = { at: Date.now(), who, mention: m0, task, material, raw: res.data, via: res.via, name }; } catch { /* node */ }
        return { name, made: true };
    } catch (e) {
        warn('settle', e);
        return { reason: String(e?.message || e) };
    }
}

/** 卡里世界书写着的人物名字：条目名里的"X_档案""画图·X"，和这些条目的普通关键词（叫法、小名）。 */
async function cardNames(d) {
    try {
        const entries = await d.WB.getActiveWorldbookEntries?.({ includeDisabled: true }) || [];
        const people = entries.filter(e => /_档案$|^画图·/.test(String(e.comment || '')));
        const out = new Set();
        for (const e of people) {
            const n = String(e.comment || '').replace(/_档案$/, '').replace(/^画图·/, '').trim();
            if (n) out.add(n);
            for (const k of Array.isArray(e.key) ? e.key : []) { const t = String(k || '').trim(); if (t && !t.startsWith('/') && t.length >= 2 && t.length <= 8) out.add(t); }
        }
        return [...out];
    } catch { return []; }
}

/**
 * 写回来的人设里"与{{user}}关系""称呼{{user}}"两栏常被写成他的名字（发出去以前酒馆会把 {{user}} 换成名字，模型看到的就是名字），
 * extractNpcProfiles 认的是原样的 {{user}}：换回去，存下来的跟聊天里那条路存的一个样子。
 */
export function userBack(text, u) {
    let t = String(text || '');
    const names = [...new Set([u, '他', 'user', 'User'].filter(Boolean))].map(escapeRe).join('|');
    t = t.replace(new RegExp(`(^|\\n)(\\s*)(与|跟|和)\\s*(?:${names})\\s*(?:的)?\\s*关系\\s*([：:])`, 'g'), '$1$2与{{user}}关系$4');
    t = t.replace(new RegExp(`(^|\\n)(\\s*)称呼\\s*(?:${names})\\s*([：:])`, 'g'), '$1$2称呼{{user}}$3');
    return t;
}

/** 给提到她的那条消息挂 subject（"新认识 X · 一键保存"按钮认这个）。 */
function attach(d, stored, name, m0) {
    const keys = [...nameKeysOf(name), ...nameKeysOf(m0.name), m0.name];
    const m = pickMsg(stored, keys, `${m0.name}${m0.desc || ''}`)
        || stored.filter(x => x && !x.pic && x.content && !x.subject).sort((a, b) => b.content.length - a.content.length)[0];   // 都对不上：话最长的那条
    if (m && !m.subject) m.subject = name;
    try { d.State.save(); } catch { /* 不要紧 */ }
}

/** 写人设那一次的 task。 */
export function profileTask({ who, u = '他', mention, taken = [], body = '', attitude = '', rules = '', groupName = '' }) {
    return `${groupName ? `群「${groupName}」里的人刚才自己聊了几句，${who} 说起了一个人` : `${who} 刚才主动给 ${u} 发消息，里面提到了一个人`}：${mention.name}${mention.desc ? `（${mention.desc}）` : ''}。这个人不在联系人里，现在把她（他）设计出来：以后 ${u} 跟 ${who} 聊起这个人、要看这个人的照片、加这个人做联系人，都照这一份来。

- 这个人是谁、跟 ${who} 什么关系，照${groupName ? '群里那几条' : ` ${who} 那几条消息`}里说的来，对得上；跟 ${who} 档案里写的身份、住处、圈子也对得上。是成年人。
- 名字：消息里叫了全名的就用这个名字；只叫了小名、昵称的，补全成真名（小名写进"称呼"或"口癖"那一栏）；没叫名字的，照这个世界的起名习惯起一个。不跟这些名字重：${taken.slice(0, 80).join('、') || '（无）'}。
- 照下面的格式写一个 <NPC_PROFILE> 块。除了格式里的那些栏，另加一栏"与${who}关系："，写她跟 ${who} 怎么认识的、多熟、平时怎么来往。
- "与{{user}}关系"这一栏照消息里说的写：多半是还没见过 ${u}，或者只听 ${who} 说起过；消息里说了他们认识的照消息写。
${body ? `- 是女的话，这张卡对新出场的女人有规定，她的岁数、身高、身材、阴毛、发型、起名照它来（规定里要挑一型的，照她的身份和性格挑一型），视觉档案表里身材那几栏跟它对上：\n${body}\n` : ''}${attitude ? `- 是女的话，这张卡对新出场的女人"她怎么对 ${u}"有规定，写进性格和"与{{user}}关系"里（她见到 ${u} 以后照这个来）：\n${clip(attitude, 600)}\n` : ''}- 只交回这一个 <NPC_PROFILE> 块，前后不写别的字，不写消息。

${rules}`;
}
