// 0.26（代理 A）：暗格楼主发帖跑起来的那一路——"让他发帖"的弹窗、他在聊天里直接说"发一帖"、写帖子、截图、存帖子、
// 排进画图队列、记事件、把帖子卡片丢进聊天。规矩和给模型看的那几段在 lib/dark-offer.js。
// index.js 只留几行调用，用到 index.js 里的东西从 deps 传进来（见 setup）。
//
// 接口（index.js 和别人会调的）：
//   setup(deps)                                     deps 见下面 setup 的注释
//   openOfferModal({ thread? , groupId? })          "让他发帖"的弹窗：从楼主私聊页（thread=楼主名）或有他的群（groupId）点开
//   beforeSend(chatId, { thread?, groupId?, text }) 他在私聊 / 群里发一句之前调：是不是叫楼主发帖（是的话记下这一回合），楼主知不知道他是她男人
//                                                   返回 true = 这一句是叫楼主发帖（D 的"要照片"就不再算这一句）
//   groupTurnNote(chatId, groupId) → ''|一段      群聊回合的提示词里加的那一段（私聊的那一段由 lib/dark-op.js 的 turnNote 读）
//   afterReply(chatId, { thread?, groupId? })       手机回合回完：这一回合是叫楼主发帖的，就在后台把帖子写出来
//   runOffer({ chatId, op, women, ask, showFace, place }) → Promise<post[]>   直接发（弹窗、说话两条路都走它）
//   isRunning(chatId)                               这个聊天正在写楼主的帖

import * as State from './state.js';
import * as Journal from './journal.js';
import * as ChatShot from './chat-shot.js';
import * as DarkDraw from './dark-draw.js';
import * as Clock from './clock.js';
import * as Offer from './dark-offer.js';
import { isDarkOp, opNick, opKnowsHere } from './dark-facts.js';
import * as NetRace from './net-race.js';   // 楼主的族裔：联系人上没有时照记过的（代号 X）
import { recordRound, womenIn } from './dark-series.js';
import { generateOfferPost } from './darkforum-api.js';
import { storyHooks } from './dark-story.js';
import { escapeHtml } from './util.js';
import { icon } from './icons.js';
import { cut } from './text-safe.js';
import * as Regulars from './regulars.js';   // 他关注了这个楼主：发了新帖放一条通知（代号 F）
import * as ShotMask from './shot-mask.js';  // 截图正文里的真名、小名盖黑条（代号 Z）

/**
 * deps = {
 *   chatId() → 当前聊天；userName() → 他的名字；darkName() → 卡里这个论坛叫什么；
 *   groupsHere(chatId) → [{ id, name, members: [{ name, contact }] }]（这个聊天里看得到的群，成员是作数的）；
 *   darkForumEntry() → Promise<{ name, rules }>；darkWomanInfo(chatId, name) → { name, profile }；darkNick(chatId) → 他在暗格上的网名；
 *   familyOf(name) → 家族名或 ''；modalHost() → 弹窗挂在哪；rerender()；toast(kind, msg)；
 *   isHere(chatId, placeKey) → 他现在是不是正开着这个对话（'sms:名' | 'group:id'）
 *   profileText(name) → 这个人的档案原文（截图盖黑条时读她"称呼"栏里对他的叫法，代号 Z；没给就只用聊天里出现过的）
 * }
 */
let deps = null;
export function setup(d) { deps = d; }

const running = new Set();
export const isRunning = (chatId) => running.has(chatId);
const keyOf = (place) => (place.kind === 'group' ? `group:${place.id}` : place.id);
const say = (kind, msg) => { try { deps?.toast?.(kind, msg); } catch { /* 没有 toastr */ } };

function turns(cs) {
    if (!cs.darkOfferTurn || typeof cs.darkOfferTurn !== 'object') cs.darkOfferTurn = {};
    return cs.darkOfferTurn;
}
function opsIn(group) { return (group?.members || []).filter(m => isDarkOp(m.contact)); }

// ─────────────────────────── 说话这条路 ───────────────────────────

