// 聊天截图（0.26，代号 P）：用 canvas 画一张手机聊天截图，不用模型、不引第三方库。
// 签名定死（见 G:\插件\st-test\v27_公共说明.md 第四节）。不 import 酒馆的东西，node 能直接 import（node 里没有 canvas，render 返回 null）。
//
// ── 接口 ──
// render({ viewer, title, memberCount?, lines, names?, avatars?, maskAvatars?, clock?, keep?, upload? })
//     → Promise<{ url, w, h, shown, dropped } | null>
//   viewer      谁的手机：他的话在右边（绿色），带他自己的头像
//   title       标题栏：私聊是对方的显示名，群聊是群名（给了 memberCount 就写成"群名(人数)"，并且左边每条上面带名字）
//   lines       [{ from, text?, pic?, time?, sys? }]：from 是真名；pic 是图片地址（不是地址的、加载不出来的画成灰块"图片"）；
//               sys 为真时 text 居中小灰字（谁进了群）；time 是 'HH:MM'（或"昨天 21:40"这类），相隔五分钟以上才画一行时间
//   names       { 真名: 显示名 }（备注）；avatars { 真名: 头像地址 }；maskAvatars 头像打马赛克；clock 状态栏上的时间（不给就用最后一条的时间）
//   keep        可选 { cs, thread?, groupId?, by?, note?, from?, to? }：给了就把这张记进 cs.chatShots（进相册、转发时能说清这是什么），调用方自己存设置
//   maskWords   可选 [词…]（代号 Z，只有楼主发进暗格的帖子传）：消息正文、系统提示里出现这些词的地方画实心黑条盖住
//               （字照常排版，黑条盖在那几个字上、跨行各盖各的），记录里的说明（note）里也换成"■■"。不传时跟原来一模一样。
//               要盖哪些词由 lib/shot-mask.js 的 maskWordsFor 定。
//   upload      默认 true：存进酒馆的图片目录（/api/images/upload，返回 'user/images/smart-phone/shot_….webp'）；存不进去时退回 data: 地址
//   画面：宽 750 像素（手机 2 倍图），高按内容算，最低 1100、最高 2400；超过 2400 时从最早的消息往后丢，
//   留下最近的那几条（返回里 dropped 是丢了几条，shown 是画了几条）；一条消息最多画 14 行，再多的末尾写"…"。
// pickLines(cs, { thread?, groupId?, from, to, user? }) → lines
//   from、to 是 numbered 里的编号（从 1 起，含两头；不给就是全部），原话不改；他自己发的 from 写成 user（不给就是酒馆里的名字）。
// numbered(cs, { thread?, groupId?, last = 60, user? }) → '[12] 沈清禾：……' 一行一条（给模型挑截哪几段；长的截到 200 字）
// remember(cs, info) → 记一条截图记录；list(cs) → cs.chatShots（新的在后）；find(cs, url) → 那一条或 null
// describe(rec) / tagForUrl(cs, url)：这张截图是什么（一句中文 / 一个 <pic zh="…"> 标签，给 imageNote、转发时看）
//
// cs.chatShots = [{ id, url, w, h, title, viewer, thread?, groupId?, from?, to?, n, by: 'user'|'op'|…, note, stamp, made }]，最多留 200 条。

import { cut, wellFormed } from './text-safe.js';
import { maskSpans, maskText } from './shot-mask.js';   // 暗格帖子的截图：正文里的真名、小名盖黑条（代号 Z）

// 故事时间（lib/clock.js，T 的）不 import：照它定的格式直接读 cs.clock，免得那个文件不在时连带这里也加载不了
function storyStamp(cs) {
    const c = cs?.clock;
    return c && Number.isFinite(c.day) && Number.isFinite(c.minutes) ? (c.day - 1) * 1440 + c.minutes : null;
}

const W = 750;          // 画布宽（像素）
const S = 2;            // 一个逻辑点 = 2 像素
const MAX_H = 2400;
const MIN_H = 1100;
const MAX_LINES = 14;   // 一个气泡最多几行
const FONT = '-apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "Hiragino Sans GB", "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
const C = {
    bg: '#EDEDED', bar: '#EDEDED', line: '#D6D6D6', text: '#191919', gray: '#8A8A8A', time: '#A0A0A0',
    me: '#95EC69', other: '#FFFFFF', input: '#F7F7F7', icon: '#1A1A1A',
};
const L = {          // 逻辑点
    status: 44, nav: 46, bottom: 58, home: 20,
    side: 12, av: 40, gap: 9, padV: 10, padH: 12, font: 16, lh: 23, nameF: 12, nameH: 18,
    item: 14, timeH: 34, sysF: 12.5, sysLH: 18, picMax: 150, picMin: 64, rightSpare: 56,
};
const px = (n) => Math.round(n * S);

const NO_START = new Set('，。、！？；：）」』】》〉,.!?;:)]}…～~”’%·'.split(''));

// ───────────────────────── 文字 ─────────────────────────

let segmenter = null;
function graphemes(s) {
    const t = String(s ?? '');
    try {
        if (!segmenter && typeof Intl !== 'undefined' && Intl.Segmenter) segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' });
        if (segmenter) return Array.from(segmenter.segment(t), x => x.segment);
    } catch { /* 老浏览器 */ }
    return Array.from(t);       // 按码位拆，至少不把一个表情拆成两半
}

