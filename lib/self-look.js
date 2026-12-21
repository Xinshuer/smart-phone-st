// 他自己的形象（v28-U8 追加，12-21 用户定："他要有自己的形象，场景图里画到他时用它，前后一致"）。
//
// 原来画图插件画到他（男主）只写"一个没有长相的男人"（smart-image-gen 里 { name:'user', base:'', user:true }），
// 每张图里的他身材、肤色、衣服都是模型现编的。现在每张卡给他记一份形象：
//   · 长相 tag：从卡里取（他的 persona、世界书里写他的那几句——〈世界观总纲〉一类条目里带 {{user}} 的行、卡的简介），
//     交给模型照这些字写成英文 tag；卡里什么都没写就用默认的一份。界面上能改（联系人页最上面"我的形象"）。
//   · 人设图：跟联系人一样，每个画图模型各一张，图、种子、脸的配法、定没定下来都只算在那个模型名下（State.setRefImage /
//     switchRefModel 那一套，state.js 里把这一份也一起换）。换了模型，那一格是空的，要重新抽。
//   · 画图插件取它：window.smartPhone.userLook() → { name, base, race, age, outfits, faceSalt, user:true }（forImageGen）。
//
// 存在插件设置里：s.selfLooks = { [卡的键]: { name, prompt, race, age, wear, src, anchor } }
//   卡的键 = 角色卡的头像文件名（同一张卡换聊天也是同一份）；src: 'default'（默认的）| 'card'（照卡里写的）| 'edit'（他自己改的）
//   anchor 跟联系人的 anchor 一个样子：{ referenceImage, seed, refs: { 模型: { image, seed, face?, locked? } }, refKey, locked, face }
//
// 纯函数为主，不 import 酒馆的东西（node 能跑）；读卡、调模型的那一步在 index.js。

export const DEFAULT_LOOK = {
    asian: '1boy, young man, short black hair, black eyes, average height, slim build, light skin',
    west: '1boy, young man, short brown hair, brown eyes, average height, slim build, fair skin',
};
export const DEFAULT_WEAR = 'plain white t-shirt, dark jeans';

/** 这张卡的键。 */
export function cardKey(ctx) {
    const ch = ctx?.characters?.[ctx?.characterId];
    return String(ch?.avatar || ctx?.name2 || 'default');
}

/** 这张卡的那一份（没有返回 null；create = 没有就建一份默认的）。 */
export function entryOf(s, key, { userName = '', create = false, guess = null } = {}) {
    if (!s) return null;
    if (!s.selfLooks || typeof s.selfLooks !== 'object') s.selfLooks = {};
    let e = s.selfLooks[key];
    if (!e && create) {
        const g = guess || {};
        const asian = g.race ? !/白人|欧|美国(?!华)|英|法|德|俄|拉丁|黑人|非裔/.test(g.race) : true;
        e = s.selfLooks[key] = { name: userName || '', prompt: asian ? DEFAULT_LOOK.asian : DEFAULT_LOOK.west, race: g.race || '中国', age: g.age || 0, wear: DEFAULT_WEAR, src: 'default', anchor: {} };
    }
    if (e) {
        if (!e.anchor || typeof e.anchor !== 'object') e.anchor = {};
        if (userName && e.name !== userName) e.name = userName;
    }
    return e || null;
}

/** 所有卡的那几份的 anchor（state.js 换模型、清图时一起过一遍）。 */
export function allAnchors(s) {
    return Object.values(s?.selfLooks || {}).map(e => e?.anchor).filter(a => a && typeof a === 'object');
}

// ───── 从卡里读 ─────

