// 匿名论坛（卡里叫"后山论坛""暗格"的那个板块）的内容生成。
//
// 帖子有三种：
//   1. 刷到别人的帖：一个只露网名的男人发了用户的某个女人的照片（脸挡着），配文炫耀，下面一串回复。
//      用户点名看同一个女人时，后面刷到的是同一个楼主跟她的第二回、第三回……（series）。
//   2. 用户发的绿帽贴：晒自己的女人（卡里的固定角色），回帖的人嘲讽他。
//   3. 用户发的炫耀贴：晒网上刚认识就拿下的女人（lib/net-friends.js 里的网友），回帖的人羡慕他。
// 卡的世界书里有这个论坛的条目时，口气、由头、禁忌都照卡里那一条来（整条给模型看）；没有就用下面内置的简版。
// 所有内容都只进插件界面，不进聊天页面。
import { callPhoneApi } from './phone-api.js';
import { cut } from './text-safe.js';
import { oilyReplyRules } from './oily-netizen.js';
import { getActiveWorldbookEntries } from './worldbook.js';

/**
 * 照片的构图。
 *   pose  电脑上姿势库（card-mcp/kb/draw/poses.yaml）里的编号：画图时按编号取姿势的句子，重画也还是这个姿势
 *   zh    给写帖子的模型看的中文
 *   tags  姿势库连不上时用的 tag（也用来判断尺度、画面里有没有男人）
 *   hide  脸怎么挡：
 *         bar   照常拍到脸，出图以后在眼睛上画一条黑条
 *         away  构图本身看不到脸（脸埋着、背对镜头、头在画面外），万一画出了脸也会补黑条
 *         hand  她自己的手、小臂，或者他的手掌挡着（12-18 晚用户要放回来的）；哪只手挡、另一只手在哪，姿势库的句子里写明了
 *         penis 他的鸡巴压在她脸上挡着眼睛
 *   wear  intact 衣服好好穿着 / open 扯开撩起（默认）/ nude 脱光 / own 照 tags 里写的穿
 *   opt   { fix: 这张图的表情定死是哪一种（EXPR 的键），late: 排在一套图的后半段 }
 */