const isWordChar = (g) => /^[A-Za-z0-9'_]$/.test(g);     // 连字符后面可以折

/** 折行：中文按字折，英文单词尽量不拆，句号逗号不放行首。返回 { lines, width }。 */
function wrap(ctx, text, maxW, maxLines = MAX_LINES) {
    const out = [];
    let widest = 0;
    const paras = wellFormed(text).replace(/\r/g, '').split('\n');
    for (const para of paras) {
        const gs = graphemes(para);
        if (!gs.length) { out.push(''); continue; }
        let cur = [];
        for (const g of gs) {
            if (!cur.length || ctx.measureText(cur.join('') + g).width <= maxW) { cur.push(g); continue; }
            let carry = [];
            if (NO_START.has(g) && cur.length > 1) {
                carry = [cur.pop()];                      // 标点不放行首：带一个字下去
            } else if (isWordChar(g) && isWordChar(cur[cur.length - 1])) {
                let k = cur.length;
                while (k > 0 && isWordChar(cur[k - 1])) k--;
                if (k > 0 && cur.length - k < 16) carry = cur.splice(k);   // 英文单词整个挪到下一行
            }
            out.push(cur.join(''));
            cur = [...carry, g];
        }
        out.push(cur.join(''));
        if (out.length > maxLines + 1) break;
    }
    let lines = out;
    if (lines.length > maxLines) {
        lines = lines.slice(0, maxLines);
        lines[maxLines - 1] = fit(ctx, lines[maxLines - 1] + '…', maxW, true);
    }
    for (const l of lines) widest = Math.max(widest, ctx.measureText(l).width);
    return { lines, width: Math.min(widest, maxW) };
}

/** 截到放得下（按字形截，不截半个表情），末尾带"…"。 */
function fit(ctx, text, maxW, forceEllipsis = false) {
    const t = wellFormed(text);
    if (!forceEllipsis && ctx.measureText(t).width <= maxW) return t;
    const gs = graphemes(t.replace(/…$/, ''));
    while (gs.length && ctx.measureText(gs.join('') + '…').width > maxW) gs.pop();
    return gs.join('') + '…';
}

function font(size, weight = 400) { return `${weight} ${px(size)}px ${FONT}`; }

const HHMM = /(\d{1,2}):(\d{2})\s*$/;
function minuteOf(t) {
    const m = String(t || '').match(HHMM);
    return m ? (+m[1]) * 60 + (+m[2]) : null;
}
function hash(s) { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
/** 没有头像时方块里放哪个字：中文名放最后一个字，外文名放第一个字。 */
function avatarChar(name) {
    const n = String(name || '').trim();
    if (!n) return '?';
    return /^[一-龥]{2,4}$/.test(n) ? n.slice(-1) : graphemes(n)[0];
}
const AV_COLORS = ['#7AA6D8', '#E59A8C', '#8CC6A0', '#C9A0DC', '#E8B86A', '#86B9C9', '#D98BA8', '#9FA8C9'];

// ───────────────────────── 图片 ─────────────────────────

const isUrl = (u) => typeof u === 'string' && /^(https?:|data:image\/|blob:|\/|user\/|\.\.?\/)/i.test(u.trim()) && !/^<pic/i.test(u.trim());

function loadImage(url, ms = 8000) {
    return new Promise((resolve) => {
        if (!isUrl(url) || typeof Image === 'undefined') return resolve(null);
        const img = new Image();
        let done = false;
        const fin = (v) => { if (!done) { done = true; resolve(v); } };
        // 不同源的（电脑上的 ComfyUI）要带 crossOrigin，不然画上去以后整张图导不出来
        try { if (/^https?:/i.test(url) && new URL(url, location.href).origin !== location.origin) img.crossOrigin = 'anonymous'; } catch { /* 地址不对 */ }
        img.onload = () => fin(img.naturalWidth ? img : null);
        img.onerror = () => fin(null);
        setTimeout(() => fin(null), ms);
        img.src = /^user\//i.test(url) ? `/${url}` : url;
    });
}

function makeCanvas(w, h) {
    if (typeof document !== 'undefined' && document.createElement) {
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        return c;
    }
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    return null;
}

function rrect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

/** 图按"铺满、居中裁"画进一个框。 */
function drawCover(ctx, img, x, y, w, h) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const s = Math.max(w / iw, h / ih);
    const sw = w / s, sh = h / s;
    ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h);
}

