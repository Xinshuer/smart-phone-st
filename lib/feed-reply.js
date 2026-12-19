// 用户在帖子下面评论以后，评论区里接着他这句话的回复。朋友圈、论坛、小红书共用。
//
// 原来三处都是"照帖子内容再生成几条评论"：看不到用户刚说的那句话，回的话跟他说的对不上；
// 朋友圈只给了联系人的名字，没给身份和脾气，谁说话都一个样；论坛不管帖子是谁发的都说成是用户发的；
// 小红书没有评论框。这里统一成：把帖子、评论区现有的话、用户刚说的那句、要回话的人的档案一起给模型。
import { callPhoneApi } from './phone-api.js';
import { cut } from './text-safe.js';

// 帖子是不是露骨的：只认整词。util.js 的 isLewdContent 里有"露""湿""脱"这样的单字，"西溪湿地""露营"也会算进去，这里不用它
const LEWD_RE = /奶子|奶头|乳头|小穴|骚穴|骚逼|小逼|鸡巴|肉棒|精液|内射|颜射|口交|乳交|做爱|挨操|被操|欠操|操我|操她|操你|肏|裸体|全裸|脱光|掰开|自慰|高潮|潮吹|屁眼|肛交|阴唇|阴蒂|露点|露奶|露逼|骚货|母狗|婊子|淫|调教/;
const isLewdContent = (t) => LEWD_RE.test(String(t || ''));

const PLATFORM = {
    moments: { name: '微信朋友圈', post: '动态', n: 2 },
    forum: { name: '贴吧', post: '帖子', n: 3 },
    xhs: { name: '小红书', post: '笔记', n: 3 },
};