const S = (id, pose, hide, zh, tags, wear = 'open', opt = {}) => ({ id, pose, hide, zh, tags, wear, ...opt });
// 头一张：没发觉的时候被拍的，穿得整整齐齐
export const SNEAK_SHOTS = [
    S('sneak_behind', 'sneak_behind', 'away', '没发觉时被拍的：街上隔着几步从背后拍她走路，看得见她一身穿戴和背影。', 'from behind, full body, standing, street, outdoors, facing away, candid', 'intact'),
    S('sneak_cafe', 'sneak_cafe', 'bar', '没发觉时被拍的：隔着几张桌子，她侧身坐着低头看手机。', 'sitting, cafe, from side, looking at phone, crossed legs, full body, candid, indoors', 'intact'),
    S('sneak_office', 'sneak_office', 'bar', '没发觉时被拍的：她上班的地方，隔着桌子拍她站着看文件。', 'standing, office, from side, holding paper, looking down, full body, candid, indoors', 'intact'),
    S('sneak_elevator', 'sneak_elevator', 'away', '没发觉时被拍的：电梯里从斜后方拍她抱着胳膊等楼层。', 'standing, elevator, from behind, full body, candid, indoors, arms crossed, facing away', 'intact'),
    S('sneak_stairs', 'sneak_stairs', 'away', '没发觉时被拍的：她站在扶梯上，从下面几级往上拍她的腿和背影。', 'from behind, from below, stairs, escalator, full body, facing away, candid, legs', 'intact'),
    S('sneak_gym', 'sneak_gym', 'away', '没发觉时被拍的：健身房里隔着器械拍她弯腰拉伸的背影。', 'gym, stretching, bent over, from behind, full body, candid, indoors, facing away', 'intact'),
    S('sneak_street', 'candid_street', 'bar', '没发觉时被拍的：街边她站着拢头发，拍了个全身。', 'full body, standing, street, outdoors, handbag, one hand in hair, candid', 'intact'),
    S('sneak_table', 'candid_table', 'bar', '没发觉时被拍的：隔着餐桌拍她托着下巴坐在对面。', 'sitting, table, restaurant, chin rest, upper body, across table, candid', 'intact'),
];
// 前戏：抠、捏、揉（排在偷拍的那张后面）
export const FORE_SHOTS = [
    S('fore_finger', 'finger_pov', 'bar', '前戏，他第一人称往下拍。她仰躺着腿被掰开，他两根手指插在她小穴里抠。', '1boy, pov, pov hands, fingering, lying, on back, spread legs, pussy, pussy juice, from above, hetero'),
    S('fore_finger_pinch', 'finger_pinch_pov', 'bar', '前戏，他第一人称往下拍。他一只手抠着她的小穴，一只手捏着她的奶头往上提。', '1boy, pov, pov hands, fingering, nipple tweak, breast grab, lying, on back, spread legs, pussy, from above, hetero'),
    S('fore_behind', 'finger_behind_stand', 'bar', '前戏，手机架在对面拍的。他从背后搂着她，一只手伸进她腿间抠，一只手捏着奶头；她正对着镜头。', '1boy, fingering, fingering from behind, nipple tweak, breast grab, hug from behind, groping, standing, hetero, facing viewer, cowboy shot'),
    S('fore_lap', 'finger_lap', 'bar', '前戏，手机架在对面拍的。她背靠着坐在他腿上，腿被掰开对着镜头，他的手指插在里面。', '1boy, fingering, reach-around, sitting on lap, sitting, spread legs, pussy, breast grab, hetero, facing viewer'),
    S('fore_nipple', 'nipple_pinch_pov', 'bar', '前戏，他第一人称拍。他两只手各捏着她一个奶头往外拉。', '1boy, pov, pov hands, nipple tweak, nipple pull, breasts, nipples, upper body, hetero, facing viewer'),
    S('fore_squeeze', 'breast_squeeze_pov', 'bar', '前戏，他第一人称拍。他两只手抓着她两只奶子揉，肉从指缝里挤出来。', "1boy, pov, pov hands, breast grab, grabbing another's breast, breasts squeezed, breasts, nipples, upper body, hetero, facing viewer"),
    S('fore_doggy', 'finger_doggy_pov', 'away', '前戏，他第一人称往下拍。她趴着撅高屁股，他的手指从后面插进去；只拍到她的背和屁股。', '1boy, pov, pov hands, fingering, fingering from behind, top-down bottom-up, all fours, from behind, ass, pussy, anus, hetero, facing away'),
    S('fore_panties', 'hand_in_panties', 'bar', '前戏，他第一人称拍。她靠墙站着，衣服还穿着，他一只手已经伸进了她的内裤里。', '1boy, pov, pov hands, hand in panties, fingering, standing, against wall, panties, hetero, cowboy shot', 'intact'),
];
// 过程中的
export const DURING_SHOTS = [
    S('missionary', 'missionary_pov', 'bar', '他第一人称往下拍。正常位：她仰躺着张开腿，鸡巴插在她小穴里，脸和奶子都在画面里。', '1boy, pov, missionary, sex, vaginal, lying, on back, spread legs, from above, penis, hetero'),
    S('missionary_arm', 'missionary_pov_arm_eyes', 'hand', '他第一人称往下拍。正常位：她仰躺着张开腿，鸡巴插在她小穴里；她一条小臂横挡在眼睛上。', '1boy, pov, missionary, sex, vaginal, lying, on back, spread legs, from above, penis, hetero, arm over eyes, covering own eyes'),
    S('missionary_hand', 'missionary_pov_his_hand', 'hand', '他第一人称往下拍。正常位：鸡巴插在她小穴里，他一只手掌盖着她的眼睛，只露着她张开的嘴。', "1boy, pov, missionary, sex, vaginal, lying, on back, spread legs, from above, penis, hetero, covering another's eyes, hand over another's eyes"),
    S('mating_press', 'mating_press', 'bar', '他第一人称往下拍。种付位：她的腿被折到头两边，膝盖压过奶子，鸡巴整根压在里面。', '1boy, pov, mating press, sex, vaginal, legs up, folded, from above, hetero'),
    S('mating_press_hands', 'mating_press_hands_face', 'hand', '他第一人称往下拍。种付位：她的腿被折到头两边，鸡巴整根压在里面；她两只手捂着脸。', '1boy, pov, mating press, sex, vaginal, legs up, folded, lying, on back, from above, hetero, covering face, hands on own face'),
    S('legs_shoulders', 'legs_shoulders_pov', 'bar', '他第一人称往下拍。扛腿：她仰躺着，两条腿架在他肩上，鸡巴插在里面。', '1boy, pov, missionary, legs on shoulders, legs up, sex, vaginal, lying, on back, from above, hetero'),
    S('cowgirl', 'cowgirl_pov', 'bar', '他第一人称从下往上拍。女上位：她骑在他胯上往下坐，奶子垂着。', '1boy, pov, cowgirl position, girl on top, straddling, sex, vaginal, from below, hetero'),
    S('cowgirl_hand', 'cowgirl_pov_hand_face', 'hand', '他第一人称从下往上拍。女上位：她骑在他胯上往下坐，一只手挡着脸，另一只手撑在他肚子上。', '1boy, pov, cowgirl position, girl on top, straddling, sex, vaginal, from below, hetero, covering face, hand over face'),
    S('cowgirl_back', 'cowgirl_lean_back', 'bar', '他第一人称拍。后仰骑乘：她骑着他往后仰，手撑在他腿上，插着的地方正对镜头。', '1boy, pov, cowgirl position, girl on top, leaning back, arm support, sex, vaginal, spread legs, hetero'),
    S('reverse_cowgirl', 'reverse_cowgirl', 'away', '他第一人称往下拍。背对骑乘：她背对他往下坐，拍的是她的背、屁股和吞着鸡巴的小穴，看不到脸。', '1boy, pov, reverse cowgirl position, girl on top, sex, vaginal, from behind, ass, back, hetero, facing away'),
    S('doggy', 'doggy_pov', 'away', '他第一人称往下拍。塌腰后入：她撅高的屁股、后腰和插到底的鸡巴，她的脸埋在床单里。', '1boy, pov, doggystyle, sex from behind, sex, vaginal, top-down bottom-up, from behind, ass, back, hetero, face in pillow'),
    S('table', 'table_bent_pov', 'away', '他第一人称往下拍。趴桌后入：她上身趴在桌面上，从后面拍她的背和屁股，看不到脸。', '1boy, pov, sex from behind, bent over, table, sex, vaginal, ass, back, standing, hetero, facing away'),
    S('window', 'standing_behind', 'away', '落地窗前站着后入：她两手撑着玻璃，从背后拍她的背、屁股和插着的鸡巴，脸朝着窗外。', '1boy, standing sex, sex from behind, sex, vaginal, against glass, window, from behind, back, ass, hetero, facing away'),
    S('side_leg', 'side_lift_leg_pov', 'bar', '他第一人称往下拍。侧躺抬腿：她侧躺着，一条腿被他抬起来，鸡巴插在张开的腿间。', '1boy, pov, sex, vaginal, lying, on side, leg lift, spread legs, hetero, from above'),
    S('fellatio', 'fellatio_pov', 'bar', '他第一人称往下拍。口交：她跪着含着鸡巴，嘴被撑圆。', '1boy, pov, fellatio, oral, kneeling, penis, from above, hetero'),
    S('fellatio_hand', 'fellatio_pov_hand_eyes', 'hand', '他第一人称往下拍。口交：她跪着含着鸡巴，他的手掌盖在她的眼睛和额头上，只看得到撑圆的嘴。', "1boy, pov, fellatio, oral, kneeling, penis, from above, hetero, covering another's eyes, hand over another's eyes"),
    S('fellatio_lying', 'fellatio_lying_pov', 'bar', '他第一人称往下拍。他躺着，她趴在他腿间含着，屁股撅在后面。', '1boy, pov, fellatio, oral, penis, lying, on stomach, between legs, ass up, hetero, from above'),
    S('paizuri', 'paizuri_pov', 'bar', '他第一人称往下拍。乳交：她跪着用两只奶子夹着鸡巴。', '1boy, pov, paizuri, penis, breasts squeezed together, kneeling, from above, hetero, nipples'),
    S('penis_eyes', 'penis_over_eyes_lying', 'penis', '他第一人称往下拍。她仰躺着，他的鸡巴横压在她眼睛上，她张着嘴伸着舌头。', '1boy, pov, penis over eyes, penis on face, lying, on back, from above, hetero, upper body', 'open', { fix: 'tongue', late: true }),
    S('penis_face', 'penis_over_eyes_kneel', 'penis', '他第一人称往下拍。她跪着仰着脸，鸡巴斜压在她脸上挡住眼睛和鼻梁，舌头伸在下面。', '1boy, pov, penis over eyes, penis on face, kneeling, from above, hetero', 'open', { fix: 'tongue', late: true }),
    S('anal', 'anal_doggy', 'away', '他第一人称往下拍。后庭：她趴着屁股垫高，鸡巴插在屁眼里，脸埋在枕头里。', '1boy, pov, anal, doggystyle, sex from behind, top-down bottom-up, from behind, ass, hetero, face in pillow', 'open', { late: true }),
    // 对着镜子拍两个人的那种（姿势库里的 mirror_sex_behind）12-18 实测画不稳：镜子没画出来、多出一只手，不放进套图
    S('on_table', 'on_table', 'bar', '她坐在桌沿上张开腿，他站在她腿间插着。', '1boy, sex, vaginal, sitting, on table, spread legs, standing sex, hetero, penis'),
    S('peace_missionary', 'peace_ahegao_missionary', 'bar', '他第一人称往下拍。正常位插着，她两只手举在脸两边比着耶，翻着白眼吐着舌头。', '1boy, pov, missionary, sex, vaginal, lying, on back, spread legs, double v, v, from above, penis, hetero', 'open', { fix: 'ahegao', late: true }),
    S('peace_cowgirl', 'peace_ahegao_cowgirl', 'bar', '他第一人称从下往上拍。她骑在他身上，两只手举在脸两边比着耶，翻着白眼吐着舌头。', '1boy, pov, cowgirl position, girl on top, straddling, sex, vaginal, double v, v, from below, hetero', 'open', { fix: 'ahegao', late: true }),
];
// 事后的（一帖里收尾的那张）
export const AFTER_SHOTS = [
    S('after_lying', 'after_creampie', 'bar', '事后。她仰躺在床上大张着腿，小穴往外流着精液。', 'after sex, cum in pussy, cumdrip, lying, on back, spread legs, pussy, from above, sweat', 'nude'),
    S('after_body', 'after_cum_body', 'bar', '事后。她仰躺着喘，肚子和奶子上是射上去的精液。', 'after sex, cum on body, cum on stomach, cum on breasts, lying, on back, nude, from above', 'nude'),
    S('after_kneel', 'after_kneel_bed', 'bar', '事后。她跪坐在床上，奶子和腰上是指印，脖子上是吻痕。', 'after sex, seiza, kneeling, on bed, nude, breasts, nipples, hickey, hand mark, messy hair, sweat', 'nude'),
    // "累得睡着了"那种（姿势库里的 after_asleep）12-18 实测两回里一回姿势不对，不放进套图
    S('after_squat', 'squat_spread', 'bar', '事后。她蹲着张开腿，精液从小穴往下滴。', 'squatting, spread legs, pussy, cum in pussy, cumdrip, after sex, nude', 'nude'),
    S('after_arm', 'after_arm_eyes', 'hand', '事后。她仰躺着，一只手抱着膝弯把腿张开，精液从小穴往外流；另一条小臂横挡在眼睛上。', 'after sex, lying, on back, m legs, spread legs, pussy, cum in pussy, cumdrip, from above, sweat, arm over eyes, covering own eyes', 'nude'),
    S('after_squat_hand', 'after_squat_hand_face', 'hand', '事后。她蹲着张开腿，一只手挡着脸，一只手掰开小穴，精液往下滴。', 'after sex, squatting, spread legs, spread pussy, pussy, cum in pussy, cumdrip, facing viewer, full body, covering face, hand over face', 'nude'),
    S('after_peace', 'peace_ahegao_after', 'bar', '事后。她仰躺着腿张成 M 字，精液往外流，两只手在脸两边比着耶，翻着白眼吐着舌头。', 'after sex, lying, on back, m legs, spread legs, cum in pussy, cumdrip, double v, v, from above, sweat', 'nude', { fix: 'ahegao' }),
    S('after_peace_squat', 'peace_ahegao_squat', 'bar', '事后。她蹲着张开腿，精液往下滴，两只手举着比耶，翻着白眼吐着舌头。', 'squatting, spread legs, double v, v, pussy, cum in pussy, cumdrip, after sex, facing viewer, full body', 'nude', { fix: 'ahegao' }),
    S('after_peace_stand', 'peace_ahegao_standing', 'bar', '事后。她站着腿都并不拢，精液顺着大腿往下流，两只手举着比耶，翻着白眼吐着舌头。', 'after sex, standing, knees together, double v, v, cumdrip, cum on thighs, facing viewer, full body', 'nude', { fix: 'ahegao' }),
];
// 楼主回来更新时带的（只出现一回）
export const UPDATE_SHOTS = [
    S('up_clean', 'after_clean_fellatio', 'bar', '事后她跪着把射完的鸡巴舔干净，嘴角和下巴挂着白浊。', '1boy, pov, fellatio, licking penis, after sex, cum on face, kneeling, from above, tongue out, messy hair, hetero', 'nude', { fix: 'dazed' }),
    S('up_flash_street', 'after_flash_outdoor', 'bar', '完事带她出去：夜里街边，她自己拉开大衣，里面什么都没穿，大腿内侧还有精液。', 'exhibitionism, flashing, open coat, naked coat, nude, breasts, nipples, pussy, standing, outdoors, night, street, full body, cumdrip', 'own', { fix: 'shy' }),
    S('up_flash_stairs', 'after_flash_stairwell', 'away', '完事带她出去：楼道里她背靠着墙把裙子撩到腰上，没穿内裤，精液顺着大腿流；只拍了胸口以下。', 'exhibitionism, skirt lift, lifted by self, no panties, pussy, standing, stairwell, cowboy shot, cumdrip, thighs, head out of frame', 'intact'),
    S('up_flash_car', 'after_flash_car', 'bar', '完事送她回去的车上：她坐在副驾，系着安全带，把上衣撩起来露着两只奶子。', 'car interior, sitting, seatbelt, shirt lift, breasts out, nipples, exhibitionism, from side, night', 'intact', { fix: 'shy' }),
    S('up_id', 'after_id_photo', 'bar', '给她拍了张"证件照"：她光着上身，把打了码的工作证举在奶子旁边。', 'holding id card, id card, topless, breasts, nipples, upper body, messy hair, after sex, sweat, mosaic censoring', 'nude', { fix: 'dazed' }),
    S('up_drip', 'after_dressed_drip', 'away', '她穿回衣服要走了，自己从后面撩起裙子：没穿内裤，精液从屁股缝顺着两条大腿往下流；只拍了腰到膝盖。', 'from behind, skirt lift, lifted by self, no panties, ass, cumdrip, cum on thighs, standing, after sex, facing away', 'intact'),
    S('up_peace_cum', 'peace_ahegao_cumface', 'bar', '又让她含了一回：她跪着，脸上舌头上都是射上去的精液，两只手举着比耶，翻着白眼。', 'kneeling, double v, v, cum on face, cum on tongue, facial, after fellatio, from above, facing viewer, upper body', 'nude', { fix: 'ahegao' }),
    S('up_spread', 'spread_pussy_squat', 'bar', '让她自己掰开给大家看：她蹲着张开腿，两只手掰开小穴，里面的精液往下滴。', 'squatting, spread legs, spread pussy, pussy, cum in pussy, cumdrip, facing viewer, full body', 'nude', { fix: 'shy' }),
    S('up_spread_ass', 'spread_ass_stand', 'bar', '让她自己掰开给大家看：她背对镜头弯下腰，两只手掰开屁股，精液从里面往外流，回头看着镜头。', 'from behind, standing, bent over, spread ass, ass grab, ass, anus, pussy, cumdrip, looking back', 'nude', { fix: 'shy' }),
];
export const ALL_SHOTS = [...SNEAK_SHOTS, ...FORE_SHOTS, ...DURING_SHOTS, ...AFTER_SHOTS, ...UPDATE_SHOTS];
export const shotById = (id) => ALL_SHOTS.find(s => s.id === id) || null;

