// 照片的来历（0.26，代理 G）。
//
// 每张图一条记录，存在这个聊天的手机状态里：cs.photoProv = { v: 1, recs: { [键]: 记录 } }（键是图片地址；地址太长的换成一串短码）。
// 一条记录：
//   { url, tag?,                    // 图片地址；画图画出来的带着当初的 pic 标签
//     by,                           // 谁拍的：'self' 她自拍 | 'sent' 她发来的（别人给她拍的）| 'op' 暗格楼主拍的 | 'net' 网友发的
//                                   //         | 'other' 她转来的别人的照片 | 'user' 他自己的（相册现拍、他传的）| 'shot' 聊天截图
//     byName?,                      // 拍的、发的那个人（楼主网名、网友名、发图的人）
//     who: [名字],                  // 照片里是谁
//     src: { type, thread?, groupId?, groupName?, platform?, postId?, title?, round?, author? },
//                                   // 从哪来：type = 'sms' 私聊 | 'group' 群聊 | 'post' 帖子 | 'comment' 帖子下面的评论 | 'shot' 截图 | 'album' 相册
//     stamp?,                       // 故事时间（lib/clock.js 的 stamp）；老图没有
//     place?,                       // 在哪（从画面里认出来的：酒店、浴室……）
//     text?,                        // 补一句（截图是截的哪一段）
//     holders?: [{ name, how, stamp }] }   // 后来又到了谁手里（产生时在场的人不用记，扫聊天就知道）
//
// 记录分两半：产生的那一刻记下来的（上面这些，画图插件出图时 State.setPicUrl 里调 onDrawn），
// 和扫这个聊天推出来的（这张图出现在哪些对话、帖子、评论、转发里）。老图没有记下来的，按推出来的补，不报错。
//
// ── 别人会调的 ──
//   note(cs, url, info)            自己产生图的路记一条（P 的聊天截图就调这个），info 的字段同上面的记录；返回记录。
//       截图的写法：PhotoProv.note(cs, url, { by: 'shot', who: ['她的名字'], src: { type: 'shot', thread: '对方名字' 或 groupId/groupName },
//                                          text: '他跟顾清棠的聊天截图（第 12 到 18 条）' })
//   onDrawn(cs, tag, url)          画图画出来一张（State.setPicUrl 里调，别处不用调）
//   addHolder(cs, url, name, how)  这张图又到了谁手里（how：'relay' 转发 | 'resend' 再发一遍 | 'post' 放进帖子 | 'forward' 转帖）
//   of(cs, url)                    合起来的一条记录（记下来的 + 推出来的），不是图返回 null
//   list(cs)                       这个聊天里所有画出来的图的记录（新的在前）
//   describe(cs, url, o?)          一句话来历，给模型看："顾清棠 昨天 在私聊里发给他的自拍，在浴室"
//   provLines(cs, images, o?)      一组图（地址或 pic 标签）的来历，几句连成一段；没有能说的返回 ''
//   bucketOf(rec) / BUCKETS        相册里按来源分的那一层：'self' 她们自拍的 | 'post' 帖子里的 | 'other' 别人拍的 | 'shot' 聊天截图 | 'user' 你的
//   findAsked(cs, o)               他这句是不是在要一张已经有的图（"上次那张""酒店那张"）；对得上返回 { urls, recs, from, line }，拿不准返回 null
//   planResend / pendingNote / applyResend   "上次那张"那一回合：发之前定好发哪张、提示词里那一段、回来以后把原图贴上
//   configure({ contact, group })  查联系人、查群的办法（state.js 里配好了；node 里单测可以不配）
//
// 不 import 酒馆的东西，node 能直接跑。用词一律写"记录"。
import * as Clock from './clock.js';

const MAX_RECS = 2000;
let deps = { contact: () => null, group: () => null };
export function configure(d = {}) { deps = { ...deps, ...d }; }

// ───────────────────────── 小工具 ─────────────────────────

