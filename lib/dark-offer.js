// 0.26（代理 A）：暗格楼主发帖、献妻帖、两人帖、引用别的楼主。
// 用户原话："把暗格楼主加好友后进行私聊/群聊时……让楼主发新贴，以及拉他进群聊再拉几个其他女角色进入群聊让楼主发这一个或者几个女人的帖子，
//   帖子文字描述就类似于献妻NTRS这样"；"一个帖子里最多同时涉及两个女角色，超过两个则连续发多贴"；
//   "写群里的来龙去脉，晒出聊天记录……以楼主第一视角的截图"；"（已经在别的楼主那儿被发过的女人）可以，而且帖子里还要会引用别的楼主之前的帖子"。
//
// 这个文件只放不碰酒馆的东西（node 能直接 import 来测）：
//   · 他这句话是不是叫楼主发帖、发谁（isOfferAsk / womenFromText）；能发谁（offerCandidates）；几个人怎么分帖（pairUp）；
//   · 每个女人这一帖是续帖还是头一回（womanPlan）、别的楼主发过她没有（quoteFor）；
//   · 楼主知不知道对方是她男人（syncKnows，按聊天记在 cs.opKnows，读用 lib/dark-facts.js 的 opKnowsHere；
//     群和联系人各个聊天共用，只算当前这个聊天里发生过的）；
//   · 给写帖子的模型看的几段（offerHead / womanBrief / captionBrief / repliesBrief / offerMaterial）；
//   · 叫他发帖那一回合给手机回合的交代（dmOfferNote / groupOfferNote），帖子发出来以后几回合的交代（afterNote）。
// 跑起来的那一路（调模型、存帖子、截图、画图队列、记事件、把帖子卡片丢进聊天）在 lib/dark-offer-run.js。
//
// 存在聊天状态 cs 里的：
//   cs.darkOfferTurn = { [楼主联系人名 | 'group:'+群id]: { women: [名字], ask, showFace, note, at, fired } }
//       他在私聊或群里直接说"发一帖"那一回合建；手机回合的提示词读 note；回完那一回合按它发帖（fired 记下，重新生成不重发）；
//       下一句不是叫发帖就删。
//   cs.darkOpOnce = { [楼主联系人名]: 这一回合单给他的一段 }   刚知道对方是她男人、对方说是她男人却没拿凭据。下一句发出去前清掉。
//   cs.opKnows = { [楼主联系人名]: { why, at } }   这个聊天里他知道对方是她男人了（代号 X 修：以前记在联系人的 netData.knowsHusband 上，跨聊天串）
//   cs.opClaim = { [楼主联系人名]: 她的名字 }      这个聊天里对方说破了、还没拿凭据
// 帖子上加的字段（另见 lib/darkforum-api.js 的 generateOfferPost）：
//   post.offer = { by: 楼主联系人名, place: 'sms:<名>' | 'group:<群id>', ask, knows, part: [第几帖, 共几帖], fresh: [头一回的女人] }
//   post.women / post.rounds（两人帖）；post.quotes = [{ woman, nick, postId, title, n, thumb }]（引用别的楼主）；
//   post.chatShots = [{ url, w, h }]（帖子前面的聊天截图，不占 12 张）；post.husbandNick（他在暗格上的网名，帖子里说她男人在楼里）。

import { opNick, womenOf, menOf, postsBy, affairText, opKnowsHere, markOpKnows, groupHappenedHere } from './dark-facts.js';
import { lineFor, earlierFor, nextRoundFor, roundShort, seriesBriefText, seriesCaptionText, womenIn, roundIn, roundRecap } from './dark-series.js';
import { cut } from './text-safe.js';

const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => cut(flat(s), n);
const CN = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
export const cnNum = (k) => CN[k] || String(k);

// ─────────────────────────── 他这句话是不是叫楼主发帖 ───────────────────────────

const NO_RE = /(别|不要|不用|甭|不许|不准|先别|没让你)(再)?(发|更|贴|开|写)/;
const OFFER_RE = /((发|更|开|整|写|来)[^，。！？\s]{0,4}(一帖|一贴|帖子|贴子|新帖|新贴|个帖|个贴|帖|贴))|(发|挂|放|传)(到|上)?(暗格|匿名论坛|论坛|网上)|发上去|挂上去|放上去|(暗格|论坛)上?(发|更|挂)|更新一[下帖]|出(下一回|下一帖|续集|续帖)|写一帖/;
/** 他这句话是不是叫楼主发帖（"发一帖""把她俩发上去""去暗格上更一下"这一类）。 */
// 问已经发生的事（"那帖发上去了吗""发了没""发没发"）：是问，不是叫他发（Q1）。"能把她发上去吗"这种没有"了/过/没"的照旧算叫他发
const ASKED_RE = /(发|更|挂|放|传|贴)[^，。！？,.!?\s]{0,4}(了|过)[^，。！？,.!?\s]{0,4}(吗|么|嘛|没|没有|不)?\s*[?？]|(发|更|挂|放|传|贴)[^，。！？,.!?\s]{0,4}(了|过)[^，。！？,.!?\s]{0,4}(吗|么|嘛|没|没有)\s*[。！!~～…]*\s*$|(发|更|挂|放|传)[^，。！？,.!?\s]{0,4}(没|没有)\s*[?？。！!~～…]*\s*$|(发|更)没(发|更)/;
// v28-U2 原来认不出的说法："发几张上暗格""把照片发到暗格去""发出来给兄弟们看看""po上去""去暗格晒晒"
const OFFER_RE2 = /(发|挂|放|传|晒|po|贴)[^，。！？,.!?\s]{0,6}(到|上|去)(暗格|匿名论坛|网上)|(暗格|匿名论坛)[^，。！？,.!?\s]{0,4}(发|挂|晒|po|更|贴)|(发|晒|po|挂|放)[^，。！？,.!?\s]{0,6}给(大家|兄弟们|网友们?|楼里的?兄弟们?|别人)(看|瞧|欣赏|开开眼)|po(上去|一下|一帖|出来)/i;
export function isOfferAsk(text) {
    const t = String(text || '');
    if (!t.trim() || NO_RE.test(t) || ASKED_RE.test(t)) return false;
    return OFFER_RE.test(t) || OFFER_RE2.test(t);
}

