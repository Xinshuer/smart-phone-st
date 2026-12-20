// 表情包（v27-H2）。
//
// 库放在电脑上（G:\插件\表情包库\：index.json + files\，代号 H1 收的），不进插件仓库。
// 电脑上的姿势库服务（card-mcp 的 draw_poses，8189 端口）把这个目录发在 /stickers/ 下。
// 插件头一回连上时把 index.json 和图拉下来存在本机，以后不连电脑也能用：
//   TauriTavern：window.__TAURITAVERN__.api.extension.store（命名空间 smart-phone，表 stickers：JSON 键 index、Blob 键 = 图的存储名）
//   普通酒馆：IndexedDB 库 smart-phone-stickers（kv 表放 index，blobs 表放图）
// 库是空的、连不上的时候：提示词里不加表情包那一段、输入框旁不出表情按钮，别的照常。
//
// 对外的接口（别人会调的）：
//   init({ profileOf, onChange })        启动时调一次：读本机存着的库；本机是空的就在后台试着从电脑拉一次
//   count() → 已有几张；ready() → 读完本机的库没有
//   sync({ url?, onProgress? }) → Promise<{ ok, count, added, base, error? }>   从电脑同步（设置页"同步表情包库"按钮）
//   turnBlock({ kind, names, said, userName, rnd? }) → '' | 一段提示词   手机回合要不要放"可以发表情包"那一段（掷骰子在这里）
//   pick(name, emo) → { id, emo, desc, type } | null                    按情绪从这个人的常用表情包里挑一张
//   favorites(name) → 这个人常用的十来张
//   label(st) → '〔表情包：嗔怒，一只叉腰的猫〕'                          给模型看的字
//   urlOf(id) → 图的地址（本机 blob 的 object URL）；没读到返回 ''
//   all() → 全部表情包（表情面板用）；emos() → 情绪表
//   settingsOf() → { url }；setUrl(url)
// 消息上记的字段：{ type: 'sticker', sticker: <存储名>, emo: '嗔怒', content: label(st) }。
// 模型写的标签见 lib/protocol.js 的 STICKER（<STICKER FROM="角色名" TIME="HH:MM" EMO="嗔怒"/>，群里加 GROUP="群名"）。

import { setStickerResolver, stickerTagLine } from './protocol.js';
import { stickerStyle } from './live-style.js';
import { cut } from './text-safe.js';

const NS = 'smart-phone';
const TABLE = 'stickers';
const IDB_NAME = 'smart-phone-stickers';
const FAV_N = 12;

let lib = { emos: [], stickers: [] };          // stickers: [{ id, file, emo[], pools[], desc, type }]
const urls = new Map();                          // id → object URL
let loaded = false;
let profileOf = () => '';
let onChange = () => {};
let syncing = null;
const favCache = new Map();

// ─── 小工具 ───

function fnv(s) {
    let h = 0x811c9dc5;
    const t = String(s);
    for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
}
/** 图在本机存的名字：TauriTavern 的键只许 [A-Za-z0-9_.-]，中文文件名换成哈希。 */
export function storeKey(file) {
    const f = String(file || '').replace(/^.*[\\/]/, '');
    const ext = (f.match(/\.(jpe?g|png|gif|webp)$/i)?.[1] || 'png').toLowerCase();
    const base = f.replace(/\.[^.]+$/, '');
    const safe = /^[A-Za-z0-9_-]{1,60}$/.test(base) ? base : `s${fnv(f).toString(36)}`;
    return `${safe}.${ext}`;
}
function listOf(j) {
    if (Array.isArray(j)) return j;
    for (const k of ['stickers', 'items', 'list', 'files', 'images']) if (Array.isArray(j?.[k])) return j[k];
    return [];
}
const arr = (v) => (Array.isArray(v) ? v : (v ? String(v).split(/[,，、]/) : [])).map(x => String(x).trim()).filter(Boolean);

