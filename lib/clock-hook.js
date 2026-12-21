// 故事时间接进插件的那几处（0.26，代号 T）。index.js 里每处只留一行调用，写法都在这里。
// 时间本身的规矩在 clock.js（纯函数），作息表在 routine.js，调时间的面板在 apps/clock-panel.js。
//
// 设置（存在插件设置里）：s.storyTime = { step }   正文每回一楼手机上的时间往后走几分钟（0 = 不走；默认 10）

import { getContext } from '../../../../extensions.js';
import * as State from './state.js';
import * as Clock from './clock.js';
import { personText } from './worldbook.js';
import { openClockPanel } from './apps/clock-panel.js';
import { isPhoneRequest } from './story-link.js';

export const STORY_STEP_DEFAULT = 10;

const chatIdNow = () => getContext().chatId || 'default';
const csOf = (chatId) => State.getChatState(chatId || chatIdNow());
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

/** 正文每回一楼往后走几分钟（设置里可以关）。 */
export function storyStep() {
    const v = State.load().storyTime?.step;
    return Number.isFinite(v) && v >= 0 ? v : STORY_STEP_DEFAULT;
}

/** 启动时调一次：登记"眼下这个聊天"、时间一走就存盘并刷新状态栏、点状态栏上的时间弹调时间的面板。 */
export function install({ phoneRoot, onChange, onPanelDone } = {}) {
    Clock.useCurrent(() => csOf());
    Clock.onAdvance(() => {
        State.save();
        try { onChange?.(); } catch (e) { console.warn('[smart-phone] 时间走了以后刷新失败', e); }
    });
    if (phoneRoot && !phoneRoot.dataset.clockBound) {
        phoneRoot.dataset.clockBound = '1';
        phoneRoot.addEventListener('click', (e) => {
            const t = e.target.closest?.('.smart-phone-time');
            if (!t) return;
            e.preventDefault();
            openClockPanel(phoneRoot.querySelector('.smart-phone-frame') || phoneRoot, { cs: csOf(), onDone: () => onPanelDone?.() });
        });
    }
}

/** 状态栏上那几个字。 */
export function statusText() { return Clock.now(csOf()).text; }

/** 联系人带上档案正文（认她在哪、做什么的要看）。 */
export function withText(c) {
    if (!c) return c;
    return { ...c, profileText: c.rawContent || personText(c.name) || '' };
}

/** 正文回了一楼：时间往后走（同一楼重新生成不重复走）；记下正文最后一楼是什么时候的（v28-U1）。 */
export function storyTick(chatId, floorIdx) {
    const step = storyStep();
    // 开场白（新聊天前面还没有他说的话）不算回了一楼
    const chat = getContext().chat || [];
    if (Number.isInteger(floorIdx) && floorIdx < chat.length && !chat.slice(0, floorIdx).some(m => m?.is_user)) return 0;
    const cs = csOf(chatId);
    const before = Clock.stamp(cs);
    const fresh = !(Number.isInteger(floorIdx) && cs.clock.storyFloor === floorIdx);
    const went = step ? Clock.storyTick(cs, floorIdx, step) : 0;
    if (fresh) {
        if (Number.isInteger(floorIdx)) cs.clock.storyFloor = floorIdx;
        cs.clock.storyStamp = Clock.stamp(cs);
        if (Number.isInteger(floorIdx)) {
            markFloor(chat[floorIdx], chatId, { force: true });
            // 他写的那一楼（正文里他说的话）记成走之前的时间
            for (let i = floorIdx - 1; i >= 0; i--) { const f = chat[i]; if (f?.is_user && !f.is_system) { markFloor(f, chatId, { at: before }); break; } }
        }
    }
    return went;
}

/**
 * 楼层上记故事时间（v28-U1）：手机回合组提示词时拿它在聊天记录里标"隔了多久"。
 * 他发的那一楼在组提示词时记（已有的不改）；她回的那一楼收到时记（force，重新生成的换成新的时间）。
 */
export function markFloor(floor, chatId, { force = false, at = null } = {}) {
    if (!floor || typeof floor !== 'object') return;
    if (!force && Number.isFinite(floor.extra?.smartPhoneStamp)) return;
    if (!floor.extra || typeof floor.extra !== 'object') floor.extra = {};
    floor.extra.smartPhoneStamp = Number.isFinite(at) ? at : Clock.stamp(csOf(chatId));
}

const isSt = (st) => typeof st === 'number' && Number.isFinite(st) && st >= 0 && st < 1e8;

