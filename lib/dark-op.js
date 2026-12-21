// 0.25（代理 D）：加暗格帖子的楼主做好友，在私聊里跟他要她的照片，一次 12 张。
// 12-20 用户："user可以添加暗格帖子楼主做好友，然后直接在聊天里索取更多照片，每次12张，说话方式和暗格发帖类似，
//   格式：一两句话+一张图+一两句话+一张图……"
//
// 这里放：
//   · 他的档案怎么写（generateOpProfile 让模型照他发过的帖写；opProfileText 是发消息时给模型看的那一段）；
//   · 这一回合他知道什么（turnNote：他发过谁、到第几回、每回讲了什么，全从 lib/dark-facts.js 读）；
//   · 他怎么打字（opStyle，换掉男网友那一套"缠着讨照片"的写法：他是手里有照片、拿出来显摆的那个）；
//   · 要照片的那一回合：画面由插件定（照暗格一帖 12 张的排法 pickShotSet，表情、尺度跟着她到第几回走，
//     跟他帖子里发过的、这个对话里上几批发过的尽量不重样），模型只配话；回来以后按图把话一段段对上，缺的补位（applyPhotoReply）。
// 读写的是传进来的聊天状态 cs（存档由调用的地方 State.save），这个文件不碰界面。
//
// 聊天状态里的字段：
//   cs.darkOpTurn = { [他的联系人名]: 这一回合要发的那 12 张 }   他要照片时建，下一句不是要照片就删；重新生成还用这一份
//   cs.darkOpSent = { [楼主网名]: { [她的名字]: [发过的构图编号] } }   私聊里发过的，下回挑图时避开

import { isDarkOp, opNick, womenOf, rounds, affairText, opKnowsHere } from './dark-facts.js';
import { pickShotSet, buildDarkPicTag, DARK_SET_SIZE } from './darkforum-api.js';
import { roundShort } from './dark-series.js';
import { callPhoneApi } from './phone-api.js';
import { scrub } from './robot-scrub.js';
import { cut } from './text-safe.js';
import * as NetRace from './net-race.js';   // 楼主是哪里人（v27-R）
import { isOfferAsk } from './dark-offer.js';   // 叫他发帖的话不算要照片（代号 X）

export { isDarkOp, opNick };

// ─────────────────────────────────────────────────────────────
// 他知不知道加他的这个人就是帖中女人的男人：0.26（代理 A）改成每个楼主各记一份，记在 netData.knowsHusband。
// 刚加上好友时不知道：对他来说这是暗格上看了他帖子、来要照片的同好，他照发帖时那样显摆、笑话"她男人"。
// 进了有她的群，或者他在私聊里说破并拿出凭据，就知道了（lib/dark-offer.js 的 syncKnows 改这一栏），之后档案和每回合的交代跟着换。
// OP_KNOWS_HUSBAND 留着只是新加好友时的默认值。
// 0.26 修（代号 X）：群和联系人各个聊天共用，"知道"改成按聊天记（cs.opKnows，lib/dark-facts.js 的 opKnowsHere）；没给 cs 时照旧读联系人上那一栏。
export const OP_KNOWS_HUSBAND = false;
/** 这个楼主（在这个聊天里）知不知道跟他聊天的就是她男人。 */
export const knowsHusband = (c, cs = null) => (cs ? opKnowsHere(cs, c) : !!c?.netData?.knowsHusband);
// ─────────────────────────────────────────────────────────────

const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const clean = (s, n) => cut(flat(String(s || '').replace(/[<>]/g, '')), n);

function parseJson(resp) {
    if (!resp) return null;
    try { const m = String(resp).match(/\{[\s\S]*\}/); return m ? JSON.parse(m[0]) : null; } catch { return null; }
}

/** 他发过的女人，每人一份：{ name, n, call, husband }（call / husband 是档案里记的他帖子里的叫法）。 */
function womenWithCalls(cs, c) {
    const nick = opNick(c);
    const calls = Array.isArray(c?.netData?.women) ? c.netData.women : [];
    const list = womenOf(cs, nick);
    // 帖子和摘要都没了（老聊天、别的聊天里清过）：至少留着加好友时那个女人
    if (!list.length && c?.netData?.woman) list.push({ name: c.netData.woman, n: c.netData.round || 1, rounds: [] });
    return list.map(w => {
        const k = calls.find(x => x && x.name === w.name) || {};
        return { name: w.name, n: w.n, call: clean(k.call, 20), husband: clean(k.husband, 20) };
    });
}

