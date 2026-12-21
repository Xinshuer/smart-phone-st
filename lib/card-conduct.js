// 卡里"她们怎么对他、彼此怎么排"的规矩条目（v28-U7，12-21 用户定："把我们卡里面的宠溺条目相关加进去插件里"）。
//
// 源头：手机回合、主动找他、后台写手、传话都不带预设，也不走酒馆的世界书注入，提示词是插件自己拼的。
// 原来从世界书里只挑两样：人物档案，和标题像世界观的条目（worldbook.js 的 pickWorldEntries：世界观总纲、地图、角色速览、称呼表）。
// 卡里一直开着（constant）的规则条目——〈长辈的宠溺〉〈零抗拒·绝对法则〉〈位次〉〈嫌弃模块〉〈吃醋模块〉这一类——
// 标题里带"法则""模块"，被当成"写作规则"整条丢掉了；手机上的她就只照档案里的性子回，端着的会反问、会推、会讲条件。
//
// 认法（不按哪张卡的条目名写死；对着 G:\插件\*.json 二十几张卡核过，见 st-test/v28_u7_unit.mjs）：
//   只看开着、一直生效（constant）的条目。
//   不要：画图·人名、人名_档案、人名_性格；世界观、地图、速览、称呼表（走"这个世界的底子"那一段）；
//         只管正文怎么写、怎么算的（沙盒、出文前查、写作分量、禁词、变量/MVU、状态栏、记要、猫眼、直播、暗格、偷拍、
//         聊天记录、NSFW 写法、体位、玩法、身体法则、NPC 生成、协议、模板……）。
//   要：标题像"她们怎么对他、彼此怎么排"的（宠、溺、零抗拒、顺从、绝对法则、位次、辈分、尊卑、嫌弃、吃醋、争宠、态度、对他、心在……）；
//       标题看不出来、但正文通篇在讲她对他顺从、宠他、照办、谁高谁低，又几乎不讲正文怎么写的（按每千字的词频算）。
//   排先后：讲她对他的（宠溺、零抗拒）> 谁高谁低、什么时候嫌弃（位次、辈分、嫌弃）> 吃醋争宠 > 其余；预算不够从后面的截。
//   输出时照卡里的先后排，去掉包着正文的 <标签>，{{user}} 换成他的名字。
//
// 纯函数，不 import 酒馆的东西，node 能直接跑。读世界书的那一步在 worldbook.js 的 getConductRules。

const DRAW = /^画图[·・]/;
const PERSON = /[ _·・\-—:：|｜]*(?:人物档案|角色档案|档案|性格|个性|人设)$/;
// 走"这个世界的底子"那一段的（worldbook.js 的 WORLD_TITLE 一类），和他自己的档案
const WORLDISH = /世界观|世界设定|背景设定|总纲|^world$|地图|地理|城市|地区|地点|场所|速览|人物关系|关系网|关系表|称呼|时间线|年表|境界|货币|经济|主角|玩家身份|user\s*档案/i;
// 只管正文怎么写、怎么算、某个玩法怎么走的
const WRITING = /沙盒|出文|写作|写法|写满|文风|语言风格|大白话|分量$|变量|mvu|initvar|update|状态栏|记要|猫眼|天眼|直播|暗格|偷拍|聊天记录|禁词|NSFW|nsfw|描写|词汇|词库|框架|格式|输出|协议|模板|指导|技巧|画图|生图|日历|内衣|体位|玩法|身体法则|处女|第一次|约会|蒙眼|专心|淫语|示例|范例|自查|检查|不在场|NPC\s*生成/i;
// 标题像"她们怎么对他、彼此怎么排"的，按要紧程度分三档
const TIER = [
    /(?<!争)宠|溺|零抗拒|抗拒|顺从|服从|绝对法则|核心法则|热恋|心在|忠诚|态度|对待|对他|爱慕|倾心|和她们|她们的心|女朋友|男朋友|恋人|妻子们|尺度/,
    /位次|辈分|尊卑|排位|妻妾|嫌弃|家规|规矩/,
    /吃醋|争宠|醋|对外人|关系树|关系$|名望与反应|互动|反应规则|认知反应/,
];
// 正文里讲"她对他怎样、彼此怎么排"的词，和讲"正文怎么写"的词（每千字的频率）
const ATTITUDE = /宠|溺爱|顺从|服从|照办|照做|依着|依他|包容|零抗拒|抗拒|拒绝|推拒|嫌弃|吃醋|争宠|位次|尊卑|唯唯诺诺|讨好|言听计从|热恋|疼他|护着他|迎合|黏|正妻|长幼|辈分|敬着|毕恭毕敬|心里只有|不说教|讲条件|答应|当回合就给|对\{\{user\}\}|对他/g;
const SCENE = /正文|叙述|旁白|镜头|画面|一回合只|这一段|段落|字数|出文|描写|淫叫|台词|叙事|变量|格式|输出|标签|<\w+>/g;