// v28-U2 对方刚说过要发帖 / 问发不发、发哪个（"要不要我发上去""想看哪样先说一声，我挑着写"），他回一句短的"发吧""行""去吧"：也算叫他发
const THEY_TALKED_POST_RE = /(帖|暗格|匿名论坛|发上去|挂上去|发出去|发到|po上|晒上去|晒出来|挑着写|这就去写|写一帖)/;
const YES_RE = /^(那?你?(就|快|赶紧)?(去)?(发|更|写|挂|po|整|晒)(吧|呗|啊|呀|一帖|上去|出去|出来|吧你)?|行|好|好的|好啊|可以|去吧|快去|去|嗯|嗯嗯|对|ok|没问题|安排|写吧|整吧|搞吧|随你|你看着办|都行)\s*[!！。~～，,…]*$/i;
/**
 * 他这一句是不是接着对方刚说的发帖的话，叫他发（"发吧""行，去吧"）。theirs = 对方最近一两条消息的字。
 * 这句话本身已经是 isOfferAsk 的不用走这个。
 */
export function isOfferFollowUp(text, theirs = '') {
    const t = String(text || '').trim();
    if (!t || t.length > 12 || NO_RE.test(t) || ASKED_RE.test(t)) return false;
    if (!THEY_TALKED_POST_RE.test(String(theirs || ''))) return false;
    return YES_RE.test(t.replace(/^[，,。\s]+/, '')) || /^(去发|写|更)/.test(t);
}
/** 对方在这个私聊里最近说的一两条（给 isOfferFollowUp 用）。 */
export function theirLast(msgs = [], k = 2) {
    const out = [];
    for (let i = (msgs || []).length - 1; i >= 0 && out.length < k; i--) {
        const m = msgs[i];
        if (!m) continue;
        if (m.me) { if (out.length) break; continue; }
        if (m.content) out.push(String(m.content));
    }
    return out.reverse().join(' ');
}

/**
 * 话里点了谁（全名、三个字的名字的后两个字、楼主帖子里对她的叫法）。没点名时：
 * "她俩/两个"取前两个，"她们/都/全"取全部，别的返回 []（由调用的地方定默认）。
 * @param {{name:string, call?:string}[]} cands 排好先后的候选
 */
export function womenFromText(text, cands = []) {
    const t = String(text || '');
    const hit = cands.filter(w => t.includes(w.name) || (w.name.length >= 3 && t.includes(w.name.slice(-2))) || (w.call && w.call.length >= 2 && t.includes(w.call)));
    if (hit.length) return hit.map(w => w.name);
    if (/(她俩|她们俩|俩|两个|两人)/.test(t)) return cands.slice(0, 2).map(w => w.name);
    // "都/全/一起"要跟着发、挂这类字才算全发（"让兄弟们都看看"里的"都"不算）
    if (/(她们|全部|所有|(都|全|一起|一块)[^，。！？,.!?\s]{0,3}(发|挂|放|传|贴|上))/.test(t)) return cands.map(w => w.name);
    return [];
}

// ─────────────────────────── 能发谁 ───────────────────────────

/**
 * 叫这个楼主发帖时能选的女人：他发过的，和跟他在同一个群里的固定女角色（groupId 给了就只算那个群的）。
 * @param {object} p
 * @param {object} p.c 楼主联系人
 * @param {object} p.cs
 * @param {{id:string, name:string, members:{name:string, contact:object}[]}[]} p.groups 这个聊天里的群（成员是作数的）
 * @param {string} [p.groupId] 从哪个群点开的
 * @returns {{name:string, n:number, fresh:boolean, inGroup:boolean, others:string[], call:string}[]} 先后：这个群里的（他发过的在前），再是他发过的别的
 */
