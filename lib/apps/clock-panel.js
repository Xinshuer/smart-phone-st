// 调时间的面板 + 设置页里"时间"那一栏（0.26，代号 T）。
// 时间只能往后调：选的钟点比现在早，面板上明说"会跳到下个周X"。

import * as Clock from '../clock.js';
import { load, save } from '../state.js';
import { escapeHtml } from '../util.js';

const WEEK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const pad = (n) => String(n).padStart(2, '0');

function fmtDur(min) {
    const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
    return [d ? `${d} 天` : '', h ? `${h} 小时` : '', m ? `${m} 分钟` : ''].filter(Boolean).join(' ') || '0 分钟';
}

function toast(kind, msg) { try { window.toastr?.[kind]?.(msg, '📱 手机时间', { timeOut: 3000 }); } catch {} }

/**
 * 弹出调时间的面板。
 * @param {HTMLElement} container 放在哪（手机框里）
 * @param {{cs: object, onDone?: Function}} o
 */
export function openClockPanel(container, { cs, onDone } = {}) {
    if (!container || !cs) return;
    container.querySelector('#phone-clock-modal')?.remove();
    const n = Clock.now(cs);
    // 默认选一小时以后
    const sel = { weekday: n.weekday, hh: (n.hh + 1) % 24, mm: n.mm - (n.mm % 5) };
    if (n.hh === 23) sel.weekday = (n.weekday % 7) + 1;
    const hours = Array.from({ length: 24 }, (_, i) => i);
    const mins = Array.from({ length: 12 }, (_, i) => i * 5);
    const html = `<div class="phone-modal-bg" id="phone-clock-modal">
        <div class="phone-modal sp-clock-modal">
            <div class="phone-modal-hd">调时间</div>
            <div class="phone-modal-body">
                <div class="sp-clock-now">现在：<b>${escapeHtml(n.text)}</b></div>
                <div class="sp-clock-label">调到星期几</div>
                <div class="sp-clock-week">${WEEK.map((w, i) => `<button type="button" class="sp-clock-wd" data-wd="${i + 1}">${w}</button>`).join('')}</div>
                <div class="sp-clock-label">几点几分</div>
                <div class="sp-clock-hm">
                    <select class="phone-select sp-clock-hh">${hours.map(h => `<option value="${h}">${pad(h)} 点</option>`).join('')}</select>
                    <select class="phone-select sp-clock-mm">${mins.map(m => `<option value="${m}">${pad(m)} 分</option>`).join('')}</select>
                </div>
                <div class="sp-clock-quick">
                    <button type="button" class="phone-btn" data-add="10">过 10 分钟</button>
                    <button type="button" class="phone-btn" data-add="60">过 1 小时</button>
                    <button type="button" class="phone-btn" data-add="180">过 3 小时</button>
                    <button type="button" class="phone-btn" data-morning="1">到明天早上 8 点</button>
                </div>
                <div class="sp-clock-preview"></div>
                <p class="phone-settings-hint sp-clock-hint">时间只能往后调，不能往前拨。选的钟点比现在早，就是下个星期的那一天。</p>
            </div>
            <div class="phone-modal-ft">
                <button class="phone-btn" data-modal-cancel>取消</button>
                <button class="phone-btn phone-btn-primary sp-clock-ok">往后调</button>
            </div>
        </div>
    </div>`;
    container.insertAdjacentHTML('beforeend', html);
    const modal = container.querySelector('#phone-clock-modal');
    const hh = modal.querySelector('.sp-clock-hh'), mm = modal.querySelector('.sp-clock-mm');
    const preview = modal.querySelector('.sp-clock-preview');
    const paint = () => {
        hh.value = String(sel.hh); mm.value = String(sel.mm);
        modal.querySelectorAll('.sp-clock-wd').forEach(b => b.classList.toggle('on', Number(b.dataset.wd) === sel.weekday));
        const add = Clock.minutesUntil(cs, sel);
        const target = `${WEEK[sel.weekday - 1]} ${pad(sel.hh)}:${pad(sel.mm)}`;
        const nextWeek = sel.weekday < n.weekday || (sel.weekday === n.weekday && add > 1440);
        preview.innerHTML = nextWeek
            ? `<span class="sp-clock-warn">${escapeHtml(target)} 比现在早，会跳到<b>下个${WEEK[sel.weekday - 1]}</b> ${pad(sel.hh)}:${pad(sel.mm)}</span>（往后走 ${fmtDur(add)}）`
            : `调到 <b>${escapeHtml(target)}</b>（往后走 ${fmtDur(add)}）`;
    };
    const close = () => modal.remove();
    modal.querySelectorAll('.sp-clock-wd').forEach(b => b.addEventListener('click', () => { sel.weekday = Number(b.dataset.wd); paint(); }));
    hh.addEventListener('change', () => { sel.hh = Number(hh.value); paint(); });
    mm.addEventListener('change', () => { sel.mm = Number(mm.value); paint(); });
    modal.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => {
        const t = n.minutes + Number(b.dataset.add);
        sel.weekday = ((n.weekday - 1 + Math.floor(t / 1440)) % 7) + 1;
        sel.hh = Math.floor((t % 1440) / 60); sel.mm = (t % 1440) % 60;
        if (!mins.includes(sel.mm)) { const o = document.createElement('option'); o.value = String(sel.mm); o.textContent = `${pad(sel.mm)} 分`; mm.appendChild(o); }
        paint();
    }));
    modal.querySelector('[data-morning]')?.addEventListener('click', () => { sel.weekday = (n.weekday % 7) + 1; sel.hh = 8; sel.mm = 0; paint(); });
    modal.querySelectorAll('[data-modal-cancel]').forEach(b => b.addEventListener('click', close));
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    modal.querySelector('.sp-clock-ok')?.addEventListener('click', () => {
        const went = Clock.advanceTo(cs, sel);
        save();
        close();
        toast('success', `现在是${Clock.now(cs).text}（往后走了 ${fmtDur(went)}）`);
        try { onDone?.(went); } catch {}
    });
    paint();
}