function density(text, re) {
    const t = String(text || '');
    return (t.match(re) || []).length / Math.max(1, t.length / 1000);
}

/**
 * 一条条目算不算"她们怎么对他"的规矩。
 * @returns {number} -1 不算；0/1/2 是标题认出来的三档；3 是标题看不出来、正文认出来的
 */
export function conductTier(entry) {
    if (!entry || entry.disable || entry.enabled === false || !entry.constant) return -1;
    const title = String(entry.comment || entry.name || '').trim();
    const content = String(entry.content || '').trim();
    if (!title || content.length < 80) return -1;
    if (DRAW.test(title) || PERSON.test(title) || WORLDISH.test(title) || WRITING.test(title)) return -1;
    for (let i = 0; i < TIER.length; i++) if (TIER[i].test(title)) return i;
    // 标题看不出来：正文通篇讲她对他怎样，几乎不讲正文怎么写
    if (density(content, ATTITUDE) >= 12 && density(content, SCENE) <= 2) return 3;
    return -1;
}

/** 去掉包着整条正文的 <标签>…</标签>（卡里常见的写法）。 */
export function unwrap(content) {
    let t = String(content || '').trim();
    const m = t.match(/^<([^<>\s/]{1,30})>\s*\n?([\s\S]*?)\n?\s*<\/\1>$/);
    if (m) t = m[2].trim();
    return t;
}

/** 截到 n 字以内的段落或句子边界。 */
function clipAt(t, n) {
    if (t.length <= n) return t;
    const cap = t.slice(0, n);
    const k = Math.max(cap.lastIndexOf('\n'), cap.lastIndexOf('。'));
    return `${(k > n * 0.5 ? cap.slice(0, k + 1) : cap).trim()}……（后面从略）`;
}

/**
 * 从一批条目里挑出这类规矩。
 * @param {object[]} entries 世界书条目（loadWorldInfo 的原样，带 comment/content/constant/disable）
 * @returns {{ uid, bookName, name, tier, order, content }[]} 照卡里的先后排
 */
export function pickConductEntries(entries) {
    const out = [];
    (entries || []).forEach((e, order) => {
        const tier = conductTier(e);
        if (tier < 0) return;
        out.push({ uid: e.uid, bookName: e._bookName || '', name: String(e.comment || e.name || '').trim(), tier, order, content: unwrap(e.content) });
    });
    return out;
}

/**
 * 拼成提示词里的一段。预算按要紧的先给：一档一档往下，每条最多 perEntry 字；放不下的截短或者不带。
 * @param {object[]} picked pickConductEntries 的结果
 * @param {object} o
 * @param {string} [o.userName] {{user}} 换成什么
 * @param {(s:string)=>string} [o.fill] 换宏的函数（酒馆的 substituteParams）；不给就只换 {{user}}
 * @param {number} [o.budget] 这一段一共最多多少字（不算标题）
 * @param {number} [o.perEntry] 一条最多多少字
 * @param {string[]} [o.skip] 已经在提示词别处带上的条目名（不重复）
 * @returns {string} 没有就返回 ''
 */
export function conductText(picked, { userName = '他', fill = null, budget = 8000, perEntry = 3000, skip = [] } = {}) {
    const skipSet = new Set(skip || []);
    const list = (picked || []).filter(p => p && p.content && !skipSet.has(p.name));
    if (!list.length) return '';
    const sub = (s) => {
        let t = String(s || '');
        if (typeof fill === 'function') { try { t = fill(t); } catch { /* 换不了就照原样 */ } }
        return t.replace(/\{\{user\}\}/gi, userName).replace(/\{\{char\}\}/gi, '她');
    };
    const byNeed = [...list].sort((a, b) => a.tier - b.tier || a.order - b.order);
    const take = new Map();
    let left = budget;
    for (const p of byNeed) {
        if (left < 300) break;
        const body = clipAt(sub(p.content), Math.min(perEntry, left));
        take.set(p, body);
        left -= body.length;
    }
    const parts = list.filter(p => take.has(p)).map(p => `【${p.name}】\n${take.get(p)}`);
    if (!parts.length) return '';
    return parts.join('\n\n');
}

/** 那一段的标题和说明（手机回合、后台写手共用）。 */
export function conductHead(userName = '他') {
    return `这张卡写正文时一直带着下面这几条规矩，手机上一样作数：她们对 ${userName} 是什么态度，${userName} 要东西、叫她们做事、叫她们去找人去叫人时她们怎么办，什么时候嫌弃他，她们之间谁高谁低、谁说了算，都照这里。后面的写法里有跟这几条对不上的，照这几条。条目里讲正文怎么写、当面的场面怎么推（叙述、动作、叫声、变量这些）的句子，手机上用不上，不管它们。`;
}
