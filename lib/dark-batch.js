// 暗格刷帖一次选多人（0.26，代号 B）。
// 用户原话："刷帖功能可以一次选择多个角色生成多个帖子"。
//
// 刷帖按钮点了弹选人面板（lib/apps/darkforum.js），选几个人出几帖；"随便来一帖"是原来不点名的那一下。
// 每个人出的是她那条连载的下一回（没有就是头一帖），规矩照 lib/dark-series.js（index.js 里的 write 去调）。
// 几帖的文字同时写，同时最多 LIMIT 个请求；哪一帖先写好先进列表；一帖失败不影响别的，失败的留在列表顶上，有"重试""不要了"。
// 写好的帖子交给 lib/dark-draw.js 排队画（onPost 里调 enqueuePost）。
//
// 这里只管排队和状态，不碰酒馆的东西（node 能直接跑）。正在写、写失败的只在这一次打开里记着（刷新页面就没了，帖子本身照常存着）。
//
// 一批（12-20 晚，用户：等这一批帖子都写完了、编完了再画；哪一帖先写好就先编那一帖，见 lib/dark-draw.js）：一次选两个人以上，这几帖算一批（job.batch 一个批号）。
// onPost 收到的 job.batch 非空 = 这一帖属于还开着的那一批（index.js 交给 DarkDraw.enqueuePost 的 { batch }）；
// 这一批每一帖都有了结果（写成、写失败都算），或者开工 BATCH_WAIT_MS 以后还有没写完的，就调 onBatchClose 关这一批（DarkDraw.closeBatch）。
// 关了以后才写好的那帖、点"重试"写出来的那帖，job.batch 是空的，按单帖算。
//
// 接口：
//   setup({ write(chatId, job) → Promise<post|null>, onPost(chatId, post, job), onChange(chatId), onBatchClose?(chatId, batch), getCs?(chatId) })
//   start(chatId, picks)   picks = [{ want: 名字（'' = 随便来一帖）, label? }]；返回排上的 job 的 id
//   retry(chatId, jobId) / drop(chatId, jobId)
//   jobsOf(chatId) → [{ id, want, label, status: 'wait'|'writing'|'failed', err }]（先排的在前）
//   busyNames(chatId) → 这会儿正在写、排着写的人名（"随便来一帖"避开她们）
import * as Clock from './clock.js';

export const LIMIT = 3;
// 一批里最多等多久：一帖写一分钟上下（真模型 12-20 实测两帖 41 秒），5、6 帖分两轮写（同时最多 3 个），两轮加起来一般不到两分钟。
// 开工两分钟还有没写完的，就不等它，先编先画已经写好的。
export let BATCH_WAIT_MS = 120 * 1000;
export function setBatchWait(ms) { BATCH_WAIT_MS = ms; }      // 测试用

let deps = null;
const jobs = new Map();   // chatId → job[]
const batches = new Map();   // `${chatId}|${批号}` → { ids: Set<jobId>, timer, closed }
let seq = 0;

function closeBatch(chatId, id) {
    const b = batches.get(`${chatId}|${id}`);
    if (!b || b.closed) return;
    b.closed = true;
    clearTimeout(b.timer);
    batches.delete(`${chatId}|${id}`);
    // 还没写完的那几帖：以后写好按单帖算
    for (const j of list(chatId)) if (j.batch === id) j.batch = '';
    try { deps?.onBatchClose?.(chatId, id); } catch (e) { console.warn('[smart-phone 暗格刷帖] 关一批出错', e); }
}
/** 这一批每一帖都有了结果：关。 */
function checkBatch(chatId, id) {
    if (!id) return;
    const b = batches.get(`${chatId}|${id}`);
    if (!b) return;
    const L = list(chatId);
    if ([...b.ids].every(jid => { const j = L.find(x => x.id === jid); return !j || j.status === 'failed'; })) closeBatch(chatId, id);
}

export function setup(d) { deps = d; }

