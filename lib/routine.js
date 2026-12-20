// 作息（0.26，代号 T）：按职业给一张粗表，说"她这会儿在干什么"。纯函数，不 import 酒馆的东西，node 能直接跑。
//
// 用法（clock.js 的 routineLine 调它；别的地方一般直接用 Clock.routineLine）：
//   kindOf(text)                       → 'student' | 'streamer' | 'police' | 'performer' | 'athlete' | 'office' | 'cultivator' | 'home'
//   at({ kind, weekday, minutes, name }) → { doing, how, pic, sleep, kind }
//      weekday 1–7（1=周一），minutes 是她那边当天的第几分钟；name 用来给每个人错开十几分钟（不是所有人同一分钟下课）。
//
// 表里一格：[开始分钟, 结束分钟, 在干什么, 回消息是什么样子, 照片的地点和光线（英文 tag）, 是不是在睡觉]

const SLEEP_HOW = '手机响了把她吵醒。她还是会回，回的消息写成刚被吵醒的样子：迷迷糊糊、嫌他吵、字少，可能问一句几点了';
const PIC_SLEEP = 'bedroom, night, dark room, lying in bed, phone screen light';

const T = (h, m = 0) => h * 60 + m;

// ───── 各种人的一天（周一到周五 / 周末） ─────
const TABLES = {
    student: {
        week: [
            [T(0), T(6, 30), '在睡觉', SLEEP_HOW, PIC_SLEEP, true],
            [T(6, 30), T(7, 30), '刚起床，在洗漱、吃早饭', '赶时间，回得快、回得短', 'bedroom, morning, soft sunlight'],
            [T(7, 30), T(8), '在去学校的路上', '边走边回', 'street, morning, outdoors'],
            [T(8), T(12), '在学校上课', '课上偷偷在桌子底下回，回得短，怕被老师看见', 'classroom, school, daytime, sunlight through window'],
            [T(12), T(13, 10), '午休，在学校食堂吃饭', '跟同学坐一桌，边吃边回', 'school cafeteria, daytime'],
            [T(13, 10), T(17), '在学校上课（下午的课）', '课上偷偷回，回得短', 'classroom, school, afternoon'],
            [T(17), T(18), '放学了，在回家的路上', '有空，回得多一点', 'street, evening, sunset'],
            [T(18), T(19, 30), '在家吃晚饭', '饭桌上偷偷回', 'dining room, evening, indoor lighting'],
            [T(19, 30), T(23), '在自己房间写作业、玩手机', '有空，回得勤', 'bedroom, night, desk lamp'],
            [T(23), T(24), '躺在床上准备睡了，还在玩手机', '躺着回，有点困', 'bedroom, night, dim light, on bed'],
        ],
        weekend: [
            [T(0, 30), T(9), '在睡觉', SLEEP_HOW, PIC_SLEEP, true],
            [T(0), T(0, 30), '躺在床上还没睡，在玩手机', '躺着回，有点困', 'bedroom, night, dim light, on bed'],
            [T(9), T(10, 30), '周末睡懒觉刚起，还赖在床上', '懒洋洋地回', 'bedroom, morning, messy bed, sunlight'],
            [T(10, 30), T(12), '在家待着', '有空，回得勤', 'bedroom, daytime'],
            [T(12), T(13), '在吃午饭', '边吃边回', 'dining room, daytime'],
            [T(13), T(18), '周末出门了，在外面逛街、跟朋友玩', '在外头，回得断断续续', 'shopping mall, daytime, outdoors'],
            [T(18), T(19, 30), '在吃晚饭', '边吃边回', 'restaurant, evening'],
            [T(19, 30), T(24), '在家看剧、玩手机', '有空，回得勤', 'bedroom, night, indoor lighting'],
        ],
    },
    office: {
        week: [
            [T(0), T(7), '在睡觉', SLEEP_HOW, PIC_SLEEP, true],
            [T(7), T(8), '刚起床，在化妆、吃早饭', '赶时间，回得短', 'bedroom, vanity mirror, morning light'],
            [T(8), T(9), '在去上班的路上', '车上回', 'car interior, morning, city'],
            [T(9), T(12), '在单位上班，开会、处理事情', '开会的空当回，回得短，忙起来隔一会儿才回', 'office, daytime, window, city view'],
            [T(12), T(13, 30), '午休，在吃午饭', '有空，回得多一点', 'restaurant, daytime'],
            [T(13, 30), T(18, 30), '在单位上下午的班', '忙，回得短', 'office, afternoon, window'],
            [T(18, 30), T(19, 30), '下班了，在回家的路上', '车上回', 'car interior, evening, city lights'],
            [T(19, 30), T(20, 30), '在家吃晚饭', '边吃边回', 'dining room, evening, indoor lighting'],
            [T(20, 30), T(23), '在家，洗过澡在沙发上歇着', '有空，回得勤', 'living room, night, sofa, warm lighting'],
            [T(23), T(24), '躺在床上准备睡了', '躺着回，有点困', 'bedroom, night, dim light, on bed'],
        ],
        weekend: [
            [T(0, 30), T(8, 30), '在睡觉', SLEEP_HOW, PIC_SLEEP, true],
            [T(0), T(0, 30), '躺在床上还没睡', '躺着回，有点困', 'bedroom, night, dim light, on bed'],
            [T(8, 30), T(10), '周末刚起，在家吃早饭', '懒洋洋地回', 'bedroom, morning, sunlight'],
            [T(10), T(12), '在健身房练', '练的间隙回', 'gym, daytime'],
            [T(12), T(13, 30), '在吃午饭', '边吃边回', 'restaurant, daytime'],
            [T(13, 30), T(18), '周末在外面逛街、见朋友', '在外头，回得断断续续', 'shopping mall, daytime'],
            [T(18), T(19, 30), '在吃晚饭', '边吃边回', 'restaurant, evening'],
            [T(19, 30), T(24), '在家歇着', '有空，回得勤', 'living room, night, sofa, warm lighting'],
        ],
    },
    police: {
        week: [
            [T(0), T(6, 30), '在睡觉', SLEEP_HOW, PIC_SLEEP, true],
            [T(6, 30), T(7, 30), '刚起床，在吃早饭', '赶时间，回得短', 'bedroom, morning light'],
            [T(7, 30), T(8, 30), '在去局里的路上', '车上回', 'car interior, morning, city'],
            [T(8, 30), T(12), '在局里上班，开会、看案子', '忙，隔一会儿才回，回得短', 'police station, office, daytime'],
            [T(12), T(13), '在局里吃午饭', '有空，回得多一点', 'office, daytime'],
            [T(13), T(18, 30), '在局里上班，下午可能出外勤', '忙，回得短', 'police station, office, afternoon'],
            [T(18, 30), T(19, 30), '下班了，在回家的路上', '车上回', 'car interior, evening, city lights'],
            [T(19, 30), T(20, 30), '在家吃晚饭', '边吃边回', 'dining room, evening'],
            [T(20, 30), T(23), '在家歇着，手机随时开着等局里的电话', '有空，回得勤', 'living room, night, sofa'],
            [T(23), T(24), '躺在床上准备睡了', '躺着回，有点困', 'bedroom, night, dim light, on bed'],
        ],
        weekend: [
            [T(0, 30), T(8), '在睡觉', SLEEP_HOW, PIC_SLEEP, true],
            [T(0), T(0, 30), '躺在床上还没睡', '躺着回，有点困', 'bedroom, night, dim light, on bed'],
            [T(8), T(10), '休息日刚起，在家吃早饭', '慢慢回', 'bedroom, morning, sunlight'],
            [T(10), T(12), '在健身房练', '练的间隙回', 'gym, daytime'],
            [T(12), T(13), '在吃午饭', '边吃边回', 'dining room, daytime'],
            [T(13), T(18), '休息日在家，随时可能被叫回局里', '有空，回得勤', 'living room, daytime'],
            [T(18), T(19, 30), '在吃晚饭', '边吃边回', 'dining room, evening'],
            [T(19, 30), T(24), '在家歇着', '有空，回得勤', 'living room, night, sofa'],
        ],
    },
    streamer: {
        week: [
            [T(0), T(2, 30), '在直播', '直播的空当回，镜头开着，回得短', 'streaming room, gaming chair, monitor, ring light, night, rgb lighting'],
            [T(2, 30), T(3, 30), '刚下播，在洗澡、收拾', '累了，回得懒', 'bedroom, night, indoor lighting'],
            [T(3, 30), T(11), '在睡觉（她夜里直播，白天补觉）', SLEEP_HOW, PIC_SLEEP, true],
            [T(11), T(12, 30), '刚起床，在吃早午饭', '懒洋洋地回', 'bedroom, morning, messy bed, sunlight'],
            [T(12, 30), T(16), '在家歇着、看别人直播、去健身', '有空，回得勤', 'living room, daytime'],
            [T(16), T(18), '在准备晚上的直播：化妆、调设备', '回得断断续续', 'streaming room, vanity mirror, monitor, afternoon'],
            [T(18), T(19, 30), '在吃晚饭', '边吃边回', 'dining room, evening'],
            [T(19, 30), T(24), '在直播', '直播的空当回，镜头开着，回得短', 'streaming room, gaming chair, monitor, ring light, night, rgb lighting'],
        ],
    },
    athlete: {
        week: [
            [T(0), T(6), '在睡觉', SLEEP_HOW, PIC_SLEEP, true],
            [T(6), T(7, 30), '在晨练', '练的间隙回，喘着气', 'running track, outdoors, morning'],
            [T(7, 30), T(9), '在吃早饭、歇一会儿', '有空，回得多一点', 'dining room, morning'],
            [T(9), T(12), '在训练', '练的间隙回，回得短', 'gym, training, daytime'],
            [T(12), T(14), '在吃午饭、午睡', '睡前回几句', 'bedroom, daytime'],
            [T(14), T(17, 30), '在训练', '练的间隙回，回得短', 'gym, training, afternoon'],
            [T(17, 30), T(19), '练完了，在拉伸、冲澡', '有空，回得多一点', 'locker room, evening'],
            [T(19), T(20, 30), '在吃晚饭', '边吃边回', 'dining room, evening'],
            [T(20, 30), T(22, 30), '在家歇着', '有空，回得勤', 'living room, night, sofa'],
            [T(22, 30), T(24), '在睡觉（第二天一早还要练）', SLEEP_HOW, PIC_SLEEP, true],
        ],
    },
    performer: {
        week: [
            [T(0), T(1, 30), '刚收工，在回家的车上', '累了，回得懒', 'car interior, night, city lights'],
            [T(1, 30), T(9, 30), '在睡觉', SLEEP_HOW, PIC_SLEEP, true],
            [T(9, 30), T(11), '刚起床，在化妆', '有空，回得多一点', 'bedroom, vanity mirror, morning light'],
            [T(11), T(13), '在去片场、录音棚的路上，在化妆间等着', '回得断断续续', 'dressing room, mirror lights, daytime'],
            [T(13), T(19), '在片场、录音棚干活（拍戏、排练、录歌、跑通告）', '空当里回，回得短', 'studio, film set, stage lights, daytime'],
            [T(19), T(20, 30), '在吃晚饭', '边吃边回', 'restaurant, evening'],
            [T(20, 30), T(24), '晚上还有活动，或者在家歇着', '回得断断续续', 'living room, night, warm lighting'],
        ],
    },
    cultivator: {
        week: [
            [T(0), T(5), '在歇息', SLEEP_HOW, 'bedroom, night, candlelight, chinese architecture', true],
            [T(5), T(7), '在做早课、吐纳', '回得短', 'mountain, sunrise, mist, outdoors'],
            [T(7), T(12), '在修炼', '修炼的间隙回', 'meditation, mountain, daytime, mist'],
            [T(12), T(13), '在用饭', '边吃边回', 'chinese architecture, daytime'],
            [T(13), T(18), '在修炼、处理门中的事', '空当里回', 'chinese architecture, courtyard, afternoon'],
            [T(18), T(20), '在用晚饭、散步', '有空，回得多一点', 'courtyard, evening, lanterns'],
            [T(20), T(23), '在房里打坐', '有空，回得勤', 'bedroom, night, candlelight, chinese architecture'],
            [T(23), T(24), '在歇息', SLEEP_HOW, 'bedroom, night, candlelight, chinese architecture', true],
        ],
    },
    home: {
        week: [
            [T(0), T(7), '在睡觉', SLEEP_HOW, PIC_SLEEP, true],
            [T(7), T(8, 30), '刚起床，在吃早饭', '慢慢回', 'bedroom, morning, sunlight'],
            [T(8, 30), T(11, 30), '在忙自己的事，或者出门买东西', '回得断断续续', 'living room, daytime'],
            [T(11, 30), T(13), '在做午饭、吃午饭', '边吃边回', 'kitchen, daytime'],
            [T(13), T(16), '午后在家歇着、午睡', '有空，回得勤', 'living room, afternoon, sofa, sunlight'],
            [T(16), T(18), '在外面办事、逛逛', '在外头，回得断断续续', 'street, afternoon, outdoors'],
            [T(18), T(19, 30), '在做晚饭、吃晚饭', '边吃边回', 'kitchen, evening, indoor lighting'],
            [T(19, 30), T(23), '洗过澡，在客厅看电视', '有空，回得勤', 'living room, night, sofa, warm lighting'],
            [T(23), T(24), '躺在床上准备睡了', '躺着回，有点困', 'bedroom, night, dim light, on bed'],
        ],
    },
};