/** 头像：有图画图，没图画色块加一个字；打码时先缩成 7×7 再放大（马赛克），每块明暗稍有出入。 */
function drawAvatar(ctx, name, img, x, y, size, mask) {
    const r = px(4);
    ctx.save();
    rrect(ctx, x, y, size, size, r);
    ctx.clip();
    if (!mask) {
        paintAvatar(ctx, name, img, x, y, size);
    } else {
        const N = 7;
        const tmp = makeCanvas(size, size);
        const small = makeCanvas(N, N);
        if (tmp && small) {
            paintAvatar(tmp.getContext('2d'), name, img, 0, 0, size);
            const sc = small.getContext('2d');
            sc.imageSmoothingEnabled = true;
            sc.drawImage(tmp, 0, 0, N, N);
            try {        // 每块明暗稍微错开一点，像真打的码（图不让读像素就算了）
                const d = sc.getImageData(0, 0, N, N);
                for (let i = 0; i < N * N; i++) {
                    const k = 0.88 + ((hash(name + i) % 25) / 100);
                    for (let c = 0; c < 3; c++) d.data[i * 4 + c] = Math.max(0, Math.min(255, d.data[i * 4 + c] * k));
                }
                sc.putImageData(d, 0, 0);
            } catch { /* 跨域的图 */ }
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(small, 0, 0, N, N, x, y, size, size);
            ctx.imageSmoothingEnabled = true;
        } else {
            ctx.fillStyle = '#B9B9B9';
            ctx.fillRect(x, y, size, size);
        }
    }
    ctx.restore();
}
function paintAvatar(ctx, name, img, x, y, size) {
    if (img) { drawCover(ctx, img, x, y, size, size); return; }
    ctx.fillStyle = AV_COLORS[hash(name) % AV_COLORS.length];
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `500 ${Math.round(size * 0.46)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(avatarChar(name), x + size / 2, y + size / 2 + size * 0.03);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
}

/** 加载不出来的照片：灰块，中间一个小图标和"图片"两个字。 */
function drawPicHolder(ctx, x, y, w, h) {
    ctx.fillStyle = '#D5D5D5';
    rrect(ctx, x, y, w, h, px(6));
    ctx.fill();
    const cx = x + w / 2, cy = y + h / 2 - px(8);
    ctx.strokeStyle = '#9C9C9C';
    ctx.lineWidth = px(1.6);
    rrect(ctx, cx - px(14), cy - px(11), px(28), px(22), px(3));
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - px(10), cy + px(7)); ctx.lineTo(cx - px(3), cy - px(1)); ctx.lineTo(cx + px(2), cy + px(4)); ctx.lineTo(cx + px(6), cy + px(1)); ctx.lineTo(cx + px(10), cy + px(7));
    ctx.stroke();
    ctx.fillStyle = '#8E8E8E';
    ctx.font = font(13);
    ctx.textAlign = 'center';
    ctx.fillText('图片', cx, cy + px(30));
    ctx.textAlign = 'left';
}

// ───────────────────────── 状态栏、标题栏、输入栏 ─────────────────────────

function drawStatus(ctx, clock) {
    ctx.fillStyle = C.bar;
    ctx.fillRect(0, 0, W, px(L.status));
    ctx.fillStyle = C.icon;
    ctx.font = font(15, 600);
    ctx.textBaseline = 'middle';
    const cy = px(L.status / 2 + 2);
    ctx.fillText(clock, px(26), cy);
    ctx.textBaseline = 'alphabetic';
    // 右边：信号、Wi-Fi、电池
    let x = W - px(22);
    // 电池
    const bw = px(24), bh = px(11.5);
    x -= bw;
    ctx.strokeStyle = 'rgba(0,0,0,.45)';
    ctx.lineWidth = px(1);
    rrect(ctx, x, cy - bh / 2, bw, bh, px(3));
    ctx.stroke();
    ctx.fillStyle = C.icon;
    rrect(ctx, x + px(2), cy - bh / 2 + px(2), (bw - px(4)) * 0.72, bh - px(4), px(1.5));
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    ctx.fillRect(x + bw + px(1), cy - px(2), px(1.6), px(4));
    // Wi-Fi
    x -= px(22);
    ctx.strokeStyle = C.icon;
    ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
        ctx.lineWidth = px(1.7);
        ctx.beginPath();
        ctx.arc(x + px(8), cy + px(5), px(3 + i * 3.6), Math.PI * 1.25, Math.PI * 1.75);
        ctx.stroke();
    }
    ctx.fillStyle = C.icon;
    ctx.beginPath(); ctx.arc(x + px(8), cy + px(4.6), px(1.4), 0, Math.PI * 2); ctx.fill();
    ctx.lineCap = 'butt';
    // 信号
    x -= px(24);
    for (let i = 0; i < 4; i++) {
        const h = px(4 + i * 2.4);
        rrect(ctx, x + i * px(4.6), cy + px(5.5) - h, px(3), h, px(0.8));
        ctx.fill();
    }
}

function drawNav(ctx, title) {
    const y0 = px(L.status), h = px(L.nav);
    ctx.fillStyle = C.bar;
    ctx.fillRect(0, y0, W, h);
    ctx.fillStyle = C.line;
    ctx.fillRect(0, y0 + h - 1, W, 1);
    const cy = y0 + h / 2;
    // 返回
    ctx.strokeStyle = C.icon;
    ctx.lineWidth = px(2);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(px(24), cy - px(9)); ctx.lineTo(px(15), cy); ctx.lineTo(px(24), cy + px(9));
    ctx.stroke();
    // 右边 ···
    ctx.fillStyle = C.icon;
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(W - px(36) + i * px(7), cy, px(2), 0, Math.PI * 2); ctx.fill(); }
    // 标题
    ctx.font = font(17, 600);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fit(ctx, title, W - px(140)), W / 2, cy + px(1));
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.lineCap = 'butt';
}

function drawBottom(ctx, H) {
    const h = px(L.bottom), y0 = H - h - px(L.home);
    ctx.fillStyle = C.input;
    ctx.fillRect(0, y0, W, H - y0);
    ctx.fillStyle = '#E2E2E2';
    ctx.fillRect(0, y0, W, 1);
    const cy = y0 + h / 2;
    ctx.strokeStyle = C.icon;
    ctx.lineWidth = px(1.5);
    const circle = (x) => { ctx.beginPath(); ctx.arc(x, cy, px(13), 0, Math.PI * 2); ctx.stroke(); };
    // 语音
    const vx = px(26);
    circle(vx);
    for (let i = 0; i < 2; i++) { ctx.beginPath(); ctx.arc(vx - px(4), cy, px(4 + i * 4), -Math.PI / 4, Math.PI / 4); ctx.stroke(); }
    // 输入框
    ctx.fillStyle = '#FFFFFF';
    rrect(ctx, px(48), cy - px(19), W - px(48) - px(92), px(38), px(5));
    ctx.fill();
    // 表情
    const ex = W - px(70);
    circle(ex);
    ctx.fillStyle = C.icon;
    ctx.beginPath(); ctx.arc(ex - px(4.5), cy - px(3), px(1.5), 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(ex + px(4.5), cy - px(3), px(1.5), 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(ex, cy + px(1), px(6), Math.PI * 0.15, Math.PI * 0.85); ctx.stroke();
    // 加号
    const ax = W - px(30);
    circle(ax);
    ctx.beginPath(); ctx.moveTo(ax - px(7), cy); ctx.lineTo(ax + px(7), cy); ctx.moveTo(ax, cy - px(7)); ctx.lineTo(ax, cy + px(7)); ctx.stroke();
    // 底下那一条
    ctx.fillStyle = '#1A1A1A';
    rrect(ctx, W / 2 - px(67), H - px(8), px(134), px(5), px(2.5));
    ctx.fill();
}

// ───────────────────────── 排版 ─────────────────────────

/**
 * 代号 Z：折好的每一行里哪几段要盖黑条。text 是交给 wrap 的原文，lines 是 wrap 折出来的行；
 * 折行时只去掉了段落之间的换行（最后一行截断时补了"…"），所以按顺序一个个对回原文就知道每个字在原文哪儿。
 * 返回 [[ [行内起, 行内止], … ], …]（UTF-16 下标），一处都不盖返回 null。
 */
function lineMarks(text, lines, words) {
    if (!words || !words.length) return null;
    const src = wellFormed(text).replace(/\r/g, '');
    const spans = maskSpans(src, words);
    if (!spans.length) return null;
    const hit = new Uint8Array(src.length);
    for (const [a, b] of spans) hit.fill(1, a, b);
    let k = 0;
    let any = false;
    const out = lines.map((line) => {
        const ranges = [];
        for (let j = 0; j < line.length; j++) {
            while (k < src.length && src[k] === '\n') k++;
            if (k < src.length && src[k] === line[j]) {
                if (hit[k]) {
                    const last = ranges[ranges.length - 1];
                    if (last && last[1] === j) last[1] = j + 1; else ranges.push([j, j + 1]);
                    any = true;
                }
                k++;
            }
        }
        return ranges;
    });
    return any ? out : null;
}

/** 在一行字上盖黑条（x 是这一行字的左边，cy 是这一行的中线）。 */
function drawMarks(ctx, line, ranges, x, cy, fontPx) {
    if (!ranges || !ranges.length) return;
    const keep = ctx.fillStyle;
    ctx.fillStyle = '#111111';
    const h = Math.round(fontPx * 1.18);
    for (const [a, b] of ranges) {
        const x0 = x + ctx.measureText(line.slice(0, a)).width;
        const w = ctx.measureText(line.slice(a, b)).width;
        ctx.fillRect(Math.floor(x0) - 1, Math.round(cy - h / 2), Math.ceil(w) + 2, h);
    }
    ctx.fillStyle = keep;
}

/** 把 lines 排成一个个要画的块（时间、系统提示、文字气泡、照片），算好高度。 */
function layout(ctx, p, imgs) {
    const maskWords = Array.isArray(p.maskWords) && p.maskWords.length ? p.maskWords : null;   // 代号 Z
    const viewer = String(p.viewer || '');
    const names = p.names || {};
    const lines = (Array.isArray(p.lines) ? p.lines : []).filter(l => l && (l.sys ? l.text : (l.text || l.pic)));
    const senders = new Set(lines.filter(l => !l.sys && l.from !== viewer).map(l => l.from));
    const group = p.memberCount != null || senders.size > 1;
    const bubbleMax = px(375 - L.side - L.av - L.gap - L.rightSpare);
    const textMax = bubbleMax - px(L.padH * 2);
    const blocks = [];
    let lastMin = null, lastTimeText = '';
    for (const l of lines) {
        const tm = String(l.time || '').trim();
        if (tm) {
            const m = minuteOf(tm);
            const day = tm.replace(HHMM, '').trim();
            if (lastMin == null || m == null || Math.abs(m - lastMin) >= 5 || day !== lastTimeText) {
                blocks.push({ kind: 'time', text: tm, h: px(L.timeH) });
                lastMin = m;
                lastTimeText = day;
            }
        }
        if (l.sys) {
            ctx.font = font(L.sysF);
            const w = wrap(ctx, String(l.text), px(300), 4);
            blocks.push({ kind: 'sys', lines: w.lines, h: px(L.sysLH) * w.lines.length + px(10), ...(maskWords ? { marks: lineMarks(String(l.text), w.lines, maskWords) } : {}) });
            continue;
        }
        const me = l.from === viewer;
        const label = !me && group ? (names[l.from] || l.from || '') : '';
        const head = label ? px(L.nameH) : 0;
        const text = String(l.text ?? '').trim();
        if (text) {
            ctx.font = font(L.font);
            const w = wrap(ctx, text, textMax);
            const bw = Math.max(px(L.padH * 2) + w.width, px(40));
            const bh = Math.max(w.lines.length * px(L.lh) + px(L.padV * 2), px(L.av));
            blocks.push({ kind: 'msg', from: l.from, me, label, lines: w.lines, bw, bh, h: head + bh, time: tm, ...(maskWords ? { marks: lineMarks(text, w.lines, maskWords) } : {}) });
        }
        if (l.pic) {
            const img = imgs.get(l.pic) || null;
            let pw = px(120), ph = px(150);
            if (img) {
                const iw = img.naturalWidth, ih = img.naturalHeight;
                const s = Math.min(px(L.picMax) / Math.max(iw, ih), 10);
                pw = Math.max(px(L.picMin), Math.round(iw * s));
                ph = Math.max(px(L.picMin), Math.round(ih * s));
            }
            const lab = text ? '' : label;   // 同一条里先有字，名字只写在字上面
            blocks.push({ kind: 'pic', from: l.from, me, label: lab, img, url: l.pic, pw, ph, h: (lab ? px(L.nameH) : 0) + Math.max(ph, px(L.av)), time: tm });
        }
    }
    return { blocks, group };
}

function drawBlocks(ctx, blocks, y, { avatars, mask }) {
    const gap = px(L.item);
    for (const b of blocks) {
        if (b.kind === 'time') {
            ctx.font = font(12.5);
            ctx.fillStyle = C.time;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(b.text, W / 2, y + b.h / 2);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
            y += b.h;
            continue;
        }
        if (b.kind === 'sys') {
            ctx.font = font(L.sysF);
            ctx.fillStyle = C.gray;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            b.lines.forEach((t, i) => ctx.fillText(t, W / 2, y + px(5) + px(L.sysLH) * (i + 0.5)));
            if (b.marks) b.marks.forEach((r, i) => drawMarks(ctx, b.lines[i], r, W / 2 - ctx.measureText(b.lines[i]).width / 2, y + px(5) + px(L.sysLH) * (i + 0.5), px(L.sysF)));   // 代号 Z
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
            y += b.h + gap;
            continue;
        }
        const avSize = px(L.av);
        const avX = b.me ? W - px(L.side) - avSize : px(L.side);
        let top = y;
        drawAvatar(ctx, b.from, avatars.get(b.from) || null, avX, y, avSize, mask);
        if (b.label) {
            ctx.font = font(L.nameF);
            ctx.fillStyle = C.gray;
            ctx.textBaseline = 'top';
            ctx.fillText(fit(ctx, b.label, px(220)), avX + avSize + px(L.gap) + px(2), y + px(1));
            ctx.textBaseline = 'alphabetic';
            top += px(L.nameH);
        }
        if (b.kind === 'msg') {
            const bx = b.me ? avX - px(L.gap) - b.bw : avX + avSize + px(L.gap);
            ctx.fillStyle = b.me ? C.me : C.other;
            rrect(ctx, bx, top, b.bw, b.bh, px(5));
            ctx.fill();
            // 小尖角朝着头像
            const ty = top + px(20);
            ctx.beginPath();
            if (b.me) { ctx.moveTo(bx + b.bw - 1, ty - px(6)); ctx.lineTo(bx + b.bw + px(6), ty); ctx.lineTo(bx + b.bw - 1, ty + px(6)); }
            else { ctx.moveTo(bx + 1, ty - px(6)); ctx.lineTo(bx - px(6), ty); ctx.lineTo(bx + 1, ty + px(6)); }
            ctx.closePath();
            ctx.fill();
            ctx.font = font(L.font);
            ctx.fillStyle = C.text;
            ctx.textBaseline = 'middle';
            const lh = px(L.lh);
            const t0 = top + (b.bh - b.lines.length * lh) / 2;
            b.lines.forEach((t, i) => ctx.fillText(t, bx + px(L.padH), t0 + lh * (i + 0.5) + px(0.5)));
            if (b.marks) b.marks.forEach((r, i) => drawMarks(ctx, b.lines[i], r, bx + px(L.padH), t0 + lh * (i + 0.5) + px(0.5), px(L.font)));   // 代号 Z
            ctx.textBaseline = 'alphabetic';
        } else {
            const bx = b.me ? avX - px(L.gap) - b.pw : avX + avSize + px(L.gap);
            if (b.img) {
                ctx.save();
                rrect(ctx, bx, top, b.pw, b.ph, px(6));
                ctx.clip();
                drawCover(ctx, b.img, bx, top, b.pw, b.ph);
                ctx.restore();
            } else {
                drawPicHolder(ctx, bx, top, b.pw, b.ph);
            }
        }
        y += b.h + gap;
    }
    return y;
}

function exportUrl(canvas) {
    if (typeof canvas.toDataURL !== 'function') return '';
    let url = canvas.toDataURL('image/webp', 0.92);
    if (!url.startsWith('data:image/webp')) url = canvas.toDataURL('image/jpeg', 0.92);
    return url;
}

/** 存进酒馆的图片目录（普通酒馆和 TauriTavern 都有 /api/images/upload，存好的图在 /user/images/… 下面）。 */
async function upload(dataUrl) {
    const m = String(dataUrl).match(/^data:image\/(webp|jpeg|png);base64,(.+)$/);
    if (!m) return '';
    const st = globalThis.SillyTavern?.getContext?.();
    const headers = st?.getRequestHeaders ? st.getRequestHeaders() : { 'Content-Type': 'application/json' };
    const res = await fetch('/api/images/upload', {
        method: 'POST',
        headers,
        body: JSON.stringify({ image: m[2], format: m[1] === 'jpeg' ? 'jpg' : m[1], ch_name: 'smart-phone', filename: `shot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }),
    });
    if (!res.ok) throw new Error(`upload ${res.status}`);
    const j = await res.json();
    if (!j?.path) return '';
    const p = String(j.path).replace(/\\/g, '/');
    return /^(\/|https?:)/i.test(p) ? p : `/${p}`;     // 带上开头的 /，在哪个页面里都指向同一个文件
}

