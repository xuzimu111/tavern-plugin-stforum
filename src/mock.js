/* 示例论坛：现代异能世界「零点论坛」。手写，前端开发用，也是以后生成内容的风格样本 */

// 论坛时间按 UTC 墙上时间存，格式化时用 getUTC*，和浏览器时区无关
const NOW = Date.UTC(2026, 10, 7, 23, 47);
const M = 60e3, H = 3600e3, D = 86400e3;
const ago = ms => NOW - ms;
const at = (y, mo, d, h = 20, mi = 0) => Date.UTC(y, mo - 1, d, h, mi);

/* 账号：persona 只给生成用，界面不显示 */
const ACCOUNTS = {
    me: { name: '零点用户_7c21', kind: 'user', level: 1, title: '新人', joined: ago(2 * D + 2 * H), stats: [1, 0, 3] },

    adeng: { name: '阿灯', kind: 'staff', level: 12, title: '站长', av: ['#3d4a5c', '灯'], sig: '有事找版主', joined: at(2019, 6, 3), stats: [41, 902, 5310], fame: 70,
        persona: { voice: '话少，句子短，不用感叹号', traits: '按规矩办事，偶尔冷幽默', active: '深夜' } },
    qin: { name: '老秦头', kind: 'staff', level: 11, title: '版主', av: ['#7a5c3d', '秦'], sig: '安全第一，钱第二', joined: at(2020, 1, 12), stats: [188, 3420, 9870], fame: 55,
        persona: { voice: '老派，叫人“小伙子”，爱用省略号……', traits: '护着新人，对乱接单很严', active: '晚上' } },
    mira: { name: 'Mira', kind: 'staff', level: 9, title: '版主', av: ['#c2648f', 'M'], sig: '新人有问题私信我～', joined: at(2022, 9, 20), stats: [96, 4102, 12203], fame: 50,
        persona: { voice: '打字快，爱用～，重点加粗', traits: '热心，操心新人', active: '傍晚到半夜' } },
    helper: { name: '零点小助手', kind: 'system', level: 0, title: '系统', av: ['#537ec5', '', 'robot'], joined: at(2019, 6, 3) },
    tejuban: { name: '特事局澜城办', kind: 'official', level: 0, verified: true, av: ['#1f4e8c', '', 'shield-halved'], joined: at(2023, 7, 1), stats: [4, 11, 2033],
        persona: { voice: '官方口吻，措辞严谨', traits: '几乎不出现', active: '工作日白天' } },

    baiya: { name: '白鸦', kind: 'resident', level: 10, title: '风云榜·一', av: ['#2b2b2b', '鸦'], joined: at(2019, 8, 9), stats: [3, 27, 8820], fame: 98, tasksDone: 2,
        persona: { voice: '极简，一句话，不用标点', traits: '不社交，只回关键问题', active: '不定' } },
    yushi: { name: '雨师', kind: 'resident', level: 10, title: '风云榜·二', av: ['#4a8fb8', '雨'], sig: '不接私活', joined: at(2021, 2, 14), stats: [22, 640, 7410], fame: 85, tasksDone: 7,
        persona: { voice: '干练，句号结尾，能写长技术帖', traits: '看不惯乱来的人，会直接怼', active: '凌晨' } },
    kk: { name: 'kk1029', kind: 'resident', level: 8, av: ['#3c3c48', 'K'], sig: '接单前先看置顶', joined: at(2022, 3, 2), stats: [31, 5230, 9120], fame: 61, tasksDone: 5,
        persona: { voice: '毒舌，短句，用两个空格代替标点', traits: '嘴硬心软，会给有用的建议，爱替接单的人抬价', active: '全天' } },
    mirror: { name: 'Mirror_07', kind: 'resident', level: 6, av: ['#8a6bb0', '镜'], sig: '镜子里的不一定是你', joined: at(2024, 4, 11), stats: [19, 1320, 7055], fame: 58, tasksDone: 3,
        persona: { voice: '冷静，喜欢分条 1. 2. 3.，用词克制', traits: '分析型，提醒别人别乱推测', active: '晚上' } },
    zhuanjia: { name: '退休阴阳师', kind: 'resident', level: 8, av: ['#7d6a52', '阴'], sig: '心诚则灵', joined: at(2021, 10, 2), stats: [9, 1450, 5820], fame: 47,
        persona: { voice: '老人家口吻，自称“老朽”，爱用省略号', traits: '懂行，说话直，有点迷信', active: '清早和深夜' } },
    liu: { name: '夜班保安老刘', kind: 'resident', level: 7, av: ['#6b8f4e', '刘'], sig: '值夜班的，晚上都在', joined: at(2023, 11, 20), stats: [12, 1890, 6650], fame: 35,
        persona: { voice: '中年大叔，长句不分段，爱“哈哈哈哈”，偶有错别字', traits: '和善，爱讲故事', active: '凌晨值班时' } },
    fox: { name: '狐狸不吃葡萄', kind: 'resident', level: 6, av: ['#c46a3c', '狐'], sig: '理性讨论', joined: at(2023, 9, 14), stats: [11, 1770, 3360], fame: 30,
        persona: { voice: '理性，爱引前情和数据，偶尔刻薄', traits: '记性好，能把几件事串起来', active: '晚上' } },
    xiudeng: { name: '东区修灯的', kind: 'resident', level: 7, av: ['#b8913c', '修'], sig: '东区老电工', joined: at(2023, 4, 8), stats: [15, 2040, 3980], fame: 22,
        persona: { voice: '东区本地人，口语化，“我跟你说”', traits: '热心，情报多，胆子不大', active: '晚上' } },
    bbq: { name: '南门烧烤摊', kind: 'resident', level: 5, title: '认证商家', av: ['#c47a4a', '烤'], sig: '南门大街过天桥第三家', joined: at(2024, 9, 1), stats: [64, 980, 2110], fame: 20,
        persona: { voice: '热情，“兄弟们”，爱用🔥，三句不离烧烤', traits: '仗义，会收留人', active: '晚上到凌晨' } },
    xiangcai: { name: '不吃香菜的鬼', kind: 'resident', level: 6, av: ['#5a9c5a', '鬼'], sig: '香菜是另一种异常', joined: at(2024, 2, 3), stats: [8, 3302, 4400], fame: 18,
        persona: { voice: '冷笑话，接梗，句尾爱加（逃', traits: '活跃气氛，偶尔玩脱被版主删', active: '全天' } },
    shechu: { name: '一只路过的社畜', kind: 'resident', level: 5, sig: '。', joined: at(2024, 12, 9), stats: [2, 1104, 1690],
        persona: { voice: '句号党，每句都用句号，很短', traits: '疲惫，冷静，看得透', active: '晚上十点以后' } },
    xzh: { name: 'xzh2333', kind: 'resident', level: 4, av: ['#4f9d8f', 'x'], sig: '澜大在读，期末周勿扰', joined: at(2025, 9, 13), stats: [27, 766, 1350], fame: 12,
        persona: { voice: '大学生，玩梗，“笑死”“233”', traits: '好奇心重，爱开投票帖', active: '半夜' } },
    lingganggu: { name: '灵感菇', kind: 'resident', level: 4, av: ['#d98a5b', '菇'], sig: '菇菇今天也在努力 (๑•̀ㅂ•́)و✧', joined: at(2025, 10, 22), stats: [2, 870, 1640],
        persona: { voice: '可爱向，自称“菇菇”，爱用颜文字', traits: '温和，常安慰人', active: '晚上' } },
    juli: { name: '局里有人', kind: 'resident', level: 4, av: ['#4a4a4a', '局'], sig: '懂的都懂', joined: at(2025, 6, 20), stats: [6, 690, 510],
        persona: { voice: '神秘兮兮，“懂的都懂”“不方便说”', traits: '自称内部人士，常被怀疑吹牛', active: '不定' } },
    baiban: { name: '白板也想变强', kind: 'resident', level: 3, av: ['#a58a3c', '白'], sig: '常人，在学习', joined: at(2026, 4, 21), stats: [3, 410, 220],
        persona: { voice: '常人，爱说“好羡慕”，问题多', traits: '积极，单纯', active: '晚上' } },
    wuming: { name: '今天也没醒', kind: 'resident', level: 3, av: ['#8c8c99', '醒'], sig: '摆烂中', joined: at(2026, 1, 11), stats: [1, 530, 120],
        persona: { voice: '摆烂，纯水', traits: '', active: '深夜' } },
    sleepless: { name: '失眠第七年', kind: 'resident', level: 4, av: ['#3f5f7f', '眠'], joined: at(2025, 3, 30), stats: [7, 450, 600],
        persona: { voice: '低沉，凌晨活跃', traits: '', active: '凌晨' } },
    shenqing: { name: '澜城第一深情', kind: 'resident', level: 2, av: ['#d0566a', '情'], sig: '我一定会成为风云榜第一！！！', joined: ago(10 * D), stats: [4, 88, 40],
        persona: { voice: '中二，每句都带“！！！”', traits: '冲动，想证明自己', active: '晚上' } },
    cat: { name: '没有名字的猫', kind: 'character', charRef: '（卡内角色占位）', level: 5, av: ['#555b66', '猫'], joined: at(2025, 2, 1), stats: [0, 140, 980],
        persona: { voice: '很短，话说一半', traits: '知道一些别人不知道的事', active: '深夜' } },

    fu: { name: '画符的小周', kind: 'resident', level: 3, av: ['#c9a227', '符'], sig: '手绘符纸，私信', joined: ago(12 * D), stats: [3, 40, 12],
        persona: { voice: '有点急，爱辩解', traits: '急于证明自己', active: '下午' } },
    jiang: { name: '江边的风', kind: 'resident', level: 1, title: '新人', joined: ago(4 * D), stats: [1, 21, 45],
        persona: { voice: '慌，礼貌，爱用“！！”和“谢谢”', traits: '新人', active: '深夜' } },
    nanqu: { name: '南区冰箱', kind: 'resident', level: 1, title: '新人', av: ['#5aa0c8', '冰'], joined: ago(9 * D), stats: [1, 30, 60],
        persona: { voice: '憨，实诚，“哈哈”', traits: '新人', active: '晚上' } },
    liangliang: { name: '亮亮不亮', kind: 'resident', level: 3, av: ['#a0a03c', '亮'], joined: ago(150 * D), stats: [2, 120, 90] },
    xiaolu: { name: '小鹿今天也迷路', kind: 'resident', level: 2, av: ['#b07a5a', '鹿'], joined: ago(40 * D), stats: [2, 60, 70] },
    momo: { name: '默默不是陌陌', kind: 'resident', level: 3, joined: ago(260 * D), stats: [1, 77, 40] },
    wenwen: { name: '问问不行吗', kind: 'passer', level: 1, joined: ago(3 * D), stats: [1, 14, 33] },
    chen: { name: '陈阿姨的孙子', kind: 'passer', level: 1, joined: ago(5 * D), stats: [1, 12, 30] },
    wang: { name: '桂园物业小王', kind: 'passer', level: 1, joined: ago(6 * D), stats: [1, 9, 52] },
    fangdong: { name: '老街房东', kind: 'passer', level: 1, joined: ago(30 * D), stats: [1, 5, 20] },
    ad: { name: '澜城高端代办', kind: 'passer', level: 1, banned: true, joined: ago(3 * D), stats: [0, 6, 0] },

    p1: { name: '零点用户_3be1d', kind: 'passer', level: 1, joined: ago(20 * D) },
    p2: { name: '爱吃饼的', kind: 'passer', level: 2, av: ['#b5835a', '饼'], joined: ago(90 * D) },
    p3: { name: '隔壁老王的王', kind: 'passer', level: 2, joined: ago(130 * D) },
    p4: { name: 'sunny0421', kind: 'passer', level: 3, av: ['#e0a030', 's'], joined: ago(300 * D) },
    p5: { name: '今天不加班', kind: 'passer', level: 3, joined: ago(210 * D) },
    p6: { name: '零点用户_c0f88', kind: 'passer', level: 1, joined: ago(15 * D) },
    p7: { name: '零点用户_5f3a2', kind: 'passer', level: 1, joined: ago(8 * D) },
    p8: { name: '零点用户_a91c0', kind: 'passer', level: 2, joined: ago(70 * D) },
    p9: { name: '零点用户_e2d07', kind: 'passer', level: 1, joined: ago(11 * D) },
};

