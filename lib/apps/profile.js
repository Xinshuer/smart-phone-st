// 网友主页（0.26，代号 F）：点评论区、帖子上的网名进来。
// 网名、签名、他发过的帖（暗格楼主就是他那几条连载）、他留过的言；"加好友 / 私信"、"关注"。
// 要显示的东西由 lib/regulars.js 的 profileOf 汇总（不花模型）；这里只管画和点。
// 页面盖在手机屏幕上面（挂在 .smart-phone-frame 里、屏幕外头），手机里别的地方重画时它不跟着没；左上角返回关掉。
import { escapeHtml } from '../util.js';
import { icon } from '../icons.js';

const PF_ZH = { dark: '暗格', forum: '贴吧', xhs: '小红书', moments: '朋友圈' };
let layer = null;
let state = null;   // { nick, platform, data, handlers, adding }

/** 现在开着的是谁的主页（没开返回 ''）。 */
export const openNick = () => (layer && layer.isConnected && state ? state.nick : '');

export function closeProfile() {
    if (layer) layer.remove();
    layer = null;
    state = null;
}

function friendButton(d, adding) {
    if (d.selfOf) return `<span class="sp-prof-note">这是 ${escapeHtml(d.selfOf)} 的小号</span>`;
    if (d.friend) return `<button class="phone-btn sp-prof-act" data-act="dm">${icon('chat', 14)} 私信 ${escapeHtml(d.friend.name)}</button>`;
    if (adding) return `<span class="sp-friend-tag">${icon('check', 12)} 已是好友</span><span class="sp-prof-note">正在打开…</span>`;
    return `<button class="phone-btn sp-prof-act" data-act="friend">${icon('plus', 14)} 加好友</button>`;
}

function renderBody(d, { adding = false } = {}) {
    const posts = d.posts.length
        ? d.posts.map(p => `
            <div class="sp-prof-post" data-pf="${p.platform}" data-id="${escapeHtml(p.id)}">
                <div class="sp-prof-post-t"><span class="sp-prof-pf">${PF_ZH[p.platform] || ''}</span>${escapeHtml(p.title)}${p.platform === 'dark' && p.n > 1 ? `<span class="df-series-badge">第 ${p.n} 回</span>` : ''}</div>
                ${p.preview ? `<div class="sp-prof-post-p">${escapeHtml(p.preview)}</div>` : ''}
                <div class="sp-prof-post-m">${p.platform === 'dark' && p.women.length ? `${escapeHtml(p.women.join('、'))} · ` : ''}${icon('comment', 12)} ${p.replies}${p.time ? ` · ${escapeHtml(p.time)}` : ''}</div>
            </div>`).join('')
        : '<div class="sp-prof-empty">还没发过帖</div>';
    const comments = d.comments.length
        ? d.comments.slice(0, 60).map(c => `
            <div class="sp-prof-cmt" data-pf="${c.platform}" data-id="${escapeHtml(c.postId)}">
                <div class="sp-prof-cmt-c">${escapeHtml(c.content)}</div>
                <div class="sp-prof-cmt-m"><span class="sp-prof-pf">${PF_ZH[c.platform] || ''}</span>${c.op ? '楼主回复 · ' : ''}在「${escapeHtml(c.postBy)}」的《${escapeHtml(c.postTitle)}》下面${c.time ? ` · ${escapeHtml(c.time)}` : ''}</div>
            </div>`).join('')
        : '<div class="sp-prof-empty">还没留过言</div>';
    const series = d.series.length
        ? `<div class="sp-prof-series">${icon('book', 13)} 连载：${d.series.map(s => `${escapeHtml(s.name)}（${s.n} 回）`).join('、')}</div>` : '';
    return `
        <div class="sp-prof-top">
            <button class="phone-back sp-prof-back" title="返回">${icon('back', 22)}</button>
            <span class="sp-prof-toptitle">主页</span>
            <span style="width:40px;"></span>
        </div>
        <div class="sp-prof-scroll">
            <div class="sp-prof-head">
                <div class="sp-prof-av">${escapeHtml(String(d.nick).slice(0, 1))}</div>
                <div class="sp-prof-id">
                    <div class="sp-prof-nick">${escapeHtml(d.nick)}${d.gender ? `<span class="sp-prof-g">${d.gender === '女' ? '♀' : '♂'}</span>` : ''}</div>
                    <div class="sp-prof-sign">${escapeHtml(d.sign || '')}</div>
                    <div class="sp-prof-stat">${d.boards.length ? `常在 ${escapeHtml(d.boards.join('、'))} · ` : ''}${d.fans + (d.following ? 1 : 0)} 粉丝 · ${d.posts.length} 帖 · ${d.comments.length} 条回复</div>
                </div>
            </div>
            ${series}
            <div class="sp-prof-acts">
                ${friendButton(d, adding)}
                <button class="phone-btn sp-prof-act${d.following ? ' on' : ''}" data-act="follow">${d.following ? `${icon('check', 14)} 已关注` : `${icon('star', 14)} 关注`}</button>
            </div>
            ${d.following ? '<div class="sp-prof-note sp-prof-fnote">他发了新帖会在通知里告诉你</div>' : ''}
            <div class="sp-prof-sec">发过的帖</div>
            ${posts}
            <div class="sp-prof-sec">留过的言</div>
            ${comments}
        </div>`;
}

