// 暗格帖里的女人自己讲"是怎么被他勾搭上、被操的"时照哪条规矩讲。0.25 加的（代理 F）。
// 12-20 用户："当user让暗格贴中女角色讲述如何被勾搭上被操时不能用醉酒做借口，而是类似于被随便摸了一下
//   小穴/屁股/奶子/大腿就当场高潮，然后就被拉去操了。"
// 实测找到的源头：她手里只有转帖时那 150 字的帖子开头，经过本身不在她的提示词里，被问"怎么回事"她只能现编，
// 模型现编时十回里多半编成"那天喝多了""被灌了酒""稀里糊涂"。所以这里把经过写死给她：
//   头一回 = 在某个场合被那个楼主随手摸了一下（小穴/屁股/奶子/大腿其中一处）→ 当场高潮、腿软、湿透 → 被他拉走操了；
//   第 2 回起 = 她自己去的，照 lib/dark-series.js 的台阶。
// 摸哪一处、在哪儿、被拉去哪儿前后一致：新帖照帖子存下的（post.how、post.hook，lib/dark-story.js 抽、写帖的模型照着写），
// 老帖子没存的从正文里找摸的是哪儿，找不到就按她的名字和楼主网名定一个固定的（不每回合现抽）。
//
// 接口（别改名字和参数，可以加可选参数）：
//   herAccountRule({ womanName, userName, nick, cs }) → string
//     womanName 帖中的女人；userName 她男人（手机的主人）；nick 楼主在暗格上的网名（不知道可以不给）；
//     cs 这个聊天的手机状态（要读她跟谁有过几回用 lib/dark-facts.js）。
//     返回一段给模型看的话：她被问到经过时怎么讲。她没在暗格上被发过就返回 ''。

import { menOf, rounds } from './dark-facts.js';
import { roundShort } from './dark-series.js';
import { TOUCH_SPOTS, fixedHook, hookLine } from './dark-story.js';
import { cut } from './text-safe.js';

const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// 老帖子（没存 how/hook 的）：从正文里找他头一下摸的是哪儿
const SPOT_RE = [
    ['小穴', /(小穴|骚穴|小逼|下面|两腿中间|腿中间|裆)/],
    ['屁股', /(屁股|臀)/],
    ['奶子', /(奶子|胸口|胸前|奶头|胸)/],
    ['大腿', /(大腿|腿根|腿上)/],
];
function spotFromText(text) {
    const t = String(text || '');
    // 摸的那一处可能在动词前面（往她大腿上摸了一把），也可能在后面（捏了她屁股一把）
    const m = t.match(/[^。！？\n]{0,8}(摸|捏|揉|蹭|拍|按|掐|兜|捋)[^。！？\n]{0,10}/g) || [];
    for (const seg of m) for (const [spot, re] of SPOT_RE) if (re.test(seg)) return spot;
    return '';
}

/** 她跟这个楼主的头一回：{ line（一句话的经过）, spot }。 */
function firstRound(cs, nick, woman) {
    const rs = rounds(cs, nick, woman);
    const r1 = rs.find(r => (r.n || 1) === 1) || null;
    // 帖子还在就看帖子本身（how / hook 存在帖子上）
    const post = (Array.isArray(cs?.darkForum) ? cs.darkForum : []).find(p => p?.kind === 'npc' && p.woman === woman && p.author === nick && (p.series?.n || 1) === 1);
    const how = flat(post?.how || r1?.how || '');
    const hook = post?.hook || r1?.hook || null;
    // 0.26（代理 A）她男人拉群把她送过去的那一回（lib/dark-offer.js 的献妻帖）：经过照帖子上存的 how 讲
    const offered = (Array.isArray(cs?.darkForum) ? cs.darkForum : []).some(p => p?.kind === 'npc' && p.author === nick && p.offer?.fresh?.includes(woman));
    if (offered) return { line: how || `她男人把她送到了他手上，那天见面他随手摸了她的${hook?.spot || '屁股'}一下，她当场就高潮了，被他带走操了`, spot: hook?.spot || spotFromText(how), offered: true };
    if (how) return { line: how, spot: hook?.spot || spotFromText(how) };
    if (hook?.spot) return { line: hookLine(hook), spot: hook.spot };
    // 老帖子：摸的哪儿从正文里找，在哪儿、被拉去哪儿按名字定死
    const spot = spotFromText(post?.content || r1?.caption || '');
    const h = fixedHook(`${woman}|${nick}`, TOUCH_SPOTS.includes(spot) ? spot : '');
    return { line: hookLine(h), spot: h.spot };
}

