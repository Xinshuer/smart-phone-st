// 匿名论坛（卡里叫"后山论坛""暗格"的那个板块）的内容生成。
//
// 帖子有三种：
//   1. 刷到别人的帖：一个只露网名的男人发了用户的某个女人的照片（脸挡着），配文炫耀，下面一串回复。
//      同一个女人后面刷到的是同一个楼主跟她的第二回、第三回……（series，一回比一回淫荡大胆；谁接着出、回数记在哪见 lib/dark-series.js）。
//   2. 用户发的绿帽贴：晒自己的女人（卡里的固定角色），回帖的人嘲讽他。
//   3. 用户发的炫耀贴：晒网上刚认识就拿下的女人（lib/net-friends.js 里的网友），回帖的人羡慕他。
// 卡的世界书里有这个论坛的条目时，口气、由头、禁忌都照卡里那一条来（整条给模型看）；没有就用下面内置的简版。
// 所有内容都只进插件界面，不进聊天页面。
import { callPhoneApi } from './phone-api.js';
import { cut } from './text-safe.js';
import { oilyReplyRules } from './oily-netizen.js';
import { getActiveWorldbookEntries } from './worldbook.js';
import { withExpr, exprKeyAt, exprLine, updateExprKey, meetExprKey } from './darkforum-expr.js';
import { scrub, scrubName } from './robot-scrub.js';
import { seriesBriefText, seriesCaptionText, followupRoundLine, oldFaces } from './dark-series.js';
import { storyCaptionBrief, storyText, herSides, storyHooks, hookOf } from './dark-story.js';
import { parseLooseObject } from './loose-json.js';
import { castLine } from './regulars.js';   // 网友常客（代号 F）
import * as NetRace from './net-race.js';     // 楼主是哪里人（v27-R）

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
// 连载第 2 回起的头一张：赴约时拍的（12-19 用户定）。她是被他叫出来的、后来是自己找上门的，照约好的来了，知道他在拍，
// 看着镜头，衣服穿得整整齐齐（第 3、4 回是照他说的穿来的）。表情按回数配（darkforum-expr.js 的 meetExprKey）。
// 姿势在姿势库里是 meet_*（只给匿名论坛按编号取）。
export const MEET_SHOTS = [
    S('meet_hotel', 'meet_hotel_entrance', 'bar', '她到了以后拍的：她照约好的站在酒店门口等他，看着镜头，手里拎着包。', 'standing, full body, facing viewer, looking at viewer, hotel, building entrance, outdoors, holding bag, handbag', 'intact'),
    S('meet_downstairs', 'meet_downstairs', 'bar', '她到了以后拍的：她照约好的在他楼下等着，站在路灯底下看着镜头，两只手拿着手机垂在身前。', 'standing, full body, facing viewer, looking at viewer, outdoors, night, street lamp, holding phone', 'intact'),
    S('meet_car', 'meet_car_passenger', 'bar', '她到了以后拍的：她坐进他车的副驾，系着安全带，侧过身看着镜头，包搁在腿上。', 'sitting, car interior, passenger seat, seatbelt, looking at viewer, from side, upper body', 'intact'),
    S('meet_door', 'meet_room_door', 'bar', '她到了以后拍的：她刚进他的房门，站在门口，一只手还搭在门把手上，看着镜头。', 'standing, doorway, hand on doorknob, facing viewer, looking at viewer, full body, indoors, holding bag', 'intact'),
    S('meet_elevator', 'meet_elevator', 'bar', '她到了以后拍的：电梯里她背靠着电梯壁，对着他的镜头，两只手拎着包挡在腿前。', 'standing, elevator, against wall, facing viewer, looking at viewer, holding bag, cowboy shot, indoors', 'intact'),
    S('meet_cafe', 'meet_cafe_across', 'bar', '她到了以后拍的：咖啡店里她坐在他对面，两只手捧着咖啡杯，看着镜头。', 'sitting, cafe, table, across table, holding cup, looking at viewer, upper body, indoors', 'intact'),
];
// 前戏：抠、捏、揉（排在头一张后面）
export const FORE_SHOTS = [
    S('fore_finger', 'finger_pov', 'bar', '前戏，他第一人称往下拍。她仰躺着腿被掰开，他两根手指插在她小穴里抠。', '1boy, pov, pov hands, fingering, lying, on back, spread legs, pussy, pussy juice, from above, hetero'),
    S('fore_finger_pinch', 'finger_pinch_pov', 'bar', '前戏，他第一人称往下拍。他一只手抠着她的小穴，一只手捏着她的奶头往上提。', '1boy, pov, pov hands, fingering, nipple tweak, breast grab, lying, on back, spread legs, pussy, from above, hetero'),
    S('fore_behind', 'finger_behind_stand', 'bar', '前戏，手机架在对面拍的。他从背后搂着她，一只手伸进她腿间抠，一只手捏着奶头；她正对着镜头。', '1boy, fingering, fingering from behind, nipple tweak, breast grab, hug from behind, groping, standing, hetero, facing viewer, cowboy shot'),
    S('fore_lap', 'finger_lap', 'bar', '前戏，手机架在对面拍的。她背靠着坐在他腿上，腿被掰开对着镜头，他的手指插在里面。', '1boy, fingering, reach-around, sitting on lap, sitting, spread legs, pussy, breast grab, hetero, facing viewer'),
    S('fore_nipple', 'nipple_pinch_pov', 'bar', '前戏，他第一人称拍。他两只手各捏着她一个奶头往外拉。', '1boy, pov, pov hands, nipple tweak, nipple pull, breasts, nipples, upper body, hetero, facing viewer'),
    S('fore_squeeze', 'breast_squeeze_pov', 'bar', '前戏，他第一人称拍。他两只手抓着她两只奶子揉，肉从指缝里挤出来。', "1boy, pov, pov hands, breast grab, grabbing another's breast, breasts squeezed, breasts, nipples, upper body, hetero, facing viewer"),
    S('fore_doggy', 'finger_doggy_pov', 'away', '前戏，他第一人称往下拍。她趴着撅高屁股，他的手指从后面插进去；只拍到她的背和屁股。', '1boy, pov, pov hands, fingering, fingering from behind, top-down bottom-up, all fours, from behind, ass, pussy, anus, hetero, facing away'),
    S('fore_panties', 'hand_in_panties', 'bar', '前戏，他第一人称拍。她靠墙站着，衣服还穿着，他一只手已经伸进了她的内裤里。', '1boy, pov, pov hands, hand in panties, fingering, standing, against wall, panties, hetero, cowboy shot', 'intact'),
    // 12-19 晚加：掐着奶头扯奶子、大力捏奶（第三人称、站着、从背后），全裸土下座
    S('fore_pull_stand', 'nipple_pull_stand', 'bar', '前戏，手机架在旁边拍的。她光着上身站着，他站在她面前掐住她两个奶头往外拽，两只奶子被扯成了尖的。', '1boy, nipple pull, nipple tweak, breast stretch, breasts, nipples, topless, standing, from side, cowboy shot, faceless male, hetero'),
    S('fore_pull_behind', 'nipple_pull_behind', 'bar', '前戏，手机架在对面拍的。他从背后搂着她，两只手掐住她两个奶头往前拽，奶子被扯得变了形；她正对着镜头。', '1boy, nipple pull, nipple tweak, breast stretch, grabbing from behind, breasts, nipples, topless, standing, cowboy shot, facing viewer, faceless male, hetero'),
    S('fore_pull_lying', 'nipple_pull_lying', 'bar', '前戏，手机架在床边拍的。她仰躺在床上，他跪在旁边掐住两个奶头往上提，奶子被提得离开了胸口。', '1boy, nipple pull, nipple tweak, breast stretch, breasts, nipples, lying, on back, on bed, from side, upper body, faceless male, hetero'),
    S('fore_maul_stand', 'breast_maul_stand', 'bar', '前戏，手机架在旁边拍的。她背靠着墙站着，他两只手死死攥着她两只奶子，肉从指缝里挤出来，皮上一道道红指印。', "1boy, breast grab, grabbing another's breast, breast squeeze, hand mark, breasts, nipples, topless, against wall, standing, from side, cowboy shot, faceless male, hetero"),
    S('fore_maul_behind', 'breast_maul_behind', 'bar', '前戏，手机架在对面拍的。他从背后两只手狠狠攥着她两只奶子，肉从指缝里挤出来，奶头从指缝里冒出来，留着红指印。', "1boy, grabbing from behind, breast grab, grabbing another's breast, breast squeeze, hand mark, breasts, nipples, topless, standing, cowboy shot, facing viewer, faceless male, hetero"),
    S('fore_maul_lying', 'breast_maul_lying', 'bar', '前戏，手机架在床边拍的。她仰躺着，他跨跪在她腰上，整个人压在两只手上攥着她的奶子，肉从指缝里鼓出来。', "1boy, breast grab, grabbing another's breast, breast squeeze, hand mark, straddling, lying, on back, on bed, breasts, nipples, from side, upper body, faceless male, hetero"),
    S('fore_dogeza', 'dogeza_nude', 'away', '进屋先叫她脱光了跪下土下座：额头贴着地板，两只手平放在头前面，光着的背和屁股对着镜头。', 'dogeza, completely nude, kneeling, bowing, head down, hands on floor, on floor, from above, full body', 'nude'),
    S('fore_dogeza_foot', 'dogeza_foot_head', 'away', '她光着身子跪着土下座，他站在旁边一只脚踩在她后脑上往下压。', '1boy, dogeza, foot on head, stepped on, humiliation, completely nude, kneeling, bowing, head down, on floor, from side, full body, faceless male, hetero', 'nude'),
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
    // 12-19 晚加：肛交几种体位（姿势库的句子里写明鸡巴插在屁眼里、小穴空着）、插着的时候扯奶头捏奶子、电击
    S('anal_front', 'anal_missionary_pov', 'bar', '他第一人称往下拍。正面肛交：她仰躺着自己抱着两条腿压到胸口，鸡巴插在她屁眼里，上面的小穴空着。', '1boy, pov, anal, missionary, legs up, knees to chest, holding own legs, lying, on back, from above, penis, anus, pussy, hetero', 'open', { late: true }),
    S('anal_squat', 'anal_squat_cowgirl_pov', 'bar', '他第一人称从下往上拍。蹲骑肛交：她面对他蹲着往下坐，鸡巴插在屁眼里，张开的小穴空着露在上面。', '1boy, pov, anal, cowgirl position, girl on top, squatting, spread legs, hands on own knees, from below, penis, anus, pussy, hetero', 'open', { late: true }),
    S('anal_reverse', 'anal_reverse_cowgirl_pov', 'away', '他第一人称往下拍。背对骑乘肛交：她背对他坐下来，两只手掰开屁股，鸡巴插在屁眼里；拍的是她的背和屁股。', '1boy, pov, anal, reverse cowgirl position, girl on top, straddling, from behind, ass, spread ass, anus, penis, back, hetero, facing away', 'open', { late: true }),
    S('anal_stand', 'anal_standing_pov', 'away', '他第一人称往下拍。站着肛交：她两手撑着墙弯腰，他掰开她屁股从后面插进屁眼；只拍到她的背和屁股。', '1boy, pov, anal, standing sex, sex from behind, bent over, hands on wall, standing, from behind, ass, anus, penis, pussy, hetero, facing away', 'open', { late: true }),
    S('anal_table', 'anal_table_pov', 'away', '他第一人称往下拍。趴桌肛交：她上身趴在桌面上，他站在后面插进屁眼，小穴在下面空着；看不到脸。', '1boy, pov, anal, sex from behind, bent over table, table, standing, from behind, ass, anus, penis, pussy, back, hetero, facing away', 'open', { late: true }),
    S('anal_spoon', 'anal_spooning', 'bar', '手机架在床对面拍的。两人侧躺，他从背后抬起她一条腿，鸡巴插在她屁眼里，上面的小穴空着对着镜头。', '1boy, anal, spooning, sex from behind, lying, on side, leg lift, from front, anus, pussy, penis, hetero, faceless male', 'open', { late: true }),
    S('pull_cowgirl', 'nipple_pull_cowgirl_pov', 'bar', '他第一人称从下往上拍。她骑在他身上插着，他从下面掐住她两个奶头往下拽，奶子被扯长了。', '1boy, pov, pov hands, cowgirl position, girl on top, straddling, sex, vaginal, nipple pull, nipple tweak, breast stretch, from below, penis, hetero'),
    S('maul_missionary', 'breast_maul_missionary_pov', 'bar', '他第一人称往下拍。正常位插着，他两只手死死攥着她两只奶子，肉从指缝里挤出来，留着红指印。', "1boy, pov, pov hands, missionary, sex, vaginal, breast grab, grabbing another's breast, breast squeeze, hand mark, lying, on back, spread legs, from above, penis, hetero"),
    S('shock_baton', 'shock_baton_kneel', 'bar', '他拿出了电击棒：她光着身子、两手反绑在背后跪在地上，他把电击棒抵在她奶子上，冒着蓝色的电火花，她整个人一缩。', '1boy, bdsm, electric shock, stun gun, electricity, sparks, bondage, rope, bound wrists, arms behind back, kneeling, completely nude, breasts, nipples, from side, faceless male', 'nude', { late: true }),
    S('shock_clamps', 'shock_clamps_kneel', 'bar', '电击：她光着身子反绑着跪着，两个奶头上夹着通电的乳夹，电线连到她膝盖前面地上的控制盒，照片里只有她一个人。', 'bdsm, nipple clamps, electrodes, wires, electric shock, electricity, bondage, rope, bound wrists, arms behind back, kneeling, completely nude, breasts, nipples, facing viewer, cowboy shot', 'nude', { late: true }),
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
    // 12-19 晚加：肛交事后、事后全裸土下座
    S('after_anal', 'after_anal_drip', 'away', '肛交事后。她趴着撅着屁股，屁眼还合不拢，精液从屁眼里往外流，小穴是干的；脸埋在床单里。', 'after anal, after sex, cum in ass, cumdrip, gaping, anus, top-down bottom-up, from behind, ass, pussy, face in pillow', 'nude'),
    S('after_dogeza', 'dogeza_nude_behind', 'away', '事后叫她光着身子跪着土下座谢他：额头贴着地，屁股对着镜头，精液从小穴里往外流。', 'dogeza, completely nude, kneeling, bowing, head down, from behind, ass, soles, pussy, cumdrip, cum in pussy, after sex', 'nude'),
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
    // 12-19 晚加
    S('up_anal_spread', 'spread_ass_prone', 'bar', '后面也给她开了：她趴着撅高屁股，两只手掰开屁股给大家看，屁眼合不拢，精液从里面往外淌。', 'top-down bottom-up, from behind, spread ass, spread anus, ass grab, ass, anus, cum in ass, cumdrip, gaping, looking back', 'nude', { fix: 'shy' }),
    S('up_dogeza', 'dogeza_nude', 'away', '完事叫她光着身子在门口跪着土下座送他走：额头贴着地板，两只手平放在头前面。', 'dogeza, completely nude, kneeling, bowing, head down, hands on floor, on floor, from above, full body, after sex', 'nude'),
];
// 露出：开干之前带她在外面露的（when: 'before'）、完事以后带出去露的（when: 'after'）。
// minRound：同一个楼主跟她的第几回起才出现（头一回就敢的写 1，约出来几次以后才有的写 2、3、4）。
// 例：S('exp_xxx', '姿势库编号', 'bar', '中文', 'tags', 'intact', { when: 'before', minRound: 2 })
export const EXPOSE_SHOTS = [
    // ── 事前，头一回：路上人少的地方，他在旁边动手（掀裙子、掏奶子、拨内裤）──
    S('exp_skirt_street', 'expose_skirt_street', 'bar', '开干之前带她在外面露：夜里街边，手机架在路边拍的，他站在她身旁一只手把她裙子前面掀到腰上，内裤和大腿都露着。', '1boy, exhibitionism, public indecency, skirt lift, lifted by another, panties, thighs, standing, street, outdoors, night, facing viewer, cowboy shot, faceless male, hetero', 'intact', { when: 'before', minRound: 1 }),
    S('exp_breasts_elevator', 'expose_breasts_elevator', 'bar', '开干之前带她在外面露：电梯里，他站在她身旁把她领口扒下来，两只奶子掏出来托在衣服外面。', '1boy, exhibitionism, public indecency, breasts out, clothes pull, undressing another, nipples, breasts, standing, elevator, facing viewer, cowboy shot, faceless male, hetero', 'intact', { when: 'before', minRound: 1 }),
    S('exp_panties_stairs', 'expose_panties_stairs', 'bar', '开干之前带她在外面露：楼梯间里她靠着扶手，他站在身旁撩起她的裙子，手指把内裤裆拨到一边，小穴露着。', '1boy, exhibitionism, public indecency, panties aside, undressing another, skirt lift, pussy, standing, stairwell, stairs, against railing, from below, faceless male, hetero', 'intact', { when: 'before', minRound: 1 }),
    // ── 事前，第二回起：人多的地方，他照样在旁边动手 ──
    S('exp_skirt_subway', 'expose_skirt_subway', 'bar', '开干之前带她在外面露：地铁车厢里她拉着吊环，他站在身旁把她裙子后面掀到腰上，屁股露着，她回头看镜头。', '1boy, exhibitionism, public indecency, skirt lift, lifted by another, ass, panties, from behind, looking back, standing, train interior, subway, holding strap, faceless male, hetero', 'intact', { when: 'before', minRound: 2 }),
    S('exp_breasts_mall', 'expose_breasts_mall', 'bar', '开干之前带她在外面露：商场楼上的栏杆边，他站在她身旁把她上衣撩到奶子上面，两只奶子露着，底下就是逛街的人。', '1boy, exhibitionism, public indecency, shirt lift, lifted by another, breasts out, nipples, breasts, standing, shopping mall, indoors, against railing, facing viewer, cowboy shot, faceless male, hetero', 'intact', { when: 'before', minRound: 2 }),
    S('exp_panties_park', 'expose_panties_park', 'bar', '开干之前带她在外面露：白天的公园里，她一只脚踩在长椅上，他站在身旁撩起她裙子、把内裤拨到一边，小穴露着。', '1boy, exhibitionism, public indecency, panties aside, undressing another, skirt lift, pussy, standing, leg up, foot on bench, park, outdoors, facing viewer, faceless male, hetero', 'intact', { when: 'before', minRound: 2 }),
    S('exp_breasts_bench', 'expose_breasts_bench', 'bar', '开干之前带她在外面露：公园长椅上并排坐着，他伸手扒下她的领口，掏出一只奶子捏在手里。', '1boy, exhibitionism, public indecency, breasts out, clothes pull, undressing another, breast grab, nipples, sitting, bench, park, outdoors, facing viewer, faceless male, hetero', 'intact', { when: 'before', minRound: 2 }),
    // ── 事前，第三回起：她自己当着一堆人露 ──
    S('exp_crowd_street', 'crowd_flash_street', 'bar', '开干之前叫她当街露：大街上她自己把大衣拉开，里面什么都没穿，四周一圈路人盯着看、举着手机拍；他在人群里拍的。', 'crowd, onlookers, people watching, exhibitionism, public nudity, flashing, open coat, naked coat, breasts, nipples, pussy, standing, street, outdoors, facing viewer, full body', 'own', { when: 'before', minRound: 3 }),
    S('exp_crowd_subway', 'crowd_subway', 'bar', '开干之前叫她当众露：地铁车厢过道上她自己把上衣撩到奶子上面、裙子撩到腰上，里面没穿，两边坐着站着的乘客都盯着她。', 'crowd, onlookers, people watching, exhibitionism, public nudity, shirt lift, skirt lift, lifted by self, breasts out, no panties, pussy, standing, train interior, subway, facing viewer, full body', 'intact', { when: 'before', minRound: 3 }),
    S('exp_crowd_plaza', 'crowd_plaza_squat', 'bar', '开干之前叫她当众露：大白天的广场上她撩起上衣蹲下张开腿，裙子底下没穿，小穴露着，一圈路人围着看、拿手机拍。', 'crowd, onlookers, people watching, exhibitionism, public nudity, squatting, spread legs, shirt lift, lifted by self, breasts out, no panties, pussy, plaza, outdoors, facing viewer, full body', 'intact', { when: 'before', minRound: 3 }),
    // ── 事前，第四回起：光着身子、站到台上、掰开给一堆人看 ──
    S('exp_crowd_mall', 'crowd_mall_nude', 'bar', '开干之前叫她当众露：商场中庭里她脱得一丝不挂站着，两只手背在身后什么都不挡，四周一圈逛街的人举着手机拍她。', 'crowd, onlookers, people watching, exhibitionism, public nudity, completely nude, arms behind back, standing, shopping mall, indoors, facing viewer, full body, breasts, nipples, pussy', 'nude', { when: 'before', minRound: 4 }),
    S('exp_crowd_bar', 'crowd_bar_counter', 'bar', '开干之前叫她当众露：酒吧里她站到吧台上把裙子撩到腰上，下面没穿，底下一圈男人端着酒仰着头看、起哄、拿手机拍。', 'crowd, onlookers, people watching, exhibitionism, standing on table, skirt lift, lifted by self, no panties, pussy, thighs, standing, bar, indoors, night, from below, full body', 'intact', { when: 'before', minRound: 4 }),
    S('exp_crowd_bar_spread', 'crowd_bar_spread', 'bar', '开干之前叫她当众露：酒吧里她坐在桌沿上张开腿，自己用两根手指掰开小穴，一圈男人围着桌子看。', 'crowd, onlookers, people watching, exhibitionism, sitting, on table, spread legs, spread pussy, pussy, leaning back, bar, indoors, night, facing viewer', 'intact', { when: 'before', minRound: 4 }),

    // ── 事后，头一回：完事带她出去，他在旁边动手，里面还流着他的精液 ──
    S('exp_after_panties_park', 'expose_panties_park', 'bar', '完事带她出去露：公园里她一只脚踩在长椅上，他把她内裤拨到一边，小穴里他射进去的精液顺着大腿往下流。', '1boy, exhibitionism, public indecency, panties aside, undressing another, skirt lift, pussy, cum in pussy, cumdrip, standing, leg up, foot on bench, park, outdoors, night, faceless male, hetero', 'intact', { when: 'after', minRound: 1 }),
    S('exp_after_skirt_subway', 'expose_skirt_subway', 'bar', '完事带她出去露：末班地铁上她拉着吊环，他把她裙子后面掀到腰上，没穿内裤，精液顺着大腿内侧往下流，她回头看镜头。', '1boy, exhibitionism, public indecency, skirt lift, lifted by another, ass, no panties, cum on thighs, cumdrip, from behind, looking back, standing, train interior, subway, holding strap, faceless male, hetero', 'intact', { when: 'after', minRound: 1 }),
    S('exp_after_breasts_bench', 'expose_breasts_bench', 'bar', '完事带她出去露：夜里公园长椅上，他扒下她的领口掏出一只奶子捏着，奶子上还挂着他射的精液。', '1boy, exhibitionism, public indecency, breasts out, clothes pull, undressing another, breast grab, nipples, cum on breasts, sitting, bench, park, outdoors, night, faceless male, hetero', 'intact', { when: 'after', minRound: 1 }),
    // ── 事后，第二回起：在外面接着干 ──
    S('exp_sex_elevator', 'pubsex_elevator_behind_pov', 'bar', '完事出门在电梯里又干了一回：他第一人称往下拍，她两手撑着电梯壁撅着屁股，他从后面插着，她回头看镜头。', '1boy, pov, public sex, exhibitionism, standing sex, sex from behind, vaginal, elevator, hands on wall, ass, back, from behind, looking back, penis, hetero', 'open', { when: 'after', minRound: 2 }),
    S('exp_sex_alley', 'pubsex_alley_behind', 'bar', '完事出门在小巷里又干了一回：手机架在垃圾桶上拍的，她两手撑着墙弯腰，他站在后面插着。', '1boy, public sex, exhibitionism, standing sex, sex from behind, vaginal, bent over, hands on wall, against wall, alley, outdoors, night, from side, standing, faceless male, hetero', 'open', { when: 'after', minRound: 2 }),
    S('exp_sex_bench', 'pubsex_park_bench', 'bar', '完事出门在公园长椅上又干了一回：他坐着，她背对他坐在他腿上张着腿，插着的地方正对镜头。', '1boy, public sex, exhibitionism, reverse cowgirl position, sitting on lap, sitting, spread legs, vaginal, penis, pussy, bench, park, outdoors, night, facing viewer, faceless male, hetero', 'open', { when: 'after', minRound: 2 }),
    // ── 事后，第三回起：在外面换着体位干 ──
    S('exp_sex_alley_carry', 'pubsex_alley_carry', 'bar', '完事出门在小巷里又干了一回：他把她抱起来抵在墙上操，她两条腿夹着他的腰，脸从他肩膀上看着镜头。', '1boy, public sex, exhibitionism, suspended congress, carrying, standing sex, against wall, leg lock, arms around neck, vaginal, alley, outdoors, night, from side, faceless male, hetero', 'open', { when: 'after', minRound: 3 }),
    S('exp_sex_elevator_leg', 'pubsex_elevator_leg', 'bar', '完事出门在电梯里又干了一回：面对面站着，他抬起她一条腿插进去，她背靠着电梯壁搂着他脖子。', '1boy, public sex, exhibitionism, standing sex, leg lift, leg up, face-to-face, vaginal, elevator, against wall, standing, from side, faceless male, hetero', 'open', { when: 'after', minRound: 3 }),
    S('exp_sex_tree', 'pubsex_park_tree', 'bar', '完事出门在公园里又干了一回：她扶着树弯腰撅着屁股，他站在后面插着。', '1boy, public sex, exhibitionism, standing sex, sex from behind, vaginal, bent over, against tree, tree, park, outdoors, from side, standing, faceless male, hetero', 'open', { when: 'after', minRound: 3 }),
    S('exp_sex_grass', 'pubsex_park_grass_pov', 'bar', '完事出门在公园草地上又干了一回：他第一人称往下拍，她仰躺在草地上张着腿，鸡巴插在里面。', '1boy, pov, public sex, exhibitionism, missionary, vaginal, lying, on back, on grass, grass, park, outdoors, night, spread legs, from above, penis, hetero', 'open', { when: 'after', minRound: 3 }),
    // ── 事后，第四回起：腿上流着精液当着一堆人露 ──
    S('exp_after_crowd_street', 'crowd_flash_street', 'bar', '完事叫她当街露：大街上她自己拉开大衣，里面什么都没穿，精液顺着大腿往下流，四周一圈路人盯着看、举着手机拍。', 'crowd, onlookers, people watching, exhibitionism, public nudity, flashing, open coat, naked coat, breasts, nipples, pussy, cumdrip, cum on thighs, standing, street, outdoors, night, facing viewer, full body', 'own', { when: 'after', minRound: 4 }),
    S('exp_after_crowd_subway', 'crowd_subway', 'bar', '完事叫她当众露：地铁车厢过道上她把上衣、裙子都撩起来，里面没穿，精液顺着大腿往下流，满车的人都盯着她。', 'crowd, onlookers, people watching, exhibitionism, public nudity, shirt lift, skirt lift, lifted by self, breasts out, no panties, pussy, cumdrip, cum on thighs, standing, train interior, subway, facing viewer, full body', 'intact', { when: 'after', minRound: 4 }),
    S('exp_after_crowd_bar', 'crowd_bar_spread', 'bar', '完事叫她当众露：酒吧桌上她张开腿掰开小穴，里面他的精液往外流，一圈男人围着看、拿手机拍。', 'crowd, onlookers, people watching, exhibitionism, sitting, on table, spread legs, spread pussy, pussy, cum in pussy, cumdrip, leaning back, bar, indoors, night, facing viewer', 'intact', { when: 'after', minRound: 4 }),
];
export const ALL_SHOTS = [...SNEAK_SHOTS, ...MEET_SHOTS, ...FORE_SHOTS, ...DURING_SHOTS, ...AFTER_SHOTS, ...UPDATE_SHOTS, ...EXPOSE_SHOTS];
export const shotById = (id) => ALL_SHOTS.find(s => s.id === id) || null;

