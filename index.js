// smart-phone: SillyTavern phone extension (mochi-phone-style messaging + XHS).
//
// Architecture:
//   • Main chat AI: handles SMS/MOMENTS/GMSG via injected protocol prompt + <PHONE>
//     block in its replies. User-initiated SMS uses <Request:> OOC wrap (mochi).
//   • Separate phone API (DeepSeek/etc): handles XHS stranger comments + ambient
//     NPC content (forum refresh, fresh XHS feed).
//
// Tabs: 消息 / 论坛 / 小红书 / 设置

import { extension_settings, getContext } from '../../../extensions.js';
import {
    eventSource,
    event_types,
    saveSettingsDebounced,
    saveSettings,
} from '../../../../script.js';

import * as Protocol from './lib/protocol.js';
import * as NpcProfile from './lib/npc-profile.js';   // v28-U5 新人物的人设（NPC_PROFILE）
import { picErrorText } from './lib/pic-error.js';     // v28-U5 图没画出来时格子里那句话
import * as Story from './lib/story-link.js';
import * as PhonePrompt from './lib/phone-prompt.js';
import * as LiveStyle from './lib/live-style.js';
import * as State from './lib/state.js';
import * as WB from './lib/worldbook.js';
import { generatePicPromptForContext, generatePicPromptViaPhoneApi } from './lib/pic-prompt-gen.js';
import { testPhoneApi, fetchProviderModels, callPhoneApi, isInternalPromptChat, internalInFlight } from './lib/phone-api.js';
import { generateStrangerComments, generateFreshFeed } from './lib/xhs-api.js';
import { generateFreshPosts, generatePostReplies } from './lib/forum-api.js';
import { renderMessageList, renderThread, renderMessagesSubTabs, renderContactsTab, bindContactsTab, setOpenPerson, setBatchRef, renderGroupThread, renderCreateGroupModal, renderGroupPhotoModeModal, renderGroupPhotoMemberPickModal, isGroupThread, setSelfOpen, isSelfOpen } from './lib/apps/messages.js';
import { renderForum, bindForumHandlers, setForumView as forumSetView, getForumDetailId, getForumView, BOARDS as FORUM_BOARDS } from './lib/apps/forum.js';
import { renderMoments, bindMomentsHandlers, setMomentsView as momentsSetView } from './lib/apps/moments.js';
import { generateContactMoments, generateMomentReplies } from './lib/moments-api.js';
import { generateFeedReplies } from './lib/feed-reply.js';
import { renderDarkForum, bindDarkForumHandlers, setDarkView, getDarkDetailId, setDarkMeta, getDarkMeta, USER_SHOTS, getDarkView, darkPicContext, paintDarkDraw } from './lib/apps/darkforum.js';
import { findForumEntry, generateDarkPost, generateDarkUserReplies, generateDarkCommentReplies, generateDarkFollowup, buildDarkPicTag, pickShotSet, DARK_SET_SIZE } from './lib/darkforum-api.js';
import * as Social from './lib/social.js';
import * as Journal from './lib/journal.js';
import * as JournalWho from './lib/journal-who.js';   // 取事时"说话的人"带上她当楼主的那几帖（代理 A）
import { IMAGE_REQUEST_RE as SHARED_IMAGE_REQUEST_RE } from './lib/image-request.js';
import * as CommentPhoto from './lib/comment-photo.js';
import * as DarkSeries from './lib/dark-series.js';
import { herAccountRule } from './lib/dark-account.js';   // 暗格帖中的女人讲经过（代理 F）
import * as DarkGroup from './lib/dark-group.js';   // 暗格楼主和他帖里的女人进群（代理 E）
import * as DarkOp from './lib/dark-op.js';   // 加暗格楼主做好友、在私聊里跟他要照片（代理 D）
import * as DarkOffer from './lib/dark-offer-run.js';   // 0.26 暗格楼主发帖、献妻帖、两人帖（代理 A）
import * as NetPost from './lib/net-post.js';   // v28-U2 叫网友去暗格发帖，答应了就真发
import * as ChatShot from './lib/chat-shot.js';         // 聊天截图（v27-P）
import * as ChatShotUI from './lib/chat-shot-ui.js';    // 会话页顶上"截图"按钮（v27-P）
import * as Stickers from './lib/stickers.js';   // 表情包（v27-H2）
import { bindStickerPanel } from './lib/apps/stickers-ui.js';   // 表情面板（v27-H2）
import * as Unmask from './lib/dark-unmask.js';
import * as DarkDraw from './lib/dark-draw.js';     // 暗格帖子写好就画（v27-B）
import * as DarkBatch from './lib/dark-batch.js';   // 暗格刷帖一次选多人（v27-B）
import { renderXHS, bindXHSHandlers, getActiveView as xhsView, getActiveDetailId as xhsDetailId, setView as xhsSetView, TAGS as XHS_TAGS } from './lib/apps/xhs.js';
import { renderSettings, bindSettingsHandlers, entryToContact, partitionContacts, setShowAllContactsFlag } from './lib/apps/settings.js';
import { getActiveBookNames } from './lib/worldbook.js';
import { escapeHtml, readPostImages } from './lib/util.js';
import { cut, wellFormed } from './lib/text-safe.js';
import { postHeat } from './lib/oily-netizen.js';
import { openImageViewer, viewerScopeFor, postImageUrls, bindPanelZoom } from './lib/image-viewer.js';

import { icon } from './lib/icons.js';
import { groupContacts, renderGrouped, renderPick } from './lib/contact-groups.js';
import { mountStopDrawButton, picStopped, showPicStopped } from './lib/stop-draw.js';
import * as Clock from './lib/clock.js';            // 故事时间（v27-T）
import * as ClockHook from './lib/clock-hook.js';   // 故事时间接进各处（v27-T）
import * as Scheduler from './lib/scheduler.js';   // 事件调度（v27-S）
import * as Notify from './lib/notify.js';         // 通知（v27-S）
import * as Seen from './lib/seen.js';             // 看过就算已读：从哪个入口进都一样（12-21 U6）
import * as Regulars from './lib/regulars.js';     // 网友常客、关注（v27-F）
import * as Profile from './lib/apps/profile.js';  // 网友主页（v27-F）
import * as NotifyApp from './lib/apps/notify.js'; // 通知页、横幅、后台事件频率（v27-S）
import * as PhotoProv from './lib/photo-prov.js';   // 照片的来历（v27-G）
import * as Aftermath from './lib/aftermath.js';    // 帖子是活的 + 发帖的后果（v27-E）
import * as ReachOut from './lib/reach-out.js';     // 有人主动找他、群里自己说话（v27-C）
import * as Errand from './lib/journal-errand.js';  // 他叫 A 去叫 B 做的事：B 知道、B 来交差（v28-U3）
import './lib/gossip.js';                           // 她们之间传话 + 泄露的聊天截图（v27-D，自己登记到调度里）
import * as NetRace from './lib/net-race.js';        // 网友、暗格楼主的族裔（v27-R）
import * as AnonName from './lib/anon-name.js';     // 暗格上加的网友只知道他的网名、不知道真名（代号 X）
import * as Backstage from './lib/backstage.js';    // 启动时清残余的后台 Session（代号 X）
import * as RobotScrub from './lib/robot-scrub.js'; // 平常手机回合她们的回话也换机器人词（代号 Z）
import * as Theme from './lib/theme.js';            // 夜间模式：浅色 / 夜间 / 跟着手机里的时间（0.27）
import * as Meet from './lib/meet.js';              // v28-U8 当面相处（规矩、文字）
import * as MeetRun from './lib/meet-run.js';       // v28-U8 当面相处接进各处、他自己的形象
const EXT = 'smart-phone';

const IS_TOUCH_DEVICE = ('ontouchstart' in window) || /Android|iPhone|iPod/i.test(navigator.userAgent);

let phoneRoot = null;
let currentApp = 'messages';
let currentThread = null;
let currentMessagesSubTab = 'chats'; // 'chats' | 'contacts'

// Survives tab switches and re-renders within the same page session.
// Key = full picTag string (unique per prompt), value = resolved imageUrl.
// Prevents re-generation when switching tabs or when new messages arrive.
const picUrlCache = new Map();

// ─────────────────────────────────────────────────────────────────────────
// Selection mode (Phase B) — long-press + 🗂 button to multi-select chat images
// for forward (Phase C) or command-character (Phase D).
//
// Scope rule: only chat thread images (inside #phone-thread-body) can be selected.
// Selection clears on thread change or app tab change.
// ─────────────────────────────────────────────────────────────────────────
let selectionMode = false;
const selectedImageUrls = new Set();   // ordered insertion = ordered forward
let selectionScopeThread = null;        // contact name when selection started

// Long-press tracking
let lpTimer = null;
let lpStartXY = null;
let lpCellWhileTimer = null;
let suppressNextClick = false; // set after long-press fires; eats the trailing click that would otherwise undo the selection
// 手机浏览器内核认"长按"大约是 400 毫秒，到点会发 contextmenu、有的还会把这次触摸取消掉；
// 我们自己的计时放在它前面（350 毫秒），再用 lpHandled 记住"这一下已经处理过"，两条路只算一次。
const LP_DELAY_MS = 350;
const LP_MOVE_CANCEL_PX = 12;
let lpHandled = { cell: null, at: 0 };
function lpJustHandled(cell) { return lpHandled.cell === cell && Date.now() - lpHandled.at < 1500; }

// ─────────────────────────────────────────────────────────────────────────
// Pending command-character post (Phase D)
// Set when user submits the command modal; consumed in onMessageReceived when AI returns.
// Cleared on thread change. Module-level — survives tab switches but not page reloads.
// ─────────────────────────────────────────────────────────────────────────
let pendingPostCommand = null; // { platform, targetName, time, imageUrls: [] }
// 上一回"让她发帖"的指令：那一回合重新生成（点了重 roll、头一回没解析出来再来一遍）时接着用。
// 原来指令用过一次就清掉，重新生成出来的帖子就不带用户勾的图了，她自己又现拍一张（12-18 用户报的"勾了图还画新图"）。
let lastPostCommand = null;
// 群里的多人照片（多女一男、多男一女）：画面是插件从姿势库里定好的，模型只管配话。
// { groupId, group, tags: [pic 标签…], subjects: [[人名…]…], from: [发图的人…] }，收到回复时按顺序换到带图的群消息上
let pendingGroupShots = null;

// ─────────────────────────────────────────────────────────────────────────
// Init
// ─────────────────────────────────────────────────────────────────────────

$(async function () {
    State.load();
    injectFloatingButton();
    injectMenuButton();
    injectPhoneShell();
    bindEvents();
    initChatPhoneLinks();
    Regulars.bind(regularsCtx);   // 网友常客：回帖的提示词从这里取这个聊天的常客名单（v27-F）
    Stickers.init({ profileOf: (c) => contactText(c), onChange: () => rerender() });   // 表情包库：读本机、本机是空的就后台从电脑拉（v27-H2）
    // TauriTavern 上：上回页面刷新时没删掉的后台 Session 清掉（普通酒馆上什么都不做；代号 X）
    setTimeout(() => { Backstage.cleanupStaleSessions().catch(() => {}); }, 4000);
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', fixMobileShellPos);
    }
    console.log(`[${EXT}] loaded`);
});

// 手机、窄屏上壳子占满屏：打开时把悬浮按钮收起来（不然盖住右下角的内容和发送键），用右上角 ✕ 关。
// 按钮挂在 <html> 上、样式是内联 !important 的，样式表管不到，只能在这里改。
function floatShouldHide() {
    const open = !!phoneRoot && !phoneRoot.classList.contains('smart-phone-hidden');
    return open && (IS_TOUCH_DEVICE || window.innerWidth <= 768);
}
function syncFloatVisible() {
    const btn = document.getElementById('smart-phone-float-btn');
    if (btn) btn.style.setProperty('display', floatShouldHide() ? 'none' : 'flex', 'important');
}

function injectFloatingButton() {
    if (document.getElementById('smart-phone-float-btn')) return;
    const btn = document.createElement('div');
    btn.id = 'smart-phone-float-btn';
    btn.title = 'Smart Phone (拖动可移动)';
    btn.innerHTML = icon('phone', 26);
    btn.setAttribute('style', [
        'position: fixed !important',
        'right: 16px !important',
        'bottom: auto !important',
        'top: 0px !important',
        'width: 56px !important',
        'height: 56px !important',
        'border-radius: 50% !important',
        'background: linear-gradient(135deg, #93c5fd, #60a5fa) !important',
        'color: white !important',
        'display: flex !important',
        'align-items: center !important',
        'justify-content: center !important',
        'font-size: 28px !important',
        'cursor: pointer !important',
        'z-index: 2147483646 !important',
        'box-shadow: 0 4px 16px rgba(0,0,0,0.35) !important',
        'user-select: none !important',
        '-webkit-tap-highlight-color: transparent !important',
        'touch-action: none !important',
        'pointer-events: auto !important',
    ].join('; '));
    (document.documentElement || document.body).appendChild(btn);

    // ST's <html> has CSS transform, making it the containing block for
    // position:fixed. This collapses the html height to 0, so bottom:Xpx
    // places the button off-screen. Use top=window.innerHeight-offset instead.
    function applyFabPos() {
        const h = Math.max(btn.offsetHeight, 56);
        btn.style.setProperty('top',        (window.innerHeight - 180 - h) + 'px', 'important');
        btn.style.setProperty('bottom',     'auto',    'important');
        btn.style.setProperty('right',      '16px',    'important');
        btn.style.setProperty('left',       'auto',    'important');
        btn.style.setProperty('display',    floatShouldHide() ? 'none' : 'flex', 'important');
        btn.style.setProperty('visibility', 'visible', 'important');
    }
    applyFabPos();
    setTimeout(applyFabPos, 200);
    setTimeout(applyFabPos, 800);

    btn.addEventListener('click', () => {
        if (btn.dataset.dragged === '1') { btn.dataset.dragged = ''; return; }
        togglePhone();
    });
    makeButtonDraggable(btn);
    console.log(`[${EXT}] floating button injected → ${btn.parentNode?.tagName}`);
}

function makeButtonDraggable(btn) {
    let dragging = false, moved = false, offX = 0, offY = 0;

    const start = (clientX, clientY) => {
        dragging = true; moved = false;
        const r = btn.getBoundingClientRect();
        offX = clientX - r.left; offY = clientY - r.top;
    };
    const move = (clientX, clientY) => {
        if (!dragging) return;
        moved = true;
        // setProperty with 'important' so we override the inline !important
        // baseline styles set in injectFloatingButton
        btn.style.setProperty('left', (clientX - offX) + 'px', 'important');
        btn.style.setProperty('top', (clientY - offY) + 'px', 'important');
        btn.style.setProperty('right', 'auto', 'important');
        btn.style.setProperty('bottom', 'auto', 'important');
    };
    const end = () => {
        if (dragging && moved) btn.dataset.dragged = '1';
        dragging = false;
    };

    // Mouse
    btn.addEventListener('mousedown', (e) => { start(e.clientX, e.clientY); e.preventDefault(); });
    document.addEventListener('mousemove', (e) => move(e.clientX, e.clientY));
    document.addEventListener('mouseup', end);

    // Touch
    btn.addEventListener('touchstart', (e) => {
        const t = e.touches[0];
        start(t.clientX, t.clientY);
    }, { passive: true });
    document.addEventListener('touchmove', (e) => {
        if (!dragging) return;
        const t = e.touches[0];
        move(t.clientX, t.clientY);
        e.preventDefault();
    }, { passive: false });
    document.addEventListener('touchend', end);
    document.addEventListener('touchcancel', end);
}

// ─────────────────────────────────────────────────────────────────────────
// 0.19.0 聊天页 ↔ 手机 互相直达
// 手机屏幕小，手机界面占满屏，聊天页和手机不能同时看。两边来回切要少点几下：
//   · 聊天页里的手机楼层、正文里的〔📱 …〕行做成能点的一条，点一下直接打开手机里那个对话；
//   · 正文回合有人发来消息：悬浮按钮上显示几条没看的，提示条点一下也直接进那个对话。
// ─────────────────────────────────────────────────────────────────────────

let _unreadStory = 0;

function syncUnreadBadge() {
    // v27-S：手机收起来时来的通知也算进悬浮按钮上的数；底栏"通知"上挂未读数
    const chatIdNow = getContext().chatId || 'default';
    try { NotifyApp.paintTab(phoneRoot, Notify.unread(State.getChatState(chatIdNow))); } catch {}
    const n = _unreadStory + NotifyApp.hiddenCount(chatIdNow);
    const btn = document.getElementById('smart-phone-float-btn');
    if (!btn) return;
    let badge = btn.querySelector('.sp-unread-badge');
    if (!n) { badge?.remove(); return; }
    if (!badge) {
        badge = document.createElement('span');
        badge.className = 'sp-unread-badge';
        badge.setAttribute('style', 'position:absolute;top:-4px;right:-4px;min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;border-radius:10px;background:#ef4444;color:#fff;font-size:12px;font-weight:600;line-height:20px;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.35);pointer-events:none;');
        btn.appendChild(badge);
    }
    badge.textContent = n > 99 ? '99+' : String(n);
}

// ── v27-S 事件调度 + 通知 ──
// 调度和通知本身在 lib/scheduler.js、lib/notify.js（不碰酒馆）；这里把存盘、刷新界面、横幅、跳转接上。

/** 过了一回合。source：'story'（正文一来一回，算两回合）| 'phone-user' | 'phone-ai'；idx 是回复那一楼。同一楼重新生成、编辑不重复算。 */
function schedTurn(source, idx) {
    try {
        if (!State.load().enabled) return;
        const chatId = getContext().chatId || 'default';
        const cs = State.getChatState(chatId);
        if (source === 'phone-user') { Scheduler.turn(chatId, cs, 'phone-user'); return; }
        const u = lastUserFloor(idx);
        if (u.idx < 0) return;                      // 开场白这一类，前面没有他说的话
        const key = `${u.idx}|${u.mes}`;
        if (source === 'story') {
            Scheduler.turn(chatId, cs, 'story-user', `u|${key}`);
            Scheduler.turn(chatId, cs, 'story-ai', `a${idx}|${key}`);
            return;
        }
        Scheduler.turn(chatId, cs, source, `a${idx}|${key}`);
    } catch (e) { console.warn('[smart-phone] 过了一回合', e); }
}

/** 点了通知：跳到 open 指的地方。{ app, thread?, postId? } */
function openNotice(open) {
    if (!open || !phoneRoot) return;
    if (open.app === 'aftermath') { Aftermath.act(open, State.getChatState(getContext().chatId || 'default')).catch(e => console.warn('[smart-phone] 帖子后果', e)); return; }   // v27-E 网友来加好友讨照片
    const app = open.app === 'dark' ? 'darkforum' : (open.app || 'messages');
    if (app === 'messages') {
        if (open.thread) openPhoneAt({ tid: String(open.thread) });
        else openPhoneAt({ app: 'messages' });
        return;
    }
    if (app === 'forum') forumSetView(open.postId ? 'detail' : 'feed', open.postId || null);
    else if (app === 'xhs') xhsSetView(open.postId ? 'detail' : 'feed', open.postId || null);
    else if (app === 'darkforum') setDarkView(open.postId ? 'detail' : 'feed', open.postId || null);
    else if (app === 'moments') momentsSetView('feed');
    else if (!['notify', 'settings'].includes(app)) { openPhoneAt({ app: 'notify' }); return; }   // 不认得的板块：留在通知页
    openPhoneAt({ app });
}

// ── 12-21 U6 看过就算已读（lib/seen.js）──
// 不管从哪个入口进的（消息列表、通知页、横幅、联系人页、人物主页、转帖、聊天页上的链接、发帖后跳过去……），
// 各入口最后都要 rerender；rerender 画完、打开手机、后台来了新消息时按"他眼前是哪"清一次未读，入口自己不用管。
/** 他眼前是哪一处：{ thread } | { app, postId } | { app }；手机收着、在列表页/设置页就是 null。 */
function viewingNow() {
    if (!phoneRoot || phoneRoot.classList.contains('smart-phone-hidden')) return null;
    if (currentApp === 'messages') return currentThread ? { thread: String(currentThread) } : null;
    if (currentApp === 'moments') return { app: 'moments' };
    let v = '', id = null;
    if (currentApp === 'forum') { v = getForumView(); id = getForumDetailId(); }
    else if (currentApp === 'xhs') { v = xhsView(); id = xhsDetailId(); }
    else if (currentApp === 'darkforum') { v = getDarkView(); id = getDarkDetailId(); }
    else return null;
    if (v === 'detail') return id ? { app: currentApp, postId: String(id) } : null;
    return v === 'feed' ? { app: currentApp } : null;
}
/** 眼前这一处的未读全清：消息列表的红点、通知页那几条、底栏"通知"的数字。返回清了几处。 */
function markViewSeen() {
    const where = viewingNow();
    if (!where) return 0;
    try { return Seen.seen(State.getChatState(getContext().chatId || 'default'), where); }
    catch (e) { console.warn('[smart-phone] 标已读', e); return 0; }
}

/** 后台做完一件事：他正看着这个聊天的手机就刷新一下（正在打字就不刷，免得把字冲掉）。 */
function refreshAfterEvent(chatId) {
    syncUnreadBadge();
    if (!phoneRoot || phoneRoot.classList.contains('smart-phone-hidden')) return;
    if (chatId && chatId !== (getContext().chatId || 'default')) return;
    markViewSeen();      // 他正看着的对话里来了新消息：直接算读了（正在打字、不刷新界面时也算）
    const input = phoneRoot.querySelector('#phone-input');
    if (input && document.activeElement === input && input.value) return;
    rerender();
}

function initSchedNotify() {
    const curChat = () => getContext().chatId || 'default';
    Scheduler.setup({
        settings: () => State.load(),
        save: () => State.save(),
        chatIdOf: (cs) => { const chats = State.load().chats || {}; return Object.keys(chats).find(k => chats[k] === cs) || ''; },
        refresh: (chatId) => refreshAfterEvent(chatId),
    });
    Notify.setup({ save: () => State.save() });
    Seen.setup({ save: () => State.save() });
    Notify.onPush((cs, item) => {
        const chatId = curChat();
        if (State.getChatState(chatId) !== cs) return;      // 别的聊天里的事：回到那个聊天再看
        if (!phoneRoot || phoneRoot.classList.contains('smart-phone-hidden')) NotifyApp.noteHidden(chatId);
        else if (Seen.matches(item.open, viewingNow())) markViewSeen();     // 他正看着这个对话/这一帖：不弹横幅，直接算读了（U6）
        else {
            NotifyApp.showBanner(phoneRoot, cs, item, (it) => { Notify.markRead(cs, it.id); openNotice(it.open); });
            if (currentApp === 'notify') rerender();
        }
        syncUnreadBadge();
    });
    Notify.onRead(() => syncUnreadBadge());
    // 打开手机：悬浮按钮上"收起时来了几条"清零
    if (phoneRoot) new MutationObserver(() => {
        // 打开手机时眼前就是那个对话（U6）：那里有没看的就算读了；收着时后台写进来的没画上，重画一次让他看到
        if (!phoneRoot.classList.contains('smart-phone-hidden') && markViewSeen()) rerender();
        if (!phoneRoot.classList.contains('smart-phone-hidden') && NotifyApp.hiddenCount(curChat())) { NotifyApp.clearHidden(curChat()); syncUnreadBadge(); }
    }).observe(phoneRoot, { attributes: true, attributeFilter: ['class'] });
    syncUnreadBadge();
}

// ── v28-U8 当面相处（lib/meet-run.js）：拿不到的几样接进去；聊天页上方"离开"、联系人页"我的形象"的按钮 ──
function initMeet() {
    MeetRun.setup({
        castBlock: (o) => phoneCastBlock(o),
        journalForTurn: (req, chatId, g, i) => journalForTurn(req, chatId, g, i),
        isGroup: (tid) => isGroupThread(tid),
        groupMembers: (g, chatId) => groupMembersHere(g, chatId),
        rerender: () => rerender(),
        refImageInUse: (url) => refImageInUse(url),
    });
    Clock.onAdvance((cs, from, to) => MeetRun.onClockJump(cs, from, to));
    if (!phoneRoot || phoneRoot.dataset.meetBound) return;
    phoneRoot.dataset.meetBound = '1';
    phoneRoot.addEventListener('click', async (e) => {
        const leave = e.target.closest?.('.sp-meet-leave');
        if (leave) { e.preventDefault(); MeetRun.leaveNow(leave.dataset.thread || currentThread); return; }
        const head = e.target.closest?.('.pp-self-head');
        if (head) { e.preventDefault(); setSelfOpen(!isSelfOpen()); if (isSelfOpen()) MeetRun.ensureSelfLook().then(() => rerender()).catch(() => {}); rerender(); return; }
        const gen = e.target.closest?.('.sp-self-gen');
        if (gen) {
            e.preventDefault();
            if (gen.disabled) return;
            const orig = gen.textContent; gen.textContent = '正在画…'; gen.disabled = true;
            try {
                try { await MeetRun.genSelfRef(); } catch (err) { if (!err?.modelSwitched) throw err; if (!MeetRun.selfEntry().anchor?.referenceImage) await MeetRun.genSelfRef(); }
                toastr.success(MeetRun.selfEntry().anchor?.locked ? '你的形象照原样重画好了，还是定下来的' : '你的形象抽好了，满意就点「就用这张」');
            } catch (err) {
                if (!err?.stopped) toastr.error(`你的形象没画出来：${picErrorText(err)}。再点一次重试`);
            }
            gen.textContent = orig; gen.disabled = false;
            rerender();
            return;
        }
        if (e.target.closest?.('.sp-self-lock')) { e.preventDefault(); const on = MeetRun.lockSelf(); toastr.info(on ? '你的形象定下来了：当面的场景图里画到你都照它' : '解除了，可以重新抽'); rerender(); return; }
        const re = e.target.closest?.('.sp-self-fromcard');
        if (re) {
            e.preventDefault(); re.disabled = true; re.textContent = '正在照卡里写…';
            try { await MeetRun.ensureSelfLook({ force: true }); toastr.success('照卡里写好了'); } catch { toastr.warning('没写成，过一会儿再试'); }
            rerender();
        }
    });
    phoneRoot.addEventListener('change', (e) => {
        const inp = e.target.closest?.('.sp-self-field');
        if (!inp) return;
        MeetRun.editSelf({ [inp.dataset.field]: inp.value });
        toastr.info('改好了：以后画到你都照这个（已经抽的形象不会变，想要新样子点"换一张"）');
    });
}

// ── v27-E 帖子是活的 + 发帖的后果（lib/aftermath.js）：这里只把存盘、事件记录、"更多回复"、加网友接上 ──
function initAftermath() {
    Aftermath.setup({
        save: () => State.save(),
        journal: (chatId, ev) => Journal.log(chatId || getContext().chatId || 'default', ev),
        more: (platform, postId, want) => aftermathMore(platform, postId, want),
        facts: (platform, post) => forwardFacts(getContext().chatId || 'default', platform, post),
        contact: (name) => State.findContact(name) || null,
        contacts: () => State.load().contacts || [],
        profile: (name) => feedProfile(State.findContact(name), 900),
        userName: () => getContext().name1 || '他',
        darkName: () => getDarkMeta().name || '暗格',
        befriend: (nick, platform, ask) => addNetFriendByNick(nick, platform, ask),
        openThread: (name) => openPhoneAt({ tid: name }),
        rerender: () => rerender(),
        chatIdOf: (cs) => { const chats = State.load().chats || {}; return Object.keys(chats).find(k => chats[k] === cs) || ''; },
    });
}
/** 点开一帖时把攒着的新回复写出来：各板块现成的"更多回复"，写 want 条，返回写了几条。 */
async function aftermathMore(platform, postId, want) {
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    if (platform === 'dark') return await darkMoreReplies(postId, { want });
    const post = findFeedPost(chatId, platform, postId);
    if (!post) return 0;
    const field = platform === 'xhs' ? 'comments' : 'replies';
    const before = (post[field] || []).length;
    setFeedWaiting(platform, postId, true);
    rerender();
    try {
        if (platform === 'forum') await generatePostReplies(chatId, postId, post, ctx);
        else if (platform === 'xhs') await generateStrangerComments(chatId, postId, ctx);
        const p2 = findFeedPost(chatId, platform, postId);
        const list = p2?.[field] || [];
        if (list.length > before + want) list.splice(before + want);      // 只要攒着的那几条
        State.save();
        return Math.max(0, list.length - before);
    } finally {
        setFeedWaiting(platform, postId, false);
        rerender();
    }
}
/** 画完界面：他在哪一帖的详情页（各板块详情页都有一个 .sp-post-actions）。 */
function aftermathView(chatId, screen) {
    const box = ['darkforum', 'forum', 'xhs'].includes(currentApp) ? screen?.querySelector('.sp-post-actions[data-postid]') : null;
    const pf = box?.dataset.platform || '';
    Aftermath.viewed(chatId, ['dark', 'forum', 'xhs'].includes(pf) ? pf : '', box?.dataset.postid || '', State.getChatState(chatId)).catch(e => console.warn('[smart-phone] 帖子后果', e));
}

/** 打开手机，直接到某个对话（联系人名 / 群名 / 对话 id）或某个板块。 */
function openPhoneAt({ contact = '', group = '', tid = '', app = '' } = {}) {
    if (!phoneRoot) return;
    const chatId = getContext().chatId || 'default';
    let thread = null;
    if (!app) {
        if (tid && tid !== '__global__') thread = tid;
        else if (group) thread = State.getActiveGroups().find(g => g.name === group)?.id || null;
        else if (contact) thread = contact;
        if (thread && isGroupThread(thread) && !State.findGroup(thread)) thread = null;     // 群已经删了
        if (thread && !isGroupThread(thread)) State.activateChatThread(chatId, thread);
    }
    currentApp = app || 'messages';
    currentMessagesSubTab = 'chats';
    if (selectionMode) exitSelectionMode();
    currentThread = thread;
    if (phoneRoot.classList.contains('smart-phone-hidden')) togglePhone();
    rerender();
}

/** 给聊天页里的手机行加上"能点"的样子。楼层重画以后样式会丢，所以聊天页一有变动就补一遍。 */
function decorateChatPhoneLinks() {
    const chat = getContext().chat || [];
    for (const el of document.querySelectorAll('#chat .mes')) {
        const f = chat[Number(el.getAttribute('mesid'))];
        const textEl = el.querySelector('.mes_text');
        if (!f || !textEl || textEl.querySelector('textarea')) continue;
        const phoneFloor = f.is_user ? Story.isPhoneRequest(f.mes) : (!!f.extra?.smartPhoneOriginal && Story.isPhoneStub(f.mes));
        if (!phoneFloor && !f.extra?.smartPhoneStory) continue;
        for (const pEl of textEl.querySelectorAll('p')) {
            const t = pEl.textContent.trim();
            const hit = phoneFloor ? t.startsWith('📱') : t.startsWith('〔📱');
            if (hit && !pEl.classList.contains('sp-phone-link')) {
                pEl.classList.add('sp-phone-link');
                pEl.title = '点一下打开手机里这个对话';
            }
        }
    }
}

function initChatPhoneLinks() {
    const chatEl = document.getElementById('chat');
    if (!chatEl) return;
    let timer = null;
    new MutationObserver(() => {
        if (timer) return;
        timer = setTimeout(() => { timer = null; try { decorateChatPhoneLinks(); } catch (e) { console.warn('[smart-phone] 聊天页手机行', e); } }, 250);
    }).observe(chatEl, { childList: true, subtree: true });
    chatEl.addEventListener('click', (e) => {
        const line = e.target.closest?.('.sp-phone-link');
        if (!line || e.target.closest('a, button, textarea, input, img')) return;
        if (!State.load().enabled) return;
        const mesEl = line.closest('.mes');
        const f = (getContext().chat || [])[Number(mesEl?.getAttribute('mesid'))];
        const target = Story.phoneLineTarget(line.textContent) || {};
        // 她回的那一楼记着是哪个对话（群记的是 id，比按名字找准）
        if (f && !f.is_user && f.extra?.smartPhoneThread && !target.app && !f.extra?.smartPhoneStory) target.tid = f.extra.smartPhoneThread;
        openPhoneAt(target);
    });
    decorateChatPhoneLinks();
}

function injectMenuButton() {
    if ($('#smart-phone-menu-btn').length) return;
    $('#extensionsMenu').append(`
        <div id="smart-phone-menu-btn" class="list-group-item flex-container flexGap5">
            <div class="fa-solid fa-mobile-screen"></div>
            <span>Smart Phone</span>
        </div>
    `);
    $('#smart-phone-menu-btn').on('click', togglePhone);
}

function injectPhoneShell() {
    if ($('#smart-phone-shell').length) return;
    $('body').append(`
        <div id="smart-phone-shell" class="smart-phone-hidden">
            <div class="smart-phone-frame">
                <div class="smart-phone-statusbar">
                    <span class="smart-phone-time"></span>
                    <span class="smart-phone-icons">${Theme.toggleButtonHtml()}${icon('signal', 15)}${icon('battery', 19)}</span>
                </div>
                <div class="smart-phone-screen" id="smart-phone-screen"></div>
                <div id="phone-selection-toolbar" class="phone-sel-toolbar" style="display:none">
                    <button id="phone-sel-cancel" class="phone-sel-cancel" title="退出多选">${icon('close', 16)}</button>
                    <span id="phone-sel-count" class="phone-sel-count">0 张已选</span>
                    <div class="phone-sel-actions">
                        <button class="phone-sel-action phone-sel-relay" data-target="contact" disabled>${icon('chat', 15)} 转给联系人</button>
                        <button class="phone-sel-action phone-sel-cmd" data-target="cmdpost" disabled>${icon('share', 15)} 让她发帖</button>
                        <span class="phone-sel-mine">我转发到</span>
                        <button class="phone-sel-action" data-target="moments" disabled>${icon('share', 15)} 朋友圈</button>
                        <button class="phone-sel-action" data-target="forum" disabled>${icon('share', 15)} 论坛</button>
                        <button class="phone-sel-action" data-target="xhs" disabled>${icon('share', 15)} 小红书</button>
                        <button class="phone-sel-action phone-sel-dark" data-target="dark" disabled>${icon('mask', 15)} 匿名论坛</button>
                    </div>
                </div>
                <div class="smart-phone-tabbar">
                    <button class="smart-phone-tab" data-app="messages">${icon('chat', 23)}<small>消息</small></button>
                    <button class="smart-phone-tab" data-app="moments">${icon('moments', 23)}<small>朋友圈</small></button>
                    <button class="smart-phone-tab" data-app="forum">${icon('forum', 23)}<small>论坛</small></button>
                    <button class="smart-phone-tab" data-app="xhs">${icon('notebook', 23)}<small>小红书</small></button>
                    <button class="smart-phone-tab" data-app="darkforum">${icon('mask', 23)}<small>匿名论坛</small></button>
                    <button class="smart-phone-tab" data-app="notify">${icon('bell', 23)}<small>通知</small></button>
                    <button class="smart-phone-tab" data-app="settings">${icon('sliders', 23)}<small>设置</small></button>
                </div>
                <button class="smart-phone-close" title="收起">${icon('close', 14)}</button>
            </div>
        </div>
    `);
    phoneRoot = document.getElementById('smart-phone-shell');
    // 夜间模式先挂上再显示，打开手机时不会先闪一下白（lib/theme.js）；状态栏上的月亮点了，设置页开着就重画一下那三个选项
    Theme.install(phoneRoot, { onToggle: () => { if (currentApp === 'settings') rerender(); } });
    bindGlobalEventDelegation(); // Phase B — long-press / click / selection toolbar
    // 图片加载失败不冒泡，要在捕获阶段接（电脑上的图删了、手机里还记着地址的兜底，见 onPhoneImgError）
    phoneRoot.addEventListener('error', onPhoneImgError, true);
    // 匿名论坛的"去码"开关：标题栏上的按钮、图一出现就换成没黑条的那份（lib/dark-unmask.js）
    Unmask.install(phoneRoot, () => getContext().chatId || 'default');
    try { State.migrateRefLocks(); } catch (e) { console.warn('[smart-phone] 形象锁定的老数据没搬成', e); }
    try { initSchedNotify(); } catch (e) { console.warn('[smart-phone] 事件调度、通知没接上', e); }   // v27-S
    try { initAftermath(); } catch (e) { console.warn('[smart-phone] 帖子后果没接上', e); }   // v27-E
    try { initMeet(); } catch (e) { console.warn('[smart-phone] 当面相处没接上', e); }   // v28-U8

    $('.smart-phone-tab').on('click', (e) => {
        currentApp = e.currentTarget.dataset.app;
        // Tab change clears selection mode (selection is scoped to a chat thread)
        if (selectionMode) exitSelectionMode();
        navLeaveThread();
        currentThread = null;
        currentMessagesSubTab = 'chats';
        xhsSetView('feed');
        forumSetView('feed');
        momentsSetView('feed');
        rerender();
    });
    $('.smart-phone-close').on('click', closePhone);

    makeFrameDraggable(phoneRoot.querySelector('.smart-phone-frame'), phoneRoot);
    // 停止所有画图的小按钮（lib/stop-draw.js）：停完了把一键抽形象那一轮也收掉
    mountStopDrawButton(phoneRoot.querySelector('.smart-phone-frame'), {
        onStopped: () => { if (batchRefRun) batchRefRun.stop = true; },
        // 一键抽形象一个画完才排下一个：后面还没轮到的人也算进"还剩几张"
        extraCount: () => (batchRefRun?.running && !batchRefRun.stop ? Math.max(0, batchRefRun.total - batchRefRun.done - 1) : 0)
            + DarkDraw.pendingCount(getContext()?.chatId || ''),      // 暗格帖子排着还没交给画图插件的（v27-B）
    });

    rerender();
    autoLinkAndRefresh();
    ClockHook.install({ phoneRoot, onChange: () => { updateStatusBar(); }, onPanelDone: () => rerender() });   // 故事时间（v27-T）
    setInterval(updateStatusBar, 3_000);
    updateStatusBar();
}

function updateStatusBar() {
    // 故事时间（v27-T）：不跟现实走，点它弹出调时间的面板（lib/clock-hook.js）
    $('.smart-phone-time').text(ClockHook.statusText()).attr('title', '点这里调时间');
    Theme.apply(phoneRoot);   // "跟着手机里的时间"：时间走过 19:00 / 6:00、换了聊天，跟着换
}

// Fix: ST's <html> transform collapses the containing block height to 0.
// position:fixed shell with bottom:Xpx becomes zero-height on mobile.
// Override via JS using window.visualViewport for correct dimensions.
function fixMobileShellPos() {
    if (!(IS_TOUCH_DEVICE || window.innerWidth <= 768) || !phoneRoot || phoneRoot.classList.contains('smart-phone-hidden')) return;
    const m = 8;
    const vw = window.visualViewport ? window.visualViewport.width  : window.innerWidth;
    const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    phoneRoot.style.setProperty('position', 'fixed',             'important');
    phoneRoot.style.setProperty('top',      m + 'px',            'important');
    phoneRoot.style.setProperty('left',     m + 'px',            'important');
    phoneRoot.style.setProperty('right',    'auto',              'important');
    phoneRoot.style.setProperty('bottom',   'auto',              'important');
    phoneRoot.style.setProperty('width',    (vw - m * 2) + 'px', 'important');
    phoneRoot.style.setProperty('height',   (vh - m * 2) + 'px', 'important');
}

// v0.14.95 桌面端：悬浮按钮默认在右下，窗口高度 1000 上下时正好盖住手机底部的"设置"标签，点不到。
// 打开手机时如果两者叠在一起，就把悬浮按钮挪到手机壳左边（只是这一次显示的位置，不改用户拖过的习惯位置之外的东西）。
function avoidFloatOverlap() {
    if (IS_TOUCH_DEVICE || !phoneRoot || phoneRoot.classList.contains('smart-phone-hidden')) return;
    const btn = document.getElementById('smart-phone-float-btn');
    if (!btn) return;
    const b = btn.getBoundingClientRect();
    const r = phoneRoot.getBoundingClientRect();
    const overlap = b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top;
    if (!overlap) return;
    const left = r.left - b.width - 12;
    if (left < 8) return;   // 左边没地方就不动
    btn.style.setProperty('left', left + 'px', 'important');
    btn.style.setProperty('right', 'auto', 'important');
}

// ── 0.19.0 手机上用系统的返回（手势 / 返回键）──
// 手机界面占满屏，回聊天页原来只能点右上角的 ✕。现在打开手机时往浏览记录里放一格，
// 系统的返回就是"从手机界面退回去"：在对话里（从列表点进去的）先回列表，再返回一次收起手机；
// 从聊天页点手机行直接进的对话，返回一次就回聊天页。只在触屏设备上做。
const NAV_KEY = 'spPhone';
const navLevel = () => { try { return history.state?.[NAV_KEY] || ''; } catch { return ''; } };
function navPush(level) {
    if (!IS_TOUCH_DEVICE) return;
    try { history.pushState({ ...(history.state || {}), [NAV_KEY]: level }, ''); } catch {}
}
/** 不是用返回退出来的（点了 ✕、点了悬浮按钮）：把放进去的那几格退掉。 */
function navUnwind() {
    if (!IS_TOUCH_DEVICE) return;
    const lv = navLevel();
    try { if (lv === 'thread') history.go(-2); else if (lv === 'open') history.back(); } catch {}
}
/** 从对话回列表（左上角的返回、切板块时用）：是从列表点进来的就退一格。 */
function navLeaveThread() {
    if (IS_TOUCH_DEVICE && navLevel() === 'thread') { try { history.back(); } catch {} }
}
window.addEventListener('popstate', () => {
    if (!IS_TOUCH_DEVICE || !phoneRoot || phoneRoot.classList.contains('smart-phone-hidden')) return;
    const lv = navLevel();
    if (lv === 'thread') return;
    if (lv === 'open') {
        if (currentThread) { currentThread = null; if (selectionMode) exitSelectionMode(); rerender(); }
        return;
    }
    hidePhone();
});

// 手机上的酒馆应用（TauriTavern）里，系统的返回不走浏览记录：应用直接替用户点一下"关闭聊天"
// （12-17 在真机上记下来的：按返回键，页面上出现一次不是用户手点的 #option_close_chat 点击，聊天被关掉；再按一次退出应用）。
// 手机界面开着时把这一下接过来当"返回"用，聊天不关。用户自己从菜单点"关闭聊天"是真点击（isTrusted），不受影响。
document.addEventListener('click', (e) => {
    if (e.isTrusted || !IS_TOUCH_DEVICE) return;
    if (!e.target?.closest?.('#option_close_chat')) return;
    if (!phoneRoot || phoneRoot.classList.contains('smart-phone-hidden')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (navLevel() === 'thread') { try { history.back(); } catch {} } else closePhone();
}, true);

function hidePhone() {
    phoneRoot.classList.add('smart-phone-hidden');
    document.body.classList.remove('smart-phone-open');
    syncFloatVisible();
}

function closePhone() {
    if (!phoneRoot || phoneRoot.classList.contains('smart-phone-hidden')) return;
    hidePhone();
    navUnwind();
}

function togglePhone() {
    if (!phoneRoot) return;
    if (!phoneRoot.classList.contains('smart-phone-hidden')) { closePhone(); return; }
    phoneRoot.classList.remove('smart-phone-hidden');
    // 手机上壳子占满屏，打开时把悬浮按钮收起来（样式里按这个 class 藏），免得盖住内容
    document.body.classList.add('smart-phone-open');
    syncFloatVisible();
    navPush('open');
    fixMobileShellPos();
    setTimeout(fixMobileShellPos, 200);
    avoidFloatOverlap();
}

function makeFrameDraggable(handle, target) {
    let dragging = false, offX = 0, offY = 0;

    function isInteractive(el) {
        return ['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'LABEL'].includes(el.tagName)
            || !!el.closest('#smart-phone-screen')
            // v0.14.7 关键修复：modal 内的 touch 必须 OPT OUT 手机壳拖拽逻辑
            // 之前 v0.14.4 把 modal 插入到 .smart-phone-frame（在 screen 外），
            // 导致 modal 内 touchmove 被 makeFrameDraggable 的 preventDefault 抢占 →
            // 内容 scroll 失效 + 整个手机壳被拖动。closest 检查 modal-bg 后修复。
            || !!el.closest('.phone-modal-bg');
    }
    function startDrag(clientX, clientY, el) {
        if (isInteractive(el)) return false;
        dragging = true;
        const r = target.getBoundingClientRect();
        offX = clientX - r.left; offY = clientY - r.top;
        return true;
    }
    function moveDrag(clientX, clientY) {
        if (!dragging) return;
        const nL = Math.max(0, Math.min(window.innerWidth  - target.offsetWidth,  clientX - offX));
        const nT = Math.max(0, Math.min(window.innerHeight - target.offsetHeight, clientY - offY));
        target.style.left = nL + 'px'; target.style.top = nT + 'px';
        target.style.right = 'auto';   target.style.bottom = 'auto';
    }

    // Mouse
    handle.addEventListener('mousedown', (e) => {
        if (!startDrag(e.clientX, e.clientY, e.target)) return;
        e.preventDefault();
    });
    document.addEventListener('mousemove', (e) => moveDrag(e.clientX, e.clientY));
    document.addEventListener('mouseup',   () => { dragging = false; });

    // Touch — only on non-fullscreen (tablet/landscape); fullscreen shell is JS-sized anyway
    handle.addEventListener('touchstart', (e) => {
        const t = e.touches[0];
        if (!startDrag(t.clientX, t.clientY, e.target)) return;
    }, { passive: true });
    handle.addEventListener('touchmove', (e) => {
        if (!dragging) return;
        e.preventDefault();
        const t = e.touches[0];
        moveDrag(t.clientX, t.clientY);
    }, { passive: false });
    handle.addEventListener('touchend', () => { dragging = false; });
}

// ─────────────────────────────────────────────────────────────────────────
// Render router
// ─────────────────────────────────────────────────────────────────────────

async function rerender() {
    if (!phoneRoot) return;
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const screen = phoneRoot.querySelector('#smart-phone-screen');

    phoneRoot.querySelectorAll('.smart-phone-tab').forEach((t) => {
        t.classList.toggle('active', t.dataset.app === currentApp);
    });
    // 外框记下现在是哪个板块：样式按板块换（帖子类的页面铺满、匿名论坛整台手机变深色）
    phoneRoot.querySelector('.smart-phone-frame')?.setAttribute('data-app', currentApp);
    Theme.apply(phoneRoot);   // 换了聊天（各聊天的故事时间不一样）

    // 手机开着就算看过了：悬浮按钮上"几条没看"清零
    if (_unreadStory && !phoneRoot.classList.contains('smart-phone-hidden')) { _unreadStory = 0; syncUnreadBadge(); }

    let html = '';
    switch (currentApp) {
        case 'messages':
            if (currentThread) {
                // v0.14.0 群聊 thread 走 renderGroupThread，单聊 thread 走 renderThread
                html = isGroupThread(currentThread)
                    ? renderGroupThread(chatId, currentThread)
                    : renderThread(chatId, currentThread);
            } else {
                const subTabHdr = renderMessagesSubTabs(currentMessagesSubTab);
                html = subTabHdr + (currentMessagesSubTab === 'contacts'
                    ? renderContactsTab()
                    : renderMessageList(chatId));
            }
            break;
        case 'moments':
            html = renderMoments(chatId, State.load().contacts, getContext()?.name1 || '我');
            break;
        case 'forum':
            html = renderForum(chatId);
            break;
        case 'xhs':
            html = renderXHS(chatId);
            break;
        case 'darkforum':
            await darkForumEntry();
            html = renderDarkForum(chatId, { women: darkForumWomen(), friends: darkFriends(chatId) });
            break;
        case 'settings':
            html = await renderSettings();
            break;
        case 'notify':      // v27-S 通知页
            html = NotifyApp.renderNotify(State.getChatState(chatId));
            break;
    }
    screen.innerHTML = html;
    markViewSeen();                  // U6 画出来的是哪个对话/哪一帖，那里的未读就清掉（不管是从哪个入口进来的）
    aftermathView(chatId, screen);   // v27-E 点开一帖：把攒着的新回复写出来

    if (currentApp === 'messages') {
        // Sub-tab toggle
        screen.querySelectorAll('.phone-msg-subtab').forEach((btn) => {
            btn.addEventListener('click', () => { currentMessagesSubTab = btn.dataset.subtab; rerender(); });
        });

        if (!currentThread) {
            if (currentMessagesSubTab === 'chats') {
                screen.querySelectorAll('.phone-list-item').forEach((row) => {
                    // 短按 = 进入会话
                    row.addEventListener('click', () => {
                        if (row._suppressClick) { row._suppressClick = false; return; }
                        currentThread = row.dataset.threadType === 'group'
                            ? row.dataset.threadId
                            : row.dataset.thread;
                        if (navLevel() === 'open') navPush('thread');
                        if (selectionMode) exitSelectionMode();
                        // v0.14.84 不再这里清 pendingPostCommand —
                        // 导航期间 AI 可能还没返回命令发帖响应，清掉会丢评论路由
                        rerender();
                    });
                    // v0.14.2 长按/右键 = 删除该聊天（微信式）
                    const triggerDelete = () => {
                        const isGroup = row.dataset.threadType === 'group';
                        const threadId = isGroup ? row.dataset.threadId : row.dataset.thread;
                        showChatDeleteMenu(threadId, isGroup, row);
                    };
                    row.addEventListener('contextmenu', (e) => {
                        e.preventDefault();
                        triggerDelete();
                    });
                    let lpTimer = null;
                    let lpStart = null;
                    row.addEventListener('touchstart', (e) => {
                        lpStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
                        if (lpTimer) clearTimeout(lpTimer);
                        lpTimer = setTimeout(() => {
                            row._suppressClick = true; // 长按触发后禁用本次 click
                            try { navigator.vibrate && navigator.vibrate(50); } catch {}
                            triggerDelete();
                        }, 600);
                    }, { passive: true });
                    row.addEventListener('touchmove', (e) => {
                        if (!lpTimer || !lpStart) return;
                        const dx = Math.abs(e.touches[0].clientX - lpStart.x);
                        const dy = Math.abs(e.touches[0].clientY - lpStart.y);
                        if (dx > 10 || dy > 10) { clearTimeout(lpTimer); lpTimer = null; }
                    }, { passive: true });
                    row.addEventListener('touchend', () => {
                        if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
                    });
                });
                // v0.14.0 创建群聊按钮（聊天列表顶部 + 空状态）
                screen.querySelector('#phone-create-group-btn')?.addEventListener('click', openCreateGroupModal);
                screen.querySelector('#phone-create-group-empty')?.addEventListener('click', openCreateGroupModal);
            } else {
                // 联系人页：一人一行，点开才有形象和"抽一张"；点开时再给里面的按钮绑事件
                const bindPersonDetail = (scope) => {
                    scope.querySelectorAll('.phone-gen-ref').forEach((btn) => {
                        btn.addEventListener('click', () => handleGenRef(btn.dataset.name, btn));
                    });
                    scope.querySelectorAll('.phone-lock-ref').forEach((btn) => {
                        btn.addEventListener('click', () => handleLockRef(btn.dataset.name));
                    });
                    scope.querySelectorAll('.phone-contact-anchor-edit').forEach((inp) => {
                        const save = () => handlePromptEdit(inp.dataset.name, inp.value.trim());
                        inp.addEventListener('blur', save);
                        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); inp.blur(); } });
                    });
                    scope.querySelectorAll('.phone-contact-ref[src]').forEach((img) => {
                        img.addEventListener('click', () => openImageLightbox(img.src));      // 人设图：就这一张
                    });
                    scope.querySelectorAll('.phone-gen-appearance').forEach((btn) => {
                        btn.addEventListener('click', () => handleGenerateAppearance(btn.dataset.name, btn));
                    });
                    scope.querySelectorAll('.phone-remove-contact').forEach((btn) => {
                        btn.addEventListener('click', () => { setOpenPerson(''); handleRemoveContact(btn.dataset.name); });
                    });
                };
                bindPersonDetail(screen);
                bindContactsTab(screen, bindPersonDetail);
                // 一键抽形象：开始 / 停
                screen.querySelector('#pp-batch-ref')?.addEventListener('click', () => handleBatchGenRef());
                screen.querySelector('#pp-batch-reroll')?.addEventListener('click', () => handleBatchGenRef('reroll'));
                screen.querySelector('#pp-unlock-all')?.addEventListener('click', () => handleUnlockAllRefs());
                screen.querySelector('#pp-lock-all')?.addEventListener('click', () => handleLockAllRefs());
                screen.querySelector('#pp-batch-stop')?.addEventListener('click', (e) => {
                    if (batchRefRun) { batchRefRun.stop = true; e.currentTarget.textContent = '画完这张就停'; e.currentTarget.disabled = true; }
                });
                // v0.14.1 / v0.14.2 联系人 tab 「💬 开始聊天」 → 加进 activeChats + 进入会话
                screen.querySelectorAll('.phone-start-chat').forEach((btn) => {
                    btn.addEventListener('click', () => {
                        const name = btn.dataset.name;
                        if (!name) return;
                        const ctx = getContext();
                        const chatId = ctx.chatId || 'default';
                        State.activateChatThread(chatId, name);
                        currentThread = name;
                        currentMessagesSubTab = 'chats';
                        if (selectionMode) exitSelectionMode();
                        // v0.14.84 不清 pendingPostCommand（同上）
                        rerender();
                    });
                });
                // v0.14.5 「显示所有世界书联系人」开关
                const showAllChk = screen.querySelector('#phone-contacts-show-all');
                if (showAllChk) {
                    showAllChk.addEventListener('change', (e) => handleShowAllContactsToggle(e.target.checked));
                }
                // v0.14.10 陌生人折叠区交互
                const stToggle = screen.querySelector('#phone-stranger-toggle');
                if (stToggle) {
                    stToggle.addEventListener('click', () => {
                        const body = screen.querySelector('.phone-stranger-body');
                        const arrow = stToggle.querySelector('.phone-stranger-toggle-arrow');
                        const isCollapsed = body.style.display === 'none';
                        body.style.display = isCollapsed ? 'block' : 'none';
                        if (arrow) arrow.innerHTML = icon(isCollapsed ? 'chevDown' : 'chevRight', 16);
                        sessionStorage.setItem('phone-stranger-section-collapsed', isCollapsed ? 'false' : 'true');
                    });
                }
                screen.querySelectorAll('.phone-stranger-edit').forEach(b => {
                    b.addEventListener('click', () => openStrangerEditModal(b.dataset.name));
                });
                screen.querySelectorAll('.phone-stranger-promote').forEach(b => {
                    b.addEventListener('click', () => promoteStrangerHandler(b.dataset.name));
                });
                screen.querySelectorAll('.phone-stranger-delete').forEach(b => {
                    b.addEventListener('click', () => deleteStrangerHandler(b.dataset.name));
                });
            }
        } else {
            screen.querySelector('[data-back]')?.addEventListener('click', () => {
                navLeaveThread();
                currentThread = null;
                if (selectionMode) exitSelectionMode();
                // v0.14.84 不清 pendingPostCommand（user 退出私聊后 AI 可能还没返回命令响应）
                rerender();
            });
            screen.querySelector('#phone-reroll-btn')?.addEventListener('click', handleReroll);
            // 🗂 multi-select toggle (alternative entry to long-press)
            screen.querySelector('#phone-multiselect-btn')?.addEventListener('click', () => {
                if (selectionMode) exitSelectionMode();
                else enterSelectionMode();
            });
            // 📤 命令角色发帖 (Phase D)
            screen.querySelector('#phone-cmd-post-btn')?.addEventListener('click', () => {
                if (currentThread) openCommandPostModal(currentThread);
            });
            // 0.26 有暗格楼主的群：让楼主发帖（代理 A，lib/dark-offer-run.js）
            screen.querySelector('#sp-offer-btn')?.addEventListener('click', () => { if (currentThread) DarkOffer.openOfferModal({ groupId: currentThread }); });
            // v0.14.0 📷 群聊生图按钮
            screen.querySelector('#phone-group-photo-btn')?.addEventListener('click', (e) => {
                const gid = e.currentTarget.dataset.groupId;
                if (gid) openGroupPhotoModeModal(gid);
            });
            // 暗格楼主的私聊页：拉他和他帖子里的女人进群（E）
            screen.querySelector('#phone-darkgroup-btn')?.addEventListener('click', () => { if (currentThread) openDarkGroup(currentThread); });
            screen.querySelector('#phone-shot-btn')?.addEventListener('click', () => { if (currentThread) ChatShotUI.openShotPanel({ thread: currentThread, container: getModalContainer(), relay: (o) => openRelayModal(o), viewer: viewerOpts() }); });   // 聊天截图（v27-P）
            // v0.14.0 ⚙ 群设置按钮
            screen.querySelector('#phone-group-settings-btn')?.addEventListener('click', (e) => {
                const gid = e.currentTarget.dataset.groupId;
                if (gid) openGroupSettingsModal(gid);
            });
            const input = screen.querySelector('#phone-input');
            const sendBtn = screen.querySelector('#phone-send-btn');
            const send = () => handleSendSMS(input?.value?.trim() || '', {});
            sendBtn?.addEventListener('click', send);
            bindStickerPanel(screen, (st, label) => handleSendSMS(label, { sticker: st.id }));   // 表情面板：点一张就发出去（v27-H2）
            input?.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
            });
            // Auto-scroll thread to bottom
            const body = screen.querySelector('#phone-thread-body');
            if (body) body.scrollTop = body.scrollHeight;
            // Wire bubble edit (single-tap reveals pencil; pencil swaps content for textarea)
            wireBubbleEditing(screen);
        }
    }
    if (currentApp === 'xhs') {
        bindXHSHandlers(screen, {
            onCompose: () => { xhsSetView('compose'); rerender(); },
            onRefresh: handleXhsRefresh,
            onClear: handleXhsClear,
            onOpenPost: (id) => { xhsSetView('detail', id); rerender(); },
            onBackToFeed: () => { xhsSetView('feed'); rerender(); },
            onSubmit: handleXhsSubmit,
            onComment: (text) => handleXhsComment(xhsDetailId(), text),
        });
    }
    if (currentApp === 'darkforum') {
        bindDarkForumHandlers(screen, {
            onRefresh: handleDarkRefresh,
            onClear: handleDarkClear,
            // 点开哪帖，哪帖的图插到最前面画；停了的这一帖接着画（v27-B）
            onOpenPost: (id) => { DarkDraw.bump(chatId, id); setDarkView('detail', id); rerender(); },
            onBackToFeed: () => { setDarkView('feed'); rerender(); },
            onCompose: () => { setDarkView('compose'); rerender(); },
            onSubmit: handleDarkSubmit,
            onReply: (text) => handleDarkReply(getDarkDetailId(), text),
            onMore: () => darkMoreReplies(getDarkDetailId()),
            onJob: (act, id) => { if (act === 'retry') DarkBatch.retry(chatId, id); else DarkBatch.drop(chatId, id); },
            onDrawResume: () => { DarkDraw.resumeAll(chatId); rerender(); },
        });
    }
    if (currentApp === 'moments') {
        bindMomentsHandlers(screen, {
            onRefresh: handleMomentsRefresh,
            onClear: handleMomentsClear,
            onCompose: () => { momentsSetView('compose'); rerender(); },
            onBackToFeed: () => { momentsSetView('feed'); rerender(); },
            onSubmit: handleMomentsSubmit,
            onLike: handleMomentsLike,
            onComment: handleMomentsComment,
        });
    }
    if (currentApp === 'forum') {
        bindForumHandlers(screen, {
            onRefresh: handleForumRefresh,
            onClear: handleForumClear,
            onOpenPost: (id) => { forumSetView('detail', id); rerender(); },
            onBackToFeed: () => { forumSetView('feed'); rerender(); },
            onCompose: () => { forumSetView('compose'); rerender(); },
            onSubmit: handleForumSubmit,
            onReply: (text) => handleForumReply(getForumDetailId(), text),
        });
    }
    if (currentApp === 'notify') {      // v27-S 通知页：点一条跳过去、全部已读
        NotifyApp.bindNotify(screen, State.getChatState(chatId), { onOpen: (open) => openNotice(open), onChanged: () => rerender() });
    }
    if (currentApp === 'settings') {
        bindSettingsHandlers(screen, {
            onImportContact: handleImportContact,
            onGenRef: handleGenRef,
            onLockRef: handleLockRef,
            onRemoveContact: handleRemoveContact,
            onModelChange: handleModelChange,
            onComfyuiUrlChange: handleComfyuiUrlChange,
            onToggleLore: handleToggleLore,
            onToggleWorldContext: handleToggleWorldContext,
            onRefresh: handleSettingsRefresh,
            onApiSave: handleApiSave,
            onApiTest: handleApiTest,
            onApiTriggerNow: () => toastr.info('该功能保留给手动调用，目前消息生成走主聊天 AI'),
            onComfyuiTest: handleComfyuiTest,
            onFetchModels: handleFetchModels,
            onPromptEdit: handlePromptEdit,
            onGenAppearance: handleGenerateAppearance,
            // World-book scoped contacts (v0.10.4)
            onShowAllToggle: handleShowAllContactsToggle,
            onAutoLinkToggle: handleAutoLinkToggle,
            onRestoreHidden: handleRestoreHiddenPeople,
            onOpenContacts: () => { currentApp = 'messages'; currentThread = null; currentMessagesSubTab = 'contacts'; rerender(); },
            getAutoLinkInfo: () => autoLinkInfo,
            onBatchAssignOrphans: openBatchAssignOrphansModal,
            onDeleteOrphans: handleDeleteAllOrphans,
            onImportFromOtherWorld: openImportFromOtherWorldModal,
            onEditContactSourceBook: openEditContactSourceBookModal,
            onCleanupOrphanChats: openCleanupOrphanChatStatesModal,
            onResetPicUrls: handleResetPicUrls,           // v0.14.86 重置 picUrls + post.images
            onResetAllImages: handleResetAllImages,        // v0.14.86 核弹（含 anchor.referenceImage）
        });
    }

    // Global reroll handler — single source of truth for all `.phone-img-reroll-btn` buttons
    // emitted by renderImagesGrid. Replaces per-app onRerollPic wiring.
    screen.querySelectorAll('.phone-img-reroll-btn').forEach((/** @type {HTMLButtonElement} */ btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const picTag = btn.dataset.pic;
            if (picTag) rerollPicSlot(picTag);
        });
    });

    // 0.22.0 发帖页的配图行、评论框的带图按钮、帖子下面的那排按钮
    paintComposeRows(screen);
    paintCommentImages(screen);
    paintPostActions(screen);

    triggerPicSlots(screen);

    // Re-apply .selected to cells whose URL is in the current selection set (selection survives re-render)
    reapplySelectionToVisibleCells();
    updateSelectionToolbar();
}

// ─────────────────────────────────────────────────────────────────────────
// Event wiring
// ─────────────────────────────────────────────────────────────────────────

function bindEvents() {
    eventSource.on(event_types.CHAT_COMPLETION_PROMPT_READY, onPromptReady);
    eventSource.on(event_types.MESSAGE_RECEIVED, onMessageReceived);
    eventSource.on(event_types.MESSAGE_UPDATED, onMessageReceived); // re-parse on edits
    // v0.14.63 STREAM_TOKEN_RECEIVED 监听已移除（串联模式 — 等消息生成完才走 onMessageReceived）
    eventSource.on(event_types.GENERATION_STARTED, onGenerationStarted);
    eventSource.on(event_types.CHAT_CHANGED, () => {
        currentThread = null;
        if (selectionMode) exitSelectionMode();
        pendingPostCommand = null;
        pendingTurnNote = null;
        for (const k of Object.keys(composeImages)) { composeImages[k] = []; commentImages[k] = []; }
        _unreadStory = 0; syncUnreadBadge();
        xhsSetView('feed'); forumSetView('feed'); momentsSetView('feed');
        rerender();
        autoLinkAndRefresh();      // 换了卡、换了聊天：重新读这张卡的世界书
    });
}

const PHONE_BOOKEND_RE = /===\s*user\s*(?:消息|指令|场景)\s*===\s*([\s\S]*?)\s*===\s*完\s*===/;
const PHONE_OOC_RE = Story.PHONE_OOC_RE;

/**
 * 0.19.0 这一回合是手机回合还是正文回合：看酒馆里离末尾最近的那一楼用户消息。
 * 从手机界面发出去的（带手机指令）是手机回合，只出手机消息；在酒馆输入框里打的是正文回合，照预设写正文。
 * 重新生成、滑动换一条时最后一楼还是那句用户消息，判断不变。
 * @param {number} [before] 只看这一楼之前的（收到回复时传回复那一楼的下标）
 */
function lastUserFloor(before) {
    const floors = getContext().chat || [];
    for (let i = (before ?? floors.length) - 1; i >= 0; i--) {
        if (floors[i]?.is_user && !floors[i].is_system) return { idx: i, mes: String(floors[i].mes || '') };
    }
    return { idx: -1, mes: '' };
}
function isPhoneTurn(before) {
    return Story.isPhoneRequest(lastUserFloor(before).mes);
}

// 代号 Z：手机回合是在哪个对话里发的。发的时候记下（handleSendSMS 这几处），回话回来时认它，不认那时他开着的对话——
// 回话回来以前他切到别的对话，原来叫楼主发帖、要照片、"上次那张"这些就落到了眼下开着的那个对话里（或者干脆不发）。
let _sentThread = null;   // { chatId, thread }
function noteSentThread(chatId, thread) { _sentThread = { chatId, thread: thread || null }; }
/**
 * 这一回合的对话：先看他发的那一楼里的手机指令（目标是谁、哪个群；重新生成、刷新页面以后也对得上），
 * 再看发的时候记下的，都没有才用眼下开着的。
 */
function replyThread(chatId, userText) {
    const sent = _sentThread && _sentThread.chatId === chatId ? _sentThread.thread : null;
    const req = Story.parsePhoneRequest(userText);
    if (req?.kind === 'sms' && req.target) {
        if (sent && !isGroupThread(sent) && sent === req.target) return sent;
        if (State.findContact(req.target)) return req.target;
    }
    if ((req?.kind === 'group' || req?.kind === 'grouppic') && req.group) {
        if (sent && isGroupThread(sent) && State.findGroup(sent)?.name === req.group) return sent;
        const g = (State.load().groups || []).find(x => x.name === req.group && !x.deletedAt);
        if (g) return g.id;
    }
    return sent || currentThread;
}

/**
 * 这一回合用户发的那条消息在 prompt 里的下标。
 * 手机回合：取最后一条带手机指令的 user 消息；正文回合：取内容里带着用户那句原话的 user 消息
 * （预设会在用户那句后面再放好几条 user 角色的说明，不能直接取最后一条）。找不到返回 -1。
 */
function currentUserIdx(promptChat) {
    const u = lastUserFloor();
    if (!Story.isPhoneRequest(u.mes)) return Story.findUserTurnIdx(promptChat, u.mes);
    let last = -1;
    for (let i = promptChat.length - 1; i >= 0; i--) {
        if (promptChat[i]?.role !== 'user') continue;
        if (last < 0) last = i;
        if (typeof promptChat[i].content === 'string' && PHONE_OOC_RE.test(promptChat[i].content)) return i;
    }
    return last;
}

/**
 * 这回合之前，手机里真正说过的几句话（用户说的、角色回的），给电脑上的服务判断"再来一张"接的是什么。
 * 从酒馆的楼层里取，不从 prompt 里取：prompt 里混着预设自己加的 user / assistant 消息。
 */
function recentPhoneTalk() {
    const floors = getContext().chat || [];
    const out = [];
    let skippedCurrent = false;
    for (let i = floors.length - 1; i >= 0 && out.length < 6; i--) {
        const m = floors[i];
        if (!m) continue;
        if (m.is_user) {
            if (!skippedCurrent) { skippedCurrent = true; continue; }   // 最后一条用户消息是这回合的
            const hit = String(m.mes || '').match(PHONE_BOOKEND_RE);
            if (hit) out.push(hit[1].trim().slice(0, 200));
        } else {
            const raw = String(m.extra?.smartPhoneOriginal || '');
            if (raw) out.push(raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300));
        }
    }
    return out.reverse().join(' ／ ');
}

async function onPromptReady(eventData) {
    const s = State.load();
    if (!s.enabled) return;

    // v0.14.26 检测插件内部 quiet 调用（NPC 评论 / 视觉档案外貌生成 等走 generateQuietPrompt
    // 路径），跳过 strip + 协议 push。否则 AI 会把 NPC 评论请求当成手机指令，输出 PHONE 块
    // 而不是我们需要的 JSON 数组，导致朋友圈/论坛/小红书 NPC 评论生成失败。
    // v27-W 按这份提示词里的字认内部调用（lib/phone-api.js markInternal），不用全局开关：开关开着时他发的那一句会被一起跳过
    if (isInternalPromptChat(eventData.chat)) return;
    if (!Array.isArray(eventData.chat)) return;

    const ctx0 = getContext();
    const userName = ctx0.name1 || '';
    const chatId0 = ctx0.chatId || 'default';
    // 名单只列这张卡的人（原来把所有卡的联系人都列进去）；人多时只列名字
    const listed = s.worldbook?.showAllContacts ? s.contacts : partitionContacts(s.contacts, getActiveBookNames()).visible;
    const forList = listed.length ? listed : s.contacts;
    const digest = Story.feedDigest(State.getChatState(chatId0), forList.map(c => c.name), userName);

    // 0.19.0 按回合分。正文回合（在酒馆输入框里打的）：预设原样不动，不加手机协议；
    // 手机楼层写成"手机记录"给 AI 看，再在用户那句前面放一小段说明（有人发消息时怎么附手机块）。
    // 不是这一回合的正式生成（别的扩展在后台调的 quiet；卡里的脚本自己发的请求，比如"补记要"）：
    // 只把手机楼层改成记录，不放说明、不加手机协议。认法：酒馆开始一次生成时会先发"开始生成"，
    // 脚本自己发的请求没有这一步；正式生成的提示词里还带着聊天记录（有 assistant 消息）。
    const hasHistory = eventData.chat.some(m => m?.role === 'assistant') || (ctx0.chat || []).length <= 1;
    const isMain = hasHistory && (eventData.dryRun || _mainGenPending);
    if (isMain && !eventData.dryRun) _mainGenPending = false;
    const quietByOthers = !isMain;
    if (!isPhoneTurn() || quietByOthers) {
        const st = Story.rewritePhoneHistory(eventData.chat, ctx0.chat || [], { mode: 'story', userName });
        if (!quietByOthers && (listed.length || st.records)) {
            // 不在楼层里的手机上的事（他发的帖、评论、转发、加好友、匿名论坛）：正文回合原来完全看不到
            const happened = Journal.recall(chatId0, { mode: 'story', skipFloor: true, budget: 1600 });
            const note = Story.buildStoryNote({ userName, contactNames: forList.map(c => c.name), digest, hasRecords: st.records > 0, happened });
            const at = Story.findUserTurnIdx(eventData.chat, lastUserFloor().mes);
            eventData.chat.splice(at >= 0 ? at : eventData.chat.length, 0, { role: 'system', content: note });
        }
        if (!quietByOthers) { const at = Story.findUserTurnIdx(eventData.chat, lastUserFloor().mes); eventData.chat.splice(at >= 0 ? at : eventData.chat.length, 0, { role: 'system', content: ClockHook.storyLine(chatId0) }); }   // v27-T 告诉正文现在周几几点
        if (!eventData.dryRun) console.log(`[smart-phone] ${quietByOthers ? '别的脚本发的请求（不放手机说明）' : '正文回合'}：手机记录 ${st.records} 行${st.dropped ? `，更早的 ${st.dropped} 行从略` : ''}`);
        return;
    }

    // ── 以下是手机回合 ──

    // v0.14.24 单轨化 STEP 1：原地 strip 预设的格式/字数/扩写冲突 token。
    // 在 chat 数组上修改，让 AI 看不到 <输出模板> / <正文> / 字数 / 扩写任务等。
    // 比 prompt 描述层"覆盖"更稳：直接从输入剥掉冲突指令。
    for (const msg of eventData.chat) {
        if (msg && typeof msg.content === 'string') {
            msg.content = Protocol.stripConflictingPresetTokens(msg.content);
        }
    }

    // 聊天记录里的手机楼层（0.19.0 起由 story-link.js 统一改写）：
    //   · 现在开着的这个对话：用户那句只留他真说的话，她的回复还原成当时的 PHONE 块原文
    //     （图片的 tag 不还原，只留 <pic/>，免得露骨的 tag 带偏后面的图）；
    //   · 别的对话、发帖指令：写成一段"手机记录"，标明只有收发的两方知道
    //     （原来用户那句光秃秃留在记录里、看不出是发给谁的，她的回复只剩一个 📱）；
    //   · 正文楼层原样留着，所以手机里的她知道正文里发生过什么。
    {
        const curGroup = currentThread && isGroupThread(currentThread) ? State.findGroup(currentThread) : null;
        const st = Story.rewritePhoneHistory(eventData.chat, ctx0.chat || [], {
            mode: 'phone',
            currentTid: currentThread || '__global__',
            currentGroupName: curGroup?.name || '',
            skipIdx: currentUserIdx(eventData.chat),
            userName,
            budget: 2000,
        });
        if (!eventData.dryRun) console.log(`[smart-phone] 手机回合（${currentThread || '没开对话'}）：还原 ${st.restored} 条回复、${st.said} 句用户的话，别的对话写成记录 ${st.records} 行`);
    }

    const contacts = forList.map((c) => ({ name: c.name, note: forList.length > 12 ? '' : (c.title || c.note) }));
    const lore = (s.worldbook?.importedEntries || []).filter((e) => e.type === 'lore' && e.enabled);

    // v0.14.0 当前 thread 是群聊时，主动注入所有群成员的核心人设
    // 绕过 ST 默认关键词触发机制，让 AI 看见每个成员的口癖/性格/称呼
    let activeGroup = null;
    if (currentThread && isGroupThread(currentThread)) {
        const group = State.findGroup(currentThread);
        if (group) {
            // v0.14.85 群成员档案从 1500 字削到 600 字（保核心性格/口癖/称呼/anchor 提示，
            // 删 verbose lore + 复杂背景）— Flash 等小模型 context 紧张，群成员人数多时容易爆
            // 12-19 群里的网友：用网友的短档案；别的聊天里加的网友不算（网友只在加上他的那个聊天里）
            const members = groupMembersHere(group, chatId0)
                .map(m => ({
                    name: m.nameSnapshot,
                    profile: (m.contact.net ? Social.netFriendGroupProfile(m.contact, userName || '他', State.getChatState(chatId0)) : (contactText(m.contact) || m.contact.note || '')).slice(0, 600),
                }));
            activeGroup = { name: group.name, members };
        }
    }

    // v28-U8 当面相处的回合（他说"我来了"、当面说的做的、"我走了"）：整份提示词换成当面的写法（lib/meet-run.js），不带短信的那几段
    {
        const u = lastUserFloor();
        const mreq = MeetRun.isMeetTurn(u.mes);
        if (mreq) {
            try {
                if (!eventData.dryRun) ClockHook.markFloor(ctx0.chat?.[u.idx], chatId0);
                const built = await MeetRun.buildPrompt({ req: mreq, thread: replyThread(chatId0, u.mes), activeGroup, forList, userIdx: u.idx, userMes: u.mes, dryRun: !!eventData.dryRun });
                const host = PhonePrompt.hostOwnedMessages(eventData.chat);
                eventData.chat.splice(0, eventData.chat.length, ...host, ...built.messages);
                const chars = built.messages.reduce((n, m) => n + String(m.content || '').length, 0);
                window.__smartPhone_lastOwnPrompt = { at: Date.now(), kind: 'meet', chars, messages: built.messages.length, host: host.length, ...built.stats };
                if (!eventData.dryRun) console.log(`[smart-phone] 当面相处的回合（${mreq.meetState}）：${built.messages.length} 条 ${chars} 字`);
                return;
            } catch (e) {
                console.error('[smart-phone] 当面的提示词没组成，这一回合照手机回合发', e);
            }
        }
    }

    // v0.14.8 传当前 SD 模型 → protocol 按 model 给陌生角色不同 pic prompt 建议
    const currentModel = s.imageGen?.currentModel || 'wai_anihentai';

    // v0.14.39 检测本回合是否 STRICT 手机指令模式（用户消息含 [实时手机指令——]）
    // v0.14.40 进一步检测是否明确请求图片（仅 STRICT + image-request 才注入 AV 多图）。
    // v0.14.44 ⚠️ 关键修复：之前 4 个正则全要求 `[` 或 `【` 前缀，但 makeRequestSafe 把这些括号
    //   剥成空格 → 用户消息里只有裸的 `实时手机指令——手机短信`，正则全部失败 → isStrictTurn
    //   永远 false → noPicMetaRule / AV 段从未注入 → AI 只能靠 protocol 自然语言 "Request:" 启发式
    //   判 STRICT，regenerate 时尤其不稳（reroll 命中率骤降）。改成匹配实际存活的裸标记。
    // 缺一不可：
    //   STRICT + image-request → AV 多图（含 pic）
    //   STRICT + 无 image-request → 纯文字 SMS/GMSG，无 pic
    //   非 STRICT → 正常 RP prose
    // v0.14.44 audit fix: 协议里 3 个 OOC builder 用了 2 种分隔符（buildSendOOC 用 ——；
    //   buildPostOOC + buildGroupPostCommandOOC 用 ·），且 buildGroupPostCommandOOC 的 marker
    //   词是 "实时群聊生图指令" 不是 "实时手机指令"。需同时覆盖 3 种变体。
    // v0.14.60 NORMAL 模式已废除 — 永远 STRICT。只判 isImageRequest（决定是否注入 pic 段）
    // v0.14.64 补 "看 + 身体部位" 类（"看看小穴"/"看下奶"/"瞧瞧屁股" 等 user 直接索取身体部位的句式）
    // 之前只覆盖了"看看你/她/妈/姐"代词形式，没覆盖具体部位 → 用户说"看看小穴"被判 isImageRequest=false
    // → noPicMetaRule 注入"严禁嵌 pic" → AI 只发文字不发图。补全后命中这类索取
    // 0.25：这张表原样搬到 lib/image-request.js（帖子下面叫楼主发照片也用它）
    const IMAGE_REQUEST_RE = SHARED_IMAGE_REQUEST_RE;
    const isStrictTurn = true; // 永远 STRICT — buildProtocolPrompt 兼容性保留
    let isImageRequest = false;
    let isForwardTurn = false;      // 这一回合是把帖子转给她看
    let lastUserTxt = '';
    let lastUserSaid = '';
    let recentTxt = '';
    const BOOKEND_RE = /===\s*user\s*(?:消息|指令|场景)\s*===\s*([\s\S]*?)\s*===\s*完\s*===/;
    if (Array.isArray(eventData.chat)) {
        const i = currentUserIdx(eventData.chat);
        if (i >= 0) {
            const txt = String(eventData.chat[i].content || '');
            lastUserTxt = txt;
            // 0.15.0: 只拿用户在手机里真说的那句话来判断要不要图（整条消息里可能并进了预设、世界书的字）
            const saidM = txt.match(BOOKEND_RE);
            lastUserSaid = saidM ? saidM[1].trim() : '';
            // 命令角色发帖、群聊生图指令：一定会出图
            // 把帖子转给她看的那一回合不算要图：他说的话和帖子的内容里都会有"照片"两个字，
            // 原来因此被当成"要照片"，她回话时硬配了一张自拍（12-18 真机上查到的）
            isForwardTurn = /〔转发[^〕]{0,20}的帖子〕/.test(lastUserSaid || txt);
            // 转发聊天记录的回合：转来的内容里常有"照片"两个字，只拿他自己打的那一句来判断要不要图
            const saidOwn = /〔转发聊天记录〕/.test(lastUserSaid || txt) ? String(lastUserSaid || txt).split('〔转发聊天记录〕')[0] : (lastUserSaid || txt);
            if ((!isForwardTurn && IMAGE_REQUEST_RE.test(saidOwn)) || /命令角色发帖|实时群聊生图指令/.test(txt)) {
                isImageRequest = true;
            }
            recentTxt = recentPhoneTalk();
        }
    }
    // 0.25 跟暗格楼主私聊：这一回合发不发照片由 lib/dark-op.js 定（发的话 12 张的画面插件定好了，模型只配话、pic 写占位）
    const darkPhoto = darkOpPhotoFlag(chatId0, currentThread);
    if (darkPhoto !== null) isImageRequest = darkPhoto;
    // v28-U3 他叫 A 去叫 B 拍照：A 这一回不按要图的回合组；B 这儿有等着发的照片：按要图的回合组
    if (darkPhoto === null && currentThread && !isGroupThread(currentThread) && !/命令角色发帖|实时群聊生图指令/.test(lastUserTxt)) {
        if (isImageRequest && Errand.photoIsForOther(lastUserSaid, { teller: currentThread, people: Errand.peopleOf(State, chatId0) })) isImageRequest = false;
        else if (!isImageRequest && !isForwardTurn && Errand.wantsPhoto(State.getChatState(chatId0), currentThread)) isImageRequest = true;
    }
    // v28-U2 叫网友去暗格发帖的那一回合：照片在帖子里，聊天里这一回合不发（话里有"照片""几张"也不按要图的回合组）
    if (currentThread && NetPost.pendingFor(chatId0, currentThread)) isImageRequest = false;
    // 0.26 他要的是一张已经有的照片（"上次那张""酒店那张"）：照来历找到原图，这一回合不画新的，回来以后贴原图（lib/photo-prov.js，v27-G）
    if (!eventData.dryRun && photoResendPlan(chatId0, lastUserSaid, { forward: isForwardTurn, darkPhoto, lastUserTxt })) isImageRequest = false;
    // 0.15.0: 写图片 tag 用的几张大表（体位、服装、镜头、场景、多图叙事）不再放在提示词里，
    // 要图的回合向电脑上的 draw-poses 服务取相关的几份；不要图的回合不放。取不到时协议里用简表。
    let picGuide = '';
    // dryRun 是酒馆在算字数、预览提示词，不是真的要发，不去取
    if (isImageRequest && !eventData.dryRun && !darkPhoto) {
        const isGroupTurn = /手机群聊|群聊生图指令/.test(lastUserTxt);
        try {
            const g = await window.smartImageGen?.picGuide?.({
                text: lastUserSaid || lastUserTxt.slice(0, 600),
                recent: recentTxt,
                thread: /命令角色发帖/.test(lastUserTxt) ? 'post' : (isGroupTurn ? 'group' : 'sms'),
            });
            if (g?.text) picGuide = g.text;
            window.__smartPhone_lastPicGuide = g ? { at: Date.now(), files: g.files, chars: g.text.length, nsfw: g.nsfw, multi: g.multi } : { at: Date.now(), files: null };
        } catch (e) {
            console.warn('[smart-phone] 写图片 tag 的表没取到，用简表', e);
        }
    }
    const includeAVSections = isImageRequest && !darkPhoto;
    // v0.14.43 NPC 排除名单（user 点 🎲 换 NPC 后注入）
    const rerollExclude = (window.__smartPhone_rerollExcludeNpcs && window.__smartPhone_rerollExcludeNpcs.size > 0)
        ? Array.from(window.__smartPhone_rerollExcludeNpcs)
        : [];
    // v0.14.49 双 Pass 加速模式（实验性，settings.imageGen.splitPicGen 控制）
    const splitPicGen = !!s.imageGen?.splitPicGen;

    const styleRule = Protocol.buildProtocolPrompt({
        contacts, lore, activeGroup, currentModel, includeAVSections, isStrictTurn, isImageRequest,
        noPicTurn: isForwardTurn,
        rerollExcludeNpcs: rerollExclude,
        splitPicGen,
        picGuide,
        fixedPics: darkPhoto ? DARK_SET_SIZE : 0,   // 暗格楼主发照片：画面插件定好了（D）
        storyLink: { userName, digest, clock: ClockHook.routineBlock(chatId0, { thread: currentThread || '', groupMembers: activeGroup?.members?.map(m => m.name) || null }) },   // v27-T 她这会儿在干什么、照片背景
    });

    // 0.21.0 手机回合用插件自己的一套提示词（不带写正文的预设）：从酒馆的楼层直接组，
    // 末尾放"怎么写才像真人"。设置里"手机里的内容用插件自己的提示词"关掉就走下面的老办法。
    if (s.api?.ownPrompt !== false) {
        try {
            const u = lastUserFloor();
            if (!eventData.dryRun) ClockHook.markFloor(ctx0.chat?.[u.idx], chatId0);   // v28-U1 他这一楼记上故事时间（以后的回合标"隔了多久"）
            const req = Story.parsePhoneRequest(u.mes) || { kind: 'sms', target: currentThread || '' };
            const cast = [await phoneCastBlock({ req, activeGroup, forList, userName, chatId: chatId0 }), turnNotes(req, userName, chatId0), PhotoProv.pendingNote(chatId0)].filter(Boolean).join('\n\n');
            const curGroup = currentThread && isGroupThread(currentThread) ? State.findGroup(currentThread) : null;
            // 表情包（v27-H2）：这一回合掷中了才放"可以发一张表情包"那一段；库是空的、在算字数、暗格楼主发 12 张的回合不放
            const stickerNote = eventData.dryRun || darkPhoto ? '' : Stickers.turnBlock({ kind: req.kind, names: req.kind === 'group' ? (activeGroup?.members || []).map(m => m.name) : [req.target || currentThread || ''], groupName: curGroup?.name || '', said: lastUserSaid || req.text || '' });
            const built = PhonePrompt.buildPhoneTurnPrompt({
                floors: ctx0.chat || [], currentIdx: u.idx, request: u.mes,
                jailbreak: LiveStyle.PLAIN_JAILBREAK,
                head: LiveStyle.phoneHead({ userName: userName || '他' }),
                clock: ClockHook.phoneLine(chatId0),   // v27-T 现在是周几几点
                // v28-U1 离这个对话上一条过了多久、她这会儿在干什么（放在他这句前面）；聊天记录里隔得久的地方标一行
                timeNote: (req.kind === 'sms' || req.kind === 'group' || req.kind === 'grouppic') ? ClockHook.gapNote(chatId0, { thread: currentThread || '', members: curGroup ? (activeGroup?.members || []).map(m => m.name) : null, userName }) : '',
                gapMark: ClockHook.gapMark(chatId0),
                cast, protocol: styleRule,
                style: darkOpStyle(req, userName, lastUserSaid) || LiveStyle.styleForTurn(req.kind, req.platform || '', { userName: userName || '他', count: req.kind === 'sms' && !isImageRequest ? LiveStyle.pickSmsCount(req.text || lastUserSaid) : 0, net: req.kind === 'sms' && !!State.findContact(req.target || currentThread || '')?.net, netGender: State.findContact(req.target || currentThread || '')?.netData?.gender || '', heat: req.kind === 'post' ? (pendingPostCommand?.oily || '') : '', picTurn: isImageRequest && !isForwardTurn, said: lastUserSaid || req.text || '' }),
                currentTid: currentThread || '__global__', currentGroupName: curGroup?.name || '', userName,
                // 让网友发帖的那一回合也一样：正文、别的对话不给她看（原来只管私聊）
                outsider: (req.kind === 'sms' || req.kind === 'post') && !!State.findContact(req.target || currentThread || '')?.net,
                // 她（她们）知道的、手机上别处的事（索引里按谁知道什么挑过）
                memory: journalForTurn(req, chatId0, curGroup, u.idx),
                // 这个对话里后台写进来的消息（她主动找他、群里自己聊的）不在楼层里，按楼层位置插回去（v27-C）
                // v28-U8 "到了她那儿""见过面"那两条分隔也按楼层插回去（他走了以后再发短信，她知道刚才当面见过）
                extras: [...ReachOut.promptItems(State.getChatState(chatId0), { thread: currentThread || '', userName, groupName: curGroup?.name || '' }), ...Meet.promptItems(State.getChatState(chatId0), { thread: currentThread || '', userName })].sort((a, b) => a.floorAt - b.floorAt),
            });
            // 表情包那一段放在整份提示词最后（放在写法前面会被写法末尾"这一回合只回 1 条文字消息"盖掉，v27-H2 实测）
            if (stickerNote) built.messages.push({ role: 'system', content: stickerNote });
            // 酒馆自己要回头找的那几条（TauriTavern 的 Agent 系统提示词）原样留在最前面，不然它这一回合直接报错
            const host = PhonePrompt.hostOwnedMessages(eventData.chat);
            eventData.chat.splice(0, eventData.chat.length, ...host, ...built.messages);
            const chars = built.messages.reduce((n, m) => n + String(m.content || '').length, 0);
            window.__smartPhone_lastOwnPrompt = { at: Date.now(), kind: req.kind, chars, messages: built.messages.length, host: host.length, hostChars: host.reduce((n, m) => n + String(m.content || '').length, 0), ...built.stats };
            if (!eventData.dryRun) console.log(`[smart-phone] 手机回合用自己的提示词（${req.kind}）：${built.messages.length} 条 ${chars} 字；正文 ${built.stats.story} 段、这个对话 ${built.stats.thread} 条、别的对话的记录 ${built.stats.records} 行`);
            return;
        } catch (e) {
            console.error('[smart-phone] 自己的提示词没组成，这一回合照老办法（带预设）发', e);
        }
    }

    // v0.14.24 单轨化 STEP 2：strip 之后再 push 协议（协议本身免疫被洗）。
    // 协议放 chat 末尾让它成为 AI 看到的最后一段（位置最高权重）。
    eventData.chat.push({ role: 'system', content: styleRule });
}

// 12-19 手机上的事的索引（lib/journal.js）：这一回合要说话的人知道的、不在眼前这个对话里的事，带真实先后。
// 私聊：她一个人知道的；群聊：群里各人知道的，标着谁知道；让她发帖：她知道的。
// 眼前这个对话自己的一来一回已经整段在提示词里，不重复放。网友只知道点了她名字的事。
/** 群写成索引要的样子：id、群名、成员名字。 */
function journalGroup(g) {
    if (!g) return null;
    return { id: g.id, name: g.name, members: State.resolveGroupMembers(g).filter(m => !m.isDeleted).map(m => m.nameSnapshot) };
}
/** 从手机发出去的一句：先记一条只有他那句话的（她回了以后，onMessageReceived 按同一层楼换成带回话的）。 */
function journalSent(chatId, req, group = null) {
    try {
        const at = (getContext().chat || []).length + 1;   // 他这句进第 N 层，她的回复进第 N+1 层
        Journal.logTurn(chatId, { req, parsed: null, group: journalGroup(group), ref: `floor:${at}` });
    } catch (e) { console.warn('[smart-phone] 发出去的这句没记进索引', e); }
}
function journalForTurn(req, chatId, curGroup, userIdx = -1) {
    try {
        // 这一回合发出去时先记的那条（他这一句就在提示词里），不放
        const excludeRefs = userIdx >= 0 ? [`floor:${userIdx + 1}`] : [];
        if (req?.kind === 'group' || req?.kind === 'grouppic') {
            const g = curGroup || (State.load().groups || []).find(x => x.name === req.group && !x.deletedAt);
            if (!g) return '';
            const speakers = State.resolveGroupMembers(g).filter(m => !m.isDeleted).map(m => JournalWho.speaker(chatId, m.nameSnapshot, m.contact || null));
            return Journal.recall(chatId, { mode: 'group', speakers, excludeVenues: [`group:${g.id}`], excludeRefs, budget: 2200 });
        }
        const who = req?.target || (currentThread && !isGroupThread(currentThread) ? currentThread : '');
        if (!who) return '';
        // 发帖那一回合：开着的是她的私聊时，私聊记录已经在提示词里
        const ex = currentThread === who ? [`sms:${who}`] : [];
        // v28-U3 别人传过来、还没给他回音的话（他叫 A 去叫她做的事），和"这一句是叫她去跟别人说"
        const uName = getContext().name1 || '';
        const errand = req?.kind === 'sms' ? Errand.turnNote(State.getChatState(chatId), who, { userName: uName, ago: (st) => Clock.ago(State.getChatState(chatId), st) }) : { text: '', refs: [] };
        const teller = req?.kind === 'sms' ? Errand.tellerNote(req.text, { teller: who, people: Errand.peopleOf(State, chatId), userName: uName }) : '';
        const back = req?.kind === 'sms' ? Errand.backNote(State.getChatState(chatId), who, { userName: uName }) : { text: '', refs: [] };   // 她托过话的那件事有了下文
        return [Journal.recall(chatId, { mode: 'one', speakers: [JournalWho.speaker(chatId, who)], excludeVenues: ex, excludeRefs: [...excludeRefs, ...errand.refs, ...back.refs], budget: req?.kind === 'post' ? 1200 : 2200 }), errand.text, back.text, teller].filter(Boolean).join('\n\n');
    } catch (e) {
        console.warn('[smart-phone] 索引没取出来', e);
        return '';
    }
}

// 人物和世界那一段：这个对话里的人的档案、他自己、世界的底子、通讯录里还有谁。
// 世界的底子要读世界书，按聊天记一份（两分钟内不重读；酒馆算字数时会连着触发好几回）。
let _worldTextCache = { key: '', at: 0, text: '' };
async function phoneCastBlock({ req, activeGroup, forList, userName, chatId }) {
    const ctx = getContext();
    const fill = (t) => { try { return ctx.substituteParams ? ctx.substituteParams(String(t || '')) : String(t || ''); } catch { return String(t || ''); } };
    let profiles = [];
    if (activeGroup?.members?.length) {
        profiles = activeGroup.members.map(m => ({ name: m.name, text: m.profile, cap: 700 }));
    } else {
        const name = (req.kind === 'post' ? req.target : '') || req.target || (currentThread && !isGroupThread(currentThread) ? currentThread : '');
        if (name) {
            const c = State.findContact(name);
            const traits = WB.personTraits(name);
            const text = [contactText(c) || c?.note || '', traits && !String(contactText(c)).includes(traits.slice(0, 40)) ? `【性格和说话】\n${traits}` : ''].filter(Boolean).join('\n\n');
            profiles = [{ name, text: fill(text), cap: 4500 }];
        }
    }
    const key = `${chatId}|${WB.getActiveBookNames().join(',')}`;
    if (_worldTextCache.key !== key || Date.now() - _worldTextCache.at > 120000) {
        let text = '';
        try {
            const entries = await WB.getEffectiveWorldContextEntries(State.getWorldContext());
            if (entries.length) text = await WB.fetchWorldContextText(entries, { maxCharsPerEntry: 1500 });
        } catch (e) { console.warn('[smart-phone] 世界的底子没读到', e); }
        _worldTextCache = { key, at: Date.now(), text };
    }
    const ch = ctx.characters?.[ctx.characterId] || {};
    const card = [ch.description, ch.scenario].filter(Boolean).join('\n');
    const shown = new Set(profiles.map(p => p.name));
    // v28-U7 卡里"她们怎么对他"的规矩（宠溺、零抗拒、位次、嫌弃……）；跟网友一对一聊的回合不带（网友不是卡里的人）
    const netOnly = profiles.length === 1 && !!State.findContact(profiles[0].name)?.net;
    const conduct = netOnly ? '' : await WB.getConductRules({ userName: userName || '他', fill });
    return PhonePrompt.buildCastBlock({
        conduct,
        userName: userName || '他',
        persona: fill(ctx.powerUserSettings?.persona_description || ''),
        profiles, world: fill(_worldTextCache.text), card: fill(card),
        // 跟网友聊的回合不带通讯录：他们不认识这张卡里的人
        others: profiles.length === 1 && State.findContact(profiles[0].name)?.net ? [] : (forList || []).filter(c => !shown.has(c.name)).map(c => ({ name: c.name, note: c.title || c.note || '' })),
        groupName: activeGroup?.name || '',
    });
}

// v0.14.30 同 FROM 连续 ≥ 2 条 SMS 的 TIME 单调重排
// 用途：AI 输出 AV 多图叙事时往往 TIME 算术不可靠（重复/倒退/超 60 分）。
// 策略：找连续同 FROM 段 → 基线 = 第一条原 TIME → 后续每条 +random(2,8) 分钟。
// 副作用：普通连发 2-3 条短信也会被规整（间隔 2-8 分钟），可接受。
function parseHHMM(s) {
    if (!s || typeof s !== 'string') return null;
    const m = s.trim().match(/^(\d{1,2})\s*[:：]\s*(\d{1,2})$/);
    if (!m) return null;
    const h = parseInt(m[1], 10), mm = parseInt(m[2], 10);
    if (h < 0 || h > 23 || mm < 0 || mm > 59) return null;
    return h * 60 + mm;
}
function formatHHMM(totalMinutes) {
    let mm = ((totalMinutes % (24 * 60)) + 24 * 60) % (24 * 60);
    const h = Math.floor(mm / 60), m = mm % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
function normalizeSmsTimes(smsArr, minBaseline = null) {
    // v27-T 故事时间：每条往后走一两分钟，time/stamp 从故事时间来（模型填的 TIME 不用；时间只往后走，自然不倒序）
    void minBaseline;
    ClockHook.stampIncoming(smsArr);
}

// v0.14.37 群聊 TIME 单调重排：群聊里 N 个成员交错发言，所有 GMSG 按 emission
// 顺序统一时间轴递增（不按 FROM 分组）。AV 多图叙事可能有 10+ 条 GMSG，间隔可
// 比 SMS 小（群聊本就更密集），用 +0..+3 分钟更自然。
function normalizeGroupTimes(groupArr, minBaseline = null) {
    // v27-T 故事时间：群聊更密，每条零到一分钟
    void minBaseline;
    ClockHook.stampIncoming(groupArr, { group: true });
}

// v0.14.70 ⭐⭐ 把 PHONE 块里所有 <pic prompt="long booru tags"/> 降级为 <pic/> 占位
// 给 AI 看 chat 历史时用 — 避免 NSFW booru tags（"spread legs, pussy focus, nude..."）
// 污染 AI 心智，导致后续 SFW 场景也输出 NSFW prompt。AI 看到 <pic/> 知道"那里发过图"
// 但看不到图细节，专注剧情上下文。其他属性（SUBJECT/SUBJECTS）保留。
function _stripPicPromptForHistory(text) {
    if (!text) return '';
    // <pic prompt="..." (其他属性)/> → <pic (其他属性)/>
    // v28-U8 prompt 后面还有属性（SUBJECTS=…）时中间留一个空格（原来拼成了 "<picSUBJECTS=…"，下一回合认不出是图）
    return text.replace(/<pic\s+prompt="[^"]*"([^>]*)\/>/gi, (_m, rest) => (String(rest || '').trim() ? `<pic ${String(rest).trim()}/>` : '<pic/>'));
}

// v0.14.66 重建 PHONE 块给 AI 历史用 — 仅 prose-fallback 场景
// 正常 STRICT 回合 msg.mes 已含完整 PHONE 块，直接存原文即可；prose fallback 时
// AI 写了 prose plugin 合成了 SMS，给 AI 看 prose 会让下回合 AI 学 prose 风格
// 所以从 parsed 重建干净 PHONE 块给 AI 看
// v0.14.70 pic 也走 placeholder（不写 booru prompt），跟 _stripPicPromptForHistory 一致
function _rebuildPhoneBlockFromParsed(parsed) {
    const lines = [];
    // pic 占位 — 保留 SUBJECT/SUBJECTS 属性（如果原 picTag 有），不保留 prompt
    const picPlaceholder = (picTag) => {
        if (!picTag) return '';
        const subjectMatch = picTag.match(/SUBJECT\s*=\s*"[^"]*"/i);
        const subjectsMatch = picTag.match(/SUBJECTS\s*=\s*"[^"]*"/i);
        const attrs = [subjectMatch?.[0], subjectsMatch?.[0]].filter(Boolean).join(' ');
        return attrs ? ` <pic ${attrs}/>` : ' <pic/>';
    };
    if (Array.isArray(parsed.sms)) {
        for (const m of parsed.sms) {
            const from = (m.from || '').replace(/"/g, '&quot;');
            const time = (m.time || '').replace(/"/g, '&quot;');
            const subjAttr = m.subject ? ` SUBJECT="${m.subject.replace(/"/g, '&quot;')}"` : '';
            const content = (m.content || '').trim();
            lines.push(`<SMS FROM="${from}" TIME="${time}"${subjAttr}>${content}${picPlaceholder(m.pic)}</SMS>`);
        }
    }
    if (Array.isArray(parsed.group)) {
        for (const m of parsed.group) {
            const from = (m.from || '').replace(/"/g, '&quot;');
            const time = (m.time || '').replace(/"/g, '&quot;');
            const group = (m.group || '').replace(/"/g, '&quot;');
            const content = (m.content || '').trim();
            lines.push(`<GMSG FROM="${from}" GROUP="${group}" TIME="${time}">${content}${picPlaceholder(m.pic)}</GMSG>`);
        }
    }
    if (Array.isArray(parsed.moments)) {
        for (const m of parsed.moments) {
            const from = (m.from || '').replace(/"/g, '&quot;');
            const time = (m.time || '').replace(/"/g, '&quot;');
            const content = (m.content || '').trim();
            lines.push(`<MOMENTS FROM="${from}" TIME="${time}">${content}${picPlaceholder(m.pic)}</MOMENTS>`);
        }
    }
    if (!lines.length) return '';
    return `<PHONE>\n${lines.join('\n')}\n</PHONE>`;
}

// v0.14.63 回滚到串联模式 — 移除 pre-fire / stream-fire 全部并行架构
// 现在的流程：AI 生成完整消息 → onMessageReceived 解析 → render → triggerPicSlots fire ComfyUI
// 跟串联前完全一致（命中率修复保留：永远 STRICT，prose fallback 始终启用）

// splitPicGen Pass 2 状态（仅在 splitPicGen toggle 开时使用，自动走串联模式）
const _passTwoState = {
    activeUserText: '',
    // 并行 stream-fire 字段已移除，这些保留作 fillPlaceholderPicsViaPass2 兼容性
    splitPicGenEnabled: false,
    parallelAvailable: false,    // 永远 false（串联模式）
    pendingPromises: new Map(),  // 永远空（串联模式不预 fire prompts）
};

function _resetPassTwoState() {
    _passTwoState.activeUserText = '';
    _passTwoState.splitPicGenEnabled = false;
    _passTwoState.parallelAvailable = false;
    _passTwoState.pendingPromises.clear();
}

let _lastGenType = '';
let _mainGenPending = false;    // 酒馆刚开始一次正式生成、它的提示词还没出来
// 最近一次收进手机的那批消息：重新生成、滑动换一条时先把它们从手机里拿掉，不然新旧两份都在
let _lastBatch = null;      // { chatId, userIdx, sid }

function onGenerationStarted(type, _opts, dryRun) {
    // v27-W 插件自己的内部调用只会是 quiet；他的那一回合（不是 quiet）照常记
    if (type === 'quiet' && internalInFlight()) return;
    if (!dryRun) { _lastGenType = String(type || ''); _mainGenPending = type !== 'quiet'; }
    if (!dryRun && (type === 'regenerate' || type === 'swipe') && _lastBatch) {
        const chatId = getContext().chatId || 'default';
        if (_lastBatch.chatId === chatId && _lastBatch.userIdx === lastUserFloor().idx) {
            const removed = State.removeBatch(chatId, _lastBatch.sid);
            const pics = removed.filter(m => m.pic).map(m => m.pic);
            for (const tag of pics) picUrlCache.delete(tag);
            if (pics.length) State.deletePicUrlsBatch(chatId, pics);
            if (removed.length) rerender();
        }
        _lastBatch = null;
    }
    _resetPassTwoState();
    const s = State.load();
    if (!s.enabled) return;

    // 仅记录 user 文本给 fillPlaceholderPicsViaPass2 串联路径用
    const ctx = getContext();
    const chat = ctx?.chat || [];
    for (let i = chat.length - 1; i >= 0; i--) {
        if (chat[i].is_user) {
            _passTwoState.activeUserText = chat[i].mes || '';
            break;
        }
    }
    if (s.imageGen?.splitPicGen) {
        _passTwoState.splitPicGenEnabled = true;
        // parallelAvailable 永远 false — 串联模式
    }
}

// v0.14.49 ⭐ Pass 2 — 检测 <pic/> 占位符 + 后台 quiet AI 生成 booru prompt 填回
// 串行处理（generateQuietPrompt 不并发安全），所以 N 张图慢 N×~1.5s
// 但 Pass 1 已经省了 N×~30 tokens 输出，整体仍比单 Pass 快
function isPicPlaceholder(picTag) {
    return typeof picTag === 'string' && picTag.length > 0 && !/\sprompt\s*=/i.test(picTag);
}

async function fillPlaceholderPicsViaPass2(parsed, chatId, userText) {
    const state = State.load();
    const sdModel = state.imageGen?.currentModel || 'wai_anihentai';

    // 找全角色 anchor 查表 — 看 subject 优先，回退 from
    const findAnchor = (targetName) => {
        if (!targetName) return '';
        const contact = state.contacts.find(c => c.name === targetName);
        if (contact?.anchor) return contact.anchor.sdPrompt || contact.anchor.prompt || '';
        const sa = State.getStrangerAnchor?.(chatId, targetName);
        if (sa?.core) return sa.core;
        return '';
    };

    // 收集所有需要 Pass 2 的 ref：{ msg, target, smsContent, smsKey }
    // v0.14.51 audit fix Bug 1：smsKey 跟 stream 端用同算法 — content text only (no pic tag) [0:80]
    const placeholderRefs = [];
    const collectFrom = (arr) => {
        if (!Array.isArray(arr)) return;
        for (const m of arr) {
            if (m.pic && isPicPlaceholder(m.pic)) {
                // parser 端 m.content 已是不含 <pic> 标签的纯文本，跟 stream 端 strip 后对齐
                const contentTextOnly = (m.content || '').trim();
                const smsKey = contentTextOnly.slice(0, 80);
                placeholderRefs.push({
                    msg: m,
                    target: m.subject || m.from || '',
                    smsContent: m.content || '',
                    smsKey,
                });
            }
        }
    };
    collectFrom(parsed.sms);
    collectFrom(parsed.group);
    collectFrom(parsed.moments);

    if (!placeholderRefs.length) return;

    const parallelMode = _passTwoState.parallelAvailable && _passTwoState.pendingPromises.size > 0;
    console.log(`[smart-phone v0.14.50 Pass 2] ${placeholderRefs.length} 个占位符待填，模式=${parallelMode ? '并行(stream-fired)' : '串行(post-message)'}`);
    toastr.info(
        parallelMode
            ? `并行 Pass 2: 流式期间已 fire ${_passTwoState.pendingPromises.size} 个 prompt 生成`
            : `串行 Pass 2: ${placeholderRefs.length} 张 prompt 后台生成中…`,
        '双 Pass 模式',
        { timeOut: 2500 },
    );

    let success = 0;
    let failed = 0;

    if (parallelMode) {
        // ⚡⚡ 并行模式：stream 期间已 fire 了 Pass 2，这里 await 所有 pending Promises
        // v0.14.51 audit fix Bug 1：用 smsKey 严格匹配（content-based），不再按 index 对位
        // 不匹配的 ref 走 fallback 串行 — 防止顺序错配导致 prompt 串到错误 SMS
        const pendingEntries = [..._passTwoState.pendingPromises.entries()];
        const resolvedByKey = new Map();
        const resolvedResults = await Promise.allSettled(pendingEntries.map(([_, p]) => p));
        for (let i = 0; i < pendingEntries.length; i++) {
            const [key] = pendingEntries[i];
            const r = resolvedResults[i];
            if (r.status === 'fulfilled' && r.value) resolvedByKey.set(key, r.value);
        }
        for (const ref of placeholderRefs) {
            let generatedPrompt = resolvedByKey.get(ref.smsKey) || null;
            if (!generatedPrompt) {
                // stream 没抓到（截断/正则没命中）→ fallback 串行
                console.log(`[smart-phone v0.14.51] smsKey "${ref.smsKey.slice(0,40)}…" 没在 pending 里，走 fallback 串行`);
                try {
                    generatedPrompt = await generatePicPromptForContext({
                        targetName: ref.target,
                        smsContent: ref.smsContent,
                        userText,
                        contactAnchor: findAnchor(ref.target),
                        currentModel: sdModel,
                    });
                } catch {}
            }
            if (generatedPrompt) {
                const safePrompt = generatedPrompt.replace(/"/g, '&quot;');
                // v0.14.51 audit fix Bug 2：用 replacer function，避免 prompt 含 $ 字符被
                // .replace 当 backref 处理（如 $1/$2 会被替换成捕获组内容 → 出 bug）
                ref.msg.pic = ref.msg.pic.replace(
                    /<pic\b([^>]*)\/?>/i,
                    (_match, p1) => `<pic prompt="${safePrompt}"${p1 || ''}/>`,
                );
                success++;
            } else {
                failed++;
            }
        }
    } else {
        // 串行模式（phone-api 没配 / stream 没触发）
        for (const ref of placeholderRefs) {
            try {
                const anchor = findAnchor(ref.target);
                const generatedPrompt = await generatePicPromptForContext({
                    targetName: ref.target,
                    smsContent: ref.smsContent,
                    userText,
                    contactAnchor: anchor,
                    currentModel: sdModel,
                });
                const safePrompt = generatedPrompt.replace(/"/g, '&quot;');
                // v0.14.51 audit fix Bug 2：用 replacer function 防 prompt 含 $ 被当 backref
                ref.msg.pic = ref.msg.pic.replace(
                    /<pic\b([^>]*)\/?>/i,
                    (_match, p1) => `<pic prompt="${safePrompt}"${p1 || ''}/>`,
                );
                success++;
            } catch (err) {
                console.error('[smart-phone v0.14.50 Pass 2] 单个 pic 失败:', err);
                failed++;
            }
        }
    }

    // Reset stream state for next message
    _resetPassTwoState();

    if (failed > 0) {
        toastr.warning(`Pass 2 完成：${success} 成功 / ${failed} 失败`, null, { timeOut: 3000 });
    } else {
        toastr.success(`Pass 2 完成：${success} 张 prompt（${parallelMode ? '并行' : '串行'}）`, null, { timeOut: 2000 });
    }
}

/**
 * 群消息分到各个群里。
 * @param {boolean} preferOpen 手机回合：用户正开着一个群，回来的群消息都归它；正文回合只按群名找
 * @param {string} [sid] 这一批的记号（见 State.removeBatch）
 */
function routeGroupMessages(chatId, groupMsgs, preferOpen, sid = '') {
    // v0.14.0 GMSG 路由：按 group name 模糊匹配现有 active group 的 id，写入 cs.groupThreads
    const allGroups = State.getActiveGroups();
    // 按 group name 分组（同一回合可能跨多个群，但通常 1 个）
    const byGroup = new Map();
    for (const g of groupMsgs) {
        // 优先按当前打开的群 ID 路由（user 在群聊里发消息触发的 GMSG 都归到该群）
        let targetGroup = null;
        // 代号 Z：preferOpen 可以直接给这一回合的对话（发这一句时开着的那个群），回话回来以前他切到别的群也不归错
        const openId = typeof preferOpen === 'string' ? preferOpen : currentThread;
        if (preferOpen && openId && isGroupThread(openId)) {
            targetGroup = State.findGroup(openId);
        }
        // fallback：按 GMSG.GROUP 属性精确/模糊匹配 active 群名
        if (!targetGroup && g.group) {
            targetGroup = allGroups.find(x => x.name === g.group)
                || allGroups.find(x => x.name && (x.name.includes(g.group) || g.group.includes(x.name)));
        }
        if (!targetGroup) {
            console.warn('[smart-phone] GMSG 找不到对应群，丢弃:', g);
            continue;
        }
        // FROM 匹配：必须是该群成员（按 nameSnapshot 兜底匹配）
        const memberNames = (targetGroup.members || []).map(m => m.nameSnapshot);
        const isValidFrom = memberNames.includes(g.from)
            || memberNames.some(n => n.includes(g.from) || g.from.includes(n));
        if (!isValidFrom) {
            console.warn(`[smart-phone] GMSG FROM "${g.from}" 不在群 "${targetGroup.name}" 成员列表，丢弃`);
            continue;
        }
        const arr = byGroup.get(targetGroup.id) || [];
        arr.push({
            from: g.from,
            type: 'text',
            content: g.content,
            time: g.time,
            ...(g.stamp != null ? { stamp: g.stamp } : {}),   // 故事时间（v27-T）
            me: false,
            pic: g.pic,
            subjects: g.subjects, // 多角色合影时下游用
            subject: g.subject, // v0.14.41 单数 SUBJECT，A 发 B 照片时填 B
            ...(sid ? { sid } : {}),
            ...(g.type === 'sticker' ? { type: 'sticker', sticker: g.sticker, emo: g.emo } : {}),   // 群里发的表情包（v27-H2）
            // v28-U8 当面相处：场景（type scene、scene 描写）、分隔（meet-start）、当面说的话（meet 编号）
            ...(g.meet ? { meet: g.meet, ...(g.type === 'scene' || /^meet-/.test(g.type || '') ? { type: g.type, scene: g.scene || '', place: g.place || '', sys: !!g.sys, floorAt: g.floorAt } : {}) } : {}),
        });
        byGroup.set(targetGroup.id, arr);
    }
    // 批量写入各群
    for (const [gid, msgs] of byGroup) {
        State.appendGroupMessages(chatId, gid, msgs);
    }
    return byGroup.size;
}

/** 一个对话（联系人名或群 id）里最后一条消息的时间，按分钟；没有返回 null。 */
function threadLastTime(chatId, tid) {
    if (!tid) return null;
    const cs = State.getChatState(chatId);
    const msgs = (isGroupThread(tid) ? cs.groupThreads?.[tid] : cs.threads?.[tid]) || [];
    for (let i = msgs.length - 1; i >= 0; i--) {
        const t = parseHHMM(msgs[i]?.time);
        if (t !== null) return t;
    }
    return null;
}

/** 用户从手机发消息的时间：故事时间往后走一两分钟（v27-T；只往后走，不会排到这个对话最后一条前面）。 */
function nextSendTime(chatId, tid) {
    void tid;
    return ClockHook.sendTime(chatId);
}

/** 给这一次回复收进手机的每条消息记上同一个记号，并记下是哪一回合的（重新生成时好拿掉）。 */
function markBatch(parsed, chatId, floorIdx) {
    const sid = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    for (const key of ['sms', 'voice', 'hongbao', 'moments', 'forum', 'xhs']) {
        for (const m of parsed[key] || []) m.sid = sid;
    }
    _lastBatch = { chatId, userIdx: lastUserFloor(floorIdx).idx, sid };
    return sid;
}

/**
 * 0.19.0 正文回合收到回复。
 * 正文照预设写，原样留在楼层里。回复里要是附了手机块（正文里有人给他发来消息，或者他在正文里把消息发了出去），
 * 把里面的消息收进手机界面，楼层里那一块换成一行读得懂的字（读的人看得到她发了什么，下一回合 AI 也看得到）。
 * 没附手机块的回复一个字都不动。
 */
async function onStoryMessage(ctx, idx, msg, s) {
    ClockHook.storyTick(ctx.chatId || 'default', idx);   // v27-T 正文回了一楼，手机上的时间往后走（设置里可关）
    schedTurn('story', idx);   // v27-S 过了一回合（正文一来一回）
    const raw = String(msg.mes || '');
    // 思考的部分留在原处不看（模型在思考里打草稿写的标签不算）
    const thinkEnd = raw.search(/<\/think(?:ing)?>/i);
    const cut = thinkEnd < 0 ? 0 : thinkEnd + raw.slice(thinkEnd).indexOf('>') + 1;
    const head = raw.slice(0, cut);
    const body = raw.slice(cut);
    const chatId = ctx.chatId || 'default';
    const userName = ctx.name1 || '';
    const listed = s.worldbook?.showAllContacts ? s.contacts : partitionContacts(s.contacts, getActiveBookNames()).visible;
    // 正文回合只收消息和帖子；新人物的档案、评论这些是手机回合的事
    const { parsed, text } = Story.takeStoryPhone(body, { userName, contactNames: (listed.length ? listed : s.contacts).map(c => c.name) });
    if (!parsed) return;
    window.__smartPhone_lastStoryRaw = body;      // 排查用：这一回合模型原本写的

    // 一个对话里的时间不往回走（模型填的时间不一定接得上手机里已有的）
    const byThread = new Map();
    for (const m of parsed.sms) byThread.set(m.from, [...(byThread.get(m.from) || []), m]);
    for (const [tid, list] of byThread) normalizeSmsTimes(list, threadLastTime(chatId, tid));

    const sid = markBatch(parsed, chatId, idx);
    if (s.imageGen?.splitPicGen) {
        try { await fillPlaceholderPicsViaPass2(parsed, chatId, lastUserFloor(idx).mes); } catch (e) { console.warn('[smart-phone] 正文回合补图片 tag 失败', e); }
    }
    for (const name of new Set((parsed.sms || []).map(m => m.from))) State.activateChatThread(chatId, name);
    if (parsed.sms?.length) State.appendMessages(chatId, parsed.sms);
    if (parsed.hongbao?.length) State.appendMessages(chatId, parsed.hongbao);
    if (parsed.voice?.length) State.appendMessages(chatId, parsed.voice);
    if (parsed.moments?.length) State.appendMoments(chatId, parsed.moments);
    if (parsed.forum?.length) State.appendForum(chatId, parsed.forum);
    if (parsed.xhs?.length) State.appendXhs(chatId, parsed.xhs);
    if (parsed.group?.length) routeGroupMessages(chatId, parsed.group, false, sid);
    // 12-19 正文里收发的手机消息也记进索引（帖子下面回话的时候，她也知道正文里跟他发过什么）
    try {
        const byWho = new Map();
        for (const m of [...(parsed.sms || []), ...(parsed.voice || [])]) {
            if (!m.from) continue;
            byWho.set(m.from, [...(byWho.get(m.from) || []), `${m.me ? (userName || '他') : m.from}：${Journal.clip(m.content, 60)}${m.pic ? '〔照片〕' : ''}`]);
        }
        for (const [name, lines] of byWho) {
            Journal.log(chatId, { kind: 'sms', who: [name], venue: `sms:${name}`, floor: true, ref: `story:${idx}:${name}`, text: `正文里 ${userName || '他'} 跟 ${name} 在手机上发消息：${lines.join(' / ')}` });
        }
        const byGroup = new Map();
        for (const m of parsed.group || []) byGroup.set(m.group || '群聊', [...(byGroup.get(m.group || '群聊') || []), `${m.from}：${Journal.clip(m.content, 40)}`]);
        for (const [gname, lines] of byGroup) {
            const g = journalGroup((State.load().groups || []).find(x => x.name === gname && !x.deletedAt));
            Journal.log(chatId, { kind: 'group', who: g?.members || [], venue: `group:${g?.id || gname}`, floor: true, ref: `story:${idx}:group:${gname}`, text: `正文里群「${gname}」：${lines.join('；')}` });
        }
    } catch (e) { console.warn('[smart-phone] 正文里的手机消息没记进索引', e); }

    msg.mes = head ? `${head}\n${text}` : text;
    if (Array.isArray(msg.swipes) && Number.isInteger(msg.swipe_id) && msg.swipes[msg.swipe_id] !== undefined) msg.swipes[msg.swipe_id] = msg.mes;
    if (!msg.extra) msg.extra = {};
    msg.extra.smartPhoneStory = true;
    try {
        const updateBlock = (await import('../../../../script.js')).updateMessageBlock;
        if (typeof updateBlock === 'function') updateBlock(idx, msg);
    } catch {}
    try { await ctx.saveChat(); } catch {}

    const incoming = [...(parsed.sms || []), ...(parsed.voice || []), ...(parsed.hongbao || [])].filter(m => !m.me);
    if (incoming.length && typeof toastr !== 'undefined') {
        const who = [...new Set(incoming.map(m => m.from))].join('、');
        const first = incoming[0].from;
        toastr.info(`${who}发来 ${incoming.length} 条消息，点这里看`, '📱 手机', { timeOut: 6000, onclick: () => openPhoneAt({ contact: first }) });
        if (phoneRoot?.classList.contains('smart-phone-hidden')) { _unreadStory += incoming.length; syncUnreadBadge(); }
    }
    console.log(`[smart-phone] 正文回合收进手机：短信 ${parsed.sms?.length || 0} 条、群消息 ${parsed.group?.length || 0} 条、帖子 ${(parsed.moments?.length || 0) + (parsed.forum?.length || 0) + (parsed.xhs?.length || 0)} 条`);
    rerender();
}

async function onMessageReceived() {
    const s = State.load();
    if (!s.enabled) return;
    const ctx = getContext();
    const idx = ctx.chat.length - 1;
    const msg = ctx.chat[idx];
    if (!msg || msg.is_user) return;

    // 0.19.0 正文回合（用户那句是在酒馆输入框里打的）：正文原样留着，只把里面附的手机块收进手机
    if (!isPhoneTurn(idx)) return onStoryMessage(ctx, idx, msg, s);
    // 这一楼已经收过了（楼层里只剩"📱 …"那一行）：消息被编辑、别的脚本改过楼层时会再进来一次，不重复处理
    if (msg.extra?.smartPhoneOriginal && Story.isPhoneStub(msg.mes)) return;
    schedTurn('phone-ai', idx);   // v27-S 过了一回合（手机上回了一批）

    // v0.12.3 Bug 3 修复：先剥 <think>/<thinking> 块（DeepSeek-R1/V3 推理模型常加），
    // 再 parse PHONE 块。否则 reasoning prose 漏出来会显示在 ST 气泡里。
    // v0.12.4 加多种推理 wrapper：```thinking / [思考开始] / [REASONING] 等
    if (msg.mes) {
        let cleaned = msg.mes
            // <think>...</think>, <thinking>...</thinking>
            .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
            .replace(/<think(?:ing)?>[\s\S]*$/gi, '')
            // ```thinking ... ```
            .replace(/```(?:thinking|reasoning|thought)[\s\S]*?```/gi, '')
            // 中文 [思考] / [推理] 块
            .replace(/\[思考(?:开始|过程)?\][\s\S]*?\[\/?思考(?:结束)?\]/g, '')
            .replace(/\[REASONING\][\s\S]*?\[\/REASONING\]/gi, '')
            .trim();
        if (cleaned !== msg.mes) {
            msg.mes = cleaned || '📱';
            try { ctx.saveChatDebounced ? ctx.saveChatDebounced() : (ctx.saveChat && ctx.saveChat()); } catch {}
        }
    }

    // v0.14.29 STRICT 模式判定：上一条 user 消息含实时手机指令 → AI 这一轮该只输出 PHONE 块
    // 提前计算用于 reasoning-hint 兜底 + 后续 strip 双模式
    // v0.14.44 audit fix 同 onPromptReady — 兼容 ·（buildPostOOC / buildGroupPostCommandOOC）+ ——（buildSendOOC）
    const _prevUser = idx > 0 ? ctx.chat[idx - 1] : null;
    const _userText = (_prevUser && _prevUser.is_user) ? (_prevUser.mes || '') : '';
    // 代号 Z：这一回合是哪个对话的（发的时候记下的，不是眼下开着的；回话回来以前他可能切走了）
    const turnThread = replyThread(ctx.chatId || 'default', lastUserFloor(idx).mes);
    // v0.14.60 NORMAL 模式已废除 — 每一回合都是 STRICT，prose 永远不应该漏到 ST 主聊天
    // 所以 prose fallback / reasoning-hint 兜底 / 占位替换全部无条件启用
    const isStrictMode = true;

    // v0.14.46 lenient parser — 3 层尝试（<PHONE> 包裹 → 裸标签 → <PHONE> 截断救援）
    let parsed = Protocol.parsePhoneFromMessage(msg.mes);
    let proseFallbackUsed = false;

    // v0.14.46 Prose fallback — lenient parser 抓不到 + STRICT 模式 + 已知收件人时启用
    // 把 AI 写的散文里第一段对话 / 第一句话合成 SMS 塞进手机 UI，让 ST 主聊天不残留散文
    if (!parsed && isStrictMode && turnThread && !isGroupThread(turnThread) && msg.mes) {
        const synthesized = Protocol.synthesizeSmsFromProse(msg.mes, turnThread, Protocol.nowHHMM());
        if (synthesized) {
            // 包装成完整 PHONE 块再走标准解析 — 保证 metadata（SUBJECT 等）走同一路径
            parsed = Protocol.parsePhoneFromMessage(`<PHONE>${synthesized}</PHONE>`);
            if (parsed) {
                proseFallbackUsed = true;
                console.log('[smart-phone v0.14.46] prose fallback：AI 写散文，已合成 SMS：', synthesized);
            }
        }
    }

    if (!parsed) {
        // Bug 3 兜底：lenient + prose fallback 都失败 → 检测推理特征替换 📱 占位
        // v0.14.60 永远 STRICT，所以这条永远启用
        if (isStrictMode && msg.mes && msg.mes.length > 150) {
            const reasoningHints = [
                '好的，我', '好的我', '我需要', '首先', '我们来看看', '让我', '用户的任务',
                '对话连贯性', '用户希望', '考虑到', '所以我', '处理这个用户', '处理用户',
                '用户通过', '用户要求', '用户指定', '根据用户', '根据角色', '根据核心准则',
                '我注意到', '具体输出时', '具体编写', '在编写时', '在具体输出', 'pic prompt 必须',
                '严格遵守', '严格遵循', '在具体回复', '我应该让', '我需要让',
                '现在用户', '现在我', '让我们', '让我们设计', '让我们看', '让我看', '让我先',
                '现在规划', '所以应该', '所以可以', '所以我应该', '我会', '我可以', '注意，',
                '需要避免', '需要注意', '可能问题', '应该输出', '只需要输出', '只需输出',
                '基于这个', '基于以上', '根据上下文', '根据这个', '根据要求',
            ];
            const hits = reasoningHints.filter(h => msg.mes.includes(h)).length;
            if (hits >= 1) {
                msg.mes = '📱（AI 输出推理散文未生成 PHONE 块，请点 ↩ 重新生成）';
                try {
                    const updateBlock = (await import('../../../../script.js')).updateMessageBlock;
                    if (typeof updateBlock === 'function') updateBlock(idx, msg);
                } catch {}
                try { await ctx.saveChat(); } catch {}
            }
        }
        return;
    }

    // v28-U8 当面相处的回合：MEET 换成场景图 + 她当面说的话（私聊进 parsed.sms、群进 parsed.group），他刚到的往前走路上的时间
    let meetInfo = null;
    try { meetInfo = MeetRun.afterParse(parsed, { chatId: ctx.chatId || 'default', thread: turnThread, userMes: lastUserFloor(idx).mes, userIdx: lastUserFloor(idx).idx }); } catch (e) { console.warn('[smart-phone] 当面的回话没收好', e); }

    // 代号 Z：她们（固定女角色、网友）回的文字气泡换机器人词（lib/robot-scrub.js；他的话、图片标签、表情包、名字不碰）
    try { RobotScrub.scrubReply(parsed, { userName: ctx.name1 || '' }); } catch (e) { console.warn('[smart-phone] 回话换词没成', e); }

    // Rescue <pic> tags the AI placed in prose (outside PHONE block) — assign them to SMS
    // messages that don't already have a pic, so images still appear in the phone UI.
    if (parsed.sms?.length) {
        const PIC_RE = /<pic\b[^>]*\sprompt="[^"]*"[^>]*\/?>/gi;
        const proseSection = Protocol.stripPhoneBlock(msg.mes);
        const prosePics = [...proseSection.matchAll(PIC_RE)].map((m) => m[0]);
        if (prosePics.length) {
            let pi = 0;
            for (const sms of parsed.sms) {
                if (!sms.pic && pi < prosePics.length) sms.pic = prosePics[pi++];
            }
        }
    }

    // v0.14.30 AV 多图叙事：从 SMS/GMSG pic prompt 里剥 STAGE 标签（不影响 ComfyUI 生图）
    // + TIME 单调重排（防 AI 时钟算术不可靠）。
    // v0.14.31 关键修复：makeRequestSafe 会剥光 [ ] 方括号，换成 @@STAGE:xxx@@ 双 @ 分隔符。
    // v0.14.37 拓展到 parsed.group（群聊 AV 多图叙事），新加 orgy_* / trigger / react_X 阶段。
    //
    // 三选一兼容匹配 + 共享白名单
    const STAGE_IN_PROMPT_RE = /(?:@@\s*STAGE\s*:\s*([\w-]+)\s*@@|\[\s*STAGE\s*:\s*([\w-]+)\s*\]|\bSTAGE\s*:\s*([\w-]+)\b)\s*/gi;
    const VALID_STAGES = new Set([
        // sex_act
        'foreplay','enter','switch','climax','aftermath',
        // exhibition_act
        'prep','display','escalate',
        // oral_act
        'approach','deep','finish',
        // solo_act
        'arousal','peak','afterglow',
        // bdsm_act
        'setup','torment','break','aftercare',
        // v0.14.37 group_orgy
        'orgy_intro','orgy_a','orgy_b','orgy_climax','orgy_aftermath',
        // v0.14.37 group_chain_post
        'trigger','react_1','react_2','react_3','react_4','react_5',
    ]);
    function stripStageFromPic(itemArr) {
        for (const item of itemArr) {
            if (!item.pic) continue;
            const firstM = STAGE_IN_PROMPT_RE.exec(item.pic);
            STAGE_IN_PROMPT_RE.lastIndex = 0;
            if (firstM) {
                const stage = (firstM[1] || firstM[2] || firstM[3] || '').toLowerCase();
                if (stage) {
                    item.stage = stage;
                    if (!VALID_STAGES.has(stage)) {
                        console.warn(`[smart-phone v0.14.37] unknown STAGE label "${stage}" — stripping anyway`);
                    }
                }
                item.pic = item.pic.replace(STAGE_IN_PROMPT_RE, '');
            }
        }
    }
    const chatId = ctx.chatId || 'default';

    // v0.14.69 计算当前 thread 最后一条消息的 time，作 normalize baseline
    // 保证跨回合时间单调递增（避免 AI 第二回合从 10:31 起、UI 显示乱序）
    const lastTimeHere = threadLastTime(chatId, turnThread);

    if (parsed.sms?.length) {
        stripStageFromPic(parsed.sms);
        // SMS 路径：同 FROM 连续 ≥ 2 条 → +2..+8 分钟递增
        normalizeSmsTimes(parsed.sms, lastTimeHere);
    }
    if (parsed.group?.length) {
        stripStageFromPic(parsed.group);
        // 群聊路径：所有 GMSG 按 emission 顺序单调递增（不按 FROM 分组，群聊里 N 个成员交错发言）
        normalizeGroupTimes(parsed.group, lastTimeHere);
        // 12-19 群里的多人照片：这一回合带图的群消息，按顺序换成定好的画面；模型少写了图的补在后面
        if (pendingGroupShots && /实时群聊生图指令/.test(_userText) && Story.parsePhoneRequest(_userText)?.group === pendingGroupShots.group) {
            const ps = pendingGroupShots;
            // 模型在占位里写的地点、光线（只认这一类词）并到定好的画面后面
            const PLACE = /room|bed|sofa|couch|kitchen|bath|shower|office|car|hotel|window|curtain|balcony|pool|beach|outdoors|indoors|night|day|sunset|sunlight|lamp|light|dim|candle|floor|carpet|tatami|onsen|classroom|gym|locker|garden|forest|street|alley|rooftop|desk|table|chair|wall|stairs|elevator|studio|tent|train|park/;
            const placeOf = (tag) => ((String(tag || '').match(/\sprompt="([^"]*)"/i) || [])[1] || '').split(',').map(t => t.trim().toLowerCase())
                .filter(t => t && t.length <= 30 && /^[ -~]+$/.test(t) && PLACE.test(t) && !/sex|nude|penis|pussy|girl|boy/.test(t)).slice(0, 5).join(', ');
            let place = '';
            let k = 0;
            for (const g of parsed.group) {
                if (!g.pic) continue;
                place = placeOf(g.pic) || place;
                if (k < ps.tags.length) { g.pic = place ? ps.tags[k].replace(/"\/>$/, `, ${place}"/>`) : ps.tags[k]; g.subjects = ps.subjects[k]; g.subject = ''; if (!ps.from.includes(g.from)) g.from = ps.from[k % ps.from.length]; k++; }
                else { g.pic = null; g.subjects = []; }
            }
            const lastTime = parsed.group[parsed.group.length - 1]?.time || Protocol.nowHHMM();
            for (; k < ps.tags.length; k++) {
                parsed.group.push({ group: ps.group, from: ps.from[k % ps.from.length], content: '', time: lastTime, pic: place ? ps.tags[k].replace(/"\/>$/, `, ${place}"/>`) : ps.tags[k], subjects: ps.subjects[k], subject: '' });
            }
            parsed.group = parsed.group.filter(g => String(g.content || '').trim() || g.pic);
        }
        // 12-19 把帖子转进群的那一回合只回文字：模型还是带了图的，图拿掉、字留着
        if (/〔转发[^〕]{0,20}的帖子〕/.test(_userText)) {
            for (const g of parsed.group) if (g.pic) { g.pic = null; g.subjects = []; }
            parsed.group = parsed.group.filter(g => String(g.content || '').trim() || g.pic);
        }
    }
    // 0.25 暗格楼主私聊：要照片的回合换成插件定好的 12 张、一段话对一张；不要照片的拿掉图（lib/dark-op.js，代理 D）
    // （代号 Z：这三处认的都是发这一句时的对话 turnThread，不是回话回来时他开着的那个）
    if (parsed.sms?.length && Story.parsePhoneRequest(_userText)?.kind === 'sms') darkOpAfterReply(parsed, chatId, turnThread, idx);
    // 0.26 这一回合是叫暗格楼主发帖的：回完在后台把帖子写出来，卡片丢进这个对话（代理 A）
    if ((parsed.sms?.length || parsed.group?.length) && turnThread) DarkOffer.afterReply(chatId, isGroupThread(turnThread) ? { groupId: turnThread } : { thread: turnThread });
    // v28-U2 叫网友去暗格发帖的回合（或者回话里网友应下来、写了 DARKPOST）：后台发帖，卡片丢进这个对话；DARKPOST 那一行不进楼层
    if ((parsed.sms?.length || parsed.group?.length) && turnThread) { NetPost.afterReply(chatId, { ...(isGroupThread(turnThread) ? { groupId: turnThread } : { thread: turnThread }), raw: msg.mes, parsed }); msg.mes = NetPost.stripRaw(msg.mes); }
    // 0.26 "上次那张"那一回合：把原图贴在她这一回合的消息上，模型写的图不画（lib/photo-prov.js，v27-G）
    PhotoProv.applyResend(parsed, chatId, State.getChatState(chatId), { target: turnThread || '' });

    // Phase D — pending command-character post: splice user images into matching post & flag for auto-reply
    // v0.14.29: 同回合附带 AI 输出的 inline COMMENT 标签作为 NPC 评论挂到主帖（消除以前
    // 异步二次调用 NPC 评论概率失败的问题）。若 AI 没吐评论才退回到异步 fallback。
    const triggerInfos = []; // [{platform, postId, inlineComments}] for auto-reply after dispatch
    if (!pendingPostCommand && lastPostCommand) {
        // 这一楼前面那句用户的话还是那条发帖指令：这是同一回合重新生成的
        const req = Story.parsePhoneRequest(lastUserFloor().mes || '');
        if (req?.kind === 'post' && (!req.target || req.target === lastPostCommand.targetName)) pendingPostCommand = { ...lastPostCommand };
        else lastPostCommand = null;
    }
    if (pendingPostCommand) {
        const cmd = pendingPostCommand;
        let arr, label;
        if (cmd.platform === '朋友圈') { arr = parsed.moments; label = '朋友圈'; }
        else if (cmd.platform === '论坛')   { arr = parsed.forum;   label = '论坛'; }
        else if (cmd.platform === '小红书') { arr = parsed.xhs;     label = '小红书'; }
        // 她把帖子写到别的平台的标签里了（让发朋友圈、写成了小红书）：只有那一处有帖子就认它，不然用户勾的图就丢了
        if (!(arr && arr.length)) {
            for (const [a2, l2] of [[parsed.moments, '朋友圈'], [parsed.forum, '论坛'], [parsed.xhs, '小红书']]) if (a2?.length) { arr = a2; label = l2; break; }
        }
        if (arr && arr.length) {
            // Fuzzy match — AI may drop title suffix etc. ("沈清瑶·仙盟盟主" → "沈清瑶")
            const target = cmd.targetName || '';
            let pIdx = arr.findIndex((p) => p.from === target);
            if (pIdx === -1) pIdx = arr.findIndex((p) => p.from && (target.includes(p.from) || p.from.includes(target)));
            // Last resort: take the first post (AI emitted exactly one post for our command)
            if (pIdx === -1 && arr.length === 1) pIdx = 0;
            if (pIdx !== -1) {
                const post = arr[pIdx];
                post.images = [...cmd.imageUrls];
                // 用户附了图就只用附的图；没附图，留着她自己写的那个 pic 标签（现拍一张）
                if (cmd.imageUrls.length) post.pic = null;
                post.commandedByUser = true;  // marker for source flag in renderer
                post.commandInstruction = String(cmd.instruction || '').slice(0, 300);
                post.from = cmd.targetName;   // normalize FROM back to full contact name
                if ('author' in post) post.author = cmd.targetName;
                if ('user' in post) post.user = cmd.targetName;

                // v0.14.29 inline COMMENT → 转换成 platform-native 格式挂到 post
                const inlineComments = (parsed.comments || []).filter(c => {
                    // 过滤掉 FROM 是 user / 主帖作者自己的 / 空内容的评论
                    if (!c.content || !c.from) return false;
                    if (c.from === cmd.targetName || c.from === 'user') return false;
                    return true;
                });
                if (inlineComments.length > 0) {
                    if (cmd.platform === '论坛') {
                        // forum 用 replies 字段 + author / content / time
                        post.replies = inlineComments.map((c, i) => ({
                            id: `reply_inline_${Date.now()}_${i}`,
                            from: c.from,
                            author: c.from,
                            content: c.content,
                            replyTo: c.replyTo || null,
                            time: c.time || cmd.time,
                        }));
                    } else {
                        // v0.14.84 拆 moments / xhs 双形：
                //   moments UI 渲染读 c.authorName / c.content（lib/apps/moments.js）
                //   xhs UI 渲染读 c.user / c.text（lib/apps/xhs.js）
                // 之前两个平台统一用 authorName/content shape → XHS UI 看不见评论体
                        if (cmd.platform === '小红书') {
                            post.comments = inlineComments.map((c, i) => ({
                                id: `cmt_inline_${Date.now()}_${i}`,
                                from: c.from,
                                user: c.from,        // ← XHS UI 用 c.user
                                text: c.content,     // ← XHS UI 用 c.text
                                replyTo: c.replyTo || null,
                                time: c.time || cmd.time,
                            }));
                        } else {
                            // 朋友圈
                            post.comments = inlineComments.map((c, i) => ({
                                id: `cmt_inline_${Date.now()}_${i}`,
                                from: c.from,
                                authorName: c.from,
                                content: c.content,
                                replyTo: c.replyTo || null,
                                time: c.time || cmd.time,
                            }));
                        }
                    }
                }

                triggerInfos.push({ platform: label, postId: post.id, inlineCount: inlineComments.length });
                post.photoNote = cmd.imageUrls.length ? imageNote(chatId, cmd.imageUrls) : '';
                lastPostCommand = { ...cmd };
                pendingPostCommand = null;
            }
        }
    }

    // v0.14.43 AI 回复返回 → 清空 NPC 排除名单（已经用过一次）
    if (window.__smartPhone_rerollExcludeNpcs && window.__smartPhone_rerollExcludeNpcs.size > 0) {
        console.log(`[smart-phone v0.14.43] 清空 NPC 排除名单：${[...window.__smartPhone_rerollExcludeNpcs].join(', ')}`);
        window.__smartPhone_rerollExcludeNpcs.clear();
    }

    // v0.14.41 NPC_PROFILE 标签处理（在 SMS/GMSG 之前先存 strangerAnchor，
    // 这样后续 SMS 的 SUBJECT="X" 路由解析能找到 X 的 anchor）
    // v0.14.42 升级：必填字段校验 + toast 通知 + 跨重名检测
    // v28-U5 存法搬到 lib/npc-profile.js（主动消息那边也用）
    const savedNpcNames = parsed.npcProfiles?.length ? NpcProfile.saveNpcProfiles(chatId, parsed.npcProfiles, { pics: [...(parsed.sms || []), ...(parsed.group || [])] }) : []; // 本回合保存的新 NPC 名

    // v0.14.42 检测"AI 用了 SUBJECT 但没输 NPC_PROFILE"的情况
    // 即 SMS/GMSG 的 SUBJECT="X" 但 X 不在联系人 / 不在群成员 / 不在本回合 NPC_PROFILE
    if (parsed.sms?.length || parsed.group?.length) {
        const knownNames = new Set([
            ...State.load().contacts.map(c => c.name),
            ...savedNpcNames,
            ...((State.load().groups || []).flatMap(g => (g.members || []).map(m => m.nameSnapshot))),
        ]);
        // 也容忍 strangerAnchor 里已存的（之前回合的）
        for (const sa of State.listStrangerAnchors(chatId)) knownNames.add(sa.name);
        const orphanSubjects = new Set();
        for (const item of [...(parsed.sms || []), ...(parsed.group || [])]) {
            if (item.subject && !knownNames.has(item.subject)) {
                orphanSubjects.add(item.subject);
            }
        }
        if (orphanSubjects.size > 0) {
            const names = [...orphanSubjects].join('、');
            // v28-U5 画图插件画她第一张照片时会照图记下长相（陌生人锚），气泡下面随后出"一键保存"；只是没有文字人设
            toastr.info(
                `「${names}」这回没写人设，长相会照她第一张照片记下来，加进通讯录以后档案里只有长相。想要完整人设可以点 ↩ 重新生成。`,
                '新人物',
                { timeOut: 6000 },
            );
            console.warn(`[smart-phone v0.14.42] orphan SUBJECT: ${[...orphanSubjects].join(', ')} — 无对应 NPC_PROFILE`);
        }
    }

    // v0.14.48 ⭐ 自动关联新 NPC_PROFILE 跟同回合的"无 SUBJECT pic SMS"
    // 场景：AI 介绍新 NPC 时写了 <NPC_PROFILE name="柳寒烟"...> + 一条来自联系人(岳清霜)的 SMS
    // 含 <pic> 但忘了写 SUBJECT="柳寒烟" → 默认按 FROM=岳清霜 路由 → 图用了 岳清霜 anchor
    // 修法：找无 subject 且 from != 新 NPC 的 SMS pic，按顺序赋值给同回合的 savedNpcNames
    // v28-U5 只给这一回合还没有照片的新人物配：原来不管她有没有写了 SUBJECT 的照片，都把引荐人自己那张自拍改成她
    const npcMsgs = [...(parsed.sms || []), ...(parsed.group || [])];
    const noPicYet = savedNpcNames.filter(n => !npcMsgs.some(x => x.pic && (x.subject === n || (!x.subject && x.from === n))));
    if (noPicYet.length > 0 && parsed.sms?.length) {
        const candidates = parsed.sms.filter(s =>
            s.pic && !s.subject && !savedNpcNames.includes(s.from)
        );
        for (let i = 0; i < Math.min(candidates.length, noPicYet.length); i++) {
            candidates[i].subject = noPicYet[i];
            console.log(`[smart-phone v0.14.48] 自动关联 SMS pic → SUBJECT="${noPicYet[i]}"（AI 忘写 SUBJECT 时兜底）`);
        }
        // 群聊同处理
        if (parsed.group?.length) {
            const gcandidates = parsed.group.filter(g =>
                g.pic && !g.subject && !savedNpcNames.includes(g.from)
            );
            // 群聊 candidate 是 fallback 接下一批 — 从 candidates.length 开始
            const offset = Math.min(candidates.length, noPicYet.length);
            for (let i = 0; i < Math.min(gcandidates.length, noPicYet.length - offset); i++) {
                gcandidates[i].subject = noPicYet[offset + i];
                console.log(`[smart-phone v0.14.48] 自动关联 GMSG pic → SUBJECT="${noPicYet[offset + i]}"`);
            }
        }
    }
    // v28-U5 "一键保存"挂在 subject 是她（或她自己发）的那条消息下面。这一回合哪条都不是（只用文字介绍了她）时，
    // 挂在头一条提到她名字的消息上；都没提到就挂在最后一条，不然人设存了、按钮哪儿都不出来
    for (const n of savedNpcNames) {
        if (npcMsgs.some(x => x.subject === n || x.from === n)) continue;
        const free = npcMsgs.filter(x => !x.me && !x.subject && !x.pic);
        const host = free.find(x => String(x.content || '').includes(n)) || free[free.length - 1];
        if (host) { host.subject = n; console.log(`[smart-phone] 「${n}」的一键保存挂在：${String(host.content || '').slice(0, 30)}`); }
    }

    // v0.14.85 ⭐ Bug B 反向校验：NPC_PROFILE 保存了但同回合没有任何 pic 含其名
    // → toast 警告 user "该 NPC 已加联系人但还没图，下次 AI 自然引出或手动 ✨ 生成"
    if (savedNpcNames.length > 0) {
        const npcsWithPic = new Set();
        for (const s of (parsed.sms || [])) {
            if (s.pic) {
                if (s.subject && savedNpcNames.includes(s.subject)) npcsWithPic.add(s.subject);
                else if (savedNpcNames.includes(s.from)) npcsWithPic.add(s.from);
            }
        }
        for (const g of (parsed.group || [])) {
            if (g.pic) {
                if (g.subject && savedNpcNames.includes(g.subject)) npcsWithPic.add(g.subject);
                else if (savedNpcNames.includes(g.from)) npcsWithPic.add(g.from);
            }
        }
        // moments/xhs/forum 的 pic 也算（如果 AI 给新 NPC 写了帖子）
        for (const m of (parsed.moments || [])) {
            if (m.pic && savedNpcNames.includes(m.from)) npcsWithPic.add(m.from);
        }
        for (const x of (parsed.xhs || [])) {
            if (x.pic && savedNpcNames.includes(x.from)) npcsWithPic.add(x.from);
        }
        for (const f of (parsed.forum || [])) {
            if (f.pic && savedNpcNames.includes(f.from)) npcsWithPic.add(f.from);
        }
        const noPicNpcs = savedNpcNames.filter(n => !npcsWithPic.has(n));
        if (noPicNpcs.length > 0) {
            toastr.info(
                `「${noPicNpcs.join('、')}」这回没配照片。点她下面的"一键保存"加进通讯录以后，到联系人页点开她"抽一张形象"就能看到她的样子；也可以点 ↩ 重新生成让她配张照片。`,
                '新人物',
                { timeOut: 8000 },
            );
            console.warn(`[smart-phone v0.14.85] NPC_PROFILE 缺配套 pic: ${noPicNpcs.join(', ')}`);
        }
    }

    // v0.14.49 ⭐ Pass 2 — 检测 <pic/> 占位符 + 后台 quiet AI 生成 booru prompt 填回
    // 仅在 settings.imageGen.splitPicGen 开启时启用
    if (s.imageGen?.splitPicGen) {
        await fillPlaceholderPicsViaPass2(parsed, chatId, _userText);
    }

    // v0.14.63 pre-fire 对齐已移除 — 回滚到串联模式（render 时 triggerPicSlots 才 fire ComfyUI）

    const batchSid = markBatch(parsed, chatId, idx);
    if (parsed.sms?.length) State.appendMessages(chatId, parsed.sms);
    if (parsed.moments?.length) State.appendMoments(chatId, parsed.moments);
    if (parsed.forum?.length) State.appendForum(chatId, parsed.forum);
    if (parsed.xhs?.length) State.appendXhs(chatId, parsed.xhs);
    // group / hongbao / voice currently routed into threads as well
    if (parsed.hongbao?.length) State.appendMessages(chatId, parsed.hongbao);
    if (parsed.voice?.length) State.appendMessages(chatId, parsed.voice);
    if (parsed.group?.length) routeGroupMessages(chatId, parsed.group, turnThread ? (isGroupThread(turnThread) ? turnThread : false) : true, batchSid);
    try { MeetRun.afterAppend(chatId, meetInfo); } catch (e) { console.warn('[smart-phone] 当面结束没记上', e); }   // v28-U8 他说"我走了"：留一条"见过面"
    // 12-19 这一回合记进索引（lib/journal.js）。发出去时记过一条只有他那句话的，这里按同一层楼换成带她回话的；
    // 重新生成、换一条也是同一层楼，换掉旧的那条
    try {
        const jreq = Story.parsePhoneRequest(lastUserFloor(idx).mes);
        if (jreq) {
            const jg = (jreq.kind === 'group' || jreq.kind === 'grouppic')
                ? ((State.load().groups || []).find(x => x.name === jreq.group && !x.deletedAt) || (turnThread && isGroupThread(turnThread) ? State.findGroup(turnThread) : null))
                : null;
            const jpost = jreq.kind === 'post' ? ([...(parsed.moments || []), ...(parsed.forum || []), ...(parsed.xhs || [])].find(p => p.commandedByUser) || null) : null;
            Journal.logTurn(chatId, { req: jreq, parsed, post: jpost, ref: `floor:${idx}`, group: journalGroup(jg) });
            Errand.afterTurn(chatId, { req: jreq, parsed, floorIdx: idx });   // v28-U3 他叫她去跟别人说的话：记给那个人、排她来交差
        }
    } catch (e) { console.warn('[smart-phone] 这一回合没记进索引', e); }

    // v0.14.29 After-dispatch: 只在 AI 没吐 inline COMMENT 时才走异步 fallback 二次调用
    // 若 inlineCount >= 2 → AI 已经把评论挂上了，跳过异步调用（消除概率失败）
    for (const info of triggerInfos) {
        if (info.inlineCount >= 2) {
            console.log(`[smart-phone] v0.14.29 inline ${info.inlineCount} comments attached to ${info.platform} post — skipping async fallback`);
            continue;
        }
        // AI 没吐评论或只吐了 1 条 → 走异步生成补足
        setTimeout(async () => {
            try {
                if (info.platform === '朋友圈') {
                    const post = State.findMomentsPost(chatId, info.postId);
                    // v0.14.75 fallback NPC 池跟随当前激活世界书（同 refresh 规则）
                    const contacts = feedCast(chatId, 8, post?.authorName || '');
                    if (post) await generateMomentReplies(chatId, info.postId, post, contacts, ctx);
                } else if (info.platform === '论坛') {
                    const post = State.findForumPost(chatId, info.postId);
                    if (post) await generatePostReplies(chatId, info.postId, post, ctx);
                } else if (info.platform === '小红书') {
                    await generateStrangerComments(chatId, info.postId, ctx);
                }
                rerender();
            } catch (err) { console.error('[smart-phone] command-post auto-reply fallback failed:', err); }
        }, 600);
    }

    // v0.14.66 ⭐ 在 strip 前把 PHONE 块原文存到 msg.extra.smartPhoneOriginal
    // 让 AI 在下一回合通过 chat 历史看到自己之前回了什么，避免出戏
    // v0.14.67 同时存 thread ID，让 onPromptReady 按 thread 过滤
    // v0.14.70 ⭐⭐ 关键优化：存进 chat 历史的 PHONE 块把 <pic prompt="long booru tags"/>
    // 降级为 <pic/> 占位 — AI 看历史知道"发过图"但看不到 booru tags（避免 NSFW tag 词
    // 污染下回合心智，导致 SFW 场景也输出 NSFW prompt）
    if (msg.mes && msg.mes !== '📱' && /<PHONE>|<SMS\b|<GMSG\b|<MOMENTS\b|<XHS_POST\b|<FORUM_POST\b|<NPC_PROFILE\b|<MEET\b/i.test(msg.mes)) {
        if (!msg.extra) msg.extra = {};
        // 代号 Z：她们的字照手机上显示的换过机器人词再存（下一回合模型看到的自己说过的话跟手机上一样）；对话认发这一句时的那个
        msg.extra.smartPhoneOriginal = RobotScrub.scrubPhoneBlock(_stripPicPromptForHistory(msg.mes), { userName: ctx.name1 || '' });
        msg.extra.smartPhoneThread = turnThread || '__global__';
    } else if (proseFallbackUsed && parsed) {
        // prose fallback：从 parsed 重建干净 PHONE 块给 AI 看（pic 也走 placeholder）
        const rebuilt = _rebuildPhoneBlockFromParsed(parsed);
        if (rebuilt) {
            if (!msg.extra) msg.extra = {};
            msg.extra.smartPhoneOriginal = rebuilt;
            msg.extra.smartPhoneThread = turnThread || '__global__';
        }
    }
    if (msg.extra?.smartPhoneOriginal) ClockHook.markFloor(msg, ctx.chatId || 'default', { force: true });   // v28-U1 她这一楼记上故事时间（收进手机的最后一条）

    // v0.14.29 双模式 strip 策略：
    //   STRICT mode（user 点了手机 UI 按钮）→ 整条替换为 📱（PHONE 块已路由到 UI，prose 是泄漏）
    //   NORMAL mode（普通剧情）→ 仅剥 PHONE 块，保留 prose（AI 正常写的剧情）
    // v0.14.46 prose fallback 命中时强制走 📱（散文已被合成 SMS 进 UI，不留在 ST 主聊天）
    // v0.14.46 用 stripAllPhoneTags 替代 stripPhoneBlock — 同时清掉裸标签（lenient parser 路径）
    const stripped = Protocol.stripAllPhoneTags(msg.mes);
    if (stripped !== msg.mes || proseFallbackUsed) {
        // 0.19.0 楼层里留一行短的（"📱 顾清澜回了 2 条"）：翻聊天记录时看得出这一楼是什么
        msg.mes = Story.replyFloorSummary(parsed);
        if (Array.isArray(msg.swipes) && Number.isInteger(msg.swipe_id) && msg.swipes[msg.swipe_id] !== undefined) msg.swipes[msg.swipe_id] = msg.mes;
        try {
            const updateBlock = (await import('../../../../script.js')).updateMessageBlock;
            if (typeof updateBlock === 'function') updateBlock(idx, msg);
        } catch {}
        try { await ctx.saveChat(); } catch {}
    }

    // v0.14.46 prose fallback 用户提示 — 让 user 知道发生了什么（非阻塞 toast）
    if (proseFallbackUsed && typeof toastr !== 'undefined') {
        toastr.info('AI 这次写了散文而不是 PHONE 块，已自动转成短信进手机', null, { timeOut: 3500 });
    }

    rerender();
}

// ─────────────────────────────────────────────────────────────────────────
// SMS send: user → main chat textarea (mochi style)
// ─────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────
// Bubble inline edit (#1) — tap empty bubble → reveal pencil → tap pencil → edit
// ─────────────────────────────────────────────────────────────────────────
function wireBubbleEditing(screen) {
    // Click on bubble (without pic) toggles .bubble-active to reveal pencil.
    // Click on pencil enters edit mode. Click outside any bubble closes the active state.
    screen.querySelectorAll('.phone-bubble:not(.has-pic)').forEach((bubble) => {
        bubble.addEventListener('click', (e) => {
            // Ignore clicks on the pencil itself (pencil has its own handler below)
            if (e.target.closest('.bubble-edit-pencil')) return;
            if (e.target.closest('.bubble-edit-textarea, .bubble-edit-cancel, .bubble-edit-save')) return;
            // v28-U5 气泡下面的"新认识 X · 一键保存""换"：交给 phoneRoot 上的处理（这里 stopPropagation 会把这一下吃掉，没配图的那条点不动）
            if (e.target.closest('.phone-new-npc-chip, .phone-new-npc-reroll')) return;
            // 点的是气泡里那张转发的帖子卡片：跳到那一帖（这里不拦的话，下面的 stopPropagation 会把这一下吃掉）
            const fwd = e.target.closest('.sp-fwd-card');
            if (fwd && !bubble.classList.contains('bubble-editing')) {
                e.stopPropagation();
                openForwardedPost(fwd.dataset.platform, fwd.dataset.postid);
                return;
            }
            // Already editing → ignore tap (use save/cancel buttons)
            if (bubble.classList.contains('bubble-editing')) return;
            // Toggle active state on this bubble; clear others
            const wasActive = bubble.classList.contains('bubble-active');
            screen.querySelectorAll('.phone-bubble.bubble-active').forEach((b) => b.classList.remove('bubble-active'));
            if (!wasActive) bubble.classList.add('bubble-active');
            e.stopPropagation();
        });
    });
    // 转发按钮：把这一条转给别的联系人
    screen.querySelectorAll('.bubble-fwd-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const idx = parseInt(btn.dataset.idx, 10);
            if (!currentThread || isGroupThread(currentThread) || !Number.isInteger(idx)) return;
            btn.closest('.phone-bubble')?.classList.remove('bubble-active');
            openRelayModal({ fromThread: currentThread, msgIdx: [idx] });
        });
    });
    // Pencil click → enter edit mode
    screen.querySelectorAll('.bubble-edit-pencil').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const bubble = btn.closest('.phone-bubble');
            if (!bubble) return;
            enterBubbleEditMode(bubble);
        });
    });
    // Click outside any bubble closes the active state (one-time listener)
    if (screen._bubbleClickOutsideHooked) return;
    screen._bubbleClickOutsideHooked = true;
    screen.addEventListener('click', (e) => {
        if (!e.target.closest('.phone-bubble')) {
            screen.querySelectorAll('.phone-bubble.bubble-active').forEach((b) => b.classList.remove('bubble-active'));
        }
    });
}

function enterBubbleEditMode(bubble) {
    if (!bubble || bubble.classList.contains('bubble-editing')) return;
    const idxStr = bubble.dataset.msgIdx;
    const idx = parseInt(idxStr, 10);
    if (!Number.isInteger(idx)) return;
    if (!currentThread) return;

    const ctx = getContext();
    const cs = State.getChatState(ctx.chatId || 'default');
    // v0.14.89 同时支持群聊编辑（之前 enterBubbleEditMode 只查 cs.threads，
    // 群聊用户消息点 ✎ 按钮静默无效）
    const isGroup = isGroupThread(currentThread);
    const msg = isGroup
        ? cs.groupThreads?.[currentThread]?.[idx]
        : cs.threads?.[currentThread]?.[idx];
    if (!msg) return;

    bubble.classList.add('bubble-editing');
    bubble.classList.remove('bubble-active');
    const original = msg.content || '';
    bubble.innerHTML = `
        <textarea class="bubble-edit-textarea" rows="3">${escapeHtml(original)}</textarea>
        <div class="bubble-edit-actions">
            <button class="bubble-edit-cancel">取消</button>
            <button class="bubble-edit-save">保存</button>
        </div>
    `;
    const ta = bubble.querySelector('.bubble-edit-textarea');
    ta?.focus();
    if (ta) ta.setSelectionRange(ta.value.length, ta.value.length);

    bubble.querySelector('.bubble-edit-cancel')?.addEventListener('click', (e) => {
        e.stopPropagation();
        rerender(); // discard, restore from state
    });
    bubble.querySelector('.bubble-edit-save')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const newContent = ta?.value?.trim() || '';
        if (newContent && newContent !== original && msg.me) {
            // 1. 更新 plugin 状态
            msg.content = newContent;
            State.save();
            // 2. v0.14.89 ⭐ 同步更新 ST 主聊天里对应 OOC 的 userText
            // 之前 bug：用户编辑 SMS bubble → 点 ↩ reroll → ST 用 ctx.chat 最后一条
            // user.mes 重新生成 → 那条还是当初发的 OOC 含原文 → AI 看不到编辑后内容。
            // 现在编辑保存时反查 ST chat，找到含 === user 消息 === original === 完 ===
            // 的最新 user message，把 original 替换成 newContent + saveChat。
            try {
                const ctxChat = getContext()?.chat;
                if (Array.isArray(ctxChat)) {
                    // 转义 original 里的正则特殊字符
                    const escaped = original.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    const re = new RegExp(`(===\\s*user\\s*消息\\s*===\\s*)(${escaped})(\\s*===\\s*完\\s*===)`);
                    // 从后往前找最近的匹配 user message
                    for (let i = ctxChat.length - 1; i >= 0; i--) {
                        const m = ctxChat[i];
                        if (!m || !m.is_user) continue;
                        if (typeof m.mes !== 'string') continue;
                        if (re.test(m.mes)) {
                            m.mes = m.mes.replace(re, `$1${newContent}$3`);
                            console.log(`[smart-phone v0.14.89] 编辑同步到 ST chat[${i}] user message`);
                            await (getContext().saveChat ? getContext().saveChat() : null);
                            break;
                        }
                    }
                }
            } catch (err) {
                console.warn('[smart-phone v0.14.89] 编辑同步 ST chat 失败:', err);
            }
        } else if (newContent && newContent !== original) {
            // AI 消息编辑（msg.me === false）— 只动 plugin 状态，不动 ST chat（AI 回复不能同步反向改）
            msg.content = newContent;
            State.save();
        }
        rerender();
    });
}

/**
 * @param {string} text 发给模型的整句（转帖时后面带着帖子的内容，她才知道帖子里是什么）
 * @param {object} [o]
 * @param {string} [o.shown] 气泡里显示的字（转帖时只有用户说的那一句）
 * @param {object} [o.forward] 转发的帖子：{platform, postId, pfName, author, title, snippet, thumb, n}，气泡里画成一张能点的卡片
 */
async function handleSendSMS(text, { keepNote = false, shown = null, forward = null, relay = null, sticker = null } = {}) {
    if (!text || !currentThread) return;
    // v27-Q2 酒馆没连上模型：手机回合要经酒馆的发送按钮，没连上时按钮藏着、什么都不生成。先说一声，这条不存、输入框里的字留着
    if (document.querySelector('#send_form')?.classList.contains('no-connection') || getContext().onlineStatus === 'no_connection') {
        toastr.warning('酒馆还没连上模型，先在酒馆里连好再发');
        return;
    }
    schedTurn('phone-user');   // v27-S 过了一回合（手机上他发了一条）
    // 上一回"把帖子转给她看"的交代只管那一回合
    if (!keepNote) pendingTurnNote = null;
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const time = nextSendTime(chatId, currentThread);
    noteSentThread(chatId, currentThread);   // 回话回来时认这个对话（代号 Z）
    // v28-U8 当面相处：他说"我来了"、当面中途、"我走了"——发出去的是当面的指令（lib/meet-run.js）
    const meetPlan = MeetRun.sendPlan(chatId, currentThread, text, { forward: !!forward, relay: !!relay, sticker: !!sticker });
    if (meetPlan) return sendMeetTurn(meetPlan, { chatId, text, shown, time });

    // v0.14.0 群聊分支
    if (isGroupThread(currentThread)) {
        const group = State.findGroup(currentThread);
        if (!group) { toastr.error('群聊不存在'); return; }
        // 别的聊天里加的网友不在这个聊天的群里说话（网友只在加上他的那个聊天里）
        const members = groupMembersHere(group, chatId);
        const memberNames = members.map(m => m.nameSnapshot);
        // 转帖进群以后"这几回合还作数"的交代：转帖那一回合不算，之后每发一句用掉一回合
        {
            const tn = State.getChatState(chatId).threadNotes?.[currentThread];
            if (tn && !keepNote) { tn.left = (tn.left || 0) - 1; if (tn.left < 0) delete State.getChatState(chatId).threadNotes[currentThread]; }
        }

        // 1. push 用户消息到 groupThreads（转帖时气泡里只有他说的那一句 + 帖子卡片）
        State.appendGroupMessages(chatId, currentThread, [{
            from: ctx.name1 || '我',
            type: 'text', content: shown ?? text, time, me: true,
            ...(forward ? { forward } : {}),
            ...(sticker ? { type: 'sticker', sticker } : {}),   // 他发的表情包（v27-H2）
        }]);

        const input = phoneRoot?.querySelector('#phone-input');
        if (input) input.value = '';
        rerender();

        const ta = document.querySelector('#send_textarea');
        if (!ta) { toastr.error('找不到酒馆输入框'); return; }
        const ooc = Protocol.buildSendOOC({
            targetName: currentThread, time, userText: text,
            isGroup: true, groupName: group.name, memberNames,
        });
        const safeOoc = Protocol.makeRequestSafe(ooc);
        const groupLabel = forward ? `${shown || ''}〔转发了${forward.pfName || ''}的一帖〕` : text;
        DarkOffer.beforeSend(chatId, { groupId: currentThread, text: (forward || sticker) ? '' : text });   // 群里叫暗格楼主发帖（代理 A）
        NetPost.beforeSend(chatId, { groupId: currentThread, text: (forward || sticker) ? '' : text });     // 群里叫网友去暗格发帖（v28-U2）
        journalSent(chatId, { kind: 'group', group: group.name, text: groupLabel }, group);
        ta.value = wellFormed(`${Story.requestFloorLabel({ kind: 'group', group: group.name, text: groupLabel })} <Request: ${safeOoc}>`);
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('#send_but')?.click();
        return;
    }

    // 转帖以后"这几回合还作数"的交代：转帖那一回合不算，之后每发一句用掉一回合
    {
        const tn = State.getChatState(chatId).threadNotes?.[currentThread];
        if (tn && !keepNote) { tn.left = (tn.left || 0) - 1; if (tn.left < 0) delete State.getChatState(chatId).threadNotes[currentThread]; }
    }
    // 单聊原逻辑
    const _darkTurn = darkOpBeforeSend(chatId, currentThread, (forward || relay) ? '' : text);   // 暗格楼主：这句要不要照片（D）
    NetPost.beforeSend(chatId, { thread: currentThread, text: forward || sticker ? '' : (relay ? (shown || '') : text), relay });   // 叫网友去暗格发帖（v28-U2）
    // v0.14.2 兜底：发消息时自动激活该 thread（保险，避免某些路径漏激活）
    State.activateChatThread(chatId, currentThread);
    State.appendMessages(chatId, [{
        from: currentThread,
        type: 'text',
        content: shown ?? text,
        time,
        me: true,
        ...(forward ? { forward } : {}),
        ...(relay ? { relay } : {}),
        ...(sticker ? { type: 'sticker', sticker } : {}),   // 他发的表情包（v27-H2）
    }]);

    const input = phoneRoot?.querySelector('#phone-input');
    if (input) input.value = '';
    rerender();

    const ta = document.querySelector('#send_textarea');
    if (!ta) { toastr.error('找不到酒馆输入框'); return; }
    // v0.14.34 透传当前联系人的视觉档案 anchor 给 AI（第 5.7 步外貌锚定铁律）
    const _targetContact = State.findContact(currentThread);
    const _targetAnchor = _targetContact?.anchor?.prompt || '';
    // v0.14.41 跨 thread 上下文 — 找其他联系人最近 24h 提到 currentThread 的对话注入 OOC
    // 12-19：这一段写的是"别的联系人跟他提到她的话，你应该知道"——别人背着她说的话也给了她（不该她知道的漏给了她）。
    // 插件自己的提示词里改由索引（lib/journal.js）按谁知道什么给她，这一段只在关了"自己的提示词"、走老办法时还带
    const _crossThreadMentions = State.load().api?.ownPrompt === false ? State.findCrossThreadMentions(chatId, currentThread, { hoursWindow: 24, perThreadMax: 3, totalMax: 8 }) : [];
    const ooc = Protocol.buildSendOOC({
        targetName: currentThread, time, userText: text, isGroup: false,
        targetAnchor: _targetAnchor,
        crossThreadMentions: _crossThreadMentions,
        fixedPics: _darkTurn ? _darkTurn.tags.length : 0,
    });
    const safeOoc = Protocol.makeRequestSafe(ooc);
    const labelText = forward ? `${shown || ''}〔转发了${forward.pfName || ''}的一帖〕`
        : relay ? `${shown || ''}〔转发了跟${relay.from || ''}的聊天记录〕` : text;
    journalSent(chatId, { kind: 'sms', target: currentThread, text: labelText });
    ta.value = wellFormed(`${Story.requestFloorLabel({ kind: 'sms', target: currentThread, text: labelText })} <Request: ${safeOoc}>`);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#send_but')?.click();
}

/**
 * v28-U8 当面相处的这一句（他说"我来了"、当面说的做的、"我走了"）：存进对话、经酒馆发出去（指令是当面的，lib/meet-run.js）。
 * 他刚说"我来了"那一句还是在手机上说的，不带见面编号；当面中途的带上（聊天页上排成他当面说的话）。
 */
function sendMeetTurn(plan, { chatId, text, shown = null, time }) {
    const thread = currentThread;
    const ctx = getContext();
    const isGroup = isGroupThread(thread);
    const meetId = plan.state === 'arrive' ? '' : (plan.meet?.id || '');
    const msg = { from: thread, type: 'text', content: shown ?? text, time, me: true, ...(meetId ? { meet: meetId } : {}) };
    let groupName = '';
    if (isGroup) {
        const group = State.findGroup(thread);
        if (!group) { toastr.error('群聊不存在'); return; }
        groupName = group.name;
        State.appendGroupMessages(chatId, thread, [{ ...msg, from: ctx.name1 || '我' }]);
        journalSent(chatId, { kind: 'group', group: group.name, text }, group);
    } else {
        State.activateChatThread(chatId, thread);
        State.appendMessages(chatId, [msg]);
        journalSent(chatId, { kind: 'sms', target: thread, text });
    }
    const input = phoneRoot?.querySelector('#phone-input');
    if (input) input.value = '';
    rerender();
    const ta = document.querySelector('#send_textarea');
    if (!ta) { toastr.error('找不到酒馆输入框'); return; }
    ta.value = wellFormed(MeetRun.requestText(plan, { thread, time, text, groupName }));
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#send_but')?.click();
}

// ── 联系人之间转发：把跟一个人聊天里的话、照片转给另一个联系人（12-18 用户："和实际的微信使用体验一样，收到转发的角色会对转发的消息做出反应"）──
/**
 * @param {object} o
 * @param {string} o.fromThread 从哪个对话里转出来
 * @param {number[]} [o.msgIdx] 那个对话里第几条消息
 * @param {string[]} [o.imageUrls] 多选里选中的照片
 */
/** 选人面板（contact-groups.js 的 renderPick，按大家族折叠）里的一项：名字 → { value, label, contact }。 */
function pickItem(n, label = n, data) {
    return { value: n, label, contact: State.findContact(n) || { name: n }, ...(data ? { data } : {}) };
}

function openRelayModal({ fromThread, msgIdx = [], imageUrls = [] }) {
    if (document.getElementById('sp-relay-modal') || !fromThread) return;
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const cs = State.getChatState(chatId);
    const userName = ctx?.name1 || '我';
    const items = [];
    for (const i of msgIdx) {
        const m = (cs.threads?.[fromThread] || [])[i];
        if (!m) continue;
        const who = m.me ? userName : fromThread;
        if (m.pic) {
            const url = (typeof picUrlCache.get(m.pic) === 'string' ? picUrlCache.get(m.pic) : '') || State.getPicUrl(chatId, m.pic) || (/^(https?:|data:image\/|\/)/i.test(String(m.pic)) ? m.pic : '');   // 再发一遍的原图存的是地址（v27-G）
            if (m.content) items.push({ kind: 'text', who, text: cut(m.content, 300) });
            if (url) items.push({ kind: 'image', who, url });
        } else if (m.forward) {
            items.push({ kind: 'text', who, text: cut(`${m.content || ''}〔转了${m.forward.pfName || ''}的帖子《${m.forward.title || ''}》〕`, 300) });
        } else if (m.relay) {
            for (const it of m.relay.items || []) items.push({ ...it });
        } else if (m.content) {
            items.push({ kind: 'text', who, text: cut(m.content, 300) });
        }
    }
    for (const url of imageUrls) if (url) items.push({ kind: 'image', who: fromThread, url });
    if (!items.length) { toastr.info('这一条没有能转发的内容'); return; }
    // 能转给谁：联系人页上列着的人（这张卡的人 + 这个聊天里网上认识的），正在聊的排前面
    const active = new Set(cs.activeChats || []);
    const names = listedPeople().filter(n => n !== fromThread).sort((a, b) => (active.has(b) ? 1 : 0) - (active.has(a) ? 1 : 0));
    if (!names.length) { toastr.warning('通讯录里没有别人可以转'); return; }
    const nImg = items.filter(it => it.kind === 'image').length;
    const nTxt = items.length - nImg;
    const modal = document.createElement('div');
    modal.id = 'sp-relay-modal';
    modal.className = 'phone-forward-modal';
    modal.innerHTML = `
        <div class="phone-forward-card">
            <div class="phone-forward-header"><span>转发给联系人</span><button type="button" class="phone-forward-close">${icon('close', 18)}</button></div>
            <div class="phone-forward-body">
                <div class="sp-show-post"><b>跟 ${escapeHtml(fromThread)} 的聊天里的${nTxt ? ` ${nTxt} 条消息` : ''}${nImg ? ` ${nImg} 张照片` : ''}</b>
                    ${items.filter(it => it.kind === 'text').slice(0, 3).map(it => `<br>${escapeHtml(it.who)}：${escapeHtml(cut(it.text, 46))}`).join('')}
                    ${nImg ? `<div class="pf-images">${items.filter(it => it.kind === 'image').slice(0, 6).map(it => `<div class="pf-img-cell"><img src="${escapeHtml(it.url)}"></div>`).join('')}</div>` : ''}
                </div>
                <div class="pf-cmd-section-label">转给谁</div>
                ${renderPick({ id: 'sp-relay-who', scope: 'pick-relay', selected: names[0], people: names.map(n => pickItem(n, `${n}${State.findContact(n)?.net ? '（网友）' : ''}${active.has(n) ? ' · 聊过' : ''}`)) })}
                <div class="pf-cmd-section-label">留言（可以不写）</div>
                <textarea id="sp-relay-text" class="pf-textarea" rows="2" maxlength="200" placeholder="比如：你看她发的这个"></textarea>
            </div>
            <div class="phone-forward-footer">
                <button type="button" class="phone-forward-cancel">取消</button>
                <button type="button" class="phone-forward-submit">发送</button>
            </div>
        </div>`;
    getModalContainer().appendChild(modal);
    const close = () => modal.remove();
    modal.querySelector('.phone-forward-close').addEventListener('click', close);
    modal.querySelector('.phone-forward-cancel').addEventListener('click', close);
    modal.querySelector('.phone-forward-submit').addEventListener('click', async () => {
        const target = modal.querySelector('#sp-relay-who').value;
        const say = modal.querySelector('#sp-relay-text').value.trim();
        close();
        await sendRelay({ chatId, fromThread, target, say, items });
    });
}

async function sendRelay({ chatId, fromThread, target, say, items }) {
    const ctx = getContext();
    const userName = ctx?.name1 || '他';
    const fromC = State.findContact(fromThread);
    const tgtC = State.findContact(target);
    if (!tgtC) return;
    // 照片里是什么：从当初画它的标签里读出来，写给收到的人看
    const noted = items.map(it => (it.kind === 'image'
        ? { ...it, note: imageNote(chatId, [it.url], undefined, { prov: true }).replace(/^图\d+：/, '') }   // 带上照片的来历（v27-G）
        : it));
    const brief = Social.relayBrief(noted, fromThread, userName);
    pendingTurnNote = {
        target,
        text: Social.relayStance({
            userName, targetName: target, fromName: fromThread,
            fromNote: cut(String(fromC?.title || fromC?.note || fromC?.netData?.job || '').replace(/\s+/g, ' '), 60),
            fromIsNet: !!fromC?.net, fromGender: fromC?.netData?.gender || '女',
            hasImage: items.some(it => it.kind === 'image'), hasText: items.some(it => it.kind === 'text'),
            targetIsNet: !!tgtC.net, targetGender: tgtC.netData?.gender || '女',
        }),
    };
    State.activateChatThread(chatId, target);
    currentApp = 'messages'; currentThread = target; currentMessagesSubTab = 'chats';
    const relay = { from: fromThread, items: items.map(it => (it.kind === 'image' ? { kind: 'image', who: it.who, url: it.url } : { kind: 'text', who: it.who, text: it.text })) };
    {
        const nImg = items.filter(it => it.kind === 'image').length, nTxt = items.length - nImg;
        Journal.log(chatId, {
            kind: 'relay', who: [target], venue: `sms:${target}`,
            text: `${userName} 把跟 ${fromThread} 的聊天记录（${[nTxt ? `${nTxt} 条消息` : '', nImg ? `${nImg} 张照片` : ''].filter(Boolean).join('、')}）转给了 ${target}${items.find(it => it.kind === 'text') ? `，里面有：${Journal.clip(items.filter(it => it.kind === 'text').slice(0, 2).map(it => `${it.who}：${it.text}`).join(' / '), 90)}` : ''}`,
        });
    }
    await handleSendSMS(cut(`${say || '（没写字，只转发了）'}\n${brief}`, 900), { keepNote: true, shown: say, relay });
}

/** 点聊天里那张转发的帖子卡片：跳到那一帖。 */
function openForwardedPost(platform, postId) {
    const chatId = getContext().chatId || 'default';
    const post = findFeedPost(chatId, platform, postId);
    if (!post) { toastr.info('这一帖已经不在了（板块清空过）'); return; }
    if (selectionMode) exitSelectionMode();
    currentThread = null;
    if (platform === 'dark') { currentApp = 'darkforum'; setDarkView('detail', postId); }
    else if (platform === 'forum') { currentApp = 'forum'; forumSetView('detail', postId); }
    else if (platform === 'xhs') { currentApp = 'xhs'; xhsSetView('detail', postId); }
    else { currentApp = 'moments'; momentsSetView('feed'); }
    rerender();
    if (platform === 'moments') {
        // 朋友圈没有单独的详情页：滚到那一条
        const card = [...(phoneRoot?.querySelectorAll('.moments-card') || [])].find(el => el.dataset.id === postId);
        card?.scrollIntoView({ block: 'start' });
    }
}

// ─────────────────────────────────────────────────────────────────────────
// Reroll — remove last NPC message batch and trigger ST regenerate
// ─────────────────────────────────────────────────────────────────────────

async function handleReroll() {
    if (!currentThread) return;
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    // v0.14.95 重新生成走的是酒馆的"重新生成最后一楼"。最后一楼要是别的对话的回复（比如刚在群里聊过），
    // 照旧做的话会把这个对话的回复删掉、却去重生成那个对话的 —— 这种情况不动数据，直接提示。
    const lastMsg = ctx.chat?.[ctx.chat.length - 1];
    const lastTid = lastMsg?.extra?.smartPhoneThread;
    if (lastTid && lastTid !== currentThread) {
        toastr.warning('只能重新生成最近一次的回复：酒馆里最后一楼是别的对话的。先在这个对话里再发一句，或者去那个对话里点。');
        return;
    }
    // v0.14.44 群聊路径用 popLastGroupNpcBatch（之前误用 popLastNpcBatch 导致总报"没有可重新生成的消息"）
    const isGroup = isGroupThread(currentThread);
    const removed = isGroup
        ? State.popLastGroupNpcBatch(chatId, currentThread)
        : State.popLastNpcBatch(chatId, currentThread);
    if (!removed.length) { toastr.warning('没有可重新生成的消息'); return; }
    // v0.14.47 一并清掉持久化的 picUrls — 不然下次再 render 旧 picTag 还会用旧 URL
    const removedPics = removed.filter(m => m.pic).map(m => m.pic);
    for (const tag of removedPics) picUrlCache.delete(tag);
    State.deletePicUrlsBatch(chatId, removedPics);
    rerender();
    try {
        const { Generate, is_send_press } = await import('../../../../script.js');
        if (is_send_press) { toastr.warning('正在生成中，请稍候'); return; }
        Generate('regenerate');
    } catch (err) {
        console.error('[smart-phone] reroll failed:', err);
        toastr.error('重新生成失败');
    }
}

// ─────────────────────────────────────────────────────────────────────────
// 朋友圈 (Moments)
// ─────────────────────────────────────────────────────────────────────────

async function handleMomentsClear() {
    const ctx = getContext();
    State.clearMoments(ctx.chatId || 'default');
    rerender();
    await handleMomentsRefresh();
}

// v0.14.28 设置页 🔄 按钮：重新扫激活世界书 + 比对 sourceHash 自动 resync 联系人。
// 用户重新导入修改过的卡 / 直接编辑 worldbook 条目后，点这个就刷新 anchor.prompt / note。
// anchor.locked=true 的联系人 anchor.prompt 不会被覆盖（用户锁定优先）。
// anchor.referenceImage / seed 永远不动。
// 老数据（0.14.27 之前）首次扫描仅 backfill sourceHash，不动 anchor.prompt 防止覆盖用户手编。
async function handleSettingsRefresh() {
    toastr.info('正在重新读这张卡的世界书…');
    try {
        const link = await autoLinkPeople();
        if (link?.added) toastr.success(`通讯录加了 ${link.added} 个人`);
        const result = await State.resyncContacts(WB.resyncContactsFromActiveBooks);
        const { backfilled, updated, unchanged, missing } = result;
        const parts = [];
        if (updated > 0) parts.push(`${updated} 条更新（条目内容变更）`);
        if (backfilled > 0) parts.push(`${backfilled} 条首次记录 hash（老数据，未动外貌）`);
        if (unchanged > 0) parts.push(`${unchanged} 未变`);
        if (missing > 0) parts.push(`${missing} 条目在激活世界书中找不到`);
        const msg = parts.length ? parts.join('，') : `读好了：这张卡 ${autoLinkInfo.people} 个人物`;
        if (updated > 0) toastr.success(msg);
        else toastr.info(msg);
    } catch (e) {
        console.warn('[smart-phone] resync failed:', e);
        toastr.error('同步失败，看 console');
    }
    rerender();
}

// ── 选了卡就自动读它的世界书（0.17.0）──
// 用户原话："选择卡后我们的插件就直接读这张卡的世界书，甄别人物/世界观，用户要做的只有去联系人那里 roll 自己想要的角色形象"。
// 每次换聊天、打开手机时跑一遍：认出世界书里的人物 → 通讯录里没有的加上，档案改过的同步。
// 档案正文不存进设置（放在 worldbook.js 的内存里），联系人里只留名字、一句话身份、外貌 tag、人设图。
/** “拿掉的人”名单里的一项：哪张卡的谁。 */
const hideKey = (book, name) => `${name}@@${book || ''}`;
let autoLinkBusy = null;
let autoLinkInfo = { books: [], people: 0, added: 0, world: [], at: 0 };
window.__smartPhone_autoLink = () => autoLinkInfo;
function autoLinkPeople() {
    if (autoLinkBusy) return autoLinkBusy;
    autoLinkBusy = (async () => {
        const s = State.load();
        if (!s.worldbook) s.worldbook = {};
        let changed = false, added = 0;
        try {
            const people = await WB.detectPeople();     // 顺带把档案正文放进内存
            const hidden = new Set(s.worldbook.hiddenPeople || []);
            if (s.worldbook.autoLink !== false) {
                for (const p of people) {
                    if (hidden.has(hideKey(p.bookName, p.name))) continue;
                    const fresh = WB.personToContact(p);
                    const old = s.contacts.find(c => c.name === p.name);
                    if (!old) { State.upsertContact(fresh); added++; changed = true; continue; }
                    const sb = Array.isArray(old.sourceBook) ? old.sourceBook : (old.sourceBook ? [old.sourceBook] : []);
                    if (!sb.includes(p.bookName)) { old.sourceBook = [...sb, p.bookName]; changed = true; }
                    // 不同的卡里有同名的人（四十多张卡，近三成名字重复）：联系人按名字只有一个，
                    // 身份、外貌 tag、人设图每张卡各存一份（old.cards），换到哪张卡就把哪张卡的那份摆上来
                    const curCard = old.cardOf || old.bookName || sb[0] || '';
                    if (curCard && curCard !== p.bookName) {
                        if (!old.cards) old.cards = {};
                        old.cards[curCard] = {
                            title: old.title, note: old.note, sourceHash: old.sourceHash, worldbookUid: old.worldbookUid,
                            hasDraw: old.hasDraw, auto: old.auto, anchor: old.anchor, rawContent: old.rawContent,
                            family: old.family, familyRank: old.familyRank, familyNote: old.familyNote,
                        };
                        const mine = old.cards[p.bookName];
                        delete old.cards[p.bookName];
                        delete old.rawContent;
                        Object.assign(old, mine || {
                            title: fresh.title, note: fresh.note, sourceHash: fresh.sourceHash, worldbookUid: fresh.worldbookUid,
                            hasDraw: fresh.hasDraw, auto: true, anchor: fresh.anchor,
                        });
                        if (old.rawContent === undefined) delete old.rawContent;
                        old.bookName = p.bookName;
                        old.cardOf = p.bookName;
                        changed = true;
                    }
                    if (!old.cardOf) { old.cardOf = p.bookName; changed = true; }
                    const firstAuto = !old.auto;        // 原来手动导入的，头一回转成自动的：哈希算法不一样，不当成内容改了
                    if (firstAuto || old.title !== p.title || old.hasDraw !== p.hasDraw || old.worldbookUid !== p.uid) changed = true;
                    old.auto = true;
                    old.title = p.title;
                    // 卡片上那一句（族裔 · 职业）：每回读卡都重算，老联系人不用重新导入就换成新的
                    if ((old.tagline || '') !== (fresh.tagline || '')) { old.tagline = fresh.tagline || ''; changed = true; }
                    // 属于哪个大家族（联系人列表按它分组折叠）：每回读卡都重算
                    if ((old.family || '') !== fresh.family || (old.familyRank ?? null) !== fresh.familyRank || (old.familyNote || '') !== fresh.familyNote) {
                        old.family = fresh.family; old.familyRank = fresh.familyRank; old.familyNote = fresh.familyNote; changed = true;
                    }
                    old.hasDraw = p.hasDraw;
                    old.note = fresh.note;
                    old.worldbookUid = p.uid;
                    if (!old.bookName) old.bookName = p.bookName;
                    if (old.rawContent && p.content) { delete old.rawContent; changed = true; }   // 正文改从内存取，设置文件瘦身
                    if (!old.anchor) old.anchor = { prompt: '', seed: null, locked: false, referenceImage: null };
                    if (old.sourceHash !== fresh.sourceHash) {
                        old.sourceHash = fresh.sourceHash;
                        changed = true;
                        if (!old.anchor.locked) {
                            if (fresh.anchor.prompt && (p.drawLook || !firstAuto || !old.anchor.prompt)) old.anchor.prompt = fresh.anchor.prompt;
                            if (!firstAuto) {           // 卡里这个人的档案或画图条目真改了：旧的人设图作废
                                if (old.anchor.sdPrompt) { old.anchor.sdPrompt = null; old.anchor.sdPromptStale = true; }
                                State.clearRefImages(old.anchor);
                            }
                        }
                    }
                }
            }
            if (changed) State.save();
            const world = await WB.getEffectiveWorldContextEntries(State.getWorldContext());
            autoLinkInfo = {
                books: WB.getActiveBookNames(), people: people.length, added, at: Date.now(),
                hidden: people.filter(p => hidden.has(hideKey(p.bookName, p.name))).length,
                world: world.map(w => w.name),
                worldManual: (State.getWorldContext() || []).some(w => WB.getActiveBookNames().includes(w.bookName)),
            };
            if (added) console.log(`[smart-phone] 通讯录自动加了 ${added} 个人（这张卡的世界书里认出 ${people.length} 个）`);
        } catch (e) {
            console.warn('[smart-phone] 自动读世界书没成', e);
        }
        return { changed, added };
    })().finally(() => { autoLinkBusy = null; });
    return autoLinkBusy;
}
/** 换聊天、打开手机时调：同步完有变化就重画一遍界面。 */
function autoLinkAndRefresh() {
    autoLinkPeople().then((r) => { if (r?.changed || currentApp === 'settings') rerender(); }).catch(() => {});
}

/** 联系人的档案正文：老的手动导入的存在联系人里，自动认出来的从内存取。 */
function contactText(c) {
    if (!c) return '';
    // 暗格楼主：他的档案照他发过的帖写（lib/dark-op.js，代理 D），不是油腻网友那一份
    if (DarkOp.isDarkOp(c)) return DarkOp.opProfileText(c, { userName: getContext().name1 || '他', cs: State.getChatState(c.netChat || getContext().chatId || 'default') });
    if (c.net && c.netData?.gender === '男') {
        return Social.netFriendText(c.netData, { userName: getContext().name1 || '他', platform: c.netFrom?.platform || 'forum', postTitle: c.netFrom?.title || '' });
    }
    return String(c.rawContent || WB.personText(c.name) || '');
}
/** 帖子、评论里出场的人：这个聊天里聊过的占一半，其余每回换着来（一张卡七八十个人，不能每次都是头几个）。 */
function feedCast(chatId, n = 6, exclude = '') {
    const all = getActiveBookContactsForFeed().filter(c => c.name !== exclude);
    if (all.length <= n) return all;
    const cs = State.getChatState(chatId);
    const talked = new Set([...(cs.activeChats || []), ...Object.keys(cs.threads || {}).filter(k => (cs.threads[k] || []).length)]);
    const mix = (arr) => arr.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    const a = mix(all.filter(c => talked.has(c.name)));
    const b = mix(all.filter(c => !talked.has(c.name)));
    const head = a.slice(0, Math.ceil(n / 2));
    return [...head, ...b, ...a.slice(head.length)].slice(0, n);
}

// v0.14.75 朋友圈/小红书/论坛 NPC 池跟随当前激活世界书。
// 此前 bug：联系人列表是全局的（跨世界书），refresh 时全部喂给 AI 当 author 候选 →
// 切换世界书后，旧世界书（如 @舔狗反派）的联系人仍是朋友圈作者来源。
// 修复：filter contacts by `sourceBook ∩ activeBooks` (同 messages tab 显示规则)。
// showAllContacts 开关下不过滤（用户显式要看全部）。
function getActiveBookContactsForFeed() {
    const s = State.load();
    const activeBookSet = new Set(WB.getActiveBookNames());
    const showAll = !!s.worldbook?.showAllContacts;
    return (s.contacts || []).filter((c) => {
        if (c.tempOrigin) return false; // 临时陌生人 NPC 不主动发圈
        if (c.net) return false;        // 网上认识的人不是这张卡的人，不进朋友圈、论坛的人选
        if (showAll) return true;
        const sb = Array.isArray(c.sourceBook) ? c.sourceBook : (c.sourceBook ? [c.sourceBook] : []);
        if (sb.length === 0) return false; // orphan 默认不进 NPC 池
        return sb.some((b) => activeBookSet.has(b));
    });
}

async function handleMomentsRefresh() {
    // v0.14.10 fresh feed 排除 tempOrigin: true 联系人 (升级自陌生人的临时 NPC 不主动发朋友圈)
    // v0.14.75 + filter by current active worldbook (sourceBook ∩ activeBooks)
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    // 一回 4 个人（每人一两条、每条一张图）：人再多，电脑一次要画的图太多，别的图都得排在后面等
    const contacts = feedCast(chatId, 4);
    if (!contacts.length) {
        toastr.warning('这张卡的世界书里没认出人物（设置 → 这张卡 里可以重新读取）');
        return;
    }
    toastr.info('生成朋友圈动态…');
    // v0.14.27 自动跟随当前激活世界书：filter stale + fallback 抽 lore
    const worldCtxEntries = await WB.getEffectiveWorldContextEntries(State.getWorldContext());
    const worldContextText = worldCtxEntries.length ? await WB.fetchWorldContextText(worldCtxEntries, { maxCharsPerEntry: 800 }) : '';
    const posts = await generateContactMoments(chatId, contacts, ctx, worldContextText);
    if (posts.length) { toastr.success(`新增 ${posts.length} 条动态`); rerender(); }
    else toastr.warning('生成失败（检查手机 API 配置）');
}

async function handleMomentsSubmit({ content, images = [] }) {
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    // 没带图进来的（在发帖页上点的发布）：用页上"配图"里选好的
    if (!images.length && composeImages.moments.length) images = composeImages.moments.slice(0, 9);
    composeImages.moments = [];
    if (!content && !images.length) { toastr.warning('写点什么，或者配张图'); return; }
    const userName = ctx?.name1 || '我';
    const now = new Date();
    const post = {
        id: `moment_user_${Date.now()}`,
        from: 'user',
        authorName: userName,
        content,
        pic: null,
        images: images.length ? [...images] : undefined,
        photoNote: imageNote(chatId, images),
        location: null,
        likes: 0,
        likedByUser: false,
        comments: [],
        time: Protocol.nowHHMM(),
        date: `${now.getMonth() + 1}-${now.getDate()}`,
    };
    State.appendMoments(chatId, [post]);
    journalOwnPost(chatId, 'moments', post);
    momentsSetView('feed');
    rerender();
    // v0.14.75 评论池跟随当前激活世界书（同 refresh 规则）；人多时每回换着来
    const contacts = feedCast(chatId, 8);
    if (contacts.length) {
        toastr.info('等待联系人评论…');
        setTimeout(async () => {
            const ok = await generateMomentReplies(chatId, post.id, post, contacts, ctx);
            if (ok) { toastr.success('收到评论'); rerender(); }
        }, 500);
    }
}

function handleMomentsLike(postId) {
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    State.toggleMomentsLike(chatId, postId);
    rerender();
}

async function handleMomentsComment(postId, text) {
    const cmtImages = commentImages.moments.slice(0, 3);
    if (!postId || (!text && !cmtImages.length)) return;
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const userName = ctx?.name1 || '我';
    const post0 = State.findMomentsPost(chatId, postId);
    if (!post0) return;
    const thread = (post0.comments || []).map(c => ({ name: c.authorName || c.from, content: c.content }));
    State.appendMomentsComment(chatId, postId, [{ from: 'user', authorName: userName, content: text, time: Protocol.nowHHMM(), ...(cmtImages.length ? { images: cmtImages } : {}) }]);
    commentImages.moments = [];
    setFeedWaiting('moments', postId, true);
    rerender();
    // 0.15.0: 回复接着用户这句话说（原来只照动态内容再生成几条，看不到用户说了什么）
    const isUser = post0.from === 'user';
    const authorName = isUser ? userName : (post0.authorName || post0.from || '');
    const pool = getActiveBookContactsForFeed().filter(c => c.name !== authorName);
    // 熟人多的时候只带几个进去，每回换着来
    const others = pool.sort(() => Math.random() - 0.5).slice(0, 5).map(c => ({ name: c.name, profile: feedProfile(c) }));
    try {
        const fa = isUser ? { author: { name: authorName, isUser, profile: '' } } : feedAuthorFor(chatId, 'moments', post0, authorName);
        const replies = await generateFeedReplies({
            platform: 'moments', userName, userComment: text, thread, imageNote: imageNote(chatId, cmtImages),
            post: { content: post0.content || '', photoNote: post0.photoNote || '' },
            ...fa,
            others,
        });
        journalComment(chatId, 'moments', post0, { authorName, isUser, text, replies });
        if (replies.length) {
            State.appendMomentsComment(chatId, postId, replies.map(r => ({ from: r.author, authorName: r.author, content: r.content, replyTo: r.replyTo, time: r.time })));
        } else {
            toastr.warning('这回没等到回复（看看手机 API 设置）');
        }
    } finally {
        setFeedWaiting('moments', postId, false);
        rerender();
    }
}

// ── 帖子下面等回复的提示、取联系人档案（朋友圈、论坛、小红书共用）──
const feedWaiting = new Set();
function setFeedWaiting(platform, postId, on) {
    const k = `${platform}|${postId}`;
    if (on) feedWaiting.add(k); else feedWaiting.delete(k);
    window.__smartPhone_feedWaiting = feedWaiting;
}
function findContactByName(name) {
    if (!name) return null;
    return (State.load().contacts || []).find(c => c.name === name) || null;
}
/** 给评论区回话的人看的档案：身份、脾气、称呼那一段，不要外貌 tag。 */
function feedProfile(contact, cap = 520) {
    if (!contact) return '';
    // 档案开头的身份那几行（外貌那一大段不要）+ 性格条目里讲脾气、讲怎么待他的那两行
    const head = contactText(contact).split(/\n\s*(?:appearance|外貌|look)\b/i)[0];
    const traits = WB.personTraits(contact.name).split('\n')
        .filter(l => /^\s*(?:辈分|性格|口癖|说话方式|语气|对\{\{user\}\})\s*[:：]/.test(l)).slice(0, 4).join(' ');
    return (`${head} ${traits}`.replace(/\s+/g, ' ').trim() || String(contact.note || '')).slice(0, cap);
}

/**
 * 12-19 评论区里回他的发帖人（第 7 项）：认识他的（通讯录里的人、他加的网友）给全一点的档案（网友的档案里
 * "怎么认识的""她对他一见钟情"在后半段，原来 420 字切掉了）、她知道的手机上的事（跟他刚聊过的在里面）、
 * 这一帖是不是他叫她发的。
 * @param {string} contactName 她在通讯录里的名字（小号发的帖传本人的名字）
 */
function feedAuthorFor(chatId, platform, post, authorName, contactName = authorName) {
    // 加了好友的网友，原来那一帖还挂着网名：按网名也找一遍（12-20 代理 B：原来找不到，加了好友在她帖子下面还当他是陌生人）
    const c = findContactByName(contactName) || netFriendsOf(chatId).find(x => x.netData?.nick && x.netData.nick === authorName) || null;
    if (c && c.name !== contactName) contactName = c.name;
    // 没加好友的网友（贴吧、小红书上刷到的陌生人）：照帖子上的性别，怎么对他由 feed-reply.js 照 net-stance.js 交代
    if (!c) return { author: { name: authorName, isUser: false, profile: '', net: platform !== 'moments' && !post.selfPosted, gender: post.gender || '' }, commanded: '', memory: '' };
    const profile = c.net ? String(c.rawContent || '').replace(/\s+/g, ' ').trim() : feedProfile(c, 1100);
    return {
        author: { name: authorName, isUser: false, profile, known: true, net: !!c.net, gender: c.net ? (c.netData?.gender || post.gender || '') : '', stranger: !!c.netStranger },   // stranger（代理 C）：在评论区发过照片、还没加好友
        commanded: post.commandedByUser ? (post.commandInstruction || '（他叫她发的）') : '',
        // 12-20 这一帖自己的记录不放（评论区的话在 thread 里）；她当楼主的别的帖、加好友以前他在她帖下说的话都算她知道
        memory: Journal.recall(chatId, { mode: 'one', speakers: [JournalWho.speaker(chatId, contactName, c)], excludeVenues: [`post:${platform}:${post.id}`], budget: 1600 }),
    };
}

/** 他在帖子下面说了一句、得到的回话：记进索引。who：朋友圈是熟人都看得到；论坛、小红书是发帖的那个人（她认识他的话）。 */
function journalComment(chatId, platform, post, { authorName = '', contactName = '', isUser = false, text = '', replies = [] } = {}) {
    try {
        const u = getContext().name1 || '他';
        const pf = { moments: '朋友圈', forum: '贴吧', xhs: '小红书' }[platform] || platform;
        const where = isUser ? `自己的${pf}` : `${authorName} 的${pf}${post.title ? `《${Journal.clip(post.title, 24)}》` : ''}`;
        const back = (replies || []).slice(0, 3).map(r => `${r.author}：${Journal.clip(r.content, 50)}`).join('；');
        // 楼主是加了好友的网友时，帖子上挂的是网名：按网名找到她的名字（12-20）
        const opName = findContactByName(contactName || authorName) ? (contactName || authorName) : JournalWho.posterContactName(chatId, platform, post);
        const who = platform === 'moments' || isUser ? ['*'] : (opName ? [opName] : []);
        Journal.log(chatId, {
            kind: isUser ? 'reply' : 'comment', who, venue: `post:${platform}:${post.id}`,
            text: `${u} 在${where}下面${isUser ? '回了一句' : '评论'}：${Journal.clip(text, 80) || '〔贴了图〕'}${back ? `｜${back}` : ''}`,
        });
    } catch (e) { console.warn('[smart-phone] 评论没记进索引', e); }
}

/** 他自己发的帖记进索引（熟人都刷得到）。 */
function journalOwnPost(chatId, platform, post) {
    try {
        const u = getContext().name1 || '他';
        const pf = { moments: '朋友圈', forum: '贴吧', xhs: '小红书' }[platform] || platform;
        const n = (post.images || []).length;
        Journal.log(chatId, {
            kind: 'post', who: ['*'], venue: `post:${platform}:${post.id}`, ref: `post:${platform}:${post.id}`,
            text: `${u} 在${pf}发了${post.title ? `《${Journal.clip(post.title, 30)}》` : '一条'}：${Journal.clip(post.content || post.body || '', 90)}${n ? `（配了 ${n} 张图${post.photoNote ? `：${Journal.clip(post.photoNote, 60)}` : ''}）` : ''}`,
        });
    } catch (e) { console.warn('[smart-phone] 他发的帖没记进索引', e); }
}

// ─────────────────────────────────────────────────────────────────────────
// 论坛 (贴吧)
// ─────────────────────────────────────────────────────────────────────────

async function handleForumClear() {
    const ctx = getContext();
    State.clearForum(ctx.chatId || 'default');
    rerender();
    await handleForumRefresh();
}

async function handleForumRefresh() {
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    toastr.info('生成新帖子…');
    // v0.14.27 自动跟随当前激活世界书：filter stale + fallback 抽 lore
    const worldCtxEntries = await WB.getEffectiveWorldContextEntries(State.getWorldContext());
    let worldContextText = '';
    if (worldCtxEntries.length) worldContextText = await WB.fetchWorldContextText(worldCtxEntries, { maxCharsPerEntry: 800 });
    const posts = await generateFreshPosts(chatId, ctx, worldContextText);
    if (Regulars.notePostedAll(State.getChatState(chatId), posts, 'forum')) State.save();   // 关注的人发了新帖（v27-F）
    if (posts.length) { toastr.success(`新增 ${posts.length} 条帖子`); rerender(); }
    else toastr.warning('生成失败（检查手机 API 配置）');
    // 四回里有一回，刷到卡里某个女人自己用小号发的私房照（window.__smartPhone_selfPostChance 测试时用来调概率）
    const chance = typeof window.__smartPhone_selfPostChance === 'number' ? window.__smartPhone_selfPostChance : 0.25;
    const women = darkForumWomen();
    if (posts.length && women.length && Math.random() < chance) {
        try {
            const woman = women[Math.floor(Math.random() * women.length)];
            const self = await Social.generateWomanSelfPost({ woman, userName: ctx?.name1 || '他', world: worldContextText });
            if (self) { State.appendForum(chatId, [self]); rerender(); }
        } catch (e) { console.warn('[smart-phone] 她自己发的那一帖没生成出来', e); }
    }
}

async function handleForumSubmit({ title, content, board, images = [] }) {
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    if (!images.length && composeImages.forum.length) images = composeImages.forum.slice(0, 9);
    composeImages.forum = [];
    const userName = ctx?.name1 || '我';
    const time = Protocol.nowHHMM();
    const now = new Date();
    const dateStr = `${now.getMonth() + 1}-${now.getDate()}`;
    const post = {
        id: `tb_user_${Date.now()}`,
        from: 'user',
        board,
        author: userName,
        title,
        content,
        pic: null,
        images: images.length ? [...images] : undefined,
        photoNote: imageNote(chatId, images),
        likes: 0,
        replies: [],
        time,
        date: dateStr,
    };
    State.appendForum(chatId, [post]);
    journalOwnPost(chatId, 'forum', post);
    forumSetView('detail', post.id);
    rerender();
    toastr.info('正在生成网友回复…');
    setTimeout(async () => {
        const ok = await generatePostReplies(chatId, post.id, post, ctx);
        if (ok) { toastr.success('回复已更新'); rerender(); }
        else toastr.warning('未生成回复（检查手机 API 配置）');
    }, 500);
}

async function handleForumReply(postId, text) {
    const cmtImages = commentImages.forum.slice(0, 3);
    if (!postId || (!text && !cmtImages.length)) return;
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const userName = ctx?.name1 || '我';
    const time = Protocol.nowHHMM();
    const post0 = State.findForumPost(chatId, postId);
    if (!post0) return;
    const thread = (post0.replies || []).map(r => ({ name: r.author, content: r.content }));
    State.appendForumReplies(chatId, postId, [{ from: 'user', author: userName, content: text, time, ...(cmtImages.length ? { images: cmtImages } : {}) }]);
    commentImages.forum = [];
    setFeedWaiting('forum', postId, true);
    rerender();
    // 0.15.0: 楼主和网友接着用户这句话回（原来不管帖子是谁发的都当成用户发的，也看不到用户回了什么）
    const isUser = post0.from === 'user';
    const authorName = isUser ? userName : (post0.author || post0.from || '楼主');
    try {
        // 0.25 他叫楼主（随机网友）发照片：先有这个人、有形象，照片备好（lib/comment-photo.js；不是的返回 null）
        const op = isUser ? null : await CommentPhoto.prepare({ platform: 'forum', post: post0, text, chatId, userName, deps: commentPhotoDeps() });
        // 楼主认识他的（通讯录里的人、他加的网友、卡里的人用小号发的帖）：带上她知道的事、这一帖是不是他叫她发的
        const fa = isUser ? { author: { name: authorName, isUser, profile: '' } }
            : feedAuthorFor(chatId, 'forum', post0, authorName, post0.selfPosted && post0.woman ? post0.woman : authorName);
        // 她自己用小号发的帖：楼主就是她，照她的档案回；他是用真名回的帖，她认得出来
        if (!isUser && post0.selfPosted && post0.woman) {
            fa.author.profile = `「${authorName}」是 ${post0.woman} 的小号，这一帖是她自己发的。${userName} 是用真名回的帖，她一眼认出是他：慌、嘴硬还是装不认识，照她的性格来。${feedProfile(findContactByName(post0.woman))}`;
            fa.author.known = false;      // 认不认他由上面这句定
        }
        const replies = await generateFeedReplies({
            platform: 'forum', userName, userComment: text, thread, imageNote: imageNote(chatId, cmtImages),
            post: { title: post0.title || '', content: post0.content || '', photoNote: post0.photoNote || '' },
            ...fa, opPhoto: op?.note || '',
        });
        journalComment(chatId, 'forum', post0, { authorName, contactName: post0.selfPosted && post0.woman ? post0.woman : authorName, isUser, text, replies });
        if (replies.length) {
            State.appendForumReplies(chatId, postId, replies.map((r, i) => ({
                from: r.author === authorName ? 'op' : 'stranger_' + i, author: r.author, content: r.content, replyTo: r.replyTo, isOp: r.author === authorName, time: r.time,
            })));
        } else {
            toastr.warning('这回没等到回复（看看手机 API 设置）');
        }
        if (op) CommentPhoto.finish({ op, chatId, post: State.findForumPost(chatId, postId), userName, text });
    } finally {
        setFeedWaiting('forum', postId, false);
        rerender();
    }
}

// ─────────────────────────────────────────────────────────────────
// 匿名论坛（卡里叫"后山论坛""暗格"的那个板块，0.15.0 加的）
// 刷到别人发她们的帖、自己发帖、回帖；内容只在插件界面里，不进聊天页面。
// ─────────────────────────────────────────────────────────────────
let darkForumInfo = null;   // { name, rules }：卡里这个论坛的条目，按聊天记一份
let darkForumInfoFor = '';

async function darkForumEntry() {
    const chatId = getContext().chatId || 'default';
    if (!darkForumInfo || darkForumInfoFor !== chatId) {
        darkForumInfo = await findForumEntry();
        darkForumInfoFor = chatId;
        setDarkMeta({ name: darkForumInfo.name });
    }
    return darkForumInfo;
}

/** 论坛上刷得到的人：当前世界书里导入成联系人的。 */
function darkForumWomen() {
    return getActiveBookContactsForFeed().map(c => ({ name: c.name, profile: String(contactText(c) || c.note || '').replace(/\s+/g, ' ').slice(0, 700) }));
}

function darkPosts(chatId) {
    const cs = State.getChatState(chatId);
    if (!Array.isArray(cs.darkForum)) cs.darkForum = [];
    return cs.darkForum;
}

function darkNick(chatId) {
    const cs = State.getChatState(chatId);
    if (!cs.darkNick) {
        const pool = ['夜里睡不着', '路过的看客', '老实人一个', '今晚不关灯', '匿名用户7731', 'lurker_k', '潜水十年'];
        cs.darkNick = pool[Math.floor(Math.random() * pool.length)];
        State.save();
    }
    return cs.darkNick;
}

/** 这个聊天里网上认识的女人（发炫耀贴、相册里都用得到）。 */
function darkFriends(chatId) {
    return netFriendsOf(chatId).filter(c => c.netData?.gender !== '男')
        .map(c => ({ name: c.name, nick: c.netData?.nick || '', profile: String(contactText(c) || '').replace(/\s+/g, ' ').slice(0, 700) }));
}
function darkWomanInfo(chatId, name) {
    if (!name) return null;
    // 不在这张卡世界书里的联系人（别的卡导进来、拉进了同一个群）：照她联系人上的档案，不给空的（空的话写帖子的模型会借前几帖的行当，Q1）
    const c = State.findContact(name);
    return darkForumWomen().find(x => x.name === name) || darkFriends(chatId).find(x => x.name === name) || { name, profile: c ? String(contactText(c) || c.note || '').replace(/\s+/g, ' ').slice(0, 700) : '' };
}

/**
 * 刷帖（v27-B）：一次选几个人出几帖（lib/dark-batch.js 同时最多写 3 帖），帖子写好就排队画图（lib/dark-draw.js）。
 * @param {string|string[]} want 名字的数组（'' 是"随便来一帖"）；老的调法传一个名字（'' = 随便刷）也照旧
 */
function handleDarkRefresh(want = '') {
    const chatId = getContext().chatId || 'default';
    if (!darkForumWomen().length) { toastr.warning('这张卡的世界书里没认出人物，论坛上刷不到她们'); return; }
    const names = (Array.isArray(want) ? want : [want]).map(x => String(x || ''));
    DarkBatch.start(chatId, names.map(n => ({ want: n })));
}

/** 写一帖（DarkBatch 调；同时最多 3 个）。每个人出的是她那条连载的下一回，规矩照 lib/dark-series.js。 */
async function darkWriteOne(chatId, job) {
    const ctx = getContext();
    let women = darkForumWomen();
    if (!women.length) throw new Error('这张卡的世界书里没认出人物');
    const forum = await darkForumEntry();
    const posts = darkPosts(chatId);
    const cs = State.getChatState(chatId);
    const recent = posts.filter(p => p.kind === 'npc').slice(-4).reverse();
    // "随便来一帖"：避开这一批里点了名、正在写的那几个人（不然两帖写的是同一个人的同一回）
    if (!job.want) {
        const busy = new Set(DarkBatch.busyNames(chatId));
        const rest = women.filter(w => !busy.has(w.name));
        if (rest.length) women = rest;
    }
    // 这回刷谁：点名的就是她；没点名的，一半的时候刷到某个楼主跟她的下一回
    const target = DarkSeries.pickDarkTarget({ women, cs, wantWoman: job.want, lastWoman: recent[0]?.woman || '' });
    // 同一批同时写的几帖互相看不到：构图、由头在 generateDarkPost 里避开同批抽走的；网名交给后开工的避开，写好以后还撞就换一个
    if (!darkBatchMemo.has(chatId)) darkBatchMemo.set(chatId, { shots: [], hooks: [], names: [] });
    const batch = darkBatchMemo.get(chatId);
    try {
        const post = await generateDarkPost({
            women, userName: ctx?.name1 || '他', forum, wantWoman: target.name, earlier: target.earlier, line: target.line, recent, batch,
        });
        if (post) {
            const taken = new Set([...batch.names, ...recent.map(p => p.author)]);
            if (!target.line && (post.series?.n || 1) === 1 && taken.has(post.author)) {
                // 备用网名按这一帖楼主的族裔那一边挑（欧美楼主不拿中国人的网名；代号 X，lib/net-race.js 的 spareNick）
                for (const p of darkPosts(chatId)) if (p?.author) taken.add(p.author);
                const spare = NetRace.spareNick(post.opRace || '', taken);
                if (spare) post.author = spare;
            }
            batch.names.push(post.author);
        }
        return post;
    } finally {
        // 这一批都写完了（没有排着、正在写的）：下一批重新记
        setTimeout(() => { if (!DarkBatch.jobsOf(chatId).some(j => j.status !== 'failed')) darkBatchMemo.delete(chatId); }, 0);
    }
}
const darkBatchMemo = new Map();   // chatId → 这一批同时写的几帖已经用掉的 { shots, hooks, names }
// 同批两帖楼主撞了网名时的备用网名：挪到 lib/net-race.js 的 SPARE_NICKS（按族裔分组，代号 X）

DarkBatch.setup({
    getCs: (chatId) => State.getChatState(chatId),
    write: darkWriteOne,
    onPost: (chatId, post, job) => {
        const cs = State.getChatState(chatId);
        darkPosts(chatId).push(post);
        DarkSeries.recordDarkRound(cs, post);
        Regulars.notePosted(cs, post, 'dark');   // notePosted：关注的楼主出了下一回进通知（v27-F）
        State.save();
        // 写好就排上；一次刷了几帖的，这一帖马上编码，等这一批都写好、都编完再画（lib/dark-draw.js 开头）
        DarkDraw.enqueuePost(chatId, post.id, job?.batch ? { batch: job.batch } : {});
    },
    onBatchClose: (chatId, batch) => DarkDraw.closeBatch(chatId, batch),
    // 正在写、写好、写失败：只在他看着暗格列表时重画（看帖子、打字的时候不打断他）
    onChange: (chatId) => {
        if (currentApp === 'darkforum' && getDarkView() === 'feed' && (getContext().chatId || 'default') === chatId) rerender();
    },
});

/**
 * 后台画一张暗格帖子的图（DarkDraw 调）。跟 triggerPicSlots 走同一条路：同一个 hint、同一个 picUrlCache、
 * 画好写进 cs.picUrls（详情页的格子、相册、转发都认这个）。这张已经在画（详情页的格子、重画按钮先交的）就等那一个，不另交。
 */
/**
 * 画暗格帖子一张图交给画图插件的参数。先编提示词（darkWarmPost）和真画（darkDrawOne）用的是这同一份，
 * 两次拼出来的提示词才一模一样、编好的才取得到（"第几回的表情""露不露脸"都写在 pic 标签里，标签也是同一个）。
 */
function darkPicOpt(post, picTag) {
    const context = darkPicContext(post);
    // 两人帖（代理 A）：每张图照它标签里的 SUBJECT 画
    const who = Social.picAttr(picTag, 'SUBJECT') || post.woman;
    const hint = who ? { from: who, context, source: 'darkforum', reroll: false } : { context, source: 'darkforum', reroll: false };
    // 两人同框的（pic 标签上带 SUBJECTS="甲,乙"）走合影那一路
    const subjects = String(Social.picAttr(picTag, 'SUBJECTS') || '').split(/[,，、]/).map(s => s.trim()).filter(Boolean);
    return { hint, subjects, contacts: State.load().contacts };
}

/**
 * 这几帖还没画的图一次编完提示词（画图插件 warmPicTags，一次调用 = 文字编码器进出一次；合影那一路不走先编）。
 * groups = [{ post, items: [{ idx, tag }] }]。老版本画图插件没有这个入口就不编。
 */
function darkWarmPost(chatId, groups) {
    const sig = window.smartImageGen;
    if (typeof sig?.warmPicTags !== 'function') return null;
    const list = [];
    for (const { post, items } of groups || []) {
        for (const { tag } of items) {
            const { hint, subjects, contacts } = darkPicOpt(post, tag);
            if (subjects.length > 1) continue;
            list.push({ tag, opt: { contacts, hint } });
        }
    }
    return list.length >= 2 ? sig.warmPicTags(list) : null;
}

/** 这一帖的图值不值得先编（等一批）：画它的模型要是文字编码器单独一个文件、电脑上装了节点。问不了就当值得（多等一会儿，不会画错）。 */
async function darkCanWarm(chatId, post) {
    const sig = window.smartImageGen;
    if (typeof sig?.warmPicTags !== 'function') return false;
    if (typeof sig.canWarmFor !== 'function') return true;
    const names = [...new Set(readPostImages(post).map(t => Social.picAttr(t, 'SUBJECT')).filter(Boolean).concat(post.woman ? [post.woman] : []))];
    try { return !!(await sig.canWarmFor(names)); } catch { return true; }
}

/**
 * 这一帖每张图（按第几张）用哪个画图模型：问画图插件（modelsForContacts，照手机里现在选的模型、按族裔分），不自己猜。
 * 两人帖每张照它标签里的 SUBJECT；同框的（SUBJECTS）跟着头一个女人（画图插件合影那一路就是按她定模型）。问不了返回 []。
 */
async function darkModelsOf(chatId, post) {
    const sig = window.smartImageGen;
    if (typeof sig?.modelsForContacts !== 'function') return [];
    const tags = readPostImages(post).slice(0, 12);
    const whoOf = (t) => {
        const subs = String(Social.picAttr(t, 'SUBJECTS') || '').split(/[,，、]/).map(s => s.trim()).filter(Boolean);
        return subs[0] || Social.picAttr(t, 'SUBJECT') || post.woman || '';
    };
    const who = tags.map(whoOf);
    const names = [...new Set(who.filter(Boolean))];
    if (!names.length) return [];
    const map = await sig.modelsForContacts(names);
    return who.map(n => (n && map?.[n]) || '');
}

function darkDrawOne(chatId, post, idx, picTag) {
    const cached = picUrlCache.get(picTag);
    if (typeof cached === 'string' && cached) return Promise.resolve(cached);
    if (cached instanceof Promise) return cached;
    const persisted = State.getPicUrl(chatId, picTag);
    if (persisted) return Promise.resolve(persisted);
    const sig = window.smartImageGen;
    const { hint, subjects, contacts } = darkPicOpt(post, picTag);
    const run = subjects.length > 1 && sig?.generateGroupPicTag
        ? sig.generateGroupPicTag(picTag, { contacts, subjects, hint })
        : sig.generateFromPicTag(picTag, { contacts, hint });
    const promise = Promise.resolve(run)
        .then((url) => {
            picUrlCache.set(picTag, url);
            if (url) {
                imgProbe.delete(url);
                State.setPicUrl(chatId, picTag, url);
                State.attachFeedPostImage(chatId, 'dark', post.id, idx, url);
            }
            return url;
        })
        .catch((err) => { picUrlCache.delete(picTag); throw err; });
    picUrlCache.set(picTag, promise);
    return promise;
}

DarkDraw.setup({
    currentChatId: () => getContext()?.chatId || '',
    getCs: (chatId) => State.getChatState(chatId),
    save: () => State.save(),
    ready: () => typeof window.smartImageGen?.generateFromPicTag === 'function',
    draw: darkDrawOne,
    warm: darkWarmPost,
    canWarm: darkCanWarm,
    models: darkModelsOf,
    // 点了停：马上存（不等 debounce；12-20 手机上停掉的那一批重开以后又自己画了）
    flush: () => { try { saveSettings(); } catch { State.save(); } },
});
// 画好一张、停了：列表上只改这一帖的"图 N/12"和小图
DarkDraw.onProgress((chatId, postId) => {
    if (currentApp !== 'darkforum' || !phoneRoot) return;
    if ((getContext().chatId || 'default') !== chatId) return;
    const screen = phoneRoot.querySelector('#smart-phone-screen');
    if (getDarkView() === 'feed') { paintDarkDraw(screen, chatId, postId); return; }
    // 帖子详情页：还没轮到的格子跟着改那一句（正在准备画图 → 排着队）
    if (getDarkDetailId() !== postId) return;
    const text = darkQueuedText(DarkDraw.status(chatId, postId));
    screen?.querySelectorAll('.phone-image-slot.phone-pic-queued[data-feed-platform="dark"]').forEach((s) => { if (s.dataset.feedPostId === postId) s.textContent = text; });
});
/** 暗格帖子里还没轮到的那张图上写的一句。 */
function darkQueuedText(st) {
    // 窄屏三列格子：样式里只在标点处折行（style.css 的 .phone-pic-queued），所以每句在中间留一个逗号（Q1）
    // 一批里写好的帖：别的帖还在写时已经在编码了，写成"正在准备画图"；全部写完、编完才"排着队"（12-20 晚）
    if (st === 'held' || st === 'warming') return '正在准备画图…';
    return '排着队，轮到就画';
}
// 点了"停止画图"（停止按钮、画图插件设置里的都算）：暗格排着的全停
window.addEventListener('smartImageGen:stopped', () => { DarkDraw.stopAll(getContext()?.chatId || ''); });
// 页面刚打开、换了聊天：接着画这个聊天排着的（画好的按 cs.picUrls 认，不重画）
eventSource.on(event_types.CHAT_CHANGED, () => { DarkDraw.resume(getContext()?.chatId || ''); });
if (event_types.APP_READY) eventSource.on(event_types.APP_READY, () => { DarkDraw.resume(getContext()?.chatId || ''); });

/**
 * 暗格帖子详情页的格子（triggerPicSlots 调）：这帖的 12 张归 DarkDraw 排队画，格子只等结果。
 * 排着队的写"排着队"，轮到了"正在画… N 秒"；停了的是"还没画，点一下画"，点了这一帖接着画。
 * @returns {boolean} 归它管（true 时 triggerPicSlots 不再自己画）
 */
function darkSlot(slot, picTag, screen) {
    const chatId = getContext().chatId || 'default';
    const postId = slot.dataset.feedPostId;
    const w = DarkDraw.watch(chatId, postId, picTag);
    if (!w) return false;
    const scr = () => slot.closest('#smart-phone-screen') || screen;
    const again = () => {
        DarkDraw.bump(chatId, postId);
        // 这一帖别的格子也是"还没画"：一起放开
        scr().querySelectorAll('.phone-image-slot.phone-pic-stopped[data-feed-platform="dark"]').forEach((s) => {
            if (s.dataset.feedPostId !== postId) return;
            s.classList.remove('phone-pic-stopped');
            s.removeAttribute('data-loaded');
        });
        triggerPicSlots(scr());
    };
    if (w.stopped) { picStartedAt.delete(picTag); showPicStopped(slot, again); return true; }
    let stop = null;
    if (!w.running) { slot.classList.add('phone-pic-queued'); slot.textContent = darkQueuedText(DarkDraw.status(chatId, postId)); }
    w.started.then(() => {
        if (!slot.isConnected || slot.querySelector('img')) return;
        slot.classList.remove('phone-pic-queued');
        stop = showPicWorking(slot, picTag);
    });
    w.done.then((url) => {
        stop?.();
        picStartedAt.delete(picTag);
        if (!slot.isConnected) return;
        slot.classList.remove('phone-pic-queued');
        if (url) { slot.innerHTML = `<img src="${escapeHtml(url)}" class="phone-pic">`; applySelectionToResolvedCell(slot.closest('.phone-img-cell'), url); }
        else showPicFailed(slot, picTag, screen, '没有拿到图');
    }, (err) => {
        stop?.();
        if (!slot.isConnected) return;
        slot.classList.remove('phone-pic-queued');
        if (err?.stopped) { picStartedAt.delete(picTag); showPicStopped(slot, again); }
        else showPicFailed(slot, picTag, screen, err?.message || err);
    });
    return true;
}

async function handleDarkSubmit({ nick, title, body, woman, mode, shot, showFace }) {
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const cs = State.getChatState(chatId);
    if (nick) cs.darkNick = nick.slice(0, 16);
    const myNick = darkNick(chatId);
    const id = `dark_user_${Date.now()}`;
    const now = new Date();
    const s = USER_SHOTS.find(x => x.id === shot) || USER_SHOTS[0];
    const picked = composeImages.dark.slice(0, 12);
    const post = {
        id, kind: 'user', from: 'user', author: myNick,
        title: title || body.slice(0, 20), content: body,
        woman: woman || '', mode: woman ? (mode || 'cuck') : '', showFace: !!showFace, shot: woman ? s.id : '',
        photoNote: '', pic: null,
        replies: [], time: Protocol.nowHHMM(), date: `${now.getMonth() + 1}-${now.getDate()}`, stamp: ClockHook.stampNow(chatId), likes: 0,
    };
    const face = showFace ? '露着脸' : '眼睛打着黑条';
    if (picked.length) {
        // 自己在"配图"里选的图（聊天里的、相册里的）：选了就用选的，不另拍。
        // 原来"什么照片"那一栏停在"一套 4 张"上时，选的图会被丢掉、另画一套新的（12-18 改）。
        post.shot = '';
        post.images = picked;
        post.photoNote = imageNote(chatId, picked, DARK_SET_SIZE);
        if (!post.woman) post.woman = Social.picAttr(picked.find(x => /^<pic/i.test(x)) || picTagOfUrl(chatId, picked[0]) || '', 'SUBJECT');
        // 从聊天里勾图发过来的：没在"发谁"那一栏选人，照片里是谁是从图上认的。帖子是哪一种也跟着定下来
        // （原来这种帖 mode 是空的，回帖的人被告知"一个男人发帖问大家话"，对着照片说不到点上）
        if (post.woman && !post.mode) post.mode = State.findContact(post.woman)?.net ? 'brag' : 'cuck';
    } else if (woman && s.set) {
        // 一套：头一张是没发觉时拍的，中间是过程中的，最后是事后的
        const set = pickShotSet(s.set, darkPosts(chatId).slice(-2).flatMap(p => p.shots || []), { showFace });
        const outfit = ['平时', '场合'][Math.floor(Math.random() * 2)];
        post.shots = set.map(x => x.id);
        post.outfit = outfit;
        post.images = set.map((x, i) => buildDarkPicTag(woman, x, `${id}_${i + 1}`, { outfit, showFace }));
        post.photoNote = `一套 ${set.length} 张，${showFace ? '露着脸' : '眼睛打着黑条或者被手挡着'}。${set.map((x, i) => `第 ${i + 1} 张：${x.zhFull || x.zh}`).join('')}`;
    } else if (woman && !s.picked) {
        post.pic = buildDarkPicTag(woman, s, id, { outfit: s.outfit || '平时', showFace });
        post.photoNote = `${s.zh || s.label}，${face}`;
    }
    composeImages.dark = [];
    darkPosts(chatId).push(post);
    State.save();
    // 匿名论坛上的事照片里的女人不知道（他转给她看了才知道，那时另记一条）
    Journal.log(chatId, {
        kind: 'dark', who: [], venue: `post:dark:${id}`, ref: `post:dark:${id}`,
        text: `${ctx?.name1 || '他'} 用网名「${myNick}」在匿名论坛发帖《${Journal.clip(post.title, 30)}》${post.woman ? `，照片里是 ${post.woman}（${post.showFace ? '露着脸' : '没露脸'}）` : ''}：${Journal.clip(body, 60)}`,
    });
    setDarkView('detail', id);
    await darkMoreReplies(id);
}

/**
 * 点"刷新回复"。
 * 用户自己的帖：来几条新回复。别人的帖：头一回刷，楼主回来更新（带一两张事后的照片）；之后再刷只有文字回复。
 */
// want（v27-E）：帖子攒着几条新回复，点开时只要这几条，多写的去掉；返回这回加了几条
async function darkMoreReplies(postId, { want = 0 } = {}) {
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const post = darkPosts(chatId).find(p => p.id === postId);
    if (!post || getDarkMeta().busy) return 0;
    if (!Array.isArray(post.replies)) post.replies = [];
    const before = post.replies.length;
    setDarkMeta({ busy: 'replies' });
    rerender();
    try {
        const forum = await darkForumEntry();
        const w = darkWomanInfo(chatId, post.woman);
        if (post.kind === 'her') {
            // 他叫她用小号发的那一帖：再来几条陌生网友的回复
            const replies = await Social.generateCommandedDarkReplies({ post, forum, heat: post.heat || 'spicy' });
            if (replies.length) { post.replies.push(...replies); post.likes = (post.likes || 0) + replies.length * (5 + Math.floor(Math.random() * 15)); State.save(); }
            else toastr.warning('这回没等到回复（看看手机 API 设置）');
        } else if (post.kind === 'user' || post.kind === 'net') {   // net：网友替他发的那一帖（v28-U2，mode share）
            const replies = await generateDarkUserReplies({ post, nick: post.author, userName: ctx?.name1 || '他', forum, woman: w });
            if (replies.length) { post.replies.push(...replies); post.likes = (post.likes || 0) + replies.length * (3 + Math.floor(Math.random() * 9)); State.save(); }
            else toastr.warning('这回没等到回复（看看手机 API 设置）');
        } else {
            const { update, replies } = await generateDarkFollowup({ post, userName: ctx?.name1 || '他', forum, woman: w });
            if (update) { post.replies.push(update); post.updated = true; post.shots = [...(post.shots || []), ...(update.shots || [])]; }
            if (replies.length) post.replies.push(...replies);
            if (update || replies.length) { post.likes = (post.likes || 0) + (replies.length + 2) * (5 + Math.floor(Math.random() * 20)); State.save(); }
            else toastr.warning('这回没等到回复（看看手机 API 设置）');
        }
        if (want > 0 && post.replies.length > before + want) { post.replies.splice(before + want); State.save(); }   // v27-E
    } catch (e) {
        console.error('[smart-phone 匿名论坛]', e);
    } finally {
        setDarkMeta({ busy: '' });
        rerender();
    }
    return Math.max(0, post.replies.length - before);
}

async function handleDarkReply(postId, text) {
    const images = commentImages.dark.slice(0, 3);
    if (!postId || (!text && !images.length)) return;
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const post = darkPosts(chatId).find(p => p.id === postId);
    if (!post || getDarkMeta().busy) return;
    const nick = darkNick(chatId);
    post.replies.push({ from: 'user', author: nick, content: text, time: Protocol.nowHHMM(), ...(images.length ? { images } : {}) });
    commentImages.dark = [];
    State.save();
    setDarkMeta({ busy: 'replies' });
    rerender();
    try {
        const forum = await darkForumEntry();
        const before = { ...post, replies: post.replies.slice(0, -1) };
        // 0.25 他叫楼主再发照片：楼主在评论区发帖里那个女人的（lib/comment-photo.js；不是的返回 null）
        const op = await CommentPhoto.prepare({ platform: 'dark', post, text, chatId, userName: ctx?.name1 || '他', deps: commentPhotoDeps() });
        // 12-20 楼主是他加了好友的暗格楼主（或者他叫她用小号发帖的她）：楼主知道这件事，也记得跟他私聊过的（代理 A）
        const darkOpName = JournalWho.posterContactName(chatId, 'dark', post);
        const darkMemory = darkOpName ? Journal.recall(chatId, { mode: 'one', speakers: [JournalWho.speaker(chatId, darkOpName)], excludeVenues: [`post:dark:${postId}`], budget: 1600 }) : '';
        const replies = await generateDarkCommentReplies({ post: before, userComment: text, nick, userName: ctx?.name1 || '他', forum, imageNote: imageNote(chatId, images), opNote: op?.darkNote || '', memory: darkMemory, opName: darkOpName });
        Journal.log(chatId, {
            kind: 'dark', who: darkOpName ? [darkOpName] : [], venue: `post:dark:${postId}`,
            text: `${ctx?.name1 || '他'} 在匿名论坛${post.from === 'user' ? '自己的帖' : `「${Journal.clip(post.author, 16)}」的帖`}《${Journal.clip(post.title, 24)}》下面回帖：${Journal.clip(text, 60) || '〔贴了图〕'}${replies.length ? `｜${replies.slice(0, 2).map(r => `${r.author}：${Journal.clip(r.content, 40)}`).join('；')}` : ''}`,
        });
        if (replies.length) { post.replies.push(...replies); State.save(); }
        else toastr.warning('这回没等到回复（看看手机 API 设置）');
        if (op) CommentPhoto.finish({ op, chatId, post, userName: ctx?.name1 || '他', text, replyTo: nick });
    } catch (e) {
        console.error('[smart-phone 匿名论坛]', e);
    } finally {
        setDarkMeta({ busy: '' });
        rerender();
    }
}

function handleDarkClear() {
    const chatId = getContext().chatId || 'default';
    const n = darkPosts(chatId).length;
    if (!n) return;
    if (!window.confirm(`清空这个论坛里的 ${n} 帖？（图片文件用"一键清图"删）`)) return;
    // 回数不清：每条线把前几回写成摘要留着，下一帖接着往下走
    DarkSeries.keepRecaps(State.getChatState(chatId));
    State.getChatState(chatId).darkForum = [];
    State.save();
    rerender();
}

// ─────────────────────────────────────────────────────────────────
// 0.22.0：发帖配图（聊天里的图、相册）、评论带图、把帖子转到别的平台、转给她看、私信发帖的人
// ─────────────────────────────────────────────────────────────────
const composeImages = { moments: [], forum: [], xhs: [], dark: [] };   // 发帖页上选好的图（图片地址或 pic 标签）
const commentImages = { moments: [], forum: [], xhs: [], dark: [] };   // 评论框旁边选好、还没发出去的图
let pendingTurnNote = null;   // { target, text }：单给这一回合的交代（把帖子转给她看的那一回）
const PLATFORM_NAME = { moments: '朋友圈', forum: '贴吧', xhs: '小红书', dark: '匿名论坛' };

/** 图片地址 → 当初画它的 pic 标签（这个聊天里记着的）；是谁发的图也补进标签里。 */
function picTagOfUrl(chatId, url) {
    if (!url) return null;
    const cs = State.getChatState(chatId);
    { const shotTag = ChatShot.tagForUrl(cs, url); if (shotTag) return shotTag; }   // 聊天截图：说清是谁跟谁的聊天（v27-P）
    const abs = (u) => { try { return new URL(u, location.href).href; } catch { return String(u || ''); } };
    const want = abs(url);
    let tag = null;
    for (const [t, u] of Object.entries(cs.picUrls || {})) if (u === url || abs(u) === want) { tag = t; break; }
    if (!tag) for (const [t, u] of picUrlCache.entries()) if (typeof u === 'string' && (u === url || abs(u) === want)) { tag = t; break; }
    if (!tag) return null;
    if (!/\sSUBJECTS?\s*=/i.test(tag)) {
        for (const [name, msgs] of Object.entries(cs.threads || {})) {
            if ((msgs || []).some(m => m.pic === tag)) return tag.replace(/^<pic/i, `<pic SUBJECT="${String(name).replace(/["<>]/g, '')}"`);
        }
    }
    return tag;
}
/**
 * 一组图里是什么，写成一句话给回帖的模型看。
 * o.prov：每张后面再带上它的来历（"这是她昨天在私聊里发给他的自拍"）——只给转给她看、转发聊天记录这种
 * 收到的人认得出这张图的地方用；帖子下面回帖的网友不该知道，不带（lib/photo-prov.js，v27-G）。
 */
function imageNote(chatId, images, max, o = {}) {
    const note = Social.describeImages(images, (u) => picTagOfUrl(chatId, u), max);
    if (!o.prov || !note) return note;
    const prov = PhotoProv.provLines(State.getChatState(chatId), images, { userName: getContext().name1 || '他' });
    if (!prov) return note;
    // 来历放在前面：后面画面里的词长，转发聊天记录那一条整句会被截短
    return images.length === 1 ? note.replace(/^(图\d+：)?/, (m) => `${m}来历：${prov}。画面：`) : `来历：${prov}。${note}`;
}
/**
 * 这个聊天里画出来的图：[{url, from, bucket, prov}]，眼前这个对话里的在前，其余新的在前。
 * bucket 是相册里按来源分的那一层（PhotoProv.BUCKETS：她们自拍的 / 帖子里的 / 别人拍的 / 聊天截图 / 你的）。
 */
function allChatImages(chatId) {
    const cs = State.getChatState(chatId);
    const userName = getContext().name1 || '他';
    const here = currentThread ? (isGroupThread(currentThread) ? `group:${currentThread}` : `sms:${currentThread}`) : '';
    const recs = PhotoProv.list(cs).filter(r => r.url);
    const ordered = [...recs.filter(r => here && r.where.includes(here)), ...recs.filter(r => !(here && r.where.includes(here)))];
    return ordered.slice(0, 120).map(r => ({
        url: r.url,
        from: r.byName || r.src?.author || (r.who || [])[0] || '',
        who: r.who || [],
        bucket: PhotoProv.bucketOf(r),
        prov: PhotoProv.sentence(cs, r, { userName }),
    }));
}
/**
 * 发出去之前：他这句是不是在要一张已经有的图（"上次那张""酒店那张"），是的话定好发哪张（lib/photo-prov.js）。
 * 暗格楼主的私聊照 lib/dark-op.js 的办法走；转帖、叫她发帖、群聊生图的回合不算。
 * @returns {boolean} true = 这一回合发原图、不画新的
 */
function photoResendPlan(chatId, said, { forward = false, darkPhoto = null, lastUserTxt = '' } = {}) {
    const cs = State.getChatState(chatId);
    const userName = getContext().name1 || '他';
    const own = String(said || '').split('〔转发聊天记录〕')[0].trim();
    const skip = () => { PhotoProv.planResend(chatId, cs, { said: '' }); return false; };
    try {
        if (!own || forward || darkPhoto !== null || !currentThread || /命令角色发帖|实时群聊生图指令/.test(lastUserTxt)) return skip();
        if (isGroupThread(currentThread)) {
            const g = State.findGroup(currentThread);
            if (!g) return skip();
            const members = groupMembersHere(g, chatId).map(m => m.nameSnapshot);
            return PhotoProv.planResend(chatId, cs, { said: own, groupId: g.id, groupName: g.name, members, names: members, userName });
        }
        if (DarkOp.isDarkOp(State.findContact(currentThread))) return skip();
        const names = (State.load().contacts || []).map(c => c.name).filter(Boolean);
        return PhotoProv.planResend(chatId, cs, { said: own, thread: currentThread, names, userName });
    } catch (e) {
        console.warn('[smart-phone] 找旧照片没成', e);
        return skip();
    }
}

function netFriendsOf(chatId) {
    return (State.load().contacts || []).filter(c => c.net && c.netChat === chatId);
}
/** 相册里能拍的人：卡里的固定角色 + 这个聊天里网上认识的女人。 */
function albumPeople(chatId) {
    return [...getActiveBookContactsForFeed().map(c => c.name), ...netFriendsOf(chatId).filter(c => c.netData?.gender !== '男').map(c => c.name)];
}
/** 选图面板上"已经有的图"那一层：按来源分（她们自拍的 / 帖子里的 / 别人拍的 / 聊天截图 / 你的），再按照片里是谁筛（v27-G）。 */
function pickerSourceBar(imgs, people) {
    const count = (b) => imgs.filter(x => x.bucket === b).length;
    const tabs = [['all', `全部 ${imgs.length}`], ...PhotoProv.BUCKETS.filter(([b]) => count(b) > 0).map(([b, l]) => [b, `${l} ${count(b)}`])];
    const inPics = people.filter(n => imgs.some(x => (x.who || []).includes(n)));
    return `<div class="sp-pk-src-bar">${tabs.map(([b, l], i) => `<button type="button" class="phone-btn sp-pk-src${i === 0 ? ' active' : ''}" data-b="${b}">${escapeHtml(l)}</button>`).join('')}
        ${inPics.length ? `<select class="phone-select sp-pk-src-who"><option value="">谁都行</option>${inPics.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('')}</select>` : ''}</div>`;
}
function bindPickerSourceBar(modal) {
    let b = 'all', who = '';
    const apply = () => modal.querySelectorAll('.sp-pk-chat').forEach(c => {
        const okB = b === 'all' || c.dataset.b === b;
        const okW = !who || (c.dataset.who || '').split('|').includes(who);
        c.style.display = okB && okW ? '' : 'none';
    });
    modal.querySelectorAll('.sp-pk-src').forEach(btn => btn.addEventListener('click', () => {
        b = btn.dataset.b;
        modal.querySelectorAll('.sp-pk-src').forEach(x => x.classList.toggle('active', x === btn));
        apply();
    }));
    modal.querySelector('.sp-pk-src-who')?.addEventListener('change', (e) => { who = e.target.value; apply(); });
}

const ALBUM_KINDS = [
    ['daily', '日常（穿着平时的衣服，别人给她拍的）'],
    ['selfie', '自拍（她自己拍的，穿戴整齐）'],
    ['private', '私房（内衣、撩人的、脱光的）'],
    ['sex', '亲热（跟你做的时候拍的、事后的）'],
    ['mast', '自慰（她自己玩的时候拍的、玩完以后的）'],
    ['expose', '在外面（你在旁边掀她裙子、在外面做、当着一堆人露）'],
    ['sm', '调教（电击、全裸土下座）'],
];
/** 小方块：地址是图，pic 标签是一行字（发出去才画）。 */
function thumbHTML(item, i, { remove = true } = {}) {
    const isUrl = /^(https?:|data:image\/|\/)/i.test(String(item).trim()) && !/^<pic/i.test(String(item).trim());
    const inner = isUrl
        ? `<img src="${escapeHtml(item)}">`
        : `<div class="sp-thumb-tag">${escapeHtml(Social.describePicTag(item).slice(0, 34))}<small>发出去才画</small></div>`;
    return `<div class="pf-img-cell sp-thumb">${inner}${remove ? `<button type="button" class="pf-img-remove" data-idx="${i}" title="拿掉">${icon('close', 12)}</button>` : ''}</div>`;
}

/**
 * 选图的弹窗：上半是聊天里她们发过的图，下半是"相册"（挑一个人、一种照片、几张，发出去的时候现拍）。
 * @param {object} o
 * @param {number} [o.max=8]
 * @param {string[]} [o.initial] 已经选好的
 * @param {(images:string[])=>void} o.onDone
 */
function openImagePicker({ max = 8, initial = [], title = '选图', onDone }) {
    if (document.getElementById('sp-picker-modal')) return;
    const chatId = getContext().chatId || 'default';
    const chatImgs = allChatImages(chatId);
    const people = albumPeople(chatId);
    let picked = [...initial].slice(0, max);
    const modal = document.createElement('div');
    modal.id = 'sp-picker-modal';
    modal.className = 'phone-forward-modal';
    const paint = () => {
        modal.querySelector('#sp-pk-count').textContent = `已选 ${picked.length} / ${max}`;
        modal.querySelector('#sp-pk-picked').innerHTML = picked.length ? picked.map((x, i) => thumbHTML(x, i)).join('') : '<div class="sp-pk-none">还没选。点下面的图，或者从相册里加。</div>';
        modal.querySelectorAll('#sp-pk-picked .pf-img-remove').forEach(b => b.addEventListener('click', () => { picked.splice(parseInt(b.dataset.idx, 10), 1); paint(); }));
        modal.querySelectorAll('.sp-pk-chat').forEach(c => c.classList.toggle('selected', picked.includes(c.dataset.url)));
    };
    modal.innerHTML = `
        <div class="phone-forward-card">
            <div class="phone-forward-header">
                <span>${escapeHtml(title)}</span>
                <button type="button" class="phone-forward-close" title="关闭">${icon('close', 18)}</button>
            </div>
            <div class="phone-forward-body">
                <div class="pf-cmd-section-label"><b id="sp-pk-count"></b>（最多 ${max} 张）</div>
                <div id="sp-pk-picked" class="pf-images"></div>
                <div class="pf-cmd-section-label">聊天、帖子里已经有的图：点一下选上，再点一下拿掉</div>
                ${chatImgs.length ? pickerSourceBar(chatImgs, people) : ''}
                ${chatImgs.length
                    ? `<div class="pf-cmd-image-grid">${chatImgs.map(x => `<div class="pf-img-cell pf-cmd-img-cell sp-pk-chat" data-url="${escapeHtml(x.url)}" data-b="${escapeHtml(x.bucket || 'other')}" data-who="${escapeHtml((x.who || []).join('|'))}" title="${escapeHtml(x.prov || x.from || '')}"><img src="${escapeHtml(x.url)}" loading="lazy"></div>`).join('')}</div>`
                    : '<div class="pf-cmd-empty">这个聊天里还没有画出来的图</div>'}
                <div class="pf-cmd-section-label">相册：挑一个人，挑一种照片和张数，发出去的时候现拍</div>
                ${people.length ? `
                <div class="sp-pk-album">
                    ${renderPick({ id: 'sp-pk-who', scope: 'pick-album', people: people.map(n => pickItem(n)) })}
                    <select id="sp-pk-kind" class="phone-select">${ALBUM_KINDS.map(([k, l]) => `<option value="${k}">${escapeHtml(l)}</option>`).join('')}</select>
                    <select id="sp-pk-n" class="phone-select">${[1, 2, 3, 4, 5, 6, 7, 8].filter(n => n <= max).map(n => `<option value="${n}"${n === Math.min(3, max) ? ' selected' : ''}>${n} 张</option>`).join('')}</select>
                    <button type="button" id="sp-pk-add" class="phone-btn">${icon('plus', 14)} 加进来</button>
                </div>` : '<div class="pf-cmd-empty">通讯录里还没有人</div>'}
            </div>
            <div class="phone-forward-footer">
                <button type="button" class="phone-forward-cancel">取消</button>
                <button type="button" class="phone-forward-submit">就用这几张</button>
            </div>
        </div>`;
    getModalContainer().appendChild(modal);
    bindPanelZoom(modal, '.sp-pk-chat', viewerOpts());      // 小方块角上"放大看"：在大图里翻这个面板里的图
    bindPickerSourceBar(modal);                              // 按来源、按人筛（v27-G）
    const close = () => modal.remove();
    modal.querySelectorAll('.sp-pk-chat').forEach(cell => cell.addEventListener('click', () => {
        const url = cell.dataset.url;
        const at = picked.indexOf(url);
        if (at >= 0) picked.splice(at, 1);
        else if (picked.length >= max) { toastr.warning(`最多 ${max} 张`); return; }
        else picked.push(url);
        paint();
    }));
    modal.querySelector('#sp-pk-add')?.addEventListener('click', async (e) => {
        const room = max - picked.length;
        if (room <= 0) { toastr.warning(`最多 ${max} 张`); return; }
        const who = modal.querySelector('#sp-pk-who').value;
        const kind = modal.querySelector('#sp-pk-kind').value;
        const n = Math.min(room, parseInt(modal.querySelector('#sp-pk-n').value, 10) || 1);
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
            const shots = window.smartImageGen?.albumShots ? await window.smartImageGen.albumShots(kind, n) : [];
            if (!shots.length) { toastr.warning('相册要画图插件（smart-image-gen）开着才用得了'); return; }
            const stamp = Date.now().toString(36);
            shots.forEach((sh, i) => picked.push(Social.buildPicTag({
                subject: who, outfit: sh.outfit || '', pose: sh.pose, zh: sh.zh,
                tags: /(?<![a-z])(completely nude|nude)(?![a-z])/.test(sh.tags) || sh.outfit ? sh.tags : `${sh.tags}, completely nude`,
                n: `album_${stamp}_${i}`,
            })));
            paint();
        } finally { btn.disabled = false; }
    });
    modal.querySelector('.phone-forward-close')?.addEventListener('click', close);
    modal.querySelector('.phone-forward-cancel')?.addEventListener('click', close);
    modal.querySelector('.phone-forward-submit')?.addEventListener('click', () => { close(); onDone?.(picked.slice(0, max)); });
    paint();
}

/** 发帖页上"配图"那一行（各板块共用）：只重画这一行，不动已经打的字。 */
function paintComposeRows(screen) {
    screen.querySelectorAll('.sp-img-row').forEach((row) => {
        const pf = row.dataset.platform;
        const list = composeImages[pf] || [];
        const max = pf === 'dark' ? 12 : 8;
        row.innerHTML = `
            <div class="sp-img-head">
                <span>配图${list.length ? `（${list.length} 张）` : ''}</span>
                <button type="button" class="phone-btn sp-img-pick">${icon('image', 15)} 选聊天里的图 / 相册</button>
                ${list.length ? '<button type="button" class="phone-btn sp-img-clear">清空</button>' : ''}
            </div>
            ${list.length ? `<div class="pf-images sp-img-thumbs">${list.map((x, i) => thumbHTML(x, i)).join('')}</div>` : ''}`;
        row.querySelector('.sp-img-pick').addEventListener('click', () => openImagePicker({
            max, initial: list, title: `给${PLATFORM_NAME[pf] || ''}的帖子配图`,
            onDone: (imgs) => { composeImages[pf] = imgs; paintComposeRows(screen); },
        }));
        row.querySelector('.sp-img-clear')?.addEventListener('click', () => { composeImages[pf] = []; paintComposeRows(screen); });
        if (pf === 'dark') {
            // 配了图就用配的图："什么照片"那一栏停在"用我自己选的图"上，不让它另拍一套
            const sel = screen.querySelector('#df-shot');
            if (sel) {
                if (list.length) { if (sel.value !== 'picked') sel.dataset.prev = sel.value; sel.value = 'picked'; sel.disabled = true; }
                else { sel.disabled = false; if (sel.value === 'picked' && sel.dataset.prev) { sel.value = sel.dataset.prev; delete sel.dataset.prev; } }
            }
        }
        row.querySelectorAll('.pf-img-remove').forEach(b => b.addEventListener('click', () => { composeImages[pf].splice(parseInt(b.dataset.idx, 10), 1); paintComposeRows(screen); }));
    });
}

/** 评论框旁边的"带图"按钮，和选好了还没发的那一小条。 */
function paintCommentImages(screen) {
    screen.querySelectorAll('.sp-cmt-img').forEach((btn) => {
        const pf = btn.dataset.platform;
        const bar = btn.closest('.phone-thread-input, .moments-input-row');
        const list = commentImages[pf] || [];
        btn.classList.toggle('has', list.length > 0);
        bar?.parentElement?.querySelectorAll(`.sp-cmt-strip[data-platform="${pf}"]`).forEach(x => x.remove());
        if (list.length && bar) {
            const strip = document.createElement('div');
            strip.className = 'sp-cmt-strip pf-images';
            strip.dataset.platform = pf;
            strip.innerHTML = list.map((x, i) => thumbHTML(x, i)).join('') + '<span class="sp-cmt-note">随这条评论一起发</span>';
            bar.insertAdjacentElement('beforebegin', strip);
            strip.querySelectorAll('.pf-img-remove').forEach(b => b.addEventListener('click', () => { commentImages[pf].splice(parseInt(b.dataset.idx, 10), 1); paintCommentImages(screen); }));
        }
        if (btn.dataset.bound) return;
        btn.dataset.bound = '1';
        btn.addEventListener('click', (e) => {
            e.preventDefault(); e.stopPropagation();
            openImagePicker({ max: 3, initial: commentImages[pf] || [], title: '评论里带的图', onDone: (imgs) => { commentImages[pf] = imgs; paintCommentImages(screen); } });
        });
    });
}

function findFeedPost(chatId, platform, postId) {
    if (platform === 'forum') return State.findForumPost(chatId, postId);
    if (platform === 'xhs') return State.findXhsPost(chatId, postId);
    if (platform === 'moments') return State.findMomentsPost(chatId, postId);
    if (platform === 'dark') return darkPosts(chatId).find(p => p.id === postId) || null;
    return null;
}
const posterOf = (platform, p) => (platform === 'xhs' ? p.user : platform === 'moments' ? (p.authorName || p.from) : p.author) || '';

/** 帖子下面的那排按钮：私信发帖的人、转到别的平台、转给她看。 */
function paintPostActions(screen) {
    const chatId = getContext().chatId || 'default';
    screen.querySelectorAll('.sp-post-actions').forEach((box) => {
        const pf = box.dataset.platform;
        const post = findFeedPost(chatId, pf, box.dataset.postid);
        if (!post) return;
        const mine = post.from === 'user' || post.kind === 'user';
        const hers = !!post.commandedByUser;
        const btns = [];
        // 0.25 暗格男楼主的帖也能加好友（D：lib/dark-op.js），按钮跟贴吧一样
        if ((pf === 'forum' || pf === 'xhs' || (pf === 'dark' && post.kind === 'npc')) && !mine && !hers) {
            if (post.selfPosted && post.woman) btns.push(`<button class="phone-btn sp-act" data-act="ask">${icon('chat', 14)} 拿这帖去问 ${escapeHtml(post.woman)}</button>`);
            else {
                const nick = posterOf(pf, post);
                // netStranger：在评论区叫她发过照片、档案已经有了但还没加好友（lib/comment-photo.js），按钮还是"加好友"
                const known = netFriendsOf(chatId).find(c => c.netData?.nick === nick && !c.netStranger);
                // 没加好友不能私信：先"加好友"，对方通过了才有"私信"。
                // 秒通过：点了加好友马上算通过，这个人的档案在后台写（pendingFriends），这时也显示"已是好友"
                const adding = pendingFriends.has(friendKey(chatId, pf, nick));
                btns.push(known || adding
                    ? `<span class="sp-friend-tag">${icon('check', 12)} 已是好友</span><button class="phone-btn sp-act" data-act="dm">${icon('chat', 14)} 私信 ${escapeHtml(known ? known.name : 'TA')}</button>`
                    : `<button class="phone-btn sp-act" data-act="dm">${icon('plus', 14)} 加好友</button>`);
            }
        }
        // 暗格男楼主已经加了好友：拉他和帖子里的她进群（E）
        if (pf === 'dark' && post.kind === 'npc' && post.woman) { const op = netFriendsOf(chatId).find(c => DarkGroup.isDarkOp(c) && DarkGroup.opNick(c) === post.author); if (op) btns.push(`<button class="phone-btn sp-act" data-act="darkgroup" data-op="${escapeHtml(op.name)}">${icon('users', 14)} 拉他和 ${escapeHtml(post.woman)} 进群</button>`); }
        if (mine || hers) btns.push(`<button class="phone-btn sp-act" data-act="repost">${icon('share', 14)} 转发到别的平台</button>`);
        // 12-19 四个平台的帖都能转到聊天里：转给一个人，或者转进一个群
        btns.push(`<button class="phone-btn sp-act" data-act="show">${icon('send', 14)} 转发到聊天</button>`);
        box.innerHTML = btns.join('');
        box.querySelectorAll('.sp-act').forEach(b => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const act = b.dataset.act;
            if (act === 'dm') handleDmPoster(pf, post.id, b);
            else if (act === 'repost') openRepostModal(pf, post.id);
            else if (act === 'show') openShowToHerModal(pf, post.id);
            else if (act === 'ask') openShowToHerModal(pf, post.id, post.woman);
            else if (act === 'darkgroup') openDarkGroup(b.dataset.op);
        }));
    });
}

// ── v27-F 网友常客、主页、关注（写法在 lib/regulars.js、lib/apps/profile.js，这里只接状态和跳转）──
/** 常客模块取"这个聊天"的东西用（Regulars.bind）。 */
function regularsCtx() {
    const chatId = getContext().chatId || 'default';
    return { cs: State.getChatState(chatId), userName: getContext().name1 || '他', friends: netFriendsOf(chatId) };
}
/** 点评论区、帖子上的网名：打开这个人的主页。 */
function openNetProfile(nick, platform = '') {
    const host = phoneRoot?.querySelector('.smart-phone-frame');
    if (!nick || !host) return;
    const chatId = getContext().chatId || 'default';
    Profile.openProfile(host, nick, {
        platform,
        load: (n) => {
            const d = Regulars.profileOf(State.getChatState(chatId), n, { contacts: netFriendsOf(chatId) });
            // 朋友圈里回话的是通讯录里的人：主页上直接是"私信"
            if (!d.friend && platform === 'moments') { const c = findContactByName(n); if (c) d.friend = c; }
            return d;
        },
        onFollow: (n, on) => {
            Regulars.follow(State.getChatState(chatId), n, on, { platform });
            State.save();
            toastr.info(on ? `关注了「${n}」，有新帖会在通知里告诉你` : `不再关注「${n}」`, '', { timeOut: 3000 });
        },
        onFriend: (n, pf) => addNetFriendByNick(n, pf),
        onDm: (name) => {
            if (!name) return;
            State.activateChatThread(chatId, name);
            currentApp = 'messages'; currentThread = name; currentMessagesSubTab = 'chats';
            rerender();
        },
        onOpenPost: (pf, id) => openForwardedPost(pf, id),
    });
}
/** 加了好友的常客：他在网上回帖的口气并进档案（私聊里还是那个人）。 */
function stampRegular(chatId, c, nick, platform) {
    const reg = Regulars.find(State.getChatState(chatId), nick);
    if (!c?.netData || !reg || c.netData.regular) return;
    // 暗格上加的网友不知道他的真名，只写网名（代号 X）
    const note = Regulars.friendNote(reg, platform, AnonName.isAnonPlatform(platform) ? AnonName.shownName(darkNick(chatId)) : (getContext().name1 || '他'));
    const old = String(c.netData.stance || '');
    c.netData.stance = `${old}${old ? ' ' : ''}${note}`;
    c.netData.regular = reg.nick;
    if (c.rawContent) c.rawContent = old && c.rawContent.includes(old) ? c.rawContent.replace(old, c.netData.stance) : `${c.rawContent}\n${note}`;
    State.save();
}
/**
 * 主页上的"加好友"。他发过帖的（贴吧、小红书、暗格楼主）走帖子下面那条现成的路（handleDmPoster）；
 * 只回过帖的，照他留过的言写档案（makeNetContact）。返回联系人名字，没加上返回 ''。
 * ask：网友自己来加他好友的（lib/aftermath.js 的"来讨照片"）{ gender, line 申请里那句话, her 照片里是谁, title 他看的那一帖 }。
 */
async function addNetFriendByNick(nick, platform = '', ask = null) {
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const userName = ctx?.name1 || '他';
    const cs = State.getChatState(chatId);
    const pr = Regulars.profileOf(cs, nick, { contacts: netFriendsOf(chatId) });
    if (pr.friend) return pr.friend.name;
    const own = pr.posts.find(p => !p.self && (p.platform === 'forum' || p.platform === 'xhs' || (p.platform === 'dark' && p.kind === 'npc')));
    if (own) {
        await handleDmPoster(own.platform, own.id, null);
        const c = netFriendsOf(chatId).find(x => x.netData?.nick === nick && !x.netStranger);
        if (c) stampRegular(chatId, c, nick, own.platform);
        return c?.name || '';
    }
    const reg = Regulars.find(cs, nick);
    const pf = platform === 'dark' || reg?.board === 'dark' ? 'dark' : (platform === 'xhs' ? 'xhs' : 'forum');
    const key = friendKey(chatId, pf, nick);
    if (pendingFriends.has(key)) return await pendingFriends.get(key);
    const gender = ask?.gender || pr.gender || reg?.gender || '';
    const ta = gender === '女' ? '她' : '他';
    const said = pr.comments.slice(0, 6).map(c => `在《${c.postTitle}》下面：${c.content}`).join('\n');
    const how = ask?.line
        ? `${ta}看了《${ask.title || '一帖'}》${ask.her ? `（照片里是${ask.her}）` : ''}，自己来加 ${userName} 好友讨照片，申请里写的是"${ask.line}"。`
        : `${userName} 点进${ta}的主页加的好友。`;
    const post = {
        title: '',
        content: `（${ta}没发过帖，是常在帖子下面回帖的人。${how}${said ? `下面是${ta}留过的言` : ''}）${said ? `\n${said}` : ''}${reg ? `\n${Regulars.friendNote(reg, pf, userName)}` : ''}`,
        gender,
        woman: ask?.her || '',      // 族裔跟着他看的那一帖里的女人（lib/net-race.js 的 womenAround）
    };
    const job = (async () => {
        try {
            const nf = await makeNetContact({ chatId, platform: pf, postId: '', post, nick, userName });
            if (!nf) return '';
            const c = State.findContact(nf.name);
            // 暗格上回帖的人不是楼主：不记成 dark，免得被当成暗格楼主（lib/dark-facts.js 的 isDarkOp 认 netFrom.platform）
            if (c) { c.netFrom = { ...(c.netFrom || {}), platform: pf === 'dark' ? 'darkreply' : pf, via: 'profile' }; stampRegular(chatId, c, nick, pf); }
            State.activateChatThread(chatId, nf.name);
            // 他自己来加好友的（ask）：lib/aftermath.js 的 act 自己记一条，这里不重复记
            if (!ask?.line) Journal.log(chatId, {
                kind: 'friend', who: [nf.name], venue: `sms:${nf.name}`,
                text: `${userName} 在${PLATFORM_NAME[pf] || '网上'}常看到「${nick}」回帖，点进主页加了好友；${nf.gender === '男' ? '他' : '她'}叫 ${nf.name}`,
            });
            return nf.name;
        } catch (e) {
            console.error('[smart-phone] 主页加好友', e);
            return '';
        }
    })();
    pendingFriends.set(key, job);
    toastr.success(ask?.line ? `通过了「${nick}」的好友申请` : `「${nick}」通过了你的好友申请`, '', { timeOut: 3000 });
    const name = await job;
    pendingFriends.delete(key);
    if (!name) toastr.warning(`「${nick}」没加上（看看手机 API 设置，或者再点一次"加好友"）`, '', { timeOut: 6000 });
    return name;
}

// ── 私信发帖的人：认识一个网友 ──
// 正在后台写档案的好友：键是"聊天|平台|网名"，值是写档案的那个 promise（写好返回联系人的名字，没写成返回 ''）
const pendingFriends = new Map();
const friendKey = (chatId, platform, nick) => `${chatId}|${platform}|${nick}`;
function repaintPostActions() {
    const scr = phoneRoot?.querySelector('#smart-phone-screen');
    if (scr && currentApp !== 'messages') paintPostActions(scr); else rerender();
}

/**
 * 让模型照这一帖写发帖人的档案（真名、岁数、长相、对他什么态度），存成"网上认识的"联系人。返回档案 nf（没写成返回 null）。
 * 原来写在 handleDmPoster 里，原样抽出来：加好友和"在帖子下面叫楼主发照片"（lib/comment-photo.js）共用。
 */
async function makeNetContact({ chatId, platform, postId, post, nick, userName }) {
    let world = _worldTextCache.text || '';
    if (!world) {
        try {
            const entries = await WB.getEffectiveWorldContextEntries(State.getWorldContext());
            if (entries.length) world = await WB.fetchWorldContextText(entries, { maxCharsPerEntry: 800 });
        } catch { /* 没有世界书 */ }
    }
    // 暗格上加的网友不知道他的真名（代号 X，lib/anon-name.js）：给模型的话里只写他在暗格上的网名，写回来的档案里冒出真名换成网名
    const realName = userName;
    const anonNick = AnonName.isAnonPlatform(platform) ? darkNick(chatId) : '';
    if (AnonName.isAnonPlatform(platform)) {
        userName = AnonName.shownName(anonNick);
        world = `${AnonName.worldNote({ nick: anonNick })}\n\n${world}`;
        post = { ...post, content: AnonName.scrubName(String(post.content || post.body || ''), realName, userName) };
    }
    const taken = (State.load().contacts || []).map(c => c.name);
    // 卡里对新出场的女人有规定的（NPC生成 条目）：网友的岁数、身高、身材照它来
    const npcRule = await WB.getNpcBodyRule(userName);
    // 女网友像卡里 NPC生成 条目写的那样对他一见钟情：把条目里"她怎么对他"的那几句取出来
    let attitude = await WB.getNpcAttitudeRule(userName);
    // 暗格上的女网友：一见钟情照旧，规定里"认得他、知道他身份"的几句不用（代号 X）
    if (AnonName.isAnonPlatform(platform)) attitude = AnonName.attitudeFor(attitude);
    // v27-R 族裔：跟着他发的帖、他回过的帖里的女人那一边，没有可跟的按卡里人物的分布抽，按网名定死（lib/net-race.js）
    const { race } = await NetRace.netRaceFor({ cs: State.getChatState(chatId), nick, post, gender: post.gender || '', npcRule }).catch(() => ({ race: '' }));
    const nf = await Social.generateNetFriend({
        post: { title: post.title || '', content: post.content || post.body || '', author: nick, gender: post.gender || '' },
        platform, userName, world, taken, npcRule, attitude, race, anon: AnonName.isAnonPlatform(platform),
    });
    if (!nf) return null;
    if (taken.includes(nf.name)) nf.name = `${nf.name}${nf.gender === '男' ? '哥' : '儿'}`;
    nf.friendAt = Date.now();      // 加上好友的时间
    let rawContent = Social.netFriendText(nf, { userName, platform, postTitle: post.title || '', postContent: post.content || post.body || '', attitude });
    if (AnonName.isAnonPlatform(platform)) {
        AnonName.scrubName(nf, realName, userName, AnonName.PROFILE_KEYS);
        rawContent = AnonName.fixProfileText(rawContent, { nick: anonNick, gender: nf.gender, realName });
    }
    State.upsertContact({
        name: nf.name, note: nf.job, title: '', net: true, netChat: chatId, hasDraw: true,
        netFrom: { platform, postId, title: post.title || '', nick },
        netData: nf,
        rawContent,
        anchor: { prompt: nf.look }, sourceBook: [],
    });
    window.smartImageGen?.refreshNetAnchors?.();
    return nf;
}
/** 评论区叫楼主发照片要用的几样（lib/comment-photo.js 的 prepare）：写档案、抽形象、排照片、加好友时正在写的档案。 */
function commentPhotoDeps() {
    return {
        makeNetContact,
        genRef: genRefCore,
        planShots: planCommandShots,
        pendingFriend: (key) => pendingFriends.get(key),
        toast: (kind, msg) => toastr[kind]?.(msg, '', { timeOut: 5000 }),
    };
}

/**
 * 帖子下面那个按钮：还不是好友时是"加好友"，是好友了是"私信"。
 * 加好友是秒通过（12-18 用户定）：点了马上显示"已是好友"，这个人的档案（真名、岁数、长相、对他什么态度）在后台让模型写，
 * 写好了会话才进聊天列表。档案还没写好就点"私信"，等它写完再进对话。
 */
async function handleDmPoster(platform, postId, btn) {
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const post = findFeedPost(chatId, platform, postId);
    if (!post) return;
    const nick = posterOf(platform, post);
    const open = (name) => {
        State.activateChatThread(chatId, name);
        currentApp = 'messages'; currentThread = name; currentMessagesSubTab = 'chats';
        rerender();
    };
    await CommentPhoto.waitStranger(friendKey(chatId, platform, nick));     // 评论区要照片时正在写这个人的档案：等它写完，是同一个人
    const known = netFriendsOf(chatId).find(c => c.netData?.nick === nick);
    // 在评论区叫她发过照片、还没加好友的：就是这个人，秒通过，不再写一份档案（lib/comment-photo.js）
    if (known?.netStranger) { CommentPhoto.befriend(known, { chatId, platform, post, nick, userName: ctx?.name1 || '他' }); repaintPostActions(); return; }
    if (known) { open(known.name); return; }
    const key = friendKey(chatId, platform, nick);
    // 已经通过、档案还在写：这一下点的是"私信"，等档案写完再进对话
    if (pendingFriends.has(key)) {
        if (btn) { btn.disabled = true; btn.textContent = '正在打开对话…'; }
        const name = await pendingFriends.get(key);
        if (name && (getContext().chatId || 'default') === chatId) open(name);
        return;
    }
    const userName = ctx?.name1 || '他';
    const job = (async () => {
        try {
            if (platform === 'dark') return await darkOpAddFriend({ chatId, postId, post, nick, userName });   // 暗格楼主（D）
            const nf = await makeNetContact({ chatId, platform, postId, post, nick, userName });
            if (!nf) return '';
            // 会话进聊天列表（顶上一行"你已添加了…"）
            State.activateChatThread(chatId, nf.name);
            Journal.log(chatId, {
                kind: 'friend', who: [nf.name], venue: `sms:${nf.name}`,
                text: `${userName} 在${PLATFORM_NAME[platform] || '网上'}刷到「${nick}」的帖${post.title ? `《${Journal.clip(post.title, 30)}》` : ''}，加了好友；${nf.gender === '男' ? '他' : '她'}叫 ${nf.name}`,
            });
            return nf.name;
        } catch (e) {
            console.error('[smart-phone] 加好友', e);
            return '';
        }
    })();
    pendingFriends.set(key, job);
    // 秒通过：不等档案，马上显示通过
    toastr.success(`「${nick}」通过了你的好友申请，现在可以私信了`, '', { timeOut: 4000 });
    repaintPostActions();
    const name = await job;
    pendingFriends.delete(key);
    if (name) {
        const nf = State.findContact(name)?.netData || {};
        toastr.info(`「${nick}」叫 ${name}（${nf.age} 岁，${nf.job}），档案在 联系人 → 网上认识的`, '', { timeOut: 6000 });
    } else {
        toastr.warning(`「${nick}」没加上（看看手机 API 设置，或者再点一次"加好友"）`, '', { timeOut: 7000 });
    }
    // 人还在这个聊天、不在对话里：把按钮换成带真名的（没加上的换回"加好友"）
    if ((getContext().chatId || 'default') === chatId && !(currentApp === 'messages' && currentThread)) repaintPostActions();
}

// ── 0.25 暗格楼主（代理 D）：加好友、私聊里要照片。写法都在 lib/dark-op.js，这里只接状态、存档、记事件 ──
/** handleDmPoster 的后台任务里，暗格帖走这里：照他发过的帖写档案、建联系人。返回联系人名字，没成返回 ''。 */
async function darkOpAddFriend({ chatId, postId, post, nick, userName }) {
    const cs = State.getChatState(chatId);
    let world = _worldTextCache.text || '';
    if (!world) {
        try {
            const entries = await WB.getEffectiveWorldContextEntries(State.getWorldContext());
            if (entries.length) world = await WB.fetchWorldContextText(entries, { maxCharsPerEntry: 800 });
        } catch { /* 没有世界书 */ }
    }
    const taken = (State.load().contacts || []).map(c => c.name);
    const nd = await DarkOp.generateOpProfile({ cs, nick, post, userName, world, taken });
    if (!nd) return '';
    if (taken.includes(nd.name)) nd.name = `${nd.name}哥`;
    nd.friendAt = Date.now();
    State.upsertContact(DarkOp.makeOpContact({ chatId, post, postId, nd, userName, cs }));
    window.smartImageGen?.refreshNetAnchors?.();
    State.activateChatThread(chatId, nd.name);
    Journal.log(chatId, {
        kind: 'friend', who: [nd.name], venue: `sms:${nd.name}`,
        text: `${userName} 在${getDarkMeta().name || '暗格'}上刷到「${nick}」发 ${post.woman || '一个女人'} 的帖${post.title ? `《${Journal.clip(post.title, 30)}》` : ''}，加了他好友；他叫 ${nd.name}`,
    });
    return nd.name;
}
/** handleSendSMS：发给暗格楼主的这一句是不是要照片，是的话定好这一回合的 12 张。 */
function darkOpBeforeSend(chatId, thread, text) {
    const c = State.findContact(thread);
    if (!DarkOp.isDarkOp(c)) return null;
    // 0.26 这一句是叫他发帖（代理 A）：不算要照片；顺带看他知不知道对方是她男人
    const offer = DarkOffer.beforeSend(chatId, { thread, text });
    const turn = DarkOp.prepareTurn(State.getChatState(chatId), c, offer ? '' : text);
    State.save();
    return turn;
}
// 0.26 暗格楼主发帖（代理 A）用到的 index.js 里的东西
DarkOffer.setup({
    chatId: () => getContext().chatId || 'default',
    userName: () => getContext().name1 || '他',
    darkName: () => getDarkMeta().name || '暗格',
    groupsHere: (chatId) => visibleGroups().map(g => ({ id: g.id, name: g.name, members: groupMembersHere(g, chatId).map(m => ({ name: m.nameSnapshot, contact: m.contact })) })),
    darkForumEntry: () => darkForumEntry(),
    darkWomanInfo: (chatId, name) => darkWomanInfo(chatId, name),
    darkNick: (chatId) => darkNick(chatId),
    familyOf: (name) => State.findContact(name)?.family || '',
    profileText: (name) => { const c = State.findContact(name); return c && !c.net ? contactText(c) : ''; },   // 截图盖黑条读"称呼"栏（代号 Z）
    modalHost: () => getModalContainer(),
    rerender: () => rerender(),
    toast: (kind, msg) => toastr[kind]?.(msg, '', { timeOut: 5000 }),
});
// v28-U2 叫网友去暗格发帖（lib/net-post.js）用到的 index.js 里的东西
NetPost.setup({
    userName: () => getContext().name1 || '他',
    darkName: () => getDarkMeta().name || '暗格',
    darkForumEntry: () => darkForumEntry(),
    darkWomanInfo: (chatId, name) => darkWomanInfo(chatId, name),
    womenNames: () => darkForumWomen().map(w => w.name),
    groupsHere: (chatId) => visibleGroups().map(g => ({ id: g.id, name: g.name, members: groupMembersHere(g, chatId).map(m => ({ name: m.nameSnapshot, contact: m.contact })) })),
    planShots: ({ who, instruction, n, platform }) => planCommandShots({ who, instruction, n, platform }),
    imageNote: (chatId, images, max) => imageNote(chatId, images, max),
    subjectOf: (chatId, x) => Social.picAttr(/^<pic/i.test(String(x || '').trim()) ? x : (picTagOfUrl(chatId, x) || ''), 'SUBJECT'),
    chatId: () => getContext().chatId || 'default',
    modalHost: () => getModalContainer(),
    rerender: () => rerender(),
    toast: (kind, msg) => toastr[kind]?.(msg, '', { timeOut: 5000 }),
});
// v27-R 网友、暗格楼主的族裔（lib/net-race.js）：卡里人物的族裔从画图插件读（它读画图条目），画图插件没装就自己读"画图·"条目
NetRace.setup({
    chatState: () => State.getChatState(getContext().chatId || 'default'),
    // 网友按 netChat 分聊天：别的聊天里同网名的楼主不算（Q1）
    contacts: () => (State.load().contacts || []).filter(c => !c?.net || !c.netChat || c.netChat === (getContext().chatId || 'default')),
    cardRaces: async () => {
        if (typeof window.smartImageGen?.cardRaces === 'function') return await window.smartImageGen.cardRaces();
        const field = (t, k) => ((String(t || '').match(new RegExp(`^\\s*${k}\\s*[:：]\\s*(.+)$`, 'm')) || [])[1] || '').trim();
        return (await WB.getActiveWorldbookEntries({ includeDisabled: true })).filter(e => /^画图·/.test(e.comment || ''))
            .map(e => ({ name: e.comment.replace(/^画图·/, '').trim(), alias: field(e.content, '别名').split(/[,，、]/).map(s => s.trim()).filter(Boolean), race: field(e.content, '族裔'), male: /男/.test(field(e.content, '性别')) }));
    },
});
/** 老聊天里加了好友、还没有族裔的暗格楼主：按他发的头一个女人补 netData.race（换聊天时做一次）。 */
async function backfillOpRaces() {
    const chatId = getContext().chatId || 'default';
    const list = await NetRace.backfillOps(State.getChatState(chatId), netFriendsOf(chatId));
    if (!list.length) return;
    window.__smartPhone_raceBackfill = list;
    console.log('[smart-phone] 老楼主补族裔：', list.map(x => `${x.name}（${x.nick}，头一个女人 ${x.woman}）→ ${x.race || '没补：' + x.skip}`).join('；'));
    State.save();
    window.smartImageGen?.refreshNetAnchors?.();
}
eventSource.on(event_types.CHAT_CHANGED, () => { setTimeout(() => backfillOpRaces().catch(e => console.warn('[smart-phone] 老楼主补族裔没做成', e)), 1500); });
/** onPromptReady：这一回合他发不发照片（不是暗格楼主返回 null）。 */
function darkOpPhotoFlag(chatId, thread) {
    if (!thread || isGroupThread(thread)) return null;
    return DarkOp.photoFlag(State.getChatState(chatId), State.findContact(thread));
}
/** 提示词末尾"怎么写才像真人"：跟暗格楼主私聊换成他那一份（不是他返回 ''）。 */
function darkOpStyle(req, userName, said) {
    const thread = req?.kind === 'sms' ? (req.target || currentThread || '') : '';
    const c = thread ? State.findContact(thread) : null;
    if (!DarkOp.isDarkOp(c)) return '';
    const photo = !!DarkOp.photoFlag(State.getChatState(getContext().chatId || 'default'), c);
    return DarkOp.opStyle({ c, userName: userName || '他', photo, count: photo ? 0 : LiveStyle.pickSmsCount(said || req.text || '') });
}
/** onMessageReceived：他回的这一回合，要照片的换成"一两句话、一张图"交替的 12 张；不要照片的拿掉图。 */
function darkOpAfterReply(parsed, chatId, thread, floorIdx) {
    if (!thread || isGroupThread(thread)) return;
    const c = State.findContact(thread);
    if (!DarkOp.isDarkOp(c)) return;
    const cs = State.getChatState(chatId);
    const r = DarkOp.applyPhotoReply(parsed, { cs, c });
    if (!r) return;
    window.__smartPhone_lastDarkOp = { at: Date.now(), ...r };
    if (r.photo) {
        console.log(`[smart-phone] 暗格楼主 ${c.name} 发了 ${r.count} 张 ${r.woman} 的照片（模型写了 ${r.picsSeen} 张图的位置，补位 ${r.filled} 段话）`);
        const userName = getContext().name1 || '他';
        Journal.log(chatId, {
            kind: 'dark', who: [c.name], venue: `sms:${c.name}`, ref: `darkop:floor:${floorIdx}`,
            text: `${userName} 在私聊里跟 ${c.name}（暗格上的「${DarkOp.opNick(c)}」）要 ${r.woman} 的照片，他一口气发了 ${r.count} 张她的私房照，一张一张讲是什么时候拍的`,
        });
    }
    State.save();
}
/** 给固定角色看的：他在网上认识了谁、聊了多少。 */
function netFriendBriefs(chatId) {
    const cs = State.getChatState(chatId);
    return netFriendsOf(chatId).map((c) => {
        const msgs = cs.threads?.[c.name] || [];
        const last = [...msgs].reverse().find(m => m.type === 'text' && m.content);
        return { name: c.name, gender: c.netData?.gender || '女', age: c.netData?.age || '', job: c.netData?.job || '', platform: PLATFORM_NAME[c.netFrom?.platform] || '网上', count: msgs.length, last: last ? `${last.me ? '他' : c.name}：${last.content}` : '' };
    }).filter(f => f.count > 0);
}
/** 这一回合单给模型的几段：转帖时的交代、他在网上认识了谁。 */
function turnNotes(req, userName, chatId) {
    // 群聊回合：转帖进群的交代、群里的网友
    if ((req?.kind === 'group' || req?.kind === 'grouppic') && currentThread && isGroupThread(currentThread)) {
        const gid = currentThread;
        const g = State.findGroup(gid);
        const gp = [];
        if (pendingTurnNote && pendingTurnNote.target === gid) gp.push(pendingTurnNote.text);
        else {
            const tn = State.getChatState(chatId).threadNotes?.[gid];
            if (tn?.text && tn.left >= 0) gp.push(tn.text);
        }
        if (g) {
            const members = groupMembersHere(g, chatId);
            const gmsgs = State.getChatState(chatId).groupThreads?.[gid] || [];
            // 暗格楼主不算普通网友：他认识群里他发过的女人（dark-group.js），这里只把他算成"外人"
            const nets = members.filter(m => m.contact.net && !DarkGroup.isDarkOp(m.contact)).map(m => ({
                name: m.nameSnapshot, gender: m.contact.netData?.gender || '女',
                said: gmsgs.filter(x => !x.me && x.from === m.nameSnapshot).length,
            }));
            const ops = members.filter(m => DarkGroup.isDarkOp(m.contact)).map(m => m.nameSnapshot);
            const note = Social.groupNetNote({ userName: userName || '他', nets, ops, fixed: members.filter(m => !m.contact.net).map(m => m.nameSnapshot) });
            if (note) gp.push(note);
            const dn = DarkGroup.darkGroupNote({ userName: userName || '他', members: members.map(m => ({ name: m.nameSnapshot, contact: m.contact })), cs: State.getChatState(chatId), pic: req?.kind === 'grouppic' });
            if (dn) gp.push(dn);
            const on = DarkOffer.groupTurnNote(chatId, gid);   // 群里叫暗格楼主发帖的那一回合（代理 A）
            if (on) gp.push(on);
            const np = NetPost.groupTurnNote(chatId, gid, userName || '他');   // 群里叫网友去暗格发帖（v28-U2）
            if (np) gp.push(np);
        }
        return gp.join('\n\n');
    }
    const target = req?.target || (currentThread && !isGroupThread(currentThread) ? currentThread : '');
    const parts = [];
    if (pendingTurnNote && pendingTurnNote.target === target) parts.push(pendingTurnNote.text);
    else if (target && req?.kind !== 'group' && req?.kind !== 'grouppic') {
        // 前面转给她看过帖子：之后几回合里那一帖的事还作数
        const tn = State.getChatState(chatId).threadNotes?.[target];
        if (tn?.text && tn.left >= 0) parts.push(tn.text);
    }
    const c = target ? State.findContact(target) : null;
    if (c && !c.net && req?.kind !== 'group' && req?.kind !== 'grouppic') {
        const jb = Social.jealousyBlock(netFriendBriefs(chatId), { userName: userName || '他', womanName: target });
        if (jb) parts.push(jb);
        // 她在暗格上被人发过帖：他问起那件事时她照哪个经过讲（lib/dark-account.js，代理 F）
        // 她知不知道被发了帖：帖子转给她看过（事件索引，E 的 sawPosts），或者到了第 4 回（是她自己求他发的）——跟群里一个口径
        const csAcc = State.getChatState(chatId);
        const acc = herAccountRule({ womanName: target, userName: userName || '他', cs: csAcc, forumName: getDarkMeta().name, knowsPost: (nick, n) => n >= 4 || DarkGroup.sawPosts(csAcc, target, nick) });
        if (acc) parts.push(acc);
    }
    // 暗格楼主：他发过谁、每回讲了什么；要照片的回合是那 12 张（lib/dark-op.js，代理 D）
    if (DarkOp.isDarkOp(c) && req?.kind === 'sms') parts.push(DarkOp.turnNote({ cs: State.getChatState(chatId), c, userName: userName || '他' }));
    // 网友、卡里的女人：叫他（她）去暗格发帖的那一回合怎么应；没认出来时 DARKPOST 那一句（lib/net-post.js，v28-U2）
    if (NetPost.isPoster(c) && req?.kind === 'sms') { const np = NetPost.turnNote(chatId, c, userName || '他'); if (np) parts.push(np); }
    return parts.join('\n\n');
}

/** 这个聊天里看得到的群（跟聊天列表一样按这张卡的世界书过滤）。 */
function visibleGroups() {
    const s = State.load();
    const showAll = !!s.worldbook?.showAllContacts;
    const books = new Set(getActiveBookNames());
    return State.getActiveGroups().filter((g) => {
        if (!State.resolveGroupMembers(g).some(m => !m.isDeleted)) return false;
        if (showAll) return true;
        const sb = Array.isArray(g.sourceBook) ? g.sourceBook : (g.sourceBook ? [g.sourceBook] : []);
        return sb.some(b => books.has(b));
    });
}
/** 群里现在作数的成员：删掉的不算；别的聊天里加的网友不算（网友只在加上他的那个聊天里）。 */
function groupMembersHere(group, chatId) {
    return State.resolveGroupMembers(group).filter(m => !m.isDeleted && m.contact && !(m.contact.net && m.contact.netChat !== chatId));
}

/**
 * 一帖的照片里是谁、这一帖是谁发的（转帖时给模型交代用）。
 * @returns {{subject:string, posterKind:string, anon:boolean}}
 *   posterKind：commanded 他叫她发的 / secret 她用小号偷偷发的 / user 他自己发的 / own 她自己的号发的 / other 别人发的
 */
function forwardFacts(chatId, platform, post) {
    const author = posterOf(platform, post);
    const imgs = readPostImages(post);
    const firstTag = imgs.find(x => /^<pic/i.test(String(x).trim())) || picTagOfUrl(chatId, imgs.find(x => !/^<pic/i.test(String(x).trim())) || '') || '';
    const tagSubj = Social.picAttr(firstTag, 'SUBJECT');
    const mine = post.from === 'user' || post.kind === 'user';
    const known = (n) => !!(n && State.findContact(n));
    let subject = post.woman || '';
    if (!subject && !mine && known(author) && !post.selfPosted) subject = author;
    if (!subject && known(tagSubj)) subject = tagSubj;
    const posterKind = post.commandedByUser && !mine ? 'commanded'
        : post.selfPosted ? 'secret'
            : mine ? 'user'
                : (subject && subject === author) ? 'own' : 'other';
    // 0.26 照片的来历（lib/photo-prov.js，v27-G）：这几张是哪来的（"匿名论坛上「老陈」连载第 2 回楼主拍的，在酒店"，
    // 或者"她昨天在私聊里发给他的自拍"——他把她发的照片挑进了自己的帖子），转给她看时她照这个认、照这个说
    const prov = PhotoProv.provLines(State.getChatState(chatId), imgs.slice(0, 12), { userName: getContext().name1 || '他' });
    return { subject, posterKind, anon: platform === 'dark', prov };
}
/** 转帖那一回合给模型的来历一句（照片里不是她、脸又挡着的不给：来历里有名字，会把人认出来）。 */
function forwardProvNote(prov, { isSubject = false, faceHidden = true } = {}) {
    if (!prov || (!isSubject && faceHidden)) return '';
    return `\n这一帖里照片的来历（插件记着的，问起来照这个说，不另编）：${prov}。`;
}

// ── 把帖子转到聊天里：转给一个人（问她怎么看，或者拿给照片里的她本人看），或者转进一个群 ──
function openShowToHerModal(platform, postId, fixedTarget = '') {
    if (document.getElementById('sp-show-modal')) return;
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const post = findFeedPost(chatId, platform, postId);
    if (!post) return;
    const women = getActiveBookContactsForFeed().map(c => c.name);
    const friends = netFriendsOf(chatId).filter(c => c.netData?.gender !== '男').map(c => c.name);
    const { subject, posterKind, anon, prov } = forwardFacts(chatId, platform, post);
    const list = fixedTarget ? [fixedTarget] : [...new Set([...(subject && women.includes(subject) ? [subject] : []), ...women, ...friends])];
    // 群：照片里的人在里面的排前面
    const groups = fixedTarget ? [] : visibleGroups()
        .map(g => ({ g, has: !!subject && groupMembersHere(g, chatId).some(m => m.nameSnapshot === subject) }))
        .sort((a, b) => (b.has ? 1 : 0) - (a.has ? 1 : 0));
    if (!list.length && !groups.length) { toastr.warning('通讯录里还没有人'); return; }
    const modal = document.createElement('div');
    modal.id = 'sp-show-modal';
    modal.className = 'phone-forward-modal';
    const groupOf = (v) => (v.startsWith('grp_') ? State.findGroup(v) : null);
    const hint = (v) => {
        const g = groupOf(v);
        if (g) {
            const inG = !!subject && groupMembersHere(g, chatId).some(m => m.nameSnapshot === subject);
            return inG ? `照片里的 ${subject} 就在这个群里：她本人最羞最恼，别人看着起哄、拆台、替她脸红。`
                : '群里的人都看得到这一帖，各自有反应。';
        }
        return v === subject
            ? `照片里的人就是 ${v}：拿给她本人看，看她怎么找补。`
            : `照片里不是 ${v}：让她看看，听她怎么说。`;
    };
    modal.innerHTML = `
        <div class="phone-forward-card">
            <div class="phone-forward-header"><span>把这一帖转发到聊天</span><button type="button" class="phone-forward-close">${icon('close', 18)}</button></div>
            <div class="phone-forward-body">
                <div class="sp-show-post"><b>${escapeHtml(post.title || '')}</b><br>${escapeHtml(String(post.content || post.body || '').slice(0, 90))}</div>
                <div class="pf-cmd-section-label">转给谁（一个人，或者一个群）</div>
                ${renderPick({
                    id: 'sp-show-who', scope: 'pick-show',
                    selected: subject && list.includes(subject) ? subject : (list[0] || groups[0]?.g.id || ''),
                    extra: groups.length ? [{ key: 'groups', title: '群聊', items: groups.map(({ g, has }) => ({ value: g.id, label: `${g.name}（群，${groupMembersHere(g, chatId).length} 人）${has ? `· ${subject}在里面` : ''}` })) }] : [],
                    people: list.map(n => pickItem(n, `${n}${State.findContact(n)?.net ? '（网友）' : ''}${n === subject ? '（照片里的就是她）' : ''}`)),
                })}
                <div id="sp-show-hint" class="sp-show-hint"></div>
                <div class="pf-cmd-section-label">跟她（她们）说什么</div>
                <textarea id="sp-show-text" class="pf-textarea" rows="3" maxlength="200"></textarea>
            </div>
            <div class="phone-forward-footer">
                <button type="button" class="phone-forward-cancel">取消</button>
                <button type="button" class="phone-forward-submit">发送</button>
            </div>
        </div>`;
    getModalContainer().appendChild(modal);
    const who = modal.querySelector('#sp-show-who');
    // 默认选：照片里的人自己；她不在通讯录里就选第一个联系人；没有联系人才选群
    if (subject && list.includes(subject)) who.value = subject;
    else if (list.length) who.value = list[0];
    const text = modal.querySelector('#sp-show-text');
    const sync = () => {
        modal.querySelector('#sp-show-hint').textContent = hint(who.value);
        if (text.dataset.touched) return;
        const g = groupOf(who.value);
        const inG = g && !!subject && groupMembersHere(g, chatId).some(m => m.nameSnapshot === subject);
        text.value = g ? (inG ? `你们看看这个，像不像咱们群里的谁` : '你们看看这个帖子')
            : who.value === subject ? '这照片里的人，我怎么越看越像你' : '给你看个帖子，你觉得这女的怎么样';
    };
    who.addEventListener('change', sync);
    text.addEventListener('input', () => { text.dataset.touched = '1'; });
    sync();
    const close = () => modal.remove();
    modal.querySelector('.phone-forward-close').addEventListener('click', close);
    modal.querySelector('.phone-forward-cancel').addEventListener('click', close);
    modal.querySelector('.phone-forward-submit').addEventListener('click', async () => {
        const target = who.value;
        const say = text.value.trim() || '你看看这个';
        close();
        const userName = ctx?.name1 || '他';
        const pfName = platform === 'dark' ? getDarkMeta().name : PLATFORM_NAME[platform];
        const imgs = readPostImages(post);
        const brief = Social.forwardBrief(post, pfName, post.photoNote ? '' : imageNote(chatId, imgs));
        // 脸挡没挡：匿名论坛看那一帖露不露脸；别的平台只有她小号偷偷发的那种打了黑条
        const faceHidden = platform === 'dark' ? !post.showFace : posterKind === 'secret';
        // 气泡里只有他说的那一句，下面挂一张帖子卡片（点了跳到那一帖）；帖子里写了什么只给模型看
        const firstImg = imgs.map(x => (/^<pic/i.test(String(x).trim()) ? (State.getPicUrl(chatId, x) || (typeof picUrlCache.get(x) === 'string' ? picUrlCache.get(x) : '')) : x))
            .find(u => /^(https?:|\/)/i.test(String(u || ''))) || '';
        const forward = {
            platform, postId: post.id, pfName, author: posterOf(platform, post),
            title: cut(post.title || '', 60), snippet: cut(String(post.content || post.body || '').replace(/\s+/g, ' '), 70),
            thumb: firstImg, n: imgs.length,
        };
        const csNote = State.getChatState(chatId);
        if (!csNote.threadNotes || typeof csNote.threadNotes !== 'object') csNote.threadNotes = {};
        const group = groupOf(target);
        if (group) {
            const members = groupMembersHere(group, chatId);
            const subjectInGroup = !!subject && members.some(m => m.nameSnapshot === subject);
            const netNames = members.filter(m => m.contact.net).map(m => m.nameSnapshot);
            pendingTurnNote = {
                target: group.id,
                text: Social.groupForwardStance({ userName, groupName: group.name, platformName: pfName, subjectName: subject, subjectInGroup, faceHidden, posterKind, netNames, anon }) + forwardProvNote(prov, { faceHidden }),   // 照片来历（v27-G）
            };
            csNote.threadNotes[group.id] = {
                left: 4,
                text: Social.groupForwardAfter({ userName, groupName: group.name, platformName: pfName, subjectName: subject, subjectInGroup, posterKind, title: post.title || '', anon }),
            };
            try {
                Journal.log(chatId, {
                    kind: 'forward', who: members.map(m => m.nameSnapshot), venue: `group:${group.id}`,
                    text: `${userName} 把${pfName}上的一帖${post.title ? `《${cut(post.title, 30)}》` : ''}转进了群「${group.name}」${subjectInGroup ? `，照片里是群里的 ${subject}` : ''}`,
                });
            } catch (e) { console.warn('[smart-phone] 记事件', e); }
            currentApp = 'messages'; currentThread = group.id; currentMessagesSubTab = 'chats';
            await handleSendSMS(cut(`${say}\n${brief}`, 480), { keepNote: true, shown: say, forward });
            return;
        }
        pendingTurnNote = {
            target,
            text: Social.forwardStance({
                isSubject: target === subject, faceHidden, userName, womanName: target, subjectName: subject,
                isNetFriend: !!State.findContact(target)?.net, platformName: pfName, ownPost: !!post.selfPosted, posterKind, anon,
            }) + forwardProvNote(prov, { isSubject: target === subject, faceHidden }),   // 照片来历（v27-G）
        };
        // 之后接着聊的几回合：帖子里的事还作数（存在这个聊天的状态里，重开应用也在）
        csNote.threadNotes[target] = {
            left: 6,
            text: Social.forwardAfter({
                isSubject: target === subject, userName, womanName: target, subjectName: subject,
                platformName: pfName, ownPost: !!post.selfPosted, title: post.title || '', posterKind, anon,
            }),
        };
        try {
            Journal.log(chatId, {
                kind: 'forward', who: [target], venue: `sms:${target}`,
                text: `${userName} 把${pfName}上的一帖${post.title ? `《${cut(post.title, 30)}》` : ''}转给 ${target} 看${target === subject ? '（照片里的就是她）' : ''}`,
            });
        } catch (e) { console.warn('[smart-phone] 记事件', e); }
        State.activateChatThread(chatId, target);
        currentApp = 'messages'; currentThread = target; currentMessagesSubTab = 'chats';
        await handleSendSMS(cut(`${say}\n${brief}`, 480), { keepNote: true, shown: say, forward });
    });
}

// ── 把自己发的、让她发的帖子转到别的平台 ──
function openRepostModal(platform, postId) {
    if (document.getElementById('sp-repost-modal')) return;
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const post = findFeedPost(chatId, platform, postId);
    if (!post) return;
    const targets = ['moments', 'forum', 'xhs', 'dark'].filter(k => k !== platform);
    const byHer = !!post.commandedByUser && post.from !== 'user';
    // 匿名论坛上她发的那一帖，楼主是她小号的网名：转出去用她本人的号
    const author = byHer ? (platform === 'dark' ? (post.woman || posterOf(platform, post)) : posterOf(platform, post)) : '';
    const modal = document.createElement('div');
    modal.id = 'sp-repost-modal';
    modal.className = 'phone-forward-modal';
    modal.innerHTML = `
        <div class="phone-forward-card">
            <div class="phone-forward-header"><span>转发到别的平台</span><button type="button" class="phone-forward-close">${icon('close', 18)}</button></div>
            <div class="phone-forward-body">
                <div class="sp-show-post"><b>${escapeHtml(post.title || '')}</b><br>${escapeHtml(String(post.content || post.body || '').slice(0, 90))}${readPostImages(post).length ? `<br><small>带 ${readPostImages(post).length} 张图，原样带过去</small>` : ''}</div>
                <div class="pf-cmd-section-label">${byHer ? `这一帖是 ${escapeHtml(author)} 发的：转过去还是用她的号发（匿名论坛上用的是你的网名）` : '转到哪儿'}</div>
                <div class="pf-chip-row" id="sp-repost-to">${targets.map((k, i) => `<button type="button" class="pf-chip${i === 0 ? ' selected' : ''}" data-to="${k}">${escapeHtml(k === 'dark' ? getDarkMeta().name : PLATFORM_NAME[k])}</button>`).join('')}</div>
                <div class="pf-cmd-section-label">换一段配文（不写就用原来的）</div>
                <textarea id="sp-repost-text" class="pf-textarea" rows="3" maxlength="500"></textarea>
            </div>
            <div class="phone-forward-footer">
                <button type="button" class="phone-forward-cancel">取消</button>
                <button type="button" class="phone-forward-submit">转发</button>
            </div>
        </div>`;
    getModalContainer().appendChild(modal);
    const close = () => modal.remove();
    modal.querySelectorAll('.pf-chip').forEach(ch => ch.addEventListener('click', () => { modal.querySelectorAll('.pf-chip').forEach(c => c.classList.remove('selected')); ch.classList.add('selected'); }));
    modal.querySelector('.phone-forward-close').addEventListener('click', close);
    modal.querySelector('.phone-forward-cancel').addEventListener('click', close);
    modal.querySelector('.phone-forward-submit').addEventListener('click', async () => {
        const to = modal.querySelector('.pf-chip.selected')?.dataset.to || targets[0];
        const text = modal.querySelector('#sp-repost-text').value.trim();
        close();
        await repostTo({ chatId, from: platform, to, post, text, byHer, author });
    });
}

async function repostTo({ chatId, from, to, post, text, byHer, author }) {
    const ctx = getContext();
    const userName = ctx?.name1 || '我';
    // 图原样带过去：已经画出来的带地址（不重画），还没画的带标签
    const images = readPostImages(post).map(x => (/^<pic/i.test(String(x).trim()) ? (State.getPicUrl(chatId, x) || (typeof picUrlCache.get(x) === 'string' ? picUrlCache.get(x) : x)) : x)).slice(0, to === 'dark' ? DARK_SET_SIZE : 9);
    const title = post.title || '';
    const body = text || post.content || post.body || '';
    const note = post.photoNote || imageNote(chatId, readPostImages(post));
    const now = new Date();
    const date = `${now.getMonth() + 1}-${now.getDate()}`;
    const time = Protocol.nowHHMM();
    const go = (app) => { currentApp = app === 'dark' ? 'darkforum' : app; rerender(); };
    // 记进索引：转到匿名论坛的谁都不知道；她的帖用她的号转过去，她知道（转到朋友圈的熟人都看得到）。
    // 他自己的帖转到别处，下面 handleXxxSubmit 自己会记
    if (to === 'dark' || byHer) {
        try {
            Journal.log(chatId, {
                kind: 'repost', who: to === 'dark' ? [] : (to === 'moments' ? [author, '*'] : [author]), venue: `post:${from}:${post.id}`,
                text: `${userName} 把${byHer ? ` ${author} ` : '自己'}在${PLATFORM_NAME[from] || from}发的${title ? `《${Journal.clip(title, 30)}》` : '那一帖'}转到了${PLATFORM_NAME[to] || to}${to === 'dark' ? '（用他自己的网名发）' : '（还是用她的号发）'}`,
            });
        } catch (e) { console.warn('[smart-phone] 转帖没记进索引', e); }
    }
    if (to === 'dark') {
        const id = `dark_user_${Date.now()}`;
        const woman = post.woman || (byHer ? author : '') || Social.picAttr(readPostImages(post).find(x => /^<pic/i.test(x)) || picTagOfUrl(chatId, images[0]) || '', 'SUBJECT');
        const isNet = !!State.findContact(woman)?.net;
        darkPosts(chatId).push({
            id, kind: 'user', from: 'user', author: darkNick(chatId), title: title || body.slice(0, 20), content: body,
            woman: woman || '', mode: woman ? (isNet ? 'brag' : 'cuck') : '', showFace: true, photoNote: note, pic: null,
            images: images.length ? images : undefined, replies: [], time, date, stamp: ClockHook.stampNow(chatId), likes: 0,
        });
        State.save();
        setDarkView('detail', id);
        go('dark');
        await darkMoreReplies(id);
        return;
    }
    if (!byHer) {
        if (to === 'moments') { await handleMomentsSubmit({ content: body, images }); go('moments'); }
        else if (to === 'forum') { await handleForumSubmit({ title: title || body.slice(0, 18), content: body, board: '日常吧', images }); go('forum'); }
        else if (to === 'xhs') { await handleXhsSubmit({ title, body, tag: '日常', images }); go('xhs'); }
        return;
    }
    // 她发的帖：还是用她的号发到那边，下面的评论照"她发的帖"来
    const base = { from: author, commandedByUser: true, commandInstruction: post.commandInstruction || '', photoNote: note, pic: null, images: images.length ? images : undefined, time, date };
    if (to === 'moments') {
        const p = { ...base, id: `moment_fw_${Date.now()}`, authorName: author, content: body, location: null, likes: 0, likedByUser: false, comments: [] };
        State.appendMoments(chatId, [p]);
        momentsSetView('feed'); go('moments');
        const cast = feedCast(chatId, 8, author);
        if (cast.length && await generateMomentReplies(chatId, p.id, p, cast, ctx)) rerender();
    } else if (to === 'forum') {
        const p = { ...base, id: `tb_fw_${Date.now()}`, board: '日常吧', author, title: title || body.slice(0, 18), content: body, likes: 0, replies: [] };
        State.appendForum(chatId, [p]);
        forumSetView('detail', p.id); go('forum');
        if (await generatePostReplies(chatId, p.id, p, ctx)) rerender();
    } else if (to === 'xhs') {
        const p = { ...base, id: `xhs_fw_${Date.now()}`, user: author, title: title || body.slice(0, 20), body, tag: '日常', likes: Math.floor(Math.random() * 9000) + 500, likedByUser: false, comments: [] };
        State.appendXhs(chatId, [p]);
        xhsSetView('detail', p.id); go('xhs');
        if (await generateStrangerComments(chatId, p.id, ctx)) rerender();
    }
    toastr.success(`转到${PLATFORM_NAME[to]}了`);
    void userName;
}

// 小红书：在笔记下面评论（0.15.0 加的）
async function handleXhsComment(postId, text) {
    const cmtImages = commentImages.xhs.slice(0, 3);
    if (!postId || (!text && !cmtImages.length)) return;
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const userName = ctx?.name1 || '我';
    const post0 = State.findXhsPost(chatId, postId);
    if (!post0) return;
    const thread = (post0.comments || []).map(c => ({ name: c.user || c.from, content: c.text }));
    if (!Array.isArray(post0.comments)) post0.comments = [];
    post0.comments.push({ from: 'user', user: userName, text, time: Protocol.nowHHMM(), replyTo: null, ...(cmtImages.length ? { images: cmtImages } : {}) });
    commentImages.xhs = [];
    State.save();
    setFeedWaiting('xhs', postId, true);
    rerender();
    const isUser = post0.from === 'user';
    const authorName = isUser ? userName : (post0.user || post0.from || '博主');
    try {
        // 0.25 他叫博主（随机网友）发照片：先有这个人、有形象，照片备好（lib/comment-photo.js；不是的返回 null）
        const op = isUser ? null : await CommentPhoto.prepare({ platform: 'xhs', post: post0, text, chatId, userName, deps: commentPhotoDeps() });
        const fa = isUser ? { author: { name: authorName, isUser, profile: '' } } : feedAuthorFor(chatId, 'xhs', post0, authorName);
        const replies = await generateFeedReplies({
            platform: 'xhs', userName, userComment: text, thread, imageNote: imageNote(chatId, cmtImages),
            post: { title: post0.title || '', content: post0.body || '', photoNote: post0.photoNote || '' },
            ...fa, opPhoto: op?.note || '',
        });
        journalComment(chatId, 'xhs', post0, { authorName, isUser, text, replies });
        const post = State.findXhsPost(chatId, postId);
        if (replies.length && post) {
            post.comments.push(...replies.map((r, i) => ({
                from: r.author === authorName ? 'op' : 'stranger_' + i, user: r.author, text: r.content, replyTo: r.replyTo, isOp: r.author === authorName, time: r.time,
            })));
            State.save();
        } else if (!replies.length) {
            toastr.warning('这回没等到回复（看看手机 API 设置）');
        }
        if (op) CommentPhoto.finish({ op, chatId, post: State.findXhsPost(chatId, postId), userName, text });
    } finally {
        setFeedWaiting('xhs', postId, false);
        rerender();
    }
}

// ─────────────────────────────────────────────────────────────────────────
// XHS (小红书)
// ─────────────────────────────────────────────────────────────────────────

async function handleXhsSubmit({ title, body, tag, images = [] }) {
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    if (!images.length && composeImages.xhs.length) images = composeImages.xhs.slice(0, 9);
    composeImages.xhs = [];
    const userName = ctx?.name1 || '我';
    const time = Protocol.nowHHMM();
    const now = new Date();
    const dateStr = `${now.getMonth() + 1}-${now.getDate()}`;
    const post = {
        id: `xhs_user_${Date.now()}`,
        from: 'user',
        user: userName,
        title: title || (body || '').slice(0, 20) + ((body || '').length > 20 ? '...' : ''),
        body: body || '',
        tag,
        pic: null,
        images: images.length ? [...images] : undefined,
        photoNote: imageNote(chatId, images),
        likes: Math.floor(Math.random() * 90000) + 10000,
        likedByUser: false,
        comments: [],
        time,
        date: dateStr,
    };
    State.appendXhs(chatId, [post]);
    journalOwnPost(chatId, 'xhs', post);
    xhsSetView('detail', post.id);
    rerender();

    toastr.info('正在生成网友评论…');
    setTimeout(async () => {
        const ok = await generateStrangerComments(chatId, post.id, ctx);
        if (ok) {
            toastr.success('评论已更新');
            rerender();
        } else {
            toastr.warning('未生成评论（检查手机 API 配置）');
        }
    }, 500);
}

async function handleXhsClear() {
    const ctx = getContext();
    State.clearXhs(ctx.chatId || 'default');
    rerender();
    await handleXhsRefresh();
}

async function handleXhsRefresh() {
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    toastr.info('生成新帖子…');
    // v0.14.27 自动跟随当前激活世界书：filter stale + fallback 抽 lore
    const worldCtxEntries = await WB.getEffectiveWorldContextEntries(State.getWorldContext());
    const worldContextText = worldCtxEntries.length
        ? await WB.fetchWorldContextText(worldCtxEntries, { maxCharsPerEntry: 800 })
        : '';
    const posts = await generateFreshFeed(chatId, ctx, worldContextText);
    if (Regulars.notePostedAll(State.getChatState(chatId), posts, 'xhs')) State.save();   // 关注的人发了新帖（v27-F）
    if (posts.length) {
        toastr.success(`新增 ${posts.length} 条帖子`);
        rerender();
    } else {
        toastr.warning('生成失败（检查手机 API 配置）');
    }
}

// ─────────────────────────────────────────────────────────────────────────
// Settings handlers
// ─────────────────────────────────────────────────────────────────────────

async function handleImportContact(uid, bookName) {
    let e = null;
    if (bookName) e = await WB.getEntryByUidInBook(uid, bookName);
    if (!e) {
        const entries = await WB.getActiveWorldbookEntries();
        e = entries.find((x) => x.uid === uid);
    }
    if (!e) return toastr.warning('找不到该条目');
    const fresh = entryToContact(e);
    // v0.14.95 卡里有"画图·人名"条目时，外貌 tag 用那一条的"长相"栏
    const drawLook = await WB.getDrawLook(fresh.name, fresh.bookName);
    if (drawLook) fresh.anchor.prompt = drawLook;
    // Preserve existing anchor + merge sourceBook arrays (don't reset reference image / seed on re-import)
    const existing = State.findContact(fresh.name);
    // 自动读进来的人已经在通讯录里：不再走手动导入那一套（两边算内容指纹的办法不一样，会把她的形象当成过期的清掉）
    if (existing?.auto && (existing.sourceBook || []).includes(fresh.bookName)) {
        toastr.info(`${fresh.name} 已经在通讯录里了`);
        return;
    }
    if (existing) {
        const oldSb = Array.isArray(existing.sourceBook) ? existing.sourceBook : (existing.sourceBook ? [existing.sourceBook] : []);
        const newSb = Array.isArray(fresh.sourceBook) ? fresh.sourceBook : (fresh.sourceBook ? [fresh.sourceBook] : []);
        const mergedSb = [...new Set([...oldSb, ...newSb])];
        // v0.14.86 卡内容变更检测（hash 比对）→ 作废 sdPrompt + referenceImage（除非 locked）
        // 改卡 agent 改完 sdPrompt 相关内容后，user re-import 自动触发，不再需要手动 ✨
        const contentChanged = existing.sourceHash !== fresh.sourceHash;
        const existingAnchor = existing.anchor || {};
        let updatedAnchor;
        if (existingAnchor.locked) {
            // 锁定 → 全部保留
            updatedAnchor = { ...existingAnchor };
        } else {
            updatedAnchor = {
                ...existingAnchor,
                prompt: (fresh.anchor.prompt && fresh.anchor.prompt.trim()) || existingAnchor.prompt,
            };
            if (contentChanged) {
                // 内容变了 + 没锁 → 作废衍生品，触发 ✨ 重生
                if (updatedAnchor.sdPrompt) {
                    updatedAnchor.sdPrompt = null;
                    updatedAnchor.sdPromptStale = true;
                }
                State.clearRefImages(updatedAnchor);   // 各模型的人设图一起作废
            }
        }
        State.upsertContact({
            ...existing,
            rawContent: fresh.rawContent,
            note: fresh.note,
            bookName: fresh.bookName || existing.bookName,
            sourceBook: mergedSb,
            sourceHash: fresh.sourceHash,
            anchor: updatedAnchor,
        });
        const msgSuffix = existingAnchor.locked
            ? '锁定不变'
            : (contentChanged ? '已同步，旧的外貌 tag 和人设图作废，要重新生成' : '已同步');
        toastr.success(`已更新：${fresh.name}（${msgSuffix}）`);
    } else {
        State.upsertContact(fresh);
        toastr.success(`已导入：${fresh.name}`);
    }
    rerender();
}

/** 这张人设图还有没有哪个联系人在用（当前这份、别的模型下的、别的卡存的那份都算）。 */
function refImageInUse(url) {
    const hit = (a) => !!a && (a.referenceImage === url || Object.values(a.refs || {}).some(r => r?.image === url));
    return (State.load().contacts || []).some(c => hit(c.anchor) || Object.values(c.cards || {}).some(v => hit(v?.anchor)));
}

/**
 * 给一个人抽一张形象并记下来（不动界面）。返回图片地址。
 * 形象记在"画它的那个模型"名下：排队等的时候、画的时候用户换了模型，这张就不摆到眼前（切回那个模型还在）。
 * 画到一半换了模型会抛 err.modelSwitched = true 的错（那张被停掉了）。
 */
async function genRefCore(name) {
    const c = State.findContact(name);
    if (!c) throw new Error('通讯录里没有 ' + name);
    const first = !c.anchor?.referenceImage;     // 这个模型下头一回抽
    // 形象的图在电脑上被删了（State.markRefLost 记的）：种子和脸的配法还留着，照原样重画一张，画出来还是原来那个样子
    const lost = State.refIsLost(c.anchor);
    const same = !!c.anchor?.locked || lost;
    const keepLocked = !!c.anchor?.locked;
    const out = await window.smartImageGen.generateReferenceImage({
        characterName: name,
        anchorPrompt: c.anchor?.prompt || '',
        anchorSdPrompt: c.anchor?.sdPrompt || '',
        existingSeed: same ? c.anchor.seed : null,
        // 脸型五官按哪个数配：定下来的形象照原来的；头一回抽用 0——没有形象的时候帖子里画她就是按 0 配的脸，
        // 抽出来的形象跟那些图是同一张脸；有了形象再点"换一张"才换一张脸
        faceSalt: same ? (c.anchor.face ?? c.anchor.seed ?? null) : (first ? 0 : null),
    });
    const { imageUrl, seed } = out || {};
    if (!imageUrl) throw new Error('没有拿到图');
    imgProbe.delete(imageUrl);      // 新图可能跟删掉的那张同名，别再当它"已经删了"
    if (!c.anchor) c.anchor = {};
    const cur = State.load().imageGen.currentModel;
    const pm = out.phoneModel || cur;             // 轮到它画的那一刻手机里选的是哪个模型
    const shown = pm === cur;
    // 记在谁名下：动漫模型就是它自己；真人照片记在实际画她的那个真人模型名下
    const model = pm === 'real_auto' ? (out.model || 'real_auto') : pm;
    const replaced = c.anchor.refs?.[model]?.image || (shown ? c.anchor.referenceImage : '') || '';
    State.setRefImage(c.anchor, model, imageUrl, seed, { show: shown, face: out.faceSalt ?? null, locked: shown && keepLocked });
    State.save();
    // 被顶掉的那张从电脑上删掉（别处还在用同一张的不删）
    if (replaced && replaced !== imageUrl && !refImageInUse(replaced)) window.smartImageGen.deleteRefImage?.(replaced);
    if (!shown) { const err = new Error('画的时候换了画图模型'); err.modelSwitched = true; throw err; }
    return imageUrl;
}

// ── 一键抽形象：联系人页上列着的、还没有形象的人，一个接一个画 ──
let batchRefRun = null;   // { running, done, total, current, failed, stop }
function contactsPageShowing() {
    return currentApp === 'messages' && !currentThread && !!phoneRoot?.querySelector('.pp-list');
}
function paintBatchRefBar() {
    setBatchRef(batchRefRun?.running ? batchRefRun : null);
    const el = phoneRoot?.querySelector('#pp-batch-status');
    if (el && batchRefRun?.running) {
        el.textContent = `正在抽 ${batchRefRun.done + 1} / ${batchRefRun.total}：${batchRefRun.current}${batchRefRun.failed ? `（${batchRefRun.failed} 个没画出来）` : ''}`;
    }
}
/**
 * 一键抽形象。中途换了画图模型不停下（12-18 晚用户定的）：
 *   · 还没轮到的人，用换过以后的模型画；
 *   · 这一轮已经抽过的人和正在画的那一个：新模型下有形象的，摆上新模型的那张；没有的，排回队尾按新模型再抽。
 *     （旧模型下抽好的那些没丢，切回去还在；正在画的那张被停掉了。）
 */
async function handleBatchGenRef(mode = 'fill') {
    if (batchRefRun?.running) return;
    if (!window.smartImageGen?.generateReferenceImage) return toastr.warning('请先安装并启用 smart-image-gen 扩展');
    const reroll = mode === 'reroll';
    const title = reroll ? '全部换一张' : '一键抽形象';
    const hasImg = (n) => !!State.findContact(n)?.anchor?.referenceImage;
    const isLocked = (n) => !!State.findContact(n)?.anchor?.locked;
    // 联系人页上列着的人：这张卡的人，加这个聊天里网上认识的
    // fill：只画还没有形象的；reroll：有形象、没定下来的都换一张（定下来的不动——想连它们一起换，先点"全部解除"）
    const queue = listedPeople().filter((n) => (reroll ? hasImg(n) && !isLocked(n) : !hasImg(n)));
    if (!queue.length) return toastr.info(reroll ? '没有可以换的：有形象的人都定下来了（想换先点"全部解除"）' : '列着的人都有形象了');
    if (reroll) {
        const kept = State.lockedRefNames(listedPeople()).length;
        if (!confirm(`把没定下来的 ${queue.length} 个人的形象都换一张？\n\n原来那张会被新的顶掉${kept ? `；定下来的 ${kept} 人不动` : ''}。大约 ${Math.max(1, Math.round(queue.length * 13 / 60))} 分钟，中途能停。`)) return;
    }
    const redone = new Set();      // reroll：当前模型下这一轮已经换过的人
    const modelNow = () => State.load().imageGen.currentModel;
    let model = modelNow();
    const touched = new Set();      // 这一轮（当前模型下）动过的人
    batchRefRun = { running: true, done: 0, total: queue.length, current: queue[0], failed: 0, stop: false };
    setBatchRef(batchRefRun);
    rerender();
    let failedInRow = 0, ok = 0, why = '', switches = 0;
    for (;;) {
        if (batchRefRun.stop) { why = '已停下'; break; }
        if (modelNow() !== model) {
            // 换了模型：动过的人里，新模型下还没有形象的排回去
            model = modelNow();
            switches++;
            let back = 0;
            for (const n of touched) {
                const c = State.findContact(n);
                if (c && !c.anchor?.referenceImage && !queue.includes(n)) { queue.push(n); back++; }
            }
            touched.clear();
            batchRefRun.total = batchRefRun.done + queue.length;
            failedInRow = 0;
            redone.clear();
            toastr.info(`画图模型换了：后面的人用新模型抽${back ? `，前面抽过的 ${back} 人在新模型下还没有形象，排回队尾` : ''}`, title, { timeOut: 6000 });
            if (contactsPageShowing()) rerender();
        }
        const name = queue.shift();
        if (!name) break;
        batchRefRun.current = name;
        paintBatchRefBar();
        const c = State.findContact(name);
        // fill：这期间用户自己抽过的跳过；reroll：这期间定下来的、这一轮换过的跳过（没有形象的照样画）
        if (c && (reroll ? (!c.anchor?.locked && !redone.has(name)) : !c.anchor?.referenceImage)) {
            touched.add(name);
            try {
                const url = await genRefCore(name);
                redone.add(name);
                ok++; failedInRow = 0;
                // 只改这一行的头像和那一小块状态，不重画整页（用户可能正在往下翻）
                const row = phoneRoot?.querySelector(`.pp-row[data-name="${CSS.escape(name)}"]`);
                const av = row?.querySelector('.pp-head .pp-avatar');
                if (av) {
                    const img = document.createElement('img');
                    img.className = 'pp-avatar'; img.alt = ''; img.src = url;
                    av.replaceWith(img);
                    const nm = row.querySelector('.pp-name');
                    nm?.querySelector('.pp-state.pp-lost')?.remove();
                    if (nm && !nm.querySelector('.pp-state:not(.pp-net)')) nm.insertAdjacentHTML('beforeend', State.findContact(name)?.anchor?.locked ? '<span class="pp-state pp-ok">形象已定</span>' : '<span class="pp-state pp-try">形象待定</span>');
                }
            } catch (err) {
                // 点了"停止所有画图"：这个人回到没抽的样子（换一张的留着原来那张），这一轮到此为止
                if (err?.stopped) { why = '已停下'; break; }
                if (err?.modelSwitched || modelNow() !== model) {
                    // 画到一半换了模型：这个人不算没画出来，下一圈开头按新模型的情况决定排不排回去
                    continue;
                }
                console.error('[smart-phone] 一键抽形象：', name, err);
                batchRefRun.failed++; failedInRow++;
                if (failedInRow >= 3) { why = `连着 3 个没画出来（${String(err.message || err).slice(0, 80)}），先停下，看看电脑上的画图服务开着没有`; break; }
            }
        }
        batchRefRun.done++;
    }
    const failed = batchRefRun.failed;
    batchRefRun = null;
    setBatchRef(null);
    if (contactsPageShowing()) rerender();
    const msg = `抽好 ${ok} 人${failed ? `，${failed} 人没画出来` : ''}${switches ? `（中途换过 ${switches} 回模型，都按当时选的模型画）` : ''}${why ? '；' + why : ''}`;
    (why && !/已停下/.test(why) ? toastr.warning : toastr.success)(reroll ? msg.replace(/^抽好/, '换好') : msg, title, { timeOut: 8000 });
}

async function handleGenRef(name, btn) {
    const c = State.findContact(name);
    if (!c) return;
    if (!window.smartImageGen?.generateReferenceImage) {
        return toastr.warning('请先安装并启用 smart-image-gen 扩展');
    }
    // Show loading state
    const origText = btn?.textContent || '抽一张形象';
    if (btn) { btn.textContent = '正在画…'; btn.disabled = true; }

    try {
        try {
            await genRefCore(name);
        } catch (err) {
            if (!err?.modelSwitched) throw err;
            // 画到一半换了画图模型：新模型下她已经有形象就用那张，没有就按新模型再抽一张
            if (!State.findContact(name)?.anchor?.referenceImage) await genRefCore(name);
        }
        rerender();
        toastr.success(State.findContact(name)?.anchor?.locked ? `${name} 的形象照原样重画好了，还是定下来的` : `${name} 的形象抽好了，满意就点「就用这张」`);
    } catch (err) {
        if (btn) { btn.textContent = origText; btn.disabled = false; }
        if (err?.stopped) return;      // 点了"停止所有画图"：按钮回到没抽的样子，提示画图插件那边给了
        console.error(err);
        toastr.error(`${name} 的形象没画出来：${picErrorText(err)}。再点一次"抽一张形象"重试`);   // v28-U5 不摆 ComfyUI 的原文
    }
}

function handlePromptEdit(name, prompt) {
    const c = State.findContact(name);
    if (!c) return;
    if (!c.anchor) c.anchor = {};
    c.anchor.prompt = prompt;
    State.save();
}

// v0.14.28 extractVisualProfile / buildAppearanceFromProfile 已移到 lib/worldbook.js
// （供 entryToContact 在 import 时 + resyncContactsFromActiveBooks 检测变更时复用）
async function handleGenerateAppearance(name, btn) {
    const c = State.findContact(name);
    const rawContent = contactText(c);
    if (!rawContent) return toastr.warning('这个联系人没有世界书里的档案，没法提取外貌 tag');

    const origText = btn?.innerHTML || '';
    if (btn) { btn.textContent = '…'; btn.disabled = true; }

    try {
        // === Phase 2: 优先尝试【视觉档案】表（确定性 + 零 API 消耗）===
        const profile = WB.extractVisualProfile(rawContent);
        if (profile) {
            const { appearance, full } = WB.buildAppearanceFromProfile(profile);
            if (!c.anchor) c.anchor = {};
            c.anchor.prompt = appearance;
            c.anchor.sdPrompt = full;
            State.save();
            const inp = phoneRoot?.querySelector(`.phone-contact-anchor-edit[data-name="${CSS.escape(name)}"]`);
            if (inp) inp.value = appearance;
            console.log(`[smart-phone] handleGenerateAppearance: 视觉档案表命中（${Object.keys(profile).length} 字段），跳过 DeepSeek`);
            toastr.success(`已从【视觉档案】表提取（${Object.keys(profile).length} 字段，未消耗 API）`);
            if (btn) { btn.innerHTML = origText; btn.disabled = false; }
            return;
        }

        // === fallback: DeepSeek 散文解析路径（兼容老卡片）===
        const s = State.load();
        const cfg = s.api || {};
        if (!cfg.url || !cfg.key) {
            if (btn) { btn.innerHTML = origText; btn.disabled = false; }
            return toastr.warning('请先在「设置 → 手机 API」填写 URL 和 Key');
        }

        const resp = await fetch(`${cfg.url.replace(/\/+$/, '')}/chat/completions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${cfg.key}`,
            },
            body: JSON.stringify({
                model: cfg.model || 'deepseek-chat',
                messages: [
                    {
                        role: 'system',
                        content: `你是 SDXL / Danbooru tag 专家。把中文人设转成精准、紧凑的英文 booru tag。

**核心原则（违反 = 失败）**：
1. **总量控制**：APPEARANCE 严格在 **55-75 个 tag** 之间。SDXL token 上限 75 一段，超过会被切段稀释，过量 tag 反而互相打架，画质崩坏。
2. **不堆近义词**：每个特征**最多 2 个 tag**（1 主词 + 0-1 辅助）。要强调用加权 (tag:1.3)，**禁止**用 4-5 个近义词刷权重——模型会平均它们而不是叠加。
3. **不冲突**：不能同时写 "slender, curvy, voluptuous, hourglass" 这种互相矛盾的体型词，挑 1-2 个最准的。
4. **从原文出发**：原文没写就按世界观推断 1 个准确选项，**不要给 N 选 1 让模型猜**。

**严格输出格式**（只输出两行，无前后缀）：
APPEARANCE: [55-75 个英文 booru tag，逗号分隔]
FULL: [质量词前缀 + APPEARANCE 内容；禁场景/光照/构图/视角/画风词]

**FULL 内容白名单**（只能这两段）：
- 质量词前缀：masterpiece, best quality, highres, absurdres, intricate details
- APPEARANCE 全部 tag

**FULL 黑名单**（出现一个 = 不合格）：
- 背景：simple background / white background / studio / outdoor / indoor / scenery
- 光照：studio lighting / soft lighting / cinematic lighting / natural lighting
- 构图：upper body portrait / full body / looking at viewer / from above / close-up / 1girl / solo
- 画风：photorealistic / hyperrealistic / anime style / illustration / detailed skin / depth of field / sharp focus
- 理由：这些由帖子场景动态注入；FULL 只描人物本身，不锁场景/画风。

**七维度精简清单**（每维 N 个 tag，**严格遵守**）：

| 维度 | tag 数 | 写法 |
|------|--------|------|
| 1. 发型 | 5-8 | 1 颜色（加权 1.3）+ 1 长度 + 1 质感 + 1 造型 + 1-2 装饰 |
| 2. 眼睛 | 4-6 | 1 颜色（加权 1.3）+ 1 形状 + 1-2 修饰（long eyelashes 等）|
| 3. 肤色 | 2-3 | 1 主色（fair/pale/tan/dark skin）+ 1 强化（porcelain/smooth/healthy） |
| 4. 身材 | 12-18 | 1 身高 + 1 体型 + 胸（加权 1.3，1-2 词）+ 1 腰 + 1 臀 + 2-3 腿（**重点**）+ 1-2 其它 |
| 5. 脸型 | 4-6 | 1 脸型 + 1 颧骨/下巴 + 1 鼻 + 1 唇 + 1-2 妆 |
| 6. 服装 | 5-8 | 1 大类（hanfu/school uniform/business suit）+ 2-3 款式细节 + 1 材质 + 1-2 配饰 |
| 7. 气质/年龄 | 3-5 | 1 年龄 + 1 种族 + 1-2 气质 |

**身材腿型重点（用户特别要求）**：长腿/美腿务必写到，但精简：
- 长腿：long legs（可加权 1.2）
- 大腿（按设定选）：thick thighs / thigh gap / slim thighs（**只选一个**）
- 美感：beautiful legs（够了，不要再堆 smooth/shapely/model 等）

**加权规则**：
- 加权用 (tag:1.3)，**最多 4 个加权 tag**（建议：发色、眼睛、胸、长腿）
- 加权值范围 1.1-1.4，超出会过度
- **不**用近义词链刷权重（这是新手错误，效果反而差）

**Danbooru 标准**：只用标准 booru tag，禁止中式描述（"jade-like skin"/"gentle gaze"/"phoenix crown"）。原文没写就按世界观给 1 个最合理选项。

**禁止内容**：武器、职业技能、故事背景、心理性格词（"温柔/冷漠/坚强"）、动作动词、bgm。`,
                    },
                    {
                        role: 'user',
                        content: `示例 1 — 古风修仙女主（紫发凤眼大胸贵妃气质，肤色白皙，穿汉服丝绸）：

APPEARANCE: (dark purple hair:1.3), waist-length hair, silky hair, hair bun, jeweled hair ornament, hair stick, (purple eyes:1.3), almond eyes, long eyelashes, eyeliner, fair skin, porcelain skin, oval face, high cheekbones, delicate nose, thin lips, light makeup, tall female, hourglass figure, (huge breasts:1.3), narrow waist, wide hips, thick thighs, (long legs:1.2), beautiful legs, visible collarbones, hanfu, silk robes, wide sleeves, embroidered pattern, sash, jade pendant, mature female, east asian, elegant, regal
FULL: masterpiece, best quality, highres, absurdres, intricate details, (dark purple hair:1.3), waist-length hair, silky hair, hair bun, jeweled hair ornament, hair stick, (purple eyes:1.3), almond eyes, long eyelashes, eyeliner, fair skin, porcelain skin, oval face, high cheekbones, delicate nose, thin lips, light makeup, tall female, hourglass figure, (huge breasts:1.3), narrow waist, wide hips, thick thighs, (long legs:1.2), beautiful legs, visible collarbones, hanfu, silk robes, wide sleeves, embroidered pattern, sash, jade pendant, mature female, east asian, elegant, regal

示例 2 — 现代年轻女学生（浅紫长发凤眼活泼巨乳，肤色白嫩，穿校服）：

APPEARANCE: (lavender hair:1.3), long hair, wavy hair, side-swept hair, hair ribbon, (purple eyes:1.2), phoenix eyes, long eyelashes, sparkling eyes, fair skin, smooth skin, oval face, delicate nose, parted lips, lip gloss, blush, young adult, hourglass figure, (huge breasts:1.3), narrow waist, wide hips, thigh gap, (long legs:1.2), beautiful legs, visible collarbones, school uniform, sailor uniform, pleated skirt, neckerchief, knee-high socks, blazer, teen, east asian, cheerful, charming
FULL: masterpiece, best quality, highres, absurdres, intricate details, (lavender hair:1.3), long hair, wavy hair, side-swept hair, hair ribbon, (purple eyes:1.2), phoenix eyes, long eyelashes, sparkling eyes, fair skin, smooth skin, oval face, delicate nose, parted lips, lip gloss, blush, young adult, hourglass figure, (huge breasts:1.3), narrow waist, wide hips, thigh gap, (long legs:1.2), beautiful legs, visible collarbones, school uniform, sailor uniform, pleated skirt, neckerchief, knee-high socks, blazer, teen, east asian, cheerful, charming

—— 现在轮到你 ——

角色设定（中文）：

${rawContent}

按示例风格输出 APPEARANCE 和 FULL 两段：
- 总数 **55-75 个 tag**（数过，不能超 75）
- 每个特征 **1-2 个 tag**，**禁止**近义词链
- 加权 (tag:1.3) **最多 4 个**，建议加在：发色、眼睛颜色、胸、长腿
- 七维度都要覆盖（发型/眼睛/肤色/身材-腿/脸/服装/气质），但每维严格按上面的 tag 数表
- 原文没说的按世界观推断 1 个最准的，**不要 N 选 1**
- 体型词不冲突（不能同时 slender + curvy + voluptuous，挑 1 个最准的）`,
                    },
                ],
                temperature: 0.7,
                max_tokens: 32000,
            }),
        });

        if (!resp.ok) {
            const errBody = await resp.text().catch(() => '');
            throw new Error(`API ${resp.status}${errBody ? ': ' + errBody.slice(0, 120) : ''}`);
        }

        const data = await resp.json();
        console.log('[smart-phone] appearance API raw:', JSON.stringify(data).slice(0, 800));
        const msg = data?.choices?.[0]?.message || {};
        const finishReason = data?.choices?.[0]?.finish_reason || '';
        // DeepSeek-R1 puts reasoning in reasoning_content; content may be empty
        let result = (msg.content || msg.reasoning_content || '').trim();

        // Strip <think> / <thinking> blocks (DeepSeek-R1 etc.)
        result = result.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').trim();
        result = result.replace(/<think(?:ing)?>[\s\S]*$/gi, '').trim();
        // Strip leading non-tag characters (e.g. "以下是..." preamble)
        result = result.replace(/^[^a-zA-Z1-9(]+/, '').trim();

        if (!result) {
            throw new Error(`模型返回空内容 (finish_reason=${finishReason || '?'}) — 可能触发内容过滤，建议用 deepseek-chat`);
        }

        // Parse APPEARANCE / FULL sections
        const appearanceMatch = result.match(/APPEARANCE:\s*(.+?)(?=\nFULL:|$)/is);
        const fullMatch = result.match(/FULL:\s*(.+?)$/is);
        const appearanceTags = (appearanceMatch?.[1] || result).trim().replace(/^[^a-zA-Z1-9(]+/, '').trim();
        const fullPrompt = (fullMatch?.[1] || '').trim();

        if (!c.anchor) c.anchor = {};
        c.anchor.prompt = appearanceTags;
        if (fullPrompt) c.anchor.sdPrompt = fullPrompt;
        State.save();

        // Patch DOM directly — rerender would reset button text
        const inp = phoneRoot?.querySelector(`.phone-contact-anchor-edit[data-name="${CSS.escape(name)}"]`);
        if (inp) inp.value = appearanceTags;

        toastr.success(`外貌 tags 已生成${fullPrompt ? '（含完整 SD prompt）' : ''}，可手动微调后点「生成参考图」`);
    } catch (err) {
        console.error('[smart-phone] generateAppearance:', err);
        toastr.error(`生成失败: ${err.message || err}`);
    } finally {
        if (btn) { btn.innerHTML = origText; btn.disabled = false; }
    }
}

function handleLockRef(name) {
    const c = State.findContact(name);
    if (!c?.anchor) return;
    State.setRefLocked(c.anchor, !c.anchor.locked);
    State.save();
    rerender();
    toastr.info(c.anchor.locked ? `${name} 的形象定下来了` : '解除了，可以重新抽');
}

/** 联系人页上现在列着的人（这张卡的人 + 这个聊天里网上认识的）。 */
function listedPeople() {
    const s = State.load();
    const listed = s.worldbook?.showAllContacts ? s.contacts : partitionContacts(s.contacts, getActiveBookNames()).visible;
    const chatId = getContext().chatId || 'default';
    return [...new Set([...listed.filter(c => !c.net), ...s.contacts.filter(c => c.net && c.netChat === chatId)].map(c => c.name))];
}
/** 一键解除：列着的人里，现在这个模型下定下来的形象全部解除，图不动；别的模型下定的不动（每个模型各管各的）。 */
function handleUnlockAllRefs() {
    const names = State.lockedRefNames(listedPeople());
    if (!names.length) return toastr.info('列着的人里没有定下来的形象');
    if (!confirm(`把 ${names.length} 个人定下来的形象全部解除？\n\n图都留着，只是可以重新抽了。只解除现在这个画图模型下的，别的模型下定的不动。`)) return;
    const n = State.unlockAllRefs(names);
    rerender();
    toastr.success(`解除了 ${n} 个人的形象。想换哪个点开她"换一张"，想全换点上面的"全部换一张"`, '', { timeOut: 7000 });
}

/**
 * 一键定下来：列着的人里眼前有形象、还没定下来的，都把眼前这张定下来。没有形象的人不动（先去抽）。
 * 要问一句：定下来以后再点"全部解除"，原来单独定的和这回一起定的会一块儿解除，回不到"只定了那几个"。
 */
function handleLockAllRefs() {
    if (batchRefRun?.running) return toastr.info('正在抽形象，等它画完或者停下再定');
    const listed = listedPeople();
    const names = State.looseRefNames(listed);
    if (!names.length) return toastr.info('列着的人里没有还没定下来的形象');
    const noImg = listed.filter(n => !State.findContact(n)?.anchor?.referenceImage).length;
    if (!confirm(`把 ${names.length} 个人眼前这张形象都定下来？\n\n定下来以后"换一张""全部换一张"都不动它们，想改再解除${noImg ? `；还没有形象的 ${noImg} 人不动` : ''}。`)) return;
    const n = State.lockAllRefs(names);
    rerender();
    toastr.success(`${n} 个人的形象定下来了。想换哪个点开她"解除"，想全放开点"全部解除"`, '', { timeOut: 7000 });
}

function handleRemoveContact(name) {
    const c = State.findContact(name);
    const s = State.load();
    if (c?.net) {
        if (!confirm(`删掉网友 ${name}？跟 TA 的聊天记录也一起删。`)) return;
        State.deactivateChatThread(c.netChat || getContext().chatId || 'default', name);
        State.removeContact(name);
        window.smartImageGen?.refreshNetAnchors?.();
        rerender();
        return;
    }
    if (c?.auto && s.worldbook?.autoLink !== false) {
        if (!confirm(`把 ${name} 从手机里拿掉？\n\n在这张卡里，她不会再出现在通讯录、朋友圈和论坛里；她的形象也会删掉。\n以后想找回来：设置 → 这张卡 → 都找回来。`)) return;
        if (!s.worldbook) s.worldbook = {};
        const book = c.cardOf || c.bookName || WB.getActiveBookNames()[0] || '';
        s.worldbook.hiddenPeople = [...new Set([...(s.worldbook.hiddenPeople || []), hideKey(book, name)])];
        // 别的卡里还有同名的人：只去掉这张卡的那一份，把别的卡存着的那份摆上来
        const others = Object.keys(c.cards || {});
        if (others.length) {
            const next = others[0];
            Object.assign(c, c.cards[next]);
            delete c.cards[next];
            c.cardOf = next;
            c.bookName = next;
            c.sourceBook = (Array.isArray(c.sourceBook) ? c.sourceBook : []).filter(b => b !== book);
            State.save();
            rerender();
            return;
        }
    } else if (!confirm(`移除联系人 ${name}?`)) return;
    State.removeContact(name);
    rerender();
}
function handleRestoreHiddenPeople() {
    const s = State.load();
    if (!s.worldbook) s.worldbook = {};
    // 只找回这张卡拿掉的人；别的卡拿掉的留着
    const active = new Set(WB.getActiveBookNames());
    s.worldbook.hiddenPeople = (s.worldbook.hiddenPeople || []).filter((k) => {
        const i = String(k).lastIndexOf('@@');
        return i >= 0 && !active.has(String(k).slice(i + 2));
    });
    State.save();
    autoLinkPeople().then((r) => { toastr.success(r?.added || r?.changed ? '找回来了' : '没有要找回的人'); rerender(); });
}
function handleAutoLinkToggle(on) {
    const s = State.load();
    if (!s.worldbook) s.worldbook = {};
    s.worldbook.autoLink = !!on;
    State.save();
    if (on) autoLinkAndRefresh(); else rerender();
}

// ─────────────────────────────────────────────────────────────────────────
// World-book scoped contacts (v0.10.4) — handlers + modals
// ─────────────────────────────────────────────────────────────────────────

function handleShowAllContactsToggle(checked) {
    setShowAllContactsFlag(checked);
    // 联系人页、发帖选人读的是存下来的这一项（原来只改了内存里的标记，联系人页的勾选不起作用）
    const st = State.load();
    if (!st.worldbook) st.worldbook = {};
    st.worldbook.showAllContacts = !!checked;
    State.save();
    rerender();
}

// v0.14.86 重置图片 URL（移动端友好替代 F12 控制台脚本）
// 清空：所有 chat 的 picUrls + 所有 resolvedFromPic=true 的 post.images
// 不清：anchor.referenceImage（用户人设图保留）
// v0.14.96 清图片地址的本体拆出来，给 smart-image-gen 的"一键清图"也用（它负责删电脑上的文件，这里负责把记着的地址清掉）
function resetPicCaches({ refs = false } = {}) {
    const s = State.load();
    let picUrlsCleared = 0, postsImagesCleared = 0, refsCleared = 0;
    // 用户自己选进帖子、评论里的图（存的是地址）：知道当初哪个标签画的就换回标签，再打开时重画；不知道的拿掉。
    // 这一步要在下面清"标签 → 地址"之前做，它靠那张表认标签
    const user = State.forgetImageUrls(State.isComfyViewUrl);
    picUrlsCleared += user.pics;
    postsImagesCleared += user.posts + user.swapped + user.dropped;
    if (refs) {
        // "全部清掉"：每个人各个模型下的形象都清空，定下来的也解除
        for (const c of (s.contacts || [])) {
            let had = State.clearRefImages(c.anchor);
            for (const other of Object.values(c.cards || {})) if (State.clearRefImages(other?.anchor)) had = true;
            if (had) refsCleared++;
        }
    }
    for (const cs of Object.values(s.chats || {})) {
        if (cs.picUrls) {
            picUrlsCleared += Object.keys(cs.picUrls).length;
            cs.picUrls = {};
        }
        for (const arr of [cs.xhs, cs.moments, cs.forum, cs.darkForum]) {
            if (!Array.isArray(arr)) continue;
            for (const p of arr) {
                if (p.resolvedFromPic) {
                    delete p.images;
                    delete p.resolvedFromPic;
                    postsImagesCleared++;
                }
            }
        }
    }
    picUrlCache.clear(); // 内存缓存同步清
    imgProbe.clear();
    State.save();
    rerender();
    return { pics: picUrlsCleared, posts: postsImagesCleared, refs: refsCleared };
}

async function handleResetPicUrls() {
    // 装了 smart-image-gen 就走它的一键清图：电脑上 ComfyUI 出的图文件也一起删（它自己会弹确认）
    if (typeof window.smartImageGen?.cleanupGenerated === 'function') {
        await window.smartImageGen.cleanupGenerated();
        return;
    }
    if (!confirm('确认清掉所有图片 URL 缓存？\n\n- chat 历史的图会变成 shimmer / 待重生\n- feed 帖（朋友圈/小红书/论坛）自动写回的图会还原成 pic prompt 占位\n- 人设图保留不动\n\n清空后用户用到该联系人 / feed 时会自动重生。')) return;
    const r = resetPicCaches();
    toastr.success(`清掉 ${r.pics} 条 picUrls + ${r.posts} 条 feed posts`);
}

// 全部清掉：聊天和帖子里的图、每个人的形象都清；装了画图插件的话电脑上的文件也一起删
async function handleResetAllImages() {
    if (typeof window.smartImageGen?.cleanupGenerated === 'function') {
        await window.smartImageGen.cleanupGenerated({ refs: true });   // 它自己弹确认，回头调这边的 resetPicCaches({refs:true})
        return;
    }
    if (!confirm('全部清掉，确认？\n\n· 短信、群聊、朋友圈、论坛、小红书里的图：清掉，再打开时重新画\n· 每个人的形象（定下来的也算）：清空，头像变回一个字，要重新抽\n\n画图插件没开着，电脑上的图片文件这回删不了。')) return;
    const r = resetPicCaches({ refs: true });
    toastr.success(`清了 ${r.pics + r.posts} 处图、${r.refs} 个人的形象`);
}

// Returns the union of all worldbook names that have ever been used by:
// - currently active books, contacts' sourceBook entries, world-context entries
// Used to populate world-book selector lists in modals.
function getKnownBookNames() {
    const set = new Set(getActiveBookNames());
    const s = State.load();
    for (const c of (s.contacts || [])) {
        const sb = Array.isArray(c.sourceBook) ? c.sourceBook : (c.sourceBook ? [c.sourceBook] : []);
        for (const b of sb) if (b) set.add(b);
        if (c.bookName) set.add(c.bookName);
    }
    for (const w of (s.worldContext || [])) {
        if (w.bookName) set.add(w.bookName);
    }
    return [...set];
}

// Modal opener — generic helper used by all v0.10.4 modals
function openContactsModal(title, bodyHtml, footerHtml) {
    if (document.getElementById('phone-contacts-modal')) return null;
    const modal = document.createElement('div');
    modal.id = 'phone-contacts-modal';
    modal.className = 'phone-forward-modal';
    modal.innerHTML = `
        <div class="phone-forward-card">
            <div class="phone-forward-header">
                <span>${escapeHtml(title)}</span>
                <button type="button" class="phone-forward-close" title="关闭">${icon('close', 18)}</button>
            </div>
            <div class="phone-forward-body">${bodyHtml}</div>
            <div class="phone-forward-footer">${footerHtml}</div>
        </div>
    `;
    (phoneRoot || document.body).appendChild(modal);
    modal.querySelector('.phone-forward-close')?.addEventListener('click', () => modal.remove());
    return modal;
}

// Batch-assign orphan contacts to worldbooks
function openBatchAssignOrphansModal() {
    const s = State.load();
    const { orphans } = partitionContacts(s.contacts, getActiveBookNames());
    if (orphans.length === 0) { toastr.info('没有未归属的联系人'); return; }
    const knownBooks = getKnownBookNames();
    if (knownBooks.length === 0) { toastr.warning('没有已知的世界书 — 先激活一本世界书'); return; }

    const rows = renderGrouped(groupContacts(orphans), (c) => `
        <div class="phone-orphan-row" data-name="${escapeHtml(c.name)}">
            <input type="checkbox" class="phone-orphan-check" data-name="${escapeHtml(c.name)}">
            <span class="phone-orphan-name">${escapeHtml(c.name)}</span>
            <select class="phone-orphan-select phone-select" data-name="${escapeHtml(c.name)}">
                <option value="">-- 不分配 --</option>
                ${knownBooks.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('')}
            </select>
        </div>
    `, { scope: 'orphans', selectAll: true });

    const body = `
        <p class="phone-settings-hint">勾选并选目的地世界书，可逐条不同选择，也可批量统一分配。</p>
        <div class="phone-modal-bulk-bar">
            <button type="button" id="phone-orphan-select-all" class="phone-btn">全选</button>
            <button type="button" id="phone-orphan-select-none" class="phone-btn">全不选</button>
            <span class="phone-modal-bulk-count" id="phone-orphan-checked-count">已勾选 0 / ${orphans.length}</span>
        </div>
        <div class="phone-orphan-list">${rows}</div>
        <div class="phone-orphan-batch">
            <label>批量统一：</label>
            <select id="phone-orphan-batch-select" class="phone-select">
                <option value="">-- 选择世界书 --</option>
                ${knownBooks.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('')}
            </select>
            <button id="phone-orphan-batch-apply" class="phone-btn">应用到已勾选</button>
        </div>
    `;
    const footer = `
        <button type="button" class="phone-forward-cancel">取消</button>
        <button type="button" class="phone-forward-submit" id="phone-orphan-save">保存</button>
    `;
    const modal = openContactsModal('批量分配未归属联系人', body, footer);
    if (!modal) return;

    // v0.14.88 全选 / 全不选
    const updateCheckedCount = () => {
        const n = modal.querySelectorAll('.phone-orphan-check:checked').length;
        const total = orphans.length;
        const el = modal.querySelector('#phone-orphan-checked-count');
        if (el) el.textContent = `已勾选 ${n} / ${total}`;
    };
    modal.querySelector('#phone-orphan-select-all')?.addEventListener('click', () => {
        modal.querySelectorAll('.phone-orphan-check').forEach((cb) => { cb.checked = true; });
        updateCheckedCount();
    });
    modal.querySelector('#phone-orphan-select-none')?.addEventListener('click', () => {
        modal.querySelectorAll('.phone-orphan-check').forEach((cb) => { cb.checked = false; });
        updateCheckedCount();
    });
    modal.querySelectorAll('.phone-orphan-check').forEach((cb) => {
        cb.addEventListener('change', updateCheckedCount);
    });

    modal.querySelector('#phone-orphan-batch-apply')?.addEventListener('click', () => {
        const target = modal.querySelector('#phone-orphan-batch-select')?.value || '';
        if (!target) { toastr.warning('先选目标世界书'); return; }
        modal.querySelectorAll('.phone-orphan-check:checked').forEach((cb) => {
            const name = cb.dataset.name;
            const sel = modal.querySelector(`.phone-orphan-select[data-name="${CSS.escape(name)}"]`);
            if (sel) sel.value = target;
        });
    });

    modal.querySelector('.phone-forward-cancel')?.addEventListener('click', () => modal.remove());
    modal.querySelector('#phone-orphan-save')?.addEventListener('click', () => {
        const updates = [];
        modal.querySelectorAll('.phone-orphan-select').forEach((sel) => {
            const name = sel.dataset.name;
            const book = sel.value;
            if (book) updates.push({ name, book });
        });
        if (updates.length === 0) { toastr.info('未选择任何分配'); return; }
        const sNow = State.load();
        for (const u of updates) {
            const c = sNow.contacts.find((x) => x.name === u.name);
            if (!c) continue;
            const sb = Array.isArray(c.sourceBook) ? c.sourceBook : [];
            if (!sb.includes(u.book)) sb.push(u.book);
            c.sourceBook = sb;
            if (!c.bookName) c.bookName = u.book;
        }
        State.save();
        modal.remove();
        toastr.success(`已分配 ${updates.length} 个联系人`);
        rerender();
    });
}

// Delete all orphans (confirmed)
function handleDeleteAllOrphans() {
    const s = State.load();
    const { orphans } = partitionContacts(s.contacts, getActiveBookNames());
    if (orphans.length === 0) { toastr.info('没有未归属的联系人'); return; }
    if (!confirm(`确认删除全部 ${orphans.length} 个未归属联系人？\n此操作不可撤销，所有 anchor / 参考图都会丢失。`)) return;
    const orphanNames = new Set(orphans.map((c) => c.name));
    s.contacts = s.contacts.filter((c) => !orphanNames.has(c.name));
    State.save();
    toastr.success(`已删除 ${orphanNames.size} 个未归属联系人`);
    rerender();
}

// v0.14.25 chat-state 孤儿清理 modal
function openCleanupOrphanChatStatesModal() {
    const ctx = getContext();
    const currentChatId = ctx?.chatId || '';
    const list = State.listAllChatStates();
    if (list.length === 0) { toastr.info('没有任何 chat state 数据'); return; }

    const fmtSize = (n) => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(2)} MB`;
    const totalBytes = list.reduce((a, x) => a + x.sizeBytes, 0);

    const rows = list.map((x) => {
        const isCurrent = x.chatId === currentChatId;
        const summary = `联系人 ${x.activeContacts} / 私聊 ${x.threadCount}（${x.messageCount} 条）/ 群聊 ${x.groupThreadCount}（${x.groupMessageCount} 条）/ 朋友圈 ${x.momentsCount} / 论坛 ${x.forumCount} / 小红书 ${x.xhsCount}`;
        return `
        <div class="phone-orphan-row" style="display:flex; align-items:flex-start; gap:8px; padding:6px 0; border-bottom:1px solid var(--SmartThemeBorderColor,#444);">
            <input type="checkbox" class="phone-cleanup-check" data-cid="${escapeHtml(x.chatId)}" ${isCurrent ? 'disabled' : ''}>
            <div style="flex:1; min-width:0;">
                <div style="font-weight:bold; word-break:break-all;">${escapeHtml(x.chatId)}${isCurrent ? ' <span style="color:#4a9;">（当前 chat）</span>' : ''}</div>
                <div style="font-size:11px; color:var(--SmartThemeQuoteColor,#888); margin-top:2px;">${escapeHtml(summary)}</div>
                <div style="font-size:11px; color:var(--SmartThemeQuoteColor,#888);">体积：${fmtSize(x.sizeBytes)}</div>
            </div>
        </div>`;
    }).join('');

    const body = `
        <p class="phone-settings-hint">
            共 ${list.length} 个 chat state，总体积 ${fmtSize(totalBytes)}。当前 chat 不能勾选（防误删）。<br>
            <strong>注意</strong>：本插件无法判断哪个 chat 是被酒馆删卡产生的孤儿——你**必须自己识别**哪些 chatId 已经不再用。删除后**不可恢复**（联系人/消息/朋友圈/论坛/小红书全删）。
        </p>
        <div style="margin:8px 0;">
            <button type="button" id="phone-cleanup-select-all" class="phone-btn">全选可删项</button>
            <button type="button" id="phone-cleanup-unselect-all" class="phone-btn">全不选</button>
        </div>
        <div style="max-height:50vh; overflow-y:auto;">${rows}</div>
    `;
    const footer = `
        <button type="button" class="phone-forward-cancel">取消</button>
        <button type="button" class="phone-forward-submit phone-btn-danger" id="phone-cleanup-confirm">删除已选</button>
    `;
    const modal = openContactsModal('清理聊天存档', body, footer);
    if (!modal) return;

    modal.querySelector('#phone-cleanup-select-all')?.addEventListener('click', () => {
        modal.querySelectorAll('.phone-cleanup-check:not([disabled])').forEach((cb) => cb.checked = true);
    });
    modal.querySelector('#phone-cleanup-unselect-all')?.addEventListener('click', () => {
        modal.querySelectorAll('.phone-cleanup-check').forEach((cb) => cb.checked = false);
    });
    modal.querySelector('.phone-forward-cancel')?.addEventListener('click', () => modal.remove());
    modal.querySelector('#phone-cleanup-confirm')?.addEventListener('click', () => {
        const ids = [...modal.querySelectorAll('.phone-cleanup-check:checked')].map(cb => cb.dataset.cid);
        if (ids.length === 0) { toastr.info('未选任何项'); return; }
        if (!confirm(`确认删除 ${ids.length} 个 chat state？此操作不可恢复。`)) return;
        const removed = State.purgeChatStates(ids);
        toastr.success(`已删除 ${removed} 个 chat state`);
        modal.remove();
        rerender();
    });
}

// Cross-world import: select contacts from inactive worlds → add active worlds to their sourceBook
function openImportFromOtherWorldModal() {
    const activeBooks = getActiveBookNames();
    if (activeBooks.length === 0) { toastr.warning('当前没有激活的世界书'); return; }
    const s = State.load();
    const activeSet = new Set(activeBooks);
    // Candidates: contacts that DON'T overlap with any active book (i.e. live in some other world)
    const candidates = (s.contacts || []).filter((c) => {
        const sb = Array.isArray(c.sourceBook) ? c.sourceBook : (c.sourceBook ? [c.sourceBook] : []);
        if (sb.length === 0) return false; // orphans handled via batch-assign banner
        return !sb.some((b) => activeSet.has(b));
    });
    if (candidates.length === 0) { toastr.info('其他世界没有可引入的联系人'); return; }

    const rows = renderGrouped(groupContacts(candidates), (c) => {
        const sb = Array.isArray(c.sourceBook) ? c.sourceBook : (c.sourceBook ? [c.sourceBook] : []);
        return `
        <label class="phone-cw-row">
            <input type="checkbox" class="phone-cw-check" data-name="${escapeHtml(c.name)}">
            <span class="phone-cw-name">${escapeHtml(c.name)}</span>
            <span class="phone-cw-source">${icon('book', 13)} ${escapeHtml(sb.join(' / '))}</span>
        </label>`;
    }, { scope: 'import-other', selectAll: true });

    const body = `
        <p class="phone-settings-hint">勾选要引入到当前世界（${escapeHtml(activeBooks.join(' / '))}）的联系人。anchor 数据共享，不会重新生成。</p>
        <div class="phone-modal-bulk-bar">
            <button type="button" id="phone-cw-select-all" class="phone-btn">全选</button>
            <button type="button" id="phone-cw-select-none" class="phone-btn">全不选</button>
            <span class="phone-modal-bulk-count" id="phone-cw-checked-count">已勾选 0 / ${candidates.length}</span>
        </div>
        <div class="phone-cw-list">${rows}</div>
    `;
    const footer = `
        <button type="button" class="phone-forward-cancel">取消</button>
        <button type="button" class="phone-forward-submit" id="phone-cw-import">引入选中</button>
    `;
    const modal = openContactsModal('从其他世界引入联系人', body, footer);
    if (!modal) return;

    // v0.14.88 全选 / 全不选
    const updateCheckedCount = () => {
        const n = modal.querySelectorAll('.phone-cw-check:checked').length;
        const total = candidates.length;
        const el = modal.querySelector('#phone-cw-checked-count');
        if (el) el.textContent = `已勾选 ${n} / ${total}`;
    };
    modal.querySelector('#phone-cw-select-all')?.addEventListener('click', () => {
        modal.querySelectorAll('.phone-cw-check').forEach((cb) => { cb.checked = true; });
        updateCheckedCount();
    });
    modal.querySelector('#phone-cw-select-none')?.addEventListener('click', () => {
        modal.querySelectorAll('.phone-cw-check').forEach((cb) => { cb.checked = false; });
        updateCheckedCount();
    });
    modal.querySelectorAll('.phone-cw-check').forEach((cb) => {
        cb.addEventListener('change', updateCheckedCount);
    });

    modal.querySelector('.phone-forward-cancel')?.addEventListener('click', () => modal.remove());
    modal.querySelector('#phone-cw-import')?.addEventListener('click', () => {
        const checked = [...modal.querySelectorAll('.phone-cw-check:checked')];
        if (checked.length === 0) { toastr.info('未选择任何联系人'); return; }
        const sNow = State.load();
        let count = 0;
        for (const cb of checked) {
            const name = cb.dataset.name;
            const c = sNow.contacts.find((x) => x.name === name);
            if (!c) continue;
            const sb = Array.isArray(c.sourceBook) ? c.sourceBook : (c.sourceBook ? [c.sourceBook] : []);
            for (const b of activeBooks) {
                if (!sb.includes(b)) sb.push(b);
            }
            c.sourceBook = sb;
            count++;
        }
        State.save();
        modal.remove();
        toastr.success(`已引入 ${count} 个联系人到当前世界`);
        rerender();
    });
}

// Per-contact source-book editor (📍 button on contact card)
function openEditContactSourceBookModal(name) {
    const s = State.load();
    const c = State.findContact(name);
    if (!c) { toastr.error('联系人不存在'); return; }
    const knownBooks = getKnownBookNames();
    const currentSb = Array.isArray(c.sourceBook) ? c.sourceBook : (c.sourceBook ? [c.sourceBook] : []);
    const currentSet = new Set(currentSb);

    if (knownBooks.length === 0) { toastr.warning('没有可选的世界书'); return; }

    const rows = knownBooks.map((b) => `
        <label class="phone-cw-row">
            <input type="checkbox" class="phone-edit-source-check" value="${escapeHtml(b)}" ${currentSet.has(b) ? 'checked' : ''}>
            <span class="phone-cw-name">${escapeHtml(b)}</span>
        </label>
    `).join('');

    const body = `
        <p class="phone-settings-hint"><strong>${escapeHtml(name)}</strong> 当前归属哪些世界书？勾选/取消后保存。</p>
        <div class="phone-cw-list">${rows}</div>
    `;
    const footer = `
        <button type="button" class="phone-forward-cancel">取消</button>
        <button type="button" class="phone-forward-submit" id="phone-edit-source-save">保存</button>
    `;
    const modal = openContactsModal(`改归属世界书 — ${name}`, body, footer);
    if (!modal) return;
    modal.querySelector('.phone-forward-cancel')?.addEventListener('click', () => modal.remove());
    modal.querySelector('#phone-edit-source-save')?.addEventListener('click', () => {
        const newSb = [...modal.querySelectorAll('.phone-edit-source-check:checked')].map((cb) => cb.value);
        c.sourceBook = newSb;
        if (!c.bookName && newSb[0]) c.bookName = newSb[0];
        State.save();
        modal.remove();
        toastr.success(`${name} 归属已更新`);
        rerender();
    });
}

/** 选的是"真人照片"时，每个人实际用哪个真人模型（名字 → 模型 id）。画图插件没装、是老版本就返回 null。 */
async function realModelsOfContacts() {
    try {
        // v28-U8 '__self__' 是他自己（他的形象也按实际的真人模型分开存，state.js 的 switchRefModel）
        const names = [...(State.load().contacts || []).map(c => c.name), '__self__'];
        return await window.smartImageGen?.modelsForContacts?.(names) || null;
    } catch { return null; }
}

/**
 * 换画图模型。
 * @param {string} model
 * @param {object} [opt]
 * @param {boolean} [opt.prefs] 模型没换，换的是"真人照片"里亚裔/欧美各用哪个模型
 */
async function handleModelChange(model, { prefs = false } = {}) {
    const s = State.load();
    const from = s.imageGen.currentModel;
    const changed = from !== model || prefs;
    s.imageGen.currentModel = model;
    // 记住上回用的动漫模型：从真人照片切回动漫时接着用它
    if (model !== 'real_auto' && !['asian_realism', 'lustify_v8'].includes(model)) s.imageGen.lastAnimeModel = model;
    // 先让画图插件把画风换过去（下面要问它每个人实际用哪个真人模型）
    try { window.smartImageGen?.onPhoneModel?.(model); } catch { /* 老版本画图插件 */ }
    // v0.14.95 人设图按模型各存一套：换上新模型那一套，别的模型的留着。真人照片这一档按实际的模型分开存
    const actualOf = changed && model === 'real_auto' ? await realModelsOfContacts() : null;
    const { have } = changed ? State.switchRefModel(from, model, actualOf) : { have: 0 };
    State.save();
    // 正在画的那张立刻停下：帖子、短信里的按新模型重画，排着的轮到时自然用新模型；已经画好的图不动
    let busy = '';
    if (changed) {
        try {
            const q = window.smartImageGen?.queueInfo?.();
            if (q && (q.running || q.waiting)) busy = `。正在画的那张停下了，${q.waiting ? `连同排着的 ${q.waiting} 张都` : ''}改用新模型画；已经画好的图不动`;
            window.smartImageGen?.modelSwitched?.();
        } catch { /* 老版本画图插件 */ }
    }
    // 形象按模型分开存：换模型后显示的是新模型那一份，之前抽的还留着
    const tail = changed ? `。形象按模型各存一套：之前抽的和定没定下来都留着，切回去还是原样${have ? `；这个模型下已有 ${have} 人抽过` : '；这个模型下还没抽过'}` : '';
    if (!prefs) toastr.success(`已切换到 ${model === 'real_auto' ? '真人照片' : `动漫（${model}）`}${tail}${busy}`);
    else if (busy) toastr.info(busy.replace(/^。/, ''));
    rerender();
}
function handleComfyuiUrlChange(url, isMobile = false) {
    const s = State.load();
    if (isMobile) s.imageGen.comfyuiUrlMobile = url;
    else s.imageGen.comfyuiUrl = url;
    State.save();
}

function getActiveComfyuiUrl() {
    const s = State.load();
    return (IS_TOUCH_DEVICE && s.imageGen.comfyuiUrlMobile) || s.imageGen.comfyuiUrl;
}

function handleToggleWorldContext({ uid, bookName, name }) {
    State.toggleWorldContext({ uid, bookName, name });
    rerender();
}

async function handleToggleLore(uid, bookName) {
    const s = State.load();
    const idx = s.worldbook.importedEntries.findIndex((e) => e.uid === uid && e.bookName === bookName);
    if (idx < 0) {
        const e = await WB.getEntryByUidInBook(uid, bookName);
        if (!e) return toastr.warning('找不到该条目');
        s.worldbook.importedEntries.push({
            uid: e.uid,
            bookName: bookName || '',
            name: e.comment || `entry-${uid}`,
            type: 'lore',
            enabled: true,
        });
        State.save();
        toastr.success(`已纳入：${e.comment || `entry-${uid}`}`);
    } else {
        s.worldbook.importedEntries[idx].enabled = !s.worldbook.importedEntries[idx].enabled;
        State.save();
    }
    rerender();
}

function handleApiSave(api) {
    const s = State.load();
    s.api = { ...(s.api || {}), ...api };
    State.save();
    toastr.success('API 配置已保存');
}

async function handleApiTest() {
    const s = State.load();
    if (!s.api?.url || !s.api?.key) return toastr.warning('请先填写 URL 和 Key');
    toastr.info('测试连接中…');
    try {
        const ok = await testPhoneApi();
        if (ok) toastr.success('API 连接成功');
        else toastr.error('API 测试失败（看控制台）');
    } catch (err) {
        toastr.error(`测试失败: ${err.message || err}`);
    }
}

async function handleFetchModels() {
    const s = State.load();
    if (!s.api?.url || !s.api?.key) {
        toastr.warning('请先填写 URL 和 Key');
        return [];
    }
    toastr.info('拉取模型列表…');
    try {
        const list = await fetchProviderModels();
        if (!list.length) toastr.warning('未拉到模型（可能服务器不支持 /models 端点）');
        return list;
    } catch (err) {
        toastr.error(`拉取失败: ${err.message || err}`);
        return [];
    }
}

async function handleComfyuiTest() {
    const url = getActiveComfyuiUrl();
    if (!url) return toastr.warning('请先填写 ComfyUI 地址');

    const cleanUrl = url.replace(/\/+$/, '');
    const isLoopback = /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)\b/i.test(cleanUrl);
    const pageIsHttps = location.protocol === 'https:';
    const urlIsHttp = /^http:\/\//i.test(cleanUrl);

    // Pre-flight diagnostics — surface common failure modes before the actual fetch
    if (IS_TOUCH_DEVICE && isLoopback) {
        toastr.error(
            `手机端不能用 ${cleanUrl} —— 127.0.0.1/localhost 在手机上指向手机自己，不是运行 ComfyUI 的电脑。请在「ComfyUI 地址（手机）」填电脑的局域网 IP，例如 http://192.168.1.x:8188`,
            '', { timeOut: 10_000, extendedTimeOut: 5_000 },
        );
        return;
    }
    if (pageIsHttps && urlIsHttp) {
        toastr.error(
            `当前页面 HTTPS，但 ComfyUI 是 HTTP（${cleanUrl}）—— 浏览器会拦截 mixed content。要么把酒馆改成 HTTP 访问，要么给 ComfyUI 套 HTTPS 反代。`,
            '', { timeOut: 10_000, extendedTimeOut: 5_000 },
        );
        return;
    }

    toastr.info(`测试 ComfyUI 连接：${cleanUrl}`);
    try {
        const resp = await fetch(`${cleanUrl}/system_stats`);
        if (!resp.ok) {
            toastr.error(`ComfyUI 响应 ${resp.status}（${cleanUrl}）`);
            return;
        }
        const data = await resp.json();
        const ver = data?.system?.comfyui_version || data?.system?.python_version || 'unknown';
        toastr.success(`ComfyUI 已连接 (${ver})`);
    } catch (err) {
        // Network failure — most common causes: ComfyUI 没开 / 没加 CORS / 没加 --listen / IP 过期 / 防火墙
        const hints = [
            `1) ComfyUI 是否启动且监听该地址？(netstat -an | findstr :8188 看是否 0.0.0.0:8188)`,
            `2) 启动参数是否含 --listen 0.0.0.0 --enable-cors-header *？`,
            `3) 电脑当前 IP 是否就是 ${cleanUrl.match(/\/\/([^:/]+)/)?.[1] || '?'}？(ipconfig 确认；DHCP 重连后 IP 常会变)`,
            `4) 电脑防火墙是否放行 8188 端口？`,
            IS_TOUCH_DEVICE ? `5) 手机和电脑是否在同一 Wi-Fi/局域网/热点？` : null,
        ].filter(Boolean).join('  ');
        toastr.error(
            `无法连接 ${cleanUrl}：${err.message || err}\n排查：${hints}`,
            '', { timeOut: 15_000, extendedTimeOut: 8_000 },
        );
    }
}

// ─────────────────────────────────────────────────────────────────────────
// Image slot dispatch
// ─────────────────────────────────────────────────────────────────────────

/**
 * 看大图（0.24 起是 lib/image-viewer.js：左右滑着看）。
 * 给了点的那张图（fromImg）：范围是它所在的对话 / 那一帖；只给地址：就看这一张。
 * （v0.14.8 那个"ST 手机版 fixed 撑不开"的修法搬进了 image-viewer.js。）
 */
function openImageLightbox(src, fromImg = null) {
    const scope = fromImg ? viewerScopeFor(fromImg, { postImages: viewerPostImages }) : { urls: [src], index: 0 };
    openImageViewer(scope.urls.length ? scope.urls : [src], scope.index, viewerOpts());
}

function viewerOpts() {
    return { touch: IS_TOUCH_DEVICE, useHistory: IS_TOUCH_DEVICE, describeError: viewerErrorText };
}

/** 大图里一张图加载不出来：跟 onPhoneImgError 一样先问电脑，按结果写一句。 */
async function viewerErrorText(url) {
    if (!State.isComfyViewUrl(url)) return '这张图看不了';
    const st = await probeImage(url);
    if (st === 'gone') return '这张图在电脑上已经删了\n回到原来那张图那里，点一下可以重新画';
    if (st === 'offline') return '连不上电脑上的画图服务，这张图暂时看不了';
    return '这张图看不了';
}

/** 列表上的帖子卡片（小红书封面之类）：这一帖记录里所有已经有地址的图，不跨帖。 */
function viewerPostImages(card) {
    const postId = card?.dataset?.postid;
    if (!postId) return [];
    const chatId = getContext().chatId || 'default';
    const cs = State.getChatState(chatId);
    const list = { xhs: cs.xhs, forum: cs.forum, darkforum: cs.darkForum, moments: cs.moments }[currentApp];
    const post = Array.isArray(list) ? list.find((p) => p.id === postId) : null;
    return postImageUrls(post, (e) => {
        const s = typeof e === 'string' ? e.trim() : '';
        if (!s) return null;
        if (/^<pic\b/i.test(s)) {
            const c = picUrlCache.get(s);
            return typeof c === 'string' ? c : (State.getPicUrl(chatId, s) || null);
        }
        return /^(https?:\/\/|data:image\/|\/)/i.test(s) ? s : null;
    }).map((u) => (currentApp === 'darkforum' ? Unmask.shownUrl(chatId, u) : u));   // 暗格开着去码：看没黑条的那份
}

// attachPicClick removed — click handling unified into phoneRoot delegation (see bindGlobalEventDelegation).
// applySelectionToResolvedCell — called after a phone-image-slot resolves to <img>, in case its URL
// is in the active selection set (selection survives slot re-render).
function applySelectionToResolvedCell(cell, url) {
    if (!cell || !url) return;
    if (selectionMode && selectedImageUrls.has(url)) {
        cell.classList.add('selected');
    }
}

// ─────────────────────────────────────────────────────────────────────────
// Selection helpers — Phase B
// ─────────────────────────────────────────────────────────────────────────

function getImageUrlFromCell(cell) {
    if (!cell) return null;
    // Prefer resolved <img>.src; fall back to looking at slot's known cache by data-pic
    const img = cell.querySelector('img.phone-pic');
    if (img?.src) return img.src;
    const slot = cell.querySelector('.phone-image-slot');
    if (slot?.dataset?.pic) {
        const cached = picUrlCache.get(slot.dataset.pic);
        if (typeof cached === 'string') return cached;
    }
    return null;
}

function isInChatScope(el) {
    return !!el && !!el.closest && !!el.closest('#phone-thread-body');
}

function enterSelectionMode() {
    if (selectionMode) return;
    selectionMode = true;
    selectionScopeThread = currentThread;
    updateSelectionToolbar();
}

// Returns ordered list of resolved image URLs from current chat thread.
// Used by command-post modal's image picker (only resolved cache entries).
function getCurrentChatImageUrls() {
    if (!currentThread) return [];
    const ctx = getContext();
    const cs = State.getChatState(ctx.chatId || 'default');
    const msgs = (isGroupThread(currentThread) ? cs.groupThreads?.[currentThread] : cs.threads?.[currentThread]) || [];
    const chatId = ctx.chatId || 'default';
    const out = [];
    for (const m of msgs) {
        if (!m.pic) continue;
        // 先看这次打开后画过/显示过的，再看存下来的（重开应用以后内存里是空的，原来这时选图框里一张都没有）
        let url = picUrlCache.get(m.pic);
        if (typeof url !== 'string') url = State.getPicUrl(chatId, m.pic) || null;
        if (typeof url === 'string' && url && !out.includes(url)) out.push(url);
    }
    return out;
}

function exitSelectionMode() {
    selectionMode = false;
    selectionScopeThread = null;
    selectedImageUrls.clear();
    // Strip .selected from all cells
    if (phoneRoot) phoneRoot.querySelectorAll('.phone-img-cell.selected').forEach((c) => c.classList.remove('selected'));
    updateSelectionToolbar();
}

/** 只选中（已经选中的不动）。长按用这个：手机上一次长按可能进来两回。 */
function selectCell(url, cell) {
    if (!url) return;
    if (!selectedImageUrls.has(url)) selectedImageUrls.add(url);
    if (cell) cell.classList.add('selected');
    updateSelectionToolbar();
}

function toggleSelection(url, cell) {
    if (!url) return;
    if (selectedImageUrls.has(url)) {
        selectedImageUrls.delete(url);
        if (cell) cell.classList.remove('selected');
    } else {
        selectedImageUrls.add(url);
        if (cell) cell.classList.add('selected');
    }
    if (selectedImageUrls.size === 0 && selectionMode) {
        // Don't auto-exit — user might want to re-tap. They cancel via ✕.
    }
    updateSelectionToolbar();
}

function updateSelectionToolbar() {
    if (!phoneRoot) return;
    const tb = phoneRoot.querySelector('#phone-selection-toolbar');
    if (!tb) return;
    tb.style.display = selectionMode ? 'flex' : 'none';
    const count = selectedImageUrls.size;
    const countEl = tb.querySelector('#phone-sel-count');
    if (countEl) countEl.textContent = `${count} 张已选`;
    tb.querySelectorAll('.phone-sel-action').forEach((b) => {
        // "让她发帖"不勾图也能点：她照指令新拍几张
        b.disabled = count === 0 && b.dataset.target !== 'cmdpost';
    });
}

function reapplySelectionToVisibleCells() {
    if (!phoneRoot || !selectionMode) return;
    phoneRoot.querySelectorAll('.phone-img-cell').forEach((cell) => {
        const url = getImageUrlFromCell(cell);
        if (url && selectedImageUrls.has(url)) cell.classList.add('selected');
        else cell.classList.remove('selected');
    });
}

// ─────────────────────────────────────────────────────────────────────────
// Global event delegation on phoneRoot — long-press + click for selection/lightbox
// Called once after phoneRoot is created (in injectPhoneShell).
// ─────────────────────────────────────────────────────────────────────────
function bindGlobalEventDelegation() {
    if (!phoneRoot) return;

    const startLongPress = (e, point) => {
        const cell = e.target.closest && e.target.closest('.phone-img-cell');
        if (!cell || !isInChatScope(cell)) return;
        // Don't start on reroll buttons
        if (e.target.closest && e.target.closest('.phone-img-reroll-btn')) return;
        lpStartXY = { x: point.clientX, y: point.clientY };
        lpCellWhileTimer = cell;
        // Visual feedback: cell shows "being pressed" state during 500ms wait
        cell.classList.add('phone-img-cell-pressing');
        if (lpTimer) clearTimeout(lpTimer);
        lpTimer = setTimeout(() => {
            const url = getImageUrlFromCell(lpCellWhileTimer);
            if (url && !lpJustHandled(lpCellWhileTimer)) {
                lpHandled = { cell: lpCellWhileTimer, at: Date.now() };
                if (!selectionMode) enterSelectionMode();
                selectCell(url, lpCellWhileTimer);      // 长按只选中，不会把已经选中的取消掉
                suppressNextClick = true; // eat trailing click on touchend to avoid double-toggle
                // Haptic confirmation — Android Chrome supports navigator.vibrate
                try { navigator.vibrate && navigator.vibrate(50); } catch {}
            }
            if (lpCellWhileTimer) lpCellWhileTimer.classList.remove('phone-img-cell-pressing');
            lpTimer = null;
            lpCellWhileTimer = null;
        }, LP_DELAY_MS);
    };
    const moveLongPress = (point) => {
        if (!lpTimer || !lpStartXY) return;
        const dx = Math.abs(point.clientX - lpStartXY.x);
        const dy = Math.abs(point.clientY - lpStartXY.y);
        if (dx > LP_MOVE_CANCEL_PX || dy > LP_MOVE_CANCEL_PX) {
            clearTimeout(lpTimer);
            lpTimer = null;
            if (lpCellWhileTimer) lpCellWhileTimer.classList.remove('phone-img-cell-pressing');
            lpCellWhileTimer = null;
        }
    };
    const endLongPress = () => {
        if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
        if (lpCellWhileTimer) lpCellWhileTimer.classList.remove('phone-img-cell-pressing');
        lpCellWhileTimer = null;
    };

    phoneRoot.addEventListener('touchstart', (e) => { if (e.touches[0]) startLongPress(e, e.touches[0]); }, { passive: true });
    phoneRoot.addEventListener('touchmove',  (e) => { if (e.touches[0]) moveLongPress(e.touches[0]); }, { passive: true });
    phoneRoot.addEventListener('touchend',   () => endLongPress(),   { passive: true });
    phoneRoot.addEventListener('touchcancel',() => endLongPress(),   { passive: true });
    phoneRoot.addEventListener('mousedown',  (e) => startLongPress(e, e));
    phoneRoot.addEventListener('mousemove',  (e) => moveLongPress(e));
    phoneRoot.addEventListener('mouseup',    () => endLongPress());

    // Right-click on chat image → enter selection (desktop)
    phoneRoot.addEventListener('contextmenu', (e) => {
        const cell = e.target.closest && e.target.closest('.phone-img-cell');
        if (!cell || !isInChatScope(cell)) return;
        e.preventDefault();
        const url = getImageUrlFromCell(cell);
        if (!url) return;
        // 手机上长按：计时那条路已经选过这一张，这里不再切一次；计时还没到就由这里选，并把计时停掉
        if (lpJustHandled(cell)) return;
        endLongPress();
        lpHandled = { cell, at: Date.now() };
        if (!selectionMode) enterSelectionMode();
        if (IS_TOUCH_DEVICE) { selectCell(url, cell); suppressNextClick = true; setTimeout(() => { suppressNextClick = false; }, 800); }
        else toggleSelection(url, cell);
    });

    // Click delegation: short tap ALWAYS opens lightbox (universal mobile expectation).
    // Selection management is only via long-press or 🗂 toolbar button.
    // v0.12.3: 旧逻辑"selectionMode + chat scope → toggle selection 而不开 lightbox"
    // 在手机上极易导致用户莫名进入 selection mode 后所有点击失效（toolbar 可能溢出屏幕看不到）。
    // 改成 tap 永远开图，长按管理选择。WeChat / Photos / Instagram 全部这套交互。
    //
    // v0.13.1: 取消"必须同时命中 .phone-img-cell + img.phone-pic"的双要求。
    // 原写法在两类场景下挂掉：
    //   - moments / forum / xhs 直接渲染 .phone-image-slot，没有 .phone-img-cell 包装 → 永远开不了图
    //   - messages 虽有 cell 包装，但 .phone-image-slot 有 12px padding，点到图片周围
    //     padding 时 e.target 是 slot 而非 img，closest('img.phone-pic') 拿不到 img（祖先链没有）
    // 新逻辑：找 img 优先；找不到就从最近的 slot/cell 里反向 querySelector 摸一张已加载的图。
    phoneRoot.addEventListener('click', (e) => {
        // Long-press fired moments ago — eat the trailing click so we don't toggle the same cell off
        if (suppressNextClick) {
            suppressNextClick = false;
            e.preventDefault();
            e.stopPropagation();
            return;
        }
        // v0.14.42 新 NPC chip 点击 → 弹升级 modal
        const npcChip = e.target.closest && e.target.closest('.phone-new-npc-chip');
        if (npcChip && npcChip.dataset.npcName) {
            e.preventDefault();
            e.stopPropagation();
            promoteStrangerHandler(npcChip.dataset.npcName);
            return;
        }
        // v0.14.43 换不同 NPC 按钮 → reroll regenerate with exclusion
        const npcReroll = e.target.closest && e.target.closest('.phone-new-npc-reroll');
        if (npcReroll && npcReroll.dataset.npcName) {
            e.preventDefault();
            e.stopPropagation();
            rerollAsDifferentNpcHandler(npcReroll.dataset.npcName);
            return;
        }
        // v27-F 评论区、帖子上的网名：进这个人的主页
        const nickEl = e.target.closest && e.target.closest('.sp-nick[data-nick]');
        if (nickEl && nickEl.dataset.nick) {
            e.preventDefault();
            e.stopPropagation();
            openNetProfile(nickEl.dataset.nick, nickEl.dataset.pf || '');
            return;
        }
        // 聊天里转发的帖子卡片：点了跳到那一帖
        const fwdCard = e.target.closest && e.target.closest('.sp-fwd-card');
        if (fwdCard) {
            e.preventDefault();
            e.stopPropagation();
            openForwardedPost(fwdCard.dataset.platform, fwdCard.dataset.postid);
            return;
        }
        // Reroll button has its own handler in rerender (with stopPropagation); skip here.
        if (e.target.closest && e.target.closest('.phone-img-reroll-btn')) return;
        // 多选开着的时候，点对话里的图就是选中 / 取消（多选条一直在屏幕底下，点 ✕ 退出）；
        // 不在多选里，点图照旧看大图。
        if (selectionMode) {
            const selCell = e.target.closest && e.target.closest('.phone-img-cell');
            if (selCell && isInChatScope(selCell)) {
                const selUrl = getImageUrlFromCell(selCell);
                if (selUrl) { e.preventDefault(); toggleSelection(selUrl, selCell); }
                return;
            }
        }
        let img = e.target.closest && e.target.closest('img.phone-pic');
        if (!img) {
            const slot = e.target.closest && e.target.closest('.phone-image-slot');
            if (slot) img = slot.querySelector('img.phone-pic');
        }
        if (!img) {
            const cell = e.target.closest && e.target.closest('.phone-img-cell');
            if (cell) img = cell.querySelector('img.phone-pic');
        }
        if (img && img.src) openImageLightbox(img.src, img);
    });

    // Selection toolbar controls
    phoneRoot.querySelector('#phone-sel-cancel')?.addEventListener('click', () => exitSelectionMode());
    phoneRoot.querySelectorAll('.phone-sel-action').forEach((btn) => {
        btn.addEventListener('click', () => {
            if (selectedImageUrls.size === 0 && btn.dataset.target !== 'cmdpost') return;
            const target = btn.dataset.target; // 'cmdpost' / 'moments' / 'forum' / 'xhs'
            const urls = [...selectedImageUrls];
            if (target === 'cmdpost') {
                // 让她把选中的这几张发出去：进"命令她发帖"，图已经勾好
                const who = selectionScopeThread || currentThread;
                exitSelectionMode();
                if (who) openCommandPostModal(who, urls);
                return;
            }
            if (target === 'contact') {
                // 把选中的照片转发给别的联系人
                const who = selectionScopeThread || currentThread;
                exitSelectionMode();
                if (who) openRelayModal({ fromThread: who, imageUrls: urls });
                return;
            }
            if (target === 'dark') {
                // 匿名论坛：带着选中的图进它的发帖页（网名、发谁、露不露脸都在那一页上填）
                const who = selectionScopeThread || currentThread;
                exitSelectionMode();
                openDarkComposeWith(who, urls);
                return;
            }
            openForwardModal(target, urls);
        });
    });
}

/** 带着聊天里选中的图进匿名论坛的发帖页："发谁"先选成这个对话的人，配图就是这几张（已经画好的，不重画）。 */
function openDarkComposeWith(who, urls) {
    composeImages.dark = [...urls].slice(0, 12);
    currentApp = 'darkforum';
    currentThread = null;
    setDarkView('compose');
    rerender();
    const sel = phoneRoot?.querySelector('#df-woman');
    if (sel && who && [...sel.options].some(o => o.value === who)) {
        sel.value = who;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (urls.length > 12) toastr.info('匿名论坛一帖最多 12 张，取了前 12 张');
}

// ─────────────────────────────────────────────────────────────────────────
// Forward modal — Phase C
// User selected N images, picked target platform → modal shows preview grid +
// per-platform fields. On 发布: create user post with images attached, jump to feed.
// ─────────────────────────────────────────────────────────────────────────
function openForwardModal(target, initialImageUrls) {
    if (document.getElementById('phone-forward-modal')) return; // already open

    const titles = { moments: '转发到 朋友圈', forum: '转发到 论坛', xhs: '转发到 小红书' };
    const modal = document.createElement('div');
    modal.id = 'phone-forward-modal';
    modal.className = 'phone-forward-modal';

    // Local mutable copy of images so user can ✕ individuals in modal
    let modalImages = [...initialImageUrls];

    // Per-platform field HTML + state field IDs
    function fieldsHTML() {
        if (target === 'moments') {
            return `<textarea id="pf-content" class="pf-textarea" rows="4" maxlength="500" placeholder="这一刻的想法…"></textarea>`;
        }
        if (target === 'forum') {
            return `
                <input id="pf-title" class="pf-input" type="text" maxlength="40" placeholder="标题（必填）">
                <div id="pf-board-row" class="pf-chip-row">
                    ${FORUM_BOARDS.map((b, i) => `<button type="button" class="pf-chip${i === 5 ? ' selected' : ''}" data-board="${escapeHtml(b)}">${escapeHtml(b)}</button>`).join('')}
                </div>
                <textarea id="pf-content" class="pf-textarea" rows="4" maxlength="500" placeholder="正文…"></textarea>
            `;
        }
        // xhs
        return `
            <input id="pf-title" class="pf-input" type="text" maxlength="40" placeholder="标题（可选）">
            <textarea id="pf-content" class="pf-textarea" rows="4" maxlength="500" placeholder="正文…"></textarea>
            <div id="pf-tag-row" class="pf-chip-row">
                ${XHS_TAGS.map((t, i) => `<button type="button" class="pf-chip${i === 0 ? ' selected' : ''}" data-tag="${escapeHtml(t)}">#${escapeHtml(t)}</button>`).join('')}
            </div>
        `;
    }

    function imagesHTML() {
        return modalImages.map((url, i) => `
            <div class="pf-img-cell">
                <img src="${escapeHtml(url)}">
                <button type="button" class="pf-img-remove" data-idx="${i}" title="移除">${icon('close', 12)}</button>
            </div>
        `).join('');
    }

    modal.innerHTML = `
        <div class="phone-forward-card">
            <div class="phone-forward-header">
                <span>${titles[target] || '转发'}</span>
                <button type="button" class="phone-forward-close" title="关闭">${icon('close', 18)}</button>
            </div>
            <div class="phone-forward-body">
                <div id="pf-images" class="pf-images">${imagesHTML()}</div>
                <div class="phone-forward-fields">${fieldsHTML()}</div>
            </div>
            <div class="phone-forward-footer">
                <button type="button" class="phone-forward-cancel">取消</button>
                <button type="button" class="phone-forward-submit">发布</button>
            </div>
        </div>
    `;
    (phoneRoot || document.body).appendChild(modal);

    function close() { modal.remove(); }

    function rerenderImages() {
        const container = modal.querySelector('#pf-images');
        if (!container) return;
        container.innerHTML = imagesHTML();
        wireImageRemoveButtons();
    }

    function wireImageRemoveButtons() {
        modal.querySelectorAll('.pf-img-remove').forEach((btn) => {
            btn.addEventListener('click', () => {
                const idx = parseInt(btn.dataset.idx, 10);
                if (Number.isInteger(idx)) {
                    modalImages.splice(idx, 1);
                    if (modalImages.length === 0) {
                        toastr.warning('图片为空');
                        close();
                        return;
                    }
                    rerenderImages();
                }
            });
        });
    }
    wireImageRemoveButtons();

    // Chip selectors (board / tag)
    modal.querySelectorAll('.pf-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
            modal.querySelectorAll('.pf-chip').forEach((c) => c.classList.remove('selected'));
            chip.classList.add('selected');
        });
    });

    modal.querySelector('.phone-forward-close')?.addEventListener('click', close);
    modal.querySelector('.phone-forward-cancel')?.addEventListener('click', close);

    modal.querySelector('.phone-forward-submit')?.addEventListener('click', async () => {
        const content = modal.querySelector('#pf-content')?.value?.trim() || '';
        const title = modal.querySelector('#pf-title')?.value?.trim() || '';

        if (target === 'moments') {
            // Caption optional; allow empty caption with images
            await handleMomentsSubmit({ content, images: modalImages });
        } else if (target === 'forum') {
            if (!title) { toastr.warning('请填写标题'); return; }
            const board = modal.querySelector('#pf-board-row .pf-chip.selected')?.dataset.board || '日常吧';
            await handleForumSubmit({ title, content, board, images: modalImages });
        } else if (target === 'xhs') {
            const tag = modal.querySelector('#pf-tag-row .pf-chip.selected')?.dataset.tag || '日常';
            await handleXhsSubmit({ title, body: content, tag, images: modalImages });
        }

        close();
        exitSelectionMode();
        // Jump to target app
        currentApp = target;
        if (target === 'forum') forumSetView('feed');
        else if (target === 'xhs') xhsSetView('feed');
        else if (target === 'moments') momentsSetView('feed');
        rerender();
    });
}

// ─────────────────────────────────────────────────────────────────────────
// Command-character post modal — Phase D
// User picks platform + selects images from current chat + types instruction.
// Sends OOC to ST AI; pending state set for splice on AI response.
// ─────────────────────────────────────────────────────────────────────────
function openCommandPostModal(targetName, preselected = []) {
    if (document.getElementById('phone-cmdpost-modal')) return;
    // 0.26 暗格楼主的私聊页：这个按钮是"让他发帖"（代理 A）；别的男网友照旧不能发帖
    if (!isGroupThread(targetName) && DarkOp.isDarkOp(State.findContact(targetName))) { DarkOffer.openOfferModal({ thread: targetName }); return; }
    // 12-19 从群里点开：先挑群里的谁发；男网友不发帖（他是来捧他、求照片的）
    const fromGroup = isGroupThread(targetName) ? State.findGroup(targetName) : null;
    const chatIdHere = getContext().chatId || 'default';
    const posters = fromGroup
        ? groupMembersHere(fromGroup, chatIdHere).filter(m => !(m.contact.net && m.contact.netData?.gender === '男')).map(m => m.nameSnapshot)
        : [targetName];
    if (!posters.length) { toastr.info('群里没有能发帖的人'); return; }
    // v28-U2 男网友：替他把他女人的照片发到暗格（lib/net-post.js，用户定的）
    if (!fromGroup && State.findContact(targetName)?.net && State.findContact(targetName)?.netData?.gender === '男') {
        NetPost.openShareModal({ thread: targetName });
        return;
    }
    targetName = posters[0];

    const allChatImages = getCurrentChatImageUrls();
    // 带进来的是图片元素上的完整地址，存着的可能是相对地址：按完整地址对，免得同一张图出现两回
    const absUrl = (u) => { try { return new URL(u, location.href).href; } catch { return String(u || ''); } };
    let pickedImages = new Set(); // local selection state for this modal
    for (const u of preselected) {
        if (!u) continue;
        const same = allChatImages.find(x => absUrl(x) === absUrl(u));
        if (same) pickedImages.add(same);
        else { allChatImages.push(u); pickedImages.add(u); }
    }
    let selectedPlatform = '朋友圈';

    const modal = document.createElement('div');
    modal.id = 'phone-cmdpost-modal';
    modal.className = 'phone-forward-modal';

    function imagePickerHTML() {
        if (allChatImages.length === 0) {
            return `<div class="pf-cmd-empty">这个对话里还没有图<br><small>不选也行，她照你写的新拍几张（下面选张数）</small></div>`;
        }
        return `<div class="pf-cmd-image-grid">${allChatImages.map((url, i) => `
            <div class="pf-img-cell pf-cmd-img-cell${pickedImages.has(url) ? ' selected' : ''}" data-url="${escapeHtml(url)}">
                <img src="${escapeHtml(url)}">
            </div>
        `).join('')}</div>`;
    }

    function rerenderPicker() {
        const c = modal.querySelector('#pf-cmd-image-area');
        if (c) c.innerHTML = imagePickerHTML();
        wirePickerCells();
    }

    function wirePickerCells() {
        modal.querySelectorAll('.pf-cmd-img-cell').forEach((cell) => {
            cell.addEventListener('click', () => {
                const url = cell.dataset.url;
                if (!url) return;
                if (pickedImages.has(url)) {
                    pickedImages.delete(url);
                    cell.classList.remove('selected');
                } else {
                    pickedImages.add(url);
                    cell.classList.add('selected');
                }
                syncShotRow();
            });
        });
        bindPanelZoom(modal, '.pf-cmd-img-cell', viewerOpts());      // 小方块角上"放大看"
    }
    // 一张都不勾时：她照他写的新拍几张（12-19 用户："没有选中任何图片的情况下根据user描述生成图片，3/6/9张"）
    let shotCount = 3;
    function syncShotRow() {
        const row = modal.querySelector('#pf-cmd-shot-row');
        if (row) row.hidden = pickedImages.size > 0;
        // 匿名论坛一律 12 张（12-19 用户："暗格的帖子每贴一律起始12张图"），不给选张数
        const dark = selectedPlatform === '匿名论坛';
        const chips = modal.querySelector('#pf-cmd-shot-row .pf-chip-row');
        if (chips) chips.style.display = dark ? 'none' : '';
        const darkN = modal.querySelector('#pf-cmd-dark-n');
        if (darkN) darkN.style.display = dark ? '' : 'none';
        const lbl = modal.querySelector('#pf-cmd-picked-note');
        if (lbl) lbl.textContent = pickedImages.size ? `勾了 ${pickedImages.size} 张：她就发这几张，不另拍` : '';
    }

    const darkName = getDarkMeta().name || '匿名论坛';
    modal.innerHTML = `
        <div class="phone-forward-card">
            <div class="phone-forward-header">
                <span id="pf-cmd-title">让 ${escapeHtml(targetName)} 发帖</span>
                <button type="button" class="phone-forward-close" title="关闭">${icon('close', 18)}</button>
            </div>
            <div class="phone-forward-body">
                ${posters.length > 1 ? `<div class="pf-cmd-section-label">让谁发</div>
                ${renderPick({ id: 'pf-cmd-who', scope: 'pick-cmdpost', people: posters.map(n => pickItem(n, `${n}${State.findContact(n)?.net ? '（网友）' : ''}`)) })}` : ''}
                <div class="pf-cmd-section-label">发到哪儿</div>
                <div class="pf-cmd-platform-row">
                    <button type="button" class="pf-chip selected" data-platform="朋友圈">朋友圈</button>
                    <button type="button" class="pf-chip" data-platform="论坛">论坛</button>
                    <button type="button" class="pf-chip" data-platform="小红书">小红书</button>
                    <button type="button" class="pf-chip" data-platform="匿名论坛">${escapeHtml(darkName)}</button>
                </div>
                <div id="pf-cmd-dark-note" class="sp-show-hint" hidden>${escapeHtml(darkName)}：她用匿名小号发，照片眼睛打黑条；是你叫她发的，她自己知道。</div>
                <div class="pf-cmd-section-label">指令（写清楚要她拍什么、怎么写）</div>
                <textarea id="pf-cmd-instruction" class="pf-textarea" rows="4" maxlength="500"
                    placeholder="例：穿那条黑色吊带裙在卧室镜子前拍几张，配文写得轻佻一点"></textarea>
                <div id="pf-cmd-shot-row" class="sp-cmd-shots">
                    <span>一张图都不勾：她照你写的新拍</span>
                    <div class="pf-chip-row">${[1, 3, 6, 9].map(n => `<button type="button" class="pf-chip sp-cmd-n${n === 3 ? ' selected' : ''}" data-n="${n}">${n} 张</button>`).join('')}</div>
                    <b id="pf-cmd-dark-n" style="display:none">发到${escapeHtml(darkName)}的一律拍 ${DARK_SET_SIZE} 张</b>
                </div>
                <div class="pf-cmd-section-label">附图（可以不勾）：点一下勾上聊天里的图，她就发这几张 <b id="pf-cmd-picked-note"></b></div>
                <div id="pf-cmd-image-area">${imagePickerHTML()}</div>
            </div>
            <div class="phone-forward-footer">
                <button type="button" class="phone-forward-cancel">取消</button>
                <button type="button" class="phone-forward-submit">叫她发</button>
            </div>
        </div>
    `;
    (phoneRoot || document.body).appendChild(modal);

    function close() { modal.remove(); }

    wirePickerCells();
    syncShotRow();
    modal.querySelector('#pf-cmd-who')?.addEventListener('change', (e) => {
        targetName = e.target.value;
        modal.querySelector('#pf-cmd-title').textContent = `让 ${targetName} 发帖`;
    });
    modal.querySelectorAll('.sp-cmd-n').forEach((chip) => chip.addEventListener('click', () => {
        modal.querySelectorAll('.sp-cmd-n').forEach((c) => c.classList.remove('selected'));
        chip.classList.add('selected');
        shotCount = parseInt(chip.dataset.n, 10) || 3;
    }));

    // Platform chips
    modal.querySelectorAll('.pf-cmd-platform-row .pf-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
            modal.querySelectorAll('.pf-cmd-platform-row .pf-chip').forEach((c) => c.classList.remove('selected'));
            chip.classList.add('selected');
            selectedPlatform = chip.dataset.platform;
            modal.querySelector('#pf-cmd-dark-note').hidden = selectedPlatform !== '匿名论坛';
            syncShotRow();
        });
    });

    modal.querySelector('.phone-forward-close')?.addEventListener('click', close);
    modal.querySelector('.phone-forward-cancel')?.addEventListener('click', close);

    modal.querySelector('.phone-forward-submit')?.addEventListener('click', async () => {
        const instruction = modal.querySelector('#pf-cmd-instruction')?.value?.trim() || '';
        if (!instruction) { toastr.warning('写一句要她发什么'); return; }
        const imageUrls = [...pickedImages];
        close();
        await submitCommandPost({ targetName, platform: selectedPlatform, instruction, imageUrls, shotCount: imageUrls.length ? 0 : (selectedPlatform === '匿名论坛' ? DARK_SET_SIZE : shotCount) });
    });
}

/**
 * 照他写的指令排出几张照片（画图插件的 planShots），写成 pic 标签（发出去才画）。
 * 画图插件没有这个接口、或者没排出来，返回 []。
 */
async function planCommandShots({ who, instruction, n, platform }) {
    const pfKey = { 朋友圈: 'moments', 论坛: 'forum', 小红书: 'xhs', 匿名论坛: 'dark' }[platform] || 'moments';
    let shots = [];
    try {
        const r = await window.smartImageGen?.planShots?.({ who, text: instruction, n, platform: pfKey });
        if (Array.isArray(r)) shots = r.filter(sh => sh && (sh.tags || sh.pose));
    } catch (e) { console.warn('[smart-phone] 排照片没排出来', e); }
    const stamp = Date.now().toString(36);
    return shots.slice(0, n).map((sh, i) => Social.buildPicTag({
        subject: who, outfit: sh.outfit || '', pose: sh.pose || '', zh: sh.zh || '', tags: sh.tags || '',
        n: `cmd_${stamp}_${i}`, hide: pfKey === 'dark' ? 'bar' : '',
    }));
}

/** 叫她在匿名论坛发一帖（不走酒馆的主回合：照匿名论坛自己的路子直接写帖子和回帖）。 */
async function submitDarkCommandPost({ chatId, targetName, instruction, imageUrls }) {
    const ctx = getContext();
    const userName = ctx?.name1 || '他';
    const forum = await darkForumEntry();
    const woman = darkWomanInfo(chatId, targetName);
    const photoNote = imageUrls.length ? imageNote(chatId, imageUrls, DARK_SET_SIZE) : '';
    const heat = postHeat({ photoNote, content: instruction }) || 'spicy';
    const posts = darkPosts(chatId);
    const usedNames = posts.slice(-3).flatMap(p => [p.author, ...(p.replies || []).map(r => r.author)]).filter(Boolean);
    toastr.info(`${targetName} 正在${forum.name}上发帖…`, '', { timeOut: 5000 });
    const j = await Social.generateCommandedDarkPost({ woman, userName, instruction, photoNote, forum, heat, usedNames });
    if (!j) { toastr.warning('这回没发出来（看看手机 API 设置，或者再叫她发一次）'); return; }
    const now = new Date();
    const id = `dark_her_${Date.now()}`;
    const post = {
        id, kind: 'her', from: 'her', author: j.nick, title: j.title, content: j.content,
        woman: targetName, mode: '', showFace: false, commandedByUser: true, commandInstruction: cut(instruction, 300),
        photoNote, pic: null, images: imageUrls.length ? [...imageUrls] : undefined, heat,
        replies: j.replies, time: Protocol.nowHHMM(), date: `${now.getMonth() + 1}-${now.getDate()}`, stamp: ClockHook.stampNow(chatId),
        likes: Math.floor(Math.random() * 900) + 80,
    };
    posts.push(post);
    State.save();
    try {
        Journal.log(chatId, { kind: 'post', who: [targetName], venue: `post:dark:${id}`, text: `${userName} 叫 ${targetName} 用匿名小号在${forum.name}发了一帖《${cut(j.title, 30)}》${imageUrls.length ? `，配了 ${imageUrls.length} 张她自己的照片` : ''}` });
    } catch (e) { console.warn('[smart-phone] 记事件', e); }
    toastr.success(`${targetName} 在${forum.name}发好了，下面已经有 ${j.replies.length} 条回复`, '', { timeOut: 5000 });
    // 还在她的对话里：跳到那一帖
    if ((getContext().chatId || 'default') === chatId && currentApp === 'messages' && currentThread === targetName) {
        currentApp = 'darkforum'; currentThread = null;
        setDarkView('detail', id);
        rerender();
    }
}

async function submitCommandPost({ targetName, platform, instruction, imageUrls, shotCount = 0 }) {
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const time = Protocol.nowHHMM();
    // 从群里点开的：指令和她的回应放回她的私聊里（这件事是他单独叫她做的）
    if (currentThread !== targetName) {
        State.activateChatThread(chatId, targetName);
        currentApp = 'messages'; currentThread = targetName; currentMessagesSubTab = 'chats';
    }
    imageUrls = [...(imageUrls || [])];
    let planned = 0;
    if (!imageUrls.length && shotCount > 0) {
        imageUrls = await planCommandShots({ who: targetName, instruction, n: shotCount, platform });
        planned = imageUrls.length;
        if (!planned && platform === '匿名论坛') {
            // 画图插件排不出来：匿名论坛用它自己的那几套构图（1 张用她自己拍的私房照）
            const stamp = Date.now().toString(36);
            if (shotCount <= 1) {
                const sh = Social.SELF_SHOTS[Math.floor(Math.random() * Social.SELF_SHOTS.length)];
                imageUrls = [Social.buildPicTag({ subject: targetName, outfit: sh.outfit, pose: sh.pose, zh: sh.zh, tags: sh.tags, n: `cmd_${stamp}_0`, hide: 'bar' })];
            } else {
                const set = pickShotSet(DARK_SET_SIZE, darkPosts(chatId).slice(-2).flatMap(p => p.shots || []), { showFace: false });
                // 套图头一张是"没发觉时被拍的"，她自己发的帖对不上：换成她自己对镜拍的一张
                const sh0 = Social.SELF_SHOTS[Math.floor(Math.random() * Social.SELF_SHOTS.length)];
                imageUrls = [
                    Social.buildPicTag({ subject: targetName, outfit: sh0.outfit, pose: sh0.pose, zh: sh0.zh, tags: sh0.tags, n: `cmd_${stamp}_0`, hide: 'bar' }),
                    ...set.slice(1).map((x, i) => buildDarkPicTag(targetName, x, `cmd_${stamp}_${i + 1}`, { outfit: '平时', showFace: false })),
                ];
            }
            planned = imageUrls.length;
        }
    }

    // Visible bubble in chat showing what the user commanded
    const pfShown = platform === '匿名论坛' ? (getDarkMeta().name || '匿名论坛') : platform;
    State.appendMessages(chatId, [{
        from: targetName,
        type: 'text',
        content: `[叫她在${pfShown}发帖] ${instruction}${planned ? `（她新拍 ${planned} 张）` : imageUrls.length ? `（附 ${imageUrls.length} 张图）` : ''}`,
        time,
        me: true,
    }]);
    rerender();

    if (platform === '匿名论坛') {
        await submitDarkCommandPost({ chatId, targetName, instruction, imageUrls });
        return;
    }

    // Set pending state so onMessageReceived will splice user images into the AI's post
    // 贴吧、小红书上她发的帖：帖子里是她自己的照片时，下面的陌生网友照网上下头男的路子评论（lib/oily-netizen.js）。
    // 他附了图：看图里她露到什么份上；没附图：照片是她这一回合自己拍的，先记成 auto。朋友圈是熟人，不走这一路。
    const cmdNote = imageNote(chatId, imageUrls);
    const oily = platform === '朋友圈' ? ''
        : (imageUrls.length ? postHeat({ photoNote: cmdNote, content: instruction }) : (postHeat({ content: instruction }) || 'auto'));
    pendingPostCommand = { platform, targetName, time, imageUrls: [...imageUrls], instruction, oily };
    lastPostCommand = null;

    // Send OOC via ST input → main chat AI
    const ta = document.querySelector('#send_textarea');
    if (!ta) {
        toastr.error('找不到酒馆输入框');
        pendingPostCommand = null;
        return;
    }
    // v0.14.29 同回合 NPC 评论：把当前联系人池传给 OOC 让 AI 一次性生成主帖 + 3-6 条评论
    // v0.14.76 仅 platform === '朋友圈' 时用联系人池（半熟人评论网），论坛/小红书走陌生网友（不传）
    // 网友发朋友圈：卡里的人不认识她，不来评论
    const contactNames = platform === '朋友圈' && !State.findContact(targetName)?.net
        ? feedCast(chatId, 8, targetName).map(c => c.name)
        : [];
    const ooc = Protocol.buildPostCommandOOC({
        targetName, time, platform, instruction, imageCount: imageUrls.length,
        imageNote: cmdNote,
        otherContactNames: contactNames,
        oily,
    });
    const safeOoc = Protocol.makeRequestSafe(ooc);
    journalSent(chatId, { kind: 'post', target: targetName, platform, text: instruction });
    noteSentThread(chatId, currentThread);   // 回话回来时认这个对话（代号 Z）
    ta.value = wellFormed(`${Story.requestFloorLabel({ kind: 'post', target: targetName, platform, text: instruction })} <Request: ${safeOoc}>`);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#send_but')?.click();
}

// 每张正在画的图是什么时候开始的（按 pic 标签记）：重画界面以后新的占位接着原来的秒数数
const picStartedAt = new Map();

/** 占位上显示"正在画… N 秒"，画完或者占位被换掉就停。返回停表的函数。 */
function showPicWorking(slot, picTag) {
    if (!picStartedAt.has(picTag)) picStartedAt.set(picTag, Date.now());
    const t0 = picStartedAt.get(picTag);
    slot.classList.remove('phone-pic-failed');
    slot.classList.add('phone-pic-working');
    const paint = () => { slot.textContent = `正在画… ${Math.max(0, Math.round((Date.now() - t0) / 1000))} 秒`; };
    paint();
    const timer = setInterval(() => { if (!slot.isConnected) clearInterval(timer); else paint(); }, 1000);
    return () => { clearInterval(timer); slot.classList.remove('phone-pic-working'); };
}

/** 没画出来：写明原因，点一下占位再画一次。 */
function showPicFailed(slot, picTag, screen, reason) {
    picStartedAt.delete(picTag);
    slot.classList.add('phone-pic-failed');
    // v28-U5 画图插件抛的原文（常是一长串 ComfyUI 的 JSON）换成一句人话，原文放 title 和控制台
    const rawReason = String(reason?.message || reason || '原因不明');
    if (rawReason.length > 120) console.warn('[smart-phone] 这张图没画出来：', rawReason);
    slot.title = rawReason.slice(0, 600);
    slot.innerHTML = `没画出来：${escapeHtml(picErrorText(reason))}<br><span class="phone-pic-retry">点这里再画一次</span>`;
    slot.addEventListener('click', (e) => {
        e.stopPropagation();
        picUrlCache.delete(picTag);
        slot.classList.remove('phone-pic-failed');   // v28-U5 重画时去掉"没画出来"的样子和原文
        slot.removeAttribute('title');
        slot.removeAttribute('data-loaded');
        slot.dataset.reroll = '1';
        triggerPicSlots(slot.closest('#smart-phone-screen') || screen);
    }, { once: true });
}

function triggerPicSlots(screen) {
    const slots = screen.querySelectorAll('.phone-image-slot[data-pic]:not([data-loaded])');
    if (!slots.length) return;
    if (!window.smartImageGen?.generateFromPicTag) return;

    slots.forEach(async (slot) => {
        slot.setAttribute('data-loaded', '1');
        const picTag = slot.dataset.pic;
        const hintName = slot.dataset.hint;
        const hintContext = slot.dataset.context || '';
        const hintSource = slot.dataset.source || '';
        // v0.14.0 多角色合影：dataset.subjects = "张三,李四,王五" 触发 generateGroupPicTag 路径
        const subjectsRaw = slot.dataset.subjects || '';
        const subjects = subjectsRaw ? subjectsRaw.split(',').map(s => s.trim()).filter(Boolean) : [];
        const isReroll = slot.dataset.reroll === '1';
        if (isReroll) slot.removeAttribute('data-reroll');

        // v0.14.0 fallback 修复：群聊时 currentThread 是 grp_xxx，不能用作 hint.from
        // 改为扫 picTag/context 找已知群成员名
        let fallbackFrom = null;
        if (!hintName && currentThread) {
            if (isGroupThread(currentThread)) {
                const group = State.findGroup(currentThread);
                if (group) {
                    const memberNames = (group.members || []).map(m => m.nameSnapshot);
                    fallbackFrom = memberNames.find(n => picTag.includes(n) || hintContext.includes(n));
                }
            } else {
                fallbackFrom = currentThread; // 单聊 fallback 不变
            }
        }
        const hint = hintName
            ? { from: hintName, context: hintContext, source: hintSource, reroll: isReroll }
            : (fallbackFrom ? { from: fallbackFrom, context: hintContext, source: hintSource, reroll: isReroll } : { context: hintContext, source: hintSource, reroll: isReroll });

        let cached = picUrlCache.get(picTag);

        // v0.14.47 内存 cache miss 时回查持久化 state（修"退出 ST 重进后图片重新生成"bug）
        if (!cached) {
            const _ctx = getContext();
            const _chatId = _ctx.chatId || 'default';
            const persisted = State.getPicUrl(_chatId, picTag);
            if (persisted) {
                cached = persisted;
                picUrlCache.set(picTag, persisted); // 顺便回填内存 cache 给后续 render 用
            }
        }

        // Already resolved — show immediately
        if (typeof cached === 'string') {
            slot.innerHTML = `<img src="${escapeHtml(cached)}" class="phone-pic">`;
            applySelectionToResolvedCell(slot.closest('.phone-img-cell'), cached);
            return;
        }

        // 暗格帖子的 12 张归 lib/dark-draw.js 排队画（帖子写好就画、点开的插队、停了点一下接着画这一帖）；点了重画的照旧直接画（v27-B）
        if (!isReroll && slot.dataset.feedPlatform === 'dark' && slot.dataset.feedPostId && darkSlot(slot, picTag, screen)) return;

        // 点过"停止所有画图"的这张：重画界面时不自己画起来，等点一下（lib/stop-draw.js）
        const stoppedHere = () => { picStartedAt.delete(picTag); showPicStopped(slot, () => triggerPicSlots(slot.closest('#smart-phone-screen') || screen)); };
        if (picStopped.has(picTag) && !(cached instanceof Promise)) { stoppedHere(); return; }

        // In-flight Promise — await the same request instead of firing a duplicate
        if (cached instanceof Promise) {
            const stop = showPicWorking(slot, picTag);
            try {
                const url = await cached;
                stop();
                if (url) { slot.innerHTML = `<img src="${escapeHtml(url)}" class="phone-pic">`; applySelectionToResolvedCell(slot.closest('.phone-img-cell'), url); }
                else showPicFailed(slot, picTag, screen, '没有拿到图');
            } catch (err) { stop(); if (err?.stopped) { picStopped.add(picTag); stoppedHere(); } else showPicFailed(slot, picTag, screen, err.message || err); }
            return;
        }

        // v0.14.0 多角色合影路径：subjects.length > 1 走 generateGroupPicTag
        const useGroupPic = subjects.length > 1 && window.smartImageGen?.generateGroupPicTag;
        const generator = useGroupPic
            ? () => window.smartImageGen.generateGroupPicTag(picTag, {
                contacts: State.load().contacts,
                subjects, hint,
            })
            : () => window.smartImageGen.generateFromPicTag(picTag, {
                contacts: State.load().contacts,
                hint,
            });
        const promise = generator()
            .then((url) => {
                picUrlCache.set(picTag, url);
                if (url) imgProbe.delete(url);      // 同上：重画出来的图可能跟删掉的那张同名
                // v0.14.47 持久化 URL 到 chat state，下次进 ST 不重新出图
                // v0.14.78 还要写回 feed post.images（xhs/moments/forum），让下次 render
                // 直接 <img> 不再过 slot — 即便 picUrlCache 内存丢了 / cs.picUrls 没 hit，
                // post.images 也兜底，不会再触发 ComfyUI
                try {
                    const _ctx = getContext();
                    const _chatId = _ctx.chatId || 'default';
                    if (url) State.setPicUrl(_chatId, picTag, url);
                    const feedPostId = slot.dataset.feedPostId;
                    const feedPlatform = slot.dataset.feedPlatform;
                    const feedImgIdx = parseInt(slot.dataset.feedImgIdx || '0', 10) || 0;
                    if (url && feedPostId && feedPlatform) {
                        State.attachFeedPostImage(_chatId, feedPlatform, feedPostId, feedImgIdx, url);
                    }
                } catch {}
                return url;
            })
            .catch((err) => { picUrlCache.delete(picTag); throw err; });
        picUrlCache.set(picTag, promise);

        const stop = showPicWorking(slot, picTag);
        try {
            const url = await promise;
            stop();
            picStartedAt.delete(picTag);
            if (url) {
                slot.innerHTML = `<img src="${escapeHtml(url)}" class="phone-pic">`;
                applySelectionToResolvedCell(slot.closest('.phone-img-cell'), url);
            } else showPicFailed(slot, picTag, screen, '没有拿到图');
        } catch (err) {
            stop();
            // 点了"停止所有画图"：不算没画出来，回到"还没画，点一下画这张"
            if (err?.stopped) { picStopped.add(picTag); stoppedHere(); return; }
            console.error(err);
            showPicFailed(slot, picTag, screen, err.message || err);
        }
    });
}

// ─────────────────────────────────────────────────────────────────────────
// 电脑上的图已经删了、手机里还记着地址（0.22.2）
//
// 图的文件都在电脑的 ComfyUI 里，手机里只记地址。电脑上清过图（清理脚本、手动删 output 文件夹）以后，
// 手机里的图就是一排裂图。这里接住图片加载失败：
//   · 先问一下电脑：404 = 文件没了；连不上 = 电脑没开或者不在一个网里（这种不动存着的东西，等连上就好了）；
//   · 文件没了的：帖子、短信里的图换成"图不在了，点这里重新画"；人的形象把地址拿掉、种子留着，
//     联系人页上"一键抽形象"或者点开她"照原样重画"，画出来还是原来那个样子。
// 想一次清干净：设置 → 存储管理 → 一键清图。
// ─────────────────────────────────────────────────────────────────────────
const imgProbe = new Map();   // 地址 → Promise<'gone' | 'ok' | 'offline'>
function probeImage(url) {
    if (!imgProbe.has(url)) {
        const p = (async () => {
            try {
                const ctl = new AbortController();
                const timer = setTimeout(() => ctl.abort(), 6000);
                const r = await fetch(url, { cache: 'no-store', signal: ctl.signal });
                clearTimeout(timer);
                try { r.body?.cancel(); } catch { /* 不要紧 */ }
                if (r.status === 404) return 'gone';
                return r.ok ? 'ok' : 'offline';
            } catch { return 'offline'; }
        })();
        imgProbe.set(url, p);
        // 连不上的结果只留一小会儿：电脑开起来以后要能再试
        p.then((st) => { if (st !== 'gone') setTimeout(() => { if (imgProbe.get(url) === p) imgProbe.delete(url); }, 8000); });
    }
    return imgProbe.get(url);
}

let lostRefNames = new Set();
let lostRefTimer = null;
/** 人设图的文件没了：攒一小会儿一起处理，只重画一次界面、只提示一次。 */
function noteRefLost(url) {
    for (const n of State.markRefLost(url)) lostRefNames.add(n);
    if (!lostRefNames.size) return;
    clearTimeout(lostRefTimer);
    lostRefTimer = setTimeout(() => {
        const names = [...lostRefNames];
        lostRefNames = new Set();
        try { window.smartImageGen?.refreshNetAnchors?.(); } catch { /* 不要紧 */ }
        rerender();
        toastr.warning(`${names.length} 个人的形象图在电脑上已经删了：${names.slice(0, 6).join('、')}${names.length > 6 ? ' 等' : ''}。到联系人页点"一键抽形象"（或者点开她"照原样重画"），画出来还是原来那个样子。`, '形象的图不在了', { timeOut: 12000 });
    }, 600);
}

/** 帖子、短信里的一张图加载不出来：把它换成一块说明。 */
function showPicMissing(img, url, st) {
    if (!img.isConnected) return;
    const slot = img.closest('.phone-image-slot[data-pic]');
    const thumb = !slot && img.closest('.pf-img-cell, .xhs-card-img, .df-thumb-cell');      // 选图弹窗里的小方块、信息流卡片上的封面：地方小，只写几个字
    const tag = slot ? slot.dataset.pic : State.picTagForUrl(url);
    const box = document.createElement('div');
    box.className = `phone-pic-missing${thumb ? ' phone-pic-missing-small' : ''}`;
    if (st === 'offline') {
        box.innerHTML = thumb ? '看不了' : '连不上电脑上的画图服务，这张图暂时看不了<br><span class="phone-pic-retry">再试一次</span>';
        if (!thumb) box.addEventListener('click', (e) => { e.stopPropagation(); imgProbe.delete(url); rerender(); });
    } else if (thumb) {
        box.textContent = '图不在了';
    } else if (tag) {
        box.innerHTML = '这张图在电脑上已经删了<br><span class="phone-pic-retry">点这里重新画</span>';
        box.addEventListener('click', (e) => {
            e.stopPropagation();
            box.textContent = '这就重新画…';
            const r = State.forgetImageUrls((u) => u === url);
            for (const t of [tag, ...r.tags]) picUrlCache.delete(t);
            imgProbe.delete(url);
            rerender();
        }, { once: true });
    } else {
        box.textContent = '这张图在电脑上已经删了（不知道当初是怎么画的，没法重画）';
    }
    img.replaceWith(box);
    if (slot) slot.classList.remove('phone-pic-working');
}

function onPhoneImgError(e) {
    const img = e.target;
    if (!(img instanceof HTMLImageElement)) return;
    if (Unmask.onImgError(img)) return;      // 去码换上的那张没了：换回带黑条的
    const url = img.getAttribute('src') || '';
    if (!State.isComfyViewUrl(url)) return;
    const isRef = refImageInUse(url);
    probeImage(url).then((st) => {
        if (st === 'ok') return;
        if (isRef) { if (st === 'gone') noteRefLost(url); return; }      // 头像本来就有"没图时放一个字"的样子，连不上时不用另外说明
        showPicMissing(img, url, st);
    });
}

function rerollPicSlot(picTag) {
    picUrlCache.delete(picTag);
    picStopped.delete(picTag);
    // v0.14.47 一起清持久化 — 否则下次进 ST 还是旧 URL
    // v0.14.78 同时清掉 v0.14.78 写回 post.images 的自动 URL（resolvedFromPic 模式）
    // 否则 reroll 后下次 render 仍看到 post.images 里的旧 URL（slot 永远不会创建）
    try {
        const _ctx = getContext();
        const _chatId = _ctx.chatId || 'default';
        State.deletePicUrl(_chatId, picTag);
        State.detachFeedPostImageByPic(_chatId, picTag);
    } catch {}
    const screen = phoneRoot?.querySelector('#smart-phone-screen');
    if (!screen) return;
    // Find the slot by its data-pic value, mark it for reroll, and reset so triggerPicSlots will re-process it.
    // The reroll flag tells generateFromPicTag to ignore the locked seed → produces a different image.
    screen.querySelectorAll('.phone-image-slot[data-pic]').forEach((slot) => {
        if (slot.dataset.pic === picTag) {
            slot.removeAttribute('data-loaded');
            slot.dataset.reroll = '1';
            slot.innerHTML = '生成中…';
        }
    });
    triggerPicSlots(screen);
}

// Public API for image-gen extension
window.smartPhone = {
    getContacts: () => State.load().contacts,
    findContact: (name) => State.findContact(name),
    getCurrentModel: () => State.load().imageGen.currentModel,
    // 换画图模型（跟在设置页里点是同一件事：人设图换成新模型那一套，正在画的停下按新模型重画）
    setCurrentModel: (model, opt) => handleModelChange(model, opt),
    // 一键抽形象抽到哪儿了（没在抽是 null）
    batchRefState: () => (batchRefRun ? { ...batchRefRun } : null),
    getComfyuiUrl: () => getActiveComfyuiUrl(),
    // v0.14.96 一键清图用：清掉短信、群聊、帖子记着的图片地址，人设图不动
    resetPicCaches: (opt) => resetPicCaches(opt),
    // smart-image-gen 找到连得上的 ComfyUI 地址时写回来，两边记的保持一致
    setComfyuiUrl: (url) => { handleComfyuiUrlChange(url, IS_TOUCH_DEVICE); },
    getWorkflowPath: (model) => State.load().imageGen.workflowPaths[model],
    // v0.14.0 暴露给 smart-image-gen 调群成员 anchor
    findContactById: (id) => State.findContactById(id),
    findGroup: (id) => State.findGroup(id),
    resolveGroupMembers: (group) => State.resolveGroupMembers(group),
    // v0.14.8 陌生人锚点 API（smart-image-gen 调用，chat-scoped）
    getStrangerAnchor: (chatId, name) => State.getStrangerAnchor(chatId, name),
    // v28-U5 画图插件画第一张时替没写人设的新人物记下长相：记下的是新的人，刷新一下，气泡下面的"一键保存"马上出来（原来要等下一次重画界面）
    saveStrangerAnchor: (chatId, name, data) => {
        const fresh = !State.getStrangerAnchor(chatId, name);
        const ok = State.saveStrangerAnchor(chatId, name, data);
        if (ok && fresh) { clearTimeout(window.__spStrangerRefresh); window.__spStrangerRefresh = setTimeout(() => refreshAfterEvent(chatId), 400); }
        return ok;
    },
    incrementStrangerAppearCount: (chatId, name) => State.incrementStrangerAppearCount(chatId, name),
    listStrangerAnchors: (chatId) => State.listStrangerAnchors(chatId),
    removeStrangerAnchor: (chatId, name) => State.removeStrangerAnchor(chatId, name),
    // 0.22.0 这个聊天里网上认识的人：长相、岁数给画图插件（衣服由它的服装库配）
    getNetAnchors: () => netFriendsOf(getContext().chatId || 'default').map(Social.netFriendAnchor).filter(Boolean),
    // 画图插件画出打了黑条的图：没黑条那一份的地址记到这个聊天里（匿名论坛"去码"，lib/dark-unmask.js）
    noteCleanCopy: (barUrl, cleanUrl, opt) => Unmask.noteCleanCopy(getContext().chatId || 'default', barUrl, cleanUrl, opt),
    // v28-U8 他自己的形象（这张卡、眼下这个画图模型下）：画图插件画到男主时用 { name, base, race, age, outfits, faceSalt, user:true }；没有返回 null
    userLook: () => MeetRun.userLookForImageGen(),
    // v28-U8 他眼下跟谁当面在一块儿（{ thread, people, place } 或 null）
    meetNow: () => { const m = State.getChatState(getContext().chatId || 'default').meet; return m ? { thread: m.thread, people: [...(m.people || [])], place: m.place || '' } : null; },
};

// ─────────────────────────────────────────────────────────────────────────
// v0.14.0 群聊 modal handlers
// ─────────────────────────────────────────────────────────────────────────

// v0.14.4 modal 插入容器：限制在 .smart-phone-frame 里，配合 CSS position:absolute 不超出手机壳
function getModalContainer() {
    return phoneRoot?.querySelector('.smart-phone-frame') || phoneRoot;
}

// v0.14.2 长按/右键聊天列表项 → 弹删除该聊天菜单
function showChatDeleteMenu(threadId, isGroup, anchorEl) {
    if (!phoneRoot) return;
    const existing = phoneRoot.querySelector('#phone-chat-delete-menu');
    if (existing) existing.remove();
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';

    let label;
    if (isGroup) {
        const g = State.findGroup(threadId);
        if (!g) return;
        label = `「${g.name}」`;
    } else {
        label = `「${threadId}」`;
    }

    const html = `<div class="phone-modal-bg" id="phone-chat-delete-menu">
        <div class="phone-modal" style="max-width:320px;">
            <div class="phone-modal-hd">删除聊天</div>
            <div class="phone-modal-body">
                <p style="margin:8px 0;font-size:14px;color:var(--sp-fg-333333, #333);">确定删除聊天 ${escapeHtml(label)}？</p>
                <p style="margin:0;font-size:12px;color:var(--sp-fg-888888, #888);">${isGroup ? '群聊将进入软删除（30 天可恢复）' : '聊天记录会清空，联系人本身保留（仍可重新开启聊天）'}</p>
            </div>
            <div class="phone-modal-ft">
                <button class="phone-btn" data-modal-cancel>取消</button>
                <button class="phone-btn phone-btn-warn" id="phone-chat-delete-confirm">删除</button>
            </div>
        </div>
    </div>`;
    getModalContainer().insertAdjacentHTML('beforeend', html);
    const modal = phoneRoot.querySelector('#phone-chat-delete-menu');
    if (!modal) return;
    const close = () => modal.remove();
    modal.querySelectorAll('[data-modal-cancel]').forEach(b => b.addEventListener('click', close));
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    modal.querySelector('#phone-chat-delete-confirm')?.addEventListener('click', () => {
        if (isGroup) {
            State.softDeleteGroup(threadId);
            toastr.success('群聊已删除（30 天可恢复）');
        } else {
            State.deactivateChatThread(chatId, threadId);
            toastr.success('聊天已删除');
        }
        close();
        if (currentThread === threadId) currentThread = null;
        rerender();
    });
}

// ── 暗格楼主和他帖里的女人进群（代理 E，提示词在 lib/dark-group.js）──
/** 拉人进群以后：群里有暗格楼主和他发过的女人时，记一条"他们在群里碰上了"（只有他们知道）。added = 这一回拉进来的人。 */
function logDarkJoin(gid, added = []) {
    try {
        const g = State.findGroup(gid);
        const chatId = getContext().chatId || 'default';
        if (!g) return;
        const members = groupMembersHere(g, chatId).map(m => ({ name: m.nameSnapshot, contact: m.contact }));
        for (const ev of DarkGroup.joinEvents({ userName: getContext().name1 || '他', groupName: g.name, gid, members, added, cs: State.getChatState(chatId) })) Journal.log(chatId, ev);
    } catch (e) { console.warn('[smart-phone] 记事件（暗格楼主进群）', e); }
}
/** "拉她进群"：开建群的框，默认勾上这个楼主和他发过的女人（还能再勾别人）。 */
function openDarkGroup(opName) {
    const c = State.findContact(opName);
    if (!c || !DarkGroup.isDarkOp(c)) return;
    const chatId = getContext().chatId || 'default';
    const s = State.load();
    const here = s.worldbook?.showAllContacts ? s.contacts.filter(x => !x.net) : partitionContacts(s.contacts, getActiveBookNames()).visible;
    openCreateGroupModal(DarkGroup.groupPreset(c, State.getChatState(chatId), here.map(x => x.name), (State.load().groups || []).filter(g => !g.deletedAt).map(g => g.name)));
}

// preset（可选）：{ name, pick: [名字] } 预先填好群名、勾上这几个人（暗格楼主"拉她进群"用）。绑在按钮上时第一个参数是点击事件，不算
function openCreateGroupModal(preset = null) {
    if (!Array.isArray(preset?.pick)) preset = null;
    const existing = phoneRoot?.querySelector('#phone-create-group-modal');
    if (existing) existing.remove();
    if (!phoneRoot) return;
    getModalContainer().insertAdjacentHTML('beforeend', renderCreateGroupModal());
    const modal = phoneRoot.querySelector('#phone-create-group-modal');
    if (!modal) return;
    const close = () => modal.remove();
    modal.querySelectorAll('[data-modal-cancel]').forEach(b => b.addEventListener('click', close));
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

    const nameInput = modal.querySelector('#phone-create-group-name');
    const memberList = modal.querySelector('#phone-create-group-members');
    const confirmBtn = modal.querySelector('#phone-create-group-confirm');
    if (!confirmBtn) return; // 联系人 < 2 时无 confirm 按钮

    const updateConfirm = () => {
        const checked = modal.querySelectorAll('.phone-member-checkbox:checked');
        const name = nameInput?.value.trim() || '';
        confirmBtn.textContent = `创建 (${checked.length})`;
        confirmBtn.disabled = checked.length < 2 || !name;
    };
    nameInput?.addEventListener('input', updateConfirm);
    memberList?.addEventListener('change', updateConfirm);
    if (preset) {
        if (nameInput && preset.name) nameInput.value = preset.name;
        modal.querySelectorAll('.phone-member-checkbox').forEach((b) => { if (preset.pick.includes(b.dataset.name)) b.checked = true; });
        updateConfirm();
    }

    confirmBtn?.addEventListener('click', () => {
        const name = nameInput?.value.trim();
        if (!name) { toastr.warning('请输入群名'); return; }
        const checked = [...modal.querySelectorAll('.phone-member-checkbox:checked')];
        if (checked.length < 2) { toastr.warning('至少选 2 个成员'); return; }
        const memberContactIds = checked.map(c => c.dataset.cid);
        try {
            // v0.14.23 群聊建立时捕获当前激活世界书（同 contact sourceBook 逻辑）
            const sourceBook = getActiveBookNames();
            const gid = State.createGroup({ name, memberContactIds, sourceBook });
            toastr.success(`已创建群聊「${name}」`);
            try {
                const names = checked.map(c => c.dataset.name).filter(Boolean);
                const nets = names.filter(n => State.findContact(n)?.net);
                const cid = getContext().chatId || 'default';
                Journal.log(cid, {
                    kind: 'groupjoin', who: names, venue: `group:${gid}`,
                    text: `${getContext().name1 || '他'} 建了群「${name}」，拉进来 ${names.join('、')}${nets.length ? `（${nets.join('、')} 是他在网上认识的）` : ''}`,
                });
            } catch (e) { console.warn('[smart-phone] 记事件', e); }
            logDarkJoin(gid, checked.map(c => c.dataset.name).filter(Boolean));
            close();
            currentApp = 'messages'; currentMessagesSubTab = 'chats';
            currentThread = gid;
            rerender();
        } catch (err) {
            toastr.error(err.message || '创建失败');
        }
    });
}

function openGroupPhotoModeModal(groupId) {
    const existing = phoneRoot?.querySelector('#phone-group-photo-modal');
    if (existing) existing.remove();
    if (!phoneRoot) return;
    getModalContainer().insertAdjacentHTML('beforeend', renderGroupPhotoModeModal(groupId));
    const modal = phoneRoot.querySelector('#phone-group-photo-modal');
    if (!modal) return;
    const close = () => modal.remove();
    modal.querySelectorAll('[data-modal-cancel]').forEach(b => b.addEventListener('click', close));
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    modal.querySelectorAll('.phone-mode-item').forEach(btn => {
        btn.addEventListener('click', () => {
            const mode = btn.dataset.mode;
            const gid = btn.dataset.groupId;
            close();
            openGroupPhotoMemberPick(gid, mode);
        });
    });
}

function openGroupPhotoMemberPick(groupId, mode) {
    const existing = phoneRoot?.querySelector('#phone-group-photo-pick-modal');
    if (existing) existing.remove();
    if (!phoneRoot) return;
    getModalContainer().insertAdjacentHTML('beforeend', renderGroupPhotoMemberPickModal({ groupId, mode }));
    const modal = phoneRoot.querySelector('#phone-group-photo-pick-modal');
    if (!modal) return;
    const close = () => modal.remove();
    modal.querySelectorAll('[data-modal-cancel]').forEach(b => b.addEventListener('click', close));
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

    // 引导跳联系人 tab 补外貌
    modal.querySelectorAll('.phone-anchor-go-link').forEach(a => {
        a.addEventListener('click', (e) => {
            e.preventDefault();
            close();
            currentApp = 'messages';
            currentMessagesSubTab = 'contacts';
            currentThread = null;
            rerender();
            toastr.info('请点「AI」给该联系人生成外貌锚点，再回群聊重试');
        });
    });

    const confirmBtn = modal.querySelector('#phone-group-photo-confirm');
    const min = parseInt(confirmBtn.dataset.min, 10);
    const max = parseInt(confirmBtn.dataset.max, 10);

    const updateConfirm = () => {
        const checked = modal.querySelectorAll('.phone-photo-member-checkbox:checked');
        confirmBtn.textContent = `生成 (${checked.length}/${max})`;
        confirmBtn.disabled = checked.length < min || checked.length > max;
    };
    modal.addEventListener('change', (e) => {
        if (e.target.classList?.contains('phone-photo-member-checkbox')) {
            const checked = modal.querySelectorAll('.phone-photo-member-checkbox:checked');
            if (checked.length > max) {
                e.target.checked = false;
                toastr.warning(`最多选 ${max} 人`);
            }
            updateConfirm();
        }
    });

    confirmBtn?.addEventListener('click', () => {
        const checked = [...modal.querySelectorAll('.phone-photo-member-checkbox:checked')];
        if (checked.length < min) { toastr.warning(`至少选 ${min} 人`); return; }
        const targetMembers = checked.map(c => c.dataset.name);
        const scene = modal.querySelector('#phone-group-photo-scene')?.value.trim() || '';
        close();
        submitGroupPhotoCommand({ groupId, mode, targetMembers, scene });
    });
}

async function submitGroupPhotoCommand({ groupId, mode, targetMembers, scene }) {
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const time = Protocol.nowHHMM();
    const group = State.findGroup(groupId);
    if (!group) return;
    const members = State.resolveGroupMembers(group);
    const memberNames = members.map(m => m.nameSnapshot);
    const activeMemberNames = members.filter(m => !m.isDeleted).map(m => m.nameSnapshot);

    const modeDescMap = {
        selfie: '让 ' + targetMembers.join('、') + ' 发自拍',
        group_photo: targetMembers.join('、') + ' 合影',
        paired_group_photo: '分组合照：' + targetMembers.join('、'),
        one_post_others_comment: targetMembers[0] + ' 发图，其他人评价',
        each_own_scene: targetMembers.join('、') + ' 各自发不同场景',
        ffm: targetMembers.join('、') + ' 一起伺候你（多女一男）',
        mmf: targetMembers[0] + ' 被几个男人一起弄（多男一女）',
    };
    // 多人照片：画面由画图插件从姿势库的"多人"那一组里按先后定好三张
    let shots = [];
    pendingGroupShots = null;
    if (mode === 'ffm' || mode === 'mmf') {
        const cast = mode === 'ffm'
            ? (targetMembers.length >= 3 ? 'fffm' : 'ffm')
            : (/一群|一帮|好几个|三个|四个|五个|很多|轮/.test(scene) ? 'mmmf' : 'mmf');
        shots = (await window.smartImageGen?.castShots?.(cast, 3)) || [];
        if (!shots.length) { toastr.warning('多人的照片要画图插件和电脑上的姿势库都开着（双击"启动画图"）'); return; }
        const stamp = Date.now().toString(36);
        const who = mode === 'ffm' ? targetMembers : [targetMembers[0]];
        pendingGroupShots = {
            groupId, group: group.name,
            from: who,
            subjects: shots.map(() => [...who]),
            tags: shots.map((sh, i) => `<pic SUBJECTS="${who.join(',').replace(/["<>]/g, '')}" pose="${sh.pose}" cast="${sh.cast || cast}" zh="${String(sh.zh || '').replace(/["<>]/g, '').slice(0, 80)}" n="multi_${stamp}_${i}" prompt="${String(sh.tags || '').replace(/["<>]/g, '')}${/(?<![a-z])nude(?![a-z])/.test(sh.tags || '') || sh.level !== 'explicit' ? '' : ', nude'}"/>`),
        };
    }
    State.appendGroupMessages(chatId, groupId, [{
        from: ctx.name1 || '我',
        type: 'text',
        content: `[群聊生图指令] ${modeDescMap[mode] || mode}${scene ? `（场景：${scene}）` : ''}`,
        time, me: true,
    }]);
    rerender();

    const ta = document.querySelector('#send_textarea');
    if (!ta) { toastr.error('找不到酒馆输入框'); return; }
    const ooc = Protocol.buildGroupPostCommandOOC({
        groupName: group.name,
        memberNames, activeMemberNames,
        mode, targetMembers, scene, time,
        shots: shots.map(sh => sh.zh),
    });
    const safeOoc = Protocol.makeRequestSafe(ooc);
    noteSentThread(chatId, groupId);   // 回话回来时认这个群（代号 Z）
    ta.value = wellFormed(`${Story.requestFloorLabel({ kind: 'grouppic', group: group.name, text: scene })} <Request: ${safeOoc}>`);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#send_but')?.click();
}

// v0.14.10 陌生人 modal handlers
function openStrangerEditModal(name) {
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const sa = State.getStrangerAnchor(chatId, name);
    if (!sa) return;
    const html = `<div class="phone-modal-bg" id="phone-stranger-edit-modal">
        <div class="phone-modal">
            <div class="phone-modal-hd">修改陌生角色：${escapeHtml(name)}</div>
            <div class="phone-modal-body">
                <div class="phone-form-row">
                    <label class="phone-form-label">类别</label>
                    <select id="phone-stranger-kind" class="phone-input">
                        <option value="fictional_female"${sa.kind === 'fictional_female' ? ' selected' : ''}>女 · 虚构</option>
                        <option value="fictional_male"${sa.kind === 'fictional_male' ? ' selected' : ''}>男 · 虚构</option>
                        <option value="real_origin_female"${sa.kind === 'real_origin_female' ? ' selected' : ''}>女 · 现实有原型</option>
                    </select>
                </div>
                <div class="phone-form-row">
                    <label class="phone-form-label">外貌锚点 booru tags</label>
                    <textarea id="phone-stranger-core" class="phone-input" rows="4" style="width:100%;font-family:monospace;font-size:12px;">${escapeHtml(sa.core)}</textarea>
                    <p class="phone-hint" style="font-size:11px;color:var(--sp-fg-888888, #888);margin-top:4px;">每次该角色出现时自动注入这组 tag 保持视觉一致</p>
                </div>
                <div class="phone-form-row">
                    <label class="phone-form-label">出现次数 / 首次时间</label>
                    <p style="margin:4px 0;font-size:12px;color:var(--sp-fg-666666, #666);">${sa.appearCount || 1} 次 · ${new Date(sa.firstSeen || 0).toLocaleString()}</p>
                </div>
            </div>
            <div class="phone-modal-ft">
                <button class="phone-btn" data-modal-cancel>取消</button>
                <button class="phone-btn phone-btn-primary" id="phone-stranger-save">保存</button>
            </div>
        </div>
    </div>`;
    const existing = phoneRoot?.querySelector('#phone-stranger-edit-modal');
    if (existing) existing.remove();
    getModalContainer().insertAdjacentHTML('beforeend', html);
    const modal = phoneRoot.querySelector('#phone-stranger-edit-modal');
    if (!modal) return;
    const close = () => modal.remove();
    modal.querySelectorAll('[data-modal-cancel]').forEach(b => b.addEventListener('click', close));
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    modal.querySelector('#phone-stranger-save')?.addEventListener('click', () => {
        const newKind = modal.querySelector('#phone-stranger-kind')?.value || sa.kind;
        const newCore = modal.querySelector('#phone-stranger-core')?.value.trim();
        if (!newCore) { toastr.warning('外貌 tag 不能为空'); return; }
        State.updateStrangerAnchor(chatId, name, { kind: newKind, core: newCore });
        toastr.success('已更新');
        close();
        rerender();
    });
}

function promoteStrangerHandler(name) {
    // v0.14.42 弹完整 preview modal（不再单行 confirm）让用户预览 profile 后决定
    openPromoteStrangerPreviewModal(name);
}

// v0.14.43 换不同 NPC handler — user 点 🎲 后：
// 1. 把 X 加入 rerollExclusion 集（持续到下次 AI 回复后清空）
// 2. 删 strangerAnchor[X]（释放视觉锚）
// 3. pop 最后一批 NPC 消息（包含含 X 的 SMS）
// 4. trigger ST regenerate
// 5. onPromptReady 会读 rerollExclusion 注入 OOC："上次叫 X 的 NPC 不合适，请引入完全不同的"
// 6. AI 重出 → 新 NPC_PROFILE + 新 SUBJECT
async function rerollAsDifferentNpcHandler(name) {
    if (!confirm(`换一个跟「${name}」**完全不同**的 NPC？\n\n会：\n1. 删除当前「${name}」的视觉档案（chat-scoped strangerAnchor）\n2. 撤销上一回合 AI 回复\n3. 让 ST 重新生成，要求 AI 引入跟「${name}」完全不同的新 NPC（姓名/外貌/身份/性格都换）\n\n确认？`)) return;

    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    if (!currentThread) { toastr.warning('请先打开一个聊天'); return; }

    // 1. 加入排除名单（窗口级临时集合）
    if (!window.__smartPhone_rerollExcludeNpcs) window.__smartPhone_rerollExcludeNpcs = new Set();
    window.__smartPhone_rerollExcludeNpcs.add(name);

    // 2. 删 stranger anchor
    State.removeStrangerAnchor(chatId, name);

    // 3. pop 最后一批 NPC 消息（同 handleReroll 流程）
    // v0.14.44 audit fix: 与 handleReroll 对齐 — 群聊路径用 popLastGroupNpcBatch
    // （🆕chip 当前只在 renderBubble 渲染、不在 renderGroupBubble，但保守加分支防 chip 后续也接入群聊渲染）
    const isGroup = isGroupThread(currentThread);
    const removed = isGroup
        ? State.popLastGroupNpcBatch(chatId, currentThread)
        : State.popLastNpcBatch(chatId, currentThread);
    if (!removed.length) {
        toastr.warning('没有可撤销的 AI 回复（可能聊天已被手动清理）');
        window.__smartPhone_rerollExcludeNpcs.delete(name);
        return;
    }
    // v0.14.47 同步清持久化 picUrls
    const removedPics = removed.filter(m => m.pic).map(m => m.pic);
    for (const tag of removedPics) picUrlCache.delete(tag);
    State.deletePicUrlsBatch(chatId, removedPics);
    rerender();

    // 4. trigger ST regenerate
    try {
        const { Generate, is_send_press } = await import('../../../../script.js');
        if (is_send_press) { toastr.warning('正在生成中，请稍候'); return; }
        toastr.info(`已删除「${name}」+ 撤销上一回合，让 AI 重出一个不同的 NPC`);
        Generate('regenerate');
    } catch (err) {
        console.error('[smart-phone v0.14.43] reroll-different-npc failed:', err);
        toastr.error('重新生成失败');
        window.__smartPhone_rerollExcludeNpcs.delete(name); // 失败时撤回
    }
}

// v0.14.42 升级陌生人为联系人时的 preview modal（含完整 profile + 外貌锚预览）
function openPromoteStrangerPreviewModal(name) {
    if (!phoneRoot) return;
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    const sa = State.getStrangerAnchor(chatId, name);
    if (!sa) {
        toastr.error(`找不到陌生角色「${name}」的人设档案`);
        return;
    }
    const existing = document.getElementById('phone-promote-modal');
    if (existing) existing.remove();
    const modal = document.createElement('div');
    modal.id = 'phone-promote-modal';
    modal.className = 'phone-forward-modal';
    const activeBooks = getActiveBookNames();
    const kindLabel = ({ real_origin_female: '写实女', fictional_female: '二次元/古风女', real_origin_male: '写实男', fictional_male: '二次元/古风男' })[sa.kind] || sa.kind;
    // v0.14.44 用已有的 .phone-forward-card 结构（之前用 .phone-forward-modal-content 等 4 个类名都没 CSS
    // → 内容溢出手机壳，弹窗里的 pre 不滚动而是把整个 modal 撑高，造成 UI bug 截图里的混乱布局）
    const profileHtml = sa.profile
        ? `<pre class="phone-promote-profile-pre">${escapeHtml(sa.profile)}</pre>`
        : '<em>无完整人设档案，仅有外貌 booru</em>';
    modal.innerHTML = `
        <div class="phone-forward-card">
            <div class="phone-forward-header">
                <span>升级 NPC 为正式联系人</span>
                <button class="phone-forward-close" type="button">${icon('close', 18)}</button>
            </div>
            <div class="phone-forward-body">
                <div><b>姓名：</b>${escapeHtml(name)}</div>
                <div><b>类型：</b>${escapeHtml(kindLabel)}（${escapeHtml(sa.kind || '')}）</div>
                <div><b>世界书归属：</b>${activeBooks.length ? escapeHtml(activeBooks.join(' / ')) : '<em>无激活世界书</em>'}</div>
                <div><b>外貌 booru anchor：</b>
                    <code class="phone-promote-booru-code">${escapeHtml(sa.core || '未提取')}</code>
                </div>
                <div><b>完整人设：</b>${profileHtml}</div>
                <p class="phone-promote-warn">
                    ${icon('warn', 14)} 升级后：
                    <br>· 自动加入当前激活的世界书（${activeBooks.length ? escapeHtml(activeBooks.join(',')) : '无'}）
                    <br>· tempOrigin=true → 不会主动出现在朋友圈/小红书/论坛 fresh feed
                    <br>· 仅当你在聊天里主动 cue 时 AI 才会让 ta 出现
                    <br>· 完整人设写入 contact.rawContent，联系人里的"AI"按钮可重新提取 anchor
                </p>
            </div>
            <div class="phone-forward-footer">
                <button class="phone-forward-cancel" id="phone-promote-cancel" type="button">取消</button>
                <button class="phone-forward-submit" id="phone-promote-confirm" type="button">确认升级</button>
            </div>
        </div>
    `;
    (getModalContainer() || phoneRoot).appendChild(modal);
    modal.querySelector('.phone-forward-close').addEventListener('click', () => modal.remove());
    modal.querySelector('#phone-promote-cancel').addEventListener('click', () => modal.remove());
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
    modal.querySelector('#phone-promote-confirm').addEventListener('click', () => {
        const ok = State.promoteStrangerToContact(chatId, name, activeBooks);
        if (ok) {
            toastr.success(`「${name}」已升级为联系人，可在联系人 tab 看到`);
            modal.remove();
            rerender();
        } else {
            toastr.error('升级失败');
        }
    });
}

function deleteStrangerHandler(name) {
    if (!confirm(`删除陌生角色「${name}」的外貌锚点？\n\n删除后下次该角色再出现时会重新抽取外貌（可能跟之前不一样）。`)) return;
    const ctx = getContext();
    const chatId = ctx.chatId || 'default';
    State.removeStrangerAnchor(chatId, name);
    toastr.success('已删除');
    rerender();
}

function openGroupSettingsModal(groupId) {
    const group = State.findGroup(groupId);
    if (!group) return;
    const chatIdHere = getContext().chatId || 'default';
    const members = State.resolveGroupMembers(group);
    // 12-19 已有的群也能把人加进来、踢出去（网友也一样）
    const memberRow = (m) => {
        const otherChat = !!(m.contact?.net && m.contact.netChat !== chatIdHere);
        const tag = m.isDeleted ? '(已删除)' : otherChat ? '别的聊天里的网友' : (m.hasAnchor ? '有外貌' : '无外貌');
        const tagClass = m.isDeleted || otherChat ? 'phone-anchor-deleted' : (m.hasAnchor ? 'phone-anchor-ok' : 'phone-anchor-warn');
        return `<div class="phone-group-settings-row">
            <span>${escapeHtml(m.nameSnapshot)}${m.contact?.net ? `<small class="phone-pick-net">（${escapeHtml(DarkGroup.opTag(m.contact, State.getChatState(chatIdHere)) || '网友')}）</small>` : ''}</span>
            <span class="${tagClass}">${tag}</span>
            <button type="button" class="phone-btn sp-grp-kick" data-cid="${escapeHtml(m.contactId)}" title="踢出群">踢出</button>
        </div>`;
    };
    // 成员、拉人进群的名单都按大家族分组、可以折叠（12-19）
    const memberRows = renderGrouped(groupContacts(members, { contactOf: m => m.contact || { name: m.nameSnapshot } }), memberRow, { scope: 'grp-members' });
    const inGroup = new Set(members.map(m => m.contactId));
    const s0 = State.load();
    const candidates = [
        ...(s0.worldbook?.showAllContacts ? s0.contacts.filter(c => !c.net) : partitionContacts(s0.contacts, getActiveBookNames()).visible),
        ...netFriendsOf(chatIdHere),
    ].filter(c => c?.id && !inGroup.has(c.id));
    const addRow = candidates.length ? `<div class="phone-form-row sp-grp-add">
            <label class="phone-form-label">拉人进群（勾上要拉的人，标题行上"全选"拉一整家）</label>
            <div class="phone-member-list sp-grp-add-list">${renderGrouped(groupContacts(candidates), c => `<label class="phone-member-pick">
                    <input type="checkbox" class="sp-grp-add-check" data-cid="${escapeHtml(c.id)}">
                    <span class="phone-pick-name">${escapeHtml(c.name)}${c.net ? `<small class="phone-pick-net">（${escapeHtml(DarkGroup.opTag(c, State.getChatState(chatIdHere)) || `网友${c.netData?.gender === '男' ? '，男' : ''}`)}）</small>` : ''}</span>
                </label>`, { scope: 'grp-add', selectAll: true })}</div>
            <div class="sp-grp-add-row">
                <button type="button" class="phone-btn phone-btn-primary" id="sp-grp-add-btn" disabled>${icon('plus', 14)} 拉进来</button>
            </div>
        </div>` : '';
    const html = `<div class="phone-modal-bg" id="phone-group-settings-modal">
        <div class="phone-modal">
            <div class="phone-modal-hd">群设置</div>
            <div class="phone-modal-body">
                <div class="phone-form-row">
                    <label class="phone-form-label">群名</label>
                    <input type="text" id="phone-group-rename-input" class="phone-input" value="${escapeHtml(group.name)}" maxlength="20">
                </div>
                <div class="phone-form-row">
                    <label class="phone-form-label">成员 (${members.filter(m => !m.isDeleted).length} 人)</label>
                    <div class="phone-group-settings-members">${memberRows}</div>
                </div>
                ${addRow}
            </div>
            <div class="phone-modal-ft">
                <button class="phone-btn" data-modal-cancel>取消</button>
                <button class="phone-btn phone-btn-warn" id="phone-group-delete-btn">删除</button>
                <button class="phone-btn phone-btn-primary" id="phone-group-rename-confirm">保存</button>
            </div>
        </div>
    </div>`;
    const existing = phoneRoot?.querySelector('#phone-group-settings-modal');
    if (existing) existing.remove();
    getModalContainer().insertAdjacentHTML('beforeend', html);
    const modal = phoneRoot.querySelector('#phone-group-settings-modal');
    const close = () => modal.remove();
    modal.querySelectorAll('[data-modal-cancel]').forEach(b => b.addEventListener('click', close));
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

    const userName = getContext().name1 || '他';
    const logJoin = (text, who) => {
        try { Journal.log(chatIdHere, { kind: 'groupjoin', who, venue: `group:${groupId}`, text }); } catch (e) { console.warn('[smart-phone] 记事件', e); }
    };
    modal.querySelectorAll('.sp-grp-kick').forEach(b => b.addEventListener('click', () => {
        const g = State.findGroup(groupId);
        if (!g) return;
        const left = (g.members || []).filter(m => m.contactId !== b.dataset.cid);
        if (left.length < 2) { toastr.warning('群里至少要留 2 个人'); return; }
        const gone = (g.members || []).find(m => m.contactId === b.dataset.cid);
        const goneName = State.findContactById(b.dataset.cid)?.name || gone?.nameSnapshot || '';
        if (!confirm(`把 ${goneName} 踢出群「${g.name}」？`)) return;
        State.updateGroup(groupId, { members: left });
        logJoin(`${userName} 把 ${goneName} 踢出了群「${g.name}」`, [...left.map(m => m.nameSnapshot), goneName]);
        toastr.success(`${goneName} 已经不在群里了`);
        modal.remove();
        rerender();
        openGroupSettingsModal(groupId);
    }));
    // 拉人进群：勾几个拉几个（一次能拉一整家）
    const addBtn = modal.querySelector('#sp-grp-add-btn');
    const pickedToAdd = () => [...modal.querySelectorAll('.sp-grp-add-check:checked')].map(b => State.findContactById(b.dataset.cid)).filter(Boolean);
    modal.querySelector('.sp-grp-add-list')?.addEventListener('change', () => {
        const n = pickedToAdd().length;
        if (addBtn) { addBtn.disabled = !n; addBtn.innerHTML = `${icon('plus', 14)} 拉进来${n ? `（${n} 人）` : ''}`; }
    });
    addBtn?.addEventListener('click', () => {
        const g = State.findGroup(groupId);
        const adds = pickedToAdd();
        if (!g || !adds.length) return;
        State.updateGroup(groupId, { members: [...(g.members || []), ...adds.map(c => ({ contactId: c.id, nameSnapshot: c.name }))] });
        const nets = adds.filter(c => c.net && !DarkGroup.isDarkOp(c)).map(c => c.name);   // 暗格楼主认识他发过的女人，不算"互不认识"（E）
        const names = adds.map(c => c.name).join('、');
        logJoin(`${userName} 把 ${names} 拉进了群「${g.name}」${nets.length ? `（${nets.join('、')} 是他在网上认识的，跟群里的人互不认识）` : ''}`,
            [...(g.members || []).map(m => m.nameSnapshot), ...adds.map(c => c.name)]);
        logDarkJoin(groupId, adds.map(c => c.name));
        toastr.success(`${names} 进群了`);
        modal.remove();
        rerender();
        openGroupSettingsModal(groupId);
    });
    modal.querySelector('#phone-group-rename-confirm')?.addEventListener('click', () => {
        const newName = modal.querySelector('#phone-group-rename-input')?.value.trim();
        if (!newName) { toastr.warning('群名不能为空'); return; }
        State.updateGroup(groupId, { name: newName });
        toastr.success('已保存');
        close();
        rerender();
    });
    modal.querySelector('#phone-group-delete-btn')?.addEventListener('click', () => {
        if (!confirm(`确定删除群聊「${group.name}」？聊天记录保留 30 天可恢复。`)) return;
        State.softDeleteGroup(groupId);
        toastr.success('群聊已删除');
        close();
        currentThread = null;
        rerender();
    });
}