/** index.json 收成插件用的样子；格式不对的条目跳过。 */
export function normalizeIndex(j) {
    const stickers = [];
    const seen = new Set();
    for (const it of listOf(j)) {
        const file = String(it?.file || it?.path || '').replace(/^files[\\/]/, '').trim();
        const emo = arr(it?.emo || it?.emos);
        if (!file || !emo.length) continue;
        const id = storeKey(file);
        if (seen.has(id)) continue;
        seen.add(id);
        stickers.push({ id, file, emo, pools: arr(it?.pools || it?.pool), desc: cut(String(it?.desc || '').trim(), 40), type: String(it?.type || id.split('.').pop()).toLowerCase() });
    }
    const emos = arr(j?.emos).length ? arr(j.emos) : [...new Set(stickers.flatMap(s => s.emo))];
    const emoDesc = j?.emoDesc && typeof j.emoDesc === 'object' ? j.emoDesc : {};
    return { emos, emoDesc, stickers };
}

// ─── 本机存取 ───

function tt() {
    return window.__TAURITAVERN__?.api?.extension?.store || null;
}
async function ttStore() {
    try { await (window.__TAURITAVERN__?.ready ?? window.__TAURITAVERN_MAIN_READY__); } catch { }
    return tt();
}

let idbP = null;
function idb() {
    if (idbP) return idbP;
    idbP = new Promise((resolve, reject) => {
        const rq = indexedDB.open(IDB_NAME, 1);
        rq.onupgradeneeded = () => {
            const db = rq.result;
            if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
            if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
        };
        rq.onsuccess = () => resolve(rq.result);
        rq.onerror = () => reject(rq.error);
    });
    idbP.catch(() => { idbP = null; });
    return idbP;
}
function idbDo(store, mode, fn) {
    return idb().then(db => new Promise((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const os = tx.objectStore(store);
        let out;
        const r = fn(os);
        if (r) r.onsuccess = () => { out = r.result; };
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
    }));
}

const backend = {
    async getIndex() {
        const s = await ttStore();
        if (s) { const r = await s.tryGetJson({ namespace: NS, table: TABLE, key: 'index' }); return r?.found ? r.value : null; }
        return await idbDo('kv', 'readonly', os => os.get('index')) || null;
    },
    async setIndex(v) {
        const s = await ttStore();
        if (s) return s.setJson({ namespace: NS, table: TABLE, key: 'index', value: v });
        return idbDo('kv', 'readwrite', os => os.put(v, 'index'));
    },
    async keys() {
        const s = await ttStore();
        if (s) { try { return await s.listBlobKeys({ namespace: NS, table: TABLE }); } catch { return []; } }
        return (await idbDo('blobs', 'readonly', os => os.getAllKeys())) || [];
    },
    async get(key) {
        const s = await ttStore();
        if (s) return s.getBlob({ namespace: NS, table: TABLE, key });
        return idbDo('blobs', 'readonly', os => os.get(key));
    },
    async put(key, blob) {
        const s = await ttStore();
        if (s) return s.setBlob({ namespace: NS, table: TABLE, key, data: blob });
        return idbDo('blobs', 'readwrite', os => os.put(blob, key));
    },
    async del(key) {
        const s = await ttStore();
        if (s) return s.deleteBlob({ namespace: NS, table: TABLE, key });
        return idbDo('blobs', 'readwrite', os => os.delete(key));
    },
};

async function pool(items, n, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
        while (i < items.length) { const k = i++; await fn(items[k], k); }
    }));
}

/** 把本机存着的库读进来，图换成 object URL。 */
async function loadLocal() {
    const idx = await backend.getIndex();
    const next = idx ? normalizeIndex(idx) : { emos: [], stickers: [] };
    const have = new Set(await backend.keys().catch(() => []));
    next.stickers = next.stickers.filter(s => have.has(s.id));
    for (const u of urls.values()) { try { URL.revokeObjectURL(u); } catch { } }
    urls.clear();
    await pool(next.stickers, 6, async (st) => {
        try {
            const b = await backend.get(st.id);
            if (b && b.size) urls.set(st.id, URL.createObjectURL(b));
        } catch { }
    });
    next.stickers = next.stickers.filter(s => urls.has(s.id));
    lib = next;
    favCache.clear();
    loaded = true;
}

// ─── 设置（存在插件设置里，只放一个地址） ───

