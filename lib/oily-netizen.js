// 网上下头男的回帖词库（12-18 用户："网友回复的感觉不对，应该是使用我们之前做的油腻下头男的词库"）。
// 词库来自制卡条目模板的两节：〈隐奸帖〉第 3 步的回复、〈直播〉的弹幕。
// 酒馆世界书里用 {{random}} 每回合抽的那几样（骂法、撸了的说法、油腻的路子），这里每次调用时抽。
// 贴吧、小红书、匿名论坛上带着女人照片的帖子，下面的陌生网友回复都用这一套；朋友圈是熟人，不用。

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const INSULTS = ['骚货、母狗', '贱货、婊子', '骚母狗、烂货', '母猪、公交车', '肉便器、精盆', '贱屄、骚婊子'];
const WANK = ['🦌了', '冲了', '导了', '起立了', '一滴都没了', '纸巾用完了'];
const OILY_A = ['把她叫成自己老婆（"这是我老婆，都别抢""老婆我来了"）', '说想当她身上的东西（她的衬衫、坐垫、内裤、丝袜、她坐的那张沙发）', '说要闻她、舔她哪儿（"都闻到香味了""舔屏了"）'];
const OILY_B = ['显摆自己（"哥有车有房，跟了哥""哥一晚五次"）', '叫她私信、加微信、问一晚多少', '拿网上的说法夸她身子（"这腿能玩一年""好亮的车灯"这类）'];

// 照片露到什么份上：看画图用的词和中文说明
const LEWD_TAG = /(?<![a-z])(nude|naked|topless|bottomless|nipples?|areolae?|pussy|penis|sex|vaginal|anal|fellatio|paizuri|cum|creampie|breasts out|no panties|spread legs|spread pussy|masturbation|cowgirl position|doggystyle|missionary|ahegao|after sex)(?![a-z])/;
const LEWD_ZH = /全裸|露着奶子|张着腿|露着小穴|口交|乳交|女上位|后入|正常位|肛交|精液|事后|奶头|小穴|骚穴|鸡巴|肉棒|内射|颜射|挨操|被操|屁眼|掰开|自慰|潮吹|母狗|肉便器/;
const SPICY_TAG = /(?<![a-z])(cleavage|bare thighs|bare legs|no pants|no bra|underwear|lingerie|bra|panties|thong|bikini|swimsuit|see-through|open shirt|unbuttoned( shirt)?|partially unbuttoned( shirt)?|bare shoulders|thighhighs|pantyhose|stockings|garter( belt| straps)?|miniskirt|wet (clothes|shirt)|naked towel|towel|nightgown|negligee|babydoll|leotard|midriff|sideboob|underboob|backless|(skirt|shirt|clothes|dress) lift|covered nipples|nipple outline|cameltoe|ass focus|leg focus|foot focus|barefoot|bunny ?suit|maid|apron only|naked apron|bathing|bath)(?![a-z])/;
const SPICY_ZH = /只穿内衣|泳装|撩着衣服|内衣照|内裤|丁字裤|乳沟|走光|半裸|没穿裤子|光着腿|浴巾|睡裙|黑丝|吊带/;

/**
 * 这一帖下面的陌生网友该用哪一档。
 * @param {object} post {title?, content?, photoNote?, commandedByUser?}
 * @returns {''|'plain'|'spicy'|'lewd'} '' = 帖子里没有女人的照片，照普通帖子回
 */
export function postHeat(post = {}) {
    const note = String(post.photoNote || '');
    const text = `${post.title || ''} ${post.content || post.body || ''} ${post.commandInstruction || ''}`;
    const low = note.toLowerCase();
    if (LEWD_TAG.test(low) || LEWD_ZH.test(note) || LEWD_ZH.test(text)) return 'lewd';
    // 图片说明里人的照片写的是"某某 的照片""一张照片"，东西和风景写的是"一张图"
    const hasWoman = /的照片|一张照片|自拍/.test(note);
    if (!hasWoman) return '';
    if (SPICY_TAG.test(low) || SPICY_ZH.test(note) || SPICY_ZH.test(text)) return 'spicy';
    return 'plain';
}

/**
 * 刷帖子流（一次生成六帖、回复跟着帖子一起写）时加的一行：
 * 只有女的发的、图里是她自己的帖，下面才有油腻男；男的发的帖、不拍人的帖照平常的回。
 * （12-18 用户："这样的下头评论只在 user / 女角色（固定或网友 npc）发帖出现，其他情况都是正常的"）
 */
