// 匿名论坛（暗格）的"去码"开关：点一下，暗格里眼睛上打了黑条的照片换成没打黑条的同一张；再点一下换回来。
//
// 只管用户自己在暗格里看图：帖子里存的还是带黑条的地址，写帖子、回帖的模型看到的文字不变（还是"眼睛打着黑条"）。
// 转发出去的图（转给她看、转到群里、转到别的平台）一律是带黑条的那份：转出去的是帖子里存的数据，那些地方没有这个开关，
// 照片在别处本来就是认不出是谁的匿名照。
//
// 没打黑条的那份从哪来（画图插件 smart-image-gen 的 lib/unmask.js）：
//   · 新画的图：画的时候两份一起存，画图插件把这一对地址交过来（noteCleanCopy），记在聊天状态的 darkClean 里；
//   · 以前画的图：问画图插件（unmaskCheck）这张有没有黑条；有，就让它照当初的工作流去掉黑条节点重画（unmaskRedraw），
//     排在手机配图那条队里，画好了再换上。去不了的（当初的模型电脑上没有了、图里没记着怎么画的）在图上标明。
//
// 聊天状态里的字段：
//   cs.darkUnmask  开关（true = 去码）
//   cs.darkClean   { [带黑条的地址]: { clean, same?, at } | { none: true } | { fail: '原因' } }
//                  same = 两份一模一样（safety / leak 模式没认出脸，一条黑条也没画）；none = 这张没有黑条
//
// 换图在页面上做（不重画界面）：开着的时候，暗格里每出现一张图（MutationObserver），有没黑条的那份就当场换地址；
// 点开关时先在后台把要换上的图载好、解码好，再一起换，看着不闪。

import * as State from './state.js';
import { icon } from './icons.js';

const SCOPE = '.df-wrap';
// 暗格里的图：帖子、回帖里的格子（img.phone-pic）、帖子列表上的小图（img.df-thumb）……凡是 .df-wrap 里画图服务出的图都算
const IMGS = `${SCOPE} img`;
const SKIP = '.sp-img-row, .pf-img-cell, .phone-modal';
let rootEl = null;
let chatIdOf = () => 'default';
const asking = new Map();       // 带黑条的地址 → Promise（同一张只问一次、只画一次）
const drawing = new Set();      // 正在照原样重画的（带黑条的地址）

function records(chatId) {
    const cs = State.getChatState(chatId);
    if (!cs.darkClean || typeof cs.darkClean !== 'object') cs.darkClean = {};
    return cs.darkClean;
}

/** 这个地址的记录（先看这个聊天，再看别的聊天：同一张图转到别的聊天里也认得）。 */
function recordOf(chatId, url) {
    const own = records(chatId)[url];
    if (own) return own;
    for (const cs of Object.values(State.load().chats || {})) if (cs?.darkClean?.[url]) return cs.darkClean[url];
    return null;
}

export function isOn(chatId) {
    return !!State.getChatState(chatId).darkUnmask;
}

/**
 * 画图插件画出一张打了黑条的图：记下没黑条那一份的地址。
 * @param {string} chatId
 * @param {string} barUrl 带黑条的（帖子里存的就是它）
 * @param {string} cleanUrl 没打黑条的
 * @param {{same?:boolean}} [opt]
 */
export function noteCleanCopy(chatId, barUrl, cleanUrl, { same = false } = {}) {
    if (!barUrl || !cleanUrl) return;
    records(chatId)[barUrl] = { clean: cleanUrl, same: !!same, at: Date.now() };
    State.save();
    // 开着去码、这张图已经在暗格里显示出来了（先显示了带黑条的）：换上
    if (!same && isOn(chatId)) for (const img of imgsWithSrc(barUrl)) swapSmooth(img, cleanUrl, barUrl);
}

/** 带黑条的地址 → 没黑条的地址（没有、或者两份一样，返回 ''）。 */
export function cleanOf(chatId, barUrl) {
    const r = recordOf(chatId, barUrl);
    return r?.clean && !r.same ? r.clean : '';
}

/** 暗格里这张图现在该显示哪个地址（开着去码、有没黑条的那份就给那份）。给按数据取地址的地方用（帖子列表上点小图看大图）。 */
export function shownUrl(chatId, url) {
    return (url && isOn(chatId) && cleanOf(chatId, url)) || url;
}

function imgsWithSrc(url) {
    if (!rootEl) return [];
    return [...rootEl.querySelectorAll(IMGS)].filter(img => !img.closest(SKIP) && (img.dataset.barSrc || img.getAttribute('src')) === url);
}

// 小标签只贴在帖子、回帖的图格子上；列表上的小图太小，不贴
function hostOf(img) {
    return img.closest('.phone-image-slot') || img.closest('.phone-img-cell');
}

