// Persistent state for the phone, stored under extension_settings.smartPhone.
// Lives across chats; keyed by chat id where appropriate.

import { extension_settings } from '../../../../extensions.js';
import { saveSettingsDebounced, saveSettings } from '../../../../../script.js';
import * as PhotoProv from './photo-prov.js';   // 0.26 照片的来历（代理 G）
import { stamp as clockStamp } from './clock.js';   // 0.26 故事时间（代理 T）：收进来的消息、帖子没记 stamp 的补上

const KEY = 'smartPhone';

export const defaults = {
    enabled: true,
    floatPosition: { x: null, y: null },
    minimized: false,
    activeApp: 'messages',

    // Per-character contacts (chat-scoped state lives in chats[chatId])
    contacts: [], // {id, name, avatar, note, anchor:{prompt,seed,locked}}

    // v0.14.0 群聊：成员用 contactId 而非 name 引用，避免重命名/同名 bug。
    // members[].nameSnapshot 仅作"已删成员历史显示"兜底，正常按 contactId 解析。
    groups: [], // [{ id:'grp_xxx', name, members:[{contactId, nameSnapshot}], sourceBook:[], note, createdAt, deletedAt? }]

    // Per-chat rolling state
    chats: {}, // {[chatId]: {threads: {[contactName]: msgs[]}, groupThreads: {[groupId]: msgs[]}, xhs:[], forum:[], moments:[]}}

    // Worldbook settings
    worldbook: {
        importedEntries: [], // [{uid, name, type:'character'|'lore', enabled}]
        autoClassify: true,
    },

    // Lore entries injected as world-setting context into XHS / forum AI generation
    worldContext: [], // [{uid, bookName, name}]

    // Independent phone API (OpenAI-compatible). Used to generate phone YAML
    // separately from the main chat AI. mochi-phone style.
    api: {
        url: '',          // e.g. https://api.deepseek.com/v1
        key: '',          // Bearer token
        model: '',        // e.g. deepseek-chat
        triggerMode: 'auto', // 'auto' = call after every main AI reply; 'manual' = only on button press
        // When true, route ALL phone-side AI calls (XHS comments, forum replies, moments,
        // stranger feeds, etc.) through ST's main chat pipeline via generateQuietPrompt.
        // Benefit: the user's main preset (e.g. 夏瑾 with JailbreakPrompt) applies → NSFW
        // posts/comments work without DeepSeek refusing. Cost: uses main API quota.
        useMainPreset: false,
        // 0.21.0 手机里的内容（短信、群聊、帖子、评论）用插件自己的一套提示词，不带写正文的预设。
        // 没有这一项（老设置）按开着算。
        ownPrompt: true,
    },

    // Image generation
    // v0.8.0 大瘦身：只剩 wai_anihentai (anime) + asian_realism (写实) 两个模型
    imageGen: {
        backend: 'comfyui', // comfyui | st-native | smart-image-gen
        comfyuiUrl: 'http://127.0.0.1:8188',
        comfyuiUrlMobile: '', // LAN IP for phone access; empty = fall back to comfyuiUrl
        currentModel: 'wai_anihentai', // wai_anihentai | asian_realism
        // v0.14.49 双 Pass 出图加速：
        //   Pass 1 (主 AI) 用 <pic/> 占位符替代完整 <pic prompt="..."/>，输出 token 砍半 → 主消息更快
        //   Pass 2 (plugin 后台 generateQuietPrompt) 给每个占位符单独生成 booru prompt
        //   预期：0 图聊天 ~65% 加速，含图聊天 ~40-55% 加速
        splitPicGen: false,
    },
};

export function load() {
    if (!extension_settings[KEY]) {
        extension_settings[KEY] = structuredClone(defaults);
    }
    const s = extension_settings[KEY];
    // Merge missing keys from defaults (forward-compat)
    for (const k of Object.keys(defaults)) {
        if (s[k] === undefined) s[k] = structuredClone(defaults[k]);
    }
    // v0.8.0 大瘦身：迁移用户可能保存的已删模型 → wai_anihentai
    // v0.10.1 新增 unholy_desire + diving_illustrious 两个 anime 模型
    // v0.14.19 新增 lustify_v8 (写实 NSFW 旗舰) + nova_asian_il (Illustrious 亚洲写实)
    // v0.14.45 新增 nova_orange_xl (Illustrious 美学高清)
    const VALID_MODELS = ['wai_anihentai', 'asian_realism', 'unholy_desire', 'lustify_v8', 'nova_asian_il', 'nova_orange_xl', 'zenitt_anima', 'atomico_anima', 'clmd_anime_moss', 'real_auto'];
    // 存着的模型已经不在了（删掉的模型）：换成默认的 Nova Orange
    if (s.imageGen && !VALID_MODELS.includes(s.imageGen.currentModel)) {
        s.imageGen.currentModel = 'nova_orange_xl';
    }
    return s;
}

export function save() {
    saveSettingsDebounced();
}

export function getChatState(chatId) {
    const s = load();
    if (!s.chats[chatId]) {
        s.chats[chatId] = { threads: {}, groupThreads: {}, activeChats: [], strangerAnchors: {}, xhs: [], forum: [], moments: [] };
    }
    // forward-compat: ensure all fields exist (for chats persisted before xhs/moments/groups fields added)
    const cs = s.chats[chatId];
    if (!cs.threads || typeof cs.threads !== 'object') cs.threads = {};
    if (!cs.groupThreads || typeof cs.groupThreads !== 'object') cs.groupThreads = {};
    // v0.14.2 activeChats：用户主动开启的单聊列表（微信式行为）
    // 老数据迁移：首次见到没 activeChats 字段时，把所有非空 threads 自动加入
    if (!Array.isArray(cs.activeChats)) {
        cs.activeChats = Object.keys(cs.threads).filter(name => Array.isArray(cs.threads[name]) && cs.threads[name].length > 0);
    }
    // v0.14.8 strangerAnchors：剧情中出现的临时 NPC 视觉锚点池（chat-scoped）
    // key = NPC name, value = { kind, core, firstSeen, appearCount, picTagSource }
    if (!cs.strangerAnchors || typeof cs.strangerAnchors !== 'object') cs.strangerAnchors = {};
    if (!Array.isArray(cs.xhs)) cs.xhs = [];
    if (!Array.isArray(cs.forum)) cs.forum = [];
    if (!Array.isArray(cs.moments)) cs.moments = [];
    // v0.14.47 picTag → imageUrl 持久化映射。修"退出 ST 重进后图片重新生成"bug —
    // 之前 picUrlCache 仅模块内存，页面刷新丢失。改持久化到 chat state（走 ST settings 自动存）。
    if (!cs.picUrls || typeof cs.picUrls !== 'object') cs.picUrls = {};
    return cs;
}

