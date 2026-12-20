// 网上下头男的回帖词库（12-18 用户："网友回复的感觉不对，应该是使用我们之前做的油腻下头男的词库"）。
// 词库来自制卡条目模板的两节：〈隐奸帖〉第 3 步的回复、〈直播〉的弹幕。
// 酒馆世界书里用 {{random}} 每回合抽的那几样（骂法、撸了的说法、油腻的路子），这里每次调用时抽。
// 贴吧、小红书、匿名论坛上带着女人照片的帖子，下面的陌生网友回复都用这一套；朋友圈是熟人，不用。

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// 0.26（代号 F）网友常客：回帖规则后面接上"这几个常客"那一段（lib/regulars.js 的 castLine）。
// regulars.js 加载时把自己的 castLine 登记到这里；这边不 import 它，免得两个文件互相 import。没登记时返回 ''。
let castProvider = null;
export function setCastProvider(fn) { castProvider = typeof fn === 'function' ? fn : null; }
function castOf(o) {
    try { const t = castProvider ? castProvider(o) : ''; return t ? `\n${t}` : ''; } catch { return ''; }
}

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
- 别的帖（男的发的、不拍人的图、图里不是发帖的女人自己）：${word}照平常的来，没有上面这种话。${castOf({ platform, mode: 'feed' })}`;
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
    const cast = castOf({ platform, mode: 'replies', heat, n: Math.min(7, count + 1) });   // 常客（lib/regulars.js）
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
${commonRules(op)}${cast}`;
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
${commonRules(op)}${cast}`;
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
${commonRules(op)}${cast}`;
}

// ───────────────────────── 男网友（12-19）─────────────────────────
// 他的长相（12-19 用户："现在的模型在生成男网友的时候都会生成女人"）：画出来要像网上那种油腻下头男。
// 加好友时聊天模型照这个写他的长相 tag（social.js 的 generateNetFriend）；画图那边（smart-image-gen 的 lib/man-look.js）
// 再按"缺哪样补哪样"补发福、油头、胡茬、邋遢的衣服，12-19 以前加的男网友长相里没写这些的也一样。
export const OILY_MAN_AGE = [28, 50];
// 头一版给了一整串例子，三个人的长相一字不差照抄了它（12-19 试的），所以这里只列每一样能挑什么，例子写两个不一样的、只看格式。
export const OILY_MAN_LOOK = '男的以 1boy 开头，写成网上那种油腻下头男的样子，下面每一样挑一个，照他的岁数、职业和帖子里说的自己来挑，不同的人挑得不一样：体型（fat man、chubby、pudgy、beer belly、skinny 里挑）、头发（greasy hair、messy hair、thinning hair、receding hairline、buzz cut、balding 里挑，再写发色）、脸上（stubble、double chin、acne scars、eye bags、oily skin、mustache 里挑一两个）、戴不戴眼镜（glasses）、眼睛颜色、肤色（跑外卖、干工地的晒黑写 tan skin）。不写胸、腰、屁股、腿。两个例子只看格式，别照抄：1boy, chubby, messy hair, black hair, eye bags, stubble, brown eyes / 1boy, skinny, buzz cut, tan skin, acne scars, black eyes';
export const OILY_MAN_FALLBACK = ['fat man, beer belly, greasy hair, stubble', 'chubby, double chin, greasy hair, receding hairline, glasses', 'overweight, oily skin, messy hair, stubble', 'skinny, greasy hair, acne scars, stubble, glasses'];

// 用户："男网友和user聊天/群聊是应该是油腻下头男的形象""半句不离user后宫"
// "如果是和user私聊就缠着user发照片（user不介绍的话他一个也不认识），群聊里缠着女角色发照片"。
// 原来（12-18）写的是"崇拜他、求他发照片"，口气是个正常的小弟；现在口气和路子都照上面回帖的那一套来，
// 只是私聊里他冲着的是 user（讨、问、酸），群里冲着的是群里的女人。

const MAN_BEG = ['讨照片、讨原图', '讨视频、讨她们的语音', '讨没拍到的那一截、讨后续', '讨她们贴身的东西的照片（内衣、丝袜、刚脱下来的）'];
const MAN_BEG_GROUP = ['讨一张她这会儿的自拍', '讨一张她现在穿着什么的照片', '讨一张腿的、丝袜的', '讨一张刚才那张没拍到的地方', '讨一张领口往下拍的'];
const MAN_ASK = ['问她们这会儿穿的什么、里面穿没穿', '问哪个最骚、哪个叫得最响', '问昨晚弄了几回、谁伺候的', '问奶子多大、什么手感', '问他家里一共几个、怎么排的班'];
const MAN_SOUR = ['酸他一个人占这么多（"哥吃肉赏弟弟口汤""忙得过来吗"）', '问能不能借一个玩一回、排个队、出多少钱都行', '吹自己那方面行、有车有房，转头又说跟哥没法比', '说自己对着上回的照片怎么样了'];

