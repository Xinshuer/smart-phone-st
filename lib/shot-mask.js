// 楼主发进暗格的帖子里那几张聊天截图：消息正文里的真名、小名画黑条盖住（代号 Z，12-20 用户定：
// "要把截图里消息正文中的真名、小名也打上黑条"）。只给暗格帖子的截图用，lib/chat-shot.js 的 render 收到 maskWords 才盖；
// 他自己在会话页点"截图"、传话里泄露的截图不传，跟原来一样。
// 纯函数，不 import 酒馆的东西，node 里能直接测。
//
// ── 接口 ──
// givenName(name) → 去掉姓的名（"顾清棠" → "清棠"，"陈鑫" → "鑫"，"鹰司冴子" → "冴子"，"Emma Stone" → "Emma"）
// nameForms(name, { kind }) → 从这个名字来的叫法：全名、去掉姓的名、名里的单字加"宝/宝宝/哥/少/总/子/儿"（kind:'male'）
//     或"宝/宝宝/姐/妹/儿/子"（kind:'female'）、"小X/阿X/老X"、叠字；kind:'plain' 只要全名和名。常用词（老子、小心、天天……）不算
// callsInProfile(text, userName) → 档案里"称呼{{user}}：…"那一栏写着的、带他名字里的字的叫法（引号里的词；"名字的最后一个字加'宝'"这种照写的拼出来）
// personWords(name, { kind }) → 一个人要盖的叫法（12-20 晚：外国名每一段、姓配"少/总/哥/姐……"；见函数上面的说明）
// maskWordsFor({ userName, userCalls, op, women, others }) → 要盖的词，长的在前（每个人都用 personWords）
// maskSpans(text, words) → [[start, end], …]（UTF-16 下标，end 不含）：长词先配；单个字的词只在它是称呼的位置才算
// maskText(text, words, fill = '■■') → 盖住的地方换成 fill（图片说明这类字用）

const CJK = /[一-鿿㐀-䶿]/;
const COMPOUND = ['欧阳', '司马', '上官', '诸葛', '东方', '皇甫', '慕容', '令狐', '尉迟', '长孙', '宇文', '司徒', '夏侯', '公孙', '独孤', '南宫', '西门', '端木', '轩辕', '澹台', '百里', '呼延', '万俟', '鹰司', '西园寺', '一条', '九条'];

/** 去掉姓的名。 */
export function givenName(name) {
    const n = String(name || '').trim();
    if (!n) return '';
    if (!CJK.test(n)) return n.split(/[\s·.]+/)[0] || n;
    const chars = [...n];
    const c = COMPOUND.find(s => n.startsWith(s) && chars.length > [...s].length);
    if (c) return n.slice(c.length);
    if (chars.length <= 1) return n;
    if (chars.length === 2) return chars[1];
    if (chars.length === 3) return chars.slice(1).join('');
    return chars.slice(-2).join('');   // 四个字以上：多半是两个字的姓（日本名、复姓）
}

// 拼出来会撞上常用词的，不算叫法
const COMMON = new Set(('老子 小子 儿子 孩子 妻子 日子 样子 房子 面子 身子 嫂子 妹子 公子 院子 车子 帽子 裙子 袜子 镜子 杯子 被子 肚子 脑子 嗓子 胆子 法子 点子 '
    + '小心 小时 老师 老板 小姐 阿姨 老婆 老公 小孩 老大 小三 小说 小学 老家 老人 小人 老实 小便 老头 小气 小事 小组 老是 小区 老天 小鬼 老总 小哥 小妹 老妹 小弟 老弟 '
    + '天天 明明 刚刚 好好 慢慢 常常 渐渐 偏偏 等等 看看 想想 试试 说说 听听 轻轻 悄悄 默默 久久 深深 微微 稍稍 恰恰 人人 处处 时时 年年 家家 纷纷 多多 早早 快快 白白 万万 个个 样样 '
    + '宝宝 哥哥 姐姐 妹妹 弟弟 爸爸 妈妈 爷爷 奶奶 叔叔 舅舅 姑姑 婶婶 宝贝 '
    + '多少 不少 至少 减少 很少 太少 年少 珠宝 国宝 法宝 元宝 大哥 二哥 一会儿 这儿 那儿 哪儿 点儿 事儿 玩儿 味儿 劲儿 会儿 总总 少少').split(/\s+/));
// 不带名字的通称，不盖
const GENERIC = new Set('老公 老婆 哥哥 主人 爸爸 宝贝 宝宝 亲爱的 先生 少爷 少主 大人 夫君 相公 官人 儿子 儿砸 弟弟 爹爹 爹 哥 姐姐 妹妹 老板 老大'.split(' '));