let State = null;
async function state() {
    if (!State) State = await import('./state.js');
    return State;
}
export function settingsOf() {
    const s = State?.load?.();
    return { url: String(s?.stickers?.url || '') };
}
export async function setUrl(url) {
    const S = await state();
    const s = S.load();
    s.stickers = { ...(s.stickers || {}), url: String(url || '').trim() };
    S.save();
}

/** 电脑上表情包库可能在的地址（按先后试）。 */
function candidates(explicit) {
    const out = [];
    const add = (base) => {
        let b = String(base || '').trim().replace(/\/+$/, '');
        if (!b) return;
        b = b.replace(/\/index\.json$/i, '');
        out.push(b);
        if (!/\/stickers$/i.test(b)) out.push(`${b}/stickers`);
    };
    const host8189 = (u) => { try { const x = new URL(u); return `${x.protocol}//${x.hostname}:8189/stickers`; } catch { return ''; } };
    add(explicit);
    add(settingsOf().url);
    try {
        const sig = window.SillyTavern?.getContext?.()?.extensionSettings?.['smart-image-gen'] || {};
        if (sig.poseUrl) add(String(sig.poseUrl).replace(/\/mcp\/?$/i, '/stickers'));
        if (sig.comfyuiUrl) add(host8189(sig.comfyuiUrl));
    } catch { }
    try { add(host8189(window.smartPhone?.getComfyuiUrl?.() || '')); } catch { }
    add(host8189(location.href));
    add('http://127.0.0.1:8189/stickers');
    return [...new Set(out.filter(Boolean))];
}

async function fetchJson(url, ms = 5000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    try {
        const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return await r.json();
    } finally { clearTimeout(t); }
}
async function fetchBlob(url, ms = 20000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    try {
        const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return await r.blob();
    } finally { clearTimeout(t); }
}

/**
 * 从电脑同步：取 index.json，本机没有的图拉下来，库里已经没有的删掉。
 * @returns {Promise<{ok:boolean, count:number, added:number, removed:number, base?:string, error?:string}>}
 */
export function sync({ url = '', onProgress = null } = {}) {
    if (syncing) return syncing;
    syncing = (async () => {
        let base = '', raw = null, lastErr = '';
        for (const b of candidates(url)) {
            try { raw = await fetchJson(`${b}/index.json`, 4000); base = b; break; } catch (e) { lastErr = `${b}：${e?.message || e}`; }
        }
        if (!raw) return { ok: false, count: count(), added: 0, removed: 0, error: `连不上电脑上的表情包库（${lastErr || '没有可试的地址'}）` };
        const idx = normalizeIndex(raw);
        if (!idx.stickers.length) return { ok: false, count: count(), added: 0, removed: 0, base, error: '电脑上的表情包库是空的' };
        const have = new Set(await backend.keys().catch(() => []));
        const todo = idx.stickers.filter(s => !have.has(s.id));
        let done = 0, added = 0;
        onProgress?.(0, todo.length);
        await pool(todo, 4, async (st) => {
            try {
                const path = st.file.split('/').map(encodeURIComponent).join('/');
                const b = await fetchBlob(`${base}/files/${path}`);
                if (b.size) { await backend.put(st.id, b); added++; }
            } catch (e) { console.warn('[smart-phone] 表情包没拉下来', st.file, e?.message || e); }
            onProgress?.(++done, todo.length);
        });
        const keep = new Set(idx.stickers.map(s => s.id));
        let removed = 0;
        for (const k of have) if (!keep.has(k)) { try { await backend.del(k); removed++; } catch { } }
        await backend.setIndex({ version: 1, emos: idx.emos, emoDesc: idx.emoDesc, stickers: idx.stickers.map(({ id, ...s }) => s), syncedAt: Date.now(), from: base });
        await loadLocal();
        if (base && base !== settingsOf().url) { try { await setUrl(base); } catch { } }
        onChange();
        return { ok: true, count: count(), added, removed, base };
    })().catch(e => ({ ok: false, count: count(), added: 0, removed: 0, error: String(e?.message || e) }))
        .finally(() => { syncing = null; });
    return syncing;
}
export function isSyncing() { return !!syncing; }

// ─── 启动 ───

