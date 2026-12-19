import { icon } from './icons.js';
export function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function html(strings, ...values) {
    return strings.reduce((acc, s, i) => acc + s + (i < values.length ? escapeHtml(values[i]) : ''), '');
}

// ─────────────────────────────────────────────────────────────────────────
// Multi-image grid rendering (used by moments / forum / xhs / messages)
//
// Each item in `images` array is either:
//   - a URL ('http://…' / 'https://…' / 'data:…') — already-resolved image, render <img> directly
//   - a picTag ('<pic prompt="…"/>') — needs ComfyUI generation, render phone-image-slot
//
// Layout follows WeChat 朋友圈 conventions:
//   1 image  → single large
//   2-3      → row
//   4        → 2×2
//   5-9      → 3-col grid
//
// Inputs:
//   images:    string[]  (URLs or picTags)
//   options:   { hint?: string, context?: string, source?: string, allowReroll?: boolean }
//   options.hint     — author name (for resolveContact)
//   options.context  — post body (for resolveContact fallback + intent classification)
//   options.source   — 'moments' / 'moments_command' / 'moments_forward' / 'forum' / 'xhs' (NSFW gate)
//   options.allowReroll — if true, render reroll button overlay on slots that support it
// ─────────────────────────────────────────────────────────────────────────
export function isImageUrl(s) {
    if (!s || typeof s !== 'string') return false;
    return /^(https?:\/\/|data:image\/)/i.test(s.trim());
}

export function isPicTag(s) {
    if (!s || typeof s !== 'string') return false;
    return /^<pic\b/i.test(s.trim());
}

export function gridClassFor(n) {
    if (n <= 1) return 'phone-img-grid-1';
    if (n === 2 || n === 3) return `phone-img-grid-${n}`;
    if (n === 4) return 'phone-img-grid-4';
    if (n > 9) return 'phone-img-grid-9 phone-img-grid-12'; // 10-12：还是 3 列（匿名论坛一帖 12 张，3 列 4 行）
    return 'phone-img-grid-9'; // 5-9
}

export function renderImagesGrid(images, options = {}) {
    if (!Array.isArray(images) || images.length === 0) return '';
    // v0.14.0 加 subjects 选项 — 群聊多角色合影时由 SUBJECTS 属性透传到下游 generateGroupPicTag
    // v0.14.41 加 subject 单数选项 — SMS 里 A 发 B 的照片时，pic 标签 SUBJECT="B" 让 plugin
    // 按 B 解析 anchor 而不是 A。subject 优先级高于 hint（覆盖 hint.from）。
    // v0.14.78 加 feedPostId/feedPlatform — feed 帖子（xhs/moments/forum）触发出图后，
    // triggerPicSlots 把 URL 写回 post.images，让下次 render 直接 <img>（跳过 slot+生成全套，
    // 修"退帖重进又生成新图"bug）。
    let { hint = '', context = '', source = '', allowReroll = false, subjects = '', subject = '',
          feedPostId = '', feedPlatform = '', max = 9 } = options;
    // max：最多摆几张（朋友圈那一路是 9 张；匿名论坛一帖 12 张，传 12）
    const shown = images.slice(0, Math.max(1, max));
    if (subject) hint = subject; // 单数 subject 覆盖 hint，让下游按 subject 找 anchor
    const hintAttr = `data-hint="${escapeHtml(hint)}"`;
    const ctxAttr = `data-context="${escapeHtml(context)}"`;
    const srcAttr = source ? ` data-source="${escapeHtml(source)}"` : '';
    const subjectsAttr = subjects ? ` data-subjects="${escapeHtml(subjects)}"` : '';
    const feedAttr = (feedPostId && feedPlatform)
        ? ` data-feed-post-id="${escapeHtml(feedPostId)}" data-feed-platform="${escapeHtml(feedPlatform)}"`
        : '';

    const cells = shown.map((entry, idx) => {
        if (isImageUrl(entry)) {
            // Already-resolved image (forwarded / user-attached) — render directly, no ComfyUI
            return `<div class="phone-img-cell">
                <img class="phone-pic" src="${escapeHtml(entry)}" loading="lazy">
            </div>`;
        }
        if (isPicTag(entry)) {
            const rerollBtn = allowReroll
                ? `<button class="phone-img-reroll-btn" data-pic="${escapeHtml(entry)}" title="重新生成">${icon('refresh', 16)}</button>`
                : '';
            const idxAttr = feedAttr ? ` data-feed-img-idx="${idx}"` : '';
            return `<div class="phone-img-cell">
                <div class="phone-image-slot" data-pic="${escapeHtml(entry)}" ${hintAttr} ${ctxAttr}${srcAttr}${subjectsAttr}${feedAttr}${idxAttr}>生成中…</div>
                ${rerollBtn}
            </div>`;
        }
        // Unknown — skip
        return '';
    }).filter(Boolean).join('');

    return `<div class="phone-img-grid ${gridClassFor(shown.length)}">${cells}</div>`;
}