export function offerCandidates({ c, cs, groups = [], groupId = '' }) {
    const nick = opNick(c);
    const his = womenOf(cs, nick);
    const calls = Array.isArray(c?.netData?.women) ? c.netData.women : [];
    const withOp = groups.filter(g => (!groupId || g.id === groupId) && g.members.some(m => m.name === c.name));
    const inGroup = [];
    for (const g of withOp) for (const m of g.members) if (m.contact && !m.contact.net && !inGroup.includes(m.name)) inGroup.push(m.name);
    const names = [];
    const push = (n) => { if (n && !names.includes(n)) names.push(n); };
    if (groupId) { inGroup.filter(n => his.some(w => w.name === n)).forEach(push); inGroup.forEach(push); his.forEach(w => push(w.name)); }
    else { his.forEach(w => push(w.name)); inGroup.forEach(push); }
    return names.map((name) => {
        const line = lineFor(cs, name, nick);
        const n = line ? line.n : (his.find(w => w.name === name)?.n || 0);
        return {
            name, n, fresh: !n, inGroup: inGroup.includes(name),
            others: menOf(cs, name).map(m => m.nick).filter(x => x !== nick),
            call: clip(calls.find(x => x?.name === name)?.call, 20),
        };
    });
}

/** 几个人分帖：一帖最多两个，同家族的优先凑一帖（familyOf(name) → 家族名或 ''）。 */
export function pairUp(names = [], familyOf = () => '') {
    const left = [...names];
    const out = [];
    while (left.length) {
        const a = left.shift();
        if (!left.length) { out.push([a]); break; }
        const fa = familyOf(a);
        let j = fa ? left.findIndex(b => familyOf(b) === fa) : -1;
        if (j < 0) j = 0;
        out.push([a, left.splice(j, 1)[0]]);
    }
    return out;
}

// ─────────────────────────── 每个女人这一帖是什么 ───────────────────────────

/** 别的楼主发过她的：最近那一帖（引用卡片用）。picUrl(tag) → 画好的地址或 ''。 */
export function quoteFor(cs, woman, nick, picUrl = () => '') {
    const others = menOf(cs, woman).filter(m => m.nick !== nick);
    if (!others.length) return null;
    // 最近发她的那个楼主：帖子还在的按帖子先后，都清掉了取回数最多的
    const live = (Array.isArray(cs?.darkForum) ? cs.darkForum : []).filter(p => p?.kind === 'npc' && p.author !== nick && womenIn(p).includes(woman));
    const post = live[live.length - 1] || null;
    const man = post ? others.find(m => m.nick === post.author) || others[0] : others.slice().sort((a, b) => b.n - a.n)[0];
    const r = post ? roundRecap(post, woman) : (man.rounds || []).slice(-1)[0] || {};
    const imgs = Array.isArray(post?.images) ? post.images : [];
    const thumb = imgs.map(x => (/^(https?:|\/|data:image)/i.test(String(x)) ? x : picUrl(x))).find(Boolean) || '';
    return {
        woman, nick: man.nick, n: post ? roundIn(post, woman) : man.n, postId: post?.id || '',
        title: clip(post?.title || r.title, 50), gist: clip(post?.content || r.caption, 160), thumb,
    };
}

/**
 * 这个楼主发她这一帖：第几回、前几回、是不是头一回（献妻帖）、别的楼主发过没有。
 * @returns {{ name, round, fresh, earlier, quote, avoid }}
 */
export function womanPlan(cs, name, nick, picUrl) {
    const round = nextRoundFor(cs, name, nick);
    const earlier = round > 1 ? earlierFor(cs, name, nick) : [];
    const avoid = earlier.slice(-3).flatMap(p => p.shots || []).filter(Boolean);
    return { name, round, fresh: round === 1, earlier, quote: quoteFor(cs, name, nick, picUrl), avoid };
}

// ─────────────────────────── 楼主知不知道对方是她男人 ───────────────────────────

const CLAIM_RE = /(我(就)?是(她|这女的|那女的|[一-龥]{2,4})的?(老公|男人|丈夫|爱人|对象))|((她|这女的|那女的|照片里的|你发的|[一-龥]{2,4})(就)?是我(老婆|媳妇|妻子|女人|爱人|对象|老妈|妈|娘|女儿|姐|妹))|我(老婆|媳妇)/;
// 只有她男人才知道的事：她身上看不见的地方、家里的事、她的证件和单位
const SECRET_RE = /(痣|胎记|纹身|疤|生日|小名|乳名|身份证|工作证|单位|结婚|婚礼|孩子|我们家|她家|老家|睡衣|内裤|罩杯|怕痒|敏感|左边|右边|腰上|屁股上|奶子上|大腿根)/;

/** 他在私聊里发过照片没有（他发的图、转来的聊天记录里的图）。 */
function sentImage(msgs = []) {
    return msgs.some(m => m?.me && (m.pic || (Array.isArray(m.images) && m.images.length) || (m.relay?.items || []).some(it => it?.kind === 'image')));
}

