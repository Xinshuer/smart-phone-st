// Settings app — worldbook import, contacts, model selection
import { load, save, upsertContact, removeContact, getWorldContext } from '../state.js';
import { listClassifiedEntries, entryToContact, guessName, getActiveBookNames } from '../worldbook.js';
import { API_PRESETS, MODEL_SUGGESTIONS } from '../phone-api.js';
import { escapeHtml } from '../util.js';
import { renderSchedSettings, bindSchedSettings } from './notify.js';   // 后台事件频率（v27-S）
import { stickerSettingsBody, bindStickerSettings } from './stickers-ui.js';   // 表情包（v27-H2）
import { renderClockSettings, bindClockSettings } from './clock-panel.js';   // 时间（v27-T）
import * as Theme from '../theme.js';   // 夜间模式（0.27）

import { icon } from '../icons.js';
// Module-level toggle for "show all contacts (including inactive worldbooks)"
let showAllContactsFlag = false;
export function getShowAllContactsFlag() { return showAllContactsFlag; }
export function setShowAllContactsFlag(v) { showAllContactsFlag = !!v; }

// Filter helper used by contacts section. Active books = ST-active + cross-world sharing.
// A contact is visible if:
//   - showAllContactsFlag = true (escape hatch), OR
//   - sourceBook empty/unset → orphan (default hidden), OR
//   - any of contact.sourceBook in activeBookNames
// Returns { visible, orphans, all }
export function partitionContacts(contacts, activeBookNames) {
    const activeSet = new Set(activeBookNames || []);
    const visible = [];
    const orphans = [];
    for (const c of (contacts || [])) {
        if (c.net) continue;      // 网上认识的人不算这张卡的联系人，也不算"未归属"；他们另放一栏
        const sb = Array.isArray(c.sourceBook) ? c.sourceBook : (c.sourceBook ? [c.sourceBook] : []);
        if (sb.length === 0) {
            orphans.push(c);
            continue;
        }
        if (sb.some((b) => activeSet.has(b))) {
            visible.push(c);
        }
    }
    return { visible, orphans, all: contacts || [] };
}

// Persists collapse state across tab switches within the same page session.
// 世界书条目 defaults to collapsed (can be long).
const collapsedSections = new Set(['worldbook', 'storage', 'api']);

function sectionToggle(id) {
    const arrow = icon(collapsedSections.has(id) ? 'chevRight' : 'chevDown', 18);
    return `<button class="phone-section-toggle" data-section="${id}">${arrow}</button>`;
}

function sectionBodyOpen(id) {
    return `<div class="phone-section-body${collapsedSections.has(id) ? ' phone-collapsed' : ''}" data-section="${id}">`;
}

