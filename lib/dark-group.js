// 暗格楼主进群（0.25，代理 E）：把加了好友的暗格楼主和他帖里的女人（也能再拉别的女角色）拉进一个群。
// 群聊回合里谁知道什么都在这里写：
//   · 帖中女人：知道自己被这个男人操过几回、每回大概怎么回事、现在到了哪一步（照 dark-facts 的 affairText 和回数，
//     回数对应的样子照 dark-series 的台阶：嫌弃 → 顺从 → 讨好 → 谄媚）。她一见是他就知道是他，不装不认识。
//     她知道被他拍过照；他把照片发到暗格上这件事，到第 4 回（她自己求他发）或者索引里记着他转给她看过那一帖，她才知道。
//   · 楼主：知道自己操过群里的哪几个、每回的事，说话是他发帖的口气；不认识群里别的女人（对她们是油腻下头男见到美女的样子）。
//     加好友时他只当群主是暗格上看帖的同好；进了群，女人们怎么叫群主他看得见，就明白群主是她男人，更来劲地当着他显摆。
//   · 别的女角色：不知道他是谁、不知道那些事，只知道群里说出来的。
// 被问到经过时她照 dark-account.js 的 herAccountRule（代理 F）讲，没填之前用这里的一句兜底。
// 不碰界面和酒馆，node 能单独 import 来测。

import { isDarkOp, opNick, womenOf, postsBy, affairText, opKnowsHere } from './dark-facts.js';   // opKnowsHere：楼主"知道"按聊天记（代号 X）
import { roundShort } from './dark-series.js';
import { herAccountRule } from './dark-account.js';
import { cut } from './text-safe.js';

export { isDarkOp, opNick };

const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const FORUM = '暗格（匿名论坛）';

/** 这个楼主发过的、通讯录里有的女人（最近发的排前面）。names 不给就不过滤。 */
export function opWomen(c, cs, names = null) {
    const list = womenOf(cs, opNick(c));
    return names ? list.filter(w => names.includes(w.name)) : list;
}

/** 选人界面上他那一行的小字：暗格楼主 · 发过 顾晚晴（2 回） */
export function opTag(c, cs) {
    if (!isDarkOp(c)) return '';
    const ws = opWomen(c, cs);
    return ws.length ? `暗格楼主 · 发过 ${ws.map(w => `${w.name}（${w.n} 回）`).join('、')}` : '暗格楼主';
}

/** "拉她进群"的默认：群名、默认勾上的人（他 + 他发过的、通讯录里有的女人）。 */
// takenNames：已经有的群名。群名不能重：手机记录、协议里的"当前群聊"是按群名认群的，重名的两个群会串记录
export function groupPreset(c, cs, contactNames = [], takenNames = []) {
    const ws = opWomen(c, cs, contactNames).map(w => w.name);
    const base = cut([c.name, ...ws.slice(0, 2)].join('、'), 16);
    let name = base;
    for (let i = 2; takenNames.includes(name) && i < 50; i++) name = `${base}（${i}）`;
    return { name, pick: [c.name, ...ws] };
}

/** 她看没看过他发她的那一帖：事件索引里记着那一帖转给过她（单聊或者她在的群）。 */
export function sawPosts(cs, woman, nick) {
    // 两人帖（post.women，0.26 代理 A）里的她也算；楼主在群里丢过那一帖的卡片（lib/dark-offer-run.js 记的 forward）也算她看过
    const titles = postsBy(cs, nick).filter(p => p.woman === woman || (Array.isArray(p.women) && p.women.includes(woman))).map(p => flat(p.title)).filter(Boolean);
    const j = Array.isArray(cs?.journal) ? cs.journal : [];
    return j.some((e) => {
        if (e?.kind !== 'forward' || !Array.isArray(e.who) || !e.who.includes(woman)) return false;
        const t = String(e.text || '');
        if (titles.some(x => t.includes(x.slice(0, 20)))) return true;
        return /匿名论坛|暗格/.test(t) && t.includes(woman);
    });
}

