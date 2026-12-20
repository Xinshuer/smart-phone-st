// 0.25 在帖子下面叫楼主发照片，楼主把照片发在评论区（用户 12-20 提的）。
//
// 他在贴吧、小红书、匿名论坛（卡里叫"暗格"）的帖子下面评论，话里是叫楼主发照片（"发张自拍""再来一张""看看腿"），
// 楼主是随机网友的时候，楼主回他的那一条带着照片：
//   · 贴吧、小红书：楼主还没有档案的，先照这一帖写出这个人（跟"加好友"同一个函数 makeNetContact），存成"网上认识的"联系人，
//     但还没加好友（contact.netStranger = true，帖子下面的按钮还是"加好友"；点了就是同一个人，不再写一份）。
//     没有形象的先抽一张形象、抽出来直接定下来，再照他的话排照片（画图插件的 planShots，跟"叫她发帖"同一条路）。
//   · 匿名论坛：楼主是男的，照片拍的是帖子里那个女人（卡里的人，形象是卡里的，不用抽），
//     照这一帖的构图表（darkforum-api.js 的 SHOTS）挑这一帖没发过的，默认不露脸。
// 固定角色发的帖、她的小号帖、他自己的帖不走这里。
// 这里只有判断、提示词里的那一句和组照片；界面、调模型、画形象由 index.js 传进来（deps）。
import * as State from './state.js';
import * as Journal from './journal.js';
import { IMAGE_REQUEST_RE } from './image-request.js';
import { picAttr, describePicTag, buildPicTag } from './social.js';
import { FORE_SHOTS, DURING_SHOTS, AFTER_SHOTS, UPDATE_SHOTS, buildDarkPicTag } from './darkforum-api.js';
import { withExpr, updateExprKey } from './darkforum-expr.js';

const PF = { forum: '贴吧', xhs: '小红书', dark: '匿名论坛' };

// ───────────────────────── 他是不是在要照片 ─────────────────────────

// 表里这几个词单独出现时多半不是要照片（"照片好看""自拍绝了""直播吗"）：要同时有叫她做的字才算
const SOFT = /^(照片|相片|图片|图像|自拍|selfie|穿搭|视频|录像|直播|镜子前|走光)$/i;
const ASK_VERB = /发|拍|来|再|看看|看下|看一?眼|给我|让我|想看|求|晒|露|秀|瞧|show/i;

/** 他这句评论是不是叫楼主发照片。用的是私聊判断"这回合要不要图"的同一张表（lib/image-request.js）。 */
export function isPhotoAsk(text) {
    const t = String(text || '').trim();
    if (!t || !IMAGE_REQUEST_RE.test(t)) return false;
    const all = [...t.matchAll(new RegExp(IMAGE_REQUEST_RE.source, 'gi'))].map(m => m[0]);
    if (all.some(w => !SOFT.test(w))) return true;
    return ASK_VERB.test(t.replace(/自拍|selfie/gi, ''));
}

/** 要几张：评论里最多带 3 张。"几张""一组"给 3 张，说了数的照数，别的 1 张。 */
export function photoCount(text) {
    const t = String(text || '');
    const m = t.match(/([1-9]|一|两|二|三|四|五|六|七|八|九|十)\s*张/);
    if (m) {
        const n = { 一: 1, 两: 2, 二: 2, 三: 3 }[m[1]] || parseInt(m[1], 10) || 3;
        return Math.max(1, Math.min(3, n));
    }
    if (/几张|一组|多发|多来|一套|全发|都发/.test(t)) return 3;
    return 1;
}

// ───────────────────────── 楼主是不是随机网友 ─────────────────────────

/**
 * 这一帖的楼主能不能走"评论区发照片"：
 *   { kind: 'nick', nick }      贴吧、小红书上刷到的陌生人发的帖（有没有档案看 nick 能不能对上"网上认识的"联系人）
 *   { kind: 'contact', name }   加过好友的网友照他说的发的帖（作者名就是联系人名）
 *   { kind: 'dark' }            匿名论坛上别的男人发她的帖（kind: 'npc'）
 *   null                        不走（他自己的帖、她的小号帖、固定角色的帖、她用小号发的暗格帖）
 */
export function posterKind(platform, post) {
    if (!post) return null;
    if (platform === 'dark') return post.kind === 'npc' && post.woman ? { kind: 'dark' } : null;
    if (platform !== 'forum' && platform !== 'xhs') return null;
    if (post.from === 'user' || post.selfPosted) return null;
    const author = platform === 'xhs' ? post.user : post.author;
    if (post.commandedByUser) {
        const c = State.findContact(author);
        return c?.net ? { kind: 'contact', name: c.name } : null;
    }
    if (post.from === 'stranger' && author) return { kind: 'nick', nick: String(author) };
    return null;
}