export async function renderSettings() {
    const s = load();
    const worldCtx = getWorldContext();
    const entries = await listClassifiedEntries();
    // Sets for fast "already imported" / "already in world context" lookup
    const importedNames = new Set((s.contacts || []).map((c) => c.name));
    const wcKey = (e) => `${e.uid}|${e.bookName}`;
    const wcSet = new Set((worldCtx || []).map((w) => `${w.uid}|${w.bookName}`));
    // World-book scoped contact filtering
    const activeBookNames = getActiveBookNames();
    const { visible: visibleContacts, orphans: orphanContacts } = partitionContacts(s.contacts, activeBookNames);

    const link = (typeof window !== 'undefined' && window.__smartPhone_autoLink?.()) || {};
    const autoOn = s.worldbook?.autoLink !== false;
    // 这张卡拿掉了几个人（名单按“名字@@世界书”记）
    const hiddenN = (s.worldbook?.hiddenPeople || []).filter((k) => activeBookNames.includes(String(k).slice(String(k).lastIndexOf('@@') + 2))).length;
    const manualWorld = (worldCtx || []).filter((w) => activeBookNames.includes(w.bookName));
    const worldNames = manualWorld.length ? manualWorld.map((w) => w.name) : (link.world || []);
    const cardBody = activeBookNames.length === 0
        ? '<p class="phone-settings-hint">还没选角色卡，或者这张卡没带世界书。选好卡以后这里会自己读。</p>'
        : `
                <div class="card-sum">
                    <div class="card-sum-row"><span class="card-sum-k">世界书</span><span class="card-sum-v">${escapeHtml(activeBookNames.join('、'))}</span></div>
                    <div class="card-sum-row"><span class="card-sum-k">人物</span><span class="card-sum-v">${autoOn
                        ? `认出 ${link.people ?? '…'} 人，通讯录里现在 ${visibleContacts.length} 人`
                        : `通讯录里 ${visibleContacts.length} 人（自动读取关着）`}${hiddenN ? `<br><small>拿掉了 ${hiddenN} 人 · <a href="#" id="phone-restore-hidden">都找回来</a></small>` : ''}</span></div>
                    <div class="card-sum-row"><span class="card-sum-k">世界观</span><span class="card-sum-v">${worldNames.length
                        ? `${escapeHtml(worldNames.join('、'))}<br><small>${manualWorld.length ? '你自己挑的' : '自动挑的'}，朋友圈、论坛、小红书写帖子时拿来参考</small>`
                        : '<small>没找到讲世界背景的条目，帖子按普通现代背景写</small>'}</span></div>
                </div>
                <button type="button" id="phone-open-contacts" class="phone-btn card-go">${icon('users', 16)} 去通讯录给她们抽形象</button>
                <label class="phone-settings-row card-auto" style="flex-direction:row;align-items:center;gap:8px">
                    <input id="phone-auto-link" type="checkbox" ${autoOn ? 'checked' : ''}>
                    <span>选了卡就自动读它的世界书</span>
                </label>`;

    return `
        <div class="phone-settings">

            <section class="phone-settings-section">
                <div class="phone-settings-header">
                    <h3>${icon('book', 18)} 这张卡</h3>
                    <button id="phone-wb-refresh" class="phone-btn" title="重新读一遍这张卡的世界书">${icon('refresh', 16)}</button>
                    ${sectionToggle('card')}
                </div>
                ${sectionBodyOpen('card')}
                <p class="phone-settings-hint">人物和世界观都从这张卡的世界书里自动读，不用手动导入。你只要去通讯录里给想要的人抽形象。</p>
                ${cardBody}
                </div>
            </section>
            ${renderThemeSettings()}
            ${renderClockSettings()}

            <section class="phone-settings-section">
                <div class="phone-settings-header">
                    <h3>${icon('antenna', 18)} 手机 API（独立于主聊天）</h3>
                    ${sectionToggle('api')}
                </div>
                ${sectionBodyOpen('api')}
                <p class="phone-settings-hint">用单独的 OpenAI 兼容 API 生成手机消息/朋友圈/微博/论坛。建议接入 DeepSeek 等更快更便宜的模型。空着则回退到酒馆主 API。</p>
                <div class="phone-api-presets">
                    ${API_PRESETS.map((p) => `<button class="phone-btn phone-api-preset" data-url="${escapeHtml(p.url)}" data-model="${escapeHtml(p.model)}">${escapeHtml(p.name)}</button>`).join('')}
                </div>
                <label class="phone-settings-row">
                    API 地址
                    <input id="phone-api-url" type="url" class="phone-input" value="${escapeHtml(s.api?.url || '')}" placeholder="https://api.deepseek.com/v1">
                </label>
                <label class="phone-settings-row">
                    API Key
                    <input id="phone-api-key" type="password" class="phone-input" value="${escapeHtml(s.api?.key || '')}" placeholder="sk-...">
                </label>
                <label class="phone-settings-row">
                    模型名称
                    <select id="phone-api-model" class="phone-select">
                        ${MODEL_SUGGESTIONS.map((m) => `<option value="${escapeHtml(m)}"${(s.api?.model || '') === m ? ' selected' : ''}>${escapeHtml(m)}</option>`).join('')}
                        <option value="__custom__"${!MODEL_SUGGESTIONS.includes(s.api?.model || '') && (s.api?.model || '') ? ' selected' : ''}>自定义…</option>
                    </select>
                    <input id="phone-api-model-custom" type="text" class="phone-input"
                        style="margin-top:6px;display:${!MODEL_SUGGESTIONS.includes(s.api?.model || '') && (s.api?.model || '') ? 'block' : 'none'}"
                        value="${escapeHtml(!MODEL_SUGGESTIONS.includes(s.api?.model || '') ? (s.api?.model || '') : '')}"
                        placeholder="输入自定义模型名称">
                    <button type="button" id="phone-api-fetch-models" class="phone-btn phone-link-btn">${icon('download', 14)} 从服务器拉取模型列表</button>
                </label>
                <label class="phone-settings-row">
                    触发方式
                    <select id="phone-api-trigger" class="phone-select">
                        <option value="auto" ${s.api?.triggerMode === 'auto' ? 'selected' : ''}>自动 (主 AI 回复后)</option>
                        <option value="manual" ${s.api?.triggerMode === 'manual' ? 'selected' : ''}>手动 (按按钮)</option>
                    </select>
                </label>
                <label class="phone-settings-row" style="flex-direction:row;align-items:center;gap:8px">
                    <input id="phone-api-own-prompt" type="checkbox" ${s.api?.ownPrompt !== false ? 'checked' : ''}>
                    <span>手机里的内容用插件自己的提示词（推荐）</span>
                </label>
                <p class="phone-settings-hint" style="margin:-4px 0 8px 0;font-size:0.85em;line-height:1.4">
                    开着：她发的消息、群聊、帖子、评论都按"真人怎么用手机"来写，不带写正文的那套预设（预设管的是怎么写小说，带着它消息会是小说腔）。在酒馆输入框里写正文不受影响，照旧用预设。<br>
                    关掉：回到老办法，手机回合也带着整套预设。消息写不出来、或者模型拒绝写的时候可以关掉试试。
                </p>
                <label class="phone-settings-row" style="flex-direction:row;align-items:center;gap:8px">
                    <input id="phone-api-use-main" type="checkbox" ${s.api?.useMainPreset ? 'checked' : ''}>
                    <span>帖子和评论用主聊天的模型</span>
                </label>
                <p class="phone-settings-hint" style="margin:-4px 0 8px 0;font-size:0.85em;line-height:1.4">
                    开着：朋友圈、论坛、小红书、匿名论坛的帖子和评论发给主聊天连着的那个模型。<br>
                    关掉：发给上面填的独立 API（便宜、快；露骨的内容有的模型会拒绝）。
                </p>
                <label class="phone-settings-row" style="flex-direction:row;align-items:center;gap:8px">
                    <input id="phone-api-backstage-agent" type="checkbox" ${s.api?.backstageAgent !== false ? 'checked' : ''}>
                    <span>后台用 Agent（只在 TauriTavern 上起作用）</span>
                </label>
                <p class="phone-settings-hint" style="margin:-4px 0 8px 0;font-size:0.85em;line-height:1.4">
                    开着：有人主动找你、她们之间传话、帖子发出去以后的动静这些后台的事，在 TauriTavern 上交给 Agent 写（它能自己去查档案和聊天记录）；Agent 写不出来时自动改回一次调用。<br>
                    关掉、或者不是 TauriTavern：一律一次调用。你在等她回话的地方不受这一项影响。
                </p>
                <div class="phone-settings-actions">
                    <button id="phone-api-test" class="phone-btn">${icon('plug', 14)} 测试连接</button>
                    <button id="phone-api-trigger-now" class="phone-btn">${icon('bolt', 14)} 立即生成一次</button>
                </div>
                </div>
            </section>

            <section class="phone-settings-section">
                <div class="phone-settings-header">
                    <h3>生图模型</h3>
                    ${sectionToggle('imageGen')}
                </div>
                ${sectionBodyOpen('imageGen')}
                ${renderModelPicker(s)}
                <label class="phone-settings-row">
                    ComfyUI 地址（电脑）
                    <input id="phone-comfyui-url" type="text" class="phone-input" value="${escapeHtml(s.imageGen.comfyuiUrl)}" placeholder="http://127.0.0.1:8188">
                </label>
                <label class="phone-settings-row">
                    ComfyUI 地址（手机，局域网 IP）
                    <input id="phone-comfyui-url-mobile" type="text" class="phone-input"
                        value="${escapeHtml(s.imageGen.comfyuiUrlMobile || '')}"
                        placeholder="http://192.168.1.x:8188（空=与电脑端相同）">
                    <span class="phone-settings-hint" style="margin-top:4px">手机访问时自动用此地址；ComfyUI 需加 <b>--enable-cors-header * --listen 0.0.0.0</b></span>
                </label>
                <button type="button" id="phone-comfyui-test" class="phone-btn phone-link-btn">${icon('plug', 14)} 测试当前设备连接</button>
                <label class="phone-settings-row" style="margin-top:8px">
                    <input type="checkbox" id="phone-split-pic-gen" ${s.imageGen.splitPicGen ? 'checked' : ''}>
                    双 Pass 出图加速（实验）
                    <span class="phone-settings-hint" style="margin-top:4px">主 AI 只出 SMS 文字+占位符 → 后台 quiet AI 单独生成 booru prompt → ComfyUI 出图。<br>预期：纯聊天 65% 加速，含图聊天 40-55% 加速。</span>
                </label>
                </div>
            </section>

            <section class="phone-settings-section">
                <div class="phone-settings-header">
                    <h3>${icon('wrench', 18)} 高级：自己挑条目</h3>
                    ${sectionToggle('worldbook')}
                </div>
                ${sectionBodyOpen('worldbook')}
                <p class="phone-settings-hint">一般不用动。自动认得不对的时候再来：某一条该是人物却没进通讯录，点它的"联系人"；想自己定哪几条当世界观，点"世界观"（自己挑了就不再自动挑）。这张卡一共 ${entries.length} 条。</p>
                <div class="phone-wb-list">
                    ${entries.length === 0
                        ? '<div class="phone-empty-inline">无条目（点右上角的刷新，重新扫描激活的世界书）</div>'
                        : entries.map((e) => {
                            const guessedName = guessName(e);
                            const isContact = importedNames.has(guessedName);
                            const isWc = wcSet.has(wcKey(e));
                            return `
                                <div class="phone-wb-row" data-uid="${e.uid}" data-book="${escapeHtml(e.bookName)}">
                                    <div class="phone-wb-text">
                                        <div class="phone-wb-comment">${escapeHtml(e.comment || '(无注释)')}</div>
                                        <div class="phone-wb-meta">${icon('book', 12)} ${escapeHtml(e.bookName)}</div>
                                        <div class="phone-wb-preview">${escapeHtml(e.content)}…</div>
                                    </div>
                                    <div class="phone-wb-actions">
                                        <button class="phone-btn phone-import-contact ${isContact ? 'phone-wb-active' : ''}"
                                            data-uid="${e.uid}" data-book="${escapeHtml(e.bookName)}"
                                            title="${isContact ? '已导入为联系人（再点更新）' : '导入为联系人（用于手机短信、生图角色锚点）'}">
                                            ${isContact ? icon('check', 14) : icon('user', 14)} 联系人
                                        </button>
                                        <button class="phone-btn phone-toggle-wc ${isWc ? 'phone-wb-active' : ''}"
                                            data-uid="${e.uid}" data-book="${escapeHtml(e.bookName)}" data-name="${escapeHtml(e.comment || '')}"
                                            title="${isWc ? '已加入世界观（再点移除）' : '加入世界观（注入到 XHS / 论坛 / 朋友圈 AI 生成）'}">
                                            ${isWc ? icon('check', 14) : icon('book', 14)} 世界观
                                        </button>
                                    </div>
                                </div>`;
                        }).join('')
                    }
                </div>

                ${orphanContacts.length > 0 ? `
                <div class="phone-orphan-banner">
                    <div class="phone-orphan-text">${icon('warn', 14)} ${orphanContacts.length} 个联系人不知道是哪张卡的</div>
                    <div class="phone-orphan-actions">
                        <button id="phone-batch-assign-btn" class="phone-btn">${icon('wrench', 14)} 批量分配</button>
                        <button id="phone-orphans-delete-btn" class="phone-btn phone-btn-danger">${icon('trash', 14)} 全部删除</button>
                    </div>
                </div>
                ` : ''}
                <div class="phone-contacts-actions">
                    <button id="phone-import-from-other-world-btn" class="phone-btn" ${activeBookNames.length === 0 ? 'disabled' : ''} title="把别的卡的联系人借到这张卡里用">
                        ${icon('download', 15)} 从别的卡借联系人
                    </button>
                </div>
                </div>
            </section>

            ${renderSchedSettings()}

            <section class="phone-settings-section">
                <div class="phone-settings-header">
                    <h3>${icon('image', 18)} 表情包</h3>
                    ${sectionToggle('stickers')}
                </div>
                ${sectionBodyOpen('stickers')}
                ${stickerSettingsBody()}
                </div>
            </section>

            <section class="phone-settings-section">
                <div class="phone-settings-header">
                    <h3>${icon('box', 18)} 存储管理</h3>
                    ${sectionToggle('storage')}
                </div>
                ${sectionBodyOpen('storage')}
                <p class="phone-settings-hint">删除酒馆角色卡后，对应 chat 数据不会自动清理。点下方按钮查看所有 chat state 并选择性清理。</p>
                <button id="phone-cleanup-orphan-btn" class="phone-btn">${icon('box', 14)} 查看并清理 chat state</button>

                <!-- v0.14.86 移动端友好的图片 URL 重置（替代 F12 控制台脚本） -->
                <p class="phone-settings-hint" style="margin-top:16px;">画过的图都存在电脑的 ComfyUI 里，手机里只记地址。想腾硬盘、或者想全部重来，点下面的按钮：电脑上的图片文件和这里记着的地址一起清。<br>要是只在电脑上删了图、这里没清，也不用专门来点：看到"图不在了"的地方点一下就重新画，形象到联系人页"一键抽形象"照原样画回来。</p>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                    <button id="phone-reset-pic-urls-btn" class="phone-btn" title="把短信、群聊、朋友圈、论坛、小红书用过的图清掉，电脑上 ComfyUI 出的图文件也一起删，省硬盘。人设图不动。">
                        ${icon('trash', 14)} 一键清图（保留人设图）
                    </button>
                    <button id="phone-reset-all-images-btn" class="phone-btn" title="聊天和帖子里的图、每个人的形象（定下来的也算）全部清掉，电脑上的图片文件也一起删。清完头像变回一个字，要重新抽。" style="background:var(--sp-bg-ee8888, #e88);">
                        ${icon('warn', 14)} 全部清掉（人设图也清）
                    </button>
                </div>
                </div>
            </section>

        </div>
    `;
}

