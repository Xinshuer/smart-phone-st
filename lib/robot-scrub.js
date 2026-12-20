// 收到模型的稿子以后，把它自己写出来的机器人词换成真人在论坛上会说的话（12-19 用户定）。
//
// 为什么在代码里换：这些词写进提示词去禁，模型照样说（12-19 任务 4、5 都试过）。
// 词表和缘由：记忆 feedback_my_replies_no_robot_words.md、制卡通用件/robot_check.py 的"机器人词""评话腔"两类。
// 这里换的是：X不住一类（忍不住、顶不住、端不住、接不住、憋不住、站不住……）、X得住（接得住、顶得住）、
// 看得清（看得清清楚楚）、分得清、记得住、认了 / 认不认 / 认输、当"不让他做"讲的"拦"、心里有数、我这人、记下了。
// 0.26（代号 X）加：生造的"X得住"（晾得住、撑得住场面、兜得住、端得住、绷得住、托得住、架得住、拿捏得住），
// "这身"后面省了"衣服"的补上（"一身"只补穿、换后面直接断句的）。
// 0.26（代号 Z）加：平常手机回合她们的回话也过这里（scrubReply / scrubPhoneBlock，index.js 的 onMessageReceived 调）；
// "待不住"；"那身 / 那一身"跟"这身"一样补"衣服"；单独成句的"这话我记下了 / 我记下了"整句删掉；
// 拿今天各家的真回话对过一遍以后修了几处改坏的（认不认得出、不认了、你心里有数没、压都压不住、端不端得住、认得清清楚楚、这身穿搭、我不拦）。
// 没换的：替她、规矩、一丝不挂、算账、"你这话"这些在论坛口语里是真人会说的，换了反倒别扭；拦车、拦腰也不动。
//
// 每个词备两三种换法，按上下文挑（前面是"我"还是"她"、后面跟的是动词还是标点），挑不出来的按这段字轮着用；
// 同一段字换出来总是一样的（不用随机数），重画、重进看到的是同一句。换不通顺的宁可只留前半句。
// 纯函数，不引浏览器里的模块，node 里可以直接 import 来测；别的平台（贴吧、小红书、朋友圈、短信）以后要接，直接调 scrub。

const PUNCT = '，。、；：！？…~～”"」』）)\\s';
const END = `(?=[${PUNCT}]|$)`;
// 一小句和一小句之间的标点、空白（删整句"我记下了"用，代号 Z）
const CUT = '，,。！？!?；;…~～、\\s';
const MEMO = `[^${CUT}]{0,4}?(?:这话|这个|这事)?(?:我|俺|老子)(?:这|可|都|就|先|也|全)*记下了[啊呀哈嘿哦喔啦嘞~～]*`;

// 换法的轮换：同一段字、同一个位置总是挑同一个
function hash(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return Math.abs(h);
}

// "X不住"：X 是哪个字换成什么。了 = 原文"不住"后面带不带"了"，换法里自己带上
// 没列出来的（只限 VERBS 里的字）一律换成"X不了"
const BUZHU = {
    端: '端不起来', 停: '停不下来', 收: '停不下来', 夹: '夹不紧', 坐: '坐不下去', 靠: '不靠谱', 对: '对不起',
    记: '记不得', 稳: '慌了', 留: '留不下', 抓: '抓不牢', 含: '含不下', 兜: '包不住', 吓: '吓不着', 盯: '盯不过来',
    拦: '管不了', 撑: '撑不下去', 扛: '受不了', 吃: '受不了', 熬: '熬不下去', 绷: '装不下去',
    待: '待不下去', 呆: '待不下去',   // 在家待不住了 → 在家待不下去了（代号 Z）
};
// 兜：原来换成"包不了"，"抹胸都快兜不住了"换出来是"都快包不了"（代号 Z 对真回话时查到），改成"包不住"（纸包不住火，口语）
const VERBS = '忍禁憋顶扛吃撑端接架停靠站藏管收拦夹绷稳记守按坐捂挡止保对抓含兜受吓盯熬留压锁困罩待呆';
// "X都X不住"（压都压不住、坐都坐不住）：照上面的表换会成"压都压不了""坐都坐不下去"，单列（代号 Z）
const DOU = {
    压: '压不下去', 坐: '坐不稳', 站: '站不稳', 停: '停不下来', 收: '收不回来', 夹: '夹不紧', 抓: '抓不牢', 含: '含不下',
    按: '按不下去', 端: '端不起来', 撑: '撑不下去', 熬: '熬不下去', 留: '留不下', 待: '待不下去', 呆: '待不下去', 兜: '包不住',
};
const DOU_HOW = '忍憋禁止藏捂挡罩拦管';   // 这几个换成"怎么忍都没用"