/** 图上的小标签：正在去码 / 去不了。 */
function setChip(img, kind, text = '') {
    const host = hostOf(img);
    if (!host) return;
    host.querySelector(':scope > .df-um-chip')?.remove();
    if (!kind) return;
    host.classList.add('df-um-host');
    const chip = document.createElement('div');
    chip.className = `df-um-chip df-um-${kind}`;
    chip.textContent = text;
    host.appendChild(chip);
}

/** 载好、解码好再换地址（换的那一下不闪）。 */
async function swapSmooth(img, url, barUrl) {
    img.dataset.um = 'clean';
    img.dataset.barSrc = barUrl;
    try {
        const pre = new Image();
        pre.src = url;
        await pre.decode();
    } catch { /* 载不了也照换：换上以后加载失败由 onImgError 换回带黑条的 */ }
    if (!img.isConnected || img.dataset.um !== 'clean' || img.dataset.barSrc !== barUrl) return;
    if (img.getAttribute('src') !== url) img.setAttribute('src', url);
    setChip(img, '');
}

/** 换回带黑条的。 */
async function swapBack(img) {
    const bar = img.dataset.barSrc;
    delete img.dataset.um;
    setChip(img, '');
    if (!bar) return;
    try {
        const pre = new Image();
        pre.src = bar;
        await pre.decode();
    } catch { /* 照换 */ }
    if (!img.isConnected || img.dataset.um) return;
    delete img.dataset.barSrc;
    if (img.getAttribute('src') !== bar) img.setAttribute('src', bar);
}

/**
 * 没有记录的老图：问画图插件有没有黑条，有就照原样重画一张没黑条的。同一张只做一回。
 * @returns {Promise<void>}
 */
function ask(chatId, barUrl) {
    if (asking.has(barUrl)) return asking.get(barUrl);
    const gen = window.smartImageGen;
    const p = (async () => {
        if (!gen?.unmaskCheck || !gen?.unmaskRedraw) return;          // 画图插件是老版本：不动
        const c = await gen.unmaskCheck(barUrl);
        if (c?.clean) { noteCleanCopy(chatId, barUrl, c.clean, { same: !!c.same }); return; }
        if (c?.fail) { records(chatId)[barUrl] = { fail: c.fail, at: Date.now() }; State.save(); markAll(barUrl, 'fail', c.fail); return; }
        if (c?.gone || c?.offline) { markAll(barUrl, 'later'); return; }   // 文件没了交给"点这里重新画"；连不上的过一会儿再试
        if (!c?.bar) { records(chatId)[barUrl] = { none: true, at: Date.now() }; State.save(); markAll(barUrl, 'none'); return; }
        markAll(barUrl, 'busy');
        drawing.add(barUrl);
        const r = await gen.unmaskRedraw(barUrl).finally(() => drawing.delete(barUrl));
        if (r?.clean) { noteCleanCopy(chatId, barUrl, r.clean, { same: !!r.same }); return; }
        if (r?.fail) { records(chatId)[barUrl] = { fail: r.fail, at: Date.now() }; State.save(); markAll(barUrl, 'fail', r.fail); return; }
        if (r && r.bar === false) { records(chatId)[barUrl] = { none: true, at: Date.now() }; State.save(); markAll(barUrl, 'none'); return; }
        markAll(barUrl, 'later');                                      // 这回没画成（停了、连不上）：先显示带黑条的，过一会儿再试
    })().catch((e) => { console.warn('[smart-phone] 去码没成', e); markAll(barUrl, 'later'); })
        .finally(() => asking.delete(barUrl));
    asking.set(barUrl, p);
    return p;
}

// 这回没成的（连不上、画图停了）：过一会儿才再试，免得界面上每动一下就再问一遍
const retryAt = new Map();      // 带黑条的地址 → 时间
const RETRY_MS = 30_000;

function markAll(barUrl, kind, why = '') {
    if (kind === 'later') retryAt.set(barUrl, Date.now() + RETRY_MS);
    const on = isOn(chatIdOf());
    for (const img of imgsWithSrc(barUrl)) {
        if (img.dataset.um === 'clean') continue;
        if (!on) { delete img.dataset.um; setChip(img, ''); continue; }
        if (kind === 'busy') { img.dataset.um = 'wait'; setChip(img, 'busy', '正在去码…'); }
        else if (kind === 'fail') failChip(img, why);
        else if (kind === 'later') { img.dataset.um = 'later'; setChip(img, ''); }
        else { img.dataset.um = 'none'; setChip(img, ''); }
    }
}

function failChip(img, why) {
    img.dataset.um = 'fail';
    setChip(img, 'fail', '去不了码，要看脸得重新画一张');
    const chip = hostOf(img)?.querySelector(':scope > .df-um-chip');
    if (chip) chip.title = why;
}

