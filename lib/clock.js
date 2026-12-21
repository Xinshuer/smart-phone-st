// 故事时间（0.26，代号 T）。签名定死（见 G:\插件\st-test\v27_公共说明.md 第四节），导出的名字和参数不许变。
// cs 是这个聊天的手机状态。不 import 酒馆的东西，node 能直接跑（G:\插件\st-test\v27_t_unit.mjs）。
// 存时间一律存 stamp = (day-1)*1440 + minutes，显示时再换成字。
//
// 存在 cs 里的：
//   cs.clock = { day, weekday, minutes, storyFloor?, home? }
//     day        第几天（从 1 起，界面上不显示，只用来算"今天 / 昨天 / 三天前"）
//     weekday    1–7（1=周一）
//     minutes    当天第几分钟（0–1439）
//     storyFloor 上一次因为正文回了一楼而往后走的楼层号（同一楼重新生成不重复走）
//     home       他在哪（PLACES 的键，设置里选；没选按卡里第一个认得出地方的人算，存在 homeGuess）
//   消息、帖子上：time 'HH:MM'（老字段照旧）+ stamp（新，数字）
//
// 定死的接口（第四节）：now / hhmm / stamp / fromStamp / tick / advanceTo / onAdvance / ago / promptLine / localTime / routineLine
// 另加的（T 定的，别人也可以调）：
//   useCurrent(fn) / current()   "眼下开着的这个聊天"的 cs（index.js 启动时登记；拿不到 cs 的老函数 nowHHMM 用它）
//   when(cs, st)                 聊天里分隔线上的时间：今天 '13:05'、昨天 '昨天 13:05'、更早 '三天前 13:05'
//   listTime(m, cs?)             聊天列表右边那个：今天 '13:05'、'昨天'、'三天前'；没 stamp 的老消息照旧显示 m.time
//   dayWord(cs, st)              '今天' | '昨天' | '前天' | '三天前'
//   postDay(p, cs?)              帖子上的日子：有 stamp 用 dayWord，没有用老的 p.date
//   msgKey(m)                    排序用的数字：有 stamp 用 stamp，没有用 time 的分钟数
//   agoBetween(st, nowSt)        两个 stamp 之间写成"刚才 / 12 分钟前 / 3 小时前 / 昨天 / 三天前"（索引 journal 用）
//   storyTick(cs, floorIdx, minutes) 正文回了一楼往后走（同一楼只走一次）
//   placeOf(contact) / homeOf(cs) / setHome(cs, key) / guessHome(cs, contacts) / PLACES
//   routineInfo(cs, contact)     { doing, how, pic, sleep, kind, local } 作息的原料（routineLine 拼好的那句也是从它来）
//   weekdayName(n)
//   durText(min) / whenFull(cs, st) / gapInfo(fromSt, toSt)   v28-U1："隔了一夜（15 小时 45 分钟）"、"昨天（周一）16:16"
//   cs.clock.storyStamp          正文最后一楼回来时的故事时间（clock-hook.js 的 storyTick 记；看正文最后那段是不是很久以前的事）

import * as Routine from './routine.js';
import { jobFromStatus } from './contact-tagline.js';

