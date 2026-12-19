// 匿名论坛（暗格）套图里她的表情。纯函数，不引浏览器里的模块（node 里可以直接 import 来测）。
// darkforum-api.js 从这里取 EXPR、withExpr、exprKeyAt、exprLine、roundFace，并原样再导出。
//
// 12-18 晚用户："在匿名贴中女角色的表情应该是从嫌弃脸到阿黑颜"——一套图里从头几张的一脸嫌弃，到最后翻白眼吐舌头。
// 12-19 用户："第2、3、4次约出同一个角色时，图片上的表情应该是从嫌弃到顺从，到讨好，到谄媚"。
// 所以每一回有一种底色，一套图里照样有起伏、收尾照样是被干到失神那一路：
//   第 1 回 嫌弃：嫌弃、皱眉、不耐烦 → 咬着嘴唇忍 → 叫出声 → 高潮 → 翻白眼吐舌头
//   第 2 回 顺从：不皱眉了，低眉顺眼、红着脸 → 抬眼乖乖看着他 → 咬着嘴唇由着他 → 软软地叫 → 高潮 → 翻白眼吐舌头
//   第 3 回 讨好：看着镜头笑 → 抛媚眼 → 自己吐舌头 → 叫着还冲镜头笑 → 高潮了还看着镜头 → 笑着翻白眼
//   第 4 回以后 谄媚：贱兮兮地笑、爱心眼 → 伸着舌头流着口水等着 → 一边叫一边痴笑 → 高潮 → 爱心眼翻白眼咧嘴笑
//
// tags 是画图用的表情 tag：画图插件（smart-image-gen lib/scene-sentence.js 的 expressionSentence）照它写表情那一句，
// 含着鸡巴的、眼睛被挡着的照片它会自己换成说得通的写法。第 2、3、4 回各带一个认底色的词，画图插件见了这个词整句照那一回写：
//   第 2 回 submissive / 第 3 回 eager to please / 第 4 回 heart-shaped pupils
// 黑条盖在眼睛上，表情主要靠眉毛、嘴、脸红、舌头，所以每一种都写到嘴和脸红；眼神的词也写对（去码以后眼睛看得见）。
// zh 是给写帖子的模型看的。