export function jobsOf(chatId) { return (jobs.get(chatId) || []).map(j => ({ ...j })); }

export function busyNames(chatId) {
    return (jobs.get(chatId) || []).filter(j => j.status !== 'failed' && j.want).map(j => j.want);
}

function list(chatId) {
    if (!jobs.has(chatId)) jobs.set(chatId, []);
    return jobs.get(chatId);
}
function changed(chatId) { try { deps?.onChange?.(chatId); } catch (e) { console.warn('[smart-phone 暗格刷帖] 刷新界面出错', e); } }

export function start(chatId, picks = []) {
    const L = list(chatId);
    const ids = [];
    const seen = new Set(L.filter(j => j.status !== 'failed').map(j => j.want).filter(Boolean));
    const fresh = [];
    for (const p of picks) {
        const want = String(p?.want || '');
        if (want && seen.has(want)) continue;      // 她这一帖已经在写了
        if (want) seen.add(want);
        const job = { id: `dj${Date.now().toString(36)}${(seq++).toString(36)}`, want, label: p?.label || want || '随便来一帖', status: 'wait', err: '', batch: '' };
        fresh.push(job);
        ids.push(job.id);
    }
    // 两帖以上算一批：都写好了（或者等够了）再一起编提示词、再画
    if (fresh.length > 1) {
        const id = `db${Date.now().toString(36)}${(seq++).toString(36)}`;
        for (const j of fresh) j.batch = id;
        const b = { ids: new Set(fresh.map(j => j.id)), closed: false, timer: null };
        b.timer = setTimeout(() => closeBatch(chatId, id), BATCH_WAIT_MS);
        batches.set(`${chatId}|${id}`, b);
    }
    L.push(...fresh);
    changed(chatId);
    run(chatId);
    return ids;
}

export function retry(chatId, jobId) {
    const j = list(chatId).find(x => x.id === jobId);
    if (!j || j.status !== 'failed') return;
    j.status = 'wait';
    j.err = '';
    // 重试写出来的那帖按单帖算：从它原来那一批里拿掉，那一批不等它
    const was = j.batch;
    j.batch = '';
    const b = was && batches.get(`${chatId}|${was}`);
    if (b) b.ids.delete(jobId);
    changed(chatId);
    run(chatId);
}

export function drop(chatId, jobId) {
    const L = list(chatId);
    const i = L.findIndex(x => x.id === jobId && x.status === 'failed');
    if (i < 0) return;
    L.splice(i, 1);
    changed(chatId);
}

function running() {
    let n = 0;
    for (const L of jobs.values()) n += L.filter(j => j.status === 'writing').length;
    return n;
}

function run(chatId) {
    if (!deps?.write) return;
    const L = list(chatId);
    while (running() < LIMIT) {
        const j = L.find(x => x.status === 'wait');
        if (!j) break;
        j.status = 'writing';
        changed(chatId);
        (async () => {
            let post = null, err = '';
            try { post = await deps.write(chatId, { ...j }); } catch (e) { err = String(e?.message || e || ''); }
            const cur = list(chatId);
            const i = cur.indexOf(j);
            const batch = j.batch;      // 这一批还开着才有（关了以后清成 ''）
            if (post) {
                if (i >= 0) cur.splice(i, 1);
                // 故事时间（lib/clock.js）：帖子是什么时候发的，存 stamp
                try { const cs = deps.getCs?.(chatId); if (cs && post.stamp == null) post.stamp = Clock.stamp(cs); } catch { /* 不要紧 */ }
                try { deps.onPost?.(chatId, post, { ...j, batch }); } catch (e) { console.error('[smart-phone 暗格刷帖] 帖子收尾出错', e); }
            } else if (i >= 0) {
                j.status = 'failed';
                j.err = err || '没写出来（看看手机 API 设置）';
            }
            checkBatch(chatId, batch);
            changed(chatId);
            // 空出位子：所有聊天里排着的接着写
            for (const id of jobs.keys()) run(id);
        })();
    }
}