const isTag = (s) => /^\s*<pic\b/i.test(String(s || ''));
const isUrl = (s) => typeof s === 'string' && !isTag(s) && /^(https?:|data:image\/|blob:|\/)/i.test(s.trim());
function attr(tag, name) {
    const m = String(tag || '').match(new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i'));
    return m ? m[1] : '';
}
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
/** 记录的键：地址本身；太长的（data: 图）换成短码。 */
export function keyOf(url) {
    const u = String(url || '').trim();
    return u.length > 300 ? `h:${hash(u)}:${u.length}` : u;
}
function bag(cs) {
    if (!cs.photoProv || typeof cs.photoProv !== 'object') cs.photoProv = { v: 1, recs: {} };
    if (!cs.photoProv.recs || typeof cs.photoProv.recs !== 'object') cs.photoProv.recs = {};
    return cs.photoProv.recs;
}
function nowStamp(cs) { try { return Clock.stamp(cs); } catch { return null; } }
const uniq = (a) => [...new Set(a.filter(Boolean))];
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const PF = { moments: '朋友圈', forum: '贴吧', xhs: '小红书', dark: '匿名论坛' };

/** 一条（地址或 pic 标签）→ 地址；没画出来的返回 ''。 */
function urlOf(cs, entry) {
    if (isUrl(entry)) return entry.trim();
    if (isTag(entry)) { const u = cs?.picUrls?.[entry]; return typeof u === 'string' ? u : ''; }
    return '';
}

// 画面里认得出来的地方
const PLACE_EN = [
    [/\bhotel/, '酒店'], [/bathroom|shower|bathtub|\bbath\b/, '浴室'], [/car interior|in car|\bcar\b|backseat/, '车里'], [/\boffice\b/, '办公室'],
    [/kitchen/, '厨房'], [/living room|\bsofa\b|\bcouch\b/, '客厅'], [/classroom/, '教室'], [/\bgym\b|locker room/, '健身房'], [/elevator/, '电梯里'],
    [/stairwell|staircase|\bstairs\b/, '楼梯间'], [/toilet|restroom/, '厕所'], [/\bpark\b/, '公园'], [/\bbeach\b/, '海边'], [/onsen|hot spring/, '温泉'],
    [/\bpool\b/, '泳池'], [/balcony/, '阳台'], [/fitting room|changing room/, '试衣间'], [/rooftop/, '天台'], [/\balley\b|\bstreet\b/, '街上'],
    [/\btrain\b|subway/, '车厢里'], [/bedroom|on bed|\bbed\b/, '床上'],
];
const PLACE_ZH = /酒店|宾馆|旅馆|卧室|床上|浴室|浴缸|淋浴间|车里|车上|办公室|厨房|客厅|沙发上|教室|健身房|更衣室|电梯里?|楼梯间|厕所|卫生间|公园|海边|沙滩|温泉|泳池|阳台|试衣间|天台|巷子|车厢|会议室|宿舍|包厢|KTV|走廊|仓库|楼道/;
/** 从 pic 标签、帖子里讲经过的话里认出在哪。 */
export function placeOf(tag, ...texts) {
    const zh = `${attr(tag, 'zh')} ${texts.filter(Boolean).join(' ')}`;
    const m = zh.match(PLACE_ZH);
    if (m) return m[0];
    const en = String(attr(tag, 'prompt') || '').toLowerCase();
    for (const [re, z] of PLACE_EN) if (re.test(en)) return z;
    return '';
}
const isSelfie = (tag) => /\bselfie\b|mirror selfie/i.test(attr(tag, 'prompt')) || /自拍/.test(attr(tag, 'zh'));
const isAlbumTag = (tag) => /^album_/.test(attr(tag, 'n'));
function whoOfTag(tag) {
    const many = attr(tag, 'SUBJECTS');
    if (many) return many.split(/[,，、]/).map(s => s.trim()).filter(Boolean);
    const one = attr(tag, 'SUBJECT');
    return one ? [one] : [];
}
function isDarkOpContact(c) {
    return !!c && !!c.net && (c.netData?.darkOp === true || (c.netFrom?.platform === 'dark' && c.netData?.gender === '男'));
}
function groupInfo(gid) {
    try { const g = deps.group(gid); if (g) return g; } catch { /* 查不到 */ }
    return { name: '', members: [] };
}

// ───────────────────────── 扫这个聊天：每张图出现在哪 ─────────────────────────

/**
 * 挨个看这个聊天里的每一处图，交给 fn(entry, occ)。entry 是地址或 pic 标签；occ 说它在哪：
 *   { type:'sms', thread, msg, me } / { type:'group', groupId, msg, me } / { type:'post', platform, post }
 *   { type:'comment', platform, post, c } / { type:'relay', thread|groupId, msg, item }
 * 转发的帖子卡片另交给 onForward(occ)：{ thread|groupId, msg, f }
 */
function walk(cs, fn, onForward = null) {
    let seq = 0;
    const call = (entry, occ) => { if (entry) fn(entry, { ...occ, seq: seq++ }); };
    for (const [thread, msgs] of Object.entries(cs?.threads || {})) {
        for (const msg of (Array.isArray(msgs) ? msgs : [])) {
            if (!msg) continue;
            if (msg.pic) call(msg.pic, { type: 'sms', thread, msg, me: !!msg.me });
            for (const p of (Array.isArray(msg.images) ? msg.images : [])) call(p, { type: 'sms', thread, msg, me: !!msg.me });
            for (const item of (msg.relay?.items || [])) if (item?.kind === 'image') call(item.url, { type: 'relay', thread, msg, item });
            if (msg.forward && onForward) onForward({ thread, msg, f: msg.forward });
        }
    }
    for (const [groupId, msgs] of Object.entries(cs?.groupThreads || {})) {
        for (const msg of (Array.isArray(msgs) ? msgs : [])) {
            if (!msg) continue;
            if (msg.pic) call(msg.pic, { type: 'group', groupId, msg, me: !!msg.me });
            for (const item of (msg.relay?.items || [])) if (item?.kind === 'image') call(item.url, { type: 'relay', groupId, msg, item });
            if (msg.forward && onForward) onForward({ groupId, msg, f: msg.forward });
        }
    }
    for (const [key, platform] of [['moments', 'moments'], ['forum', 'forum'], ['xhs', 'xhs'], ['darkForum', 'dark']]) {
        for (const post of (Array.isArray(cs?.[key]) ? cs[key] : [])) {
            if (!post) continue;
            const imgs = Array.isArray(post.images) && post.images.length ? post.images : (post.pic ? [post.pic] : []);
            for (const p of imgs) call(p, { type: 'post', platform, post });
            for (const sub of ['comments', 'replies']) {
                for (const c of (Array.isArray(post[sub]) ? post[sub] : [])) {
                    for (const p of (Array.isArray(c?.images) ? c.images : [])) call(p, { type: 'comment', platform, post, c });
                }
            }
        }
    }
}

/** 这一处是图出生的地方（不是转来、挑来的）：写的是 pic 标签，或者帖子把画好的地址写回来了。 */
function isBirth(entry, occ) {
    if (occ.type === 'relay') return false;
    if (isTag(entry)) return true;
    if (occ.type === 'post' && occ.post?.resolvedFromPic) return true;
    return false;
}

const postAuthor = (platform, p) => (platform === 'xhs' ? p.user : platform === 'moments' ? (p.authorName || p.from) : p.author) || p.from || '';
const commentAuthor = (c) => c?.author || c?.user || c?.authorName || c?.from || '';

/** 出生的那一处 → 来历（谁拍的、谁在里面、从哪来）。 */
function originOf(cs, entry, occ) {
    const tag = isTag(entry) ? entry : '';
    const r = { by: 'sent', byName: '', who: [], src: { type: occ.type } };
    const tagWho = whoOfTag(tag);
    if (occ.type === 'sms' || occ.type === 'group') {
        const msg = occ.msg || {};
        if (occ.type === 'sms') r.src.thread = occ.thread;
        else { r.src.groupId = occ.groupId; r.src.groupName = groupInfo(occ.groupId).name || ''; }
        const sender = occ.me ? '' : (msg.from || occ.thread || '');
        const subs = Array.isArray(msg.subjects) && msg.subjects.length > 1 ? msg.subjects : [];
        r.who = uniq(subs.length ? subs : [msg.subject, ...tagWho].filter(Boolean).length ? [msg.subject, ...tagWho] : [sender]);
        r.byName = sender;
        let c = null;
        try { c = sender ? deps.contact(sender) : null; } catch { c = null; }
        if (occ.me) r.by = 'user';
        else if (isDarkOpContact(c)) r.by = 'op';
        else if (r.who.length && sender && !r.who.includes(sender)) r.by = 'other';
        else if (tag && isSelfie(tag)) r.by = 'self';
        else if (c?.net) r.by = 'net';
        else r.by = 'sent';
        r.place = placeOf(tag, msg.content);
        if (Number.isFinite(msg.stamp)) r.stamp = msg.stamp;
        return r;
    }
    const post = occ.post || {};
    r.src.platform = occ.platform;
    r.src.postId = post.id || '';
    r.src.title = clip(post.title || post.content || post.body || '', 30);
    const author = postAuthor(occ.platform, post);
    r.src.author = author;
    if (post.series?.n) r.src.round = post.series.n;
    if (occ.type === 'comment') {
        const c = occ.c || {};
        const ca = commentAuthor(c);
        r.byName = ca;
        r.who = uniq([c.photoOf, ...tagWho, occ.platform === 'dark' ? post.woman : ''].filter(Boolean));
        r.by = occ.platform === 'dark' || c.isUpdate ? 'op' : (tag && isSelfie(tag) ? 'self' : 'net');
        r.commentBy = ca;
        r.place = placeOf(tag, c.content || c.text, post.how);
        if (Number.isFinite(c.stamp)) r.stamp = c.stamp;
        return r;
    }
    // 帖子本身
    r.byName = author;
    const mine = post.from === 'user' || post.kind === 'user';
    r.who = uniq([post.woman, ...tagWho].filter(Boolean));
    if (tag && isAlbumTag(tag)) r.by = 'user';
    else if (occ.platform === 'dark' && post.kind === 'npc') r.by = 'op';
    else if (mine) r.by = 'user';
    else if (tag && isSelfie(tag)) r.by = 'self';
    else {
        let c = null;
        try { c = author ? deps.contact(author) : null; } catch { c = null; }
        r.by = (!c && !post.commandedByUser && !post.selfPosted) || c?.net ? 'net' : 'sent';
    }
    if (!r.who.length && !mine && author && r.by !== 'net') r.who = [author];
    if (!r.who.length && r.by === 'net' && author) r.who = [author];
    r.place = placeOf(tag, post.how, post.photoNote);
    if (Number.isFinite(post.stamp)) r.stamp = post.stamp;
    return r;
}

/** 这一处图在谁眼前：私聊是他和她，群里是群里的人，转发的是收到的人，帖子是看帖的人。 */
function holdersAt(occ) {
    if (occ.type === 'sms' || (occ.type === 'relay' && occ.thread)) return [occ.thread];
    if (occ.type === 'group' || (occ.type === 'relay' && occ.groupId)) return groupInfo(occ.groupId).members || [];
    if (occ.type === 'post') {
        const a = postAuthor(occ.platform, occ.post || {});
        const mine = occ.post?.from === 'user' || occ.post?.kind === 'user';
        return mine ? [] : [occ.platform === 'dark' && occ.post?.kind !== 'npc' ? (occ.post?.woman || '') : a].filter(Boolean);
    }
    if (occ.type === 'comment') return [commentAuthor(occ.c)].filter(Boolean);
    return [];
}
function placeName(occ) {
    if (occ.type === 'sms' || (occ.type === 'relay' && occ.thread)) return `sms:${occ.thread}`;
    if (occ.type === 'group' || (occ.type === 'relay' && occ.groupId)) return `group:${occ.groupId}`;
    return `post:${occ.platform}:${occ.post?.id || ''}`;
}

/**
 * 扫一遍：每张画出来的图 → { key, url, tag, birth, occs:[...] }。
 * @returns {Map<string, object>}
 */
function scan(cs) {
    const out = new Map();
    const fwd = [];
    walk(cs, (entry, occ) => {
        const url = urlOf(cs, entry);
        if (!url) return;
        const key = keyOf(url);
        let e = out.get(key);
        if (!e) { e = { key, url, tag: '', birth: null, occs: [], seq: occ.seq }; out.set(key, e); }
        if (isTag(entry) && !e.tag) e.tag = entry;
        e.seq = Math.max(e.seq, occ.seq);
        e.occs.push(occ);
        if (!e.birth && isBirth(entry, occ)) e.birth = { entry, occ };
    }, (f) => fwd.push(f));
    // 转发的帖子卡片：收到的人看见了那一帖里的图
    if (fwd.length) {
        const posts = new Map();
        walk(cs, (entry, occ) => { if (occ.type === 'post') { const k = `${occ.platform}:${occ.post?.id}`; posts.set(k, [...(posts.get(k) || []), entry]); } });
        for (const f of fwd) {
            for (const entry of posts.get(`${f.f?.platform}:${f.f?.postId}`) || []) {
                const e = out.get(keyOf(urlOf(cs, entry)));
                if (e) e.occs.push({ type: 'forward', thread: f.thread, groupId: f.groupId, msg: f.msg, seq: -1 });
            }
        }
    }
    return out;
}

/** 一处扫出来的 + 记下来的 → 合起来的一条记录。 */
function merge(cs, e, stored) {
    const s = stored || {};
    let base = {};
    if (e?.birth) base = originOf(cs, e.birth.entry, e.birth.occ);
    else if (e?.occs?.length) {
        // 只见过转来的、挑进帖子的：没有出生的那一处，拿第一处当来历
        const o = e.occs.find(x => x.type !== 'forward') || e.occs[0];
        base = o.type === 'forward' ? { by: 'sent', who: [], src: { type: 'sms', thread: o.thread, groupId: o.groupId } } : originOf(cs, e.tag || e.url, o);
        if (o.type === 'relay') base.by = 'other';
        base.guessed = true;
    }
    const rec = {
        url: s.url || e?.url || '',
        tag: s.tag || e?.tag || '',
        by: s.by || base.by || 'sent',
        byName: s.byName ?? base.byName ?? '',
        who: Array.isArray(s.who) && s.who.length ? s.who : (base.who || []),
        src: s.src && s.src.type ? s.src : (base.src || { type: 'sms' }),
        stamp: Number.isFinite(s.stamp) ? s.stamp : (Number.isFinite(base.stamp) ? base.stamp : null),
        place: s.place || base.place || '',
        text: s.text || '',
        holders: Array.isArray(s.holders) ? s.holders : [],
        recorded: !!stored,
        seq: e?.seq ?? -1,
    };
    if (base.commentBy && !rec.commentBy) rec.commentBy = base.commentBy;
    // 谁手里有：出现过的每一处都算上，再加上记下来的
    const seen = [];
    for (const o of (e?.occs || [])) {
        const names = o.type === 'forward' ? (o.thread ? [o.thread] : groupInfo(o.groupId).members) : holdersAt(o);
        for (const n of names) if (n && !seen.some(x => x.name === n)) seen.push({ name: n, at: placeName(o) });
    }
    for (const h of rec.holders) if (h?.name && !seen.some(x => x.name === h.name)) seen.push({ name: h.name, at: h.how || '' });
    rec.have = seen;
    rec.where = uniq((e?.occs || []).map(placeName));
    return rec;
}

// ───────────────────────── 记 ─────────────────────────

function put(cs, url, info) {
    if (!cs || !url) return null;
    const recs = bag(cs);
    const k = keyOf(url);
    const old = recs[k] || {};
    const rec = { ...old, ...Object.fromEntries(Object.entries(info || {}).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length))) };
    // 地址照存（相册里要靠它显示）；特别长的 data: 图不存，免得设置文件撑大（截图请存成文件再记）
    rec.url = String(url).length > 4000 ? '' : url;
    if (!Number.isFinite(rec.stamp)) rec.stamp = nowStamp(cs);
    recs[k] = rec;
    trim(recs);
    return rec;
}
function trim(recs) {
    const keys = Object.keys(recs);
    if (keys.length <= MAX_RECS) return;
    keys.sort((a, b) => (recs[a].stamp ?? -1) - (recs[b].stamp ?? -1));
    for (const k of keys.slice(0, keys.length - MAX_RECS)) delete recs[k];
}

