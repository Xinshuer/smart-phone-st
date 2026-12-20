// 论坛 — 百度贴吧风格：帖子列表 + 详情页 + 发帖
import { getChatState } from '../state.js';
import { postDay } from '../clock.js';   // 帖子上的日子用故事时间（v27-T）
import { escapeHtml, renderImagesGrid, readPostImages } from '../util.js';

import { icon } from '../icons.js';
import * as Live from '../aftermath-badge.js';    // 帖子是活的（v27-E）：新回复 +N、浏览数、搬运帖
export const BOARDS = ['情感吧', '搞笑吧', '八卦吧', '美食吧', '旅游吧', '日常吧', '吐槽吧', '游戏吧'];

let forumView = 'feed'; // 'feed' | 'detail' | 'compose'
let forumDetailId = null;
let forumComposeBoard = '日常吧';

export function getForumView() { return forumView; }
export function getForumDetailId() { return forumDetailId; }
export function setForumView(v, id = null) { forumView = v; if (id !== null) forumDetailId = id; }

export function renderForum(chatId) {
    if (forumView === 'compose') return renderCompose();
    if (forumView === 'detail') return renderDetail(chatId, forumDetailId);
    return renderFeed(chatId);
}

function renderFeed(chatId) {
    const cs = getChatState(chatId);
    const posts = (cs.forum || []).slice().reverse();
    return `
        <div class="tb-wrap">
            <div class="tb-nav">
                <span class="tb-nav-title">${icon('forum', 19)} 综合贴吧</span>
                <button id="tb-refresh-btn" class="tb-nav-icon" title="刷新">${icon('refresh', 19)}</button>
                <button id="tb-clear-btn" class="tb-nav-icon" title="清空并重生成">${icon('trash', 19)}</button>
                <button id="tb-compose-btn" class="tb-nav-compose">${icon('pen', 15)} 发帖</button>
            </div>
            ${posts.length === 0
                ? '<div class="phone-empty">还没有帖子<br><small>点「发帖」自己发，或者点右上角的刷新让网友发帖</small></div>'
                : `<div class="tb-feed">${posts.map(renderPostCard).join('')}</div>`}
        </div>
    `;
}

function renderPostCard(p) {
    const replyCount = Array.isArray(p.replies) ? p.replies.length : 0;
    const preview = escapeHtml((p.content || '').slice(0, 60));
    const mineBadge = p.from === 'user' ? '<span class="tb-mine-badge">我的</span>'
        : (p.selfPosted && p.woman ? `<span class="tb-self-badge">像是 ${escapeHtml(p.woman)}</span>` : '');
    return `
        <div class="tb-card" data-postid="${escapeHtml(p.id)}">
            <div class="tb-card-title">${escapeHtml(p.title || '')}${mineBadge}${Live.badge(p)}</div>
            <div class="tb-card-preview">${preview}</div>
            <div class="tb-card-footer">
                <span class="tb-board-tag">${escapeHtml(p.board || '日常吧')}</span>
                <span class="tb-author">${escapeHtml(p.author || '匿名')}</span>
                <span class="tb-stat">${icon('comment', 13)} ${replyCount}</span>
                <span class="tb-stat">${icon('like', 13)} ${p.likes || 0}</span>${Live.views(p)}
                <span class="tb-time">${escapeHtml(p.time || '')}</span>
            </div>
        </div>
    `;
}

function renderDetail(chatId, postId) {
    const cs = getChatState(chatId);
    const p = (cs.forum || []).find((x) => x.id === postId);
    if (!p) return `<div class="phone-empty">帖子不存在</div>`;

    const initial = escapeHtml((p.author || '?').slice(0, 1));
    const replies = Array.isArray(p.replies) ? p.replies : [];
    // 她自己用小号发的私房照（selfPosted）：照片里是她，不按公开帖子的尺度压
    const sourceFlag = p.from === 'user' ? 'forum_user' : ((p.commandedByUser || p.selfPosted) ? 'forum_command' : 'forum');
    const picHtml = renderImagesGrid(readPostImages(p), {
        hint: p.woman || p.author || '',
        context: (p.title || '') + ' ' + (p.content || ''),
        source: sourceFlag,
        allowReroll: true,
        feedPostId: p.id,
        feedPlatform: 'forum',
    });

    return `
        <div class="tb-detail">
            <div class="tb-detail-topbar">
                <button class="phone-back" data-back-to-feed>${icon('back', 22)}</button>
                <span class="tb-detail-title">${escapeHtml(p.title || '')}</span>
            </div>
            <div class="tb-detail-body">
                <div class="tb-floor tb-floor-op">
                    <div class="tb-floor-av">${initial}</div>
                    <div class="tb-floor-body">
                        <div class="tb-floor-author">${p.from === 'user' ? escapeHtml(p.author || '匿名') : `<span class="sp-nick" data-nick="${escapeHtml(p.author || '')}" data-pf="forum">${escapeHtml(p.author || '匿名')}</span>`}${p.selfPosted && p.woman ? `<span class="tb-self-badge">你认出来了：像是 ${escapeHtml(p.woman)}</span>` : ''}</div>
                        <div class="tb-floor-content">${escapeHtml(p.content || '')}</div>
                        ${picHtml}
                        <div class="tb-floor-meta">
                            <span class="tb-board-tag">${escapeHtml(p.board || '日常吧')}</span>
                            <span class="tb-floor-time">${escapeHtml(p.time || '')}${postDay(p) ? ' · ' + escapeHtml(postDay(p)) : ''}</span>
                            <span>${icon('like', 13)} ${p.likes || 0}</span>
                        </div>
                        <div class="sp-post-actions" data-platform="forum" data-postid="${escapeHtml(p.id)}"></div>
                    </div>
                </div>
                <div class="tb-replies">
                    ${replies.length
                        ? replies.map((r, i) => renderReply(r, i + 2)).join('')
                        : '<div class="phone-empty-inline" style="padding:20px;text-align:center;">暂无回复</div>'}
                    ${window.__smartPhone_feedWaiting?.has(`forum|${p.id}`) ? '<div class="phone-feed-waiting" style="padding:10px 14px;">有人正在回复…</div>' : ''}
                </div>
            </div>
            <div class="phone-thread-input">
                <button class="phone-thread-icon-btn sp-cmt-img" data-platform="forum" title="带一张图">${icon('image', 20)}</button>
                <textarea id="tb-reply-input" rows="1" placeholder="回复楼主..."></textarea>
                <button id="tb-reply-btn" title="回复">${icon('send', 18)}</button>
            </div>
        </div>
    `;
}

