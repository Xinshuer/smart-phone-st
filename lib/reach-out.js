// 有人主动找他 + 群里自己说话（0.26，代号 C）。签名定死的是 request（见 G:\插件\st-test\v27_公共说明.md 第十节）。
//
// ── 给别的功能用（传话 D、帖子后果 E）────────────────────────────────────────────────
//
// 1. 要某个人去找他：ReachOut.request(cs, { who, why, dueTurns?, dueStamp?, pic?, from? }) → 事件 id
//      who 联系人名；why 由头（一两句：她为什么找他、知道了什么、想说什么——要具体到写得出话来）；
//      pic 随消息带的一张图的地址（聊天截图之类，已经是图片地址，不会再画）；from 是哪个功能排的（'gossip'、'aftermath'）。
//    到期时这里照 why 写两三条她的消息进她的私聊（她正在正文里跟他在一块儿就往后推几回合；她在睡觉就推到她醒了），
//    记进事件记录（Journal），放一条通知，私聊在列表上标未读。调用的地方不用再做别的。
//
// 2. 自己写好了消息、要放进某个对话（比如"加了好友的楼主来说一声"）：
//      await ReachOut.deliver(cs, { chatId, thread | groupId, msgs: [{ from, text, pic? }], at, kind, why?, journal?, notify? })
//    thread 是私聊的联系人名，groupId 是群 id；msgs 按先后排，text 里可以带现成的 <pic prompt="…"/>（点开才画），pic 是现成的图片地址；
//    at 是故事时间（Scheduler 处理函数收到的 at）；kind 随便起个名（'gossip'、'aftermath'），查问题用；
//    why 一句话（这几条为什么发来），以后他回她的时候提示词里会带上；
//    journal = { text, who } 改事件记录里那一条的字和"谁知道"（不给就照消息自己写一条，私聊谁发的谁知道，群里群成员都知道）；
//    notify = { title, text } 改通知的字，false 不发通知。返回存进去的消息数组。
//    不要自己往 cs.threads / cs.groupThreads 里塞消息：那样以后的手机回合、正文都看不到（见下面第 3 条）。
//
// 3. 为什么要这样：手机回合的提示词是从酒馆的楼层组出来的（lib/phone-prompt.js），正文回合也是；
//    后台写出来的消息只在手机状态里、不在楼层里，原来两边都看不到。现在定的办法是两条：
//    ① 他开着那个对话、在手机上回她：组提示词时 promptItems(cs, { thread, userName }) 把这个对话里后台写进来的消息
//       按写进来时酒馆有几层楼（msg.floorAt）插回楼层之间，写成她当时发的原样（<PHONE><SMS …>），前面一行说明"这是她主动发来的，
//       那时他没找她"（index.js 的 onPromptReady 把它交给 PhonePrompt.buildPhoneTurnPrompt 的 extras）。
//    ② 别的对话、正文回合：deliver 记一条事件记录（Journal.log，不带 floor），正文回合的"手机上不在楼层里的事"那一段、
//       知道这件事的人在别的对话里说话时的"手机上别处的事"那一段，都会把它带上。
//    所以：后台写进对话的消息一律走 deliver；后台的别的事（帖子多了回复、帖子被删）不进对话的，自己 Journal.log 一条
//    （不要带 floor:true），正文和知道的人就能知道。
//
// ── 这个文件自己做的 ──
//   · 每回合（Scheduler.onTurn）掷三次骰子：有没有人找他（Scheduler.roll）→ 谁（联系人里按权重抽）→ 几回合后（1–5），
//     排一件 kind:'reach'。同一时间自己排的不超过 2 件；同一个人不连着来。
//   · 由头代码抽：接上回的话 / 说她自己眼下的事 / 发一张照片 / 有事求他 / 想他了（男网友：缠着讨照片；暗格楼主：来显摆）。
//   · 他一下把时间往后调几个小时（Scheduler.onClock）：按小时掷骰子，补出一两个人找过他，消息的时间落在那段时间里她醒着的时候。
//   · 群里自己说话：有他在的群，偶尔（比找他的概率低）两三个人自己聊三五条，kind:'group-chat'。
//
// cs 里存的字段：
//   cs.reach = { last: 上一个来找他的人, log: [{ who, at, kind, reason, via, n }] 最近 30 件 }
//   cs.threadUnread = { 联系人名或群 id: 没看的条数 }（lib/apps/messages.js 列表上画红点；他看到那个对话时由 lib/seen.js 清掉，同时通知标成已读）
//   后台写进对话的消息：{ from, type:'text', content, time, stamp, me:false, pic, subject:'', bg: kind, bgId, floorAt, bgWhy? }
//     bg 是哪个功能写的；bgId 同一批消息一样；floorAt 写进来时酒馆有几层楼；bgWhy 只在这一批的第一条上
//
// 测试：setRandom(fn) 换掉这里抽人、抽回合、抽由头用的随机数（有没有人找由 Scheduler.setRandom 管）；
//   rollNow(chatId, cs) 掷一次回合骰子；PROB 里是各概率（中频）。

import * as Scheduler from './scheduler.js';
import * as Clock from './clock.js';
import * as Notify from './notify.js';
import * as Routine from './routine.js';
import * as Backstage from './backstage.js';
import * as ReachNpc from './reach-npc.js';     // v28-U4 消息里提到了联系人以外的人：照 NPC_PROFILE 那条路给她写人设
import { extractSMS } from './protocol.js';
import { scrub } from './robot-scrub.js';
import { cut } from './text-safe.js';
import { conductHead } from './card-conduct.js';   // v28-U7
import * as Errand from './journal-errand.js';  // v28-U3 他叫 A 去叫 B 做的事：B 自己来交差（from:'errand'）
import { isWith as isWithHim } from './meet.js';   // v28-U8 跟他当面在一块儿的人不给他发短信

export const PROB = {
    reach: 0.07,      // 每回合有人来找他（正文一来一回、手机一来一回各算两回合）
    group: 0.025,     // 每回合群里自己聊几句
    hour: 0.13,       // 他把时间往后调：每过一小时有人找过他
    groupHour: 0.04,  // 他把时间往后调：每过一小时群里聊过
};
const MAX_PENDING = 2;          // 自己掷出来、还在排队的"找他"最多几件
const MAX_BACKFILL = 2;         // 一次调时间最多补几个人
const ACTIVE_MIN = 20;          // 他跟她最后一条消息隔不到这么多分钟（故事时间）：两人正在手机上聊着，不算"她主动找他"（v27-Q2）
const LOG_KEEP = 30;

let rand = Math.random;
/** 测试用：换掉抽人、抽回合、抽由头的随机数；传 null 换回来。 */
export function setRandom(fn) { rand = typeof fn === 'function' ? fn : Math.random; }
const rint = (a, b) => a + Math.floor(rand() * (b - a + 1));
const warn = (...a) => { try { console.warn('[smart-phone] 主动找他', ...a); } catch { /* 不要紧 */ } };
const isGroupId = (id) => typeof id === 'string' && id.startsWith('grp_');
const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => { const t = flat(s); return t.length > n ? `${cut(t, n)}…` : t; };
const endStop = (s) => (/[。！？!?…~～）)」]$/.test(s) ? s : `${s}。`);