// 一套图里她的表情（EXPR、withExpr、exprKeyAt、exprLine）在 lib/darkforum-expr.js：
// 每一回一种底色——第 1 回嫌弃、第 2 回顺从、第 3 回讨好、第 4 回以后谄媚，一套图里都从头几张走到最后翻白眼吐舌头。
export { EXPR, withExpr, exprKeyAt, exprLine, roundFace } from './darkforum-expr.js';

const shuffle = (arr) => arr.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
const freshFirst = (pool, used) => { const f = shuffle(pool.filter(s => !used.has(s.id))); return f.concat(shuffle(pool.filter(s => used.has(s.id)))); };
// 同一种体位的几种拍法（正常位、正常位小臂挡眼、正常位他的手挡眼）一套里只出一种
// 后庭的几种体位、电击的两种、扯奶 / 捏奶 / 土下座的几种拍法，也各算一种：一套里后庭只出一张
const family = (id) => String(id).replace(/_(arm|hand|hands|eyes|face)$/, '').replace(/^peace_/, '').replace(/^(anal|shock|fore_pull|fore_maul|fore_dogeza)_.*$/, '$1');
// 一套里已经排进去的：i: 构图编号、f: 同一种体位、p: 姿势库编号（同一个姿势在事前、事后各有一条构图的，一套里也只出一次）
const takeKeys = (s) => [`i:${s.id}`, `f:${family(s.id)}`, `p:${s.pose || s.id}`];
const markTaken = (taken, s) => { for (const k of takeKeys(s)) taken.add(k); return s; };
/** 从 list 里按先后挑 n 张：同一张、同一种体位、同一个姿势都不重（跟 taken 里已经排进去的也不重），挑中的记进 taken。 */
function pickDistinct(list, n, taken = new Set()) {
    const out = [];
    for (const s of list) {
        if (out.length >= n) break;
        if (takeKeys(s).some(k => taken.has(k))) continue;
        out.push(markTaken(taken, s));
    }
    return out;
}
/** 池子不够时再挑 k 张：loose = 同一种体位换个拍法也行（同一张、同一个姿势还是不重）。 */
function pickMore(pool, k, taken, loose = false) {
    const out = [];
    if (k <= 0) return out;
    for (const s of pool) {
        if (out.length >= k) break;
        if (taken.has(`i:${s.id}`) || taken.has(`p:${s.pose || s.id}`) || (!loose && taken.has(`f:${family(s.id)}`))) continue;
        out.push(markTaken(taken, s));
    }
    return out;
}
/** 一帖几张：一律 12 张（3 列 4 行）。12-19 用户："暗格的帖子每贴一律起始12张图"；楼主回来更新带的另算。 */
export const DARK_SET_SIZE = 12;
export function pickShotCount() { return DARK_SET_SIZE; }
/** 同一个楼主跟她的第 round 回，一套里想排几张露出：头一回事前事后各一张，之后每回多一张，最多 4 张。 */
export function exposeCountFor(round = 1) { return Math.min(4, Math.max(1, Number(round) || 1) + 1); }
/**
 * 露出的候选（EXPOSE_SHOTS 里 when 对得上、minRound 到了的）：top 是这一回到得了的最高那一档（最大胆的），
 * low 是比它低的几档（前几回就有的）。各自先排前几帖没用过的。
 */