/**
 * 画一张聊天截图。见文件开头。
 * @returns {Promise<{url:string, w:number, h:number, shown:number, dropped:number}|null>}
 */
export async function render(p) {
    try {
        if (!p || !Array.isArray(p.lines) || !p.lines.length) return null;
        const probe = makeCanvas(W, 10);
        if (!probe || typeof probe.getContext !== 'function') return null;
        const viewer = String(p.viewer || '');
        // 用到的图先都加载好（头像、照片）；加载不出来的画灰块
        const avatars = new Map();
        const imgs = new Map();
        const avs = p.avatars || {};
        const people = new Set(p.lines.filter(l => l && !l.sys).map(l => l.from));
        const jobs = [];
        for (const name of people) if (avs[name]) jobs.push(loadImage(avs[name]).then(img => { if (img) avatars.set(name, img); }));
        for (const l of p.lines) if (l?.pic && !imgs.has(l.pic)) { imgs.set(l.pic, null); jobs.push(loadImage(l.pic).then(img => imgs.set(l.pic, img))); }
        await Promise.all(jobs);

        const draw = () => {
            const ctx0 = probe.getContext('2d');
            const { blocks, group } = layout(ctx0, p, imgs);
            if (!blocks.length) return null;
            const fixed = px(L.status + L.nav + L.bottom + L.home) + px(14) * 2;
            const gap = px(L.item);
            const hOf = (b) => b.h + (b.kind === 'time' ? 0 : gap);
            // 太长：从最早的往后丢，留最近的
            let total = blocks.reduce((s, b) => s + hOf(b), 0);
            let dropped = 0;
            const trim = () => {
                while (fixed + total > MAX_H && blocks.length > 1) {
                    const b = blocks.shift();
                    total -= hOf(b);
                    if (b.kind === 'msg' || b.kind === 'pic' || b.kind === 'sys') dropped++;
                }
            };
            trim();
            // 丢过的：最上面补一行时间（像往上翻过的截图），放不下再丢一条
            if (dropped) {
                const need = () => (blocks[0]?.kind === 'time' || !blocks[0]?.time ? 0 : px(L.timeH));
                while (blocks.length > 1 && fixed + total + need() > MAX_H) {
                    const b = blocks.shift();
                    total -= hOf(b);
                    if (b.kind !== 'time') dropped++;
                }
                if (need()) { blocks.unshift({ kind: 'time', text: blocks[0].time, h: px(L.timeH) }); total += px(L.timeH); }
            }
            while (blocks.length > 1 && blocks[blocks.length - 1].kind === 'time') blocks.pop();
            const H = Math.min(MAX_H, Math.max(MIN_H, fixed + total));
            const canvas = makeCanvas(W, H);
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = C.bg;
            ctx.fillRect(0, 0, W, H);
            const title = `${String(p.title || '')}${p.memberCount != null ? `(${p.memberCount})` : ''}`;
            const contentTop = px(L.status + L.nav) + px(14);
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, px(L.status + L.nav), W, H - px(L.status + L.nav + L.bottom + L.home));
            ctx.clip();
            drawBlocks(ctx, blocks, contentTop, { avatars, mask: !!p.maskAvatars });
            ctx.restore();
            const lastTime = [...p.lines].reverse().map(l => String(l?.time || '').match(HHMM)).find(Boolean);
            drawStatus(ctx, String(p.clock || (lastTime ? `${lastTime[1].padStart(2, '0')}:${lastTime[2]}` : '13:00')));
            drawNav(ctx, title || ' ');
            drawBottom(ctx, H);
            const shown = blocks.filter(b => b.kind !== 'time').length;
            return { canvas, H, shown, dropped, group };
        };
        let r = draw();
        if (!r) return null;
        let dataUrl = '';
        try {
            dataUrl = exportUrl(r.canvas);
        } catch {
            // 有张图不让导出（跨域没放行）：别的源的图换成灰块重画
            const foreign = (im) => /^https?:/i.test(im?.src || '') && !String(im.src).startsWith(location.origin);
            for (const k of [...imgs.keys()]) if (foreign(imgs.get(k))) imgs.set(k, null);
            for (const [k, im] of [...avatars]) if (foreign(im)) avatars.delete(k);
            r = draw();
            try { dataUrl = exportUrl(r.canvas); } catch { return null; }
        }
        if (!dataUrl) return null;
        let url = dataUrl;
        if (p.upload !== false) {
            try { url = (await upload(dataUrl)) || dataUrl; } catch (e) { console.warn('[smart-phone 截图] 存不进酒馆的图片目录，先用 data: 地址', e); }
        }
        const out = { url, w: W, h: r.H, shown: r.shown, dropped: r.dropped };
        if (p.keep?.cs) {
            // 几条：按消息算（一条里有字有图也只算一条；pickLines 出来的带着编号 n）
            const msgs = p.lines.filter(l => l && !l.sys);
            const count = new Set(msgs.map((l, i) => (Number.isFinite(l.n) ? l.n : `i${i}`))).size;
            const rec = remember(p.keep.cs, {
                url, w: W, h: r.H, title: p.title || '', viewer, n: r.dropped ? Math.max(1, count - r.dropped) : count,
                thread: p.keep.thread, groupId: p.keep.groupId, from: p.keep.from, to: p.keep.to,
                by: p.keep.by || 'user',
                // 没给说明时用的是截到的原话：盖黑条的截图，原话里的名字也换成"■■"（代号 Z）
                note: p.keep.note || (Array.isArray(p.maskWords) && p.maskWords.length ? maskText(summary(p.lines, p.names), p.maskWords) : summary(p.lines, p.names)),
            });
            const who = [...new Set(p.lines.filter(l => l && !l.sys && l.from && l.from !== viewer).map(l => l.from))];
            await noteProv(p.keep.cs, rec, who);
        }
        return out;
    } catch (e) {
        console.warn('[smart-phone 截图] 画不出来', e);
        return null;
    }
}