// renderWbRow removed v0.10.3 — unified UI now renders entries inline with two buttons each
// (👤 联系人 / 📖 世界观). Auto-classification kept in worldbook.js for backwards compat but no
// longer drives the UI; user explicitly picks per-entry.

// 外观（0.27）：浅色 / 夜间 / 跟着手机里的时间，三选一。存在 s.ui.theme（lib/theme.js）
function renderThemeSettings() {
    const cur = Theme.mode();
    const opt = (m, ico, label) => `<button type="button" class="sp-theme-opt${cur === m ? ' on' : ''}" data-theme="${m}" aria-pressed="${cur === m}">${icon(ico, 16)} ${label}</button>`;
    return `
            <section class="phone-settings-section sp-theme-section">
                <div class="phone-settings-header">
                    <h3>${icon('moon', 18)} 外观</h3>
                </div>
                <div class="phone-section-body" data-section="theme">
                <div class="sp-theme-seg" role="group" aria-label="外观">
                    ${opt('light', 'sun', '浅色')}
                    ${opt('dark', 'moon', '夜间')}
                    ${opt('auto', 'refresh', '跟着手机里的时间')}
                </div>
                <p class="phone-settings-hint">跟着手机里的时间：看的是手机上的故事时间（不是现实时间），晚上 7 点到早上 6 点用夜间。状态栏上的月亮一点也能换。</p>
                </div>
            </section>`;
}