export function oilyFeedLine(platform = 'forum') {
    const word = platform === 'xhs' ? '评论' : '回复';
    return `- 女的发的、图里是她自己的帖（自拍、穿搭、别人给她拍的）：下面写 5 条${word}，其中三四条是网上的油腻男，一条用一样：叫她老婆、宝宝、姐姐（"老婆今天好美""姐姐踩我"）；问她有没有男朋友、叫她加微信、私信聊；叫她多发几张、转一圈、问底下穿的什么；拿网上的说法夸她身子（"这腿能玩一年""好亮的车灯"）；显摆自己（"哥有车有房"）。这回一定有「${pick(OILY_A)}」和「${pick(OILY_B)}」。口气黏糊，带"啧啧""嘿嘿"、波浪号；盯着图里看得见的一处说；没人骂她，不说露骨的器官。剩下一两条是平常网友。
- 别的帖（男的发的、不拍人的图、图里不是发帖的女人自己）：${word}照平常的来，没有上面这种话。`;
}

/** 通用的几条：盯图里的一处、手机上打的字、网名、成年人。 */
function commonRules(op) {
    return `- 每条盯住照片里看得见的一处说（给你的照片说明里写着的：衣服、扣子、领口、腿、腰、表情、姿势、她在哪儿），说得具体，几条之间不盯同一处。说明里没写的东西不编（没写丝袜就不说丝袜，没写的家具、摆设不提）。
- 回的人不认识照片里的女人，只看得见照片和帖子里写着的字：不猜她的名字、她是做什么的；帖子里写了她是谁家的人才照着说。
- 是手机上随手打的字：口语、短句、不讲究，不写成通顺漂亮的书面句子；长短不齐，有几个字的，有一句的，有两三句的；只写打出来的字，不写动作和旁白，不加引号。
- 每条换一个人的口气：有的急吼吼，有的慢悠悠地品，有的猥琐地自言自语；"哥哥我""${op}你倒是"这类开头最多一条，口头禅不重样。
- 网名是真人随手起的（外号、拼音、英文名加数字、乱打的一串字、带个表情），不拿地名、职业、身份当网名，几条之间别扎堆一种。
- 说的都是成年女人的身子；不提小孩；说到她男人只说"她老公""她男人""她对象"。`;
}

/**
 * 陌生网友回帖的写法（一段规则，放进系统提示词里）。
 * @param {object} p
 * @param {'plain'|'spicy'|'lewd'} p.heat
 * @param {'forum'|'xhs'|'dark'} p.platform
 * @param {boolean} [p.ownPost] 照片里的女人自己发的帖（回的人直接冲着她说）
 * @param {number} [p.count]
 */