// ───────────────────────── 酒馆的东西（浏览器里按需加载；node 里测纯函数不用它） ─────────────────────────
let deps = null;
/** 测试用：换掉酒馆那一头（node 里跑处理函数时用）。 */
export function _setDeps(d) { deps = d; }
async function D() {
    if (deps) return deps;
    const [State, WB, Journal, JournalWho, ext, DarkOp, Social] = await Promise.all([
        import('./state.js'), import('./worldbook.js'), import('./journal.js'), import('./journal-who.js'),
        import('../../../../extensions.js'), import('./dark-op.js'), import('./social.js'),
    ]);
    deps = { State, WB, Journal, JournalWho, getContext: ext.getContext, DarkOp, Social };
    return deps;
}

// ───────────────────────── 纯函数（node 能测） ─────────────────────────

/** 照权重抽一个：list = [{ item, w }]。全是 0 返回 null。 */
export function pickWeighted(list, rnd = rand) {
    const tot = list.reduce((n, x) => n + Math.max(0, x.w || 0), 0);
    if (!(tot > 0)) return null;
    let r = rnd() * tot;
    for (const x of list) { r -= Math.max(0, x.w || 0); if (r < 0) return x.item; }
    return list[list.length - 1].item;
}

/** 她在 at 这一刻（故事时间）在干什么：Routine.at 的结果；拿不到返回 null。 */
export function routineAt(cs, contact, at) {
    const info = Clock.routineInfo(cs, contact);
    if (!info) return null;
    const delta = Math.round((Number(at) || 0) - Clock.stamp(cs));
    let m = info.local.minutes + delta;
    const dd = Math.floor(m / 1440);
    m -= dd * 1440;
    const wd = (((info.local.weekday - 1 + dd) % 7) + 7) % 7 + 1;
    return Routine.at({ kind: info.kind, weekday: wd, minutes: m, name: contact.name });
}

/** 她在 at 睡着的话，什么时候醒（故事时间）；醒着返回 at；一天之内都醒不了返回 null。 */
export function wakeStamp(cs, contact, at) {
    const r0 = routineAt(cs, contact, at);
    if (!r0 || !r0.sleep) return at;
    for (let k = 1; k <= 96; k++) {
        const t = at + k * 15;
        const r = routineAt(cs, contact, t);
        if (r && !r.sleep) return t;
    }
    return null;
}

/** 她名字的几种写法（正文里常只写名不写姓）。 */
export function nameKeys(name) {
    const n = String(name || '').trim();
    if (!n) return [];
    const keys = [n];
    if (/^[\u4e00-\u9fff]{3}$/.test(n)) keys.push(n.slice(1));
    else if (/^[\u4e00-\u9fff]{4}$/.test(n)) keys.push(n.slice(2));
    return keys;
}

const isStub = (mes) => { const t = String(mes || '').trim(); return t.length <= 200 && /^(?:[^\n:：]{1,30}[:：]\s*)?📱/.test(t); };
/** 最近一楼正文（不是手机楼层）。最近 6 层里没有正文返回 ''。 */
export function lastStoryText(floors = []) {
    const n = floors.length;
    for (let i = n - 1; i >= 0 && i >= n - 6; i--) {
        const f = floors[i];
        if (!f || f.is_system || f.is_user) continue;
        if (f.extra?.smartPhoneOriginal || isStub(f.mes)) continue;
        const t = String(f.mes || '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').trim();
        if (t) return t;
    }
    return '';
}
/** 正文里她正跟他在一块儿：最近一楼正文里出现了她的名字。 */
export function inScene(floors, name) {
    const t = lastStoryText(floors);
    return !!t && nameKeys(name).some(k => t.includes(k));
}

/**
 * 组手机回合的提示词时，这个对话里后台写进来的消息，按楼层位置插回去（见文件开头第 3 条）。
 * 返回 [{ floorAt, type: 'system'|'assistant', text }]，按 floorAt 排好；PhonePrompt.splitFloors 的 extras 收它。
 * @param {object} cs
 * @param {{thread?:string, userName?:string, groupName?:string}} o thread 是开着的对话（联系人名或群 id）
 */
export function promptItems(cs, { thread = '', userName = '', groupName = '' } = {}) {
    if (!cs || !thread || thread === '__global__') return [];
    const group = isGroupId(thread);
    const msgs = group ? cs.groupThreads?.[thread] : cs.threads?.[thread];
    if (!Array.isArray(msgs) || !msgs.length) return [];
    const u = userName || '他';
    const batches = [];
    for (const m of msgs) {
        if (!m || !m.bg || m.me) continue;
        const last = batches[batches.length - 1];
        if (last && last.id === (m.bgId || '')) last.msgs.push(m);
        else batches.push({ id: m.bgId || '', floorAt: Number.isFinite(m.floorAt) ? m.floorAt : 1e9, msgs: [m], why: m.bgWhy || '' });
    }
    const out = [];
    const gname = groupName || '';
    for (const b of batches) {
        const first = b.msgs[0];
        const when = Clock.when(cs, first.stamp) || first.time || '';
        const names = [...new Set(b.msgs.map(m => m.from).filter(Boolean))];
        const note = group
            ? `〔下面几条是群里的人自己聊的（${when}），那时 ${u} 没在群里说话。${b.why ? `缘故：${clip(b.why, 120)}` : ''}${ReachNpc.promptNote(cs, b.msgs, { userName: u })}〕`   // v28-U4 群里说起的人是谁
            : `〔下面几条是 ${names[0] || thread} 主动发给 ${u} 的（${when}）：那时 ${u} 没在跟 ${names[0] || thread} 聊，是 ${names[0] || thread} 先开的口。${b.why ? `缘故：${endStop(clip(b.why, 120))}` : ''}${u} 这一回发的话就是看到这几条以后回的${(() => { const t = ReachNpc.promptNote(cs, b.msgs, { userName: u }); return t ? `。${t}` : ''; })()}〕`;   // v28-U4 她提到的人是谁
        const body = b.msgs.map((m) => {
            const text = String(m.content || '').trim();
            const pic = m.pic ? (/^<pic/i.test(String(m.pic)) ? '<pic/>' : '〔一张图〕') : '';
            const inner = `${text}${pic ? `${text ? ' ' : ''}${pic}` : ''}` || '〔一张图〕';
            return group
                ? `<GMSG FROM="${m.from}" GROUP="${gname}" TIME="${m.time || ''}">${inner}</GMSG>`
                : `<SMS FROM="${m.from}" TIME="${m.time || ''}">${inner}</SMS>`;
        }).join('\n');
        out.push({ floorAt: b.floorAt, type: 'system', text: note });
        out.push({ floorAt: b.floorAt, type: 'assistant', text: `<PHONE>\n${body}\n</PHONE>` });
    }
    // 稳定排序：同一 floorAt 的保持先后
    return out.map((x, i) => ({ ...x, i })).sort((a, b) => a.floorAt - b.floorAt || a.i - b.i).map(({ i, ...x }) => x);
}

// ───────────────────────── 由头 ─────────────────────────

