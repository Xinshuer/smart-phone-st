// 匿名论坛（暗格）的连载：同一个楼主把同一个女人约出来第 2、3、4……回，一回比一回淫荡大胆。
//
// 规矩（12-19 定）：
//   · 一个女人在一个聊天里只有一个楼主、一条线。头一帖是谁发的，后面的续帖都是他。
//   · 点名看她：她有线就出下一回，没有就出头一帖。
//   · 不点名刷：有线的女人里，一半的时候（CONTINUE_CHANCE）刷到某条线的下一回，另一半刷到还没人发过的女人的头一帖；
//     女人都有线了就都是续帖，都没有就都是头一帖。还是避开上一帖那个女人。
//   · 回数记在每个聊天的手机状态里：chatState.darkSeries = { [她的名字]: { poster, n, recaps } }
//       poster 楼主网名；n 已经发到第几回；recaps 清帖时存下来的前几回摘要（帖子还在的时候不用它）。
//     清空论坛（handleDarkClear）只清帖子，不清回数：她已经被调教到哪一步还算数，下一帖接着往下走，前几回的事从 recaps 里拿。
//     老聊天没有这份记录：头一回用到时按存着的帖子补出来。
//
// 0.26（代理 A）连载记录按"女人 + 楼主"记：同一个女人可以在好几个楼主那儿各有一条线，回数各算各的。
//   · darkSeries[她] 还是她"原来那条"（头一个发她的楼主），老聊天、暗格刷帖点名看她（pickDarkTarget）照旧只认这一条。
//   · 别的楼主跟她的线记在 chatState.darkSeriesBy = { [她的名字]: { [楼主网名]: { poster, n, recaps } } }，
//     跟新楼主的回数从 1 算起，表情和尺度也从头走。老聊天没有这份：头一回用到时按存着的帖子补出来。
//   · 一帖两个女人（暗格楼主的两人帖，lib/dark-offer.js）：post.woman 是头一个，post.women = [两个人]，
//     post.rounds = { [她]: 这是他跟她的第几回 }；post.series.n 是头一个人的回数。
//   · 新加的读法：lineFor(cs, 她, 楼主) / linesOf(cs, 她) / nextRoundFor / earlierFor / womenIn(post) / roundIn(post, 她)。
//   · 不记进 lib/journal.js：那份索引记的是"谁知道什么"，匿名论坛上别人发她的帖熟人都不知道，回数也不靠它算。
//
// 这个文件不碰酒馆的东西，node 能直接 import 来测。

import { cut } from './text-safe.js';

export const CONTINUE_CHANCE = 0.5;
const KEEP_RECAPS = 4;

const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => cut(flat(s), n);

/** 这个聊天里所有的线（没有就按存着的帖子补出来）。 */
export function seriesLedger(cs) {
    if (!cs) return {};
    if (cs.darkSeries && typeof cs.darkSeries === 'object') return cs.darkSeries;
    const L = {};
    for (const p of (Array.isArray(cs.darkForum) ? cs.darkForum : [])) {
        if (p?.kind !== 'npc' || !p.woman) continue;
        // 两人帖（post.women）两个人各记各的
        for (const w of (Array.isArray(p.women) && p.women.length ? p.women : [p.woman])) {
            const line = L[w];
            const n = Number(p.rounds?.[w]) || p.series?.n || 0;
            if (!line) { L[w] = { poster: p.author || '匿名用户', n: Math.max(1, n || 1), recaps: [] }; continue; }
            if (p.author === line.poster) line.n = Math.max(line.n + 1, n);
        }
    }
    cs.darkSeries = L;
    return L;
}

/** 她的线：{ poster, n, recaps }，没有返回 null。 */
export function lineOf(cs, woman) {
    return (woman && seriesLedger(cs)[woman]) || null;
}

/** 下一帖是她的第几回（没有线是 1）。 */
export function nextRound(cs, woman) {
    const line = lineOf(cs, woman);
    return line ? line.n + 1 : 1;
}

