// 联系人按大家族分组、折叠（12-19 用户："所有涉及联系人名单的UI列表全部做成按大家族区分的折叠式列表，网友单独分一类"）
//
// 三块：
//   1. 认家族：parseRosterFamilies(entries, names) —— 读卡里的"角色速览"这类名单条目，按〔顾家（杭州）〕这样的小标题分；
//      名单里没有的，看档案里"家族 / 所属 / 势力"一栏、"奥康纳家的人"这种话。认出来的记在联系人上（family / familyRank / familyNote）。
//   2. 分组：groupContacts(list) → [{ key, title, note, people }]。没记家族的按姓分（同姓至少两个人），再不行进"其他"；网友一组放最后。
//   3. 画出来：renderGrouped（一组一个可以折叠的标题行，行还是各处自己画）、renderPick（代替单选的下拉框：按家族折叠的选人面板）。
//      折叠、整组全选、选人这些点击都在文档上统一接（本文件加载时装一次），各处不用自己绑。
// 本文件不引 state.js / worldbook.js（那两个要酒馆环境），node 里可以直接 import 来测。
import { escapeHtml } from './util.js';
import { icon } from './icons.js';

// ─── 1. 认家族 ───

/** 像人物名单的条目标题 */
const ROSTER_TITLE = /速览|一览|名单|人物表|角色表|人物总览|角色总览|人物列表|角色列表|人物关系|关系表/;
const ROSTER_SKIP = /称呼|画图|规则|模板|变量|格式/;
/** 名单里一组的小标题：〔顾家（杭州）〕【沈家】## 藤堂家 ［…］ == … == */
const HEADINGS = [/^〔(.+?)〕$/, /^【(.+?)】$/, /^#{1,4}\s*(.+?)\s*#*$/, /^［(.+?)］$/, /^\[([^[\]]{1,30})\]$/, /^={2,}\s*(.+?)\s*={2,}$/, /^[◆■▲●◇□▼]\s*(.{1,30})$/];
/** 组里一家一段："顾清澜一家（住顾家主宅）：" */
const HOUSEHOLD = /^(.{1,10}?一家)\s*(?:[（(].*?[）)])?\s*[:：]?$/;
/** 档案里写家族的那一栏 */
const PROFILE_FAMILY = /^[\s\-*·]*(?:家族|所属家族|所属|势力|所属势力|阵营|门派|宗门|家门|出身家族|组织|family|faction)\s*[:：]\s*(.+)$/mi;
/** 档案里"奥康纳家的人""顾家的二小姐"这种话 */
const PROFILE_HOUSE = /([一-龥]{1,6}家)的(?:人|大小姐|二小姐|小姐|长女|次女|女儿|媳妇|夫人|主母|家主)/;

/** 外国名字音译常用的字：带这些字的不当中文、日文姓名，不拿来按姓分 */
const FOREIGN_CHARS = /[娜琳莎丝妮蒂莉拉亚尔斯克特菲薇芙丽玛雅黛蕾露伊卡塔奥索瑟妲朵蒂佩罗梅洛瓦娃芭柳达琪]/;
/** 常见的单字姓（中文三个字的名字才按单字姓分） */
const SINGLE_SURNAME = new Set('王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林郑谢罗梁宋唐许韩冯邓曹彭曾肖田董袁潘于蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔向汤温柳楚萧凌云慕宁穆裴秋叶花月'.split(''));

function cleanTitle(t) {
    let s = String(t || '').replace(/[*_`]/g, '').trim();
    let note = '';
    const m = s.match(/^(.+?)\s*[（(](.+)[）)]\s*$/);
    if (m) { s = m[1].trim(); note = m[2].trim(); }
    return { name: s, note };
}

/** 像外国名字的音译（伊琳娜、莫琳、罗莎琳）：音译常用字有两个以上，或者两个字的名字第二个字是音译字。 */
function looksForeign(name) {
    const n = String(name || '');
    const k = [...n].filter(ch => FOREIGN_CHARS.test(ch)).length;
    return k >= 2 || (n.length === 2 && FOREIGN_CHARS.test(n[1]));
}

/** 一组人共同的姓（两个人以上、每个人姓后面还有名字；外国音译名不算）。没有就返回 ''。 */
export function commonSurname(names) {
    const list = (names || []).map(n => String(n || '').trim()).filter(Boolean);
    if (list.length < 2) return '';
    if (list.some(n => !/^[一-龥]{2,5}$/.test(n) || looksForeign(n))) return '';
    let p = list[0];
    for (const n of list) { while (p && !n.startsWith(p)) p = p.slice(0, -1); }
    p = p.slice(0, 2);
    if (!p || list.some(n => n.length <= p.length)) return '';
    if (p.length === 1 && !SINGLE_SURNAME.has(p)) return '';
    return p;
}

/** 一个名字可能的姓：['鹰司', '鹰'] 这样，长的在前。外国音译名返回 []。 */
function surnameCandidates(name) {
    const n = String(name || '').trim();
    if (!/^[一-龥]{2,5}$/.test(n) || looksForeign(n)) return [];
    const out = [];
    if (n.length >= 3) out.push(n.slice(0, 2));
    if (n.length === 3 && SINGLE_SURNAME.has(n[0])) out.push(n[0]);
    if (n.length === 2 && SINGLE_SURNAME.has(n[0])) out.push(n[0]);
    return out;
}

const isFamilyLike = (s) => /(?:家|族|氏|府|门|家族|世家)$/.test(s);

/**
 * 读名单条目，认出每个人属于哪个大家族。
 * @param {{comment?:string, content?:string, disable?:boolean}[]} entries 这张卡世界书的条目（一张卡的）
 * @param {string[]} names 认出来的人名
 * @param {Object<string,string>} [profiles] 人名 → 档案正文（名单里没有的人从档案里找）
 * @returns {Map<string, {family:string, rank:number, note:string}>}
 */
export function parseRosterFamilies(entries, names, profiles = {}) {
    const nameSet = new Set((names || []).filter(Boolean));
    const assigned = new Map();     // name → { section, household }
    const sections = [];            // 出现顺序：{ name, note }
    const sectionOf = new Map();    // 小标题原文 → 下标
    const rosters = (entries || []).filter(e => {
        const c = String(e?.comment || '').trim();
        return c && ROSTER_TITLE.test(c) && !ROSTER_SKIP.test(c) && (e.content || '').length > 0;
    });
    // 名单条目关着的也读（有的卡把速览关着当备忘），开着的排前面
    rosters.sort((a, b) => (a.disable ? 1 : 0) - (b.disable ? 1 : 0));
    for (const e of rosters) {
        let sec = -1, household = '';
        for (const raw of String(e.content || '').split(/\r?\n/)) {
            const line = raw.trim();
            if (!line || /^<\/?[^>]+>$/.test(line) || /^格式[:：]/.test(line)) continue;
            let head = null;
            for (const re of HEADINGS) { const m = line.match(re); if (m) { head = m[1].trim(); break; } }
            if (head) {
                const t = cleanTitle(head);
                if (t.name && !nameSet.has(t.name) && t.name.length <= 20) {
                    if (!sectionOf.has(head)) { sectionOf.set(head, sections.length); sections.push(t); }
                    sec = sectionOf.get(head);
                    household = '';
                    continue;
                }
            }
            const hh = line.match(HOUSEHOLD);
            if (hh && !nameSet.has(hh[1])) { household = hh[1]; continue; }
            const body = line.replace(/^[\s\-*·•>+]+/, '').replace(/^\d+[.、)）]\s*/, '').replace(/\*\*/g, '');
            const tok = (body.match(/^([^｜|:：(（,，、\s/·]+)/) || [])[1] || '';
            const hits = [];
            if (nameSet.has(tok)) hits.push(tok);
            else {
                // "成员：甲、乙、丙" 这种一行列几个人的
                const lm = body.match(/^[^｜|]{0,12}[:：]\s*(.+)$/);
                if (lm) for (const n of lm[1].split(/[、，,／/\s]+/)) { const k = n.replace(/[（(].*$/, '').trim(); if (nameSet.has(k)) hits.push(k); }
            }
            for (const n of hits) if (!assigned.has(n) && (sec >= 0 || household)) assigned.set(n, { sec, household });
        }
    }
    // 小标题不是"X家"、组里的人又都同一个姓的（鹰司家分在"大阪府警""东京体坛"几组里）：按姓并成一个大家族
    const final = sections.map((s) => ({ ...s, family: s.name, notes: s.note ? [s.note] : [] }));
    final.forEach((s, i) => {
        if (isFamilyLike(s.name)) return;
        const members = [...assigned].filter(([, a]) => a.sec === i).map(([n]) => n);
        const sur = commonSurname(members);
        if (sur) { s.family = `${sur}家`; s.notes = [s.name]; }
    });
    const rankOf = new Map();
    const notesOf = new Map();
    for (const s of final) {
        if (!rankOf.has(s.family)) { rankOf.set(s.family, rankOf.size); notesOf.set(s.family, []); }
        for (const n of s.notes) if (!notesOf.get(s.family).includes(n)) notesOf.get(s.family).push(n);
    }
    const out = new Map();
    for (const [n, a] of assigned) {
        if (a.sec >= 0) {
            const f = final[a.sec].family;
            out.set(n, { family: f, rank: rankOf.get(f), note: notesOf.get(f).join('、') });
        } else if (a.household) {
            if (!rankOf.has(a.household)) rankOf.set(a.household, rankOf.size);
            out.set(n, { family: a.household, rank: rankOf.get(a.household), note: '' });
        }
    }
    // 名单里没有的：看档案
    for (const n of nameSet) {
        if (out.has(n)) continue;
        const text = String(profiles?.[n] || '');
        if (!text) continue;
        let f = '';
        const m = text.match(PROFILE_FAMILY);
        if (m) f = m[1].split(/[，,。；;、（(|｜/]/)[0].trim();
        if (!f || f.length > 12) f = (text.match(PROFILE_HOUSE) || [])[1] || '';
        if (!f) continue;
        f = cleanTitle(f).name;
        if (!rankOf.has(f)) rankOf.set(f, rankOf.size);
        out.set(n, { family: f, rank: rankOf.get(f), note: notesOf.get(f)?.join('、') || '' });
    }
    return out;
}

// ─── 2. 分组 ───

export const NET_KEY = '__net';
export const OTHER_KEY = '__other';

/**
 * 按大家族分组。
 * @param {any[]} list 联系人，或者别的东西（用 contactOf 取出联系人）
 * @param {object} [o]
 * @param {(x:any)=>object} [o.contactOf] 一项 → 联系人（要有 name，可以有 family / familyRank / familyNote / net / cardOf）
 * @param {string} [o.netTitle] 网友那一组的标题
 * @param {string} [o.netNote] 网友那一组标题后面的小字
 * @returns {{key:string, title:string, note:string, people:any[]}[]}
 */
export function groupContacts(list, { contactOf = (x) => x, netTitle = '网上认识的', netNote = '在帖子里加上好友的，只在这个聊天里' } = {}) {
    const fam = new Map();      // key → group
    const pending = [];
    const net = [];
    (list || []).forEach((item, idx) => {
        const c = contactOf(item) || {};
        if (c.net) { net.push(item); return; }
        if (c.family) {
            const card = c.cardOf || c.bookName || '';
            const key = `f:${card}|${c.family}`;
            if (!fam.has(key)) fam.set(key, { key, title: c.family, note: c.familyNote || '', card, rank: Number.isFinite(c.familyRank) ? c.familyRank : 1e6, first: idx, people: [] });
            fam.get(key).people.push(item);
            return;
        }
        pending.push({ item, idx, name: String(c.name || '') });
    });
    // 没记家族的：按姓分（同姓至少两个人）
    const counts = new Map();
    for (const p of pending) for (const s of surnameCandidates(p.name)) counts.set(s, (counts.get(s) || 0) + 1);
    const other = [];
    const surGroups = new Map();
    for (const p of pending) {
        const cands = surnameCandidates(p.name).filter(s => counts.get(s) >= 2);
        // 人多的姓优先（苏静姝、苏静婷算"苏"不算"苏静"），一样多取长的（鹰司）
        cands.sort((a, b) => counts.get(b) - counts.get(a) || b.length - a.length);
        const sur = cands[0];
        if (!sur) { other.push(p.item); continue; }
        const title = `${sur}家`;
        const same = [...fam.values()].find(g => g.title === title);
        if (same) { same.people.push(p.item); continue; }
        const key = `s:${sur}`;
        if (!surGroups.has(key)) surGroups.set(key, { key, title, note: '', card: '', rank: 2e6, first: p.idx, people: [] });
        surGroups.get(key).people.push(p.item);
    }
    const groups = [...fam.values(), ...surGroups.values()].sort((a, b) => a.rank - b.rank || a.first - b.first);
    // 不同的卡里有同名的家族（"把别的卡的联系人也列出来"时）：标题后面带上是哪张卡
    const dup = new Set(groups.map(g => g.title).filter((t, i, a) => a.indexOf(t) !== i));
    const out = groups.map(g => ({ key: g.key, title: g.title, note: dup.has(g.title) && g.card ? [g.note, g.card].filter(Boolean).join(' · ') : g.note, people: g.people }));
    if (other.length) out.push({ key: OTHER_KEY, title: out.length ? '其他' : '这张卡里的人', note: '', people: other });
    if (net.length) out.push({ key: NET_KEY, title: netTitle, note: netNote, people: net });
    return out;
}

// ─── 折叠状态：存在浏览器里（全局，不分聊天），重开手机界面还在 ───

const FOLD_KEY = 'smartPhone.groupFold';
let foldCache = null;
function foldMap() {
    if (foldCache) return foldCache;
    try { foldCache = JSON.parse(globalThis.localStorage?.getItem(FOLD_KEY) || '{}') || {}; } catch { foldCache = {}; }
    if (typeof foldCache !== 'object' || Array.isArray(foldCache)) foldCache = {};
    return foldCache;
}
/** 这一组现在是不是收起来的（没记过就用 dflt）。 */
export function isFolded(scope, key, dflt = false) {
    const v = foldMap()[`${scope}|${key}`];
    return typeof v === 'boolean' ? v : dflt;
}
export function setFolded(scope, key, folded) {
    const m = foldMap();
    const k = `${scope}|${key}`;
    delete m[k];
    m[k] = !!folded;
    const keys = Object.keys(m);
    if (keys.length > 600) for (const old of keys.slice(0, keys.length - 600)) delete m[old];
    try { globalThis.localStorage?.setItem(FOLD_KEY, JSON.stringify(m)); } catch { /* 存不了就只在这次打开里记着 */ }
}
/**
 * 默认展开哪几组：人不多（≤12）全展开；人多只展开第一组（一张卡七八十个人，手机上先看到每家一行，点开要的那一家）。
 */
export function defaultFolded(groups, i) {
    const total = (groups || []).reduce((n, g) => n + g.people.length, 0);
    return total > 12 && i > 0;
}

// ─── 3. 画出来 ───

/**
 * 一组的标题行。
 * @param {{key,title,note,people}} g
 * @param {object} o
 * @param {boolean} [o.folded]
 * @param {boolean} [o.selectAll] 标题行上放"全选"勾（选人弹窗里整组拉人用）
 */
export function renderGroupHead(g, { folded = false, selectAll = false } = {}) {
    const ico = g.key === NET_KEY ? icon('antenna', 14) : icon('users', 14);
    return `<div class="cg-head" role="button" tabindex="0" aria-expanded="${folded ? 'false' : 'true'}">
        <span class="cg-arrow">${icon('chevDown', 16)}</span>
        <span class="cg-ico">${ico}</span>
        <span class="cg-title">${escapeHtml(g.title)}</span>
        <span class="cg-count">${g.people.length}</span>
        ${g.note ? `<span class="cg-note">${escapeHtml(g.note)}</span>` : '<span class="cg-note"></span>'}
        ${selectAll ? '<label class="cg-all" title="这一组全选"><input type="checkbox" class="cg-all-box"> 全选</label>' : ''}
    </div>`;
}

/**
 * 分好的组画成可以折叠的几段，每一行用 renderRow 画（各处原来的行）。
 * @param {{key,title,note,people}[]} groups groupContacts 的结果
 * @param {(item:any)=>string} renderRow
 * @param {object} o
 * @param {string} o.scope 折叠状态记在哪个名字底下（联系人页、建群……各记各的）
 * @param {boolean} [o.selectAll] 标题行上放"全选"
 * @param {Set<string>|string[]} [o.forceOpen] 这几组不管记的是什么都展开（比如点开着的那个人在里面）
 * @param {boolean} [o.flatSingle] 只有一组、又是"其他"时不画标题行（默认 true）
 */
export function renderGrouped(groups, renderRow, { scope, selectAll = false, forceOpen = [], flatSingle = true } = {}) {
    const force = new Set(forceOpen || []);
    if (flatSingle && groups.length === 1 && groups[0].key === OTHER_KEY) return groups[0].people.map(renderRow).join('');
    return groups.map((g, i) => {
        const folded = !force.has(g.key) && isFolded(scope, g.key, defaultFolded(groups, i));
        return `<div class="cg-group${folded ? ' cg-closed' : ''}" data-cg-scope="${escapeHtml(scope || '')}" data-cg-key="${escapeHtml(g.key)}">
            ${renderGroupHead(g, { folded, selectAll })}
            <div class="cg-body">${g.people.map(renderRow).join('')}</div>
        </div>`;
    }).join('');
}

/** 一组里有某个东西就返回那一组的 key（用来定 forceOpen）。 */
export function groupKeyOf(groups, pred) {
    for (const g of groups || []) if (g.people.some(pred)) return g.key;
    return '';
}

/**
 * 代替单选下拉框的选人面板：一个按钮显示选中的是谁，点开是按家族折叠的名单，点一个人就选上、收起来。
 * 里面留着一个藏起来的 <select id=...>，原来读 select.value、selectedOptions、听 change 的代码照旧能用；
 * 程序里改了 select.value 以后发一个 change 事件，面板会跟着变。
 * @param {object} o
 * @param {string} o.id select 的 id
 * @param {string} o.scope 折叠状态记在哪个名字底下
 * @param {{value:string, label:string, sub?:string, contact?:object, data?:object, disabled?:boolean}[]} o.people 按家族分组的人
 * @param {{key:string, title:string, note?:string, items:any[]}[]} [o.extra] 排在最前面的别的组（比如群聊）
 * @param {{value:string, label:string, data?:object}[]} [o.before] 最上面不分组的几项（比如"随便刷"）
 * @param {string} [o.selected]
 * @param {string} [o.cls] select 上原来的 class（样式、选择器用）
 * @param {string} [o.hint] 面板最上面一行小字
 * @param {string} [o.netTitle] 网友那一组的标题
 * @param {string} [o.netNote]
 */
export function renderPick({ id, scope, people = [], extra = [], before = [], selected = '', cls = '', hint = '', netTitle, netNote } = {}) {
    const all = [...before, ...extra.flatMap(g => g.items), ...people];
    const sel = all.some(x => x.value === selected && !x.disabled) ? selected : (all.find(x => !x.disabled)?.value ?? '');
    const groups = groupContacts(people, { contactOf: (x) => x.contact || { name: x.value }, ...(netTitle ? { netTitle } : {}), ...(netNote !== undefined ? { netNote } : {}) });
    const dataAttrs = (d) => Object.entries(d || {}).map(([k, v]) => ` data-${escapeHtml(k)}="${escapeHtml(v)}"`).join('');
    const opt = (x) => `<option value="${escapeHtml(x.value)}"${dataAttrs(x.data)}${x.value === sel ? ' selected' : ''}${x.disabled ? ' disabled' : ''}>${escapeHtml(x.label)}</option>`;
    // select 里的顺序跟面板一样
    const ordered = [...before, ...extra.flatMap(g => g.items), ...groups.flatMap(g => g.people)];
    const row = (x) => (x.disabled
        ? `<div class="cg-opt cg-opt-off">${escapeHtml(x.label)}</div>`
        : `<button type="button" class="cg-opt${x.value === sel ? ' on' : ''}" data-value="${escapeHtml(x.value)}"><span class="cg-opt-l">${escapeHtml(x.label)}</span>${x.sub ? `<small>${escapeHtml(x.sub)}</small>` : ''}</button>`);
    const allGroups = [...extra.map(g => ({ key: `x:${g.key}`, title: g.title, note: g.note || '', people: g.items })), ...groups];
    const openKey = groupKeyOf(allGroups, x => x.value === sel);
    const cur = all.find(x => x.value === sel);
    return `<div class="cg-pick" data-for="${escapeHtml(id)}">
        <select id="${escapeHtml(id)}" class="phone-select cg-pick-sel${cls ? ' ' + escapeHtml(cls) : ''}" style="display:none" tabindex="-1" aria-hidden="true">${ordered.map(opt).join('')}</select>
        <button type="button" class="cg-pick-btn"><span class="cg-pick-cur">${escapeHtml(cur?.label || '选一个')}</span>${icon('chevDown', 16)}</button>
        <div class="cg-pick-panel">
            ${hint ? `<div class="cg-pick-hint">${hint}</div>` : ''}
            ${before.map(row).join('')}
            ${renderGrouped(allGroups, row, { scope, forceOpen: openKey ? [openKey] : [], flatSingle: true })}
        </div>
    </div>`;
}

/** 程序里改了藏着的 select 的值以后，让面板跟上（发 change 事件也行）。 */
export function syncPick(select) {
    const wrap = select?.closest?.('.cg-pick');
    if (!wrap) return;
    const v = select.value;
    wrap.querySelectorAll('.cg-opt').forEach(b => b.classList.toggle('on', b.dataset.value === v));
    const label = select.selectedOptions?.[0]?.textContent || '选一个';
    const cur = wrap.querySelector('.cg-pick-cur');
    if (cur) cur.textContent = label;
    const on = wrap.querySelector('.cg-opt.on');
    on?.closest('.cg-group')?.classList.remove('cg-closed');
}

/** 整组全选那个勾跟着组里的勾走：全勾上是勾，勾了一部分是半勾。 */
function syncAllBox(group) {
    const box = group?.querySelector(':scope > .cg-head .cg-all-box');
    if (!box) return;
    const boxes = [...group.querySelectorAll(':scope > .cg-body input[type="checkbox"]:not(:disabled)')];
    const n = boxes.filter(b => b.checked).length;
    box.checked = !!boxes.length && n === boxes.length;
    box.indeterminate = n > 0 && n < boxes.length;
}

function toggleGroup(group) {
    const closed = !group.classList.contains('cg-closed');
    group.classList.toggle('cg-closed', closed);
    group.querySelector(':scope > .cg-head')?.setAttribute('aria-expanded', closed ? 'false' : 'true');
    // 正在搜名字时自动展开的不算用户点的
    group.classList.remove('cg-search-open');
    setFolded(group.dataset.cgScope || '', group.dataset.cgKey || '', closed);
}

// 点击都在文档上统一接：折叠、整组全选、选人面板。装一次。
if (typeof document !== 'undefined' && !globalThis.__smartPhoneContactGroups) {
    globalThis.__smartPhoneContactGroups = true;
    document.addEventListener('click', (e) => {
        const t = e.target;
        if (!(t instanceof Element)) return;
        // 选人面板：点按钮开合，点一个人选上
        const pickBtn = t.closest('.cg-pick-btn');
        if (pickBtn) {
            const wrap = pickBtn.closest('.cg-pick');
            wrap?.classList.toggle('open');
            if (wrap?.classList.contains('open')) wrap.querySelector('.cg-opt.on')?.scrollIntoView?.({ block: 'nearest' });
            return;
        }
        const opt = t.closest('.cg-opt[data-value]');
        if (opt && opt.closest('.cg-pick')) {
            const wrap = opt.closest('.cg-pick');
            const sel = wrap.querySelector('select.cg-pick-sel');
            if (sel) {
                sel.value = opt.dataset.value;
                syncPick(sel);
                sel.dispatchEvent(new Event('change', { bubbles: true }));
            }
            wrap.classList.remove('open');
            return;
        }
        if (t.closest('.cg-all')) return;          // 全选那个勾自己管（下面的 change）
        const head = t.closest('.cg-head');
        if (head) {
            const group = head.closest('.cg-group');
            if (group) toggleGroup(group);
        }
    }, true);
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const head = e.target instanceof Element && e.target.classList.contains('cg-head') ? e.target : null;
        if (!head) return;
        e.preventDefault();
        const group = head.closest('.cg-group');
        if (group) toggleGroup(group);
    });
    document.addEventListener('change', (e) => {
        const t = e.target;
        if (!(t instanceof Element)) return;
        if (t.matches('select.cg-pick-sel')) { syncPick(t); return; }
        if (t.matches('.cg-all-box')) {
            const group = t.closest('.cg-group');
            const on = t.checked;
            group?.querySelectorAll(':scope > .cg-body input[type="checkbox"]:not(:disabled)').forEach(b => {
                if (b.checked === on) return;
                b.checked = on;
                b.dispatchEvent(new Event('change', { bubbles: true }));
            });
            t.indeterminate = false;
            return;
        }
        if (t.matches('input[type="checkbox"]')) syncAllBox(t.closest('.cg-body')?.closest('.cg-group'));
    }, true);
}