/** 自己产生图的路记一条（聊天截图、传上来的图）。info 见文件开头。 */
export function note(cs, url, info = {}) {
    try { return put(cs, url, info); } catch (e) { console.warn('[smart-phone] 照片来历没记上', e); return null; }
}

/** 画图画出来一张（State.setPicUrl 里调）：这一刻的故事时间，和它在聊天里出生的那一处。 */
export function onDrawn(cs, tag, url) {
    try {
        if (!cs || !tag || !url) return;
        const recs = bag(cs);
        const k = keyOf(url);
        if (recs[k]?.src?.type) return;       // 记过了（重新载入时又写一回地址）
        let birth = null;
        walk(cs, (entry, occ) => { if (!birth && entry === tag) birth = { entry, occ }; });
        const o = birth ? originOf(cs, tag, birth.occ) : { by: isAlbumTag(tag) ? 'user' : (isSelfie(tag) ? 'self' : 'sent'), who: whoOfTag(tag), src: { type: isAlbumTag(tag) ? 'album' : 'sms' }, place: placeOf(tag) };
        delete o.commentBy;
        put(cs, url, { ...o, tag });
    } catch (e) { console.warn('[smart-phone] 照片来历没记上', e); }
}

/** 这张图又到了谁手里。 */
export function addHolder(cs, url, name, how = '') {
    try {
        if (!cs || !url || !name) return;
        const recs = bag(cs);
        const k = keyOf(url);
        const rec = recs[k] || put(cs, url, {});
        if (!Array.isArray(rec.holders)) rec.holders = [];
        if (!rec.holders.some(h => h.name === name && h.how === how)) rec.holders.push({ name, how, stamp: nowStamp(cs) });
    } catch (e) { console.warn('[smart-phone] 照片来历没记上', e); }
}

