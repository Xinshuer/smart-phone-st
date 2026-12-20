// 匿名论坛（暗格）上"谁跟谁有过什么"的事实，只读。0.25 加的：加楼主做好友、拉楼主和帖中女人进群、
// 让帖中女人自己讲经过，这几处都要问同一件事——这个楼主发过谁、发到第几回、每一回讲了什么。
// 都从每个聊天的手机状态里读（cs.darkForum 存着的帖子、cs.darkSeries 的线和清帖时存下的摘要），不改状态以外的东西。
// 不碰界面，node 能单独跑。
//
// 约定：加成好友的暗格楼主是一个联系人，
//   { name, net: true, netChat: <聊天id>, netFrom: { platform: 'dark', postId, title, nick: <楼主网名> },
//     netData: { gender: '男', nick, darkOp: true, ... } }

import { seriesLedger, roundRecap } from './dark-series.js';
import { cut } from './text-safe.js';

const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** 这个联系人是不是加成好友的暗格楼主。 */
export const isDarkOp = (c) => !!(c && c.net && c.netFrom?.platform === 'dark');

/** 他在暗格上的网名。 */
export const opNick = (c) => String(c?.netFrom?.nick || c?.netData?.nick || '');

/** 这个网名发的、拍别人的帖（从早到晚）。 */
export function postsBy(cs, nick) {
    if (!nick) return [];
    return (Array.isArray(cs?.darkForum) ? cs.darkForum : []).filter(p => p?.kind === 'npc' && p.author === nick);
}

/**
 * 这个楼主跟这个女人的每一回（从早到晚）。帖子还在的用帖子，清掉了的用存下的摘要。
 * @returns {{n:number, title:string, caption:string, photo:string, update:string, shots:string[], postId:string}[]}
 */
export function rounds(cs, nick, woman) {
    if (!nick || !woman) return [];
    const live = postsBy(cs, nick).filter(p => p.woman === woman).map(p => ({ ...roundRecap(p), postId: p.id }));
    const line = seriesLedger(cs)[woman];
    const kept = line && line.poster === nick ? (line.recaps || []).filter(r => !live.some(x => x.n === r.n)).map(r => ({ ...r, postId: '' })) : [];
    return [...kept, ...live].sort((a, b) => (a.n || 1) - (b.n || 1));
}

/** 这个楼主发过的女人：[{ name, n（发到第几回）, rounds }]，最近发的排前面。 */
export function womenOf(cs, nick) {
    if (!nick) return [];
    const names = [];
    for (const p of postsBy(cs, nick)) if (p.woman && !names.includes(p.woman)) names.push(p.woman);
    for (const [woman, line] of Object.entries(seriesLedger(cs))) if (line?.poster === nick && !names.includes(woman)) names.push(woman);
    return names.map((name) => {
        const rs = rounds(cs, nick, name);
        const line = seriesLedger(cs)[name];
        const n = Math.max(rs.length ? rs[rs.length - 1].n || 1 : 0, line?.poster === nick ? line.n || 0 : 0) || 1;
        return { name, n, rounds: rs };
    }).reverse();
}

/** 发过这个女人的楼主：[{ nick, n, rounds }]。 */
export function menOf(cs, woman) {
    if (!woman) return [];
    const nicks = [];
    for (const p of (Array.isArray(cs?.darkForum) ? cs.darkForum : [])) {
        if (p?.kind === 'npc' && p.woman === woman && p.author && !nicks.includes(p.author)) nicks.push(p.author);
    }
    const line = seriesLedger(cs)[woman];
    if (line?.poster && !nicks.includes(line.poster)) nicks.push(line.poster);
    return nicks.map((nick) => {
        const rs = rounds(cs, nick, woman);
        const n = Math.max(rs.length ? rs[rs.length - 1].n || 1 : 0, line?.poster === nick ? line.n || 0 : 0) || 1;
        return { nick, n, rounds: rs };
    });
}

/**
 * 这个楼主跟这个女人之间的经过，写成几行给模型看（没有返回 ''）。
 * 每回一行：第 n 回《标题》：正文开头……｜照片：……｜后来更新：……
 */
export function affairText(cs, nick, woman, { max = 1200, each = 320 } = {}) {
    const rs = rounds(cs, nick, woman);
    if (!rs.length) return '';
    const lines = rs.map((r) => {
        const parts = [`第 ${r.n || 1} 回${r.title ? `《${cut(flat(r.title), 40)}》` : ''}：${cut(flat(r.caption), each)}`];
        if (r.photo) parts.push(`照片：${cut(flat(r.photo), 120)}`);
        if (r.update) parts.push(`后来更新：${cut(flat(r.update), 120)}`);
        return `- ${parts.join('｜')}`;
    });
    // 太长就留头一回和最近的几回
    let out = lines.join('\n');
    while (out.length > max && lines.length > 2) { lines.splice(1, 1); out = lines.join('\n'); }
    return cut(out, max);
}
