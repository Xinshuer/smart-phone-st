// 论坛 (贴吧) AI 内容生成 — 帖子 & 回复
import { callPhoneApi } from './phone-api.js';
import { postHeat, oilyReplyRules, oilyFeedLine } from './oily-netizen.js';
import { appendForum, appendForumReplies } from './state.js';
import { isLewdContent } from './util.js';

function nowHHMM() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export async function generateFreshPosts(chatId, ctx, worldContextText = '') {
    const hasWorld = !!worldContextText;

    const worldSection = hasWorld
        ? `## 世界观设定\n以下是本次内容生成必须参照的世界观。所有帖子必须发生在这个世界中，背景、人物、用语、事物都要与该世界一致。\n\n${worldContextText}\n\n`
        : '';

    const boardOptions = hasWorld
        ? '根据世界观特点命名贴吧（例如修仙世界用"修炼吧/灵药吧"，现代世界用"情感吧/职场吧"，要与世界观相符）'
        : '从 [情感吧/搞笑吧/八卦吧/美食吧/旅游吧/日常吧/吐槽吧/游戏吧] 选一个';

    const worldConstraint = hasWorld
        ? '\n**重要**：帖子的背景、人物、用语、事件必须与上方世界观保持一致，体现该世界的特色。'
        : '';

    const authorGuide = hasWorld
        ? '**author 是路人/陌生网友的昵称，必须跟当前世界观风格契合**（**严禁**使用世界观条目里出现过的具体角色姓名）。参考分类：\n' +
          '    · 现代都市世界 → 网络 ID 风：吃瓜小能手233 / 🐱不困不困 / 二哈打工人 / 路过的萝卜 / 西瓜不甜233\n' +
          '    · 修仙 / 玄幻世界 → 修真风 ID：三千年的乌龟 / 某无名散修 / 化神老怪 / 路过的炼器宗弟子 / 灵犀子 / 玄阳道君\n' +
          '    · 古风 / 武侠世界 → 古风风 ID：某说书先生 / 街角老乞 / 路过的茶博士 / 某琴师 / 江南书生 / 某无名江湖客\n' +
          '    · 二次元 / 异世界 → 奇幻风 ID：某S级冒险者 / 路过的精灵 / 某佣兵团成员 / 神秘魔法师 / 旅行者 / 某矮人匠人\n' +
          '    上方"世界观设定"是哪类就挑哪类，**严禁**修仙世界出 二哈打工人、现代世界出 化神老怪'
        : '**author 是路人/陌生网友的昵称**（带数字或emoji，如 "吃瓜小能手233" / "🐱不困不困" / "二哈打工人"）。**严禁**使用世界观条目里出现过的具体角色姓名（这些是已知人物，不该当路人）';

    const sysMsg = `${worldSection}你是百度贴吧内容生成器。生成6条路人视角的随机帖子，话题各不相同。
发帖的人有男有女：6 条里至少 2 条是男的发的、至少 2 条是女的发的，每条写上 gender（男 / 女）；话题、口气照这个人的性别、年纪、行当来（男的发的不是女的口气换个名字）。
配图像真的社交平台那样杂：6 条里有 1 到 2 条配的是人（自拍、穿搭、别人给拍的、合影），其余是吃的喝的、风景街景、宠物、买的东西、工位书桌、屏幕截图这类不拍人的图（pic 里写 no humans）。男的发的帖，图里要是有他自己，pic 以 1boy 开头。
每条要求：
- board ${boardOptions}
- ${authorGuide}
- title 10-20字，有吸引力
- content 正文50-80字，口语化有具体细节（**SFW**：不写涉黄/裸露/性行为相关内容，这是公共贴吧）
- pic 英文 booru tags 描述帖子主图场景（8-12个tag，逗号分隔），**pic 必须跟 title/content 主题匹配 + 跟当前世界观契合**：

  【🧠 构图推理铁律 — 像真人发帖那样想】

  写 pic 前**反问自己**：
  1. 现实贴吧里发这种主题的人会用什么图？（真人不会全部自拍 — 截图 / 物品 / 事件 / 抓拍占大头）
  2. 帖子焦点是谁/什么？（楼主自己 / 物品 / 别人 / 事件）
  3. anime 模型默认 1girl-front-portrait 不抗就出戏 → 主动用视角 tag

  【参考真实贴吧配图模式】
  · 楼主"我看到 X / 我偶遇 X" → **第三人称抓拍** \`candid photo, from a distance, telephoto, voyeur angle\` + 看到的物/人
  · 楼主"我捡到 / 我买到 / 我开箱" → **物品近景** \`no humans, close up, still life, object focus\` 或 \`hands holding, partial body, close up\`（半身露手不露脸）
  · 楼主"师尊/老板/X 又骂我了"类抱怨 → **第三人称** 拍那个人 \`1girl/1boy, from behind, scene composition\` 或楼主郁闷自拍 \`1girl, dejected expression, sitting alone\`
  · 楼主"今日穿搭/打卡/晒自拍" → **可 selfie** \`1girl, mirror selfie, full body, casual outfit\`
  · 楼主"吃瓜/八卦/猜测" → **截图风/路人远景** \`screenshot style, telephoto, from a distance\`
  · 楼主"求建议/求科普"类 → **示意图/对比图** \`comparison, side by side, no humans\` 或 \`1girl, from side, thinking\`
  · 楼主"美食/探店" → **食物 top-down** \`food photography, top down view, no humans\`
  · 楼主"旅行/打卡景点" → **风景** \`scenery, landscape, no humans\` 或 \`1girl, from behind, scenic vista\`

  ⚠️ 严禁默认 \`1girl, looking at viewer, selfie\` 套娃 — 物品帖/事件帖/旁观帖全用这套就出戏。

  【世界观特色类·按 worldbook 风格自由选】
  · 现代都市卡 → \`modern office, laptop, urban street\` / \`gym equipment, dumbbells\` / \`cat, sleeping pet, cozy room\` / \`smartphone, gadget unboxing\`
  · 修仙 / 玄幻卡 → \`magical artifact, glowing runes, mystical aura, no humans\` / \`ink wash painting, mountain peak\` / \`ancient sword, fantasy art\`
  · 古风 / 武侠卡 → \`ancient palace, painted scroll, calligraphy, no humans\` / \`teahouse interior, bamboo\`
  · 二次元 / 异世界卡 → \`magical creature, fantasy landscape, enchanted forest, no humans\`

  ⚠️ **pic 必须 SFW 安全图**：人像类必须含完整服装。**严禁** NSFW token（nude / naked / topless / pussy / nipples / sex / spread legs / no clothes / breasts out）。
  ⚠️ **不要无脑 1girl**：帖子主题不涉及人物时 pic 必须用 \`no humans\` 不画人。
  ⚠️ **世界观契合**：上方"世界观设定"是修仙就别用现代 office tag，是现代都市就别用 ancient palace tag。
- likes 10-9999 之间的整数
- replies 至少3条，每条 {author, content}，内容紧扣帖子，带emoji昵称（同样禁止用世界观人物名做回复者）
${oilyFeedLine('forum')}
${worldConstraint}
**只返回 JSON 数组**：[{"board":"","author":"","gender":"男或女","title":"","content":"","pic":"英文tags","likes":数字,"replies":[{"author":"","content":""}]}]`;

    const prompt = hasWorld
        ? `根据上方世界观设定，生成6条贴吧帖子，完全发生在该世界中，话题各不相同。`
        : `生成6条百度贴吧随机帖子，话题各不相同。`;
    const resp = await callPhoneApi(prompt, sysMsg, { temperature: 0.95, maxTokens: 32000, style: 'forum' });
    if (!resp) return [];

    let items = [];
    try {
        const match = resp.match(/\[[\s\S]*\]/);
        if (match) items = JSON.parse(match[0]);
    } catch (e) {
        console.warn('[smart-phone forum] JSON parse failed:', e);
        return [];
    }
    if (!Array.isArray(items)) return [];

    const now = new Date();
    const dateStr = `${now.getMonth() + 1}-${now.getDate()}`;
    const posts = items.filter((it) => it && it.title && it.content).map((it, i) => ({
        id: `tb_npc_${Date.now()}_${i}`,
        from: 'stranger',
        board: String(it.board || '日常吧'),
        author: String(it.author || `网友${i}`).slice(0, 30),
        gender: /男/.test(String(it.gender || '')) ? '男' : (/女/.test(String(it.gender || '')) ? '女' : ''),
        title: String(it.title).slice(0, 60),
        content: String(it.content).slice(0, 600),
        pic: it.pic ? `<pic prompt="${String(it.pic).replace(/"/g, "'").slice(0, 300)}"/>` : null,
        likes: Math.max(0, Math.min(99999, parseInt(it.likes, 10) || Math.floor(Math.random() * 5000 + 10))),
        replies: Array.isArray(it.replies) ? it.replies.slice(0, 10).map((r, j) => ({
            from: 'stranger_' + j,
            author: String(r.author || '匿名').slice(0, 30),
            content: String(r.content || '').slice(0, 200),
            time: nowHHMM(),
        })) : [],
        time: nowHHMM(),
        date: dateStr,
    }));

    if (posts.length) appendForum(chatId, posts);
    return posts;
}