function renderReply(r, floor) {
    const initial = escapeHtml((r.author || '?').slice(0, 1));
    return `
        <div class="tb-floor">
            <div class="tb-floor-side">
                <div class="tb-floor-num">${floor}楼</div>
                <div class="tb-floor-av">${initial}</div>
            </div>
            <div class="tb-floor-body">
                <div class="tb-floor-author">${r.from === 'user' ? escapeHtml(r.author || '匿名') : `<span class="sp-nick" data-nick="${escapeHtml(r.author || '')}" data-pf="forum">${escapeHtml(r.author || '匿名')}</span>`}${r.isOp ? '<span class="tb-op-tag">楼主</span>' : ''}${r.from === 'user' ? '<span class="tb-me-tag">我</span>' : ''}</div>
                <div class="tb-floor-content">${r.replyTo ? `<span class="tb-reply-to">回复 ${escapeHtml(r.replyTo)}：</span>` : ''}${escapeHtml(r.content || '')}</div>
                ${Array.isArray(r.images) && r.images.length ? renderImagesGrid(r.images, r.photoOf
                    // 0.25 楼主应他的要求在评论区发的照片（lib/comment-photo.js）：照片里是谁、能重画
                    ? { subject: r.photoOf, context: r.content || '', source: 'forum_command', allowReroll: true }
                    : { context: r.content || '', source: 'forum_user' }) : ''}
                <div class="tb-floor-time">${escapeHtml(r.time || '')}</div>
            </div>
        </div>
    `;
}

function renderCompose() {
    return `
        <div class="tb-compose">
            <div class="phone-thread-header">
                <button class="phone-back" data-back-to-feed>${icon('back', 22)}</button>
                <span class="phone-thread-title">发新帖</span>
                <span style="width:40px;"></span>
            </div>
            <div class="tb-board-select-row">
                ${BOARDS.map((b) => `<button class="tb-board-btn${b === forumComposeBoard ? ' active' : ''}" data-board="${escapeHtml(b)}">${escapeHtml(b)}</button>`).join('')}
            </div>
            <input id="tb-post-title" class="phone-input tb-compose-input" type="text" placeholder="标题（必填）" maxlength="40">
            <textarea id="tb-post-body" class="phone-input tb-compose-input" rows="7" placeholder="正文..." maxlength="500" style="font-family:inherit;"></textarea>
            <div class="sp-img-row" data-platform="forum"></div>
            <button id="tb-submit-btn" class="tb-submit-btn">发 布</button>
        </div>
    `;
}

// onRerollPic removed — reroll now handled globally in index.js (matches `.phone-img-reroll-btn`)
export function bindForumHandlers(root, { onRefresh, onClear, onOpenPost, onBackToFeed, onCompose, onSubmit, onReply }) {
    root.querySelector('#tb-refresh-btn')?.addEventListener('click', onRefresh);
    root.querySelector('#tb-clear-btn')?.addEventListener('click', onClear);
    root.querySelector('#tb-compose-btn')?.addEventListener('click', onCompose);
    root.querySelectorAll('.tb-card').forEach((el) => {
        el.addEventListener('click', () => onOpenPost(el.dataset.postid));
    });
    root.querySelector('[data-back-to-feed]')?.addEventListener('click', onBackToFeed);
    root.querySelector('#tb-submit-btn')?.addEventListener('click', () => {
        const title = root.querySelector('#tb-post-title')?.value.trim() || '';
        const content = root.querySelector('#tb-post-body')?.value.trim() || '';
        if (!title) { toastr.warning('请输入标题'); return; }
        if (!content) { toastr.warning('请输入正文'); return; }
        onSubmit({ title, content, board: forumComposeBoard });
    });
    root.querySelectorAll('.tb-board-btn').forEach((b) => {
        b.addEventListener('click', () => {
            forumComposeBoard = b.dataset.board;
            root.querySelectorAll('.tb-board-btn').forEach((x) => x.classList.toggle('active', x === b));
        });
    });
    const replyInput = root.querySelector('#tb-reply-input');
    const replyBtn = root.querySelector('#tb-reply-btn');
    if (replyInput && replyBtn) {
        const send = () => {
            const text = replyInput.value.trim();
            replyInput.value = '';
            onReply(text);      // 没写字、只带图也能发；什么都没有的由处理的那一头挡掉
        };
        replyBtn.addEventListener('click', send);
        replyInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
        });
    }
    const detailBody = root.querySelector('.tb-detail-body');
    if (detailBody) detailBody.scrollTop = detailBody.scrollHeight;
}