const SUFFIX = {
    male: ['宝', '宝宝', '哥', '哥哥', '少', '总', '子', '儿'],
    female: ['宝', '宝宝', '姐', '姐姐', '妹', '妹妹', '儿', '子'],
    any: ['宝', '宝宝', '儿'],
};

/** 从这个名字来的叫法（见文件开头）。 */
export function nameForms(name, { kind = 'any' } = {}) {
    const n = String(name || '').trim();
    if (!n) return [];
    const out = new Set([n]);
    const g = givenName(n);
    if (g && g !== n) out.add(g);
    if (kind === 'plain' || !CJK.test(n)) return [...out];
    const chars = [...g].filter(ch => CJK.test(ch));
    for (const ch of chars) {
        for (const s of (SUFFIX[kind] || SUFFIX.any)) out.add(ch + s);
        for (const p of ['小', '阿', '老']) out.add(p + ch);
    }
    // 叠字只叠名的最后一个字（"清棠"叠成"棠棠"；叠头一个字的"清清"会盖到"清清楚楚"里）
    if (chars.length) out.add(chars[chars.length - 1] + chars[chars.length - 1]);
    return [...out].filter(w => w === n || w === g || !COMMON.has(w));
}

/** 档案里"称呼{{user}}"那一栏：带他名字里的字的叫法。 */
export function callsInProfile(text, userName) {
    const u = String(userName || '').trim();
    const t = String(text || '');
    if (!u || !t) return [];
    const mine = [...u].filter(ch => CJK.test(ch) || /[A-Za-z]/.test(ch));
    const g = [...givenName(u)];
    const out = new Set();
    const lines = t.split(/\r?\n/).filter(l => /称呼\s*(?:\{\{user\}\}|user|他|男主)|叫他|对他的称呼/.test(l));
    for (const raw of lines) {
        const l = raw.replace(/\{\{user\}\}/gi, u);
        for (const m of l.matchAll(/[“"「『'‘]([^”"」』'’]{1,8})[”"」』'’]/g)) out.add(m[1].trim());
        // 照写的："叫他小名（他名字的最后一个字加'宝'）""名字最后一个字叠起来"
        const which = /最后一个|最后|末/.test(l) ? g[g.length - 1] : /第一个|头一个|首/.test(l) ? g[0] : g[g.length - 1];
        if (which) {
            const add = l.match(/字(?:后面)?(?:加|带|跟)(?:个|上)?[“"「'‘]?([一-鿿]{1,2})/);
            if (add) out.add(which + add[1]);
            if (/叠/.test(l)) out.add(which + which);
            const pre = l.match(/(?:前面|前头)(?:加|带)(?:个|上)?[“"「'‘]?([小阿老])/);
            if (pre) out.add(pre[1] + which);
        }
    }
    return [...out].filter(w => w && !GENERIC.has(w) && [...w].some(ch => mine.includes(ch)));
}

// 姓后面跟的称呼（12-20 晚手机实测漏了"顾少"）：他的姓、她们的姓配这些都盖
const TITLES = {
    male: ['少', '总', '哥', '爷', '先生', '公子', '老师', '少爷', '大少', '老板', '董', '叔', '兄', '桑', '君'],
    female: ['姐', '总', '小姐', '女士', '太太', '夫人', '老师', '阿姨', '姨', '嫂', '董', '桑', '妹'],
};
TITLES.any = [...new Set([...TITLES.male, ...TITLES.female])];
const ALL_TITLES = new Set(TITLES.any);
const SEP = /[·・•．\s]+/;

/**
 * 一个人名字来的、要盖的叫法（截图里出现的每个人都用这一套，12-20 晚）：
 *   · 外国名、带"·"或空格的（"赫苏斯·拉米雷斯"、"Emma Stone"）：全名（连写、空格写也算）+ 每一段（两个字以上）；最后一段是一个字的配称呼才盖；
 *   · 中日韩名：全名、去姓的名、名里的字拼的小名（nameForms）；姓配"少/总/哥/先生/姐/小姐……"（kind 定哪一套）；两个字以上的姓自己也盖。
 * 姓只有一个字时不单独盖，配了称呼也只在称呼的位置才盖（maskSpans 里看前一个字，"照顾少了"里的"顾少"不盖）。
 */
export function personWords(name, { kind = 'any' } = {}) {
    const n = String(name || '').trim();
    if (!n) return [];
    const titles = TITLES[kind] || TITLES.any;
    const out = new Set([n]);
    const keep = new Set([n]);      // 这些不过常用词表
    const segs = n.split(SEP).filter(Boolean);
    if (segs.length > 1) {
        for (const s of [segs.join(''), segs.join(' '), segs.join('·')]) { out.add(s); keep.add(s); }
        for (const s of segs) if ([...s].length >= 2) { out.add(s); keep.add(s); }
        const last = segs[segs.length - 1];
        if (CJK.test(last)) for (const t of titles) out.add(last + t);
        return [...out].filter(w => keep.has(w) || !COMMON.has(w));
    }
    if (!CJK.test(n)) return [n];
    for (const w of nameForms(n, { kind })) out.add(w);
    const g = givenName(n);
    if (g && g !== n && n.endsWith(g)) {
        const sur = n.slice(0, n.length - g.length);
        keep.add(g);
        if ([...sur].length >= 2) { out.add(sur); keep.add(sur); }
        for (const t of titles) out.add(sur + t);
    }
    return [...out].filter(w => keep.has(w) || !COMMON.has(w));
}

/**
 * 要盖的词。截图里出现的所有人（他、楼主、女角色、群里别的人）都照 personWords 同一套出。
 * @param {object} p
 * @param {string} p.userName 他的名字（真名）
 * @param {string[]} [p.userCalls] 别人对他的小名（聊天里真出现过的、档案里写的）
 * @param {string} [p.op] 楼主的真名
 * @param {string[]} [p.women] 截图里出现的女角色
 * @param {string[]} [p.others] 群里别的人（男网友）
 */
export function maskWordsFor({ userName = '', userCalls = [], op = '', women = [], others = [] } = {}) {
    const all = new Set();
    for (const w of personWords(userName, { kind: 'male' })) all.add(w);
    for (const w of userCalls || []) if (w && !GENERIC.has(w)) all.add(String(w).trim());
    for (const w of personWords(op, { kind: 'male' })) all.add(w);
    for (const w of women || []) for (const x of personWords(w, { kind: 'female' })) all.add(x);
    for (const w of others || []) for (const x of personWords(w, { kind: 'male' })) all.add(x);
    return [...all].filter(w => w && w.trim()).sort((a, b) => b.length - a.length);
}

const EDGE = /[\s，,。.！!？?、；;：:…~～「」『』“”"'‘’（）()【】\[\]<>《》—\-♡\u{1F300}-\u{1FAFF}☀-➿]/u;
const AFTER_CALL = /[你啊呀呢吧嘛哦喔噢哈嗯，,]/;
// "一个字 + 称呼"（顾少、全哥、鑫总）：前一个字是这些（或者标点、句首、不是汉字）才算在叫人；"照顾少了""安全哥们"里的不盖
const CALL_PREV = /[叫喊跟和给问找是的了让被把对替陪请说见到要向冲同与等吗呢啊吧呀哦嘛就也还都又才我你他她们咱这那个位]/;
const isTitleWord = (w) => { const cs = [...w]; return cs.length >= 2 && CJK.test(cs[0]) && ALL_TITLES.has(cs.slice(1).join('')); };
const isAsciiWord = (w) => /^[A-Za-z][A-Za-z'-]*$/.test(w);

/** 盖哪几段（见文件开头）。 */
export function maskSpans(text, words) {
    const t = String(text || '');
    const ws = [...new Set((words || []).map(w => String(w || '').trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
    if (!t || !ws.length) return [];
    const out = [];
    let i = 0;
    while (i < t.length) {
        let hit = null;
        for (const w of ws) {
            if (!t.startsWith(w, i)) continue;
            // 前后一个字按码位取（表情符号是两个 UTF-16 单元）
            let p = i - 1;
            if (p > 0 && /[\uDC00-\uDFFF]/.test(t[p])) p--;
            const prev = p >= 0 ? String.fromCodePoint(t.codePointAt(p)) : undefined;
            const next = i + w.length < t.length ? String.fromCodePoint(t.codePointAt(i + w.length)) : undefined;
            if (isAsciiWord(w) && ((prev && /[A-Za-z]/.test(prev)) || (next && /[A-Za-z]/.test(next)))) continue;
            if ([...w].length === 1) {
                // 单个字：只在称呼的位置（前后是标点、句首句尾，或者后面跟"你、啊、呀、，"这类）
                const ok = !prev || EDGE.test(prev) || !next || EDGE.test(next) || AFTER_CALL.test(next);
                if (!ok) continue;
            } else if (isTitleWord(w)) {
                // 一个字 + 称呼：前一个字跟它连不成词才算（句首、标点、不是汉字、"叫/跟/给/是……"这类）
                const ok = !prev || EDGE.test(prev) || !CJK.test(prev) || CALL_PREV.test(prev);
                if (!ok) continue;
            }
            hit = w;
            break;
        }
        if (hit) { out.push([i, i + hit.length]); i += hit.length; }
        else i++;
    }
    return out;
}

/** 盖住的地方换成 fill（"■■"）。 */
export function maskText(text, words, fill = '■■') {
    const t = String(text ?? '');
    const spans = maskSpans(t, words);
    if (!spans.length) return t;
    let s = '', at = 0;
    for (const [a, b] of spans) { s += t.slice(at, a) + fill; at = b; }
    return s + t.slice(at);
}