// 叙述人是不是"我"（楼主讲自己的事、回帖的人说自己）：看这一处前面有没有"我""老子"
const firstPerson = (text, at) => /我|老子|俺/.test(text.slice(Math.max(0, at - 60), at));

/**
 * 换法表：按先后试。每条 re 是全局正则，to(m, g, ctx) 返回换成的字；返回 null 就不换。
 * ctx = { text, at, pick(arr) }。
 */
const RULES = [
    // ── 看得清、分得清、X得住 ──
    {
        re: /(都|全|也)?看得(清清楚楚|一清二楚|清楚|清)/g,
        to: (m, [pre, how], c) => (pre ? `${pre}看得见` : /清清楚楚|一清二楚/.test(how) ? c.pick(['全看得见', '看得明明白白']) : '看得见'),
    },
    { re: /分得清/g, to: () => '分得出' },
    // "认得清清楚楚"原来换成"认得出清楚楚"（代号 Z）
    { re: /认得(?:清清楚楚|一清二楚|清楚)/g, to: () => '认得出来' },
    { re: /认得清/g, to: () => '认得出' },
    { re: /记得住/g, to: () => '记得' },
    // "端不端得住""扛不扛得住"：下面单换"端得住"会成"端不装得下去"（代号 Z）
    {
        re: /([接顶扛吃忍守撑晾兜端绷托架])不\1得住/g,
        to: (m, [v], c) => (v === '端' && /^(那副|那个|架子|身段)/.test(c.text.slice(c.at + m.length)) ? '端不端得起' : '端绷'.includes(v) ? '装不装得下去' : '接顶扛吃'.includes(v) ? '受不受得了' : v === '撑' ? '撑不撑得下去' : v === '架' ? '经不经得起' : `${v}不${v}得了`),
    },
    // 说衣服、身子的"撑得住 / 兜得住"（"细链那款，撑得住""我这一身肉哪兜得住"）：撑得起、装得下（代号 Z）
    { re: /撑得住/g, to: (m, g, c) => (/胸|奶|罩|链|带|衣|裙|款|布|腰|肉/.test(c.text.slice(Math.max(0, c.at - 12), c.at)) ? '撑得起' : null) },
    { re: /兜得住/g, to: (m, g, c) => (/胸|奶|罩|肉|屁股|身子/.test(c.text.slice(Math.max(0, c.at - 12), c.at)) ? '装得下' : null) },
    // 0.26 修（代号 X）：生造的"X得住"。照"X不住"那张表的换法（BUZHU：端→端不起来、绷→装不下去、架→经不起），换成"X得了 / X得起 / 装得下去"。
    // 后面跟着名词的先换（"撑得住场面"不能换成"撑得下去场面"，"接得住话"不能换成"受得了话"）。
    // 不动的（正常口语）：憋得住、站得住（站得住脚）、靠得住、坐得住、挡得住、受得住、沉得住气、压得住、镇得住、管得住、藏得住、瞒得住、留得住、罩得住、拿得住
    { re: /撑得住(?=场|台|门面|局面|气场)/g, to: () => '撑得起' },
    { re: /接得住(话|茬)/g, to: (m, [w]) => `接得上${w}` },
    { re: /晾得住/g, to: () => '晾得了' },
    { re: /兜得住/g, to: () => '担得起' },
    { re: /端得住(架子|身段)/g, to: (m, [w]) => `端得起${w}` },
    { re: /端得住/g, to: () => '装得下去' },
    { re: /绷得住/g, to: () => '装得下去' },
    { re: /托得住/g, to: () => '托得起' },
    { re: /架得住/g, to: () => '经得起' },
    { re: /拿捏得住/g, to: () => '治得了' },
    // 说布料的（"前面那两片布真的顶得住吗"）：挡得住（代号 Z）
    { re: /顶得住/g, to: (m, g, c) => (/布|衣|罩|扣|带|裙|裤/.test(c.text.slice(Math.max(0, c.at - 8), c.at)) ? '挡得住' : null) },
    { re: /(接|顶|扛|吃)得住/g, to: () => '受得了' },
    { re: /忍得住/g, to: () => '忍得了' },
    { re: /守得住/g, to: () => '守得了' },
    { re: /撑得住/g, to: () => '撑得下去' },

    // ── X不住地（副词用法）：止不住地流、忍不住地抖 → 一个劲儿地 ──
    { re: /[忍止禁]不住地/g, to: () => '一个劲儿地' },
    // ── X都X不住：压都压不住 → 压都压不下去；藏都藏不住 → 怎么藏都没用（代号 Z）──
    {
        re: new RegExp(`([${VERBS}])都\\1不住(了)?`, 'g'),
        to: (m, [v, le]) => {
            if (DOU_HOW.includes(v)) return `怎么${v}都没用${le || ''}`;
            const w = DOU[v] || `${v}不了`;
            return `${v}都${w}${le && !w.endsWith('了') ? le : ''}`;
        },
    },

    // ── 忍不住、禁不住、憋不住 ──
    // 后面是"了"：她忍不住了，喊…… → 她受不了了；憋不住了 → 等不及了
    { re: /([忍禁])不住了/g, to: () => '受不了了' },
    { re: /憋不住了/g, to: (m, g, c) => c.pick(['等不及了', '急了']) },
    // 后面跟着标点、句尾：受不了
    { re: new RegExp(`[忍禁憋]不住${END}`, 'g'), to: () => '受不了' },
    // 前面有"还是、终于、到底"：去掉"忍不住"，留下后面的动作（还是忍不住笑了 → 还是笑了）
    { re: /(还是|终于|到底|最后还是)[忍禁憋]不住(?:要|想|就)?/g, to: (m, [pre]) => pre },
    // 后面跟着动作：忍不住想摸 → 就想摸；忍不住叫出声 → 一下就叫出声 / 当场叫出声 / 到底还是叫出声
    { re: /[忍禁憋]不住(要|想)/g, to: (m, [w], c) => (/[就又便]$/.test(c.text.slice(Math.max(0, c.at - 1), c.at)) ? w : `就${w}`) },
    // 前面已经有"就、又、便"的（"之后就忍不住一句接一句地追问"）：只去掉"忍不住"，不然成"就一下就"（代号 Z）
    { re: /[忍禁憋]不住(?:就)?/g, to: (m, g, c) => (/[就又便]$/.test(c.text.slice(Math.max(0, c.at - 1), c.at)) ? '' : c.pick(['一下就', '到底还是', '当场'])) },

    // ── 顶不住（"老子顶不住了""看着就顶不住"）──
    { re: /(看着|看)(就)?顶不住(了)?/g, to: (m, [look]) => `${look}就硬了` },
    { re: /顶不住(了)?/g, to: (m, [le], c) => (le ? c.pick(['受不了了', '看硬了']) : '受不了') },

    // ── 接不住：说她男人的（"她老公怕是接不住"）是喂不饱；接不住话是答不上话 ──
    {
        re: /接不住(了)?(话|茬)?/g,
        to: (m, [le, hua], c) => (hua ? `答不上${hua}` : /老公|男人|绿帽|王八|乌龟/.test(c.text.slice(Math.max(0, c.at - 10), c.at)) ? `喂不饱${le || ''}` : `受不了${le || ''}`),
    },
    // ── 架不住：装得再像也架不住 → 也没用；架不住她骚 → 经不起她骚 ──
    { re: new RegExp(`架不住(了)?${END}`, 'g'), to: () => '没用' },
    { re: /架不住/g, to: () => '经不起' },
    // ── 站不住：差点站不住 → 差点跪下去；站不住了 → 站都站不直了 ──
    { re: /(差点|差点儿|险些)(?:就)?站不住(?:了)?/g, to: (m, [pre]) => `${pre}跪下去` },
    // 前面已经有"都"的（"腿都站不住"）：站不直（代号 Z：原来成"腿都站都站不直"）
    { re: /站不住(了)?/g, to: (m, [le], c) => `${c.text[c.at - 1] === '都' ? '' : '站都'}站不直${le || ''}` },
    // ── 止不住：止不住流 → 一直流；单用 → 停不下来 ──
    { re: new RegExp(`止不住(了)?${END}`, 'g'), to: (m, [le]) => `停不下来${le || ''}` },
    { re: /止不住/g, to: () => '一直' },
    // ── 绷不住笑 → 一下笑出来 ──
    { re: /绷不住(?:了)?[，,]?(?=笑)/g, to: () => '一下' },
    // 说衣服的（"这白衬衫快绷不住了"）是撑破，不是装不下去（代号 Z）
    { re: /绷不住(了)?/g, to: (m, [le], c) => (/衣|衫|扣|布|裙|罩|裤|胸|奶/.test(c.text.slice(Math.max(0, c.at - 8), c.at)) ? `撑破${le || ''}` : null) },
    // ── 别的 X不住 ──
    {
        re: new RegExp(`([${VERBS}])不住(了)?`, 'g'),
        to: (m, [v, le]) => { const w = BUZHU[v] || `${v}不了`; return `${w}${le && !w.endsWith('了') ? le : ''}`; },
    },

    // ── 认了、认不认、认输、只认 ──
    // 认了：后面是标点或语气词才换（"认了个干妈"不动）；"我就认了"是服了，说她的是从了
    // 代号 Z 对真回话时修：前面是"不"的（"当着人就不认了"是翻脸不承认）不动；这一小句里前面有"我"（"我嘿嘿两声认了"）、
    // 或者"认了"自己就是一小句（"兄弟，认了。"）的是服了
    {
        re: new RegExp(`(?<![确否承默辨公体指招追相不])认了(?=[${PUNCT}]|$|吧|呗|啊|呀|嘛)`, 'g'),
        to: (m, g, c) => {
            const clause = c.text.slice(Math.max(0, c.at - 12), c.at).split(/[，,。！？!?；;：:\s…~～]/).pop();
            return (!clause || /我|老子|俺/.test(clause)) ? '服了' : '从了';
        },
    },
    // "认不认得出""认不认识"是正常问话，不动（代号 Z）
    { re: /认不认(?![得识])/g, to: () => '服不服' },
    { re: /认输/g, to: () => '服软' },
    { re: /只认(你|他|这|那|我|一)/g, to: (m, [w]) => `只要${w}` },
    { re: /认谁/g, to: () => '要谁' },

    // ── "拦"：当"不让他做"讲的。拦车、拦出租、拦腰、拦路不动 ──
    // 都没力气拦 → 都没力气推我
    { re: /没力气(?:阻)?拦(?:着|住)?(我|他|楼主)?/g, to: (m, [who], c) => `没力气推${who || (c.me || firstPerson(c.text, c.at) ? '我' : '他')}` },
    // 你别拦着我 → 你别管我
    { re: /别(?:再)?(?:阻)?拦(?:着|住)?(我|他|她)?/g, to: (m, [who]) => `别管${who || '我'}` },
    // "手都没抬一下拦""没伸手拦着"：没抬一下推我（代号 Z，合跑时真回话里查到）
    {
        re: /(没|不)((?:抬|伸|动)(?:一下手|一下|手)?)(?:阻)?拦(?:着|住)?(我|他|楼主)?/g,
        to: (m, [neg, mid, who], c) => `${neg}${mid}推${who || (c.me || firstPerson(c.text, c.at) ? '我' : '他')}`,
    },
    // 她没拦 / 也没再拦 / 可她也没真拦 / 她也不拦 → 没推我 / 没再躲（前面是"手"的只用"推"）
    {
        re: /(没|不)(再|真|怎么)?(?:阻)?拦(?!车|出租|腰|路|下(?:一)?辆)(?:着|住)?(我|他|楼主)?/g,
        to: (m, [neg, adv, who], c) => {
            // "我不拦""家里嫂子们不拦着？"是不管、随他去（代号 Z：原来换成"我不躲""不躲？"）
            if (!who && (/(我|老子|俺)$/.test(c.text.slice(Math.max(0, c.at - 2), c.at)) || /^[？?吗]/.test(c.text.slice(c.at + m.length, c.at + m.length + 1)))) return `${neg}${adv || ''}管`;
            const obj = who || (c.me || firstPerson(c.text, c.at) ? '我' : '他');
            const push = `${neg}${adv || ''}推${obj}`;
            if (/手[也都又]?$/.test(c.text.slice(Math.max(0, c.at - 2), c.at))) return push;
            return c.pick([push, `${neg}${adv || ''}躲`]);
        },
    },
    // 拦着我、拦住他 → 按着我、按住他（"没拦着我"上一条已经换过）
    { re: /(?<!阻)拦(着|住)(我|他|她|楼主|老子)/g, to: (m, [zhe, who]) => `按${zhe}${who}` },

    // ── 心里有数 ──
    {
        re: /(我|你|她|他)?心里(?:就|早|也)?有数(了)?/g,
        to: (m, [who, le], c) => {
            // 代号 Z 对真回话时修："你心里有数没"原来是"你自己明白没"、"她男人自己心里有数"成了"她男人自己我明白"：
            // 说"你"的、前面没写是谁的，换成"心里清楚"，句子照原样通
            if (!who) return `心里清楚${le || ''}`;
            if (who === '你') return `你心里清楚${le || ''}`;
            const w = who;
            if (!le) return `${w}明白`;
            // 后面紧跟着"，这是……"在解释的，用"明白了"；单独一句的，"我"可以说"知道有戏了"
            const tail = c.text.slice(c.at + m.length, c.at + m.length + 2);
            return w === '我' && !/^[，,]/.test(tail) ? c.pick(['我就知道有戏了', '我就明白了']) : `${w}就明白了`;
        },
    },
    // ── 我这人（嘴笨、嘴严、直……）→ 我 ──
    { re: /我这(?:个)?人(?![生间世物群])(?:啊|吧|呢)?[，,]?/g, to: () => '我' },
    // ── 记下了（评话腔的表态）：单独成一小句的"这话我记下了""好，我记下了""弟弟我这就记下了"整句删掉（代号 Z，用户定）──
    // 原来换成"行，听你的""我看到了"，真回话里换出了"兄弟你行，听你的""我这就看到了"。
    // 只删带"我"的、自己成一小句的；"她记下了地址""驱蚊水记下了"这类拿不准的不动。
    // 句中的：连前面的逗号一起删（"行啊鑫宝，这话我记下了" → "行啊鑫宝"）；打头的：连后面的逗号一起删
    { re: new RegExp(`[${CUT}]+${MEMO}(?=[${CUT}」”"]|$)`, 'g'), to: () => '' },
    { re: new RegExp(`^\\s*${MEMO}(?=[${CUT}」”"]|$)[${CUT}]*`, 'g'), to: () => '' },

    // ── 这身 / 一身 后面省了"衣服"（0.26 修，代号 X；用户定："这身"要写全"这身衣服"）──
    // 只在"这身"后面直接是标点、句尾，或者是一个明摆着不是名词的字（真/太/好/是/呢/多少……）时补上"衣服"；
    // 后面跟着名词的一律不动：这身衣服、这身材、这身子、这身打扮、这身行头、这身皮、这身肉、这身段、这身板、这身份、这身体、这身汗、这身穿着……
    // 代号 Z："那身""那一身"一样补；"这身穿搭"原来补成"这身衣服穿搭"，"穿"后面是"搭"的不补
    // 说身子的不补（"健身房练出来的那身，胳膊腿都细"）
    { re: new RegExp(`((?<!刹)[这那]一?身)${END}`, 'g'), to: (m, [w], c) => (/练|健身|长出|养出|生出|肉/.test(c.text.slice(Math.max(0, c.at - 8), c.at)) ? null : `${w}衣服`) },
    // （真丝、太空服、配色、比基尼、和服、多巴胺穿搭是名词，不算）
    { re: /((?<!刹)[这那]一?身)(?=真(?!丝)|太(?!空)|好|挺|可|也|都|就|还|很|多(?!巴胺)|配(?!色)|是|呢|啊|吧|嘛|哪|怎么|看着|一穿|往|在|给|让|被|把|有|没|不|比(?!基尼)|跟|和(?!服)|去|来|出门|上班|穿(?!着|戴|搭))/g, to: (m, [w]) => `${w}衣服` },
    // "这身白的""那身红的"（名词省了，只剩颜色）：这身白衣服（代号 Z，合跑时真回话里查到"想让你看看我这身白的"）
    { re: /((?<!刹)[这那]一?身)([白黑红粉蓝绿紫灰黄金银])的(?=[，,。！？!?…~～\s]|$|真|太|好|挺|怎么|呢|吧|啊|嘛|是|还|也|都|就|给|你)/g, to: (m, [w, col]) => `${w}${col}衣服` },
    // "一身"：只补"穿了一身。""换上一身，"这种穿、换、套后面直接断句的；"一身汗""一身黑""一身本事"不动
    { re: new RegExp(`((?:穿|换|套)(?:了|着|上)?一身)${END}`, 'g'), to: (m, [w]) => `${w}衣服` },
];

