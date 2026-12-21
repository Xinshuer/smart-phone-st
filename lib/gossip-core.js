// 她们之间传话（0.26，代号 D）：不碰酒馆和状态的那一半，node 能直接跑（G:\插件\st-test\v27_d_unit.mjs）。
// 浏览器里接线的那一半在 gossip.js。
//
// 这里有：哪些事值得传（worth）、谁跟谁亲近（households / closeness）、挑谁传给谁（pickTeller / pickHearer）、
// 写那段 A–B 私聊的任务和材料（chatTask / profileBrief）、把模型交回来的理成能用的样子（parseChat）、给"B 来找他"的由头（whyText）。

import { cut } from './text-safe.js';

export const MAX_HOPS = 2;            // 同一件事最多传两手
export const MIN_WORTH = 0.3;         // 低于这个的是鸡毛蒜皮，不传
export const P_FIRST = 0.35;          // 头一手：一件值得传的事有多大可能被传（再乘 worth，经 Scheduler.roll 按频率缩放）
export const P_HOP2 = 0.3;            // 第二手
export const P_LEAK = 0.45;           // 她来找他时把截图也甩给他
export const MAX_PENDING = 2;         // 同一时间最多排着几件传话
export const GAP_TURNS = 3;           // 两件传话至少隔几回合排

// 他骂她、她挨了骂
const SCOLD = /骂|滚|贱|蠢|废物|闭嘴|欠揍|欠操|欠干|不要脸|骚货|骚逼|婊子|母狗|母猪|贱货|烂货|肉便器|精盆|公交车|贱屄|揍你|扇你|抽你/;
// 亲热、照片、露身子
const LEWD = /照片|自拍|〔照片〕|私房|裸|脱|骚|透的|透明|情趣|我房间|你房间|洗完澡|过夜|陪我睡|一起睡|床上|亲我|舌头|奶子|奶头|胸|屁股|内裤|丁字裤|胸罩|丝袜|大腿|操|干我|干你|射|鸡巴|肉棒|小穴|骚屄|屄|上床|开房|做爱|舔|摸|湿了|高潮|喷|口交|后入|内射|怀孕/;
// 别的女人、别的男人
const OTHERS = /别的男人|别的女人|黄子豪|网友|楼主|暗格|发帖|帖子|群里/;

/**
 * 一件事值不值得传：0 = 不传；越大越值得。只看事情本身，不看谁知道。
 * 她挨了骂、他让她发了帖、他把别人的东西转给她看（他跟别人的事被她看到）、她知道了暗格上的帖、
 * 私聊群聊里有骂人或亲热的话——这些传；闲聊、加好友、建群、她自己主动来找他、传话本身，不传。
 */
export function worth(e) {
    if (!e || !e.text) return 0;
    const who = Array.isArray(e.who) ? e.who : [];
    if (who.includes('*')) return 0;                       // 朋友圈上的：熟人都看得到，不用传
    const kind = String(e.kind || '');
    // errand：他叫 A 去跟 B 说的话（v28-U3 journal-errand.js），A、B 本来就都知道了，不再往外传
    if (/^(gossip|reach|friend|groupjoin|note|test|errand)/.test(kind)) return 0;
    // 后台写进对话的（她主动找他、群里自己聊，reach-out.js 的 deliver 记的，ref 是 bg_…）：不是他做的事，不传——
    // 不然传过去的人来找他说的那几句又被当成新事传下去，一件事一路传遍全家（12-20 实测）
    if (/^bg_/.test(String(e.ref || ''))) return 0;
    const t = String(e.text);
    const scold = SCOLD.test(t), lewd = LEWD.test(t), others = OTHERS.test(t);
    switch (kind) {
        case 'post': return 0.85;                              // 他叫她发帖
        case 'dark': return 0.8;                               // 暗格上的帖她知道了
        case 'forward': case 'relay': case 'repost': return 0.75;   // 他把别处的东西转给她看
        case 'photo': return 0.6;
        case 'sms': case 'group':
            if (scold) return 0.75;
            if (lewd) return kind === 'group' ? 0.55 : 0.6;
            if (others) return 0.4;
            return 0.05;
        case 'comment': case 'reply':
            return lewd || scold ? 0.45 : 0.15;
        default:                                               // 别的功能新加的事（帖子后果这些）
            return scold || lewd || others ? 0.5 : 0.35;
    }
}