export const EXPR = {
    // 第 1 回：嫌弃
    disgust: { tags: 'disgust, frown', zh: '一脸嫌弃，皱着眉' },
    annoyed: { tags: 'annoyed, frown, blush', zh: '皱着眉不耐烦，脸却红了' },
    bite: { tags: 'biting lip, blush', zh: '咬着嘴唇忍着不出声' },
    moan: { tags: 'moaning, open mouth, blush', zh: '张着嘴叫出了声' },
    orgasm: { tags: 'orgasm, open mouth', zh: '高潮了，仰着头闭着眼' },
    ahegao: { tags: 'ahegao, rolling eyes, tongue out, drooling', zh: '翻着白眼吐着舌头' },
    dazed: { tags: 'empty eyes, dazed, open mouth, drooling', zh: '眼神发直，嘴都合不上' },
    shy: { tags: 'embarrassed, blush, looking away', zh: '臊得不敢看镜头' },
    tongue: { tags: 'tongue out, open mouth, drooling', zh: '张着嘴伸着舌头' },
    // 第 2 回：顺从
    obey: { tags: 'submissive, looking down, blush', zh: '眉头不皱了，低眉顺眼地红着脸，叫她怎么摆就怎么摆' },
    obey_up: { tags: 'submissive, looking at viewer, blush', zh: '红着脸抬眼看着他，乖乖等他发话' },
    obey_bite: { tags: 'submissive, biting lip, blush', zh: '红着脸轻轻咬着嘴唇，眉头是松的，由着他弄' },
    obey_moan: { tags: 'submissive, moaning, open mouth, blush', zh: '张着嘴软软地叫，眼睛还乖乖看着他' },
    obey_dazed: { tags: 'submissive, dazed, open mouth, blush', zh: '被干得发懵，红着脸张着嘴，乖乖看着他' },
    // 高潮、收尾那两张跟第 1 回画法一样；另起名字是为了认得出是第 2 回的（露出的照片换脸、定死的表情带底色时要用）
    obey_orgasm: { tags: 'orgasm, open mouth', zh: '高潮了，仰着头闭着眼' },
    obey_ahegao: { tags: 'ahegao, rolling eyes, tongue out, drooling', zh: '翻着白眼吐着舌头' },
    // 第 3 回：讨好
    please_smile: { tags: 'eager to please, smile, looking at viewer, blush', zh: '看着镜头笑，笑得讨好' },
    please_eyes: { tags: 'eager to please, seductive smile, bedroom eyes, looking at viewer, blush', zh: '冲着镜头抛媚眼，抿着嘴笑' },
    please_tongue: { tags: 'eager to please, smile, tongue out, looking at viewer, blush', zh: '冲着镜头笑，自己把舌头吐出来给他拍' },
    please_moan: { tags: 'eager to please, smile, moaning, open mouth, looking at viewer, blush', zh: '张着嘴叫，眼睛还看着镜头笑' },
    please_orgasm: { tags: 'eager to please, orgasm, open mouth, tongue out, looking at viewer, blush', zh: '高潮了，吐着舌头还睁着眼看镜头' },
    please_ahegao: { tags: 'eager to please, ahegao, rolling eyes, tongue out, drooling, smile', zh: '翻着白眼吐着舌头，嘴角还是笑着的' },
    please_after: { tags: 'eager to please, smile, looking at viewer, blush, sweat', zh: '完事了还冲着镜头笑，笑得讨好' },
    // 第 4 回以后：谄媚
    fawn_grin: { tags: 'heart-shaped pupils, naughty face, smile, looking at viewer, blush', zh: '一脸痴相，贱兮兮地冲镜头笑，眼睛里冒着爱心' },
    fawn_tongue: { tags: 'heart-shaped pupils, smile, tongue out, open mouth, drooling, looking at viewer, blush', zh: '伸着舌头张着嘴等着，口水挂在嘴角，眼睛里冒着爱心' },
    fawn_moan: { tags: 'heart-shaped pupils, smile, moaning, open mouth, drooling, looking at viewer, blush', zh: '一边叫一边痴笑，口水顺着嘴角淌，眼睛黏在他身上' },
    fawn_orgasm: { tags: 'heart-shaped pupils, orgasm, tongue out, drooling, smile, blush', zh: '高潮了还伸着舌头冲镜头痴笑，口水淌了一下巴' },
    fawn_ahegao: { tags: 'heart-shaped pupils, ahegao, rolling eyes, tongue out, drooling, smile', zh: '翻着白眼吐着舌头，眼睛里是爱心，嘴角咧着笑' },
    fawn_after: { tags: 'heart-shaped pupils, smile, tongue out, drooling, looking at viewer, blush, sweat', zh: '完事了还痴痴地望着镜头，伸着舌头等下一回' },

    // 露出的照片（EXPOSE_SHOTS 里不是在外面接着干的那些）：她在外面、没在挨操，不用做爱时的脸。
    // 每回事前两种、事后两种，一套里几张露出按位置换着来（见 EXPOSE_POOLS）；当着一堆人露的另有"冲着围观的人"的两种。
    // 事前的偏兴奋、迫不及待，事后的偏满足、还想要；第 1 回都是臊。
    x1_b0: { tags: 'embarrassed, frown, blush', zh: '臊得满脸通红，皱着眉躲着镜头' },
    x1_b1: { tags: 'embarrassed, biting lip, blush', zh: '红着脸咬着嘴唇，不敢看镜头' },
    x1_a0: { tags: 'embarrassed, blush, looking away', zh: '臊得不敢看镜头' },
    x1_a1: { tags: 'embarrassed, pout, blush', zh: '臊得脸通红，嘴噘着生闷气' },
    x2_b0: { tags: 'submissive, looking down, blush', zh: '红着脸低着头，由着他掀' },
    x2_b1: { tags: 'submissive, nervous, looking at viewer, blush', zh: '心里发慌，红着脸偷瞄镜头，还是乖乖站着' },
    x2_a0: { tags: 'submissive, looking at viewer, blush', zh: '红着脸抬眼看着镜头，乖乖让他拍' },
    x2_a1: { tags: 'submissive, satisfied, blush', zh: '低着头红着脸，一脸被喂饱了的乖样' },
    x3_b0: { tags: 'eager to please, excited, smile, open mouth, looking at viewer, blush', zh: '冲着镜头笑开了，迫不及待地露给他拍' },
    x3_b1: { tags: 'eager to please, seductive smile, bedroom eyes, looking at viewer, blush', zh: '冲着镜头抛媚眼，问他拍得好不好看' },
    x3_a0: { tags: 'eager to please, satisfied, smile, looking at viewer, blush, sweat', zh: '一脸满足地冲镜头笑' },
    x3_a1: { tags: 'eager to please, begging, looking at viewer, blush', zh: '眼巴巴地看着镜头，笑着还想要' },
    x3_cb0: { tags: 'eager to please, smiling at onlookers, blush', zh: '当着一圈人也不躲，红着脸冲围观的人笑' },
    x3_cb1: { tags: 'eager to please, nervous, smile, looking at viewer, blush', zh: '被一圈人盯着有点慌，还是冲着镜头笑着摆好' },
    x3_ca0: { tags: 'eager to please, smiling at onlookers, tongue out, blush', zh: '冲着围观拍她的人笑着吐舌头' },
    x3_ca1: { tags: 'eager to please, smiling at onlookers, satisfied, blush', zh: '一脸满足地冲着围观的人笑' },
    x4_b0: { tags: 'heart-shaped pupils, naughty face, smile, looking at viewer, blush', zh: '贱兮兮地冲镜头笑，迫不及待地露给他拍' },
    x4_b1: { tags: 'heart-shaped pupils, excited, smile, open mouth, looking at viewer, blush', zh: '眼睛里冒着爱心，兴奋得嘴都合不上，等着他动手' },
    x4_a0: { tags: 'heart-shaped pupils, begging, tongue out, drooling, looking at viewer, blush', zh: '伸着舌头冲镜头讨着要，一脸还想要' },
    x4_a1: { tags: 'heart-shaped pupils, satisfied, smile, drooling, looking at viewer, blush', zh: '爱心眼痴笑着，一脸满足' },
    x4_cb0: { tags: 'heart-shaped pupils, smiling at onlookers, naughty face, blush', zh: '咧着嘴冲围观的人贱笑，巴不得他们多看几眼' },
    x4_cb1: { tags: 'heart-shaped pupils, smiling at onlookers, excited, open mouth, blush', zh: '被一圈人看着，兴奋得眼睛里冒爱心，冲他们张着嘴笑' },
    x4_ca0: { tags: 'heart-shaped pupils, smiling at onlookers, tongue out, drooling, blush', zh: '冲着拍她的一圈人伸着舌头痴笑' },
    x4_ca1: { tags: 'heart-shaped pupils, smiling at onlookers, satisfied, drooling, blush', zh: '腿上流着也不擦，一脸满足地冲围观的人痴笑' },

    // 连载第 2 回起的头一张（darkforum-api.js 的 MEET_SHOTS）：她照约好的来了，知道他在拍，看着镜头。还没开干，用不着做爱时的脸。
    // 12-19 用户定：第 2 回低眉顺眼、红着脸；第 3 回冲着镜头笑；第 4 回以后贱兮兮地笑、迫不及待。每回两种，按这张构图挑（meetExprKey）。
    m2_0: { tags: 'submissive, shy, looking at viewer, blush', zh: '红着脸，低眉顺眼地抬眼看着镜头' },
    m2_1: { tags: 'submissive, nervous, looking at viewer, blush', zh: '红着脸，低眉顺眼地偷瞄着镜头' },
    m3_0: { tags: 'eager to please, smile, looking at viewer, blush', zh: '冲着镜头笑' },
    m3_1: { tags: 'eager to please, excited, smile, open mouth, looking at viewer, blush', zh: '冲着镜头笑开了' },
    m4_0: { tags: 'heart-shaped pupils, naughty face, smile, looking at viewer, blush', zh: '贱兮兮地冲着镜头笑，一脸迫不及待' },
    m4_1: { tags: 'heart-shaped pupils, excited, smile, open mouth, looking at viewer, blush', zh: '贱兮兮地笑着，兴奋得嘴都合不上，迫不及待' },
};
const MEET_POOLS = [null, null, ['m2_0', 'm2_1'], ['m3_0', 'm3_1'], ['m4_0', 'm4_1']];
/**
 * 连载第 round 回头一张（赴约时拍的）配哪种脸，返回 EXPR 的键；第 1 回（偷拍的，她没发觉）返回 ''。
 * 按构图编号挑、不用随机数：同一帖重画、重进都是同一张脸。
 */