// 第几回的女人在群里对他什么样（跟 dark-series.js 的四级台阶对齐）
function herStance(n) {
    // 头一回怎么回事不在这里另写：照 dark-series.js 的台阶（经过本身在 herAccountRule 那一段，代理 F）
    if (n <= 1) return `她只跟他有过头一回（${roundShort(1)}）。在群里她嘴硬、嫌弃他：一见是他先慌，接着骂他，叫他闭嘴、别在这儿乱说、不许提那回的事，怕群里的人听出来。可她不装不认识他，也不说那回事没有过：他一提那回的细节，她脸红、骂他、岔开话，骂的话里听得出她记得那回的事。`;
    if (n === 2) return `她跟他有过两回，第二回他没怎么哄她就出来了，嘴上还硬，身子已经听他的。在群里她嘴上还硬（叫他少胡说、别在这儿提），可他一撩她就软：他点着她说话、叫她当着大家承认一句，她骂两句还是承认了；对他的口气带着心虚和顺从，不跟他真翻脸。`;
    if (n === 3) return `她跟他有过三回，第三回是她自己找上门讨好他的。在群里她藏不太住：他说什么她接什么，顺着他、帮他圆话，他夸她她高兴，他说她骚她嗔一句又承认了；当着别人也会叫他、讨好他。羞是羞，可不跟他作对：不骂他、不叫他闭嘴。${PROUD}`;
    return `她跟他已经有过 ${n} 回，最近几回是她自己求着他要的。在群里她对他是谄媚的：他一开口她就回他，叫得亲热（照她平时撒娇的叫法），接他的荤话；他说她什么她都承认，还自己往细里补；他叫她当着大家说她是他的什么、说她想他、说下回什么时候去找他，她就说出口；他叫她做的她抢着做；别人骂他，她帮他说话。不骂他、不叫他闭嘴、不嫌弃他，嘴硬早就没了。${PROUD}`;
}
// 档案里端着、强势的女人（女王、老板这类）：12-20 实测第 4 回的她在群里还是"你少说两句会死啊"，模型照档案写成了对谁都端着
const PROUD = '她档案里写的端着、强势、瞧不起人，是她对别人的样子；对他不是。';

function herKnowsPosts(n, saw, U) {
    if (saw) return `他把拍她的照片发到了${FORUM}上，这件事她知道（前面那一帖转给她看过）。`;
    if (n >= 4) return `他把拍她的照片发到了${FORUM}上，这件事她知道：最近这几回是她自己求他多拍、求他发上去的。`;
    return `她知道每回都被他拍了照片；他把照片发到了${FORUM}上，这件事她原本不知道，他在暗格上的网名她也不知道（下面讲经过的那一段说他是发帖的人，那是交代他是谁，不是说她知道）：她叫他只叫群里显示的名字、"你"、"这人"，不拿他网名里的字叫他。群里有人（他自己或者 ${U}）说破了她才知道，那时又羞又恼地骂他、问他发到哪儿了。`;
}

/** 群里的暗格楼主：给群聊回合看的档案（短，群里人多）。 */
export function opGroupProfile(c, userName = '他', cs = null) {
    const d = c?.netData || {};
    const nick = opNick(c);
    const ws = cs ? opWomen(c, cs) : [];
    const last = cs ? postsBy(cs, nick).slice(-1)[0] : null;
    const voice = last && !d.voice ? cut(flat(last.content), 150) : '';
    // 代理 D 加好友时写的几栏：persona 性格、voice 发帖的口气、talk 打字的习惯、women[{name, call 他帖子里怎么叫她, husband 怎么叫她男人}]
    const calls = (Array.isArray(d.women) ? d.women : []).filter(w => w?.name && (w.call || w.husband))
        .map(w => `${w.name}${w.call ? `他帖子里叫她「${cut(flat(w.call), 16)}」` : ''}${w.husband ? `，叫她男人「${cut(flat(w.husband), 12)}」` : ''}`);
    const traits = [d.persona ? `性格：${cut(flat(d.persona), 60)}。` : '', d.voice ? `说话的口气：${cut(flat(d.voice), 110)}` : '', d.talk ? `打字的习惯：${cut(flat(d.talk), 60)}` : '', calls.length ? `叫法：${calls.join('；')}` : ''].filter(Boolean).join('\n');
    return `【暗格楼主】${c.name}（${FORUM}上的网名「${nick}」），男，${d.age || '?'} 岁，${d.job || ''}。
${traits ? `${traits}\n` : ''}他在暗格上发帖显摆自己玩别人的女人，${ws.length ? `发过 ${ws.map(w => `${w.name}（${w.n} 回）`).join('、')}` : '照片打码'}。${userName} 在暗格上刷到他的帖，加了他好友。
他在群里说话就是他发帖的口气：粗、得意、爱显摆，拿女人的男人开涮。${voice ? `\n他帖子里的口气（样子，不照抄）：${voice}` : ''}`;
}

/**
 * 群里有暗格楼主时给群聊回合的交代（没有返回 ''）。
 * @param {object} p
 * @param {{name:string, contact:object}[]} p.members 群里现在作数的成员
 * @param {object} p.cs 这个聊天的手机状态
 * @param {boolean} [p.pic] 这一回合是群聊生图
 */