const BOARDS = [
    { id: 'announce', kind: 'announce', stats: { today: 0, threads: 38, posts: 412 }, color: '#cf1322', name: '站务公告', icon: 'bullhorn', desc: '版规、公示、站务通知', mods: ['adeng'], staffOnly: true },
    { id: 'chat', kind: 'chat', stats: { today: 46, threads: 1204, posts: 38920 }, color: '#1677ff', name: '综合闲聊', icon: 'mug-hot', desc: '什么都能聊，别太离谱', mods: ['adeng'] },
    { id: 'newbie', kind: 'newbie', stats: { today: 21, threads: 688, posts: 9315 }, color: '#389e0d', name: '新人报到', icon: 'seedling', desc: '刚醒的、刚来的，先来这里', mods: ['mira'] },
    { id: 'intel', kind: 'news', stats: { today: 33, threads: 902, posts: 27404 }, color: '#722ed1', name: '异闻速报', icon: 'eye', desc: '目击、传闻、异常点', mods: ['mira'] },
    { id: 'tasks', kind: 'task', stats: { today: 9, threads: 371, posts: 6622 }, color: '#d46b08', name: '委托大厅', icon: 'scroll', desc: '发单、接单、结单', mods: ['qin'], minDays: 7 },
    { id: 'market', kind: 'trade', stats: { today: 19, threads: 209, posts: 3180 }, color: '#08979c', name: '交易区', icon: 'scale-balanced', desc: '出、收、避雷', mods: ['qin'], minDays: 7 },
];