/**
 * 把一段字里的机器人词换掉，返回换过的字。不是字符串的原样返回。
 * @param {string} text
 * @param {object} [opt]
 * @param {Array} [opt.log] 传了就把每一处换法记进去：{ from, to, at }（单测、对照表用）
 * @param {boolean} [opt.me] 这段字是"我"在讲自己的事（楼主的正文、楼主更新）：她"没拦"换成"没推我"；
 *   不传的看这一处前面有没有"我"，没有就是"没推他"（回帖的人说楼主）
 */
export function scrub(text, { log = null, me = false } = {}) {
    if (typeof text !== 'string' || !text) return text;
    let s = text;
    const seed = hash(text);
    let k = 0;
    for (const rule of RULES) {
        rule.re.lastIndex = 0;
        s = s.replace(rule.re, (...args) => {
            const m = args[0];
            const named = typeof args[args.length - 1] === 'object' ? 1 : 0;
            const at = args[args.length - 2 - named];
            const groups = args.slice(1, args.length - 2 - named);
            const ctx = { text: s, at, me, pick: (arr) => arr[(seed + k++) % arr.length] };
            const out = rule.to(m, groups, ctx);
            if (out == null || out === m) return m;
            if (log) log.push({ from: m, to: out, at });
            return out;
        });
    }
    return s;
}