/**
 * 看这个楼主该不该知道对方就是她男人；该知道了就记下（cs.opKnows[c.name]，联系人上只改 stance 那一栏给界面看），
 * 这一回合要单给他的话放进 cs.darkOpOnce[c.name]（每回调先清掉上一回合的）。
 * 两条路：① 他跟一个固定女角色在同一个群里，而且是这个聊天里的事（这个聊天里把他拉进的群，或者这个群在这个聊天里有过消息）；
 *         ② 私聊里说破（"她是我老婆"这类）并拿出凭据：在这个私聊里发过照片，或者这句话里说了她的名字和只有她男人才知道的事。
 *            说破了没凭据：这一回合他不信，叫对方拿凭据；下回再拿出凭据就算数。
 * @param {object} p
 * @param {object} p.c 楼主联系人（直接改它；存档由调用的地方做）
 * @param {object} p.cs
 * @param {{id:string, name:string, members:{name:string, contact:object}[]}[]} [p.groups]
 * @param {string} [p.text] 他这一回合在私聊里发的话（群里调的时候不给）
 * @param {string} [p.userName]
 * @returns {{ changed:boolean, why:string }}
 */
export function syncKnows({ c, cs, groups = [], text = null, userName = '他' }) {
    if (!c?.netData || !cs) return { changed: false, why: '' };
    if (!cs.darkOpOnce || typeof cs.darkOpOnce !== 'object') cs.darkOpOnce = {};
    if (text !== null) delete cs.darkOpOnce[c.name];
    // 按聊天记（lib/dark-facts.js 的 opKnowsHere）：群、联系人各个聊天共用，只算这个聊天里发生过的
    if (opKnowsHere(cs, c)) return { changed: false, why: '' };
    const set = (why) => {
        markOpKnows(cs, c, why);
        c.netData.knowsWhy = why;
        c.netData.stance = '知道你就是她男人，当着你的面显摆';
        return { changed: true, why };
    };
    if (!cs.opClaim || typeof cs.opClaim !== 'object') cs.opClaim = {};
    // 群要是这个聊天里的事：这个聊天里把他拉进了这个群，或者这个群在这个聊天里有过消息
    const g = groups.find(x => x.members.some(m => m.name === c.name) && x.members.some(m => m.contact && !m.contact.net) && groupHappenedHere(cs, x, c.name));
    if (g) {
        const ws = g.members.filter(m => m.contact && !m.contact.net).map(m => m.name);
        return set(`跟 ${ws.join('、')} 进了同一个群「${g.name}」`);
    }
    const t = String(text || '');
    if (!t) return { changed: false, why: '' };
    const msgs = cs.threads?.[c.name] || [];
    const his = womenOf(cs, opNick(c)).map(w => w.name);
    const claimNow = CLAIM_RE.test(t);
    const claimed = claimNow || !!cs.opClaim[c.name];
    if (!claimed) return { changed: false, why: '' };
    const woman = his.find(n => t.includes(n) || (n.length >= 3 && t.includes(n.slice(-2)))) || cs.opClaim[c.name] || his[0] || '她';
    const proof = sentImage(msgs) ? '在私聊里发了她的照片'
        : (his.some(n => t.includes(n) || (n.length >= 3 && t.includes(n.slice(-2)))) && SECRET_RE.test(t)) ? '说出了她的名字和只有她男人才知道的事' : '';
    if (proof) {
        delete cs.opClaim[c.name];
        const r = set(`在私聊里说他就是 ${woman} 的男人，${proof}`);
        cs.darkOpOnce[c.name] = `## 这一回合：${c.name} 刚弄明白对方是谁
对方说他就是 ${woman} 的男人，还${proof}。${c.name} 信了：先愣一下（骂一句或者嘿嘿一笑），接着更来劲：当着她男人的面显摆，问他看着自己的女人被玩是什么滋味、是不是专门来要照片看的、要不要听细节；不怕他、不道歉、不删帖，也不慌着撇清。从这一回合起他知道对方就是她男人，说话照"他对跟他聊天的这个人"那一段里知道以后的口气。`;
        return r;
    }
    if (claimNow) {
        cs.opClaim[c.name] = woman;
        cs.darkOpOnce[c.name] = `## 这一回合：对方说他是 ${woman} 的男人，可没拿出凭据
对方这一句说他就是 ${woman} 的男人。他没发过她的照片，也没说出只有她男人才知道的事，${c.name} 不信：嘿嘿笑他、当他是在演、在助兴，叫他拿凭据出来（发一张她的照片，或者说件只有她男人才知道的事，比如她身上哪儿有颗痣），照旧当他是暗格上的同好。`;
    }
    return { changed: false, why: '' };
}

// ─────────────────────────── 给写帖子的模型看的几段 ───────────────────────────

/**
 * 这一帖是什么帖：口气、两人帖、几帖连发、截图、引用别的楼主、他的要求。
 * @param {object} p
 * @param {string} p.nick 楼主网名
 * @param {string} p.userName
 * @param {string} p.userNick 他在暗格上的网名
 * @param {boolean} p.knows 楼主知道他是她男人
 * @param {ReturnType<typeof womanPlan>[]} p.plans
 * @param {number} p.k 第几帖（1 起）
 * @param {number} p.m 一共几帖
 * @param {object|null} p.prev 上一帖（连发时）
 * @param {string} p.ask 他的要求（一句）
 * @param {boolean} p.wantShots 有聊天记录可截
 * @param {string} p.where 他在哪儿叫楼主发的（'私聊' 或 '群「…」'）
 */
