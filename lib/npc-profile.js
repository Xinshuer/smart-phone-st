// 聊天里出现一个不在通讯录里的新人（长辈介绍一个人、他叫她去找某种人）：模型写 <NPC_PROFILE> 给这个人的人设和长相，
// 插件存进这个聊天的陌生人锚（cs.strangerAnchors[名字]），同一回合配一张 SUBJECT="名字" 的照片，
// 气泡下面出"新认识 X · 一键保存"把她加进通讯录。
//
// 两个导出，签名定死（U4 的主动消息也调这两个）：
//   npcProfileRules()                         → 字符串：NPC_PROFILE 的格式和必填字段（protocol.js 的 buildProtocolPrompt 也用这一份）
//   saveNpcProfiles(chatId, profiles, { quiet, pics }) → 存下来的名字数组。profiles 是 protocol.js extractNpcProfiles 的结果；
//       跟通讯录、群成员重名的跳过；人设文字栏缺了照样存（缺哪栏记在 validation.missingText）；
//       视觉档案拼不出长相的，从 pics（可不给：同一回合的消息 [{subject, from, pic}]）里她那张照片的 tag 挑长相，还挑不出才跳过。
//       存进 cs.strangerAnchors（字段 { kind, core, profile, worldbook, picTagSource }）。quiet = true 不弹提示（后台写的消息用）。
//   另有 lookFromPicTag(picTag) → 照片 tag 里长相的那几个（v28-U5）。

import * as State from './state.js';

function toast(kind, ...a) {
    try { globalThis.toastr?.[kind]?.(...a); } catch { /* 没有界面 */ }
}

export { npcProfileRules } from './npc-profile-rules.js';

// 长相那几类 tag（头发、眼睛、肤色、身材、年龄、种族、脸上的东西）。模型没写视觉档案表、只在照片的 tag 里写了长相时，从照片里挑这几类当她的长相。
const LOOK_TAG = /(?<![a-z])(hair|ponytail|twintails|braid|bangs|bun|bob cut|hime cut|eyes|skin|tan|tanned|freckles|mole|glasses|lips|makeup|lipstick|breasts|body|figure|waist|hips|thighs|legs|tall|petite|slim|slender|curvy|plump|chubby|muscular|athletic|toned|mature|milf|female|male|1girl|1boy|aged|old|young|asian|caucasian|european|latina|african|chinese|japanese|korean|russian|blonde|brunette|redhead)(?![a-z])/i;
const NOT_LOOK = /(?<![a-z])(looking|smile|smiling|standing|sitting|lying|holding|indoors|outdoors|room|office|street|from |pov|selfie|shot|view|photo|background|light|night|day)(?![a-z])/i;

/** 照片 tag 里挑出长相的那几个（最多 14 个）。挑不出返回 ''。 */
export function lookFromPicTag(picTag) {
    const prompt = (String(picTag || '').match(/\sprompt\s*=\s*"([^"]*)"/i) || [])[1] || '';
    const tags = prompt.split(',').map(t => t.trim().replace(/^\(+|\)+$/g, '').replace(/:[\d.]+$/, '')).filter(Boolean);
    const look = tags.filter(t => LOOK_TAG.test(t) && !NOT_LOOK.test(t) && !/^(solo|1girl|1boy)$/i.test(t));
    return [...new Set(look)].slice(0, 14).join(', ');
}

/**
 * @param {string} chatId
 * @param {Array<{name:string, kind:string, worldbook:string, profile:string, coreBooru:string, validation:{valid:boolean, missing:string[], missingText?:string[]}}>} profiles
 * @param {{quiet?: boolean, pics?: Array<{subject?:string, from?:string, pic?:string}>}} [opt]
 *   pics（可不给）：同一回合的消息。视觉档案没写成、拼不出长相的人，从 SUBJECT 是她（或她自己发的）那张照片的 tag 里挑长相，照样存。
 * @returns {string[]} 这一次存下来的名字
 */
export function saveNpcProfiles(chatId, profiles, { quiet = false, pics = [] } = {}) {
    const saved = [];
    if (!Array.isArray(profiles) || !profiles.length) return saved;
    const say = (kind, ...a) => { if (!quiet) toast(kind, ...a); };
    const existingContactNames = new Set((State.load().contacts || []).map(c => c.name));
    // 群成员名也排除
    const allMemberNames = new Set();
    for (const g of (State.load().groups || [])) {
        for (const m of (g.members || [])) {
            if (m.nameSnapshot) allMemberNames.add(m.nameSnapshot);
        }
    }
    for (const npc of profiles) {
        if (!npc?.name) continue;
        if (existingContactNames.has(npc.name)) {
            console.warn(`[smart-phone] NPC_PROFILE "${npc.name}" 跟现有联系人重名，跳过`);
            say('warning', `AI 引入的 NPC「${npc.name}」跟现有联系人重名，已忽略人设`);
            continue;
        }
        if (allMemberNames.has(npc.name)) {
            console.warn(`[smart-phone] NPC_PROFILE "${npc.name}" 跟群成员重名，跳过`);
            say('warning', `AI 引入的 NPC「${npc.name}」跟群成员重名，已忽略人设`);
            continue;
        }
        // v28-U5 视觉档案拼不出长相：从这一回合她的照片里挑。还是挑不出才不存（人设文字留在消息里，画第一张图时画图插件会照图记下她的长相）
        let core = npc.validation?.valid ? (npc.coreBooru || '') : '';
        if (!core) {
            const hers = (Array.isArray(pics) ? pics : []).find(m => m?.pic && (m.subject === npc.name || (!m.subject && m.from === npc.name)));
            core = hers ? lookFromPicTag(hers.pic) : '';
            if (core) console.log(`[smart-phone] NPC_PROFILE "${npc.name}" 视觉档案没写成（${(npc.validation?.missing || []).join(', ')}），长相从她的照片里挑：${core}`);
        }
        if (!core) {
            console.warn(`[smart-phone] NPC_PROFILE "${npc.name}" 拼不出长相：${(npc.validation?.missing || []).join(', ')}`);
            say('warning', `「${npc.name}」的人设里没写长相，这次没记下她。等她的照片画出来，会照照片记下她的长相，再点"一键保存"。`, '', { timeOut: 8000 });
            continue;
        }
        if (npc.validation?.missingText?.length) console.log(`[smart-phone] NPC_PROFILE "${npc.name}" 人设少了：${npc.validation.missingText.join('、')}（照样存）`);
        State.saveStrangerAnchor(chatId, npc.name, {
            kind: npc.kind,
            core,
            profile: npc.profile,
            worldbook: npc.worldbook,
            picTagSource: String(npc.profile || '').slice(0, 200),
        });
        saved.push(npc.name);
        console.log(`[smart-phone] NPC_PROFILE 已缓存: ${npc.name} (${npc.kind})`);
    }
    if (saved.length > 0) {
        say('success', `新认识了 ${saved.join('、')}，人设和长相记下了。聊天里点她下面的"一键保存"就加进通讯录。`, '新人物', { timeOut: 6000 });
    }
    return saved;
}