// ─────────────────────────── 加好友：写他的档案 ───────────────────────────

/**
 * 照他发过的帖，让模型把这个楼主写出来。
 * @param {object} p
 * @param {object} p.cs 这个聊天的手机状态
 * @param {string} p.nick 他的网名
 * @param {object} p.post 点"加好友"的那一帖
 * @param {string} p.userName
 * @param {string} [p.world] 这个世界的底子（起名、职业的习惯）
 * @param {string[]} [p.taken] 已经有人用了的名字
 * @returns {Promise<object|null>} netData（约定的字段 + 档案用的几栏）
 */
export async function generateOpProfile({ cs, nick, post, userName = '他', world = '', taken = [] }) {
    const women = womenOf(cs, nick).map(w => w.name);
    if (post?.woman && !women.includes(post.woman)) women.unshift(post.woman);
    const posts = women.map((w) => {
        const t = affairText(cs, nick, w, { max: women.length > 1 ? 1500 : 2600, each: women.length > 1 ? 500 : 900 });
        return t ? `【他发的 ${w} 的帖（帖子里不写她的名字，这里写出来是给你分清是谁）】\n${t}` : '';
    }).filter(Boolean).join('\n\n');
    // v27-R 他是哪里人：帖子上记着的（post.opRace，开这条连载时跟她同一边定的）照记着的，没有的按他发的头一个女人那一边抽（lib/net-race.js）
    const race = String(post?.opRace || '') || await NetRace.opRaceFor({ cs, nick, woman: post?.woman || '' }).catch(() => '');
    const sysMsg = `${userName} 在匿名论坛「暗格」上刷到网名「${nick}」的帖子，给他发了好友申请，他通过了。这个人在暗格上发帖显摆他玩过的女人：讲他怎么把她弄上手的、配上拍她的照片。照他发过的帖，把他这个人写出来：一个有名有姓、有自己日子的成年男人。只返回 JSON，不写别的字。
${world ? `\n这个世界的底子（起名、职业、说话的习惯照它来）：\n${clean(world, 1200)}\n` : ''}${race ? `\n${NetRace.raceLine(race, { role: 'opProfile' })}\n` : ''}
要写的栏，都从他的帖子里来；帖子里说到了的（他多大、干哪一行、在哪儿、有没有老婆）照帖子写，帖子里没说的照他讲话的样子和他讲的事推一个说得通的：
- name：真名。照这个世界的起名习惯；不跟这些名字重：${taken.slice(0, 80).join('、') || '（无）'}
- age：岁数，整数，25 到 58
- job：做什么的，一句（跟帖子里他讲的事对得上：他怎么碰上她、凭什么约得出她）
- jobTitle：职业的叫法，两到六个字
- persona：性格，两三个词
- voice：他发帖讲话的口气，一两句：粗口多不多、爱不爱显摆、爱用什么口头语和说法、讲事喜欢从哪儿讲起（照帖子里他真用过的说法写，不照抄整句）
- talk：他在手机上打字的习惯，一句：句子长短、标点、表情、语气词（跟发帖的口气是一个人）
- life：现状，两三句：住哪儿、成没成家、平时在干什么
- women：他帖子里的每个女人一项：name（上面方括号里的名字）、call（他在帖子里怎么叫她：外号、"那个少妇""那个女老师"这一类，照帖子里的说法）、husband（他在帖子里怎么叫她男人，照帖子里的说法；帖子里没提就写"她男人"）
- look：长相，英文 danbooru tag 一串，以 1boy 开头：体型、发型和发色、脸上的特征、眼睛颜色、肤色，照他的岁数和行当来，不写成美男子

人物都是成年人。
只返回 JSON：{"name":"","age":0,"job":"","jobTitle":"","persona":"","voice":"","talk":"","life":"","women":[{"name":"","call":"","husband":""}],"look":""}`;
    const prompt = `他在暗格上的网名：${nick}\n他发过的帖（每一回一行：标题、他讲的经过开头、照片、后来回来更新的）：\n${posts || clean(`${post?.title || ''}\n${post?.content || ''}`, 2400)}`;
    const resp = await callPhoneApi(prompt, sysMsg, { temperature: 0.9, maxTokens: 32000 });
    const j = parseJson(resp);
    if (!j || !j.name) return null;
    let age = parseInt(j.age, 10) || 0;
    if (age < 22 || age > 65) age = 30 + (String(j.name).length * 7) % 20;
    let look = String(j.look || '').replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim();
    if (!/hair|bald/.test(look)) look = '1boy, short hair, black hair, stubble, brown eyes';
    if (!/1boy/.test(look)) look = `1boy, ${look.replace(/1girl,?\s*/g, '')}`;
    if (race) look = NetRace.fitLook(look, race);
    const ws = (Array.isArray(j.women) ? j.women : []).filter(w => w && women.includes(String(w.name || '').trim()))
        .map(w => ({ name: String(w.name).trim(), call: clean(w.call, 20), husband: clean(w.husband, 20) }));
    const n0 = womenOf(cs, nick).find(w => w.name === post?.woman)?.n || post?.series?.n || 1;
    return {
        name: clean(j.name, 12).replace(/[（(].*$/, ''),
        nick, gender: '男', age,
        job: clean(j.job, 60), jobTitle: clean(j.jobTitle, 12), persona: clean(j.persona, 40),
        voice: clean(j.voice, 160), talk: clean(j.talk, 100), life: clean(j.life, 200),
        women: ws, woman: post?.woman || '', round: n0,
        // 联系人页"对刚加上的人的态度"那一栏
        // 刚加上好友时的默认；以后知道了由 lib/dark-offer.js 的 syncKnows 改 knowsHusband 和这一栏
        stance: OP_KNOWS_HUSBAND ? '知道你就是她男人，当着你的面显摆' : '当你是暗格上来要照片的同好，跟你显摆、一起笑话她男人',
        look, nude: '', race,
        darkOp: true, knowsHusband: OP_KNOWS_HUSBAND,
    };
}

/** 加成好友的楼主联系人（照公共说明里的约定）。 */
export function makeOpContact({ chatId, post, postId, nd, userName = '他', cs = null }) {
    const c = {
        name: nd.name, note: nd.job, title: '', net: true, netChat: chatId, hasDraw: true,
        netFrom: { platform: 'dark', postId, title: post?.title || '', nick: nd.nick },
        netData: nd,
        anchor: { prompt: nd.look }, sourceBook: [],
    };
    c.rawContent = opProfileText(c, { userName, cs });
    return c;
}

/** 他对加他的这个人是什么态度（netData.knowsHusband 管）。 */
function stanceLine(userName, women, knows = false) {
    const names = women.map(w => w.name).join('、') || '她';
    if (knows) {
        return `他知道跟他聊天的这个人就是 ${userName}——他帖子里那个"她男人"。他当着 ${userName} 的面显摆：讲他怎么玩 ${userName} 的女人、她在他手里是什么样，${userName} 要照片他就发，一边发一边笑话 ${userName}；${userName} 叫他把她发到暗格上，他乐得照办，嘴上叫 ${userName}"兄弟"，说的是"你自己送来的"这一路话。说起她他直接叫她名字或者照 ${userName} 对她的叫法，不再装不认识。`;
    }
    return `他不知道跟他聊天的这个人是谁：对他来说，这是暗格上看了他的帖、来加他要照片的一个同好，一路货色。他不知道这个人就是 ${userName}，更不知道照片里的 ${names} 就是这个人的女人，也不打听对方的底细。他照发帖时那样跟对方显摆，跟对方一起笑话她男人；对方说话护着她、生气、骂他，他只当对方是在演、在助兴，嘿嘿一笑接着说。对方在聊天里叫出她的名字，他只当对方是从照片里认出来、或者猜的，不深究。`;
}

/**
 * 他的档案（发消息时给模型看）。cs 传了就把他发过谁、到第几回带上（帖子清掉了从存下的摘要里取）。
 */
export function opProfileText(c, { userName = '他', cs = null } = {}) {
    const d = c?.netData || {};
    const women = cs ? womenWithCalls(cs, c) : (d.women || []).map(w => ({ ...w, n: 0 }));
    const wl = women.map(w => `${w.name}${w.call ? `（他帖子里叫她「${w.call}」${w.husband ? `，叫她男人「${w.husband}」` : ''}）` : (w.husband ? `（他帖子里叫她男人「${w.husband}」）` : '')}${w.n ? `：到第 ${w.n} 回了` : ''}`);
    return `【网友】${d.name || c?.name}（匿名论坛「暗格」上的网名「${d.nick || opNick(c)}」），男，${d.age} 岁，${d.race ? `${clean(d.race, 20)}，` : ''}${d.job}。
性格：${d.persona || ''}
讲话的口气（跟他在暗格上发帖一样）：${d.voice || ''}
打字的习惯：${d.talk || ''}
现状：${d.life || ''}
他是干什么的（在暗格上）：他把女人弄上手，拍了照片发到暗格上显摆，讲他怎么把她弄上手的。他发过的女人：${wl.join('；') || '（见下面）'}。他手机里存着她们的照片，比帖子里发出来的多得多。
怎么认识的：${userName} 在暗格上刷到他发的帖${c?.netFrom?.title ? `《${clean(c.netFrom.title, 40)}》` : ''}，给他发了好友申请，他点了通过。在这之前两个人没说过话。
他对跟他聊天的这个人：${stanceLine(userName, women, knowsHusband(c, cs))}
他是男人的口气：得意、下流、显摆，不撒娇，不巴结对方，也不缠着对方要照片——照片在他手里，是对方来跟他要。他跟这张卡里别的人都不认识，只认识他玩过的这几个女人。`;
}

// ─────────────────────────── 要照片 ───────────────────────────

const NO_RE = /(别|不要|不用|甭|不想)(再)?(发|看)|够了|删了/;
// 0.26 修（代号 X）：要有明白的要照片的意思才算（照片、图、发我、来几张、再发点这类）。
// 以前"看看""让我看""给我看""想看"也算，"她的名字 + 看"（"晚晴那帖你看了没"）就成了要 12 张，这几个拿掉了。
const ASK_RE = /(照片|相片|图|视频|再发|多发|发点|发些|发几|发个|发张|来张|来几张|发一组|发来|发我|发过来|来点|再来|还有(吗|么|没|没有|呢|不)|有没有.{0,4}(别的|更多|多的|新的)|接着发|继续发|全套|原图|存货|库存|私房|发她|她的(照|图)|更多|多来)/;
/** 他这句话是不是在跟楼主要照片。叫他去暗格发帖的话（lib/dark-offer.js 的 isOfferAsk）不算。 */
export function isPhotoAsk(text) {
    const t = String(text || '');
    if (!t.trim() || NO_RE.test(t) || isOfferAsk(t)) return false;
    return ASK_RE.test(t);
}
// 点了她的名字时，跟着这几样也算要她的照片（"发清棠的""晚晴的呢""书瑶来几张"）；"看"不算，"发了没""发帖""发上去"不算
const NAMED_ASK_RE = /发(?![了过帖贴上到出去完群])|来[张几点些组]|要[张几点些组]|整[张几点些组]|的呢/;

/** 话里点了他发过的哪个女人（全名、名字的后两个字、他帖子里对她的叫法），没点返回 ''。 */
function namedWoman(cs, c, text = '') {
    const t = String(text || '');
    const ws = womenWithCalls(cs, c);
    const hit = ws.find(w => t.includes(w.name))
        || ws.find(w => w.name.length >= 3 && t.includes(w.name.slice(-2)))
        || ws.find(w => w.call && w.call.length >= 2 && t.includes(w.call));
    return hit ? hit.name : '';
}

/** 这回要的是哪个女人：话里点了谁就是谁，没点就是加好友那一帖的女人。 */
export function pickWoman(cs, c, text = '') {
    const ws = womenWithCalls(cs, c);
    if (!ws.length) return '';
    const hit = namedWoman(cs, c, text);
    if (hit) return hit;
    const first = c?.netData?.woman;
    return (first && ws.some(w => w.name === first)) ? first : ws[0].name;
}

/** 这个楼主发过的、这个对话里发过的（跟她的），下回挑图时避开。 */
function usedShots(cs, nick, woman) {
    const inPosts = rounds(cs, nick, woman).flatMap(r => r.shots || []);
    const ups = (Array.isArray(cs?.darkForum) ? cs.darkForum : []).filter(p => p?.kind === 'npc' && p.author === nick && p.woman === woman)
        .flatMap(p => (p.replies || []).filter(r => r?.isUpdate).flatMap(r => r.shots || []));
    const sent = cs?.darkOpSent?.[nick]?.[woman] || [];
    return [...new Set([...inPosts, ...ups, ...sent])];
}

/**
 * 他跟楼主要照片：定好这一回合的 12 张（存进 cs.darkOpTurn[他的名字]）。不是要照片就把上一回的删掉。
 * @returns {object|null} 这一回合的那一份
 */
export function prepareTurn(cs, c, text) {
    if (!cs || !isDarkOp(c)) return null;
    if (!cs.darkOpTurn || typeof cs.darkOpTurn !== 'object') cs.darkOpTurn = {};
    // "发清棠的""晚晴的呢"：点了他发过的女人、带着发/来几张/要几张，也算要照片（单一个"看"不算；叫他发帖的话不算，代号 X）
    const t0 = String(text || '');
    const ask = isPhotoAsk(t0) || (!NO_RE.test(t0) && !isOfferAsk(t0) && !!namedWoman(cs, c, t0) && NAMED_ASK_RE.test(t0));
    if (!ask) { delete cs.darkOpTurn[c.name]; return null; }
    const nick = opNick(c);
    const woman = pickWoman(cs, c, text);
    if (!woman) { delete cs.darkOpTurn[c.name]; return null; }
    const round = Math.max(1, womenWithCalls(cs, c).find(w => w.name === woman)?.n || 1);
    const avoid = usedShots(cs, nick, woman);
    const shots = pickShotSet(DARK_SET_SIZE, avoid, { showFace: false, round });
    const stamp = Date.now().toString(36);
    const outfit = Math.random() < 0.34 ? '场合' : '平时';
    const turn = {
        woman, round, outfit, stamp, at: Date.now(), said: clean(text, 80),
        shots: shots.map(s => s.id),
        zh: shots.map(s => clean(s.zhFull || s.zh, 160)),
        tags: shots.map((s, i) => buildDarkPicTag(woman, s, `dop_${stamp}_${i + 1}`, { outfit, showFace: false })),
        fresh: shots.filter(s => !avoid.includes(s.id)).length,
    };
    cs.darkOpTurn[c.name] = turn;
    return turn;
}

/** 这个对话这一回合要不要发照片：不是暗格楼主返回 null；是的话 true / false。 */
export function photoFlag(cs, c) {
    if (!isDarkOp(c)) return null;
    return !!cs?.darkOpTurn?.[c.name];
}

// ─────────────────────────── 这一回合给模型的交代 ───────────────────────────

/** turnNotes 私聊分支里给他的那一段：他发过谁、每回讲了什么；要照片的回合加上那 12 张。 */
export function turnNote({ cs, c, userName = '他' }) {
    if (!cs || !isDarkOp(c)) return '';
    const nick = opNick(c);
    const ws = womenWithCalls(cs, c);
    const each = ws.length > 1 ? 1100 : 2000;
    const blocks = ws.map((w) => {
        const t = affairText(cs, nick, w.name, { max: each, each: ws.length > 1 ? 300 : 420 });
        const sent = (cs.darkOpSent?.[nick]?.[w.name] || []).length;
        return `### ${w.name}${w.call ? `（他帖子里叫她「${w.call}」）` : ''}：到第 ${w.n} 回了，这一回她是${roundShort(w.n)}
${t || '（帖子都清掉了，只记得发过她）'}${sent ? `\n这个对话里他已经发过她 ${Math.round(sent / DARK_SET_SIZE) || 1} 批照片了（发过的那些在上面的聊天记录里）。` : ''}`;
    });
    const parts = [`## ${c.name}（「${nick}」）在暗格上发过的，他自己的事，他都记得
下面是他在暗格上发的帖（每一回一行：标题、他讲的经过、照片、后来回来更新的）。他跟谁到了第几回、每一回在哪儿、怎么弄的她、她说过什么，聊天里提到就照这里说，不说跟这里对不上的事；帖子里讲过的事不整段再讲一遍，挑一两处说，或者说帖子里没写的细处（跟帖子对得上）。${knowsHusband(c, cs) ? '帖子里他不写她的名字；私聊里他已经知道对方就是她男人，叫她名字、照帖子里的叫法叫都行。' : '帖子里他不写她的名字，私聊里也一样，照他帖子里的叫法叫她。'}
${blocks.join('\n\n')}`];
    // 0.26（代理 A，lib/dark-offer.js）：这一回合单给他的一段（刚知道对方是她男人、对方说他是她男人却没拿凭据）
    const once = cs.darkOpOnce?.[c.name];
    if (once) parts.push(once);
    const turn = cs.darkOpTurn?.[c.name];
    // 对方叫他发帖的回合（lib/dark-offer.js 写好的那一段）：他应一句，帖子由插件另外写
    const offer = cs.darkOfferTurn?.[c.name];
    if (turn) parts.push(photoBlock(turn, c, ws, userName));
    else if (offer?.note) parts.push(offer.note);
    else parts.push(`## 这一回合
对方这一句没跟他要照片：${c.name} 只打字，不发照片、不写 pic 标签。他可以吊胃口，说手里还存着，对方开口要了再发。
要是对方这一句是叫他去暗格发帖（发哪个、写什么），他应下来要发：消息照常回（不写帖子内容），PHONE 块最后另起一行写 <DARKPOST FROM="${c.name}" WHO="帖子里发的那个女人的名字"/>，帖子由插件这就发出去、发好会出现帖子卡片：所以这一回合他不说"晚上再发""回头发"，就说这就去写。没叫他发帖就不写这一行。`);   // v28-U2：话没被认出来、楼主嘴上应了，照样发（lib/net-post.js 认这一行）
    return parts.join('\n\n');
}

function photoBlock(turn, c, ws, userName) {
    const w = ws.find(x => x.name === turn.woman) || { name: turn.woman, call: '' };
    const n = turn.tags.length;
    return `## 这一回合：他一口气发 ${n} 张 ${w.name} 的照片
对方跟他要照片。这一回合 ${c.name} 一口气发 ${n} 张 ${w.name}${w.call ? `（他帖子里叫她「${w.call}」）` : ''}的照片：都是他跟她第 ${turn.round} 回那天拍的，帖子里没发出来、存在他手机里的。照片的画面插件已经定好了，照下面的顺序一张一张发：
${turn.zh.map((z, i) => `第 ${i + 1} 张：${z}`).join('\n')}
照片里她的眼睛打着黑条，或者被手、被鸡巴挡着，或者脸没拍进去。

怎么发：
- 写 ${n} 条 SMS，一条对一张照片，照上面的顺序。每条 SMS 里先是他打的一两句话，后面紧跟一个 <pic n="几"/>，n 写这一张的号（1 到 ${n}）。pic 标签里不写 prompt，画面已经定好了。
- 每条话说的就是紧跟在后面的那一张：这张是什么时候拍的、当时在干什么、她当时什么样（说了什么、什么反应、身上怎么了）。照片里看得见的东西不说错（照上面那一张写的）。
- 口气跟他在暗格上发帖一样：得意、显摆、下流，拿她前后比，顺嘴笑话她男人一句。一条一两句，十几到四十来个字；${n} 条的开头和说法各不一样，不要条条都是"这张"开头，也不要每条都报"第几张"。
- 第 1 张之前可以先单发一条不带图的（照他自己的口气，比如叫对方等着、他去翻存货），最后一张后面可以再发一条不带图的收尾（吊胃口、问对方看够了没有）。除了这两条，每条都带一张图；${n} 张一张不少。`;
}

// ─────────────────────────── 他怎么打字 ───────────────────────────

const COUNT_WORD = { 1: '只回 1 条', 2: '回 2 条', 3: '回 3 条', 4: '连着回 4 条' };

/** 跟他私聊时末尾那一段"怎么写才像真人"（换掉男网友那一套）。count = 不发照片的回合回几条。 */
export function opStyle({ c, userName = '他', photo = false, count = 0 }) {
    const d = c?.netData || {};
    const countLine = photo ? '这一回合他发照片，条数照前面"这一回合"那一段。' : (count && COUNT_WORD[count] ? `这一回合他${COUNT_WORD[count]}文字消息，不带照片。` : '这一回合发几条看对方那句话的分量，一到四条，不带照片。');
    return `## 怎么写才像真人在发消息（这一节最要紧，逐条照做）

对面是 ${c?.name || '他'}（暗格上的「${d.nick || opNick(c)}」）：一个在暗格上发帖显摆他玩过的女人的男人。他拿着手机在打字，不是在写帖子，更不是在写小说。

**长短和条数**
- 一条消息只说一个意思。多数在 5 到 30 个字之间；讲一件得意的事可以长一点，也不超过六十个字。想说两三件事就拆成两三条发。
- ${countLine}

**口气**
- 照他在暗格上发帖的口气说话（档案里"讲话的口气""打字的习惯"）：帖子里粗口连篇的这里也粗口连篇，帖子里装淡定的这里也装淡定。他帖子里怎么叫她、怎么叫她男人，这里照着叫。
- 说口语，可以省主语、只说半句；表情、标点照他的习惯用，不是每条都带。
- 他是男人的口气：得意、显摆、下流，不撒娇，不巴结对方，不缠着对方讨照片。

**内容**
- 先接对方刚说的那句，再说自己的。对方问到她，他就显摆：讲他跟她哪一回的哪件事、她当时说了什么、什么反应、身上什么样。对方问"后来呢""现在还约吗"，他照最近那一回说，说下回打算怎么玩她。
- 下流话直白，身体部位和动作直接叫名字，不绕弯、不文艺腔。
- 说过的事不换个说法再说一遍。

**不要出现的**
- 动作、神态、心理、环境描写；书面语和小说腔，排比、打比方。
- 一回合好几条都用问句收尾。
- 把一句完整的话硬切成几条发。

**时间**
- TIME 从现在的时间往后写（现在几点写在最前面；隔了好一阵的，对方这句话前面也写着）；连着发的几条前后隔几秒到一两分钟。`;   // v28 照 U1 在 live-style.js 的改法
}

// ─────────────────────────── 回来以后：按图把话对上 ───────────────────────────

const FILL = ['这张你自己看', '再看这张', '这张我最喜欢', '接着来', '这张拍糊了点，凑合看', '还有这张', '这张够劲吧', '你品，你细品'];
const picNo = (tag) => { const m = String(tag || '').match(/\bn\s*=\s*["']?(\d{1,2})/i); return m ? parseInt(m[1], 10) : 0; };
// 模型在话前面加的号（"1.""【3】""第3张："）去掉：照片自己就排着顺序
const stripNo = (s) => String(s || '').replace(/^\s*(?:[【\[(（]\s*\d{1,2}\s*[】\])）]|\d{1,2}\s*[.、:：)）]|第\s*\d{1,2}\s*张\s*[:：])\s*/, '').trim();

/**
 * 把模型这一回合回的短信（parsed.sms 里他发的那些）按图对上：一段话对一张图，缺的补位，多出来的图拿掉。
 * 纯函数，node 能测。
 * @param {object[]} sms 他这一回合发的短信（{content, pic, time, from}），照先后
 * @param {number} n 这一回合要发几张
 * @returns {{ head: string[], caps: string[], tail: string[], filled: number, picsSeen: number }}
 */
export function alignCaptions(sms, n = DARK_SET_SIZE) {
    // 模型把话写在图后面一条（先一张图、再一条话）的：照"话跟着前面那张图"对
    const picMsgs = sms.filter(m => m.pic);
    const firstPic = sms.findIndex(m => m.pic);
    const bare = picMsgs.filter(m => !stripNo(m.content)).length;
    if (picMsgs.length >= 2 && firstPic === 0 && bare * 2 >= picMsgs.length) {
        const flipped = [];
        let cur = null;
        for (const m of sms) {
            if (m.pic) { if (cur) flipped.push(cur); cur = { ...m, content: stripNo(m.content) }; continue; }
            if (cur) cur.content = [cur.content, stripNo(m.content)].filter(Boolean).join(' ');
            else flipped.push(m);
        }
        if (cur) flipped.push(cur);
        sms = flipped;
    }
    const caps = new Array(n).fill('');
    const head = [], tail = [];
    const used = new Set();
    let pending = [];
    let seenPic = false;
    let next = 1;
    let picsSeen = 0;
    const take = (k) => {
        if (k >= 1 && k <= n && !used.has(k)) return k;
        while (next <= n && used.has(next)) next++;
        return next <= n ? next : 0;
    };
    for (const m of sms) {
        const text = stripNo(m.content);
        if (!m.pic) { if (text) pending.push(text); continue; }
        picsSeen++;
        const k = take(picNo(m.pic));
        const mine = [...pending, text].filter(Boolean);
        pending = [];
        if (!seenPic && mine.length > 1) { head.push(...mine.slice(0, -1)); mine.splice(0, mine.length - 1); }
        seenPic = true;
        if (!k) continue;        // 多写出来的图：连同配它的话一起不要（话说的是一张不存在的图）
        used.add(k);
        if (k === next) next++;
        caps[k - 1] = mine.join(' ');
    }
    if (!seenPic) {
        // 一张图都没写：一条话对一张，话比图多一条的，头一条是开场白
        const texts = pending;
        let i = 0;
        if (texts.length > n) head.push(texts[i++]);
        for (let k = 0; k < n && i < texts.length; k++) caps[k] = texts[i++];
        tail.push(...texts.slice(i));
    } else {
        tail.push(...pending);
    }
    let filled = 0;
    for (let k = 0; k < n; k++) if (!caps[k]) { caps[k] = FILL[(k + filled) % FILL.length]; filled++; }
    return { head, caps, tail, filled, picsSeen };
}

/**
 * 回来的这一回合：换成"一两句话、一张图"交替的 2n 条（前后可以各有一条不带图的）。
 * 没在要照片的回合，他发的图拿掉（普通聊天不发图）。直接改 parsed.sms。
 * @returns {null | { photo:boolean, count:number, filled:number, picsSeen:number, woman?:string }}
 */
export function applyPhotoReply(parsed, { cs, c }) {
    if (!parsed || !Array.isArray(parsed.sms) || !isDarkOp(c)) return null;
    // FROM 写成了他的网名的也算他的
    const mine = (m) => !m.me && (!m.from || m.from === c.name || m.from === opNick(c));
    const his = parsed.sms.filter(mine);
    for (const m of his) m.from = c.name;
    const others = parsed.sms.filter(m => !mine(m));
    const turn = cs?.darkOpTurn?.[c.name];
    if (!turn) {
        let dropped = 0;
        for (const m of his) if (m.pic) { m.pic = null; m.subject = ''; dropped++; }
        parsed.sms = parsed.sms.filter(m => String(m.content || '').trim() || m.pic);
        return { photo: false, count: 0, dropped };
    }
    const n = turn.tags.length;
    const a = alignCaptions(his, n);
    const t0 = his[0]?.time || '';
    const tLast = his[his.length - 1]?.time || t0;
    const say = (content, time) => ({ from: c.name, type: 'text', content: scrub(content, { me: true }), time, me: false, pic: null, subject: '' });
    const out = [];
    for (const h of a.head) out.push(say(h, t0));
    for (let k = 0; k < n; k++) {
        const time = his[Math.min(his.length - 1, Math.round(k * his.length / n))]?.time || t0;
        out.push(say(a.caps[k], time));
        out.push({ from: c.name, type: 'text', content: '', time, me: false, pic: turn.tags[k], subject: turn.woman });
    }
    for (const t of a.tail) out.push(say(t, tLast));
    parsed.sms = [...others, ...out];
    // 发过的记下来，下一批避开（重新生成还是这一份，不重记）
    if (!turn.recorded) {
        const nick = opNick(c);
        if (!cs.darkOpSent || typeof cs.darkOpSent !== 'object') cs.darkOpSent = {};
        if (!cs.darkOpSent[nick]) cs.darkOpSent[nick] = {};
        cs.darkOpSent[nick][turn.woman] = [...new Set([...(cs.darkOpSent[nick][turn.woman] || []), ...turn.shots])];
        turn.recorded = true;
    }
    return { photo: true, count: n, filled: a.filled, picsSeen: a.picsSeen, woman: turn.woman, head: a.head.length, tail: a.tail.length };
}
