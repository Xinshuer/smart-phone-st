// 当面相处接进插件的那几处（v28-U8）。规矩和文字在 meet.js（纯函数），他自己的形象在 self-look.js；
// index.js 里每处只留一两行调用：
//   · handleSendSMS：sendPlan（这一句是"我来了"/当面中途/"我走了"）→ requestText（发出去的那一楼）
//   · onPromptReady：isMeetTurn → buildPrompt（当面那一回合整份提示词换成当面的写法）
//   · onMessageReceived：afterParse（MEET 换成要存的消息、到了就往前走路上的时间、开始当面）→ afterAppend（他走了：结束、留"见过面"）
//   · 聊天页上方"离开"按钮：leaveNow
//   · 他自己的形象：selfEntry / ensureSelfLook / genSelfRef / lockSelf / editSelf / userLookForImageGen
// index.js 里拿不到的几样（人物那一段、索引、群成员、重画）由 setup 传进来。

import { getContext } from '../../../../extensions.js';
import * as State from './state.js';
import * as Clock from './clock.js';
import * as ClockHook from './clock-hook.js';
import * as Meet from './meet.js';
import * as SelfLook from './self-look.js';
import * as Protocol from './protocol.js';
import * as PhonePrompt from './phone-prompt.js';
import * as LiveStyle from './live-style.js';
import * as Story from './story-link.js';
import * as ReachOut from './reach-out.js';
import * as Backstage from './backstage.js';
import * as WB from './worldbook.js';
import { npcProfileRules } from './npc-profile-rules.js';

let D = {
    castBlock: async () => '',              // index.js 的 phoneCastBlock
    journalForTurn: () => '',               // index.js 的 journalForTurn
    isGroup: (tid) => /^grp_/.test(String(tid || '')),
    findGroup: (id) => State.findGroup(id),
    groupMembers: (g) => State.resolveGroupMembers(g).filter(m => !m.isDeleted),   // [{ nameSnapshot, contact }]
    rerender: () => {},
    refImageInUse: () => false,
};
export function setup(deps = {}) { D = { ...D, ...deps }; }

const chatIdNow = () => getContext().chatId || 'default';
const csOf = (chatId) => State.getChatState(chatId || chatIdNow());
const userNameNow = () => getContext().name1 || '他';
// 带姿势表的回合：在做爱、口交这一类（表很长，12-21 实测一回四万字，只在这种回合带，带也截到 8000 字）
const LEWD_NOW = /操|肏|插|射|高潮|鸡巴|小穴|舔|做爱|内射|屁眼|逼|含|骑|口交|乳交|后入|体位|姿势/;
const PICGUIDE_MAX = 8000;

function threadMsgs(cs, thread) {
    return (D.isGroup(thread) ? cs.groupThreads?.[thread] : cs.threads?.[thread]) || [];
}
function membersHere(thread, chatId) {
    const g = D.findGroup(thread);
    return g ? D.groupMembers(g, chatId) : [];
}

// ───── 他发的那一句 ─────

/**
 * 他在手机上发一句之前：这一句是不是"我来了"（arrive）、当面中途（with）、要走了（leave）。都不是返回 null（照常发短信）。
 * 认出"我来了"的时候把路上要走多久先记在 cs.meetArrive（回话里认了他到了才真的往前走时间）。
 */
export function sendPlan(chatId, thread, text, { forward = false, relay = false, sticker = false } = {}) {
    const cs = csOf(chatId);
    if (!text || forward || relay || sticker) return null;   // 转发、表情包照旧走手机
    const m = Meet.active(cs, thread);
    if (m) return { state: Meet.leaveHint(text) ? 'leave' : 'with', meet: m };
    const isGroup = D.isGroup(thread);
    let people = [];
    if (isGroup) {
        const ms = membersHere(thread, chatId);
        // 群里有网上认识的人（他们不在这个故事里，不知道住哪儿）：不算当面
        if (!ms.length || ms.some(x => x.contact?.net)) return null;
        people = ms.map(x => x.nameSnapshot);
    } else {
        const c = State.findContact(thread);
        if (!c || c.net) return null;
        people = [thread];
    }
    const recent = threadMsgs(cs, thread).slice(-7, -1).map(x => String(x?.content || ''));
    const hint = Meet.arrivalHint(text, { recent });
    if (!hint) return null;
    const contacts = people.map(n => State.findContact(n)).filter(Boolean).map(ClockHook.withText);
    Clock.guessHome(cs, (State.load().contacts || []).filter(c => c && !c.net).slice(0, 40).map(ClockHook.withText));
    let trip = null;
    for (const c of contacts) { const t = Meet.travel(cs, c); if (!trip || t.minutes > trip.minutes) trip = t; }
    cs.meetArrive = { thread, hint, said: String(text).slice(0, 60), at: Clock.stamp(cs), ...(trip || { minutes: 30, far: false, from: '', to: '' }) };
    State.save();
    // 他自己的形象还是默认的：趁她写回话的工夫照卡里写一份（场景图画到他时用）
    ensureSelfLook().catch(() => {});
    return { state: 'arrive', hint, trip };
}