export function meetExprKey(round = 1, shotId = '') {
    const n = Math.max(1, Math.floor(Number(round) || 1));
    const pool = MEET_POOLS[Math.min(4, n)];
    if (!pool) return '';
    // 字码加长度：现在这六种构图正好一半一种
    const id = String(shotId);
    let h = id.length;
    for (const ch of id) h += ch.charCodeAt(0);
    return pool[h % pool.length];
}
// 露出的照片按位置挑：事前那几张照 exprKeyAt 给的这一回第几种脸（0、1……）轮着挑，事后那几张"事后的脸"挑第 0 种、"收尾的脸"挑第 1 种。
// 照位置挑、不用随机：同一帖重画、重进都是同一张脸。
const EXPOSE_POOLS = [
    { before: ['x1_b0', 'x1_b1'], after: ['x1_a0', 'x1_a1'] },
    { before: ['x2_b0', 'x2_b1'], after: ['x2_a0', 'x2_a1'] },
    { before: ['x3_b0', 'x3_b1'], after: ['x3_a0', 'x3_a1'], crowdBefore: ['x3_cb0', 'x3_cb1'], crowdAfter: ['x3_ca0', 'x3_ca1'] },
    { before: ['x4_b0', 'x4_b1'], after: ['x4_a0', 'x4_a1'], crowdBefore: ['x4_cb0', 'x4_cb1'], crowdAfter: ['x4_ca0', 'x4_ca1'] },
];
// 当着一堆人露的（public indecency 不算：那几张是夜里人少的地方，他在旁边动手）
const CROWD = /(?<![a-z])(crowd|onlookers|people watching)(?![a-z])/;
// 在外面接着干的（exp_sex_*）：是在挨操，用做爱时的脸
const SEX = /(?<![a-z])(sex|vaginal|anal|fellatio)(?![a-z])/;

