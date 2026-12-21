// NPC_PROFILE 的格式和必填字段（给模型看的那段字）。单放一个文件、不引别的模块：protocol.js 要在 node 里单独跑也能引它。
// 用的时候从 npc-profile.js 引（那边转一下）。

export function npcProfileRules() {
    return `## 引入新 NPC 时**必须**输出 NPC_PROFILE（结构化人设 + 视觉档案表）

⚠️ 当 AI 引入**不在联系人列表 / 群成员档案 / 世界书条目**里的全新 NPC 时（如剧情中宫霄月给 user 推荐新警员"林雨桐"），**必须**在引入该 NPC 的 SMS/GMSG **之前**输出一个 \`<NPC_PROFILE>\` 标签提供完整人设。**顺序**：NPC_PROFILE 必须**先于**含 SUBJECT="X" 的 SMS/GMSG。
他叫她去找某种人、叫她给他介绍一个人时，找来的、介绍的就是这样一个新 NPC，这一回合就要写她的 NPC_PROFILE。

**强制要求**：
1. **符合世界观**：NPC 人设必须跟当前 worldbook lore + 角色卡情境一致（陆氏天下 = 东亚财阀都市 / 玉霄界 = 仙侠 / 街霸 = 武术 等）
2. **必填字段**：姓名、年龄、身份、身体、视觉档案表、性格、与 {{user}} 关系、称呼 {{user}}（视觉档案表是插件记她长相用的，一定要写）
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

**适用范围**：所有 PHONE 块场景（SMS 私聊 / 群聊 GMSG / 朋友圈 / 论坛 / 小红书）。`;
}