export async function generatePostReplies(chatId, postId, post, ctx) {
    if (!post) return false;
    const userName = ctx?.name1 || '楼主';
    const isCommanded = !!post.commandedByUser;
    const authorName = isCommanded ? (post.author || post.from || 'TA') : userName;
    // Lewd path also triggers for user-forwarded NSFW posts (炫耀 mode)
    // 帖子配的图是什么（post.photoNote，发帖的那一头写好的）也算进去：只发露骨的图、字写得干净的帖，评论照样往露骨上走
    const isLewd = isLewdContent(`${post.title || ''} ${post.content || ''} ${post.commandInstruction || ''} ${post.photoNote || ''}`);

    // 这里只给两种帖子写回复：用户自己发的、他叫女角色发的。
    // 帖子里有女人的照片（或者字写得露骨）：下面的陌生网友照网上下头男的路子回（lib/oily-netizen.js）；别的照平常的来
    const heat = postHeat(post) || (isLewd ? 'lewd' : '');
    const sysMsg = heat
        ? `你在写贴吧上一帖下面的回复。只写回复，照最后的格式返回 JSON 数组，不写别的字。

${oilyReplyRules({ heat, platform: 'forum', ownPost: isCommanded, count: 6 })}

只返回 JSON 数组：[{"author":"网名","content":"回复"}]`
        : `你是百度贴吧回复模拟器。以下帖子是由${isCommanded ? authorName : '用户' + userName}发的，模拟5位性格各异的网友回复。
回复要求：
- 每条紧扣帖子内容，有实质内容
- 口语化，带emoji昵称
- 性格各异：力挺型、质疑型、补充信息型、歪楼开玩笑型、共情型各一条
- 每条20-40字

**只返回 JSON 数组**：[{"author":"带emoji昵称","content":"回复内容"}]`;

    const prompt = `帖子标题：${post.title}\n帖子内容：${post.content}${post.photoNote ? `\n帖子配的图（回帖的人都看得见，回的话要对得上图里的东西）：${post.photoNote}` : ''}`;
    const resp = await callPhoneApi(prompt, sysMsg, { temperature: 0.95, maxTokens: 32000, style: 'forum' });
    if (!resp) return false;

    let items = [];
    try {
        const match = resp.match(/\[[\s\S]*\]/);
        if (match) items = JSON.parse(match[0]);
    } catch (e) {
        console.warn('[smart-phone forum] reply parse failed:', e);
        return false;
    }
    if (!Array.isArray(items) || items.length === 0) return false;

    const replies = items.filter((r) => r.author && r.content).map((r, i) => ({
        from: 'stranger_' + i,
        author: String(r.author).slice(0, 30),
        content: String(r.content).slice(0, 200),
        time: nowHHMM(),
    }));

    if (replies.length) appendForumReplies(chatId, postId, replies);
    return true;
}