// v0.14.47 持久化生成的 pic URL（chat-scoped）— 防退出 ST 重进时重新出图
// key = 完整 picTag 字符串（含 prompt 属性），value = ComfyUI 返回的 imageUrl
// reroll / regenerate 时调 deletePicUrl 清掉对应 entry
// v0.14.48 fix：用 saveSettings（immediate）替代 saveSettingsDebounced，防 user 在
// debounce 窗口内刷新 → 保存没 fire → 重新出图。pic URL 关键持久化数据不能等 debounce。
export function setPicUrl(chatId, picTag, url) {
    if (!picTag || !url) return;
    const cs = getChatState(chatId);
    cs.picUrls[picTag] = url;
    // 0.26 这张图的来历：这一刻的故事时间、它在哪个对话或哪一帖里出生（lib/photo-prov.js，代理 G）
    PhotoProv.onDrawn(cs, picTag, url);
    // 立即 flush，不等 debounce
    saveSettings();
}

// 0.26 照片来历要查联系人、查群（lib/photo-prov.js 不 import 酒馆的东西，从这里给它）
PhotoProv.configure({
    contact: (name) => findContact(name) || null,
    group: (id) => { const g = findGroup(id); return g ? { name: g.name || '', members: (g.members || []).map(m => m.nameSnapshot).filter(Boolean) } : null; },
});

export function getPicUrl(chatId, picTag) {
    if (!picTag) return null;
    const cs = getChatState(chatId);
    return cs.picUrls[picTag] || null;
}

export function deletePicUrl(chatId, picTag) {
    if (!picTag) return;
    const cs = getChatState(chatId);
    if (cs.picUrls[picTag]) {
        delete cs.picUrls[picTag];
        save();
    }
}

// 批量清理：handleReroll/handleRerollAsDifferentNpc 弹掉消息时一次性删掉对应 picUrls
export function deletePicUrlsBatch(chatId, picTags) {
    if (!Array.isArray(picTags) || !picTags.length) return;
    const cs = getChatState(chatId);
    let changed = false;
    for (const tag of picTags) {
        if (cs.picUrls[tag]) {
            delete cs.picUrls[tag];
            changed = true;
        }
    }
    if (changed) save();
}

// v0.14.78 把 ComfyUI 返回的 URL 写回 feed post，让下次 render 直接 <img>，
// 跳过 slot+triggerPicSlots 全套（修"退出帖子再进同一个帖子生成新图"bug）。
// idx=0 = 单图覆盖 post.pic / 多图替换对应 index。
// resolvedFromPic 标记区分"自动写回"vs"user 上传"，reroll 时只清自动写回的。
export function attachFeedPostImage(chatId, platform, postId, idx, url) {
    if (!platform || !postId || !url) return;
    const cs = getChatState(chatId);
    let arr;
    if (platform === 'xhs') arr = cs.xhs;
    else if (platform === 'moments') arr = cs.moments;
    else if (platform === 'forum') arr = cs.forum;
    else if (platform === 'dark') arr = cs.darkForum;
    if (!Array.isArray(arr)) return;
    const post = arr.find((p) => p.id === postId);
    if (!post) return;
    // 如果 post 已经是 user 上传 / 命令附图（多张 URL），不动；只在没 images 或自动写回模式下设置
    if (Array.isArray(post.images) && post.images.length > 0 && !post.resolvedFromPic) return;
    if (!Array.isArray(post.images)) post.images = [];
    post.images[idx] = url;
    post.resolvedFromPic = true;
    saveSettingsDebounced();
}

// 配套 reroll：picTag 对应的"自动写回 post.images"清掉，让下次 render 走 slot 重生成
export function detachFeedPostImageByPic(chatId, picTag) {
    if (!picTag) return;
    const cs = getChatState(chatId);
    let changed = false;
    for (const platform of ['xhs', 'moments', 'forum']) {
        const arr = cs[platform];
        if (!Array.isArray(arr)) continue;
        for (const post of arr) {
            if (post.resolvedFromPic && post.pic === picTag) {
                delete post.images;
                delete post.resolvedFromPic;
                changed = true;
            }
        }
    }
    if (changed) save();
}

export function appendMessages(chatId, messages) {
    if (!Array.isArray(messages) || messages.length === 0) return;
    const cs = getChatState(chatId);
    for (const m of messages) if (m && m.stamp == null) m.stamp = clockStamp(cs);   // v27-T
    for (const m of messages) {
        const thread = m.from || '未知';
        if (!cs.threads[thread]) cs.threads[thread] = [];
        cs.threads[thread].push(m);
    }
    save();
}

export function appendForum(chatId, posts) {
    if (!Array.isArray(posts) || posts.length === 0) return;
    const cs = getChatState(chatId);
    for (const p of posts) if (p && p.stamp == null) p.stamp = clockStamp(cs);   // v27-T
    cs.forum.push(...posts);
    if (cs.forum.length > 200) cs.forum.splice(0, cs.forum.length - 200);
    save();
}

export function appendXhs(chatId, posts) {
    if (!Array.isArray(posts) || posts.length === 0) return;
    const cs = getChatState(chatId);
    for (const p of posts) if (p && p.stamp == null) p.stamp = clockStamp(cs);   // v27-T
    cs.xhs.push(...posts);
    if (cs.xhs.length > 200) cs.xhs.splice(0, cs.xhs.length - 200);
    save();
}

export function appendMoments(chatId, items) {
    if (!Array.isArray(items) || items.length === 0) return;
    const cs = getChatState(chatId);
    for (const p of items) if (p && p.stamp == null) p.stamp = clockStamp(cs);   // v27-T
    cs.moments.push(...items);
    if (cs.moments.length > 200) cs.moments.splice(0, cs.moments.length - 200);
    save();
}