function exposeCandidates(when, round, ok, used) {
    const pool = EXPOSE_SHOTS.filter(s => s.when === when && (s.minRound || 1) <= round && ok(s));
    const top = pool.reduce((m, s) => Math.max(m, s.minRound || 1), 0);
    return { top: freshFirst(pool.filter(s => (s.minRound || 1) === top), used), low: freshFirst(pool.filter(s => (s.minRound || 1) < top), used) };
}
/**
 * 一帖的套图，一律 12 张，照先后排：
 *   1. 头一张：第 1 回是没发觉时被拍的（SNEAK_SHOTS，不配表情）；第 2 回起是赴约时拍的（MEET_SHOTS，看着镜头，表情按回数配）。都穿戴整齐
 *   2. 事前的露出：开干之前带她在外面露的（EXPOSE_SHOTS 里 when='before' 的）
 *   3. 前戏（抠、捏）
 *   4. 过程中的（体位各不一样；定死吐舌头、翻白眼的和后庭排在这一段后半）
 *   5. 事后的（收尾那张看得到脸）
 *   6. 事后的露出：完事以后带她出去露的（when='after' 的；收尾那张尽量看得到脸）
 * 露出的张数看 round：头一回 2 张（事前事后各一），第二回 3 张，第三回起 4 张；以这一回到得了的最高那一档（最大胆的）为主，
 * 3 张以上时至少混一张低档的。同一个姿势（pose）一套里只出一次（事前、事后各有一条同姿势构图的也算）。
 * EXPOSE_SHOTS 还是空的、或者这一回能用的不够时，空出来的给过程中、前戏、事后，照样排满 12 张。
 * 同一种体位一套里只出一种；只有前戏、过程中、事后的池子全用完了还差，过程中才会出同一种体位的另一种拍法。
 * 她的表情照顺序从嫌弃走到翻白眼吐舌头（exprKeyAt：事前露出算在前面那段，事后露出算在事后那段）。
 * @param {number} n 张数（算头一张）；匿名论坛一律传 12，4 到 12 之间别的数也排得出来
 * @param {string[]} avoid 前面几帖用过的构图，尽量不重
 * @param {object} [opt]
 * @param {boolean} [opt.showFace] 露脸的帖：不用手挡脸、鸡巴挡脸的那几种
 * @param {number} [opt.round] 同一个楼主跟她的第几回（1 起）
 */