const FAVORS = [
    '想让他帮她拿个主意：两样东西挑哪样，或者一个约去不去',
    '叫他过来一趟，或者陪她去个地方',
    '手上的东西坏了、出了点小麻烦，问他怎么办',
    '托他顺路给她带样东西',
    '让他帮她看看一件事：一条消息怎么回、一个人靠不靠谱',
    '跟他借一样东西',
    '有件事想当面跟他说，约他个时间',
];
const MISS = [
    '刚才梦见他了',
    '看到一样东西想起了他',
    '一个人待着没意思',
    '躺在床上想他',
    '刚洗完澡',
    '想起上回跟他在一块儿的事',
];

/** 抽一种由头。kind: 'continue' | 'routine' | 'photo' | 'favor' | 'miss' | 'beg'（男网友）| 'brag'（暗格楼主） */
export function pickReasonKind({ male = false, op = false, hasThread = false, asleepSoon = false } = {}, rnd = rand) {
    if (op) return pickWeighted([{ item: 'brag', w: 3 }, { item: 'continue', w: hasThread ? 1 : 0 }], rnd);
    if (male) return pickWeighted([{ item: 'beg', w: 3 }, { item: 'continue', w: hasThread ? 1 : 0 }], rnd);
    return pickWeighted([
        { item: 'continue', w: hasThread ? 2 : 0 },
        { item: 'routine', w: 2.2 },
        { item: 'photo', w: asleepSoon ? 0.8 : 1.4 },
        { item: 'favor', w: 1.2 },
        { item: 'miss', w: 1.6 },
    ], rnd);
}

/** 照抽到的由头写成一段给模型的话（具体到写得出话来）。 */
export function reasonText(kind, { name = '她', userName = '他', doing = '', picTags = '', lastLines = [], seed = 0, women = [] } = {}) {
    const u = userName || '他';
    const pickOf = (arr) => arr[Math.abs(Math.floor(seed)) % arr.length];
    switch (kind) {
        case 'continue':
            return `接着上回跟 ${u} 聊的往下说。上回最后几句是：${lastLines.length ? lastLines.map(l => `「${clip(l, 60)}」`).join('') : '（见材料里的聊天）'}。${name} 想起那件事还有话没说完，或者那件事有了下文，自己发过来，说出下文是什么。`;
        case 'routine':
            return `说 ${name} 自己眼下的事：${name} 这会儿${doing || '在忙自己的事'}。从这件事里挑一件具体的小事发给 ${u}——碰到了谁、手上在弄什么、刚出了点什么事、累了烦了乐了——像随手跟熟人分享。`;
        case 'photo':
            return `${name} 拍了一张自己这会儿的照片发给 ${u}：${name} 这会儿${doing || '在忙自己的事'}。先说一句为什么拍、想让 ${u} 看什么（具体的），照片放在其中一条消息里：在那条消息的字后面加 <pic prompt="英文 booru tag 十个左右：镜头、她的姿势、表情、身上穿的、所在的地方"/>，不写她的发色、眼睛、身材${picTags ? `；地方和光线照这几个 tag 来：${picTags}` : ''}。`;
        case 'favor':
            return `${name} 有事求 ${u}：${pickOf(FAVORS)}。具体是什么事照 ${name} 的身份和这会儿在干什么来定（${name} 这会儿${doing || '在忙自己的事'}），说清楚是哪件事、要 ${u} 做什么。`;
        case 'miss':
            return `${name} 想 ${u} 了：${pickOf(MISS)}。拿这件事做由头来撩 ${u}、跟 ${u} 撒娇，照 ${name} 跟 ${u} 的关系和 ${name} 的性子说，说得出是哪一件具体的事（${name} 这会儿${doing || '在忙自己的事'}）。`;
        case 'beg':
            return `${name} 又来缠 ${u}：巴结 ${u} 两句，然后落到 ${u} 身边的女人身上——问她们最近怎么样、${u} 有没有新的照片，求 ${u} 发一张。${name} 不认识 ${u} 身边的女人：${u} 在这个对话里介绍过、发过照片的才叫得出，别的只叫"嫂子"。`;
        case 'brag':
            return `${name} 来跟 ${u} 显摆：说起他发过的女人里的一个（${women.length ? women.join('、') : '见他的档案'}），说他最近跟她又有了点什么事、手里又有了新照片，问 ${u} 看没看他新发的帖、想不想看。口气照他的档案，讲的事跟档案里他发过的对得上。`;
        default:
            return '';
    }
}

const STYLE_REACH = (name, u, n) => `## 怎么写（照做）
- 是 ${name} 先开的口：${u} 这会儿没在跟 ${name} 聊，${name} 自己拿起手机给 ${u} 发。第一条就说事，或者先叫 ${u} 一声、问一句在不在，紧跟着下一条就说事；不要只发一句"在吗"就停。
- 写 ${n} 条，一条一个意思。多数 3 到 20 个字，口语，可以省主语、可以只说半句，句尾常常不加句号；要讲清一件事的那一条可以长一点，也不超过五十个字。
- 用 ${name} 自己的腔调：怎么自称、怎么叫 ${u}，照档案里写的来，一个字不改。表情符号看人用，端着的、年长的少用。
- ${name} 这会儿在哪、在干什么，照由头和"现在"那一段，顺口带出来就行，不交代得像报告。
- ${name} 只知道自己在场时的事、自己聊过的、材料里写着她知道的；她没看到的事不提。
- 不写动作、神态、心理、旁白，不替 ${u} 说话；不用书面语和小说腔，不排比、不打比方。最多一条是问句。`;

const STYLE_GROUP_CHAT = (u, names, n) => `## 怎么写（照做）
- 这是群里的人自己在聊，${u} 没说话。只有 ${names.join('、')} 说话，一共 ${n} 条，按先后排；谁说几条照各人的性子，不用轮流。
- 每条很短，多数 2 到 15 个字，口语，可以半句；有人接别人的话、有人拆台、有人起哄、有人歪楼；可以 @ 人、直接叫名字。可以提到 ${u}、拿 ${u} 打趣、叫 ${u} 出来说话，但 ${u} 这几条里不出声。
- 各人的腔调、对彼此的称呼照档案来，不要所有人一个味。互相不认识的人（网友跟卡里的人）照"谁知道什么"那一段，不认识的不装熟。
- 跟 ${u} 私下的事不在群里当众说出来，最多含糊带一句。
- 只写发在群里的字，不写动作、神态、心理、旁白；不用书面语和小说腔，不排比、不打比方；不要每条都是问句。`;

// ───────────────────────── 抽人 ─────────────────────────

function sourceBooks(c) { return Array.isArray(c.sourceBook) ? c.sourceBook : (c.sourceBook ? [c.sourceBook] : []); }

/** 这个聊天里能来找他的人（这张卡的联系人 + 这个聊天里加的网友）。 */
function poolOf(d, chatId) {
    const s = d.State.load();
    const showAll = !!s.worldbook?.showAllContacts;
    const books = new Set(d.WB.getActiveBookNames?.() || []);
    const out = [];
    for (const c of s.contacts || []) {
        if (!c?.name || c.tempOrigin) continue;
        if (c.net) { if (c.netChat && c.netChat !== chatId) continue; out.push(c); continue; }
        if (!showAll) { const sb = sourceBooks(c); if (!sb.length || !sb.some(b => books.has(b))) continue; }
        out.push(c);
    }
    return out;
}

/**
 * 每个人的权重：最近聊过的、最近出过事的高；没聊过的卡里人低；网友、暗格楼主低一些。
 * @returns {{item:object, w:number}[]}
 */
