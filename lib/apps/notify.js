// 通知页、横幅、设置里"后台事件频率"一栏（0.26，代号 S）。
// 数据在 lib/notify.js（cs.notices），调度在 lib/scheduler.js；这里只管界面。
import * as Notify from '../notify.js';
import * as Scheduler from '../scheduler.js';
import * as Clock from '../clock.js';
import { escapeHtml } from '../util.js';
import { icon } from '../icons.js';

const APP_NAMES = { messages: '消息', moments: '朋友圈', forum: '论坛', xhs: '小红书', darkforum: '匿名论坛', dark: '匿名论坛' };

// 手机收起来的时候来了几条（悬浮按钮上的红点用）；按聊天分开记，打开手机就清零
const hiddenNew = new Map();
export function noteHidden(chatId) { hiddenNew.set(chatId, (hiddenNew.get(chatId) || 0) + 1); }
export function clearHidden(chatId) { hiddenNew.delete(chatId); }
export function hiddenCount(chatId) { return hiddenNew.get(chatId) || 0; }

const clip = (s, n) => { const a = Array.from(String(s || '')); return a.length > n ? a.slice(0, n).join('') + '…' : a.join(''); };
const when = (cs, st) => { try { return Clock.ago(cs, st); } catch { return ''; } };

/** 通知列表页。 */
export function renderNotify(cs) {
    const items = Notify.list(cs);
    const n = Notify.unread(cs);
    const head = `
        <div class="sp-ntf-head">
            <span class="sp-ntf-title">通知${n ? `<em class="sp-ntf-count">${n}</em>` : ''}</span>
            <button type="button" class="phone-btn sp-ntf-allread" ${n ? '' : 'disabled'}>全部已读</button>
        </div>`;
    if (!items.length) {
        return `<div class="sp-ntf">${head}<div class="sp-ntf-empty">${icon('bell', 34)}<p>还没有通知</p><small>有人找你、你关注的人发了帖，会在这里出现</small></div></div>`;
    }
    const rows = items.map((x) => {
        const where = APP_NAMES[x.open?.app] || '';
        return `
            <div class="sp-ntf-row${x.read ? '' : ' sp-ntf-unread'}" data-id="${escapeHtml(x.id)}">
                <span class="sp-ntf-dot"></span>
                <div class="sp-ntf-main">
                    <div class="sp-ntf-line1"><b>${escapeHtml(clip(x.title || '通知', 24))}</b><time>${escapeHtml(when(cs, x.stamp))}</time></div>
                    <div class="sp-ntf-text">${escapeHtml(clip(x.text, 80))}</div>
                    ${where ? `<div class="sp-ntf-where">${escapeHtml(where)}</div>` : ''}
                </div>
            </div>`;
    }).join('');
    return `<div class="sp-ntf">${head}<div class="sp-ntf-list">${rows}</div></div>`;
}

/** 列表页的点击：点一条 → 标成已读并跳过去；"全部已读"。 */
export function bindNotify(screen, cs, { onOpen, onChanged } = {}) {
    screen.querySelector('.sp-ntf-allread')?.addEventListener('click', () => { Notify.markRead(cs); onChanged?.(); });
    screen.querySelectorAll('.sp-ntf-row').forEach((row) => {
        row.addEventListener('click', () => {
            const item = Notify.list(cs).find(x => x.id === row.dataset.id);
            if (!item) return;
            Notify.markRead(cs, item.id);
            if (item.open) onOpen?.(item.open, item); else onChanged?.();
        });
    });
}

/** 底栏"通知"上的数字。 */
export function paintTab(phoneRoot, n) {
    const tab = phoneRoot?.querySelector('.smart-phone-tab[data-app="notify"]');
    if (!tab) return;
    let b = tab.querySelector('.sp-ntf-badge');
    if (!n) { b?.remove(); return; }
    if (!b) { b = document.createElement('span'); b.className = 'sp-ntf-badge'; tab.appendChild(b); }
    b.textContent = n > 99 ? '99+' : String(n);
}

/** 手机开着时顶上滑下来一条横幅，几秒后收回；点了跳过去。 */
export function showBanner(phoneRoot, cs, item, onClick) {
    const frame = phoneRoot?.querySelector('.smart-phone-frame');
    if (!frame) return;
    frame.querySelectorAll('.sp-ntf-banner').forEach(el => el.remove());
    const el = document.createElement('div');
    el.className = 'sp-ntf-banner';
    el.innerHTML = `<span class="sp-ntf-banner-ico">${icon('bell', 18)}</span>
        <div class="sp-ntf-banner-main"><b>${escapeHtml(clip(item.title || '通知', 20))}</b><span>${escapeHtml(clip(item.text, 40))}</span></div>
        <time>${escapeHtml(when(cs, item.stamp))}</time>`;
    let gone = false;
    const hide = () => { if (gone) return; gone = true; el.classList.remove('sp-ntf-in'); setTimeout(() => el.remove(), 300); };
    el.addEventListener('click', () => { hide(); onClick?.(item); });
    frame.appendChild(el);
    requestAnimationFrame(() => el.classList.add('sp-ntf-in'));
    setTimeout(hide, 4500);
}

/** 设置页里"后台事件"一栏。 */
export function renderSchedSettings() {
    const lv = Scheduler.level();
    return `
            <section class="phone-settings-section" id="sp-sched-section">
                <div class="phone-settings-header">
                    <h3>${icon('bell', 18)} 后台事件</h3>
                </div>
                <div class="phone-section-body">
                <p class="phone-settings-hint">你聊天、写正文的时候，手机里的人也会自己找你、互相传话、帖子下面有后续。这里定这些事来得多还是少；关掉就都不来，排着的事也停住，打开以后接着走。</p>
                <div class="sp-sched-levels" role="radiogroup">
                    ${Scheduler.LEVELS.map(k => `<button type="button" class="phone-btn sp-sched-level${k === lv ? ' phone-wb-active' : ''}" data-level="${k}" aria-pressed="${k === lv}">${Scheduler.LEVEL_NAMES[k]}</button>`).join('')}
                </div>
                </div>
            </section>`;
}
export function bindSchedSettings(root) {
    root.querySelectorAll('.sp-sched-level').forEach((btn) => {
        btn.addEventListener('click', () => {
            Scheduler.setLevel(btn.dataset.level);
            root.querySelectorAll('.sp-sched-level').forEach((b) => {
                const on = b.dataset.level === btn.dataset.level;
                b.classList.toggle('phone-wb-active', on);
                b.setAttribute('aria-pressed', String(on));
            });
        });
    });
}