export function pickShotSet(n = DARK_SET_SIZE, avoid = [], { showFace = false, round = 1 } = {}) {
    const used = new Set(avoid);
    const total = Math.max(4, Math.min(DARK_SET_SIZE, Math.round(Number(n)) || DARK_SET_SIZE));
    const body = total - 1;
    const ok = (s) => !showFace || (s.hide !== 'hand' && s.hide !== 'penis');

    // 露出：事前、事后各一半（单数时随机多给一边）；哪一边这一回能用的不够，让给另一边
    const eWant = Math.min(exposeCountFor(round), Math.floor(body * 0.4));
    const taken = new Set();
    const C = { before: exposeCandidates('before', round, ok, used), after: exposeCandidates('after', round, ok, used) };
    const avail = (w) => C[w].top.length + C[w].low.length;
    let bN = Math.min(Math.random() < 0.5 ? Math.ceil(eWant / 2) : Math.floor(eWant / 2), avail('before'));
    const aN = Math.min(eWant - bN, avail('after'));
    bN = Math.min(eWant - aN, avail('before'));
    const want = { before: bN, after: aN };
    // 以最高那一档为主，混一点低档的（"在外面干""他在旁边动手"这些以后也排得到）：
    // 露出 3 张以上时至少一张不是最高档，4 张时有三成多给一张；低档的落在事前还是事后随机
    const lowFor = { before: 0, after: 0 };
    let lowN = bN + aN >= 3 ? 1 + (bN + aN >= 4 && Math.random() < 0.35 ? 1 : 0) : 0;
    while (lowN-- > 0) {
        const sides = ['before', 'after'].filter(w => lowFor[w] < want[w] && C[w].low.length > lowFor[w]);
        if (!sides.length) break;
        lowFor[sides[Math.floor(Math.random() * sides.length)]]++;
    }
    const byRound = (a, b) => (a.minRound || 1) - (b.minRound || 1);
    const takeExpose = (w) => {
        const got = [...pickDistinct(C[w].top, want[w] - lowFor[w], taken), ...pickDistinct(C[w].low, lowFor[w], taken)];
        // 哪一档被同一个姿势占掉了不够：从这一边别的里补
        if (got.length < want[w]) got.push(...pickDistinct([...C[w].top, ...C[w].low], want[w] - got.length, taken));
        return got.sort(byRound);      // 照片里从收着的到放开的
    };
    const firstSide = Math.random() < 0.5 ? 'before' : 'after';
    const exp = { [firstSide]: takeExpose(firstSide) };
    const otherSide = firstSide === 'before' ? 'after' : 'before';
    exp[otherSide] = takeExpose(otherSide);
    const expB = exp.before;
    const expA = exp.after;

    // 剩下的给屋里那一回：事后两张、前戏两张（剩得少时一张），其余是过程中的
    const rest = body - expB.length - expA.length;
    const afterN = rest >= 6 ? 2 : 1;
    const foreN = rest >= 8 ? 2 : rest >= 4 ? 1 : 0;
    const forePool = freshFirst(FORE_SHOTS.filter(ok), used);
    const duringPool = freshFirst(DURING_SHOTS.filter(ok), used);
    const afterPool = freshFirst(AFTER_SHOTS.filter(ok), used);
    const fore = pickDistinct(forePool, foreN, taken);
    let during = pickDistinct(duringPool, rest - afterN - foreN, taken);
    // 事后的：收尾那张要看得到脸（翻白眼吐舌头的那张）
    const free = (s) => !takeKeys(s).some(k => taken.has(k));
    const last = markTaken(taken, afterPool.find(s => s.hide === 'bar' && free(s)) || afterPool.find(free) || afterPool[0]);
    const afterHead = pickDistinct(afterPool.filter(s => s !== last && !s.fix), afterN - 1, taken);
    // 哪一段池子不够：先让过程中多排几种体位，再让前戏、事后多一张；还差的，过程中同一种体位换个拍法
    let short = rest - fore.length - during.length - afterHead.length - 1;
    const fill = (arr, more) => { arr.push(...more); short -= more.length; };
    if (short > 0) fill(during, pickMore(duringPool, short, taken));
    if (short > 0) fill(fore, pickMore(forePool, short, taken));
    if (short > 0) fill(afterHead, pickMore(afterPool.filter(s => !s.fix), short, taken));
    if (short > 0) fill(during, pickMore(duringPool, short, taken, true));
    // 再不够（池子被删得很少时）：借楼主更新用的那几种排在事后；还不够就少几张，不拿同一张凑
    if (short > 0) fill(afterHead, pickMore(freshFirst(UPDATE_SHOTS.filter(ok), used), short, taken));

    // 定死是吐舌头、翻白眼的那几种，还有后庭，排在后半段
    during = [...during.filter(s => !s.late), ...during.filter(s => s.late)];
    // 进屋以后头一张要看得到脸（黑条的那种），嫌弃的表情才看得见：先在前戏里换；
    // 前戏里没有、前面也没有事前露出的，从过程中挑一张看得到脸的提到最前面（原来的做法）
    const foreBar = fore.findIndex(s => s.hide === 'bar' && !s.fix);
    if (foreBar > 0 && fore[0].hide !== 'bar') fore.unshift(...fore.splice(foreBar, 1));
    const play = [...fore, ...during];
    const firstBar = play.findIndex(s => s.hide === 'bar' && !s.fix);
    if (!expB.length && firstBar > 0 && play[0].hide !== 'bar') play.unshift(...play.splice(firstBar, 1));
    // 事前露出的头一张、事后露出的最后一张也尽量看得到脸
    const barFirst = expB.findIndex(s => s.hide === 'bar');
    if (barFirst > 0 && expB[0].hide !== 'bar') expB.unshift(...expB.splice(barFirst, 1));
    let barLast = -1;
    expA.forEach((s, i) => { if (s.hide === 'bar') barLast = i; });
    if (barLast >= 0 && barLast < expA.length - 1 && expA[expA.length - 1].hide !== 'bar') expA.push(...expA.splice(barLast, 1));

    // exprKeyAt 的两个数：seq 是不算头一张的全部；mid 是"事后"之前的（事前露出 + 前戏 + 过程中），事后露出算在事后那段
    const mid = [...expB, ...play];
    const seq = [...mid, ...afterHead, last, ...expA];
    // 头一张：第 1 回她没发觉（不配表情）；第 2 回起她是照约好的来的，看着镜头，配这一回的底色
    const r = Math.max(1, Math.floor(Number(round) || 1));
    const head = r >= 2 ? freshFirst(MEET_SHOTS, used)[0] : freshFirst(SNEAK_SHOTS, used)[0];
    return [withExpr(head, r >= 2 ? meetExprKey(r, head.id) : ''), ...seq.map((s, i) => withExpr(s, exprKeyAt(i, seq.length, mid.length, round)))];
}
/** 楼主回来更新时带的一两张（事后口交、带出去露出、打了码的证件照、让她自己掰开这一类）。 */
// round：这一帖是同一个楼主跟她的第几回（post.series.n），表情跟着这一回的底色走（lib/darkforum-expr.js）
export function pickUpdateShots(avoid = [], round = 1) {
    return freshFirst(UPDATE_SHOTS, new Set(avoid)).slice(0, Math.random() < 0.5 ? 1 : 2).map(s => withExpr(s, updateExprKey(round), round));
}