export function weigh(pool, cs, { exclude = [], isOp = () => false } = {}) {
    const ex = new Set(exclude.filter(Boolean));
    const now = Clock.stamp(cs);
    const recent = new Set();
    const j = Array.isArray(cs?.journal) ? cs.journal.slice(-15) : [];
    for (const e of j) for (const w of e?.who || []) if (w && w !== '*') recent.add(w);
    return pool.filter(c => !ex.has(c.name)).map((c) => {
        const msgs = cs?.threads?.[c.name] || [];
        let w;
        if (c.net) w = isOp(c) ? 0.8 : (c.netData?.gender === '男' ? 1 : 1.2);
        else w = msgs.length ? 3 : 0.3;
        const last = msgs[msgs.length - 1];
        if (!c.net && last && typeof last.stamp === 'number' && now - last.stamp < 360) w += 3;
        if (recent.has(c.name)) w += c.net ? 1 : 3;
        // 正在跟他聊着的人（最后一条隔不到 ACTIVE_MIN 分钟）：原来按"刚聊过"权重最高，常抽到眼前这个人来"主动找他"（v27-Q2 回归时查到）
        if (last && typeof last.stamp === 'number' && now - last.stamp >= 0 && now - last.stamp < ACTIVE_MIN) w = Math.min(w, 0.2);
        return { item: c, w };
    });
}

function rstate(cs) {
    if (!cs.reach || typeof cs.reach !== 'object') cs.reach = {};
    if (!Array.isArray(cs.reach.log)) cs.reach.log = [];
    return cs.reach;
}
function logReach(cs, e) {
    const r = rstate(cs);
    r.log.unshift(e);
    if (r.log.length > LOG_KEEP) r.log.length = LOG_KEEP;
}

/** 排着的"找他"里有哪些人。 */
const pendingWho = (cs) => Scheduler.pending(cs, 'reach').map(x => x.who).filter(Boolean);

async function pickWho(d, chatId, cs, extraExclude = []) {
    const pool = poolOf(d, chatId);
    const ex = [rstate(cs).last, ...pendingWho(cs), ...extraExclude, ...(cs?.meet?.people || [])];   // v28-U8 跟他当面在一块儿的不抽
    return pickWeighted(weigh(pool, cs, { exclude: ex, isOp: (c) => d.DarkOp.isDarkOp(c) }));
}

// ───────────────────────── 每回合、调时间 ─────────────────────────

/** 掷一次回合骰子（onTurn 调；测试也可以直接调）。返回这回排了什么：{ reach?: id, group?: id }。 */
export async function rollNow(chatId, cs) {
    const out = {};
    if (!cs) return out;
    const mineN = () => Scheduler.pending(cs, 'reach').filter(x => !x.data?.asked).length;
    // ① 有没有人找他（骰子在回合到的这一刻掷，后面才去查联系人）
    const hit = mineN() < MAX_PENDING && Scheduler.roll(PROB.reach);
    const groupHit = !Scheduler.pending(cs, 'group-chat').length && Scheduler.roll(PROB.group);
    if (!hit && !groupHit) return out;
    const d = await D();
    if (hit && mineN() < MAX_PENDING) {      // 一来一回两回合同时掷中时，再看一眼排着的数
        // ② 谁
        const c = await pickWho(d, chatId, cs);
        if (c) {
            // ③ 几回合后
            const dueTurns = rint(1, 5);
            out.reach = Scheduler.add(cs, { kind: 'reach', who: c.name, dueTurns, data: { rolled: true } });
            out.who = c.name; out.dueTurns = dueTurns;
        }
    }
    // 群里自己说话
    if (groupHit && !Scheduler.pending(cs, 'group-chat').length) {
        const g = pickGroup(d, chatId, cs);
        if (g) { out.group = Scheduler.add(cs, { kind: 'group-chat', who: g.id, dueTurns: rint(1, 4), data: { rolled: true } }); out.groupId = g.id; }
    }
    return out;
}

/** 他把时间往后调了一大段：按小时掷骰子，补出一两个人找过他。返回排了几件。 */
export async function backfill(chatId, cs, from, to) {
    const span = (Number(to) || 0) - (Number(from) || 0);
    if (!cs || span < 60) return 0;
    // 骰子在这一刻掷（时间往后走的那一下），后面才去查联系人
    const hours = Math.min(48, Math.floor(span / 60));
    let n = 0;
    for (let h = 0; h < hours && n < MAX_BACKFILL; h++) if (Scheduler.roll(PROB.hour)) n++;
    const groupHit = !Scheduler.pending(cs, 'group-chat').length && Scheduler.roll(Math.min(0.5, PROB.groupHour * hours));
    if (!n && !groupHit) return 0;
    const d = await D();
    const chosen = [];
    for (let k = 0; k < n; k++) {
        const c = await pickWho(d, chatId, cs, chosen);
        if (!c) break;
        // 消息的时间落在这段时间里她醒着的时候（试几次；都在睡就跳过这个人）
        let at = null;
        for (let t = 0; t < 8 && at == null; t++) {
            const st = from + 1 + Math.floor(rand() * span);
            const r = routineAt(cs, c, st);
            if (!r || !r.sleep) at = Math.min(to, st);
        }
        if (at == null) continue;
        chosen.push(c.name);
        Scheduler.add(cs, { kind: 'reach', who: c.name, dueStamp: at, data: { rolled: true, backfill: true } });
    }
    // 群里也可能聊过一回
    let g = null;
    if (groupHit) {
        g = pickGroup(d, chatId, cs);
        if (g) Scheduler.add(cs, { kind: 'group-chat', who: g.id, dueStamp: from + 1 + Math.floor(rand() * span), data: { rolled: true, backfill: true } });
    }
    return chosen.length + (g ? 1 : 0);
}

Scheduler.onTurn(({ chatId, cs }) => rollNow(chatId, cs).catch(e => warn('掷骰子', e)));
Scheduler.onClock(({ chatId, cs, from, to }) => backfill(chatId, cs, from, to).catch(e => warn('调时间补事', e)));

// ───────────────────────── 别的功能排进来的 ─────────────────────────

/**
 * 别的功能（传话、帖子后果）要某个人去找他：排一件"她主动找他"的事，由头由调用的地方给。
 * @param {object} cs 这个聊天的手机状态
 * @param {object} p
 * @param {string} p.who 谁找他（联系人名）
 * @param {string} p.why 由头，一两句：她为什么找他、知道了什么、想说什么
 * @param {number} [p.dueTurns] 几回合后（不给就是下一回合）
 * @param {number} [p.dueStamp] 故事时间到了才找
 * @param {string} [p.pic] 随消息带的一张图的地址（比如一张聊天截图）
 * @param {string} [p.from] 这件事是哪个功能排的（'gossip' | 'aftermath' | …），查问题用
 * @returns {string} 事件 id
 */
export function request(cs, { who, why, dueTurns = null, dueStamp = null, pic = '', from = '' } = {}) {
    return Scheduler.add(cs, { kind: 'reach', who, dueTurns, dueStamp, data: { why, pic, from, asked: true } });
}

// ───────────────────────── 写进对话 ─────────────────────────