/**
 * 照片来历那边也记一条（lib/photo-prov.js，G 的）：相册"聊天截图"那一栏、转给别人时说清是什么都靠它。
 * 动态加载：那个文件不在、出错，截图照样出。
 */
async function noteProv(cs, rec, who) {
    if (!rec?.url || /^data:/i.test(rec.url)) return;
    try {
        const Prov = await import('./photo-prov.js');
        Prov.note?.(cs, rec.url, {
            by: 'shot', byName: rec.viewer || '', who,
            src: rec.groupId ? { type: 'shot', groupId: rec.groupId, groupName: rec.title } : { type: 'shot', thread: rec.thread || rec.title },
            text: describe(rec),
        });
    } catch (e) { console.warn('[smart-phone 截图] 照片来历没记上', e); }
}

/** 截图里说了什么，压成一句（记录里用）。 */
function summary(lines, names = {}) {
    const said = (lines || []).filter(l => l && !l.sys && (l.text || l.pic)).slice(-4)
        .map(l => `${names?.[l.from] || l.from}：${l.text ? cut(String(l.text).replace(/\s+/g, ' '), 30) : '〔照片〕'}`);
    return cut(said.join(' / '), 160);
}

// ───────────────────────── 从记录里取 ─────────────────────────

function userName(o) {
    return o?.user || globalThis.SillyTavern?.getContext?.()?.name1 || '我';
}