const WEEK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const CN = ['零', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十'];
const listeners = new Set();
const pad = (n) => String(n).padStart(2, '0');
const fmt = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const isStamp = (st) => typeof st === 'number' && Number.isFinite(st) && st >= 0 && st < 1e8;   // 毫秒时间戳（老数据）不算

export const START = { day: 1, weekday: 1, minutes: 780 };   // 新聊天：第 1 天、周一、13:00

function state(cs) {
    if (!cs || typeof cs !== 'object') return { ...START };
    const c = cs.clock;
    if (!c || typeof c !== 'object') { cs.clock = { ...START }; return cs.clock; }
    // 坏数据兜底（手改过、老版本）
    if (!Number.isInteger(c.day) || c.day < 1) c.day = 1;
    if (!Number.isInteger(c.weekday) || c.weekday < 1 || c.weekday > 7) c.weekday = 1;
    if (!Number.isInteger(c.minutes) || c.minutes < 0 || c.minutes > 1439) c.minutes = Math.min(1439, Math.max(0, Math.round(Number(c.minutes) || 780)));
    return c;
}

// ───── 眼下这个聊天 ─────
let currentGetter = null;
/** index.js 启动时登记"眼下开着的聊天的 cs 怎么拿"。 */
export function useCurrent(fn) { currentGetter = typeof fn === 'function' ? fn : null; }
/** 眼下开着的聊天的 cs；没登记（node 里跑）返回 null，各函数照样能用（按新聊天的 13:00 算）。 */
export function current() { try { return currentGetter ? currentGetter() || null : null; } catch { return null; } }

export const weekdayName = (n) => WEEK[((Number(n) || 1) - 1 + 7000) % 7];

export function now(cs) {
    const c = state(cs);
    const hh = Math.floor(c.minutes / 60), mm = c.minutes % 60;
    return { day: c.day, weekday: c.weekday, minutes: c.minutes, hh, mm, hhmm: fmt(c.minutes), text: `${WEEK[c.weekday - 1]} ${fmt(c.minutes)}`, stamp: (c.day - 1) * 1440 + c.minutes };
}
export const hhmm = (cs) => now(cs).hhmm;
export const stamp = (cs) => now(cs).stamp;
export function fromStamp(st) {
    const n = Math.max(0, Math.floor(Number(st) || 0));
    const minutes = n % 1440;
    return { day: Math.floor(n / 1440) + 1, minutes, hhmm: fmt(minutes) };
}
/** 某个 stamp 那天是星期几（要 cs：第 1 天是星期几由用户定）。 */
export function weekdayOf(cs, st) {
    const n = now(cs), d = fromStamp(st).day;
    return ((((n.weekday - 1) + (d - n.day)) % 7) + 7) % 7 + 1;
}

/** 往后走几分钟（自动走、调时间都走这里）。返回走了几分钟。 */
export function tick(cs, minutes = 1) {
    const c = state(cs);
    const add = Math.max(0, Math.round(Number(minutes) || 0));
    if (!add) return 0;
    const from = stamp(cs);
    let m = c.minutes + add;
    const days = Math.floor(m / 1440);
    m -= days * 1440;
    c.day += days;
    c.weekday = ((c.weekday - 1 + days) % 7) + 1;
    c.minutes = m;
    const to = stamp(cs);
    if (cs && to !== from) for (const fn of [...listeners]) { try { fn(cs, from, to); } catch (e) { console.warn('[smart-phone] clock listener', e); } }
    return to - from;
}

/** 调到某个星期几几点。只能往后：目标比现在早（或就是现在）算到下一个这样的星期几。返回走过的分钟数。 */
export function advanceTo(cs, { weekday, hh = 0, mm = 0 } = {}) {
    return tick(cs, minutesUntil(cs, { weekday, hh, mm }));
}
/** advanceTo 会走多少分钟（调时间的面板先拿它说"会跳到下周"）。 */
export function minutesUntil(cs, { weekday, hh = 0, mm = 0 } = {}) {
    const c = state(cs);
    const wd = Math.min(7, Math.max(1, Number(weekday) || c.weekday));
    const target = Math.min(1439, Math.max(0, (Number(hh) || 0) * 60 + (Number(mm) || 0)));
    let days = (wd - c.weekday + 7) % 7;
    if (days === 0 && target <= c.minutes) days = 7;
    return days * 1440 + target - c.minutes;
}

/** 时间往后走（含自动走）时调 fn(cs, fromStamp, toStamp)。返回取消函数。 */
export function onAdvance(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** 正文回了一楼：往后走 minutes 分钟。同一楼（重新生成、换一条）只走一次。返回走了几分钟。 */
export function storyTick(cs, floorIdx, minutes = 10) {
    const c = state(cs);
    if (!(minutes > 0) || !cs) return 0;
    if (Number.isInteger(floorIdx) && c.storyFloor === floorIdx) return 0;
    if (Number.isInteger(floorIdx)) c.storyFloor = floorIdx;
    return tick(cs, minutes);
}

// ───── 显示 ─────
function cnDays(n) { return n <= 10 ? `${CN[n]}天前` : `${n} 天前`; }

/** '今天' | '昨天' | '前天' | '三天前'（st 不是故事时间返回 ''）。 */
export function dayWord(cs, st) {
    if (!isStamp(st)) return '';
    const d = now(cs).day - fromStamp(st).day;
    if (d <= 0) return '今天';
    if (d === 1) return '昨天';
    if (d === 2) return '前天';
    return cnDays(d);
}

export function ago(cs, st) {
    if (!isStamp(st)) return '';
    const d = stamp(cs) - st;
    if (d < 1) return '刚刚';
    if (d < 60) return `${d} 分钟前`;
    const a = fromStamp(st), n = now(cs);
    if (a.day >= n.day) return `今天 ${a.hhmm}`;
    return dayWord(cs, st);
}

/** 聊天里分隔线上的时间。 */
export function when(cs, st) {
    if (!isStamp(st)) return '';
    const w = dayWord(cs, st), t = fromStamp(st).hhmm;
    return w === '今天' ? t : `${w} ${t}`;
}

/** 一条消息在聊天列表右边显示的时间。 */
export function listTime(m, cs = current()) {
    if (!m) return '';
    if (!isStamp(m.stamp)) return String(m.time || '');
    const w = dayWord(cs, m.stamp);
    return w === '今天' ? (m.time || fromStamp(m.stamp).hhmm) : w;
}

/** 一条消息在聊天里分隔线上显示的时间（没 stamp 的老消息照旧 m.time）。 */
export function msgWhen(m, cs = current()) {
    if (!m) return '';
    if (!isStamp(m.stamp)) return String(m.time || '');
    const w = dayWord(cs, m.stamp);
    return w === '今天' ? (m.time || fromStamp(m.stamp).hhmm) : `${w} ${m.time || fromStamp(m.stamp).hhmm}`;
}

/** 帖子上的日子（'今天' / '昨天' / '三天前'；老帖子没有 stamp 的照旧显示它的 date）。 */
export function postDay(p, cs = current()) {
    if (!p) return '';
    if (isStamp(p.stamp)) return dayWord(cs, p.stamp);
    return String(p.date || '');
}

/** 排序用：有 stamp 用 stamp，没有用 time 的分钟数（老消息算在第 1 天）。 */
export function msgKey(m) {
    if (!m) return -1;
    if (isStamp(m.stamp)) return m.stamp;
    const t = String(m.time || '').match(/(\d{1,2})[:：](\d{2})/);
    return t ? Number(t[1]) * 60 + Number(t[2]) : -1;
}

/** 两个 stamp 之间（索引里"这件事是多久以前"）。 */
export function agoBetween(st, nowSt) {
    if (!isStamp(st) || !isStamp(nowSt)) return '';
    const d = Math.max(0, nowSt - st);
    if (d < 3) return '刚才';
    if (d < 60) return `${d} 分钟前`;
    const a = fromStamp(st).day, b = fromStamp(nowSt).day;
    if (a === b) return `${Math.floor(d / 60)} 小时前`;
    if (b - a === 1) return '昨天';
    if (b - a === 2) return '前天';
    return cnDays(b - a);
}

export const promptLine = (cs) => `现在是${now(cs).text}。`;

// ───── 隔了多久（v28-U1：调了时间回到同一个对话，提示词里要写明离上一条过了多久） ─────
/** 分钟数写成 '3 小时 10 分钟' / '40 分钟' / '1 天 2 小时'。 */
export function durText(min) {
    const n = Math.max(0, Math.round(Number(min) || 0));
    const d = Math.floor(n / 1440), h = Math.floor((n % 1440) / 60), m = n % 60;
    return [d ? `${d} 天` : '', h ? `${h} 小时` : '', m && !d ? `${m} 分钟` : ''].filter(Boolean).join(' ') || '不到 1 分钟';
}
/** 某个 stamp 写全：'今天 13:05' / '昨天（周一）16:16' / '三天前（周五）09:20'。 */
export function whenFull(cs, st) {
    if (!isStamp(st)) return '';
    const w = dayWord(cs, st), t = fromStamp(st).hhmm;
    return w === '今天' ? `今天 ${t}` : `${w}（${weekdayName(weekdayOf(cs, st))}）${t}`;
}
/**
 * 两个 stamp 之间隔了多久，分几档：
 *   level 0 不到 30 分钟（算接着聊）；1 半小时到两小时；2 两小时以上、同一天；3 过了夜（跨了天、隔了六小时以上）或者隔了好几天。
 *   text：'过了 40 分钟' | '过了 3 小时 10 分钟' | '隔了一夜（15 小时 45 分钟）' | '隔了 3 天'
 */
export function gapInfo(fromSt, toSt) {
    if (!isStamp(fromSt) || !isStamp(toSt)) return { min: 0, days: 0, level: 0, text: '' };
    const min = Math.max(0, toSt - fromSt);
    const days = fromStamp(toSt).day - fromStamp(fromSt).day;
    let level = min < 30 ? 0 : min < 120 ? 1 : 2;
    if (days >= 2 || (days >= 1 && min >= 360)) level = 3;
    const text = level === 3
        ? (days >= 2 ? `隔了 ${days} 天` : `隔了一夜（${durText(min)}）`)
        : `过了 ${durText(min)}`;
    return { min, days, level, text };
}

// ───── 地方和时差（不算夏令时） ─────
// 键 → 名字、比格林尼治快几小时、认它的字（城市在前，国家在后）
export const PLACES = {
    china: { name: '中国', offset: 8, re: /中国|北京|上海|广州|深圳|杭州|南京|成都|重庆|武汉|西安|天津|苏州|长沙|青岛|厦门|大连|宁波|无锡|郑州|沈阳|哈尔滨|昆明|福州|合肥|济南|南昌|贵阳|三亚|海口|象山|华人|汉族/ },
    hongkong: { name: '香港', offset: 8, re: /香港|澳门|台湾|台北|高雄|新加坡|吉隆坡|马来西亚|菲律宾|马尼拉/ },
    japan: { name: '日本', offset: 9, re: /日本|东京|大阪|京都|横滨|名古屋|札幌|福冈|神户|奈良|冲绳|仙台|广岛|和人/ },
    korea: { name: '韩国', offset: 9, re: /韩国|首尔|釜山|仁川|朝鲜/ },
    thailand: { name: '泰国', offset: 7, re: /泰国|曼谷|越南|河内|胡志明|印尼|雅加达|巴厘/ },
    india: { name: '印度', offset: 5.5, re: /印度|孟买|新德里|班加罗尔/ },
    dubai: { name: '迪拜', offset: 4, re: /迪拜|阿联酋|阿布扎比/ },
    moscow: { name: '莫斯科', offset: 3, re: /莫斯科|俄罗斯|圣彼得堡|俄国|土耳其|伊斯坦布尔|沙特|利雅得|卡塔尔|多哈/ },
    cairo: { name: '开罗', offset: 2, re: /开罗|埃及|以色列|特拉维夫|乌克兰|基辅|希腊|雅典|芬兰|赫尔辛基/ },
    paris: { name: '巴黎', offset: 1, re: /巴黎|法国|柏林|德国|罗马|意大利|米兰|马德里|西班牙|巴塞罗那|阿姆斯特丹|荷兰|维也纳|奥地利|布鲁塞尔|比利时|瑞士|苏黎世|瑞典|斯德哥尔摩|挪威|丹麦|波兰|华沙|捷克|布拉格/ },
    london: { name: '伦敦', offset: 0, re: /伦敦|英国|爱丁堡|曼彻斯特|都柏林|爱尔兰(?!裔)|葡萄牙|里斯本/ },
    brazil: { name: '圣保罗', offset: -3, re: /巴西|圣保罗|里约|阿根廷|布宜诺斯艾利斯/ },
    newyork: { name: '纽约', offset: -5, re: /纽约|迈阿密|波士顿|华盛顿|费城|亚特兰大|多伦多|蒙特利尔|曼哈顿|布鲁克林|新泽西|佛罗里达|比斯坎/ },
    chicago: { name: '芝加哥', offset: -6, re: /芝加哥|休斯顿|达拉斯|德州|得克萨斯|墨西哥城|新奥尔良/ },
    denver: { name: '丹佛', offset: -7, re: /丹佛|凤凰城|盐湖城/ },
    la: { name: '洛杉矶', offset: -8, re: /洛杉矶|好莱坞|旧金山|西雅图|拉斯维加斯|圣地亚哥|硅谷|比佛利|温哥华|加州|加利福尼亚/ },
    sydney: { name: '悉尼', offset: 10, re: /悉尼|墨尔本|澳大利亚|澳洲|布里斯班/ },
    auckland: { name: '奥克兰', offset: 12, re: /新西兰|奥克兰/ },
};
// 只写国家的时候（"美国人" "加拿大人"）用哪个
const COUNTRY_DEFAULT = [
    [/美国/, 'newyork'], [/加拿大/, 'newyork'], [/墨西哥/, 'chicago'],
];

function firstPlace(text) {
    const s = String(text || '');
    if (!s) return null;
    let best = null;
    for (const [key, p] of Object.entries(PLACES)) {
        const m = s.match(p.re);
        if (m && (best === null || m.index < best.i)) best = { key, i: m.index };
    }
    for (const [re, key] of COUNTRY_DEFAULT) {
        const m = s.match(re);
        if (m && (best === null || m.index < best.i)) best = { key, i: m.index };
    }
    return best ? best.key : null;
}

function field(text, keys) {
    const m = String(text || '').match(new RegExp(`^\\s*(?:${keys})\\s*[:：]\\s*(.+)$`, 'mi'));
    return m ? m[1].trim() : '';
}

/** 联系人的档案正文（调用的地方最好塞一个 profileText 进来；没有就用存着的 rawContent）。 */
function profileOf(c) { return String(c?.profileText || c?.rawContent || ''); }

/** 她在哪：先看身份栏里的城市（"大阪府警本部长" "芝加哥警察局局长"），再看族裔、国籍栏。认不出来返回 null（就当跟他同一个地方）。 */
export function placeOf(contact) {
    if (!contact) return null;
    if (contact.place && PLACES[contact.place]) return contact.place;
    const d = contact.netData || {};
    const prof = profileOf(contact);
    const status = field(prof, 'status|身份|职业|工作|职位');
    const where = field(prof, '住处|住在|所在地|城市|地点|location|city');
    const race = field(prof, 'race|族裔|种族|国籍|民族|血统');
    const tries = [where, d.city, d.location, status, d.job, race, d.race, contact.tagline, contact.title, contact.note];
    for (const t of tries) { const k = firstPlace(t); if (k) return k; }
    return null;
}

/** 他在哪（PLACES 的键；不知道返回 null）。 */
export function homeOf(cs) {
    const c = state(cs);
    return (c.home && PLACES[c.home]) ? c.home : ((c.homeGuess && PLACES[c.homeGuess]) ? c.homeGuess : null);
}
/** 设置里选他在哪（'' = 自动）。 */
export function setHome(cs, key) {
    const c = state(cs);
    if (key && PLACES[key]) c.home = key; else delete c.home;
}
/** 没选的时候：按卡里第一个认得出地方的人算（一张卡排在最前面的一般是他家里的人）。 */
export function guessHome(cs, contacts = []) {
    const c = state(cs);
    if (c.home || c.homeGuess) return homeOf(cs);
    for (const p of contacts || []) {
        if (p?.net) continue;
        const k = placeOf(p);
        if (k) { c.homeGuess = k; break; }
    }
    return homeOf(cs);
}

export function localTime(cs, contact) {
    const n = now(cs);
    const her = placeOf(contact);
    const home = homeOf(cs);
    const offsetHours = (her && home) ? PLACES[her].offset - PLACES[home].offset : 0;
    if (!offsetHours) return { hhmm: n.hhmm, text: n.text, offsetHours: 0, weekday: n.weekday, minutes: n.minutes, place: her ? PLACES[her].name : '' };
    let m = n.minutes + Math.round(offsetHours * 60);
    let dd = 0;
    while (m < 0) { m += 1440; dd -= 1; }
    while (m >= 1440) { m -= 1440; dd += 1; }
    const weekday = ((n.weekday - 1 + dd) % 7 + 7) % 7 + 1;
    return { hhmm: fmt(m), text: `${WEEK[weekday - 1]} ${fmt(m)}`, offsetHours, weekday, minutes: m, place: PLACES[her].name };
}

// ───── 作息 ─────
const kindCache = new Map();
function kindOfContact(c) {
    const d = c.netData || {};
    const prof = profileOf(c);
    const key = `${c.name}|${prof.length}|${c.tagline || ''}|${d.job || ''}`;
    if (kindCache.has(key)) return kindCache.get(key);
    const status = field(prof, 'status|身份|职业|工作|职位');
    const job = [jobFromStatus(status), status, c.tagline, d.jobTitle, d.job, c.title, c.note].filter(Boolean).join('；');
    const k = Routine.kindOf(job);
    if (kindCache.size > 500) kindCache.clear();
    kindCache.set(key, k);
    return k;
}

/** 作息的原料：她那边几点、在干什么、回消息什么样、照片的地点和光线。 */
export function routineInfo(cs, contact) {
    if (!contact?.name) return null;
    const local = localTime(cs, contact);
    const r = Routine.at({ kind: contact.routineKind || kindOfContact(contact), weekday: local.weekday, minutes: local.minutes, name: contact.name });
    return { ...r, local };
}

/** 一两句："她这会儿在上课：课上偷偷回……"；外国的人先说她那边几点。 */
export function routineLine(cs, contact) {
    const r = routineInfo(cs, contact);
    if (!r) return '';
    const name = contact.name;
    const lt = r.local;
    const off = lt.offsetHours;
    const where = off
        ? `${name}在${lt.place}，那边的钟比这里${off > 0 ? '快' : '慢'} ${Math.abs(off)} 小时，她那边现在是${lt.text}。`
        : '';
    return `${where}${name}这会儿${r.doing}：${r.how}。`;
}