export function clearXhs(chatId) {
    const cs = getChatState(chatId);
    cs.xhs = [];
    save();
}

export function clearForum(chatId) {
    const cs = getChatState(chatId);
    cs.forum = [];
    save();
}

export function clearMoments(chatId) {
    const cs = getChatState(chatId);
    cs.moments = [];
    save();
}

export function findXhsPost(chatId, postId) {
    const cs = getChatState(chatId);
    return (cs.xhs || []).find((p) => p.id === postId);
}

export function findForumPost(chatId, postId) {
    const cs = getChatState(chatId);
    return (cs.forum || []).find((p) => p.id === postId);
}

export function appendForumReplies(chatId, postId, replies) {
    const cs = getChatState(chatId);
    const post = (cs.forum || []).find((p) => p.id === postId);
    if (!post) return;
    if (!Array.isArray(post.replies)) post.replies = [];
    post.replies.push(...replies);
    save();
}

export function findMomentsPost(chatId, postId) {
    const cs = getChatState(chatId);
    return (cs.moments || []).find((p) => p.id === postId);
}

export function appendMomentsComment(chatId, postId, comments) {
    const cs = getChatState(chatId);
    const post = (cs.moments || []).find((p) => p.id === postId);
    if (!post) return;
    if (!Array.isArray(post.comments)) post.comments = [];
    post.comments.push(...(Array.isArray(comments) ? comments : [comments]));
    save();
}

export function toggleMomentsLike(chatId, postId) {
    const cs = getChatState(chatId);
    const post = (cs.moments || []).find((p) => p.id === postId);
    if (!post) return false;
    post.likedByUser = !post.likedByUser;
    post.likes = Math.max(0, (post.likes || 0) + (post.likedByUser ? 1 : -1));
    save();
    return post.likedByUser;
}

export function findContact(name) {
    const s = load();
    return s.contacts.find((c) => c.name === name);
}

// v0.14.41 跨 thread 上下文 — 给 SMS OOC 注入"其他联系人最近提到 targetName 的对话"
// 解决"联系人之间无互通"问题：用户跟 A 聊了关于 B 的事，去找 B 时 B 不知道。
// 扫所有联系人的 thread（除 targetName 自己），找最近 N 小时内提到 targetName 的 SMS。
// 限制：仅扫私聊 thread（threads，不含 groupThreads），结果按 freshness 排序，
// 每 thread 最多取 N 条，全局总 cap M 条避免 token 撑爆。
export function findCrossThreadMentions(chatId, targetName, { hoursWindow = 24, perThreadMax = 3, totalMax = 8 } = {}) {
    if (!targetName) return [];
    const cs = getChatState(chatId);
    const threads = cs.threads || {};
    const cutoffMs = Date.now() - hoursWindow * 3600 * 1000;
    const results = [];
    for (const [threadName, msgs] of Object.entries(threads)) {
        if (threadName === targetName) continue; // 跳过 target 自己的 thread
        if (!Array.isArray(msgs) || msgs.length === 0) continue;
        const matched = [];
        for (let i = msgs.length - 1; i >= 0 && matched.length < perThreadMax; i--) {
            const msg = msgs[i];
            if (!msg || !msg.content) continue;
            // 时间窗口（msg 没存绝对 timestamp，用倒序近 X 条作近似）
            if (i < msgs.length - 30) break; // 单 thread 最多回扫 30 条
            // 内容含 targetName（用全名 + 别名容错：包含 substring 或 substring 包含）
            const contentLow = String(msg.content);
            if (!contentLow.includes(targetName)
                && !targetName.split(/[·\s]/).some(part => part.length >= 2 && contentLow.includes(part))) continue;
            matched.unshift({
                threadName,
                from: msg.from || threadName,
                content: contentLow.slice(0, 200),
                time: msg.time || '',
                me: !!msg.me,
            });
        }
        results.push(...matched);
    }
    // 全局裁剪：保留最近的 totalMax 条
    return results.slice(-totalMax);
}

export function upsertContact(contact) {
    const s = load();
    const i = s.contacts.findIndex((c) => c.name === contact.name);
    if (i >= 0) Object.assign(s.contacts[i], contact);
    else s.contacts.push({ id: cryptoRandomId(), ...contact });
    save();
}

export function removeContact(name) {
    const s = load();
    s.contacts = s.contacts.filter((c) => c.name !== name);
    save();
}

// v0.14.28 联系人自动 resync：当世界书条目内容修改后，比对 sourceHash 刷新派生字段。
// 调用方传入 resyncFn（来自 worldbook.js 的 resyncContactsFromActiveBooks），
// state.js 仅负责加载/保存，避免循环 import。
export async function resyncContacts(resyncFn) {
    if (typeof resyncFn !== 'function') return { backfilled: 0, updated: 0, unchanged: 0, missing: 0 };
    const s = load();
    const result = await resyncFn(s.contacts);
    // backfill 也会改 sourceHash/note/rawContent，需要持久化
    if ((result.updated > 0) || (result.backfilled > 0)) save();
    return result;
}

function cryptoRandomId() {
    return 'c_' + Math.random().toString(36).slice(2, 10);
}

// ─────────────────────────────────────────────────────────────────────────
// v0.14.0 群聊数据层 — members 用 contactId 引用 + nameSnapshot 兜底
// ─────────────────────────────────────────────────────────────────────────

export function findContactById(contactId) {
    if (!contactId) return null;
    const s = load();
    return s.contacts.find((c) => c.id === contactId) || null;
}

export function findGroup(groupId) {
    if (!groupId) return null;
    const s = load();
    return (s.groups || []).find((g) => g.id === groupId) || null;
}

export function getActiveGroups() {
    const s = load();
    return (s.groups || []).filter((g) => !g.deletedAt);
}