// before：他前面应要求发过的帖（post.offer 有的，从早到晚，最近几帖）
export function offerHead({ nick, userName = '他', userNick = '', knows = false, plans = [], k = 1, m = 1, prev = null, ask = '', wantShots = false, where = '私聊', before = [] }) {
    const U = userName;
    const names = plans.map(p => p.name);
    const lines = [];
    lines.push(`这一帖：
- 发帖的是网名「${nick}」的男人：他玩了照片里的女人，拍了照发上来。这一帖是他应人要求发的。这是匿名论坛：他在帖子里只说"我"或者用网名，不写自己的真名和姓（材料里聊天记录上他的名字是给你看的，帖子里不出现）。`);
    if (knows) {
        lines.push(`- 这一帖是她男人亲手送来的：${U}${userNick ? `（在这个论坛的网名是「${userNick}」）` : ''}就是照片里${names.length > 1 ? '这两个女人' : '这个女人'}的男人，是他自己把人送到楼主手上、又在${where}里叫楼主发这一帖的。楼主的口气从平常"笑话她男人"换成"这兄弟亲手把人送来"：讲她男人怎么把她交出来的、怎么交代的，又得意又看不起这兄弟，叫他"这兄弟""绿帽兄弟"这一类，不写他的真名。她男人不是被瞒着的，帖子里不写"她男人不知道"。${userNick ? `可以说她男人就在楼里看着（就是「${userNick}」），叫楼里的兄弟冲着他起哄。` : ''}`);
    } else {
        lines.push(`- 有个看帖的兄弟私信找他，点名要看${names.join('、')}这一回。帖子开头提一句是应私信发的（不写那人是谁）；他照平常发帖的口气拿她那个绿帽男人开涮（她男人是谁他不知道）。`);
    }
    if (ask) lines.push(`- 要他发帖的人提的要求：「${clip(ask, 120)}」。照着兑现：要求里说要写的、要看的，帖子里写到，说明是有人点名要的。`);
    if (names.length > 1) {
        lines.push(`- 这一帖一次发两个女人：${names.join('和')}（各自跟楼主到第几回、各自怎么写见下面她那一段）。正文两个人都讲，先讲谁、怎么穿插你定；两个人要是一起来的（同一个群里送来的、同一天约出来的），就讲成一回事。两个人在帖子里都不写名字，用他帖子里对她们的叫法分开（照行当和样子起叫法，比如"那个当老师的""那个女老板"这一类），别把两个人的事写串了。`);
    }
    if (m > 1) {
        const prevWomen = prev ? womenIn(prev).filter(w => !names.includes(w)) : [];
        lines.push(`- 这是他连着发的第 ${k} 帖（一共 ${m} 帖，一帖一两个女人）：这一帖发的只有${names.join('和')}，标题照这一帖的${names.length > 1 ? '两个人' : '她'}起（只点${names.length > 1 ? '她们' : '她'}的行当），末尾带（${cnNum(k)}），不跟上一帖的标题一样。${k > 1 && prev
            ? `开头一句接上一帖（上一帖是《${clip(prev.title, 40)}》${prevWomen.length ? `，发的是另外${prevWomen.length > 1 ? '两个' : '一个'}，这一帖不再写${prevWomen.length > 1 ? '她们' : '她'}` : ''}），接着就讲这一帖的${names.length > 1 ? '两个人' : '她'}；上一帖里的句子不再用。`
            : `开头说一句这回一口气发 ${m} 帖、后面几帖接着来。`}`);
    } else {
        lines.push('- 这回就发这一帖：标题不带（一）（上）这类连发的标号。');
    }
    // 名字：聊天记录里的话带着真名，帖子里引原话时换掉
    lines.push(`- 引聊天记录里的原话时，话里出现的真名（她们的名字、她男人的名字和她对他的昵称、楼主自己的名字）换成他帖子里的叫法（"这兄弟""那个女老板""我"这一类），别的字照原话。`);
    if (before.length) {
        const done = [...new Set(before.flatMap(p => p.offer?.shotRanges || []).map(r => `${r.src === 'dm' ? '私聊' : '群聊'} ${r.from}-${r.to}`))];
        lines.push(`- 他前面已经应要求发过这几帖（楼里的人都看过）：${before.map(p => `《${clip(p.title, 30)}》（发的是${womenIn(p).map(w => `${w}第 ${roundIn(p, w)} 回`).join('、')}；开头：${clip(p.content, 70)}）`).join('；')}。这一帖发的是${names.map(n => `${n}（第 ${plans.find(p => p.name === n)?.round || 1} 回）`).join('、')}：标题和正文照这一帖的人和回数写，不照前面那几帖的标题改。
  群里的来龙去脉（他怎么被拉进群、群里头几句话）前面那几帖已经讲过：这一帖只用一两句带过，接着讲那以后群里、私聊里新说的话（材料里编号靠后的那几条）和这一回新发生的事。前面那几帖里的整句话（开头、收尾、笑她男人的那几句、他介绍自己的那句）这一帖都不再用，换别的说法。${done.length ? `这几段聊天前面已经截过图：${done.join('、')}，这回截别的。` : ''}`);
    }
    if (wantShots) {
        lines.push(`- 截图：帖子最前面放 2 到 4 张他手机上的聊天截图（插件照你在 shots 里给的编号画，不占照片的数，你不用描述截图长什么样）。材料里有带编号的聊天记录，挑这几处截：${knows ? '他被拉进群的时候、她男人把她交给他或者叫他发帖的那几句、她当时的反应' : '那个兄弟私信找他、点名要看的那几句'}。正文讲到这一段时点一句"看截图一""看截图二"（截图用一二三数，照片才说"第 N 张"，两样别混），引的话跟截图里的原话对得上。`);
    }
    const qs = plans.filter(p => p.quote);
    if (qs.length) {
        lines.push(`- 引用别的楼主：${qs.map(p => `${p.name}在别的楼主那儿也被发过：「${p.quote.nick}」发过她 ${p.quote.n} 回，最近一帖《${p.quote.title}》（讲的是：${clip(p.quote.gist, 100)}）`).join('；')}。帖子里放一张引用卡片（界面自己画，你不用写链接），正文里提一句那一帖：说楼里有兄弟认出来了、就是那个楼主发过的那个女人，拿那一帖里她的样子跟这回比；一两句就够，不整段复述那一帖。`);
    }
    return lines.join('\n');
}

