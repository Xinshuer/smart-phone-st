// 停止所有画图（12-19 用户："给所有生图都做一个停止按钮，一键停止所有生图队列"）
//
// 手机外框右上角（状态栏下面）一个小按钮"停止画图 · 还剩 N 张"：有图在画或排着时才出来，没有就藏着。
// 点了调画图插件的 window.smartImageGen.stopAll()（正在画的打断、ComfyUI 里我们交的删掉、排着的全拿掉）。
// 排队的变化靠画图插件发的 window 事件 'smartImageGen:queue'；画图插件没装、是老版本（没有 stopAll）时按钮不出来。
//
// 停了以后：等图的格子收到 err.stopped，回到"还没画，点一下画这张"（picStopped 记着这几张，重画界面时不会自己又画起来）；
// 一键抽形象那一轮由 index.js 收到 'smartImageGen:stopped' 事件后收掉。

import { icon } from './icons.js';

// 点了停的那几张图（pic 标签）：界面重画时不自动再画，点一下格子才画。
// 记在这台设备的 localStorage 里：重开酒馆以后，停掉的图也不会一打开对话又自己画起来。只留最近 400 张。
const STOP_KEY = 'smartPhone.picStopped';
const stopSet = (() => {
    try { return new Set(JSON.parse(localStorage.getItem(STOP_KEY) || '[]')); } catch { return new Set(); }
})();
function saveStopped() {
    try {
        const arr = [...stopSet].slice(-400);
        localStorage.setItem(STOP_KEY, JSON.stringify(arr));
    } catch { /* 存不了就只在这一次打开里记着 */ }
}
export const picStopped = {
    has: (tag) => stopSet.has(tag),
    add: (tag) => { if (!tag || stopSet.has(tag)) return; stopSet.add(tag); saveStopped(); },
    delete: (tag) => { if (stopSet.delete(tag)) saveStopped(); },
};

/**
 * 格子换成"还没画，点一下画这张"。
 * @param {HTMLElement} slot
 * @param {() => void} onRetry 点了以后（已经从 picStopped 里拿掉、去掉 data-loaded）调它重新触发画图
 */
export function showPicStopped(slot, onRetry) {
    const tag = slot.dataset.pic || '';
    slot.classList.remove('phone-pic-failed', 'phone-pic-working');
    slot.classList.add('phone-pic-stopped');
    slot.innerHTML = `${icon('image', 22)}<span class="sp-stop-t">还没画</span><span class="phone-pic-retry sp-stop-go">点一下画</span>`;
    slot.addEventListener('click', (e) => {
        e.stopPropagation();
        picStopped.delete(tag);
        slot.classList.remove('phone-pic-stopped');
        slot.removeAttribute('data-loaded');
        onRetry?.();
    }, { once: true });
}

/**
 * 把停止按钮装到手机外框上。
 * @param {HTMLElement|null} frame .smart-phone-frame
 * @param {object} [opt]
 * @param {(result: object) => void} [opt.onStopped] 停完了（不管是谁点的停，画图插件设置里点的也算）
 * @param {() => number} [opt.extraCount] 画图插件那边还没排上、手机这边接着要画的张数（一键抽形象一个画完才排下一个）
 */
export function mountStopDrawButton(frame, { onStopped, extraCount } = {}) {
    if (!frame || frame.querySelector('.sp-stopdraw')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sp-stopdraw';
    btn.title = '停止所有画图：正在画的打断，排着的全部拿掉';
    btn.hidden = true;
    btn.innerHTML = `${icon('stop', 15)}<span class="sp-stopdraw-n"></span>`;
    frame.appendChild(btn);
    const label = btn.querySelector('.sp-stopdraw-n');
    // 按钮出来的时候每秒半看一次（一键抽形象的人数、刚停下这类没有排队事件的变化），藏着时不看
    let timer = null;
    const recheck = () => { try { paint(window.smartImageGen?.queueInfo?.()); } catch { /* 不要紧 */ } };
    // 摆在状态栏时间的右边、信号电池的左边（v27-Q2：时间现在是"周一 13:00"，原来按"13:00"定死的 left:66px 压住了时间，也点不到时间去调）
    const place = () => {
        try {
            const t = frame.querySelector('.smart-phone-time');
            if (!t || btn.hidden) return;
            const fr = frame.getBoundingClientRect(), tr = t.getBoundingClientRect();
            if (!tr.width) return;
            const ic = frame.querySelector('.smart-phone-icons')?.getBoundingClientRect();
            const left = Math.round(tr.right - fr.left + 8);
            const right = ic && ic.width ? Math.round(ic.left - fr.left - 6) : Math.round(fr.width - 110);
            btn.style.left = `${left}px`;
            btn.style.maxWidth = `${Math.max(56, right - left)}px`;
        } catch { /* 不要紧 */ }
    };
    const paint = (info) => {
        let more = 0;
        try { more = Math.max(0, Number(extraCount?.()) || 0); } catch { /* 不要紧 */ }
        const n = (Number(info?.total) || 0) + more;
        btn.hidden = !n || typeof window.smartImageGen?.stopAll !== 'function';
        if (!btn.disabled) {
            label.textContent = `停止画图 · 还剩 ${n} 张`;
            place();
            if (!btn.hidden && (btn.scrollWidth > btn.clientWidth + 1 || label.scrollWidth > label.clientWidth + 1)) label.textContent = `停止 · ${n} 张`;   // 窄屏放不下就写短
        }
        if (!btn.hidden && !timer) timer = setInterval(recheck, 1500);
        if (btn.hidden && timer) { clearInterval(timer); timer = null; }
    };
    window.addEventListener('smartImageGen:queue', (e) => paint(e.detail));
    window.addEventListener('smartImageGen:stopped', (e) => {
        try { onStopped?.(e.detail || {}); } catch (err) { console.warn('[smart-phone] 停了以后收尾出错', err); }
        recheck();
    });
    // 画图插件先加载、已经有图在画：先按现在的样子摆一次
    recheck();
    btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (btn.disabled) return;
        btn.disabled = true;
        label.textContent = '正在停…';
        try {
            await window.smartImageGen?.stopAll?.();
        } catch (err) {
            console.error('[smart-phone] 停止画图出错', err);
            toastr.error(`没停下来：${String(err?.message || err).slice(0, 100)}`);
        } finally {
            btn.disabled = false;
            recheck();
        }
    });
    // 拖手机壳的时候别把它当成拖的把手
    btn.addEventListener('mousedown', (e) => e.stopPropagation());
    btn.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
}
