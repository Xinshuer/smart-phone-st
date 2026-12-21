// Messages app — 私聊列表 + 群聊列表 + 单条/群聊会话视图 + 输入框 + 联系人管理子tab
import { getChatState, load as loadState, getActiveGroups, findGroup, resolveGroupMembers, listStrangerAnchors, lockedRefNames, refIsLost } from '../state.js';
import { escapeHtml, renderImagesGrid, renderGroupSenderLabel, renderGroupAvatar } from '../util.js';
import { partitionContacts } from './settings.js';
import { getActiveBookNames, personText } from '../worldbook.js';
import { contactTagline } from '../contact-tagline.js';
import { groupContacts, groupKeyOf, renderGrouped } from '../contact-groups.js';
import { isDarkOp, opTag } from '../dark-group.js';   // 暗格楼主：选人时标"暗格楼主 · 发过谁"、私聊页"拉她进群"（代理 E）

import { icon } from '../icons.js';
import * as Clock from '../clock.js';   // 故事时间：今天 / 昨天 / 三天前（v27-T）
import { stickerBtnHtml, stickerBubbleHtml } from './stickers-ui.js';   // 表情包（v27-H2）
import { save as saveState } from '../state.js';   // 对话打开以后清"没看的条数"（v27-C）
import * as Meet from '../meet.js';           // v28-U8 当面相处：聊天页上方那一条、场景图 + 台词
import * as SelfLook from '../self-look.js';  // v28-U8 联系人页最上面"我的形象"

// ─── v28-U8 当面相处 ───
/** 聊天页上方那一条："你在她那儿 · 地方" + 离开。 */
function meetBar(cs, thread, who) {
    const m = Meet.active(cs, thread);
    if (!m) return '';
    const mins = Math.max(0, Clock.stamp(cs) - (m.since || 0));
    return `<div class="sp-meet-bar">${icon('user', 14)}<span class="sp-meet-where">你在${escapeHtml(who)}${m.group ? '这儿' : '那儿'}${m.place ? ` · ${escapeHtml(m.place)}` : ''}</span><span class="sp-meet-dur">${mins >= 5 ? escapeHtml(Clock.durText(mins)) : '刚到'}</span><button class="sp-meet-leave" data-thread="${escapeHtml(thread)}" title="离开，回到发短信">离开</button></div>`;
}
/** 当面的那几样消息（分隔、场景图、当面说的话）。不是返回 null。 */
function renderMeetMsg(m, idx, { group = false, avHtml = '', senderLabel = '' } = {}) {
    if (m.type === 'meet-start' || m.type === 'meet-end') return `<div class="wc-divider sp-meet-divider ${m.type}">${escapeHtml(m.content || '')}</div>`;
    if (m.type === 'scene') {
        // 场景描写不显示（拿去画图）；只摆场景图，宽一点
        const grid = m.pic ? (group && Array.isArray(m.subjects) && m.subjects.length > 1
            ? renderImagesGrid([m.pic], { source: 'meet', allowReroll: true, subjects: m.subjects.join(',') })
            : renderImagesGrid([m.pic], { source: 'meet', allowReroll: true, subject: m.subject || (!group ? m.from : '') || m.from })) : '';
        return grid ? `<div class="sp-meet-scene has-pic" data-msg-idx="${idx}">${grid}</div>` : '';
    }
    if (!m.meet) return null;
    if (m.me) return `<div class="wc-row me sp-meet-row"><div class="phone-bubble me sp-meet-me" data-msg-idx="${idx}"><div class="phone-bubble-content">${escapeHtml(m.content)}</div></div></div>`;
    return `<div class="wc-row sp-meet-row">${avHtml}<div class="wc-msg-col">${senderLabel}<div class="phone-bubble sp-meet-say" data-msg-idx="${idx}"><div class="phone-bubble-content">${escapeHtml(m.content)}</div></div></div></div>`;
}

// ─── v28-U8 我的形象（联系人页最上面）───
let selfOpen = false;
export function setSelfOpen(on) { selfOpen = !!on; }
export function isSelfOpen() { return selfOpen; }
function renderSelfSection() {
    let ctx = null;
    try { ctx = globalThis.SillyTavern?.getContext?.(); } catch { /* 没有酒馆 */ }
    if (!ctx) return '';
    const e = SelfLook.entryOf(loadState(), SelfLook.cardKey(ctx), { userName: ctx.name1 || '' });
    const a = e?.anchor || {};
    const img = a.referenceImage || '';
    const locked = !!a.locked && !!img;
    const lost = refIsLost(a);
    const name = escapeHtml(ctx.name1 || '我');
    const avatar = img ? `<img class="pp-avatar" src="${escapeHtml(img)}" alt="">` : `<div class="pp-avatar pp-avatar-empty">${escapeHtml(avatarChar(ctx.name1 || '我'))}</div>`;
    const state = img ? (locked ? `<span class="pp-state pp-ok">${icon('lock', 11)} 形象已定</span>` : '<span class="pp-state pp-try">形象待定</span>') : (lost ? '<span class="pp-state pp-lost">图不在了</span>' : '');
    const others = Object.keys(a.refs || {}).filter(k => k !== a.refKey && a.refs[k]?.image);
    const detail = !selfOpen ? '' : `
        <div class="pp-detail">
            ${img ? `<img class="phone-contact-ref pp-big" src="${escapeHtml(img)}" alt="" title="点开看大图">` : `<div class="pp-big pp-big-empty">${icon('user', 30)}<span>${lost ? '形象的图不在了' : '还没有形象'}</span></div>`}
            <div class="pp-side">
                <div class="pp-actions">
                    ${locked ? '' : `<button class="phone-btn sp-self-gen pp-roll">${img ? '换一张' : (lost ? '照原样重画' : '抽一张形象')}</button>`}
                    ${img ? `<button class="phone-btn sp-self-lock${locked ? '' : ' pp-keep'}">${locked ? '解除，重新抽' : '就用这张'}</button>` : ''}
                </div>
                <p class="pp-hint">这是你自己的样子。当面相处的场景图里画到你时，身材、肤色、衣服都照它${e?.src === 'default' ? '（卡里没写你的长相，现在用的是默认的一份，下面可以改）' : ''}。每个画图模型各存一张，${locked ? '这个模型下定下来了' : (img ? '满意就点"就用这张"' : (others.length ? '这个模型下还没抽过，别的模型下抽过的没有丢' : '抽一张看看'))}。</p>
            </div>
            <details class="pp-more" open>
                <summary>长相、衣服（画图用的英文 tag）</summary>
                <label class="pp-label">长相</label>
                <input class="phone-input sp-self-field" data-field="prompt" type="text" value="${escapeHtml(e?.prompt || '')}" placeholder="1boy, short black hair, slim build">
                <label class="pp-label">平时穿的</label>
                <input class="phone-input sp-self-field" data-field="wear" type="text" value="${escapeHtml(e?.wear || '')}" placeholder="white t-shirt, jeans">
                <label class="pp-label">哪里人（中国 / 日本 / 美国白人……）</label>
                <input class="phone-input sp-self-field" data-field="race" type="text" value="${escapeHtml(e?.race || '')}">
                <button class="phone-btn sp-self-fromcard">照卡里重新写</button>
            </details>
        </div>`;
    // 外面不用 pp-list：bindContactsTab 认头一个 .pp-list 当通讯录
    return `<div class="phone-contact-list pp-self-list"><div class="phone-contact-row pp-row pp-self${selfOpen ? ' open' : ''}">
        <div class="pp-head pp-self-head">${avatar}<div class="pp-main"><div class="pp-name">我的形象<span class="pp-state pp-net">${name}</span>${state}</div><div class="pp-sub">当面相处的场景图里画到你时用</div></div></div>
        ${detail}</div></div>`;
}
// v0.14.0 helper: 是否为群聊 thread (id 以 'grp_' 开头)
export function isGroupThread(threadId) {
    return typeof threadId === 'string' && threadId.startsWith('grp_');
}

// ─── Sub-tab header (rendered when not inside a thread) ───

export function renderMessagesSubTabs(subTab) {
    return `
        <div class="phone-msg-subtabs">
            <button class="phone-msg-subtab${subTab === 'chats' ? ' active' : ''}" data-subtab="chats">${icon('chat', 16)} 聊天</button>
            <button class="phone-msg-subtab${subTab === 'contacts' ? ' active' : ''}" data-subtab="contacts">${icon('user', 16)} 联系人</button>
        </div>
    `;
}

// ─── Contacts sub-tab ───

// 点开着看形象的那个人、搜索框里的字（重画界面时留着）
let openPerson = '';
let personQuery = '';
export function setOpenPerson(name) { openPerson = name || ''; }