/** 网名：跟正文一样换（"顶不住的老王" → "受不了的老王"），换完太长的截掉。 */
export function scrubName(name, opt) {
    if (typeof name !== 'string' || !name) return name;
    return scrub(name.replace(/顶不住/g, '受不了'), opt);
}

/** 字符串数组（长帖的 caption 是一段一个）：每段各换各的。别的类型交给 scrub。 */
export function scrubList(v, opt) {
    return Array.isArray(v) ? v.map(x => scrub(x, opt)) : scrub(v, opt);
}

// ── 平常手机回合的回话（代号 Z）──
// 他跟固定女角色、网友私聊和群聊时，她们回的文字气泡收进手机以前过一遍 scrub。
// 只换女角色、网友说的字（content）；他自己的话、图片标签和里面的英文提示词、表情包、红包、名字一律不碰。

/** 这一条是不是她们说的文字（不是他自己发的、不是表情包和红包）。 */
function herText(m, userName) {
    if (!m || m.me || m.to) return false;                           // 他自己发出去的（正文回合里带 TO 的）
    if (m.type === 'sticker' || m.type === 'hongbao') return false;
    if (userName && m.from === userName) return false;
    return typeof m.content === 'string' && !!m.content;
}

/**
 * parsePhoneFromMessage 解析出来的 { sms, group, voice }：她们说的字就地换掉；换完一个字不剩、又没图的那条去掉。
 * @returns {number} 换了几条
 */