/**
 * @param {object} o
 * @param {(contact:object)=>string} [o.profileOf] 这个人的档案文字（index.js 的 contactText）
 * @param {()=>void} [o.onChange] 库变了（读完、同步完）以后叫界面重画
 */
export async function init({ profileOf: p, onChange: oc } = {}) {
    if (typeof p === 'function') profileOf = p;
    if (typeof oc === 'function') onChange = oc;
    setStickerResolver(resolveMessage);
    try {
        await state();
        await loadLocal();
        if (count()) onChange();
        else {
            // 头一回：本机是空的，在后台试着从电脑拉一次（连不上就算了，安静地不出现）
            const r = await sync({});
            if (r.ok) console.log(`[smart-phone] 表情包库同步好了：${r.count} 张（${r.base}）`);
        }
    } catch (e) {
        loaded = true;
        console.warn('[smart-phone] 表情包库没读出来，这次不用表情包', e);
    }
}

/** 只给测试用：不读本机、直接拿一份 index.json 当库（没有图地址）；lookup(name) 代替通讯录。 */
export function useIndexForTest(raw, lookup = null, prof = null) {
    lib = normalizeIndex(raw);
    favCache.clear();
    loaded = true;
    if (lookup) State = { findContact: lookup, load: () => ({}) };
    if (prof) profileOf = prof;
}

export function ready() { return loaded; }
export function count() { return lib.stickers.length; }
export function all() { return lib.stickers; }
export function emos() { return lib.emos.filter(e => lib.stickers.some(s => s.emo.includes(e))); }
export function urlOf(id) { return urls.get(id) || ''; }
export function byId(id) { return lib.stickers.find(s => s.id === id) || null; }
/**
 * 给模型看的字。emo 是这一回要的情绪（她发时是模型写的 EMO，他发时是面板上选的那一页）：
 * 这张图有这个情绪就写它；是按意思最近的情绪挑来的，写挑中的那个；不给 emo 才写这张图的第一个情绪（v27-Q2：原来一律写第一个，
 * 她发 EMO="爱你" 挑到一张标着"害羞、爱你"的图，给模型看的却是〔表情包：害羞，…〕）。
 */
export function label(st, emo = '') {
    if (!st) return '〔表情包〕';
    const want = String(emo || '').trim();
    const list = Array.isArray(st.emo) ? st.emo : [];
    const e = !want ? (list[0] || '') : list.includes(want) ? want : ((NEAR[want] || []).find(x => list.includes(x)) || list[0] || want);
    return `〔表情包：${e}${st.desc ? `，${st.desc}` : ''}〕`;
}

// ─── 谁用哪几张 ───

function findContact(name) {
    try { return State?.findContact?.(name) || null; } catch { return null; }
}

/**
 * 从档案里拿出跟"性别、年纪、性子"有关的那几栏。整份档案里会提到别人、衣着身材，只看她自己的那几栏；
 * status 那一栏不看（卡里每个人都写着"也是他的妻子"，原来拿它认人妻，结果所有人都进了人妻那一池）。
 */
const TRAIT_FIELD = /^\s*[-*]?\s*(年龄|性别|性格|脾气|气质|外人眼里|fame|名气|语气|说话|口癖|标签|personality|personality_tags|traits)\s*[:：]/i;
function traitsOf(c, name) {
    const nd = c?.netData || {};
    let prof = '';
    try { prof = String(profileOf(c || { name }) || ''); } catch { }
    const lines = prof.split(/\n/).filter(l => TRAIT_FIELD.test(l)).join('\n');
    const text = [c?.note, c?.title, c?.tagline, nd.job, nd.jobTitle, nd.persona, nd.personality, nd.talk, lines].filter(Boolean).join('\n');
    const ageM = String(nd.age || '').match(/\d{2}/) || prof.match(/^\s*(?:age|年龄)\s*[:：]\s*(\d{2})/mi) || prof.slice(0, 800).match(/(\d{2})\s*岁/);
    const age = ageM ? Number(ageM[1] || ageM[0]) : 0;
    const male = nd.gender === '男' || /^\s*(?:性别|gender)\s*[:：]\s*(男|male)/mi.test(prof) || /<man>/.test(String(c?.note || ''));
    return { text, age, male, net: !!c?.net };
}

