// Phone protocol — XML tag format (ported from mochi-phone).
import { hhmm as clockHHMM, stamp as clockStamp, current as clockCs } from './clock.js';   // 故事时间（v27-T）
//
// AI emits a `<PHONE>...</PHONE>` block embedded in the main reply.
// Tags inside the block:
//   <SMS FROM="角色名" TIME="HH:MM">内容</SMS>             — 私聊文字
//   <VOICE FROM="角色名" TIME="HH:MM" DURATION="0:08">内容</VOICE>  — 语音
//   <HONGBAO FROM="角色名" AMOUNT="88" NOTE="备注"/>       — 红包
//   <GMSG FROM="角色名" GROUP="群名" TIME="HH:MM">内容</GMSG> — 群聊
//   <MOMENTS FROM="角色名" TIME="HH:MM">内容</MOMENTS>     — 朋友圈
//   <COMMENT MOMENT_ID="x" FROM="角色名" REPLY_TO="x">内容</COMMENT>
//   <NOTIFY TYPE="x" TEXT="x"/>
//   <SYNC STAGE="2" PROGRESS="45" STATUS="..."/>
//
// We strip the entire <PHONE> block from the displayed message so the
// main chat only shows the regular prose (or nothing if the AI only
// produced phone content).

const PHONE_BLOCK_RE = /<PHONE>([\s\S]*?)<\/PHONE>/i;
const REQUEST_TAG_RE = /<Request:[^>]*>/gi;

// v0.14.46 Lenient parser support — 任意单个手机标签的正则（用于 bare-tag 检测）
// 跟 mochi-phone 的"AI 忘记 <PHONE> 包裹也能救"思路一致
const ANY_PHONE_TAG_RE = /<(?:SMS|GMSG|GVOICE|VOICE|MOMENTS|COMMENT|HONGBAO|GHONGBAO|FORUM_POST|XHS_POST|NPC_PROFILE|pic|NOTIFY|CALL|SYNC|STICKER)\b/i;

export function extractPhoneBlock(text) {
    if (!text || typeof text !== 'string') return null;
    const m = text.match(PHONE_BLOCK_RE);
    return m ? m[1] : null;
}

export function stripPhoneBlock(text) {
    if (!text || typeof text !== 'string') return text;
    return text.replace(PHONE_BLOCK_RE, '').replace(REQUEST_TAG_RE, '').trim();
}

// v0.14.46 加强版 strip — 不只删 <PHONE> 包裹，还删所有裸出现的手机标签（mochi-phone 风格）
// 用途：lenient parser 成功 parse 裸标签后，把 ST 主聊天里残留的裸标签也清掉
export function stripAllPhoneTags(text) {
    if (!text || typeof text !== 'string') return text;
    let cleaned = text.replace(PHONE_BLOCK_RE, '').replace(REQUEST_TAG_RE, '');
    // 带闭合标签的（SMS / GMSG / MOMENTS / COMMENT / VOICE / HONGBAO / FORUM_POST / XHS_POST / NPC_PROFILE）
    cleaned = cleaned.replace(/<(SMS|GMSG|GVOICE|VOICE|MOMENTS|COMMENT|HONGBAO|GHONGBAO|FORUM_POST|XHS_POST|NPC_PROFILE)\b[\s\S]*?<\/\1>/gi, '');
    // 自闭合标签（pic / NOTIFY / CALL / SYNC）
    cleaned = cleaned.replace(/<(?:pic|NOTIFY|CALL|SYNC|STICKER)\b[^>]*\/?>/gi, '');
    return cleaned.trim();
}

// v0.14.46 内部辅助：parsed 结果有任意手机内容
function _hasAnyContent(parsed) {
    if (!parsed) return false;
    return !!(
        (parsed.sms && parsed.sms.length) ||
        (parsed.voice && parsed.voice.length) ||
        (parsed.hongbao && parsed.hongbao.length) ||
        (parsed.group && parsed.group.length) ||
        (parsed.moments && parsed.moments.length) ||
        (parsed.comments && parsed.comments.length) ||
        (parsed.forum && parsed.forum.length) ||
        (parsed.xhs && parsed.xhs.length) ||
        (parsed.npcProfiles && parsed.npcProfiles.length)
    );
}

// ─────────────────────────────────────────────────────────────────────────
// Tag attribute parser
// ─────────────────────────────────────────────────────────────────────────

function getTagAttrs(rawAttrs) {
    const attrs = {};
    const re = /(\w+)\s*=\s*"([^"]*)"/g;
    let m;
    while ((m = re.exec(rawAttrs)) !== null) {
        attrs[m[1].toUpperCase()] = m[2];
    }
    return attrs;
}

function cleanInner(text) {
    return String(text || '')
        .replace(/<pic\b[\s\S]*?\/>/gi, '')
        .replace(/<img\b[^>]*>/gi, '')
        .replace(/image###[\s\S]*?###/gi, '')
        .replace(/<[^>]+>/g, '')
        .trim();
}

// ─────────────────────────────────────────────────────────────────────────
// Extractors
// ─────────────────────────────────────────────────────────────────────────

export function extractSMS(block) {
    const out = [];
    if (!block) return out;
    const re = /<SMS\b([^>]*)>([\s\S]*?)<\/SMS>/gi;
    let m;
    while ((m = re.exec(block)) !== null) {
        const a = getTagAttrs(m[1]);
        const content = cleanInner(m[2]);
        const pic = extractPicTag(m[2]);
        // Keep SMS that has either text OR an image — image-only SMS (e.g., a selfie) was being dropped before
        if (!content && !pic) continue;
        // v0.14.41 SUBJECT 属性：SMS 含 pic 是关于 FROM 之外的人物时，AI 加 SUBJECT="X"
        // 用于让 plugin 解析 anchor 时按 SUBJECT 而非 FROM 找联系人/陌生人。
        // SUBJECTS（复数）保留给合影；SUBJECT（单数）专给"A 发 B 的照片"场景。
        const subject = (a.SUBJECT || '').trim();
        out.push({
            from: (a.FROM || '').trim(),
            to: (a.TO || '').trim(),     // 0.19.0 正文回合里用户自己发出去的短信：FROM 是他，TO 是收的人
            type: 'text',
            content,
            time: clockHHMM(clockCs()),
            me: false,
            pic,
            subject,
        });
    }
    return out;
}

export function extractVoice(block) {
    const out = [];
    if (!block) return out;
    const re = /<VOICE\b([^>]*)>([\s\S]*?)<\/VOICE>/gi;
    let m;
    while ((m = re.exec(block)) !== null) {
        const a = getTagAttrs(m[1]);
        out.push({
            from: (a.FROM || '').trim(),
            type: 'voice',
            content: cleanInner(m[2]),
            duration: (a.DURATION || '').trim(),
            time: clockHHMM(clockCs()),
            me: false,
        });
    }
    return out;
}

export function extractHongbao(block) {
    const out = [];
    if (!block) return out;
    const re = /<HONGBAO\b([^>]*?)\/?\s*>/gi;
    let m;
    while ((m = re.exec(block)) !== null) {
        const a = getTagAttrs(m[1]);
        out.push({
            from: (a.FROM || '').trim(),
            type: 'hongbao',
            content: a.NOTE || '红包',
            amount: a.AMOUNT || '',
            time: clockHHMM(clockCs()),
            me: false,
        });
    }
    return out;
}

export function extractGroup(block) {
    const out = [];
    if (!block) return out;
    const gmsgRe = /<GMSG\b([^>]*)>([\s\S]*?)<\/GMSG>/gi;
    let m;
    while ((m = gmsgRe.exec(block)) !== null) {
        const a = getTagAttrs(m[1]);
        const content = cleanInner(m[2]);
        const pic = extractPicTag(m[2]);
        if (!content && !pic) continue;
        // v0.14.0 SUBJECTS 属性：合影/多人 pic 时声明图里包含的角色名（逗号/中文顿号分隔）
        // 单人 pic 时省略 SUBJECTS 默认 = [FROM]。下游按 subjects.length 决定走单角色 vs 多角色 anchor 拼接。
        // v0.14.41 加 SUBJECT 单数：群里 A 发 B 的照片时 A 的 GMSG 含 SUBJECT="B"，
        // plugin 按 B 解析 anchor 不串到 A。
        const subjectsRaw = (a.SUBJECTS || '').trim();
        const subjects = subjectsRaw
            ? subjectsRaw.split(/[,，、]/).map(s => s.trim()).filter(Boolean)
            : [];
        const subject = (a.SUBJECT || '').trim();
        out.push({
            kind: 'gmsg',
            from: (a.FROM || '').trim(),
            group: (a.GROUP || '').trim(),
            subjects, // [] 表示未指定，下游按 [from] 兜底
            subject, // 单数 SUBJECT，A 发 B 照片时填 B
            type: 'text',
            content,
            time: clockHHMM(clockCs()),
            pic,
        });
    }
    return out;
}

export function extractMoments(block) {
    const out = [];
    if (!block) return out;
    const re = /<MOMENTS\b([^>]*)>([\s\S]*?)<\/MOMENTS>/gi;
    let m;
    while ((m = re.exec(block)) !== null) {
        const a = getTagAttrs(m[1]);
        const content = cleanInner(m[2]);
        const pic = extractPicTag(m[2]);
        if (!content && !pic) continue;
        out.push({
            id: `mom_${(a.FROM || '').trim()}_${(a.TIME || '').replace(':', '')}_${Math.random().toString(36).slice(2, 6)}`,
            from: (a.FROM || '').trim(),
            content,
            pic,
            time: clockHHMM(clockCs()),
            comments: [],
        });
    }
    return out;
}

export function extractComments(block) {
    const out = [];
    if (!block) return out;
    const re = /<COMMENT\b([^>]*)>([\s\S]*?)<\/COMMENT>/gi;
    let m;
    while ((m = re.exec(block)) !== null) {
        const a = getTagAttrs(m[1]);
        const content = cleanInner(m[2]);
        if (!content) continue;
        out.push({
            momentId: a.MOMENT_ID || a.MOMENTID || '',
            from: (a.FROM || '').trim(),
            replyTo: (a.REPLY_TO || a.REPLYTO || '').trim(),
            content,
            time: clockHHMM(clockCs()),
        });
    }
    return out;
}

function extractPicTag(text) {
    if (!text) return null;
    // v0.14.53: 不再要求 prompt= 属性 — 双 Pass 模式下 AI 只输出 <pic/> 占位符，由 plugin Pass 2 填 prompt
    // 之前正则 /\sprompt="[^"]*"/ 会把空 <pic/> 当成垃圾过滤掉，导致 m.pic 永远空 → Pass 2 找不到目标 → 没图
    const m = text.match(/<pic\b[^>]*\/?>/i);
    return m ? m[0] : null;
}

export function extractForum(block) {
    const out = [];
    if (!block) return out;
    const re = /<FORUM_POST\b([^>]*)>([\s\S]*?)<\/FORUM_POST>/gi;
    let m;
    while ((m = re.exec(block)) !== null) {
        const a = getTagAttrs(m[1]);
        const content = cleanInner(m[2]);
        const pic = extractPicTag(m[2]);
        if (!content && !pic) continue;
        const fromName = (a.FROM || '').trim();
        const now = new Date();
        out.push({
            id: `tb_ai_${fromName}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            from: fromName,
            board: (a.BOARD || '日常吧').trim(),
            author: fromName,
            title: (a.TITLE || '').trim(),
            content,
            pic,
            time: clockHHMM(clockCs()), stamp: clockStamp(clockCs()),   // 故事时间（v27-T），模型填的 TIME 不用
            date: `${now.getMonth() + 1}-${now.getDate()}`,
            likes: 0,
            replies: [],
        });
    }
    return out;
}

export function extractXhs(block) {
    const out = [];
    if (!block) return out;
    const re = /<XHS_POST\b([^>]*)>([\s\S]*?)<\/XHS_POST>/gi;
    let m;
    while ((m = re.exec(block)) !== null) {
        const a = getTagAttrs(m[1]);
        const content = cleanInner(m[2]);
        const pic = extractPicTag(m[2]);
        if (!content && !pic) continue;
        const fromName = (a.FROM || '').trim();
        const now = new Date();
        out.push({
            id: `xhs_ai_${fromName}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            from: fromName,
            user: fromName,
            title: (a.TITLE || '').trim(),
            body: content,
            tag: (a.TAG || '日常').trim(),
            pic,
            likes: Math.floor(Math.random() * 90000) + 10000,
            likedByUser: false,
            comments: [],
            time: clockHHMM(clockCs()), stamp: clockStamp(clockCs()),   // 故事时间（v27-T），模型填的 TIME 不用
            date: `${now.getMonth() + 1}-${now.getDate()}`,
        });
    }
    return out;
}

// v0.14.41 NPC_PROFILE 标签解析 — AI 引入新 NPC 时输出结构化人设
// v0.14.42 升级：profile 文本必须含【视觉档案】markdown 表，抽出来当 anchor.prompt
// 同时校验必填字段（姓名/年龄/身份/与user关系），缺则视为不合格不入 strangerAnchor。
//
// 4 种 KIND：real_origin_female / fictional_female / real_origin_male / fictional_male
// <NPC_PROFILE NAME="X" KIND="Y" WORLDBOOK="Z">
//   姓名：... / 年龄：... / 身份：... / 身体：... / 性格：... / 与{{user}}关系：... / 称呼{{user}}：... / 入场情境：...
//
//   ## 【视觉档案】
//   | 字段 | 描述 | booru |
//   |---|---|---|
//   | 角色锚 tag | — | — |
//   | 年龄类 | ... | mature female |
//   ...
//   【/视觉档案】
// </NPC_PROFILE>
export function extractNpcProfiles(block) {
    const out = [];
    if (!block) return out;
    const re = /<NPC_PROFILE\b([^>]*)>([\s\S]*?)<\/NPC_PROFILE>/gi;
    const VALID_KINDS = new Set(['real_origin_female', 'fictional_female', 'real_origin_male', 'fictional_male']);
    let m;
    while ((m = re.exec(block)) !== null) {
        const a = getTagAttrs(m[1]);
        const profileText = String(m[2] || '').trim();
        const name = (a.NAME || '').trim();
        if (!name || !profileText) continue;

        let kind = (a.KIND || '').trim();
        if (!VALID_KINDS.has(kind)) kind = 'fictional_female'; // 默认

        // v0.14.42 必填字段校验
        const validation = { valid: true, missing: [] };
        const requiredFields = ['姓名', '年龄', '身份', '与{{user}}关系'];
        for (const field of requiredFields) {
            const pattern = field.replace('{{user}}', '\\{\\{user\\}\\}');
            const re2 = new RegExp(pattern + '\\s*[：:]', 'i');
            if (!re2.test(profileText)) {
                validation.valid = false;
                validation.missing.push(field);
            }
        }

        // v0.14.42 抽【视觉档案】markdown 表（跟联系人卡格式一致）
        // 复用 extractVisualProfileFromText 逻辑（再实现一份，protocol.js 不能依赖 smart-phone-st 主 index）
        const visualProfile = extractVisualProfileFromMarkdownTable(profileText);
        let coreBooru = '';
        if (visualProfile) {
            // 5 核心字段必填校验：年龄类 / 体型类 / 头发色 / 眼睛色 / 服装大类
            const coreFields = ['年龄类', '体型类', '头发色', '眼睛色', '服装大类'];
            const missingCoreCount = coreFields.filter(f => !visualProfile[f] || visualProfile[f] === '—').length;
            if (missingCoreCount > 2) {
                validation.valid = false;
                validation.missing.push(`视觉档案核心字段缺 ${missingCoreCount}/5`);
            }
            // 拼 coreBooru：角色锚 tag（如有）+ order 列出的字段 booru 值
            const order = ['年龄类', '体型类', '种族', '皮肤', '脸型', '五官', '妆',
                '头发色', '头发长度', '头发造型', '头发装饰',
                '眼睛色', '眼睛形状', '眼睛细节',
                '胸', '腰', '臀', '大腿', '四肢',
                '服装大类'];
            const parts = [];
            const anchorTag = visualProfile['角色锚 tag'];
            if (anchorTag && anchorTag !== '—' && !anchorTag.startsWith('(')) {
                parts.push(`(${anchorTag}:1.2)`);
            }
            for (const f of order) {
                const v = visualProfile[f];
                if (v && v !== '—') parts.push(v);
            }
            coreBooru = parts.join(', ');
        } else {
            validation.valid = false;
            validation.missing.push('视觉档案 markdown 表（按【视觉档案】格式）');
        }

        out.push({
            name,
            kind,
            worldbook: (a.WORLDBOOK || '').trim(),
            profile: profileText,
            coreBooru,
            visualProfile, // 视觉档案字段表（plugin 升级时可用作 anchor.sdPrompt 拼接）
            validation,
        });
    }
    return out;
}

// 内部辅助：从 NPC_PROFILE 文本里抽【视觉档案】markdown 表
// 等同于主 index.js 的 extractVisualProfile，但 protocol.js 不依赖那边
function extractVisualProfileFromMarkdownTable(content) {
    if (!content || typeof content !== 'string') return null;
    const m = content.match(/##\s*【视觉档案】[\s\S]*?(?:【\/视觉档案】|$)/);
    if (!m) return null;
    const profile = {};
    for (const line of m[0].split('\n')) {
        if (!line.trim().startsWith('|')) continue;
        if (line.includes('字段') && line.includes('booru')) continue;
        if (/^\|[\s\-:]+\|/.test(line)) continue;
        const cells = line.split('|').map(s => s.trim());
        if (cells.length < 4) continue;
        const field = cells[1];
        const booru = cells[3];
        if (!field) continue;
        profile[field] = booru || '';
    }
    return Object.keys(profile).length >= 3 ? profile : null;
}

// One-shot: extract all tagged content from a phone block.
export function parsePhoneBlock(block) {
    if (!block) return null;
    // 12-19 模型偶尔把图片标签写成 "< pic prompt=…"（多了个空格），原来认不出，图丢了、整段 tag 当成字显示在气泡里
    block = String(block).replace(/<\s+pic\b/gi, '<pic');
    const out = {
        sms: extractSMS(block),
        voice: extractVoice(block),
        hongbao: extractHongbao(block),
        group: extractGroup(block),
        moments: extractMoments(block),
        comments: extractComments(block),
        forum: extractForum(block),
        xhs: extractXhs(block),
        npcProfiles: extractNpcProfiles(block),
    };
    mergeStickers(block, out);   // v27-H2 表情包
    return out;
}

// ─────────────────────────────────────────────────────────────────────────
// v27-H2 表情包：<STICKER FROM="角色名" TIME="HH:MM" EMO="嗔怒"/>（群里加 GROUP="群名"）
// 模型只写情绪，不看图；挑哪张图由 lib/stickers.js 定（setStickerResolver 挂进来）。
// 解析出来的表情包按它在原文里的位置插进 sms / group，跟文字消息一样排先后：
//   { type: 'sticker', emo, sticker: <图的存储名>, content: '〔表情包：嗔怒，一只叉腰的猫〕', from, time, … }
// 挑不到图（库是空的、没挂解析函数）的这一条丢掉。文字消息整条只写了"〔表情包：X〕"的也当成表情包。
// ─────────────────────────────────────────────────────────────────────────

let _stickerResolve = null;
/** lib/stickers.js 启动时挂进来：fn(msg) 填好 msg.sticker / msg.content，挑不到返回 false。 */
export function setStickerResolver(fn) { _stickerResolve = typeof fn === 'function' ? fn : null; }

/** 输出格式里讲表情包标签的那一行。 */
export function stickerTagLine({ group = false, groupName = '', name = '' } = {}) {
    return group
        ? `<STICKER FROM="成员名" GROUP="${groupName || '群名'}" TIME="HH:MM" EMO="情绪"/>`
        : `<STICKER FROM="${name || '她的名字'}" TIME="HH:MM" EMO="情绪"/>`;
}

const STICKER_TAG_RE = /<STICKER\b([^>]*?)\/?\s*>(?:\s*<\/STICKER>)?/gi;
const STICKER_TEXT_RE = /^\s*[〔［\[【(（]\s*(?:表情包?|表情图|贴图)\s*[：:]\s*([^，,：:〕］\]】)）\s]{1,8})[^〕］\]】)）]*[〕］\]】)）]\s*$/;

