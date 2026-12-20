// 他自己截图（0.26，代号 P）：私聊、群聊页顶上的"截图"按钮 → 选从哪条到哪条（或者最近 N 条）→ 出一张他手机视角的截图，
// 存进酒馆的图片目录、记进 cs.chatShots 和照片来历（相册"聊天截图"那一栏、发帖配图、转发都能选到），
// 预览里能看大图（左右滑这个聊天里所有截图）、转发给联系人。画图本身在 lib/chat-shot.js。
//
// index.js 里只有一行：#phone-shot-btn 点了调 openShotPanel({ thread, container, relay, viewer })。

import { getContext } from '../../../../extensions.js';
import * as State from './state.js';
import * as ChatShot from './chat-shot.js';
import { escapeHtml } from './util.js';
import { icon } from './icons.js';
import { cut } from './text-safe.js';
import { openImageViewer } from './image-viewer.js';

const isGroup = (id) => typeof id === 'string' && id.startsWith('grp_');

/** 会话页顶上的按钮（messages.js 的 renderThread / renderGroupThread 里放）。 */
export function shotButton() {
    return `<button id="phone-shot-btn" class="phone-thread-icon-btn" title="截图（选几条聊天，出一张截图存进相册）">${icon('image', 19)}</button>`;
}

async function userAvatarUrl() {
    try {
        const P = await import('../../../../personas.js');
        if (P.user_avatar) return `/User Avatars/${encodeURIComponent(P.user_avatar)}`;
    } catch { /* 没有这个模块 */ }
    return '';
}

/** 这个对话截图要用的东西：标题、人数、头像。 */
async function sceneOf(chatId, thread) {
    const ctx = getContext();
    const user = ctx?.name1 || '我';
    const avatars = {};
    const ua = await userAvatarUrl();
    if (ua) avatars[user] = ua;
    if (isGroup(thread)) {
        const g = State.findGroup(thread);
        const members = g ? State.resolveGroupMembers(g).filter(m => !m.isDeleted) : [];
        for (const m of members) if (m.contact?.anchor?.referenceImage) avatars[m.nameSnapshot] = m.contact.anchor.referenceImage;
        return { user, title: g?.name || '群聊', memberCount: members.length, avatars, groupId: thread };
    }
    const c = State.findContact(thread);
    if (c?.anchor?.referenceImage) avatars[thread] = c.anchor.referenceImage;
    return { user, title: thread, avatars, thread };
}

/**
 * 截图面板。
 * @param {object} o
 * @param {string} o.thread 现在这个对话（私聊是名字，群聊是 grp_ 开头的 id）
 * @param {HTMLElement} o.container 弹窗挂在哪（手机框）
 * @param {(x:{fromThread:string, imageUrls:string[]})=>void} [o.relay] 转发给联系人（index.js 的 openRelayModal）
 * @param {object} [o.viewer] 大图的选项（index.js 的 viewerOpts()）
 */