// 每一回：stages 是前戏、过程中的照顺序走（最后一个是收尾那张），after 是事后的（楼主回来更新带的也用它）。第 4 回以后都照第 4 回。
const ROUNDS = [
    { stages: ['disgust', 'annoyed', 'bite', 'moan', 'orgasm', 'ahegao'], after: 'dazed' },
    { stages: ['obey', 'obey_up', 'obey_bite', 'obey_moan', 'obey_orgasm', 'obey_ahegao'], after: 'obey_dazed' },
    { stages: ['please_smile', 'please_eyes', 'please_tongue', 'please_moan', 'please_orgasm', 'please_ahegao'], after: 'please_after' },
    { stages: ['fawn_grin', 'fawn_tongue', 'fawn_moan', 'fawn_moan', 'fawn_orgasm', 'fawn_ahegao'], after: 'fawn_after' },
];
/** 第 round 回（1 起）的表情底色：{ stages, after }。 */
export function roundFace(round = 1) {
    const n = Math.max(1, Math.floor(Number(round) || 1));
    return ROUNDS[Math.min(ROUNDS.length, n) - 1];
}

// 含着鸡巴的照片：嘴占着，表情落在眉眼上
const ORAL_EXPR = {
    disgust: { tags: 'disgust, frown, glaring', zh: '皱着眉，一脸嫌弃地含着' },
    annoyed: { tags: 'disgust, frown, glaring', zh: '皱着眉，一脸嫌弃地含着' },
    bite: { tags: 'tears, half-closed eyes, blush', zh: '含得眼泪都出来了' },
    moan: { tags: 'tears, half-closed eyes, blush', zh: '含得眼泪都出来了' },
    orgasm: { tags: 'rolling eyes, tears, drooling', zh: '翻着白眼，口水顺着嘴角往下淌' },
    ahegao: { tags: 'rolling eyes, tears, drooling', zh: '翻着白眼，口水顺着嘴角往下淌' },
    dazed: { tags: 'empty eyes, half-closed eyes, drooling', zh: '眼神发直' },
    obey: { tags: 'submissive, looking at viewer, blush', zh: '红着脸乖乖含着，抬眼望着他' },
    obey_up: { tags: 'submissive, looking at viewer, blush', zh: '红着脸乖乖含着，抬眼望着他' },
    obey_bite: { tags: 'submissive, looking at viewer, blush', zh: '红着脸乖乖含着，抬眼望着他' },
    obey_moan: { tags: 'submissive, tears, looking at viewer, blush', zh: '含得眼眶都湿了，还乖乖抬眼望着他' },
    obey_dazed: { tags: 'submissive, dazed, drooling, blush', zh: '含得眼神发直，还乖乖含着' },
    obey_orgasm: { tags: 'rolling eyes, tears, drooling', zh: '翻着白眼，口水顺着嘴角往下淌' },
    obey_ahegao: { tags: 'rolling eyes, tears, drooling', zh: '翻着白眼，口水顺着嘴角往下淌' },
    please_smile: { tags: 'eager to please, smile, looking at viewer, blush', zh: '一边含一边抬眼冲镜头笑' },
    please_eyes: { tags: 'eager to please, bedroom eyes, looking at viewer, blush', zh: '含着鸡巴冲镜头抛媚眼' },
    please_tongue: { tags: 'eager to please, smile, looking at viewer, blush', zh: '一边含一边抬眼冲镜头笑' },
    please_moan: { tags: 'eager to please, smile, looking at viewer, blush', zh: '一边含一边抬眼冲镜头笑' },
    please_orgasm: { tags: 'eager to please, rolling eyes, drooling', zh: '含得翻白眼了，眼角还是笑的' },
    please_ahegao: { tags: 'eager to please, rolling eyes, drooling', zh: '含得翻白眼了，眼角还是笑的' },
    please_after: { tags: 'eager to please, smile, looking at viewer, blush', zh: '一边舔一边抬眼冲镜头笑' },
    fawn_grin: { tags: 'heart-shaped pupils, looking at viewer, drooling, blush', zh: '含着鸡巴抬眼痴痴望着镜头，眼睛里冒爱心，口水往下淌' },
    fawn_tongue: { tags: 'heart-shaped pupils, looking at viewer, drooling, blush', zh: '含着鸡巴抬眼痴痴望着镜头，眼睛里冒爱心，口水往下淌' },
    fawn_moan: { tags: 'heart-shaped pupils, looking at viewer, drooling, blush', zh: '含着鸡巴抬眼痴痴望着镜头，眼睛里冒爱心，口水往下淌' },
    fawn_orgasm: { tags: 'heart-shaped pupils, rolling eyes, drooling', zh: '含得翻着白眼，眼睛里还是爱心，口水淌了一下巴' },
    fawn_ahegao: { tags: 'heart-shaped pupils, rolling eyes, drooling', zh: '含得翻着白眼，眼睛里还是爱心，口水淌了一下巴' },
    fawn_after: { tags: 'heart-shaped pupils, looking at viewer, drooling, blush', zh: '舔着鸡巴痴痴望着镜头，眼睛里冒爱心' },
};
// 眼睛被手、被鸡巴挡着的照片：只看得见嘴
const MOUTH_ZH = {
    disgust: '嘴抿得紧紧的，一脸不情愿', annoyed: '嘴抿得紧紧的，一脸不情愿', bite: '咬着嘴唇忍着不出声', moan: '张着嘴叫出了声',
    orgasm: '张着嘴仰着头', ahegao: '张着嘴，舌头都吐出来了', dazed: '嘴都合不上', tongue: '张着嘴伸着舌头',
    obey: '嘴唇软软地合着，脸红到耳根', obey_up: '嘴唇软软地合着，脸红到耳根', obey_bite: '红着脸轻轻咬着嘴唇', obey_moan: '张着嘴软软地叫', obey_dazed: '嘴半张着合不上，脸红红的',
    obey_orgasm: '张着嘴仰着头', obey_ahegao: '张着嘴，舌头都吐出来了',
    please_smile: '嘴角笑着翘起来', please_eyes: '抿着嘴笑', please_tongue: '笑着自己把舌头吐出来', please_moan: '张着嘴叫，嘴角还带着笑',
    please_orgasm: '张着嘴吐着舌头叫', please_ahegao: '张着嘴吐着舌头，嘴角是笑的', please_after: '嘴角笑着',
    fawn_grin: '咧着嘴贱兮兮地笑', fawn_tongue: '伸着舌头张着嘴等着，口水挂在下巴上', fawn_moan: '一边叫一边咧嘴笑，口水往下淌',
    fawn_orgasm: '舌头伸得老长，口水淌了一下巴，嘴角还咧着', fawn_ahegao: '舌头伸得老长，口水淌了一下巴，嘴角还咧着', fawn_after: '伸着舌头咧着嘴笑',
};
/**
 * 露出的照片（EXPOSE_SHOTS，带 when 的）配哪种脸：key 是 exprKeyAt 给这个位置的键，从它看出是第几回、排在第几个位置。
 * 在外面接着干的照片照常用做爱时的脸（事后那段的"事后的脸"换成这一回"叫"的那种：她又在挨操）。
 */