/** 发出去的那一楼：楼层里显示的一行 + 看不见的当面指令。 */
export function requestText(plan, { thread, time, text, groupName = '' }) {
    const isGroup = D.isGroup(thread);
    const ooc = Protocol.makeRequestSafe(Protocol.buildMeetOOC({ targetName: thread, time, userText: text, isGroup, groupName, state: plan.state }));
    const label = Story.requestFloorLabel({ kind: isGroup ? 'group' : 'sms', target: thread, group: groupName, text, meet: plan.state });
    return `${label} <Request: ${ooc}>`;
}

// ───── 提示词 ─────

/** 这一回合是不是当面相处的回合（他发的那一楼带着当面指令）。 */
export function isMeetTurn(userFloorMes) {
    const req = Story.parsePhoneRequest(userFloorMes);
    return req?.meet ? req : null;
}

/**
 * 当面那一回合的整份提示词（换掉 eventData.chat）。
 * @param {object} o
 * @param {object} o.req parsePhoneRequest 的结果（带 meet）
 * @param {string} o.thread 这一回合的对话（联系人名或群 id）
 * @param {object|null} o.activeGroup index.js 组好的群成员档案 { name, members:[{name, profile}] }
 * @param {object[]} o.forList 通讯录（人物那一段"通讯录里还有"）
 * @param {number} o.userIdx 他这一楼的下标
 * @param {string} o.userMes 他这一楼的原文
 * @param {boolean} o.dryRun
 */
export async function buildPrompt({ req, thread, activeGroup = null, forList = [], userIdx = -1, userMes = '', dryRun = false } = {}) {
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const cs = csOf(chatId);
    const userName = ctx.name1 || '他';
    const isGroup = D.isGroup(thread);
    const group = isGroup ? D.findGroup(thread) : null;
    const groupName = group?.name || req.group || '';
    const people = isGroup ? membersHere(thread, chatId).map(m => m.nameSnapshot) : [thread];
    const name = isGroup ? groupName : thread;
    const arrive = req.meetState === 'arrive';
    const leave = req.meetState === 'leave';
    const m = Meet.active(cs, thread);
    let note = '';
    if (arrive) {
        const ma = cs.meetArrive?.thread === thread ? cs.meetArrive : null;
        // 同一楼重新生成：已经到了（时间已经往前走过），不再往后算
        const already = !!(m && m.floor === userIdx);
        const trip = ma || (m ? { minutes: m.travel || 0, far: false, from: '', to: '' } : null);
        const future = already ? cs : Meet.csAt(cs, trip?.minutes || 0);
        const doing = people.slice(0, 6).map((n) => { const c = State.findContact(n); return c ? Clock.routineLine(future, ClockHook.withText(c)) : ''; }).filter(Boolean);
        note = Meet.arrivalNote({ userName, name, said: req.text, hint: ma?.hint || (m ? 'place' : 'bare'), trip, arriveText: Clock.now(future).text, doing, group: isGroup });
    } else {
        const nowSt = Clock.stamp(cs);
        const msgs = threadMsgs(cs, thread);
        // 上一回合（他这一句之前最后一条不是他发的、带时间的）
        let lastSt = null;
        for (let i = msgs.length - 1; i >= 0; i--) { const x = msgs[i]; if (x && !x.me && typeof x.stamp === 'number') { lastSt = x.stamp; break; } }
        note = Meet.turnNote({ userName, nowText: Clock.now(cs).text, sinceMin: m ? nowSt - (m.since || nowSt) : 0, gapMin: lastSt != null ? Math.max(0, nowSt - lastSt) : 0, leave, place: m?.place || '', group: isGroup });
    }
    // 亲热的回合：写场景图 tag 的姿势表（电脑上的姿势库，跟要照片的回合一样取）
    let picGuide = '';
    if (!dryRun && LEWD_NOW.test(req.text || '') && window.smartImageGen?.picGuide) {
        try { const g = await window.smartImageGen.picGuide({ text: req.text || '', recent: '', thread: isGroup ? 'group' : 'sms' }); if (g?.text) picGuide = g.text.length > PICGUIDE_MAX ? `${g.text.slice(0, PICGUIDE_MAX)}\n……` : g.text; } catch { /* 取不到就不带 */ }
    }
    const cast = await D.castBlock({ req, activeGroup, forList, userName, chatId });
    const extras = [...ReachOut.promptItems(cs, { thread, userName, groupName }), ...Meet.promptItems(cs, { thread, userName })].sort((a, b) => a.floorAt - b.floorAt);
    const built = PhonePrompt.buildPhoneTurnPrompt({
        floors: ctx.chat || [], currentIdx: userIdx, request: userMes,
        jailbreak: LiveStyle.PLAIN_JAILBREAK,
        head: Meet.head({ userName, group: isGroup }),
        clock: ClockHook.phoneLine(chatId),
        timeNote: note,
        gapMark: ClockHook.gapMark(chatId),
        cast,
        protocol: `${Meet.protocol({ name, members: isGroup ? people : null, arrive, npcRules: npcProfileRules(), userName })}${picGuide ? `\n\n## 写场景图 tag 用得上的表\n${picGuide}` : ''}`,
        style: Meet.style({ userName, group: isGroup }),
        currentTid: thread, currentGroupName: groupName, userName,
        memory: D.journalForTurn(req, chatId, group, userIdx),
        extras,
        meetNow: true,
    });
    return built;
}