/** 这一帖里的女人（两人帖是两个）。 */
export function womenIn(p) {
    const ws = Array.isArray(p?.women) && p.women.length ? p.women : (p?.woman ? [p.woman] : []);
    return ws.filter(Boolean);
}
/** 这一帖是楼主跟她的第几回。 */
export function roundIn(p, woman) {
    return Math.max(1, Number(p?.rounds?.[woman]) || Number(p?.series?.n) || 1);
}

/** 这条线还在的帖子（从早到晚）。 */
export function linePosts(cs, woman, poster) {
    return (Array.isArray(cs?.darkForum) ? cs.darkForum : []).filter(p => p?.kind === 'npc' && p.author === poster && womenIn(p).includes(woman));
}

/** 别的楼主跟她的线（不是她原来那条的）：{ [她]: { [楼主]: { poster, n, recaps } } }。老聊天头一回用到时按帖子补。 */
export function seriesByLedger(cs) {
    if (!cs) return {};
    const L = seriesLedger(cs);
    if (cs.darkSeriesBy && typeof cs.darkSeriesBy === 'object') return cs.darkSeriesBy;
    const B = {};
    for (const p of (Array.isArray(cs.darkForum) ? cs.darkForum : [])) {
        if (p?.kind !== 'npc' || !p.author) continue;
        for (const w of womenIn(p)) {
            if (L[w]?.poster === p.author) continue;
            if (!B[w]) B[w] = {};
            const line = B[w][p.author];
            const n = roundIn(p, w);
            if (!line) B[w][p.author] = { poster: p.author, n, recaps: [] };
            else line.n = Math.max(line.n, n);
        }
    }
    cs.darkSeriesBy = B;
    return B;
}

/** 这个楼主跟她的那条线：{ poster, n, recaps }（存着的那一份，改它就是改记录），没有返回 null。 */
export function lineFor(cs, woman, poster) {
    if (!cs || !woman || !poster) return null;
    const p = seriesLedger(cs)[woman];
    if (p && p.poster === poster) return p;
    return seriesByLedger(cs)[woman]?.[poster] || null;
}

/** 她所有的线：[{ poster, n, recaps, primary }]，原来那条排头一个。 */
export function linesOf(cs, woman) {
    if (!cs || !woman) return [];
    const out = [];
    const p = seriesLedger(cs)[woman];
    if (p) out.push({ ...p, primary: true });
    for (const line of Object.values(seriesByLedger(cs)[woman] || {})) if (!p || line.poster !== p.poster) out.push({ ...line, primary: false });
    return out;
}

/** 这个楼主下一帖是跟她的第几回（没有线是 1）。 */
export function nextRoundFor(cs, woman, poster) {
    const line = lineFor(cs, woman, poster);
    return line ? line.n + 1 : 1;
}

/** 这个楼主跟她前面几回：还在的帖子，帖子清掉了就是存下来的摘要（从早到晚）。 */
export function earlierFor(cs, woman, poster) {
    const line = lineFor(cs, woman, poster);
    const posts = linePosts(cs, woman, poster);
    if (posts.length || !line) return posts;
    return (line.recaps || []).map(r => ({ ...r, recap: true, author: poster, woman }));
}

/** 记一回：这个楼主跟她到了第 n 回（她还没有线的，这就是她原来那条）。 */
export function recordRound(cs, woman, poster, n = 1) {
    if (!cs || !woman || !poster) return;
    const L = seriesLedger(cs);
    seriesByLedger(cs);
    n = Math.max(1, Number(n) || 1);
    if (!L[woman]) { L[woman] = { poster, n, recaps: [] }; return; }
    if (L[woman].poster === poster) { L[woman].n = Math.max(L[woman].n, n); return; }
    if (!cs.darkSeriesBy[woman]) cs.darkSeriesBy[woman] = {};
    const line = cs.darkSeriesBy[woman][poster];
    if (!line) cs.darkSeriesBy[woman][poster] = { poster, n, recaps: [] };
    else line.n = Math.max(line.n, n);
}

