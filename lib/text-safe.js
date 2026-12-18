// 落单的半个字符。
// 表情符号（😏 🦌 这一类）在字符串里占两格，按格数截断时可能正好从中间截开，剩下半个。
// 浏览器里它只是显示成一个 �，可手机上的 TauriTavern（后端是 Rust）收到带半个字符的文字，那一次调用就一直不返回：
// 算字数、发给模型都一样，酒馆停在"正在生成"上，用户那一楼都加不进去（12-18 真机上查到的，
// 起因是转发帖子时把一条回复截到 40 格，末尾的表情被截成了一半）。
// 所以：截断一律用 cut（不从表情中间截）；交给酒馆的文字出门前再过一遍 wellFormed。

const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** 去掉落单的半个字符。 */
export function wellFormed(s) {
    return String(s ?? '').replace(LONE, '');
}

/** 截到最多 n 格，不把一个表情符号截成两半。 */
export function cut(s, n) {
    const t = String(s ?? '');
    if (t.length <= n) return t;
    let out = t.slice(0, Math.max(0, n));
    const c = out.charCodeAt(out.length - 1);
    if (c >= 0xD800 && c <= 0xDBFF) out = out.slice(0, -1);
    return out;
}

/** 一组发给模型的消息（{role, content}），content 是字符串的都过一遍 wellFormed。 */
export function wellFormedMessages(msgs) {
    return (Array.isArray(msgs) ? msgs : []).map(m => (m && typeof m.content === 'string' ? { ...m, content: wellFormed(m.content) } : m));
}