function sourceOf(cs, { thread = '', groupId = '' } = {}) {
    if (!cs) return [];
    if (groupId) return Array.isArray(cs.groupThreads?.[groupId]) ? cs.groupThreads[groupId] : [];
    if (thread) return Array.isArray(cs.threads?.[thread]) ? cs.threads[thread] : [];
    return [];
}

/** 一条消息里的字（语音、红包、转发这些写成括号里的说明，别的原话照搬）。 */
function textOf(m) {
    const c = String(m?.content ?? '');
    switch (m?.type) {
        case 'voice': return `[语音]${c ? ' ' + c : ''}`;
        case 'hongbao': return `[红包]${c ? ' ' + c : ''}`;
        default: break;
    }
    if (m?.forward) return `${c ? c + '\n' : ''}[转发] ${m.forward.title || m.forward.snippet || '一帖'}`;
    if (m?.relay) return `${c ? c + '\n' : ''}[聊天记录] 与${m.relay.from || ''}的聊天记录`;
    if (/^\[群聊生图指令\]/.test(c)) return '';
    return c;
}

/** pic 标签 → 已经画出来的地址（没有就还是标签，render 画成灰块）。 */
function picUrl(cs, pic) {
    if (!pic) return '';
    if (isUrl(pic)) return pic;
    return cs?.picUrls?.[pic] || pic;
}

