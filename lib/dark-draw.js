// 暗格帖子的画图队列（0.26，代号 B）：帖子一写好就画，不等他点开。
// 用户原话："刷帖功能可以一次选择多个角色生成多个帖子，且帖子一做好就生图，不等user点进帖子才开始生成"。
// （"帖子的图点开才画"只对朋友圈、论坛、小红书还有效；暗格从 12-20 起例外。）
//
// 显卡只有一块，图一张张画。排队的顺序：
//   1. 他点开的那一帖（bump）排在最前面，画完为止；
//   2. 然后是每帖的头一张（列表上先都有封面）；
//   3. 然后一帖一帖画完（先排进来的先画）。
//
// 先编提示词（12-20 晚，用户："生成5、6个帖子能不能等所有帖子生成完毕后再跑文字编码，然后再一次性把这5、6个帖子的编码发给作图模型"）：
//   MOSS 这一路的文字编码器（7 GB）单独一个文件，跟画图模型轮流进显存；提示词先一次编完留着（画图插件 warmPicTags →
//   节点 SigCondWarm），之后每张按文字取现成的（SigCondGet），编码器就只进出一次。
//   · 一批（一次刷几帖：lib/dark-batch.js；代号 A 连着发的几帖）：enqueuePost 带 { batch }，这几帖先"等着"（e.hold），
//     最后一帖到了（{ last: true }）或者 closeBatch，这一批所有帖子还没画的图一次编完，然后才开始画。
//     等着的时候点开这一帖也不单独画（格子上写"等这一批都写好一起画"）。
//     dark-batch 那边一帖写太久（BATCH_WAIT_MS）就不等它，先关这一批；它后来写好了按单帖算。
//     A 那边万一一直不给 last：最后一帖进来以后 HOLD_IDLE_MS 自己关。
//   · 单帖（不带 batch）：头一回轮到它时，这一帖还没画的几张先一次编完（排在它头一张前面）。
//   · 画图模型的文字编码器在模型文件里（SDXL 那些）、电脑上没装节点：deps.canWarm 回 false，这种不等、写好就画，也不编。
//   · 编好的提示词按文字取，跟画的先后无关，所以交给画图插件的一次只有 WINDOW = 1 张：他点开一帖，最多等正在画的那一张。
//
// 停止画图（lib/stop-draw.js 的按钮 → 画图插件 stopAll → 'smartImageGen:stopped' 事件，或者正在画的那张报 err.stopped）：
// 队列里的帖子都标成"停了"，不再往外交；停了以后点开哪一帖（bump），那一帖接着画，别的还停着；列表上"接着画"一次全放开。
//
// 存在 cs.darkDraw 里（刷新页面、切走再回来都接得上；画好的图按 pic 标签记在 cs.picUrls 里，不重画）：
//   cs.darkDraw = { q: [{ id: 帖子 id, stop?: 1, hold?: 批号, bad?: [第几张（从 0 数）没画出来] }], front: 他点开的那一帖的 id }
// 帖子的图全画完（或者没画出来的也试过了）就从 q 里拿掉。只画当前这个聊天的；别的聊天排着的，回到那个聊天再接着画。
// 刷新页面以后还"等着"的（那一批的记录没了）：resume 时当成一批，一起编、接着画。
//
// 本文件不引酒馆的东西，node 能直接跑。真去画图的那一步由 index.js 在 setup 里给（走 triggerPicSlots 同一条路：
// window.smartImageGen.generateFromPicTag / generateGroupPicTag，画好写进 cs.picUrls）。
//
// 接口（签名定死，见 G:\插件\st-test\v27_公共说明.md 第四节）：
//   enqueuePost(chatId, postId, { front?, batch?, last? })
//        这一帖的图排进队列（帖子一写好就调）；front：排到最前面；
//        batch：批号（一串字，同一批的几帖给同一个），这一批最后一帖到了再一起编；last：这是这一批最后一帖（到了就编）
//   bump(chatId, postId)                      这一帖插到最前面（他点开了）；停了的这一帖放开接着画（还在等一批的不放开）
//   progress(chatId, postId) → { done, total }
//   onProgress(fn) → 取消函数；fn(chatId, postId, { done, total })
// 另外（index.js、列表页用）：
//   setup(deps)            deps = { currentChatId(), getCs(chatId), save(), draw(chatId, post, idx, tag) → Promise<url>, ready() → bool,
//                                   warm?(chatId, [{ post, items: [{ idx, tag }] }]) → Promise   一次编完这几帖的这几张
//                                   canWarm?(chatId, post) → Promise<bool> }                     这一帖的图值不值得先编（等一批）
//   closeBatch(chatId, batch)   这一批不等了：一起编、开始画
//   resume(chatId)         换了聊天、页面刚打开：接着画这个聊天排着的
//   stopAll(chatId?)       停：队列里的都标成停了（不给 chatId 就是当前聊天）
//   resumeAll(chatId)      列表上"接着画"：停了的都放开
//   watch(chatId, postId, tag) → null | { stopped } | { held, running, started, done }   帖子详情页的格子等这张图
//   status(chatId, postId) → '' | 'held' | 'warming' | 'wait' | 'drawing' | 'stopped' | 'done'
//   pendingCount(chatId)   还没交给画图插件的张数（停止按钮上"还剩 N 张"要加上它）