/** 正文最后一楼是什么时候的：记过的用记的；还没回过正文（只有开场白）算聊天开始的时候；老聊天不知道返回 null。 */
function storyStampOf(cs) {
    if (isSt(cs?.clock?.storyStamp)) return cs.clock.storyStamp;
    const chat = getContext().chat || [];
    // 他眼下正在发的那一楼（最后一楼是他的）不算：正文还没回
    const upto = chat.length && chat[chat.length - 1]?.is_user ? chat.length - 1 : chat.length;
    const storyUser = chat.slice(0, upto).some(f => f?.is_user && !f.is_system && f.mes && !isPhoneRequest(f.mes));
    return storyUser ? null : (Clock.START.day - 1) * 1440 + Clock.START.minutes;
}
/** 正文最后那段已经是两小时以前的事了：返回 '3 小时以前' 这样的字；不是返回 ''。 */
function staleStory(cs) {
    const st = storyStampOf(cs);
    if (!isSt(st)) return '';
    const g = Clock.gapInfo(st, Clock.stamp(cs));
    if (g.min < 120) return '';
    return g.level === 3 ? (g.days >= 2 ? ` ${g.days} 天以前` : '昨天') : ` ${Clock.durText(g.min)}以前`;
}

/** 他从手机发一条：往后走一两分钟，返回 'HH:MM'（这条消息的时间）。 */
export function sendTime(chatId) {
    const cs = csOf(chatId);
    Clock.tick(cs, rnd(1, 2));
    return Clock.hhmm(cs);
}

/**
 * 收进手机的一批消息：一条一条往后走，写上 time 和 stamp。模型填的 TIME 不用（它不知道手机上走到哪了）。
 * 私聊一条一两分钟；群聊更密，零到一分钟（头一条至少一分钟）。
 */
export function stampIncoming(list, { group = false, chatId } = {}) {
    if (!Array.isArray(list) || !list.length) return;
    const cs = csOf(chatId);
    list.forEach((m, i) => {
        if (!m) return;
        Clock.tick(cs, group ? (i === 0 ? 1 : rnd(0, 1)) : rnd(1, 2));
        m.time = Clock.hhmm(cs);
        m.stamp = Clock.stamp(cs);
    });
}

/** 正文回合放在他那句前面的一行。 */
export function storyLine(chatId) {
    const cs = csOf(chatId);
    // v28-U1 他在手机上把时间往后调过：正文上一段到现在隔了多久也写上，不然正文接着上一段的钟点往下写
    const st = storyStampOf(cs);
    const g = isSt(st) ? Clock.gapInfo(st, Clock.stamp(cs)) : null;
    const gap = g && g.level >= 1 ? `正文上一段写的是${Clock.whenFull(cs, st)}前后的事，到现在${g.text}，这一段从现在这个钟点写起，人物这会儿在哪、在做什么照现在的时间。` : '';
    return `〔${Clock.promptLine(cs)}这是他手机上显示的时间。${gap}正文里写到钟点、天色、吃饭睡觉这些，照这个时间来。〕`;
}

/** 手机回合提示词开头的一行。 */
export function phoneLine(chatId) {
    return Clock.promptLine(csOf(chatId));
}

function contactsHere() {
    return (State.load().contacts || []).filter(c => c && !c.net);
}

/**
 * 这回合说话的人这会儿在干什么（给手机回合的协议里"照片的地点"那一段用）。
 * thread 是私聊的联系人名或群 id；群里取群成员（最多 8 个）。没有可写的返回 ''。
 */
export function routineBlock(chatId, { thread = '', groupMembers = null } = {}) {
    try {
        const cs = csOf(chatId);
        Clock.guessHome(cs, contactsHere().slice(0, 40).map(withText));
        const names = Array.isArray(groupMembers) && groupMembers.length ? groupMembers : (thread ? [thread] : []);
        const lines = [];
        for (const n of names.slice(0, 8)) {
            const c = State.findContact(n);
            if (!c) continue;
            const info = Clock.routineInfo(cs, withText(c));
            if (!info) continue;
            lines.push(`  · ${Clock.routineLine(cs, withText(c))}她这会儿发照片的话，地点和光线写成：${info.pic}`);
        }
        if (!lines.length) return '';
        // v28-U1 正文最后那段是好几个小时以前的事（他在手机上把时间往后调过）：此刻的情形照作息，不照正文
        const stale = staleStory(cs);
        if (stale) return `- ${Clock.promptLine(cs)}正文最后一段写的是${stale}的事，那之后手机上的时间已经往后走了；她此刻在哪、在做什么、穿着什么，照下面这几句来，不照正文最后那一段：\n${lines.join('\n')}`;
        return `- ${Clock.promptLine(cs)}正文里没写到她此刻在哪、在做什么时，照下面这几句来；正文里写到了的照正文：\n${lines.join('\n')}`;
    } catch (e) {
        console.warn('[smart-phone] 作息那一段没写成', e);
        return '';
    }
}

