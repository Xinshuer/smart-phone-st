// 匿名论坛（卡里叫"后山论坛""暗格"的那个板块）的内容生成。
//
// 两种帖子：
//   1. 刷到别人的帖：一个只露网名的男人发了用户的某个女人的照片（脸挡着），配文炫耀，下面一串回复。
//   2. 用户自己发帖：晒自己的女人、问一句，下面的回复冲他、冲照片里的她。
// 卡的世界书里有这个论坛的条目时，口气、由头、禁忌都照卡里那一条来（整条给模型看）；没有就用下面内置的简版。
// 所有内容都只进插件界面，不进聊天页面。
import { callPhoneApi } from './phone-api.js';
import { getActiveWorldbookEntries } from './worldbook.js';

/** 照片的构图：给写帖子的模型看中文，给画图的模型看 tag。脸都挡着。 */
export const SHOTS = [
    { id: 'missionary', zh: '过程中，他第一人称往下拍。正常位：她仰躺着张开腿，鸡巴插在她小穴里；她一条胳膊横挡在眼睛上。', tags: '1boy, pov, missionary, sex, vaginal, lying, on back, spread legs, from above, penis, hetero, arm over eyes, covering own eyes' },
    { id: 'mating_press', zh: '过程中，他第一人称往下拍。种付位：她的腿被折到头两边，膝盖压过奶子；她两只手捂着脸。', tags: '1boy, pov, mating press, sex, vaginal, legs up, folded, from above, hetero, covering face, hands on own face' },
    { id: 'cowgirl', zh: '过程中，他第一人称拍。蹲骑：从下往上拍，她蹲在他胯上张开腿往下坐，奶子垂着；她一只手挡着脸。', tags: '1boy, pov, cowgirl position, girl on top, straddling, squatting, sex, vaginal, from below, hetero, covering face, hand over face' },
    { id: 'doggy', zh: '过程中，他第一人称往下拍。塌腰后入：从上往下拍她撅高的屁股、后腰和插到底的鸡巴；她的脸埋在床单里，只看得见散开的头发。', tags: '1boy, pov, doggystyle, sex from behind, sex, vaginal, top-down bottom-up, from behind, ass, back, hetero, face in pillow, face down' },
    { id: 'window', zh: '过程中，他第一人称拍。落地窗后入：她奶子压在玻璃上，从背后拍她的背、屁股和插着的鸡巴；她的脸朝着窗外。', tags: '1boy, standing sex, sex from behind, sex, vaginal, against glass, breasts on glass, window, from behind, back, ass, hetero, facing away' },
    { id: 'reverse_cowgirl', zh: '过程中，他第一人称往下拍。背对蹲骑：她背对他蹲着往下坐，拍的是她的背、屁股和吞着鸡巴的小穴；她的脸在画面外。', tags: '1boy, pov, reverse cowgirl position, girl on top, sex, vaginal, from behind, ass, back, hetero, head out of frame' },
    { id: 'fellatio', zh: '过程中，他第一人称往下拍。口交：她跪着含着鸡巴，他的手掌盖在她的眼睛和额头上，只看得到撑圆的嘴。', tags: "1boy, pov, fellatio, oral, kneeling, penis, from above, hetero, covering another's eyes, hand over another's eyes" },
    { id: 'anal', zh: '过程中，他第一人称往下拍。后庭：她趴着，屁股垫高，鸡巴插在她屁眼里；她的脸埋在枕头里。', tags: '1boy, pov, anal, doggystyle, sex from behind, top-down bottom-up, from behind, ass, hetero, face in pillow' },
    { id: 'after_lying', zh: '事后。她躺在床上大张着腿，小穴往外流着精液，一只手遮着脸。', tags: 'lying, on back, spread legs, pussy, cum in pussy, cumdrip, after sex, on bed, from above, covering face, hand over face' },
    { id: 'after_squat', zh: '事后。她半蹲着张开腿，一只手遮着脸，一只手撑开小穴，精液往下滴。', tags: 'squatting, spread legs, spread pussy, cum in pussy, cumdrip, after sex, covering face, hand over face' },
    { id: 'after_prone', zh: '事后。她趴着瘫在床上，屁股撅着，脸埋在枕头里，小穴和屁眼都往外流着精液。', tags: 'lying, on stomach, top-down bottom-up, ass, pussy, anus, cumdrip, after sex, face in pillow, from behind' },
    { id: 'after_m', zh: '事后。她仰躺着，自己抱着膝弯把腿张成 M 字，精液从小穴流到屁眼；她一条小臂横挡在眼睛上。', tags: 'lying, on back, m legs, spread legs, pussy, cumdrip, after sex, arm over eyes, covering own eyes' },
    { id: 'after_tongue', zh: '事后。她跪着张着嘴伸出舌头，舌头上是精液；他的鸡巴竖在她脸前，挡住半张脸。', tags: '1boy, pov, kneeling, open mouth, tongue out, cum on tongue, cum in mouth, penis on face, after fellatio, penis over eyes' },
];
/** 一帖配四张：三张过程中的（姿势各不一样）加一张事后的，照这个顺序排。avoid = 前面几帖用过的构图，尽量不重。 */
export function pickShotSet(avoid = []) {
    const used = new Set(avoid);
    const shuffle = (arr) => arr.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    const during = SHOTS.filter(s => !s.id.startsWith('after_'));
    const after = SHOTS.filter(s => s.id.startsWith('after_'));
    const fresh = (pool) => { const f = shuffle(pool.filter(s => !used.has(s.id))); return f.concat(shuffle(pool.filter(s => used.has(s.id)))); };
    return [...fresh(during).slice(0, 3), fresh(after)[0]];
}
/** 露脸的帖：把构图里挡脸的那几个 tag 拿掉。 */
const HIDE_TAGS = /,\s*(arm over eyes|covering own eyes|covering face|hands on own face|hand over face|face in pillow|facing away|head out of frame|covering another's eyes|hand over another's eyes|penis over eyes)(?=,|$)/g;
export function showFaceTags(tags) { return String(tags || '').replace(HIDE_TAGS, ''); }