// ───────────────────────── 查 ─────────────────────────

/** 合起来的一条记录；这个聊天里没有这张图、也没记过，返回 null。 */
export function of(cs, url) {
    if (!cs || !url) return null;
    try {
        const k = keyOf(url);
        const stored = bag(cs)[k] || null;
        const e = scan(cs).get(k) || null;
        if (!e && !stored) return null;
        return merge(cs, e, stored);
    } catch (err) { console.warn('[smart-phone] 照片来历', err); return null; }
}

/** 这个聊天里所有画出来的图（加上记过的截图这类）的记录，新的在前。 */
export function list(cs) {
    if (!cs) return [];
    try {
        const recs = bag(cs);
        const scanned = scan(cs);
        const out = [];
        for (const [k, e] of scanned) out.push(merge(cs, e, recs[k] || null));
        for (const [k, r] of Object.entries(recs)) if (!scanned.has(k) && r?.url) out.push(merge(cs, null, r));
        out.sort((a, b) => ((b.stamp ?? -1) - (a.stamp ?? -1)) || (b.seq - a.seq));
        return out;
    } catch (err) { console.warn('[smart-phone] 照片来历', err); return []; }
}

export const BUCKETS = [['self', '她们自拍的'], ['post', '帖子里的'], ['other', '别人拍的'], ['shot', '聊天截图'], ['user', '你的']];
/** 相册里按来源分的那一层。 */
export function bucketOf(rec) {
    if (!rec) return 'other';
    if (rec.by === 'shot' || rec.src?.type === 'shot') return 'shot';
    if (rec.src?.type === 'post' || rec.src?.type === 'comment') return 'post';
    if (rec.by === 'self') return 'self';
    if (rec.by === 'user') return 'user';
    return 'other';
}