export function scrubReply(parsed, { userName = '', log = null } = {}) {
    if (!parsed || typeof parsed !== 'object') return 0;
    let n = 0;
    for (const key of ['sms', 'group', 'voice']) {
        const arr = parsed[key];
        if (!Array.isArray(arr)) continue;
        const emptied = new Set();
        for (const m of arr) {
            if (!herText(m, userName)) continue;
            const after = scrub(m.content, { log }).trim();
            if (after === m.content) continue;
            m.content = after;
            n++;
            if (!after && !m.pic) emptied.add(m);
        }
        if (emptied.size) parsed[key] = arr.filter(m => !emptied.has(m));
    }
    return n;
}

/**
 * 楼层里存的手机块原文（下一回合给模型看的历史，msg.extra.smartPhoneOriginal）：SMS / GMSG / VOICE 里她们说的字照 scrubReply 一样换，
 * 这样模型看到的自己上一回合说的话跟手机上显示的一样。标签、属性、pic 标签原样留着；换完没字又没图的那一条整个去掉。
 */
export function scrubPhoneBlock(raw, { userName = '' } = {}) {
    if (typeof raw !== 'string' || !raw) return raw;
    return raw.replace(/<(SMS|GMSG|VOICE)\b([^>]*)>([\s\S]*?)<\/\1>/gi, (all, tag, attrs, inner) => {
        if (/\bTO\s*=/i.test(attrs)) return all;
        const from = (attrs.match(/\bFROM\s*=\s*"([^"]*)"/i) || [])[1] || '';
        if (userName && from.trim() === userName) return all;
        const parts = inner.split(/(<[^>]+>)/);
        let changed = false;
        const out = parts.map((p) => {
            if (!p || p.startsWith('<') || !p.trim()) return p;
            const lead = p.match(/^\s*/)[0], tail = p.match(/\s*$/)[0];
            const after = scrub(p.trim()).trim();
            if (after === p.trim()) return p;
            changed = true;
            return after ? `${lead}${after}${tail}` : '';
        });
        if (!changed) return all;
        const body = out.join('');
        if (!body.replace(/<[^>]+>/g, '').trim() && !/<pic\b/i.test(body)) return '';
        return `<${tag}${attrs}>${body}</${tag}>`;
    });
}