/** 这件事里点了名的、卡里的人（不含 '*'、不含他自己、不含网上认识的人）。 */
export function namedKnowers(e, isCardPerson) {
    const who = Array.isArray(e?.who) ? e.who : [];
    return who.filter(n => n && n !== '*' && (!isCardPerson || isCardPerson(n)));
}

// ───────────── 谁跟谁亲近 ─────────────

const ROSTER_TITLE = /速览|一览|名单|人物表|角色表|人物总览|角色总览|人物列表|角色列表|人物关系|关系表/;
const ROSTER_SKIP = /称呼|画图|规则|模板|变量|格式/;
const HEADING = /^(?:〔.+〕|【.+】|#{1,4}\s*.+|［.+］|={2,}.+={2,})$/;
const HOUSEHOLD = /^(.{1,10}?一家)\s*(?:[（(].*?[）)])?\s*[:：]?$/;

/**
 * 读卡里的人物名单（"角色速览"这类），认出谁跟谁住一家："顾清澜一家（住顾家主宅）：" 下面列的几个人是一家。
 * @param {{comment?:string, content?:string}[]} entries 这张卡世界书的条目
 * @param {string[]} names 卡里的人名
 * @returns {Map<string,string>} 人名 → 一家的名字
 */
export function households(entries, names) {
    const nameSet = new Set((names || []).filter(Boolean));
    const out = new Map();
    for (const e of entries || []) {
        const c = String(e?.comment || '');
        if (!ROSTER_TITLE.test(c) || ROSTER_SKIP.test(c)) continue;
        let hh = '';
        for (const raw of String(e.content || '').split(/\r?\n/)) {
            const line = raw.trim();
            if (!line) continue;
            if (HEADING.test(line)) { hh = ''; continue; }
            const m = line.match(HOUSEHOLD);
            if (m && !nameSet.has(m[1])) { hh = m[1]; continue; }
            if (!hh) continue;
            const body = line.replace(/^[\s\-*·•>+]+/, '').replace(/^\d+[.、)）]\s*/, '').replace(/\*\*/g, '');
            const tok = (body.match(/^([^｜|:：(（,，、\s/·]+)/) || [])[1] || '';
            if (nameSet.has(tok) && !out.has(tok)) out.set(tok, `${c}:${hh}`);
        }
    }
    return out;
}

/**
 * A 跟 B 有多近：住一家 3；档案里"关系"一栏写到对方 3；档案别处写到对方 2（"叫别人"那种把一大串人都列一遍的行不算）；
 * 同一个大家族 0.6；都不是 0。
 * @param {string} a
 * @param {string} b
 * @param {{family:(n:string)=>string, house:Map<string,string>, profile:(n:string)=>string}} o
 */
export function closeness(a, b, { family = () => '', house = new Map(), profile = () => '' } = {}) {
    if (!a || !b || a === b) return 0;
    let w = 0;
    const ha = house.get(a), hb = house.get(b);
    if (ha && ha === hb) w = Math.max(w, 3);
    const pa = String(profile(a) || ''), pb = String(profile(b) || '');
    const rel = (p) => (p.match(/^\s*(?:relationships|关系|人际关系)\s*[:：].*$/mi) || [''])[0];
    // 称呼那几行（叫别人、称呼）把一大串人都列一遍，不说明谁跟谁近（12-20 实测：顾以宁的"叫别人"里列着所有女儿，第二手传到了别家）
    const plain = (p) => p.split(/\r?\n/).filter(l => !/叫别人|称呼|叫法|自称/.test(l)).join('\n');
    if (rel(pa).includes(b) || rel(pb).includes(a)) w = Math.max(w, 3);
    else if (plain(pa).includes(b) || plain(pb).includes(a)) w = Math.max(w, 2);
    const fa = family(a), fb = family(b);
    if (fa && fa === fb) w = Math.max(w, 0.6);
    return w;
}

/** 按权重抽一个：items [{ x, w }]，rnd() 是 0–1。没有返回 null。 */
export function weighted(items, rnd = Math.random) {
    const list = (items || []).filter(it => it && it.w > 0);
    const sum = list.reduce((s, it) => s + it.w, 0);
    if (!sum) return null;
    let r = rnd() * sum;
    for (const it of list) { r -= it.w; if (r <= 0) return it.x; }
    return list[list.length - 1].x;
}

/**
 * 这件事能传给谁：知道的人里挑一个 A，跟 A 亲近、还不知道的人里挑一个 B。
 * 亲近的人里先在最近的一档里抽（住一家、档案里写了的），没有才到同一个大家族里抽。
 * @param {object} e 事件记录里的一条
 * @param {object} o
 * @param {string[]} o.people 卡里的人（候选的 B）
 * @param {(n:string)=>boolean} o.isCardPerson
 * @param {(a:string,b:string)=>number} o.close
 * @param {string} [o.teller] 定了 A 就只挑 B
 * @param {string[]} [o.avoid] 不传给这几个人（比如刚找过他的）
 * @returns {{from:string, to:string, w:number}|null}
 */
export function pickPair(e, { people = [], isCardPerson = () => true, close = () => 0, teller = '', avoid = [], rnd = Math.random } = {}) {
    const who = new Set(Array.isArray(e?.who) ? e.who : []);
    const tellers = teller ? [teller].filter(n => who.has(n)) : namedKnowers(e, isCardPerson);
    const told = Array.isArray(e?.told) ? e.told : [];
    const options = [];
    for (const a of tellers) {
        for (const b of people) {
            if (!b || b === a || who.has(b) || avoid.includes(b)) continue;
            if (told.some(t => t.from === b)) continue;        // 传过话的人不会再被传回来
            const w = close(a, b);
            if (w > 0) options.push({ x: { from: a, to: b, w }, w });
        }
    }
    if (!options.length) return null;
    const top = Math.max(...options.map(o => o.w));
    const tier = options.filter(o => o.w >= top - 0.25);    // 只在最近的那一档里抽
    return weighted(tier, rnd);
}

// ───────────── 给模型的材料和任务 ─────────────

/** 档案里跟口气、关系有关的几行（长相、身材、衣服那些不要）；认不出结构的取开头一段。 */
export function profileBrief(text, max = 900) {
    const t = String(text || '').replace(/<\/?character>/g, '').trim();
    if (!t) return '';
    const keep = [];
    let inSpeech = false;
    for (const raw of t.split(/\r?\n/)) {
        const line = raw.replace(/\s+$/, '');
        if (!line.trim()) continue;
        const top = !/^\s/.test(line);
        if (top) inSpeech = /^(speech|说话|口吻|语气)\s*[:：]/i.test(line);
        if (inSpeech) { keep.push(line); continue; }
        if (top && /^(name|age|status|fame|外人眼里|relationships|关系|身份|年龄|性格|personality|where)\s*[:：]/i.test(line)) keep.push(line);
    }
    const out = keep.length >= 3 ? keep.join('\n') : t;
    return out.length > max ? `${cut(out, max)}…` : out;
}

/** 卡里名单（速览）上这个人的那一行。 */
export function rosterLine(entries, name) {
    for (const e of entries || []) {
        if (!ROSTER_TITLE.test(String(e?.comment || '')) || ROSTER_SKIP.test(String(e?.comment || ''))) continue;
        for (const raw of String(e.content || '').split(/\r?\n/)) {
            const body = raw.trim().replace(/^[\s\-*·•>+]+/, '');
            if (body.startsWith(`${name}｜`) || body.startsWith(`${name}|`)) return body;
        }
    }
    return '';
}

/**
 * 写那段 A–B 私聊的任务。
 * @param {{from:string, to:string, userName:string, heardFrom?:string}} o heardFrom：A 自己也是听别人说的（第二手）
 */
export function chatTask({ from: A, to: B, userName = '他', heardFrom = '' }) {
    const u = userName || '他';
    return `写 ${A} 和 ${B} 两个人在手机上的一段私聊。这是她们俩之间的对话，${u} 不在这个对话里，也看不到。
${A} 知道【这件事】，${B} 原来不知道。这回是 ${A} 先发消息，把这件事跟 ${B} 说了。${heardFrom ? `${A} 自己也是听 ${heardFrom} 说的，她说的时候带一句是听 ${heardFrom} 说的。` : ''}

怎么写：
- 两个人各说各的话，口气照各自的档案：她怎么自称、怎么叫对方（看档案里"叫别人"那一行；没写到的，照她们的辈分和关系叫名字或者叫姐），说起 ${u} 时怎么叫他（照档案里她对 ${u} 的叫法，或者就说"他"），说话的语气和性格。${u} 的名字就是"${u}"，档案里说的小名、叫法都从这个名字来，不另起别的名字。
- 两个人打字的习惯不一样，照各自的年纪和性子定：有的人一句话打完整、带标点；有的人连着发几条短的、不打句号；有的人爱用语气词、"？？""！！""……"；年轻爱闹的会带表情符号，年长端着的少用或者不用。同一个人从头到尾是她自己那一种习惯。【她平时给 ${u} 发消息的样子】是她们各自打字的原样，照着来。
- 像在微信上打字：一条消息只说一个意思，大多数在 3 到 20 个字，最长不超过 40 个字；可以省主语、只说半句；不写动作、神态、心理和旁白，不加括号说明，不加引号。
- 一共 6 到 10 条。${A} 先开口，两三条之内说到正事，说出这件事里具体的东西（谁、在哪、说了什么、发了什么、几张照片这类），照【这件事】和【${A} 跟 ${u} 那边的原话】来，材料里没有的事不编，材料里没写的张数、钟点这些数也不编。${B} 至少追问一句，${A} 再补一两句细节。可以有人连发两三条，不必一人一条地换。
- ${B} 听了以后的反应照她的脾气和她跟 ${u} 的关系来：吃醋、嘴上骂他几句、害羞、好奇打听、自己也想要，都可以；不写成翻脸，不写成要分开、要报警、要找人算账。材料里有【卡里定下的规矩】的，她对 ${u} 什么态度、什么事上嫌弃他、${A} 和 ${B} 谁听谁的、谁对谁怎么说话，照那几条。
- 露骨的事照直说，身体部位和动作直接叫名字。
- 最后一两条落在 ${B} 打算怎么办上（去问他、去找他、也要他这样对她……照她的性子），用她自己的话说。

交回一个 JSON 对象：
{"chat":[{"from":"${A}","text":"一条消息"},{"from":"${B}","text":"一条消息"}],"gist":"一句话：${A} 跟 ${B} 说了 ${u} 的什么事（第三人称，写清是哪件事、里面最要紧的一两样）","want":"一句话：${B} 知道以后想找 ${u} 做什么、说什么（照她的脾气，第三人称，以"她"开头）"}
chat 里的 from 只能是 "${A}" 或 "${B}"，按先后排。`;
}

/** 把模型交回来的理成 { chat:[{from,text}], gist, want }；不合格返回 null。 */
export function parseChat(data, A, B, scrub = (s) => s) {
    if (!data || typeof data !== 'object') return null;
    let arr = Array.isArray(data.chat) ? data.chat : (Array.isArray(data.messages) ? data.messages : (Array.isArray(data) ? data : null));
    if (!arr) return null;
    const norm = (f) => {
        const s = String(f || '').trim();
        if (s === A || s === 'A' || (A && s && (A.includes(s) || s.includes(A)) && s.length >= 2)) return A;
        if (s === B || s === 'B' || (B && s && (B.includes(s) || s.includes(B)) && s.length >= 2)) return B;
        return '';
    };
    const chat = [];
    for (const m of arr) {
        const from = norm(m?.from ?? m?.name ?? m?.sender);
        let text = String(m?.text ?? m?.content ?? '').replace(/^[「"“]|[」"”]$/g, '').replace(/\s+/g, ' ').trim();
        text = String(scrub(text) || '').trim();
        if (!from || !text) continue;
        chat.push({ from, text: cut(text, 120) });
    }
    if (chat.length < 3 || !chat.some(m => m.from === A) || !chat.some(m => m.from === B)) return null;
    return {
        chat: chat.slice(0, 14),
        gist: cut(String(scrub(String(data.gist || '')) || '').trim(), 160),
        want: cut(String(scrub(String(data.want || '')) || '').trim(), 120),
    };
}

/** 给 ReachOut.request 的由头：她听谁说了什么、她们俩那段私聊、她想干什么；带截图的写明。 */
export function whyText({ from: A, to: B, userName = '他', event = '', gist = '', want = '', chat = [], shot = false }) {
    const u = userName || '他';
    const said = chat.map(m => `${m.from}：${m.text}`).join(' / ');
    const end = (s) => String(s || '').trim().replace(/[。.！!；;，,\s]+$/, '');
    gist = end(gist); want = end(want);
    const parts = [
        `${B} 刚听 ${A} 私下说了 ${u} 的一件事：${gist || cut(event, 120)}。`,
        event ? `（那件事本身：${cut(event, 160)}）` : '',
        said ? `她们俩私聊的原话：${cut(said, 420)}。` : '',
        want ? `${want.replace(/^她/, `${B} `)}。` : `${B} 想找 ${u} 问问这件事。`,
        shot ? `${B} 把她跟 ${A} 的这段私聊截了图，随消息一起发给 ${u}（随消息带的那张图就是这张截图），消息里说明这是她跟 ${A} 的聊天。` : `${B} 只在消息里说，没有截图。`,
        `${A} 不知道 ${B} 来找 ${u} 说了这事。`,
    ];
    return parts.filter(Boolean).join('');
}