/** 衣服扯开、撩起、脱了一半（照片里看得见她那天穿的那一身衣服）。 */
const CLOTHES_STATE = 'open clothes, clothes lift, breasts out, no panties';

const BUILTIN_RULES = `这个论坛是匿名的成人论坛，大半夜刷的男人最多，有人在上面发自己玩过的女人的照片。
- 照片里她的眼睛打着黑条，或者被手、被鸡巴挡着，或者脸没拍进去，名字和身份都不露；看她身上的衣服，看得出她是哪一行的人。
- 回复的人不知道她是谁，只看得见照片和配文；不猜她的名字。`;

import * as StoryClock from './clock.js';   // v27-T 故事时间，不跟现实走
function nowHHMM() { return StoryClock.hhmm(StoryClock.current()); }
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
        // 模型自己写出来的机器人词（顶不住、看得清清楚楚、认了……）收稿以后换掉，网名也换（lib/robot-scrub.js）
        .map((r, i) => ({ from: 'stranger_' + i, author: clean(scrubName(String(r.author)), 30), content: clean(scrub(String(r.content)), 400), time }));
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
${forum.rules.replace(/\{\{user\}\}/g, userName)}${darkCast()}`;
}
// 0.26（代号 F）暗格的常客：回帖的人六成左右从这个聊天的常客名单里出（lib/regulars.js）。
// 卡里没写论坛条目的，上面 oilyReplyRules 里已经带了这一段，不重复。
function darkCast() {
    const t = castLine({ platform: 'dark', mode: 'replies', heat: 'lewd', n: 7 });
    return t ? `\n\n回帖的人：\n${t}` : '';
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

/** 写帖子的模型看的那一句：这一套照片是怎么排的（头一张、事前露出、干她的时候、事后露出、脸怎么挡），照实际排进去的写。 */
// round：同一个楼主跟她的第几回。第 2 回起头一张是她赴约时拍的（MEET_SHOTS），头一句跟着换
// offset（0.26 代理 A，两人帖）：这一组照片在全帖里从第 offset+1 张起，张数照全帖的号写
function setLine(shots, round = 1, offset = 0) {
    const rest = (shots || []).slice(1);
    const nB = rest.filter(s => s.when === 'before').length;
    const nA = rest.filter(s => s.when === 'after').length;
    const nSex = rest.length - nB - nA;
    const range = (from, k) => (k > 1 ? `第 ${from + offset} 到 ${from + offset + k - 1} 张` : `第 ${from + offset} 张`);
    // 露出那几张她穿成什么样：照每张的 wear 写（有穿着撩开的，也有脱光的、光身子套大衣的、在外面接着干的）
    const wearZh = (s) => {
        const t = String(s.tags || '');
        if (s.wear === 'nude') return '脱得一丝不挂';
        if (s.wear === 'own') return /naked coat/.test(t) ? '光着身子只套一件大衣' : '穿的照那一张写的';
        if (s.wear === 'open') return /public sex/.test(t) ? '在外面接着干，衣服扯开、撩起' : '衣服扯开、撩起';
        return '衣服还穿着，撩开、扒开了露出来';
    };
    const wearOf = (list, from) => {
        const groups = [];
        list.forEach((s, i) => { const z = wearZh(s); const g = groups[groups.length - 1]; if (g && g.z === z) g.k++; else groups.push({ z, from: from + i, k: 1 }); });
        return groups.length === 1 ? groups[0].z : groups.map(g => `${range(g.from, g.k)}${g.z}`).join('，');
    };
    const meet = /^meet_/.test(String(shots?.[0]?.id || ''));
    const head = !meet ? '头一张是之前趁她没发觉拍的，她穿得整整齐齐'
        : (Number(round) || 1) >= 3 ? '头一张是她到了以后拍的：她照约好的来了，知道他在拍，看着镜头；穿的是他叫她穿来的那一身衣服，整整齐齐'
            : '头一张是她到了以后拍的：她照约好的来了，知道他在拍，看着镜头，衣服穿得整整齐齐';
    const parts = [offset ? head.replace(/^头一张/, `第 ${offset + 1} 张`) : head];
    let at = 2;
    if (nB) { parts.push(`${range(at, nB)}是开干之前他带她在外面露的（${wearOf(rest.filter(s => s.when === 'before'), at)}）`); at += nB; }
    if (nSex) { parts.push(`${range(at, nSex)}是接着干她的时候拍的，从前戏到完事，她那一身衣服扯开、撩起或者脱光了`); at += nSex; }
    if (nA) parts.push(`${range(at, nA)}是完事以后他又带她出去的（${wearOf(rest.filter(s => s.when === 'after'), at)}）`);
    const together = nB || nA ? '这一套都是同一回拍的' : '后面这些是同一回拍的';
    return `${parts.join('；')}。${together}。眼睛都打着黑条，或者被手、被鸡巴挡着，或者脸没拍进去。`;
}
/**
 * 头一回发她的帖：配文（caption）怎么写——楼主的长帖，讲他怎么把她弄上手的（写法和每回现抽的由头在 lib/dark-story.js）。
 * caption 的格式（第 2、3、4 回也用这一种）：
 *   模型回的 JSON 里 caption 是字符串数组，一段一个，7 到 10 段，合起来 1000 到 1600 字；
 *   收进帖子时用 storyText(j.caption) 变成 post.content：段与段之间一个换行（\n），最多 2400 格；
 *   界面上列表卡片只露开头三行，详情里按换行分段（lib/apps/darkforum.js 的 storyHtml）。
 *   老帖的 content 是一段没换行的字，照样显示。
 */
function firstCaptionBrief(hooks) {
    return storyCaptionBrief(hooks);
}
/** 同一个楼主跟她的第 2、3、4……回：配文（caption）怎么写。series = { poster, n } */
// 格式跟头一帖一样（上面注释里的那一种），内容换成这一回的；写在 lib/dark-series.js（她每一回是什么样在那边的 STEPS）。
function seriesCaptionBrief(series) {
    return seriesCaptionText(series);
}
/** 同一个楼主跟她的第 2、3、4……回：接在"这一帖"后面的那一段（前面几帖是什么、她走到哪一步、这一回要怎么接着写）。 */
function seriesBrief(series, earlier, shots = []) {
    return seriesBriefText(series, earlier, { shots });
}

/**
 * 刷到一帖别人发的。
 * @param {object} p
 * @param {{name:string, profile:string}[]} p.women 用户的女人（联系人）
 * @param {string} p.userName
 * @param {{name:string, rules:string}} p.forum
 * @param {object[]} [p.recent] 前面几帖（避开同一个女人、同一种构图、同样的网名）
 * @param {string} [p.wantWoman] 用户点名要看谁
 * @param {object[]} [p.earlier] 这条线前面几回（从早到晚；还在的帖子，或者清帖时存下的摘要）
 * @param {{poster:string, n:number}|null} [p.line] 她的线（lib/dark-series.js 的 pickDarkTarget 给的）：有的话这一帖是这个楼主跟她的第 n+1 回
 * @returns {Promise<object|null>} 帖子；没生成出来返回 null
 */
// batch（v27-B，一次选几个人同时写几帖时传，同一批共用一个对象）：{ shots: [], hooks: [], names: [] }。
// 几帖各自一个请求、同时写，互相看不到：代码抽的构图、由头在这里避开同批已经抽走的，并且（在等模型之前）记进去；
// names 是同批已经写好的楼主网名，交给模型避开。不传就跟原来一样。
export async function generateDarkPost({ women, userName, forum, recent = [], wantWoman = '', earlier = [], line = null, batch = null }) {
    if (!women?.length) return null;
    const lastWoman = recent[0]?.woman || '';
    const pool = women.filter(w => w.name !== lastWoman);
    const woman = women.find(w => w.name === wantWoman) || pick(pool.length ? pool : women);
    const series = line && woman.name === wantWoman ? { poster: line.poster, n: line.n + 1 }
        : (!line && wantWoman && earlier.length ? { poster: earlier[0].author, n: earlier.length + 1 } : null);
    // 套图：一律 12 张；尽量避开前两帖（同一个系列的话是这个系列前面几帖）用过的构图
    const count = pickShotCount();
    const round = series ? series.n : 1;
    const avoidFrom = series ? earlier.slice(-3) : recent.slice(0, 2);
    const shots = pickShotSet(count, [...avoidFrom.flatMap(p => p.shots || []), ...(batch?.shots || [])].filter(Boolean), { round });
    if (batch) batch.shots = [...(batch.shots || []), ...shots.map(x => x.id)];
    const outfit = pick(['平时', '场合', '平时']);
    // 续帖：楼主自己和追连载的老面孔不算"用过的网名"
    const keepNames = series ? [series.poster, ...oldFaces(earlier)] : [];
    const usedNames = [...(batch?.names || []), ...recent.slice(0, 3).flatMap(p => [p.author, ...(p.replies || []).map(r => r.author)])].filter(n => n && !keepNames.includes(n)).slice(0, 24);

    const seriesBlock = series ? seriesBrief(series, earlier, shots) : '';
    // 头一帖现抽的由头（摸她哪儿、在哪儿、被拉去哪儿）存在帖子上，她自己讲经过时照它（lib/dark-account.js）
    // 同一批里避开别的帖已经抽走的：碰上她的场合、摸的那一下、之后被带去哪儿三样都不重样
    // （"被带去哪儿"只有 6 种，一批第 5、6 帖整套重抽碰上的机会小，抽 300 回；6 帖以上用完了就只好重样）
    let hooks = series ? null : storyHooks();
    if (hooks && batch) {
        const clash = (h) => (batch.hooks || []).some(o => o.meet === h.meet || o.touch === h.touch || o.after === h.after);
        for (let i = 0; i < 300 && clash(hooks); i++) hooks = storyHooks();
        batch.hooks = [...(batch.hooks || []), hooks];
    }
    // v27-R 楼主是哪里人：新开一条连载跟她同一边现抽（亚裔模型那边 / 欧美模型那边），续帖照这条线记着的（lib/net-race.js）
    const opRace = await (series
        ? Promise.resolve(earlier.map(p => p?.opRace).find(Boolean) || NetRace.opRaceFor({ nick: series.poster, woman: woman.name }))
        : NetRace.opRaceForNew({ woman: woman.name })).catch(() => '');

    const sysMsg = `你在写匿名成人论坛「${forum.name}」上的一帖。只写帖子本身，照最后的格式返回 JSON，不写别的字。