// 一键抽形象的进度（index.js 里那一轮在跑的时候写进来）：{ running, done, total, current, failed }
let batchRef = null;
export function setBatchRef(st) { batchRef = st || null; }
/**
 * 联系人页上"全部定下来 / 全部解除"那一条：列着的人里有形象才出现。
 * 有没定下来的才有"全部定下来"，有定下来的才有"全部解除"。正在一键抽形象时不放"全部定下来"（那一轮画完的图还会变）。
 * 只数现在这个画图模型下的：每个模型的形象和定没定下来各管各的。
 */
function renderUnlockBar(people) {
    const n = lockedRefNames((people || []).map(c => c.name)).length;
    const loose = (people || []).filter(c => c.anchor?.referenceImage && !c.anchor?.locked).length;
    if (!n && !loose) return '';
    const note = n && loose ? `${n} 人定下来了，${loose} 人还没定`
        : n ? `${n} 个人的形象定下来了`
        : `${loose} 个人有形象、还没定下来`;
    return `<div class="pp-batch pp-unlock">
        <span class="pp-batch-note">${icon('lock', 12)} ${note}</span>
        ${loose && !batchRef?.running ? `<button class="phone-btn pp-lock-all" id="pp-lock-all">全部定下来</button>` : ''}
        ${n ? `<button class="phone-btn pp-unlock-all" id="pp-unlock-all">全部解除</button>` : ''}
    </div>`;
}

/** 联系人页上那一条：没在跑时是"一键抽形象（还差 N 人）"，在跑时是进度和"停"。 */
export function renderBatchRefBar(displayed) {
    if (batchRef?.running) {
        return `<div class="pp-batch pp-batch-running">
            <span class="pp-batch-status" id="pp-batch-status">正在抽 ${batchRef.done + 1} / ${batchRef.total}：${escapeHtml(batchRef.current || '')}${batchRef.failed ? `（${batchRef.failed} 个没画出来）` : ''}</span>
            <button class="phone-btn pp-batch-stop" id="pp-batch-stop">停</button>
        </div>`;
    }
    const todo = (displayed || []).filter((c) => !c.anchor?.referenceImage).length;
    // 有形象、还没定下来的人：可以一口气全换一张（定下来的不动；"全部解除"以后就是所有人）
    const loose = (displayed || []).filter((c) => c.anchor?.referenceImage && !c.anchor?.locked).length;
    if (!todo && !loose) return '';
    const lost = (displayed || []).filter((c) => refIsLost(c.anchor)).length;
    const mins = (n) => Math.max(1, Math.round(n * 13 / 60));
    const fill = todo ? `<div class="pp-batch">
        <button class="phone-btn pp-batch-start" id="pp-batch-ref">${icon('sparkle', 15)} 一键抽形象（还差 ${todo} 人）</button>
        <span class="pp-batch-note">一个接一个画，大约 ${mins(todo)} 分钟，中途能停；已经有形象的不动${lost ? `。里面 ${lost} 人的图是在电脑上被删了的，照原样重画` : ''}</span>
    </div>` : '';
    const again = loose ? `<div class="pp-batch pp-batch-again">
        <button class="phone-btn pp-batch-reroll" id="pp-batch-reroll">${icon('refresh', 14)} 全部换一张（${loose} 人没定下来）</button>
        <span class="pp-batch-note">满意的先点开她"就用这张"定下来，剩下的一口气重抽，大约 ${mins(loose)} 分钟；定下来的不动</span>
    </div>` : '';
    return fill + again;
}

export function renderContactsTab() {
    const s = loadState();
    const allContacts = s.contacts;
    const activeBookNames = getActiveBookNames();
    const { visible } = partitionContacts(allContacts, activeBookNames);
    const showAll = !!s.worldbook?.showAllContacts;
    const displayed = (showAll ? allContacts : visible).filter(c => !c.net);
    const netFriends = allContacts.filter(c => c.net && c.netChat === currentChatId());
    const otherCount = allContacts.filter(c => !c.net).length - displayed.length;
    const otherHint = (otherCount > 0 || showAll)
        ? `<label class="pp-other"><input type="checkbox" id="phone-contacts-show-all"${showAll ? ' checked' : ''}> 把别的卡的 ${showAll ? '' : otherCount + ' 个'}联系人也列出来</label>`
        : '';

    if (displayed.length === 0) {
        const why = activeBookNames.length === 0
            ? '还没选角色卡，或者这张卡没带世界书'
            : (s.worldbook?.autoLink === false ? '"自动读这张卡的人物"关着（到 设置 → 这张卡 里打开）' : '这张卡的世界书里没认出人物');
        return `${renderSelfSection()}<div class="phone-empty" style="padding:40px 20px">通讯录是空的<br><small>${why}</small></div>
            ${renderStrangerSection()}${netFriends.length ? `<div class="phone-contact-list pp-list">${renderNetSection(netFriends)}</div>` : ''}${otherHint}`;
    }

    return `
        <div class="pp-search">
            ${icon('search', 16)}
            <input id="pp-search-input" type="search" placeholder="搜名字，共 ${displayed.length} 人" value="${escapeHtml(personQuery)}" autocomplete="off">
        </div>
        ${renderSelfSection()}
        ${renderBatchRefBar([...displayed, ...netFriends])}
        ${renderUnlockBar([...displayed, ...netFriends])}
        ${renderStrangerSection()}
        <div class="phone-contact-list pp-list">
            ${renderPeopleGroups(displayed, netFriends)}
        </div>
        <div class="pp-none" hidden>没有叫这个名字的人</div>
        ${otherHint}
    `;
}

function currentChatId() {
    try { return globalThis.SillyTavern?.getContext?.()?.chatId || 'default'; } catch { return 'default'; }
}

/** 网上认识的人：跟卡里的固定角色分开放的一栏（通讯录里没有卡里的人时用）。 */
function renderNetSection(list) {
    if (!list.length) return '';
    return renderPeopleGroups([], list);
}

/**
 * 12-19 用户："所有涉及联系人名单的UI列表全部做成按大家族区分的折叠式列表，网友单独分一类"。
 * 卡里的人按大家族分组（contact-groups.js），每组可以折叠，网友（"网上认识的"）一组放最后；点开着的那个人所在的组总是展开。
 */
function renderPeopleGroups(displayed, netFriends) {
    const groups = groupContacts([...displayed, ...netFriends]);
    const open = groupKeyOf(groups, c => c.name === openPerson);
    return renderGrouped(groups, renderContactCard, { scope: 'contacts', forceOpen: open ? [open] : [] });
}

/**
 * 网友的档案卡。12-19 用户："个人简介写的太多，在手机上要往下滑动一大段才能找到生图按钮"——
 * 档案挪到头像和按钮下面、占满一行；默认只露网名、真名、性别岁数、做什么的，其余几栏点"看全部档案"才展开。
 */
function renderNetFile(c) {
    const d = c.netData || {};
    const from = c.netFrom || {};
    const row = (k, v) => (v ? `<div class="pp-file-row"><span>${k}</span><b>${escapeHtml(v)}</b></div>` : '');
    const rest = `${row('身材', d.figure)}${row('性格', d.persona)}${row('打字的习惯', d.talk)}${row('现状', d.life)}${row('对刚加上的人的态度', d.stance)}
        ${row('怎么认识的', `${({ forum: '贴吧', xhs: '小红书', dark: '匿名论坛' })[from.platform] || '网上'}的帖子${from.title ? `《${from.title}》` : ''}`)}`;
    return `<div class="pp-file pp-file-wide">
        ${row('网名', d.nick)}${row('真名', c.name)}${row('性别 / 岁数', `${d.gender || ''} · ${d.age || '?'} 岁`)}${row('族裔', d.race)}${row('做什么的', d.job)}
        <details class="pp-file-more">
            <summary>看全部档案（身材、性格、打字的习惯、现状、态度、怎么认识的）</summary>
            ${rest}
        </details>
    </div>`;
}

/** 联系人页自己的交互：点一行展开或收起、搜名字。别的按钮（发消息、抽形象）在 index.js 里绑。 */
export function bindContactsTab(root, onDetail) {
    const list = root.querySelector('.pp-list');
    if (!list) return;
    const applySearch = () => {
        const q = personQuery.trim().toLowerCase();
        let shown = 0;
        list.querySelectorAll('.pp-row').forEach((row) => {
            const hit = !q || (row.dataset.search || '').includes(q);
            row.hidden = !hit;
            if (hit) shown++;
        });
        // 分组：搜名字时没搜到人的组藏起来，搜到人的组临时展开（不改记着的折叠状态）
        list.querySelectorAll('.cg-group').forEach((g) => {
            const n = q ? [...g.querySelectorAll('.pp-row')].filter(r => !r.hidden).length : 1;
            g.hidden = n === 0;
            g.classList.toggle('cg-search-open', !!q && n > 0);
        });
        const none = root.querySelector('.pp-none');
        if (none) none.hidden = shown > 0;
    };
    const input = root.querySelector('#pp-search-input');
    if (input) {
        input.addEventListener('input', () => { personQuery = input.value; applySearch(); });
        applySearch();
    }
    list.querySelectorAll('.pp-head').forEach((head) => {
        head.addEventListener('click', (e) => {
            if (e.target.closest('button')) return;      // "发消息"按钮自己管
            const row = head.closest('.pp-row');
            const name = row?.dataset.name || '';
            const c = loadState().contacts.find((x) => x.name === name);
            if (!c) return;
            const wasOpen = row.classList.contains('open');
            list.querySelectorAll('.pp-row.open').forEach((r) => { r.classList.remove('open'); r.querySelector('.pp-detail')?.remove(); });
            openPerson = wasOpen ? '' : name;
            if (wasOpen) return;
            row.classList.add('open');
            row.insertAdjacentHTML('beforeend', renderPersonDetail(c));
            onDetail?.(row);
        });
    });
}

