// 手机回合自己的一套提示词（0.21.0）。
//
// 原来手机回合发出去的是整套写正文的预设（几万字的小说写法、思维链、输出模板），再在末尾压一段手机协议。
// 预设管的是怎么写小说，带着它，她在手机上回的话也是小说腔。现在手机回合不带预设，这里从酒馆的楼层
// 直接组一份提示词：
//   1. 开头一段：这是什么活（live-style.js 的 phoneHead）
//   2. 人物和世界：这个对话里的人的档案、他自己是谁、这张卡的世界底子、通讯录里还有谁
//   3. 按先后顺序的经过：手机之外发生的事（正文楼层，裁短）、别的对话里的手机记录、
//      这个对话自己的一来一回（他的话是 user、她当时发的原文是 assistant）
//   4. 这一回合他在手机上发的那一条
//   5. 输出格式（protocol.js 现成的那份）
//   6. 怎么写才像真人（live-style.js 里对应的那一份，放最后）
// 不碰界面和状态，node 能单独跑（st-test/phoneprompt_test.mjs）。

import { parsePhoneFromMessage } from './protocol.js';
import { wellFormedMessages } from './text-safe.js';
import { conductHead } from './card-conduct.js';
import { isPhoneRequest, isPhoneStub, parsePhoneRequest, requestRecordLines, replyRecordLines, withoutThinking } from './story-link.js';
import { recordLines as meetLines } from './meet.js';   // v28-U8 当面相处

const RECORD_HEAD = (u) => `〔手机记录：${u || '他'}的手机上别的对话里收发的消息，只有收发的两方知道，这个对话里的人不知道〕`;
const STORY_HEAD = '〔手机之外发生的事（正文）。她知道自己在场时发生的那些；她此刻在哪、穿着什么、心情怎样，照这里最后的情形；这之后手机上的时间要是又往后走了好几个小时（后面会写明隔了多久），就照现在的钟点〕';

function clipText(s, n) {
    const t = String(s || '').trim();
    return t.length > n ? `${t.slice(0, n)}…` : t;
}
/** 正文楼层裁短：太长的留头留尾（尾巴里常有此刻的地点、衣着、在场的人）。 */
function clipStory(s, n) {
    const t = String(s || '').replace(/\n{3,}/g, '\n\n').trim();
    if (t.length <= n) return t;
    const head = Math.floor(n * 0.35), tail = n - head;
    return `${t.slice(0, head)}\n……（中间从略）……\n${t.slice(-tail)}`;
}
/** 她当时发的原文里，图片的 tag 不给看（露骨的 tag 会把后面的回复带偏），只留一个占位。 */
function stripPicPrompt(text) {
    // 模型偶尔把标签写成 "< pic …"（多一个空格），也认
    return String(text || '').replace(/<\s*pic\s+[^>]*?\/>/gi, (m) => {
        const subj = m.match(/SUBJECTS?\s*=\s*"[^"]*"/i);
        return subj ? `<pic ${subj[0]}/>` : '<pic/>';
    });
}

/**
 * 把酒馆的楼层分成按先后排的几种东西。
 * @returns {Array<{type:'story'|'rec'|'user'|'assistant', text:string}>}
 */
