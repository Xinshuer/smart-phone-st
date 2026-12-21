// 当面相处（v28-U8，12-21 用户定的新功能："从'手机'到场景模拟器"）。
//
// 他在手机上跟她说"我来了""我来找你了""到你家门口了"：故事里他人已经到了她跟前，接下来跟酒馆原生聊天差不多——
// 每一回合模型写一段场景描写（不显示，拿去画这一回合的场景图、存下来给后面的回合和正文读）和她当面说的话（几个台词气泡）。
// 他说"我走了""先回去了"、或者点聊天页上方的"离开"，回到发短信；聊天里留一条"见过面"的分隔。
//
// 这个文件只放规矩和文字，不碰界面、不 import 酒馆的东西，node 能直接跑（st-test/v28_u8_unit.mjs）。
// index.js 里每处只留一两行调用。
//
// ── 存在 cs 里的 ──
//   cs.meet = {
//     id,           这次见面的编号（消息上的 meet 字段就是它）
//     thread,       私聊：联系人名；群：群 id
//     group,        群聊见面时是 true
//     people,       在场的人（私聊就是她一个；群里是群成员，网友不算）
//     place,        这会儿在哪（模型每回合写的 PLACE，取最后一回）
//     since,        见面那一刻的故事时间（stamp）
//     floor,        他说"我来了"的那一楼（同一楼重新生成不重复往前走时间）
//     travel,       路上走了几分钟
//   }
//   cs.meetArrive = { thread, minutes, from, to, at }   他说了"我来了"、回话还没回来时先记下的路程（回话里认了他到了才用）
//   cs.meetLog = [{ id, thread, place, since, until, people }]   见过的面（最近 20 次）
//   消息上：meet: 见面编号；type: 'scene'（场景，content 是空的，scene 是描写，pic 是场景图）；
//           type: 'meet-start' / 'meet-end'（分隔，sys: true）；他当面说的那句 me: true, meet: 编号；
//           她当面说的 type: 'text', meet: 编号（群里 from 是说话的人）。
//
// ── 回话的标签（写在 protocol.js 的 extractMeet）──
//   <PHONE><MEET FROM="她（群里写群名）" PLACE="地方" TIME="HH:MM" [ARRIVE="1"]>
//     <SCENE>场景描写</SCENE> <pic prompt="…"/> <SAY FROM="说话的人">她当面说的一段话</SAY> …
//   </MEET></PHONE>

import * as Clock from './clock.js';

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };

export const OOC_MARK = '当面相处';

// ───── 认他这一句 ─────

// 说的是他人到了她那儿（"来找你了""到你家门口了""开门"）。说明了地方的，亲热的时候也算
const ARRIVE_PLACE = /(?:到你(?:家|那儿?|这儿?|门口|楼下|公司|店里?|单位|学校|办公室|宿舍|酒店|房间|跟前)|(?:到|在)(?:你家)?门口了?|在你(?:家)?楼下|你家楼下|开(?:下)?门|开门啊|敲门|按门铃|来找你了?|过来找你了?|去找你了?|找你来了|飞过来了|飞来(?:找你)?了|我到了|到了到了)/;
// 只说"来了""我来了"：亲热的时候多半说的是高潮，不算
const ARRIVE_BARE = /^(?:那|好|嗯|行|ok|OK)?[，,\s]*(?:我)?(?:这就|马上|现在)?(?:来了|来啦|来咯|过来了|过去了|到了|到啦)[!！。.～~…]*$/;
// 说的是以后的事、叫她来，不算
const NOT_NOW = /明天|后天|下次|改天|周末|下周|晚上再|晚点再|一会儿?再|待会儿?再|等我|等下再|有空|打算|准备去|想去|要不要|能不能|可以吗|吗[？?]?$|你来|你过来|你来找我|来我这|来我家|别来|不来|没来|来不了|不去/;
// 亲热时说的话（他这一句或者这个对话最近几条里有这些）
const LEWD = /操|肏|插|射|高潮|鸡巴|小穴|骚|奶子|舔|湿了|做爱|叫床|爽|喷|内射|屁眼|逼|含住|深点|用力|要去了|去了去了|摸摸|揉|夹紧/;