function toLines(cs, list, start, user) {
    const out = [];
    list.forEach((m, i) => {
        if (!m) return;
        const from = m.me ? user : (m.from || '');
        const time = m.time || '';
        const text = textOf(m);
        const pics = [];
        if (m.pic) pics.push(picUrl(cs, m.pic));
        for (const x of (Array.isArray(m.images) ? m.images : [])) pics.push(picUrl(cs, x));
        for (const it of (m.relay?.items || [])) if (it?.kind === 'image' && it.url) pics.push(it.url);
        const n = start + i;
        if (!pics.length) { if (text) out.push({ n, from, text, time }); return; }
        pics.forEach((pic, k) => out.push({ n, from, ...(k === 0 && text ? { text } : {}), pic, time }));
    });
    return out;
}

/**
 * 从私聊（thread）或群聊（groupId）的记录里按编号取一段（编号同 numbered，从 1 起，含两头），原话不改。
 * @returns {Array<{from:string, text?:string, pic?:string, time?:string, n:number}>}
 */
export function pickLines(cs, { thread = '', groupId = '', from = 0, to = 0, user = '' } = {}) {
    const list = sourceOf(cs, { thread, groupId });
    if (!list.length) return [];
    let a = Number(from) || 1, b = Number(to) || list.length;
    if (a > b) [a, b] = [b, a];
    a = Math.max(1, Math.min(list.length, a));
    b = Math.max(1, Math.min(list.length, b));
    return toLines(cs, list.slice(a - 1, b), a, userName({ user }));
}