const count1 = (re, s) => (String(s || '').match(re) || []).length;
// 池名里有这些字的那一池，按她的档案打分（池名是 H1 定的，这里按字认）。分数一样时排在前面的先。
const POOL_RULES = [
    { name: /油腻|猥琐|男网友/, score: t => (t.male && t.net ? 9 : 0) },
    { name: /长辈|端着/, score: t => (t.male ? 0 : count1(/长辈|端庄|严肃|董事长|会长|校长|局长|主席|老派|稳重/g, t.text) + (t.age >= 45 ? 4 : t.age >= 40 ? 3 : t.age >= 34 ? 1 : 0)) },
    { name: /少女|可爱/, score: t => (t.male ? 0 : count1(/少女|学生|高[一二三]|大[一二三四]|学员|妹妹|小公主|萌|可爱|胆小|迷糊|偶像|清纯|天真|乖乖|甜心|天使|甜|腼腆|撒娇|害羞|小美人|大小姐/g, t.text) + (t.age && t.age <= 20 ? 2 : t.age && t.age <= 24 ? 1 : 0)) },
    { name: /御姐|冷淡/, score: t => (t.male ? 0 : count1(/冷|冰|女王|总裁|铁腕|铁面|御姐|强势|魔头|傲|干练|严厉|部长|课长|处长|女强人|毒舌|压人|话少|狙击|女神探|探长/g, t.text)) },
    { name: /人妻|温柔/, score: t => (t.male ? 0 : count1(/人妻|温柔|贤惠|体贴|温婉|知性|贤淑|母性|照顾|耐心|慢条斯理|温和|女先生|柔/g, t.text)) },
    { name: /活泼|搞怪/, score: t => (t.male ? 0 : count1(/活泼|元气|开朗|开心果|搞怪|调皮|主播|吃货|贪吃|话痨|网瘾|沙雕|戏精|辣椒|闹|大大咧咧|爽朗|一姐|跳脱|皮/g, t.text)) },
];
const isGeneral = (p) => /通用/.test(p);
const isOily = (s) => s.pools.some(p => /油腻|猥琐|男网友/.test(p));

/**
 * 这个人用哪几池：得分最高的一池是她的主池，第二高的（分数到主池一半）是副池，另外都能用通用池。
 * 男网友只用油腻那一池和通用；女的不用油腻那一池。档案里一样都没对上的，只用通用。
 * @returns {{ pools: Map<string, number>, main: string, second: string, traits }}  pools 里 3=主池 2=副池 1=通用
 */
export function poolsFor(name, contact = undefined) {
    const c = contact === undefined ? findContact(name) : contact;
    const t = traitsOf(c, name);
    const all = [...new Set(lib.stickers.flatMap(s => s.pools))];
    const scored = [];
    for (const p of all) {
        const i = POOL_RULES.findIndex(r => r.name.test(p));
        if (i < 0) continue;
        const sc = POOL_RULES[i].score(t);
        if (sc > 0) scored.push({ p, sc, i });
    }
    scored.sort((a, b) => b.sc - a.sc || a.i - b.i);
    const out = new Map();
    const main = scored[0]?.p || '';
    const second = scored[1] && !(t.male && t.net) && scored[1].sc * 2 >= scored[0].sc ? scored[1].p : '';
    if (main) out.set(main, 3);
    if (second) out.set(second, 2);
    for (const p of all) if (isGeneral(p)) out.set(p, 1);
    return { pools: out, main, second, traits: t };
}

/** 能挑的范围（主池、副池、通用池里的图；不在任何池里的图算通用）。 */
function candidatesFor(name) {
    const r = poolsFor(name);
    const he = r.traits.male && r.traits.net;
    const score = (s) => (s.pools.length ? Math.max(0, ...s.pools.map(p => r.pools.get(p) || 0)) : 1);
    const list = lib.stickers.filter(s => score(s) > 0 && (he || !isOily(s)));
    return { ...r, list, score };
}

/**
 * 这个人常用的十来张：按名字定死的抽法。主池 8 张（没有副池就 10 张）、副池 2 张、通用 2 张，
 * 每一份里先让情绪不重样；哪一份不够就从别的份里补。
 */