// ───── 回话回来 ─────

/**
 * 解析出来的回话里有当面的一回合：换成要存进对话的消息（私聊放进 parsed.sms，群放进 parsed.group），
 * 他刚到的那一回合往前走路上的时间、开始当面、前面加一条"你到了她那儿"。不是当面的回合返回 null、什么都不动。
 * @returns {{thread, isGroup, leave:boolean, meet:object, started:boolean}|null}
 */
export function afterParse(parsed, { chatId, thread, userMes = '', userIdx = -1 } = {}) {
    const req = Story.parsePhoneRequest(userMes);
    if (!parsed || !req?.meet || !thread) return null;
    const cs = csOf(chatId);
    const isGroup = D.isGroup(thread);
    let m = Meet.active(cs, thread);
    // 当面中途模型照短信的样子回了：短信的字当成她当面说的话（没有场景图）
    if (!parsed.meet?.length && m && req.meetState !== 'arrive') {
        const src = (isGroup ? parsed.group : parsed.sms) || [];
        const says = src.filter(x => !x.me && String(x.content || '').trim()).map(x => ({ from: x.from, text: x.content }));
        if (says.length) parsed.meet = [{ from: isGroup ? (D.findGroup(thread)?.name || '') : thread, place: m.place || '', scene: '', pic: src.find(x => x.pic)?.pic || null, subjects: [], says, time: '', arrive: false }];
        console.warn('[smart-phone] 当面的回合模型回成了短信，按她当面说的话收');
    }
    if (!parsed.meet?.length) {
        if (req.meetState === 'arrive') { delete cs.meetArrive; console.log('[smart-phone] 他说的"我来了"模型没当成到了，照短信收'); }
        return null;
    }
    let started = false;
    const group = isGroup ? D.findGroup(thread) : null;
    const groupName = group?.name || req.group || '';
    if (req.meetState === 'arrive' && !(m && m.floor === userIdx)) {
        // 跟别人正当面着：那边先结束
        if (cs.meet && cs.meet.thread !== thread) endWithDivider(chatId, cs.meet.thread);
        const ma = cs.meetArrive?.thread === thread ? cs.meetArrive : null;
        const minutes = ma?.minutes ?? 30;
        Clock.tick(cs, minutes);
        const people = isGroup ? membersHere(thread, chatId).filter(x => !x.contact?.net).map(x => x.nameSnapshot) : [thread];
        m = Meet.start(cs, { thread, group: isGroup, people, place: parsed.meet[0].place, at: Clock.stamp(cs), floor: userIdx, travel: minutes });
        delete cs.meetArrive;
        started = true;
        // 他要的东西、作息照到的时候算；他自己的形象还是默认的话，照卡里写一份（后台，不等）
        ensureSelfLook().catch(() => {});
    } else if (req.meetState === 'leave' && !m) {
        m = reopen(cs, thread);   // 他走的那一回合重新生成：把刚结束的那次接回来
    }
    if (!m) return null;
    const place = parsed.meet.map(x => x.place).filter(Boolean).pop();
    if (place) m.place = place;
    const msgs = parsed.meet.flatMap(x => Meet.toMessages(x, { thread, group: isGroup, groupName, members: m.people || [], meetId: m.id }));
    if (started || !threadMsgs(cs, thread).some(x => x?.type === 'meet-start' && x.meet === m.id)) {
        const dv = Meet.divider(cs, 'meet-start', { thread: isGroup ? (m.people?.[0] || '') : thread, place: m.place, at: Clock.stamp(cs), floorAt: Math.max(0, userIdx + 1), meetId: m.id, who: isGroup ? groupName : thread });
        if (isGroup) Object.assign(dv, { group: groupName, kind: 'gmsg' });
        msgs.unshift(dv);
    }
    if (isGroup) parsed.group = msgs; else parsed.sms = msgs;
    State.save();
    return { thread, isGroup, leave: req.meetState === 'leave', meet: m, started };
}

