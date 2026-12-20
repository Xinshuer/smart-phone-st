// 事件索引（journal.js）取事时"这回说话的人是谁"（12-20 代理 A）。
//
// 索引里每条记着谁知道（who 是联系人名字）。网友、暗格楼主在加好友以前只是一个网名，那时候他在她帖子下面
// 说的话记下来 who 是空的；加了好友以后她有了名字，那几条还是没人知道——私聊里她就不知道他在她帖子下面说过什么。
// 这里把"说话的人"写成 { name, net, venues }：venues 是她自己当楼主的那几帖，帖子下面的事她都看得到。

import * as State from './state.js';
import * as Core from './journal-core.js';

/** 按名字找联系人（找不到返回 null）。 */
export function contactOf(name) {
    if (!name) return null;
    try { return State.findContact(name) || (State.load().contacts || []).find(c => c.name === name) || null; } catch { return null; }
}

/** 帖子上的网名对应的好友（网友、暗格楼主），没加过返回 null。 */
export function friendByNick(chatId, nick) {
    if (!nick) return null;
    try {
        return (State.load().contacts || []).find(c => c.net && (!c.netChat || c.netChat === chatId) && (c.netData?.nick === nick || c.netFrom?.nick === nick)) || null;
    } catch { return null; }
}

/** 一个说话的人：{ name, net, venues }。 */
export function speaker(chatId, name, contact = undefined) {
    const c = contact === undefined ? contactOf(name) : contact;
    const nick = c?.net ? (c.netData?.nick || c.netFrom?.nick || '') : '';
    let venues = [];
    try {
        const cs = State.getChatState(chatId || 'default');
        venues = Core.posterVenues(cs, { name, nick, platform: c?.netFrom?.platform || '', postId: c?.netFrom?.postId || '' });
    } catch { /* 没有帖子 */ }
    return { name, net: !!c?.net, venues, nick };
}

/** 一帖的楼主是哪个联系人（他自己的帖、陌生网友的帖返回 ''）。 */
export function posterContactName(chatId, platform, post) {
    if (!post || post.from === 'user' || post.kind === 'user') return '';
    if (platform === 'dark') {
        if (post.kind === 'her' && post.woman) return post.woman;
        return friendByNick(chatId, post.author)?.name || '';
    }
    if (post.selfPosted && post.woman) return post.woman;
    const author = platform === 'xhs' ? post.user : platform === 'moments' ? (post.authorName || post.from) : post.author;
    if (contactOf(author)) return author;
    return friendByNick(chatId, author)?.name || '';
}