// 创建群聊。强制 ≥2 个成员；name 必填（UI 层校验）。
export function createGroup({ name, memberContactIds, sourceBook = [], note = '' }) {
    if (!name || !Array.isArray(memberContactIds) || memberContactIds.length < 2) {
        throw new Error('群聊创建失败：群名必填，成员至少 2 人');
    }
    const s = load();
    const id = 'grp_' + Math.random().toString(36).slice(2, 10);
    // members 用 contactId 引用；nameSnapshot 仅作已删成员历史显示兜底
    const members = memberContactIds.map((cid) => {
        const c = s.contacts.find((x) => x.id === cid);
        return { contactId: cid, nameSnapshot: c?.name || '已删除成员' };
    });
    if (!Array.isArray(s.groups)) s.groups = [];
    s.groups.push({
        id, name, members, sourceBook, note,
        createdAt: Date.now(),
    });
    save();
    return id;
}

export function updateGroup(groupId, patch) {
    const s = load();
    const g = (s.groups || []).find((x) => x.id === groupId);
    if (!g) return false;
    Object.assign(g, patch);
    save();
    return true;
}

// 软删除：30 天后清理。立即删除时清掉 groupThreads。
export function softDeleteGroup(groupId) {
    const s = load();
    const g = (s.groups || []).find((x) => x.id === groupId);
    if (!g) return false;
    g.deletedAt = Date.now();
    save();
    return true;
}

export function restoreGroup(groupId) {
    const s = load();
    const g = (s.groups || []).find((x) => x.id === groupId);
    if (!g) return false;
    delete g.deletedAt;
    save();
    return true;
}

export function permanentlyDeleteGroup(groupId) {
    const s = load();
    s.groups = (s.groups || []).filter((g) => g.id !== groupId);
    // 同步清掉所有 chats 里关联的 groupThreads + 对应 picUrls（v0.14.47 audit fix 防孤儿）
    for (const chatId of Object.keys(s.chats || {})) {
        const cs = s.chats[chatId];
        if (cs.groupThreads && cs.groupThreads[groupId]) {
            const picsToDelete = (cs.groupThreads[groupId] || [])
                .filter(m => m && m.pic)
                .map(m => m.pic);
            if (cs.picUrls) {
                for (const tag of picsToDelete) delete cs.picUrls[tag];
            }
            delete cs.groupThreads[groupId];
        }
    }
    save();
}

// 清理超过 30 天的软删群（启动时调用）
export function purgeExpiredDeletedGroups() {
    const s = load();
    const now = Date.now();
    const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
    const expired = (s.groups || []).filter((g) => g.deletedAt && (now - g.deletedAt) > THIRTY_DAYS);
    for (const g of expired) permanentlyDeleteGroup(g.id);
    return expired.length;
}

// ─────────────────────────────────────────────────────────────────────────
// v0.14.25 chat-state 孤儿清理 — 当用户从酒馆删除角色卡时，对应的 chats[chatId]
// 数据会留在 extension_settings 里。本组 API 让用户能看到所有存储的 chat state
// 并选择性清理（不主动删——避免误伤未当前打开的合法历史 chat）。
// ─────────────────────────────────────────────────────────────────────────
export function listAllChatStates() {
    const s = load();
    const chats = s.chats || {};
    const list = [];
    for (const [chatId, cs] of Object.entries(chats)) {
        const threadCount = Object.keys(cs.threads || {}).length;
        const groupThreadCount = Object.keys(cs.groupThreads || {}).length;
        const messageCount = Object.values(cs.threads || {}).reduce((a, msgs) => a + (msgs?.length || 0), 0);
        const groupMessageCount = Object.values(cs.groupThreads || {}).reduce((a, msgs) => a + (msgs?.length || 0), 0);
        const xhsCount = (cs.xhs || []).length;
        const forumCount = (cs.forum || []).length;
        const momentsCount = (cs.moments || []).length;
        const activeContacts = (cs.activeChats || []).length;
        const sizeBytes = JSON.stringify(cs).length;
        list.push({
            chatId,
            threadCount, groupThreadCount, messageCount, groupMessageCount,
            xhsCount, forumCount, momentsCount, activeContacts,
            sizeBytes,
        });
    }
    return list.sort((a, b) => b.sizeBytes - a.sizeBytes);
}

export function purgeChatStates(chatIds) {
    const s = load();
    if (!s.chats) return 0;
    let removed = 0;
    for (const id of chatIds) {
        if (s.chats[id]) {
            delete s.chats[id];
            removed++;
        }
    }
    save();
    return removed;
}

// 解析群成员：返回 [{contactId, nameSnapshot, contact, hasAnchor, isDeleted}]
// contact 为 null 时表示已删除（按 nameSnapshot 兜底显示，hasAnchor=false 不能合影）
export function resolveGroupMembers(group) {
    if (!group?.members) return [];
    const s = load();
    return group.members.map((m) => {
        const contact = s.contacts.find((c) => c.id === m.contactId) || null;
        return {
            contactId: m.contactId,
            nameSnapshot: contact?.name || m.nameSnapshot || '已删除成员',
            contact,
            hasAnchor: !!(contact?.anchor?.prompt),
            isDeleted: !contact,
        };
    });
}

// 群聊消息追加
export function appendGroupMessages(chatId, groupId, messages) {
    if (!Array.isArray(messages) || !messages.length) return;
    const cs = getChatState(chatId);
    if (!cs.groupThreads[groupId]) cs.groupThreads[groupId] = [];
    for (const m of messages) if (m && m.stamp == null) m.stamp = clockStamp(cs);   // v27-T
    cs.groupThreads[groupId].push(...messages);
    save();
}

export function popLastGroupNpcBatch(chatId, groupId) {
    const cs = getChatState(chatId);
    const thread = cs.groupThreads?.[groupId];
    if (!thread?.length) return [];
    const removed = [];
    while (thread.length > 0 && !thread[thread.length - 1].me) {
        removed.unshift(thread.pop());
    }
    if (removed.length) save();
    return removed;
}

/**
 * 0.19.0 把某一次回复收进手机的那批消息拿掉（每条上记着同一个 sid）。
 * 重新生成、滑动换一条时用：不拿掉的话旧的一份和新的一份都在手机里。
 * @returns {Array} 拿掉的短信、群消息（调用方顺手清它们的图）
 */