/** 一条记录 → 一句话（给模型看，也给界面上的小字用）。o.userName 他的名字；o.holders 带不带"转给过谁"。 */
export function sentence(cs, rec, o = {}) {
    const { userName = '他', holders = false } = o;
    if (!rec) return '';
    const he = userName || '他';
    const when = Number.isFinite(rec.stamp) ? (() => { try { return Clock.ago(cs, rec.stamp); } catch { return ''; } })() : '';
    const whenTxt = when ? ` ${when}` : '';
    const whoTxt = (rec.who || []).join('、');
    const src = rec.src || {};
    const pf = PF[src.platform] || '网上';
    const title = src.title ? `《${src.title}》` : '';
    let s = '';
    if (rec.by === 'shot' || src.type === 'shot') {
        s = rec.text || `一张聊天截图${src.thread ? `（${he}跟 ${src.thread} 的）` : src.groupName ? `（群「${src.groupName}」的）` : ''}`;
    } else if (src.type === 'post') {
        if (rec.by === 'op') s = `${pf}上「${src.author || rec.byName || '楼主'}」${src.round ? `那条连载第 ${src.round} 回` : '那一帖'}${title}里的照片，是楼主拍的${whoTxt ? ` ${whoTxt}` : ''}`;
        else if (rec.by === 'user') s = `${he}自己发在${pf}的那一帖${title}里的${whoTxt ? ` ${whoTxt} 的` : ''}照片`;
        else if (rec.by === 'net') s = `${pf}上网友「${src.author || rec.byName}」发的那一帖${title}里的照片`;
        else s = `${src.author || rec.byName || whoTxt} 发在${pf}的那一帖${title}里的${rec.by === 'self' ? '自拍' : '照片'}`;
        if (whenTxt) s += `（${when}）`;
    } else if (src.type === 'comment') {
        s = rec.by === 'op'
            ? `${pf}上「${src.author || '楼主'}」${src.round ? `连载第 ${src.round} 回` : '那一帖'}下面，楼主在评论区又发的照片${whoTxt ? `，拍的是 ${whoTxt}` : ''}`
            : `${pf}上那一帖${title}下面，「${rec.commentBy || rec.byName || src.author}」在评论区发的${rec.by === 'self' ? '自拍' : '照片'}`;
        if (whenTxt) s += `（${when}）`;
    } else if (src.type === 'album' || (rec.by === 'user' && src.type !== 'group' && src.type !== 'sms')) {
        s = `${he}相册里的${whoTxt ? ` ${whoTxt} 的` : ''}照片`;
    } else {
        const where = src.type === 'group' ? `在群「${src.groupName || '群聊'}」里发的` : `在私聊里发给${he}的`;
        const sender = rec.byName || src.thread || '';
        if (rec.by === 'user') s = `${he}${whenTxt} ${src.type === 'group' ? `发在群「${src.groupName || '群聊'}」里` : `发给 ${src.thread}`}的照片`;
        else if (rec.by === 'op') s = `暗格楼主「${sender}」${whenTxt} ${where}照片，是他拍的${whoTxt ? ` ${whoTxt}` : ''}`;
        else if (rec.by === 'self') s = `${sender}${whenTxt} ${where}自拍`;
        else if (rec.by === 'other') s = `${sender}${whenTxt} ${where}${whoTxt ? ` ${whoTxt} 的` : '别人的'}照片`;
        else if (rec.by === 'net') s = `网友 ${sender}${whenTxt} ${where}照片`;
        else s = `${sender}${whenTxt} ${where}照片${whoTxt && whoTxt !== sender ? `（照片里是 ${whoTxt}）` : '（不是自拍，别人给她拍的）'}`;
    }
    if (rec.place && !o.noPlace) s += `，在${rec.place.replace(/^在/, '')}`;
    if (holders) {
        const own = new Set([...(rec.who || []), rec.byName, src.thread, src.author].filter(Boolean));
        const later = (rec.have || []).map(h => h.name).filter(n => n && !own.has(n));
        if (later.length) s += `；后来到过 ${uniq(later).slice(0, 5).join('、')} 手里`;
    }
    return s;
}

/** 一张图（地址或 pic 标签）的来历一句话；不知道返回 ''。 */
export function describe(cs, img, o = {}) {
    const url = urlOf(cs, img);
    if (!url) return '';
    return sentence(cs, of(cs, url), o);
}

/** 一组图的来历，连成一段（一样的来历只说一次）；没有能说的返回 ''。 */
export function provLines(cs, images, o = {}) {
    try {
        const list = (Array.isArray(images) ? images : []).filter(Boolean);
        if (!list.length) return '';
        const scanned = scan(cs);
        const recs = bag(cs);
        const lines = [];
        list.forEach((img, i) => {
            const url = urlOf(cs, img);
            if (!url) return;
            const k = keyOf(url);
            const e = scanned.get(k);
            if (!e && !recs[k]) return;
            const rec = merge(cs, e || null, recs[k] || null);
            const s = sentence(cs, rec, { ...o, noPlace: true });
            if (!s) return;
            const same = lines.find(x => x.s === s);
            if (same) same.items.push({ n: i + 1, place: rec.place }); else lines.push({ s, items: [{ n: i + 1, place: rec.place }] });
        });
        if (!lines.length) return '';
        // 同一个来历只说一次，在哪一张一张跟在后面（"图1、3 在酒店，图2 在浴室"）
        const placeTail = (items, many) => {
            const by = new Map();
            for (const it of items) if (it.place) by.set(it.place, [...(by.get(it.place) || []), it.n]);
            if (!by.size) return '';
            if (by.size === 1 && [...by.values()][0].length === items.length) return `，在${[...by.keys()][0]}`;
            return `，${[...by].map(([p, ns]) => (many ? `图${ns.join('、')} 在${p}` : `在${p}`)).join('，')}`;
        };
        if (list.length === 1) return lines[0].s + placeTail(lines[0].items, false);
        return lines.map(x => `${x.items.length === list.length ? '这几张都是' : `图${x.items.map(it => it.n).join('、')}：`}${x.s}${placeTail(x.items, true)}`).join('；');
    } catch (err) { console.warn('[smart-phone] 照片来历', err); return ''; }
}