/** 他发一句之前调。见文件开头。 */
export function beforeSend(chatId, { thread = '', groupId = '', text = '' } = {}) {
    if (!deps) return false;
    const cs = State.getChatState(chatId);
    const groups = deps.groupsHere(chatId);
    const userName = deps.userName();
    let changed = false;
    if (groupId) {
        const g = groups.find(x => x.id === groupId);
        const ops = opsIn(g);
        // 楼主进了有固定女角色的群：知道群主是她男人了
        for (const m of ops) if (Offer.syncKnows({ c: m.contact, cs, groups: [g], userName }).changed) changed = true;
        const key = `group:${groupId}`;
        // v28-U2 对方刚说过要发帖、他回一句"发吧"也算（只看群里暗格楼主说的）
        const opSaid = Offer.theirLast((cs.groupThreads?.[groupId] || []).filter(m => m?.me || ops.some(o => o.name === m?.from)));
        const ask = ops.length && (Offer.isOfferAsk(text) || Offer.isOfferFollowUp(text, opSaid));
        if (!ask) { if (turns(cs)[key]) { delete turns(cs)[key]; changed = true; } if (changed) State.save(); return false; }
        const op = ops.find(m => text.includes(m.name) || text.includes(opNick(m.contact))) || ops[0];
        const cands = Offer.offerCandidates({ c: op.contact, cs, groups, groupId });
        let women = Offer.womenFromText(text, cands);
        // 只说了"她"（不是她们、她俩）：只发一个（排在前面的是他发过的）
        if (!women.length && /她(?!们|俩)/.test(text)) women = cands.slice(0, 1).map(w => w.name);
        if (!women.length) { const here = cands.filter(w => w.inGroup); women = (here.length && here.length <= 2 ? here : cands.slice(0, 1)).map(w => w.name); }
        if (!women.length) { State.save(); return false; }
        const members = g.members.map(m => m.name);
        turns(cs)[key] = {
            op: op.name, women, ask: cut(text, 200), showFace: wantsFace(text), at: Date.now(), fired: false,
            note: Offer.groupOfferNote({ op: op.name, women, ask: text, userName, members }),
        };
        State.save();
        return true;
    }
    const c = State.findContact(thread);
    if (!isDarkOp(c)) return false;
    if (Offer.syncKnows({ c, cs, groups, text, userName }).changed) changed = true;
    if (!Offer.isOfferAsk(text) && !Offer.isOfferFollowUp(text, Offer.theirLast(cs.threads?.[c.name]))) { delete turns(cs)[c.name]; State.save(); return false; }   // v28-U2 "发吧"接着他刚说的
    const cands = Offer.offerCandidates({ c, cs, groups });
    let women = Offer.womenFromText(text, cands);
    if (!women.length) { const first = c.netData?.woman; women = [cands.some(w => w.name === first) ? first : cands[0]?.name].filter(Boolean); }
    if (!women.length) { State.save(); return false; }
    turns(cs)[c.name] = {
        op: c.name, women, ask: cut(text, 200), showFace: wantsFace(text), at: Date.now(), fired: false,
        note: Offer.dmOfferNote({ c, women, ask: text, userName, knows: opKnowsHere(cs, c) }),
    };
    State.save();
    return true;
}
const wantsFace = (t) => /露脸|不打码|别打码/.test(t) && !/(不|别|不要)露脸/.test(t);

/** 群聊回合的提示词里加的那一段。 */
export function groupTurnNote(chatId, groupId) {
    const t = State.getChatState(chatId).darkOfferTurn?.[`group:${groupId}`];
    return t?.note || '';
}

/** 手机回合回完。见文件开头。 */
export function afterReply(chatId, { thread = '', groupId = '' } = {}) {
    const cs = State.getChatState(chatId);
    const key = groupId ? `group:${groupId}` : thread;
    const t = cs.darkOfferTurn?.[key];
    if (!t || t.fired) return;
    const op = State.findContact(t.op);
    if (!isDarkOp(op)) return;
    t.fired = true;      // 重新生成这一回合不再发一遍
    State.save();
    setTimeout(() => { runOffer({ chatId, op, women: t.women, ask: t.ask, showFace: t.showFace, place: groupId ? { kind: 'group', id: groupId } : { kind: 'sms', id: op.name }, quiet: true }).catch(e => console.error('[smart-phone] 楼主发帖', e)); }, 300);
}