// forumName（可选）：卡里这个论坛叫什么（getDarkMeta().name），不给就说"匿名论坛"
// knowsPost（可选，默认 false）：她知不知道他把她发到了论坛上（帖子转给她看过，或者到了第 4 回、是她自己求他发的）。
//   可以给 true/false，也可以给函数 (nick, n) => boolean（调用处知道怎么查，这里不 import lib/dark-group.js，免得循环引用）。
//   false 时她不知道有帖子、不知道他的网名，嘴里不出现论坛、网名、发帖（12-20 主会话：匿名论坛上的事照片里的女人原本不知道）。
export function herAccountRule({ womanName = '', userName = '他', nick = '', cs = null, forumName = '', knowsPost = false } = {}) {
    if (!womanName || !cs) return '';
    const men = menOf(cs, womanName);
    if (!men.length) return '';
    const man = (nick && men.find(m => m.nick === nick)) || men.slice().sort((a, b) => (b.n || 1) - (a.n || 1))[0];
    const n = Math.max(1, man.n || 1);
    const knows = typeof knowsPost === 'function' ? !!knowsPost(man.nick, n) : !!knowsPost;
    const first = firstRound(cs, man.nick, womanName);
    // 只有一回时：帖子收尾和楼主后来更新的那几句（她又发消息来了、下回还约这类），她的说法不跟它反着来
    const lastR = rounds(cs, man.nick, womanName).slice(-1)[0] || null;
    // 收尾取正文最后两句（12-20 实测：取最后一段的开头，拿到的是"完事以后我带她出去"，看不出还在来往）
    const lastTwo = (s) => (String(s || '').match(/[^。！？!?\n]+[。！？!?]*/g) || []).map(x => x.trim()).filter(Boolean).slice(-2).join('');
    const tail = n === 1 && lastR ? cut(flat([lastTwo(lastR.caption), lastR.update].filter(Boolean).join(' / ')), 140) : '';
    const W = womanName;
    const later = [];
    if (n >= 2) {
        const rs = rounds(cs, man.nick, womanName);
        for (let k = 2; k <= n; k++) {
            const r = rs.find(x => (x.n || 1) === k);
            const what = !r ? '' : knows ? `（他发的那一帖《${cut(flat(r.title), 30)}》${r.photo ? `，照片里：${cut(flat(r.photo), 90)}` : ''}）`
                : r.photo ? `（那一回他拍的照片里：${cut(flat(r.photo), 90)}）` : '';
            later.push(`  · 第 ${k} 回：${roundShort(k)}${what}`);
        }
    }
    const F = forumName && forumName !== '匿名论坛' ? `匿名论坛「${forumName}」` : '匿名论坛';
    const who = knows
        ? `这是真事：${W} 被一个男人玩过${n > 1 ? `，前后 ${n} 回` : ''}，就是在${F}上网名叫「${man.nick}」、把拍她的照片和经过发上去的那个人。他不是她身边有名有姓的熟人。她知道他把这些发上去了（帖子她看过）。`
        : first.offered ? `这是真事：${W} 被一个男人玩过${n > 1 ? `，前后 ${n} 回` : ''}，是 ${userName} 自己拉群把她送过去的那个男人（${userName} 知道这件事，是他叫她去的）。她知道每回都被他拍了照片。`
        : `这是真事：${W} 被一个男人玩过${n > 1 ? `，前后 ${n} 回` : ''}，就是头一回在下面那个地方碰上、随手摸了她的那个男人。他不是她身边有名有姓的熟人，她提起他只说"那个男人""那人"。她知道每回都被他拍了照片；他把照片和经过发到了网上，这件事她不知道，他在网上的网名她也不知道：她嘴里不出现论坛、网名、发帖这些。${userName} 怎么知道这件事的她不清楚，头一回被问起，她先羞得慌、问他一句怎么知道的，再照下面讲。`;
    return `## ${W} 跟那个男人的事（${userName} 问起来才用得上；这个男人在${F}上的网名是「${man.nick}」${knows ? '' : '，这个网名和帖子的事她都不知道'}）
${who}
头一回是这样：${first.line.replace(/[。.\s]+$/, '')}。她的身子本来就比常人敏感得多，被他随手摸了那一下，当场就高潮了：腿软得站不稳，下面湿透，就这么被他拉走操了。${later.length ? `
第 2 回起是她自己去的，一回比一回放得开：
${later.join('\n')}` : ''}
${userName} 问起这件事（怎么回事、怎么认识他的、怎么被他弄上手的、怎么就跟他走了、后来又去了几回）的时候：
- ${W} 照上面的经过讲，一样一样说出来：在哪儿、他摸了她哪儿、她当场就高潮了、腿软站不稳、下面湿成什么样、被他拉到哪儿操的。"被摸那一下就高潮了"这一句她亲口说出来（说"高潮了"，或者照卡里她叫这件事的说法），不只说腿软。${userName} 追问哪一处，她就红着脸把那一处说细。
- 她讲的时候又羞又恼，话说得磕磕绊绊，边讲边嗔他非要问；臊的是自己身子不争气，被碰一下就高潮了。可经过就是这个经过：不推到喝酒、被灌、被下药、一时糊涂、记不清上，不说是被逼的、是误会、照片是假的；这些她也不拿出来说（不说自己"没喝酒""是清醒的"这类话）。
- 每回问到，在哪儿、摸的哪一处、被拉去哪儿都跟上面一样，不换说法。${n >= 2 ? `问到后来那几回，照上面第 2 回起那几行讲，是她自己去的；一共就这 ${n} 回，不多说也不少说。` : `问她后来又去了几回：到现在跟他睡过的就这一回，她照这个数说。后来的事照他那边写的来${tail ? `（他在帖子最后写的是：「${tail}」${knows ? '' : '；帖子她不知道，里面写的她自己做过的事她知道'}）` : ''}：写着两个人还有来往的（她又给他发了消息、他说下回还约这一类），${userName} 问起来她红着脸照实说还有来往，嗔他两句；没写的，她就说到现在是一回，后面的事不往下说。她不说这事已经断了、他没再找过她、她没理过他，也不说以后不会再有。`}
${userName} 没提这件事，她不主动说，也不往这上面引，照平时的样子聊。`;
}
