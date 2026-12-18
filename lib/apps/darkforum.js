// 匿名论坛（卡里叫"后山论坛""暗格"的那个板块）：刷帖、看帖、回帖、自己发帖。
// 内容生成在 lib/darkforum-api.js，这里只管界面。样式沿用贴吧那一套（tb-*），外面套 .df-wrap 换成深色。
import { getChatState } from '../state.js';
import { escapeHtml, renderImagesGrid, readPostImages } from '../util.js';

import { icon } from '../icons.js';
let view = 'feed'; // 'feed' | 'detail' | 'compose'
let detailId = null;
let meta = { name: '匿名论坛', busy: '' }; // busy: '' | 'post' | 'replies'

export function getDarkDetailId() { return detailId; }
export function setDarkView(v, id = null) { view = v; if (id !== null) detailId = id; }
export function setDarkMeta(patch) { meta = { ...meta, ...patch }; }
export function getDarkMeta() { return meta; }

/** 用户自己发帖时能配的照片。tags 给画图用；hide = 不露脸时怎么挡。
 *  对镜自拍用"头在画面外"：实测（12-17）"手机挡着脸"在欧美真人模型上四张里两张露眼睛，裁到脖子三个模型都稳。 */
export const USER_SHOTS = [
    // set4：一组四张，构图跟刷到的帖子一样从 darkforum-api.js 的 SHOTS 里抽（三张过程中的、一张事后的）
    { id: 'set4', label: '一组四张（过程中三张、事后一张，姿势都不一样）', set: true },
    { id: 'life', label: '生活照（穿着平时的衣服）', outfit: '平时', tags: 'candid photo, standing, full body, looking away', hide: 'head out of frame' },
    { id: 'selfie', label: '对镜自拍（只穿内衣）', outfit: '内衣', tags: 'mirror selfie, holding phone, standing, cowboy shot, underwear only', hide: 'head out of frame' },
    { id: 'nude', label: '私房照（脱光了）', outfit: '', nude: true, tags: 'completely nude, mirror selfie, holding phone, standing, full body', hide: 'head out of frame' },
    { id: 'after', label: '事后照（躺在床上）', outfit: '', nude: true, tags: 'completely nude, lying, on back, spread legs, pussy, cum in pussy, cumdrip, after sex, on bed, from above', hide: 'covering face, hand over face' },
];

export function renderDarkForum(chatId, { women = [] } = {}) {
    if (view === 'compose') return renderCompose(chatId, women);
    if (view === 'detail') return renderDetail(chatId, detailId);
    return renderFeed(chatId, women);
}

function renderFeed(chatId, women) {
    const cs = getChatState(chatId);
    const posts = (cs.darkForum || []).slice().reverse();
    const busy = meta.busy === 'post' ? '<div class="tb-card df-busy">正在刷新的一帖…</div>' : '';
    const empty = women.length
        ? '还没有帖子<br><small>点「刷一帖」看看今晚有人发了什么，或者点「发帖」自己发</small>'
        : '还没有帖子<br><small>先到「设置」里把她们导入成联系人，论坛上才刷得到她们</small>';
    return `
        <div class="tb-wrap df-wrap">
            <div class="tb-nav">
                <span class="tb-nav-title">${icon('mask', 19)} ${escapeHtml(meta.name)}</span>
                <button id="df-clear-btn" class="tb-nav-icon" title="清空这个论坛的帖子">${icon('trash', 19)}</button>
                <button id="df-compose-btn" class="tb-nav-compose">${icon('pen', 15)} 发帖</button>
            </div>
            <div class="df-toolbar">
                <select id="df-want" class="phone-select df-want" title="想刷到谁的帖">
                    <option value="">随便刷（不指定是谁）</option>
                    ${women.map((w) => `<option value="${escapeHtml(w.name)}">想看 ${escapeHtml(w.name)} 的</option>`).join('')}
                </select>
                <button id="df-refresh-btn" class="df-refresh"${meta.busy ? ' disabled' : ''}>${icon('refresh', 15)} 刷一帖</button>
            </div>
            ${posts.length === 0 && !busy
                ? `<div class="phone-empty">${empty}</div>`
                : `<div class="tb-feed">${busy}${posts.map(renderCard).join('')}</div>`}
        </div>
    `;
}

