// 点图看大图（0.24）：一组图里左右滑着看。
//
// 用法：openImageViewer(地址列表, 从第几张开始, 选项)。只认已经有地址的图，滑的时候不画图。
//   · 手机上：手指左右拖，图跟着手走，松手时过了一段距离（或者甩得快）才换下一张，没过就弹回去；
//     到头了不循环，拖起来发紧、松手弹回。往下拖一段关掉，点一下关掉。两根手指放大，放大以后一根手指拖着看，
//     放大的时候点一下先缩回去（放大的时候不左右换图，免得两个手势打架）。
//   · 电脑上：左右两个箭头按钮、键盘左右键换图，Esc 关掉；点图或者空白处关掉。
//   · 返回：手机上打开时往浏览记录里放一格，系统返回先关大图；手机酒馆应用（TauriTavern）的返回是替用户点
//     #option_close_chat，大图开着时这一下也只关大图（index.js 里"返回只收起手机界面"那一段在它后面）。
//   · 同一时间只有一个大图；DOM 里只放三张（当前、前一张、后一张），前后两张顺带预载，聊天再长也只加载这三张。
//
// 范围（这一组图是哪些）由 viewerScopeFor 从点的那张图往上找：
//   对话 #phone-thread-body → 这个对话里所有显示出来的图（按消息顺序，转发的聊天记录里的图也算）；
//   帖子详情 .tb-detail-body（贴吧、匿名论坛）/ .xhs-detail / 朋友圈的一条 .moments-card → 这一帖里的图
//   （正文、楼主更新、评论按楼的顺序）；列表上的帖子卡片 [data-postid] → 交给调用方按这一帖的记录给地址。
//   地址读格子里 img 现在的 src（别的地方换了显示的图，这里自然跟着换）。

import { icon } from './icons.js';

const SCOPE_SEL = '#phone-thread-body, .tb-detail-body, .xhs-detail, .moments-card, [data-iv-scope]';
const GAP = 16;            // 两张图之间的空隙（px）
const TAP_MS = 450;        // 按下到抬起不超过这么久、也没怎么动，算点了一下
const MOVE_SLOP = 8;       // 动了这么多才算拖
const MAX_SCALE = 4;

let cur = null;            // 现在开着的那个
let swallowPop = false;    // 不是用返回关掉的：自己退掉放进去的那一格，这一次 popstate 不往下传
let swallowTimer = null;
let globalBound = false;

export function isImageViewerOpen() { return !!cur; }
export function closeImageViewer() { if (cur) cur.close(); }

/** 只取看得见的图（隐藏起来的备用图不算）；已经不在页面上的（点了以后界面重画了）照样算。 */
function shown(img) {
    if (!img.getAttribute('src')) return false;
    if (!img.isConnected) return true;
    return img.getClientRects().length > 0;
}

/**
 * 点的这张图属于哪一组。
 * @param {HTMLImageElement} img
 * @param {{ postImages?: (card: Element) => string[] }} [o] 列表上的帖子卡片：按这一帖的记录给地址
 * @returns {{ urls: string[], index: number }}
 */
export function viewerScopeFor(img, o = {}) {
    const src = img?.src || '';
    if (!src) return { urls: [], index: 0 };
    const scope = img.closest(SCOPE_SEL);
    if (scope) {
        const imgs = [...scope.querySelectorAll('img.phone-pic')].filter((x) => x === img || shown(x));
        const index = imgs.indexOf(img);
        if (index >= 0) return { urls: imgs.map((x) => x.src), index };
    }
    const card = img.closest('[data-postid]');
    if (card && typeof o.postImages === 'function') {
        let urls = [];
        try { urls = (o.postImages(card) || []).filter(Boolean); } catch { urls = []; }
        let index = urls.indexOf(src);
        if (index < 0) { urls = [src, ...urls]; index = 0; }
        return { urls, index };
    }
    // 别的地方：同一个图片格子里的几张
    const grid = img.closest('.phone-img-grid');
    if (grid) {
        const imgs = [...grid.querySelectorAll('img.phone-pic')].filter((x) => x === img || shown(x));
        const index = imgs.indexOf(img);
        if (index >= 0) return { urls: imgs.map((x) => x.src), index };
    }
    return { urls: [src], index: 0 };
}