export function removeBatch(chatId, sid) {
    if (!sid) return [];
    const cs = getChatState(chatId);
    const removed = [];
    const sweep = (bag) => {
        for (const key of Object.keys(bag || {})) {
            const list = bag[key];
            if (!Array.isArray(list)) continue;
            const keep = list.filter(m => m?.sid !== sid);
            if (keep.length !== list.length) {
                removed.push(...list.filter(m => m?.sid === sid));
                bag[key] = keep;
            }
        }
    };
    sweep(cs.threads);
    sweep(cs.groupThreads);
    for (const key of ['moments', 'forum', 'xhs']) {
        if (!Array.isArray(cs[key])) continue;
        const keep = cs[key].filter(p => p?.sid !== sid);
        if (keep.length !== cs[key].length) { removed.push(...cs[key].filter(p => p?.sid === sid)); cs[key] = keep; }
    }
    if (removed.length) save();
    return removed;
}

export function popLastNpcBatch(chatId, threadName) {
    const cs = getChatState(chatId);
    const thread = cs.threads[threadName];
    if (!thread?.length) return [];
    const removed = [];
    while (thread.length > 0 && !thread[thread.length - 1].me) {
        removed.unshift(thread.pop());
    }
    if (removed.length) save();
    return removed;
}

// ─────────────────────────────────────────────────────────────────────────
// v0.14.2 activeChats helper — 微信式"主动开启聊天" 语义
// ─────────────────────────────────────────────────────────────────────────

// 把联系人加到聊天列表（重复加不重复）。返回是否新增。
export function activateChatThread(chatId, contactName) {
    if (!contactName) return false;
    const cs = getChatState(chatId);
    if (!cs.activeChats.includes(contactName)) {
        cs.activeChats.push(contactName);
        save();
        return true;
    }
    return false;
}

// 从聊天列表移除联系人 + 清空聊天历史（微信"删除该聊天"语义）。
// 联系人本身保留（在联系人 tab 仍可见，可重新开启聊天）。
export function deactivateChatThread(chatId, contactName) {
    if (!contactName) return false;
    const cs = getChatState(chatId);
    cs.activeChats = cs.activeChats.filter(n => n !== contactName);
    if (cs.threads[contactName]) {
        // v0.14.47 audit fix: 清掉该 thread 里所有消息绑定的 picUrls，避免孤儿 URL 永驻 state
        const picsToDelete = (cs.threads[contactName] || [])
            .filter(m => m && m.pic)
            .map(m => m.pic);
        for (const tag of picsToDelete) delete cs.picUrls[tag];
        delete cs.threads[contactName];
    }
    save();
    return true;
}

export function isChatThreadActive(chatId, contactName) {
    const cs = getChatState(chatId);
    return cs.activeChats.includes(contactName);
}

// ─────────────────────────────────────────────────────────────────────────
// v0.14.8 陌生人锚点 — 临时 NPC 视觉一致性
// 设计原则：
//   - chat-scoped (cs.strangerAnchors) 不跨 chat 污染
//   - name 作为 key（AI 协议按 name 复用）
//   - 用户手动管理（无自动清理；用户决策 #2）
//   - 升级为联系人时 contact 加 tempOrigin: true 标记，自动生成 (xhs/forum/moments)
//     的 fresh feed 排除，防止临时 NPC 反复出现（用户决策约束）
// ─────────────────────────────────────────────────────────────────────────

export function getStrangerAnchor(chatId, name) {
    if (!name) return null;
    const cs = getChatState(chatId);
    return cs.strangerAnchors[name] || null;
}

// v0.14.41 加 profile 字段（AI 通过 <NPC_PROFILE> 标签提供的结构化人设）+ worldbook
export function saveStrangerAnchor(chatId, name, { kind, core, picTagSource = '', profile = '', worldbook = '' }) {
    if (!name || !core) return false;
    const cs = getChatState(chatId);
    if (cs.strangerAnchors[name]) {
        // 已存在则只增加 appearCount（不覆盖 core）
        cs.strangerAnchors[name].appearCount = (cs.strangerAnchors[name].appearCount || 1) + 1;
        // 但如果新一次有 profile 而旧的没有，补上 profile（让 NPC_PROFILE 后到也能存上）
        if (profile && !cs.strangerAnchors[name].profile) {
            cs.strangerAnchors[name].profile = profile;
        }
        if (worldbook && !cs.strangerAnchors[name].worldbook) {
            cs.strangerAnchors[name].worldbook = worldbook;
        }
    } else {
        cs.strangerAnchors[name] = {
            kind: kind || 'fictional_female',
            core,
            firstSeen: Date.now(),
            appearCount: 1,
            picTagSource: (picTagSource || '').slice(0, 500),
            profile: profile || '',
            worldbook: worldbook || '',
        };
    }
    save();
    return true;
}

export function updateStrangerAnchor(chatId, name, patch) {
    const cs = getChatState(chatId);
    const s = cs.strangerAnchors[name];
    if (!s) return false;
    Object.assign(s, patch);
    save();
    return true;
}

export function removeStrangerAnchor(chatId, name) {
    const cs = getChatState(chatId);
    delete cs.strangerAnchors[name];
    save();
    return true;
}

export function incrementStrangerAppearCount(chatId, name) {
    const cs = getChatState(chatId);
    const s = cs.strangerAnchors[name];
    if (!s) return false;
    s.appearCount = (s.appearCount || 1) + 1;
    save();
    return true;
}

export function listStrangerAnchors(chatId) {
    const cs = getChatState(chatId);
    return Object.entries(cs.strangerAnchors || {})
        .map(([name, data]) => ({ name, ...data }))
        .sort((a, b) => (b.appearCount || 0) - (a.appearCount || 0)); // 按出现次数 DESC
}

