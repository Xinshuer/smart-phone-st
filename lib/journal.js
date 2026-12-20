// 0.23 手机上的事的索引：凡是 user 参与的事（私聊、群聊、发帖、评论、回复、转发、加好友、匿名论坛……）
// 每件记一条，带真实时间先后。生成任何内容前，按"这回说话的人是谁"取出她知道的、
// 不在眼前这个场合里的事，写成一小段放进提示词。存在每个聊天的手机状态里（chatState.journal），最多 300 条。
//
// 每条：{ at: Date.now(), kind, who: [知道这件事的人], venue, text }
//   kind  ：'sms' | 'group' | 'post' | 'comment' | 'reply' | 'forward' | 'relay' | 'repost' | 'friend' | 'groupjoin' | 'dark'
//   who   ：联系人名字数组；['*'] = 这张卡里的熟人都看得到（朋友圈）；[] = 没人知道（匿名论坛）
//   venue ：'sms:<联系人名>' | 'group:<群id>' | 'post:<moments|forum|xhs|dark>:<帖子id>'
//   text  ：一句第三人称陈述句，user 用真名
// 记和取的规则在 journal-core.js（node 能单独跑）。

import { getContext } from '../../../../extensions.js';
import * as State from './state.js';
import * as Core from './journal-core.js';
import { stamp as clockStamp } from './clock.js';   // 故事时间（v27-T）

export const MAX_ENTRIES = Core.MAX_ENTRIES;

function chatStateOf(chatId) {
    const cs = State.getChatState(chatId || 'default');
    if (!Array.isArray(cs.journal)) cs.journal = [];
    return cs;
}

/**
 * 老聊天头一回用：从楼层和存着的帖子把以前的事补进来（只补一次）。
 * 只能补眼下开着的这个聊天（楼层只有它的）。
 */
export function ensure(chatId) {
    try {
        const cs = chatStateOf(chatId);
        if (cs.journalReady) return cs.journal;
        const ctx = getContext();
        if ((ctx.chatId || 'default') !== (chatId || 'default')) return cs.journal;
        const groups = (State.load().groups || []).filter(g => !g.deletedAt).map(g => ({
            id: g.id, name: g.name,
            members: State.resolveGroupMembers(g).filter(m => !m.isDeleted).map(m => m.nameSnapshot),
        }));
        const old = Core.backfill({ floors: ctx.chat || [], cs, groups, userName: ctx.name1 || '' });
        for (const e of old) Core.addEntry(cs.journal, e);
        cs.journalReady = true;
        State.save();
    } catch (e) {
        console.warn('[smart-phone] journal 回填失败', e);
    }
    return chatStateOf(chatId).journal;
}

/**
 * 记一件事。签名别改：别的流程也这样调。
 * @param {string} chatId
 * @param {{kind:string, who?:string[], venue?:string, text:string, at?:number, ref?:string, floor?:boolean}} ev
 * @returns {object|null} 记下的那条
 */
export function log(chatId, ev) {
    try {
        if (!ev || !ev.text) return null;
        const arr = ensure(chatId);
        const entry = Core.addEntry(arr, ev);
        if (entry && entry.st == null) entry.st = clockStamp(chatStateOf(chatId));   // v27-T 记下故事时间，取的时候写"多久以前"
        if (entry) State.save();
        return entry;
    } catch (e) {
        console.warn('[smart-phone] journal.log 失败', e);
        return null;
    }
}

export function list(chatId) {
    return chatStateOf(chatId).journal;
}

/**
 * 取出要说话的人知道的、别处的事，写成一段（没有返回 ''）。参数见 journal-core.js 的 recallBlock。
 */
export function recall(chatId, opts = {}) {
    try {
        const arr = ensure(chatId);
        return Core.recallBlock(arr, { userName: getContext().name1 || '', storyNow: clockStamp(chatStateOf(chatId)), ...opts });
    } catch (e) {
        console.warn('[smart-phone] journal.recall 失败', e);
        return '';
    }
}

/** 楼层里的一回合（私聊、群聊、让她发帖）记成一条。 */
export function logTurn(chatId, args) {
    const e = Core.turnEntry({ userName: getContext().name1 || '', ...args });
    return e ? log(chatId, e) : null;
}

export const clip = Core.clip;

// ── 传话（v27-D lib/gossip.js）──
/** 按键找一条（键是 journal-core.js 的 entryKey）。 */
export function byKey(chatId, key) {
    return Core.findByKey(ensure(chatId), key);
}

/**
 * from 把一件事告诉了 to：to 加进这件事的"谁知道"，条目上记一笔 told。to 本来就知道的返回 null。
 * @param {string} chatId
 * @param {string|object} keyOrEntry 条目的键（entryKey）或条目本身
 * @param {{from:string, to:string}} p
 */
export function spread(chatId, keyOrEntry, { from = '', to = '' } = {}) {
    try {
        const e = typeof keyOrEntry === 'string' ? byKey(chatId, keyOrEntry) : keyOrEntry;
        if (!e || !to) return null;
        if (!Core.addKnower(e, to, { from, st: clockStamp(chatStateOf(chatId)) })) return null;
        State.save();
        return e;
    } catch (e) {
        console.warn('[smart-phone] journal.spread 失败', e);
        return null;
    }
}