/**
 * 一帖的记录里所有已经有地址的图：正文的图，再按楼的顺序是回帖 / 评论里带的图。
 * @param {object} post
 * @param {(entry: string) => string|null} toUrl 把一项（地址或者 pic 标签）换成地址，还没画出来的给 null
 */
export function postImageUrls(post, toUrl) {
    if (!post) return [];
    const out = [];
    const add = (arr) => { if (Array.isArray(arr)) for (const e of arr) { const u = toUrl(e); if (u) out.push(u); } };
    add(Array.isArray(post.images) && post.images.length ? post.images : (post.pic ? [post.pic] : []));
    for (const r of (Array.isArray(post.replies) ? post.replies : [])) add(r?.images);
    for (const c of (Array.isArray(post.comments) ? post.comments : [])) add(c?.images);
    return out;
}

/**
 * 选图面板里每个小方块角上加一个"放大看"的按钮，点了在大图里看这个面板里的图。
 * 小方块本身点一下还是选上 / 拿掉，不变。
 * @param {Element} container 面板
 * @param {string} cellSel 小方块的选择器（里面要有 img）
 * @param {object} [opts] 传给 openImageViewer 的选项
 */
export function bindPanelZoom(container, cellSel, opts = {}) {
    if (!container) return;
    const cells = () => [...container.querySelectorAll(cellSel)].filter((c) => c.querySelector('img[src]'));
    for (const cell of cells()) {
        if (cell.querySelector(':scope > .sp-iv-zoom')) continue;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sp-iv-zoom';
        b.title = '放大看';
        b.innerHTML = icon('search', 13);
        b.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const list = cells();
            const urls = list.map((c) => c.querySelector('img[src]').src);
            openImageViewer(urls, Math.max(0, list.indexOf(cell)), opts);
        });
        cell.appendChild(b);
    }
}