/* 帖子。floors：[作者, 发帖后多久, 内容, 选项]；选项 subs：[作者, 发帖后多久, 内容, 回复谁] */
const THREADS = [
    {
        id: 'rules', board: 'announce', title: '【必读】零点论坛版规（2026.9 修订）', author: 'adeng', at: at(2026, 9, 2, 1, 10),
        pinned: 2, locked: true, views: 20311, replies: 0, likes: 812, heat: 10,
        op: `新来的先看完再发帖。看完了还犯的，别怪我。

一、本站对外是都市传说爱好者论坛，对内是什么你们心里有数。站外不要提站内的事，站内不要发能定位到个人的信息（真名、住址、单位、车牌）。
二、不讨论、不交易任何能伤人的东西。问怎么用能力害人的，直接封。
三、委托只能在委托大厅发，规矩看置顶。私下交易出了事，站里不管。
四、不要冒充特事局。真是局里的，也请低调。
五、新人前七天不能发委托、不能进交易区，先在新人报到混个脸熟。
六、吵架可以，人身攻击不行。开地图炮的删帖禁言三天起。
七、发帖前先搜一下。同一个问题问第十遍，版主会很累。

有问题私信版主，别私信我，我一般不看。`,
    },
    {
        id: 'taskrule', board: 'tasks', title: '委托大厅发单 / 接单须知（必看）', author: 'qin', at: at(2026, 3, 10, 22, 5),
        pinned: 1, locked: true, views: 9876, replies: 0, likes: 420, heat: 8,
        op: `发单的：
1. 标题写清楚地点（写到区就行）、时间、报酬。“面议”可以，别写“好处少不了”这种话……
2. 能说的情况都说，别藏着。藏着掖着，接单的人出了事，账算你头上。
3. 定金走站里的担保，别私下转。

接单的：
1. 先看自己几斤几两。论坛评级是参考，不是保命符。
2. 接了单在帖子里留个言，别光私信。万一人联系不上了，大家好知道去哪找……
3. C级以上的单子，新人别一个人去。

纠纷找我。`,
    },
    {
        id: 'textile', board: 'intel', title: '东区旧纺织厂那边最近是不是又不太平', author: 'xiudeng', at: ago(2 * D + 3 * H),
        views: 4120, replies: 87, likes: 63, heat: 96, last: [ago(18 * M), 'p6'],
        op: `我跟你说，我家就住纺织厂后面那片老楼，这几天晚上一过十二点，厂里那根大烟囱就有灯。
那厂子都废了七八年了，电早就掐了，哪来的灯？
前天晚上我起来上厕所，往窗外看了一眼，烟囱顶上站着个人，一动不动的，站了得有十几分钟。我眼神是不太好，但我确定那是个人形。
今天下午路过，厂门口多了两辆白色面包车，没牌子的那种。
有没有住附近的兄弟，是不是又出事了？上回闹成那样，我是真不想再来一次了`,
        floors: [
            ['xiangcai', 6 * M, '沙发  烟囱上站人这个不是去年就传过吗', { subs: [
                ['xiudeng', 9 * M, '去年那是谣言，这次我亲眼看的'],
                ['xiangcai', 12 * M, '亲眼看的也可能是你眼花（逃', 'xiudeng'],
            ] }],
            ['p2', 9 * M, '前排'],
            ['kk', 15 * M, '白色面包车没牌  那是局里的车  别凑近', { likes: 21, subTotal: 9, subs: [
                ['juli', 20 * M, '不一定，局里出外勤现在都用黑色的了'],
                ['kk', 22 * M, '你又知道了', 'juli'],
                ['juli', 25 * M, '懂的都懂', 'kk'],
                ['p3', 31 * M, '笑死，每次都是懂的都懂'],
            ] }],
            ['zhuanjia', 40 * M, '纺织厂那块地，早年是乱葬岗填起来的。老一辈都知道……烟囱又高，聚阴。\n上回的事，就是有人半夜进去拍视频引出来的。\n楼主住得近，晚上窗帘拉上，门口放一碗清水，三天一换。', { likes: 30, subs: [
                ['xzh', 1 * H, '清水有用吗大师'],
                ['zhuanjia', 2 * H, '心诚则灵', 'xzh'],
            ] }],
            ['bbq', 52 * M, '', { deleted: 'mod' }],
            ['shechu', 70 * M, '上回是哪回。新来的，求科普。', { subs: [
                ['xiudeng', 75 * M, '前年夏天，厂里一下没了三个夜跑的，后来说是煤气泄漏。你信吗', 'shechu'],
                ['shechu', 80 * M, '不信。', 'xiudeng'],
                ['mirror', 95 * M, '不是煤气，是第一次大规模回响事件，局里后来封了两个月。具体的别在这说了'],
            ] }],
            ['mirror', 2 * H, `说几个我知道的，供参考：
1. 烟囱有光，不一定是异常，也可能是有人在里面布东西（灯是为了照明，不是现象本身）
2. 无牌白车目前看是官方，民间队伍不会这么明目张胆停在门口
3. 楼主看到的人形站十几分钟不动，这个比较麻烦。如果是活人，那他在等什么；如果不是，那它在看什么

建议附近的朋友这几天晚上别往那个方向看。`, { likes: 64, subTotal: 6, subs: [
                ['xiudeng', 2 * H + 5 * M, '你别说了，我今晚不敢看窗户了'],
                ['xiangcai', 2 * H + 9 * M, '第三条给我看麻了'],
                ['kk', 2 * H + 20 * M, '第三条说得对', 'mirror'],
            ] }],
            ['p4', 140 * M, '东区人瑟瑟发抖'],
            ['bbq', 3 * H, '东区的兄弟晚上饿了别出门，南门烧烤可以送到东区，满100免配送费，晚上不打烊🔥', { subTotal: 7, subs: [
                ['kk', 3 * H + 4 * M, '你是真敢啊'],
                ['bbq', 3 * H + 6 * M, '兄弟们要吃饭的嘛', 'kk'],
                ['xiangcai', 3 * H + 11 * M, '老板，烟囱上那位要不要也送一份'],
            ] }],
            ['juli', 5 * H, '我只能说，这次不是小事。局里调了外地的人过来', { subs: [
                ['p5', 5 * H + 10 * M, '来源？'],
                ['juli', 5 * H + 30 * M, '不方便说', 'p5'],
                ['kk', 5 * H + 32 * M, '每次都不方便说'],
            ] }],
            ['shenqing', 5 * H + 30 * M, '我去看看！！！我能力刚稳定，正好练练手！！！', { subs: [
                ['qin', 5 * H + 41 * M, '小伙子，别去。', 'shenqing'],
                ['mira', 5 * H + 44 * M, '新人不要去！！！**有官方在场的地方不要靠近**，被当成相关人员带走做笔录的不是一个两个了'],
                ['shenqing', 5 * H + 50 * M, '好吧……'],
            ] }],
            ['wuming', 6 * H, '看完了，睡了，明天还要上班'],
            ['p1', 10 * H, '我也住附近，今天傍晚确实听见厂里有声音，像是很多人一起在念什么东西，但是很小声', { subTotal: 11, subs: [
                ['xiudeng', 10 * H + 3 * M, '对对对！我前天也听见了，我以为是我耳鸣'],
                ['mirror', 10 * H + 20 * M, '念的是什么能听清吗'],
                ['p1', 10 * H + 25 * M, '听不清，像是数字？', 'mirror'],
            ] }],
            ['baiban', 11 * H, '好羡慕你们能看到这些，我是常人什么都感觉不到', { subs: [
                ['xiangcai', 11 * H + 2 * M, '感觉不到才是福气'],
                ['shechu', 11 * H + 40 * M, '同意楼上。'],
            ] }],
            ['yushi', 14 * H, '纺织厂这事别碰。已经有人接了。', { likes: 156, subTotal: 23, subs: [
                ['xiudeng', 14 * H + 1 * M, '雨师大佬！！是官方接了还是民间接了'],
                ['kk', 14 * H + 3 * M, '雨师出来说话了  那就是真有事'],
                ['p2', 14 * H + 6 * M, '大佬都这么说了，散了散了'],
                ['juli', 14 * H + 9 * M, '我就说吧'],
            ] }],
            ['lingganggu', 15 * H, '菇菇默默路过，东区的朋友们注意安全哦 (｡•́︿•̀｡)'],
            ['kk', 16 * H, '楼上说已经有人接了的  我比较好奇是谁接的  这单站里没挂', { subs: [
                ['yushi', 16 * H + 30 * M, '不是站里的单。', 'kk'],
            ] }],
            ['xzh', 17 * H, '所以到底是谁站在烟囱上，有没有住附近的去拍一张', { subs: [
                ['mira', 17 * H + 2 * M, '不许去拍！！'],
            ] }],
            ['fox', 20 * H, '前几楼说“念数字”的，让我想起上个月南区那件事。也是先听见数数，后来那栋楼的人搬走了一半。不知道有没有关系。', { likes: 18, subs: [
                ['mirror', 20 * H + 15 * M, '有可能有关系。新人报到那边今天也有一个帖子说听见墙里有人数数', 'fox'],
                ['fox', 20 * H + 18 * M, '看到了，那个帖子我也回了', 'mirror'],
            ] }],
            ['p6', 22 * H, '蹲后续'],
            ['xiudeng', 26 * H, '更新一下：今天晚上烟囱没灯了。白车也走了一辆。\n但是厂门口贴了封条，写的是“危房改造 禁止入内”。\n[图:厂门口铁门上贴着两张封条，路灯很暗，门缝里黑乎乎的]', { likes: 41, subs: [
                ['xiangcai', 26 * H + 4 * M, '危房改造，经典'],
                ['kk', 26 * H + 10 * M, '封条一贴  说明里面的东西还在'],
            ] }],
            ['shechu', 27 * H, '封条是贴给常人看的。'],
            ['ad', 28 * H, '', { hidden: true }],
            ['zhuanjia', 30 * H, '楼主那碗清水，换了没有', { subs: [
                ['xiudeng', 30 * H + 12 * M, '换了换了，大师我今天换了两次', 'zhuanjia'],
                ['zhuanjia', 31 * H, '一次就够了……', 'xiudeng'],
            ] }],
            ['cat', 33 * H, '烟囱上的那个，不是在看东区。', { likes: 37, subTotal: 14, subs: [
                ['xiudeng', 33 * H + 2 * M, '？？那是在看哪'],
                ['xiangcai', 33 * H + 5 * M, '楼上说话说一半'],
                ['p4', 33 * H + 9 * M, '我鸡皮疙瘩起来了'],
            ] }],
        ],
    },
    {
        id: 'count', board: 'newbie', title: '求助：醒了三天，晚上总听见墙里有人数数，正常吗', author: 'jiang', at: ago(1 * D + 19 * H),
        tags: ['求助'], views: 2290, replies: 34, likes: 12, heat: 88, last: [ago(6 * M), 'mira'],
        op: `如题，我三天前发烧到39度，退烧以后就能看见一些以前看不见的东西了。版主的帖子看了，应该是醒了。
现在的问题是，每天晚上一点多，卧室那面墙里面就有人在数数。从一开始数，数得很慢，大概一秒一个。我数过，最多数到过四十七，然后就停了。
我住的是老小区六楼，墙那边是隔壁，但隔壁我问过房东，空了快一年了。
想问问：
1. 这个是正常的吗？是不是每个刚醒的人都会这样
2. 要不要搬
3. 它数到多少会怎么样

一个人住，有点慌。坐标南区。`,
        floors: [
            ['mira', 8 * M, `别慌～先回答你：
1. 刚醒的时候感知会特别敏感，听见一些“声音”很常见，**大部分都是无害的残响**
2. 先别急着搬，搬了不一定就没了
3. 数数这个……我不太确定。你先记录一下每天数到多少，发上来

还有，**不要回应它**，不要跟着数，不要敲墙`, { likes: 38, subs: [
                ['jiang', 15 * M, '好的好的谢谢版主！不回应，记住了', 'mira'],
                ['mira', 17 * M, '有事随时私信我', 'jiang'],
            ] }],
            ['kk', 12 * M, '南区  数数  又来了', { subs: [
                ['jiang', 16 * M, '又来了是什么意思？？', 'kk'],
                ['kk', 30 * M, '你去翻翻上个月的帖子', 'jiang'],
            ] }],
            ['xiangcai', 20 * M, '它数到一百就会说：“好了没，我要来找你了”', { subs: [
                ['jiang', 21 * M, '…………'],
                ['mira', 25 * M, '删了！别吓新人', 'xiangcai'],
                ['xiangcai', 26 * M, '错了错了'],
                ['p2', 40 * M, '笑死但是不敢笑'],
            ] }],
            ['fox', 35 * M, '上个月南区有一栋楼也是这样，先是有人听见数数，后来查出来是那栋楼底下有个东西在“点名”。数到的数字，是它数到的人数。\n楼主你那栋楼大概住了多少人？', { likes: 27, subTotal: 8, subs: [
                ['jiang', 41 * M, '我不知道……我们这栋一个单元十二户，三个单元，满打满算可能七八十个人？', 'fox'],
                ['fox', 44 * M, '那还好，它数到四十七就停，说明还没数完', 'jiang'],
                ['jiang', 45 * M, '你这么说我更慌了！！', 'fox'],
                ['mirror', 1 * H + 10 * M, '这个推测有点吓人了，没有证据别乱说', 'fox'],
            ] }],
            ['wuming', 40 * M, '前排'],
            ['zhuanjia', 1 * H, '楼主，墙上贴一张黄纸，什么都不用写，贴在声音最大的地方。老办法，不保证有用，但也不会坏事。'],
            ['jiang', 22 * H, '回复一下大家，刚才按版主说的记录了：一点十二分开始，数到四十九停了。\n比前天多了两个。', { subs: [
                ['mira', 22 * H + 30 * M, '收到。你白天能不能去隔壁门口看看，别进去，就看看', 'jiang'],
                ['jiang', 22 * H + 35 * M, '好，我下午去', 'mira'],
            ] }],
            ['shechu', 22 * H + 10 * M, '每天加两个。一个月就加满了。', { subs: [
                ['jiang', 22 * H + 12 * M, '什么加满了', 'shechu'],
                ['shechu', 22 * H + 50 * M, '我瞎说的。别理我。', 'jiang'],
            ] }],
            ['p3', 23 * H, '楼主坚强'],
            ['jiang', 33 * H, '我去看了！！隔壁门口的地垫上，有一圈很浅的脚印，绕着门口走了好多圈。但是房东说一年没人住了。\n我现在在网吧，不敢回家了', { likes: 9, subTotal: 6, subs: [
                ['kk', 33 * H + 5 * M, '别在网吧过夜  去人多的地方'],
                ['bbq', 33 * H + 9 * M, '兄弟来南门，店里有空位坐一晚上，不收钱'],
                ['jiang', 33 * H + 10 * M, '谢谢老板！！！', 'bbq'],
                ['xiangcai', 33 * H + 12 * M, '老板难得说句人话'],
                ['bbq', 33 * H + 15 * M, '？我一直说人话', 'xiangcai'],
            ] }],
            ['mira', 33 * H + 20 * M, '楼主，这个情况已经不是新人帖能解决的了。我建议你去委托大厅发个单，或者我帮你联系老秦。**今晚不要回去**'],
            ['qin', 34 * H, '我看了。小伙子明天把地址私信我。别在帖子里发。', { likes: 19 }],
            ['jiang', 34 * H + 5 * M, '好的秦叔！'],
            ['p1', 35 * H, '后续呢后续呢'],
            ['mirror', 36 * H, '提一句：它是从一开始数的，数的是“个数”。如果中间跳过了某个数，那个数可能就是你。楼主记录的时候留意一下有没有跳数。', { likes: 45, subTotal: 12, subs: [
                ['jiang', 36 * H + 20 * M, '我回想了一下……好像确实每次都没有数到“十三”', 'mirror'],
                ['fox', 36 * H + 21 * M, '……'],
                ['xiudeng', 36 * H + 23 * M, '我靠'],
                ['mira', 36 * H + 25 * M, '你别回去了，今晚就去南门', 'jiang'],
            ] }],
        ],
    },
    {
        id: 'patrol', board: 'tasks', title: '【委托】城西老小区夜间巡查 三晚 报酬面议', author: 'wang', at: ago(1 * D + 5 * H),
        tags: ['委托'], task: 'tk_patrol', views: 1190, replies: 14, likes: 6, heat: 64, last: [ago(1 * H), 'xiangcai'],
        op: `各位好，我是城西桂园小区物业的，姓王。
小区最近一个月晚上一直有业主投诉，说凌晨两三点楼道里有人走来走去，敲门，但是开门没人。监控我们看过了，什么都没拍到，但是声控灯会一层一层亮上去。
我们经理不信这些，是我自己私下发的帖子，钱是我和几个业主凑的。

需求：
- 连续三晚，凌晨一点到四点，在小区里巡查
- 查清楚是什么，能处理就处理
- 报酬：一晚一千五，处理掉另加，可以面议

我不太懂你们这行的规矩，如果哪里说得不对请指出，谢谢。`,
        floors: [
            ['qin', 30 * M, '已核实发帖人身份。可以接。', { subs: [['wang', 40 * M, '谢谢秦师傅', 'qin']] }],
            ['kk', 50 * M, '声控灯一层层亮  没拍到人  这个价给低了', { subTotal: 5, subs: [
                ['wang', 55 * M, '您觉得多少合适？我们可以再凑凑', 'kk'],
                ['kk', 58 * M, '一晚两千五', 'wang'],
                ['wang', 1 * H, '好的，我去跟业主们商量一下', 'kk'],
                ['xiangcai', 1 * H + 5 * M, 'kk又在抬价了'],
            ] }],
            ['p4', 80 * M, '桂园？我外婆住那，难怪她说最近晚上老有人敲门', { subs: [['wang', 85 * M, '您外婆是几栋的？方便的话私信我', 'p4']] }],
            ['shenqing', 2 * H, '我接！！！我能力是夜视！！！正好！！！', { subs: [
                ['qin', 2 * H + 10 * M, '你不行。', 'shenqing'],
                ['shenqing', 2 * H + 11 * M, '为什么！！！', 'qin'],
                ['mira', 2 * H + 20 * M, '你刚过七天……C级的单子不建议一个人去', 'shenqing'],
                ['shenqing', 2 * H + 22 * M, '那我找人一起！！'],
            ] }],
            ['mirror', 3 * H, '楼主问一下，敲门的声音是在门的什么高度？业主有没有说过', { subs: [
                ['wang', 3 * H + 40 * M, '我问了一下，有个业主说声音很低，像是在门的下半部分', 'mirror'],
                ['mirror', 3 * H + 45 * M, '明白了，谢谢', 'wang'],
            ] }],
            ['wang', 20 * H, '跟业主们商量好了，一晚两千五，处理掉另加五千。有意向的朋友请在楼里留言，我会私信联系。', { likes: 4 }],
            ['kk', 21 * H, '留个言  明晚可以', { subs: [['wang', 21 * H + 10 * M, '好的，已私信', 'kk']] }],
            ['p6', 22 * H, '门的下半部分……是小孩吗', { subs: [
                ['mirror', 22 * H + 30 * M, '不一定是小孩。也可能是在爬。', 'p6'],
                ['p6', 22 * H + 33 * M, '我不该问的'],
            ] }],
        ],
    },
    {
        id: 'fu', board: 'market', title: '出几张旧符纸，自己画的，效果自测', author: 'fu', at: ago(3 * D + 2 * H),
        tags: ['出'], views: 870, replies: 9, likes: 2, heat: 30, last: [ago(1 * D + 20 * H), 'fu'],
        op: `出几张自己画的符，平安符和镇宅符，跟我师父学了两年。
平安符 88 一张，镇宅符 188 一张，量大可以便宜。
效果的话我自己家用着挺好的，以前晚上总做噩梦，贴了以后就没有了。
[图:三张黄符纸摆在木桌上，朱砂画的符文，旁边放着一支毛笔]
有需要的私聊`,
        floors: [
            ['kk', 20 * M, '你师父是谁', { subs: [
                ['fu', 25 * M, '说了你们也不认识', 'kk'],
                ['kk', 26 * M, '那就是没有', 'fu'],
            ] }],
            ['zhuanjia', 1 * H, '第一张的笔顺不对。镇宅符最后一笔是收，你这个是放出去的。\n不是骗子，但是学艺不精，买的人自己掂量。', { likes: 33, subs: [
                ['fu', 1 * H + 10 * M, '我师父就是这么教的……', 'zhuanjia'],
                ['zhuanjia', 1 * H + 30 * M, '那你师父也学艺不精', 'fu'],
            ] }],
            ['xiangcai', 1 * H + 20 * M, '188能镇宅，那我家房贷谁来镇'],
            ['fox', 2 * H, '交易区新人不是不能发帖吗？楼主注册多久了', { subs: [
                ['fu', 2 * H + 3 * M, '我注册九天了', 'fox'],
                ['fox', 2 * H + 6 * M, '好的，那没事', 'fu'],
            ] }],
            ['baiban', 3 * H, '常人能用吗？我想买一张平安符', { subs: [
                ['fu', 3 * H + 1 * M, '能用能用！私信你', 'baiban'],
                ['kk', 3 * H + 8 * M, '你确定要买一张笔顺不对的符', 'baiban'],
                ['baiban', 3 * H + 15 * M, '……我再想想'],
            ] }],
            ['fu', 4 * H, '我没有骗人！大家可以先买一张试试，不好用退钱'],
            ['mirror', 5 * H, '楼主别急。笔顺的事可以私下请教一下退休阴阳师，他说话直，但是懂。基础练好了再卖，口碑比什么都重要。', { likes: 12, subs: [['fu', 5 * H + 30 * M, '好的……谢谢', 'mirror']] }],
            ['p2', 8 * H, '88一张有点贵了吧'],
            ['fu', 1 * D + 6 * H, '统一降价：平安符50，镇宅符100'],
        ],
    },
    {
        id: 'poll', board: 'chat', title: '【投票】你们是几岁醒的', author: 'xzh', at: ago(5 * D + 4 * H),
        tags: ['投票'], views: 6630, replies: 112, likes: 88, heat: 70, last: [ago(2 * H), 'p4'],
        poll: { options: [['12岁以下', 31], ['13–18岁', 142], ['19–25岁', 208], ['26–35岁', 96], ['35岁以上', 27], ['还没醒，来看看', 85]] },
        op: `好奇大家觉醒的年龄分布，顺便看看站里大概都是什么年龄段的人
我先来，我是大二醒的，19岁，期末考试前一天晚上，突然能听见室友在想什么（然后他在想挂科了怎么办，一点都不想听`,
        floors: [
            ['shechu', 30 * M, '28。加班到凌晨三点那天醒的。醒了第二天照常上班。', { likes: 70, subs: [
                ['xzh', 35 * M, '社畜的觉醒都这么朴实无华吗', 'shechu'],
                ['shechu', 50 * M, '是的。', 'xzh'],
            ] }],
            ['liu', 1 * H, '我比较晚了哈哈哈哈四十二岁，在小区值夜班，有天晚上巡逻发现监控室屏幕上多了一个人，回头看身后什么都没有，就那天开始能看见了，当时吓得我手电都掉了哈哈哈哈后来就习惯了', { likes: 25, subs: [
                ['xiangcai', 1 * H + 10 * M, '老刘你连载帖什么时候更'],
                ['liu', 1 * H + 30 * M, '今晚今晚', 'xiangcai'],
            ] }],
            ['lingganggu', 2 * H, '菇菇是十四岁！初二的时候 ✧(≖ ◡ ≖✿)'],
            ['fox', 3 * H, '19–25是高发期，跟压力和睡眠都有关系。另外选“还没醒”的有八十多个，站里常人比我想的多。', { subs: [
                ['baiban', 3 * H + 10 * M, '我就是常人之一！'],
                ['xiangcai', 3 * H + 12 * M, '常人来这干嘛，看猴吗', 'baiban'],
                ['baiban', 3 * H + 20 * M, '来学习！', 'xiangcai'],
            ] }],
            ['kk', 4 * H, '不说'],
            ['p5', 5 * H, '23，失恋那天晚上', { subs: [
                ['xzh', 5 * H + 5 * M, '哥们节哀', 'p5'],
                ['p5', 5 * H + 40 * M, '早过去了，现在能力比前任靠谱', 'xzh'],
            ] }],
            ['shenqing', 6 * H, '我是二十一！！！上个月刚醒！！！'],
            ['wuming', 7 * H, '还没醒，但我觉得我快了，最近总梦见自己在飞', { subs: [['xiangcai', 7 * H + 3 * M, '那是你要长高了', 'wuming']] }],
            ['zhuanjia', 9 * H, '老朽十一岁。那时候还没有“觉醒”这个说法，家里人只说是“开了眼”。', { likes: 52, subs: [
                ['xzh', 9 * H + 10 * M, '大师您多大了', 'zhuanjia'],
                ['zhuanjia', 10 * H, '比你爷爷小一点', 'xzh'],
                ['xzh', 10 * H + 1 * M, '？？？'],
            ] }],
        ],
    },
    {
        id: 'cold', board: 'newbie', title: '新人报到，坐标南区，能力是让东西变凉', author: 'nanqu', at: ago(2 * D + 6 * H),
        views: 980, replies: 12, likes: 40, heat: 35, last: [ago(1 * D + 3 * H), 'liu'],
        op: `大家好，新人报到！醒了一个礼拜，能力是摸过的东西会变凉，大概能降个十几度吧
目前最大的用处是夏天不用开空调，以及外卖到了我摸一下饮料就冰了哈哈
想问问这种能力有啥发展方向吗？感觉好像没什么用
ID是我室友帮我起的，他说我就是个人形冰箱`,
        floors: [
            ['mira', 10 * M, '欢迎欢迎～降温类的能力其实挺有用的！练好了可以做很多事，比如对付一些“热”的东西。\n先别急着发展，**前三个月把控制练稳**最重要，别哪天握手把人冻伤了', { likes: 15, subs: [['nanqu', 20 * M, '好的版主！我现在握手确实有点凉……', 'mira']] }],
            ['xiangcai', 15 * M, '夏天找你合租', { subs: [['nanqu', 21 * M, '可以啊哈哈，电费你出', 'xiangcai']] }],
            ['bbq', 30 * M, '兄弟来我店里上班吧，啤酒全靠你了，包吃', { subs: [
                ['nanqu', 31 * M, '真的假的', 'bbq'],
                ['bbq', 33 * M, '真的，私信我', 'nanqu'],
                ['kk', 40 * M, '老板又开始招人了'],
            ] }],
            ['kk', 45 * M, '降十几度  上限多少  能不能降到零下', { subs: [
                ['nanqu', 50 * M, '没试过……我试试', 'kk'],
                ['kk', 52 * M, '别在家里试', 'nanqu'],
            ] }],
            ['xzh', 1 * H, '冰箱哥你好'],
            ['lingganggu', 2 * H, '好可爱的能力！(≧▽≦)'],
            ['nanqu', 5 * H, '更新：试了一下，攥着一杯水攥了五分钟，结冰了！但是我手也麻了，现在还没缓过来', { likes: 11, subs: [
                ['kk', 5 * H + 2 * M, '让你别在家里试', 'nanqu'],
                ['nanqu', 5 * H + 4 * M, '我在阳台试的', 'kk'],
                ['xiangcai', 5 * H + 6 * M, '阳台也算家里'],
            ] }],
            ['shechu', 6 * H, '有用。能保鲜。'],
            ['baiban', 7 * H, '好羡慕，我也想要'],
            ['mirror', 9 * H, '能结冰说明上限不低。手麻是正常的，能力用多了身体会跟不上。每天练习别超过二十分钟。', { likes: 9 }],
            ['p1', 12 * H, '欢迎'],
            ['liu', 1 * D + 3 * H, '冰箱兄弟好，夏天值班的时候真想要一个你这样的同事哈哈哈哈'],
        ],
    },
    {
        id: 'bbq', board: 'chat', title: '南门烧烤今晚营业到四点，觉醒者打八折', author: 'bbq', at: ago(6 * H),
        tags: ['推广'], views: 412, replies: 7, likes: 15, heat: 40, last: [ago(14 * M), 'bbq'],
        op: `老规矩，今晚营业到凌晨四点
报暗号“零点”打八折，烤腰子买十送二
最近东区不太平，大家晚上出门注意安全，饿了来南门，店里人多阳气旺🔥🔥`,
        floors: [
            ['kk', 10 * M, '你这帖子能活过今晚吗', { subs: [
                ['adeng', 1 * H, '能。他交了广告位的钱。', 'kk'],
                ['kk', 1 * H + 2 * M, '……', 'adeng'],
                ['xiangcai', 1 * H + 5 * M, '站长亲自下场了'],
                ['bbq', 1 * H + 8 * M, '谢谢站长！！'],
            ] }],
            ['xiudeng', 1 * H, '老板我等会过来，给我留个位置'],
            ['liu', 2 * H, '下班了过去哈哈哈哈老板给我留两串腰子'],
            ['jiang', 3 * H, '老板我今晚过去！！谢谢！！', { subs: [
                ['bbq', 3 * H + 5 * M, '来，给你留了靠墙的位置——不对，给你留个靠窗的', 'jiang'],
                ['xiangcai', 3 * H + 7 * M, '老板反应很快'],
            ] }],
            ['shenqing', 4 * H, '暗号是零点对吧！！！'],
            ['p3', 5 * H, '南门在哪'],
            ['bbq', 5 * H + 46 * M, '南区南门大街，过了天桥第三家，招牌是红色的', { reply: 'p3' }],
        ],
    },
    {
        id: 'gene', board: 'newbie', title: '能力可以遗传吗', author: 'p7', at: ago(1 * D + 2 * H),
        views: 61, replies: 0, likes: 0, heat: 2,
        op: '如题，我老婆是觉醒者，我不是，孩子明年出生。想知道孩子会不会也觉醒，要不要提前准备什么',
        floors: [],
    },
    {
        id: 'liu', board: 'chat', title: '夜班保安的日常（不定期更新）', author: 'liu', at: at(2026, 8, 15, 3, 20),
        tags: ['连载'], digest: true, views: 18240, replies: 203, likes: 1290, heat: 80, last: [ago(25 * M), 'liu'],
        op: `在澜城某小区当了六年夜班保安，醒了也有三年了，平时值班没事干，就在这里记录一下晚上遇到的事吧，不定期更新，大家当故事看哈哈哈哈
先说好我文化水平不高，写得不好大家多担待，有错别字也别笑话我

第一件，就说说我醒的那天晚上吧。那天是七月半，我在监控室里吃泡面，十二点多的时候，三号楼的监控画面里有个穿红衣服的老太太在单元门口站着，我心想这么晚了老人家怎么不回家，就拿着手电过去看，到了门口一个人都没有，我又回监控室，画面里她还在，而且离摄像头更近了，脸都快贴上来了，我当时腿都软了哈哈哈哈，后来我才知道，那天晚上三号楼有个老人走了，就是穿的红衣服。从那以后我就能看见了`,
        floors: [
            ['xzh', 40 * M, '开局就这么刺激吗'],
            ['liu', 1 * D, '第二件，是醒了以后的第一个月，我发现小区里有只狗每天晚上都在二号楼底下转圈，一转就是一晚上，白天就不见了，物业说小区里根本没养狗。后来有一天我实在好奇，跟着它转了一圈，它突然停下来回头看我，我才发现它没有影子。我跟它说，你别转了回家吧，它就不转了，跑了，后来再也没来过。我到现在也不知道它是什么，但是我觉得它挺可怜的', { likes: 88 }],
            ['lingganggu', 1 * D + 1 * H, '老刘好温柔 (´；ω；`)'],
            ['shechu', 1 * D + 2 * H, '追更。'],
            ['xiangcai', 1 * D + 3 * H, '狗：我只是想找个人陪我散步'],
        ],
    },
    {
        id: 'me1', board: 'newbie', title: '新人报到', author: 'me', at: ago(2 * D + 1 * H),
        views: 88, replies: 4, likes: 3, heat: 5, last: [ago(5 * H), 'kk'],
        op: '新人报到，最近刚醒，先潜水学习一下，请多指教',
        floors: [
            ['mira', 30 * M, '欢迎～有不懂的可以私信我，**新人先别急着接单**'],
            ['xiangcai', 1 * D, '欢迎，能力是啥，展开说说'],
            ['p6', 1 * D + 2 * H, '欢迎'],
            ['kk', 2 * D - 4 * H, '又一个潜水的'],
        ],
    },
];