// 升级陌生人为正式联系人。
// contact 加 tempOrigin: true 标记 → xhs/forum/moments 自动生成时排除（不主动让 ta 发帖）
// 仅当用户在聊天里主动 cue 该 NPC 时 AI 才会在 SMS/GMSG 里让 ta 出现
// 用户决策 #3：sourceBook 自动取当前激活世界书并集
export function promoteStrangerToContact(chatId, name, activeBookNames = []) {
    const cs = getChatState(chatId);
    const stranger = cs.strangerAnchors[name];
    if (!stranger) return false;
    const s = load();
    // 如果已有同名联系人，merge anchor 不重复创建
    const existing = s.contacts.find(c => c.name === name);
    if (existing) {
        // upsert：merge anchor.prompt
        if (!existing.anchor) existing.anchor = {};
        if (!existing.anchor.prompt) existing.anchor.prompt = stranger.core;
        existing.tempOrigin = true; // 标记仍是临时来源
    } else {
        // v0.14.41 stranger.profile（NPC_PROFILE 标签提供的完整人设）写入 contact.rawContent
        // 这样升级后的联系人有完整档案，sourceHash 也能算（联系人 anchor 同步路径可用）
        const rawContent = stranger.profile
            || `(从陌生人升级 · ${stranger.kind})\n外貌 booru：${stranger.core}\nPic 源：${(stranger.picTagSource || '').slice(0, 200)}`;
        // v0.14.42 升级时 anchor.sdPrompt 一起写入（让 ✨ 按钮立即可用），sdPrompt 含 QUALITY 头
        const QUALITY = 'masterpiece, best quality, highres, absurdres, intricate details';
        const sdPrompt = stranger.core ? `${QUALITY}, ${stranger.core}` : '';
        s.contacts.push({
            id: 'c_' + Math.random().toString(36).slice(2, 10),
            name,
            note: stranger.profile
                ? stranger.profile.split('\n').find(l => /^(?:身份|职业|来历)/.test(l))?.replace(/^[^：:]*[：:]\s*/, '').slice(0, 40) || `(${stranger.kind})`
                : `(从陌生人升级 · ${stranger.kind}) ${(stranger.picTagSource || '').slice(0, 60)}`,
            rawContent,
            sourceBook: Array.isArray(activeBookNames) && activeBookNames.length ? [...activeBookNames] : [],
            tempOrigin: true, // 关键：标记为临时来源 → 自动生成 (xhs/forum/moments fresh feed) 排除
            originStranger: name,
            originKind: stranger.kind, // v0.14.42 记 kind 让 prompt-builder 判 hetero 路径
            anchor: {
                prompt: stranger.core,
                sdPrompt,
                seed: null,
                locked: false,
            },
        });
    }
    delete cs.strangerAnchors[name];
    save();
    return true;
}

// World context entries for XHS / forum AI generation
export function getWorldContext() {
    return load().worldContext || [];
}

export function toggleWorldContext({ uid, bookName, name }) {
    const s = load();
    if (!Array.isArray(s.worldContext)) s.worldContext = [];
    const idx = s.worldContext.findIndex((e) => e.uid === uid && e.bookName === bookName);
    if (idx >= 0) {
        s.worldContext.splice(idx, 1);
    } else {
        s.worldContext.push({ uid, bookName, name });
    }
    save();
}

// ─────────────────────────────────────────────────────────────────────────
// v0.14.95 人设图按生图模型各存一套
//
// anchor.refs = { 模型id: { image, seed } }
// anchor.referenceImage / anchor.seed 始终是"当前模型"那一套，所以读头像、锁种子的地方都不用改。
// 切模型时把新模型那一套换上来（没有就空着，等用户点生成），别的模型的不动，切回去还在。
// ─────────────────────────────────────────────────────────────────────────

/**
 * 记下某个模型的人设图，并让它成为当前显示的那一张。
 * model 是"记在谁名下"的那个键：动漫模型就是模型 id；选的是"真人照片"时是实际画她的那个真人模型的 id
 * （亚裔的人和欧美的人用的不是同一个模型，在设置里把亚裔模型从 A 换成 B，只有亚裔的人要换一套）。
 */
export function setRefImage(anchor, model, image, seed, { show = true, face = null, locked = false } = {}) {
    if (!anchor.refs || typeof anchor.refs !== 'object') anchor.refs = {};
    // face：这张形象的脸型五官是按哪个数配的（没记的老数据就是种子）
    // locked：这张定没定下来。"定下来"是跟着这一张走的（0.22.2）：换了模型摆上来的是另一张，那一张定没定看它自己
    anchor.refs[model] = { image, seed: seed ?? null, ...(face == null ? {} : { face }), ...(locked ? { locked: true } : {}) };
    // show = false：这张是别的模型画的（画的时候用户已经切走了），只记在那个模型名下，不摆到眼前
    if (!show) return;
    anchor.referenceImage = image;
    anchor.seed = seed ?? null;
    anchor.refKey = model;
    anchor.locked = !!locked;
    if (face == null) delete anchor.face; else anchor.face = face;
}

/** 这个人的人设图全部作废（卡内容变了、或者用户清空）。"定下来"也一起解除：图都没了，没有东西可定。 */
export function clearRefImages(anchor) {
    if (!anchor) return false;
    const had = !!anchor.referenceImage || !!(anchor.refs && Object.keys(anchor.refs).length);
    anchor.referenceImage = null;
    anchor.locked = false;
    delete anchor.refs;
    delete anchor.face;
    delete anchor.refKey;
    return had;
}

/** 通讯录里每个人的形象档案（当前这份 + 同名的人在别的卡里存着的那份）挨个过一遍。 */
function eachAnchor(fn) {
    for (const c of (load().contacts || [])) {
        if (c.anchor) fn(c.anchor, c);
        for (const other of Object.values(c.cards || {})) if (other?.anchor) fn(other.anchor, c);
    }
    // v28-U8 他自己的形象（lib/self-look.js）：图被删了、老数据搬家也一样过一遍
    for (const e of Object.values(load().selfLooks || {})) if (e?.anchor) fn(e.anchor, { name: e.name || 'user', self: true });
}

/**
 * 老数据搬一次（0.22.2）："定下来"原来是一个人一个开关，不分模型。换了模型以后眼前没有图、开关还开着，
 * 界面上既没有"抽一张"也没有"解除"，人就卡住了。现在开关记在每一张图上。
 * 搬法：开关开着、哪张图上都还没记过的，算在她已有的每一张图上；眼前没有图的，开关关掉（图上记着，切回去还是定下来的）。
 */