/** 衣服扯开、撩起、脱了一半（她出席场合穿的那一身衣服，照片里看得见）。 */
const CLOTHES_STATE = 'open clothes, clothes lift, breasts out, no panties';

const BUILTIN_RULES = `这个论坛是匿名的成人论坛，大半夜刷的男人最多，有人在上面发自己玩过的女人的照片。
- 照片里她的脸挡着，名字和身份都不露；看她身上的衣服，看得出她是哪一行的人。
- 回复都是下流的男人：每条盯住照片里一处细节说（奶头、乳晕、指印、阴毛、被撑开的穴口、往外流的精液、屁眼、腰窝、大腿根、扯坏的衣服），说得具体；接着说自己想怎么玩她、对着照片撸了几回；有的给她的身子打分、讨原图、问同城吗、问多少钱一晚；有的拿"她老公知不知道"起哄。几条之间不盯同一处，口气不一样，口头禅不重样。
- 回复的人不知道她是谁，只看得见照片和配文；不猜她的名字。
- 网名是真人随手起的那种（外号、拼音、英文名加数字、乱打的一串字），不拿地名、职业当网名。`;

function nowHHMM() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
const clean = (s, n) => String(s || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function parseJson(resp, kind) {
    if (!resp) return null;
    try {
        const m = kind === 'array' ? resp.match(/\[[\s\S]*\]/) : resp.match(/\{[\s\S]*\}/);
        return m ? JSON.parse(m[0]) : null;
    } catch (e) {
        console.warn('[smart-phone 匿名论坛] 没解析出来：', e);
        return null;
    }
}

function cleanReplies(items, max = 9) {
    const time = nowHHMM();
    return (Array.isArray(items) ? items : [])
        .filter(r => r && r.author && r.content)
        .slice(0, max)
        .map((r, i) => ({ from: 'stranger_' + i, author: clean(r.author, 30), content: clean(r.content, 400), time }));
}

/**
 * 卡的世界书里这个论坛的条目：{ name, rules }。没有返回 { name: '匿名论坛', rules: '' }。
 * 认法：条目名里带"论坛""暗格""暗网""贴吧"，不是"某某·这一帖"那种抽签条目。
 */
export async function findForumEntry() {
    try {
        const entries = await getActiveWorldbookEntries();
        const hit = entries.find((e) => {
            const c = String(e.comment || '').trim();
            return c && !c.includes('·') && /(论坛|暗格|暗网|贴吧)/.test(c) && String(e.content || '').length > 300;
        });
        if (hit) return { name: String(hit.comment).trim(), rules: String(hit.content || '').slice(0, 9000) };
    } catch (e) {
        console.warn('[smart-phone 匿名论坛] 读世界书失败：', e);
    }
    return { name: '匿名论坛', rules: '' };
}

function rulesBlock(forum, userName) {
    if (!forum.rules) return BUILTIN_RULES;
    return `下面是这张卡里对「${forum.name}」的写法，口气、由头、禁忌都照它来。里面讲"正文怎么写他看帖、他的反应""〈记要〉""变量更新"的部分这回用不上，不用管——这回只要帖子本身。{{user}} 就是 ${userName}。
${forum.rules.replace(/\{\{user\}\}/g, userName)}`;
}

/** 给这张照片写 pic 标签：人是谁、穿哪一身衣服、什么构图。postId 放进去，保证每帖各画各的。 */
export function buildDarkPicTag(womanName, shot, postId, { outfit = '场合', nude = false, intact = false } = {}) {
    // intact = 衣服好好穿着的照片（用户自己发的生活照、自拍），不加"扯开、撩起"
    const tags = nude ? `${shot.tags}, completely nude` : (intact ? shot.tags : `${shot.tags}, ${CLOTHES_STATE}`);
    return `<pic SUBJECT="${clean(womanName, 30)}" outfit="${outfit}" n="${postId}" prompt="${tags}"/>`;
}

/**
 * 刷到一帖别人发的。
 * @param {object} p
 * @param {{name:string, profile:string}[]} p.women 用户的女人（联系人）
 * @param {string} p.userName
 * @param {{name:string, rules:string}} p.forum
 * @param {object[]} [p.recent] 前面几帖（避开同一个女人、同一种构图、同样的网名）
 * @param {string} [p.wantWoman] 用户点名要看谁
 * @returns {Promise<object|null>} 帖子；没生成出来返回 null
 */
export async function generateDarkPost({ women, userName, forum, recent = [], wantWoman = '' }) {
    if (!women?.length) return null;
    const lastWoman = recent[0]?.woman || '';
    const pool = women.filter(w => w.name !== lastWoman);
    const woman = women.find(w => w.name === wantWoman) || pick(pool.length ? pool : women);
    // 一帖四张：三张过程中的、一张事后的，姿势都不一样；尽量避开前两帖用过的
    const shots = pickShotSet(recent.slice(0, 2).flatMap(p => p.shots || [p.shot]).filter(Boolean));
    const shot = shots[0];
    const usedNames = recent.slice(0, 3).flatMap(p => [p.author, ...(p.replies || []).map(r => r.author)]).filter(Boolean).slice(0, 24);

    const sysMsg = `你在写匿名成人论坛「${forum.name}」上的一帖。只写帖子本身，照最后的格式返回 JSON，不写别的字。

${rulesBlock(forum, userName)}

这一帖：
- 发帖的是一个只露网名的男人：他玩了照片里的女人，拍了照发上来炫耀。${userName} 是她的男人，不知道这件事。
- 照片里的女人是 ${woman.name}。她的档案（只用来写对她的身子、行当和衣服，帖子里不出现她的名字和只有她有的头衔）：${clean(woman.profile, 700)}
- 这一帖一共四张照片，是同一回拍的，照顺序：
${shots.map((x, i) => `  第 ${i + 1} 张：${x.zh}`).join('\n')}
- 她身上是她出席场合穿的那一身衣服，扯开、撩起或者脱了一半，照片里看得见。

要写的：
- poster：发帖人的网名
- title：标题一行，十来二十个字，照论坛上真人起标题的样子
- caption：配文一两句，炫耀，拿她那个绿帽男人开涮；只点她的行当
- photo：两三句，这四张照片里看得见什么（照上面的构图和她档案里的身子写）
- replies：6 条左右回复。一条两到四句，另外夹一两条只有几个字的；每条换一个人的口气，有人盯着其中某一张说（"第三张那个……"），网名不重样${usedNames.length ? `，这些网名前面几帖用过了不要再用：${usedNames.join('、')}` : ''}

人物都是成年人，照成年女人的身子写；不提小孩。
只返回 JSON：{"poster":"","title":"","caption":"","photo":"","replies":[{"author":"","content":""}]}`;

    const resp = await callPhoneApi(`写「${forum.name}」上的这一帖。`, sysMsg, { temperature: 0.95, maxTokens: 32000 });
    const j = parseJson(resp, 'object');
    if (!j || !(j.caption || j.title)) return null;
    const id = `dark_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date();
    return {
        id, kind: 'npc', from: 'stranger',
        author: clean(j.poster, 30) || '匿名用户',
        title: clean(j.title, 60) || clean(j.caption, 24),
        content: clean(j.caption, 400),
        photoNote: clean(j.photo, 300),
        woman: woman.name, shot: shot.id, shots: shots.map(x => x.id),
        // 四张各一个 pic 标签（n 不一样，各画各的）；画好的地址按标签记着，回来再看不重画
        images: shots.map((x, i) => buildDarkPicTag(woman.name, x, `${id}_${i + 1}`)),
        replies: cleanReplies(j.replies),
        time: nowHHMM(), date: `${now.getMonth() + 1}-${now.getDate()}`,
        likes: Math.floor(Math.random() * 900) + 60,
    };
}

/**
 * 用户自己发的帖下面的回复（头一回，或者"刷新回复"再来几条）。
 * @param {object} p
 * @param {object} p.post 用户的帖：{title, content, woman?, showFace?, photoNote?, replies}
 * @param {string} p.nick 用户在论坛上的网名
 * @param {{name:string, profile:string}|null} p.woman 照片里的女人（没发照片是 null）
 */
export async function generateDarkUserReplies({ post, nick, userName, forum, woman = null }) {
    const had = (post.replies || []).filter(r => r.from !== 'user');
    const photoLine = woman
        ? `- 帖子带一张照片，照片里的女人是 ${woman.name}。她的档案（只用来写对她的身子和穿戴）：${clean(woman.profile, 600)}
- ${post.showFace
        ? `照片露着脸：回帖的人立刻认出她是谁，头一条回复就叫出她的名字和外人眼里那个名头，后面几条跟着认出来，拿她的身份对上照片里这副样子说。`
        : `照片里她的脸挡着：回帖的人不知道她是谁，不猜她的名字，只说照片里这具身子和帖子里写着的。`}`
        : '- 这一帖只有字，没有照片。';
    const sysMsg = `你在写匿名成人论坛「${forum.name}」上一帖下面的回复。只写回复，照最后的格式返回 JSON 数组，不写别的字。

${rulesBlock(forum, userName)}

这一帖是楼主自己发的（他的网名是「${nick}」）：一个男人晒自己的女人、问大家话。
${photoLine}

要写的：${had.length ? '新冒出来的' : ''} 6 条左右回复，照论坛上真人回帖的样子，长短不齐、各说各的：
- 有两三个字的，有一句话的，有两三句的；一条只说一件事。
- 有的冲楼主（叫他楼主、兄弟，笑他、羡慕他、问他），有的只冲照片里的她（盯她身上一处，说得具体），有的接楼上那一条，有的问（同城吗、有没有后续、原图）。他帖子里问了什么，有人认真答、有人起哄、有人歪楼。
- 没有楼主自己回的那一条；网名不重样${had.length ? `，这些网名已经回过了不要再用：${had.map(r => r.author).slice(-16).join('、')}；已经有人说过的话不再说一遍` : ''}。

人物都是成年人；不提小孩。
只返回 JSON 数组：[{"author":"网名","content":"回复"}]`;
    const prompt = `标题：${clean(post.title, 80)}\n正文：${clean(post.content, 600)}${post.photoNote ? `\n照片：${clean(post.photoNote, 600)}` : ''}${had.length ? `\n\n已经有的回复：\n${had.slice(-8).map(r => `${r.author}：${clean(r.content, 100)}`).join('\n')}` : ''}`;
    const resp = await callPhoneApi(prompt, sysMsg, { temperature: 0.95, maxTokens: 32000 });
    return cleanReplies(parseJson(resp, 'array'));
}

/**
 * 用户在某一帖下面回了一句以后，接他这句话的几条回复。
 * 别人的帖：楼主和别的网友回他；他自己的帖：网友接着回他。
 */
export async function generateDarkCommentReplies({ post, userComment, nick, userName, forum }) {
    const mine = post.kind === 'user';
    const thread = (post.replies || []).slice(-8).map(r => `${r.from === 'user' ? nick : r.author}：${clean(r.content, 100)}`);
    const sysMsg = `你在写匿名成人论坛「${forum.name}」上一帖下面的回复。只写回复，照最后的格式返回 JSON 数组，不写别的字。

${rulesBlock(forum, userName)}

网名「${nick}」的人刚在这一帖下面回了一句，接下来出现 3 条回复，都是看到他这句话以后说的：
- ${mine ? `这一帖就是「${nick}」自己发的，回他的都是别的网友。` : `楼主「${post.author}」看到了，第一条由他来回；其余是别的网友。`}
- 每一条都接着他那句话说，看得出是在回他；口气各不一样，长短不齐。
- 回帖的人不知道「${nick}」是谁${mine ? '' : '，更不知道照片里的女人跟他有什么关系'}。
- 没有「${nick}」自己回的；网名不重样。

人物都是成年人；不提小孩。
只返回 JSON 数组：[{"author":"网名","content":"回复"}]`;
    const prompt = `标题：${clean(post.title, 80)}\n正文：${clean(post.content, 400)}${post.photoNote ? `\n照片：${clean(post.photoNote, 200)}` : ''}${thread.length ? `\n\n已经有的回复：\n${thread.join('\n')}` : ''}\n\n「${nick}」刚回：${clean(userComment, 200)}`;
    const resp = await callPhoneApi(prompt, sysMsg, { temperature: 0.9, maxTokens: 32000 });
    return cleanReplies(parseJson(resp, 'array'), 4).map(r => ({ ...r, replyTo: nick, isOp: !mine && r.author === post.author }));
}