function paint() {
    if (!layer || !state) return;
    layer.innerHTML = renderBody(state.data, { adding: state.adding });
    const h = state.handlers;
    layer.querySelector('.sp-prof-back')?.addEventListener('click', (e) => { e.stopPropagation(); closeProfile(); });
    layer.querySelectorAll('.sp-prof-act').forEach(b => b.addEventListener('click', async (e) => {
        e.stopPropagation();
        const act = b.dataset.act;
        if (act === 'follow') { h.onFollow?.(state.nick, !state.data.following); refreshProfile(); }
        else if (act === 'dm') { const name = state.data.friend?.name; closeProfile(); h.onDm?.(name); }
        else if (act === 'friend') {
            state.adding = true; paint();
            const nick = state.nick;
            const name = await h.onFriend?.(nick, state.platform);
            if (!state || state.nick !== nick) return;
            state.adding = false;
            refreshProfile();
            if (name) { closeProfile(); h.onDm?.(name); }
        }
    }));
    layer.querySelectorAll('.sp-prof-post, .sp-prof-cmt').forEach(el => el.addEventListener('click', (e) => {
        e.stopPropagation();
        const pf = el.dataset.pf, id = el.dataset.id;
        closeProfile();
        h.onOpenPost?.(pf, id);
    }));
}

/** 数据变了（关注、加好友）重新取一遍再画。 */
export function refreshProfile() {
    if (!state) return;
    try { state.data = state.handlers.load(state.nick) || state.data; } catch { /* 留着旧的 */ }
    paint();
}

/**
 * 打开某个网名的主页。
 * @param {HTMLElement} host 挂在哪（.smart-phone-frame）
 * @param {string} nick
 * @param {object} o
 * @param {string} o.platform 从哪个板块点进来的（dark 时整页深色）
 * @param {(nick:string)=>object} o.load 取主页数据（regulars.js 的 profileOf）
 * @param {(nick:string, on:boolean)=>void} o.onFollow
 * @param {(nick:string, platform:string)=>Promise<string>} o.onFriend 加好友，返回联系人名字（没成返回 ''）
 * @param {(name:string)=>void} o.onDm 进私聊
 * @param {(platform:string, postId:string)=>void} o.onOpenPost
 */
export function openProfile(host, nick, { platform = '', ...handlers } = {}) {
    if (!host || !nick) return;
    closeProfile();
    layer = document.createElement('div');
    // phone-modal-bg：手机壳拖动时认它是可交互的区域，里面能滚
    layer.className = `phone-modal-bg sp-prof-layer${platform === 'dark' ? ' sp-prof-dark' : ''}`;
    host.appendChild(layer);
    state = { nick, platform, handlers, adding: false, data: null };
    state.data = handlers.load(nick);
    paint();
}
