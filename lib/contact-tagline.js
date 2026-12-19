// 联系人卡片上名字下面那一句：族裔 + 职业（12-19 用户："给联系人列表中每个人的卡片里的描述（如：端正女校长）改成族裔+职业"）。
// 纯函数，不 import 别的文件（node 直接能测）。
//
// 从哪取：
//   族裔：卡里"画图·人名"条目的"族裔"栏 → 档案的 race / 族裔 / 种族 / 国籍 栏（取第一个逗号前）。西幻、修仙卡写的是种族（精灵、狐族），照样用。
//   职业：档案的 status（或 身份 / 职业 / 工作）栏里讲"她是做什么的"那一截；跟他是什么关系、嫁没嫁的那几截跳过。
//   取不到职业用档案的"外人眼里"（原来那句）；两样都取不到就用联系人原来存的 title / note。
//   网友：netData.race + netData.jobTitle（老网友没有 jobTitle，从 job 那句里截）。

const SEP = ' · ';

function field(text, keys) {
    const re = new RegExp(`^\\s*(?:${keys})\\s*[:：]\\s*(.+)$`, 'mi');
    const m = String(text || '').match(re);
    return m ? m[1].trim() : '';
}

const COUNTRY = /^(美国|英国|加拿大|澳大利亚|澳洲|法国|德国|意大利|西班牙|巴西|新西兰)/;

/** 族裔那一栏收短："美国白人（爱尔兰裔）"→"爱尔兰裔美国人"，"中国人，乌黑长发"→"中国人"，"人类，中州人"→"中州人"。 */
export function shortEthnic(raw) {
    let s = String(raw || '').replace(/\{\{user\}\}/gi, '').trim();
    if (!s || /^z\.|prefault/.test(s)) return '';
    const parts = s.split(/[，,；;。｜|]/).map(x => x.trim()).filter(Boolean);
    s = parts[0] || '';
    // 人类是一大片人，后面跟着"中州人"这种更细的，用后面的
    if (/^(人类|人族)$/.test(s) && parts[1] && /^[^\s（(]{1,5}人$/.test(parts[1])) s = parts[1];
    // "美国白人（爱尔兰裔）" "美国斯拉夫裔（俄裔）"：括号里的更细，照"爱尔兰裔美国人"的说法
    const m = s.match(/^(.+?)[（(]([^）)]+?裔)[）)]$/);
    if (m) {
        const c = m[1].match(COUNTRY);
        s = c ? `${m[2]}${c[1]}人` : m[1];
    }
    if (/成年|男人$|女人$/.test(s) && s.length > 4) return '';
    if (s.length > 9) s = s.replace(/[（(][^）)]*[）)]/g, '').trim();
    return s.length > 9 ? s.slice(0, 9) : s;
}

// 讲"跟他什么关系""嫁没嫁"的那几截，不是职业
const REL_SEG = /\{\{user\}\}|^(世交|青梅|从小|跟他|他的|他小时候|嫁|没嫁|还没|现在是|如今|前夫|给他|也是他|也给他)|^\S{1,8}家的人$|圆房|洞房|名分|丈母娘/;
// 一截里的一小段：讲家里人、婚姻、住哪儿、出身的（老卡把这些和职业混写在一栏里："秦瑶的妈妈；寡妇，丈夫早年去世；集团董事长"）
const REL_PIECE = /\{\{user\}\}|他|她们|嫁|圆房|洞房|名分|寡妇|继承人$|^\S{0,8}家的人?$|妈妈|母亲|娘亲|女儿$|儿子|姐姐|妹妹|闺蜜|丈夫|老公|婚|住在|了|^(已|如今|现在|也是|也)|(国|省|州|籍|川|东|北|南|西|海|京|沪)人$/;
// 太长的去掉开头的单位名："纽约警察局灵能应急勤务队指挥官"→"灵能应急勤务队指挥官"
const ORG_HEAD = /^.{2,10}?(警察局|警视厅|电视台|集团|公司|大学|学院)(?=.{4,})/;

// 学生那一截年级前面的学校名："凤翔学园高等部"→"凤翔学园"，"申江修仙大学附属高中"→"申江修仙大学附中"。
// 不是学校的说法（结尾不是大学、中学、学院这些）返回 ''；缩完还超过 10 个字的也返回 ''（照旧只写"高三学生"，免得一行太长）。
const SCHOOL_END = /(大学|学院|学园|学宫|学堂|书院|中学|高中|附中|高校|公学|女校|学校|预科)$/;
const SCHOOL_MAX = 10;
function schoolName(raw) {
    let s = String(raw || '').trim()
        .replace(/^(在|是)/, '').replace(/(的|读|念|上)$/, '')
        .replace(/(高等部|中等部|高中部|初中部)$/, '').trim();
    if (!SCHOOL_END.test(s)) return '';
    s = s.replace(/附属(?:高级)?中学$|附属高中$/, '附中');
    return s.length > SCHOOL_MAX ? '' : s;
}