/** 带编号的记录文字（给模型挑截哪几段）：'[12] 沈清禾：……'，一行一条，最近 last 条。 */
export function numbered(cs, { thread = '', groupId = '', last = 60, user = '' } = {}) {
    const list = sourceOf(cs, { thread, groupId });
    if (!list.length) return '';
    const u = userName({ user });
    const start = Math.max(0, list.length - (Number(last) || 60));
    return list.slice(start).map((m, i) => {
        const who = m?.me ? u : (m?.from || '');
        let t = textOf(m).replace(/\s+/g, ' ').trim();
        if (t.length > 200) t = cut(t, 200) + '…';
        const zh = String(m?.pic || '').match(/\szh="([^"]*)"/);
        const pic = m?.pic ? `〔照片${zh ? '：' + cut(zh[1], 40) : ''}〕` : (Array.isArray(m?.images) && m.images.length ? `〔照片 ${m.images.length} 张〕` : '');
        return `[${start + i + 1}] ${who}：${t}${pic}`;
    }).join('\n');
}

// ───────────────────────── 截图记录（相册、转发） ─────────────────────────

/** cs.chatShots：这个聊天里画过的截图。 */
export function list(cs) {
    if (!cs) return [];
    if (!Array.isArray(cs.chatShots)) cs.chatShots = [];
    return cs.chatShots;
}

/** 记一张截图（调用方自己存设置）。返回那一条。 */
export function remember(cs, info = {}) {
    if (!cs || !info.url) return null;
    const arr = list(cs);
    const old = arr.find(x => x.url === info.url);
    if (old) return old;
    const rec = {
        id: `shot_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
        url: info.url, w: info.w || W, h: info.h || 0, title: cut(String(info.title || ''), 40), viewer: info.viewer || '',
        ...(info.thread ? { thread: info.thread } : {}), ...(info.groupId ? { groupId: info.groupId } : {}),
        ...(info.from ? { from: info.from } : {}), ...(info.to ? { to: info.to } : {}),
        n: info.n || 0, by: info.by || 'user', note: cut(String(info.note || ''), 200), stamp: storyStamp(cs), made: Date.now(),
    };
    arr.push(rec);
    if (arr.length > 200) arr.splice(0, arr.length - 200);
    return rec;
}

const sameUrl = (a, b) => {
    if (!a || !b) return false;
    if (a === b) return true;
    const norm = (u) => { try { return new URL('/' + String(u).replace(/^\/+/, ''), 'http://x/').pathname; } catch { return String(u); } };
    if (/^(data:|blob:)/.test(a) || /^(data:|blob:)/.test(b)) return false;
    const strip = (u) => String(u).replace(/^https?:\/\/[^/]+/i, '');
    return norm(strip(a)) === norm(strip(b));
};
export function find(cs, url) {
    if (!cs || !url || !Array.isArray(cs.chatShots)) return null;
    return cs.chatShots.find(x => sameUrl(x.url, url)) || null;
}

/** 这张截图是什么（一句话）。 */
export function describe(rec) {
    if (!rec) return '';
    const where = rec.groupId ? `群「${rec.title}」的聊天` : `跟 ${rec.title} 的聊天`;
    return `一张聊天截图（${rec.viewer || '他'}手机上${where}${rec.n ? `，${rec.n} 条` : ''}）${rec.note ? `，截到的是：${rec.note}` : ''}`;
}

/** 给 imageNote、转发用：截图地址 → 一个只带说明的 pic 标签（不是截图返回 null）。 */
export function tagForUrl(cs, url) {
    const rec = find(cs, url);
    if (!rec) return null;
    return `<pic zh="${describe(rec).replace(/["<>]/g, '')}" prompt="no humans, screenshot"/>`;
}