// v0.14.10 陌生人折叠区 — 显示在联系人 tab 顶部，默认折叠
// 用 sessionStorage 持久化折叠状态
function renderStrangerSection() {
    // 从当前 chatId 读取陌生人池
    let chatId = 'default';
    try {
        // SillyTavern 的 getContext 在 messages.js 拿不到，但渲染时可以通过 globalThis 获取
        if (globalThis.SillyTavern?.getContext) {
            chatId = globalThis.SillyTavern.getContext()?.chatId || 'default';
        }
    } catch {}
    const strangers = listStrangerAnchors(chatId);
    if (strangers.length === 0) return '';

    const collapsed = sessionStorage.getItem('phone-stranger-section-collapsed') !== 'false';
    const arrow = icon(collapsed ? 'chevRight' : 'chevDown', 16);
    const kindLabel = (k) => ({
        real_origin_female: '现实原型',
        fictional_female: '女虚构',
        fictional_male: '男虚构',
    }[k] || k);

    const items = strangers.map(s => `
        <div class="phone-stranger-row" data-name="${escapeHtml(s.name)}">
            <span class="phone-stranger-kind">${escapeHtml(kindLabel(s.kind))}</span>
            <span class="phone-stranger-name">${escapeHtml(s.name)}</span>
            <span class="phone-stranger-count">(${s.appearCount || 1} 次)</span>
            <button class="phone-btn phone-stranger-edit" data-name="${escapeHtml(s.name)}" title="修改外貌 tag">${icon('pen', 15)}</button>
            <button class="phone-btn phone-stranger-promote" data-name="${escapeHtml(s.name)}" title="升级为正式联系人">${icon('up', 15)}</button>
            <button class="phone-btn phone-stranger-delete" data-name="${escapeHtml(s.name)}" title="删除">${icon('trash', 15)}</button>
        </div>
    `).join('');

    return `
        <div class="phone-stranger-section">
            <div class="phone-stranger-header" id="phone-stranger-toggle">
                <span class="phone-stranger-toggle-arrow">${arrow}</span>
                <span>本聊天出现的陌生角色 (${strangers.length})</span>
            </div>
            <div class="phone-stranger-body" style="display:${collapsed ? 'none' : 'block'};">
                ${items}
            </div>
        </div>
    `;
}

// 画图模型的名字（给人看的）
function modelName(id) {
    if (id === 'real_auto') return '真人照片';
    try {
        const p = window.smartImageGen?.getModelPrefs?.();
        const hit = [...(p?.lists?.anime || []), ...(p?.lists?.asian || []), ...(p?.lists?.west || [])].find(m => m.id === id);
        if (hit) return String(hit.label).replace(/（.*$/, '');
    } catch { /* 画图插件没装 */ }
    return id;
}
function renderPersonDetail(c) {
    const img = c.anchor?.referenceImage || '';
    // "定下来"是跟着图走的：眼前没有图就没有东西可定（图在电脑上被删了的另算，见 lost）
    const locked = !!c.anchor?.locked && !!img;
    const lost = refIsLost(c.anchor);
    // 每个画图模型的形象是隔离的：这个模型下没抽过就是空的，不拿别的模型的图顶着（别的模型下抽过，只在说明里提一句）
    const others = Object.keys(c.anchor?.refs || {}).filter(k => k !== c.anchor.refKey && c.anchor.refs[k]?.image);
    const name = escapeHtml(c.name);
    const hasText = !!(c.rawContent || personText(c.name));
    const big = img
        ? `<img class="phone-contact-ref pp-big" src="${escapeHtml(img)}" alt="" title="点开看大图">`
        : `<div class="pp-big pp-big-empty">${icon('user', 30)}<span>${lost ? '形象的图不在了' : '还没有形象'}</span></div>`;
    const hint = locked
        ? '形象定下来了：这张是她的头像，卡里的内容以后改了也不会把它换掉。想再抽，先解除。'
        : (img ? '不满意就接着换；满意点"就用这张"定下来。'
            : (lost ? `她在这个模型下抽过形象，图的文件在电脑上已经删了。点"照原样重画"，${c.anchor?.face == null ? '用原来的种子再画一张（这张是老版本抽的，画出来跟原来那张会有些出入）' : '画出来还是原来那个样子'}${c.anchor?.locked ? '；原来是定下来的，画回来还是定下来的' : ''}。`
                : (others.length ? `现在这个画图模型下她还没有形象，抽一张看看。别的模型下抽过的（${escapeHtml(others.map(modelName).join('、'))}）没有丢，切回那个模型，图和定没定下来都还是原样。`
                    : '抽一张看看她长什么样，不满意可以一直换。')));
    const othersNote = img && others.length
        ? `<p class="pp-hint">别的模型下也抽过：${escapeHtml(others.map(modelName).join('、'))}。切到那个模型，显示的就是那一张。</p>` : '';
    return `
        <div class="pp-detail">
            ${big}
            <div class="pp-side">
                <div class="pp-actions">
                    ${locked ? '' : `<button class="phone-btn phone-gen-ref pp-roll" data-name="${name}">${img ? '换一张' : (lost ? '照原样重画' : '抽一张形象')}</button>`}
                    ${img ? `<button class="phone-btn phone-lock-ref${locked ? '' : ' pp-keep'}" data-name="${name}">${locked ? '解除，重新抽' : '就用这张'}</button>` : ''}
                </div>
                <p class="pp-hint">${hint}</p>
                ${othersNote}
                <p class="pp-hint">这张是头像，也是这个画图模型下她大概的样子。她发来的照片每张都是新画的，长相照${c.hasDraw ? '卡里写的' : '下面的外貌 tag'}来，不会跟头像一模一样。</p>
            </div>
            ${c.net ? renderNetFile(c) : ''}
            <details class="pp-more">
                <summary>更多（外貌 tag、拿掉她）</summary>
                <label class="pp-label">外貌 tag${c.hasDraw ? '（这张卡给她写了画图条目，一般不用改）' : '（画她的时候用）'}</label>
                <div class="phone-anchor-row">
                    <input class="phone-contact-anchor-edit phone-input" type="text" data-name="${name}"
                        value="${escapeHtml(c.anchor?.prompt || '')}" placeholder="如：long black hair, fair skin">
                    ${hasText && !c.hasDraw ? `<button class="phone-btn phone-gen-appearance" data-name="${name}" title="让 AI 照她的档案写外貌 tag">${icon('sparkle', 16)} AI</button>` : ''}
                </div>
                <button class="phone-btn phone-remove-contact pp-remove" data-name="${name}">${icon('trash', 14)} ${c.net ? '删掉这个网友（聊天记录一起删）' : '从手机里拿掉她'}</button>
            </details>
        </div>
    `;
}

// 没有头像时圆圈里放哪个字：中文名放最后一个字（一家人都同姓，放姓全一样），外文名放第一个字
function avatarChar(name) {
    const n = String(name || '').trim();
    if (!n) return '?';
    return /^[一-龥]{2,4}$/.test(n) ? n.slice(-1) : n.slice(0, 1);
}