/** 这个聊天里网名是 nick 的网友联系人（加没加好友都算）。 */
export function netContactByNick(chatId, nick) {
    return (State.load().contacts || []).find(c => c.net && c.netChat === chatId && c.netData?.nick === nick) || null;
}

// ───────────────────────── 还没加好友的网友 ─────────────────────────

// 正在写档案的（评论区要照片时写的）：键是"聊天|平台|网名"，值是写档案的 promise（写好返回联系人名，没写成返回 ''）
const pendingStrangers = new Map();
/** 加好友前先等一下：这个人的档案要是正在因为评论区要照片在写，写完再说（免得写出两个人）。 */
export async function waitStranger(key) {
    const p = pendingStrangers.get(key);
    if (p) { try { await p; } catch { /* 没写成 */ } }
}

/**
 * 档案正文里"怎么认识的"改成评论区的版本（还没加好友）。原来那份留在 netFriendRaw，加了好友换回去。
 * 原来那份见 social.js 的 netFriendText。
 */
function strangerText(raw, { userName, platform, title, female }) {
    const ta = female ? '她' : '他';
    return String(raw || '')
        .replace(/怎么认识的：[^\n]*/, `怎么认识的：${userName} 在${PF[platform] || '网上'}上刷到${ta}发的帖${title ? `《${String(title).slice(0, 40)}》` : ''}，在下面评论叫${ta}发照片，${ta}在评论区回了他、发了照片，顺手点开他的主页，知道了他是谁。两个人还没加好友、没私聊过，${ta}不编跟他打过交道的旧事。${ta}跟这张卡里别的人也都不认识。`)
        .replace('从通过好友申请那一刻起就对他动了心', '从看到他的评论、点开他主页那一刻起就对他动了心');
}

/** 把刚写好的联系人标成"还没加好友"。 */
function markStranger(name, { userName, platform, title }) {
    const c = State.findContact(name);
    if (!c) return;
    c.netStranger = true;
    c.netFriendRaw = c.rawContent;
    c.rawContent = strangerText(c.rawContent, { userName, platform, title, female: c.netData?.gender !== '男' });
    if (c.netData) { c.netData.metAt = c.netData.friendAt || Date.now(); delete c.netData.friendAt; }
    State.save();
}

/**
 * 他点了"加好友"、这个人已经因为评论区要照片存过了：就是这个人，不再写一份。秒通过（跟加好友一样），
 * 档案换回加了好友的那份，会话进聊天列表，记一条"加了好友"。返回联系人名。
 */
export function befriend(c, { chatId, platform, post, nick, userName = '他' } = {}) {
    if (!c?.netStranger) return c?.name || '';
    delete c.netStranger;
    if (c.netFriendRaw) { c.rawContent = c.netFriendRaw; delete c.netFriendRaw; }
    if (c.netData) c.netData.friendAt = Date.now();
    State.save();
    if (chatId) {
        State.activateChatThread(chatId, c.name);
        const ta = c.netData?.gender === '男' ? '他' : '她';
        Journal.log(chatId, {
            kind: 'friend', who: [c.name], venue: `sms:${c.name}`,
            text: `${userName} 在${PF[platform] || '网上'}刷到「${nick || c.netData?.nick || ''}」的帖${post?.title ? `《${Journal.clip(post.title, 30)}》` : ''}（之前在评论区叫${ta}发过照片），加了好友；${ta}叫 ${c.name}`,
        });
    }
    try { toastr.success(`「${nick || c.netData?.nick || c.name}」通过了你的好友申请（就是在评论区给你发照片的 ${c.name}），现在可以私信了`, '', { timeOut: 5000 }); } catch { /* 没有 toastr */ }
    return c.name;
}

// ───────────────────────── 形象：没有就抽，抽了就定 ─────────────────────────

/**
 * 他要照片之前先把这个人的脸定下来：眼前没有形象的抽一张，抽出来直接定下来（跟联系人页"就用这张"一样）；
 * 有形象没定的把眼前这张定下来。返回 { drew, ok, error }。
 * @param {(name:string)=>Promise<string>} genRef index.js 的 genRefCore（会调画图插件的 generateReferenceImage）
 */