export function migrateRefLocks() {
    let fixed = 0;
    eachAnchor((a) => {
        if (!a.locked) return;
        const refs = Object.values(a.refs || {}).filter(r => r && r.image);
        if (refs.length && !Object.values(a.refs).some(r => r && 'locked' in r)) for (const r of refs) r.locked = true;
        if (!a.referenceImage && !a.refs?.[a.refKey]?.lost) { a.locked = false; fixed++; }
    });
    if (fixed) save();
    return fixed;
}

/** 把眼前这张定下来 / 解除。 */
export function setRefLocked(anchor, on) {
    if (!anchor) return;
    anchor.locked = !!on;
    const r = anchor.refs?.[anchor.refKey];
    if (r) { if (on) r.locked = true; else delete r.locked; }
}

/**
 * 每个画图模型的人设图是隔离的（12-18 用户定）：图、种子、脸的配法、定没定下来，都只算在画它的那个模型名下。
 * 换了模型，摆上来的是新模型那一套——没抽过的就是空的、没定下来；切回去，原来那一套的图和定没定下来都原样还在。
 * 所以下面这几个"一键"只管眼前这个模型下的，别的模型下的一概不动。
 */

/** 一键解除：给出的这些人，眼前这个模型下定下来的形象全部解除（图不动；别的模型下定的不动）。返回解除了几个人。 */
export function unlockAllRefs(names = null) {
    const want = names ? new Set(names) : null;
    let n = 0;
    for (const c of (load().contacts || [])) {
        if (want && !want.has(c.name)) continue;
        if (!c.anchor?.locked) continue;
        setRefLocked(c.anchor, false);
        n++;
    }
    if (n) save();
    return n;
}

/**
 * 一键定下来：给出的这些人里，眼前摆着形象、还没定下来的，都把眼前这张定下来（跟点开她按"就用这张"一样）。
 * 只动眼前这张：没有形象的人、别的模型下抽的图、同名的人在别的卡里存着的那份都不动。返回定下来了几个人。
 */
export function lockAllRefs(names = null) {
    const want = names ? new Set(names) : null;
    let n = 0;
    for (const c of (load().contacts || [])) {
        if (want && !want.has(c.name)) continue;
        const a = c.anchor;
        if (!a || !a.referenceImage || a.locked) continue;
        setRefLocked(a, true);
        n++;
    }
    if (n) save();
    return n;
}

/** 列着的这些人里，眼前有形象、还没定下来的人名。 */
export function looseRefNames(names = null) {
    const want = names ? new Set(names) : null;
    return (load().contacts || []).filter(c => (!want || want.has(c.name)) && c.anchor?.referenceImage && !c.anchor.locked).map(c => c.name);
}

/** 眼前这个模型下，哪些人的形象是定下来的（图在电脑上被删了、等着照原样重画的也算）。 */
export function lockedRefNames(names = null) {
    const want = names ? new Set(names) : null;
    return (load().contacts || []).filter(c => (!want || want.has(c.name)) && c.anchor?.locked && (c.anchor.referenceImage || refIsLost(c.anchor))).map(c => c.name);
}

/**
 * 这张人设图的文件在电脑上已经没有了（被删了）：把地址拿掉，种子和脸的配法留着，
 * 这样"重新画一张"画出来的还是原来那个样子。定没定下来也照原样留着。
 * @returns {string[]} 受影响的人名
 */
export function markRefLost(url) {
    const names = new Set();
    eachAnchor((a, c) => {
        for (const [key, r] of Object.entries(a.refs || {})) {
            if (r?.image !== url) continue;
            r.image = null;
            r.lost = true;
            names.add(c.name);
            if (a.referenceImage === url) {           // 眼前摆着的就是这一张
                a.referenceImage = null;
                a.refKey = key;
                if (a.locked) r.locked = true;
                if (r.face == null && a.face != null) r.face = a.face;
            }
        }
        if (a.referenceImage === url) {
            // 老数据：眼前这张没记在 refs 里
            const key = a.refKey || '_';
            if (!a.refs || typeof a.refs !== 'object') a.refs = {};
            a.refs[key] = { image: null, seed: a.seed ?? null, ...(a.face == null ? {} : { face: a.face }), ...(a.locked ? { locked: true } : {}), lost: true };
            a.refKey = key;
            a.referenceImage = null;
            names.add(c.name);
        }
    });
    if (names.size) save();
    return [...names];
}

/** 眼前这个模型下，她的形象是不是"图丢了、等着照原样重画"。 */
export function refIsLost(anchor) {
    return !!anchor && !anchor.referenceImage && !!anchor.refs?.[anchor.refKey]?.lost;
}