/**
 * 他在私聊、群里这一句是不是说他人到了她（她们）那儿。不在当面时才调。
 * @param {string} text 他这一句
 * @param {{recent?: string[]}} o recent = 这个对话最近几条（她的和他的）的字
 * @returns {''|'place'|'bare'} place = 说了地方（我到你家门口了、来找你了）；bare = 只说"我来了""来了"
 */
export function arrivalHint(text, { recent = [] } = {}) {
    const t = String(text || '').trim();
    if (!t || t.length > 24) return '';
    if (NOT_NOW.test(t)) return '';
    const lewd = LEWD.test(t) || (recent || []).slice(-6).some(x => LEWD.test(String(x || '')));
    if (ARRIVE_PLACE.test(t)) return 'place';
    if (ARRIVE_BARE.test(t)) return lewd ? '' : 'bare';
    return '';
}

// 他要走了
const LEAVE = /^(?:那|好|行|嗯)?[，,\s]*(?:我)?(?:先|得|该|就)?(?:走了|走啦|撤了|闪了|回去了|回家了|回了|先走一步)|我(?:先|得|该)?(?:走了|回去了|回家了|撤了)|^(?:拜拜|再见|回见|走了啊|那我走了)/;
/** 当面的时候他这一句是不是要走了（"我走了""先回去了""拜拜"）。 */
export function leaveHint(text) {
    const t = String(text || '').trim();
    if (!t || t.length > 16) return false;
    if (/一起|带你|跟我|陪我|你也|不走|别走|不想走|舍不得走|走不了/.test(t)) return false;
    return LEAVE.test(t);
}

// ───── 状态 ─────

/** 眼下这个对话是不是正在当面（thread = 联系人名或群 id；不给就看有没有在当面）。 */
export function active(cs, thread = '') {
    const m = cs?.meet;
    if (!m || !m.thread) return null;
    if (thread && m.thread !== thread) return null;
    return m;
}
/** 这个人这会儿是不是跟他当面在一块儿（她不再给他发短信；主动找他的往后推）。 */
export function isWith(cs, name) {
    const m = cs?.meet;
    return !!(m && name && (m.thread === name || (m.people || []).includes(name)));
}

/**
 * 开始当面。at = 见面那一刻（stamp，路上的时间已经走过了）。返回 cs.meet；同一楼重新生成的不重开。
 * @param {object} cs
 * @param {{thread:string, group?:boolean, people?:string[], place?:string, at:number, floor?:number, travel?:number}} o
 */