export async function ensureFace(name, genRef) {
    const has = () => { const a = State.findContact(name)?.anchor; return !!a?.referenceImage && !State.refIsLost?.(a); };
    let drew = false;
    if (!has()) {
        try {
            await genRef(name);
        } catch (err) {
            // 画到一半换了画图模型：新模型下有就用，没有按新模型再抽一张（跟联系人页"抽一张"一样）
            if (!err?.modelSwitched) return { drew: false, ok: false, error: err };
            if (!has()) {
                try { await genRef(name); } catch (e2) { return { drew: false, ok: false, error: e2 }; }
            }
        }
        drew = true;
    }
    const c = State.findContact(name);
    if (!c?.anchor?.referenceImage) return { drew, ok: false, error: new Error('没有拿到形象') };
    if (!c.anchor.locked) { State.setRefLocked(c.anchor, true); State.save(); }
    return { drew, ok: true };
}

// ───────────────────────── 照片 ─────────────────────────

// 男网友（油腻下头男）发自己的照片：自拍那几种，他的长相照档案（画图插件按 oily-netizen 的样子画）
const MALE_SHOTS = [
    { pose: '', zh: '举着手机自拍，脸凑得很近', tags: '1boy, solo, male focus, selfie, from above, upper body, looking at viewer, indoors' },
    { pose: '', zh: '对着镜子自拍，站着', tags: '1boy, solo, male focus, mirror selfie, holding phone, standing, cowboy shot, indoors' },
    { pose: '', zh: '坐在车里驾驶座上自拍', tags: '1boy, solo, male focus, selfie, car interior, sitting, driver seat, upper body, looking at viewer' },
    { pose: '', zh: '光着膀子对着镜子自拍，挺着肚子', tags: '1boy, solo, male focus, mirror selfie, topless male, belly, holding phone, standing, upper body, indoors' },
];
function maleShots(name, text, n) {
    const bare = /光|脱|膀子|身材|肚子|肉/.test(text);
    const pool = MALE_SHOTS.filter(s => bare || !/topless/.test(s.tags)).sort(() => Math.random() - 0.5);
    const stamp = Date.now().toString(36);
    const out = [];
    for (let i = 0; i < n; i++) {
        const s = pool[i % pool.length];
        out.push(buildPicTag({ subject: name, outfit: /topless/.test(s.tags) ? '' : '平时', zh: s.zh, tags: s.tags, n: `ask_${stamp}_${i}` }));
    }
    return out;
}