function bindThemeSettings(root) {
    root.querySelectorAll('.sp-theme-opt').forEach((btn) => {
        btn.addEventListener('click', () => {
            Theme.setMode(btn.dataset.theme);
            root.querySelectorAll('.sp-theme-opt').forEach((b) => {
                const on = b === btn;
                b.classList.toggle('on', on);
                b.setAttribute('aria-pressed', String(on));
            });
        });
    });
}

// Wire button handlers after settings DOM is mounted
export function bindSettingsHandlers(root, {
    onImportContact, onGenRef, onLockRef, onRemoveContact, onModelChange, onComfyuiUrlChange,
    onToggleLore, onToggleWorldContext, onRefresh, onApiSave, onApiTest, onApiTriggerNow,
    onComfyuiTest, onFetchModels, onPromptEdit, onGenAppearance,
    onShowAllToggle, onBatchAssignOrphans, onDeleteOrphans, onImportFromOtherWorld,
    onEditContactSourceBook, onCleanupOrphanChats,
    onResetPicUrls, onResetAllImages,  // v0.14.86 移动端友好图片 URL 重置
    onAutoLinkToggle, onRestoreHidden, onOpenContacts,
}) {
    bindSchedSettings(root);   // 后台事件频率（v27-S，lib/apps/notify.js）
    bindStickerSettings(root);   // 表情包库同步（v27-H2，lib/apps/stickers-ui.js）
    bindClockSettings(root);   // 时间（v27-T，lib/apps/clock-panel.js）
    bindThemeSettings(root);   // 外观：浅色 / 夜间 / 跟着手机里的时间（0.27）
    // Section collapse — entire header is clickable (more discoverable than tiny ▶ icon).
    // Clicks on inner buttons/inputs are excluded so they still work normally.
    root.querySelectorAll('.phone-settings-header').forEach((header) => {
        header.addEventListener('click', (e) => {
            // Only the section-toggle button OR the bare h3 should toggle. Other inner
            // buttons (e.g. 🔄 refresh, ✏️ buttons) keep their own behavior.
            const target = e.target;
            const isInsideToggle = target.closest('.phone-section-toggle');
            const isInsideOtherBtn = target.closest('button:not(.phone-section-toggle)');
            const isHeaderItself = target === header;
            const isInsideH3 = target.closest('h3');
            if (!isInsideToggle && !isHeaderItself && !isInsideH3) return;
            if (isInsideOtherBtn && !isInsideToggle) return;

            const toggleBtn = header.querySelector('.phone-section-toggle');
            const id = toggleBtn?.dataset.section;
            if (!id) return;
            const body = root.querySelector(`.phone-section-body[data-section="${id}"]`);
            if (!body) return;
            const collapsed = body.classList.toggle('phone-collapsed');
            toggleBtn.innerHTML = icon(collapsed ? 'chevRight' : 'chevDown', 18);
            collapsed ? collapsedSections.add(id) : collapsedSections.delete(id);
        });
    });

    root.querySelectorAll('.phone-import-contact').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const uid = parseInt(btn.dataset.uid, 10);
            await onImportContact(uid, btn.dataset.book);
        });
    });
    root.querySelectorAll('.phone-gen-ref').forEach((btn) => {
        btn.addEventListener('click', () => onGenRef(btn.dataset.name, btn));
    });
    // Save edits to anchor prompt on blur or Enter
    root.querySelectorAll('.phone-contact-anchor-edit').forEach((inp) => {
        const save = () => onPromptEdit && onPromptEdit(inp.dataset.name, inp.value.trim());
        inp.addEventListener('blur', save);
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); inp.blur(); } });
    });
    // Click reference image to show full-size in new tab
    root.querySelectorAll('.phone-contact-ref[src]').forEach((img) => {
        img.addEventListener('click', () => window.open(img.src, '_blank'));
    });
    root.querySelectorAll('.phone-gen-appearance').forEach((btn) => {
        btn.addEventListener('click', () => onGenAppearance && onGenAppearance(btn.dataset.name, btn));
    });
    root.querySelectorAll('.phone-lock-ref').forEach((btn) => {
        btn.addEventListener('click', () => onLockRef(btn.dataset.name));
    });
    root.querySelectorAll('.phone-remove-contact').forEach((btn) => {
        btn.addEventListener('click', () => onRemoveContact(btn.dataset.name));
    });
    // 📍 edit contact's sourceBook membership
    root.querySelectorAll('.phone-edit-source').forEach((btn) => {
        btn.addEventListener('click', () => onEditContactSourceBook && onEditContactSourceBook(btn.dataset.name));
    });
    // Contacts section: orphan banner + cross-world import + show-all toggle
    root.querySelector('#phone-batch-assign-btn')?.addEventListener('click', () => onBatchAssignOrphans && onBatchAssignOrphans());
    root.querySelector('#phone-orphans-delete-btn')?.addEventListener('click', () => onDeleteOrphans && onDeleteOrphans());
    root.querySelector('#phone-import-from-other-world-btn')?.addEventListener('click', () => onImportFromOtherWorld && onImportFromOtherWorld());
    root.querySelector('#phone-show-all-contacts')?.addEventListener('change', (e) => onShowAllToggle && onShowAllToggle(e.target.checked));
    // "这张卡"那一节
    root.querySelector('#phone-auto-link')?.addEventListener('change', (e) => onAutoLinkToggle && onAutoLinkToggle(e.target.checked));
    root.querySelector('#phone-restore-hidden')?.addEventListener('click', (e) => { e.preventDefault(); onRestoreHidden && onRestoreHidden(); });
    root.querySelector('#phone-open-contacts')?.addEventListener('click', () => onOpenContacts && onOpenContacts());
    root.querySelector('#phone-cleanup-orphan-btn')?.addEventListener('click', () => onCleanupOrphanChats && onCleanupOrphanChats());
    // v0.14.86 图片 URL 重置（移动端友好）
    root.querySelector('#phone-reset-pic-urls-btn')?.addEventListener('click', () => onResetPicUrls && onResetPicUrls());
    root.querySelector('#phone-reset-all-images-btn')?.addEventListener('click', () => onResetAllImages && onResetAllImages());
    root.querySelectorAll('.phone-toggle-lore').forEach((btn) => {
        btn.addEventListener('click', () => onToggleLore(parseInt(btn.dataset.uid, 10), btn.dataset.book));
    });
    root.querySelectorAll('.phone-toggle-wc').forEach((btn) => {
        btn.addEventListener('click', () => {
            if (!onToggleWorldContext) return;
            onToggleWorldContext({ uid: parseInt(btn.dataset.uid, 10), bookName: btn.dataset.book, name: btn.dataset.name || '' });
        });
    });
    // 生图模型：画风两个按钮 + 三份列表
    const animeSel = root.querySelector('#phone-model-anime');
    root.querySelectorAll('.phone-style-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            if (btn.classList.contains('on')) return;
            if (btn.dataset.style === 'real') onModelChange('real_auto');
            else onModelChange(animeSel?.value || 'nova_orange_xl');
        });
    });
    if (animeSel) animeSel.addEventListener('change', () => onModelChange(animeSel.value));
    const REAL_PREF = { 'phone-model-real-asian': 'realAsianModel', 'phone-model-real-west': 'realWestModel', 'phone-model-real-route': 'realRoute' };
    Object.entries(REAL_PREF).forEach(([id, key]) => {
        const el = root.querySelector('#' + id);
        if (!el) return;
        el.addEventListener('change', () => {
            try { window.smartImageGen?.setModelPrefs?.({ [key]: el.value }); } catch { /* 画图插件没装 */ }
            // 老版本存下来的单个真人模型：动了这里任何一项就换成新的分法
            if (root.querySelector('.phone-style-btn.on')?.dataset.style === 'real') {
                // 现在选的就是真人照片：亚裔/欧美各用哪个模型变了，每个人摆着的形象换成新模型下的那张（没有就空着）
                if (root.dataset.legacyReal === '1') onModelChange('real_auto');
                else onModelChange('real_auto', { prefs: true });
            }
            const hint = root.querySelector('#phone-model-real-now');
            if (hint) hint.textContent = realNowText();
            if (window.toastr) window.toastr.success(`已改：${el.options[el.selectedIndex]?.textContent || el.value}`);
        });
    });
    if (LEGACY_REAL.includes(load().imageGen.currentModel)) root.dataset.legacyReal = '1'; else delete root.dataset.legacyReal;
    const urlInput = root.querySelector('#phone-comfyui-url');
    if (urlInput) urlInput.addEventListener('change', () => onComfyuiUrlChange(urlInput.value, false));
    const urlMobileInput = root.querySelector('#phone-comfyui-url-mobile');
    if (urlMobileInput) urlMobileInput.addEventListener('change', () => onComfyuiUrlChange(urlMobileInput.value, true));
    // v0.14.49 双 Pass 出图加速 toggle
    // v0.14.52 fix：原代码用了 loadState()/saveState() 但 import 的是 load/save，
    // TypeError 在 event handler 里静默失败，导致 toggle 永远存不下来
    const splitPicGenCheckbox = root.querySelector('#phone-split-pic-gen');
    if (splitPicGenCheckbox) splitPicGenCheckbox.addEventListener('change', () => {
        const s = load();
        if (!s.imageGen) s.imageGen = {};
        s.imageGen.splitPicGen = splitPicGenCheckbox.checked;
        save();
        console.log(`[smart-phone v0.14.52] splitPicGen toggle → ${splitPicGenCheckbox.checked}`);
    });
    const refreshBtn = root.querySelector('#phone-wb-refresh');
    if (refreshBtn) refreshBtn.addEventListener('click', () => onRefresh && onRefresh());

    // API config wiring
    const urlInput2 = root.querySelector('#phone-api-url');
    const keyInput = root.querySelector('#phone-api-key');
    const modelSel = root.querySelector('#phone-api-model');
    const modelCustom = root.querySelector('#phone-api-model-custom');
    const triggerSel = root.querySelector('#phone-api-trigger');
    const useMainCheckbox = root.querySelector('#phone-api-use-main');
    const ownPromptCheckbox = root.querySelector('#phone-api-own-prompt');

    const getModelVal = () =>
        modelSel?.value === '__custom__'
            ? (modelCustom?.value?.trim() || '')
            : (modelSel?.value || '');

    const saveApi = () => {
        if (!onApiSave) return;
        onApiSave({
            url: urlInput2?.value?.trim() || '',
            key: keyInput?.value?.trim() || '',
            model: getModelVal(),
            triggerMode: triggerSel?.value || 'auto',
            useMainPreset: !!useMainCheckbox?.checked,
            ownPrompt: ownPromptCheckbox ? !!ownPromptCheckbox.checked : true,
        });
    };

    if (modelSel) {
        modelSel.addEventListener('change', () => {
            if (modelCustom) {
                const custom = modelSel.value === '__custom__';
                modelCustom.style.display = custom ? 'block' : 'none';
                if (custom) modelCustom.focus();
            }
            saveApi();
        });
    }
    if (modelCustom) {
        modelCustom.addEventListener('change', saveApi);
        modelCustom.addEventListener('blur', saveApi);
    }
    [urlInput2, keyInput, triggerSel, useMainCheckbox, ownPromptCheckbox].forEach((el) => {
        if (el) el.addEventListener('change', saveApi);
    });
    // v27-W 后台用 Agent（lib/backstage.js 读 s.api.backstageAgent）
    root.querySelector('#phone-api-backstage-agent')?.addEventListener('change', (e) => {
        const st = load();
        st.api = { ...(st.api || {}), backstageAgent: !!e.target.checked };
        save();
    });

    root.querySelectorAll('.phone-api-preset').forEach((btn) => {
        btn.addEventListener('click', () => {
            if (urlInput2) urlInput2.value = btn.dataset.url || '';
            const m = btn.dataset.model || '';
            if (modelSel) {
                const opt = [...modelSel.options].find((o) => o.value === m);
                if (opt) {
                    modelSel.value = m;
                    if (modelCustom) modelCustom.style.display = 'none';
                } else {
                    modelSel.value = '__custom__';
                    if (modelCustom) { modelCustom.style.display = 'block'; modelCustom.value = m; }
                }
            }
            saveApi();
            if (keyInput) keyInput.focus();
        });
    });

    root.querySelector('#phone-api-test')?.addEventListener('click', () => onApiTest && onApiTest());
    root.querySelector('#phone-api-trigger-now')?.addEventListener('click', () => onApiTriggerNow && onApiTriggerNow());
    root.querySelector('#phone-api-fetch-models')?.addEventListener('click', async () => {
        if (!onFetchModels) return;
        const list = await onFetchModels();
        if (list && list.length && modelSel) {
            const current = getModelVal();
            const customOpt = modelSel.querySelector('option[value="__custom__"]');
            [...modelSel.options].forEach((o) => { if (o.value !== '__custom__') o.remove(); });
            list.forEach((m) => {
                const opt = document.createElement('option');
                opt.value = m; opt.textContent = m;
                if (m === current) opt.selected = true;
                modelSel.insertBefore(opt, customOpt);
            });
            if (!modelSel.value) modelSel.value = current || list[0];
            toastr.success(`拉取到 ${list.length} 个模型`);
        }
    });
    root.querySelector('#phone-comfyui-test')?.addEventListener('click', () => onComfyuiTest && onComfyuiTest());
}