function renderContactCard(c) {
    const img = c.anchor?.referenceImage || '';
    const locked = !!c.anchor?.locked && !!img;
    const name = escapeHtml(c.name);
    // 名字下面那一句：族裔 · 职业（lib/contact-tagline.js）；网友前面带网名
    const tagline = contactTagline(c);
    const nick = c.net && c.netData?.nick ? `「${c.netData.nick}」` : '';
    const sub = nick + tagline;
    // 长的折成两行，折在"·"那里，不把一个词拆开（样式在 style.css 末尾 .pp-tagline）
    const tagParts = tagline.split(' · ');
    const subHtml = `${nick ? `<span>${escapeHtml(nick)}</span>` : ''}${tagParts.map((x, i) => `<span class="pp-tg">${escapeHtml(x)}${i < tagParts.length - 1 ? ' ·' : ''}</span>`).join(' ')}`;
    const open = openPerson === c.name;
    const avatar = img
        ? `<img class="pp-avatar" src="${escapeHtml(img)}" alt="" loading="lazy">`
        : `<div class="pp-avatar pp-avatar-empty">${escapeHtml(avatarChar(c.name))}</div>`;
    const state = img
        ? (locked ? `<span class="pp-state pp-ok">${icon('lock', 11)} 形象已定</span>` : '<span class="pp-state pp-try">形象待定</span>')
        : (refIsLost(c.anchor) ? '<span class="pp-state pp-lost">图不在了</span>' : '');
    return `
        <div class="phone-contact-row pp-row${open ? ' open' : ''}" data-name="${name}" data-search="${escapeHtml((c.name + ' ' + sub + ' ' + (c.title || '')).toLowerCase())}">
            <div class="pp-head">
                ${avatar}
                <div class="pp-main">
                    <div class="pp-name">${name}${c.net ? '<span class="pp-state pp-net">网友</span>' : ''}${state}</div>
                    <div class="pp-sub pp-tagline">${subHtml}</div>
                </div>
                <button class="phone-btn phone-start-chat pp-chat" data-name="${name}" title="给她发消息">${icon('chat', 16)} 发消息</button>
            </div>
            ${open ? renderPersonDetail(c) : ''}
        </div>
    `;
}

// ─── Chat list ───

export function renderMessageList(chatId) {
    const cs = getChatState(chatId);
    const s = loadState();

    // v0.14.2 真正的微信式「最近会话」语义：
    //   - 仅显示用户主动加入 activeChats 的单聊
    //   - 长按聊天列表项 → 删除该聊天（清空历史 + 移出 activeChats）
    // v0.14.5 + 按当前激活世界书过滤：联系人 sourceBook 与 active 有交集才显示
    //         （切换世界书后老世界书的活动会话自动隐藏，但不删数据 — 切回来仍可见）
    const activeNames = cs.activeChats || [];
    const activeBookSet = new Set(getActiveBookNames());
    const showAll = !!s.worldbook?.showAllContacts;
    const contactItems = activeNames
        .map(name => {
            const c = s.contacts.find(x => x.name === name);
            if (!c) return null;
            // 网上认识的人：只在认识他们的那个聊天里出现
            if (c.net) return c.netChat === chatId ? { kind: 'contact', name, net: true, msgs: cs.threads[name] || [] } : null;
            // 世界书过滤
            if (!showAll) {
                const sb = Array.isArray(c.sourceBook) ? c.sourceBook : (c.sourceBook ? [c.sourceBook] : []);
                if (sb.length > 0 && !sb.some(b => activeBookSet.has(b))) return null;
                // sb 为空 = orphan，默认隐藏（跟联系人 tab 一致）
                if (sb.length === 0) return null;
            }
            return { kind: 'contact', name, msgs: cs.threads[name] || [] };
        })
        .filter(Boolean);

    // v0.14.23 群聊也按当前激活世界书过滤（之前 bug：切世界书后老群聊仍显示）。
    // 行为对齐联系人：sourceBook 与 activeBooks 有交集才显示；空 sourceBook = orphan（默认隐藏）。
    // showAll 模式下显示全部（含 orphan）。
    const groupItems = [];
    const activeGroups = getActiveGroups();
    for (const g of activeGroups) {
        const members = resolveGroupMembers(g);
        const activeCount = members.filter(m => !m.isDeleted).length;
        if (activeCount === 0) continue;
        // 世界书过滤
        if (!showAll) {
            const sb = Array.isArray(g.sourceBook) ? g.sourceBook : (g.sourceBook ? [g.sourceBook] : []);
            if (sb.length > 0 && !sb.some(b => activeBookSet.has(b))) continue;
            // 空 sourceBook = legacy 群聊 orphan，默认隐藏（用户可点 🔍 显示所有联系人 toggle 看到）
            if (sb.length === 0) continue;
        }
        const msgs = cs.groupThreads?.[g.id] || [];
        groupItems.push({ kind: 'group', id: g.id, name: g.name, members, msgs });
    }

    // 全空时友好引导
    if (contactItems.length === 0 && groupItems.length === 0) {
        const totalContacts = s.contacts.length;
        const hint = totalContacts > 0
            ? `已有 ${totalContacts} 个联系人，到「联系人」里点她的名字开始聊天`
            : '选好角色卡，通讯录会自己读出卡里的人物';
        return `
            <div class="phone-list-topbar">
                <button class="phone-create-group-icon-btn" id="phone-create-group-btn" title="新建群聊">${icon('plus', 15)} 群聊</button>
            </div>
            <div class="phone-empty">还没有聊天<br><small>${hint}</small></div>
        `;
    }

    // 合并 + 按最后消息时间倒序（同时间戳群聊靠前）
    const allItems = [...contactItems, ...groupItems].sort((a, b) => {
        const at = a.msgs.length ? Clock.msgKey(a.msgs[a.msgs.length - 1]) : -1;   // v27-T 按故事时间排（老消息按 time）
        const bt = b.msgs.length ? Clock.msgKey(b.msgs[b.msgs.length - 1]) : -1;
        const c = bt - at;
        if (c !== 0) return c;
        // 同时间戳群聊靠前
        return (a.kind === 'group' ? -1 : 1) - (b.kind === 'group' ? -1 : 1);
    });

    const refMap = new Map(s.contacts.filter((c) => c.anchor?.referenceImage).map((c) => [c.name, c.anchor.referenceImage]));
    // v0.14.3 fix: overlay 方式渲染头像，避免 onerror 内嵌完整 HTML 破坏 attribute boundary
    // 底层 = 渐变 + 首字（始终渲染）；img 覆盖在上层，加载失败 onerror 仅 this.remove() 露出底层
    const renderContactAvatar = (name, refImg) => {
        const idx = (String(name || '').charCodeAt(0) || 0) % CONTACT_GRADIENTS.length;
        const [c1, c2] = CONTACT_GRADIENTS[idx];
        const initial = escapeHtml(String(name || '?').slice(0, 1));
        if (!refImg) {
            return `<div class="phone-avatar phone-avatar-gradient" style="background:linear-gradient(135deg,${c1},${c2});">${initial}</div>`;
        }
        return `<div class="phone-avatar phone-avatar-gradient phone-avatar-with-img" style="background:linear-gradient(135deg,${c1},${c2});">
            ${initial}
            <img class="phone-avatar-ref-overlay" src="${escapeHtml(refImg)}" alt="" onerror="this.remove()">
        </div>`;
    };

    // 还没加进聊天列表的联系人数量（提示用户去联系人 tab 主动开启）
    const inactiveContactsCount = s.contacts.length - contactItems.length;
    const moreHint = inactiveContactsCount > 0
        ? `<div class="phone-list-more-hint">还有 ${inactiveContactsCount} 个联系人没在聊天列表，到「联系人」里点「发消息」</div>`
        : '';

    return `
        <div class="phone-list-topbar">
            <button class="phone-create-group-icon-btn" id="phone-create-group-btn" title="新建群聊">${icon('plus', 15)} 群聊</button>
        </div>
        <div class="phone-list">
            ${allItems.map((item) => {
                if (item.kind === 'group') {
                    const last = item.msgs[item.msgs.length - 1] || {};
                    const senderPrefix = last.from && !last.me ? `${last.from}：` : '';
                    const preview = item.msgs.length
                        ? `${last.sys ? '' : senderPrefix}${last.type === 'sticker' ? '[表情]' : last.type === 'scene' ? '[当面]' : (last.content || '').slice(0, 24)}`
                        : '点击进入群聊';
                    const memberCount = item.members.filter(m => !m.isDeleted).length;
                    return `
                        <div class="phone-list-item phone-list-item-group" data-thread-id="${escapeHtml(item.id)}" data-thread-type="group">
                            ${renderGroupAvatar(item.name, 40)}
                            <div class="phone-list-text">
                                <div class="phone-list-title">${escapeHtml(item.name)} <span class="phone-group-count">(${memberCount})</span></div>
                                <div class="phone-list-preview ${item.msgs.length ? '' : 'empty'}">${escapeHtml(preview)}</div>
                            </div>
                            <div class="phone-list-time">${escapeHtml(Clock.listTime(last))}</div>
                            ${unreadDot(cs, item.id)}
                        </div>
                    `;
                }
                const { name, msgs } = item;
                const last = msgs[msgs.length - 1] || {};
                // 刚加上好友、还没说过话的网友：那一行写"你已添加了…"
                const preview = (last.type === 'sticker' ? '[表情]' : last.type === 'scene' ? '[当面]' : (last.content || '').slice(0, 28)) || (item.net && !msgs.length ? `你已添加了 ${name}，现在可以开始聊天了` : (last.pic || last.type === 'image' ? '[图片]' : ''));
                const refImg = refMap.get(name);
                return `
                    <div class="phone-list-item" data-thread="${escapeHtml(name)}">
                        ${renderContactAvatar(name, refImg)}
                        <div class="phone-list-text">
                            <div class="phone-list-title">${escapeHtml(name)}</div>
                            <div class="phone-list-preview">${escapeHtml(preview)}</div>
                        </div>
                        <div class="phone-list-time">${escapeHtml(Clock.listTime(last))}</div>
                        ${unreadDot(cs, name)}
                    </div>
                `;
            }).join('')}
            ${moreHint}
        </div>
    `;
}

