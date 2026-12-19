// 模型回的 JSON 在字符串中间夹了没转义的英文双引号（她说"不用了"），JSON.parse 会失败，整帖就丢了。
// 暗格楼主的长帖里原话多，最容易出这个（12-19 实测一回）：这里把这种夹在字里的引号换成中文引号再解析。
// 认法：字符串里碰到一个 "，往后跳过空白，后面是 , } ] : 或者到头了，就是字符串收尾；否则是字里的引号。
// 另外：] 或 } 后面紧跟着一个多余的 "（再后面是逗号）也丢掉。

/**
 * @param {string} resp 模型回的整段字
 * @returns {object|null}
 */
export function parseLooseObject(resp) {
    const m = String(resp || '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    const s = m[0];
    let out = '';
    let inStr = false;
    let open = true;
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (!inStr) {
            // 数组、对象收尾后面多出来的一个引号（"……"]","photo"…，12-19 实测一回）：丢掉
            if (c === '"' && /[\]}]\s*$/.test(out)) {
                let k = i + 1;
                while (k < s.length && /\s/.test(s[k])) k++;
                if (s[k] === ',' || s[k] === '}' || s[k] === ']') continue;
            }
            if (c === '"') { inStr = true; open = true; }
            out += c;
            continue;
        }
        if (c === '\\') { out += c + (s[i + 1] ?? ''); i++; continue; }
        if (c === '"') {
            let k = i + 1;
            while (k < s.length && /\s/.test(s[k])) k++;
            const nx = s[k];
            if (nx === undefined || nx === ',' || nx === '}' || nx === ']' || nx === ':') { inStr = false; out += c; continue; }
            out += open ? '“' : '”';
            open = !open;
            continue;
        }
        if (c === '\n') { out += '\\n'; continue; }
        if (c === '\r' || c === '\t') { out += ' '; continue; }
        out += c;
    }
    try { return JSON.parse(out); } catch { return null; }
}