/** 一张图：开着去码时换成没黑条的（smooth = 先载好再换；刚插进页面的图直接换地址，免得先露一下带黑条的）。 */
function processImg(img, chatId, smooth) {
    if (img.dataset.um || img.closest(SKIP)) return;
    const bar = img.getAttribute('src') || '';
    if (!State.isComfyViewUrl(bar)) { img.dataset.um = 'none'; return; }
    const r = recordOf(chatId, bar);
    if (r?.clean && !r.same) {
        if (smooth) { swapSmooth(img, r.clean, bar); return; }
        img.dataset.um = 'clean';
        img.dataset.barSrc = bar;
        img.setAttribute('src', r.clean);
        return;
    }
    if (r?.none || r?.same) { img.dataset.um = 'none'; return; }
    if (r?.fail) { failChip(img, r.fail); return; }
    if ((retryAt.get(bar) || 0) > Date.now()) { img.dataset.um = 'later'; return; }
    img.dataset.um = 'wait';
    if (drawing.has(bar)) setChip(img, 'busy', '正在去码…');
    ask(chatId, bar);
}

function processAll(chatId, smooth) {
    if (!rootEl) return;
    for (const img of rootEl.querySelectorAll(IMGS)) processImg(img, chatId, smooth);
}

function paintButton(btn, on) {
    btn.classList.toggle('df-unmask-on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on ? '正在看没打黑条的照片，点一下换回带黑条的' : '去码：带黑条的照片换成没打黑条的同一张';
    btn.innerHTML = `${icon(on ? 'eye' : 'eyeBar', 16)}<span>${on ? '已去码' : '去码'}</span>`;
}

/** 暗格的标题栏上放开关（帖子列表、帖子详情都放）。 */
function ensureButton(chatId) {
    if (!rootEl) return;
    const nav = rootEl.querySelector(`${SCOPE} .tb-nav`);
    if (!nav || nav.querySelector('.df-unmask-btn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'df-unmask-btn';
    paintButton(btn, isOn(chatId));
    btn.addEventListener('click', (e) => { e.stopPropagation(); toggle(chatIdOf()); });
    const before = nav.querySelector('#df-clear-btn, .tb-nav-compose');
    if (before) nav.insertBefore(btn, before); else nav.appendChild(btn);
}

/** 开 / 关。 */
export function toggle(chatId) {
    const cs = State.getChatState(chatId);
    cs.darkUnmask = !cs.darkUnmask;
    State.save();
    const on = cs.darkUnmask;
    rootEl?.querySelectorAll('.df-unmask-btn').forEach(b => paintButton(b, on));
    if (on) {
        processAll(chatId, true);
        if (!cs.darkUnmaskTold) {
            cs.darkUnmaskTold = true;
            State.save();
            try { toastr.info('换成了没打黑条的同一张，再点一下换回来。以前画的要照原样重画一遍，画好自己换上；转出去的还是带黑条的。', '去码', { timeOut: 6000 }); } catch { /* 没有 toastr */ }
        }
    } else {
        for (const img of rootEl?.querySelectorAll(IMGS) || []) swapBack(img);
    }
    return on;
}

/**
 * 装上（手机外壳建好以后调一次）：暗格里每出现一张图、每画好一张图，开着去码就换。
 * @param {HTMLElement} root 手机外壳
 * @param {() => string} getChatId 当前聊天的 id
 */
export function install(root, getChatId) {
    if (!root || root._darkUnmask) return;
    root._darkUnmask = true;
    rootEl = root;
    chatIdOf = getChatId || chatIdOf;
    new MutationObserver(() => {
        if (!root.querySelector(SCOPE)) return;
        const chatId = chatIdOf();
        ensureButton(chatId);
        if (isOn(chatId)) processAll(chatId, false);
    }).observe(root, { childList: true, subtree: true });
}

/**
 * 图片加载失败（在手机外壳的 error 监听里最先调）：是换上去的那张没黑条的没了，就换回带黑条的、忘掉这条记录，
 * 下回打开再照原样重画。返回 true = 处理过了，别的兜底不用管。
 */
export function onImgError(img) {
    const bar = img?.dataset?.barSrc;
    if (!bar || img.getAttribute('src') === bar) return false;
    for (const cs of Object.values(State.load().chats || {})) if (cs?.darkClean?.[bar]) delete cs.darkClean[bar];
    State.save();
    delete img.dataset.um;
    delete img.dataset.barSrc;
    img.setAttribute('src', bar);
    // 还开着去码：照老图的办法再去一回（照 PNG 里的工作流重画）
    setTimeout(() => { const id = chatIdOf(); if (img.isConnected && isOn(id)) processImg(img, id, true); }, 0);
    return true;
}
