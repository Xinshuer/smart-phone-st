// 0.26 修（代号 X）：暗格（匿名论坛）上加的网友不知道他的真名，只知道他在暗格上的网名。
// 以前写这个网友的档案时把他的真名交给了模型（"阿鑫 在匿名论坛上刷到……"），档案里、存下的档案正文里就会写着真名，
// 私聊时网友张口就叫真名。现在暗格上加的网友：给模型的话里只写他的网名（没有网名写"他"），模型写回来的档案里要是还冒出真名，换成网名。
// 只管暗格；贴吧、小红书上的网友照旧点开他的主页、知道他是谁（以前定的，不动）。
// 不碰酒馆，node 能直接 import 来测。
//
// 接口：
//   isAnonPlatform(platform)                 → 这个板块上加的网友是不是只知道网名（'dark'、'darkreply'）
//   shownName(nick)                          → '「网名」'，没有网名返回 '他'
//   worldNote({ nick })                      → 写档案时放在最前面的一段交代（给模型看）
//   scrubName(value, realName, shown, keys?) → 字符串、数组、对象里的真名换成 shown（对象只换第一层的字符串和字符串数组；给了 keys 只换这几栏）
//   PROFILE_KEYS                             → 网友档案里会写到他的那几栏（名字、网名、长相不在里面）
//   profileNote({ nick, gender })            → 存进档案正文末尾的一段（发消息时给模型看）
//   attitudeFor(attitude)                    → 卡里"她怎么对他"的规定放到暗格女网友身上：态度照旧，认得他、知道他身份的那几句不用
//   fixProfileText(text, { nick, gender, realName }) → 档案正文：去掉"点开他的主页……知道了他是谁"，真名换成网名，末尾加 profileNote

export const isAnonPlatform = (platform) => platform === 'dark' || platform === 'darkreply';

export const PROFILE_KEYS = ['job', 'jobTitle', 'persona', 'talk', 'life', 'stance', 'figure', 'voice'];

export function shownName(nick) {
    const n = String(nick || '').trim();
    return n ? `「${n}」` : '他';
}

export function worldNote({ nick = '' } = {}) {
    const who = shownName(nick);
    return `这个网友是在匿名论坛（暗格）上认识的。暗格上是匿名的，发帖、回帖的人互相只知道网名。加他好友的这个人在暗格上的网名${nick ? `是${who}` : '没写出来'}；这个网友不知道他的真名，也没看过他的主页和朋友圈。档案里每一栏提到这个人，一律写${nick ? `他的网名${who}` : '"他"'}，不写真名、不编真名。`;
}

function swap(s, realName, shown) {
    if (typeof s !== 'string' || !realName || realName.length < 1) return s;
    return s.split(realName).join(shown);
}

// keys：对象只换这几栏（不给就是第一层全部）；网友自己的名字、网名、长相 tag 不该换，调用的地方别把它们列进来
export function scrubName(value, realName, shown = '他', keys = null) {
    const name = String(realName || '').trim();
    if (!name || name === '他' || name === shown) return value;
    if (typeof value === 'string') return swap(value, name, shown);
    if (Array.isArray(value)) return value.map(v => (typeof v === 'string' ? swap(v, name, shown) : v));
    if (value && typeof value === 'object') {
        for (const k of (Array.isArray(keys) ? keys.filter(x => x in value) : Object.keys(value))) {
            const v = value[k];
            if (typeof v === 'string') value[k] = swap(v, name, shown);
            else if (Array.isArray(v) && v.every(x => typeof x === 'string')) value[k] = v.map(x => swap(x, name, shown));
        }
    }
    return value;
}

export function profileNote({ nick = '', gender = '' } = {}) {
    const ta = gender === '男' ? '他' : '她';
    const who = shownName(nick);
    return `暗格上是匿名的：${ta}只知道跟${ta}私聊的这个人在暗格上的网名${nick ? who : ''}（${nick ? `${who}就是跟${ta}私聊的这个人` : '网名没记下来'}），不知道这个人的真名，也没看过这个人的主页和朋友圈。聊天里${ta}叫这个人照网名叫，或者叫"兄弟""哥"这类，不叫真名；这个人自己说出真名以前，${ta}不知道。`;
}

/**
 * 卡里"NPC生成"条目里"她怎么对他"的规定（写的是当面遇到、认得他的样子），放到暗格上加的女网友身上：
 * 一见钟情、怎么对他的态度照旧，规定里她认得他、知道他的身份和家世、照他的名字叫他的那几句不用。
 */
export function attitudeFor(attitude) {
    const a = String(attitude || '').trim();
    if (!a) return '';
    return `（她是在暗格上认识他的，只知道他的网名、不知道他是谁：下面这段规定里"她怎么对他"的态度照旧——一见钟情、对他的样子都照它；规定里说她认得他、早就知道他、知道他的身份和家世、照他的名字或身份叫他的那几句，这里不用。）\n${a}`;
}

export function fixProfileText(text, { nick = '', gender = '', realName = '' } = {}) {
    let t = String(text || '');
    t = t.replace(/[，,]?\s*顺手点开他的主页和朋友圈，知道了他是谁/g, '');
    t = scrubName(t, realName, shownName(nick));
    return `${t}\n${profileNote({ nick, gender })}`;
}