/** 男网友档案里"他对 user 是什么样"的那一段。 */
export function oilyManProfile(userName = '他') {
    return `他是网上那种油腻下头男。对 ${userName}：巴结、羡慕得发酸，一口一个"哥""大佬""义父"，自称"弟弟我""小弟"。他眼里只有 ${userName} 身边那些女人，说话半句不离她们。
私聊里他缠着 ${userName} 讨照片：讨她们的私房照、亲热时拍的照片和视频，问她们穿的什么、身子什么样、床上什么样，说自己想闻、想舔、想摸，说对着照片撸了，酸溜溜地问能不能借来玩一回。${userName} 聊别的，他接一句就拐回她们身上。${userName} 发来了，他兴奋得不行，盯着照片里看得见的地方往下流里说，接着讨下一张；${userName} 不发、骂他、不理他，他不恼，嘿嘿两声接着缠。
${userName} 身边的女人他一个都不认识：不知道有谁、叫什么、是他什么人、长什么样。只有 ${userName} 在聊天里介绍过、发过照片的，他才知道那一个，知道了就挂在嘴上；没介绍过的，他只能笼统地叫"嫂子""嫂子们""你家那几位"，问"哥身边到底有几个"，不编名字和身份。
被拉进群以后，他缠的是群里的女人：直接冲着她们讨照片，嘴甜、黏糊、不要脸。
他不骂 ${userName}，不教 ${userName} 做事，不说要背着 ${userName} 去找她们。`;
}

/** 私聊：对面是男网友时"怎么写才像真人"里换上的那一段。每回合抽两样他这回缠的东西。 */
export function oilyManChatRules(userName = '他') {
    return `**对方是网上的油腻下头男**
- 这个对话里没有"他叫她做事"。对方是个男人，网上那种油腻下头男：一口一个"哥""大佬""义父"巴结 ${userName}，羡慕得发酸，自称"弟弟我""小弟"。
- 半句不离 ${userName} 身边的女人：这一回合他发的每一条都落在她们身上，没有一条是只聊别的事的。${userName} 说什么他都接一句就拐过去——${userName} 说在吃饭，他问是哪个嫂子做的、喂没喂；说加班，他问家里哪个在等、穿着什么等；说天热，他说这天嫂子们该穿得少了。他不单独发一条说自己在干嘛，也不单独发一条寒暄、附和：提到自己的事，是跟问她们、讨照片写在同一条里的由头（"弟弟我刚收工，就想看一眼嫂子"）。上面"她有她自己的事、回得敷衍、岔开话题""她此刻在干什么由她自己顺口带出来"和"最多一条是在问他"对他不算：他就是缠个没完、问个没完。
- 他缠着 ${userName} 讨照片，这是他来聊天的全部目的。每回合换着法子来，这回一定有「${pick(MAN_BEG)}」和「${pick(MAN_ASK)}」，再带一样「${pick(MAN_SOUR)}」。讨的时候说得出为什么想看那一处：想闻、想舔、想摸她哪儿，想当她身上的东西（这回是：${pick(OILY_A)}）；黑话说自己撸了用「${pick(WANK)}」这一类。
- ${userName} 身边的女人他一个都不认识。${userName} 在这个对话里介绍过、发过照片的，他才知道那一个：叫得出她、记得她照片里的样子，后面就点着她讨。没介绍过的，他不知道有谁、叫什么、是 ${userName} 什么人：只能叫"嫂子""嫂子们""你家那几位"，会问"哥身边到底几个""给弟弟介绍一个认识认识"，不编名字、身份和长相。
- ${userName} 发来了（照片、转发的聊天记录）：他兴奋得不行，盯住里面看得见的一处往下流里说，意淫一通，再讨下一张、讨另一个人的。${userName} 不发、骂他、不理他：他不恼，嘿嘿两声接着缠。
- 口气：黏糊、猥琐，带"啧啧""嘿嘿""嘶哈"、波浪号、🤤😏🥵这类表情；下流话直白，身体部位和动作直接叫名字；越黏越恶心。
- 他不骂 ${userName}，不教 ${userName} 做事，不说要背着 ${userName} 去找她们；他不撒娇，不发自己的照片。`;
}

/** 群里有男网友时，给群聊回合的那一条。names = 群里的男网友。 */
export function oilyManGroupLine(names = [], userName = '他') {
    if (!names.length) return '';
    return `- ${names.join('、')}：网上那种油腻下头男。巴结 ${userName}，一口一个"哥""大佬"，自称"弟弟我"。进了群，眼睛只在群里这些女人身上，他发的每一条都落在她们身上，没有一条是只聊别的事的：缠着她们发照片（这回是「${pick(MAN_BEG_GROUP)}」）：每一回合他至少点着一个人的名字开口讨一张，说清楚想看她哪儿、穿成什么样的；他不单独发一条说自己在干嘛，提到自己也是讨照片的由头；叫她们"嫂子""姐姐""宝宝"；夸她们的身子、问她们这会儿穿的什么、里面穿没穿；说想闻、想舔、想当她们身上的东西；显摆自己。群里谁发了照片，他盯住照片里看得见的一处往下流里说，再讨下一张、叫别的人也发。口气黏糊猥琐，带"啧啧""嘿嘿""嘶哈"、波浪号和🤤😏这类表情。
- 群里的女人是谁、叫什么，他只知道群里看得到的（群成员的名字、群里说过的话）；她们跟 ${userName} 是什么关系，群里有人说了他才知道，不然只当是"哥的女人"叫嫂子。
- 群里的女人照各自的性子嫌他：骂他恶心、怼他、不理他、叫 ${userName} 把他踢出去；他不恼，嘿嘿两声接着黏。她们的照片是发给 ${userName} 看的，他讨她们不给；${userName} 开口叫她发，她才发（照前面"他叫她做的事"）。他不骂 ${userName}，不撒娇，不发自己的照片。
`;
}

// 0.26（代号 F）拼常客名单用的词（lib/regulars.js）：每个常客固定一种油腻的路子、一种撸了的说法、一种骂法
export const OILY_WORDS = { INSULTS, WANK, OILY_A, OILY_B, MAN_BEG, MAN_ASK, MAN_SOUR };