// 匿名论坛：他话里点了哪儿，就从拍到那儿的构图里挑
const DARK_WANT = [
    [/奶|胸|乳/, /breast|nipple|paizuri/],
    [/屁股|屁眼|后面|菊|后庭|肛/, /(?<![a-z])ass(?![a-z])|anus|anal|from behind/],
    [/小穴|逼|穴|下面|阴|水/, /pussy/],
    [/腿|脚|丝袜/, /legs|thighs|feet|soles/],
    [/嘴|口|舔|含|吃/, /fellatio|licking|oral|cum on face|cum on tongue/],
    [/事后|精液|内射|射/, /cum/],
    [/露出|外面|街|户外/, /exhibitionism|outdoors|flashing/],
];
/** 匿名论坛楼主应要求再发的几张：这一帖没发过的构图，照他点的地方挑，默认不露脸（黑条、挡着、脸没拍进去）。 */
export function pickDarkShots(post, text, n) {
    const used = new Set(post.shots || []);
    const pool = [...FORE_SHOTS, ...DURING_SHOTS, ...AFTER_SHOTS, ...UPDATE_SHOTS].filter(s => !used.has(s.id));
    const want = DARK_WANT.filter(([zh]) => zh.test(text)).map(([, en]) => en);
    const fits = want.length ? pool.filter(s => want.some(re => re.test(s.tags))) : [];
    const shuffle = (a) => a.map(x => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map(x => x[1]);
    const picked = [];
    const seen = new Set();
    for (const s of [...shuffle(fits), ...shuffle(pool)]) {
        if (picked.length >= n) break;
        if (seen.has(s.pose || s.id)) continue;
        seen.add(s.pose || s.id);
        picked.push(s);
    }
    const round = post.series?.n || 1;
    return picked.map(s => withExpr(s, updateExprKey(round), round));
}

/** 一组 pic 标签里各是什么（给写回复的模型看；不带人名——评论区的人不知道她叫什么）。 */
const NTH = ['第一张', '第二张', '第三张', '第四张'];
function shotsText(images) {
    const what = (t) => picAttr(t, 'zh') || describePicTag(t).replace(/^.*?的照片——/, '');
    if (images.length === 1) return what(images[0]);
    return images.map((t, i) => `${NTH[i] || `第${i + 1}张`}：${what(t)}`).join('；');
}

// ───────────────────────── 整个流程 ─────────────────────────

/**
 * 他刚在帖子下面评论了一句：是叫随机网友楼主发照片的话，把照片备好。不是返回 null（照原来的走）。
 * 返回 { platform, author, contact, images, note, darkNote }：
 *   note     给 buildFeedReplyPrompt 的那一句（贴吧、小红书）
 *   darkNote 给 generateDarkCommentReplies 的那一句（匿名论坛）
 * @param {object} p
 * @param {'forum'|'xhs'|'dark'} p.platform
 * @param {object} p.post
 * @param {string} p.text 他的评论
 * @param {string} p.chatId
 * @param {string} p.userName
 * @param {object} p.deps index.js 里的几样：
 *   makeNetContact({chatId, platform, postId, post, nick, userName}) → nf|null   写档案存成联系人（跟加好友同一个）
 *   genRef(name) → Promise<url>                                                 抽形象（genRefCore）
 *   planShots({who, instruction, n, platform}) → Promise<picTag[]>              照他的话排照片（planCommandShots）
 *   pendingFriend(key) → Promise<name>|undefined                                 他刚点了加好友、档案还在写的
 *   toast(kind, msg)
 */
export async function prepare({ platform, post, text, chatId, userName, deps }) {
    try {
        if (!isPhotoAsk(text)) return null;
        const who = posterKind(platform, post);
        if (!who) return null;
        const n = photoCount(text);
        if (who.kind === 'dark') {
            const shots = pickDarkShots(post, text, n);
            if (!shots.length) return null;
            const stamp = Date.now().toString(36);
            const images = shots.map((s, i) => buildDarkPicTag(post.woman, s, `${post.id}_ask${stamp}_${i + 1}`, { outfit: post.outfit || '平时' }));
            return {
                platform, author: post.author, contact: '', woman: post.woman, images, shotIds: shots.map(s => s.id), male: true,
                darkNote: darkOpLine({ author: post.author, text, images: shots }),
            };
        }
        // 贴吧、小红书：先有这个人
        let name = who.kind === 'contact' ? who.name : '';
        const nick = who.kind === 'nick' ? who.nick : (State.findContact(name)?.netData?.nick || '');
        if (!name) {
            const key = `${chatId}|${platform}|${nick}`;
            let c = netContactByNick(chatId, nick);
            if (!c && deps.pendingFriend?.(key)) { await deps.pendingFriend(key); c = netContactByNick(chatId, nick); }
            if (!c && pendingStrangers.has(key)) { await waitStranger(key); c = netContactByNick(chatId, nick); }
            if (!c) {
                deps.toast?.('info', `「${nick}」看到了你的评论，正在翻相册…`);
                const job = (async () => {
                    const nf = await deps.makeNetContact({ chatId, platform, postId: post.id, post: { ...post, content: post.content || post.body || '' }, nick, userName });
                    if (!nf) return '';
                    markStranger(nf.name, { userName, platform, title: post.title || '' });
                    return nf.name;
                })();
                pendingStrangers.set(key, job);
                try { name = await job; } finally { pendingStrangers.delete(key); }
                if (!name) { deps.toast?.('warning', `「${nick}」这回没发照片（看看手机 API 设置）`); return null; }
            } else name = c.name;
        }
        const c = State.findContact(name);
        if (!c) return null;
        const male = c.netData?.gender === '男';
        // 脸：没有就抽，抽了就定
        const face = await ensureFace(name, deps.genRef);
        if (!face.ok) {
            if (!face.error?.stopped) deps.toast?.('warning', `${name} 的形象没画出来，这回没发照片（${String(face.error?.message || face.error || '').slice(0, 60)}）`);
            return null;
        }
        if (face.drew) deps.toast?.('info', `「${nick || name}」的形象抽好了，已经定下来（联系人 → 网上认识的 → ${name}）`);
        const images = male ? maleShots(name, text, n)
            : await deps.planShots({ who: name, instruction: text, n, platform: platform === 'xhs' ? '小红书' : '论坛' });
        if (!images.length) return null;
        return {
            platform, author: platform === 'xhs' ? post.user : post.author, contact: name, images, male,
            note: opLine({ author: platform === 'xhs' ? post.user : post.author, male, text, images, platform }),
        };
    } catch (e) {
        console.warn('[smart-phone] 评论区要照片没备好', e);
        return null;
    }
}

/** 给贴吧、小红书回复的模型看的那一句（放在"怎么写"里）。 */
function opLine({ author, male, text, images, platform }) {
    const ta = male ? '他' : '她';
    return `这一回 ${author} 照着他评论里要的（"${String(text).slice(0, 40)}"）发了照片：${author} 回他的那一条就是发照片时配的话，照片贴在这一条下面，评论区的人都看得见。${images.length > 1 ? `一共 ${images.length} 张，` : ''}照片里是：${shotsText(images)}。${ta}这一条对着他要的和照片里的样子说，口气照${ta}自己的脾气，不说"发不了""等会儿""你先加我"，不问他还要不要，不给照片编号（不说"图1"这种话）；${platform === 'xhs' ? '别的' : '楼下别的'}网友看见了照片可以接着起哄、夸、要更多。`;
}

/** 给匿名论坛回复的模型看的那一句。 */
function darkOpLine({ author, text, images }) {
    return `他这句是叫楼主再发照片（"${String(text).slice(0, 40)}"）：楼主「${author}」这一回照他要的又发了 ${images.length} 张，第一条楼主回的话就是发照片时配的，照片贴在这一条下面，大家都看得见。新发的是：${images.map((s, i) => `${NTH[i] || `第${i + 1}张`}：${s.zhFull || s.zh}`).join('；')}。楼主照他发帖时的口气说这几张是什么时候拍的、她当时什么样，几句话说完，不一张一张编号念；不说"没了""下回再发"；别的网友看见了新照片接着起哄。`;
}

/**
 * 回复存好以后：照片挂在楼主回他的那一条上（楼主没回的，补一条只有照片的），记一条事件。
 * @param {object} op prepare 返回的
 * @param {object} post 存着的那一帖（这回的回复已经放进去了）
 */
export function finish({ op, chatId, post, userName, text, replyTo = '' }) {
    const list = op?.platform === 'xhs' ? post?.comments : post?.replies;
    if (!op || !Array.isArray(list)) return;
    try {
        // 这回新放进去的：他刚发的那一句后面的
        let from = list.length;
        for (let i = list.length - 1; i >= 0; i--) if (list[i]?.from === 'user') { from = i + 1; break; }
        const isOp = (r) => r && (r.isOp || r.from === 'op') && (r.author === op.author || r.user === op.author);
        let r = list.slice(from).find(isOp);
        if (!r) {
            // 楼主没回这一句：补一条只有照片的
            r = op.platform === 'xhs'
                ? { from: 'op', user: op.author, text: '', replyTo: replyTo || userName, isOp: true, time: nowHHMM() }
                : { from: 'op', author: op.author, content: '', replyTo: replyTo || userName, isOp: true, time: nowHHMM() };
            list.splice(from, 0, r);
        }
        r.images = [...op.images];
        r.photoOf = op.woman || op.contact;
        r.askPhoto = true;
        if (op.shotIds) post.shots = [...(post.shots || []), ...op.shotIds];
        State.save();
        const pf = PF[op.platform] || '网上';
        const ta = op.male && op.platform !== 'dark' ? '他' : '她';
        if (op.platform === 'dark') {
            // 匿名论坛上的事照片里的女人不知道；楼主加过好友的（lib/dark-facts.js 的 isDarkOp）他知道
            const friend = (State.load().contacts || []).find(c => c.net && c.netChat === chatId && c.netFrom?.platform === 'dark' && c.netData?.nick === op.author);
            Journal.log(chatId, {
                kind: 'photo', who: friend ? [friend.name] : [], venue: `post:dark:${post.id}`,
                text: `${userName} 在匿名论坛「${Journal.clip(op.author, 16)}」的帖《${Journal.clip(post.title, 24)}》下面叫楼主再发照片（"${Journal.clip(text, 30)}"），楼主在评论区又发了 ${op.images.length} 张 ${op.woman} 的照片：${Journal.clip(shotsText(op.images), 90)}`,
            });
        } else {
            Journal.log(chatId, {
                kind: 'photo', who: [op.contact], venue: `post:${op.platform}:${post.id}`,
                text: `${userName} 在${pf}「${Journal.clip(op.author, 16)}」的帖${post.title ? `《${Journal.clip(post.title, 24)}》` : ''}下面叫${ta}发照片（"${Journal.clip(text, 30)}"），${ta}（${op.contact}）在评论区发了 ${op.images.length} 张自己的照片：${Journal.clip(shotsText(op.images), 90)}`,
            });
        }
    } catch (e) { console.warn('[smart-phone] 评论区的照片没挂上', e); }
}

function nowHHMM() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