function nowHHMM() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const clean = (s, n) => cut(String(s || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim(), n);

/**
 * @param {object} p
 * @param {'moments'|'forum'|'xhs'} p.platform
 * @param {string} p.userName
 * @param {{title?:string, content:string}} p.post
 * @param {{name:string, isUser:boolean, profile?:string}} p.author 发帖的人
 * @param {{name:string, content:string}[]} p.thread 评论区现有的话（不含用户刚发的这句）
 * @param {string} p.userComment 用户刚发的这句
 * @param {{name:string, profile?:string}[]} [p.others] 朋友圈：能来回话的熟人；论坛、小红书不传（陌生网友）
 * @param {boolean} [p.author.known] 发帖的人认识他（通讯录里的人，或者他加过的网友）
 * @param {boolean} [p.author.net] 发帖的人是他在网上认识的
 * @param {string} [p.commanded] 这一帖是他叫她发的：他当时说的话
 * @param {string} [p.memory] 发帖的人知道的、手机上别处的事（journal 取出来的那一段）
 * @returns {{sysMsg:string, prompt:string}}
 */
// 12-19 用户："命令一个角色（或者npc）发帖，在她的帖子下评论后得到她的回复仿佛不认识user一样（npc情况下），
// 且也不记得刚刚和user聊了什么"。源头：这里只拿到发帖人档案的前 420 字（网友的档案前 420 字只有名字、职业、身材，
// "怎么认识的""她对他一见钟情"都在后面被切掉了），没有她跟他的聊天，也没有"这一帖是他叫她发的"；
// 论坛、小红书上还写着"其余的网友不认识他"，她自己认不认识他没说。现在把这三样都给她。
export function buildFeedReplyPrompt({ platform, userName, post, author, thread = [], userComment, others = null, imageNote = '', commanded = '', memory = '' }) {
    const P = PLATFORM[platform] || PLATFORM.forum;
    const lewd = isLewdContent(`${post.title || ''} ${post.content || ''} ${post.photoNote || ''} ${userComment} ${imageNote}`);
    const who = [];
    if (!author.isUser && author.name) {
        who.push(`- ${author.name} 是发这条${P.post}的人，看到了一定会回 ${userName}，第一条由 ${author.name} 来回。`);
        if (author.known) {
            who.push(`- ${author.name} 认识 ${userName}：评论的就是他本人，她一看就知道是他。${author.net ? `他是她在网上加的好友，她对他一见钟情（见下面她的档案）。` : `他跟她是什么关系、她平时怎么叫他，照下面她的档案。`}她接着他们俩之间的事说，他刚跟她聊过的（见"她知道的事"）她都记得，不当他是陌生人。`);
            if (commanded) who.push(`- 这一${P.post}是 ${userName} 叫她发的（他当时说：${clean(commanded, 120)}）。她知道他是来看这一帖的；当着别人的面，这件事她不说破。`);
            who.push(`- 他在评论里拿下流话骂她、叫她说下流话：她娇嗔一两句就顺着他，应下来，他叫她说的那句原原本本说出口，不顶回去、不讲道理、不冷脸。`);
        }
    } else who.push(`- 这条${P.post}是 ${userName} 自己发的。`);
    const pool = (others || []).filter(o => o.name && o.name !== author.name);
    if (others) {
        if (pool.length) who.push(`- 其余的从这几个人里挑（都是 ${userName} 朋友圈里的熟人，互相看得见对方的评论）：${pool.map(o => o.name).join('、')}。`);
    } else {
        who.push(`- 其余的是别的网友：各起一个像真人会用的网名，互相不认识，也不认识 ${userName}。`);
    }
    const people = [author.isUser ? null : author, ...pool].filter(o => o && o.profile)
        .map(o => `【${o.name}】${clean(o.profile, o === author && author.known ? 1100 : 420)}`);

    const sysMsg = `你在写${P.name}上一条${P.post}的评论区。${userName} 刚在下面评论了一句，接下来出现 ${P.n} 条回复，都是看到他这句话以后说的。

谁来回：
${who.join('\n')}
${people.length ? `\n人物（照各人的身份、脾气、平时对 ${userName} 的称呼说话）：\n${people.join('\n')}\n` : ''}${memory ? `\n${author.name}知道的事：\n${memory}\n` : ''}
怎么写：
- 每一条都接着 ${userName} 那句话说，看得出是在回他；后面的也可以接前一条回复。评论区里已经有的话不再说一遍。
- 像真人在评论区打字：口语，短，一般 8 到 30 个字；只写说出来的话，不写动作、神态和旁白，不加引号。
${imageNote ? `- ${userName} 这条评论还贴了图，评论区的人都看得见：回的话要对着图里的东西说（图里是什么见下面"他贴的图"），至少两条提到图里具体的一处。\n` : ''}- 各人说的不是一个意思，口气也不一样。${platform === 'moments' ? '朋友圈里长辈、同事都看得见，熟人之间说话带着各自的关系。' : ''}${lewd ? `\n- 这是一条露骨的${P.post}，评论区的人照露骨的路子说，不劝、不举报、不讲道理。` : ''}

只返回 JSON 数组，不要别的字：[{"author":"名字或网名","content":"回复的话","reply_to":"回的是谁"}]`;

    const lines = thread.slice(-10).map(c => `${clean(c.name, 20)}：${clean(c.content, 120)}`);
    const prompt = `${P.post}（${author.isUser ? userName : author.name} 发的）：${post.title ? clean(post.title, 60) + '\n' : ''}${clean(post.content, 500)}${post.photoNote ? `\n${P.post}配的图：${clean(post.photoNote, 400)}` : ''}
${lines.length ? `\n评论区现有的：\n${lines.join('\n')}\n` : ''}
${userName} 刚评论：${clean(userComment, 200) || '（没写字，只贴了图）'}${imageNote ? `\n他贴的图：${clean(imageNote, 500)}` : ''}`;
    return { sysMsg, prompt };
}

/**
 * 生成回复。返回 [{author, content, replyTo, time}]，没生成出来返回 []。
 * 朋友圈的回复只收 author 是发帖人或者 others 里的人的。
 */
export async function generateFeedReplies(args) {
    const { platform, userName, author, others } = args;
    const { sysMsg, prompt } = buildFeedReplyPrompt(args);
    const resp = await callPhoneApi(prompt, sysMsg, { temperature: 0.9, maxTokens: 32000, style: args?.platform || '' });
    if (!resp) return [];
    let items = [];
    try {
        const m = resp.match(/\[[\s\S]*\]/);
        if (m) items = JSON.parse(m[0]);
    } catch (e) {
        console.warn('[smart-phone] 评论回复没解析出来：', e);
        return [];
    }
    if (!Array.isArray(items)) return [];
    const allowed = others ? new Set([author.isUser ? '' : author.name, ...others.map(o => o.name)].filter(Boolean)) : null;
    const time = nowHHMM();
    return items
        .filter(r => r && r.author && r.content && String(r.author) !== userName && (!allowed || allowed.has(String(r.author))))
        .slice(0, (PLATFORM[platform]?.n || 3) + 1)
        .map(r => ({
            author: clean(r.author, 30),
            content: clean(r.content, 200),
            replyTo: clean(r.reply_to || userName, 30),
            time,
        }));
}