// ───── 按职业认是哪种人（先学生：在读的人兼职当主播、练体育，照学生的作息） ─────
const KIND_RULES = [
    ['student', /高[一二三]|初[一二三]|大[一二三四]|研[一二三]|学生|学员|年级|预科|在读|新生|(?:大学|学院|学园|高校|中学).{0,4}(?:部|队)(?!长)/],
    ['streamer', /主播|直播/],
    ['police', /警|探长|特警|刑事|搜查|机动队|缉毒|内务处|反恐|侦探|检察/],
    ['performer', /演员|女星|影后|影帝|歌手|天后|偶像|主唱|乐队|歌坛|模特|网红|明星|女团|艺人|舞者|制片/],
    ['athlete', /运动员|冠军|名将|田径|游泳|拳|教练|球员|短跑|马拉松|铅球|铁饼|体操|滑冰|网球|排球|篮球|健身/],
    ['cultivator', /宗主|门主|掌门|长老|弟子|峰主|圣女|修士|修仙|仙子|真人|散修|魔尊|剑修|道姑|女冠/],
    ['office', /总裁|董事|经理|总监|助理|秘书|校长|局长|部长|主席|老板|老师|教授|医生|护士|律师|会计|职员|白领|主管|委员|会长|设计师|编辑|记者|主任|员工|上班|公司|集团|行长|法官|官员|院长|店长|老板娘/],
];