function floorCount(d, chatId, st = null) {
    // v28-U3 按故事时间插：补写的那一刻以后的楼层不算（不然排到了他后来那句回话的后面）
    try { const ctx = d.getContext(); return (ctx.chatId || 'default') === (chatId || 'default') ? floorAtFor(ctx.chat || [], st) : null; } catch { return null; }
}

/** 按 stamp 插进对话（后台补出来的时间可能比最后一条早）。 */
function insertByStamp(arr, msgs) {
    for (const m of msgs) {
        let i = arr.length;
        while (i > 0 && typeof arr[i - 1]?.stamp === 'number' && arr[i - 1].stamp > m.stamp) i--;
        arr.splice(i, 0, m);
    }
}

/**
 * 把后台写好的消息放进一个对话（见文件开头第 2 条）。
 * @returns {Promise<object[]>} 存进去的消息
 */
export async function deliver(cs, { chatId = '', thread = '', groupId = '', msgs = [], at = null, kind = 'bg', why = '', journal = null, notify = undefined } = {}) {
    const d = await D();
    if (!chatId) { try { chatId = d.getContext().chatId || 'default'; } catch { chatId = 'default'; } }
    cs = cs || d.State.getChatState(chatId);
    const group = !!groupId;
    const key = group ? groupId : thread;
    if (!key) throw new Error('deliver：没给 thread 或 groupId');
    const g = group ? d.State.findGroup(groupId) : null;
    if (group && !g) throw new Error(`deliver：群 ${groupId} 不在了`);
    const st0 = Number.isFinite(Number(at)) && at !== null ? Math.round(Number(at)) : Clock.stamp(cs);
    const floorAt = floorCount(d, chatId, st0);
    const bgId = `bg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    let st = st0;
    const out = [];
    for (const [i, m] of (msgs || []).entries()) {
        const raw = String(m?.text ?? m?.content ?? '').trim();
        const from = String(m?.from || (group ? '' : thread)).trim();
        if (!from || (!raw && !m?.pic)) continue;
        // 字里带着 <pic prompt=…/> 的，按现成的规矩认出来（点开才画）
        const parsed = raw ? extractSMS(`<SMS FROM="x">${raw}</SMS>`)[0] : null;
        const content = scrub(parsed ? parsed.content : raw.replace(/<pic\b[^>]*\/?>/gi, '').trim());
        const pic = m?.pic || parsed?.pic || null;
        if (!content && !pic) continue;
        if (i > 0) st += rand() < 0.6 ? 0 : 1;
        out.push({
            from, type: 'text', content, time: Clock.fromStamp(st).hhmm, stamp: st, me: false, pic, subject: '',
            ...(group ? { group: g.name, subjects: [] } : {}),
            bg: kind, bgId, ...(floorAt != null ? { floorAt } : {}),
            ...(i === 0 && why ? { bgWhy: clip(why, 200) } : {}),
        });
    }
    if (!out.length) return [];
    if (out[0] && why && !out[0].bgWhy) out[0].bgWhy = clip(why, 200);
    if (group) {
        if (!cs.groupThreads[groupId]) cs.groupThreads[groupId] = [];
        insertByStamp(cs.groupThreads[groupId], out);
    } else {
        if (!cs.threads[thread]) cs.threads[thread] = [];
        insertByStamp(cs.threads[thread], out);
        try { d.State.activateChatThread(chatId, thread); } catch { /* 不要紧 */ }
    }
    if (!cs.threadUnread || typeof cs.threadUnread !== 'object') cs.threadUnread = {};
    cs.threadUnread[key] = (cs.threadUnread[key] || 0) + out.length;
    // 事件记录：以后的正文、知道这件事的人在别的对话里都看得到
    try {
        let u = '他';
        try { u = d.getContext().name1 || '他'; } catch { /* 不要紧 */ }
        const said = out.map(m => `${group ? `${m.from}：` : ''}${clip(m.content, 50)}${m.pic ? '〔照片〕' : ''}`).join(group ? '；' : ' / ');
        const members = group ? d.State.resolveGroupMembers(g).filter(x => !x.isDeleted).map(x => x.nameSnapshot) : [];
        const text = journal?.text || (group
            ? `群「${g.name}」里 ${[...new Set(out.map(m => m.from))].join('、')} 自己聊了几句（${u} 没说话）：${said}`
            : `${thread} 主动发消息给 ${u}${why ? `（${clip(why, 60)}）` : ''}：${said}`);
        const e = d.Journal.log(chatId, { kind: group ? 'group' : 'sms', who: journal?.who || (group ? members : [thread]), venue: group ? `group:${groupId}` : `sms:${thread}`, text, ref: bgId });
        if (e) e.st = st0;
    } catch (e) { warn('记事件', e); }
    if (notify !== false) {
        const first = out[0];
        Notify.push(cs, {
            kind,
            title: notify?.title || (group ? `群「${g.name}」` : thread),
            text: notify?.text || `${group ? `${first.from}：` : ''}${first.content || '[图片]'}${out.length > 1 ? `（${out.length} 条）` : ''}`,
            open: { app: 'messages', thread: key },
            stamp: st0,
        });
    }
    try { d.State.save(); } catch { /* 不要紧 */ }
    return out;
}

// ───────────────────────── 材料 ─────────────────────────

function profileOf(d, c, u, cs) {
    try {
        if (d.DarkOp.isDarkOp(c)) return d.DarkOp.opProfileText(c, { userName: u, cs });
        if (c.net && c.netData?.gender === '男') return d.Social.netFriendText(c.netData, { userName: u, platform: c.netFrom?.platform || 'forum', postTitle: c.netFrom?.title || '' });
        if (c.net) return String(c.rawContent || '') || d.Social.netFriendGroupProfile(c, u, cs);
    } catch (e) { warn('档案', e); }
    return String(c.rawContent || d.WB.personText?.(c.name) || '');
}
/** 卡里的档案写的是 {{user}}：换成他的名字。 */
function fillUser(material, u) {
    const out = {};
    for (const [k, v] of Object.entries(material)) out[k] = String(v ?? '').replace(/\{\{user\}\}/gi, u);
    return out;
}
/** v28-U7 卡里"她们怎么对他"的规矩（worldbook.js 的 getConductRules），带说明；没有返回 ''。node 里测的假 WB 没有这个函数就不带。 */
async function conductOf(d, u) {
    try {
        if (typeof d.WB?.getConductRules !== 'function') return '';
        const rules = await d.WB.getConductRules({ userName: u, budget: 6000 });
        return rules ? `${conductHead(u)}\n\n${rules}` : '';
    } catch (e) { warn('卡里的规矩', e); return ''; }
}
function groupProfileOf(d, c, u, cs) {
    try { if (c.net) return d.Social.netFriendGroupProfile(c, u, cs); } catch { /* 往下 */ }
    return clip(String(c.rawContent || d.WB.personText?.(c.name) || c.note || ''), 600);
}

/** st 那一刻从 at 那一刻看是哪天：'今天 16:16' | '昨天（周一）16:16' | '前天（周日）…' | '3 天前（周五）…'（补写的事 at 不是现在，Clock.whenFull 按现在算会说错）。 */
export function whenAt(cs, st, at) {
    if (typeof st !== 'number' || !Number.isFinite(st)) return '';
    if (!Number.isFinite(at)) return Clock.whenFull(cs, st);
    const a = Clock.fromStamp(st), diff = Clock.fromStamp(at).day - a.day;
    if (diff <= 0) return `今天 ${a.hhmm}`;
    const wd = Clock.weekdayName(Clock.weekdayOf(cs, st));
    return `${diff === 1 ? '昨天' : diff === 2 ? '前天' : `${diff} 天前`}（${wd}）${a.hhmm}`;
}
function chatLines(msgs, { u, other, limit = 12, cs = null, at = null }) {
    return (msgs || []).slice(-limit).map((m) => {
        const who = m.me ? u : (m.from || other);
        const body = m.type === 'sticker' ? (m.content || '〔表情包〕') : (m.content || '');
        // v28-U3 带上日子（"昨天（周一）16:16"）：只写钟点时，隔了一夜的话看着像刚才说的
        const t = (cs && whenAt(cs, m.stamp, at)) || m.time || '';
        return `[${t}] ${who}：${clip(body, 160)}${m.pic ? '〔照片〕' : ''}`;
    });
}
// v28-U3 后台补写的事（他把时间往后调了，事情落在那段时间里）：材料只取那一刻（at）以前的。
// 原来是他已经发出下一句以后才异步写的，材料里混进了第二天他发的话（U1 实测）。
/** 对话里 at 那一刻以前的消息（没记故事时间的老消息照留）。 */
function msgsUpTo(msgs, at) {
    if (!Number.isFinite(at)) return msgs || [];
    return (msgs || []).filter(m => !m || typeof m.stamp !== 'number' || m.stamp <= at);
}
/** 酒馆楼层里 at 那一刻以前的（楼层上记了故事时间的才认：floor.extra.smartPhoneStamp，见 clock-hook.js markFloor）。 */
function floorsUpTo(floors, at) {
    if (!Array.isArray(floors) || !Number.isFinite(at)) return floors;
    const i = floors.findIndex(f => Number.isFinite(f?.extra?.smartPhoneStamp) && f.extra.smartPhoneStamp > at);
    return i < 0 ? floors : floors.slice(0, i);
}
/** 后台写进来的消息该插在第几层楼前面：按故事时间，落在第一个比它晚的楼层前面；楼层都没记时间的照旧算现在有几层。 */
export function floorAtFor(floors, st) {
    if (!Array.isArray(floors)) return null;
    if (!Number.isFinite(st)) return floors.length;
    const i = floors.findIndex(f => Number.isFinite(f?.extra?.smartPhoneStamp) && f.extra.smartPhoneStamp > st);
    return i < 0 ? floors.length : i;
}

function nowLine(cs, c, at) {
    const t = Clock.fromStamp(at);
    const wd = Clock.weekdayName(Clock.weekdayOf(cs, at));
    const r = routineAt(cs, c, at);
    const lt = Clock.localTime(cs, c);
    const off = lt.offsetHours ? `${c.name}在${lt.place}，那边的钟比这里${lt.offsetHours > 0 ? '快' : '慢'} ${Math.abs(lt.offsetHours)} 小时。` : '';
    return `现在是${wd} ${t.hhmm}。${off}${r ? `${c.name}这会儿${r.doing}；打字的样子：${r.how}。` : ''}`;
}

// ───────────────────────── 处理：有人来找他 ─────────────────────────

async function handleReach({ item, chatId, cs, at }) {
    const d = await D();
    const who = item.who;
    const data = item.data || {};
    const c = who ? d.State.findContact(who) : null;
    if (!c) { logReach(cs, { who, at, kind: 'skip', reason: '联系人不在了' }); return; }
    if (c.net && c.netChat && c.netChat !== chatId) return;
    let u = '他';
    let floors = null;
    try { const ctx = d.getContext(); u = ctx.name1 || '他'; if ((ctx.chatId || 'default') === (chatId || 'default')) floors = floorsUpTo(ctx.chat || [], at); } catch { /* 不要紧 */ }

    // 传话排的"她来找他"：排上以后他已经在手机上跟她聊过了（她知道这件事，那几回合里提示词里就有），
    // 不再另外"主动"来说一遍——原来她睡着推到醒了以后，又把他早就跟她聊过的事从头说一遍（v27-Q2 回归时查到）
    // v28-U3 他叫 A 去叫 B 做的事：B 已经在私聊里回过他了就不来交差；A 已经提过下文了就不来问
    { const why0 = Errand.reachSkip(cs, data); if (why0) { logReach(cs, { who, at, kind: 'skip', reason: why0 }); return; } }
    if (data.asked && data.from === 'gossip') {
        const since = Number.isFinite(data.firstAt) ? data.firstAt : item.madeAt;
        if ((cs.threads?.[who] || []).some(m => m && m.me && !m.bg && typeof m.stamp === 'number' && m.stamp > since)) {
            logReach(cs, { who, at, kind: 'skip', reason: '排上以后他已经跟她聊过了' });
            return;
        }
    }
    if (!Number.isFinite(data.firstAt) && Number.isFinite(item.madeAt)) data.firstAt = item.madeAt;   // 往后推时带着最早排上的时间
    // v28-U8 她这会儿跟他当面在一块儿（lib/meet.js）：不给他发短信，往后推；推了六回还在一块儿，掷出来的就不发了
    if (isWithHim(cs, who)) {
        if ((data.meetDelays || 0) < 6) {
            const dueTurns = rint(2, 3);
            Scheduler.add(cs, { kind: 'reach', who, dueTurns, data: { ...data, meetDelays: (data.meetDelays || 0) + 1 } });
            logReach(cs, { who, at, kind: 'delay-meet', dueTurns });
            return;
        }
        if (!data.asked) { logReach(cs, { who, at, kind: 'skip', reason: '一直跟他当面在一块儿' }); return; }
    }
    // 她正在正文里跟他在一块儿：往后推几回合
    if (!c.net && floors && inScene(floors, who) && (data.sceneDelays || 0) < 3) {
        const dueTurns = rint(2, 3);
        Scheduler.add(cs, { kind: 'reach', who, dueTurns, data: { ...data, sceneDelays: (data.sceneDelays || 0) + 1 } });
        logReach(cs, { who, at, kind: 'delay-scene', dueTurns });
        return;
    }
    // 他跟她正在手机上聊着（最后一条隔不到 ACTIVE_MIN 分钟）：往后推几回合；掷出来的推了三回还在聊就不发了，别的功能排的照发（v27-Q2）
    {
        const th = cs.threads?.[who] || [];
        const lastSt = [...th].reverse().find(m => m && !m.bg && typeof m.stamp === 'number')?.stamp;
        if (typeof lastSt === 'number' && at >= lastSt && at - lastSt < ACTIVE_MIN) {
            if ((data.chatDelays || 0) < 3) {
                const dueTurns = rint(2, 3);
                Scheduler.add(cs, { kind: 'reach', who, dueTurns, data: { ...data, chatDelays: (data.chatDelays || 0) + 1 } });
                logReach(cs, { who, at, kind: 'delay-chat', dueTurns });
                return;
            }
            if (!data.asked) { logReach(cs, { who, at, kind: 'skip', reason: '一直在跟他聊着' }); return; }
        }
    }
    // 她在睡觉：推到她醒了
    const r = routineAt(cs, c, at);
    if (r?.sleep && (data.sleepDelays || 0) < 2) {
        const wake = wakeStamp(cs, c, at);
        if (wake != null) {
            const dueStamp = wake + rint(5, 40);
            Scheduler.add(cs, { kind: 'reach', who, dueStamp, data: { ...data, sleepDelays: (data.sleepDelays || 0) + 1 } });
            logReach(cs, { who, at, kind: 'delay-sleep', dueStamp });
            return;
        }
    }

    const msgs = msgsUpTo(cs.threads?.[who] || [], at);   // v28-U3 补写的：只取那一刻以前的
    const male = !!c.net && c.netData?.gender === '男';
    const op = d.DarkOp.isDarkOp(c);
    let kind = data.reasonKind;
    let why = '';
    if (data.asked && data.why) {
        kind = 'asked';
        why = String(data.why);
    } else {
        const lastLines = msgs.filter(m => m.content).slice(-3).map(m => `${m.me ? u : who}：${m.content}`);
        kind = kind || pickReasonKind({ male, op, hasThread: lastLines.length >= 2, asleepSoon: !!r && /准备睡|躺/.test(r.doing) });
        let women = [];
        if (op) { try { women = (c.netData?.women || []).map(w => w.name).filter(Boolean); } catch { /* 不要紧 */ } }
        why = reasonText(kind, { name: who, userName: u, doing: r?.doing || '', picTags: r?.pic || '', lastLines, seed: Math.floor(rand() * 1000), women });
    }
    const n = (kind === 'photo' || data.photo) ? rint(2, 3) : (rand() < 0.5 ? 2 : 3);
    const material = {
        [`${who}的档案`]: clip(profileOf(d, c, u, cs), 3200),
        [`${who}跟${u}最近的私聊`]: msgs.length ? chatLines(msgs, { u, other: who, cs, at }).join('\n') : `（${who} 跟 ${u} 在手机上还没聊过）`,
    };
    try {
        const sp = d.JournalWho.speaker(chatId, who, c);
        const mem = d.Journal.recall(chatId, { mode: 'one', speakers: [sp], excludeVenues: [`sms:${who}`], budget: 1400, until: at, storyNow: at });
        if (mem) material[`${who}知道的、手机上别处的事`] = mem;
    } catch (e) { warn('取事件', e); }
    if (!c.net && floors) {
        const story = lastStoryText(floors) || '';
        if (story) material['手机之外最近发生的事（正文的最后一段；她在场才知道）'] = clip(story.slice(-700), 700);
    }
    material['现在'] = nowLine(cs, c, at);
    // v28-U7 卡里"她们怎么对他"的规矩（宠溺、零抗拒、位次、嫌弃……）；网友不是卡里的人，不带
    if (!c.net) { const rules = await conductOf(d, u); if (rules) material['卡里定下的规矩'] = rules; }
    const picNote = data.pic ? `\n${who} 还要随这几条发一张图（插件会放上去，你不用写图片标签）：照由头里说的，在其中一条里顺口提一句这张图是什么。` : '';
    // v28-U4 男网友、暗格楼主说的是他身边的女人，不走"提到别人"那一段
    const npcNote = (male || op) ? '' : ReachNpc.mentionNote({ who, u, cs });
    const task = `${who} 主动给 ${u} 发消息。\n由头：${why}${picNote}\n\n${STYLE_REACH(who, u, n)}${npcNote}`;
    const res = await Backstage.write({ chatId, task, material: fillUser(material, u), format: 'messages', who: [who] });
    if (!res?.ok || !Array.isArray(res.data) || !res.data.length) throw new Error(`没写出来（${res?.via || '?'}：${res?.error || res?.agentError || '空的'}）`);
    const { msgs: wrote, mentions } = npcNote ? ReachNpc.split(res.data, who) : { msgs: res.data, mentions: [] };   // v28-U4「提到的人」那一条拿出来
    let out = wrote.filter(m => !m.from || m.from === who || nameKeys(who).includes(m.from) || who.includes(m.from)).map(m => ({ from: who, text: m.text }));
    if (!out.length) out = wrote.map(m => ({ from: who, text: m.text }));
    out = out.slice(0, 5);
    if (kind !== 'photo' && !data.photo) out = out.map(m => ({ ...m, text: String(m.text || '').replace(/<\s*pic\b[^>]*\/?>/gi, '').trim() })).filter(m => m.text);
    if (data.pic) out.splice(Math.min(1, out.length), 0, { from: who, text: '', pic: data.pic });
    const stored = await deliver(cs, { chatId, thread: who, msgs: out, at, kind: 'reach', why: data.asked ? why : reasonBrief(kind, r) });
    if (data.errandId && stored.length) await Errand.reachDone(chatId, cs, data, stored);   // v28-U3 B 来交过差了（A 那边记下文）/ A 来问过了
    // v28-U4 提到的人：有人设就挂上，没有就写一份存进陌生人——单独排成一件 kind:'reach-npc' 马上做（lib/reach-npc.js）
    const npc = npcNote ? ReachNpc.queue(cs, { who, u, mentions, stored, at, senderProfile: material[`${who}的档案`] }) : {};
    rstate(cs).last = who;
    logReach(cs, { who, at, kind, reason: clip(why, 120), via: res.via, n: stored.length, from: data.from || '', ...(mentions.length ? { npc: { said: mentions[0].name, queued: !!npc.queued } } : {}) });
    try { window.__smartPhone_lastReach = { at: Date.now(), who, kind, task, material: fillUser(material, u), raw: res.data, via: res.via, ms: res.ms, npc }; } catch { /* node */ }
}

/** 存在消息上的那一句缘故（以后他回她时提示词里带上）。 */
function reasonBrief(kind, r) {
    const doing = r?.doing ? `她那会儿${r.doing}` : '';
    const map = { continue: '接着上回聊的往下说', routine: `说她自己眼下的事${doing ? `（${doing}）` : ''}`, photo: `发了一张自己的照片${doing ? `（${doing}）` : ''}`, favor: '有事求他', miss: '想他了', beg: '又来缠他讨照片', brag: '来跟他显摆' };
    return map[kind] || '';
}

// ───────────────────────── 处理：群里自己说话 ─────────────────────────

function membersHere(d, g, chatId) {
    return d.State.resolveGroupMembers(g).filter(m => !m.isDeleted && m.contact && !(m.contact.net && m.contact.netChat && m.contact.netChat !== chatId));
}

function pickGroup(d, chatId, cs) {
    const s = d.State.load();
    const showAll = !!s.worldbook?.showAllContacts;
    const books = new Set(d.WB.getActiveBookNames?.() || []);
    const now = Clock.stamp(cs);
    const list = [];
    for (const g of d.State.getActiveGroups()) {
        if (membersHere(d, g, chatId).length < 2) continue;
        if (!showAll) { const sb = sourceBooks(g); if (!sb.length || !sb.some(b => books.has(b))) continue; }
        const msgs = cs.groupThreads?.[g.id] || [];
        const last = msgs[msgs.length - 1];
        let w = msgs.length ? 2 : 0.6;
        if (last && typeof last.stamp === 'number' && now - last.stamp < 360) w += 2;
        list.push({ item: g, w });
    }
    return pickWeighted(list);
}

const GROUP_TOPICS = [
    (u) => `有人接着群里上回的话往下说，别人跟着接`,
    (u) => `有人说起自己眼下在干什么、刚碰到一件什么事，别人接话、起哄`,
    (u) => `有人提起 ${u}（${u} 一直没在群里出声），几个人拿 ${u} 打趣，或者叫 ${u} 出来说话`,
    (u) => `有人约个事（吃饭、逛街、见面、周末去哪），别人有的答应有的推`,
    (u) => `有人吐槽一件事，别人有的附和有的拆台`,
];

async function handleGroupChat({ item, chatId, cs, at }) {
    const d = await D();
    const gid = item.who;
    const g = d.State.findGroup(gid);
    if (!g || g.deletedAt) return;
    let u = '他';
    try { u = d.getContext().name1 || '他'; } catch { /* 不要紧 */ }
    const data = item.data || {};
    // v28-U8 他正跟这个群的人当面在一块儿：群里不自己聊；跟他当面在一块儿的那个人也不在群里说话
    if (cs?.meet?.thread === gid) { logReach(cs, { who: g.name, at, kind: 'skip', reason: '他跟群里的人当面在一块儿' }); return; }
    const members = membersHere(d, g, chatId).filter(m => !isWithHim(cs, m.nameSnapshot || m.contact?.name));
    const awake = members.filter(m => { const r = routineAt(cs, m.contact, at); return !r || !r.sleep; });
    if (awake.length < 2) {
        if ((data.delays || 0) < 2) Scheduler.add(cs, { kind: 'group-chat', who: gid, dueTurns: rint(2, 4), data: { ...data, delays: (data.delays || 0) + 1 } });
        logReach(cs, { who: g.name, at, kind: 'group-delay', reason: '群里醒着的人不到两个' });
        return;
    }
    const gmsgs = msgsUpTo(cs.groupThreads?.[gid] || [], at);   // v28-U3 补写的：只取那一刻以前的
    // 两三个人说话：在群里说过话的优先
    const said = new Map();
    for (const m of gmsgs.slice(-30)) if (!m.me && m.from) said.set(m.from, (said.get(m.from) || 0) + 1);
    const k = Math.min(awake.length, rand() < 0.55 ? 2 : 3);
    const left = awake.map(m => ({ item: m, w: 1 + Math.min(3, said.get(m.nameSnapshot) || 0) }));
    const speakers = [];
    while (speakers.length < k && left.length) {
        const m = pickWeighted(left);
        speakers.push(m);
        left.splice(left.findIndex(x => x.item === m), 1);
    }
    const names = speakers.map(m => m.nameSnapshot);
    const n = rint(3, 5);
    const topic = GROUP_TOPICS[gmsgs.length ? rint(0, GROUP_TOPICS.length - 1) : rint(1, GROUP_TOPICS.length - 1)](u);
    const material = {};
    material[`说话的人的档案`] = speakers.map(m => `### ${m.nameSnapshot}\n${groupProfileOf(d, m.contact, u, cs)}`).join('\n\n');
    const others = members.filter(m => !names.includes(m.nameSnapshot)).map(m => m.nameSnapshot);
    if (others.length) material['群里还有（这回不说话）'] = others.join('、');
    material[`群「${g.name}」里最近的聊天`] = gmsgs.length ? chatLines(gmsgs, { u, other: '？', limit: 15, cs, at }).join('\n') : '（群里还没人说过话）';
    try {
        const nets = members.filter(m => m.contact.net && !d.DarkOp.isDarkOp(m.contact)).map(m => ({ name: m.nameSnapshot, gender: m.contact.netData?.gender || '女', said: said.get(m.nameSnapshot) || 0 }));
        const ops = members.filter(m => d.DarkOp.isDarkOp(m.contact)).map(m => m.nameSnapshot);
        const note = d.Social.groupNetNote({ userName: u, nets, ops, fixed: members.filter(m => !m.contact.net).map(m => m.nameSnapshot) });
        if (note) material['群里谁认识谁'] = note;
    } catch (e) { warn('群里的网友', e); }
    try {
        const sps = speakers.map(m => d.JournalWho.speaker(chatId, m.nameSnapshot, m.contact));
        const mem = d.Journal.recall(chatId, { mode: 'group', speakers: sps, excludeVenues: [`group:${gid}`], budget: 1400, until: at, storyNow: at });
        if (mem) material['谁知道什么'] = mem;
    } catch (e) { warn('取事件', e); }
    material['现在'] = `现在是${Clock.weekdayName(Clock.weekdayOf(cs, at))} ${Clock.fromStamp(at).hhmm}。${speakers.map(m => { const r = routineAt(cs, m.contact, at); return r ? `${m.nameSnapshot}这会儿${r.doing}。` : ''; }).join('')}`;
    // v28-U7 卡里"她们怎么对他、彼此怎么排"的规矩：说话的人里有卡里的人就带
    if (speakers.some(m => !m.contact?.net)) { const rules = await conductOf(d, u); if (rules) material['卡里定下的规矩'] = rules; }
    const groupNpcNote = ReachNpc.mentionNote({ who: names.join('、'), u, cs, group: true });   // v28-U4 群里聊到联系人以外的人
    const task = `群「${g.name}」里的人自己聊了几句，${u} 没说话。\n聊什么：${topic}。具体聊哪件事照各人的身份、这会儿在干什么、群里上回聊的来定。\n\n${STYLE_GROUP_CHAT(u, names, n)}${groupNpcNote}`;
    const res = await Backstage.write({ chatId, task, material: fillUser(material, u), format: 'messages', who: names });
    if (!res?.ok || !Array.isArray(res.data) || !res.data.length) throw new Error(`没写出来（${res?.via || '?'}：${res?.error || res?.agentError || '空的'}）`);
    const { msgs: groupWrote, mentions: groupMentions } = ReachNpc.split(res.data, names);   // v28-U4「提到的人」那一条拿出来
    const fit = (from) => names.find(x => x === from) || names.find(x => from && (x.includes(from) || from.includes(x))) || '';
    const out = groupWrote.map(m =>({ from: fit(m.from), text: String(m.text || '').replace(/<\s*pic\b[^>]*\/?>/gi, '').trim() })).filter(m => m.from && m.text).slice(0, 6);
    if (!out.length) throw new Error('写回来的消息里没有这几个人');
    const stored = await deliver(cs, { chatId, groupId: gid, msgs: out, at, kind: 'group-chat' });
    // v28-U4 提到的人：跟私聊一样单独排一件 kind:'reach-npc'（lib/reach-npc.js）
    const npc = ReachNpc.queue(cs, { who: gid, u, mentions: groupMentions, stored, at, groupId: gid, groupName: g.name, members: members.map(m => m.nameSnapshot) });
    logReach(cs, { who: g.name, at, kind: 'group-chat', reason: topic, via: res.via, n: stored.length, ...(groupMentions.length ? { npc: { said: groupMentions[0].name, queued: !!npc.queued } } : {}) });
    try { window.__smartPhone_lastGroupChat = { at: Date.now(), gid, names, task, material: fillUser(material, u), raw: res.data, via: res.via, ms: res.ms, npc }; } catch { /* node */ }
}

Scheduler.register('reach', handleReach);
Scheduler.register('group-chat', handleGroupChat);