// 一套图里她的表情：从头几张的一脸嫌弃，到最后翻白眼吐舌头（12-18 晚用户："在匿名贴中女角色的表情应该是从嫌弃脸到阿黑颜"）。
// tags 是画图用的表情 tag（画图插件照它写表情那一句；含着鸡巴的、眼睛被挡着的照片它会自己换成说得通的写法），
// zh 是给写帖子的模型看的。
export const EXPR = {
    disgust: { tags: 'disgust, frown', zh: '一脸嫌弃，皱着眉' },
    annoyed: { tags: 'annoyed, frown, blush', zh: '皱着眉不耐烦，脸却红了' },
    bite: { tags: 'biting lip, blush', zh: '咬着嘴唇忍着不出声' },
    moan: { tags: 'moaning, open mouth, blush', zh: '张着嘴叫出了声' },
    orgasm: { tags: 'orgasm, open mouth', zh: '高潮了，仰着头闭着眼' },
    ahegao: { tags: 'ahegao, rolling eyes, tongue out, drooling', zh: '翻着白眼吐着舌头' },
    dazed: { tags: 'empty eyes, dazed, open mouth, drooling', zh: '眼神发直，嘴都合不上' },
    shy: { tags: 'embarrassed, blush, looking away', zh: '臊得不敢看镜头' },
    tongue: { tags: 'tongue out, open mouth, drooling', zh: '张着嘴伸着舌头' },
};
const STAGES = ['disgust', 'annoyed', 'bite', 'moan', 'orgasm', 'ahegao'];
// 含着鸡巴的照片：嘴占着，表情落在眉眼上
const ORAL_EXPR = {
    disgust: { tags: 'disgust, frown, glaring', zh: '皱着眉，一脸嫌弃地含着' },
    annoyed: { tags: 'disgust, frown, glaring', zh: '皱着眉，一脸嫌弃地含着' },
    bite: { tags: 'tears, half-closed eyes, blush', zh: '含得眼泪都出来了' },
    moan: { tags: 'tears, half-closed eyes, blush', zh: '含得眼泪都出来了' },
    orgasm: { tags: 'rolling eyes, tears, drooling', zh: '翻着白眼，口水顺着嘴角往下淌' },
    ahegao: { tags: 'rolling eyes, tears, drooling', zh: '翻着白眼，口水顺着嘴角往下淌' },
    dazed: { tags: 'empty eyes, half-closed eyes, drooling', zh: '眼神发直' },
};
// 眼睛被手、被鸡巴挡着的照片：只看得见嘴
const MOUTH_ZH = { disgust: '嘴抿得紧紧的，一脸不情愿', annoyed: '嘴抿得紧紧的，一脸不情愿', bite: '咬着嘴唇忍着不出声', moan: '张着嘴叫出了声', orgasm: '张着嘴仰着头', ahegao: '张着嘴，舌头都吐出来了', dazed: '嘴都合不上', tongue: '张着嘴伸着舌头' };
const WHOLE_FACE = /(?<![a-z])(covering face|hands on own face|hand over face)(?![a-z])/;
const ORAL = /(?<![a-z])(fellatio|licking penis)(?![a-z])/;
/**
 * 给一张图配上表情：返回带 expr（表情 tag）、exprZh、zhFull（构图加表情的中文）的一份拷贝。
 * 看不到脸的（背对、脸埋着、整张脸被手捂着）不配；含着鸡巴的换成眉眼上的表情；眼睛被挡着的只说嘴。
 */
