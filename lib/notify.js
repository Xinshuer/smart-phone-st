// 通知（0.26，代号 S）。签名定死（见 G:\插件\st-test\v27_公共说明.md 第四节）。
// cs 是这个聊天的手机状态。不 import 酒馆的东西，node 能直接跑；存盘由 index.js 用 setup({ save }) 接进来。
//
// 用法：Notify.push(cs, { kind, title, text, open: { app, thread?, postId? }, stamp? }) → id
//   kind  随便起个名（'reach-out'、'gossip'、'follow'……），界面上不显示，排查用
//   title 一行粗字（通常是谁：'顾清棠'、'暗格 · 楼主老王'）；text 一行内容（太长界面上会截）
//   open  点了跳到哪：
//         { app:'messages', thread:'顾清棠' }   私聊（thread 是联系人名）
//         { app:'messages', thread:'grp_xxx' }  群聊（thread 是群 id）
//         { app:'forum'|'xhs'|'darkforum', postId }  某一帖（不给 postId 就是那个板块的列表）
//         { app:'moments' }                     朋友圈
//         不给 open：点了只标成已读
//   stamp 故事时间（Clock.stamp）；不给就是现在。后台补出来的事请传事件发生的那一刻（Scheduler 处理函数里的 at）。
// 手机收起来时悬浮按钮上的红点加一；手机开着时顶上滑下来一条横幅（这一部分在 index.js 和 lib/apps/notify.js）。
//
// cs 里存的字段：cs.notices = [{ id, kind, title, text, open, stamp, read }]，按 stamp 新的在前，最多留 120 条。
import { stamp as clockStamp } from './clock.js';

const listeners = new Set();
const readListeners = new Set();
const cfg = { save: null };
const MAX = 120;

export function setup({ save } = {}) { if (save) cfg.save = save; }
function persist() { try { cfg.save?.(); } catch (e) { console.warn('[smart-phone] 通知存盘', e); } }

function box(cs) {
    if (!cs) return [];
    if (!Array.isArray(cs.notices)) cs.notices = [];
    return cs.notices;
}

/** 放一条通知。open 是点了以后跳到哪：{ app, thread?, postId? }。 */
export function push(cs, { kind = '', title = '', text = '', open = null, stamp } = {}) {
    const b = box(cs);
    const st = stamp !== null && stamp !== undefined && stamp !== '' && Number.isFinite(Number(stamp)) ? Number(stamp) : clockStamp(cs);
    const item = {
        id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        kind: String(kind || ''), title: String(title || ''), text: String(text || ''),
        open: open && typeof open === 'object' ? { ...open } : null,
        stamp: st, read: false,
    };
    // 按故事时间排：后台补出来的事时间可能比已有的早，插到该在的位置
    let i = b.findIndex(x => (Number(x.stamp) || 0) <= st);
    if (i < 0) i = b.length;
    b.splice(i, 0, item);
    if (b.length > MAX) {
        // 先丢最老的已读的，没有已读的再丢最老的
        for (let k = b.length - 1; k >= 0 && b.length > MAX; k--) if (b[k].read) b.splice(k, 1);
        if (b.length > MAX) b.length = MAX;
    }
    persist();
    if (cs) for (const fn of listeners) { try { fn(cs, item); } catch (e) { console.warn('[smart-phone] notify listener', e); } }
    return item.id;
}
export const list = (cs) => box(cs);
export const unread = (cs) => box(cs).filter(x => !x.read).length;
export function markRead(cs, id) {
    let n = 0;
    for (const x of box(cs)) if ((!id || x.id === id) && !x.read) { x.read = true; n++; }
    if (n) persist();
    for (const fn of readListeners) { try { fn(cs, id || null); } catch {} }
}
/** 符合条件的都标成已读：pred(通知) 为真就标。返回标了几条。（12-21：看过那个对话、那一帖就算读了，lib/seen.js 用） */
export function markReadWhere(cs, pred) {
    let n = 0;
    for (const x of box(cs)) { if (x.read) continue; let hit = false; try { hit = !!pred(x); } catch {} if (hit) { x.read = true; n++; } }
    if (!n) return 0;
    persist();
    for (const fn of readListeners) { try { fn(cs, null); } catch {} }
    return n;
}
export function onPush(fn) { listeners.add(fn); return () => listeners.delete(fn); }
/** 标成已读以后调（界面拿它更新红点）：fn(cs, id|null)。返回取消函数。 */
export function onRead(fn) { readListeners.add(fn); return () => readListeners.delete(fn); }