${rulesBlock(forum, userName)}

这一帖：
- 发帖的是一个只露网名的男人：他玩了照片里的女人，拍了照发上来炫耀。${userName} 是她的男人，不知道这件事。
${opRace ? `${NetRace.raceLine(opRace, { role: 'op', nickFixed: !!series })}\n` : ''}- 照片里的女人是 ${woman.name}。她的档案（只用来写对她的身子、行当和衣服，帖子里不出现她的名字和只有她有的头衔）：${clean(woman.profile, 700)}
- 她人前人后（卡里她的档案和性格摘的几行，帖子里只点行当和样子，写的"他"是 ${userName}）：
${herSides(woman, userName)}
- 这一帖一共 ${shots.length} 张照片，照顺序：
${shots.map((x, i) => `  第 ${i + 1} 张：${x.zhFull || x.zh}`).join('\n')}
- ${setLine(shots, round)}
- ${exprLine(round)}
${seriesBlock}
要写的：
- poster：发帖人的网名${series ? `（就是「${series.poster}」）` : ''}
- title：标题一行，十来二十个字，照论坛上真人发长帖起标题的样子（带个【多图】【原创】，或者"记录一下……""说说我是怎么……""……的女人原来这么骚"这一类，只点她的行当），几帖之间标题的架子换着来
- caption：${series ? seriesCaptionBrief(series) : firstCaptionBrief(hooks)}${hooks ? `
- how：一句话，五六十个字，照你在 caption 里写的经过：那天在哪儿、我摸了她哪一处、她当场高潮、被我拉到了哪儿，写到被拉到那儿为止，后面干了什么、拍了什么不写。用"他""她"说（他就是楼主），不写她的名字；这一句不显示，留着对经过用` : ''}
- photo：三四句，这几张照片里看得见什么（照上面的构图和她档案里的身子写）
- replies：6 条左右回复。一条两到四句，另外夹一两条只有几个字的；每条换一个人的口气，有人拿头一张跟后面的比，有人盯着其中某一张说（"第三张那个……"），${series
        ? '有两三条接着楼主这一回讲的经过里的一处说（她这回说过的哪句话、她这回比上回放得开的那一下、她男人那一段），追连载的老面孔拿她跟前几回比、点名下回想看她什么'
        : '有两三条接着楼主讲的经过里的一处说（她说过的哪句话、他摸她的那一下、她当场就高潮的那一下、她男人那一段），有人求教程、问是怎么搭上的、不信摸一下就能这样'}，网名不重样${usedNames.length ? `，这些网名前面几帖用过了不要再用：${usedNames.join('、')}` : ''}

人物都是成年人，照成年女人的身子写；不提小孩。
只返回 JSON：{"poster":"","title":"","caption":["第一段","第二段"],${hooks ? '"how":"",' : ''}"photo":"","replies":[{"author":"","content":""}]}`;

    const resp = await callPhoneApi(`写「${forum.name}」上的这一帖。`, sysMsg, { temperature: 0.95, maxTokens: 32000 });
    // 长帖里原话多，字里夹了没转义的英文引号时再按宽松的解析一回（lib/loose-json.js）
    const j = parseJson(resp, 'object') || parseLooseObject(resp);
    if (!j || !(j.caption || j.title)) return null;
    const id = `dark_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date();
    // 收稿以后把机器人词换掉（lib/robot-scrub.js）：楼主的正文是"我"在讲，传 me
    const content = scrub(storyText(j.caption), { me: true });
    return {
        id, kind: 'npc', from: 'stranger',
        author: series ? series.poster : (clean(scrubName(String(j.poster || '')), 30) || '匿名用户'),
        title: clean(scrub(String(j.title || '')), 60) || clean(content, 24),
        content,
        photoNote: clean(scrub(String(j.photo || '')), 400),
        woman: woman.name, outfit, shot: shots[1]?.id || shots[0].id, shots: shots.map(x => x.id),
        series: series ? { n: series.n } : { n: 1 },
        ...(opRace ? { opRace } : {}),   // v27-R 楼主是哪里人，同一条线后面的续帖照抄

        ...(hooks ? { hook: hookOf(hooks), how: clean(scrub(String(j.how || '')), 120) } : {}),
        // 每张一个 pic 标签（n 不一样，各画各的；pose 定死了，重画也是这个姿势）；画好的地址按标签记着，回来再看不重画
        images: shots.map((x, i) => buildDarkPicTag(woman.name, x, `${id}_${i + 1}`, { outfit })),
        replies: cleanReplies(j.replies),
        updated: false,
        time: nowHHMM(), date: `${now.getMonth() + 1}-${now.getDate()}`, stamp: StoryClock.stamp(StoryClock.current()),
        likes: Math.floor(Math.random() * 900) + 60,
    };
}

/**
 * 别人的帖：点"刷新回复"。
 * 头一回刷：楼主回来更新（一两句话 + 一两张事后的照片），下面跟几条回复；post.updated 之后再刷就只有别人的回复。
 * @returns {Promise<{update: object|null, replies: object[]}>}
 */