// ───────────────────────── "上次那张" ─────────────────────────

// 要的是新拍的：这些话一出现就不找旧图
const NEW_RE = /再来.{0,2}张|再拍|重拍|重新拍|换.{0,3}(?:姿势|一张|几张)|下一张|新的|继续拍|接着拍|多拍|现拍|拍.{0,3}新|别的照片|另一张|另外一张|没发过的/;
// 指着一张已经有的：那张、那几张、原图、发过的那张
const REF_RE = /(?:那|这)(?:一|两|三|几)?(?:张|组|套)(?!床|桌|椅|纸|卡|票|单|脸|嘴|皮|沙发|凳|地图|网|饼|报)|原图|发过的(?:照片|图|自拍|那)|(?:上次|上回|刚才|刚刚|之前|前面|那天|昨天|昨晚|前天|早上|上午|下午|中午)(?:你)?(?:发|拍)的(?:照片|图|自拍)/;
// 叫她拿出来：再发、发我、给我看……
const ASK_RE = /再发|重发|发我|发给我|发一下|发过来|发来|发一遍|发一次|再给我|给我看|给我发|让我看|再看|看看|再来|找出来|翻出来|传给我|传我|发群里|发到群|发出来|拿出来|还有吗|原图/;
const TIME_RE = /上次|上回|刚才|刚刚|之前|前面|那天|昨天|昨晚|前天|早上|上午|中午|下午|晚上|今天/;
const PLURAL_RE = /那(?:几|两|三)张|那组|那套|那些|几张/;
const FILLER = /上次|上回|刚才|刚刚|之前|前面|那天|昨天|昨晚|前天|早上|上午|中午|下午|晚上|今天|再发|重发|发我|发给我|发一下|发过来|发来|发一遍|发一次|再给我|给我看|给我发|让我看|再看|看看|再来|找出来|翻出来|传给我|传我|原图|那(?:一|两|三|几)?(?:张|组|套)|这(?:一|两|三|几)?(?:张|组|套)|照片|图片|你|我|她|他|把|的|了|拍|发|在|给|再|个|张|一下|呗|吧|啊|呀|嘛|吗|哦|嗯|宝贝|老婆|妈|姐|，|。|！|？|、|\s/g;

// 他话里的词 → 画面、来历里对得上的说法
const KEYS = [
    ['酒店', ['酒店', '宾馆', '旅馆', '开房', 'hotel']],
    ['浴室', ['浴室', '浴缸', '淋浴', '洗澡', '卫生间', 'bathroom', 'shower', 'bathtub']],
    ['床', ['床上', '床', '卧室', 'bed', 'bedroom']],
    ['车', ['车里', '车上', '车内', 'car']],
    ['办公室', ['办公室', '工位', '公司', 'office']],
    ['厨房', ['厨房', 'kitchen']],
    ['客厅', ['客厅', '沙发', 'sofa', 'couch', 'living room']],
    ['镜子', ['镜子', '对镜', 'mirror']],
    ['自拍', ['自拍', 'selfie']],
    ['旗袍', ['旗袍', 'cheongsam', 'qipao', 'china dress']],
    ['泳装', ['泳装', '泳衣', '比基尼', 'bikini', 'swimsuit']],
    ['内衣', ['内衣', '胸罩', '文胸', '内裤', 'lingerie', 'bra', 'panties', 'underwear']],
    ['丝袜', ['丝袜', '黑丝', '肉丝', '白丝', 'pantyhose', 'stockings', 'thighhighs']],
    ['睡衣', ['睡衣', '睡裙', 'pajamas', 'nightgown']],
    ['婚纱', ['婚纱', 'wedding dress']],
    ['和服', ['和服', '浴衣', 'kimono', 'yukata']],
    ['制服', ['制服', '工作服', '护士服', 'uniform', 'nurse']],
    ['裙', ['裙子', '短裙', '长裙', '连衣裙', 'skirt', 'dress']],
    ['裸', ['全裸', '光着', '没穿', '脱光', '裸', 'nude', 'naked']],
    ['健身', ['健身', '运动', '瑜伽', 'gym', 'sportswear', 'yoga', 'sports bra']],
    ['海边', ['海边', '沙滩', 'beach']],
    ['温泉', ['温泉', 'onsen', 'hot spring']],
    ['泳池', ['泳池', 'pool']],
    ['教室', ['教室', 'classroom']],
    ['阳台', ['阳台', 'balcony']],
    ['公园', ['公园', 'park']],
    ['腿', ['大腿', '腿', 'legs', 'thighs']],
    ['奶', ['奶子', '奶', '胸', '乳', 'breasts']],
    ['屁股', ['屁股', '臀', 'ass', 'butt']],
    ['小穴', ['小穴', '逼', 'pussy']],
    ['口', ['口交', '含着', '舔', 'fellatio', 'oral']],
    ['后入', ['后入', '趴着', 'doggystyle', 'from behind']],
    ['骑', ['骑在', '女上', 'cowgirl', 'girl on top']],
    ['事后', ['事后', '完事', 'after sex', 'cum']],
    ['跪', ['跪着', '跪', 'kneeling']],
];
const SRC_KEYS = [
    ['post', /帖子|帖里|发帖|楼里|那帖/], ['dark', /暗格|匿名论坛|论坛上/], ['moments', /朋友圈/], ['xhs', /小红书/], ['forum', /贴吧/],
    ['group', /群里|群上/], ['op', /楼主/], ['shot', /截图/], ['comment', /评论区|评论里/],
];

/** 一条记录拿来对词的那一串字：画面、来历、地方、谁。 */
function docOf(cs, rec) {
    const tag = rec.tag || '';
    return [attr(tag, 'zh'), String(attr(tag, 'prompt') || '').toLowerCase(), attr(tag, 'outfit'), rec.place, (rec.who || []).join(' '), rec.src?.title, rec.text, sentence(cs, rec)].filter(Boolean).join(' | ');
}