export { upsertContact, removeContact, entryToContact };

// ───── 生图模型的选择 ─────
// 画风两档；动漫、真人·亚裔、真人·欧美各有自己的模型列表。列表和真人那几项记在画图插件（smart-image-gen）里。
const ANIME_FALLBACK = [
    { id: 'nova_orange_xl', label: 'Nova Orange XL' },
    { id: 'nova_asian_il', label: 'Nova Asian IL' },
    { id: 'unholy_desire', label: 'Unholy Desire' },
    { id: 'wai_anihentai', label: 'WAI AniHentai' },
    { id: 'zenitt_anima', label: 'Aristo Zenitt（美漫）' },
    { id: 'atomico_anima', label: 'Atomico v7（美漫）' },
    { id: 'clmd_anime_moss', label: 'MOSS 动漫 1.0（半厚涂）' },
];
const LEGACY_REAL = ['asian_realism', 'lustify_v8'];

function modelPrefs() {
    try { return window.smartImageGen?.getModelPrefs?.() || null; } catch { return null; }
}

function realNowText() {
    const p = modelPrefs();
    if (!p) return '';
    const name = (list, id) => (list.find(m => m.id === id)?.label || id).replace(/（.*$/, '');
    const a = name(p.lists.asian, p.realAsianModel);
    const w = name(p.lists.west, p.realWestModel);
    if (p.realRoute === 'asian') return `现在：所有人都用 ${a}。`;
    if (p.realRoute === 'west') return `现在：所有人都用 ${w}。`;
    return `现在：亚裔人物用 ${a}，欧美和其他族裔的人物用 ${w}。卡里写了族裔的照卡里的分，没写的陌生人看这张图写的是什么人。`;
}