// v0.14.1 渐变首字头像（联系人无参考图时用，跟群头像视觉同风但圆形）
const CONTACT_GRADIENTS = [
    ['#a8edea', '#fed6e3'],
    ['#ffecd2', '#fcb69f'],
    ['#ff9a9e', '#fad0c4'],
    ['#a18cd1', '#fbc2eb'],
    ['#84fab0', '#8fd3f4'],
    ['#ffafbd', '#ffc3a0'],
    ['#fbc2eb', '#a6c1ee'],
    ['#fdcbf1', '#e6dee9'],
];
function renderGradientInitial(name) {
    const idx = (String(name || '').charCodeAt(0) || 0) % CONTACT_GRADIENTS.length;
    const [c1, c2] = CONTACT_GRADIENTS[idx];
    const initial = String(name || '?').slice(0, 1);
    return `<div class="phone-avatar phone-avatar-gradient" style="background:linear-gradient(135deg,${c1},${c2});">${escapeHtml(initial)}</div>`;
}

// v0.14.0 群聊会话视图渲染
// v27-C 后台写进来的消息（她主动找他、群里自己聊的）：列表上一个红点写几条没看（cs.threadUnread，lib/reach-out.js 记）
// 什么时候清：12-21 起不在这里清（手机收着时画也会清掉），由 index.js 的 markViewSeen → lib/seen.js 在他真看到这个对话时清，通知一起标成已读
function unreadDot(cs, key) {
    const n = Number(cs?.threadUnread?.[key]) || 0;
    return n > 0 ? `<span class="sp-thread-unread">${n > 99 ? '99+' : n}</span>` : '';
}

export function renderGroupThread(chatId, groupId) {
    const cs = getChatState(chatId);
    const group = findGroup(groupId);
    if (!group) return `<div class="phone-empty">群聊不存在</div>`;
    const members = resolveGroupMembers(group);
    const msgs = cs.groupThreads?.[groupId] || [];
    return `
        <div class="phone-thread-header">
            <button class="phone-back" data-back>${icon('back', 22)}</button>
            <span class="phone-thread-title">${escapeHtml(group.name)} <span class="phone-group-count">(${members.filter(m => !m.isDeleted).length})</span></span>
            ${members.some(m => !m.isDeleted && isDarkOp(m.contact)) ? `<button id="sp-offer-btn" class="phone-thread-icon-btn" title="让暗格楼主发帖">${icon('mask', 19)}</button>` : ''}
            <button id="phone-group-settings-btn" class="phone-thread-icon-btn" title="群设置" data-group-id="${escapeHtml(groupId)}">${icon('sliders', 19)}</button>
            <button id="phone-shot-btn" class="phone-thread-icon-btn" title="截图（选几条聊天，出一张截图存进相册）">${icon('image', 19)}</button>
            <button id="phone-reroll-btn" class="phone-reroll-btn" title="重新生成">${icon('undo', 19)}</button>
        </div>
        ${meetBar(cs, groupId, group.name)}
        <div class="phone-thread-body${Meet.active(cs, groupId) ? ' sp-meet-on' : ''}" id="phone-thread-body">
            ${msgs.length
                ? renderGroupBubbles(msgs, members)
                : `<div class="phone-empty-inline" style="text-align:center;padding:40px 0;">还没有群消息<br><small>说点什么吧</small></div>`}
        </div>
        <div class="phone-thread-input">
            <button id="phone-multiselect-btn" class="phone-thread-icon-btn" title="多选转发">${icon('select', 20)}</button>
            <button id="phone-group-photo-btn" class="phone-thread-icon-btn" title="群聊生图" data-group-id="${escapeHtml(groupId)}">${icon('camera', 20)}</button>
            <button id="phone-cmd-post-btn" class="phone-thread-icon-btn" title="让群里的谁发帖（朋友圈、论坛、小红书、匿名论坛）">${icon('moments', 20)}</button>
            ${stickerBtnHtml()}
            <textarea id="phone-input" rows="1" placeholder="${Meet.active(cs, groupId) ? '当面说点什么、做点什么…' : '群聊里说点什么...'}"></textarea>
            <button id="phone-send-btn" title="发送 (Enter)">${icon('send', 18)}</button>
        </div>
    `;
}

// 群聊气泡渲染：每条 NPC 气泡顶上显示 sender label
function renderGroupBubbles(msgs, members) {
    let lastMin = -Infinity;
    // 用 nameSnapshot 索引成员状态（已删除/可发送等）
    const memberByName = new Map(members.map(m => [m.nameSnapshot, m]));
    return msgs.map((m, idx) => {
        const min = typeof m.stamp === 'number' ? m.stamp : timeToMin(m.time);   // v27-T 跨天也对
        let divider = '';
        if (min - lastMin >= 5) {
            divider = `<div class="wc-divider">${escapeHtml(Clock.msgWhen(m))}</div>`;
            lastMin = min;
        }
        return divider + renderGroupBubble(m, idx, memberByName);
    }).join('');
}

function renderGroupBubble(m, idx, memberByName) {
    // v28-U8 当面相处的那几样（分隔、场景图、当面说的话）
    if (m.sys || m.type === 'scene' || m.meet) {
        const mi = memberByName.get(m.from);
        const ref = mi?.contact?.anchor?.referenceImage;
        const ini = escapeHtml((m.from || '?').slice(0, 1));
        const av = ref ? `<div class="wc-av wc-av-with-img"><span>${ini}</span><img class="wc-av-overlay" src="${escapeHtml(ref)}" alt="" onerror="this.remove()"></div>` : `<div class="wc-av">${ini}</div>`;
        const html = renderMeetMsg(m, idx, { group: true, avHtml: av, senderLabel: renderGroupSenderLabel(m.from || '?', !!mi?.isDeleted) });
        if (html !== null) return html;
    }
    const content = renderContent(m);
    const hasPicClass = m.pic ? ' has-pic' : '';
    if (m.me) {
        // 用户消息（表情包跟私聊一样不给编辑笔，v27-Q2）
        const pencilHtml = (m.pic || m.type === 'sticker') ? '' : `<button class="bubble-edit-pencil" title="编辑" data-idx="${idx}">${icon('pen', 12)}</button>`;
        return `
            <div class="wc-row me">
                <div class="phone-bubble me${hasPicClass}" data-msg-idx="${idx}">
                    <div class="phone-bubble-content">${content}</div>
                    <div class="phone-bubble-time">${escapeHtml(m.time || '')}</div>
                    ${pencilHtml}
                </div>
            </div>
        `;
    }
    // NPC 群消息：每条都显示 sender label（用户决策）
    const memberInfo = memberByName.get(m.from);
    const isDeleted = !!memberInfo?.isDeleted;
    const refImg = memberInfo?.contact?.anchor?.referenceImage;
    const initial = escapeHtml((m.from || '?').slice(0, 1));
    // v0.14.3 fix: 用 overlay 方式避免 onerror 内嵌 HTML 破坏 attr
    const avHtml = refImg
        ? `<div class="wc-av wc-av-with-img"><span>${initial}</span><img class="wc-av-overlay" src="${escapeHtml(refImg)}" alt="" onerror="this.remove()"></div>`
        : `<div class="wc-av">${initial}</div>`;
    const senderLabel = renderGroupSenderLabel(m.from || '?', isDeleted);
    const deletedClass = isDeleted ? ' wc-row-deleted' : '';
    const pencilHtml = (m.pic || m.type === 'sticker') ? '' : `<button class="bubble-edit-pencil" title="编辑" data-idx="${idx}">${icon('pen', 12)}</button>`;
    return `
        <div class="wc-row${deletedClass}">
            ${avHtml}
            <div class="wc-msg-col">
                ${senderLabel}
                <div class="phone-bubble${hasPicClass}" data-msg-idx="${idx}">
                    <div class="phone-bubble-content">${content}</div>
                    <div class="phone-bubble-time">${escapeHtml(m.time || '')}</div>
                    ${renderNewNpcChip(m)}
                    ${pencilHtml}
                </div>
            </div>
        </div>
    `;
}