export function favorites(name) {
    const key = String(name || '');
    if (favCache.has(key)) return favCache.get(key);
    const { list, score, second } = candidatesFor(key);
    const byHash = (arr2) => arr2.map(s => ({ s, k: fnv(`${key}|${s.id}`) })).sort((a, b) => a.k - b.k).map(x => x.s);
    const picked = [];
    const seenEmo = new Set();
    const take = (arr2, n) => {
        let got = 0;
        for (const s of arr2) { if (got >= n || picked.length >= FAV_N) break; if (!picked.includes(s) && s.emo.some(e => !seenEmo.has(e))) { picked.push(s); s.emo.forEach(e => seenEmo.add(e)); got++; } }
        for (const s of arr2) { if (got >= n || picked.length >= FAV_N) break; if (!picked.includes(s)) { picked.push(s); got++; } }
    };
    const tier = (w) => byHash(list.filter(s => score(s) === w));
    take(tier(3), second ? 8 : 10);
    take(tier(2), 2);
    take(tier(1), FAV_N - picked.length);
    take(byHash(list), FAV_N - picked.length);
    favCache.set(key, picked);
    return picked;
}

/** 这个人能发的情绪（给模型挑的那几个）：她能用的池里挑得到图的那些（端着的长辈池里没有"亲亲"，就不给她列）。 */
// 只列她自己的主池、副池里有图的情绪（通用池只在模型挑了她池里没有的情绪时兜底，不拿来扩大这张表）；
// 一池都没对上的人才列通用池的。"色眯眯"只给男网友列（库里写明是男网友油腻用的）。
export function emosFor(name) {
    const { list, score, traits } = candidatesFor(name);
    const own = list.filter(s => score(s) >= 2);
    const set = new Set((own.length ? own : list).flatMap(s => s.emo));
    if (!(traits.male && traits.net)) set.delete('色眯眯');
    return (lib.emos.length ? lib.emos : [...set]).filter(e => set.has(e));
}

// 她的池里没有这个情绪、通用里也没有时，按顺序找意思最近的
const NEAR = {
    嗔怒: ['生气', '嫌弃', '委屈'], 生气: ['嗔怒', '嫌弃', '无语'], 亲亲: ['爱你', '抱抱', '撒娇'], 抱抱: ['亲亲', '爱你', '撒娇'],
    爱你: ['亲亲', '抱抱', '想你'], 想你: ['爱你', '期待', '撒娇'], 早安: ['打招呼', '开心'], 打招呼: ['早安', '开心', '好的'],
    拜拜: ['晚安', '好的'], 晚安: ['拜拜', '累'], 求饶: ['撒娇', '委屈', '心虚'], 心虚: ['害羞', '求饶', '无语'],
    害怕: ['惊讶', '哭', '委屈'], 累: ['哭', '委屈', '无语'], 色眯眯: ['坏笑', '期待'], 坏笑: ['得意', '色眯眯', '开心'],
    撒娇: ['亲亲', '委屈', '害羞'], 夸夸: ['开心', '谢谢', '好的'], 好的: ['开心', '谢谢'], 拒绝: ['嫌弃', '无语', '生气'],
    疑问: ['惊讶', '无语'], 害羞: ['撒娇', '心虚'], 委屈: ['哭', '撒娇'], 得意: ['坏笑', '开心'], 惊讶: ['疑问', '害怕'],
    哭: ['委屈', '累'], 期待: ['开心', '想你'], 谢谢: ['开心', '夸夸', '好的'], 嫌弃: ['无语', '拒绝'], 无语: ['嫌弃', '疑问'], 开心: ['得意', '好的'],
};

/**
 * 按情绪挑一张：她常用的那几张里有就从里面挑 → 主池、副池里有就按名字定一张 → 通用池里定一张 →
 * 都没有就换成意思最近的情绪，在她的池里（含通用）再找 → 还没有返回 null（这一条丢掉）。
 */