/* 只生成了列表的帖子：[id, 版块, 标题, 作者, 发帖于, 最后回复于, 最后回复人, 回复, 查看, 标签, 摘要, 委托, 热度] */
const LISTED = [
    ['l01', 'chat', '有没有人觉得最近局里查登记查得特别严', 'sleepless', 3 * D, 22 * M, 'kk', 56, 2311, [], '我一个朋友上周被叫去“喝茶”了，就因为登记信息里住址没更新'],
    ['l02', 'intel', '今天地铁3号线那个“多出来的一节车厢”有人坐过吗', 'p4', 9 * H, 41 * M, 'xzh', 21, 1290, [], '十一点半那班，我数了，平时六节，今天七节'],
    ['l03', 'newbie', '【已解决】镜子里的倒影慢半拍怎么处理', 'liangliang', 4 * D, 2 * H + 10 * M, 'mirror', 18, 803, ['已解决'], ''],
    ['l04', 'market', '那个说能帮人“摘掉能力”的是骗子，大家别信', 'fox', 2 * D + 5 * H, 3 * H, 'p2', 44, 2876, ['避雷'], '收了我朋友八千块，说做一场法事就能变回常人'],
    ['l05', 'chat', '白鸦大佬是不是退圈了', 'xzh', 6 * D, 4 * H, 'p3', 67, 5102, [], '风云榜第一已经三个月没发过帖了'],
    ['l06', 'intel', '澜城大学图书馆四楼的传说是真的吗', 'xzh', 5 * D, 5 * H, 'lingganggu', 15, 1033, [], '就是那个“闭馆以后四楼还有人在借书”的'],
    ['l07', 'tasks', '求组队 周末去北山那个点看看 有车', 'shenqing', 1 * D + 4 * H, 6 * H, 'qin', 5, 388, ['组队'], '三缺二！！！我有车！！！'],
    ['l08', 'market', '收 安神香 有多少要多少', 'sleepless', 1 * D + 9 * H, 7 * H, 'fu', 3, 201, ['收'], ''],
    ['l09', 'chat', '论坛是不是要开放注册了？最近好多新号', 'kk', 2 * D + 1 * H, 8 * H, 'adeng', 26, 1520, [], ''],
    ['l10', 'chat', '吐槽一下今天接的单，雇主自己先吓晕了', 'kk', 1 * D + 13 * H, 9 * H, 'xiangcai', 39, 2204, [], '东西还没出来，雇主自己先躺了'],
    ['l11', 'newbie', '我爸妈好像发现了怎么办', 'xiaolu', 3 * D, 10 * H, 'mira', 29, 1688, ['求助'], '我妈今天问我为什么房间里的灯泡老是坏'],
    ['l12', 'intel', '有没有懂行的看看这是什么痕迹', 'p1', 2 * D + 8 * H, 11 * H, 'zhuanjia', 11, 954, ['求助'], '早上起来发现窗玻璃外面有一圈手印，我住九楼'],
    ['l13', 'chat', '测试一下签名', 'wuming', 1 * D + 14 * H, 12 * H, 'xiangcai', 2, 76, [], ''],
    ['l14', 'tasks', '【委托】找猫。真的是找猫。', 'chen', 3 * D + 5 * H, 13 * H, 'lingganggu', 16, 1376, ['委托'], '我奶奶的猫丢了一个礼拜，奶奶说猫是被“它们”带走的', 'tk_cat'],
    ['l15', 'chat', '局里的人也上这个论坛吧？出来走两步', 'baiban', 4 * D, 14 * H, 'juli', 48, 3310, [], ''],
    ['l16', 'intel', '有人知道“回声”是什么吗', 'sleepless', 5 * D + 2 * H, 15 * H, 'mirror', 8, 967, [], '东区墙上喷了一个奇怪的标记，旁边写着“回声”'],
    ['l17', 'chat', '半夜被能力吵醒是什么体验', 'xzh', 6 * D + 3 * H, 16 * H, 'liu', 73, 3945, [], ''],
    ['l18', 'market', '转让 二手驱邪铃 九成新', 'zhuanjia', 2 * D + 2 * H, 17 * H, 'baiban', 1, 143, ['出'], '老朽用不上了，有缘人拿去'],
    ['l19', 'chat', '深夜emo，醒了以后朋友都疏远了', 'xiaolu', 2 * D + 11 * H, 18 * H, 'lingganggu', 22, 1102, [], ''],
    ['l20', 'tasks', '【委托】代取快递（东区某栋，你们懂的）', 'p8', 2 * D + 9 * H, 19 * H, 'kk', 6, 512, ['委托'], '', 'tk_parcel'],
    ['l21', 'chat', '那个帖子去哪了？被删了吗', 'p6', 1 * D + 22 * H, 20 * H, 'p2', 4, 330, [], '昨天那个说纺织厂地下室的帖子'],
    ['l22', 'newbie', '感觉自己能力在变弱', 'sleepless', 3 * D + 6 * H, 21 * H, 'mirror', 9, 480, ['求助'], ''],
    ['l23', 'intel', '处理老街那个异常的是哪路神仙，效率也太高了', 'xiudeng', 4 * D + 3 * H, 22 * H, 'yushi', 31, 2655, [], '一晚上就收拾干净了，第二天早上卖早点的照常出摊'],
    ['l24', 'chat', '澜城有没有靠谱的心理医生，懂我们这行的那种', 'shechu', 4 * D + 8 * H, 1 * D, 'fox', 14, 690, [], ''],
    ['l25', 'chat', '每日签到楼（11月）', 'helper', 7 * D, 9 * M, 'lingganggu', 518, 9920, [], '', null, 12],
    ['l26', 'chat', '为什么我的帖子被删了', 'shenqing', 2 * D + 3 * H, 1 * D + 2 * H, 'mira', 10, 455, [], ''],
    ['l27', 'market', '求推荐防身的小玩意，女生独居', 'momo', 5 * D, 1 * D + 5 * H, 'zhuanjia', 19, 1280, ['求助'], ''],
    ['l28', 'newbie', '楼下天天半夜敲墙，我是常人，误入，这站到底是干嘛的', 'wenwen', 3 * D, 1 * D + 8 * H, 'xiangcai', 57, 4410, [], '搜“半夜敲墙怎么办”搜进来的，你们说的都是真的吗'],
    ['l29', 'tasks', '【已完成】老街404室清理 结单', 'yushi', 6 * D, 2 * D, 'qin', 25, 3870, ['已完成'], '', 'tk_404'],
    ['l30', 'chat', '有没有人跟我一样，醒了以后不敢照镜子', 'liangliang', 6 * D + 5 * H, 2 * D + 3 * H, 'mirror', 33, 1902, [], ''],
];