export function splitFloors(floors, { currentTid = '', currentGroupName = '', userName = '', uptoIdx = -1, extras = [], meetNow = false } = {}) {
    // meetNow（v28-U8）= 这一回合是当面相处：前面当面的回合原样（MEET 块）给它看；不是的时候写成几行说明
    const items = [];
    const end = uptoIdx >= 0 ? uptoIdx : (floors || []).length;
    // v27-C extras：这个对话里后台写进来的消息（她主动找他、群里自己聊的），不在楼层里；
    // 每条带 floorAt（写进来时有几层楼），插在那一层前面。[{ floorAt, type:'system'|'assistant', text }]，见 lib/reach-out.js 的 promptItems
    const ex = (Array.isArray(extras) ? extras : []).filter(x => x && x.text);
    let k = 0;
    for (let i = 0; i < end; i++) {
        while (k < ex.length && ex[k].floorAt <= i) { items.push({ type: ex[k].type, text: ex[k].text }); k++; }
        const f = floors[i];
        if (!f || f.is_system) continue;
        const mes = String(f.mes || '');
        // v28-U1 楼层上记的故事时间（clock-hook.js 的 markFloor），packHistory 拿它标"隔了多久"
        const st = Number.isFinite(f.extra?.smartPhoneStamp) ? f.extra.smartPhoneStamp : undefined;
        const push = (x) => items.push(st === undefined ? x : { ...x, stamp: st });
        if (f.is_user) {
            if (isPhoneRequest(mes)) {
                const req = parsePhoneRequest(mes);
                if (!req) continue;
                const mine = (req.kind === 'sms' && req.target && req.target === currentTid)
                    || ((req.kind === 'group' || req.kind === 'grouppic') && req.group && req.group === currentGroupName);
                // v28-U8 当面的时候他说的、做的，前面标一下（他刚说"我来了"那一句还是在手机上说的）
                if (mine) push({ type: 'user', text: `${req.kind === 'grouppic' ? '[在群里要照片] ' : ''}${req.meet && req.meetState !== 'arrive' ? '[当面] ' : ''}${clipText(req.text, 500) || '[手机指令]'}` });
                else for (const line of requestRecordLines(req, userName)) push({ type: 'rec', text: line });
            } else if (mes.trim()) {
                push({ type: 'story', text: `${userName || '他'}：${clipText(mes, 600)}`, who: 'user' });
            }
            continue;
        }
        const original = f.extra?.smartPhoneOriginal;
        if (original || isPhoneStub(mes)) {
            if (!original) continue;                              // 没存原文的（出错那几楼）不带
            const parsed = parsePhoneFromMessage(original);
            const feedOnly = parsed && !(parsed.sms?.length || parsed.voice?.length || parsed.hongbao?.length || parsed.group?.length || parsed.meet?.length);
            const mine = (f.extra?.smartPhoneThread || '__global__') === (currentTid || '__global__') && !feedOnly;
            // v28-U8 当面的那几回合：这一回合又是发短信时写成几行说明（原样给它看，它会照着 MEET 的格式回短信）
            if (mine && parsed?.meet?.length && !meetNow) push({ type: 'system', text: `〔当面相处的一回合（不是手机消息）〕\n${parsed.meet.flatMap(mt => meetLines(mt, userName)).join('\n')}` });
            else if (mine) push({ type: 'assistant', text: stripPicPrompt(original) });
            else for (const line of replyRecordLines(parsed, userName)) push({ type: 'rec', text: line });
            continue;
        }
        const prose = withoutThinking(mes).trim();
        if (prose) push({ type: 'story', text: prose, who: 'char' });
    }
    for (; k < ex.length; k++) items.push({ type: ex[k].type, text: ex[k].text });   // v27-C 在这一回合之前、最后一层以后写进来的
    return items;
}

/**
 * 按预算从最近的往前留：正文、手机记录、这个对话各有各的上限，超出的更早的不带。
 * 返回按先后排好、连着的同类并成一条的消息。
 */