export function renderThread(chatId, threadName) {
    const cs = getChatState(chatId);
    const s = loadState();
    const contact = s.contacts.find((c) => c.name === threadName);
    const msgs = cs.threads[threadName] || [];
    return `
        <div class="phone-thread-header">
            <button class="phone-back" data-back>${icon('back', 22)}</button>
            <span class="phone-thread-title">${escapeHtml(threadName)}${contact?.net ? '<small class="phone-thread-net">网友</small>' : ''}${contact?.anchor?.locked ? ' ' + icon('lock', 13) : ''}</span>
            ${isDarkOp(contact) ? `<button id="phone-darkgroup-btn" class="phone-thread-icon-btn" title="拉他和他帖子里的女人进群">${icon('users', 19)}</button>` : ''}
            <button id="phone-shot-btn" class="phone-thread-icon-btn" title="截图（选几条聊天，出一张截图存进相册）">${icon('image', 19)}</button>
            <button id="phone-reroll-btn" class="phone-reroll-btn" title="重新生成">${icon('undo', 19)}</button>
        </div>
        ${meetBar(cs, threadName, threadName)}
        <div class="phone-thread-body${Meet.active(cs, threadName) ? ' sp-meet-on' : ''}" id="phone-thread-body">
            ${msgs.length || contact?.net
                ? renderBubbles(msgs, contact)
                : `<div class="phone-empty-inline" style="text-align:center;padding:40px 0;">还没有消息<br><small>说点什么吧</small></div>`}
        </div>
        <div class="phone-thread-input">
            <button id="phone-multiselect-btn" class="phone-thread-icon-btn" title="多选转发">${icon('select', 20)}</button>
            ${contact?.netStranger ? '' : (() => { const manNet = contact?.net && contact?.netData?.gender === '男' && !isDarkOp(contact); return `<button id="phone-cmd-post-btn" class="phone-thread-icon-btn" title="${isDarkOp(contact) ? '让他在暗格发帖' : manNet ? '让他把你女人的照片发到暗格' : '让她发帖（朋友圈、论坛、小红书、匿名论坛）'}">${icon(isDarkOp(contact) || manNet ? 'mask' : 'moments', 20)}</button>`; })()}
            ${stickerBtnHtml()}
            <textarea id="phone-input" rows="1" placeholder="${Meet.active(cs, threadName) ? '当面说点什么、做点什么…' : '输入消息...'}"></textarea>
            <button id="phone-send-btn" title="发送 (Enter)">${icon('send', 18)}</button>
        </div>
    `;
}

function timeToMin(t) {
    const [h, m] = (t || '00:00').split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
}

function renderBubbles(msgs, contact) {
    let lastMin = -Infinity;
    // 网上认识的人：先加了好友才聊得上（聊天顶上那一行）
    const added = contact?.net ? `<div class="wc-divider wc-notice">你已添加了 ${escapeHtml(contact.name)}，现在可以开始聊天了</div>` : '';
    return added + msgs.map((m, idx) => {
        const min = typeof m.stamp === 'number' ? m.stamp : timeToMin(m.time);   // v27-T 跨天也对
        let divider = '';
        if (min - lastMin >= 5) {
            divider = `<div class="wc-divider">${escapeHtml(Clock.msgWhen(m))}</div>`;
            lastMin = min;
        }
        return divider + renderBubble(m, contact, idx);
    }).join('');
}

// v0.14.42 helper：消息含 SUBJECT 且 SUBJECT 是 chat-scoped strangerAnchor（还没升级为联系人）
// → 返回 "🆕 X · 一键保存" + "🎲 换不同的人" 两个 chip HTML
// v0.14.43 加 🎲 reroll-as-different-npc 按钮
function renderNewNpcChip(m) {
    // v28-U5 新人物自己发来的（群里她自己说话、她直接发给他）也算：没写 SUBJECT 时看 FROM
    const who = m.subject || (!m.me && m.from) || '';
    if (!who) return '';
    const sp = window.smartPhone;
    if (!sp) return '';
    const ctxId = (typeof SillyTavern !== 'undefined' && SillyTavern?.getContext?.()?.chatId) || 'default';
    const isContact = sp.findContact?.(who);
    const name = escapeHtml(who);
    // v28-U5 点过"一键保存"的：按钮换成"已加进通讯录"（原来整个不见了，看着像按钮时有时无）；本来就在通讯录里的人不显示
    if (isContact) return isContact.originStranger === who && m.subject === who
        ? `<div class="phone-new-npc-chip-row"><span class="phone-new-npc-done">${icon('check', 14)} 已加进通讯录</span></div>`
        : '';
    const sa = sp.getStrangerAnchor?.(ctxId, who);
    if (!sa) return '';
    return `<div class="phone-new-npc-chip-row">
        <button class="phone-new-npc-chip" data-npc-name="${name}" title="点击升级为正式联系人">${icon('plus', 14)} 新认识 ${name} · 一键保存</button>
        ${m.bg ? '' : `<button class="phone-new-npc-reroll" data-npc-name="${name}" title="不喜欢这个人，换一个完全不同的 NPC">${icon('dice', 14)} 换</button>`}
    </div>`;
}

function renderBubble(m, contact, idx) {
    // v28-U8 当面相处的那几样（分隔、场景图、当面说的话）
    if (m.sys || m.type === 'scene' || m.meet) {
        const ref = contact?.anchor?.referenceImage;
        const ini = escapeHtml((m.from || '?').slice(0, 1));
        const av = ref ? `<div class="wc-av wc-av-with-img"><span>${ini}</span><img class="wc-av-overlay" src="${escapeHtml(ref)}" alt="" onerror="this.remove()"></div>` : `<div class="wc-av">${ini}</div>`;
        const html = renderMeetMsg(m, idx, { avHtml: av });
        if (html !== null) return html;
    }
    const content = renderContent(m);
    // 转发来的聊天记录里带着照片的，也算有图的气泡（点图看大图、多选里能选）
    const relayImg = !!m.relay?.items?.some((it) => it.kind === 'image');
    const hasPicClass = (m.pic || relayImg) ? ' has-pic' : '';
    // v0.14.42 新 NPC 角标（subject 是 chat-scoped stranger 时显示）
    const newNpcChip = renderNewNpcChip(m);
    // Editable bubble: bubbles without a pic can be tapped to reveal a small pencil
    // (handler in index.js toggles .bubble-active; pencil click swaps content for textarea)
    // 点一下文字气泡：右下角出来两个小按钮——转发给别的联系人、编辑。带图的气泡用输入框左边的多选来转发。
    const pencilHtml = (m.pic || relayImg || m.type === 'sticker')
        ? '' // bubbles with images aren't text-editable inline
        : `<button class="bubble-fwd-btn" title="转发给别的联系人" data-idx="${idx}">${icon('share', 12)}</button><button class="bubble-edit-pencil" title="编辑" data-idx="${idx}">${icon('pen', 12)}</button>`;

    if (m.me) {
        return `
            <div class="wc-row me">
                <div class="phone-bubble me${hasPicClass}" data-msg-idx="${idx}">
                    <div class="phone-bubble-content">${content}</div>
                    <div class="phone-bubble-time">${escapeHtml(m.time || '')}</div>
                    ${pencilHtml}
                </div>
            </div>
        `;
    }
    const initial = escapeHtml((m.from || '?').slice(0, 1));
    const refImg = contact?.anchor?.referenceImage;
    // v0.14.3 fix: overlay 方式
    const avHtml = refImg
        ? `<div class="wc-av wc-av-with-img"><span>${initial}</span><img class="wc-av-overlay" src="${escapeHtml(refImg)}" alt="" onerror="this.remove()"></div>`
        : `<div class="wc-av">${initial}</div>`;
    return `
        <div class="wc-row">
            ${avHtml}
            <div class="phone-bubble${hasPicClass}" data-msg-idx="${idx}">
                <div class="phone-bubble-content">${content}</div>
                <div class="phone-bubble-time">${escapeHtml(m.time || '')}</div>
                ${newNpcChip}
                ${pencilHtml}
            </div>
        </div>
    `;
}

// Unified single-image render via renderImagesGrid → consistent .phone-img-cell selector
// for selection mode + global reroll handler. Source flag 'sms' means no NSFW gate (private chat).
// v0.14.41 加 subject 单数 — AI 用 SUBJECT="X" 时 X 替代 FROM 作 anchor 解析目标
function renderMsgPic(picTag, subject = '') {
    return renderImagesGrid([picTag], { source: 'sms', allowReroll: true, subject });
}

// v0.14.0 群聊生图 slot：传 SUBJECTS 数组让下游走多角色 anchor 路径
// subjects.length > 1 时 dataset.subjects 含逗号分隔列表，触发多角色 prompt 拼接
function renderGroupMsgPic(picTag, subjects = []) {
    return renderImagesGrid([picTag], {
        source: 'group',
        allowReroll: true,
        subjects: Array.isArray(subjects) ? subjects.join(',') : '',
    });
}