/**
 * 一个女人的那一段（拿到她那一组照片以后写）。
 * @param {ReturnType<typeof womanPlan>} plan
 * @param {object} o
 * @param {object[]} o.shots 她这一组照片
 * @param {number} o.offset 她这一组在全帖里从第几张起（0 起）
 * @param {string} o.nick 楼主网名
 * @param {string} o.userName
 * @param {boolean} o.knows
 * @param {boolean} o.hasGroup 有群聊记录
 * @param {{spot:string, touch:string, after:string}|null} o.hook 头一回现抽的那一下（lib/dark-story.js）
 */
export function womanBrief(plan, { shots = [], offset = 0, nick, userName = '他', knows = false, hasGroup = false, hook = null }) {
    const U = userName;
    if (!plan.fresh) {
        // 续帖：照 dark-series 的台阶接着写（照片号照全帖的号：前面空出 offset 张）
        const padded = [...new Array(offset).fill(null), ...shots];
        return `${seriesBriefText({ poster: nick, n: plan.round }, plan.earlier, { shots: padded })}
这一回是有人叫他发的：${knows ? `是她男人 ${U} 叫的。她这一回照上面"这一回她是这样"写，另外她知道是她男人把她送来、叫楼主拍了发帖的：嘴上嗔她男人、骂楼主，照做不误。` : '是一个看帖的兄弟私信点名要看的，帖子开头提一句。'}`;
    }
    const h = hook || { spot: '屁股', touch: '我手往她屁股上一兜，狠狠捏了一把', after: '腿一软靠在我身上，被我带进了最近的酒店' };
    return `
她跟楼主「${nick}」这是头一回。这一回的由头跟别的帖"在外面碰上、随手摸一下"不一样：是她男人 ${U} 把她送来的。
- 来龙去脉：${hasGroup
        ? `${U} 拉了一个群，把楼主和她拉了进去（群里的话在材料"群聊记录"里，带编号）。照群里真说过的写：楼主是怎么被拉进去的、${U} 在群里怎么说的（怎么把她交给楼主、叫楼主怎么弄她、叫楼主发帖）、她在群里什么反应、说了什么。她在群里的原话可以原样引一两句，放中文引号里；群里没说过的话不当成她在群里说的。`
        : `${U} 把她送到楼主手上（怎么约的，照材料里私聊记录说过的写）。`}
- 线下那一回（群里没说的你现编，跟群里说过的对得上：约在哪儿、哪天几点、她男人怎么交代她的）：她是听她男人的话来的。来的时候嘴上嫌弃、嗔怒，骂楼主，也嗔她男人，可人来了，叫她做的都做了，不是被逼的。她的身子比常人敏感得多：见面以后楼主随手摸了她的${h.spot}（他是这么摸的：「${h.touch}」，换成你自己的话），就那一下她当场高潮、腿软，下面湿透；他接着把她带走（照「${h.after}」这个意思，换成那个场合边上真有的地方）干了她。没有喝酒、下药这类事，帖子里也不用提。
- 这是她跟这个楼主的头一回：照片里她的表情照上面"表情"那一句走（嫌弃的那一档）；她到了这一步：${roundShort(1)}。`;
}