/**
 * 这回刷谁。
 * @returns {{ name: string, line: {poster:string, n:number}|null, earlier: object[] }}
 *   line 有的话这一帖是这条线的下一回；earlier 是前几回（还在的帖子，帖子清掉了就是存下来的摘要），从早到晚
 */
export function pickDarkTarget({ women = [], cs, wantWoman = '', lastWoman = '', rand = Math.random }) {
    const names = women.map(w => w.name).filter(Boolean);
    const L = seriesLedger(cs);
    let name = names.includes(wantWoman) ? wantWoman : '';
    if (!name && names.length) {
        const pool = names.filter(x => x !== lastWoman);
        const cand = pool.length ? pool : names;
        const withLine = cand.filter(x => L[x]);
        const fresh = cand.filter(x => !L[x]);
        const list = !fresh.length ? withLine : !withLine.length ? fresh : (rand() < CONTINUE_CHANCE ? withLine : fresh);
        name = list[Math.floor(rand() * list.length)] || cand[0];
    }
    const line = name ? L[name] || null : null;
    if (!line) return { name, line: null, earlier: [] };
    const posts = linePosts(cs, name, line.poster);
    const earlier = posts.length ? posts : (line.recaps || []).map(r => ({ ...r, recap: true, author: line.poster, woman: name }));
    return { name, line: { poster: line.poster, n: line.n }, earlier };
}

/** 新刷出来的一帖记进她的线。 */
// 0.26：别的楼主发她的帖也记下来（记进 darkSeriesBy，原来那条不动）；两人帖两个人各记一回
export function recordDarkRound(cs, post) {
    if (!cs || post?.kind !== 'npc' || !post.woman) return;
    for (const w of womenIn(post)) recordRound(cs, w, post.author || '匿名用户', roundIn(post, w));
}

/** 清空论坛之前调：每条线把还在的帖子写成摘要存下来，清掉以后下一帖还接得上。 */
export function keepRecaps(cs) {
    const L = seriesLedger(cs);
    const all = [...Object.entries(L)];
    for (const [woman, by] of Object.entries(seriesByLedger(cs))) for (const line of Object.values(by || {})) all.push([woman, line]);
    for (const [woman, line] of all) {
        const posts = linePosts(cs, woman, line.poster);
        if (!posts.length) continue;
        const fresh = posts.map(p => roundRecap(p, woman));
        const old = (line.recaps || []).filter(r => !fresh.some(f => f.n === r.n));
        const all = [...old, ...fresh].sort((a, b) => a.n - b.n);
        // 头一回留着（拿来比"她原来是什么样"），其余留最近的几回
        line.recaps = all.length > KEEP_RECAPS ? [all[0], ...all.slice(-(KEEP_RECAPS - 1))] : all;
    }
}

const ASK_RE = /(下回|下次|下一回|下一帖|后续|续集|想看|求|再来|带上|能不能|让她|叫她|多拍|露脸|原图)/;
/** 一帖写成摘要：讲了什么、照片、楼主后来更新的、楼里要看什么、回帖的人。帖子和存下来的摘要都能传。 */
// woman（可选，0.26）：两人帖里取的是哪一个人的回数
export function roundRecap(p, woman = '') {
    if (p?.recap) return p;
    const replies = Array.isArray(p?.replies) ? p.replies : [];
    const others = replies.filter(r => r && !r.isOp && r.from !== 'user' && r.author !== p.author);
    return {
        n: (woman && Number(p?.rounds?.[woman])) || p?.series?.n || 1,
        title: clip(p?.title, 50),
        caption: clip(p?.content, 1500),
        // 收尾那一段（content 里段与段之间是换行）：给模型看着，这回别再这么收
        ending: clip(String(p?.content || '').split('\n').map(s => s.trim()).filter(Boolean).pop(), 160),
        photo: clip(p?.photoNote, 300),
        update: replies.filter(r => r?.isUpdate || r?.isOp).map(r => clip(r.content, 200)).join(' / ').slice(0, 400),
        asks: others.filter(r => ASK_RE.test(String(r.content || ''))).slice(-4).map(r => `${clip(r.author, 16)}：${clip(r.content, 60)}`),
        faces: [...new Set(others.map(r => flat(r.author)).filter(Boolean))].slice(0, 6),
        shots: Array.isArray(p?.shots) ? p.shots.slice(0, 12) : [],
        // 头一回怎么上手的（lib/dark-account.js 用；清帖以后她讲经过还对得上）
        ...(p?.how ? { how: clip(p.how, 160) } : {}),
        ...(p?.hook ? { hook: p.hook } : {}),
    };
}