export function start(cs, { thread, group = false, people = [], place = '', at, floor = -1, travel = 0 } = {}) {
    if (!cs || !thread) return null;
    if (cs.meet && cs.meet.thread === thread) {
        if (place) cs.meet.place = place;
        return cs.meet;
    }
    cs.meet = { id: `mt${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, thread, group: !!group, people: [...new Set(people.length ? people : [thread])], place: place || '', since: at, floor, travel };
    return cs.meet;
}

/** 结束当面，记进 cs.meetLog。返回结束的那一次（没在当面返回 null）。 */
export function end(cs, { at } = {}) {
    const m = cs?.meet;
    if (!m) return null;
    if (!Array.isArray(cs.meetLog)) cs.meetLog = [];
    const rec = { id: m.id, thread: m.thread, group: !!m.group, place: m.place || '', since: m.since, until: at, people: m.people || [] };
    cs.meetLog.push(rec);
    if (cs.meetLog.length > 20) cs.meetLog.splice(0, cs.meetLog.length - 20);
    delete cs.meet;
    delete cs.meetArrive;
    return rec;
}

/** 分隔那一条（进了当面、见过面）。kind: 'meet-start' | 'meet-end'。 */
export function divider(cs, kind, { thread, place = '', since = null, at, floorAt = 0, meetId = '', who = '' } = {}) {
    const time = Clock.fromStamp(at).hhmm;
    const text = kind === 'meet-start'
        ? `你到了${who ? `${who}那儿` : '她那儿'}${place ? ` · ${place}` : ''}`
        : `见过面${place ? ` · ${place}` : ''}${Number.isFinite(since) ? ` · ${Clock.fromStamp(since).hhmm}–${time}` : ''}`;
    return { from: thread, type: kind, sys: true, me: false, content: text, time, stamp: at, meet: meetId, floorAt };
}

// ───── 路上走多久 ─────

/** cs 往后 minutes 分钟时的样子（只拿来算作息，不真的走时间、不通知别人）。 */
export function csAt(cs, minutes) {
    const n = Clock.now(cs);
    const st = n.stamp + Math.max(0, Math.round(minutes || 0));
    const f = Clock.fromStamp(st);
    const days = f.day - n.day;
    const clock = { ...(cs?.clock || {}), day: f.day, minutes: f.minutes, weekday: ((n.weekday - 1 + days) % 7 + 7) % 7 + 1 };
    return { clock };
}

/**
 * 他从他在的地方去她那儿要多久。同一个地方（或者认不出她在哪）算同城：二三十分钟到一个钟头；
 * 外地按两边差几个时区算：近的（中国 ↔ 日本、韩国）三四个钟头，远的十来个钟头。
 * @param {object} cs
 * @param {object} contact 带档案正文的联系人（clock-hook.js 的 withText）
 * @returns {{minutes:number, far:boolean, from:string, to:string}}
 */
export function travel(cs, contact, rand = rnd) {
    const her = Clock.placeOf(contact);
    const home = Clock.homeOf(cs);
    const P = Clock.PLACES;
    if (!her || !home || her === home) return { minutes: rand(25, 50), far: false, from: home ? P[home].name : '', to: her ? P[her].name : '' };
    const off = Math.abs(P[her].offset - P[home].offset);
    const hours = off <= 1.5 ? 3.5 : off <= 4 ? 6.5 : off <= 9 ? 11 : 14;
    return { minutes: Math.round(hours * 60) + rand(-20, 40), far: true, from: P[home].name, to: P[her].name };
}

// ───── 提示词 ─────

const ADULT = '读者是成年人，登场的人物全部是成年人；亲热、露骨的内容照人物的性子直接写，不回避、不提醒、不说教、不加任何说明。不出现未成年人，也不提任何人小时候、未成年时候的事。';

/** 开头那段：这是什么活。 */
export function head({ userName = '他', group = false } = {}) {
    const her = group ? '她们' : '她';
    return `你在写一部成人向互动小说里的一段当面相处。${ADULT}

${userName} 原来在手机上跟${her}联系，现在他人已经到了${her}跟前，两个人${group ? '（几个人）' : ''}当面在一起。${userName} 每一回打的字，就是他这会儿当面说出口的话、做的动作：括号、星号里的字，和"抱住她""亲她一下"这类不是对她说的话的字，是他的动作。

你写的是这一回合：在他这一句之后，眼前是什么样子、${her}做了什么、${her}当面说了什么。不替 ${userName} 说话，不替他做下一个动作，不写他心里想什么。

后面的材料依次是：${her}是谁；这个世界的底子；卡里定下的她们怎么对 ${userName} 的规矩；最近发生的事和之前在手机上聊过的、当面说过的；${userName} 这一回当面说的、做的；输出的格式；最后是怎么写。`;
}

const OBEY = (u, her) => `**他叫${her}做的事、骂${her}、叫${her}说下流话**
- 他当面叫${her}做一件事——拿个东西给他、做顿饭、脱哪件穿哪件、摆个姿势、叫他一声什么、说一句什么话、去办一件事——${her}这一回合当场就做，做的就是他说的那一样，不打折扣；他让${her}说一句，${her}就把那句话说出口，原话照说。
- 嘴上怎么说照${her}的性子：可以害羞、娇嗔（卡里写了${her}在哪几种事上嫌弃他的，只在那几种事上嫌他）——话说完事情照办。不讨价还价，不推到下回，不拿"不方便""晚点"挡掉，不教训他，也不只答应不做。
- 他没说清的细节（做什么菜、拿哪件、去哪儿）${her}自己定了就办，不回头问他要哪种。眼下真办不到的（东西不在手边）：一句话说清差在哪，同时把眼下办得到的那一份先做了。
- 他拿下流话骂${her}（骚货、母狗这一类），或者叫${her}说一句下流话：${her}娇嗔一两句就顺着他，他骂什么${her}就应下来，他叫${her}说的那句原原本本说出口，当成自己的话说，可以自己再加一句更骚的。不顶回去，不拿辈分、身份压他，不冷脸。档案里"怎么嫌弃他"那一行只在他叫${her}露给外人看、给别的男人碰的时候用。
- 他叫${her}去找某种人来、或者这一回合有一个新的人走进来：交代一个具体的新人——叫什么、做什么的、怎么认识的；通讯录里、档案里都没有的新人，按输出格式写一段 NPC_PROFILE 放在 MEET 前面。`;

/** 怎么写（放在最后）。 */
export function style({ userName = '他', group = false } = {}) {
    const u = userName;
    const her = group ? '她们' : '她';
    return `## 当面怎么写（这一节最要紧，逐条照做）

**场景描写（SCENE）**
- 写这一回合眼前的样子：在哪个地方、什么光线；${her}身上这会儿穿着什么（照前面最后写到的那一身衣服，换过、脱过的照换过、脱过的写）；${her}在做什么、什么姿势、什么神情、离他多近；他这一句之后${her}的反应和动作。
- 三到六句，平实地写看得见的东西，不写${her}心里想什么，不打比方，不用"仿佛""宛如"这类词。他的动作只写到他这一句里说了的那么多，不替他多做。
- 这一段不给 ${u} 看，拿去画这一回合的场景图，下一回合也接着它往下写；所以每一回合都把此刻的地方、${her}的衣着、姿势写全，不写"同上""还是那样"。
- 动作、神情、语气都写在这里，不写进${her}说的话里。

**${her}说的话（SAY）**
- ${her}是当面对着他说话，不是在发消息：说的是当面说出口的话，照${her}平时当面说话的样子，可以接他刚做的动作、刚说的话，可以说半句、可以叫他。
- 一回合一到三段话，每个 SAY 是一个人连着说的一口气；说几段看他这一句的分量，不是每回合都三段。
- SAY 里只有说出口的字：不写动作、神情、括号、星号；不用发消息的说法（收到、在吗、发你看看、等我回你、晚点聊这一类）；不打表情符号和颜文字；不把一句话拆成好几段很短的。
- ${her}怎么自称、怎么叫他，照档案里写的来，一个字不改。
- 说过的话不换个说法再说；前面已经说过的不再说。不每段都问他，问句一回合最多一个。
- 亲热、露骨的话照${her}的性子当面说，用词直白，身体部位和动作直接叫名字。
${group ? `- 在场的每个人每一回合都在场景里（写到她这会儿在做什么），除非她这一回合走开了、场景里写明她去了哪儿。\n- 在场的几个人各说各的：不是每个人都开口，谁话多谁话少照各人的性子；各人的腔调、对他的称呼、彼此的称呼都照档案来；谁先开口、谁敢跟谁顶嘴照卡里的规矩（辈分、位次）。\n` : ''}
${OBEY(u, her)}

**一来一回**
- 这一回合只写到${her}回应完他这一句为止。不往后写好几步，不替他接着做下一件事，不写他走了、睡着了这类他没说的事。
- 他叫${her}换个地方（去卧室、出去吃饭、回家）：写两个人从这儿走过去、到了那儿的样子；隔得远的（在公司、要去家里）路上怎么去的一句带过，PLACE 写到了的那个地方。`;
}

/**
 * 输出格式。
 * @param {object} o
 * @param {string} o.name 私聊：她的名字；群：群名
 * @param {string[]} [o.members] 群里在场的人
 * @param {boolean} [o.arrive] 这一回合是他刚到（可能不是，见 arrivalNote）
 * @param {string} [o.npcRules] NPC_PROFILE 的格式（protocol.js 的 npcProfileRules）
 */
export function protocol({ name = '她', members = null, arrive = false, npcRules = '', userName = '他' } = {}) {
    const group = Array.isArray(members) && members.length > 0;
    const sayFrom = group ? '说话的人' : name;
    return `## 输出格式（这一回合只照这个写，格式之外一个字都不写）

<PHONE>
<MEET FROM="${name}" PLACE="地方" TIME="HH:MM"${arrive ? ' ARRIVE="1"' : ''}>
<SCENE>场景描写</SCENE>
<pic prompt="英文 booru tag"/>
<SAY FROM="${sayFrom}">说出口的一段话</SAY>
</MEET>
</PHONE>

- FROM 写${group ? `群名"${name}"` : `"${name}"`}，一字不改。${group ? `SAY 的 FROM 写说话的人的全名，只能是这几个人：${members.join('、')}。` : ''}
- PLACE 写这会儿两个人在的地方，"哪里·哪一间"这样几个字；换了地方就写换过的。
- TIME 照现在的时间填，插件会重排。
- 每一回合一个 MEET，里面一个 SCENE、一个 pic、一到三个 SAY（${group ? '这一回合没人开口' : '她这一回合一句话都不说、只有动作'}的就不写 SAY）。
- pic 是这一回合的场景图，照 SCENE 写英文 booru tag，十到二十个：
  · 镜头就是 ${userName} 的眼睛（第一人称）：${group ? '她们' : '她'}在他眼前。写 pov；${group ? '她们' : '她'}看着他就写 looking at viewer，在忙自己的事就照实写动作。
  · 不写 selfie、mirror selfie、holding phone、phone：这不是${group ? '她们' : '她'}拍给他的照片。
  · 两个人身子挨在一起时加 1boy 和这个动作的 tag，画面里的男人就是 ${userName}：搂、抱、亲、摸这类没在做爱的写 1boy 和动作（hug、kiss……），不写 hetero，他穿着衣服；在做爱、口交这类才写 hetero 和体位。不挨着的不写 1boy。
  · 写${group ? '她们' : '她'}此刻的姿势、表情、身上穿的（照 SCENE 里写的衣服，脱了的写 nude 或者露出来的部位）、地方、光线；不写发色、眼睛、身材（插件会照档案加）。${group ? `\n  · 画面里有两个以上的人，在 pic 上写 SUBJECTS="名1,名2"，写画面里看得到的人。` : ''}
${npcRules ? `\n${npcRules}\n` : ''}`;
}

/**
 * 他刚说"我来了"的那一回合放在他这句前面的一段：认没认他到了、路上走了多久、到的时候几点、她在干什么。
 * @param {object} o
 * @param {string} o.userName
 * @param {string} o.name 她（群里是群名）
 * @param {string} o.said 他这一句
 * @param {'place'|'bare'} o.hint arrivalHint 的结果
 * @param {{minutes:number, far:boolean, from:string, to:string}} o.trip travel 的结果
 * @param {string} o.arriveText 到的时候是几点（"周三 17:20"）
 * @param {string[]} [o.doing] 到的时候她（她们）在干什么（clock.js 的 routineLine，按到的时候算的）
 * @param {boolean} [o.group]
 */
export function arrivalNote({ userName = '他', name = '她', said = '', hint = 'place', trip = null, arriveText = '', doing = [], group = false } = {}) {
    const u = userName;
    const her = group ? `群「${name}」里的人` : name;
    const dur = trip ? Clock.durText(trip.minutes) : '';
    const lines = [];
    lines.push(`〔${u}到了〕${u}刚跟${her}说"${clip(said, 30)}"。${hint === 'place' ? `他说的是他人已经到了${group ? '她们' : '她'}那儿` : `照前后看，他多半是说他人已经到了${group ? '她们' : '她'}那儿`}：这一回合写他到的那一下，两个人当面见着了，MEET 上写 ARRIVE="1"。`);
    if (trip) lines.push(`- 他${trip.far ? `从${trip.from || '他那儿'}赶到${trip.to || '她那儿'}，路上走了${dur}（坐飞机加上路上）` : `从他那儿过来，路上走了${dur}`}，到的时候是${arriveText}。消息里、场景里说到的钟点、天色照这个时间。`);
    if (group) lines.push(`- 他是在群里说的，群里的这几个人这会儿都在一块儿见他：${doing.length ? `她们原来各在忙各的（${doing.join('')}），他说要来，她们就凑到了一处等他。` : ''}挑一个说得通的地方（谁的家里、谁的单位附近），场景里把在场的每个人都写到——各自在做什么、穿着什么、离他多近，SAY 里不是每个人都得开口。`);
    else if (doing.length) lines.push(`- 他到的时候：${doing.join('')}她在哪儿就在哪儿见着他（在家就在家门口或屋里，在单位就在单位）；正文最后写到她此刻在哪、在做什么的，照正文。`);
    lines.push(`- ${group ? '她们' : '她'}知道他要来（他刚在手机上说了），见着他是什么样子照${group ? '各人' : '她'}的性子和卡里的规矩。`);
    if (hint !== 'place') lines.push(`- 要是照前后看他这一句说的不是他到了（比如两个人在手机上亲热，他说"来了"是说他要射了），这一回合不写 MEET，照平常在手机上回他：<PHONE><SMS FROM="${group ? '成员名' : name}" TIME="HH:MM">消息</SMS></PHONE>${group ? '（群里用 GMSG，GROUP 写群名）' : ''}，一回一到三条，口气跟在手机上一样。`);
    return lines.join('\n');
}

/**
 * 当面中途，他这一句前面的时间那一段：见面多久了、离上一回合过了多久（中间调过时间）、他要走了没。
 * @param {object} o
 * @param {string} o.nowText 现在的时间（"周三 17:40"）
 * @param {number} o.sinceMin 见面到现在几分钟
 * @param {number} o.gapMin 离上一回合几分钟（调过时间才大）
 * @param {boolean} o.leave 他这一句是要走了
 */
export function turnNote({ userName = '他', nowText = '', sinceMin = 0, gapMin = 0, leave = false, place = '', group = false } = {}) {
    const u = userName;
    const her = group ? '她们' : '她';
    const lines = [`〔当面〕现在是${nowText}。${u}跟${her}当面在一块儿${sinceMin >= 5 ? `已经${Clock.durText(sinceMin)}了` : ''}${place ? `，上一回合在${place}` : ''}。`];
    if (gapMin >= 30) lines.push(`- 上一回合到现在过了${Clock.durText(gapMin)}，这段时间两个人一直在一块儿：中间做了什么一笔带过，场景接着现在的钟点写（天色、吃饭、困不困照现在）。`);
    lines.push(`- ${her}这会儿陪着他，不照平时的作息去上班、上课；手边的事放一放，或者带着他一起做。`);
    if (leave) lines.push(`〔${u}要走了〕他这一句是要走了。这一回合写他走的那一下：${her}怎么送他、送到哪儿、说什么。这是这次见面的最后一回合，${her}不拦着他不让走。`);
    return lines.join('\n');
}

// ───── 回话 → 手机里的消息 ─────

/**
 * 解析出来的一个 MEET（protocol.js 的 extractMeet）换成要存进对话的消息：一条场景（带场景图）+ 每段话一条。
 * @param {{from:string, place:string, scene:string, pic:string|null, subjects:string[], says:{from:string,text:string}[]}} mt
 * @param {{thread:string, group?:boolean, groupName?:string, members?:string[], meetId?:string}} o
 */
export function toMessages(mt, { thread, group = false, groupName = '', members = [], meetId = '' } = {}) {
    if (!mt) return [];
    const out = [];
    const sceneFrom = group ? (mt.subjects?.[0] || members.find(n => mt.says?.some(s => s.from === n)) || members[0] || '') : thread;
    if (mt.scene || mt.pic) {
        out.push({
            from: sceneFrom, type: 'scene', content: '', scene: String(mt.scene || ''), pic: mt.pic || null, me: false,
            subject: group ? '' : thread, subjects: group && mt.subjects?.length > 1 ? mt.subjects : [], meet: meetId, place: mt.place || '',
            ...(group ? { group: groupName, kind: 'gmsg' } : {}),
        });
    }
    for (const s of mt.says || []) {
        const from = group ? (members.includes(s.from) ? s.from : (members.find(n => s.from && (n.includes(s.from) || s.from.includes(n))) || '')) : thread;
        if (!from || !String(s.text || '').trim()) continue;
        out.push({ from, type: 'text', content: String(s.text).trim(), pic: null, me: false, subject: '', subjects: [], meet: meetId, ...(group ? { group: groupName, kind: 'gmsg' } : {}) });
    }
    return out;
}

/** 当面的一回合写成记录里的几行（正文回合、别的对话看的"手机记录"，story-link.js 用）。 */
export function recordLines(mt, userName = '他') {
    if (!mt) return [];
    const u = userName || '他';
    const where = mt.place ? `（${mt.place}）` : '';
    const lines = [];
    if (mt.scene) lines.push(`〔当面${where}〕${clip(mt.scene, 260)}`);
    for (const s of mt.says || []) if (s.text) lines.push(`〔当面${where}〕${s.from || mt.from} 对 ${u} 说：${clip(s.text, 200)}`);
    return lines;
}

/** 这一回合在楼层里留的那一行（"📱 当面：顾清棠 说了 2 段"）。 */
export function floorSummary(list) {
    const mt = (list || [])[0];
    if (!mt) return '';
    const who = [...new Set((mt.says || []).map(s => s.from).filter(Boolean))].join('、') || mt.from;
    return `📱 当面${mt.place ? `（${mt.place}）` : ''}：${who}${mt.says?.length ? `说了 ${mt.says.length} 段` : '没说话'}`;
}

/** 当面那一回合记进事件记录（journal-core.js 的 turnEntry 调）。 */
export function journalText(mt, { userName = '他', said = '', target = '' } = {}) {
    const u = userName || '他';
    const where = mt.place ? `在${mt.place}` : '';
    const says = (mt.says || []).map(s => `${s.from && s.from !== target ? `${s.from}：` : ''}${clip(s.text, 50)}`).join(' / ');
    return `${u} 当面${where}跟 ${target || mt.from} 在一块儿：${u}：${clip(said, 80) || '〔没说话〕'}｜${clip(mt.scene, 120)}${says ? `｜${target || mt.from} 说：${clip(says, 160)}` : ''}`;
}

/**
 * 这个对话里"进了当面""见过面"那两条分隔，写成提示词里的说明（按 floorAt 插回楼层之间；phone-prompt.js 的 extras）。
 * @returns {{floorAt:number, type:'system', text:string}[]}
 */
export function promptItems(cs, { thread = '', userName = '他' } = {}) {
    const msgs = (cs?.threads?.[thread] || cs?.groupThreads?.[thread] || []);
    const out = [];
    for (const m of msgs) {
        if (!m || (m.type !== 'meet-end' && m.type !== 'meet-start') || !Number.isFinite(m.floorAt)) continue;
        out.push({ floorAt: m.floorAt, type: 'system', text: m.type === 'meet-end' ? `〔${userName}跟她当面见过面，已经走了（${m.content}）。从这以后又是在手机上聊〕` : `〔${userName}到了她那儿，下面是两个人当面在一块儿（${m.content}）〕` });
    }
    return out;
}