export function withExpr(shot, key) {
    const k = shot.fix || key;
    const covered = shot.hide === 'hand' || shot.hide === 'penis';
    const oral = ORAL.test(shot.tags);
    const none = { ...shot, expr: '', exprZh: '', zhFull: shot.zh };
    if (!k || shot.hide === 'away' || WHOLE_FACE.test(shot.tags) || (oral && covered)) return none;
    const e = oral ? (ORAL_EXPR[k] || EXPR[k]) : EXPR[k];
    if (!e) return none;
    const zh = covered ? (MOUTH_ZH[k] || e.zh) : e.zh;
    return { ...shot, expr: e.tags, exprZh: zh, zhFull: `${shot.zh}她${zh}。` };
}

const shuffle = (arr) => arr.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
const freshFirst = (pool, used) => { const f = shuffle(pool.filter(s => !used.has(s.id))); return f.concat(shuffle(pool.filter(s => used.has(s.id)))); };
// 同一种体位的几种拍法（正常位、正常位小臂挡眼、正常位他的手挡眼）一套里只出一种
const family = (id) => String(id).replace(/_(arm|hand|hands|eyes|face)$/, '').replace(/^peace_/, '');
function pickDistinct(list, n) {
    const out = [], seen = new Set();
    for (const s of list) {
        if (out.length >= n) break;
        if (seen.has(family(s.id))) continue;
        seen.add(family(s.id));
        out.push(s);
    }
    return out;
}
/** 一帖几张：4、6、9 里随机一个（2×2、3×2、3×3）。 */
export function pickShotCount() { return [4, 6, 9][Math.floor(Math.random() * 3)]; }
/**
 * 一帖的套图：头一张是没发觉时被拍的（穿戴整齐），然后是前戏（抠、捏），中间是过程中的（姿势各不一样），最后是事后的。
 * 她的表情照顺序从嫌弃走到翻白眼吐舌头。
 * @param {number} n 4 / 6 / 9
 * @param {string[]} avoid 前面几帖用过的构图，尽量不重
 * @param {object} [opt]
 * @param {boolean} [opt.showFace] 露脸的帖：不用手挡脸、鸡巴挡脸的那几种
 */