// ─────────────────────────── 弹窗这条路 ───────────────────────────

/** "让他发帖"的弹窗。 */
export function openOfferModal({ thread = '', groupId = '' } = {}) {
    if (!deps || document.getElementById('sp-offer-modal')) return;
    const chatId = deps.chatId();
    const cs = State.getChatState(chatId);
    const groups = deps.groupsHere(chatId);
    const g = groupId ? groups.find(x => x.id === groupId) : null;
    const ops = g ? opsIn(g).map(m => m.contact) : [State.findContact(thread)].filter(isDarkOp);
    if (!ops.length) { say('info', '这里没有暗格楼主'); return; }
    let op = ops[0];
    const darkName = deps.darkName() || '暗格';
    const modal = document.createElement('div');
    modal.id = 'sp-offer-modal';
    modal.className = 'phone-forward-modal';
    const candHtml = () => {
        const cands = Offer.offerCandidates({ c: op, cs, groups, groupId });
        if (!cands.length) return `<div class="pf-cmd-empty">他还没发过谁，${g ? '群里也没有能发的女人' : '也没跟你的女人在一个群里'}<br><small>先拉他和她们进一个群</small></div>`;
        return cands.map((w) => {
            const tag = w.fresh ? `${w.inGroup ? '群里的 · ' : ''}他还没碰过，头一帖` : `他发到第 ${w.n} 回 · 接着发第 ${w.n + 1} 回`;
            return `<label class="sp-offer-row"><input type="checkbox" class="sp-offer-w" value="${escapeHtml(w.name)}"${!g && w.name === op.netData?.woman ? ' checked' : ''}><b>${escapeHtml(w.name)}</b><small>${escapeHtml(tag)}${w.others.length ? ` · ${escapeHtml(w.others.join('、'))} 也发过她` : ''}</small></label>`;
        }).join('');
    };
    modal.innerHTML = `
        <div class="phone-forward-card">
            <div class="phone-forward-header"><span>让${ops.length > 1 ? '楼主' : ` ${escapeHtml(op.name)} `}在${escapeHtml(darkName)}发帖</span><button type="button" class="phone-forward-close">${icon('close', 18)}</button></div>
            <div class="phone-forward-body">
                ${ops.length > 1 ? `<div class="pf-cmd-section-label">让谁发</div><select id="sp-offer-op" class="phone-select">${ops.map(c => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}（${escapeHtml(opNick(c))}）</option>`).join('')}</select>` : ''}
                <div class="pf-cmd-section-label">发谁（可以多选；一帖最多两个，选三个以上连着发几帖）</div>
                <div id="sp-offer-list" class="sp-offer-list">${candHtml()}</div>
                <label class="sp-offer-row"><input type="checkbox" id="sp-offer-face"> 露脸（不勾就是眼睛打黑条）</label>
                <div class="pf-cmd-section-label">一句要求（可以不写）</div>
                <textarea id="sp-offer-ask" class="pf-textarea" rows="2" maxlength="200" placeholder="比如：这回写她在群里那副嘴硬的样子"></textarea>
            </div>
            <div class="phone-forward-footer">
                <button type="button" class="phone-forward-cancel">取消</button>
                <button type="button" class="phone-forward-submit">叫他发</button>
            </div>
        </div>`;
    (deps.modalHost() || document.body).appendChild(modal);
    const close = () => modal.remove();
    modal.querySelector('.phone-forward-close').addEventListener('click', close);
    modal.querySelector('.phone-forward-cancel').addEventListener('click', close);
    modal.querySelector('#sp-offer-op')?.addEventListener('change', (e) => { op = ops.find(c => c.name === e.target.value) || op; modal.querySelector('#sp-offer-list').innerHTML = candHtml(); });
    modal.querySelector('.phone-forward-submit').addEventListener('click', async () => {
        const women = [...modal.querySelectorAll('.sp-offer-w:checked')].map(x => x.value);
        if (!women.length) { say('warning', '选一个要发的人'); return; }
        const ask = modal.querySelector('#sp-offer-ask').value.trim();
        const showFace = !!modal.querySelector('#sp-offer-face').checked;
        close();
        const place = g ? { kind: 'group', id: g.id } : { kind: 'sms', id: op.name };
        // 聊天里先留一条他叫楼主发帖的话（跟"让她发帖"一样）
        const time = Clock.hhmm(cs);
        // 写成他会打的一句话（楼主截图时这一条也可能被截进去，不写成"[叫他发帖]"那种按钮字）；论坛名照卡里的叫法
        const fname = (await deps.darkForumEntry().catch(() => null))?.name || darkName;
        const line = { type: 'text', content: `把${women.join('、')}发${fname}上去${showFace ? '，露脸' : ''}${ask ? `，${ask}` : ''}`, time, me: true };
        if (g) State.appendGroupMessages(chatId, g.id, [{ ...line, from: deps.userName() }]);
        else { State.activateChatThread(chatId, op.name); State.appendMessages(chatId, [{ ...line, from: op.name }]); }
        State.save();
        deps.rerender();
        runOffer({ chatId, op, women, ask, showFace, place }).catch(e => console.error('[smart-phone] 楼主发帖', e));
    });
}

// ─────────────────────────── 写帖子 ───────────────────────────

/** 这一帖前面的聊天截图（P 的 chat-shot；画不出来返回 []，帖子照发）。 */
async function makeShots({ cs, post, op, place, groupName, memberCount, userName }) {
    const picks = (post.shotPicks || []).filter(p => p && Number(p.from) > 0);
    if (!picks.length) return [];
    // 备注：模型给的 + 楼主档案里记的叫法；截图里不露真名
    const names = { ...(post.shotNames || {}) };
    for (const w of (op.netData?.women || [])) if (w?.name && w.call && !names[w.name]) names[w.name] = w.call;
    const hus = (op.netData?.women || []).map(w => w?.husband).find(Boolean);
    if (!names[userName]) names[userName] = hus || '她男人';
    for (const w of womenIn(post)) if (!names[w]) names[w] = '她';
    // 楼主自己的真名也不露：群名常是"他的名字、她的名字"（拉她进群时默认起的），标题里换成他的网名（Q1）
    if (!names[op.name]) names[op.name] = opNick(op) || '我';
    const hide =(s) => { let t = String(s || ''); for (const [real, shown] of Object.entries(names)) if (real && real.length >= 2) t = t.split(real).join(shown); return t; };
    // 代号 Z：消息正文里的真名、小名画黑条（lib/shot-mask.js）——他的名字和别人对他的小名（聊天里出现过的、她们档案"称呼"栏里写的）、
    // 楼主的真名、截图里出现的女人和群里别的人的名字
    const calls = new Set(Offer.petNamesOf(cs, userName));
    const callsOf = (name) => { try { for (const w of ShotMask.callsInProfile(deps?.profileText?.(name) || '', userName)) calls.add(w); } catch { /* 读不到档案 */ } };
    const maskFor = (lines) => {
        const people = new Set([...Object.keys(names), ...womenIn(post), ...lines.map(l => l.from)].filter(n => n && n !== userName && n !== op.name));
        const women = [], others = [];
        for (const n of people) {
            const c = State.findContact(n);
            if (c?.net && c.netData?.gender === '男') others.push(n); else { women.push(n); callsOf(n); }
        }
        return ShotMask.maskWordsFor({ userName, userCalls: [...calls], op: op.name, women, others });
    };
    const out = [];
    for (const p of picks) {
        const src = p.src === 'dm' ? { thread: op.name } : (place.kind === 'group' ? { groupId: place.id } : (post._groupId ? { groupId: post._groupId } : { thread: op.name }));
        const lines = ChatShot.pickLines(cs, { ...src, from: p.from, to: p.to || p.from, user: userName });
        if (!lines.length) continue;
        // 群里别的人（不在备注里的）也不露真名
        for (const l of lines) if (l.from && l.from !== op.name && !names[l.from]) names[l.from] = `群友${Object.keys(names).length}`;
        const title = src.groupId ? hide(groupName || '群聊') : (names[userName] || '兄弟');
        try {
            const r = await ChatShot.render({ viewer: op.name, title, ...(src.groupId ? { memberCount } : {}), lines, names, maskAvatars: true, maskWords: maskFor(lines), clock: Clock.hhmm(cs), keep: { cs, ...src, by: 'op', note: `${op.name}发帖时截的`, from: p.from, to: p.to } });
            if (r?.url) out.push({ url: r.url, w: r.w, h: r.h });
        } catch (e) { console.warn('[smart-phone] 楼主帖的截图没画出来', e); }
        if (out.length >= 4) break;
    }
    return out;
}

/**
 * 叫这个楼主发帖（一个人一帖、两个人一帖、三个以上连着发几帖）。
 * @param {object} p
 * @param {string} p.chatId
 * @param {object} p.op 楼主联系人
 * @param {string[]} p.women
 * @param {string} [p.ask] 一句要求
 * @param {boolean} [p.showFace]
 * @param {{kind:'sms'|'group', id:string}} p.place 他在哪儿叫的（帖子卡片丢回这里）
 * @returns {Promise<object[]>} 发出来的帖子
 */
export async function runOffer({ chatId, op, women = [], ask = '', showFace = false, place, quiet = false }) {
    if (!deps || !isDarkOp(op) || !women.length) return [];
    if (running.has(chatId)) { say('info', `${op.name} 还在写上一帖`); return []; }
    running.add(chatId);
    const done = [];
    try {
        const cs = State.getChatState(chatId);
        const userName = deps.userName();
        const nick = opNick(op);
        const groups = deps.groupsHere(chatId);
        const g = place.kind === 'group' ? groups.find(x => x.id === place.id) : null;
        if (g) Offer.syncKnows({ c: op, cs, groups: [g], userName });
        const forum = await deps.darkForumEntry();
        const darkName = forum.name || '暗格';
        const userNick = deps.darkNick(chatId);
        const parts = Offer.pairUp(women, deps.familyOf);
        const batchId = `offer_${Date.now().toString(36)}`;
        say('info', `${op.name} 正在${darkName}上写${parts.length > 1 ? ` ${parts.length} 帖` : '帖'}…`);
        let prev = null;
        for (let k = 0; k < parts.length; k++) {
            const knows = opKnowsHere(cs, op);   // 按聊天记（代号 X）
            const picUrl = (tag) => State.getPicUrl(chatId, tag) || '';
            const plans = parts[k].map(name => Offer.womanPlan(cs, name, nick, picUrl));
            // 群聊记录：在群里叫的就是这个群；在私聊里叫的，有头一回的女人时找他跟她在一起的那个群
            const gRec = g || (plans.some(p => p.fresh) ? groups.find(x => x.members.some(m => m.name === op.name) && plans.every(p => !p.fresh || x.members.some(m => m.name === p.name))) : null);
            const groupText = gRec ? ChatShot.numbered(cs, { groupId: gRec.id, last: 60, user: userName }) : '';
            const dmText = ChatShot.numbered(cs, { thread: op.name, last: 30, user: userName });
            const dmUsable = (cs.threads?.[op.name] || []).length >= 3;
            const wantShots = !!(groupText || (dmUsable && dmText));
            const hooks = {};
            for (const p of plans) if (p.fresh) hooks[p.name] = storyHooks();
            const where = g ? `群「${g.name}」` : '私聊';
            // 他前面应要求发过的（不算连发里的上一帖，那一帖另外给）：这一帖不再从头讲群里的事，截图截别的
            const before = (cs.darkForum || []).filter(x => x?.offer && x.author === nick && x !== prev).slice(-3);
            // 楼主的族裔照他联系人上的（代号 R 的 netData.race），不跟着这回发的女人变
            // 联系人上没有的，照他帖子上记过的（cs.opRaces / 他发过的帖上的 opRace，lib/net-race.js 的 opRaceOf；代号 X 补）
            let race = String(op.netData?.race || '').trim();
            if (!race) { try { race = String(NetRace.opRaceOf(cs, nick) || '').trim(); } catch { race = ''; } }
            const head = Offer.offerHead({ nick, userName, userNick, knows, plans, k: k + 1, m: parts.length, prev, ask, wantShots, where, before })
                + (race ? `\n- 楼主是${race}（他档案里写的，不跟着这回发的女人变），他讲话、讲自己照这个来。` : '');
            const material = Offer.offerMaterial({ groupName: gRec?.name || '', groupText, dmName: userName, dmText: dmUsable ? dmText : '', prev, plans });
            const ws = plans.map(p => ({
                name: p.name, profile: deps.darkWomanInfo(chatId, p.name)?.profile || '', round: p.round, avoid: p.avoid,
                brief: (shots, offset) => Offer.womanBrief(p, { shots, offset, nick, userName, knows, hasGroup: !!groupText, hook: hooks[p.name] || null }),
            }));
            // 两人帖：同框的两张从画图插件的多人姿势里排（姿势库连不上就是每人 6 张）
            let together = [];
            if (plans.length === 2) { try { together = (await window.smartImageGen?.castShots?.('ffm', 2)) || []; } catch { together = []; } }
            const usedNames = (cs.darkForum || []).slice(-3).flatMap(x => [x.author, ...(x.replies || []).map(r => r.author)]).filter(n => n && n !== nick && !plans.some(p => p.quote?.nick === n));
            const post = await generateOfferPost({
                women: ws, poster: nick, userName, forum, head, material,
                captionBrief: Offer.captionBrief({ plans, nick, userName, knows, ask }),
                repliesBrief: Offer.repliesBrief({ plans, knows, userNick }),
                showFace, wantShots, wantHow: plans.some(p => p.fresh), usedNames, time: Clock.hhmm(cs), together,
            });
            if (!post) { say('warning', `${op.name} 这一帖没写出来（看看手机 API 设置，或者再叫他发一次）`); break; }
            post.stamp = Clock.stamp(cs);
            if (race) post.opRace = race;
            // 漏出来的真名换掉（截图不动：截图是原话）
            {
                const calls = Object.fromEntries((op.netData?.women || []).filter(w => w?.name).map(w => [w.name, w.call || '她']));
                const map = { [op.name]: nick, [userName]: '这兄弟' };
                for (const pet of Offer.petNamesOf(cs, userName)) map[pet] = '老公';
                // 她们照他的姓叫他（"赵哥"这类）：姓去掉（网名里带的"老赵"不动）
                const sur = String(op.name || '').slice(0, 1);
                if (/[一-龥]/.test(sur) && op.name.length >= 2) for (const tail of ['哥哥', '哥', '叔', '总', '老板']) if (!nick.includes(sur + tail)) map[sur + tail] = tail;
                for (const p of plans) map[p.name] = calls[p.name] || '她';
                for (const g2 of groups) for (const m of g2.members) if (m.contact && !m.contact.net && !map[m.name]) map[m.name] = calls[m.name] || '她';
                Offer.scrubNames(post, map);
            }
            post.offer = { by: op.name, place: place.kind === 'group' ? `group:${place.id}` : `sms:${place.id}`, ask: cut(ask, 200), knows, part: [k + 1, parts.length], fresh: plans.filter(p => p.fresh).map(p => p.name),
                shotRanges: (post.shotPicks || []).filter(p => p && Number(p.from) > 0).map(p => ({ src: p.src === 'dm' ? 'dm' : 'group', from: Number(p.from), to: Number(p.to) || Number(p.from) })) };
            if (knows && userNick) post.husbandNick = userNick;
            // 头一回由头存在帖子上（她自己讲经过时照它，lib/dark-account.js）
            const fh = plans.find(p => p.fresh);
            if (fh && hooks[fh.name]) post.hook = { ...hooks[fh.name], meet: `她男人 ${userName} 拉群把她送过来的` };
            const quotes = plans.map(p => p.quote).filter(Boolean).map(q => ({ woman: q.woman, nick: q.nick, postId: q.postId, title: q.title, n: q.n, thumb: q.thumb }));
            if (quotes.length) post.quotes = quotes;
            if (gRec && !g) post._groupId = gRec.id;
            post.chatShots = await makeShots({ cs, post, op, place: g ? place : { kind: 'sms', id: op.name }, groupName: gRec?.name || '', memberCount: gRec?.members.length || 0, userName });
            delete post._groupId;
            const sayLine = post.say;
            delete post.say; delete post.shotPicks; delete post.shotNames;
            if (!Array.isArray(cs.darkForum)) cs.darkForum = [];
            cs.darkForum.push(post);
            for (const w of womenIn(post)) recordRound(cs, w, nick, post.rounds?.[w] || 1);
            try { Regulars.notePosted(cs, post, 'dark'); } catch (e) { console.warn('[smart-phone] 关注通知', e); }
            State.save();
            // 连发几帖是一批：第三个参数留着"这一批是哪一批、这是不是最后一帖"（代号 B 定了字段名以后照它改；现在 B 只认 front，多给的不碍事）
            try { DarkDraw.enqueuePost(chatId, post.id, { batch: batchId, last: k === parts.length - 1 }); } catch (e) { console.warn('[smart-phone] 排画图队列', e); }
            dropCard({ chatId, cs, op, post, place, darkName, line: sayLine, userName, groupMembers: g ? g.members.map(m => m.name) : [] });
            done.push(post);
            prev = post;
        }
        // 连发几帖中途有一帖没写出来（break 了，最后一帖的 last 没给到）：写好的那几帖不再干等 HOLD_IDLE_MS，马上一起编、开始画（Q1）
        if (done.length < parts.length) { try { DarkDraw.closeBatch(chatId, batchId); } catch { /* 不要紧 */ } }
        if (done.length) {
            if (!cs.threadNotes || typeof cs.threadNotes !== 'object') cs.threadNotes = {};
            const members = g ? g.members.map(m => m.name) : [];
            cs.threadNotes[g ? g.id : op.name] = { left: 3, text: Offer.afterNote({ op: op.name, posts: done, userName, inGroup: !!g, members }) };
            State.save();
            say('success', `${op.name} 在${darkName}发好了 ${done.length} 帖`);
        }
    } finally {
        running.delete(chatId);
        try { deps.rerender(); } catch { /* 界面没开 */ }
    }
    return done;
}

/** 帖子卡片丢进他叫楼主发帖的那个对话里，记一条事件。 */
function dropCard({ chatId, cs, op, post, place, darkName, line, userName, groupMembers = [] }) {
    const forward = {
        platform: 'dark', postId: post.id, pfName: darkName, author: post.author,
        title: cut(post.title || '', 60), snippet: cut(String(post.content || '').replace(/\s+/g, ' '), 70), thumb: '', n: (post.images || []).length,
    };
    const msg = { from: op.name, type: 'text', content: line || '', time: Clock.hhmm(cs), me: false, forward };
    const nick = opNick(op);
    if (place.kind === 'group') {
        State.appendGroupMessages(chatId, place.id, [msg]);
        // 群里的人都看见了：记成"转进群"那一类，帖子里的她就知道自己被发上去了（lib/dark-group.js 的 sawPosts 认这一类）
        Journal.log(chatId, { kind: 'forward', who: groupMembers, venue: `group:${place.id}`, ref: `post:dark:${post.id}`, text: `${Offer.journalText({ userName, op: op.name, nick, post, where: '群里' })}；帖子卡片丢在了群里，群里的人都看见了` });
    } else {
        State.activateChatThread(chatId, op.name);
        State.appendMessages(chatId, [msg]);
        Journal.log(chatId, { kind: 'dark', who: [op.name], venue: `sms:${op.name}`, ref: `post:dark:${post.id}`, text: Offer.journalText({ userName, op: op.name, nick, post, where: '私聊' }) });
    }
    State.save();
}