const TASKS = [
    { id: 'tk_patrol', title: '城西桂园小区夜间巡查（三晚）', issuer: 'wang', thread: 'patrol', rank: 'C', reward: '2500/晚，处理另加 5000', location: '城西 · 桂园小区', deadline: ago(-4 * D), status: 'open', applicants: ['kk'],
        summary: '凌晨楼道有人敲门，声控灯逐层亮起，监控拍不到人' },
    { id: 'tk_cat', title: '找猫', issuer: 'chen', thread: 'l14', rank: 'D', reward: '600 + 锦旗一面', location: '南区 · 青石巷', deadline: ago(-6 * D), status: 'open',
        summary: '橘猫，十一岁，左耳缺一块。奶奶说是被“它们”带走的' },
    { id: 'tk_north', title: '北山异常点探查（组队）', issuer: 'shenqing', thread: 'l07', rank: 'B', reward: '自费，有收获平分', location: '北山', deadline: ago(-1 * D), status: 'open', need: 5, applicants: ['nanqu', 'baiban'],
        summary: '三缺二，有车' },
    { id: 'tk_lib', title: '澜大图书馆四楼闭馆后录音', issuer: 'xzh', rank: 'D', reward: '1000', location: '澜城大学', deadline: ago(-9 * D), status: 'open',
        summary: '闭馆后在四楼录一个小时的音，只录音，不用处理' },
    { id: 'tk_parcel', title: '代取快递', issuer: 'p8', thread: 'l20', rank: 'C', reward: '800', location: '东区', deadline: ago(-1 * D), status: 'taken', takenBy: 'kk',
        summary: '快递在楼下驿站，楼上那户最近不太对劲' },
    { id: 'tk_404', title: '老街404室清理', issuer: 'fangdong', thread: 'l29', rank: 'B', reward: '12000', location: '老街', deadline: ago(5 * D), status: 'done', takenBy: 'yushi',
        summary: '租客退租后房间里一直有人，换了三次锁' },
    { id: 'tk_escort', title: '护送一件东西到港口', issuer: 'p9', rank: 'A', reward: '面议（高）', location: '东区 → 港口', deadline: ago(2 * D), status: 'expired',
        summary: '东西不重。不能打开，不能问' },
];

