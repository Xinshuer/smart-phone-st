// 表情包的界面（v27-H2）：气泡里的小图、输入框旁的表情面板、设置页里"同步表情包库"那一栏。
// 库和挑图在 lib/stickers.js。库是空的时候按钮、面板都不出现。

import * as Stickers from '../stickers.js';
import { escapeHtml } from '../util.js';
import { openImageViewer } from '../image-viewer.js';

const SMILE = '<svg class="sp-ico" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c.9 1.2 2.1 1.8 3.5 1.8s2.6-.6 3.5-1.8"/><path d="M9 9.5h.01M15 9.5h.01"/></svg>';

/** 输入框旁的表情按钮；库是空的返回 ''。 */
export function stickerBtnHtml() {
    return Stickers.count() ? `<button id="phone-sticker-btn" class="phone-thread-icon-btn" title="表情包">${SMILE}</button>` : '';
}

/** 气泡里的表情包：一张小图（gif 会动），点了看大图。图不在本机了就显示那行字。 */
export function stickerBubbleHtml(m) {
    const url = m?.sticker ? Stickers.urlOf(m.sticker) : '';
    if (!url) return `<div class="phone-sticker">${escapeHtml(m?.content || '〔表情包〕')}</div>`;
    return `<img class="sp-sticker-img" src="${escapeHtml(url)}" alt="${escapeHtml(m.content || '')}" title="${escapeHtml(m.content || '')}" loading="lazy">`;
}

let viewerBound = false;
function bindViewerOnce() {
    if (viewerBound) return;
    viewerBound = true;
    document.addEventListener('click', (e) => {
        const img = e.target?.closest?.('img.sp-sticker-img');
        if (!img || img.closest('.sp-stk-panel')) return;
        e.stopPropagation();
        openImageViewer([img.src], 0, {});
    }, true);
}

let curTab = '';
/**
 * 会话页挂上表情面板。
 * @param {HTMLElement} screen 会话页
 * @param {(st:{id,emo,desc,type}, label:string)=>void} onPick 点了一张：发出去
 */
export function bindStickerPanel(screen, onPick) {
    bindViewerOnce();
    const btn = screen.querySelector('#phone-sticker-btn');
    if (!btn) return;
    btn.addEventListener('click', (e) => {
        e.preventDefault();
        const bar = screen.querySelector('.phone-thread-input');
        const old = screen.querySelector('.sp-stk-panel');
        if (old) { old.remove(); return; }
        if (!bar) return;
        const panel = document.createElement('div');
        panel.className = 'sp-stk-panel';
        const draw = () => {
            const emos = Stickers.emos();
            if (curTab && !emos.includes(curTab)) curTab = '';
            const list = Stickers.all().filter(s => !curTab || s.emo.includes(curTab));
            panel.innerHTML = `
                <div class="sp-stk-tabs">${['', ...emos].map(t => `<button type="button" class="sp-stk-tab${t === curTab ? ' on' : ''}" data-tab="${escapeHtml(t)}">${escapeHtml(t || '全部')}</button>`).join('')}</div>
                <div class="sp-stk-grid">${list.map(s => `<button type="button" class="sp-stk-cell" data-id="${escapeHtml(s.id)}" title="${escapeHtml(Stickers.label(s))}"><img class="sp-sticker-img" src="${escapeHtml(Stickers.urlOf(s.id))}" alt="" loading="lazy"></button>`).join('') || '<div class="sp-stk-empty">这一类还没有</div>'}</div>`;
        };
        draw();
        panel.addEventListener('click', (ev) => {
            const tab = ev.target.closest('.sp-stk-tab');
            if (tab) { curTab = tab.dataset.tab || ''; draw(); return; }
            const cell = ev.target.closest('.sp-stk-cell');
            if (!cell) return;
            const st = Stickers.byId(cell.dataset.id);
            if (!st) return;
            panel.remove();
            onPick(st, Stickers.label(st, curTab));   // 在哪一页选的就写哪个情绪（v27-Q2）
        });
        bar.parentNode.insertBefore(panel, bar);
    });
}

// ─── 设置页 ───

/** 设置页里"表情包"那一栏的内容（外面的 section 和折叠由 settings.js 套）。 */
export function stickerSettingsBody() {
    const n = Stickers.count();
    const url = Stickers.settingsOf().url;
    return `
        <p class="phone-settings-hint">表情包库放在电脑上（姿势库那个服务的 /stickers/）。头一回连上会自动拉到手机里存着，以后不连电脑也能用；电脑上的库加了新图，点"同步"再拉一次。</p>
        <div class="phone-settings-row" id="sp-stk-count">已有 <b>${n}</b> 张${n ? '' : '（还没同步过，表情包功能先不出现）'}</div>
        <label class="phone-settings-row">
            表情包库地址（留空自动：跟 ComfyUI 同一台电脑的 8189 端口）
            <input id="sp-stk-url" type="text" class="phone-input" value="${escapeHtml(url)}" placeholder="http://电脑IP:8189/stickers">
        </label>
        <button type="button" id="sp-stk-sync" class="phone-btn">同步表情包库</button>`;
}

export function bindStickerSettings(root) {
    const btn = root.querySelector('#sp-stk-sync');
    if (!btn) return;
    const urlIn = root.querySelector('#sp-stk-url');
    urlIn?.addEventListener('change', () => { Stickers.setUrl(urlIn.value); });
    btn.addEventListener('click', async () => {
        const out = root.querySelector('#sp-stk-count');
        btn.disabled = true;
        const url = urlIn?.value?.trim() || '';
        if (url) await Stickers.setUrl(url);
        const r = await Stickers.sync({ url, onProgress: (d, t) => { if (out) out.textContent = `同步中 ${d}/${t}`; } });
        btn.disabled = false;
        if (out) out.innerHTML = r.ok ? `已有 <b>${r.count}</b> 张（这次新拉 ${r.added} 张${r.removed ? `，删掉 ${r.removed} 张` : ''}）` : `已有 <b>${r.count}</b> 张。${escapeHtml(r.error || '没同步成')}`;
        if (urlIn && r.base) urlIn.value = r.base;
        try { (r.ok ? toastr.success : toastr.warning)(r.ok ? `表情包库同步好了：${r.count} 张` : (r.error || '表情包库没同步成')); } catch { }
    });
}