/**
 * 他这句是不是在要一张已经有的图。拿不准返回 null（照常新画）。
 * @param {object} cs
 * @param {object} o
 * @param {string} o.said 他说的那句话
 * @param {string} [o.thread] 私聊的对方
 * @param {string} [o.groupId] 群聊
 * @param {string[]} [o.members] 群里的人
 * @param {string[]} [o.names] 认得的人名（联系人），话里点了名的拿来对"照片里是谁"
 * @returns {{urls:string[], recs:object[], from:string, line:string}|null}
 */
export function findAsked(cs, { said = '', thread = '', groupId = '', members = [], names = [], userName = '他' } = {}) {
    try {
        const t = String(said || '').trim();
        if (!t || t.length > 120) return null;
        if (NEW_RE.test(t) || !REF_RE.test(t) || !ASK_RE.test(t)) return null;
        // 他话里的线索
        const keys = KEYS.filter(([, al]) => al.some(a => /[一-鿿]/.test(a) && t.includes(a)));
        const srcs = SRC_KEYS.filter(([, re]) => re.test(t)).map(([k]) => k);
        const roundM = t.match(/第\s*([0-9一二三四五六七八九十]+)\s*(?:回|次|帖|期)/);
        const ZHN = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
        const round = roundM ? (parseInt(roundM[1], 10) || ZHN[roundM[1]] || 0) : 0;
        const named = (names || []).filter(n => n && n.length >= 2 && t.includes(n) && n !== thread);
        const timeCue = (t.match(TIME_RE) || [])[0] || '';
        // 认不出来的描述（"笑得很甜的那张"）：剩下的字拿来跟画面的中文说明对两个字两个字地对
        let rest = t;
        for (const [, al] of KEYS) for (const a of al) rest = rest.split(a).join('');
        for (const n of named) rest = rest.split(n).join('');
        rest = rest.replace(/第\s*[0-9一二三四五六七八九十]+\s*(?:回|次|帖|期)/g, '').replace(FILLER, '');
        for (const [, re] of SRC_KEYS) rest = rest.replace(new RegExp(re.source, 'g'), '');
        const bigrams = [];
        for (let i = 0; i + 1 < rest.length; i++) if (/[一-鿿]{2}/.test(rest.slice(i, i + 2))) bigrams.push(rest.slice(i, i + 2));
        const hasCue = keys.length || srcs.length || round || named.length;

        // 她（她们）手里有的图
        const holdersWanted = groupId ? new Set(members || []) : new Set([thread]);
        const all = list(cs).filter(r => r.url);
        const here = (r) => (r.where || []).includes(groupId ? `group:${groupId}` : `sms:${thread}`);
        const holds = (r) => here(r) || (r.have || []).some(h => holdersWanted.has(h.name))
            || ((r.by === 'self' || r.by === 'sent') && (r.who || []).some(n => holdersWanted.has(n)) && r.src?.type !== 'comment');
        const cands = all.filter(holds);
        if (!cands.length) return null;

        const nowSt = nowStamp(cs);
        const scored = cands.map((r, rank) => {
            const doc = docOf(cs, r);
            // 画面本身（pic 标签里）写着的比只在帖子经过里提到的更对得上
            const own = `${attr(r.tag, 'zh')} ${String(attr(r.tag, 'prompt') || '').toLowerCase()} ${attr(r.tag, 'outfit')}`;
            let cue = 0;
            for (const [, al] of keys) if (al.some(a => own.includes(a))) cue += 7; else if (al.some(a => doc.includes(a))) cue += 5;
            for (const s of srcs) {
                if (s === 'post' && (r.src?.type === 'post' || r.src?.type === 'comment')) cue += 4;
                else if ((s === 'dark' || s === 'moments' || s === 'xhs' || s === 'forum') && r.src?.platform === s) cue += 4;
                else if (s === 'group' && r.src?.type === 'group') cue += 3;
                else if (s === 'op' && r.by === 'op') cue += 3;
                else if (s === 'shot' && bucketOf(r) === 'shot') cue += 5;
                else if (s === 'comment' && r.src?.type === 'comment') cue += 4;
            }
            if (round && r.src?.round === round) cue += 8;
            for (const n of named) if ((r.who || []).includes(n)) cue += 4;
            let fuzzy = 0;
            if (bigrams.length) { const zh = `${attr(r.tag, 'zh')} ${r.text || ''} ${r.src?.title || ''}`; fuzzy = bigrams.filter(b => zh.includes(b)).length; }
            let score = cue + fuzzy * 2;
            // 新的优先；眼前这个对话里的优先
            score += 3 / (1 + rank * 0.5);
            if (here(r)) score += 2;
            if (timeCue && Number.isFinite(r.stamp) && Number.isFinite(nowSt)) {
                const dd = Math.floor(nowSt / 1440) - Math.floor(r.stamp / 1440);
                if (/昨天|昨晚/.test(timeCue)) score += dd === 1 ? 5 : -3;
                else if (/前天/.test(timeCue)) score += dd === 2 ? 5 : -3;
                else if (/刚才|刚刚/.test(timeCue)) score += nowSt - r.stamp < 180 ? 3 : -2;
            }
            return { r, score, cue, fuzzy };
        }).sort((a, b) => b.score - a.score);

        let best;
        if (hasCue) {
            best = scored.find(x => x.cue > 0);
            if (!best) return null;                                // 说了是哪张，一张都对不上：照常新画
        } else if (bigrams.length >= 2) {
            best = scored.find(x => x.fuzzy >= 1);
            if (!best) return null;
        } else {
            // 只说了"上次那张""刚才那张"：这个对话里最近的一张（不是他自己发的）
            const msgs = (groupId ? cs.groupThreads?.[groupId] : cs.threads?.[thread]) || [];
            const byKey = new Map(scored.map(x => [keyOf(x.r.url), x]));
            for (let i = msgs.length - 1; i >= 0 && !best; i--) {
                const m = msgs[i];
                if (!m || m.me) continue;
                for (const p of [m.pic, ...(Array.isArray(m.images) ? m.images : [])].reverse()) {
                    const x = p ? byKey.get(keyOf(urlOf(cs, p))) : null;
                    if (x && x.r.by !== 'user') { best = x; break; }
                }
            }
            if (!best) return null;
        }
        // 两张一样对得上又分不出先后：照常新画（宁可新画，不发不相干的）
        const second = scored.find(x => x !== best && x.cue === best.cue && hasCue && x.score === best.score);
        if (second && second.r.src?.postId !== best.r.src?.postId) return null;

        let picked = [best.r];
        if (PLURAL_RE.test(t)) {
            // 那几张：同一帖、同一批消息里的
            const same = (r) => (best.r.src?.postId && r.src?.postId === best.r.src.postId && r.src?.type === best.r.src.type)
                || (best.r.src?.type === 'sms' && r.src?.type === 'sms' && r.src?.thread === best.r.src.thread && r.by === best.r.by && Math.abs((r.stamp ?? 0) - (best.r.stamp ?? 0)) <= 10 && Number.isFinite(r.stamp));
            picked = [best.r, ...all.filter(r => r !== best.r && same(r))].slice(0, 6);
        }
        // 谁来发：私聊是她；群里是手里有这张图的人（发过它的、照片里的）
        let from = thread;
        if (groupId) {
            const m = new Set(members || []);
            from = [best.r.byName, ...(best.r.who || []), ...(best.r.have || []).map(h => h.name)].find(n => n && m.has(n)) || '';
            if (!from) return null;
        }
        const what = picked.length > 1 ? `这 ${picked.length} 张` : '这一张';
        const line = `${sentence(cs, best.r, { userName })}${picked.length > 1 ? `（同一${best.r.src?.postId ? '帖' : '回'}的 ${picked.length} 张）` : ''}`;
        return { urls: picked.map(r => r.url), recs: picked, from, line, what };
    } catch (err) { console.warn('[smart-phone] 找旧照片', err); return null; }
}

