// 故事时间接进插件的那几处（0.26，代号 T）。index.js 里每处只留一行调用，写法都在这里。
// 时间本身的规矩在 clock.js（纯函数），作息表在 routine.js，调时间的面板在 apps/clock-panel.js。
//
// 设置（存在插件设置里）：s.storyTime = { step }   正文每回一楼手机上的时间往后走几分钟（0 = 不走；默认 10）

import { getContext } from '../../../../extensions.js';
import * as State from './state.js';
import * as Clock from './clock.js';
import { personText } from './worldbook.js';
import { openClockPanel } from './apps/clock-panel.js';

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

/** 正文回了一楼：时间往后走（同一楼重新生成不重复走）。 */
export function storyTick(chatId, floorIdx) {
    const step = storyStep();
    if (!step) return 0;
    // 开场白（新聊天前面还没有他说的话）不算回了一楼
    const chat = getContext().chat || [];
    if (Number.isInteger(floorIdx) && floorIdx < chat.length && !chat.slice(0, floorIdx).some(m => m?.is_user)) return 0;
    return Clock.storyTick(csOf(chatId), floorIdx, step);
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
    return `〔${Clock.promptLine(csOf(chatId))}这是他手机上显示的时间。正文里写到钟点、天色、吃饭睡觉这些，照这个时间来。〕`;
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
        return `- ${Clock.promptLine(cs)}正文里没写到她此刻在哪、在做什么时，照下面这几句来；正文里写到了的照正文：\n${lines.join('\n')}`;
    } catch (e) {
        console.warn('[smart-phone] 作息那一段没写成', e);
        return '';
    }
}

/** 帖子、消息新建时要记的故事时间（stamp）。 */
export function stampNow(chatId) { return Clock.stamp(csOf(chatId)); }