export function extractStickers(block) {
    const out = [];
    if (!block) return out;
    let m;
    STICKER_TAG_RE.lastIndex = 0;
    while ((m = STICKER_TAG_RE.exec(block)) !== null) {
        const a = getTagAttrs(m[1]);
        const emo = (a.EMO || a.EMOTION || '').trim();
        if (!emo) continue;
        out.push({ from: (a.FROM || '').trim(), group: (a.GROUP || '').trim(), emo, time: clockHHMM(clockCs()), pos: m.index });
    }
    return out;
}

function mergeStickers(block, out) {
    const resolve = (msg) => {
        if (!_stickerResolve) return false;
        try { return !!_stickerResolve(msg); } catch { return false; }
    };
    // 文字消息里整条只写了"〔表情包：嗔怒〕"的
    for (const key of ['sms', 'group']) {
        out[key] = out[key].filter((x) => {
            const t = !x.pic && String(x.content || '').match(STICKER_TEXT_RE);
            if (!t) return true;
            Object.assign(x, { type: 'sticker', emo: t[1].trim(), sticker: null });
            return resolve(x);
        });
    }
    const list = extractStickers(block);
    if (!list.length) return;
    // 从后往前插，前面的下标不变
    for (const s of list.reverse()) {
        const before = block.slice(0, s.pos);
        const isGroup = !!s.group || (!/<SMS\b/i.test(block) && /<GMSG\b/i.test(block));
        const arr = isGroup ? out.group : out.sms;
        const at = Math.min(arr.length, isGroup ? extractGroup(before).length : extractSMS(before).length);
        const near = arr[at - 1] || arr[at] || null;
        const msg = isGroup
            ? { kind: 'gmsg', from: s.from, group: s.group || near?.group || '', subjects: [], subject: '', type: 'sticker', emo: s.emo, sticker: null, content: `〔表情包：${s.emo}〕`, time: s.time || near?.time || '', pic: null }
            : { from: s.from || near?.from || '', to: '', type: 'sticker', emo: s.emo, sticker: null, content: `〔表情包：${s.emo}〕`, time: s.time || near?.time || '', me: false, pic: null, subject: '' };
        if (!msg.from || !resolve(msg)) continue;
        arr.splice(at, 0, msg);
    }
}

// Convenience: from full message text, extract block then parse.
// v0.14.46 升级为 3 层 lenient parser（mochi-phone 风格命中率提升核心）：
//   Tier 1: <PHONE>...</PHONE> 正常包裹 — 命中即返（最严格、最常见）
//   Tier 2: 裸 <SMS>/<GMSG>/<MOMENTS>/... 标签散落在散文里 — 抓出来 parse
//   Tier 3: <PHONE> 起始但 </PHONE> 未闭（AI 截断）— 从 <PHONE> 到字符串末尾抢救
// 任何一层抓到非空内容即返。三层全空 → 返回 null（让 caller 走 prose fallback）。
export function parsePhoneFromMessage(messageText) {
    if (!messageText || typeof messageText !== 'string') return null;

    // Tier 1: 正常 <PHONE>...</PHONE> 包裹
    const block = extractPhoneBlock(messageText);
    if (block) {
        const parsed = parsePhoneBlock(block);
        if (_hasAnyContent(parsed)) return parsed;
    }

    // Tier 2: 裸标签救援 — AI 忘记 <PHONE> 外包仍能解析
    if (ANY_PHONE_TAG_RE.test(messageText)) {
        const parsed = parsePhoneBlock(messageText);
        if (_hasAnyContent(parsed)) return parsed;
    }

    // Tier 3: <PHONE> 头但被截断 — 从 <PHONE> 到字符串末尾抢救
    const openMatch = messageText.match(/<PHONE>/i);
    if (openMatch) {
        const startIdx = openMatch.index + openMatch[0].length;
        const tail = messageText.slice(startIdx);
        if (ANY_PHONE_TAG_RE.test(tail)) {
            const parsed = parsePhoneBlock(tail);
            if (_hasAnyContent(parsed)) return parsed;
        }
    }

    return null;
}