function exposeKey(shot, key) {
    const r = ROUND_OF_KEY[key];
    if (!r) return key;
    const { stages, after } = ROUNDS[r - 1];
    const idx = stages.indexOf(key);
    if (SEX.test(shot.tags)) return key === after ? stages[3] : key;
    const pools = EXPOSE_POOLS[r - 1];
    const crowd = CROWD.test(shot.tags);
    if (shot.when === 'after') {
        const pool = (crowd && pools.crowdAfter) || pools.after;
        const slot = key === after ? 0 : idx === stages.length - 1 ? 1 : Math.max(0, idx);
        return pool[slot % pool.length];
    }
    const pool = (crowd && pools.crowdBefore) || pools.before;
    return pool[Math.max(0, idx) % pool.length];
}
// 定死表情的照片（shot.fix）：定死的是哪一类脸照旧（翻白眼的还是翻白眼、吐舌头的还是吐舌头），
// 只把"失神""臊""翻白眼"换成这一回的那一种，带上这一回的底色——不然第 3、4 回收尾那张比耶翻白眼的跟头一回一模一样。
// 楼主回来更新带的照片（UPDATE_SHOTS）看得到脸的全是定死的，不这么换的话回数对它们不起作用。
// 回数：调用时传了就用传的；没传（pickShotSet 里那一行）就看这一张配的键是哪一回的（ROUND_OF_KEY）。
const ROUND_OF_KEY = {};
ROUNDS.forEach((r, i) => [...r.stages, r.after].forEach((k) => { if (!(k in ROUND_OF_KEY)) ROUND_OF_KEY[k] = i + 1; }));
const FIX_TINT = [
    null,
    null,
    { dazed: 'obey_dazed', shy: 'obey' },
    { dazed: 'please_after', shy: 'please_smile', ahegao: 'please_ahegao', tongue: 'please_tongue' },
    { dazed: 'fawn_after', shy: 'fawn_grin', ahegao: 'fawn_ahegao', tongue: 'fawn_tongue' },
];
const WHOLE_FACE = /(?<![a-z])(covering face|hands on own face|hand over face)(?![a-z])/;
// after fellatio（含完了、嘴空着）不算含着
const ORAL = /(?<![a-z])(?<!after )(fellatio|licking penis)(?![a-z])/;
const GAZE_TAG = /^(looking at viewer|looking down|looking away|bedroom eyes)$/;
/**
 * 给一张图配上表情：返回带 expr（表情 tag）、exprZh、zhFull（构图加表情的中文）的一份拷贝。
 * 看不到脸的（背对、脸埋着、整张脸被手捂着）不配；含着鸡巴的换成眉眼上的表情；眼睛被挡着的只说嘴。
 * 定死表情的（shot.fix）照定死的那一类，带上这一回的底色（FIX_TINT）；露出的照片（shot.when）不用做爱时才有的脸。
 * @param {number} [fixRound] 第几回（楼主回来更新那几张传）；不传就从 key 看是哪一回的
 */