export const WINDOW = 1;
export const HOLD_IDLE_MS = 150 * 1000;
const MAX = 12;
const RETRY_MS = 2500;

let deps = null;
const listeners = new Set();
const inflight = new Map();   // `${chatId}|${tag}` → { chatId, postId, idx, promise }
const waiters = new Map();    // 同上的 key → { started, done, resolveStarted, resolveDone, rejectDone }
const groups = new Map();     // `${chatId}|${批号}` → { timer }：还开着的一批
const warmedPosts = new Set();   // `${chatId}|${postId}`：这一帖这次打开页面以后编过（或者正在编）提示词了
const warming = new Set();       // `${chatId}|${postId}`：正在编
let readyTimer = null;
let soonTimer = null;
/** 同一刻排进来的几帖一起看，再定先画哪张。 */
function soon() { if (!soonTimer) soonTimer = setTimeout(() => { soonTimer = null; pump(); }, 0); }

const isUrl = (s) => typeof s === 'string' && /^(https?:\/\/|data:image\/)/i.test(s.trim());
const isTag = (s) => typeof s === 'string' && /^<pic\b/i.test(s.trim());
const keyOf = (chatId, tag) => `${chatId}|${tag}`;
const pkey = (chatId, postId) => `${chatId}|${postId}`;

function stoppedError() {
    const err = new Error('停止画图了');
    err.stopped = true;
    return err;
}

/** 这一帖排进画图的那几张（readPostImages 同一个读法，最多 12 张）。 */
function entriesOf(post) {
    const imgs = Array.isArray(post?.images) && post.images.length ? post.images : (post?.pic ? [post.pic] : []);
    return imgs.slice(0, MAX);
}

function D(cs) {
    if (!cs.darkDraw || typeof cs.darkDraw !== 'object') cs.darkDraw = { q: [], front: '' };
    if (!Array.isArray(cs.darkDraw.q)) cs.darkDraw.q = [];
    return cs.darkDraw;
}
function csOf(chatId) {
    try { return deps?.getCs?.(chatId) || null; } catch { return null; }
}
function postOf(cs, postId) {
    return (Array.isArray(cs?.darkForum) ? cs.darkForum : []).find(p => p?.id === postId) || null;
}
function urlOf(cs, entry) {
    if (isUrl(entry)) return entry;
    if (!isTag(entry)) return '';
    const u = cs?.picUrls?.[entry];
    return typeof u === 'string' && u ? u : '';
}
function save() { try { deps?.save?.(); } catch { /* 不要紧 */ } }

/** 这一帖还要画的：[{ idx, tag }]（没画、没在画、没记成画不出来的）。 */
function todoOf(chatId, cs, e, post) {
    const out = [];
    const bad = new Set(e.bad || []);
    entriesOf(post).forEach((tag, idx) => {
        if (!isTag(tag) || urlOf(cs, tag) || bad.has(idx) || inflight.has(keyOf(chatId, tag))) return;
        out.push({ idx, tag });
    });
    return out;
}
function busyIn(chatId, postId) {
    for (const f of inflight.values()) if (f.chatId === chatId && f.postId === postId) return true;
    return false;
}

export function progress(chatId, postId) {
    const cs = csOf(chatId);
    const post = postOf(cs, postId);
    if (!post) return { done: 0, total: 0 };
    const list = entriesOf(post).filter(x => isTag(x) || isUrl(x));
    return { done: list.filter(x => urlOf(cs, x)).length, total: list.length };
}