// 发之前定好的那一回（模块里记着，回来时用；只管下一回合）
let pending = null;

/**
 * 发出去之前：他这句要的是已经有的图就记下来，返回 true（这一回合不画新的）。不是的清掉上一回的，返回 false。
 * @param {string} chatId
 * @param {object} cs
 * @param {object} o 同 findAsked，另加 target（私聊对方名或群 id）、groupName
 */
export function planResend(chatId, cs, o = {}) {
    pending = null;
    const hit = findAsked(cs, o);
    if (!hit) return false;
    pending = { chatId, target: o.groupId || o.thread, groupId: o.groupId || '', groupName: o.groupName || '', at: Date.now(), userName: o.userName || '他', ...hit };
    return true;
}

/** 提示词里这一回合的那一段（不是"上次那张"的回合返回 ''）。 */
export function pendingNote(chatId) {
    const p = pending;
    if (!p || p.chatId !== chatId) return '';
    const he = p.userName || '他';
    const n = p.urls.length;
    const who = p.from || '她';
    const intoGroup = p.groupId ? `发进群里` : `再发给${he}`;
    return `## 这一回合：${he}要的是已经有的照片
${he}这句要的是之前那${n > 1 ? `几张（${n} 张）` : '张'}照片，不是新拍的：${p.line}。
${who} 这一回合把那${n > 1 ? '几' : ''}张照片原样${intoGroup}：照片由插件贴在 ${who} 这一回合第一条消息下面，不重新拍，所以这一回合一个 pic 标签也不写。
你只写 ${who} 发照片时打的字：一两句，照 ${who} 平时跟${he}说话的口气，可以顺口提一句这张是什么时候、在哪拍的（照上面的来历说，不编别的）；不说找不到、发不了、删了，也不说"原图""插件"这类字眼。`;
}

/**
 * 回复回来以后：把原图贴在她这一回合的消息上（模型还是写了 pic 的，换掉、不画新的）。
 * @param {object} parsed 解析出来的手机块（sms / group）
 * @param {string} chatId
 * @param {object} cs
 * @param {object} o { target: 私聊对方名或群 id }
 * @returns {boolean} 贴上了没有
 */
export function applyResend(parsed, chatId, cs, { target = '' } = {}) {
    const p = pending;
    if (!p || p.chatId !== chatId || (target && p.target !== target) || Date.now() - p.at > 15 * 60 * 1000) return false;
    pending = null;
    try {
        const isGroup = !!p.groupId;
        if (!parsed) return false;
        if (isGroup && !Array.isArray(parsed.group)) parsed.group = [];
        if (!isGroup && !Array.isArray(parsed.sms)) parsed.sms = [];
        const list = isGroup ? parsed.group : parsed.sms;
        // 模型写的图一律不画
        for (const m of list) if (m && m.pic && !m.me) { m.pic = null; m.subjects = []; m.subject = ''; }
        const hers = list.filter(m => m && !m.me && (isGroup ? m.from === p.from : true));
        const lastTime = (list[list.length - 1] || {}).time || '';
        p.urls.forEach((url, i) => {
            let m = hers[i];
            if (!m) {
                m = isGroup
                    ? { group: p.groupName, from: p.from, content: '', time: lastTime, pic: null, subjects: [], subject: '' }
                    : { from: p.target, type: 'text', content: '', time: lastTime, me: false };
                const at = hers.length ? list.indexOf(hers[hers.length - 1]) + 1 : list.length;
                list.splice(at, 0, m);
                hers.push(m);
            }
            m.pic = url;
            m.resent = true;
            addHolder(cs, url, isGroup ? `群「${p.groupName || '群聊'}」` : p.target, 'resend');
        });
        // 只有图没有字、也没有别的内容的空消息不留
        if (isGroup) parsed.group = parsed.group.filter(g => String(g.content || '').trim() || g.pic);
        else parsed.sms = parsed.sms.filter(m => String(m.content || '').trim() || m.pic || m.type !== 'text');
        return true;
    } catch (err) { console.warn('[smart-phone] 原图没贴上', err); return false; }
}

/** 测试用：看一眼、清掉发之前定好的那一回。 */
export function _pending() { return pending; }
export function _clearPending() { pending = null; }