// ─────────────────────────────────────────────────────────────────
// 堕落的台阶：每一回她是什么样、楼主怎么说她、带她在外面露到哪一步、追连载的怎么比
// （跟用户给图片定的四档对齐：嫌弃 → 顺从 → 讨好 → 谄媚）
// ─────────────────────────────────────────────────────────────────
const STEPS = [
    null,
    {
        // 12-20 用户定：头一回是被他随手摸了一下就当场高潮、被拉去操的，不是喝醉、不是被哄着磨着（lib/dark-story.js、lib/dark-account.js 同一个说法）
        short: '被他随手摸了一下就当场高潮、腿软，被他拉走操的；嘴上嫌弃，拍照的时候还在骂他',
    },
    // firsts：这回她头一次肯做的事；before / after：开干前、完事后带她露的路子。每帖各现抽一样
    // （12-19 实测：一样一样全列出来，模型会把例子原样抄进帖子，每条线的第 4 回都是"便利店、停车场、路灯底下"）
    {
        short: '没怎么哄就出来了，嘴上还硬，身子已经听他的',
        her: '这回还是他先找的她：他发消息叫她出来，没怎么哄她就来了（她还不会自己找上门，自己找上门是再往后的事）。她回他的消息、见了面说的话嘴上还硬（"就这一次""别再拍了""上回那些你删了没有"这一类），身子已经听他的：他一碰她就湿了，叫她跪就跪，叫她张嘴就张嘴。',
        firsts: ['让他射在里面', '让他凑着脸拍（只挡着眼睛）', '把他射在嘴里的含着不吐', '在床以外的地方干（沙发上、浴室里、车里）', '让他不戴套', '自己把腿张开给他拍'],
        firstHow: '上回死活不肯，这回她只推了两下就由着他了',
        poster: '得意，拿上回比；说她嘴上还在骂，下面早就湿透了。',
        before: ['开干前叫她把内裤脱了交给他，她裙子底下空着跟他走了一段路', '在楼道里叫她把裙子撩一下给他拍一张，她掀得很快，一直在看四周有没有人', '车里叫她把上衣扣子解开、把胸罩拉下来给他拍，她拿包挡着车窗', '饭店包间里服务员刚出去，叫她在桌子底下把腿张开给他拍'],
        after: ['完事不让她擦，叫她夹着他射进去的东西穿好衣服走出去', '完事叫她不穿内裤回家，内裤留给他', '送她到楼下，叫她在车里把裙子撩起来再给他拍一张才放她下车'],
        exposeHow: '这回开始带她在外面露，露得不多，她慌，可是照做了',
        crowd: '头一回还一脸不情愿，这回叫一声就来了；有人笑她嘴硬。',
    },
    {
        short: '自己找上门讨好他，照他说的穿、照他说的做',
        her: '这回是她自己找的他：她先发消息问他哪天有空。他叫她穿什么她就穿什么来，一见面就贴上来讨好他：自己跪下去舔，自己骑上去动，一边挨操一边问他舒不舒服、要不要换个姿势。上回还要他按着才肯做的，这回不用他开口她自己就做了；他说什么她都说好。',
        firsts: ['自己把屁股撅起来让他走后面', '把他射在嘴里的咽下去', '自己掰开给镜头拍', '管他叫"主人""爸爸"', '自己说不用戴套', '对着镜头说自己骚'],
        firstHow: '上回还要他按着、哄着，这回她没等他开口自己先做了',
        poster: '从得意变成显摆，说她现在乖得很、叫干什么干什么；学一两句她讨好他时说的原话。',
        before: ['商场试衣间里叫她撩起衣服露奶子、掀起裙子露下面给他拍，外面有人走过她慌着放下来，人一走又撩起来', '地铁站楼梯上叫她走在前面，裙子底下什么都没穿，他在下面几级往上拍', '公园长椅上叫她把腿张开，大衣底下光着，旁边有人遛狗走过', '奶茶店排队的时候叫她把领口拉下来给他拍，后面就站着人'],
        after: ['完事带她出去，外面只套一件外套，里面光着，在电梯里拉开给他拍，有人进来她就合上，人一走又拉开', '完事叫她光着腿只穿一件长衬衫去楼下拿外卖', '完事叫她光着身子从酒店房间走到走廊尽头再走回来，他在房门口拍'],
        exposeHow: '比上回大胆，在有人的地方露；她怕，可是一样都没推，露完还等着他夸她',
        crowd: '数着前两回比：头一回嫌弃，第二回嘴硬，这回自己送上门；有人问她是不是离不开楼主了。',
    },
    {
        short: '谄媚、下贱，自己求着要，什么都肯',
        her: '这回她已经是自己求着要了：隔几天就来找他，见了面先跪下，求他操、求他射在里面、求他多拍几张、求他发上来给大家看。她自己说下贱话，管自己叫他的什么、求他把她当什么用，说得比楼主还脏。以前不肯的现在什么都肯，楼里有人点名要看的她也照着做。',
        firsts: ['一边跟她男人打电话一边挨操', '露着半张脸举着自己的工作证给他拍', '在外面干（楼梯间、车里、天台）', '求他射在脸上，再自己舔干净', '让他把她绑起来干', '前面后面轮着让他操'],
        firstHow: '这回是她自己求着要的，他还没开口她就说了',
        poster: '懒得哄了，嫌她骚，拿她当随叫随到的玩具说；顺手笑她那个男人一句。',
        before: ['天还亮着，她在商场扶梯上自己掀起裙子给他拍，后面就站着人', '在她上班那栋楼的楼梯间，她自己把衣服全解开、掰开给他拍', '车停在路边，她把车窗摇下来，自己张开腿给他拍', '公交站等车的时候，她把大衣拉开又合上，问他拍到了没有'],
        after: ['完事光着身子只套一件大衣，被他带去便利店，在收银台前面自己拉开一下', '完事在停车场的灯底下自己拉开大衣，腿上还挂着他射进去的东西', '完事光着身子坐在副驾，车停在红绿灯前，她自己把腿张开'],
        exposeHow: '最大胆的一回：在有人的地方她自己掀、自己掰开，不用他催',
        crowd: '从一脸嫌弃到求着挨操才几回；有人点名下一回想看她做什么。',
    },
];
const stepOf = (n) => STEPS[Math.max(1, Math.min(4, n | 0 || 1))];
const pickOne = (arr, rand = Math.random) => arr[Math.floor(rand() * arr.length)];