// 楼主更新那一条：模型常在开头带上"楼主的跟帖：""网名："（12-19 实测出过"老陈不说话：老陈不说话：……"），界面上已经有网名，去掉
function stripOpLabel(text, author) {
    let s = String(text || '').trim();
    const heads = ['楼主的跟帖', '楼主更新', '更新', '楼主', author].filter(Boolean);
    for (let k = 0; k < 3; k++) {
        const h = heads.find(x => s.startsWith(x) && /^[\s]*[:：]/.test(s.slice(x.length)));
        if (!h) break;
        s = s.slice(h.length).replace(/^\s*[:：]\s*/, '');
    }
    return s;
}
export async function generateDarkFollowup({ post, userName, forum, woman = null }) {
    const had = (post.replies || []);
    const first = !post.updated;
    const shots = first ? pickUpdateShots(post.shots || [], post.series?.n || 1) : [];
    const thread = had.slice(-8).map(r => `${r.author}${r.isOp ? '（楼主）' : ''}：${clean(r.content, 100)}`);
    // 第几回：更新里她的态度跟着回数走（lib/dark-series.js）
    const roundN = post.series?.n || 1;
    const roundLine = followupRoundLine(roundN);
    const sysMsg = `你在写匿名成人论坛「${forum.name}」上一帖下面新冒出来的回复。只写回复，照最后的格式返回 JSON，不写别的字。

${rulesBlock(forum, userName)}

这一帖是「${post.author}」发的：他玩了照片里的女人，拍了照发上来。${woman ? `照片里的女人的档案（只用来写对她的身子和穿戴，不出现她的名字）：${clean(woman.profile, 500)}` : ''}
${first ? `这回楼主「${post.author}」自己回来更新了：
- update：他的跟帖，两三句，说完事以后又干了什么、她什么反应，接楼里有人要后续的话；带着下面这${shots.length > 1 ? '几' : '一'}张新照片：
${shots.map((x, i) => `    新照片 ${i + 1}：${x.zhFull || x.zh}`).join('\n')}${roundLine ? `\n  ${roundLine}口气跟他上面这一帖一样，配文里说过的话不再说一遍。` : ''}
- replies：看到更新以后的 5 条左右回复：有人盯着新照片里的一处说，有人催他下回带上自己，有人笑她那个男人，有人只回几个字${roundN > 1 ? `；有一两个追这个连载的，拿她跟前几回比` : ''}。` : `- replies：又冒出来的 5 条左右回复：有晚到的头一回看到这帖的，有翻回来再看一遍的，有接着楼上吵的；楼主「${post.author}」可以出来回一句（不带新照片）${roundN > 1 ? `；有人提这已经是第 ${roundN} 回了` : ''}。已经有人说过的话不再说一遍。`}
- 网名不重样；这些网名已经回过了，除了楼主不要再用：${had.map(r => r.author).filter(a => a !== post.author).slice(-16).join('、') || '（还没有）'}

人物都是成年人；不提小孩。
只返回 JSON：{${first ? '"update":"楼主的跟帖",' : ''}"replies":[{"author":"网名","content":"回复"}]}`;
    // 长帖整段给（楼主回来更新要接得上正文后面讲的事）
    const prompt = `标题：${clean(post.title, 80)}\n配文：${clean(post.content, 1800)}\n照片：${clean(post.photoNote, 400)}${thread.length ? `\n\n已经有的回复：\n${thread.join('\n')}` : ''}`;
    const resp = await callPhoneApi(prompt, sysMsg, { temperature: 0.95, maxTokens: 32000 });
    const j = parseJson(resp, 'object');
    if (!j) return { update: null, replies: [] };
    const replies = cleanReplies(j.replies, 7).map(r => ({ ...r, isOp: r.author === post.author }));
    let update = null;
    if (first && j.update && woman) {
        const stamp = Date.now().toString(36);
        update = {
            from: 'op', author: post.author, isOp: true, isUpdate: true, content: clean(scrub(stripOpLabel(j.update, post.author), { me: true }), 400), time: nowHHMM(),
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
    // v28-U2 网友替他发的（lib/net-post.js 的 share 帖）：照片里是"楼主网上认识的一个大哥"的女人
    const modeLine = post.mode === 'share'
        ? `这是一帖代发贴：楼主替网上认识的一个大哥发的，照片里是那位大哥的女人，是大哥私下传给楼主、叫他发上来给兄弟们看的。回帖的人大半盯着照片里的她说下流话（盯她身上一处，说得具体）；有人羡慕那位大哥、有人笑他舍得把自己的女人传给网友发、骂他绿帽；有人叫楼主多要几张、问大哥还有没有别的、问能不能约。下流话是冲着她的，起哄是冲着大哥和楼主的。`
        : post.mode === 'brag'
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
    const prompt = `标题：${clean(post.title, 80)}\n正文：${clean(post.content, 600)}${post.photoNote ? `\n照片：${clean(post.photoNote, 1400)}` : ''}${had.length ? `\n\n已经有的回复：\n${had.slice(-8).map(r => `${r.author}：${clean(r.content, 100)}`).join('\n')}` : ''}`;
    const resp = await callPhoneApi(prompt, sysMsg, { temperature: 0.95, maxTokens: 32000 });
    return cleanReplies(parseJson(resp, 'array'));
}

/**
 * 用户在某一帖下面回了一句以后，接他这句话的几条回复。
 * 别人的帖：楼主和别的网友回他；他自己的帖：网友接着回他。
 * @param {string} [p.imageNote] 用户这一句带的图里是什么（没带图是 ''）
 */
// opNote（代理 C，0.25）：他叫楼主再发照片、楼主这一条带着照片发了（那一句由 lib/comment-photo.js 写）
export async function generateDarkCommentReplies({ post, userComment, nick, userName, forum, imageNote = '', opNote = '', memory = '', opName = '' }) {
    const mine = post.kind === 'user';
    // 最近 8 条，再加上他自己和楼主先前在这一帖下面说的（12-20 代理 A：楼多了以后他上回说的话被挤掉，楼主接不上）
    const all = post.replies || [];
    const keepIdx = new Set(all.map((r, i) => i).slice(-8));
    all.forEach((r, i) => { if (r.from === 'user' || (!mine && r.author === post.author)) keepIdx.add(i); });
    const thread = all.filter((r, i) => keepIdx.has(i)).slice(-14).map(r => `${r.from === 'user' ? nick : r.author}：${clean(r.content, 100)}`);
    // 楼主是他加了好友的人：楼主知道「nick」就是他，记得跟他私聊过的（journal 取出来的那一段）
    const opKnows = !mine && opName && memory
        ? `\n\n楼主「${post.author}」（${opName}）认得「${nick}」：就是加了他好友、跟他私聊过的 ${userName}。楼主知道的事（按先后排，最后一条离现在最近）：\n${memory}\n楼主回他时接着这些事说：他这句话里没说全的（那边、那天、那件事、说好的这类），指的就是这里面的事，楼主照着那件事回，带出里面具体的地方、时间或东西；当着别的网友，不说出他的真名。`
        : '';
    const sysMsg = `你在写匿名成人论坛「${forum.name}」上一帖下面的回复。只写回复，照最后的格式返回 JSON 数组，不写别的字。

${rulesBlock(forum, userName)}

网名「${nick}」的人刚在这一帖下面回了一句${imageNote ? '，还贴了图' : ''}，接下来出现 3 条回复，都是看到他这句话${imageNote ? '和他贴的图' : ''}以后说的：
- ${mine ? `这一帖就是「${nick}」自己发的，回他的都是别的网友。` : `楼主「${post.author}」看到了，第一条由他来回；其余是别的网友。`}
- 每一条都接着他那句话说，看得出是在回他；口气各不一样，长短不齐。${imageNote ? `\n- 他贴的图大家都看得见：回的话要对着图里的东西说（图里是什么见下面"他贴的图"），至少两条提到图里具体的一处。` : ''}${opNote && !mine ? `\n- ${opNote}` : ''}
- 回帖的人不知道「${nick}」是谁${mine ? '' : '，更不知道照片里的女人跟他有什么关系'}。
- 没有「${nick}」自己回的；网名不重样。

人物都是成年人；不提小孩。
只返回 JSON 数组：[{"author":"网名","content":"回复"}]`;
    const prompt = `标题：${clean(post.title, 80)}\n正文：${clean(post.content, post.kind === 'npc' ? 1800 : 400)}${post.photoNote ? `\n照片：${clean(post.photoNote, 200)}` : ''}${thread.length ? `\n\n已经有的回复：\n${thread.join('\n')}` : ''}${opKnows}\n\n「${nick}」刚回：${clean(userComment, 200) || '（没写字，只贴了图）'}${imageNote ? `\n他贴的图：${clean(imageNote, 500)}` : ''}`;
    const resp = await callPhoneApi(prompt, sysMsg, { temperature: 0.9, maxTokens: 32000 });
    return cleanReplies(parseJson(resp, 'array'), 4).map(r => ({ ...r, replyTo: nick, isOp: !mine && r.author === post.author }));
}

// ─────────────────────────────────────────────────────────────────
// 0.26（代理 A）暗格楼主应他的要求发的帖：续帖、献妻帖（她男人拉群把人送来的）、两人帖。
// 这一帖是什么帖、群里的来龙去脉、截图、引用别的楼主、几帖连发，那几大段写在 lib/dark-offer.js（传进来），
// 这里排照片、拼成一份提示词、调模型、收成帖子。现成的 generateDarkPost 不动。
// ─────────────────────────────────────────────────────────────────
/**
 * @param {object} p
 * @param {Array<{name:string, profile:string, round:number, avoid?:string[], brief:(shots:object[], offset:number)=>string}>} p.women 一到两个人；
 *   round 是这个楼主跟她的第几回；brief 是讲她的那一段（拿到她那一组照片和这一组在全帖里从第几张起以后再写）
 * @param {string} p.poster 楼主网名
 * @param {string} p.userName
 * @param {{name:string, rules:string}} p.forum
 * @param {string} p.head 这一帖是什么帖、口气、来龙去脉、截图、引用、连发（lib/dark-offer.js 的 offerHead）
 * @param {string} p.captionBrief caption 怎么写
 * @param {string} p.repliesBrief replies 怎么写
 * @param {string} [p.material] 给模型看的材料（带编号的群聊、私聊记录、上一帖、别的楼主那一帖），放在用户消息里
 * @param {boolean} [p.showFace] 露脸
 * @param {boolean} [p.wantShots] 要不要回截图的编号
 * @param {boolean} [p.wantHow] 要不要回 how（头一回的经过，一句）
 * @param {string[]} [p.usedNames] 前面几帖用过的网名
 * @param {string} [p.time] 故事时间（Clock.hhmm）
 * @returns {Promise<object|null>} 帖子（另带 say：他在聊天里丢帖子卡片时说的一句；shotPicks：截图要截的几段）
 */
// together（两人帖）：两个人同框的两张（画图插件 castShots('ffm', 2) 排的 [{pose, zh, tags, cast}]）；有了就是每人 5 张 + 同框 2 张，
//   同框那两张的 pic 标签带 SUBJECTS="甲,乙"，画图队列走多人那一路；没有就是每人 6 张
export async function generateOfferPost({ women, poster, userName, forum, head, captionBrief, repliesBrief, material = '', showFace = false, wantShots = false, wantHow = false, usedNames = [], time = '', together = [] }) {
    if (!women?.length || !poster) return null;
    const two = women.length > 1;
    const duo = two ? (Array.isArray(together) ? together.filter(s => s && (s.tags || s.pose)).slice(0, 2) : []) : [];
    const pair = duo.length === 2 ? duo : [];
    const per = two ? (DARK_SET_SIZE - pair.length) / 2 : DARK_SET_SIZE;
    const outfit = pick(['平时', '场合', '平时']);
    const groups = women.map(w => ({ w, shots: pickShotSet(per, w.avoid || [], { showFace, round: w.round || 1 }) }));
    let offset = 0;
    const blocks = groups.map(({ w, shots }) => {
        const from = offset;
        offset += shots.length;
        const list = shots.map((x, i) => `  第 ${from + i + 1} 张：${x.zhFull || x.zh}`).join('\n');
        return `### ${two ? `第 ${from + 1} 到 ${from + shots.length} 张是 ` : ''}${w.name}（楼主跟她的第 ${w.round || 1} 回）
- 她的档案（只用来写对她的身子、行当和衣服，帖子里不出现她的名字和只有她有的头衔）：${clean(w.profile, two ? 500 : 700)}
- 她人前人后（卡里她的档案和性格摘的几行，帖子里只点行当和样子，写的"他"是 ${userName}）：
${herSides(w, userName)}
- 照片（照顺序）：
${list}
- ${setLine(shots, w.round || 1, from)}
- ${exprLine(w.round || 1)}
${w.brief(shots, from)}`;
    });
    const all = groups.flatMap(g => g.shots);
    const names2 = groups.map(g => g.w.name);
    if (pair.length) {
        blocks.push(`### 第 ${offset + 1} 到 ${offset + pair.length} 张是两个人同框（${names2.join('和')}一起伺候楼主，同一回拍的）
${pair.map((x, i) => `  第 ${offset + i + 1} 张：${clean(x.zh, 80)}`).join('\n')}`);
    }
    const sysMsg = `你在写匿名成人论坛「${forum.name}」上的一帖。只写帖子本身，照最后的格式返回 JSON，不写别的字。

${rulesBlock(forum, userName)}

${head}

这一帖一共 ${all.length + pair.length} 张照片${two ? `，两个女人各 ${per} 张${pair.length ? `，最后 ${pair.length} 张两个人同框` : ''}` : ''}，眼睛都打着黑条，或者被手、被鸡巴挡着，或者脸没拍进去${showFace ? '（这一帖露脸：照片里看得到她的脸）' : ''}。
${blocks.join('\n\n')}

要写的：
- poster：就是「${poster}」
- title：标题一行，十来二十个字，照论坛上真人发长帖起标题的样子，只点她${two ? '们' : ''}的行当；上面说了标题要带的（第几回、（一）（二）这类）照着带
- caption：${captionBrief}${wantHow ? `
- how：一句话，五六十个字，照你在 caption 里写的那天的经过：她男人怎么把她送来的、那天在哪儿见的面、我摸了她哪一处、她当场高潮、被我带到了哪儿，写到被带到那儿为止。用"他""她"说（他就是楼主），不写她的名字；这一句不显示，留着对经过用` : ''}
- photo：三四句，这几张照片里看得见什么（照上面的构图和她${two ? '们' : ''}档案里的身子写）
- say：他把帖子发好以后，在聊天里丢帖子链接时打的一句话，十来个字，照他平时打字的口气${wantShots ? `
- shots：截哪几段聊天记录放在帖子前面，2 到 4 段，每段 {"src":"group" 或 "dm","from":起始编号,"to":结束编号}，编号照材料里方括号里的数，一段 3 到 10 条，挑上面说的那几处；names：截图里各人的备注 {"真名":"他手机里给这人记的备注"}，备注照他帖子里对这个人的叫法（她男人、她），不写真名` : ''}
- replies：${repliesBrief}${usedNames.length ? `；这些网名前面几帖用过了不要再用：${usedNames.slice(0, 24).join('、')}` : ''}

人物都是成年人，照成年女人的身子写；不提小孩。
只返回 JSON：{"poster":"","title":"","caption":["第一段","第二段"],${wantHow ? '"how":"",' : ''}"photo":"","say":"",${wantShots ? '"shots":[{"src":"group","from":1,"to":5}],"names":{},' : ''}"replies":[{"author":"","content":""}]}`;
    const resp = await callPhoneApi(material ? `写「${forum.name}」上的这一帖。下面是材料：\n\n${material}` : `写「${forum.name}」上的这一帖。`, sysMsg, { temperature: 0.95, maxTokens: 32000 });
    const j = parseJson(resp, 'object') || parseLooseObject(resp);
    if (!j || !(j.caption || j.title)) return null;
    const id = `dark_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const content = scrub(storyText(j.caption, two ? 3000 : 2400), { me: true });
    const t = time || nowHHMM();
    const rounds = {};
    for (const g of groups) rounds[g.w.name] = Math.max(1, g.w.round || 1);
    const images = [];
    let k = 0;
    for (const g of groups) for (const x of g.shots) { k++; images.push(buildDarkPicTag(g.w.name, x, `${id}_${k}`, { outfit, showFace })); }
    // 同框的两张：SUBJECTS 两个人，走多人照片那一路（lib/dark-draw.js 看 SUBJECTS）；不露脸就打黑条
    for (const x of pair) {
        k++;
        const tags = `${attr(x.tags)}${/(?<![a-z])nude(?![a-z])/.test(x.tags || '') || x.level === 'sfw' ? '' : ', nude'}`;
        images.push(`<pic SUBJECTS="${attr(names2.join(','))}" pose="${attr(x.pose)}" cast="${attr(x.cast || 'ffm')}"${showFace ? ' face="show"' : ' hide="bar"'} zh="${attr(x.zh).slice(0, 80)}" n="${id}_${k}" prompt="${tags}"/>`);
    }
    const names = j.names && typeof j.names === 'object' ? Object.fromEntries(Object.entries(j.names).filter(([a, b]) => a && b).map(([a, b]) => [clean(a, 20), clean(scrub(String(b)), 16)])) : {};
    return {
        id, kind: 'npc', from: 'stranger', author: poster,
        title: clean(scrub(String(j.title || '')), 60) || clean(content, 24),
        content,
        photoNote: clean(scrub(String(j.photo || '')), 500),
        woman: groups[0].w.name, ...(two ? { women: groups.map(g => g.w.name) } : {}), rounds,
        outfit, showFace: !!showFace, shot: all[1]?.id || all[0].id, shots: [...all.map(x => x.id), ...pair.map(x => `duo:${x.pose}`)],
        series: { n: rounds[groups[0].w.name] },
        ...(wantHow && j.how ? { how: clean(scrub(String(j.how)), 120) } : {}),
        images,
        replies: cleanReplies(j.replies, 9).map(r => ({ ...r, time: t, isOp: r.author === poster })),
        updated: false, time: t,
        likes: Math.floor(Math.random() * 900) + 120,
        say: clean(scrub(String(j.say || ''), { me: true }), 60),
        shotPicks: Array.isArray(j.shots) ? j.shots.slice(0, 4) : [],
        shotNames: names,
    };
}

/**
 * v28-U2：他在聊天里叫一个网友去暗格发帖、网友答应了以后，插件替网友写的那一帖（lib/net-post.js 调）。
 *   kind 'her'   女网友用小号发她自己（照片是她自己新拍的）；
 *   kind 'share' 男网友（油腻下头男）替他发他女人的照片（照片是他传给网友的，或者插件替他们排的一套）。
 * @param {object} p
 * @param {'her'|'share'} p.kind
 * @param {{name:string, nick?:string, profile?:string}} p.poster 发帖的网友（nick：她的小号 / 他的网名，有就照用）
 * @param {{name:string, profile?:string}|null} p.woman 照片里的女人（kind 'her' 就是她自己）
 * @param {string} p.userName
 * @param {string} [p.ask] 他叫网友发帖的原话
 * @param {string} [p.photoNote] 这一帖的照片里是什么（每张一句）
 * @param {number} p.n 几张照片
 * @param {object} p.forum findForumEntry() 的返回
 * @param {boolean} [p.showFace]
 * @param {string} [p.heat] oily-netizen 的 postHeat
 * @param {string[]} [p.usedNames] 前几帖回帖用过的网名
 * @param {string} [p.chat] 网友跟他最近的几句聊天（网友答应发帖的那几句），帖子跟它对得上
 * @returns {Promise<{nick, title, content, photoNote, replies, say}|null>}
 */
export async function generateNetPost({ kind, poster, woman = null, userName, ask = '', photoNote = '', n = 0, forum, showFace = false, heat = 'lewd', usedNames = [], chat = '' }) {
    if (!poster?.name) return null;
    const her = kind === 'her';
    const U = userName || '他';
    const face = showFace ? '这一帖露着脸，照片里看得到她的脸' : '眼睛上打着黑条（或者被手挡着、脸没拍进去），看不出是谁';
    const who = her
        ? `- 发帖的是 ${poster.name}（女的），用的是一个匿名小号。是 ${U} 在私聊里叫她发的，她照他说的发。${poster.nick ? `她的小号网名是「${poster.nick}」，nick 就写这个。` : ''}
- 她的档案：${clean(poster.profile, 700)}
- 照片：${n} 张，都是她自己，她自己拍的，${face}。${photoNote ? `每张是什么：${clean(photoNote, 1400)}` : ''}
- 帖子里不写她的真名、单位、只有她有的头衔，也不点名是谁叫她发的（可以说"有人让我发的"这一类）；口气是她自己的（她平时怎么说话，小号上也改不了）。`
        : `- 发帖的是网名「${poster.nick || poster.name}」的男人，网上那种油腻下头男。他不认识照片里的女人：照片是他网上认识的一个大哥（就是 ${U}）私下传给他、叫他发上来给兄弟们看的，她是那位大哥身边的女人。帖子里说到那位大哥只说"我哥""这位大哥""大佬"，不写名字。
- 他的档案（只用来写他的口气）：${clean(poster.profile, 500)}
- 照片里的女人（只用来写她的身子、行当和衣服；帖子里不出现她的名字、姓、单位，只点行当和样子）：${clean(woman?.profile, 600) || woman?.name || '大哥的女人'}
- 照片：${n} 张，${face}。${photoNote ? `每张是什么：${clean(photoNote, 1400)}` : ''}
- 口气：巴结那位大哥、羡慕得发酸、馋她，盯着照片里她身上看得见的地方说下流话，替大哥吹；带"啧啧""嘿嘿""兄弟们"、表情。`;
    const sysMsg = `你在写匿名成人论坛「${forum.name}」上的一帖。只写帖子本身，照最后的格式返回 JSON，不写别的字。

${rulesBlock(forum, U)}

这一帖：
${who}
${ask ? `- ${U} 叫${her ? '她' : '他'}发帖的原话：「${clean(ask, 160)}」。照着兑现：话里要写的、要露的、要什么口气，帖子里照办，不改成稳妥的版本。` : ''}
${chat ? `- ${her ? '她' : '他'}跟 ${U} 刚才在私聊里是这么说的（帖子跟这几句对得上：答应了写什么就写什么）：\n${clean(chat, 600)}` : ''}

要写的：
- nick：${her ? (poster.nick ? `就是「${poster.nick}」` : '她小号的网名，像真人随手起的，跟她的真名、职业都不沾边') : `就是「${poster.nick || poster.name}」`}
- title：标题一行，照论坛上真人起标题的样子
- content：正文，${her ? '两到四小段，合起来一两百字' : '三到五小段，合起来三到六百字'}，大白话，想到哪说到哪；说到照片可以点一句"第 N 张"，别一张一张挨着解说
- photo：三四句，这几张照片里看得见什么（照上面每张是什么写）
- replies：8 条左右陌生网友的回复，照下面"回复怎么写"${her ? '' : '；另外有两三条冲着那位大哥起哄（笑他舍得、问他是不是绿帽、叫楼主让大哥多发几张），他不在楼里'}
- say：${her ? '她' : '他'}发好以后，在跟 ${U} 的私聊里丢帖子链接时打的一句话，十来个字，照${her ? '她对他' : '他巴结他'}的口气

回复怎么写：
${oilyReplyRules({ heat: heat || 'lewd', platform: 'dark', ownPost: her, count: 8 })}
${usedNames.length ? `- 这些网名前面用过了，不要再用：${usedNames.slice(0, 20).join('、')}\n` : ''}
人物都是成年人；不提小孩。
只返回 JSON：{"nick":"","title":"","content":"","photo":"","say":"","replies":[{"author":"","content":""}]}`;
    const resp = await callPhoneApi(`写这一帖。`, sysMsg, { temperature: 0.95, maxTokens: 32000 });
    const j = parseJson(resp, 'object') || parseLooseObject(resp);
    if (!j || !(j.title || j.content)) return null;
    const content = scrub(String(Array.isArray(j.content) ? j.content.join('\n\n') : (j.content || '')), { me: true }).trim();
    return {
        nick: clean(her ? (poster.nick || j.nick) : (poster.nick || j.nick || poster.name), 24) || (her ? '夜里不睡' : poster.name),
        title: clean(scrub(String(j.title || '')), 60) || clean(content, 24),
        content: cut(content, 1400),
        photoNote: clean(scrub(String(j.photo || '')), 500) || clean(photoNote, 500),
        replies: cleanReplies(j.replies, 9),
        say: clean(scrub(String(j.say || ''), { me: true }), 60),
    };
}