export function withExpr(shot, key, fixRound = 0) {
    let k = shot.fix || key;
    const r = Math.floor(Number(fixRound) || ROUND_OF_KEY[key] || 1);
    const tint = shot.fix && r >= 2 ? FIX_TINT[Math.min(4, r)] : null;
    if (tint && tint[shot.fix]) k = tint[shot.fix];
    if (!shot.fix && shot.when && k) k = exposeKey(shot, k);
    const covered = shot.hide === 'hand' || shot.hide === 'penis';
    const oral = ORAL.test(shot.tags);
    const none = { ...shot, expr: '', exprZh: '', zhFull: shot.zh };
    if (!k || shot.hide === 'away' || WHOLE_FACE.test(shot.tags) || (oral && covered)) return none;
    const e = oral ? (ORAL_EXPR[k] || EXPR[k]) : EXPR[k];
    if (!e) return none;
    const zh = covered ? (MOUTH_ZH[k] || e.zh) : e.zh;
    // 眼睛挡着的：说眼神往哪看的词不要（画图那边会把眼睛画出来）；认底色的词留着，画图插件靠它写嘴
    const tags = covered ? e.tags.split(', ').filter(t => !GAZE_TAG.test(t)).join(', ') : e.tags;
    // 定死表情的构图，构图的中文里本来就写了这张脸：不再接一遍同一句
    return { ...shot, expr: tags, exprKey: k, exprZh: zh, zhFull: String(shot.zh).includes(zh) ? shot.zh : `${shot.zh}她${zh}。` };
}
/**
 * 一套图里第 i 张（不算头一张：第 1 回是偷拍的、第 2 回起是赴约时拍的，见 meetExprKey）配哪种表情，返回 EXPR 的键。
 * 照这一回的底色（roundFace）：最后一张是收尾的脸，事后那段是 after，前面的照位置在 stages 里走。
 * @param {number} i 在这套图里的位置（0 起，不算头一张）
 * @param {number} total 这套图的张数（不算头一张）
 * @param {number} midLen 事后之前的张数（事前露出、前戏、过程中；排在它们后面的是事后的、事后露出）
 * @param {number} [round] 同一个楼主跟她的第几回（1 起）
 */