/** 回话的消息存进去以后：他这一句是要走的，结束当面、留一条"见过面"。 */
export function afterAppend(chatId, info) {
    if (!info?.leave) return;
    endWithDivider(chatId, info.thread);
}

/** 结束当面并在那个对话里留一条"见过面"（离开按钮、他说"我走了"、调时间调过头、跑去找别人）。 */
export function endWithDivider(chatId, thread) {
    const cs = csOf(chatId);
    const m = Meet.active(cs, thread);
    if (!m) return null;
    const at = Clock.stamp(cs);
    const rec = Meet.end(cs, { at });
    const isGroup = D.isGroup(thread);
    const g = isGroup ? D.findGroup(thread) : null;
    const dv = Meet.divider(cs, 'meet-end', { thread: isGroup ? (rec.people?.[0] || '') : thread, place: rec.place, since: rec.since, at, floorAt: (getContext().chat || []).length, meetId: rec.id });
    if (isGroup) { Object.assign(dv, { group: g?.name || '', kind: 'gmsg' }); State.appendGroupMessages(chatId, thread, [dv]); }
    else State.appendMessages(chatId, [dv]);
    State.save();
    return rec;
}

/** 他走的那一回合重新生成：刚结束的那次接回来，"见过面"那一条拿掉。 */
function reopen(cs, thread) {
    const last = (cs.meetLog || [])[cs.meetLog.length - 1];
    if (!last || last.thread !== thread || cs.meet) return null;
    const msgs = threadMsgs(cs, thread);
    const i = msgs.findLastIndex(x => x?.type === 'meet-end' && x.meet === last.id);
    if (i >= 0) msgs.splice(i, 1);
    cs.meetLog.pop();
    cs.meet = { id: last.id, thread, group: !!last.group, people: last.people || [thread], place: last.place || '', since: last.since, floor: -1, travel: 0 };
    return cs.meet;
}

/** 聊天页上方"离开"。 */
export function leaveNow(thread) {
    const chatId = chatIdNow();
    const rec = endWithDivider(chatId, thread);
    if (rec) { try { toastr.info('你离开了，接下来又是在手机上聊'); } catch { /* node */ } }
    D.rerender();
    return rec;
}

/** 时间一下往后调了很久（8 小时以上）：两个人不可能一直待着，当面结束。 */
export function onClockJump(cs, from, to) {
    try {
        if (!cs?.meet || !(to - from >= 480)) return;
        const chats = State.load().chats || {};
        const chatId = Object.keys(chats).find(k => chats[k] === cs);
        if (chatId) { endWithDivider(chatId, cs.meet.thread); setTimeout(() => D.rerender(), 0); }
    } catch (e) { console.warn('[smart-phone] 调时间后结束当面没成', e); }
}

// ───── 他自己的形象 ─────

let _ensuring = null;
/** 这张卡的那一份（没有就建一份默认的）。 */
export function selfEntry() {
    const ctx = getContext();
    const ch = ctx.characters?.[ctx.characterId] || {};
    const persona = String(ctx.powerUserSettings?.persona_description || '');
    const guess = SelfLook.guessBasics(SelfLook.cardLines({ persona, card: [ch.description, ch.scenario].join('\n'), userName: ctx.name1 || '' }));
    const e = SelfLook.entryOf(State.load(), SelfLook.cardKey(ctx), { userName: ctx.name1 || '', create: true, guess });
    return e;
}