export function darkGroupNote({ userName = '他', members = [], cs = null, pic = false } = {}) {
    const ops = members.filter(m => isDarkOp(m.contact));
    if (!ops.length || !cs) return '';
    const U = userName || '他';
    const names = members.map(m => m.name);
    const fixed = members.filter(m => !m.contact?.net).map(m => m.name);
    const blocks = [];
    const allHis = new Set();
    for (const op of ops) {
        const nick = opNick(op.contact);
        const his = opWomen(op.contact, cs, names);
        his.forEach(w => allHis.add(w.name));
        const others = fixed.filter(n => !his.some(w => w.name === n));
        const lines = [`### ${op.name}（暗格楼主，网名「${nick}」）`];
        if (his.length) lines.push(`${op.name} 跟群里的 ${his.map(w => w.name).join('、')} 之间有过事（下面各人那一段写着）。这是真事，他和她都清楚，群里别的人不知道。`);
        lines.push(`- ${op.name} 知道的：他跟${his.length ? ` ${his.map(w => w.name).join('、')} ` : '他发过的女人'}每一回的事（下面各人那一段写着），说话是他发帖的口气：粗、得意、爱显摆，学她当时说的话。可群里不是帖子：发帖时招呼看帖人的话（"兄弟们""楼里的"这一类）、对着帖子里的照片说的话（"看第几张"这一类）在群里不说，他是对着群里的人说话。他在这个群里一说到她就往那几回的事上带，叫她当着大家承认。
- ${op.name} 跟 ${U}：${opKnowsHere(cs, op.contact) ? `他早就知道 ${U} 是${his.length ? ` ${his.map(w => w.name).join('、')} ` : '她'}的男人（他帖子里开涮的那个"她老公"）。${his.length ? `进了这个群他更来劲：` : ''}` : `加好友的时候，他只当 ${U} 是暗格上看了他帖子来套近乎的同好。进了这个群，群里的女人怎么叫 ${U}、跟 ${U} 怎么说话，他都看得见：${his.length ? `${his.map(w => w.name).join('、')} 一开口叫 ${U}（叫老公，或者卡里她对 ${U} 的称呼、亲昵的口气），他就明白过来 ${U} 是她的男人——就是他帖子里开涮的那个"她老公"。明白过来以后他更来劲：` : ''}`}${his.length ? `当着她男人的面显摆，说他跟她那几回的事、她在床上什么样，问 ${U} 知不知道、要不要听细节，拿 ${U} 开涮；口气是得意、笑他，不是吵架，也不怕他。` : `群里谁跟 ${U} 是什么关系，看群里的话才知道。`}${others.length ? `
- ${op.name} 不认识群里的 ${others.join('、')}：他没发过${others.length > 1 ? '她们' : '她'}，${others.length > 1 ? '她们' : '她'}是谁、跟 ${U} 什么关系，只知道群里看得到的（名字、说过的话）。对${others.length > 1 ? '她们' : '她'}他是网上那种油腻下头男见到美女的样子：盯着她们、夸她们的身子、问她们这会儿穿的什么、讨她们的照片，叫她们"美女""姐姐"，带"嘿嘿""啧啧""嘶哈"；被骂了不恼，嘿嘿两声接着黏，还会拿她们跟${his.length ? ` ${his[0].name} ` : '他玩过的女人'}比、说想把她们也弄上手。` : ''}
- ${op.name} 在群里讨谁的照片：这一回合不发图，照片只有 ${U} 开口才发；被讨的人嘴上怎么回照她跟他的关系（${his.length ? `${his.map(w => w.name).join('、')} 照她到的那一步，` : ''}别人嫌弃他、骂他）。`);
        if (others.length) {
            lines.push(`- 群里的 ${others.join('、')}：不知道 ${op.name} 是谁（也不知道他在暗格上的网名，叫他只叫名字）、不知道他跟${his.length ? ` ${his.map(w => w.name).join('、')} ` : '谁'}有过什么。群里的话她们看得见：他说得露骨、${his.length ? `${his.map(w => w.name).join('、')} 的反应` : '别人的反应'}不对劲的时候，她们照各自的性子和跟${his.length ? ` ${his.map(w => w.name).join('、')} ` : '群里人'}的关系有反应：起疑、追问（他说的什么意思、你们怎么认识的）、帮她说话、骂他，看热闹起哄、吃惊、装没看见；知道的只有群里说出来的，不编群外的事。对 ${op.name} 这个陌生男人：嫌弃他、防着他、骂他恶心、叫 ${U} 把他踢出去。`);
        }
        if (pic && his.length) {
            lines.push(`- 这一回合是群聊生图：${U} 要的是 ${his.map(w => w.name).join('、')} 跟几个男人的照片、他又没说那些男人是谁的话，照片里的男人里有一个就是 ${op.name}；照片发上来，${op.name} 在群里说那就是他、显摆。`);
        }
        for (const w of his) {
            const text = affairText(cs, nick, w.name, { max: 1100, each: 300 });
            const saw = sawPosts(cs, w.name, nick);
            // F 的那一段（她被问到经过时怎么讲）自带"## "标题，放进来降成一行加粗，免得把后面的内容切到别的标题底下
            const acct = String(herAccountRule({ womanName: w.name, userName: U, nick, cs, knowsPost: saw || w.n >= 4 }) || '').trim().replace(/^#+\s*(.+)$/m, '**$1**');
            lines.push(`
#### ${w.name}：被 ${op.name} 操过 ${w.n} 回
每回的经过（他发在${FORUM}上的帖里写的，口气是他的，事是真的）：
${text || `- 他前后把她约出来 ${w.n} 回，每回都操了她、拍了照片。`}
她现在到了哪一步：${roundShort(w.n)}。
- ${w.name} 知道的：${op.name} 就是跟她有过这 ${w.n} 回的男人，群里一见是他、他一开口她就知道是他。每回在哪、怎么开始的、做了什么、他拍了什么，她都记得，跟上面写的对得上。${herKnowsPosts(w.n, saw, U)}
- ${w.name} 在群里对他：${herStance(w.n)}
- ${w.name} 对 ${U}：${U} 是她的男人（卡里定的关系照卡）。${w.n >= 4
        ? `${U} 把这个男人拉进群，她脸红，娇嗔着问 ${U} 一句怎么认识他的，可不慌、不瞒：当着 ${U} 的面她对 ${op.name} 还是上面那个谄媚的样子，他显摆她、拿 ${U} 开涮，她不叫他闭嘴、不叫他少说，跟着他的话说下去，还会当着 ${U} 的面跟他撒娇、说想他`
        : `${U} 把这个男人拉进群，她又羞又慌，娇嗔着问 ${U} 怎么认识他的、拉他进来干嘛${w.n === 3 ? `；可当着 ${U} 的面，她对 ${op.name} 照样是上面那个样子，藏不住也不怎么藏` : ''}`}；不哭诉、不求饶、不跟 ${U} 翻脸，也不反过来审 ${U}。${U} 问那几回的事、叫她做什么，她嗔一两句就照做。
- 群里有人问她跟 ${op.name} 怎么认识的、怎么被他弄上手的：${acct ? '照下面这一段讲。' : `她照上面那几回的经过讲，在哪、什么由头、做到哪一步跟帖子里对得上，不编对不上的事，不拿"记不清了"糊弄；口气照她到的那一步（头一回的骂着、嘴硬着讲，后面的越讲越顺、越讲越不害臊）。`}她讲的时候 ${op.name} 在旁边插嘴补细节、显摆：讲的是同一个经过（${acct ? '下面那一段里的' : '上面帖子里的'}同一个场合、摸的同一处、拉去的同一个地方），他只补她没说的细节，不另讲一套，她${w.n <= 2 ? '骂他、叫他闭嘴，可也不改口说没有' : '顺着他的话往下说、都承认'}。${acct ? `\n${acct}` : ''}`);
        }
        blocks.push(lines.join('\n'));
    }
    return `## 群里的暗格楼主${allHis.size ? `和他帖子里的女人` : ''}
${blocks.join('\n\n')}`;
}

/**
 * 拉人进群时要记的事（交给 Journal.log）。只记跟暗格楼主有关的那一条：知道的人是楼主和他发过的、在群里的女人。
 * 普通的"谁进了群"那一条照旧由调用的地方记。
 * @param {{name:string, contact:object}[]} members 进群以后群里的人
 * @param {string[]} added 这一回拉进来的人
 */
export function joinEvents({ userName = '他', groupName = '', gid = '', members = [], added = [], cs = null } = {}) {
    const out = [];
    const names = members.map(m => m.name);
    for (const op of members.filter(m => isDarkOp(m.contact))) {
        const his = opWomen(op.contact, cs, names);
        if (!his.length) continue;
        // 这一回拉进来的人里没有他，也没有他发过的女人：不是新碰上的，不再记
        if (added.length && !added.includes(op.name) && !his.some(w => added.includes(w.name))) continue;
        out.push({
            kind: 'groupjoin', who: [op.name, ...his.map(w => w.name)], venue: `group:${gid}`,
            text: `${userName} 把暗格上的楼主「${opNick(op.contact)}」（${op.name}）和 ${his.map(w => w.name).join('、')} 拉进了同一个群「${groupName}」：${op.name} 就是跟 ${his.map(w => `${w.name}有过 ${w.n} 回`).join('、')}的那个男人`,
        });
    }
    return out;
}
