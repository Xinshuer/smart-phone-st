// 看过了就算已读（12-21，U6）。不 import 酒馆的东西，node 能直接跑；存盘由 index.js 用 setup({ save }) 接进来。
//
// 未读记在两处：
//   cs.threadUnread[联系人名或群 id] = 没看的条数   消息列表上的红点（lib/reach-out.js 的 deliver 记）
//   cs.notices[].read                             通知页那一条、底栏"通知"上的数字（lib/notify.js 记）
// 原来只有点通知那一条才把通知标成已读，从消息列表、联系人页、聊天页上的链接这些地方进去，通知还是未读。
// 现在不管从哪个入口进去，只要手机开着、他眼前是这个对话或这一帖，index.js 就调 seen(cs, where)，两处一起清。
// index.js 在三处调：每次画完界面（rerender）、打开手机、后台来了新消息时（他正看着这个对话，新来的直接算读了）。
// 各个入口自己不用清未读。
//
//   where：{ thread: 联系人名或群 id }                       私聊 / 群聊
//          { app: 'forum'|'xhs'|'darkforum', postId }        某一帖的详情页
//          { app: 'forum'|'xhs'|'darkforum'|'moments' }      某个板块的列表页（只清"没指到哪一帖"的通知）
//   seen(cs, where) → 清掉了几处（0 就是本来没有未读）
//   matches(open, where) → 这条通知（open 是 Notify.push 时给的）是不是指着 where
import * as Notify from './notify.js';

const cfg = { save: null };
export function setup({ save } = {}) { if (save) cfg.save = save; }

const appOf = (a) => (a === 'dark' ? 'darkforum' : String(a || ''));

export function matches(open, where) {
    if (!open || typeof open !== 'object' || !where) return false;
    if (where.thread) return appOf(open.app || 'messages') === 'messages' && !!open.thread && String(open.thread) === String(where.thread);
    if (!where.app || appOf(open.app) !== appOf(where.app)) return false;
    if (where.postId) return !!open.postId && String(open.postId) === String(where.postId);
    return !open.postId && !open.thread;
}

export function seen(cs, where) {
    if (!cs || !where) return 0;
    let n = 0;
    const key = where.thread ? String(where.thread) : '';
    if (key && cs.threadUnread && typeof cs.threadUnread === 'object' && cs.threadUnread[key]) {
        delete cs.threadUnread[key];
        n++;
        try { cfg.save?.(); } catch (e) { console.warn('[smart-phone] 已读存盘', e); }
    }
    n += Notify.markReadWhere(cs, (x) => matches(x.open, where));
    return n;
}