/** caption 怎么写。 */
export function captionBrief({ plans = [], nick, userName = '他', knows = false, ask = '' }) {
    const U = userName;
    if (plans.length === 1 && !plans[0].fresh) {
        return `${seriesCaptionText({ poster: nick, n: plans[0].round })}
  · 另外：开头一两句里说这一帖是应谁的要求发的（${knows ? `她男人亲口叫我发的，这兄弟${ask ? `还点名要：${clip(ask, 60)}` : '还在等着看'}` : '有兄弟私信点名要看'}）。`;
    }
    const two = plans.length > 1;
    return `楼主自己写的长帖正文，楼主就是"我"。写成字符串数组，一段一个，${two ? '9 到 12 段，合起来 1400 到 2200 字' : '7 到 10 段，合起来 1000 到 1600 字'}。（卡里如果说"配文一两句"，那是正文里扫一眼时的写法；这里写的是帖子原文，照这里写。）
  · 开头一两段：这一帖是怎么来的。${knows ? `她男人怎么找上我、怎么拉的群、怎么把她交给我、怎么叫我发帖（照群聊记录写，点一句"看截图"），她当时在群里什么反应，引她一两句原话。` : '有兄弟私信点名要看。'}
  · 中间：${two ? '两个人' : '她'}那一回的经过，照上面${two ? '各人' : '她'}那一段写（续的照续的写，头一回的照头一回写）。她随手被摸一下就当场高潮的那一下（头一回的才有）要写出来；然后怎么干的，照照片的顺序讲，讲到那一下点一句"看第 N 张"，整帖照片号最多出现${two ? '六' : '五'}回，别一张一张挨着解说。${two ? '照片里有两个人同框的那几张，讲成两个人一起伺候我的那一段（谁在上面、谁在下面、两个人怎么互相看、说了什么）。' : ''}${two ? '两个人' : '她'}在床上的原话至少四五句。
  · 拿她男人说事：${knows ? '这兄弟自己把人送来、还叫我发，我怎么笑他；她怎么嗔她男人。' : '我笑她那个绿帽男人（他不知道是谁）。'}说到她男人只说"她老公""她男人""这兄弟"，不写名字。她的名字和姓、外人给她起的外号、她公司和上班住的地方的名字都不写，只点行当。
  · 口气是真人在论坛上跟兄弟们吹牛的长帖：第一人称，口语、短句，粗话照用；只讲她说了什么、做了什么，不分析她心里怎么想，不打比方。
  · 最后一两句收尾：说下回还约，或者她男人又发消息来了，或者问兄弟们下回想看什么，只挑一样。`;
}

/** replies 怎么写。 */
export function repliesBrief({ plans = [], knows = false, userNick = '' }) {
    const q = plans.map(p => p.quote).filter(Boolean)[0];
    const cont = plans.some(p => !p.fresh);
    return `8 条左右回复。一条两到四句，夹一两条只有几个字的；每条换一个人的口气；有人盯着其中某一张说（"第三张那个……"），有两三条接着楼主讲的经过里的一处说${knows && userNick ? `；有两三条冲着她男人（网名「${userNick}」，他就在楼里）起哄：笑他、问他看着是什么滋味、叫他下回再送、问他自己上过没有` : ''}${q ? `；有一条是「${q.nick}」本人回的：他看出这就是他发过的那个女人，口气照他自己发帖那样，拿他那回跟这回比` : ''}${cont ? '；追连载的老面孔拿她跟前几回比' : ''}；网名不重样`;
}

/** 给模型看的材料：带编号的群聊、私聊记录，上一帖，别的楼主那一帖。 */
export function offerMaterial({ groupName = '', groupText = '', dmName = '', dmText = '', prev = null, plans = [] }) {
    const parts = [];
    if (groupText) parts.push(`【群聊记录：群「${groupName}」，方括号里是编号；"${'他'}"那边的话在截图里会在右边】\n${groupText}`);
    if (dmText) parts.push(`【私聊记录：楼主跟${dmName ? ` ${dmName} ` : '对方'}的私聊，方括号里是编号】\n${dmText}`);
    // 上一帖只给开头（12-20 实测：给九百字，第三帖照着上一帖的两个人和句子又写了一遍）
    if (prev) parts.push(`【上一帖（连发的前一帖，发的是 ${womenIn(prev).length} 个人，这一帖不再写她们）】《${clip(prev.title, 50)}》\n${clip(prev.content, 200)}`);
    for (const p of plans) if (p.quote) parts.push(`【别的楼主「${p.quote.nick}」发 ${p.name} 的那一帖】《${p.quote.title}》（第 ${p.quote.n} 回）\n${p.quote.gist}`);
    return parts.join('\n\n');
}

// ─────────────────────────── 叫他发帖那一回合（手机回合的提示词） ───────────────────────────

/** 私聊里他叫楼主发帖：这一回合楼主怎么回。 */
export function dmOfferNote({ c, women = [], ask = '', userName = '他', knows = false }) {
    const ws = women.join('、') || '她';
    return `## 这一回合：对方叫他把 ${ws} 发到暗格上
对方这一句是叫 ${c.name} 发帖：把 ${ws}${women.length > 1 ? `${women.length > 2 ? '连着发几帖（一帖最多两个）' : '发成一帖'}` : ''}发到暗格上${ask ? `（对方的原话：「${clip(ask, 80)}」）` : ''}。
- ${c.name} 这一回合只回一两条：应下来，照他的口气（得意、嘿嘿、说这就去写、问一句想看哪样也行）${knows ? `；他知道对方就是她男人，顺嘴笑话 ${userName} 一句（自己的女人还催着别人发帖）` : ''}。
- 不在聊天里写帖子的内容，不发照片、不写 pic 标签。帖子插件另外写，这一回合回完以后会出现在聊天里（一张帖子卡片），他不用说"链接在这"。`;
}