const DMS = [
    { with: 'mira', msgs: [
        ['mira', ago(1 * D + 23 * H), '看到你的报到帖啦～有不懂的可以问我，**最近东区和南区都不太平，先别接单**'],
        ['mira', ago(3 * H), '对了，南区那个数数的帖子你别去凑热闹哦'],
    ], unread: 1 },
    { with: 'ad', msgs: [
        ['ad', ago(1 * D + 20 * H), '兄弟，新来的吧？登记卡要不要，局里有人，三天出证，价格好说'],
        ['ad', ago(1 * D + 20 * H - 1 * M), '加V：lc_daiban888'],
    ], unread: 0 },
];

const NOTICES = [
    ['system', ago(2 * D + 2 * H), 'helper', null, '欢迎来到零点论坛。发帖前先看版规。', 'rules'],
    ['reply', ago(2 * D + 30 * M), 'mira', 'me1#2'],
    ['reply', ago(1 * D + 1 * H), 'xiangcai', 'me1#3'],
    ['reply', ago(23 * H), 'p6', 'me1#4'],
    ['like', ago(20 * H), 'lingganggu', 'me1#1', null, null, true],
    ['reply', ago(5 * H), 'kk', 'me1#5', null, null, true],
];

const MEMES = [
    { text: '懂的都懂', note: '局里有人的口头禅', thread: 'textile' },
    { text: '危房改造', note: '官方封现场时贴的说法', thread: 'textile' },
    { text: '心诚则灵', note: '退休阴阳师', thread: 'textile' },
    { text: '老板又开始招人了', note: '南门烧烤摊在帖子里招人', thread: 'cold' },
    { text: '笔顺不对', note: '退休阴阳师点评符纸', thread: 'fu' },
    { text: '先看置顶', note: 'kk1029 回新人的标准答案' },
];