export function pickShotSet(n = 4, avoid = [], { showFace = false } = {}) {
    const used = new Set(avoid);
    const total = [4, 6, 9].includes(n) ? n : 4;
    const ok = (s) => !showFace || (s.hide !== 'hand' && s.hide !== 'penis');
    const afterN = total === 9 ? 2 : 1;
    const foreN = total === 4 ? (Math.random() < 0.5 ? 1 : 0) : 1;
    const duringN = total - 1 - afterN - foreN;
    const fore = freshFirst(FORE_SHOTS.filter(ok), used).slice(0, foreN);
    let during = pickDistinct(freshFirst(DURING_SHOTS.filter(ok), used), duringN);
    // 定死是吐舌头、翻白眼的那几种，还有后庭，排在后半段
    during = [...during.filter(s => !s.late), ...during.filter(s => s.late)];
    const mid = [...fore, ...during];
    // 头一张过程中的照片要看得到脸（黑条的那种），嫌弃的表情才看得见
    const firstBar = mid.findIndex(s => s.hide === 'bar' && !s.fix);
    if (firstBar > 0 && mid[0].hide !== 'bar') mid.unshift(...mid.splice(firstBar, 1));
    // 事后的：收尾那张要看得到脸（翻白眼吐舌头的那张）
    const afterPool = freshFirst(AFTER_SHOTS.filter(ok), used);
    const last = afterPool.find(s => s.hide === 'bar') || afterPool[0];
    const after = [...pickDistinct(afterPool.filter(s => s !== last && !s.fix && family(s.id) !== family(last.id)), afterN - 1), last];
    const seq = [...mid, ...after];
    const stageOf = (i) => {
        if (i === seq.length - 1) return 'ahegao';
        if (i >= mid.length) return 'dazed';
        return STAGES[Math.min(STAGES.length - 2, Math.round((i / Math.max(1, seq.length - 1)) * (STAGES.length - 1)))];
    };
    return [withExpr(freshFirst(SNEAK_SHOTS, used)[0], ''), ...seq.map((s, i) => withExpr(s, stageOf(i)))];
}
/** 楼主回来更新时带的一两张（事后口交、带出去露出、打了码的证件照、让她自己掰开这一类）。 */
export function pickUpdateShots(avoid = []) {
    return freshFirst(UPDATE_SHOTS, new Set(avoid)).slice(0, Math.random() < 0.5 ? 1 : 2).map(s => withExpr(s, 'dazed'));
}

/** 衣服扯开、撩起、脱了一半（照片里看得见她那天穿的那一身衣服）。 */
const CLOTHES_STATE = 'open clothes, clothes lift, breasts out, no panties';

const BUILTIN_RULES = `这个论坛是匿名的成人论坛，大半夜刷的男人最多，有人在上面发自己玩过的女人的照片。
- 照片里她的眼睛打着黑条，或者被手、被鸡巴挡着，或者脸没拍进去，名字和身份都不露；看她身上的衣服，看得出她是哪一行的人。
- 回复的人不知道她是谁，只看得见照片和配文；不猜她的名字。`;