/** 第 n 回她是什么样（给 caption、followup 用的一句）。 */
export function roundShort(n) {
    return stepOf(n).short;
}

function recapLines(earlier) {
    const rs = earlier.map(roundRecap).filter(r => r.title || r.caption);
    if (!rs.length) return '';
    const last = rs[rs.length - 1];
    // 头一回（拿来比）+ 最近两回；最近一回给全，前面的只给开头
    const keep = rs.length <= 3 ? rs : [rs[0], ...rs.slice(-2)];
    return keep.map((r) => {
        if (r !== last) return `  第 ${r.n} 帖《${r.title}》：${cut(r.caption, 220)}`;
        const out = [`  第 ${r.n} 帖（上一帖）《${r.title}》`, `    楼主讲的：${r.caption}`];
        if (r.photo) out.push(`    照片里：${r.photo}`);
        if (r.update) out.push(`    楼主后来回来更新的：${r.update}`);
        if (r.asks.length) out.push(`    楼里有人要的：${r.asks.join('；')}`);
        // 前几帖的收尾句都列出来：12-19 实测三帖都收在"兄弟们下回想看什么，评论区说一声"
        const ends = [...new Set(rs.map(x => x.ending).filter(Boolean))].slice(-3);
        if (ends.length) out.push(`    前几帖是这样收尾的（这回换一种收法，这几句和它们的说法都不再用）：${ends.map(e => `「${e}」`).join(' ')}`);
        return out.join('\n');
    }).join('\n');
}