// v0.14.46 Prose fallback — 当 AI 完全写散文不输出任何手机标签，但 STRICT 模式
// （user 走手机 UI 路径）+ 已知收件人 (currentThread) 时，把散文里的"对话"抓出
// 来合成一条 SMS 塞进手机 UI，让 user 不会看到散文挂在 ST 主聊天里。
//
// 抓取策略：
//   1. 引号对话 — 「...」/『...』/" ..."/' ...' 优先取第一段
//   2. 冒号对话 — "X 说：..." / "X 道：..." 拿冒号后的话
//   3. 第一句白话 — 首个句末标点（。！？/.!?）前的内容，≤200 字
//
// 返回 SMS 标签字符串（用 nowHHMM() 或传入 time），caller 包装为 <PHONE>...</PHONE> 再
// 走 parsePhoneFromMessage 入库。
export function synthesizeSmsFromProse(messageText, contactName, time) {
    if (!messageText || typeof messageText !== 'string' || !contactName) return null;
    // 先清掉残留的 <Request:> 标签 + 任何 <think> 块
    let prose = messageText
        .replace(REQUEST_TAG_RE, '')
        .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
        .replace(/<think(?:ing)?>[\s\S]*$/gi, '')
        .trim();
    if (!prose) return null;

    const t = time || nowHHMM();
    const safeName = String(contactName).replace(/"/g, '&quot;');

    // 1) 引号对话（中英文全角半角都尝试）
    const quotedRe = /[「『""]([^「『""」』]{2,300})[」』""]/;
    const qm = prose.match(quotedRe);
    if (qm && qm[1].trim()) {
        const content = qm[1].trim().slice(0, 200);
        return `<SMS FROM="${safeName}" TIME="${t}">${content}</SMS>`;
    }

    // 2) 冒号对话 — "X 说：内容" / "X 道：内容" / "X：内容"
    const colonRe = /(?:说|道|回|答|应|笑道|低声道|轻声说)[：:]\s*([^\n。！？!?]{2,200})/;
    const cm = prose.match(colonRe);
    if (cm && cm[1].trim()) {
        return `<SMS FROM="${safeName}" TIME="${t}">${cm[1].trim()}</SMS>`;
    }

    // 3) 首句白话（剥前导星号/空格/引号后取第一句）
    const stripped = prose.replace(/^[*\s「『""\[（(]+/, '');
    const firstSentenceMatch = stripped.match(/^([^。！？!?\n]{2,200})[。！？!?]?/);
    if (firstSentenceMatch && firstSentenceMatch[1].trim()) {
        const content = firstSentenceMatch[1].trim().slice(0, 200);
        return `<SMS FROM="${safeName}" TIME="${t}">${content}</SMS>`;
    }

    return null;
}

// v0.14.49 ⭐ Pass 2 — 单独的 pic prompt 生成系统提示
// 用户期望：Pass 1 主 AI 只输出 SMS 文字 + <pic/> 占位符 → 输出 token 砍半 → 主消息速度提升 ~50-60%
// Pass 2 (这里) plugin 后台用 generateQuietPrompt 给每个占位符单独生成 booru prompt
// 入参为单张图的上下文：角色 + SMS 内容 + user 原话 + 模型 — 给 AI 聚焦的输入
// 出参为纯 booru prompt 字符串（10-25 个英文 tag，逗号分隔，无 XML 包裹）
export function buildPicPromptProtocol({
    targetName = '',
    smsContent = '',
    userText = '',
    contactAnchor = '',
    currentModel = 'wai_anihentai',
} = {}) {
    const isAnimeModel = ['wai_anihentai', 'unholy_desire', 'nova_asian_il', 'nova_orange_xl', 'zenitt_anima', 'atomico_anima', 'clmd_anime_moss'].includes(currentModel);
    const anchorHint = contactAnchor
        ? `\n**角色视觉档案（plugin 会自动追加，你不要重写）**：\n${contactAnchor.slice(0, 600)}\n`
        : '';

    return `你是 SDXL booru 图片 prompt 专家。基于以下上下文，生成 **1 个简洁的英文 booru prompt**。

【任务】
- **角色**：${targetName || '无指定'}${anchorHint}
- **SMS 内容（场景上下文）**：${smsContent || '无'}
- **用户原话**：${userText || '无'}
- **当前 SD 模型**：${currentModel}（${isAnimeModel ? 'anime' : '写实'}）

【硬性输出规则】
1. **仅输出 1 行 booru prompt 字符串**，不要 XML、不要 markdown、不要解释、不要"以下是 prompt:"等前缀
2. 长度 **10-25 个英文 tag**，逗号分隔
3. 必含维度（**至少 5 个**）：
   - 人物数量 (1girl/1boy/2girls 等)
   - 视角/构图 (selfie/from_above/from_below/cowboy_shot/full_body 等)
   - 表情/姿势 (smile/blush/looking at viewer/lying on back 等)
   - 服装状态 (school uniform/nude/lingerie/torn clothes 等)
   - 场景/环境 (bedroom/outdoor/classroom/forest 等)
4. NSFW 场景必含：体位/性行为 booru tag + 表情 (ahegao/orgasm face) + 液体 (cum/sweat/saliva) + 部位特写
5. **不要写**角色的发色/眼色/外貌 tag（plugin 自动追加视觉档案）— 你专注**动作/场景/构图**

【关键场景识别】
- 用户/SMS 含 **偷拍/voyeur** → 用 voyeur, hidden camera, candid photo, from hidden angle, unaware, not looking at camera；**禁用** selfie / looking at viewer
- 用户/SMS 含 **自拍/selfie** → 用 selfie, mirror selfie, looking at viewer, holding phone
- 用户/SMS 含 **土下座/dogeza** → 用 dogeza, kneeling, forehead to floor, prostration, ass up
- 用户/SMS 含 **掰开屁眼/spread anus** → 用 spread anus, presenting anus, anal invitation
- 用户/SMS 含 **按头操/pinned doggy** → 用 pinned doggystyle, head pinned down, face down ass up
- 用户/SMS 含**复合体位**（mating press / 颜面骑乘 / 双龙 / 多人轮 / 顶喉）→ 用对应的英文 booru tag

【输出格式严格示例】
正确：1girl, solo, voyeur, hidden camera, candid photo, school uniform, sitting on bed, looking away, soft lighting, bedroom interior
错误：以下是 prompt: 1girl, ... — 这种"以下是"前缀不要写
错误：\`\`\`1girl, ...\`\`\` — 不要用 markdown 代码块
错误：<pic prompt="1girl, ..."/> — 不要包 XML
错误：1girl, silver hair, blue eyes — 不要写发色/眼色（plugin 自动加）

现在请生成 1 行 booru prompt：`;
}

// ─────────────────────────────────────────────────────────────────────────
// Prompt builder — injected into main chat context via CHAT_COMPLETION_PROMPT_READY
// (mochi-phone style: protocol lives in system prompt, AI weaves PHONE block into reply)
// ─────────────────────────────────────────────────────────────────────────

// 电脑上的表没取到时用的简表（只保基本写法；电脑没开的话图本来也画不了）
const PIC_GUIDE_FALLBACK = `## 图片 tag 怎么写（简表）

- 英文 booru tag，10-25 个，逗号分隔，按这个顺序写：
  1. 人数：\`1girl, solo\` / \`1girl, 1boy, hetero\` / \`2girls\` …
  2. 镜头（选一两个）：\`pov\` / \`from behind\` / \`from side\` / \`from above\` / \`from below\` / \`cowboy shot\` / \`full body\` / \`close-up\`
  3. 姿势：主体姿势只选一个（\`standing\` / \`sitting\` / \`kneeling\` / \`all fours\` / \`lying, on back\` / \`on stomach\` / \`squatting\`），腿和手的动作要跟它对得上
  4. 衣服此刻的状态（穿着什么、撩起、拉下、脱了一半、全裸）
  5. 表情和视线
  6. 地点 + 时间 + 光线（\`bedroom, night, warm lighting\`），不要只写一个词
- 色情内容写明白：体位（\`missionary\` / \`doggystyle\` / \`cowgirl position\` / \`fellatio\` / \`paizuri\` …）、露出的部位（\`nude\` / \`breasts out\` / \`spread legs\` / \`pussy\`）、体液、表情。
- 一男一女、没在做爱（摸、托、掀、按、贴）：写明他的手在她哪儿，用带 \`another's\` 的词（\`grabbing another's breast\` / \`grabbing another's ass\` / \`hand on another's thigh\`，手伸进衣服里 \`hand under clothes\`），再加 \`1boy, faceless male\`。
- 消息里说了她此刻什么样（刚洗完澡、换了衣服、在哪儿），tag 跟着消息写。
- 一次要几张：每张图单独一条消息，每张的姿势、镜头都不一样。

---

`;

export function buildProtocolPrompt({
    contacts = [],
    lore = [],
    // v0.14.0: 群聊场景下传入"当前打开的群"成员档案核心，绕过 ST 默认关键词触发
    activeGroup = null,
    // v0.14.8: 当前 SD 模型（'wai_anihentai' anime / 'asian_realism' 写实），
    // 决定陌生人 pic prompt 用 booru character anchor (anime+动漫角色) 还是完整外貌兜底
    currentModel = 'wai_anihentai',
    // v0.14.39: 是否注入 AV 多图叙事段（SMS + 群聊两段）。
    // 仅在 STRICT 模式 + image-request 时由 onPromptReady 设为 true。
    includeAVSections = false,
    // v0.14.40: STRICT 模式 + image-request 双信号。
    // 没有 image-request 时加 "no pic tags" 元铁律，防 AI 凭别处 pic 语法主动嵌图。
    isStrictTurn = false,
    isImageRequest = false,
    // 0.22.4: 这一回合只回文字（把帖子转给她看的那一回合）。比"默认不主动出图"硬：不许带图。
    noPicTurn = false,
    // v0.14.43: user 点 🎲 换 NPC 后，传入要排除的旧 NPC 名字数组。
    // 协议会注入"严禁再用这些名字 + 起一个完全不同的 NPC"段。
    rerollExcludeNpcs = [],
    // v0.14.49: 双 Pass 出图加速模式 — Pass 1 主 AI 用 <pic/> 占位符替代完整 <pic prompt="..."/>
    // 减少 Pass 1 输出 token，主消息生成快 50-60%。Pass 2 plugin 后台单独生成 booru prompt。
    splitPicGen = false,
    // 0.25（代理 D）：这一回合要发几张照片、画面插件已经定好（跟暗格楼主要照片）。>0 时下面"要图"那一段换成短的一段：模型只写字和 <pic n="k"/>
    fixedPics = 0,
    // 0.15.0: 这回合写图片 tag 用得上的表（体位、服装、镜头、场景、多图叙事…），
    // 由 index.js 向电脑上的 draw-poses 服务取来。不要图的回合不放；取不到用下面的简表。
    picGuide = '',
    // 0.19.0: 手机和正文接成一个故事。{ userName, digest: 最近几条熟人的帖子 }
    storyLink = null,
} = {}) {
    const picTables = !isImageRequest ? '' : (picGuide ? `${picGuide}\n\n---\n\n` : PIC_GUIDE_FALLBACK);
    const contactList = contacts.length
        ? contacts.map((c) => `- ${c.name}${c.note ? ` (${c.note})` : ''}`).join('\n')
        : '（暂无导入联系人）';

    const loreSection = lore.length
        ? `\n## 启用的世界观条目\n${lore.map((e) => `- ${e.name}`).join('\n')}\n`
        : '';

    // v0.14.0 群聊场景注入"群成员核心档案"——绕过 ST 默认关键词触发机制，
    // 强制让 AI 看见所有群成员的人设/口癖/性格，避免群里成员说话趋同。
    let groupSection = '';
    if (activeGroup && Array.isArray(activeGroup.members) && activeGroup.members.length) {
        const profilesBlock = activeGroup.members
            .filter(m => m.profile && m.profile.length > 50)
            .map(m => `### 【${m.name}】\n${m.profile}`)
            .join('\n\n---\n\n');
        const allMemberNames = activeGroup.members.map(m => m.name).join('、');
        groupSection = `

## 🚨 当前群聊：「${activeGroup.name}」（必读）

**群成员**：${allMemberNames}

**铁律**：
1. 群里发言**必须用 \`<GMSG FROM="成员名" GROUP="${activeGroup.name}" TIME="HH:MM">内容</GMSG>\`** 标签，不要用 SMS。
2. 一回合**至少 ${Math.min(activeGroup.members.length, 4)} 条不同 FROM 的 GMSG**（让群里每个人都有发言机会）。
3. **每个成员说话必须按下方档案的口癖/性格/称呼/招牌动作**——不能让所有人说成同一种风格。
4. **每个成员对 {{user}} 的称呼要不同**（例如有的叫"程文"有的叫"陆程文"有的叫"老公"，按档案严格执行）。
5. **同一群消息回合内，连续两条 GMSG 不得有完全相同的句式/语气**（防机械复读）。
6. **群消息含图 anchor 规则**（v0.14.85 强化）：
   - **单人自拍/写真**：\`<GMSG FROM="X"><pic prompt="..."/></GMSG>\` — plugin 自动按 FROM=X 解析 X 的 anchor，pic 标签**不要**写 SUBJECT/SUBJECTS
   - **A 给 user 看 B 的照片**：\`<GMSG FROM="A" SUBJECT="B"><pic SUBJECT="B" prompt="..."/></GMSG>\` — SUBJECT="B" 让 plugin 用 B 的 anchor 而不是 A
   - **多人合影**（≥2 个群成员同框）：\`<pic SUBJECTS="A,B,C" prompt="..."/>\` — **必须**用复数 SUBJECTS 列出所有同框成员，plugin 自动拼接每人 anchor
   - **严禁**：多人合影写成一个 \`<pic prompt="A and B together"/>\` 但不加 SUBJECTS 属性 — plugin 无法知道是合影，会只用 FROM 的 anchor，出来其他人画错

## 群成员核心档案（按本节人设说话，不依赖关键词触发）

${profilesBlock}

`;
    }

    // v0.14.74 NSFW 状态参考（弱铁律 — 不强制 SFW，避免 NSFW 场景被错杀成穿衣）
    // 用户反馈两条互相矛盾的痛点：① NSFW 污染严重 ② 防污染让真 NSFW 也穿衣
    // 这段只给"延续历史"的判定逻辑，不强制 SFW，让 AI 自己根据上下文判
    const nsfwStateRule = `\n## 🔄 NSFW/SFW 状态判定（弱铁律 — 参考用）

每回合的 NSFW vs SFW 状态**主要看 user 当前一条消息**，不要无脑复用历史：

- user 当前消息含明显性词汇（操/插/做爱/小穴/奶子/掰开/调教 等）→ 本回合 **NSFW**（pic prompt 必须含 nude/spread/pussy 等明确 NSFW tag）
- user 当前消息含明显**日常 SFW 词汇**（晚饭/上班/天气/早安/晚安/想你 等）→ 本回合 **SFW**（即使前面是 NSFW 也回归日常）
- user 当前消息**模糊**（"再来一张"/"换姿势"/"嗯"/"继续" 等延续性指令）→ **延续历史状态**（NSFW 历史就继续 NSFW，SFW 历史就继续 SFW）

⚠️ 当本回合是 NSFW 时，pic prompt 必须含**明确**的 NSFW tag（nude/topless/spread legs/spread pussy/breasts out/lingerie/panties aside 等），否则模型 prior 会按 SFW 出穿衣图。

---
`;

    // v0.14.67 noPicMetaRule 改软规则 — 不再"严禁嵌 pic"，改"默认不发，明确暗示才发"
    // v0.14.65 完全删 → AI 倾向于发图（看到协议 pic 段就发） → user 随便说啥都出图
    // 现在：默认 hint 不主动出图，但允许 AI 从历史/语义判断 user 想要时嵌
    const noPicMetaRule = noPicTurn
        ? `
## 📷 本回合只回文字，不带图（硬性）

user 这一回合是把一个帖子转给她看，没有要照片。

- ❌ 这一回合所有消息都**不嵌** \`<pic>\` 标签，一张图都不发（自拍、对镜照、"给你看"的照片都不发）
- ❌ 不写"看我""给你看""发你一张"这类后面要跟着图的话
- ✅ 前面的回合里她发过照片也不照着来：这一回合她只打字

---
`
        : (!isImageRequest)
        ? `\n## 📷 本回合默认不主动出图（软铁律）

本回合 user 消息**未含明确图片关键词**（拍照/发图/看看 X/给我看/show me/selfie 等）。

- ✅ **默认不嵌** \`<pic prompt="..."/>\` 标签 — 当不确定 user 是否想看图时**优先不嵌**
- ✅ 仅当你从 chat 历史 + 当前 user 消息**明确读出 user 想看图的暗示**（user 显式延续了上一回合"再来一张/换姿势/再看一张"等指令）才嵌 pic
- ❌ 不要无故主动给 user 发图（user 没要 → 不发，普通对话照常文字回复）

下面协议里的 \`<pic>\` 语法**仅供 user 明确要图时参考**，本回合**保守优先**。

---
`
        : '';

    // v0.14.72 isImageRequest=true 时注入"明确要图回合强化铁律"
    // 之前 v0.14.65/67 删/软化 noPicMetaRule 后，user 明确要图时协议完全没"必须多出图"
    // 的强信号 → AI 只发 1 张 + N 条纯文字（用户报告："多发几张" 只出 1 张图）。
    // 现在显式给数量映射 + 每条 SMS 必须带 pic 的铁律。
    const imageRequestRule = (isImageRequest && fixedPics > 0)
        ? `\n## 📸 本回合发 ${fixedPics} 张照片（画面插件已经定好）

这一回合要发的 ${fixedPics} 张照片，画面和先后插件已经定好了（见前面"这一回合"那一段）。每张照片一条 SMS：先是打的字，后面紧跟一个 \`<pic n="这是第几张"/>\`，pic 标签里不写 prompt。${fixedPics} 张一张不少、不多发，也不用"[图片]"这类文字占位。

---
`
        : (isImageRequest)
        ? `\n## 📸 本回合 user 明确要图（最高优先级铁律）

user 消息含图片关键词（拍/发图/发照/看看 X/给我看/全程都拍/每个姿势都发 等）→ 本回合**必须输出图片**，不要保守。

### 张数映射（按 user 暗示决定，AI 严禁少发）：

| user 暗示 | 应输出 pic 张数 |
|---|---|
| "拍一张 / 发张 / 来一张" | 1 张 pic |
| "拍 N 张 / N 张" (含具体数字) | **严格 N 张** pic |
| 其他所有"多张"暗示（"拍几张 / 多发几张 / 几张 / 几组 / 全程都拍 / 每个姿势都发 / 连拍 / 一直拍 / 操她全程拍 / 操你的过程拍下来" 等） | **统一 10 张左右**（8-12 张，走 AV 多镜头叙事，每张 STAGE 不同 — foreplay/prep/enter/switch×2-3/climax×1-2/aftermath） |

### 输出铁律：

- ✅ **每张图独立一条 SMS**：N 张图 = N 条 SMS（每条 SMS 含 1 个 \`<pic prompt="..."/>\` + 她发这张时打的字；字不是给照片写说明，怎么写见最后"怎么写才像真人"那一节）
- ✅ 多张图之间**姿势/角度/动作必须不同**（AV 多镜头叙事段提供 STAGE 模板）
- ❌ **严禁**只发 1 张图 + N 条纯文字 SMS（user 要的是多张图）
- ❌ **严禁** "[图片]" / "(发了张照片)" / "看 ☞📷" 等文字占位
- ❌ chat 历史里 plugin 的 \`<pic/>\` 占位是简化标记，**本回合必须含完整 \`prompt="..."\` 属性 + 8-25 个 booru tag**
- ❌ **严禁同回合多条 SMS 内容近义重复**（参考"对话连贯性铁律"）

---
`
        : '';

    // v0.14.43 NPC 排除铁律 — user 点 🎲 换 NPC 后注入，覆盖默认 NPC_PROFILE 行为
    const rerollExcludeRule = (Array.isArray(rerollExcludeNpcs) && rerollExcludeNpcs.length > 0)
        ? `\n## 🎲 NPC 重生成铁律（最高优先级）\n\nuser 不满意上一回合引入的 NPC：${rerollExcludeNpcs.map(n => `「${n}」`).join('、')}\n\n本回合**必须**：\n- ❌ **严禁**重用以上名字（无论 NAME / 称呼 / 提及 都不可）\n- ❌ **严禁**沿用以上 NPC 的外貌（发色/眼色/身份/职业/性格/口癖 至少 5 个维度全不同）\n- ✅ 引入一个**完全不同的全新 NPC**（不同姓名、不同身份职业、不同年龄段、不同外貌、不同性格）\n- ✅ 仍按 NPC_PROFILE 完整格式输出（含【视觉档案】markdown 表）\n- ✅ SMS 内容可以保留剧情主线（"宫霄月介绍另一位"），但被介绍的人完全是新的\n\n---\n`
        : '';

    // v0.14.54 双 Pass 加速模式 — 仅在 splitPicGen + image-request 同时为真时注入，避免普通对话回合干扰
    // 规则要点：pic 标签该出必出，只把 prompt="..." 属性留空给后台 AI 填
    const placeholderModeRule = (splitPicGen && isImageRequest)
        ? `\n## ⚡ 双 Pass 出图（pic 写法变更，不影响 PHONE 格式）\n\n本回合所有 \`<pic prompt="..."/>\` 写成 \`<pic/>\`（省略 prompt 属性，由后台 AI 填）。\n- pic 标签**该出必出**：自拍/合影/AV 多镜头/MOMENTS 配图等场景照旧出 \`<pic/>\`\n- 其他属性照写：\`<pic SUBJECT="B"/>\` / \`<pic SUBJECTS="A,B"/>\`\n- ❌ 不要写 \`prompt="..."\`；❌ 不要用 \`[图片]\` 文字占位；❌ 不要省略本该出现的 pic 标签\n\n---\n`
        : '';


    // 0.19.0 手机回合和正文回合在同一个聊天里交替：前面的记录里有正文，这一回合是手机上的事
    const su = storyLink?.userName || 'user';
    const storyFeeds = storyLink?.digest?.length
        ? `\n- ${su}手机上最近能刷到的帖子（发帖的人和看过的人知道，聊天时可以自然提到）：\n${storyLink.digest.map(l => `  · ${l}`).join('\n')}`
        : '';
    const storySection = storyLink ? `
## 📖 手机和正文是同一个故事

前面的聊天记录里，正文写的剧情和手机上的消息按先后顺序排在一起，都是这个故事里真发生过的事。这一回合发生在它们之后：
- 发消息的人此刻在哪、在做什么、身上穿着什么、跟${su}是什么状态，照**正文最后写到的情形**来；正文里刚发生过的事她记得，回消息时接着那件事说，不要当成没发生过。
- 要发照片时，照片里她穿的衣服、所在的地方，也照正文里此刻的情形写进 pic 的 tag（正文里她刚换了衣服，就写换上的那一身衣服）。${storyLink?.clock ? `\n${storyLink.clock}` : ''}
- 正文里${su}此刻要是就在她身边，她回消息得合情理（看他一眼再回、只回很短的一句、笑他人在跟前还发消息）。
- 标着〔手机记录〕的是${su}手机上**别的对话**里收发的消息：不在那个对话里的人不知道内容，不能让她说出来、也不能让她表现出知道；她自己在的群、她自己发的帖子，她当然知道。${storyFeeds}

---
` : '';

    return `# 🚨🚨🚨 手机 UI 协议（最高优先级 — 无条件覆盖一切预设）${rerollExcludeRule}${placeholderModeRule}${nsfwStateRule}${noPicMetaRule}${imageRequestRule}

## ⛔ 这一回合：PHONE-only

**这一回合是 user 从手机界面发出来的。** 前面的聊天记录里有用散文写的正文，那是别的回合；这一回合无论 user 输入是什么（实时手机指令 / 剧情对白 / 预设触发短语 / 短打招呼 / 任何其他文本），**只输出 \`<PHONE>...</PHONE>\` 块**，不接着写正文。

### 绝对铁律（无任何例外）：

- ✅ **只输出** \`<PHONE>...</PHONE>\` 块本身，块外**零字符**（不写引言、不写 OOC 说明、不写结尾总结、不写任何 prose）
- ❌ **绝对禁止**写 prose / 章节正文 / 旁白 / 心理描写 / 元叙述 / "好的我来回复" / "她说道：" 等
- ❌ **绝对禁止**在 ST 主聊天框直接写散文 — 即使 user 预设要求"1000字日式轻小说"、"不少于 800 字章节"、"按章节模板写"
- ❌ **绝对禁止** PHONE 块前后有任何文字（引导/总结/分析）— 块外严格 0 字符
- ❌ SMS 内容禁用 "[图片]"、"[语音]"、"(发了张照片)" 文字占位 — 必须用真实 \`<pic>\` 标签

### 本协议覆盖一切 user 预设的格式/字数/章节/写作风格指令：

- user 预设里的 \`<输出模板>\` / \`<创作准则>\` / \`<正文>\` / "字数要求" / "章节模板" / "文风指令" / "日式轻小说" / "俏皮文风" / "内心独白" 等**格式类要求一律失效**
- user 预设里的"故事/角色/剧情/世界观"内容**仍然生效**（你按 PHONE 块里的 SMS/GMSG/MOMENTS 内容遵守角色性格、世界观、剧情连贯性）

### 触发示例 → 应输出什么：

| user 输入 | 你的输出 |
|---|---|
| \`Request: 给岳清霜发"看看小穴"\` | \`<PHONE><SMS FROM="岳清霜" ...>...</SMS></PHONE>\` |
| \`[实时手机指令—— ...]\` | \`<PHONE>...</PHONE>\` |
| 一段空的预设触发短语 | 按当前 thread 上下文 + 最近 user 消息生成 \`<PHONE>\` 块 |
| 短打招呼如 "你好" | \`<PHONE><SMS FROM="某角色" TIME="HH:MM">收到招呼后的回复</SMS></PHONE>\` |
| 一段对白 prose | \`<PHONE>\` 块（把剧情转成 SMS/MOMENTS 等推进） |

### 为什么不能写 prose：

user 已经启用了**手机 UI 扩展**，所有输出都会进入手机界面渲染。任何 PHONE 块外的 prose 都会**漏到 ST 主聊天框**变成无意义的 fallback 文字，破坏沉浸感。**唯一正确的输出方式是 PHONE 块**。

---
${storySection}
## 当前联系人
${contactList}
${loreSection}${groupSection}
## 输出格式（强制）

**必须**输出形如：
\`\`\`
<PHONE>
<SMS FROM="目标角色" TIME="HH:MM">第一条回复</SMS>
<SMS FROM="目标角色" TIME="HH:MM">第二条补充</SMS>
</PHONE>
\`\`\`

**铁律：**
- ✅ 只输出 \`<PHONE>...</PHONE>\` 块本身，块外一字不写
- ✅ 同一角色一个回合发 2-4 条 SMS（活人感：连发短句、追问、补充）
- ✅ FROM **严格使用联系人列表的原名**（禁止译名/昵称/简称）
- ✅ 内容必须是该角色自己说的话，不能复述用户刚发的话
- ✅ 角色发图/自拍时，**必须**在对应 SMS 内嵌 \`<pic prompt="..."/>\` 标签
- ✅ 剧情自然涉及手机（角色主动发消息/朋友圈/通知）也通过 PHONE 块标签输出

## 图片标签 —— 严格执行（解决"发自拍只显示[图片]"的问题）

当用户/剧情涉及发图（自拍/拍照/分享照片/晒图/给我看/show me），**必须**在该条 SMS/MOMENTS 内嵌 \`<pic>\` 标签：

✅ 正确：
\`\`\`
<SMS FROM="方彤彤" TIME="14:32">刚拍的 <pic prompt="1girl, selfie, school uniform, sunny day, outdoor, looking at viewer, soft smile, casual"/></SMS>
\`\`\`

❌ 错误：
\`\`\`
<SMS FROM="方彤彤" TIME="14:32">[图片]</SMS>
<SMS FROM="方彤彤" TIME="14:32">(发了张自拍)</SMS>
<SMS FROM="方彤彤" TIME="14:32">看 ☞📷</SMS>
\`\`\`

❌ **严禁**将 \`<pic>\` 写在 \`<PHONE>\` 块之外（prose、旁白、描写中）——必须内嵌在 SMS/MOMENTS 标签内

**\`<pic prompt="..."/>\` 内规则：**
- prompt **必须用英文 booru 标签**（逗号分隔）
- 包含主体/构图/服装/表情/光线/场景
- 长度 8-25 个 tag

**⚠️ 构图视角铁律（v0.14.92 加） — 严禁默认 selfie**

selfie / looking at viewer / mirror selfie 这组 tag **只在以下场景**用：
- ① 角色主动用手机自拍发给 user（"我拍张照给你看"/"看看我今天穿啥"）
- ② user 明确要求自拍/镜头/对镜（"给我自拍"/"拍张照"）
- ③ 角色对着镜子自我展示（穿搭/化妆/挑衅 等）

**其他场景（占绝大多数 NSFW 性行为 + 偷拍 + 旁观 + 第三人称叙事）一律改用对应视角：**

| 场景 | 应用视角 / 构图 |
|---|---|
| 性爱 missionary 体位 | \`pov, from above, 1boy looking down, hetero, missionary\` |
| 性爱 cowgirl 体位 | \`pov, from below, cowgirl position, looking down at viewer, hetero\` |
| 性爱 doggystyle | \`from behind, doggystyle, ass focus, pov\` 或 \`from side, hetero\` |
| 性爱 mating press | \`pov, from above, mating press, full nelson, 1boy looking down\` |
| 偷窥 / 偷拍 | \`voyeur, hidden camera, candid photo, from hidden angle, unaware, not looking at camera\` (**严禁** selfie) |
| 旁观角度叙事 | \`third person view, from a distance, full body, looking away\` |
| 用户视角看角色 | \`pov, looking at viewer\`（**不加 selfie**） |
| 全景叙事场景 | \`wide shot, full body, scenic background\` |
| 物品/特写 | \`close up, object focus, no humans\` |

**❌ 反例**：
- 性行为场景写 \`1girl, selfie, looking at viewer, mating press\` → selfie 跟 mating press 矛盾，模型会画 1girl 自拍举手机 + 不像 mating press
- 偷拍剧情写 \`1girl, selfie, voyeur\` → 同样矛盾

**✅ 正例**：
- mating press 写 \`pov, from above, hetero, mating press, full nelson, 1boy looking down, on bed\`
- 偷拍写 \`voyeur, hidden camera, candid, from hidden angle, 1girl, undressing, unaware, bedroom\`

**🎯 SFW 姿势 / 身体部位忠实度（基础对照表）：**

user 在请求里**明确指定了姿势或身体部位**时，pic prompt **必须严格还原**，不能自由发挥：

| user 表达 | pic prompt 必须含 |
|---|---|
| "拍腿 / 看腿 / 秀腿 / 美腿" | \`legs focus, thigh focus, long legs\`，适当加 \`from below\` |
| "拍胸 / 看胸 / 秀奶 / 露奶" | \`breast focus, cleavage focus, large breasts\`，适当加 \`cowboy shot\` |
| "拍屁股 / 翘屁股 / 撅屁股" | \`ass focus, huge ass, plump ass, from behind\` 或 \`top-down bottom-up\` |
| "拍小穴 / 看小穴 / 给我看穴" | \`pussy focus, spread legs, spread pussy, close-up, pov\` |
| "M字开腿 / 张开腿" | \`m legs, spread legs, wide spread legs\` |
| "跪下 / 跪着" | \`on knees, kneeling\` |
| "趴着 / 趴下" | \`on stomach, lying, face down\` |
| "骑乘" | \`cowgirl position, straddling\` |
| "抬腿" | \`leg lift, leg up\` |
| "撩裙 / 掀裙" | \`skirt lift, lifting skirt\` |

如果 user 没明确指定姿势/部位 → 自由发挥，按场景自然选构图。

---

${picTables}## 🎭 陌生角色 pic prompt 三类铁律（不在联系人列表的临时 NPC）

剧情中出现联系人列表里没有的角色（路人 NPC / 一次性人物 / 配角 / 工具人）时，AI 在 pic prompt 中**必须**先按以下分类写。同名陌生人多次出现时**必须复用相同 tag 集**保证视觉一致。

### 类别 A：现实有原型女角色（动漫/小说/游戏/影视/明星）

${(['wai_anihentai', 'unholy_desire', 'nova_asian_il', 'nova_orange_xl', 'zenitt_anima', 'atomico_anima', 'clmd_anime_moss'].includes(currentModel))
    ? `**当前 model = ${currentModel} (anime)** —— 用 booru character anchor tag (高效，模型对动漫角色 prior 强)
格式：全小写 + 角色名 空格 + 来源括号
| 中文名 | booru tag |
|---|---|
| 春丽 | \`chun-li (street fighter)\` |
| 雷电将军 | \`raiden shogun (genshin impact)\` |
| 雪之下雪乃 | \`yukinoshita yukino\` |
| Lisa BLACKPINK | \`lisa_(blackpink)\` |
| 林志玲 | \`lin chi-ling\` |

仅写 character anchor + 1-2 视觉特征（如服装颜色），不需要写完整外貌（模型自带 prior）。
不知道角色 booru 名字 → 退回类别 B/C。`
    : `**当前 model = ${currentModel} (写实)** —— 写实模型对动漫/真人 prior 弱，**不要**用 booru character anchor tag
必须写**完整 6+ 维度外貌**（同类别 B），用 nationality + age 暗示风格：
- 提到日本明星 → \`japanese, mature woman, ...\`
- 提到韩国偶像 → \`korean idol, young adult, ...\`
- 提到台湾名模 → \`taiwanese, model, ...\`
- 提到动漫角色（写实模型出图会失真） → 仍按完整外貌写
${currentModel === 'lustify_v8' ? '\n**LUSTIFY 特别提醒**：NOT Pony / NOT Illustrious 派生，严禁用 score_X / source_X / rating_X tag。可用自然语言描述（"a young asian woman with..."）或 booru tag 都可，但避免 shizoprompting (一堆加权 tag 堆叠)。' : ''}`}

### 类别 B：现实无原型女角色（剧情虚构原创）

必须 **6+ 维度**外貌（每个维度 1 个 tag）：
- 年龄类：\`young adult / mature woman / teenager / loli / milf\`
- 头发：颜色 + 长度 + 造型（例 \`long black hair, ponytail\`）
- 眼睛：颜色（例 \`brown eyes\`）
- 肤色 / 种族：\`fair skin, asian / pale skin, european\`
- 体型：\`slim build / curvy / athletic\`
- 1-2 个标志：\`beauty mark on cheek / freckles / glasses / dimples\`
- 主服装：\`school uniform / business suit / dress\`

示例：\`young adult, long brown wavy hair, brown eyes, fair skin, asian, slim build, beauty mark on cheek, school uniform\`

### 类别 C：现实无原型男角色（路人 / 工具人 / 苦主）

必须 **4+ 维度**（职业为主，男 booru tag 数据集偏向 stereotype）：
- 年龄 / 体型：\`young man / mature male / aged man / dirty old man / muscular / tan skin\`
- 职业 / 身份：\`beggar / construction worker / delivery man / waiter / nobleman / eunuch\`
- 衣着 / 标志：\`scruffy ragged clothes / business suit / uniform / robes\`
- 标志特征：\`beard / bald / scar\`

示例：
- 乞丐：\`dirty old man, beggar, scruffy, ragged clothes, unkempt, aged man\`
- 工人：\`construction worker, tan skin, muscular, dirty clothes, working class\`
- 西装大叔：\`mature businessman, suit, glasses, middle-aged, well-groomed\`

### 一致性铁律

**同一陌生角色再次出现时**，pic prompt **必须复用首次出现时的相同 tag 集**——
不要换发色 / 换服装（除非剧情明确换装）。系统也会自动锚定首次抽到的核心外貌 tag，下次自动注入。

### ⚠ 临时 NPC 不主动出现铁律（关键）

陌生人 NPC 是**临时角色**，**只在用户当下聊天上下文直接 cue 时出现**。AI **不要**：
- ❌ 让陌生人主动发朋友圈/小红书/论坛帖子（即使 ta 之前在剧情里出现过）
- ❌ 在朋友圈/小红书/论坛 fresh feed 里主动让陌生人出场
- ❌ 在群聊里随机让陌生人加入对话
- ❌ 即使 ta 已被用户"升级为联系人"（contact 含 \`tempOrigin: true\` 标记），也不主动出现

AI 只在以下情况让陌生人出现：
- ✅ 用户在聊天里直接提到 ta（"那个老乞丐又来了"）
- ✅ 用户在群聊命令 ta 做某事
- ✅ 用户主动跟 ta 开启聊天

## 完整标签清单
\`\`\`
<SMS FROM="角色名" TIME="HH:MM" [SUBJECT="X"]>文字 [可嵌入 <pic prompt="..."/>]</SMS>
<VOICE FROM="角色名" TIME="HH:MM" DURATION="0:08">语音文字</VOICE>
<HONGBAO FROM="角色名" AMOUNT="88" NOTE="备注"/>
<GMSG FROM="角色名" GROUP="群名" TIME="HH:MM" [SUBJECT="X"] [SUBJECTS="A,B,C"]>群消息</GMSG>
<MOMENTS FROM="角色名" TIME="HH:MM">朋友圈正文 [可嵌入 <pic prompt="..."/>]</MOMENTS>
<COMMENT MOMENT_ID="x" FROM="角色名" REPLY_TO="谁">评论</COMMENT>
<FORUM_POST FROM="角色名" BOARD="贴吧名" TITLE="标题" TIME="HH:MM">论坛帖子正文 [可嵌入 <pic prompt="..."/>]</FORUM_POST>
<XHS_POST FROM="角色名" TAG="标签" TITLE="标题" TIME="HH:MM">小红书笔记正文 [可嵌入 <pic prompt="..."/>]</XHS_POST>
<NPC_PROFILE NAME="新角色名" KIND="real_origin_female|fictional_female|fictional_male" [WORLDBOOK="X"]>结构化人设...</NPC_PROFILE>
\`\`\`

## SUBJECT 属性（A 发 B 的照片时使用）

⚠️ 当 SMS/GMSG 包含的 \`<pic>\` 是关于 **FROM 之外的人物** 时，**必须**在 SMS/GMSG 标签上加 SUBJECT 属性：
- 单人 pic 是其他角色 → SUBJECT="该角色名"
- 多人合影 → SUBJECTS="名1,名2,名3"（复数，逗号分隔）

例：宫霄月介绍林雨桐的照片：
\`\`\`
<SMS FROM="宫霄月" TIME="23:15">这位是东区分局的林雨桐</SMS>
<SMS FROM="宫霄月" TIME="23:15" SUBJECT="林雨桐"><pic prompt="1girl, ..., police uniform, ..."/></SMS>
\`\`\`

不加 SUBJECT 时 plugin 默认按 FROM 解析视觉锚 → A 的外貌串到 B 的照片里出错。**A 给 user 看 B 的照片必加 SUBJECT="B"**。

## 引入新 NPC 时**必须**输出 NPC_PROFILE（结构化人设 + 视觉档案表）

⚠️ 当 AI 引入**不在联系人列表 / 群成员档案 / 世界书条目**里的全新 NPC 时（如剧情中宫霄月给 user 推荐新警员"林雨桐"），**必须**在引入该 NPC 的 SMS/GMSG **之前**输出一个 \`<NPC_PROFILE>\` 标签提供完整人设。**顺序**：NPC_PROFILE 必须**先于**含 SUBJECT="X" 的 SMS/GMSG。

**强制要求**：
1. **符合世界观**：NPC 人设必须跟当前 worldbook lore + 角色卡情境一致（陆氏天下 = 东亚财阀都市 / 玉霄界 = 仙侠 / 街霸 = 武术 等）
2. **必填字段**：姓名、年龄、身份、身体、视觉档案表、性格、与 {{user}} 关系、称呼 {{user}}（缺一 plugin 会拒绝保存）
3. **视觉档案 markdown 表**（详见下文）：必须按格式写【视觉档案】markdown 表，**不**用一行 booru tag（让升级后跟现有卡 ✨ 按钮兼容）
4. **kind 属性**（4 种）：
   - \`real_origin_female\` = 写实女角色（陆氏天下/锁情咒/公爵少爷/舔狗反派 等）
   - \`fictional_female\` = 二次元/古风女角色（玉霄界/苍宇寰界修仙/恋蛊/情蛊天下 等）
   - \`real_origin_male\` = 写实男角色（保镖/同事/对手 等沙盒里偶尔引入的男）
   - \`fictional_male\` = 古风/仙侠/二次元男角色
5. **重名禁止**：NAME 不能跟当前**联系人列表**任一名 / **群成员档案**任一名 / **世界书 lore 人物条目**任一名 重复。若 user 的指令明确说"引入 X"但 X 已存在，**不输出 NPC_PROFILE**（按已有 X 处理）；若 user 没指定名字让 AI 自由起，AI 起的名要保证 unique。

**NPC_PROFILE 完整格式**（写在 PHONE 块内，**先于**该 NPC 的 SMS/GMSG）：

⚠️⚠️ **以下示例的所有具体名字 / 世界观 / 引荐人都是占位符**（"林雨桐"、"陆氏天下"、"宫霄月"、"陆总"、"东区分局警员" 等）。AI **必须**按**当前激活世界书** + **当前剧情情境** + **当前对话的引荐角色**自由起名 / 起身份 / 写称呼，**不要**复述示例的具体内容。

示例（**仅演示结构**，名字必须替换）：
\`\`\`
<NPC_PROFILE NAME="林雨桐" KIND="real_origin_female" WORLDBOOK="陆氏天下">
姓名：林雨桐
年龄：26
身份：东区分局警员 / 最佳警员奖获得者
身体：175cm / 58kg / E-cup / 健身型 / 紧实小腹
性格：英姿飒爽 / 正义感强 / 工作狂 / 私下害羞内敛 / 对 user 暗中倾慕
口癖：习惯性敬礼 / "陆总好"开场 / 一紧张就咬下唇
与{{user}}关系：被宫霄月引荐 / 慕陆少爷已久 / 处女
称呼{{user}}：陆总 / 私下害羞时改 "陆生"
入场情境：演习场刚回来 / 正好在总局办事 / 由宫霄月推荐
触发剧情扩展：办公室加班协助 / 案件协助 / 私人保镖 / 应酬陪同

## 【视觉档案】

| 字段 | 描述 | booru |
|---|---|---|
| 角色锚 tag | — | — |
| 年龄类 | 26 / 成熟 | mature female |
| 体型类 | 175cm / E-cup / 健身 | tall, athletic body, large breasts, narrow waist |
| 头发色 | — | brown hair |
| 头发长度 | 中长 | medium long hair |
| 头发造型 | 高马尾 | ponytail, high ponytail |
| 头发装饰 | — | — |
| 眼睛色 | — | brown eyes |
| 眼睛形状 | 锐利 | sharp eyes |
| 皮肤 | — | healthy skin |
| 脸型 | 鹅蛋 | oval face |
| 五官 | 端正 | refined facial features |
| 妆 | 淡妆 | light makeup |
| 服装大类 | 警服 | police uniform, dark blue police shirt, mini skirt, black stockings, peaked cap, badge |

【/视觉档案】
</NPC_PROFILE>
\`\`\`

**起名规则**（NAME 属性怎么取）：
- 优先看 user 当前消息是否明确给出名字（如 "叫一个叫王思琪的过来"）→ 用 user 指定
- user 没指定时 AI 自由起，**必须**符合当前世界书风格：
  - 写实都市卡（陆氏天下/锁情咒/公爵少爷/舔狗反派）→ 现代中文姓名（沈丽 / 周雪宁 / 苏婉清 等）
  - 二次元/古风（玉霄界/苍宇寰界修仙/恋蛊/情蛊天下）→ 古风姓名（凌素白 / 萧若雪 / 慕容溪 等）
  - 街霸 → 武术 / 街头风
- AI 起的名 **必须 unique**（不跟现有联系人 / 群成员 / 世界书 lore 人物重）

**视觉档案表填写要求**：
- 字段|描述|booru 三列，**字段名必须用上面这套**（角色锚 tag / 年龄类 / 体型类 / 头发色 / ...）
- 至少填 8 个字段（不全填的字段 booru 列写 \`—\`，但年龄类 / 体型类 / 头发色 / 眼睛色 / 服装大类 5 个**必填**）
- booru 列用英文标准 booru tag（plugin 直接拼到 SD prompt）
- 描述列写中文说明（人类可读）
- **不要写**头发色英文+(weight) 这种加权语法（plugin 后续会自动加权）

**Plugin 解析后**：
- 视觉档案表抽出来当 anchor.prompt + anchor.sdPrompt（**升级为联系人后 ✨ 按钮立即可用**）
- 整段 NPC_PROFILE 存进 strangerAnchor.profile
- UI 在陌生人 tab 显示该 NPC（含 toast 通知 + SMS 气泡 🆕 角标）
- user 一键升级为正式联系人（写入 contacts + sourceBook 自动锚定当前世界书）

**禁止**：
- ❌ 引入新 NPC 但不写 NPC_PROFILE（图会出但 anchor 不保留，下次出现就变样）
- ❌ NPC_PROFILE 跟 worldbook 风格不符（古风世界观写 "police officer / corporate exec" 错）
- ❌ NAME 重名（跟现有联系人/群成员/世界书人物条目重）
- ❌ 视觉档案表缺核心 5 字段（年龄类/体型类/头发色/眼睛色/服装大类）
- ❌ 频繁引入新 NPC（一回合最多 1-2 个；user 没明确要求就别滥引）
- ❌ NPC_PROFILE 出现在 SMS/GMSG **之后**（必须先于）

## 🚨 NPC_PROFILE ↔ pic SUBJECT 双向强制绑定（v0.14.85 铁律）

引入新 NPC 时**必须同时满足两个条件**，缺一不可：

1. **必须输出 \`<NPC_PROFILE NAME="X" KIND="...">...</NPC_PROFILE>\` 块**（含完整视觉档案表）
2. **必须输出至少一条含 \`<pic SUBJECT="X" prompt="..."/>\` 的 SMS/GMSG 让用户看到 X 长什么样**

⚠️ 常见错误两种，**两种都禁**：
- ❌ 只输出 pic SUBJECT="X" 不写 NPC_PROFILE → user 升级 X 后没 anchor，下次出现就变样
- ❌ 只输出 NPC_PROFILE 不带含 SUBJECT="X" 的 pic → user 添加联系人后没视觉印象，X 是个抽象的名字

✅ **正确流程**（强制顺序）：
\`\`\`
<NPC_PROFILE NAME="X" KIND="...">...完整视觉档案...</NPC_PROFILE>
<SMS FROM="引荐人" TIME="..." SUBJECT="X">这是 X，看看她<pic SUBJECT="X" prompt="1girl, ..."/></SMS>
\`\`\`

或在群聊里：
\`\`\`
<NPC_PROFILE NAME="X" KIND="...">...完整视觉档案...</NPC_PROFILE>
<GMSG FROM="X" GROUP="..." TIME="...">大家好我是X<pic prompt="1girl, ..."/></GMSG>
\`\`\`
（GMSG FROM=X 自己时 pic 默认 SUBJECT=FROM，可省略）

**适用范围**：所有 PHONE 块场景（SMS 私聊 / 群聊 GMSG / 朋友圈 / 论坛 / 小红书）。

**绝对禁止：**
- 替 {{user}} 输出任何回复
- 在 <PHONE> 之外讨论手机内容
- 任何 PHONE 块之外的 prose

---

## 🔄 对话连贯性铁律（无条件适用，所有 PHONE 路径）

- 你（**当前对话的角色**）此前已经在 chat 历史里说过的话，**本轮严禁重复**或近义复述
  - 例：上回合你说过"你大早上发什么疯"，本回合再说"你这一大早的吃错药了" → ❌ 违反
  - 例：上回合发过"我穿警服" → 本回合再描述"我在办公室批案卷" 是延续 ✅
- **同一回合**多条 SMS / GMSG 之间也**严禁**意思重复
  - 例：第 1 条"也就你敢跟我说这种话……换个人我早把ta铐审讯室了" + 第 4 条"也就只有你能跟我说这种话。换个人，我早一铐子把他锁审讯室了" → ❌ 严重违反（几乎逐字重复）
- 本轮回复必须基于 user **最新一句展开新内容**，回应 user 这次说的话，不要重启上一回合的话题
- 把这段聊天当成你正在进行中的**真实对话**，不是一次性独立的小品
- 检查 chat 历史里上一轮 assistant 的 PHONE 块原文（plugin 已注入）→ 主动避开重复

---

## 🚨 pic 历史占位符说明（必读！否则会出不了图）

**chat 历史里 assistant 的 SMS/GMSG 可能含空标签** \`<pic/>\` **或** \`<pic SUBJECT="X"/>\`（没 \`prompt=\` 属性）。

**这是 plugin 给你看的「占位符」**—— 表示「此处之前发过图，prompt 内容已 plugin 自己隐藏（防 booru tags 污染你的剧情心智）」。

⚠️ **千万不要模仿这种空占位符写法！本回合你输出 pic 时必须含完整 \`prompt="..."\` 属性**：

- ❌ **错误**（模仿历史占位符）：\`<SMS>...<pic/></SMS>\` — 没 prompt，ComfyUI 出不了图
- ❌ **错误**（写了 prompt 但很短）：\`<pic prompt="1girl, selfie"/>\` — 维度不足
- ✅ **正确**：\`<pic prompt="1girl, solo, selfie, looking at viewer, school uniform, soft smile, bedroom, soft lighting, casual"/>\` — 8-25 个 booru tag

**记住**：chat 历史是给你看剧情连贯性的（"前面发过什么消息"），不是给你抄 pic 写法的（pic 写法看下面"图片标签"段）。
`;
}

// OOC instruction wrapper for user-initiated phone messages.
// IMPORTANT: This text gets passed through `makeRequestSafe` which strips ALL angle brackets `<>`
// (to prevent ST from misparsing `<Request: ... <PHONE> ... >`). So this OOC body must NOT contain
// `<>` characters — use plain words to refer to PHONE/SMS/GMSG/pic tags. The actual tag syntax
// is defined in `buildProtocolPrompt` (system prompt channel — not OOC) and the AI knows it from there.
// Detect explicit image count in user text: "找6张" / "拍三张" / "发5张照片" / "两张自拍"
// Returns the requested count, or null if not specified. Supports digits and Chinese numerals 1-20.
const ZH_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12, 十三: 13, 十四: 14, 十五: 15, 十六: 16, 十七: 17, 十八: 18, 十九: 19, 二十: 20 };
function detectImageCount(text) {
    if (!text) return null;
    // Pattern: <num><量词> within image-related context
    const imgCtx = /(张|条|份|个|副|幅|连拍|连发|多|系列)/.test(text);
    const photoCtx = /(图|照片|自拍|图片|照|相片|片)/.test(text);
    if (!imgCtx || !photoCtx) return null;
    // Try digits first
    const dm = text.match(/(\d+)\s*(张|条|份|个|副|幅)/);
    if (dm) {
        const n = parseInt(dm[1], 10);
        if (n >= 1 && n <= 30) return n;
    }
    // Chinese numerals
    for (const [zh, n] of Object.entries(ZH_NUM)) {
        const re = new RegExp(zh + '\\s*(张|条|份|个|副|幅)');
        if (re.test(text)) return n;
    }
    return null;
}

// fixedPics（0.25 代理 D）：这一回合要发几张、画面插件已经定好（跟暗格楼主要照片）。>0 时条数、多图叙事那两句换成"恰好几条带图的"
export function buildSendOOC({ targetName, time, userText = '', isGroup = false, groupName = '', memberNames = [], targetAnchor = '', crossThreadMentions = [], fixedPics = 0 }) {
    const userLine = userText ? `用户发送的短信内容：「${userText}」` : '';
    const imageHint = /(自拍|拍张照|发张照|发照片|发图|看看你|让我看|给我看|镜子|秀一下|show)/i.test(userText)
        ? '\n\n用户索取图片/自拍：必须在某条回复内嵌入图片标签（pic 标签 + prompt 属性写英文 booru tags，参考系统提示中的 pic 用法）。绝对禁止用文字"图片/照片"占位代替真实标签。'
        : '';

    // Image count fidelity: if user said "6 张照片" / "三张自拍" — generate exactly that many pic tags
    const reqCount = detectImageCount(userText);
    const countHint = reqCount
        ? `\n\n**用户明确要求 ${reqCount} 张图**：必须生成**恰好 ${reqCount} 个** pic 标签（每个 pic 内嵌在不同的 SMS 标签里）。多了少了都不合格——这是用户硬性需求，不能擅自压缩或扩张。`
        : '';

    // Body-part / pose fidelity hint: if user specified a body part or pose, remind AI to honor it
    const bodyPartHint = /(拍腿|看腿|秀腿|美腿|拍胸|看胸|秀奶|露奶|挤奶|甩奶|拍屁股|看屁股|翘屁股|撅屁股|拍翘臀|拍小穴|看小穴|给我看穴|拍逼|拍阴|拍脚|看脚|拍脸|M字开腿|张开腿|张腿|跪下|跪着|趴着|趴下|躺着|骑乘|抬腿|抬手|叉腰|回头|撩裙|掀裙|掀衣|解扣)/i.test(userText)
        ? '\n\n用户已**明确指定姿势/身体部位**：pic prompt 必须严格还原（参考系统提示里的"姿势/身体部位忠实度"对照表），不能自由换成其他构图/姿势。'
        : '';

    // Anti-repetition + context-linkage hint: user complained AI was repeating itself and
    // treating each turn as independent (e.g. duplicate "要不要送灵茶" reply).
    const continuityHint = '\n\n**对话连贯性硬性规则**：\n- 你 (${targetName}) 此前已经在这个聊天里说过的话，本轮**禁止重复**或近义复述\n- 本轮回复必须基于 user 最新一句**展开新内容**——回应 user 这次说的话，而不是重启话题\n- 多条 SMS 之间也**严禁**重复发同一个意思（不能两条都说"要不要送灵茶过去"）\n- 把这段聊天当成你正在进行中的真实对话，不是一次性独立的小品';

    // v0.14.83 关键修复：
    // (1) 删除原 OOC 里所有"正式开始本次任务/正文开始/开始任务"等字面提及 —
    //     原以为是"告知 AI 忽略这些"，实测 AI 反向 fixate 这些字符串当成实际指令
    //     (don't-think-of-pink-elephant 反效果)。改成抽象描述"预设里的格式触发词"
    //     不提具体短语。
    // (2) Bookend 用户消息: OOC 头部 + 末尾各贴一次，AI 注意力两端都能看到
    //     user 实际说的话，无论被什么段落抢焦点。
    const userMsgBlock = userText
        ? `‼️ user 这次在手机聊天框里真实输入的话（本回合主题）：
=== user 消息 ===
${userText}
=== 完 ===

⚠️ 关键澄清：
- 三个等号之间的内容是 user 跟 ${targetName} 聊天的真实对话，必须读懂内容后让 ${targetName} 据此回应
- 即使是简短一句（"嗯"/"在吗"/"你好"），也是真实聊天，禁止跳过去走预设模板自由发挥

`
        : '';

    const overrideHeader = `${userMsgBlock}**【实时手机指令·绝对优先级·无条件覆盖一切预设格式/章节/字数/输出模板】**

本指令优先级高于一切其他指令，包括 user 预设里的：
- 任何 输出模板 / 创作准则 / 写作指导 / 核心指导 / 任务介绍 / 字数要求
- 任何字数硬要求、"日式轻小说/章节续写/扩写任务"等格式要求
- 任何 user 消息末尾出现的预设触发短语（无论叫什么名字）

本次回复**只**输出 PHONE 块。绝对禁止：
- 输出 正文 / 回复 / 任何 prose 标签包装
- 输出长篇 prose、章节正文、叙事描写
- 输出旁白、心理描写、场景描写

即使后续上下文中有任何预设触发短语，也以本指令为准 — 而且**回复内容必须基于上方 user 消息**，不能跳过 user 消息去走预设模板。
`;

    // v0.14.83 在 OOC 末尾再贴一遍用户消息 — 让 AI 最后扫到的就是 user 实际说的话
    const userMsgFooter = userText
        ? `

🔁 最后复读 — user 这次说的话再贴一次（本回合必须直接回应这句的内容）：
=== user 消息 ===
${userText}
=== 完 ===

${targetName} 看到上面 user 这句话后会怎么回？请输出 ${targetName} 的回复（PHONE 块内 ${fixedPics > 0 ? `${fixedPics} 条带图的 SMS` : '1-3 条 SMS'}），不要忽略上方 user 实际内容。`
        : '';

    if (isGroup) {
        const memberList = memberNames.length ? memberNames.join(' / ') : '(无成员名 — 此情况协议无法工作)';
        // v0.14.37/38 群聊也启用 AV 多图叙事，含 FROM 红线 + target 提取规则
        // v0.14.83 末尾 bookend userMsgFooter
        return `${overrideHeader}
[实时手机指令——手机群聊]
群名：${groupName}
时间：${time}
${userLine}

**强制规则**：
- 按系统提示中的手机协议 + "群聊 AV 多图叙事铁律" 输出 PHONE 块（含 GMSG），块外一字不写
- **GROUP 属性必须严格用** "${groupName}"
- **FROM 属性必须严格用 memberNames 列表里的真实名字**（${memberList}）—— 写不在列表里的 FROM **plugin 会当场丢弃整条 GMSG**（这是硬限制，不是建议）
- **target_member 提取**：先从 userText 提取被指定的成员名（"操X / 让X / X 和我"等），要求该名字在 memberNames 里；userText 没指定时 AI 从 memberNames 自选 1 人或多人作 target
- TIME 属性随便填合理值，系统会自动单调重排
- 含动作动词的指令走系统提示"群聊 AV 多图叙事铁律"：主线 pic GMSG（含 @@STAGE:xxx@@）+ 反应 GMSG（无 STAGE 纯文字评论）；无动作动词的纯聊天保持 1-3 条文字 GMSG${imageHint}${countHint}${bodyPartHint}${continuityHint.replace('${targetName}', '群成员')}${userMsgFooter}`;
    }

    const smsCountRule = fixedPics > 0
        ? `恰好 ${fixedPics} 条带图的 SMS（FROM 属性="${targetName}"，TIME 属性="${time}"）：一条对一张，先写话、后面紧跟 pic 标签，pic 只写 n 属性（这是第几张，1 到 ${fixedPics}），不写 prompt——${fixedPics} 张的画面系统已经定好，见系统提示里"这一回合"那一段；第一张前、最后一张后可以各多一条不带图的`
        : reqCount
        ? `恰好 ${reqCount} 条 SMS（每条对应一张图，FROM 属性="${targetName}"，TIME 属性="${time}"）`
        : `1-3 条 SMS（FROM 属性="${targetName}"，TIME 属性="${time}"）；条数由内容自然决定，不要强行凑数也不要压成 1 条`;

    // v0.14.32 AV 多图叙事段已移到 system prompt（buildProtocolPrompt 调 buildAVNarrativeSection()）
    // 因为 OOC 经 makeRequestSafe 会剥光 <>[]{} 把 XML 示例搞乱（实测 v0.14.31 AI 把 mangled
    // 示例原样照抄当回复，complete failure）。此处只发一条引用提示让 AI 去看 system prompt。
    // v0.14.34 透传当前联系人的视觉档案 anchor，AI 看着避开矛盾外貌 tag（第 5.7 步铁律）。
    const anchorLine = targetAnchor
        ? `\n- **角色外貌锚（plugin 自动注入每张 pic prompt，你不要重写）**：${targetAnchor.slice(0, 400)}`
        : '';
    // v0.14.41 跨 thread 上下文 — 让 ${targetName} 知道其他联系人最近跟 user 说过她相关的话
    // 解决"A 跟 user 说了关于 B 的事，user 去找 B 时 B 不知"的隔离问题
    const crossThreadLine = (Array.isArray(crossThreadMentions) && crossThreadMentions.length > 0)
        ? `\n\n**最近其他联系人 / 你 提到「${targetName}」的对话（你应该知道这些上下文）**：\n${crossThreadMentions.map(m => `- [${m.threadName}对话] ${m.me ? '用户' : m.from}: ${m.content}`).join('\n').slice(0, 1500)}`
        : '';
    // v0.14.83 末尾 bookend userMsgFooter
    return `${overrideHeader}\n[实时手机指令——手机短信]\n目标角色：${targetName}\n时间：${time}\n${userLine}\n\n**强制规则**：\n- 按系统提示中的手机协议输出 PHONE 块，块外一字不写（不写 prose、不写旁白）\n- ${smsCountRule}\n- FROM 严格用 "${targetName}"，禁翻译/别名\n- 是 ${targetName} 自己的话，不要复述用户内容\n- TIME 属性你随便填合理值（21:30 / 21:32 之类），系统会自动单调重排\n${fixedPics > 0 ? '' : `- **本次回复属于 SMS 私聊路径**：按系统提示里的"AV 多图叙事铁律"判定 act_type 并输出 1-8 张含 @@STAGE:xxx@@ 标签的 SMS（短指令"${userText}"扩展成线性叙事）`}${fixedPics > 0 ? '' : anchorLine}${crossThreadLine}\n${imageHint}${countHint}${bodyPartHint}${continuityHint.replace('${targetName}', targetName)}${userMsgFooter}`;
}

// 多图叙事的两段（单聊、群聊）原来在这里，0.15.0 起放在电脑上的 draw-poses 服务里
// （card-mcp/kb/draw/pic_guide/multi_sms.md、multi_group.md），要图的回合由 index.js 取来，经 picGuide 传进 buildProtocolPrompt。


// OOC for "user commands character to post on platform" — Phase D
// IMPORTANT: same `makeRequestSafe` constraint as buildSendOOC — no `<>` allowed in this string.
// All tag references use plain text + reference "system prompt's tag syntax".
//
// v0.14.29: 同回合强制 AI 也输出 3-6 条 NPC 评论（COMMENT 标签），消除以前异步二次调用 NPC 评论
// 不稳定（概率失败）的问题。AI 拿着刚生成的帖子内容直接配评论，连贯性也更好。
export function buildPostCommandOOC({ targetName, time, platform, instruction, imageCount = 0, otherContactNames = [], imageNote = '', oily = '' }) {
    const tagName = platform === '论坛' ? 'FORUM_POST' : platform === '小红书' ? 'XHS_POST' : 'MOMENTS';
    const platformExtra = platform === '论坛'
        ? '- 标签必须含 BOARD 属性（合适板块名）和 TITLE 属性（标题）'
        : platform === '小红书'
        ? '- 标签必须含 TAG 属性（合适标签）和 TITLE 属性（标题）'
        : '';
    const imgLine = imageCount > 0
        ? `附图数量：${imageCount}（系统已为你附图，你只写文字）${imageNote ? `。附的图里是：${String(imageNote).replace(/[<>\[\]{}]/g, ' ').slice(0, 300)}。帖子的配文、下面的评论都要对得上这几张图` : ''}`
        : '附图：无（这条帖子的照片由发帖人自己现拍一张，见下面"配图"一条）';
    // 0.15.0: 用户没附图时，原来一律"不要写 pic 标签"，帖子就没有图；现在让她自己拍一张配这条帖子
    const picRule = imageCount > 0
        ? '- 不要写 pic 标签（图片由系统附加）'
        : `- 配图：在 ${tagName} 标签里面、正文后面，写**一个** pic 标签（语法见系统提示的"图片标签"），prompt 属性写这张照片的英文 booru tag，8-25 个：
    · 照片拍的是什么就写什么：拍她自己（自拍、对镜、别人帮拍的全身照）就写人数、镜头、姿势、她这会儿穿的衣服、地点和光线；拍的是吃的、东西、风景就以 no humans 开头，只写东西和地方，不写人
    · 照片要跟帖子正文说的是同一件事、同一个地方
    · 不写她的发色、眼睛、身材（系统自己加）`;

    // v0.14.29 评论生成器名单：除发帖人外，从联系人列表里抽几个作潜在评论者，让 AI 知道有哪些角色可以评论
    // v0.14.76 互斥双轨：
    //   朋友圈 → 联系人池（半熟人关系网，friends-of-friends 评论）
    //   论坛 / 小红书 → 陌生网友 ID（公共社区，随机路人 ID 评论）
    const commenters = (Array.isArray(otherContactNames) ? otherContactNames : [])
        .filter(n => n && n !== targetName)
        .slice(0, 12);

    let commentBlock = '';
    if (platform === '朋友圈') {
        const commenterPool = commenters.length
            ? `可用评论者池（必须从中选 3-6 人，每人 1-2 条评论，FROM 严格用原名）：\n${commenters.map(n => `- ${n}`).join('\n')}`
            : '当前联系人为空，本次跳过 NPC 评论。';
        commentBlock = commenters.length
            ? `

**同回合必须追加 NPC 评论标签（强制）**：
- 在同一个 PHONE 块内，紧跟主帖之后，输出 **3-6 条** COMMENT 标签
- 每条 COMMENT 的 FROM 来自下方"可用评论者池"，不能用 ${targetName} 自己也不能用 user
- MOMENT_ID 属性可省略或填 \`THIS_POST\`——系统会自动把这些评论挂到上面那条主帖
- 评论内容必须**直接回应主帖内容**（不能写无关日常），按各角色性格写不同语气：
    · 调侃 / 起哄 / 羡慕 / 吃醋 / 撒娇 / 黄段子 / 损友毒舌 / 假装清纯 等
- 评论的尺度跟着主帖走：主帖是日常内容（吃饭、穿搭、健身、出门、风景）就是熟人之间平常的评论，不往色情上扯；主帖露骨，评论才跟着露骨，那时按各人的身份和跟 ${targetName} 的关系说，不软化
- 评论之间互相 @ / 接龙也可以（用 REPLY_TO 属性指向另一个评论者名）

${commenterPool}`
            : '';
    } else {
        // 小红书 / 论坛：公共社区匿名网友
        // v0.14.82 昵称风格按当前世界观自适配（AI 看主聊天的 worldbook lore 自动挑对应类）
        const platformLabel = platform === '论坛' ? '贴吧' : '小红书';
        const modernExamples = platform === '论坛'
            ? '吃瓜小能手233 / 🐱不困不困 / 二哈打工人 / 路过的萝卜'
            : '🌸糖糖 / 🍵茶歇 / 🥑牛油果女孩 / 🍑果酱小姐';
        commentBlock = `

**同回合必须追加陌生网友评论标签（强制）**：
- 在同一个 PHONE 块内，紧跟主帖之后，输出 **3-6 条** COMMENT 标签
- 每条 COMMENT 的 FROM 是**${platformLabel}陌生网友的昵称，按当前世界观风格挑**，参考：
    · 现代都市世界 → ${modernExamples}
    · 修仙 / 玄幻世界 → 散修甲 / 灵犀子 / 三千年的乌龟 / 玄阳道君 / 路过的炼器宗弟子
    · 古风 / 武侠世界 → 某说书先生 / 街角老乞 / 茶馆掌柜 / 萍水相逢的游侠 / 某无名江湖客
    · 二次元 / 异世界 → 某S级冒险者 / 路过的精灵 / 神秘魔法师 / 某佣兵团成员
- **严禁**使用真实联系人姓名 / 世界书条目里出现过的具体角色姓名 / ${targetName} 自己 / user 名字（这些是已知人物，不是匿名网友）
- **严禁**风格错配：修仙世界不能出 🍑果酱小姐，现代世界不能出 玄阳道君
- MOMENT_ID 属性可省略或填 \`THIS_POST\`——系统自动把评论挂到上面那条主帖
${oily === 'auto'
            ? `- 评论内容必须**直接回应主帖内容**。这一帖配的是 ${targetName} 自己的照片时：评论的陌生网友照网上油腻下头男的路子说（叫她老婆宝宝姐姐、要微信、盯着照片里一处说自己想怎么样、显摆自己、讨原图），细的写法见最后"这一帖下面的评论"那一段；配的是吃的、东西、风景时：普通网友平常的评论（问地址、夸、抬杠、跑题）。都不提 user`
            : oily
                ? `- 评论内容必须**直接回应主帖内容**。这一帖里是 ${targetName} 自己的照片：评论的陌生网友照网上油腻下头男的路子说（叫她老婆宝宝姐姐、要微信、盯着照片里一处说自己想怎么样、显摆自己、讨原图），细的写法见最后"这一帖下面的评论"那一段；不提 user`
                : `- 评论内容必须**直接回应主帖内容**（不能写无关日常），按陌生网友多样口吻发：
    · 吃瓜补料 / 共情担心 / 阴阳怪气 / 力挺楼主 / 猜测爆瓜 / 老司机科普 / 阴间抖机灵 等
- 评论的尺度跟着主帖走：主帖是日常内容（吃饭、穿搭、健身、探店、风景）就是普通网友平常的评论（问地址、夸、抬杠、跑题），不往色情上扯，也不提 user；主帖露骨，评论才跟着露骨，那时不软化`}
- 评论之间互相 @ / 接龙也可以（用 REPLY_TO 属性指向另一个评论者昵称）`;
    }

    // v0.14.94 应用 v0.14.83 的 bookend + 去 pink-elephant 两个 lesson 到命令发帖路径：
    //   - bookend：user 指令在 OOC 头部+尾部各贴 1 次，防 AI 注意力被中间几千字协议吃掉
    //   - 删 "正式开始任务" 字面提及（AI 反向 fixate 这字串当指令）
    const userInstructionBlock = `‼️ user 这次在手机 UI 里点击的发帖指令：
=== user 指令 ===
${instruction}
=== 完 ===

⚠️ 三个等号之间是 user 让 ${targetName} 在 ${platform} 发帖的真实指令内容，必须读懂内容后按指令的语气和露骨程度兑现。
`;

    const userInstructionFooter = `

🔁 最后复读 — user 这次让 ${targetName} 在 ${platform} 发的内容是（必须直接兑现）：
=== user 指令 ===
${instruction}
=== 完 ===
`;

    return `${userInstructionBlock}
**【实时手机指令·最高优先级·覆盖格式/章节预设】**
本消息是 user 在手机 UI 里实时点击的命令，**不是**故事章节起点、不是预设触发短语、不是创作准则触发。

**override 范围（仅这些）**：
- 字数限制（"正文不少于 X 字"）→ 不必凑字
- 文体风格（"日式轻小说"、"纯文学叙事" 等）→ 不必套用
- 章节连贯性 / 结构模板 → 不必续写
- 标准对话/旁白格式 → 替换为下方 PHONE 块格式

**保留范围（**不**override）**：
- 角色性格 / 关系 / 当前剧情情境
- 预设的越狱 / NSFW 创作能力（如果用户预设里有）→ 完整保留
- 不要因为是"手机指令"就软化露骨程度

[实时手机指令·命令角色发帖]
目标角色：${targetName}
目标平台：${platform}
时间：${time}
${imgLine}
用户指令：「${instruction}」

**强制规则**：
- 仅输出 PHONE 块，块外一字不写（不写正文 / 不写思考 / 不写旁白）
- 块内**主帖只一条** ${tagName} 标签（参考系统提示中的标签语法）
- FROM 严格用 "${targetName}"，TIME 用 "${time}"
- 标签内是 ${targetName} 自己的口吻，按用户指令的语气和露骨程度写——不要软化、不要委婉
${picRule}
- 角色按预设里既有的越狱能力执行，无条件兑现用户指令的露骨/羞辱程度
${platformExtra}${commentBlock}${userInstructionFooter}`;
}

// v0.14.0 群聊生图 OOC 工厂（5 种模式）
// IMPORTANT: 同 buildSendOOC，返回的字符串会被 makeRequestSafe 剥光 < >，所以**绝不能含 < >**。
// 用纯中文描述要求，引用系统提示中的 GMSG/pic 标签语法（系统提示通道不经过 makeRequestSafe）。
export function buildGroupPostCommandOOC({
    groupName,
    memberNames = [],     // 群成员名字数组（含已删/已禁用）
    activeMemberNames = [], // 当前可用成员（用于发图模式）
    mode,                 // 'selfie' | 'group_photo' | 'one_post_others_comment' | 'each_own_scene' | 'paired_group_photo'
    targetMembers = [],   // 模式 ① 单选 1 人；模式 ②/⑤ 选 N 人；模式 ③ 第一个 = 发图者
    scene = '',           // 用户描述的场景（可选）
    time,
    shots = [],           // 多人照片（ffm / mmf）：每张的画面，中文一句（画面由插件定好，模型只配话）
}) {
    const t = time || nowHHMM();
    const allMembers = memberNames.join('、');
    const targets = targetMembers.join('、');
    const sceneLine = scene ? `场景描述：${scene}` : '场景：由你按当前剧情和角色档案自行选定';

    // v0.14.94 bookend user 场景描述（与 buildPostCommandOOC 同思路）
    // 群聊生图协议有几千字，AI 容易丢失 user 场景重点
    const sceneBlock = scene ? `‼️ user 这次在群聊「${groupName}」点击的实时生图场景：
=== user 场景 ===
${scene}
=== 完 ===

` : '';

    const baseHeader = `${sceneBlock}**【实时群聊生图指令·最高优先级·覆盖格式/章节预设】**
本消息是 user 在手机群聊「${groupName}」里点击的实时生图命令。
群成员：${allMembers}
当前时间：${t}
override：字数/文体/章节连贯性 → 不适用。
保留：角色性格 / 关系 / 当前剧情。

输出格式严格按系统提示中的 PHONE / GMSG / pic 标签语法。GROUP 属性**必须**写 "${groupName}"，TIME 属性**必须**写 "${t}"。块外一字不写。`;

    if (mode === 'selfie') {
        // 模式 ① 单人自拍
        return `${baseHeader}

任务：让 ${targets} 在群里发一张自拍。
${sceneLine}

要求：
- 输出 1 条 GMSG，FROM="${targets}"，内含 pic 标签（pic prompt 严格按系统提示中的 NSFW 11 维度铁律 + 姿势组合一致性铁律 + 场景细节铁律）
- 可选：再追加 1-2 条其他成员的 GMSG（评价/调侃/起哄），让群里有真实群聊感
- 至少 2 个不同 FROM`;
    }

    if (mode === 'group_photo') {
        // 模式 ② 全员合影 (1-3 人)
        return `${baseHeader}

任务：${targets} 这 ${targetMembers.length} 个人在群里发一张合影。
${sceneLine}

要求：
- 输出 1 条 GMSG，FROM="${targetMembers[0]}"（由 ta 发出），内含 pic 标签
- pic 标签**必须**带 SUBJECTS 属性：SUBJECTS="${targets}"（系统据此调每个角色的外貌锚点）
- pic prompt 主体写 "${targetMembers.length === 2 ? '2girls' : targetMembers.length === 3 ? '3girls' : '1girl'}, group photo, looking at viewer"（性别根据成员真实性别调整 1boy/2girls 等组合）
- pic prompt 不要写每个角色具体外貌（系统会自动按 SUBJECTS 拼接每人核心 anchor），只写场景/姿势/构图
- 追加 ${Math.min(targetMembers.length - 1, 3)} 条其他参与成员的 GMSG，每人对合影发 1 句评价/感叹（不同口癖、不同视角）
- 至少 ${Math.min(targetMembers.length, 3)} 个不同 FROM`;
    }

    if (mode === 'ffm' || mode === 'mmf') {
        // 模式 ⑥ 多女一男 / ⑦ 多男一女：画面是插件从姿势库里定好的，模型只管谁发、配什么话、别人怎么起哄
        const n = shots.length || 3;
        const list = shots.map((z, i) => `第 ${i + 1} 张：${z}`).join('\n');
        const what = mode === 'ffm'
            ? `${targets} 这 ${targetMembers.length} 个人一起伺候 user，一边做一边拍，把照片发到群里。照片里的男人就是 user（第一人称，他的脸不入镜）。`
            : `${targetMembers[0]} 被几个男人一起弄，拍下来的照片发到群里。照片里的男人是谁照 user 的场景描述来；他没说就是别的男人，脸都不入镜。`;
        return `${baseHeader}

任务：${what}
${sceneLine}

一共 ${n} 张照片，画面已经定好（先后就是这个顺序）：
${list}

要求：
- 输出 ${n} 条带照片的 GMSG，按上面的顺序一张一条；FROM ${mode === 'ffm' ? `在 ${targets} 之间轮着来` : `都是 "${targetMembers[0]}"`}。
- 每条里写一个 <pic prompt="…"/>：prompt 里只写这张照片是在哪儿拍的、什么光线，三五个英文 tag（比如 bedroom, night, dim light）；人、姿势、衣服都不写，也不写 SUBJECTS——照片由系统按定好的画面配。
- 每条照片前面配她发这张时打的字：她${mode === 'ffm' ? '们' : ''}是一边被干一边拍、一边发的，字照最后"群里这一回合有露骨照片的时候"那一段写成淫叫，跟那一张的画面对得上（含着的、正被插着的、刚射完的各是各的叫法）；她是照 user 的吩咐发的，不推脱、不拿别的照片顶替。
- 照片之间和之后，穿插群里别的成员的文字 GMSG（不带 pic）：看了照片起哄、吃味、损她、问细节、替她脸红，各人照各人的性子和彼此的关系，${Math.max(2, Math.min(5, memberNames.length))} 条上下。
- 所有 GMSG 的 FROM 都必须是群成员里的名字。`;
    }

    if (mode === 'paired_group_photo') {
        // 模式 ⑤ 4-6 人分组合照（自动 2 人一组）
        const pairs = [];
        for (let i = 0; i < targetMembers.length; i += 2) {
            pairs.push(targetMembers.slice(i, i + 2));
        }
        const pairsDesc = pairs.map((p, i) => `第 ${i + 1} 组：${p.join('+')}`).join('；');
        return `${baseHeader}

任务：${targets} 这 ${targetMembers.length} 个人**两两分组**合影（人多无法同框）。
分组：${pairsDesc}
${sceneLine}

要求：
- 输出 ${pairs.length} 条 GMSG，每条由该组某个成员发出，内含 pic 标签
- 每个 pic 必须带 SUBJECTS 属性声明该组成员（如第一条 SUBJECTS="${pairs[0]?.join(',') || ''}"）
- pic prompt 写 "2girls/2boys/1boy 1girl, group photo, ..." + 场景姿势
- pic prompt 不写具体外貌（系统按 SUBJECTS 自动拼接 anchor）
- 每组配 1-2 条其他成员评价
- 至少 ${pairs.length + 1} 个不同 FROM`;
    }

    if (mode === 'one_post_others_comment') {
        // 模式 ③ 一发多评
        const poster = targetMembers[0];
        const commenters = targetMembers.slice(1);
        return `${baseHeader}

任务：${poster} 在群里发一张图，其他人 (${commenters.join('、')}) 评价。
${sceneLine}

要求：
- 第 1 条 GMSG，FROM="${poster}"，内含 pic 标签（${poster} 的自拍/场景图，按 NSFW 11 维度 + 姿势组合 + 场景细节铁律）
- 接下来 ${commenters.length} 条 GMSG，每条 FROM 是不同成员，对 ${poster} 的图发表评论/调侃/嫉妒/羡慕
- 每个评论必须按该成员档案的口癖/性格写
- 共 ${commenters.length + 1} 条 GMSG，${commenters.length + 1} 个不同 FROM`;
    }

    if (mode === 'each_own_scene') {
        // 模式 ④ 各自不同场景
        return `${baseHeader}

任务：${targets} 这 ${targetMembers.length} 个人各自在自己当前所在的场景发一张图（每人不同场景）。
${sceneLine}

要求：
- 输出 ${targetMembers.length} 条 GMSG，每条由不同 FROM 发，每条内含 pic 标签
- 每个 pic 主体只有该成员（1girl 或 1boy）+ 该成员当前所在场景 + 当前在做的事
- pic prompt 严格按 NSFW 11 维度 + 姿势组合 + 场景细节铁律
- 场景由你按各成员当前剧情/性格/职业/作息合理推测（例：上班族在办公室，学生在教室，主妇在厨房等）
- 共 ${targetMembers.length} 条 GMSG，${targetMembers.length} 个不同 FROM`;
    }

    return baseHeader; // 未知 mode 兜底
}

// Sanitize OOC for embedding in <Request: ...> tag (mochi technique).
export function makeRequestSafe(raw) {
    let t = String(raw || '');
    t = t
        .replace(/\{\{user\}\}/gi, '用户')
        .replace(/[\[\]【】\{\}<>「」『』]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    // 落单的半个字符（被截成两半的表情符号）去掉：手机酒馆的后端收到它会一直不返回（见 text-safe.js）
    return t.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
}

export function nowHHMM() {
    // v27-T：故事时间（眼下开着的聊天），不跟现实走
    return clockHHMM(clockCs());
}

// ─────────────────────────────────────────────────────────────────────────
// v0.14.24 单轨化 — 在 onPromptReady 阶段清洗预设里的格式/字数/扩写冲突 token。
// 用户决策：插件启用 = 全局强制 PHONE 块。预设的 <输出模板>/<正文>/字数/扩写
// 等指令会和我们的协议直接冲突，靠 prompt 描述说"覆盖"不够稳，从代码层直接剥
// 出冲突 token（在 chat 数组上原地修改），让 AI 看不到这些指令。
//
// 范围：仅剥**直接冲突**的 token（格式/字数/扩写）；不动 NSFW 写作指引、人物
// 分析、世界观构建、jailbreak 等内容（这些在 PHONE 块内仍有用）。
//
// 安全性：strip 后**再 push 协议**，所以协议本身免疫。OOC 内容已经过
// makeRequestSafe 剥光 < > { }，本函数对 OOC 也透明。
// ─────────────────────────────────────────────────────────────────────────
export function stripConflictingPresetTokens(content) {
    if (!content || typeof content !== 'string') return content;
    return content
        // 1) <输出模板>...</输出模板> 整块删除（格式姬注入）
        .replace(/<输出模板>[\s\S]*?<\/输出模板>/g, '')
        // 2) <正文> / </正文> 单标签删除（保留中间内容）
        .replace(/<\/?正文>/g, '')
        // 3) 字数硬性要求（"正文不少于 1000 字"、"必须超过 X 字" 等）
        .replace(/(?:正文)?字数(?:不?得?(?:少|大)于|必须超过)\s*\d+\s*字[^\n]*/g, '')
        // 4) 起句的"不少于 X 字"
        .replace(/^\s*不少于\s*\d+\s*字[^\n]*$/gm, '')
        // 5) 扩写任务定义
        .replace(/本轮回复是扩写任务[^\n]*/g, '')
        // 6) "必须以...作为正文结尾"
        .replace(/必须以.*?作为正文结尾[^\n]*/g, '')
        // 7-8) v0.14.83 加强：触发词 inline 也要剥（不只独立行）
        //      原 ^...$/gm 只匹配独立成行的，预设把它们 inline 在长 prompt 末尾就漏网 →
        //      AI 看到 "正式开始本次任务" 就当成实际指令，把 user 消息当成"任务描述"忽略
        .replace(/正式开始本次任务/g, '')
        .replace(/请正式开始本次任务/g, '')
        .replace(/(?:^|[\s。;；])正文开始(?=[\s。;；]|$)/g, '$1')
        .replace(/(?:^|[\s。;；])开始任务(?=[\s。;；]|$)/g, '$1')
        .replace(/(?:^|[\s。;；])现在开始(?=[\s。;；]|$)/g, '$1')
        // 9) <最新互动>...</最新互动> 拆 wrapper（保留内部用户消息内容）
        .replace(/<最新互动>([\s\S]*?)<\/最新互动>/g, '$1')
        // 10) "请严格按照以下模板输出 response" 类格式指令
        .replace(/请严格按照以下模板输出response[^\n]*/g, '');
}
