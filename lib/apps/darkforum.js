// 匿名论坛（卡里叫"后山论坛""暗格"的那个板块）：刷帖、看帖、回帖、自己发帖。
// 内容生成在 lib/darkforum-api.js，这里只管界面。样式沿用贴吧那一套（tb-*），外面套 .df-wrap 换成深色。
import { getChatState } from '../state.js';
import { escapeHtml, renderImagesGrid, readPostImages } from '../util.js';

import { icon } from '../icons.js';
let view = 'feed'; // 'feed' | 'detail' | 'compose'
let detailId = null;
let meta = { name: '匿名论坛', busy: '' }; // busy: '' | 'post' | 'replies'

export function getDarkDetailId() { return detailId; }
export function getDarkView() { return view; }
export function setDarkView(v, id = null) { view = v; if (id !== null) detailId = id; }
export function setDarkMeta(patch) { meta = { ...meta, ...patch }; }
export function getDarkMeta() { return meta; }

/**
 * 用户自己发帖时能配的照片。
 *   set = 一套（头一张是没发觉时拍的，中间是过程中的，最后是事后的；构图从 darkforum-api.js 里抽）
 *   其余是单张：pose 是电脑上姿势库里的编号，hide 是不露脸时怎么挡（bar = 眼睛上打黑条）
 */
export const USER_SHOTS = [
    { id: 'set4', label: '一套 4 张（偷拍的一张、过程中两张、事后一张）', set: 4 },
    { id: 'set6', label: '一套 6 张（偷拍的一张、过程中四张、事后一张）', set: 6 },
    { id: 'set9', label: '一套 9 张（偷拍的一张、过程中六张、事后两张）', set: 9 },
    { id: 'picked', label: '用下面"配图"里我自己选的图', picked: true },
    { id: 'life', label: '生活照（穿着平时的衣服）', pose: 'candid_street', zh: '生活照：街边站着拍的全身，穿着平时的衣服', tags: 'candid photo, standing, full body, street', hide: 'bar', wear: 'intact', outfit: '平时' },
    { id: 'selfie', label: '对镜自拍（只穿内衣）', pose: 'mirror_underwear', zh: '对镜自拍：只穿着内衣', tags: 'mirror selfie, holding phone, standing, cowboy shot, underwear only', hide: 'bar', wear: 'intact', outfit: '内衣' },
    { id: 'nude', label: '私房照（脱光了）', pose: 'mirror_nude', zh: '对镜自拍：脱光了站在镜子前', tags: 'mirror selfie, holding phone, standing, full body, breasts, nipples, pussy', hide: 'bar', wear: 'nude', outfit: '' },
    { id: 'after', label: '事后照（躺在床上）', pose: 'after_creampie', zh: '事后：仰躺着张着腿，小穴往外流着精液', tags: 'lying, on back, spread legs, pussy, cum in pussy, cumdrip, after sex, on bed, from above', hide: 'bar', wear: 'nude', outfit: '' },
];

/**
 * @param {object} o
 * @param {{name:string}[]} o.women 卡里的固定角色（发她们的是绿帽贴）
 * @param {{name:string, nick?:string}[]} o.friends 网上认识的女人（发她们的是炫耀贴）
 */
export function renderDarkForum(chatId, { women = [], friends = [] } = {}) {
    if (view === 'compose') return renderCompose(chatId, women, friends);
    if (view === 'detail') return renderDetail(chatId, detailId);
    return renderFeed(chatId, women);
}