export function packHistory(items, { userName = '', storyBudget = 6000, storyLast = 3000, storyEach = 900, recBudget = 2000, threadBudget = 7000, threadMax = 60, gapMark = null } = {}) {
    // gapMark(prevStamp, stamp) → '' | '〔隔了一夜（…）。下面是今天 08:01〕'（v28-U1，clock-hook.js 的 gapMark）：
    // 两条之间隔得久的地方插一行，聊天记录里看得出哪段是昨天的
    const keep = new Array(items.length).fill(false);
    const text = items.map(x => x.text);
    let story = 0, rec = 0, thread = 0, threadN = 0, lastStorySeen = false;
    let droppedStory = 0, droppedRec = 0, droppedThread = 0;
    for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        if (it.type === 'story') {
            if (story >= storyBudget) { droppedStory++; continue; }
            const cap = it.who === 'char' && !lastStorySeen ? storyLast : storyEach;
            if (it.who === 'char') lastStorySeen = true;
            text[i] = it.who === 'char' ? clipStory(it.text, Math.min(cap, storyBudget - story)) : it.text;
            story += text[i].length; keep[i] = true;
        } else if (it.type === 'rec') {
            if (rec + it.text.length > recBudget) { rec = recBudget; droppedRec++; continue; }
            rec += it.text.length; keep[i] = true;
        } else {
            if (thread + it.text.length > threadBudget || threadN >= threadMax) { thread = threadBudget; droppedThread++; continue; }
            thread += it.text.length; threadN++; keep[i] = true;
        }
    }
    const out = [];
    let run = null;
    const flush = () => {
        if (!run) return;
        out.push({ role: 'system', content: `${run.type === 'story' ? STORY_HEAD : RECORD_HEAD(userName)}\n${run.lines.join(run.type === 'story' ? '\n\n' : '\n')}` });
        run = null;
    };
    let lastSt = null;
    for (let i = 0; i < items.length; i++) {
        if (!keep[i]) continue;
        const it = items[i];
        if (typeof gapMark === 'function') {
            // 没记时间的（老楼层、后台补进来的那几条）断开，不跨过它们算隔了多久
            const st = Number.isFinite(it.stamp) ? it.stamp : null;
            const mark = st !== null && lastSt !== null ? gapMark(lastSt, st) : '';
            if (mark) { flush(); out.push({ role: 'system', content: mark }); }
            lastSt = st;
        }
        if (it.type === 'story' || it.type === 'rec') {
            if (run && run.type !== it.type) flush();
            if (!run) run = { type: it.type, lines: [] };
            run.lines.push(text[i]);
        } else {
            flush();
            out.push({ role: it.type, content: text[i] });
        }
    }
    flush();
    return { messages: out, stats: { story: items.filter((x, i) => keep[i] && x.type === 'story').length, records: items.filter((x, i) => keep[i] && x.type === 'rec').length, thread: threadN, droppedStory, droppedRec, droppedThread } };
}