/** 设置页里"时间"那一栏。 */
export function renderClockSettings() {
    const cs = Clock.current();
    const s = load();
    const step = Number.isFinite(s.storyTime?.step) ? s.storyTime.step : 10;
    const home = cs?.clock?.home || '';
    const guess = cs ? Clock.homeOf(cs) : null;
    const opt = (v, label, on) => `<option value="${v}"${on ? ' selected' : ''}>${escapeHtml(label)}</option>`;
    return `
            <section class="phone-settings-section sp-clock-section">
                <div class="phone-settings-header">
                    <h3>🕐 时间</h3>
                </div>
                <div class="phone-section-body" data-section="clock">
                <p class="phone-settings-hint">手机上的时间不跟现实走：每个聊天从周一下午一点开始，发消息、正文每回一楼都会往后走一点。时间只能往后调。</p>
                <div class="sp-clock-row"><span>现在是 <b class="sp-clock-cur">${escapeHtml(cs ? Clock.now(cs).text : '周一 13:00')}</b></span>
                    <button type="button" id="phone-clock-open" class="phone-btn">调时间</button></div>
                <label class="phone-settings-row">
                    正文每回一楼，手机上的时间往后走
                    <select id="phone-clock-step" class="phone-select">
                        ${[[0, '不走'], [5, '5 分钟'], [10, '10 分钟'], [20, '20 分钟'], [30, '30 分钟'], [60, '1 小时']].map(([v, l]) => opt(v, l, v === step)).join('')}
                    </select>
                </label>
                <label class="phone-settings-row">
                    他在哪（外国的人按这个算她那边几点）
                    <select id="phone-clock-home" class="phone-select">
                        ${opt('', `自动${guess && !home ? `（现在算的是${Clock.PLACES[guess].name}）` : ''}`, !home)}
                        ${Object.entries(Clock.PLACES).map(([k, p]) => opt(k, p.name, k === home)).join('')}
                    </select>
                </label>
                </div>
            </section>`;
}

/** 设置页"时间"那一栏的按钮。 */
export function bindClockSettings(root, { onChange } = {}) {
    if (!root) return;
    const cs = Clock.current();
    root.querySelector('#phone-clock-open')?.addEventListener('click', () => {
        const frame = root.closest?.('.smart-phone-frame') || document.querySelector('#smart-phone-shell .smart-phone-frame') || document.body;
        openClockPanel(frame, { cs, onDone: () => { const el = root.querySelector('.sp-clock-cur'); if (el) el.textContent = Clock.now(cs).text; onChange?.(); } });
    });
    root.querySelector('#phone-clock-step')?.addEventListener('change', (e) => {
        const s = load();
        s.storyTime = { ...(s.storyTime || {}), step: Number(e.target.value) || 0 };
        save();
    });
    root.querySelector('#phone-clock-home')?.addEventListener('change', (e) => {
        if (!cs) return;
        Clock.setHome(cs, e.target.value);
        save();
        onChange?.();
    });
}