function renderFeed(chatId, women) {
    const cs = getChatState(chatId);
    const posts = (cs.darkForum || []).slice().reverse();
    const busy = meta.busy === 'post' ? '<div class="tb-card df-busy">正在刷新的一帖…</div>' : '';
    const empty = women.length
        ? '还没有帖子<br><small>点「刷一帖」看看今晚有人发了什么，或者点「发帖」自己发</small>'
        : '还没有帖子<br><small>这张卡的世界书里没认出人物，论坛上刷不到她们（设置 → 这张卡 里可以重新读取）</small>';
    // 选了人再刷：头一回是新楼主发她；之后再选她，刷到的是同一个楼主跟她的下一回
    const seriesOf = {};
    for (const p of (cs.darkForum || [])) if (p.kind === 'npc' && p.woman) seriesOf[p.woman] = (seriesOf[p.woman] || 0) + 1;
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
                    ${women.map((w) => `<option value="${escapeHtml(w.name)}"${meta.want === w.name ? ' selected' : ''}>想看 ${escapeHtml(w.name)} 的${seriesOf[w.name] ? `（接着看第 ${seriesOf[w.name] + 1} 回）` : ''}</option>`).join('')}
                </select>
                <button id="df-refresh-btn" class="df-refresh"${meta.busy ? ' disabled' : ''}>${icon('refresh', 15)} 刷一帖</button>
            </div>
            ${posts.length === 0 && !busy
                ? `<div class="phone-empty">${empty}</div>`
                : `<div class="tb-feed">${busy}${posts.map(renderCard).join('')}</div>`}
        </div>
    `;
}

function modeBadge(p) {
    if (p.kind === 'her') return `<span class="tb-self-badge">${escapeHtml(p.woman || '她')}的小号·你叫她发的</span>`;
    if (p.kind !== 'user') return p.series?.n > 1 ? `<span class="df-series-badge">第 ${p.series.n} 回</span>` : '';
    return `<span class="tb-mine-badge">${p.mode === 'brag' ? '我的·炫耀' : p.mode === 'cuck' ? '我的·绿帽' : '我的'}</span>`;
}

function renderCard(p) {
    const n = Array.isArray(p.replies) ? p.replies.length : 0;
    const pics = readPostImages(p).length;
    return `
        <div class="tb-card" data-postid="${escapeHtml(p.id)}">
            <div class="tb-card-title">${pics ? `<span class="df-pic-badge">${pics} 图</span>` : ''}${escapeHtml(p.title || '')}${modeBadge(p)}</div>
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
    const moreLabel = p.kind === 'user' || p.kind === 'her' ? '看看有没有新回复' : (p.updated ? '刷新回复' : '刷新回复（看楼主有没有后续）');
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
                        <div class="tb-floor-author">${escapeHtml(p.author || '匿名')}${p.kind === 'user' ? '<span class="tb-me-tag">我</span>' : ''}${p.kind === 'her' ? `<span class="tb-self-badge">${escapeHtml(p.woman || '她')}的小号</span>` : ''}${p.series?.n > 1 ? `<span class="df-series-badge">第 ${p.series.n} 回</span>` : ''}</div>
                        <div class="tb-floor-content">${escapeHtml(p.content || '')}</div>
                        ${picHtml}
                        <div class="tb-floor-meta">
                            <span class="tb-floor-time">${escapeHtml(p.time || '')}${p.date ? ' · ' + escapeHtml(p.date) : ''}</span>
                            <span>${icon('like', 13)} ${p.likes || 0}</span>
                        </div>
                        <div class="sp-post-actions" data-platform="dark" data-postid="${escapeHtml(p.id)}"></div>
                    </div>
                </div>
                <div class="tb-replies">
                    ${replies.length ? replies.map((r, i) => renderReply(r, i + 2, p)).join('') : '<div class="phone-empty-inline" style="padding:20px;text-align:center;">还没有人回</div>'}
                    ${waiting}
                </div>
                <button id="df-more-btn" class="df-more"${meta.busy ? ' disabled' : ''}>${icon('refresh', 15)} ${moreLabel}</button>
            </div>
            <div class="phone-thread-input">
                <button class="phone-thread-icon-btn sp-cmt-img" data-platform="dark" title="带一张图">${icon('image', 20)}</button>
                <textarea id="df-reply-input" rows="1" placeholder="${p.kind === 'user' ? '回一句…' : '回楼主…'}" maxlength="200"></textarea>
                <button id="df-reply-btn" title="回复">${icon('send', 18)}</button>
            </div>
        </div>
    `;
}

function renderReply(r, floor, p) {
    const imgs = Array.isArray(r.images) ? r.images : [];
    const picHtml = imgs.length ? renderImagesGrid(imgs, {
        hint: r.isUpdate ? (p.woman || '') : '', context: r.content || '', source: 'darkforum', allowReroll: !!r.isUpdate,
    }) : '';
    return `
        <div class="tb-floor${r.isUpdate ? ' df-update' : ''}">
            <div class="tb-floor-side">
                <div class="tb-floor-num">${floor}楼</div>
                <div class="tb-floor-av">${escapeHtml((r.author || '?').slice(0, 1))}</div>
            </div>
            <div class="tb-floor-body">
                <div class="tb-floor-author">${escapeHtml(r.author || '匿名')}${r.isOp ? '<span class="tb-op-tag">楼主</span>' : ''}${r.isUpdate ? '<span class="df-update-tag">更新</span>' : ''}${r.from === 'user' ? '<span class="tb-me-tag">我</span>' : ''}</div>
                <div class="tb-floor-content">${r.replyTo ? `<span class="tb-reply-to">回复 ${escapeHtml(r.replyTo)}：</span>` : ''}${escapeHtml(r.content || '')}</div>
                ${picHtml}
                <div class="tb-floor-time">${escapeHtml(r.time || '')}</div>
            </div>
        </div>
    `;
}

function renderCompose(chatId, women, friends) {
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
            <label class="df-row">发谁
                <select id="df-woman" class="phone-select">
                    <option value="">不发人，只发字</option>
                    <optgroup label="绿帽贴：发我的女人，让他们笑我">
                        ${women.map((w) => `<option value="${escapeHtml(w.name)}" data-mode="cuck">${escapeHtml(w.name)}</option>`).join('')}
                    </optgroup>
                    <optgroup label="炫耀贴：发网上刚拿下的，让他们眼红">
                        ${friends.length
                            ? friends.map((w) => `<option value="${escapeHtml(w.name)}" data-mode="brag">${escapeHtml(w.name)}${w.nick ? `（${escapeHtml(w.nick)}）` : ''}</option>`).join('')
                            : '<option value="" disabled>还没有网上认识的女人（到贴吧、小红书的帖子里加好友）</option>'}
                    </optgroup>
                </select>
            </label>
            <div id="df-mode-note" class="df-mode-note" hidden></div>
            <input id="df-post-title" class="phone-input tb-compose-input" type="text" placeholder="标题" maxlength="40">
            <textarea id="df-post-body" class="phone-input tb-compose-input" rows="5" placeholder="想说的话、想问的事…" maxlength="500" style="font-family:inherit;"></textarea>
            <div id="df-photo-opts" hidden>
                <label class="df-row">什么照片
                    <select id="df-shot" class="phone-select">
                        ${USER_SHOTS.map((s) => `<option value="${s.id}">${escapeHtml(s.label)}</option>`).join('')}
                    </select>
                </label>
                <label class="df-check"><input type="checkbox" id="df-face"> 露脸（回帖的人会认出她是谁；不勾就在眼睛上打黑条）</label>
            </div>
            <div class="sp-img-row" data-platform="dark"></div>
            <button id="df-submit-btn" class="tb-submit-btn">发 布</button>
        </div>
    `;
}