function renderContent(m) {
    // v0.14.85 ⭐ Bug C 修复：m.subject 没设时默认用 m.from
    // 解决"群聊 GMSG FROM=X 没 SUBJECT，下游 slot data-hint 空，triggerPicSlots
    // 群聊 fallback 扫 picTag 找成员名扫不到 → 不用 anchor 出图变样"。
    // SMS 路径也受益：m.from=联系人时 subject 默认 = 联系人，跟原 fallback 等价。
    const defaultSubject = m.subject || (!m.me && m.from) || '';
    switch (m.type) {
        case 'sticker':
            return stickerBubbleHtml(m);   // 表情包：小图（v27-H2）
        case 'voice':
            return `<div class="phone-voice">${icon('mic', 15)} ${escapeHtml(m.content)}${m.duration ? ` · ${escapeHtml(m.duration)}` : ''}</div>`;
        case 'hongbao':
            return `<div class="phone-hongbao">${icon('gift', 15)} ${escapeHtml(m.content)}${m.amount ? ` · ¥${escapeHtml(m.amount)}` : ''}</div>`;
        case 'image':
            return m.pic
                ? renderMsgPic(m.pic, defaultSubject)
                : `<div class="phone-image-slot">${escapeHtml(m.content)}</div>`;
        default:
            // 转发来的聊天记录（联系人之间转发）
            if (m.relay) return `${m.content ? `<div class="sp-fwd-say">${escapeHtml(m.content)}</div>` : ''}${renderRelay(m.relay)}`;
            // v0.14.0 群消息含 subjects 时走多角色 pic slot（含 dataset.subjects）
            // v0.14.41 单 SUBJECT="X" 时传给 renderMsgPic（A 发 B 照片场景）
            if (m.pic) {
                if (Array.isArray(m.subjects) && m.subjects.length > 1) {
                    return `${escapeHtml(m.content)}${renderGroupMsgPic(m.pic, m.subjects)}`;
                }
                return `${escapeHtml(m.content)}${renderMsgPic(m.pic, defaultSubject)}`;
            }
            if (m.forward) return `${m.content ? `<div class="sp-fwd-say">${escapeHtml(m.content)}</div>` : ''}${renderForwardCard(m.forward)}`;
            return escapeHtml(m.content);
    }
}

/**
 * 转发来的聊天记录：照片原样摆出来（像微信里转发一张图），话收成一张"聊天记录"卡片。
 * relay = { from, items: [{kind:'text', who, text} | {kind:'image', who, url}] }
 */
function renderRelay(r) {
    const items = Array.isArray(r?.items) ? r.items : [];
    const imgs = items.filter((it) => it.kind === 'image' && it.url);
    const texts = items.filter((it) => it.kind === 'text' && it.text);
    const imgHtml = imgs.length
        ? `<div class="sp-relay-imgs${imgs.length > 1 ? ' multi' : ''}">${imgs.map((it) => `<div class="phone-img-cell sp-relay-cell"><img class="phone-pic" src="${escapeHtml(it.url)}" alt="" loading="lazy"></div>`).join('')}</div>`
        : '';
    const textHtml = texts.length
        ? `<div class="sp-relay-card"><div class="sp-relay-head">与 ${escapeHtml(r.from || '')} 的聊天记录</div>${texts.slice(0, 6).map((it) => `<div class="sp-relay-line"><b>${escapeHtml(it.who || '')}</b>：${escapeHtml(it.text)}</div>`).join('')}${texts.length > 6 ? `<div class="sp-relay-more">共 ${texts.length} 条</div>` : ''}</div>`
        : '';
    const foot = imgs.length && !texts.length ? `<div class="sp-relay-from">${icon('share', 11)} 转自与 ${escapeHtml(r.from || '')} 的聊天</div>` : '';
    return `${imgHtml}${textHtml}${foot}`;
}

const FWD_ICON = { dark: 'mask', forum: 'forum', xhs: 'notebook', moments: 'moments' };
/** 转发的帖子：一张卡片（标题、开头一句、缩略图、哪个板块），点了跳到那一帖。 */
function renderForwardCard(f) {
    const thumb = f.thumb
        ? `<div class="sp-fwd-thumb"><span>${icon(FWD_ICON[f.platform] || 'forum', 20)}</span><img src="${escapeHtml(f.thumb)}" alt="" onerror="this.remove()">${f.n > 1 ? `<small>${f.n} 图</small>` : ''}</div>`
        : `<div class="sp-fwd-thumb"><span>${icon(FWD_ICON[f.platform] || 'forum', 20)}</span>${f.n ? `<small>${f.n} 图</small>` : ''}</div>`;
    return `<div class="sp-fwd-card" data-platform="${escapeHtml(f.platform || '')}" data-postid="${escapeHtml(f.postId || '')}" title="点开这一帖">
        <div class="sp-fwd-main">
            <div class="sp-fwd-text">
                <div class="sp-fwd-title">${escapeHtml(f.title || f.snippet || '帖子')}</div>
                ${f.title && f.snippet ? `<div class="sp-fwd-snippet">${escapeHtml(f.snippet)}</div>` : ''}
            </div>
            ${thumb}
        </div>
        <div class="sp-fwd-foot">${icon(FWD_ICON[f.platform] || 'forum', 12)} ${escapeHtml(f.pfName || '帖子')}${f.author ? ` · ${escapeHtml(f.author)}` : ''}</div>
    </div>`;
}

// ─────────────────────────────────────────────────────────────────────────
// v0.14.0 群聊 modal 渲染器（创建群 / 群聊生图模式选择 / 成员选择 / 进度反馈）
// ─────────────────────────────────────────────────────────────────────────

// 创建群 modal — 强制群名 + ≥2 成员
export function renderCreateGroupModal() {
    const s = loadState();
    // v0.14.6 fix: 创建群聊 modal 也必须按当前激活世界书过滤（之前漏了）
    const allContacts = s.contacts || [];
    const showAll = !!s.worldbook?.showAllContacts;
    // 12-19 这个聊天里加过好友的网友也能拉进群（列表里标"网友"）
    const nets = allContacts.filter(c => c.net && c.netChat === currentChatId());
    const contacts = [...(showAll
        ? allContacts.filter(c => !c.net)
        : partitionContacts(allContacts, getActiveBookNames()).visible), ...nets];
    if (contacts.length < 2) {
        const totalContacts = allContacts.length;
        const reason = totalContacts < 2
            ? '群聊至少需要 2 个联系人，请先到「设置 → 联系人」导入更多。'
            : `当前激活的世界书里只有 ${contacts.length} 个联系人，无法组群（共 ${totalContacts} 个，但其他在别的世界书里）。`;
        return `<div class="phone-modal-bg" id="phone-create-group-modal">
            <div class="phone-modal">
                <div class="phone-modal-hd">无法创建群聊</div>
                <div class="phone-modal-body">
                    <p style="padding:16px;color:var(--sp-fg-666666, #666);">${reason}</p>
                </div>
                <div class="phone-modal-ft">
                    <button class="phone-btn" data-modal-cancel>知道了</button>
                </div>
            </div>
        </div>`;
    }
    const memberRow = (c) => {
        const hasAnchor = !!(c.anchor?.prompt);
        const anchorBadge = hasAnchor
            ? '<span class="phone-anchor-ok">有外貌</span>'
            : '<span class="phone-anchor-warn">无外貌</span>';
        const refImg = c.anchor?.referenceImage;
        const av = refImg
            ? `<img class="phone-pick-av" src="${escapeHtml(refImg)}">`
            : `<div class="phone-pick-av">${escapeHtml(c.name.slice(0, 1))}</div>`;
        return `<label class="phone-member-pick${hasAnchor ? '' : ' no-anchor'}" data-cid="${escapeHtml(c.id)}">
            <input type="checkbox" class="phone-member-checkbox" data-cid="${escapeHtml(c.id)}" data-name="${escapeHtml(c.name)}" data-has-anchor="${hasAnchor ? '1' : '0'}">
            ${av}
            <span class="phone-pick-name">${escapeHtml(c.name)}${c.net ? `<small class="phone-pick-net">（${escapeHtml(opTag(c, getChatState(currentChatId())) || `网友${c.netData?.gender === '男' ? '，男' : ''}`)}）</small>` : ''}</span>
            ${anchorBadge}
        </label>`;
    };
    // 按大家族分组、可以折叠，标题行上"全选"一下拉一家人进来；网友一组放最后
    const memberItems = renderGrouped(groupContacts(contacts), memberRow, { scope: 'pick-newgroup', selectAll: true });
    return `<div class="phone-modal-bg" id="phone-create-group-modal">
        <div class="phone-modal">
            <div class="phone-modal-hd">创建群聊</div>
            <div class="phone-modal-body">
                <div class="phone-form-row">
                    <label class="phone-form-label">群名 <span style="color:var(--sp-fg-e74c3c, #e74c3c);">*</span></label>
                    <input type="text" id="phone-create-group-name" class="phone-input" placeholder="必填，最多 20 字" maxlength="20">
                </div>
                <div class="phone-form-row">
                    <label class="phone-form-label">选择成员（≥2 人）</label>
                    <div class="phone-member-list" id="phone-create-group-members">${memberItems}</div>
                </div>
                <p class="phone-hint" style="font-size:12px;color:var(--sp-fg-525252, #525252);margin-top:8px;line-height:1.5;">
                    无外貌成员仍可加入群，但模式 ② 全员合影 / 模式 ⑤ 分组合照需要每个参与者都有外貌锚点
                </p>
                ${nets.length ? `<p class="phone-hint" style="font-size:12px;color:var(--sp-fg-525252, #525252);margin-top:4px;line-height:1.5;">标"网友"的是你在网上加的好友：跟卡里的人互不认识，只知道跟你私聊过的和群里说过的；只在这个聊天里。</p>` : ''}
            </div>
            <div class="phone-modal-ft">
                <button class="phone-btn" data-modal-cancel>取消</button>
                <button class="phone-btn phone-btn-primary" id="phone-create-group-confirm" disabled>创建 (0)</button>
            </div>
        </div>
    </div>`;
}