// Read post images: prefer new images[] field, fall back to legacy single pic field
export function readPostImages(post) {
    if (Array.isArray(post?.images) && post.images.length) return post.images;
    if (post?.pic) return [post.pic];
    return [];
}

// Detect lewd/NSFW content from Chinese title/body text. Used by comment generators to
// switch to "好色猥琐" mode whenever a forwarded post is NSFW (not just commanded posts).
// 0.15.0: 只认整词。原来有"露、奶、湿、脱、乳、阴、菊、射"这样的单字，"奶茶""西溪湿地""阴天""露营"的帖子也被当成露骨的，
// 下面的评论就全往色情上写。
const LEWD_KEYWORDS = /(露出|露点|露奶|露逼|露穴|走光|奶子|奶头|巨乳|爆乳|乳头|乳房|乳沟|乳交|小穴|骚穴|蜜穴|肉穴|小逼|骚逼|嫩逼|骚货|发骚|骚母狗|淫荡|淫水|淫娃|淫妻|裸体|全裸|半裸|裸照|脱光|脱了|内衣照|内裤|胖次|丁字裤|咪咪|挨操|被操|欠操|操我|操她|操你|肏|高潮|湿了|湿透了|潮吹|射精|射在|射进|射了|精液|开腿|张腿|掰开|性奴|肉便器|母狗|爱液|阴唇|阴蒂|阴毛|阴道|肛交|肛门|屁眼|后庭|后入|骑乘|颜射|内射|口爆|口交|足交|手交|胸推|奶推|鸡巴|肉棒|做爱|自慰|调教|发情|绿帽|约炮)/;
export function isLewdContent(text) {
    if (!text || typeof text !== 'string') return false;
    return LEWD_KEYWORDS.test(text);
}

// v0.14.0 群聊气泡渲染辅助：构造发送者标签 HTML（每条 NPC 气泡顶上显示）
// 已删除成员加 (已删除) 标记
export function renderGroupSenderLabel(name, isDeleted = false) {
    const tag = isDeleted ? ' <span class="wc-sender-deleted">(已删除)</span>' : '';
    return `<div class="wc-sender-name">${escapeHtml(name)}${tag}</div>`;
}

// 构造群头像 HTML：渐变方块 + 群名首 1-2 字（mochi 风）
const GROUP_GRADIENTS = [
    ['#6a82fb', '#fc5c7d'],
    ['#43e97b', '#38f9d7'],
    ['#fa709a', '#fee140'],
    ['#30cfd0', '#330867'],
    ['#a8edea', '#fed6e3'],
    ['#ff9a9e', '#fad0c4'],
];
export function renderGroupAvatar(name, size = 36) {
    const idx = (String(name || '').charCodeAt(0) || 0) % GROUP_GRADIENTS.length;
    const [c1, c2] = GROUP_GRADIENTS[idx];
    const initials = String(name || '?').slice(0, 2);
    const fontSize = Math.floor(size * 0.4);
    return `<div class="phone-group-avatar" style="width:${size}px;height:${size}px;background:linear-gradient(135deg,${c1},${c2});font-size:${fontSize}px;">${escapeHtml(initials)}</div>`;
}