/** 群里他叫楼主发帖：这一回合群里怎么回。members 群里作数的成员名字。 */
export function groupOfferNote({ op, women = [], ask = '', userName = '他', members = [] }) {
    const U = userName;
    const ws = women.join('、') || '她';
    const here = women.filter(w => members.includes(w));
    const others = members.filter(n => n !== op && !women.includes(n));
    return `## 这一回合：${U} 在群里叫 ${op} 把 ${ws} 发到暗格上
${U} 这一句是叫 ${op} 发帖${ask ? `（原话：「${clip(ask, 80)}」）` : ''}。帖子插件另外写，这一回合回完以后会出现在群里（一张帖子卡片）。
- ${op}：应下来，一两条，照他发帖的口气，得意；可以当着她们的面说打算怎么写、拿 ${U} 开涮（"兄弟你自己送来的"这一路）。不在群里写帖子的内容，不发照片、不写 pic 标签。${here.length ? `
- ${here.join('、')}：看着 ${U} 叫他去发帖，知道了自己要被发到暗格上。又羞又恼：嘴上骂 ${op}、嗔 ${U}，问他们怎么能这样；可照旧由着他们，不哭、不跟 ${U} 翻脸、不求他们别发（照卡里她对 ${U} 的口径：嫌弃嗔怒，照做）。她跟 ${op} 到了哪一步，口气照上面"群里的暗格楼主"那一段。` : ''}${others.length ? `
- ${others.join('、')}：照各自的性子反应（吃惊、起哄、骂 ${op}、看热闹），知道的只有群里说出来的。` : ''}
- 这一回合谁都不发照片。`;
}

/** 帖子发出来以后几回合里的交代（threadNotes 用）。 */
export function afterNote({ op, posts = [], userName = '他', inGroup = false, members = [] }) {
    const list = posts.map(p => `《${clip(p.title, 30)}》（${womenIn(p).join('、')}）`).join('、');
    const here = [...new Set(posts.flatMap(womenIn))].filter(w => members.includes(w));
    return `## 刚才的事：${op} 在暗格上发了帖
${op} 应 ${userName} 的要求，在暗格上发了 ${list}，帖子卡片${inGroup ? '在群里，群里的人都看见了' : '在这个聊天里'}。${op} 记得自己帖子里写了什么，提到就照帖子说。${here.length ? `${here.join('、')} 知道自己被发上去了：又羞又恼，嘴上骂，照旧由着他们。` : ''}`;
}

/**
 * 帖子里还漏出来的真名换掉（提示词里说了，模型引群里原话时偶尔还会带出来）：
 * 楼主的真名 → 他的网名，他（手机主人）的名字 → "这兄弟"，她们的名字 → 楼主帖子里的叫法（没有就"她"）。只换知道的这几个。
 * @param {object} post 改它的 title / content / photoNote / replies
 * @param {Object<string,string>} map { 真名: 换成什么 }
 */
export function scrubNames(post, map = {}) {
    const pairs = Object.entries(map).filter(([a, b]) => a && a.length >= 2 && b !== undefined).sort((x, y) => y[0].length - x[0].length);
    const fix = (s) => { let t = String(s || ''); for (const [a, b] of pairs) t = t.split(a).join(b); return t; };
    post.title = fix(post.title);
    post.content = fix(post.content);
    post.photoNote = fix(post.photoNote);
    for (const r of (post.replies || [])) r.content = fix(r.content);
    return post;
}

/** 聊天里别人对他的昵称（"鑫宝""阿鑫""鑫哥"这类：拿他名字里的字拼的、在记录里真出现过的）。 */
export function petNamesOf(cs, userName = '') {
    const chars = [...String(userName || '')].filter(ch => /[一-龥]/.test(ch) && !'阿小老'.includes(ch));
    if (!chars.length) return [];
    const texts = [];
    for (const list of [...Object.values(cs?.groupThreads || {}), ...Object.values(cs?.threads || {})]) for (const m of (list || [])) if (!m?.me && m?.content) texts.push(String(m.content));
    const all = texts.join('\n');
    const out = new Set();
    for (const ch of chars) {
        for (const re of [new RegExp(`${ch}(宝宝|宝|哥哥|哥|儿)`, 'g'), new RegExp(`(小|阿|老)${ch}`, 'g'), new RegExp(`${ch}${ch}`, 'g')]) for (const m of all.matchAll(re)) out.add(m[0]);
    }
    return [...out].filter(x => x !== userName);
}

/** pic 标签里写的是谁（SUBJECT）；两人帖每张图各画各的人用。 */
export function subjectOfTag(tag) {
    const m = String(tag || '').match(/\bSUBJECT\s*=\s*["']([^"']+)["']/);
    return m ? m[1] : '';
}

/** 记事件用的一句（Journal.log 的 text）。 */
export function journalText({ userName = '他', op, nick, post, where = '' }) {
    const ws = womenIn(post).join('、');
    return `${userName} ${where ? `在${where}里` : ''}叫 ${op}（暗格上的「${nick}」）把 ${ws} 发到了暗格（匿名论坛）上：帖子《${clip(post.title, 30)}》，${ws} 各是他跟她的第 ${womenIn(post).map(w => roundIn(post, w)).join('、')} 回`;
}

export { affairText, postsBy };