function bindGlobalOnce() {
    if (globalBound) return;
    globalBound = true;
    // 系统返回（浏览记录那条路）：大图开着先关大图。capture：在 index.js 的 popstate 之前，拦下以后它就不动手机界面
    window.addEventListener('popstate', (e) => {
        if (swallowPop) {
            swallowPop = false;
            clearTimeout(swallowTimer);
            e.stopImmediatePropagation();
            return;
        }
        if (cur && cur.pushed) {
            cur.pushed = false;
            e.stopImmediatePropagation();
            cur.close();
        }
    }, true);
    // 手机酒馆应用的返回：替用户点一下"关闭聊天"（不是真点击）。挂在 window 上，比 index.js 挂在 document 上的那个先收到
    window.addEventListener('click', (e) => {
        if (!cur || e.isTrusted) return;
        if (!e.target?.closest?.('#option_close_chat')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        cur.close();
    }, true);
}

/**
 * 打开大图。
 * @param {string[]} list 这一组图的地址（按顺序）
 * @param {number} [start=0] 从第几张开始（0 起）
 * @param {object} [opts]
 * @param {boolean} [opts.touch] 触屏设备（不给就自己看）：触屏不放左右箭头
 * @param {boolean} [opts.useHistory] 打开时往浏览记录里放一格，让系统返回能关掉大图
 * @param {(url: string) => Promise<string>|string} [opts.describeError] 图加载不出来时写什么
 * @param {(index: number, url: string) => void} [opts.onChange] 换到了哪一张
 */
export function openImageViewer(list, start = 0, opts = {}) {
    const urls = (Array.isArray(list) ? list : [list]).filter((u) => typeof u === 'string' && u);
    if (!urls.length) return null;
    if (cur) cur.close(true);
    bindGlobalOnce();
    const touch = opts.touch ?? (('ontouchstart' in window) || navigator.maxTouchPoints > 0);
    const n = urls.length;
    let idx = Math.min(Math.max(0, start | 0), n - 1);

    const overlay = document.createElement('div');
    overlay.id = 'sp-lightbox';
    overlay.className = `sp-iv${touch ? ' sp-iv-touch' : ' sp-iv-desk'}${n > 1 ? '' : ' sp-iv-single'}`;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', '看大图');
    // ST 手机版给 <html> 加了 transform，fixed 的 100% 会变成 0×0（见 index.js fixMobileShellPos）：用 visualViewport 的像素值撑开
    overlay.setAttribute('style', [
        'position: fixed !important', 'top: 0 !important', 'left: 0 !important',
        'z-index: 2147483647 !important', 'touch-action: none !important',      // 盖过悬浮按钮（2147483646）
    ].join('; '));
    overlay.innerHTML = `
        <div class="sp-iv-bg"></div>
        <div class="sp-iv-track"></div>
        <div class="sp-iv-top">
            <span class="sp-iv-count"></span>
            <button type="button" class="sp-iv-btn sp-iv-close" title="关闭" aria-label="关闭">${icon('close', 22)}</button>
        </div>
        <button type="button" class="sp-iv-btn sp-iv-nav sp-iv-prev" title="上一张（←）" aria-label="上一张">${icon('back', 26)}</button>
        <button type="button" class="sp-iv-btn sp-iv-nav sp-iv-next" title="下一张（→）" aria-label="下一张">${icon('chevRight', 26)}</button>`;
    const track = overlay.querySelector('.sp-iv-track');
    const bg = overlay.querySelector('.sp-iv-bg');
    const countEl = overlay.querySelector('.sp-iv-count');
    const prevBtn = overlay.querySelector('.sp-iv-prev');
    const nextBtn = overlay.querySelector('.sp-iv-next');

    let W = 0, H = 0;
    const measure = () => {
        const vw = window.visualViewport ? window.visualViewport.width : window.innerWidth;
        const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
        W = Math.round(vw); H = Math.round(vh);
        overlay.style.setProperty('width', W + 'px', 'important');
        overlay.style.setProperty('height', H + 'px', 'important');
    };

    // 三张：前一张、当前、后一张（换图时挪元素，不重新加载）
    const makeSlide = () => {
        const s = document.createElement('div');
        s.className = 'sp-iv-slide';
        s.innerHTML = '<img class="sp-iv-img" alt="" draggable="false"><div class="sp-iv-msg"></div>';
        const img = s.querySelector('img');
        img.decoding = 'async';
        img.addEventListener('load', () => { s.classList.remove('sp-iv-loading'); });
        img.addEventListener('error', () => {
            const url = img.getAttribute('src') || '';
            if (!url) return;
            s.classList.remove('sp-iv-loading');
            s.classList.add('sp-iv-failed');
            const msg = s.querySelector('.sp-iv-msg');
            msg.textContent = '这张图看不了';
            Promise.resolve(opts.describeError ? opts.describeError(url) : '').then((t) => {
                if (t && img.getAttribute('src') === url) msg.textContent = t;
            }).catch(() => {});
        });
        s.zoom = { s: 1, tx: 0, ty: 0 };
        track.appendChild(s);
        return s;
    };
    let slides = [makeSlide(), makeSlide(), makeSlide()];   // [前, 当前, 后]

    const fill = (slide, i) => {
        const img = slide.querySelector('img');
        slide.dataset.i = String(i);
        if (i < 0 || i >= n) {
            slide.hidden = true;
            if (img.getAttribute('src')) img.removeAttribute('src');
            return;
        }
        slide.hidden = false;
        const url = urls[i];
        if (img.getAttribute('src') !== url) {
            slide.classList.remove('sp-iv-failed');
            slide.classList.add('sp-iv-loading');
            slide.querySelector('.sp-iv-msg').textContent = '';
            img.src = url;
            if (img.complete && img.naturalWidth) slide.classList.remove('sp-iv-loading');
        }
    };
    const applyZoom = (slide, animate = false) => {
        const img = slide.querySelector('img');
        const z = slide.zoom;
        img.style.transition = animate ? 'transform 200ms ease-out' : 'none';
        img.style.transform = (z.s === 1 && !z.tx && !z.ty) ? '' : `translate(${z.tx}px, ${z.ty}px) scale(${z.s})`;
    };
    const resetZoom = (slide, animate = false) => { slide.zoom = { s: 1, tx: 0, ty: 0 }; applyZoom(slide, animate); };
    const layout = () => {
        slides.forEach((s, k) => {
            s.style.transform = `translate3d(${(k - 1) * (W + GAP)}px, 0, 0)`;
        });
    };
    const setTrack = (x, animate = false, ms = 240) => {
        track.style.transition = animate ? `transform ${ms}ms cubic-bezier(.2,.7,.2,1)` : 'none';
        track.style.transform = x ? `translate3d(${x}px, 0, 0)` : '';
    };
    const paint = () => {
        fill(slides[0], idx - 1);
        fill(slides[1], idx);
        fill(slides[2], idx + 1);
        countEl.textContent = n > 1 ? `${idx + 1} / ${n}` : '';
        prevBtn.disabled = idx <= 0;
        nextBtn.disabled = idx >= n - 1;
        overlay.dataset.index = String(idx);
        overlay.dataset.total = String(n);
    };

    let busy = null;   // 正在换图的动画
    const finishBusy = () => { if (busy) { const f = busy; busy = null; f(); } };
    const commit = (dir) => {
        const old = slides[1];
        if (dir > 0) slides = [slides[1], slides[2], slides[0]];
        else slides = [slides[2], slides[0], slides[1]];
        idx += dir;
        resetZoom(old);
        layout();
        setTrack(0);
        paint();
        try { opts.onChange?.(idx, urls[idx]); } catch { /* 不要紧 */ }
    };
    const go = (dir) => {
        finishBusy();
        if (closing) return;
        const target = idx + dir;
        if (target < 0 || target >= n) { bounce(dir); return; }
        setTrack(-dir * (W + GAP), true);
        let done = false;
        const end = () => { if (done) return; done = true; track.removeEventListener('transitionend', end); clearTimeout(t); busy = null; commit(dir); };
        const t = setTimeout(end, 320);
        track.addEventListener('transitionend', end);
        busy = end;
    };
    /** 到头了：往那边顶一下再弹回来。 */
    const bounce = (dir) => {
        overlay.classList.add('sp-iv-edge');
        setTrack(-dir * 46, true, 130);
        setTimeout(() => { setTrack(0, true, 220); }, 130);
        setTimeout(() => overlay.classList.remove('sp-iv-edge'), 380);
    };

    // ── 关掉 ──
    let closing = false;
    const onResize = () => { measure(); layout(); };
    const onKey = (e) => {
        if (closing) return;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Escape') {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (e.key === 'Escape') close();
            else go(e.key === 'ArrowLeft' ? -1 : 1);
        }
    };
    const close = (instant = false) => {
        if (closing) return;
        closing = true;
        finishBusy();
        window.removeEventListener('keydown', onKey, true);
        window.visualViewport?.removeEventListener('resize', onResize);
        window.removeEventListener('resize', onResize);
        if (cur === api) cur = null;
        if (api.pushed) {
            api.pushed = false;
            swallowPop = true;
            clearTimeout(swallowTimer);
            swallowTimer = setTimeout(() => { swallowPop = false; }, 1500);
            try { history.back(); } catch { swallowPop = false; }
        }
        if (instant) { overlay.remove(); return; }
        // 淡出一小会儿再拿掉：这期间大图还盖着，手指抬起时补发的那一下点击落在它上面，不会点到底下的东西
        overlay.classList.add('sp-iv-closing');
        setTimeout(() => overlay.remove(), 320);
    };

    // ── 手势 ──
    let g = null;
    const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const mid = (a, b) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
    const center = () => { const r = overlay.getBoundingClientRect(); return { x: r.left + W / 2, y: r.top + H / 2 }; };
    const clampPan = (slide) => {
        const img = slide.querySelector('img');
        const z = slide.zoom;
        const mx = Math.max(0, (img.clientWidth * z.s - W) / 2);
        const my = Math.max(0, (img.clientHeight * z.s - H) / 2);
        z.tx = Math.min(mx, Math.max(-mx, z.tx));
        z.ty = Math.min(my, Math.max(-my, z.ty));
    };
    const startOne = (t) => {
        const z = slides[1].zoom;
        const now = Date.now();
        g = { mode: 'pending', x0: t.clientX, y0: t.clientY, t0: now, dx: 0, dy: 0, samples: [{ x: t.clientX, y: t.clientY, t: now }], tx0: z.tx, ty0: z.ty, moved: false };
    };
    const startPinch = (a, b) => {
        const z = slides[1].zoom;
        if (g?.mode === 'swipe') setTrack(0, true);
        if (g?.mode === 'down') { slides[1].style.transform = `translate3d(0,0,0)`; bg.style.opacity = ''; }
        g = { mode: 'pinch', d0: dist(a, b) || 1, s0: z.s, m0: mid(a, b), tx0: z.tx, ty0: z.ty, moved: true };
    };
    const resetDown = (animate) => {
        const s = slides[1];
        s.style.transition = animate ? 'transform 200ms ease-out' : 'none';
        s.style.transform = `translate3d(0,0,0)`;
        bg.style.transition = animate ? 'opacity 200ms ease-out' : 'none';
        bg.style.opacity = '';
        setTimeout(() => { s.style.transition = ''; }, 220);
    };

    overlay.addEventListener('touchstart', (e) => {
        if (closing) return;
        if (e.target.closest('.sp-iv-btn')) { g = null; return; }
        finishBusy();
        if (e.touches.length >= 2) startPinch(e.touches[0], e.touches[1]);
        else if (e.touches.length === 1) startOne(e.touches[0]);
    }, { passive: true });

    overlay.addEventListener('touchmove', (e) => {
        if (!g || closing) return;
        if (e.cancelable) e.preventDefault();
        const slide = slides[1];
        if (g.mode === 'pinch') {
            if (e.touches.length < 2) return;
            const [a, b] = e.touches;
            const c = center();
            const s = Math.min(MAX_SCALE, Math.max(0.6, g.s0 * dist(a, b) / g.d0));
            const m = mid(a, b);
            // 两指中间那一点跟着手指走
            const qx = (g.m0.x - c.x - g.tx0) / g.s0;
            const qy = (g.m0.y - c.y - g.ty0) / g.s0;
            slide.zoom = { s, tx: m.x - c.x - s * qx, ty: m.y - c.y - s * qy };
            applyZoom(slide);
            return;
        }
        const t = e.touches[0];
        if (!t) return;
        const now = Date.now();
        // 速度按最近一百来毫秒算（甩一下：距离短但快，也换图）
        g.samples.push({ x: t.clientX, y: t.clientY, t: now });
        while (g.samples.length > 2 && now - g.samples[0].t > 120) g.samples.shift();
        g.dx = t.clientX - g.x0;
        g.dy = t.clientY - g.y0;
        if (g.mode === 'pending') {
            if (Math.hypot(g.dx, g.dy) < MOVE_SLOP) return;
            g.moved = true;
            if (slide.zoom.s > 1.02) g.mode = 'pan';
            else if (Math.abs(g.dx) > Math.abs(g.dy)) g.mode = n > 1 ? 'swipe' : 'edge';
            else g.mode = g.dy > 0 ? 'down' : 'none';
        }
        if (g.mode === 'swipe' || g.mode === 'edge') {
            let off = g.dx;
            const atEdge = g.mode === 'edge' || (idx === 0 && off > 0) || (idx === n - 1 && off < 0);
            if (atEdge) off = off * 0.3;          // 到头了：拖起来发紧
            overlay.classList.toggle('sp-iv-edge', atEdge && Math.abs(off) > 6);
            setTrack(off);
        } else if (g.mode === 'down') {
            const dy = Math.max(0, g.dy);
            slide.style.transition = 'none';
            slide.style.transform = `translate3d(${(g.dx) * 0.3}px, ${dy}px, 0) scale(${Math.max(0.8, 1 - dy / 1600)})`;
            bg.style.transition = 'none';
            bg.style.opacity = String(Math.max(0.25, 1 - dy / 420));
        } else if (g.mode === 'pan') {
            slide.zoom.tx = g.tx0 + g.dx;
            slide.zoom.ty = g.ty0 + g.dy;
            applyZoom(slide);
        }
    }, { passive: false });

    const onEnd = (e) => {
        if (!g || closing) return;
        const slide = slides[1];
        if (e.touches && e.touches.length > 0) {
            // 两指里抬起了一根：剩下那根接着拖（放大着的时候），不算点了一下
            if (g.mode === 'pinch') {
                const z = slide.zoom;
                if (z.s < 1) { resetZoom(slide, true); }
                startOne(e.touches[0]);
                g.mode = slide.zoom.s > 1.02 ? 'pan' : 'none';
                g.moved = true;
            }
            return;
        }
        const mode = g.mode;
        const gg = g;
        g = null;
        // 松手时的速度：手指停住一会儿再抬起来的不算甩
        gg.vx = 0; gg.vy = 0;
        const sm = gg.samples || [];
        const last = sm[sm.length - 1];
        if (sm.length >= 2 && Date.now() - last.t < 80) {
            const first = sm[0];
            const dt = Math.max(1, last.t - first.t);
            gg.vx = (last.x - first.x) / dt;
            gg.vy = (last.y - first.y) / dt;
        }        if (mode === 'pending') {
            if (!gg.moved && Date.now() - gg.t0 <= TAP_MS) {
                if (e.cancelable) e.preventDefault();       // 不要再补发一下点击
                if (slide.zoom.s > 1.02) resetZoom(slide, true);
                else close();
            }
            return;
        }
        if (e.cancelable) e.preventDefault();
        if (mode === 'swipe' || mode === 'edge') {
            overlay.classList.remove('sp-iv-edge');
            const far = W * 0.18;
            let dir = 0;
            if (gg.dx < -far || (gg.vx < -0.35 && gg.dx < -24)) dir = 1;
            else if (gg.dx > far || (gg.vx > 0.35 && gg.dx > 24)) dir = -1;
            if (mode === 'swipe' && dir && idx + dir >= 0 && idx + dir < n) go(dir);
            else setTrack(0, true, 260);            // 没过 / 到头了：弹回去
        } else if (mode === 'down') {
            if (gg.dy > 110 || (gg.vy > 0.6 && gg.dy > 40)) close();
            else resetDown(true);
        } else if (mode === 'pan') {
            clampPan(slide);
            applyZoom(slide, true);
        } else if (mode === 'pinch') {
            if (slide.zoom.s <= 1.02) resetZoom(slide, true);
            else { clampPan(slide); applyZoom(slide, true); }
        }
    };
    overlay.addEventListener('touchend', onEnd, { passive: false });
    overlay.addEventListener('touchcancel', () => {
        // 长按时系统弹了菜单之类的：手势作废，全都放回原样
        if (!g) return;
        g = null;
        overlay.classList.remove('sp-iv-edge');
        setTrack(0, true);
        resetDown(true);
        const slide = slides[1];
        if (slide.zoom.s <= 1.02) resetZoom(slide, true);
    }, { passive: true });

    // 鼠标 / 键盘
    overlay.addEventListener('click', (e) => {
        e.stopPropagation();
        if (closing) return;
        const btn = e.target.closest('.sp-iv-btn');
        if (btn) {
            e.preventDefault();
            if (btn.classList.contains('sp-iv-close')) close();
            else if (btn.classList.contains('sp-iv-prev')) go(-1);
            else if (btn.classList.contains('sp-iv-next')) go(1);
            return;
        }
        if (touch) return;          // 触屏上点一下在 touchend 里处理过了
        close();
    });
    overlay.addEventListener('dblclick', (e) => e.preventDefault());

    const api = {
        pushed: false,
        close: (instant) => close(instant),
        go,
        get index() { return idx; },
        get urls() { return urls.slice(); },
        el: overlay,
    };

    measure();
    layout();
    paint();
    (document.documentElement || document.body).appendChild(overlay);
    window.visualViewport?.addEventListener('resize', onResize);
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKey, true);
    if (opts.useHistory) {
        try { history.pushState({ ...(history.state || {}), spViewer: 1 }, ''); api.pushed = true; } catch { /* 不要紧 */ }
    }
    cur = api;
    return api;
}