// ── 帖子、评论、短信里直接存着图片地址的地方 ──
const COMFY_VIEW_RE = /\/view\?[^#]*\bfilename=/i;
/** 是不是电脑上 ComfyUI 出的图的地址。 */
export function isComfyViewUrl(u) {
    return typeof u === 'string' && !/^\s*<pic/i.test(u) && COMFY_VIEW_RE.test(u);
}
/** 一个聊天里所有"一组图"的数组（帖子、评论、回复、短信、群聊），挨个交给 fn(数组, 所在的那一条)。 */
function eachImageList(cs, fn) {
    const visit = (o) => { if (o && Array.isArray(o.images)) fn(o.images, o); };
    for (const key of ['xhs', 'moments', 'forum', 'darkForum']) {
        for (const p of (Array.isArray(cs[key]) ? cs[key] : [])) {
            visit(p);
            for (const sub of ['comments', 'replies']) for (const r of (Array.isArray(p?.[sub]) ? p[sub] : [])) visit(r);
        }
    }
    for (const group of [cs.threads, cs.groupThreads]) {
        for (const msgs of Object.values(group || {})) for (const m of (Array.isArray(msgs) ? msgs : [])) visit(m);
    }
}
/** 图片地址 → 当初画它的 pic 标签（所有聊天里找）；标签里没写是谁的，按短信是谁发的补上。 */
export function picTagForUrl(url) {
    for (const cs of Object.values(load().chats || {})) {
        for (const [tag, u] of Object.entries(cs?.picUrls || {})) {
            if (u !== url) continue;
            if (!/\sSUBJECTS?\s*=/i.test(tag)) {
                for (const [name, msgs] of Object.entries(cs.threads || {})) {
                    if ((msgs || []).some(m => m.pic === tag)) return tag.replace(/^<pic/i, `<pic SUBJECT="${String(name).replace(/["<>]/g, '')}"`);
                }
            }
            return tag;
        }
    }
    return null;
}

/**
 * 忘掉这些图片地址（图的文件在电脑上已经没有了）：
 *   · 记着"哪个 pic 标签画出了这张图"的那一条删掉，下回看到这个标签就重新画；
 *   · 帖子自动写回的图撤掉，退回成 pic 标签；
 *   · 用户自己选进帖子、评论里的图：知道当初是哪个标签画的，换回那个标签（再打开时重画）；不知道的拿掉。
 * @param {(url:string)=>boolean} match 哪些地址算
 * @returns {{pics:number, posts:number, swapped:number, dropped:number, tags:string[]}}
 */
export function forgetImageUrls(match) {
    const out = { pics: 0, posts: 0, swapped: 0, dropped: 0, tags: [] };
    const chats = Object.values(load().chats || {}).filter(Boolean);
    // 先把"地址 → 标签"都记下来，再删
    const tagOf = new Map();
    for (const cs of chats) for (const u of new Set(Object.values(cs.picUrls || {}))) if (match(u) && !tagOf.has(u)) tagOf.set(u, picTagForUrl(u));
    for (const cs of chats) {
        for (const [tag, u] of Object.entries(cs.picUrls || {})) if (match(u)) { delete cs.picUrls[tag]; out.pics++; out.tags.push(tag); }
        for (const key of ['xhs', 'moments', 'forum', 'darkForum']) {
            for (const p of (Array.isArray(cs[key]) ? cs[key] : [])) {
                if (p?.resolvedFromPic && Array.isArray(p.images) && p.images.some(x => match(x))) {
                    delete p.images;
                    delete p.resolvedFromPic;
                    out.posts++;
                }
            }
        }
        eachImageList(cs, (list) => {
            for (let i = list.length - 1; i >= 0; i--) {
                if (!match(list[i])) continue;
                const tag = tagOf.get(list[i]);
                if (tag) { list[i] = tag; out.swapped++; } else { list.splice(i, 1); out.dropped++; }
            }
        });
        // 匿名论坛"去码"：带黑条的和没黑条的是一对（lib/dark-unmask.js），哪一张的地址被忘掉，这一对的记录一起删
        for (const [bar, r] of Object.entries(cs.darkClean || {})) {
            if (match(bar) || (r?.clean && match(r.clean))) { delete cs.darkClean[bar]; out.cleans = (out.cleans || 0) + 1; }
        }
    }
    if (out.pics || out.posts || out.swapped || out.dropped || out.cleans) saveSettings();
    return out;
}

/**
 * 当前模型从 fromModel 换成 toModel：每个联系人换上 toModel 那一套人设图。
 * 老数据只有 referenceImage 没有 refs：先把它记到 fromModel 名下，免得一切换就丢。
 * @param {Record<string,string>} [actualOf] 选的是"真人照片"时，每个人实际用哪个真人模型（名字 → 模型 id）。
 *   真人照片这一档按实际的模型分开存；fromModel 和 toModel 一样、只是这张表变了（在设置里换了亚裔/欧美模型）也走这里。
 * @returns {{have:number, missing:number}} 新模型下有图、没图的联系人数
 */
export function switchRefModel(fromModel, toModel, actualOf = null) {
    const s = load();
    let have = 0, missing = 0;
    const swap = (a, name) => {
        if (!a.refs || typeof a.refs !== 'object') a.refs = {};
        // 眼前摆着的这张记在谁名下：记过的照记的；没记过的老数据算在 fromModel 名下
        const keyFrom = a.refKey || fromModel;
        if (a.referenceImage && keyFrom && !a.refs[keyFrom]) a.refs[keyFrom] = { image: a.referenceImage, seed: a.seed ?? null };
        if (a.referenceImage && keyFrom && a.refs[keyFrom] && a.face != null && a.refs[keyFrom].face == null) a.refs[keyFrom].face = a.face;
        // 眼前这张定没定下来，记在它自己身上；换上来的那一张定没定，看那一张
        if (a.referenceImage && keyFrom && a.refs[keyFrom]) { if (a.locked) a.refs[keyFrom].locked = true; else delete a.refs[keyFrom].locked; }
        const keyTo = toModel === 'real_auto' ? (actualOf?.[name] || 'real_auto') : toModel;
        // 老数据：真人照片下抽的都记在 real_auto 一个名下。头一回按实际模型找的时候，把它挪到这个人现在用的那个模型名下
        if (toModel === 'real_auto' && keyTo !== 'real_auto' && !a.refs[keyTo] && a.refs.real_auto) {
            a.refs[keyTo] = a.refs.real_auto;
            delete a.refs.real_auto;
        }
        const next = a.refs[keyTo];
        a.referenceImage = next?.image || null;
        a.seed = next?.seed ?? null;
        a.refKey = keyTo;
        a.locked = !!next?.locked;
        if (next?.face == null) delete a.face; else a.face = next.face;
        return !!next?.image;
    };
    for (const c of (s.contacts || [])) {
        // 同名的人在别的卡里存着的那一份也一起换，不然换卡以后摆上来的还是旧模型的图
        for (const other of Object.values(c.cards || {})) if (other?.anchor) swap(other.anchor, c.name);
        const a = c.anchor;
        if (!a) { missing++; continue; }
        if (swap(a, c.name)) have++; else missing++;
    }
    // v28-U8 他自己的形象也跟着换成新模型那一套（各模型隔离，跟联系人一样；不算进联系人的数）
    // 真人照片那一档按实际的模型分开存：他用哪个真人模型在 actualOf.__self__（index.js 的 realModelsOfContacts 问画图插件）
    for (const e of Object.values(s.selfLooks || {})) if (e?.anchor) swap(e.anchor, '__self__');
    return { have, missing };
}

/** 这个人已经有哪些模型的人设图（给设置页显示用）。 */
export function refModelsOf(anchor) {
    return Object.keys(anchor?.refs || {}).filter(k => anchor.refs[k]?.image);
}