export function openShotPanel({ thread, container, relay, viewer } = {}) {
    if (!thread || !container || document.getElementById('sp-shot-modal')) return;
    const ctx = getContext();
    const chatId = ctx?.chatId || 'default';
    const cs = State.getChatState(chatId);
    const user = ctx?.name1 || '我';
    const src = isGroup(thread) ? { groupId: thread } : { thread };
    const list = isGroup(thread) ? (cs.groupThreads?.[thread] || []) : (cs.threads?.[thread] || []);
    const total = list.length;
    const modal = document.createElement('div');
    modal.id = 'sp-shot-modal';
    modal.className = 'phone-forward-modal';
    if (!total) {
        modal.innerHTML = `<div class="phone-forward-card"><div class="phone-forward-header"><span>截图</span><button type="button" class="phone-forward-close">${icon('close', 18)}</button></div>
            <div class="phone-forward-body"><div class="pf-cmd-empty">这个对话里还没有消息，没东西可截</div></div></div>`;
        container.appendChild(modal);
        modal.querySelector('.phone-forward-close').addEventListener('click', () => modal.remove());
        return;
    }
    // 最近 60 条里选；默认最近 8 条
    const startAt = Math.max(1, total - 59);
    let a = Math.max(1, total - 7), b = total;
    let tapFirst = null;           // 点了一条、等点第二条
    const rows = [];
    for (let n = startAt; n <= total; n++) {
        const m = list[n - 1] || {};
        const who = m.me ? user : (m.from || '');
        const lines = ChatShot.pickLines(cs, { ...src, from: n, to: n, user });
        const txt = lines.map(l => l.text || '').filter(Boolean).join(' ') || (lines.some(l => l.pic) ? '〔照片〕' : '');
        rows.push(`<div class="sp-shot-row${m.me ? ' me' : ''}" data-n="${n}"><span class="sp-shot-n">${n}</span><b>${escapeHtml(cut(who, 12))}</b><span class="sp-shot-t">${escapeHtml(cut(txt.replace(/\s+/g, ' '), 60) || '（空）')}</span></div>`);
    }
    modal.innerHTML = `
        <div class="phone-forward-card sp-shot-card">
            <div class="phone-forward-header"><span>截图</span><button type="button" class="phone-forward-close" title="关闭">${icon('close', 18)}</button></div>
            <div class="phone-forward-body sp-shot-body">
                <div class="sp-shot-pick">
                    <div class="pf-cmd-section-label">截哪几条：先点开头那条，再点结尾那条；或者直接选最近几条</div>
                    <div class="sp-shot-quick">${[3, 5, 8, 12, 20].filter(k => k <= total || k === 3).map(k => `<button type="button" class="phone-btn sp-shot-last" data-k="${k}">最近 ${Math.min(k, total)} 条</button>`).join('')}</div>
                    <div class="sp-shot-list">${rows.join('')}</div>
                    <label class="sp-shot-opt"><input type="checkbox" id="sp-shot-mask"> 头像打码</label>
                </div>
                <div class="sp-shot-result" hidden></div>
            </div>
            <div class="phone-forward-footer">
                <button type="button" class="phone-forward-cancel">取消</button>
                <button type="button" class="phone-forward-submit" id="sp-shot-go">截图</button>
            </div>
        </div>`;
    container.appendChild(modal);
    const close = () => modal.remove();
    modal.querySelector('.phone-forward-close').addEventListener('click', close);
    modal.querySelector('.phone-forward-cancel').addEventListener('click', close);
    const go = modal.querySelector('#sp-shot-go');
    const paint = () => {
        modal.querySelectorAll('.sp-shot-row').forEach((r) => {
            const n = +r.dataset.n;
            r.classList.toggle('in', n >= a && n <= b);
            r.classList.toggle('first', tapFirst === n);
        });
        go.textContent = tapFirst != null ? '再点一条作结尾' : `截图（${b - a + 1} 条）`;
        go.disabled = tapFirst != null;
    };
    modal.querySelectorAll('.sp-shot-row').forEach((r) => r.addEventListener('click', () => {
        const n = +r.dataset.n;
        if (tapFirst == null) { tapFirst = n; a = n; b = n; }
        else { a = Math.min(tapFirst, n); b = Math.max(tapFirst, n); tapFirst = null; }
        paint();
    }));
    modal.querySelectorAll('.sp-shot-last').forEach((btn) => btn.addEventListener('click', () => {
        const k = +btn.dataset.k;
        tapFirst = null; b = total; a = Math.max(1, total - k + 1);
        paint();
    }));
    paint();
    // 默认那一段滚到眼前
    setTimeout(() => modal.querySelector('.sp-shot-row.in')?.scrollIntoView({ block: 'nearest' }), 0);

    go.addEventListener('click', async () => {
        go.disabled = true;
        go.textContent = '正在截…';
        try {
            const scene = await sceneOf(chatId, thread);
            const lines = ChatShot.pickLines(cs, { ...src, from: a, to: b, user });
            const shot = await ChatShot.render({
                viewer: user, title: scene.title, ...(scene.memberCount != null ? { memberCount: scene.memberCount } : {}),
                lines, avatars: scene.avatars, maskAvatars: !!modal.querySelector('#sp-shot-mask')?.checked,
                keep: { cs, ...src, from: a, to: b, by: 'user' },
            });
            if (!shot) { globalThis.toastr?.warning?.('截图没画出来'); paint(); return; }
            State.save();
            showResult(modal, { cs, shot, title: scene.title, thread, relay, viewer, again: () => { modal.querySelector('.sp-shot-pick').hidden = false; modal.querySelector('.sp-shot-result').hidden = true; resetFooter(); paint(); } });
        } catch (e) {
            console.error('[smart-phone 截图]', e);
            globalThis.toastr?.error?.('截图出错了');
            paint();
        }
    });
    const resetFooter = () => {
        const ft = modal.querySelector('.phone-forward-footer');
        ft.querySelectorAll('.sp-shot-after').forEach(x => x.remove());
        ft.querySelector('.phone-forward-cancel').hidden = false;
        go.hidden = false;
    };
}

/** 截好以后：预览、看大图、转发、再截一张。 */
function showResult(modal, { cs, shot, title, thread, relay, viewer, again }) {
    const box = modal.querySelector('.sp-shot-result');
    modal.querySelector('.sp-shot-pick').hidden = true;
    box.hidden = false;
    const saved = /^data:/i.test(shot.url) ? '没能存进酒馆的图片目录，这张只在这一次能用' : '已存进相册：发帖配图、转发时在"聊天里的图 · 聊天截图"里能选到';
    box.innerHTML = `
        <div class="sp-shot-note">${icon('check', 13)} ${escapeHtml(saved)}${shot.dropped ? `（太长了，最早的 ${shot.dropped} 条没截进去）` : ''}</div>
        <div class="sp-shot-preview"><img src="${escapeHtml(shot.url)}" alt="截图" title="点开看大图"></div>`;
    const ft = modal.querySelector('.phone-forward-footer');
    ft.querySelector('.phone-forward-cancel').hidden = true;
    modal.querySelector('#sp-shot-go').hidden = true;
    ft.insertAdjacentHTML('beforeend', `
        <button type="button" class="phone-btn sp-shot-after" data-act="again">再截一张</button>
        ${relay ? `<button type="button" class="phone-btn sp-shot-after" data-act="relay">${icon('share', 13)} 转发</button>` : ''}
        <button type="button" class="phone-forward-submit sp-shot-after" data-act="done">完成</button>`);
    const open = () => {
        const urls = ChatShot.list(cs).map(x => x.url).filter(Boolean);
        const at = Math.max(0, urls.indexOf(shot.url));
        openImageViewer(urls.length ? urls : [shot.url], urls.length ? at : 0, viewer || {});
    };
    box.querySelector('.sp-shot-preview img').addEventListener('click', open);
    ft.querySelectorAll('.sp-shot-after').forEach((btn) => btn.addEventListener('click', () => {
        const act = btn.dataset.act;
        if (act === 'again') again();
        else if (act === 'done') modal.remove();
        else if (act === 'relay') { modal.remove(); relay({ fromThread: isGroup(thread) ? title : thread, imageUrls: [shot.url] }); }
    }));
}