function renderModelPicker(s) {
    const cur = s.imageGen.currentModel;
    const p = modelPrefs();
    const real = cur === 'real_auto' || LEGACY_REAL.includes(cur);
    const animeList = p?.lists?.anime?.length ? p.lists.anime : ANIME_FALLBACK;
    const animeCur = real ? (s.imageGen.lastAnimeModel || p?.animeModel || 'nova_orange_xl') : cur;
    const opts = (list, sel) => list.map(m => `<option value="${escapeHtml(m.id)}"${m.id === sel ? ' selected' : ''}>${escapeHtml(m.label)}</option>`).join('');
    const realBody = p
        ? `
                    <label class="phone-settings-row">
                        亚裔人物用哪个模型
                        <select id="phone-model-real-asian" class="phone-select">${opts(p.lists.asian, p.realAsianModel)}</select>
                    </label>
                    <label class="phone-settings-row">
                        欧美和其他族裔的人物用哪个模型
                        <select id="phone-model-real-west" class="phone-select">${opts(p.lists.west, p.realWestModel)}</select>
                    </label>
                    <label class="phone-settings-row">
                        谁用哪个
                        <select id="phone-model-real-route" class="phone-select">
                            <option value="auto"${p.realRoute === 'auto' ? ' selected' : ''}>按人物的族裔自动分（推荐）</option>
                            <option value="asian"${p.realRoute === 'asian' ? ' selected' : ''}>所有人都用亚裔模型</option>
                            <option value="west"${p.realRoute === 'west' ? ' selected' : ''}>所有人都用欧美模型</option>
                        </select>
                    </label>
                    <span class="phone-settings-hint" id="phone-model-real-now">${escapeHtml(realNowText())}</span>`
        : '<span class="phone-settings-hint">真人照片要用画图插件（smart-image-gen），现在没找到它。</span>';
    return `
                <div class="phone-style-seg">
                    <button type="button" class="phone-style-btn${real ? '' : ' on'}" data-style="anime">${icon('brush', 18)} 动漫</button>
                    <button type="button" class="phone-style-btn${real ? ' on' : ''}" data-style="real">${icon('camera', 18)} 真人照片</button>
                </div>
                <div class="phone-model-group"${real ? ' hidden' : ''}>
                    <label class="phone-settings-row">
                        动漫模型
                        <select id="phone-model-anime" class="phone-select">${opts(animeList, animeCur)}</select>
                    </label>
                </div>
                <div class="phone-model-group"${real ? '' : ' hidden'}>${realBody}
                </div>
`;
}