/** 人物和世界那一段。 */
export function buildCastBlock({ userName = '他', persona = '', profiles = [], world = '', card = '', others = [], groupName = '', conduct = '' } = {}) {
    // conduct = 卡里"她们怎么对他、彼此怎么排"的规矩（v28-U7，worldbook.js 的 getConductRules），放在世界的底子后面
    const parts = [];
    if (profiles.length) {
        parts.push(`## ${groupName ? `群「${groupName}」里的人` : '这个对话里的她'}\n${profiles.map(p => `### ${p.name}\n${clipText(p.text, p.cap || 3500) || '（卡里没有她的档案，照正文里她的样子写）'}`).join('\n\n')}`);
    }
    parts.push(`## ${userName}（手机的主人）\n${clipText(persona, 1200) || `${userName} 是这个故事的主角，手机是他的。他和各人的关系看她们的档案。`}`);
    if (world) parts.push(`## 这个世界的底子\n${clipText(world, 5000)}`);
    else if (card) parts.push(`## 这张卡的简介\n${clipText(card, 2500)}`);
    if (conduct) parts.push(`## 卡里定下的规矩：她们怎么对 ${userName}、她们之间怎么排\n${conductHead(userName)}\n\n${conduct}`);
    if (others.length) parts.push(`## 通讯录里还有\n${others.slice(0, 80).map(c => `${c.name}${c.note ? `（${clipText(c.note, 24)}）` : ''}`).join('、')}`);
    return parts.join('\n\n').replace(/\{\{user\}\}/gi, userName);
}

/**
 * 组这一回合的整份提示词。
 * @param {object} o
 * @param {object[]} o.floors 酒馆的楼层
 * @param {number} o.currentIdx 这一回合用户那一楼的下标（它之前的算经过）
 * @param {string} o.request 这一回合用户那一楼的原文（带手机指令）
 * @param {string} o.head 开头那段
 * @param {string} o.cast 人物和世界那段
 * @param {string} o.protocol 输出格式
 * @param {string} o.style 怎么写才像真人
 */
export function buildPhoneTurnPrompt({ floors = [], currentIdx = -1, request = '', jailbreak = '', head = '', cast = '', protocol = '', style = '', currentTid = '', currentGroupName = '', userName = '', budgets = {}, outsider = false, memory = null, clock = '', extras = [], timeNote = '', gapMark = null, meetNow = false } = {}) {
    // timeNote = 离这个对话上一条过了多久、她这会儿在干什么（v28-U1，clock-hook.js 的 gapNote），紧挨着放在他这句话前面；接着聊的时候是空的
    // gapMark = 聊天记录里隔得久的地方插一行（clock-hook.js 的 gapMark）
    // clock = 故事时间那一行（"现在是周三 21:40。"，v27-T lib/clock.js），放在破限后面、开头那段前面
    // outsider = 对面是网上认识的人：他/她不在这个故事里，正文里发生的事、别的对话里的消息都不给看
    // （12-18 真机上看到：男网友说起了用户转给另一个人的聊天记录）
    // memory = 手机上的事的索引（journal.js）按这回说话的人取出来的一段（她知道的、别处的事，带真实先后）。
    //   给了它（哪怕是空字符串），楼层里别的对话写成的"手机记录"就不带了：那些记录一律标着"这个对话里的人不知道"，
    //   她在的群、她自己被叫去发的帖也算成她不知道（12-19 查到的群聊跳私聊 OOC 的源头）；
    //   索引里按谁知道什么挑过，还有楼层里没有的事（他发的帖、评论、转发、加好友）。
    const useMemory = typeof memory === 'string';
    // extras = 这个对话里后台写进来的消息（v27-C lib/reach-out.js 的 promptItems），按楼层位置插回去
    const items = splitFloors(floors, { currentTid, currentGroupName, userName, uptoIdx: currentIdx, extras, meetNow })
        .filter(x => !outsider || (x.type !== 'rec' && x.type !== 'story'))
        .filter(x => !useMemory || x.type !== 'rec');
    const { messages: history, stats } = packHistory(items, { userName, ...budgets, gapMark });
    const out = [];
    // 破限（live-style.js 的 PLAIN_JAILBREAK）单独一条放最前面，跟预设里一样
    if (jailbreak) out.push({ role: 'system', content: jailbreak });
    if (clock) out.push({ role: 'system', content: String(clock) });
    if (head) out.push({ role: 'system', content: head });
    if (cast) out.push({ role: 'system', content: cast });
    out.push(...history);
    if (useMemory && memory.trim()) out.push({ role: 'system', content: memory.trim() });
    if (timeNote && String(timeNote).trim()) out.push({ role: 'system', content: String(timeNote).trim() });
    out.push({ role: 'user', content: String(request || '').trim() || '[手机指令]' });
    if (protocol) out.push({ role: 'system', content: protocol });
    if (style) out.push({ role: 'system', content: style });
    return { messages: wellFormedMessages(out), stats };
}

// 酒馆自己放进提示词、后面还要按标记回头找的那几条（手机上的 TauriTavern 开着 Agent 模式时，
// 它的系统提示词带着 _tauritavern_prompt_component 这个字段；整份换掉会让它找不到，这一回合直接报错）。
// 换提示词时把这几条原样留在最前面。
export function hostOwnedMessages(chat) {
    return (Array.isArray(chat) ? chat : []).filter(m => m && typeof m === 'object' && Object.keys(m).some(k => /^_tauritavern_/.test(k)));
}