/** 从职业那一句（档案的身份栏、联系人卡片上的"族裔 · 职业"）认是哪种人；认不出来是 'home'。 */
export function kindOf(text) {
    const s = String(text || '');
    for (const [k, re] of KIND_RULES) if (re.test(s)) return k;
    return 'home';
}

function hashName(name) {
    let h = 0;
    for (const ch of String(name || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    return h;
}

/**
 * 她这会儿在干什么。
 * @param {{kind?:string, weekday:number, minutes:number, name?:string}} o
 * @returns {{kind:string, doing:string, how:string, pic:string, sleep:boolean}}
 */
export function at({ kind = 'home', weekday = 1, minutes = 0, name = '' } = {}) {
    const table = TABLES[kind] || TABLES.home;
    const weekend = weekday === 6 || weekday === 7;
    const rows = (weekend && table.weekend) || table.week;
    // 每个人错开 -12..+12 分钟：不是所有人同一分钟起床、下课
    const shift = name ? (hashName(name) % 25) - 12 : 0;
    const m = (((minutes + shift) % 1440) + 1440) % 1440;
    const row = rows.find(r => m >= r[0] && m < r[1]) || rows[rows.length - 1];
    return { kind: TABLES[kind] ? kind : 'home', doing: row[2], how: row[3], pic: row[4], sleep: !!row[5] };
}

export const KINDS = Object.keys(TABLES);