/* 组装成存储格式 */
export function buildMockForum() {
    const accounts = {};
    for (const [id, a] of Object.entries(ACCOUNTS)) {
        const [threads = 0, posts = 0, likes = 0] = a.stats ?? [];
        accounts[id] = {
            id, name: a.name, kind: a.kind, level: a.level, title: a.title ?? '', verified: !!a.verified, banned: !!a.banned,
            avatar: a.av ? { bg: a.av[0], text: a.av[1], icon: a.av[2] } : null,
            signature: a.sig ?? '', joined: a.joined, stats: { threads, posts, likes }, fame: a.fame ?? 0, tasksDone: a.tasksDone ?? 0,
            followed: false, persona: a.persona ?? null, charRef: a.charRef ?? null,
        };
    }

    const threads = {}, posts = {};
    for (const t of THREADS) {
        const floors = [];
        const op = { id: `${t.id}#1`, thread: t.id, floor: 1, author: t.author, at: t.at, text: t.op, likes: t.likes ?? 0, liked: false, subs: [], subTotal: 0 };
        posts[op.id] = op; floors.push(op.id);
        (t.floors ?? []).forEach(([author, dt, text, o = {}], i) => {
            const id = `${t.id}#${i + 2}`;
            const subs = (o.subs ?? []).map(([sa, sdt, stext, to], j) => ({ id: `${id}.${j + 1}`, author: sa, at: t.at + sdt, text: stext, to: to ?? null, likes: 0, liked: false }));
            posts[id] = { id, thread: t.id, floor: i + 2, author, at: t.at + dt, text, likes: o.likes ?? 0, liked: false,
                deleted: o.deleted ?? null, hidden: !!o.hidden, quote: o.quote ?? null, replyTo: o.reply ?? null,
                subs, subTotal: Math.max(o.subTotal ?? 0, subs.length) };
            floors.push(id);
        });
        const lastPost = posts[floors[floors.length - 1]];
        threads[t.id] = {
            id: t.id, board: t.board, title: t.title, author: t.author, at: t.at, tags: t.tags ?? [],
            pinned: t.pinned ?? 0, digest: !!t.digest, locked: !!t.locked, views: t.views, replies: t.replies, likes: t.likes ?? 0, heat: t.heat ?? 0,
            last: t.last ? { at: t.last[0], by: t.last[1] } : { at: lastPost.at, by: lastPost.author },
            excerpt: '', floors, task: t.task ?? null, favorited: false,
            poll: t.poll ? { options: t.poll.options.map(([text, votes]) => ({ text, votes })), voted: null } : null,
        };
    }
    for (const [id, board, title, author, ats, lasts, lastBy, replies, views, tags, excerpt, task, heat] of LISTED) {
        threads[id] = {
            id, board, title, author, at: ago(ats), tags, pinned: 0, digest: id === 'l29', locked: false, views, replies, likes: Math.round(views / 40), heat: heat ?? Math.min(99, Math.round(replies * 1.2)),
            last: { at: ago(lasts), by: lastBy }, excerpt, floors: [], task: task ?? null, favorited: false, poll: null,
        };
    }

    const tasks = {};
    for (const k of TASKS) tasks[k.id] = { applicants: [], takenBy: null, need: 1, thread: null, ...k };

    const dms = {};
    DMS.forEach((d, i) => {
        const id = `dm${i + 1}`;
        dms[id] = { id, with: d.with, unread: d.unread, msgs: d.msgs.map(([from, at, text]) => ({ from, at, text })) };
    });

    const notices = NOTICES.map(([type, at, from, post, text, thread, unread], i) => ({
        id: `n${i + 1}`, type, at, from, post: post ?? null, thread: thread ?? (post ? post.split('#')[0] : null), text: text ?? null, read: !unread,
    }));

    return {
        schema: 1,
        profile: {
            name: '零点论坛', sub: '澜城分站', slogan: '零点以后，才是我们的时间', logo: '零', domain: '0dian.cc', accent: '#3451b2',
            carrier: '互联网论坛', style: 'normal', anonymity: 'anonymous', founded: at(2019, 6, 3),
            stats: { members: 9876, threads: 3412, today: 128, online: 214 },
            boards: BOARDS.map(b => ({ mods: [], ...b })),
            modules: { tasks: true, ranking: true },
            names: { task: '委托', rank: '风云榜' },
            hot: ['东区纺织厂', '南区数数', '桂园巡查'],
            memes: MEMES,
        },
        gen: {
            world: '现代都市澜城。少数人会“醒”，觉醒异能；灵异事件不少，特事局管登记和处理，普通人大多不知情。',
            era: '现代',
            voice: '年轻人居多，网络用语多，说话随意；老用户爱用黑话（“醒了”“登记”“喝茶”），对新人又嫌弃又照顾',
            public: [], rules: [], official: { name: '特事局澜城办', desc: '官方账号，几乎不出现' }, system: 'helper', sample: true, version: 1,
        },
        clock: { now: NOW },
        me: 'me',
        accounts, threads, posts, tasks, dms, notices,
        seq: 1000,
    };
}