/**
 * v28-U1 手机回合放在他这句话前面的一段：现在几点、这个对话里上一条是什么时候谁发的、隔了多久、她（她们）这会儿在干什么。
 * 不到半小时（算接着聊）返回 ''。thread 是私聊的联系人名或群 id；members 给了（群成员的名字）就按群写。
 * 原来只有提示词最前面一行"现在是周二 08:01"，聊天记录里的消息不带日子，她就接着上一条的话头和语气往下聊（12-21 用户反馈）。
 */
export function gapNote(chatId, { thread = '', members = null, userName = '' } = {}) {
    try {
        if (!thread || thread === '__global__') return '';
        const cs = csOf(chatId);
        const group = Array.isArray(members) && members.length > 0;
        const msgs = (group ? cs.groupThreads?.[thread] : cs.threads?.[thread]) || [];
        if (!msgs.length) return '';
        const u = userName || '他';
        const nowSt = Clock.stamp(cs);
        // 他这一句是对话里最后一条他发的；上一条 = 时间在它之前、最晚的那条（后台补进来的消息按时间算，不按排在哪）
        let curI = -1;
        for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i]?.me) { curI = i; break; }
        const curSt = curI >= 0 && isSt(msgs[curI].stamp) ? msgs[curI].stamp : nowSt;
        let prev = null;
        msgs.forEach((m, i) => {
            if (i === curI || !m || !isSt(m.stamp) || m.stamp > curSt) return;
            if (!prev || m.stamp >= prev.stamp) prev = m;
        });
        if (!prev) return '';
        const g = Clock.gapInfo(prev.stamp, curSt);
        if (g.level < 1) return '';
        const who = prev.me ? u : (prev.from || '她');
        const her = group ? '群里的人' : (thread || '她');
        const lines = [];
        lines.push(`〔时间〕现在是${Clock.now(cs).text}（${u}手机上的时间）。这个${group ? '群' : '对话'}里上一条消息是${who}${Clock.whenFull(cs, prev.stamp)} 发的，到现在${g.text}。${prev.bg && !prev.me && !group ? `那是她自己找${u}发的，${u}到现在才回她。` : ''}`);
        // 这会儿各人在干什么
        Clock.guessHome(cs, contactsHere().slice(0, 40).map(withText));
        const names = group ? members : [thread];
        const doing = [];
        for (const n of names.slice(0, 8)) {
            const c = State.findContact(n);
            if (!c) continue;
            const line = Clock.routineLine(cs, withText(c));
            if (line) doing.push(line);
        }
        if (doing.length) lines.push(`- 这中间各人过各自的日子。${doing.join('')}`);
        const since = g.level === 3 ? (g.days >= 2 ? ` ${g.days} 天以前` : '昨天') : ` ${Clock.durText(g.min)}以前`;
        if (g.level === 3) {
            lines.push(`- 上面那段聊天是${since}的事。那时候聊的话题、那时候的心情和语气都已经过去了；${her}这一回是隔了${g.days >= 2 ? '好几天' : '一夜'}拿起手机回${u}这一句，不接着上一条的话头和语气往下聊，照现在的钟点和${group ? '各人' : '她'}眼下在做的事回。上回没说完的事要提，就当成${since}的事提，不当成刚才。`);
        } else if (g.level === 2) {
            lines.push(`- 上面那段聊天是${since}的事。这中间${group ? '各人' : '她'}去做了别的事，这一回是隔了几个小时再回${u}：先回他这一句，照${group ? '各人' : '她'}眼下在做的事回；刚才那个话题不顺着往下接，要提就当成几个小时前说过的事。`);
        } else {
            lines.push(`- 上一条到现在过了一阵，${group ? '群里的人' : '她'}这中间在忙别的。这一回先回${u}这一句；刚才的话题接不接，看他这一句说的是什么。`);
        }
        lines.push(`- 消息里说到的钟点、天色、吃饭睡觉、在哪，照现在的时间。`);
        const stale = staleStory(cs);
        if (stale && g.level >= 2) lines.push(`- 正文最后一段写的是${stale}的事；${group ? '各人' : '她'}此刻在哪、在做什么、穿着什么，照上面"这会儿"那几句，不照正文最后那一段。`);
        return lines.join('\n');
    } catch (e) {
        console.warn('[smart-phone] 隔了多久那一段没写成', e);
        return '';
    }
}

/**
 * v28-U1 聊天记录里两条之间隔得久的地方插一行"〔隔了一夜（15 小时 45 分钟）。下面是今天 08:01〕"。
 * 返回给 phone-prompt.js 的 packHistory 用的函数 (prevStamp, stamp) → '' | 那一行。
 */
export function gapMark(chatId) {
    const cs = csOf(chatId);
    return (a, b) => {
        const g = Clock.gapInfo(a, b);
        if (g.level < 1) return '';
        return `〔${g.text}。下面是${Clock.whenFull(cs, b)}〕`;
    };
}

/** 帖子、消息新建时要记的故事时间（stamp）。 */
export function stampNow(chatId) { return Clock.stamp(csOf(chatId)); }
