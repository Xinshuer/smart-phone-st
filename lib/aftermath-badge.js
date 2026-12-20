// 帖子是活的（0.26，代号 E）：列表上的小标、详情页的"已被删除"。只读帖子上的字段，不 import 别的（列表页直接用）。
// 字段的意思见 lib/aftermath.js 开头：post.live.acc 攒着的新回复，post.live.views 浏览数，post.gone 被删了，post.repostOf 搬运帖。

const MAX_NEW = 12;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = (n) => (n >= 10000 ? `${(n / 10000).toFixed(1)}万` : String(n));

/** 列表上"新回复 +N"的 N。 */
export function pendingOf(p) {
    const a = Number(p?.live?.acc) || 0;
    return p?.gone ? 0 : Math.min(MAX_NEW, Math.floor(a));
}

/** 列表卡片标题行里那一小块：新回复 +N / 已被删除 / 搬运。没有返回 ''。 */
export function badge(p) {
    if (!p) return '';
    if (p.gone) return '<span class="sp-live-gone">已被删除</span>';
    if (p.repostOf) return '<span class="sp-live-repost">搬运</span>';
    const n = pendingOf(p);
    return n ? `<span class="sp-live-new">新回复 +${n}</span>` : '';
}

/** 列表卡片底栏里"浏览 N"。没有返回 ''。 */
export function views(p) {
    const v = Number(p?.live?.views) || 0;
    return v ? `<span class="tb-stat sp-live-views">浏览 ${short(v)}</span>` : '';
}

/** 列表卡片要不要变灰（被删了）：返回要加的 class（带前导空格）或 ''。 */
export const goneClass = (p) => (p?.gone ? ' sp-live-gonecard' : '');

/** 详情页顶上"这一帖已被删除"那一小块；没删返回 ''。 */
export function goneBlock(p) {
    if (!p?.gone) return '';
    return `<div class="sp-live-goneblock">这一帖已被删除${p.gone.why ? `：${esc(p.gone.why)}` : ''}。下面是你先前看到的。</div>`;
}