function renderCard(p) {
    const n = Array.isArray(p.replies) ? p.replies.length : 0;
    const mine = p.kind === 'user' ? '<span class="tb-mine-badge">我的</span>' : '';
    const hasPic = p.pic || (Array.isArray(p.images) && p.images.length);
    return `
        <div class="tb-card" data-postid="${escapeHtml(p.id)}">
            <div class="tb-card-title">${hasPic ? '<span class="df-pic-badge">有图</span>' : ''}${escapeHtml(p.title || '')}${mine}</div>
            <div class="tb-card-preview">${escapeHtml((p.content || '').slice(0, 60))}</div>
            <div class="tb-card-footer">
                <span class="tb-author">${escapeHtml(p.author || '匿名')}</span>
                <span class="tb-stat">${icon('comment', 13)} ${n}</span>
                <span class="tb-stat">${icon('like', 13)} ${p.likes || 0}</span>
                <span class="tb-time">${escapeHtml(p.time || '')}</span>
            </div>
        </div>
    `;
}

function renderDetail(chatId, postId) {
    const cs = getChatState(chatId);
    const p = (cs.darkForum || []).find((x) => x.id === postId);
    if (!p) return '<div class="phone-empty">帖子不存在</div>';
    const replies = Array.isArray(p.replies) ? p.replies : [];
    const imgs = readPostImages(p);
    const picHtml = imgs.length ? renderImagesGrid(imgs, {
        hint: p.woman || '', context: `${p.title || ''} ${p.content || ''}`, source: 'darkforum',
        allowReroll: true, feedPostId: p.id, feedPlatform: 'dark',
    }) : '';
    const waiting = meta.busy === 'replies' ? '<div class="phone-feed-waiting" style="padding:10px 14px;">有人正在回复…</div>' : '';
    return `
        <div class="tb-wrap df-wrap">
            <div class="tb-nav">
                <button class="phone-back" data-back-to-feed style="color:#fff;">${icon('back', 22)}</button>
                <span class="tb-nav-title" style="font-size:14px;">${escapeHtml(p.title || '')}</span>
            </div>
            <div class="tb-detail-body">
                <div class="tb-floor-op">
                    <div class="tb-floor-side">
                        <div class="tb-floor-num">楼主</div>
                        <div class="tb-floor-av">${escapeHtml((p.author || '?').slice(0, 1))}</div>
                    </div>
                    <div class="tb-floor-body">
                        <div class="tb-floor-author">${escapeHtml(p.author || '匿名')}${p.kind === 'user' ? '<span class="tb-me-tag">我</span>' : ''}</div>
                        <div class="tb-floor-content">${escapeHtml(p.content || '')}</div>
                        ${picHtml}
                        <div class="tb-floor-meta">
                            <span class="tb-floor-time">${escapeHtml(p.time || '')}${p.date ? ' · ' + escapeHtml(p.date) : ''}</span>
                            <span>${icon('like', 13)} ${p.likes || 0}</span>
                        </div>
                    </div>
                </div>
                <div class="tb-replies">
                    ${replies.length ? replies.map((r, i) => renderReply(r, i + 2)).join('') : '<div class="phone-empty-inline" style="padding:20px;text-align:center;">还没有人回</div>'}
                    ${waiting}
                </div>
                ${p.kind === 'user' ? `<button id="df-more-btn" class="df-more"${meta.busy ? ' disabled' : ''}>${icon('refresh', 15)} 看看有没有新回复</button>` : ''}
            </div>
            <div class="phone-thread-input">
                <textarea id="df-reply-input" rows="1" placeholder="${p.kind === 'user' ? '回一句…' : '回楼主…'}" maxlength="200"></textarea>
                <button id="df-reply-btn" title="回复">${icon('send', 18)}</button>
            </div>
        </div>
    `;
}