/** 追这个连载的老面孔：前几帖回过帖的网名。 */
export function oldFaces(earlier) {
    return [...new Set(earlier.slice(-2).flatMap(p => roundRecap(p).faces))].slice(0, 2);
}

/** 接在"这一帖"后面那一段：前面几帖是什么、她走到哪一步、这一回怎么接着写。series = { poster, n }。 */
export function seriesBriefText(series, earlier = [], { shots = [], rand = Math.random } = {}) {
    const n = series.n;
    const step = stepOf(n);
    const first = pickOne(step.firsts, rand);
    // 套图里已经有露出的照片（when: before / after），就照照片写；没有那一种，才用现抽的路子
    // （12-19 实测：照片是地铁里掀裙子，现抽的路子是楼道里掀裙子，模型照路子写，跟照片对不上）
    const nums = (when) => shots.map((s, i) => (s?.when === when ? i + 1 : 0)).filter(Boolean);
    const at = (arr) => `第 ${arr.join('、')} 张`;
    const bNums = nums('before'), aNums = nums('after');
    const before = bNums.length ? `照片${at(bNums)}写的那样（在哪、怎么露照那几张写）` : `「${pickOne(step.before, rand)}」`;
    const after = aNums.length ? `照片${at(aNums)}写的那样（在哪、怎么露照那几张写）` : `「${pickOne(step.after, rand).replace(/^(完事以后|完事)[，,]?/, '')}」`;
    const ladder = [];
    for (let i = 1; i <= Math.min(4, n); i++) ladder.push(`  ${i === 1 ? '头一回' : i === 4 && n > 4 ? '第 4 回以后' : `第 ${i} 回`}：${STEPS[i].short}${i === Math.min(4, n) ? '  ← 这一回' : ''}`);
    const more = n > 4 ? `\n这已经是第 ${n} 回了：前几回她做过的都不新鲜了，这回再多一样她以前没做过的，比上一帖再往前走一步，不把上一帖原样再写一遍。` : '';
    const recap = recapLines(earlier);
    const faces = oldFaces(earlier);
    return `
这是同一个楼主「${series.poster}」发的第 ${n} 帖，照片里还是同一个女人：他第 ${n} 回把她约了出来。她是被他一回一回调教成现在这样的，这一帖她要比上一帖更淫荡、更大胆。
${recap ? `前面几帖（从早到晚，楼里的人都看过）：\n${recap}\n` : ''}
她一回一回走到了哪一步：
${ladder.join('\n')}
这一回她是这样：${step.her}${more}
这回她头一次肯做的事：「${first}」——${step.firstHow}。前几帖里她已经做过这件事的话，换一件同一类、更过分的。
楼主说她的口气：${step.poster}
带她在外面露（${step.exposeHow}）：开干前是${before}；完事以后是${after}。
（上面这几样是这回的路子，用楼主自己的话写，地方换成这张卡的世界里同一类的地方；不照着这几句原样抄。）

这一帖怎么接着写：
- poster 还是「${series.poster}」，说话的口气、口头语、怎么叫她、怎么叫她那个男人，都照他前面几帖来，一看就是同一个人。
- 标题看得出是第 ${n} 回（真人发连载帖那样标一下，比如带"（${n}）""又""续"）。
- 开头接上一帖：一两句提上回的事（上回在哪、玩到哪一步），楼里有人要过的，这回兑现一两样，说明是谁要的。
- 这回的地方、由头、玩法跟前几回不一样。口头语照用，可是前几帖里的整句话不再用一遍（比如上一帖的开头、收尾那几句，她上回说过的原话），只在拿她跟上回比的时候提一句。
- 一定要有一件具体的事：这回她自己做了什么上回不肯做的（谁先开的口、她说了什么、做到了哪一步）。
- 照片里有露出的那几张（在外面掀裙子、拉开衣服、不穿内裤出门、完事带出去那种），配文里要讲到：在哪、旁边有没有人、她怎么露的、露的时候什么样子。
- 回帖的人里有追着这个连载看的老面孔${faces.length ? `（${faces.join('、')} 前面回过，可以再出来，不算重名；其余几条都是新网名）` : ''}，他们拿她跟前几回比：${step.crowd}
`;
}