export function bindDarkForumHandlers(root, { onRefresh, onClear, onOpenPost, onBackToFeed, onCompose, onSubmit, onReply, onMore }) {
    const want = root.querySelector('#df-want');
    if (want) want.addEventListener('change', () => { meta.want = want.value; });
    root.querySelector('#df-refresh-btn')?.addEventListener('click', () => onRefresh(want?.value || ''));
    root.querySelector('#df-clear-btn')?.addEventListener('click', onClear);
    root.querySelector('#df-compose-btn')?.addEventListener('click', onCompose);
    root.querySelector('#df-more-btn')?.addEventListener('click', onMore);
    root.querySelectorAll('.df-wrap .tb-card[data-postid]').forEach((el) => el.addEventListener('click', () => onOpenPost(el.dataset.postid)));
    root.querySelector('.df-wrap [data-back-to-feed]')?.addEventListener('click', onBackToFeed);
    const woman = root.querySelector('#df-woman');
    const opts = root.querySelector('#df-photo-opts');
    const note = root.querySelector('#df-mode-note');
    const modeOf = () => woman?.selectedOptions?.[0]?.dataset?.mode || '';
    if (woman && opts) {
        woman.addEventListener('change', () => {
            opts.hidden = !woman.value;
            if (note) {
                const m = modeOf();
                note.hidden = !m;
                note.textContent = m === 'cuck' ? '绿帽贴：发的是自己的女人，回帖的人会笑你、说要替你用她。'
                    : m === 'brag' ? '炫耀贴：发的是网上刚认识就拿下的，回帖的人会眼红、求教程、要后续。' : '';
            }
        });
    }
    root.querySelector('#df-submit-btn')?.addEventListener('click', () => {
        const title = root.querySelector('#df-post-title')?.value.trim() || '';
        const body = root.querySelector('#df-post-body')?.value.trim() || '';
        if (!title && !body) { toastr.warning('写个标题或者写几句话'); return; }
        onSubmit({
            nick: root.querySelector('#df-nick')?.value.trim() || '',
            title, body,
            woman: woman?.value || '',
            mode: modeOf(),
            shot: root.querySelector('#df-shot')?.value || 'set4',
            showFace: !!root.querySelector('#df-face')?.checked,
        });
    });
    const input = root.querySelector('#df-reply-input');
    const btn = root.querySelector('#df-reply-btn');
    if (input && btn) {
        const send = () => { const t = input.value.trim(); input.value = ''; onReply(t); };
        btn.addEventListener('click', send);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    }
}