/** 一截职业收短：去书名号、括号，"抖音上的《王者荣耀》全职主播"→"抖音游戏主播"，"凤翔学园高等部三年级"→"凤翔学园 高三"。 */
export function shortJob(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    // 主播：平台 + 主播
    if (/主播/.test(s)) {
        const pf = (s.match(/^([A-Za-z][A-Za-z0-9 ]*?|抖音|快手|B站|小红书|微博|斗鱼|虎牙)\s*上/) || [])[1];
        const kind = /《|游戏/.test(s) ? '游戏' : (/日常|生活/.test(s) ? '日常' : '');
        if (pf) return `${pf.trim()}${/[A-Za-z]$/.test(pf.trim()) ? ' ' : ''}${kind}主播`;
    }
    s = s.replace(/《[^》]*》/g, '').replace(/[（(][^）)]*[）)]/g, '').replace(/\s+/g, ' ').trim();
    // 学生：学校 + 年级（12-19 用户定带学校名："西泠附中 高三""西泠大学 大一"）；取不到学校名的照旧"高三学生"
    const g = s.match(/(高[一二三]|初[一二三]|大[一二三四]|研[一二三]|高等部([一二三])年级|中等部([一二三])年级)(学生)?$/);
    if (g) {
        const grade = g[2] ? `高${g[2]}` : (g[3] ? `初${g[3]}` : g[1]);
        const school = schoolName(s.slice(0, g.index));
        return school ? `${school} ${grade}` : `${grade}学生`;
    }
    s = s.replace(/^(镇上|村里|城里|街上)/, '');
    // "开居酒屋的老板娘" "杨公堤边开修车行的" → "居酒屋老板娘" "修车行老板"
    const open = s.match(/开(.{1,8}?(?:店|馆|行|铺|房|厂|档|摊|屋|吧|厅|所|室|院|坊))(?:的)?(老板娘|老板)?$/);
    if (open) s = `${open[1]}${open[2] || '老板'}`;
    // "董事长兼总裁"只要前一个
    if (/兼/.test(s) && s.length > 8) s = s.split('兼')[0];
    if (s.length > 12) s = s.replace(ORG_HEAD, '');
    if (s.length > 12 && s.includes('的')) {
        const tail = s.slice(s.lastIndexOf('的') + 1);
        if (tail.length >= 2) s = tail;
    }
    return s.length > 13 ? s.slice(0, 12) + '…' : s;
}

/** 档案的身份栏里取出职业那一截（取不到返回 ''）。 */
export function jobFromStatus(status) {
    let text = String(status || '').replace(/\{\{user\}\}/gi, '{{user}}');
    if (!text) return '';
    // 书名号、括号里的逗号冒号不算断句（"《空洞骑士：丝之歌》" "（白人（爱尔兰裔），传统派天主教）"）
    text = text.replace(/《[^》]*》/g, '《》');
    for (let i = 0; i < 3; i++) text = text.replace(/[（(][^（()）]*[）)]/g, '');
    const segs = text.split(/[。；;]/).map(x => x.trim()).filter(Boolean);
    for (const seg of segs) {
        const pieces = seg.split(/[，,、：:]/).map(x => x.trim()).filter(Boolean);
        // 这一截开头讲的是跟他什么关系、嫁没嫁，整截跳过；开头是职业的，后面带一句跟他的关系不要紧
        if (!pieces.length || REL_SEG.test(pieces[0])) continue;
        const ok = pieces.filter(p => !REL_PIECE.test(p) && p.length >= 2);
        if (!ok.length) continue;
        // 现在干的排前面："前奥运游泳金牌得主，YouTube 上的……全职主播"要后面那个
        const now = ok.find(p => !/^(前|从前|曾|原|兼职|顺带)/.test(p)) || ok[0];
        const j = shortJob(now);
        if (j) return j;
    }
    // 职业写成"他的数学老师""他的秘书"的（老卡常见）
    const mine = text.match(/\{\{user\}\}(?:的|班上的|身边的)(.{0,6}?(?:老师|班主任|医生|护士|秘书|助理|保镖|教练|司机|管家|女仆|上司|经纪人|保姆|家教|师父|师尊))/);
    return mine ? shortJob(mine[1]) : '';
}

/**
 * 卡里一个人的族裔和职业。
 * @param {string} profile 档案条目正文
 * @param {string} [draw] "画图·人名"条目正文
 * @returns {{ethnic: string, job: string, text: string}} text 是拼好的那一句；一样都没取到时是 ''
 */
export function personTagline(profile, draw = '') {
    const ethnic = shortEthnic(field(draw, '族裔|种族') || field(profile, '族裔|种族|race|国籍|民族|血统'));
    const job = jobFromStatus(field(profile, 'status|身份|职业|工作|职位'))
        || outsider(profile);
    return { ethnic, job, text: [ethnic, job].filter(Boolean).join(SEP) };
}

// 原来那一句（"外人眼里"）
function outsider(profile) {
    let t = field(profile, '外人眼里');
    if (!t) return '';
    t = t.replace(/\{\{user\}\}/gi, '你').split(/[。；;]/)[0].trim();
    return t.length > 13 ? t.slice(0, 12) + '…' : t;
}

/** 网友那一截职业：新网友有 jobTitle；老网友只有 job 一句话，截开头的职业名。 */
export function netJob(d) {
    if (!d) return '';
    if (d.jobTitle) return shortJob(d.jobTitle);
    let s = String(d.job || '').split(/[，,。；;、]/)[0].trim();
    s = s.replace(/^(在|是)[^，,。]{0,12}?(当|做|干)/, '').replace(/^(是|当|做)/, '').replace(/^(一家|一个|一名|一位)/, '');
    return shortJob(s);
}

/**
 * 联系人名字下面那一句（联系人页每张卡片都调这个）。
 * 网友不带网名（网名由调用的地方自己拼在前面）。永远返回字符串，不会是 undefined。
 */
export function contactTagline(c) {
    if (!c) return '';
    if (c.net) {
        const d = c.netData || {};
        const line = [shortEthnic(d.race), netJob(d)].filter(Boolean).join(SEP);
        return line || String(c.note || d.job || '');
    }
    if (c.tagline) return String(c.tagline);
    // 老的手动导入的人：正文存在联系人里，现算
    if (c.rawContent) {
        const t = personTagline(c.rawContent).text;
        if (t) return t;
    }
    return String(c.title || c.note || '');
}