/**
 * 续帖的配文（caption）要求。格式、篇幅跟头一帖一样（lib/dark-story.js 的 storyCaptionBrief：
 * 字符串数组，一段一个，7 到 10 段，合起来 1000 到 1600 字）；那边的格式改了，这里的数字跟着改。
 * 头一帖那一句讲的是"怎么把她弄上手的"（被他随手一摸就高潮、被拉走），续帖不能照搬，所以这里另写内容。
 * @param {{poster:string, n:number}} series
 */
export function seriesCaptionText(series) {
    const n = series.n;
    return `楼主自己写的长帖正文，这是他跟她的第 ${n} 回，讲这一回从约她出来到完事的经过。写成字符串数组，一段一个，7 到 10 段，合起来 1000 到 1600 字，跟他头一帖一样的写法。（卡里如果说"配文一两句"，那是正文里扫一眼时的写法；这里写的是帖子原文，照这里写。）
  · 开头接上一帖：一两句提上回的事（在哪、玩到哪一步、楼里谁要看什么），说这已经是第 ${n} 回了。
  · 这回怎么约出来的一步一步讲：谁先找的谁、哪天几点、在哪儿见的、她穿的什么；她发来的消息、见面说的话放引号里，口气照她平时说话的样子，可是一回比一回软、一回比一回骚。这一回她是：${stepOf(n).short}（照上面"这一回她是这样"写）。
  · 第 1 张是她到了以后他拍的${n >= 3 ? '，她穿的是他叫她穿来的那一身衣服' : ''}：讲到她到了、走到他跟前的时候点一句"看第 1 张"，她知道他在拍，看着镜头，那一张里她在哪、什么样子照上面第 1 张写的说。
  · 照照片的顺序讲：讲到哪一步，点一句"看第 N 张"，那一张里的姿势、地方和她的表情照上面列的写，对得上。开干之前、完事以后带她在外面露的那几张，讲清在哪、旁边有没有人、她怎么露的、露的时候什么样子。
  · 一定有一件具体的事：她这回自己做了什么上回不肯做的，谁先开的口、她说了什么、做到了哪一步；楼主拿她头一回的样子跟现在对着说。
  · 中间夹着拿她那个绿帽男人开涮；说到她男人只说"她老公""她男人"，不写名字。她的名字和姓、外人给她起的外号、她公司和上班住的地方的名字都不写，只点行当。
  · 口气跟他前面几帖一样（上面给了他上一帖的原文）：一看就是同一个人，口头语、叫她的叫法、粗话的路数都照着来；第一人称，口语、短句，不写成小说，不分析她心里怎么想，不打比方。
  · 最后一两句收尾，跟前几帖的收尾（上面列着）不一样：从她刚发来的一条消息、她走的时候说的一句话、他打算下回带她去哪儿、楼里谁点的下回想看什么里挑一样收，只挑一样；前几帖用过的收法这回不用。`;
}

/** 楼主回来更新时，这一回她是什么态度（第 1 回返回 ''）。 */
export function followupRoundLine(n) {
    n = n | 0;
    if (n <= 1) return '';
    if (n === 2) return `这是他跟她的第 2 回：更新里她嘴上还在骂他、叫他把照片删了，可他让她做的她一样没推。`;
    if (n === 3) return `这是他跟她的第 3 回：更新里她是讨好他的，完事了还黏着他，问他下回什么时候；他叫她出去露她就去，露完还巴巴地等他夸。`;
    return `这是他跟她的第 ${n} 回：更新里她是求着他的，完事了还跪着求他再来一回、求他把这几张也发上来，还问楼里的人想看她做什么，她照着做。`;
}