export function status(chatId, postId) {
    const cs = csOf(chatId);
    if (!cs) return '';
    const p = progress(chatId, postId);
    if (p.total && p.done >= p.total) return 'done';
    if (busyIn(chatId, postId)) return 'drawing';
    const e = D(cs).q.find(x => x.id === postId);
    if (!e) return '';
    if (e.stop) return 'stopped';
    if (e.hold) return 'held';
    if (warming.has(pkey(chatId, postId))) return 'warming';
    return 'wait';
}

export function onProgress(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(chatId, postId) {
    const p = progress(chatId, postId);
    for (const fn of listeners) { try { fn(chatId, postId, p); } catch (e) { console.warn('[smart-phone] 画图进度回调出错', e); } }
}

export function setup(d) { deps = d; }

/** 这一帖在队列里的那一项（没有就加在后面）。 */
function ensure(cs, postId, { front = false } = {}) {
    const dd = D(cs);
    let e = dd.q.find(x => x.id === postId);
    if (!e) { e = { id: postId }; if (front) dd.q.unshift(e); else dd.q.push(e); }
    else if (front) { dd.q.splice(dd.q.indexOf(e), 1); dd.q.unshift(e); }
    return e;
}

export function enqueuePost(chatId, postId, { front = false, batch = '', last = false } = {}) {
    const cs = csOf(chatId);
    const post = postOf(cs, postId);
    if (!post || !entriesOf(post).some(isTag)) { if (batch && last) closeBatch(chatId, batch); return; }
    const e = ensure(cs, postId, { front });
    delete e.stop;
    batch = batch ? String(batch) : '';
    // 单帖：先问一下值不值得编（问的结果记着，轮到它头一张时用；还没问回来就照编，编不了的画图插件那边什么都不做）
    if (!batch && deps?.warm && deps.canWarm) {
        const k = pkey(chatId, postId);
        Promise.resolve().then(() => deps.canWarm(chatId, post)).then((ok) => { if (!ok) warmedPosts.add(k); }, () => {});
    }
    if (batch && deps?.warm) {
        e.hold = batch;
        const gk = `${chatId}|${batch}`;
        const g = groups.get(gk) || {};
        clearTimeout(g.timer);
        g.timer = setTimeout(() => closeBatch(chatId, batch), HOLD_IDLE_MS);
        groups.set(gk, g);
        // 画图模型不用先编（文字编码器在模型文件里、电脑上没装节点）：这一帖不等，写好就画
        if (deps.canWarm) {
            Promise.resolve().then(() => deps.canWarm(chatId, post)).then((ok) => {
                if (ok || e.hold !== batch) return;
                delete e.hold;
                warmedPosts.add(pkey(chatId, postId));     // 编不了，也别在头一张前面再试
                save(); emit(chatId, postId); soon();
            }, () => {});
        }
    }
    save();
    emit(chatId, postId);
    if (batch && last) closeBatch(chatId, batch);
    else soon();
}

/** 这一批不等了：还在等的几帖一起编提示词（一次），然后开始画。 */
export function closeBatch(chatId, batch) {
    batch = String(batch || '');
    const gk = `${chatId}|${batch}`;
    const g = groups.get(gk);
    if (g) { clearTimeout(g.timer); groups.delete(gk); }
    const cs = csOf(chatId);
    if (!cs) return;
    const held = D(cs).q.filter(e => e.hold === batch);
    if (!held.length) return;
    release(chatId, cs, held);
}

/** 这几帖放开：没停的先一起编，再排着画。编的任务排在画图那条队里，比放开以后交的头一张早，所以编好了才画。 */
function release(chatId, cs, held) {
    const list = [];
    for (const e of held) {
        delete e.hold;
        if (e.stop) continue;
        const post = postOf(cs, e.id);
        if (!post) continue;
        const k = pkey(chatId, e.id);
        warmedPosts.add(k);
        const items = todoOf(chatId, cs, e, post);
        if (items.length) list.push({ post, items, k });
    }
    const n = list.reduce((s, x) => s + x.items.length, 0);
    if (deps?.warm && n >= 2) {
        for (const x of list) warming.add(x.k);
        let p;
        try { p = deps.warm(chatId, list.map(({ post, items }) => ({ post, items }))); } catch (err) { p = Promise.reject(err); }
        Promise.resolve(p).then(() => {}, (err) => {
            // 停了、换模型了：轮到哪一帖时那一帖自己再编
            for (const x of list) warmedPosts.delete(x.k);
            if (!err?.stopped && !err?.modelSwitched) console.warn('[smart-phone 暗格画图] 提示词没能先编，每张现编：', err?.message || err);
        }).finally(() => {
            for (const x of list) { warming.delete(x.k); emit(chatId, x.post.id); }
        });
    }
    save();
    for (const e of held) emit(chatId, e.id);
    soon();
}

export function bump(chatId, postId) {
    const cs = csOf(chatId);
    const post = postOf(cs, postId);
    if (!post) return;
    const p = progress(chatId, postId);
    if (p.total && p.done >= p.total) return;
    if (!todoOf(chatId, cs, { bad: [] }, post).length && !busyIn(chatId, postId)) return;
    const e = ensure(cs, postId);
    delete e.stop;
    D(cs).front = postId;      // 还在等一批的：放开以后它头一个画
    save();
    emit(chatId, postId);
    soon();
}

export function resume(chatId) {
    if (!chatId) { soon(); return; }
    prune(chatId);
    // 刷新页面以前还在等的那一批（批的记录没了）：一起放开
    const cs = csOf(chatId);
    if (cs) {
        const orphan = D(cs).q.filter(e => e.hold && !groups.has(`${chatId}|${e.hold}`));
        if (orphan.length) release(chatId, cs, orphan);
    }
    soon();
}

export function resumeAll(chatId) {
    const cs = csOf(chatId);
    if (!cs) return;
    for (const e of D(cs).q) { delete e.stop; emit(chatId, e.id); }
    save();
    soon();
}

/** 停：这个聊天队列里的帖子都标成停了；排着还没交出去、有格子在等的，告诉格子停了。 */
export function stopAll(chatId) {
    chatId = chatId || deps?.currentChatId?.();
    const cs = csOf(chatId);
    if (!cs) return;
    const dd = D(cs);
    for (const e of dd.q) e.stop = 1;
    dd.front = '';
    for (const [k, w] of [...waiters]) {
        if (!k.startsWith(`${chatId}|`) || inflight.has(k)) continue;
        waiters.delete(k);
        w.rejectDone(stoppedError());
    }
    save();
    for (const e of dd.q) emit(chatId, e.id);
}

/** 还没交给画图插件的张数（停了的不算；等一批的算）。 */
export function pendingCount(chatId) {
    const cs = csOf(chatId);
    if (!cs) return 0;
    let n = 0;
    for (const e of D(cs).q) {
        if (e.stop) continue;
        const post = postOf(cs, e.id);
        if (post) n += todoOf(chatId, cs, e, post).length;
    }
    return n;
}

/**
 * 帖子详情页的一个格子要等这张图。
 * @returns {null | {stopped:true} | {stopped:false, held:boolean, running:boolean, started:Promise<void>, done:Promise<string|null>}}
 *   null：不归这里管（不是这一帖那 12 张里的、已经画好了、没装好）；held：这一帖在等这一批都写好
 */
export function watch(chatId, postId, tag) {
    if (!deps || !isTag(tag)) return null;
    const cs = csOf(chatId);
    const post = postOf(cs, postId);
    if (!post) return null;
    const idx = entriesOf(post).indexOf(tag);
    if (idx < 0 || urlOf(cs, tag)) return null;
    const k = keyOf(chatId, tag);
    const f = inflight.get(k);
    if (f) return { stopped: false, held: false, running: true, started: Promise.resolve(), done: f.promise };
    const e = ensure(cs, postId);
    if (e.stop) return { stopped: true };
    // 上回没画出来的：他又在看这一帖了，排回去再画一次
    if (e.bad?.includes(idx)) { e.bad = e.bad.filter(i => i !== idx); if (!e.bad.length) delete e.bad; }
    let w = waiters.get(k);
    if (!w) {
        w = {};
        w.started = new Promise((res) => { w.resolveStarted = res; });
        w.done = new Promise((res, rej) => { w.resolveDone = res; w.rejectDone = rej; });
        w.done.catch(() => {});      // 格子那边接着；没人接也别报"没处理的错"
        waiters.set(k, w);
    }
    save();
    pump();
    // pump 可能已经把它交出去了
    const f2 = inflight.get(k);
    if (f2) return { stopped: false, held: false, running: true, started: Promise.resolve(), done: f2.promise };
    return { stopped: false, held: !!e.hold, running: false, started: w.started, done: w.done };
}

/** 下一张画哪个：点开的那帖 → 各帖的头一张 → 一帖一帖。停了的、还在等一批的不画。 */
function nextJob(chatId) {
    const cs = csOf(chatId);
    if (!cs) return null;
    const dd = D(cs);
    const live = [];
    for (const e of dd.q) {
        if (e.stop || e.hold) continue;
        const post = postOf(cs, e.id);
        if (post) live.push({ e, post });
    }
    if (dd.front) {
        const f = live.find(x => x.e.id === dd.front);
        const t = f && todoOf(chatId, cs, f.e, f.post)[0];
        if (t) return { chatId, postId: f.e.id, post: f.post, ...t };
    }
    for (const { e, post } of live) {
        const t = todoOf(chatId, cs, e, post)[0];
        if (t && t.idx === 0) return { chatId, postId: e.id, post, ...t };
    }
    for (const { e, post } of live) {
        const t = todoOf(chatId, cs, e, post)[0];
        if (t) return { chatId, postId: e.id, post, ...t };
    }
    return null;
}

/** 画完了的帖子从队列里拿掉；帖子已经删了的也拿掉。 */
function prune(chatId) {
    const cs = csOf(chatId);
    if (!cs) return;
    const dd = D(cs);
    const before = dd.q.length;
    dd.q = dd.q.filter((e) => {
        const post = postOf(cs, e.id);
        if (!post) return false;
        return busyIn(chatId, e.id) || todoOf(chatId, cs, e, post).length > 0;
    });
    if (dd.front && !dd.q.some(e => e.id === dd.front)) dd.front = '';
    if (dd.q.length !== before) save();
}

function pump() {
    if (!deps) return;
    const chatId = deps.currentChatId?.();
    if (!chatId) return;
    let ready = false;
    try { ready = !!deps.ready?.(); } catch { ready = false; }
    if (!ready) {
        // 画图插件还没加载好（页面刚打开）：过一会儿再看
        if (!readyTimer) readyTimer = setTimeout(() => { readyTimer = null; pump(); }, RETRY_MS);
        return;
    }
    while (inflight.size < WINDOW) {
        const j = nextJob(chatId);
        if (!j) break;
        start(j);
    }
    prune(chatId);
}

/** 单帖头一回轮到它（不是一批里放开的）：这一帖还没画的几张先一次编完（排在这张图前面）。 */
function warmPost(j) {
    const { chatId, postId, post } = j;
    const k = pkey(chatId, postId);
    if (!deps?.warm || warmedPosts.has(k)) return;
    const cs = csOf(chatId);
    const e = D(cs).q.find(x => x.id === postId) || {};
    const items = todoOf(chatId, cs, e, post);
    if (items.length < 2) return;
    warmedPosts.add(k);
    warming.add(k);
    let p;
    try { p = deps.warm(chatId, [{ post, items }]); } catch (err) { p = Promise.reject(err); }
    Promise.resolve(p).then(() => {}, (err) => {
        warmedPosts.delete(k);      // 停了、换模型了：下回轮到它再编
        if (!err?.stopped && !err?.modelSwitched) console.warn('[smart-phone 暗格画图] 提示词没能先编，每张现编：', err?.message || err);
    }).finally(() => { warming.delete(k); emit(chatId, postId); });
}

function start(j) {
    const { chatId, postId, post, idx, tag } = j;
    const k = keyOf(chatId, tag);
    warmPost(j);
    let promise;
    try { promise = Promise.resolve(deps.draw(chatId, post, idx, tag)); } catch (err) { promise = Promise.reject(err); }
    const rec = { chatId, postId, idx, promise };
    inflight.set(k, rec);
    const w = waiters.get(k);
    if (w) { waiters.delete(k); w.resolveStarted(); promise.then(w.resolveDone, w.rejectDone); }
    emit(chatId, postId);
    promise.then((url) => {
        inflight.delete(k);
        if (!url) markBad(chatId, postId, idx);
        emit(chatId, postId);
        pump();
    }, (err) => {
        inflight.delete(k);
        if (err?.stopped) stopAll(chatId);
        else {
            console.warn('[smart-phone 暗格画图] 这张没画出来：', err?.message || err);
            markBad(chatId, postId, idx);
        }
        emit(chatId, postId);
        pump();
    });
}

function markBad(chatId, postId, idx) {
    const cs = csOf(chatId);
    if (!cs) return;
    const e = D(cs).q.find(x => x.id === postId);
    if (!e) return;
    e.bad = [...new Set([...(e.bad || []), idx])];
    save();
}

/** 测试用：现在交出去的几张。 */
export function inflightTags() { return [...inflight.values()].map(f => ({ chatId: f.chatId, postId: f.postId, idx: f.idx })); }