export function pick(name, emo, rnd = Math.random) {
    const e = String(emo || '').trim();
    if (!e || !lib.stickers.length) return null;
    const has = (x) => (s) => s.emo.includes(x);
    const favs = favorites(name).filter(has(e));
    if (favs.length) return favs[Math.floor(rnd() * favs.length) % favs.length];
    const { list, score } = candidatesFor(name);
    const fixed = (arr2, x) => (arr2.length ? arr2[fnv(`${name}|${x}`) % arr2.length] : null);
    const own = list.filter(s => score(s) >= 2 && has(e)(s));
    if (own.length) return fixed(own, e);
    const gen = list.filter(s => score(s) === 1 && has(e)(s));
    if (gen.length) return fixed(gen, e);
    for (const x of NEAR[e] || []) {
        const near = list.filter(has(x));
        if (near.length) return fixed(near.sort((a, b) => score(b) - score(a)).filter((s, _, a2) => score(s) === score(a2[0])), x);
    }
    return null;
}

/** 给模型看的情绪说明：库里 emoDesc 有解释、这回列出来的情绪里用得上的那几条（"嗔怒＝假装生气、娇嗔"）。 */
export function emoHint(list) {
    const d = lib.emoDesc || {};
    return (list || []).filter(e => d[e]).map(e => `${e}＝${cut(String(d[e]), 24)}`).join('；');
}

/** protocol.js 解析出一条表情包消息时调：挑好图、写上给模型看的字；挑不到返回 false（这条丢掉）。 */
function resolveMessage(m) {
    if (!lib.stickers.length) return false;
    const st = pick(m.from, m.emo);
    if (!st) return false;
    m.sticker = st.id;
    m.content = label(st, m.emo);
    return true;
}

// ─── 手机回合的提示词 ───

/** 这个人多爱发表情包：年轻活泼的多，端着的长辈少，男网友多。 */
function rateFor(name) {
    const t = poolsFor(name).traits;
    // 掷中的回合提示词里写的是"这一回合发一张"，所以这就是她发表情包的回合占多少
    if (t.male && t.net) return 0.3;
    let p = 0.22;
    if (/活泼|元气|开心果|搞怪|调皮|主播|吃货|贪吃|偶像|萌|可爱/.test(t.text) || (t.age && t.age <= 23)) p = 0.3;
    if (/端庄|严肃|冷|冰|铁腕|铁面|校长|董事长|本部长/.test(t.text) || (t.age && t.age >= 45)) p = 0.12;
    return p;
}

/**
 * 这一回合提示词里放不放"可以发表情包"那一段。库是空的、不是私聊群聊、这回合骰子没中，都返回 ''。
 * @param {object} o
 * @param {'sms'|'group'|'grouppic'|'post'} o.kind
 * @param {string[]} o.names 这一回合可能说话的人（私聊是她一个，群聊是群里的人）
 * @param {string} [o.groupName]
 * @param {string} [o.said] 他这一回合说的话（他自己发了表情包，回一张的可能大一些）
 * @param {()=>number} [o.rnd]
 */
export function turnBlock({ kind = 'sms', names = [], groupName = '', said = '', rnd = Math.random } = {}) {
    if (!lib.stickers.length || !(kind === 'sms' || kind === 'group')) return '';
    const people = names.filter(Boolean);
    if (!people.length) return '';
    let p = kind === 'group' ? Math.min(0.45, 0.12 + 0.06 * people.length) : rateFor(people[0]);
    if (/〔表情包/.test(said)) p = Math.min(0.8, p + 0.35);
    window.__smartPhone_lastStickerRoll = { kind, names: people, p };
    // 测试脚本可以放一个 window.__smartPhone_stickerDice（返回 0–1 的函数）换掉骰子
    const dice = typeof window.__smartPhone_stickerDice === 'function' ? window.__smartPhone_stickerDice : rnd;
    if (dice() >= p) return '';
    const who = people.map(n => ({ name: n, emos: emosFor(n) })).filter(x => x.emos.length);
    if (!who.length) return '';
    const c = kind === 'sms' ? findContact(people[0]) : null;
    const he = !!(c?.net && c?.netData?.gender === '男');
    window.__smartPhone_lastStickerRoll.on = true;
    return stickerStyle({ kind, who, he, tag: stickerTagLine({ group: kind === 'group', groupName, name: people[0] }), hint: emoHint([...new Set(who.flatMap(w => w.emos))]) });
}