function nowHHMM() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
const clean = (s, n) => cut(String(s || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim(), n);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function parseJson(resp, kind) {
    if (!resp) return null;
    try {
        const m = kind === 'array' ? resp.match(/\[[\s\S]*\]/) : resp.match(/\{[\s\S]*\}/);
        return m ? JSON.parse(m[0]) : null;
    } catch (e) {
        console.warn('[smart-phone 匿名论坛] 没解析出来：', e);
        return null;
    }
}

function cleanReplies(items, max = 9) {
    const time = nowHHMM();
    return (Array.isArray(items) ? items : [])
        .filter(r => r && r.author && r.content)
        .slice(0, max)
        .map((r, i) => ({ from: 'stranger_' + i, author: clean(r.author, 30), content: clean(r.content, 400), time }));
}

/**
 * 卡的世界书里这个论坛的条目：{ name, rules }。没有返回 { name: '匿名论坛', rules: '' }。
 * 认法：条目名里带"论坛""暗格""暗网""贴吧"，不是"某某·这一帖"那种抽签条目。
 */
export async function findForumEntry() {
    try {
        const entries = await getActiveWorldbookEntries();
        const hit = entries.find((e) => {
            const c = String(e.comment || '').trim();
            return c && !c.includes('·') && /(论坛|暗格|暗网|贴吧)/.test(c) && String(e.content || '').length > 300;
        });
        if (hit) return { name: String(hit.comment).trim(), rules: String(hit.content || '').slice(0, 9000) };
    } catch (e) {
        console.warn('[smart-phone 匿名论坛] 读世界书失败：', e);
    }
    return { name: '匿名论坛', rules: '' };
}

function rulesBlock(forum, userName) {
    // 卡里没有写论坛条目的：回复照网上下头男的词库来（lib/oily-netizen.js，每次抽的骂法、黑话不一样）
    if (!forum.rules) return `${BUILTIN_RULES}\n回复怎么写：\n${oilyReplyRules({ heat: 'lewd', platform: 'dark', count: 6 })}`;
    return `下面是这张卡里对「${forum.name}」的写法，口气、由头、禁忌都照它来。里面讲"正文怎么写他看帖、他的反应""〈记要〉""变量更新"的部分这回用不上，不用管——这回只要帖子本身。{{user}} 就是 ${userName}。照片里挡脸的办法这里统一成：眼睛上打黑条，或者拿手、拿鸡巴挡着眼睛，或者脸没拍进画面。
${forum.rules.replace(/\{\{user\}\}/g, userName)}`;
}

const attr = (s) => String(s || '').replace(/["<>]/g, '').replace(/\s+/g, ' ').trim();

/**
 * 给这张照片写 pic 标签。
 * @param {string} womanName
 * @param {object} shot SHOTS 里的一种构图（或者 {tags, pose?, hide?, zh?, wear?}）
 * @param {string} picId 每张图一个，保证各画各的
 * @param {object} [opt]
 * @param {string} [opt.outfit] 她那天穿的哪一套（卡里衣着的栏名）
 * @param {boolean} [opt.showFace] 露脸的帖：不挡脸
 */
export function buildDarkPicTag(womanName, shot, picId, { outfit = '平时', showFace = false } = {}) {
    const wear = shot.wear || 'open';
    let tags = String(shot.tags || '');
    if (showFace) tags = tags.split(',').map(t => t.trim()).filter(t => t && !/^(facing away|face in pillow|head out of frame|arm over eyes|covering own eyes|covering another's eyes|hand over another's eyes|covering face|hands on own face|hand over face|penis over eyes)$/.test(t)).join(', ');
    // 这张图她的表情（pickShotSet 配的：一套图里从嫌弃走到翻白眼吐舌头）
    if (shot.expr) tags = `${tags}, ${shot.expr}`;
    if (wear === 'nude') tags = `${tags}, completely nude`;
    else if (wear === 'open') tags = `${tags}, ${CLOTHES_STATE}`;
    const useOutfit = wear === 'nude' || wear === 'own' ? '' : outfit;
    const parts = [`SUBJECT="${attr(womanName).slice(0, 30)}"`, `outfit="${attr(useOutfit)}"`];
    if (shot.pose) parts.push(`pose="${attr(shot.pose)}"`);
    if (showFace) parts.push('face="show"');
    else if (shot.hide === 'bar') parts.push('hide="bar"');
    if (shot.zh) parts.push(`zh="${attr(shot.zh).slice(0, 80)}"`);
    parts.push(`n="${attr(picId)}"`, `prompt="${attr(tags)}"`);
    return `<pic ${parts.join(' ')}/>`;
}

/**
 * 刷到一帖别人发的。
 * @param {object} p
 * @param {{name:string, profile:string}[]} p.women 用户的女人（联系人）
 * @param {string} p.userName
 * @param {{name:string, rules:string}} p.forum
 * @param {object[]} [p.recent] 前面几帖（避开同一个女人、同一种构图、同样的网名）
 * @param {string} [p.wantWoman] 用户点名要看谁
 * @param {object[]} [p.earlier] 同一个女人前面已经有的帖（从早到晚）：有的话这一帖是同一个楼主跟她的下一回
 * @returns {Promise<object|null>} 帖子；没生成出来返回 null
 */
export async function generateDarkPost({ women, userName, forum, recent = [], wantWoman = '', earlier = [] }) {
    if (!women?.length) return null;
    const lastWoman = recent[0]?.woman || '';
    const pool = women.filter(w => w.name !== lastWoman);
    const woman = women.find(w => w.name === wantWoman) || pick(pool.length ? pool : women);
    const series = wantWoman && earlier.length ? { poster: earlier[0].author, n: earlier.length + 1 } : null;
    // 套图：4 / 6 / 9 张；尽量避开前两帖（同一个系列的话是这个系列前面几帖）用过的构图
    const count = pickShotCount();
    const avoidFrom = series ? earlier.slice(-3) : recent.slice(0, 2);
    const shots = pickShotSet(count, avoidFrom.flatMap(p => p.shots || []).filter(Boolean));
    const outfit = pick(['平时', '场合', '平时']);
    const usedNames = recent.slice(0, 3).flatMap(p => [p.author, ...(p.replies || []).map(r => r.author)]).filter(Boolean).slice(0, 24);

    const seriesBlock = series ? `
这是同一个楼主「${series.poster}」发的第 ${series.n} 帖，照片里还是同一个女人：他又把她约出来干了一回。
前面几帖（从早到晚）：
${earlier.slice(-4).map((p, i) => `  第 ${earlier.length - Math.min(4, earlier.length) + i + 1} 帖《${clean(p.title, 40)}》：${clean(p.content, 160)}`).join('\n')}
这一帖要接着前面的写：poster 还是「${series.poster}」；标题和配文看得出是第 ${series.n} 回（真人发连载帖那样标一下，比如带"（${series.n}）""又""续"）；地方、由头、玩法跟前几回不一样，她比上回更放得开、他比上回更得寸进尺；可以提一句上一帖下面有人要的后续。回帖的人里有追着这个连载看的老面孔。
` : '';

    const sysMsg = `你在写匿名成人论坛「${forum.name}」上的一帖。只写帖子本身，照最后的格式返回 JSON，不写别的字。

${rulesBlock(forum, userName)}

这一帖：
- 发帖的是一个只露网名的男人：他玩了照片里的女人，拍了照发上来炫耀。${userName} 是她的男人，不知道这件事。
- 照片里的女人是 ${woman.name}。她的档案（只用来写对她的身子、行当和衣服，帖子里不出现她的名字和只有她有的头衔）：${clean(woman.profile, 700)}
- 这一帖一共 ${shots.length} 张照片，照顺序：
${shots.map((x, i) => `  第 ${i + 1} 张：${x.zhFull || x.zh}`).join('\n')}
- 头一张是之前趁她没发觉拍的，她穿得整整齐齐；后面几张是同一回拍的，她那一身衣服扯开、撩起或者脱光了。眼睛都打着黑条，或者被手、被鸡巴挡着，或者脸没拍进去。
- 她的脸色一张比一张垮：开头是一脸嫌弃、不情愿，中间咬着嘴唇忍，到后面被干得翻白眼吐舌头（每张是什么表情上面写了）。配文和回复里可以拿这个前后对比说事。
${seriesBlock}
要写的：
- poster：发帖人的网名${series ? `（就是「${series.poster}」）` : ''}
- title：标题一行，十来二十个字，照论坛上真人起标题的样子
- caption：配文两三句，炫耀：先拿头一张说她平时人前是什么样，再说后面几张里她是什么样；拿她那个绿帽男人开涮；只点她的行当
- photo：三四句，这几张照片里看得见什么（照上面的构图和她档案里的身子写）
- replies：6 条左右回复。一条两到四句，另外夹一两条只有几个字的；每条换一个人的口气，有人拿头一张跟后面的比，有人盯着其中某一张说（"第三张那个……"），网名不重样${usedNames.length ? `，这些网名前面几帖用过了不要再用：${usedNames.join('、')}` : ''}

人物都是成年人，照成年女人的身子写；不提小孩。
只返回 JSON：{"poster":"","title":"","caption":"","photo":"","replies":[{"author":"","content":""}]}`;

    const resp = await callPhoneApi(`写「${forum.name}」上的这一帖。`, sysMsg, { temperature: 0.95, maxTokens: 32000 });
    const j = parseJson(resp, 'object');
    if (!j || !(j.caption || j.title)) return null;
    const id = `dark_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date();
    return {
        id, kind: 'npc', from: 'stranger',
        author: series ? series.poster : (clean(j.poster, 30) || '匿名用户'),
        title: clean(j.title, 60) || clean(j.caption, 24),
        content: clean(j.caption, 500),
        photoNote: clean(j.photo, 400),
        woman: woman.name, outfit, shot: shots[1]?.id || shots[0].id, shots: shots.map(x => x.id),
        series: series ? { n: series.n } : { n: 1 },
        // 每张一个 pic 标签（n 不一样，各画各的；pose 定死了，重画也是这个姿势）；画好的地址按标签记着，回来再看不重画
        images: shots.map((x, i) => buildDarkPicTag(woman.name, x, `${id}_${i + 1}`, { outfit })),
        replies: cleanReplies(j.replies),
        updated: false,
        time: nowHHMM(), date: `${now.getMonth() + 1}-${now.getDate()}`,
        likes: Math.floor(Math.random() * 900) + 60,
    };
}

/**
 * 别人的帖：点"刷新回复"。
 * 头一回刷：楼主回来更新（一两句话 + 一两张事后的照片），下面跟几条回复；post.updated 之后再刷就只有别人的回复。
 * @returns {Promise<{update: object|null, replies: object[]}>}
 */
export async function generateDarkFollowup({ post, userName, forum, woman = null }) {
    const had = (post.replies || []);
    const first = !post.updated;
    const shots = first ? pickUpdateShots(post.shots || []) : [];
    const thread = had.slice(-8).map(r => `${r.author}${r.isOp ? '（楼主）' : ''}：${clean(r.content, 100)}`);
    const sysMsg = `你在写匿名成人论坛「${forum.name}」上一帖下面新冒出来的回复。只写回复，照最后的格式返回 JSON，不写别的字。

${rulesBlock(forum, userName)}

这一帖是「${post.author}」发的：他玩了照片里的女人，拍了照发上来。${woman ? `照片里的女人的档案（只用来写对她的身子和穿戴，不出现她的名字）：${clean(woman.profile, 500)}` : ''}
${first ? `这回楼主「${post.author}」自己回来更新了：
- update：他的跟帖，两三句，说完事以后又干了什么、她什么反应，接楼里有人要后续的话；带着下面这${shots.length > 1 ? '几' : '一'}张新照片：
${shots.map((x, i) => `    新照片 ${i + 1}：${x.zhFull || x.zh}`).join('\n')}
- replies：看到更新以后的 5 条左右回复：有人盯着新照片里的一处说，有人催他下回带上自己，有人笑她那个男人，有人只回几个字。` : `- replies：又冒出来的 5 条左右回复：有晚到的头一回看到这帖的，有翻回来再看一遍的，有接着楼上吵的；楼主「${post.author}」可以出来回一句（不带新照片）。已经有人说过的话不再说一遍。`}
- 网名不重样；这些网名已经回过了，除了楼主不要再用：${had.map(r => r.author).filter(a => a !== post.author).slice(-16).join('、') || '（还没有）'}

人物都是成年人；不提小孩。
只返回 JSON：{${first ? '"update":"楼主的跟帖",' : ''}"replies":[{"author":"网名","content":"回复"}]}`;
    const prompt = `标题：${clean(post.title, 80)}\n配文：${clean(post.content, 500)}\n照片：${clean(post.photoNote, 400)}${thread.length ? `\n\n已经有的回复：\n${thread.join('\n')}` : ''}`;
    const resp = await callPhoneApi(prompt, sysMsg, { temperature: 0.95, maxTokens: 32000 });
    const j = parseJson(resp, 'object');
    if (!j) return { update: null, replies: [] };
    const replies = cleanReplies(j.replies, 7).map(r => ({ ...r, isOp: r.author === post.author }));
    let update = null;
    if (first && j.update && woman) {
        const stamp = Date.now().toString(36);
        update = {
            from: 'op', author: post.author, isOp: true, isUpdate: true, content: clean(j.update, 400), time: nowHHMM(),
            shots: shots.map(x => x.id),
            images: shots.map((x, i) => buildDarkPicTag(woman.name, x, `${post.id}_up${stamp}_${i + 1}`, { outfit: post.outfit || '平时' })),
        };
    }
    return { update, replies };
}

/**
 * 用户自己发的帖下面的回复（头一回，或者"刷新回复"再来几条）。
 * @param {object} p
 * @param {object} p.post 用户的帖：{title, content, woman?, showFace?, photoNote?, replies, mode}
 *   mode：cuck 绿帽贴（晒自己的女人，回帖的人嘲讽他）/ brag 炫耀贴（晒刚认识就拿下的女人，回帖的人羡慕他）/ '' 只发字
 * @param {string} p.nick 用户在论坛上的网名
 * @param {{name:string, profile:string}|null} p.woman 照片里的女人（没发照片是 null）
 */
export async function generateDarkUserReplies({ post, nick, userName, forum, woman = null }) {
    const had = (post.replies || []).filter(r => r.from !== 'user');
    const photoLine = woman
        ? `- 帖子带着照片，照片里的女人是 ${woman.name}。她的档案（只用来写对她的身子和穿戴）：${clean(woman.profile, 600)}
- ${post.showFace
        ? `照片露着脸：回帖的人立刻认出她是谁，头一条回复就叫出她的名字和外人眼里那个名头，后面几条跟着认出来，拿她的身份对上照片里这副样子说。`
        : `照片里她的眼睛打着黑条或者脸没拍进去：回帖的人不知道她是谁，不猜她的名字，只说照片里这具身子和帖子里写着的。`}`
        : (post.photoNote ? '- 帖子带着照片（见下面"照片"）。' : '- 这一帖只有字，没有照片。');
    const modeLine = post.mode === 'brag'
        ? `这是一帖炫耀贴：楼主晒的是他在网上刚认识没多久就拿下的女人。回帖的人大半是羡慕、发酸、不信：求教程、问在哪儿认识的、怎么聊的、骂他狗运、说这种货色自己怎么碰不上、要后续、要联系方式、让他别独吞；也有人只盯着照片里的她说（盯她身上一处，说得具体）。羡慕和酸话是冲着楼主的，下流话是冲着她的。`
        : post.mode === 'cuck'
            ? `这是一帖绿帽贴：楼主发的是他自己的女人。回帖的人大半是嘲讽他：笑他戴绿帽还自己往外发、窝囊、自己的女人让别人随便玩、只配在旁边看着撸；有人说要把她借去好好用一用、问他什么时候把人送出来、让他拍下回被别人干的；也有人只盯着照片里的她说（盯她身上一处，说得具体）。嘲讽是冲着楼主的，下流话是冲着她的；没有人劝他、同情他。`
            : `一个男人发帖问大家话。`;
    const sysMsg = `你在写匿名成人论坛「${forum.name}」上一帖下面的回复。只写回复，照最后的格式返回 JSON 数组，不写别的字。

${rulesBlock(forum, userName)}

这一帖是楼主自己发的（他的网名是「${nick}」）。${modeLine}
${photoLine}

要写的：${had.length ? '新冒出来的' : ''} 6 条左右回复，照论坛上真人回帖的样子，长短不齐、各说各的：
- 有两三个字的，有一句话的，有两三句的；一条只说一件事。
- 有的冲楼主（叫他楼主、兄弟），有的只冲照片里的她，有的接楼上那一条，有的问（同城吗、有没有后续、原图）。他帖子里问了什么，有人认真答、有人起哄、有人歪楼。
- 说到照片，只说下面“照片”里写着的：衣服是什么颜色、露着哪儿照它说；没写露着的地方（奶头、下面）不说成露着，想看的就说想看、叫楼主发。
- 没有楼主自己回的那一条；网名不重样${had.length ? `，这些网名已经回过了不要再用：${had.map(r => r.author).slice(-16).join('、')}；已经有人说过的话不再说一遍` : ''}。

人物都是成年人；不提小孩。
只返回 JSON 数组：[{"author":"网名","content":"回复"}]`;
    const prompt = `标题：${clean(post.title, 80)}\n正文：${clean(post.content, 600)}${post.photoNote ? `\n照片：${clean(post.photoNote, 700)}` : ''}${had.length ? `\n\n已经有的回复：\n${had.slice(-8).map(r => `${r.author}：${clean(r.content, 100)}`).join('\n')}` : ''}`;
    const resp = await callPhoneApi(prompt, sysMsg, { temperature: 0.95, maxTokens: 32000 });
    return cleanReplies(parseJson(resp, 'array'));
}

/**
 * 用户在某一帖下面回了一句以后，接他这句话的几条回复。
 * 别人的帖：楼主和别的网友回他；他自己的帖：网友接着回他。
 * @param {string} [p.imageNote] 用户这一句带的图里是什么（没带图是 ''）
 */
export async function generateDarkCommentReplies({ post, userComment, nick, userName, forum, imageNote = '' }) {
    const mine = post.kind === 'user';
    const thread = (post.replies || []).slice(-8).map(r => `${r.from === 'user' ? nick : r.author}：${clean(r.content, 100)}`);
    const sysMsg = `你在写匿名成人论坛「${forum.name}」上一帖下面的回复。只写回复，照最后的格式返回 JSON 数组，不写别的字。

${rulesBlock(forum, userName)}

网名「${nick}」的人刚在这一帖下面回了一句${imageNote ? '，还贴了图' : ''}，接下来出现 3 条回复，都是看到他这句话${imageNote ? '和他贴的图' : ''}以后说的：
- ${mine ? `这一帖就是「${nick}」自己发的，回他的都是别的网友。` : `楼主「${post.author}」看到了，第一条由他来回；其余是别的网友。`}
- 每一条都接着他那句话说，看得出是在回他；口气各不一样，长短不齐。${imageNote ? `\n- 他贴的图大家都看得见：回的话要对着图里的东西说（图里是什么见下面"他贴的图"），至少两条提到图里具体的一处。` : ''}
- 回帖的人不知道「${nick}」是谁${mine ? '' : '，更不知道照片里的女人跟他有什么关系'}。
- 没有「${nick}」自己回的；网名不重样。

人物都是成年人；不提小孩。
只返回 JSON 数组：[{"author":"网名","content":"回复"}]`;
    const prompt = `标题：${clean(post.title, 80)}\n正文：${clean(post.content, 400)}${post.photoNote ? `\n照片：${clean(post.photoNote, 200)}` : ''}${thread.length ? `\n\n已经有的回复：\n${thread.join('\n')}` : ''}\n\n「${nick}」刚回：${clean(userComment, 200) || '（没写字，只贴了图）'}${imageNote ? `\n他贴的图：${clean(imageNote, 500)}` : ''}`;
    const resp = await callPhoneApi(prompt, sysMsg, { temperature: 0.9, maxTokens: 32000 });
    return cleanReplies(parseJson(resp, 'array'), 4).map(r => ({ ...r, replyTo: nick, isOp: !mine && r.author === post.author }));
}