// 群聊生图模式选择 modal
export function renderGroupPhotoModeModal(groupId) {
    return `<div class="phone-modal-bg" id="phone-group-photo-modal">
        <div class="phone-modal">
            <div class="phone-modal-hd">群聊生图</div>
            <div class="phone-modal-body">
                <div class="phone-mode-list">
                    <button class="phone-mode-item" data-mode="selfie" data-group-id="${escapeHtml(groupId)}">
                        <div class="phone-mode-title">① 单人自拍</div>
                        <div class="phone-mode-desc">选 1 人 → 该成员在群里发自拍 + 其他人调侃</div>
                    </button>
                    <button class="phone-mode-item" data-mode="group_photo" data-group-id="${escapeHtml(groupId)}">
                        <div class="phone-mode-title">② 全员合影 (1-3 人) ★</div>
                        <div class="phone-mode-desc">全员同框一张图（≥4 人改用 ⑤）</div>
                    </button>
                    <button class="phone-mode-item" data-mode="paired_group_photo" data-group-id="${escapeHtml(groupId)}">
                        <div class="phone-mode-title">⑤ 分组合照 (4-6 人)</div>
                        <div class="phone-mode-desc">自动 2 人一组生 ⌈N/2⌉ 张图</div>
                    </button>
                    <button class="phone-mode-item" data-mode="one_post_others_comment" data-group-id="${escapeHtml(groupId)}">
                        <div class="phone-mode-title">③ 一人发图，其他人评价</div>
                        <div class="phone-mode-desc">1 人发图 + N-1 人文字评论</div>
                    </button>
                    <button class="phone-mode-item" data-mode="each_own_scene" data-group-id="${escapeHtml(groupId)}">
                        <div class="phone-mode-title">④ 各自发不同场景</div>
                        <div class="phone-mode-desc">每人一张当前所在场景图</div>
                    </button>
                    <button class="phone-mode-item" data-mode="ffm" data-group-id="${escapeHtml(groupId)}">
                        <div class="phone-mode-title">⑥ 多女一男</div>
                        <div class="phone-mode-desc">选 2–3 人 → 她们一起伺候你，一边做一边拍，三张发到群里</div>
                    </button>
                    <button class="phone-mode-item" data-mode="mmf" data-group-id="${escapeHtml(groupId)}">
                        <div class="phone-mode-title">⑦ 多男一女</div>
                        <div class="phone-mode-desc">选 1 人 → 她被两个男人一起弄，三张发到群里（场景里写"一群男人"就是三个以上）</div>
                    </button>
                </div>
            </div>
            <div class="phone-modal-ft">
                <button class="phone-btn" data-modal-cancel>取消</button>
            </div>
        </div>
    </div>`;
}

// 模式选定后 — 成员/场景选择 modal
// mode 决定限制：
//   selfie: 选 1
//   group_photo: 选 1-3 + 必须都有 anchor
//   paired_group_photo: 选 4-6 + 必须都有 anchor
//   one_post_others_comment: 第一个 = 发图者（必须有 anchor），其他人 = 评论者
//   each_own_scene: 选 ≥1 + 必须都有 anchor
export function renderGroupPhotoMemberPickModal({ groupId, mode }) {
    const group = findGroup(groupId);
    if (!group) return '';
    const members = resolveGroupMembers(group).filter(m => !m.isDeleted);

    const requireAnchor = mode === 'group_photo' || mode === 'paired_group_photo' || mode === 'each_own_scene' || mode === 'one_post_others_comment' || mode === 'ffm' || mode === 'mmf';
    const limitsMap = {
        selfie: { min: 1, max: 1, label: '选 1 人发自拍' },
        group_photo: { min: 1, max: 3, label: '选 1-3 人合影（每人需有外貌锚点）' },
        paired_group_photo: { min: 4, max: 6, label: '选 4-6 人分组合照（每人需有外貌锚点）' },
        one_post_others_comment: { min: 2, max: 8, label: '第 1 个勾选 = 发图者（需有外貌），后续 = 评论者' },
        each_own_scene: { min: 1, max: 6, label: '选要发图的成员（每人需有外貌锚点）' },
        ffm: { min: 2, max: 3, label: '选 2–3 个人一起（每人需有外貌锚点）' },
        mmf: { min: 1, max: 1, label: '选 1 个人（需有外貌锚点）' },
    };
    const limit = limitsMap[mode] || limitsMap.selfie;
    const titleMap = {
        selfie: '① 单人自拍',
        group_photo: '② 全员合影',
        paired_group_photo: '⑤ 分组合照',
        one_post_others_comment: '③ 一发多评',
        each_own_scene: '④ 各自发不同场景',
        ffm: '⑥ 多女一男',
        mmf: '⑦ 多男一女',
    };

    const memberRow = (m) => {
        const hasAnchor = m.hasAnchor;
        const disabled = requireAnchor && !hasAnchor;
        const refImg = m.contact?.anchor?.referenceImage;
        const av = refImg
            ? `<img class="phone-pick-av" src="${escapeHtml(refImg)}">`
            : `<div class="phone-pick-av">${escapeHtml(m.nameSnapshot.slice(0, 1))}</div>`;
        const anchorBadge = hasAnchor
            ? '<span class="phone-anchor-ok">有外貌</span>'
            : `<span class="phone-anchor-warn">无外貌</span>`;
        const goLink = !hasAnchor && m.contact
            ? `<a class="phone-anchor-go-link" href="#" data-go-anchor="${escapeHtml(m.contact.name)}">[去补外貌]</a>`
            : '';
        return `<label class="phone-member-pick${hasAnchor ? '' : ' no-anchor'}${disabled ? ' disabled' : ''}" data-cid="${escapeHtml(m.contactId)}">
            <input type="checkbox" class="phone-photo-member-checkbox" data-cid="${escapeHtml(m.contactId)}" data-name="${escapeHtml(m.nameSnapshot)}" data-has-anchor="${hasAnchor ? '1' : '0'}" ${disabled ? 'disabled' : ''}>
            ${av}
            <span class="phone-pick-name">${escapeHtml(m.nameSnapshot)}</span>
            ${anchorBadge}
            ${goLink}
        </label>`;
    };
    // 群里的人也按大家族分组、可以折叠（这里有人数限制，不放整组全选）
    const memberItems = renderGrouped(groupContacts(members, { contactOf: m => m.contact || { name: m.nameSnapshot } }), memberRow, { scope: 'pick-groupphoto' });

    return `<div class="phone-modal-bg" id="phone-group-photo-pick-modal" data-mode="${escapeHtml(mode)}" data-group-id="${escapeHtml(groupId)}">
        <div class="phone-modal">
            <div class="phone-modal-hd">${titleMap[mode] || '群聊生图'}</div>
            <div class="phone-modal-body">
                <div class="phone-form-row">
                    <label class="phone-form-label">${limit.label}</label>
                    <div class="phone-member-list">${memberItems}</div>
                </div>
                <div class="phone-form-row">
                    <label class="phone-form-label">场景描述（可选）</label>
                    <input type="text" id="phone-group-photo-scene" class="phone-input" placeholder="例：在咖啡馆 / 海边玩水 / 蹦迪 / 健身房">
                </div>
            </div>
            <div class="phone-modal-ft">
                <button class="phone-btn" data-modal-cancel>取消</button>
                <button class="phone-btn phone-btn-primary" id="phone-group-photo-confirm" disabled data-min="${limit.min}" data-max="${limit.max}">生成 (0/${limit.max})</button>
            </div>
        </div>
    </div>`;
}