/** 卡里写他的那几句：带 {{user}}（或他名字）的行里，讲年纪、个子、长相、身材、穿着、哪里人的。 */
export function cardLines({ persona = '', world = '', card = '', userName = '' } = {}) {
    const lines = [];
    const who = new RegExp(`\\{\\{user\\}\\}${userName ? `|${userName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` : ''}`);
    const KEY = /岁|cm|厘米|身高|个子|长相|外貌|相貌|五官|头发|发型|眼睛|身材|体型|皮肤|肤色|穿|衣|帅|俊|胖|瘦|壮|高|矮|中国|日本|美国|华人|混血|族裔|国籍|住|出身/;
    for (const src of [world, card]) {
        for (const raw of String(src || '').split(/\n|。/)) {
            const l = raw.trim();
            if (l.length < 4 || l.length > 400 || !who.test(l) || !KEY.test(l)) continue;
            // 只讲他鸡巴、讲别人的行不要
            if (/鸡巴|早泄|阴茎/.test(l) && !/岁|cm|身高|长相/.test(l.replace(/鸡巴\s*\d+\s*cm/g, ''))) continue;
            lines.push(l.replace(/\{\{user\}\}/g, userName || '他').replace(/他的鸡巴[^，。；]*[，。；]?/g, '').slice(0, 240));
            if (lines.length >= 8) break;
        }
    }
    const p = String(persona || '').trim();
    return { persona: p.slice(0, 1500), lines };
}

/** 从那几句里直接认得出来的：哪里人、多大。 */
export function guessBasics({ persona = '', lines = [] } = {}) {
    const all = [persona, ...lines].join('\n');
    const age = Number((all.match(/(\d{2})\s*岁/) || [])[1]) || 0;
    const race = /日本|日裔/.test(all) && !/中国|杭州|北京|上海|华人/.test(all) ? '日本'
        : /韩国/.test(all) && !/中国/.test(all) ? '韩国'
            : /白人|欧洲|美国人|英国人|法国人|德国人/.test(all) && !/华|中国/.test(all) ? '美国白人'
                : /黑人|非裔/.test(all) ? '非裔'
                    : '中国';
    return { age: age >= 18 && age < 80 ? age : 0, race };
}

/** 交给模型写长相 tag 的那件事（Backstage.write，format: 'json'）。 */
export function lookTask({ userName = '他', basics = {} } = {}) {
    return `照下面卡里写${userName}的字，写他画图用的长相和平时穿的衣服。他是这个故事的男主角，成年男人${basics.age ? `，${basics.age} 岁` : ''}${basics.race ? `，${basics.race}人` : ''}。
交回一个 JSON：{"look": "英文 booru tag", "wear": "英文 booru tag", "race": "中文，一两个字到几个字，比如 中国 / 日本 / 美国白人"}
- look：1boy 开头，十到十六个 tag：年纪段（young man / adult male / middle-aged man）、发色发型、眼睛、脸（卡里写了的才写）、个子、体型、肤色。卡里没写的照他的身份和族裔挑最常见的一样，不写 handsome 以外的夸人的词，不写衣服、不写鸡巴、不写场景。
- wear：他平时穿的一身衣服，三到五个 tag，照他的身份（学生、老板、公子……）。
- 卡里一个字都没写他长相的，照他的年纪、族裔、身份写一个普通、干净的样子。`;
}

/** 模型交回来的整理一下（不像样的返回 null）。 */
export function cleanLook(data) {
    if (!data || typeof data !== 'object') return null;
    const tags = (s) => String(s || '').replace(/[\n\r]+/g, ', ').split(/[,，]/).map(t => t.trim()).filter(t => t && /^[\x20-\x7e]+$/.test(t) && t.length <= 40);
    let look = tags(data.look);
    look = look.filter(t => !/(?<![a-z])(1girl|girl|woman|female|breasts?|penis|cock|nude|naked)(?![a-z])/i.test(t));
    if (look.length < 4) return null;
    if (!/^1boy$/i.test(look[0])) look = ['1boy', ...look.filter(t => !/^1boy$/i.test(t))];
    const wear = tags(data.wear).filter(t => !/(?<![a-z])(nude|naked|penis)(?![a-z])/i.test(t)).slice(0, 6);
    const race = String(data.race || '').trim().slice(0, 12);
    return { look: look.slice(0, 18).join(', '), wear: wear.join(', '), race };
}

/** 年纪从 tag 里认（"20 years old"）。 */
function ageOfTags(t) {
    const m = String(t || '').match(/(\d{2})\s*(?:years? old|yo)\b/i);
    return m ? Number(m[1]) : 0;
}

/**
 * 给画图插件的他（跟 smart-image-gen 的 manPerson 一个样子）：长相 tag、族裔、岁数、衣服、脸的种子（这个模型下定下来的形象）。
 * 没有那一份返回 null（画图插件照旧当他没有长相）。
 */
export function forImageGen(e) {
    if (!e || !String(e.prompt || '').trim()) return null;
    const a = e.anchor || {};
    const has = !!a.referenceImage || !!a.refs?.[a.refKey]?.lost;
    return {
        name: e.name || 'user', alias: [], base: String(e.prompt), nude: '', male: true, user: true,
        age: e.age || ageOfTags(e.prompt), race: e.race || '', outfits: e.wear ? { 平时: e.wear } : {},
        faceSalt: has ? (a.face ?? a.seed ?? 0) : 0,
    };
}