/**
 * 换完以后再扫一遍用的词表（单测、实测核对用）：上面换的这几类。
 * 拦车、拦出租、拦腰、认了个X、确认了 这类不算。
 */
export const ROBOT_SCAN = new RegExp([
    `[${VERBS}]不住`,
    '(?:接|顶|扛|吃|忍|守|撑|晾|兜|端|绷|托|架)得住', '拿捏得住', '看得清', '分得清', '认得清', '记得住',
    `(?<!刹)[这那]一?身(?=[${PUNCT}]|$)`,
    `(?<![确否承默辨公体指招追相不])认了(?=[${PUNCT}]|$|吧|呗|啊|呀|嘛)`, '认不认(?![得识])', '认输', '只认(?:你|他|这|那|我|一)', '认谁',
    '(?<![阻遮])拦(?!车|出租|腰|路|下(?:一)?辆)', '心里(?:就|早|也)?有数', '我这(?:个)?人(?![生间世物群])', '记下了',
].join('|'), 'g');

/** 一段字里还剩几处（ROBOT_SCAN）：[{ word, at }] */
export function robotLeft(text) {
    const out = [];
    if (typeof text !== 'string') return out;
    ROBOT_SCAN.lastIndex = 0;
    let m;
    while ((m = ROBOT_SCAN.exec(text))) out.push({ word: m[0], at: m.index });
    return out;
}