function renderReply(r, floor) {
    return `
        <div class="tb-floor">
            <div class="tb-floor-side">
                <div class="tb-floor-num">${floor}楼</div>
                <div class="tb-floor-av">${escapeHtml((r.author || '?').slice(0, 1))}</div>
            </div>
            <div class="tb-floor-body">
                <div class="tb-floor-author">${escapeHtml(r.author || '匿名')}${r.isOp ? '<span class="tb-op-tag">楼主</span>' : ''}${r.from === 'user' ? '<span class="tb-me-tag">我</span>' : ''}</div>
                <div class="tb-floor-content">${r.replyTo ? `<span class="tb-reply-to">回复 ${escapeHtml(r.replyTo)}：</span>` : ''}${escapeHtml(r.content || '')}</div>
                <div class="tb-floor-time">${escapeHtml(r.time || '')}</div>
            </div>
        </div>
    `;
}

function renderCompose(chatId, women) {
    const cs = getChatState(chatId);
    return `
        <div class="tb-compose df-wrap df-compose">
            <div class="phone-thread-header">
                <button class="phone-back" data-back-to-feed>${icon('back', 22)}</button>
                <span class="phone-thread-title">在${escapeHtml(meta.name)}发帖</span>
                <span style="width:40px;"></span>
            </div>
            <label class="df-row">我在论坛上的网名
                <input id="df-nick" class="phone-input" type="text" maxlength="16" value="${escapeHtml(cs.darkNick || '')}" placeholder="随手起一个，别带真名">
            </label>
            <input id="df-post-title" class="phone-input tb-compose-input" type="text" placeholder="标题" maxlength="40">
            <textarea id="df-post-body" class="phone-input tb-compose-input" rows="6" placeholder="想说的话、想问的事…" maxlength="500" style="font-family:inherit;"></textarea>
            <label class="df-row">配她的照片
                <select id="df-woman" class="phone-select">
                    <option value="">不配图，只发字</option>
                    ${women.map((w) => `<option value="${escapeHtml(w.name)}">${escapeHtml(w.name)}</option>`).join('')}
                </select>
            </label>
            <div id="df-photo-opts" hidden>
                <label class="df-row">什么照片
                    <select id="df-shot" class="phone-select">
                        ${USER_SHOTS.map((s) => `<option value="${s.id}">${escapeHtml(s.label)}</option>`).join('')}
                    </select>
                </label>
                <label class="df-check"><input type="checkbox" id="df-face"> 露脸（回帖的人会认出她是谁）</label>
            </div>
            <button id="df-submit-btn" class="tb-submit-btn">发 布</button>
        </div>
    `;
}

export function bindDarkForumHandlers(root, { onRefresh, onClear, onOpenPost, onBackToFeed, onCompose, onSubmit, onReply, onMore }) {
    root.querySelector('#df-refresh-btn')?.addEventListener('click', () => onRefresh(root.querySelector('#df-want')?.value || ''));
    root.querySelector('#df-clear-btn')?.addEventListener('click', onClear);
    root.querySelector('#df-compose-btn')?.addEventListener('click', onCompose);
    root.querySelector('#df-more-btn')?.addEventListener('click', onMore);
    root.querySelectorAll('.df-wrap .tb-card[data-postid]').forEach((el) => el.addEventListener('click', () => onOpenPost(el.dataset.postid)));
    root.querySelector('.df-wrap [data-back-to-feed]')?.addEventListener('click', onBackToFeed);
    const woman = root.querySelector('#df-woman');
    const opts = root.querySelector('#df-photo-opts');
    if (woman && opts) woman.addEventListener('change', () => { opts.hidden = !woman.value; });
    root.querySelector('#df-submit-btn')?.addEventListener('click', () => {
        const title = root.querySelector('#df-post-title')?.value.trim() || '';
        const body = root.querySelector('#df-post-body')?.value.trim() || '';
        if (!title && !body) { toastr.warning('写个标题或者写几句话'); return; }
        onSubmit({
            nick: root.querySelector('#df-nick')?.value.trim() || '',
            title, body,
            woman: woman?.value || '',
            shot: root.querySelector('#df-shot')?.value || 'set4',
            showFace: !!root.querySelector('#df-face')?.checked,
        });
    });
    const input = root.querySelector('#df-reply-input');
    const btn = root.querySelector('#df-reply-btn');
    if (input && btn) {
        const send = () => { const t = input.value.trim(); if (!t) return; input.value = ''; onReply(t); };
        btn.addEventListener('click', send);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    }
}