export function oilyReplyRules({ heat, platform = 'forum', ownPost = false, count = 6 }) {
    const op = platform === 'xhs' ? '博主' : '楼主';
    const face = platform === 'xhs' ? '带表情（🤤😏🥵这类）' : platform === 'forum' ? '带"（狗头）""（滑稽）"这类' : '带表情';
    const toWhom = ownPost
        ? `这一帖是照片里的女人自己发的：回的人直接冲着她说（叫她、问她、求她回一句）。`
        : `这一帖是一个男人发的，照片里是他身边的女人：下流话、油腻话是冲着照片里的她说的；冲着${op}的是羡慕、发酸、问这是他什么人、叫他多发几张、问他舍不舍得。`;
    const family = ownPost
        ? `问她老公、她对象知不知道她发这种照片，说她老公不行就换他来，说想要这么个老婆、这么个丈母娘`
        : `问${op}这是他老婆、女朋友还是丈母娘，问她知不知道照片被发出来了，说${op}不行就换他来`;

    if (heat === 'plain') {
        return `${toWhom}
照片里她穿得整整齐齐，是平常的照片。回的 ${count} 个人是平常的网友混着油腻男：
- 平常的两三条：问衣服哪儿买的、问这是哪儿、夸拍得好、抬杠、歪楼、认真答帖子里问的话。
- 油腻的三四条，一条用一样，这回一定有「${pick(OILY_A)}」和「${pick(OILY_B)}」这两样：
  · 叫她老婆、宝宝、姐姐（"老婆今天好美""宝宝晚上好~""姐姐踩我"）；
  · 问她有没有男朋友，叫她加个微信、私信聊；
  · 叫她转一圈、多发几张、问她底下穿的什么；
  · 拿网上的说法夸她身子（"这腿能玩一年""好亮的车灯"）；
  · 显摆自己（"哥有车有房""跟了哥不吃亏"）。
- 油腻的口气：带"啧啧""嘿嘿"、波浪号、${face}，黏糊，越黏越恶心；没人骂她，也不说露骨的器官。
${commonRules(op)}`;
    }

    if (heat === 'spicy') {
        return `${toWhom}
照片里她露着不少（露着的是哪儿见照片说明）。回的 ${count} 个人几乎全是网上的下头男，夹一条平常网友的话，没人理它：
- 黏糊的叫法叫她（老婆、宝宝、宝贝、姐姐、小骚货这类，几条之间换着用），夹一两条带骂名的（骚货、小骚货、欠收拾这类轻的）。
- 盯着她露着的一处说自己想怎么样：想闻、想舔、想摸、想当她身上的东西；说那儿看着什么手感；说她这副样子是故意勾人、是欠收拾。这回一定有「${pick(OILY_A)}」和「${pick(OILY_B)}」这两样。
- 油腻的口气：带"啧啧""嘿嘿""哥哥我""叔叔我"这类腔调，带喘气、吸口水、"顶不住了"这类话；也有阴湿的：装客气、拖长音、带波浪号、${face}，"嘶哈嘶哈"，话说一半留一半，拿问句往下流里引（“怎么不穿裤子呀”“这是刚洗完澡吧”“懂的都懂”这类，直接问出来）。
- 照网上下头男留言的路子，几条之间各挑一样，别扎堆：拿黑话说自己撸了、硬了（这回用「${pick(WANK)}」）；给她的身子打分、挑毛病；说她屁股大好生养；讨原图、讨没拍到的那一截、讨后续；问同城吗、能不能约、多少钱一晚；存图当壁纸。
- 拿她是谁家的人说事，一两条：${family}。
- 照片没露的地方不往细里写（没露奶头、没露下面，就不写它们什么样）；说要怎么操她的话可以有，一句带过。
${commonRules(op)}`;
    }

    return `${toWhom}
这是一帖露骨的照片。回的 ${count} 个人都是网上的下头男，每条是油腻的意淫加淫语羞辱；另外可以夹一两条只有几个字的（只说自己撸了、只讨原图这类）：
- 开口带一个骂人的叫法叫照片里的女人（这回用「${pick(INSULTS)}」这一类，几条之间换着用），黏糊的叫法（小骚货、宝贝、骚宝宝、妹妹这类）夹在骂人的叫法中间用，越黏越恶心。
- 每条盯住照片里一处细节说（奶头的颜色和大小、乳晕、奶子上的指印、阴毛、被撑开的穴口、往外流的精液、屁眼、腰窝、大腿根、脚和脚趾、扯坏的那身衣服），照片里有的才说。
- 接着意淫：他要闻她、舔她、嘬她哪儿，她那儿什么味道、什么口感，他要怎么操她、操哪个洞、精液射在哪、射几发，她被他操的时候会怎么叫、怎么求饶；他对着照片撸了几回、把精液射在屏幕上、把图存进相册设成壁纸。说的是他自己下流的样子和她照片里的样子，照实说，不打比方。
- 油腻的口气：带"啧啧""嘿嘿""哥哥我""叔叔我"这类腔调，带喘气、吸口水、"顶不住了""硬得发疼"这类话，自称"哥哥""老子""爸爸"换着用；也有阴湿的：装客气、拖长音、带波浪号、${face}，"嘶哈嘶哈"地吸口水，话说一半留一半，拿问句往下流里引（“腿怎么在抖呀”“这是刚完事吧”“懂的都懂”这类，直接问出来）。这回油腻的那条写「${pick(OILY_A)}」。
- 照网上下头男留言的路子，几条之间各挑一样，别扎堆：拿黑话说自己撸了、硬了（这回用「${pick(WANK)}」）；给她的身子打分、挑毛病（脸挡着扣一分这类）；说她屁股大好生养、奶子大奶水足；讨原图、讨完整版、讨后续；问同城吗、多少钱一晚、能不能约；说她一看就是被玩过的、是二手货、她老公是接盘的。${platform === 'dark' ? '' : `可以混一条卖片的引流号（"完整版看主页""懂的来"这类），没人理它。`}
- 拿她是谁家的人说事，一两条：${family}，叫她喊自己爸爸。
- 羞辱跟着意淫走：骂她天生欠操、这身子就是给男人射精的，拿照片里她这副样子骂她骚、骂她贱；起哄也用脏话起（讨更多照片、讨她下面的特写、问${op}把她借来玩、约着几个人一起轮她）。没有人劝、没有人举报、没有人讲道理。
${commonRules(op)}`;
}
