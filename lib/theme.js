// 夜间模式（0.27）：浅色 / 夜间 / 跟着手机里的时间。
// 设置存在插件设置里：s.ui.theme = 'light' | 'dark' | 'auto'（没有这一项 = 浅色，老用户更新后界面不变）。
// "跟着手机里的时间"看的是插件自己的故事时间（clock.js），19:00 到第二天 6:00 算夜间；时间一走（自动走、调时间）马上跟着换。
// 换的办法：手机最外层 #smart-phone-shell 上挂 data-sp-theme="dark" / "light"，颜色全在 style.css 末尾"夜间模式"那一段。
// 聊天截图（chat-shot.js）是画布画的，不看这个，照旧是浅色。

import * as State from './state.js';
import * as Clock from './clock.js';
import { icon } from './icons.js';

export const MODES = ['light', 'dark', 'auto'];
export const MODE_LABEL = { light: '浅色', dark: '夜间', auto: '跟着手机里的时间' };
export const NIGHT_FROM = 19 * 60;   // 19:00 起算夜间
export const NIGHT_TO = 6 * 60;      // 到 6:00 为止

/** 设置里选的是哪一种。 */
export function mode() {
    const m = State.load().ui?.theme;
    return MODES.includes(m) ? m : 'light';
}

/** 一天里第几分钟算不算夜间。 */
export function isNightAt(minutes) {
    const m = Number(minutes) || 0;
    return m >= NIGHT_FROM || m < NIGHT_TO;
}

/** 眼下实际是浅色还是夜间。 */
export function effective(cs = Clock.current()) {
    const m = mode();
    if (m !== 'auto') return m;
    return isNightAt(Clock.now(cs).minutes) ? 'dark' : 'light';
}

const shell = () => document.getElementById('smart-phone-shell');

/** 照设置和故事时间挂上（没变就什么都不做）。index.js 在建手机壳、刷新、状态栏走字时调。 */
export function apply(root = shell()) {
    if (!root) return;
    const t = effective();
    if (root.dataset.spTheme !== t) root.dataset.spTheme = t;
    const btn = root.querySelector('.smart-phone-theme-btn');
    if (btn) {
        const want = t === 'dark' ? 'sun' : 'moon';
        if (btn.dataset.ico !== want) {
            btn.dataset.ico = want;
            btn.innerHTML = icon(want, 14);
        }
        const tip = t === 'dark' ? '换回浅色' : '换成夜间';
        if (btn.title !== tip) btn.title = tip;
    }
}

/** 换一种（设置里的三选一）。 */
export function setMode(m) {
    if (!MODES.includes(m)) return;
    const s = State.load();
    s.ui = { ...(s.ui || {}), theme: m };
    State.save();
    apply();
}

/** 状态栏上那个月亮 / 太阳：一点就在浅色、夜间之间换（原来是"跟着时间"的，换了以后就固定成这一种）。返回换成了哪种。 */
export function toggle() {
    const next = effective() === 'dark' ? 'light' : 'dark';
    setMode(next);
    return next;
}

/** 状态栏上那个按钮的 HTML。 */
export function toggleButtonHtml() {
    return `<button type="button" class="smart-phone-theme-btn" title="换成夜间" data-ico="moon">${icon('moon', 14)}</button>`;
}

let installed = false;
/** 启动时调一次：先挂上（手机还没打开，不会闪一下白），再登记"时间走了就重看一遍"、按钮点了就换。 */
export function install(root = shell(), { onToggle } = {}) {
    apply(root);
    if (installed) return;
    installed = true;
    Clock.onAdvance(() => apply());
    root?.addEventListener('click', (e) => {
        const b = e.target.closest?.('.smart-phone-theme-btn');
        if (!b) return;
        e.preventDefault();
        e.stopPropagation();
        const t = toggle();
        try { onToggle?.(t); } catch (err) { console.warn('[smart-phone] 换夜间以后刷新失败', err); }
    });
}