export function exprKeyAt(i, total, midLen, round = 1) {
    const { stages, after } = roundFace(round);
    if (i === total - 1) return stages[stages.length - 1];
    if (i >= midLen) return after;
    return stages[Math.min(stages.length - 2, Math.round((i / Math.max(1, total - 1)) * (stages.length - 1)))];
}
/** 楼主回来更新带的照片配哪种表情（这一回事后的脸）。 */
export function updateExprKey(round = 1) {
    return roundFace(round).after;
}
/** 写帖子的模型看的那一句：这一套图里她的表情怎么走。round 同上。 */
export function exprLine(round = 1) {
    const n = Math.max(1, Math.floor(Number(round) || 1));
    const tail = '（每张是什么表情上面写了）';
    if (n === 1) return `她的脸色一张比一张垮：开头是一脸嫌弃、不情愿，中间咬着嘴唇忍，到后面被干得翻白眼吐舌头${tail}。配文和回复里可以拿这个前后对比说事。`;
    if (n === 2) return `这是第 2 回，照片里她已经不嫌弃了：眉头不皱，低眉顺眼地红着脸，抬眼乖乖看着他，咬着嘴唇由着他摆，到后面照样被干得翻白眼吐舌头${tail}。配文和回复里可以拿上一帖比：上回还一脸嫌弃，这回顺着他了。`;
    if (n === 3) return `这是第 3 回，照片里她在讨好他：看着镜头笑、抛媚眼、自己把舌头吐出来，挨操的时候也冲着镜头笑，到最后笑着翻白眼${tail}。配文和回复里可以拿前两帖比：头一回一脸嫌弃，上回低眉顺眼，这回主动讨好。`;
    return `这是第 ${n} 回，照片里她一脸痴相地巴结他：贱兮兮地笑、眼睛里冒着爱心、伸着舌头流着口水等着，到最后翻着白眼还咧着嘴笑${tail}。配文和回复里可以拿前几帖比：头一回还一脸嫌弃，现在成了这副样子。`;
}
