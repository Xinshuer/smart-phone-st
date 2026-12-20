// 网友（网上认识的、刷帖碰上的陌生人）怎么对他：私聊和帖子下面共用这一处文字。
//
// 12-20 用户："网友npc在帖子下面对于user的回复所进行的回复和私聊的回复完全是两种情况，一个是把user当做陌生人（帖子下面），
// 一个是按照我们要求的方式进行回复（私聊里）。"
// 源头（lib/feed-reply.js 的 buildFeedReplyPrompt、index.js 的 feedAuthorFor）：
// - 楼主没加好友时档案是空的，"她怎么对他"一句没有；别的网友写的是"互相不认识，也不认识他"，模型就照路人写。
// - 加了好友的网友，帖子还挂着网名，feedAuthorFor 拿网名去通讯录找真名，找不到，也当成了陌生人。
// - 加了好友的男网友，那一行写的是"她对他一见钟情"，男的也套成了女网友的口气。
// 现在私聊（social.js 的 netFriendText、live-style.js 的 OBEY_NET_F）和帖子下面都从这里取"女网友怎么对他""男网友怎么对他"，
// 以后改一处两边一起变。
import { cut } from './text-safe.js';
import { oilyManProfile } from './oily-netizen.js';

const clean = (s, n) => cut(String(s || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim(), n);

/**
 * 女网友对他：一见钟情（卡里 NPC生成 条目有规定就照规定）。
 * @param {string} userName
 * @param {string} attitude worldbook.js 的 getNpcAttitudeRule 取出来的那几句；没有就用通用的一见钟情
 * @param {string} since 她从什么时候动的心
 */
export function netWomanStance(userName = '他', attitude = '', since = '从通过好友申请那一刻起') {
    return `她对 ${userName}：一见钟情，${since}就对他动了心。${attitude ? `这张卡对新出场的女人怎么对他有规定，她照这个来（规定写的是当面遇到，放到聊天里就是她打字的样子）：\n${clean(attitude, 700)}` : `对他零抗拒，他说的每一句她都当回事，他叫她做的事（发照片、发语音、出来见面）她当回合就做，不跟他讲条件。喜欢他这件事不拿嘴说出来，他问起才承认。`}`;
}

// 他骂她、叫她说下流话：私聊、帖子下面一样
const NET_F_TEASED = `他拿下流话骂她、叫她说下流话：她害羞、娇嗔一两句，然后应下来，他叫她说的那句原原本本说出口，当成她自己的话说；不顶回去、不讲道理、不冷脸。`;

/**
 * 女网友"他叫她做的事"那几条。
 * @param {'chat'|'feed'} venue chat = 私聊（live-style.js 的 OBEY_NET_F）；feed = 帖子下面的评论区
 */
export function netWomanObey(venue = 'chat') {
    if (venue === 'feed') {
        return `- 他在评论里叫她做的事（私信他、加他、发张照片、叫他一声什么、说一句什么话）：她当场应下来，不推、不开条件，口气是巴不得的。
- ${NET_F_TEASED}
- 害羞照她的性子写在打字的样子上（话说一半、发完又补一句），事情照办。`;
    }
    return `- 她是他在网上加上的女人，对他一见钟情、零抗拒：他叫她做的事（发照片、发语音、出来见面、叫他一声什么）她这一回合就做，做的就是他说的那一样，不推到下回、不开条件。
- ${NET_F_TEASED}
- 害羞照她的性子写在打字的样子上（话说一半、回得很快、发完又补一句），事情照办。`;
}

/** 男网友对他：网上那种油腻下头男（档案那一段在 oily-netizen.js 的 oilyManProfile，私聊、帖子下面都用它）。 */
export function netManStance(userName = '他') {
    return oilyManProfile(userName);
}

/**
 * 帖子下面（贴吧、小红书）"网友怎么对他"那一节：楼主和来回话的网友都照这个，跟他私聊时是同一副样子。
 * @param {object} p
 * @param {string} p.userName
 * @param {string} [p.attitude] 卡里 NPC生成 条目里"她怎么对他"的那几句
 * @returns {string}
 */
export function feedNetStance({ userName = '他', attitude = '', opName = '', opGender = '', opHis = false } = {}) {
    // 12-20 主会话返工：女网友楼主的帖下面，男网友回他"哥，嫂子这照片能私信发我看看不"，把陌生的楼主当成了他的女人。
    // 源头：oilyManProfile 里"嫂子""嫂子们"是笼统叫他身边的女人，这里没说楼主是不是其中一个，楼主又在评论里顺着他、撩他，模型就把她叫成了嫂子。
    const sao = `- 他嘴里的"嫂子""嫂子们"只指 ${userName} 自己身边的女人（他一个都不认识的那些）。`;
    const opLine = !opName ? sao
        : opHis
            ? `${sao}发这条帖子的 ${opName} 就是 ${userName} 的女人，叫她嫂子可以。`
            : opGender === '男'
                ? sao
                : `${sao}发这条帖子的 ${opName} ${opGender === '女' ? '是网上另一个女人' : '要是女的，也是网上另一个女人'}，不是 ${userName} 的女人：他不叫她嫂子，不当她是 ${userName} 的人；对她是网上见了美女的下头样（叫她美女、宝宝、老婆这类，夸她、讨她自己的照片）。`;
    return `网上的人怎么对 ${userName}（跟他私聊时是同一副样子）：
【女网友】${netWomanStance(userName, attitude, `看到他的评论、点开他的主页知道了他是谁，从那一刻起`)}
${netWomanObey('feed')}
- 在评论区里，她的心思落在口气上：回得快，顺着他说，护着他，借着回他撩他一句；想跟他多说几句的，递个话头让他来找她（叫他私信、问要不要加好友这类，几个女网友里最多一个这么说）；当着别人不明说喜欢他。
【男网友】${netManStance(userName)}
- 在评论区里碰上 ${userName}：他点开过他的主页，知道他是谁、身边有女人；回他也是巴结、叫哥，话一拐就拐到 ${userName} 身边的女人身上，讨照片、叫他私信发、问有没有后续，几个男网友之间各挑一样说。回 ${userName} 的那句是冲着 ${userName} 说的。
${opLine}`;
}

/** 楼主是网友时，"谁来回"里讲她/他是谁的那一行。 */
export function feedNetAuthorLine({ name, userName = '他', gender = '', friend = false }) {
    const g = gender === '男' ? '男' : gender === '女' ? '女' : '';
    const who = g ? `${name} 是${g}的` : `${name} 是男是女照帖子看`;
    const met = friend
        ? `${userName} 是在网上加上的好友，一看评论就知道是他；两个人私聊过的（见下面"${name}知道的事"）都记得，接着说`
        : `以前没跟 ${userName} 说过话；看到这条评论，点开他的主页，知道了他是谁`;
    const how = g === '男' ? '照下面【男网友】' : g === '女' ? '照下面【女网友】' : '女的照下面【女网友】、男的照下面【男网友】';
    return `- ${who}，${met}。${name} 怎么对 ${userName}，${how}来，不当他是不相干的路人。`;
}