/** 默认的那一份：照卡里写他的字让模型写成长相 tag（每张卡只自动写一次；界面上"照卡里重新写"再写）。 */
export async function ensureSelfLook({ force = false } = {}) {
    const e = selfEntry();
    if (!force && (e.src !== 'default' || e.tried)) return e;
    if (_ensuring) return _ensuring;
    _ensuring = (async () => {
        try {
            const ctx = getContext();
            const fill = (t) => { try { return ctx.substituteParams ? ctx.substituteParams(String(t || '')) : String(t || ''); } catch { return String(t || ''); } };
            let world = '';
            try { const entries = await WB.getEffectiveWorldContextEntries(State.getWorldContext()); if (entries.length) world = await WB.fetchWorldContextText(entries, { maxCharsPerEntry: 3000 }); } catch { /* 没有世界书 */ }
            const ch = ctx.characters?.[ctx.characterId] || {};
            const persona = fill(ctx.powerUserSettings?.persona_description || '');
            const src = SelfLook.cardLines({ persona, world, card: [ch.description, ch.scenario].join('\n'), userName: ctx.name1 || '' });
            const basics = SelfLook.guessBasics(src);
            e.tried = true;
            if (basics.age) e.age = basics.age;
            if (basics.race && e.src === 'default') e.race = basics.race;
            const material = { ...(src.persona ? { 他的人设: src.persona } : {}), ...(src.lines.length ? { 卡里写他的几句: src.lines.join('\n') } : {}) };
            if (!Object.keys(material).length) { State.save(); return e; }
            const r = await Backstage.write({ chatId: ctx.chatId || 'default', task: SelfLook.lookTask({ userName: ctx.name1 || '他', basics }), material, format: 'json', timeoutMs: 60000 });
            const got = r?.ok ? SelfLook.cleanLook(r.data) : null;
            if (got && (force || e.src === 'default')) {
                e.prompt = got.look;
                if (got.wear) e.wear = got.wear;
                if (got.race) e.race = got.race;
                e.src = 'card';
                console.log(`[smart-phone] 他的形象照卡里写好了：${got.look}｜${got.wear}｜${e.race}`);
            }
            State.save();
            return e;
        } finally { _ensuring = null; }
    })();
    return _ensuring;
}

/** 给画图插件：他这张卡、眼下这个模型下的样子。 */
export function userLookForImageGen() {
    try { return SelfLook.forImageGen(selfEntry()); } catch { return null; }
}

function selfImageInUse(url) {
    if (D.refImageInUse(url)) return true;
    return SelfLook.allAnchors(State.load()).some(a => a.referenceImage === url || Object.values(a.refs || {}).some(r => r?.image === url));
}

/** 抽一张（换一张、照原样重画）他的形象。照 index.js 的 genRefCore：记在画它的那个模型名下。 */
export async function genSelfRef() {
    if (!window.smartImageGen?.generateReferenceImage) throw new Error('请先安装并启用 smart-image-gen 扩展');
    const e = selfEntry();
    const a = e.anchor;
    const first = !a.referenceImage;
    const lost = State.refIsLost(a);
    const same = !!a.locked || lost;
    const keepLocked = !!a.locked;
    const out = await window.smartImageGen.generateReferenceImage({
        characterName: e.name || userNameNow(), anchorPrompt: e.prompt, self: true,
        existingSeed: same ? a.seed : null,
        faceSalt: same ? (a.face ?? a.seed ?? null) : (first ? 0 : null),
    });
    const { imageUrl, seed } = out || {};
    if (!imageUrl) throw new Error('没有拿到图');
    const cur = State.load().imageGen.currentModel;
    const pm = out.phoneModel || cur;
    const shown = pm === cur;
    const model = pm === 'real_auto' ? (out.model || 'real_auto') : pm;
    const replaced = a.refs?.[model]?.image || (shown ? a.referenceImage : '') || '';
    State.setRefImage(a, model, imageUrl, seed, { show: shown, face: out.faceSalt ?? null, locked: shown && keepLocked });
    State.save();
    if (replaced && replaced !== imageUrl && !selfImageInUse(replaced)) window.smartImageGen.deleteRefImage?.(replaced);
    if (!shown) { const err = new Error('画的时候换了画图模型'); err.modelSwitched = true; throw err; }
    return imageUrl;
}

/** 定下来 / 解除。 */
export function lockSelf() {
    const e = selfEntry();
    if (!e.anchor?.referenceImage) return false;
    State.setRefLocked(e.anchor, !e.anchor.locked);
    State.save();
    return !!e.anchor.locked;
}

/** 改长相 tag、衣服、族裔（界面上那几个框）。 */
export function editSelf({ prompt, wear, race } = {}) {
    const e = selfEntry();
    if (typeof prompt === 'string' && prompt.trim() && prompt.trim() !== e.prompt) { e.prompt = /^1boy\b/i.test(prompt.trim()) ? prompt.trim() : `1boy, ${prompt.trim()}`; e.src = 'edit'; }
    if (typeof wear === 'string' && wear.trim() !== e.wear) { e.wear = wear.trim(); e.src = 'edit'; }
    if (typeof race === 'string' && race.trim() && race.trim() !== e.race) { e.race = race.trim(); e.src = 'edit'; }
    State.save();
    return e;
}
