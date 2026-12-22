/* 建站：读资料 → 论坛设定 → 常驻用户 → 帖子列表。每一步失败都可以从这一步重试 */
import { ask, parseJson, parseSlots, parseFields } from '../llm.js';
import { SYSTEM, setupPrompt, setupParts, castPrompt, listPrompt, forumContext } from './prompts.js';
import { genreOf, HABITS, AGES, ONLINE, TOPICS } from './corpus.js';
import { gather, wiFresh } from './context.js';
import { dbCheck } from './db.js';
import { rerank } from '../store.js';
import { verifySections } from './verify.js';
import { pickGroup, eligible, setGenCtx, pickSection, applyState, fixAuthors, setPasser, groupName, sectionIn, pickEvents, guideOf } from '../struct.js';
import { R, int, real, chance, pick, weighted, shuffle, lognormal, nightlyTime, sampleTime, defaultName, latinName, nameStyle, topNameStyle, avatarFor, levelOf } from './rand.js';

const M = 60e3, H = 3600e3, D = 86400e3, Y = 365 * D;
const LIST_BATCH = 20, LIST_TOTAL = 40;

export const STEPS = [
    ['read', '读取资料'],
    ['setup', '论坛设定'],
    ['cast', '常驻用户'],
    ['list', '帖子列表'],
];

/* ---------- 工具 ---------- */
const str = (v, n = 200) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const arr = v => (Array.isArray(v) ? v : []);
const uid = (f, p) => `${p}${f.seq++}`;

/* 墙上时间：本地的年月日时分当作 UTC 存，和示例论坛、界面的格式化一致 */
export function wallNow() {
    const d = new Date();
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes());
}
export function parseNow(s) {
    const m = String(s ?? '').match(/(\d{4})\D(\d{1,2})\D(\d{1,2})(?:\D+(\d{1,2})[:：](\d{1,2}))?/);
    if (!m) return null;
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 21), +(m[5] ?? 0));
    return Number.isFinite(t) && +m[1] > 1900 && +m[1] < 3000 ? t : null;
}
const dayStart = ms => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };

/* ---------- 一、论坛设定 ---------- */
const COLORS = ['#1677ff', '#389e0d', '#722ed1', '#d46b08', '#08979c', '#c41d7f', '#d48806', '#1d39c4', '#d4380d', '#7cb305'];
const KIND_ICON = { chat: 'mug-hot', help: 'circle-question', news: 'eye', trade: 'scale-balanced', task: 'scroll', newbie: 'seedling' };
const KIND_ID = { chat: 'chat', help: 'help', news: 'intel', trade: 'market', task: 'tasks', newbie: 'newbie', topic: 'topic' };
const TOPIC_ICON = [[/灵|鬼|怪|异|诡|奇/, 'ghost'], [/游戏|电竞/, 'gamepad'], [/美食|吃|厨/, 'utensils'], [/情感|恋|爱/, 'heart'], [/学|书|考|课/, 'book-open'],
    [/修炼|功法|术|魔法|能力/, 'wand-magic-sparkles'], [/情报|速报|目击|爆料|新闻/, 'eye'], [/摄影|图/, 'camera'], [/音乐|歌/, 'music'], [/地图|旅|游/, 'map-location-dot'],
    [/技术|代码|机/, 'microchip'], [/工作|职场|打工/, 'briefcase'], [/武|战|斗|剑/, 'shield-halved']];
const iconFor = b => KIND_ICON[b.kind] ?? TOPIC_ICON.find(([re]) => re.test(b.name))?.[1] ?? 'comments';

function makeForum(s, hint, { wi = null, strict = false } = {}) {
    const kinds = ['chat', 'help', 'news', 'trade', 'task', 'newbie', 'topic'];
    const now = parseNow(s.now) ?? wallNow();
    const scale = ['small', 'medium', 'large'].includes(s.scale) ? s.scale : 'medium';
    const members = scale === 'small' ? int(600, 2500) : scale === 'large' ? int(40000, 180000) : int(4000, 18000);
    const years = Math.min(20, Math.max(.4, Number(s.foundedYearsAgo) || real(1.5, 6)));
    const founded = dayStart(now - years * Y);
    const taskName = typeof s.tasks === 'string' && s.tasks.trim() ? s.tasks.trim().slice(0, 4) : '委托';
    const rankName = typeof s.ranking === 'string' && s.ranking.trim() ? s.ranking.trim().slice(0, 5) : '风云榜';

    const used = new Set(['announce']);
    const colors = shuffle(COLORS);
    let boards = arr(s.boards).filter(b => b && str(b.name) && !/公告|站务/.test(b.name)).slice(0, 7).map((b, i) => {
        const kind = kinds.includes(b.kind) ? b.kind : 'topic';
        let id = KIND_ID[kind], n = 2;
        while (used.has(id)) id = `${KIND_ID[kind]}${n++}`;
        used.add(id);
        const traffic = Math.min(5, Math.max(1, Math.round(Number(b.traffic) || 3)));
        return { id, kind, name: str(b.name, 12), desc: str(b.desc, 40), traffic, color: colors[i % colors.length], mods: [] };
    });
    if (!boards.length) boards = [{ id: 'chat', kind: 'chat', name: '综合讨论', desc: '什么都能聊', traffic: 4, color: COLORS[0], mods: [] }];
    const hasTasks = !!s.tasks || boards.some(b => b.kind === 'task');
    if (hasTasks && !boards.some(b => b.kind === 'task')) boards.push({ id: 'tasks', kind: 'task', name: `${taskName}大厅`, desc: `发${taskName}、接${taskName}`, traffic: 2, color: COLORS[3], mods: [] });
    for (const b of boards) {
        b.icon = iconFor(b);
        if ((b.kind === 'task' || b.kind === 'trade') && hasTasks) b.minDays = 7;
        const threads = Math.round(members * b.traffic * real(.008, .03));
        b.stats = { threads, posts: Math.round(threads * real(12, 30)), today: Math.round(b.traffic * Math.sqrt(members) * real(.06, .2)) };
    }
    const announce = { id: 'announce', kind: 'announce', name: '站务公告', desc: '版规、公告', icon: 'bullhorn', color: '#cf1322', staffOnly: true, mods: [], traffic: 0,
        stats: { threads: int(8, 40), posts: int(60, 400), today: 0 } };
    boards.unshift(announce);

    const name = str(s.name, 10) || '论坛';
    const sum = k => boards.reduce((x, b) => x + b.stats[k], 0);
    return {
        schema: 1,
        profile: {
            name, sub: str(s.sub, 10), slogan: str(s.slogan, 30), logo: str(s.logo, 2) || name.slice(0, 1), domain: str(s.domain, 40).replace(/^https?:\/\//, ''),
            accent: '#3451b2', carrier: str(s.carrier, 10) || '互联网论坛', style: 'normal', anonymity: 'anonymous', founded,
            stats: { members, threads: sum('threads'), today: sum('today'), online: Math.round(members * real(.008, .03)) },
            boards,
            modules: { tasks: hasTasks, ranking: !!s.ranking },
            names: { task: taskName, rank: rankName },
            hot: arr(s.hot).map(x => str(x, 16)).filter(Boolean).slice(0, 5),
            memes: arr(s.memes).filter(m => m && str(m.text)).slice(0, 5).map(m => ({ text: str(m.text, 16), note: str(m.note, 40) })),
        },
        gen: {
            world: str(s.world, 300), era: str(s.era, 6) || '现代', voice: str(s.voice, 200),
            public: arr(s.public).map(x => str(x, 80)).filter(Boolean).slice(0, 4),
            rules: arr(s.rules).map(x => str(x, 80)).filter(Boolean).slice(0, 8),
            official: s.official && str(s.official.name) ? { name: str(s.official.name, 16), desc: str(s.official.desc, 60) } : null,
            meNewbie: s.me?.newbie !== false, meName: str(s.me?.name, 16),
            genre: genreOf(s.genre),
            phrases: arr(s.phrases).map(x => str(x, 12)).filter(Boolean).slice(0, 20),
            // 论坛自己的话题（v0.10.30）：完全遵循要求时新帖只从这里挑，否则一半从这里、一半从代码按世界类型的那张表
            topics: [...new Set(arr(s.topics).map(x => str(x, 16)).filter(Boolean))].slice(0, 40), strict: !!strict && !!hint?.trim(),
            wi, hint: hint ?? '', built: Date.now(), version: 2,
        },
        clock: { now },
        me: 'me',
        accounts: {}, threads: {}, posts: {}, tasks: {}, dms: {}, notices: [],
        seq: 1,
    };
}

function checkSetup(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('应该是一个对象');
    if (!str(v.name)) throw new Error('缺少 name');
    if (!arr(v.boards).length) throw new Error('缺少 boards');
    return v;
}

/* ---------- 二、常驻用户 ----------
 * 名额、等级、发帖数、说话习惯在代码里先定好，账号先建出来（名字待定），
 * 这样帖子列表不用等起名就能同时写；起名回来后再填上。 */
export const FLAVORS = [
    '话痨，一开口就停不下来', '毒舌，但给的建议有用', '理性分析，爱分点说', '热心老好人', '接梗快，爱玩梗',
    '爱唱反调的杠精', '潜水为主，偶尔冒泡', '冲动，容易上头', '可爱向', '学生，作息混乱',
    '考据党，记性好', '神神秘秘，爱暗示自己知道内情', '疲惫的打工人，爱吐槽', '老派，爱讲以前的事', '纯吃瓜，爱起哄',
    '外地刚来的，问题多', '谨慎派，总提醒别人注意安全', '爱炫耀', '佛系，什么都“随缘”', '较真，爱纠错', '暖心，爱安慰人', '嘴硬心软',
];
/* 大佬的性格：不抽通用的那些（话痨、可爱向、问题多……） */
const TOP_FLAVORS = ['惜字如金，开口就是定论', '懒散，但真出手没人敢说话', '护短，对自己人很好', '高冷，不爱搭理人', '毒舌，但说得准', '低调，从不提自己的事'];

function castSlots(f) {
    const p = f.profile, genre = f.gen.genre;
    const small = p.stats.members < 3000;
    const busy = p.boards.filter(b => b.kind !== 'announce').sort((a, b) => b.traffic - a.traffic);
    const slots = [{ tier: 'admin', role: '站长' }];
    for (const b of busy.slice(0, small ? 1 : 2)) slots.push({ tier: 'mod', role: '版主', board: b.name, boardId: b.id });
    if (p.modules.ranking) for (let i = 0; i < (small ? 2 : 3); i++) slots.push({ tier: 'top', role: `大佬（${p.names.rank}上有名，很少发言）` });
    for (let i = 0; i < (small ? 3 : 4); i++) slots.push({ tier: 'veteran', role: '老用户（混了好几年）' });
    for (let i = 0; i < (small ? 4 : 6); i++) slots.push({ tier: 'regular', role: '普通活跃用户' });
    for (let i = 0; i < (small ? 2 : 3); i++) slots.push({ tier: 'newbie', role: '新人（刚来不久）' });
    if (p.boards.some(b => b.kind === 'trade')) slots.push({ tier: 'merchant', role: '在论坛做小生意的' });
    const flavors = shuffle(FLAVORS), tops = shuffle(TOP_FLAVORS), habits = shuffle(HABITS[genre]);
    slots.forEach((s, i) => {
        s.i = i + 1;
        s.flavor = s.tier === 'admin' ? pick(['话少，按规矩办事', '随和，但该封就封', '很少露面，一露面就是公告']) : s.tier === 'top' ? tops.pop() : flavors[i % flavors.length];
        // 大佬不要掉价的说话习惯（感叹号、颜文字、错别字……）和年纪（学生、少年）
        s.voice = s.tier === 'top'
            ? `${pick(habits.filter(x => !/感叹号|长段|错别字|客气|哈哈哈|波浪号|颜文字|草|括号/.test(x)))}；${pick(AGES[genre].filter(x => !/学生|少年|刚工作/.test(x)))}；常在${pick(ONLINE)}`
            : `${habits[i % habits.length]}；${pick(AGES[genre])}；常在${pick(ONLINE)}`;
        s.style = s.tier === 'top' ? topNameStyle() : nameStyle();
    });
    return slots;
}

export function account(f, id, o) {
    return {
        id, name: o.name, kind: o.kind, level: o.level ?? 1, title: o.title ?? '', titleKind: o.titleKind, verified: !!o.verified, banned: false,
        avatar: o.avatar === undefined ? avatarFor(o.name) : o.avatar, signature: o.sig ?? '', joined: o.joined,
        stats: o.stats ?? { threads: 0, posts: 0, likes: 0 }, fame: o.fame ?? 0, tasksDone: o.tasksDone ?? 0,
        followed: false, persona: o.persona ?? null, charRef: o.charRef ?? null, tier: o.tier ?? null, freq: o.freq,
        group: o.group ?? (f?.profile ? pickGroup(f) : null),
    };
}

function statsFor(tier, f) {
    const now = f.clock.now, founded = f.profile.founded;
    const age = Math.max(30 * D, now - founded);
    const joinedWithin = (lo, hi) => Math.max(founded + int(0, 20) * D, now - real(lo, hi));
    const r = {
        admin: () => ({ posts: int(600, 2500), joined: founded, lvMin: 10 }),
        mod: () => ({ posts: int(1500, 6000), joined: founded + real(.05, .5) * age, lvMin: 9 }),
        // 大佬发言少，但等级按资历给，不按发帖数（榜上的人挂个 Lv.3 很掉价）
        top: () => ({ posts: int(15, 700), joined: joinedWithin(1 * Y, 5 * Y), likeX: real(8, 30), lvMin: int(8, 10) }),
        veteran: () => ({ posts: int(1500, 6500), joined: joinedWithin(1.2 * Y, 5 * Y) }),
        regular: () => ({ posts: int(150, 1800), joined: joinedWithin(90 * D, 2 * Y) }),
        newbie: () => ({ posts: int(3, 60), joined: now - real(2 * D, 40 * D) }),
        merchant: () => ({ posts: int(300, 1500), joined: joinedWithin(120 * D, 2 * Y), likeX: real(.5, 1.5) }),
        char: freq => ({ posts: [int(0, 25), int(20, 200), int(200, 900), int(900, 3000)][freq] ?? 20, joined: joinedWithin(150 * D, 3 * Y) }),
    };
    return r[tier] ?? r.regular;
}

/* 先把常驻账号建出来：名字待定 */
function seedCast(f, slots) {
    const p = f.profile, now = f.clock.now;
    let tops = 0;
    for (const s of slots) {
        const st = statsFor(s.tier, f)();
        const posts = st.posts;
        const id = uid(f, 'a');
        let title = '', titleKind;
        if (s.tier === 'admin') title = '站长';
        if (s.tier === 'mod') title = '版主';
        if (s.tier === 'top' && p.modules.ranking) { title = `${p.names.rank}·${'一二三四五'[tops++]}`; titleKind = 'fame'; }
        if (s.tier === 'newbie' && now - st.joined < 15 * D) title = '新人';
        const fame = p.modules.ranking ? (s.tier === 'top' ? int(82, 99) : s.tier === 'veteran' ? (chance(.7) ? int(30, 72) : 0) : s.tier === 'regular' && chance(.3) ? int(8, 35) : 0) : 0;
        f.accounts[id] = account(f, id, {
            name: null, kind: ['admin', 'mod'].includes(s.tier) ? 'staff' : 'resident', tier: s.tier, title, titleKind,
            level: Math.max(st.lvMin ?? 1, levelOf(posts)), joined: st.joined, avatar: null,
            stats: { threads: Math.max(s.tier === 'newbie' ? 1 : 0, Math.round(posts * real(.01, .06))), posts, likes: Math.round(posts * (st.likeX ?? real(.4, 2.5))) },
            fame, tasksDone: p.modules.tasks && ['top', 'veteran'].includes(s.tier) ? int(s.tier === 'top' ? 3 : 0, s.tier === 'top' ? 14 : 6) : 0,
            persona: { voice: s.voice, traits: s.flavor, active: '' },
        });
        f.accounts[id].pending = true;
        if (s.boardId) p.boards.find(b => b.id === s.boardId)?.mods.push(id);
        s.id = id;
    }
    const admin = slots[0].id;
    p.boards.find(b => b.id === 'announce').mods.push(admin);
    for (const b of p.boards) if (!b.mods.length) b.mods.push(slots.find(s => s.tier === 'mod')?.id ?? admin);

    const sysId = uid(f, 's');
    f.accounts[sysId] = account(f, sysId, { name: `${p.name}小助手`, kind: 'system', level: 0, title: '系统', avatar: { bg: '#537ec5', text: '', icon: 'robot' }, joined: p.founded });
    f.gen.system = sysId;
    if (f.gen.official) {
        const id = uid(f, 'o');
        f.accounts[id] = account(f, id, { name: f.gen.official.name, kind: 'official', level: 0, verified: true, avatar: { bg: '#1f4e8c', text: '', icon: 'shield-halved' },
            joined: Math.max(p.founded, now - real(.5, 3) * Y), stats: { threads: int(2, 9), posts: int(5, 30), likes: int(500, 3000) },
            persona: { voice: '官方口吻，措辞严谨', traits: f.gen.official.desc, active: '工作日白天' } });
    }
}

/* 起名结果填回账号；没写到的先留着，下一轮补 */
function applyCast(f, slots, got, chars) {
    const p = f.profile;
    const names = new Set(Object.values(f.accounts).map(a => a.name).filter(Boolean));
    const realNames = new Set(chars.map(c => c.name));
    const uniq = n => {
        let x = n, k = 2;
        if (realNames.has(x)) x = latinName();
        while (names.has(x)) x = `${n}${k++}`;
        names.add(x);
        return x;
    };
    const KEYS = ['网名', '身份', '签名', '头衔', '活跃', '外号', '事迹'];
    for (const s of slots) {
        const slot = got.get(String(s.i));
        if (!slot) continue;
        const v = parseFields(slot.name ? `${slot.name}：${slot.text}` : slot.text, KEYS);
        if (!str(v['网名'])) continue;
        if (s.char) {
            if (Object.values(f.accounts).some(a => a.charRef === s.char.name)) { s.done = true; continue; }
            const freq = Math.min(3, Math.max(0, Math.round(Number(String(v['活跃']).match(/\d/)?.[0]) || 0)));
            const st = statsFor('char', f)(freq);
            const id = uid(f, 'c');
            const name = uniq(str(v['网名'], 16));
            f.accounts[id] = account(f, id, {
                name, kind: 'character', charRef: s.char.name, freq, level: levelOf(st.posts), joined: st.joined,
                stats: { threads: Math.round(st.posts * .03), posts: st.posts, likes: Math.round(st.posts * real(.5, 3)) },
                persona: { voice: '', traits: str(v['身份'], 120), active: '' },
                fame: p.modules.ranking && freq >= 2 && chance(.3) ? int(20, 80) : 0,
            });
            s.done = true;
            continue;
        }
        const a = f.accounts[s.id];
        const name = uniq(!['admin', 'top'].includes(s.tier) && chance(.06) ? defaultName(p.name) : str(v['网名'], 16));
        a.name = name;
        a.avatar = avatarFor(name);
        a.signature = str(v['签名'], 40).replace(/^[（(]?(空|无|留空)[)）]?$/, '');
        const title = str(v['头衔'], 8).replace(/^[（(]?(空|无|留空)[)）]?$/, '');
        if (['top', 'merchant'].includes(s.tier) && !a.titleKind && title) a.title = title;
        a.persona.traits = [s.flavor, str(v['身份'], 120)].filter(Boolean).join('；');
        // 大佬的外号、事迹：界面不显示，写帖子时当背景（膜拜帖、别人提起）
        if (s.tier === 'top') { a.alias = str(v['外号'], 12).replace(/^[（(]?(空|无)[)）]?$/, ''); a.deeds = str(v['事迹'], 80); }
        delete a.pending;
        s.done = true;
    }
}

/* 起名一直没回来的：用默认名，不让整个建站卡住 */
function settleCast(f, slots) {
    for (const s of slots) {
        if (s.char || s.done) continue;
        const a = f.accounts[s.id];
        if (!a?.pending) continue;
        a.name = defaultName(f.profile.name);
        delete a.pending;
    }
    const newbie = f.gen.meNewbie;
    const names = new Set(Object.values(f.accounts).map(a => a.name));
    const now = f.clock.now;
    const meName = !newbie && f.gen.meName && !names.has(f.gen.meName) ? f.gen.meName : defaultName(f.profile.name);
    f.accounts.me ??= account(f, 'me', {
        name: meName, kind: 'user', level: newbie ? 1 : int(3, 5), title: newbie ? '新人' : '', avatar: null,
        joined: newbie ? now - real(1 * D, 4 * D) : now - real(90 * D, 400 * D),
        // 不编旧帖：个人主页的数字按论坛里实际有的算（statsOf）
        stats: { threads: 0, posts: 0, likes: 0 },
    });
}

/* ---------- 三、帖子列表 ---------- */
const THREAD_KINDS = {
    chat: [['闲聊', 5], ['吐槽', 3], ['求助', 1], ['分享', 2], ['八卦', 2], ['水帖', 2]],
    help: [['求助', 6], ['求助（已解决）', 2], ['经验分享', 2]],
    news: [['目击/爆料', 5], ['讨论', 3], ['求证', 2]],
    trade: [['出', 3], ['收', 3], ['避雷', 2], ['推广', 1]],
    task: [['委托', 6], ['组队', 2], ['讨论', 1]],
    newbie: [['新人报到', 6], ['新人提问', 3]],
    topic: [['讨论', 4], ['分享', 3], ['求助', 2], ['闲聊', 2]],
};
const KIND_TAG = { 求助: '求助', '求助（已解决）': '已解决', 出: '出', 收: '收', 避雷: '避雷', 推广: '推广', 委托: '委托', 组队: '组队' };
const REPLY_X = { 新人报到: .7, 委托: .8, 求助: .9, 八卦: 1.4, '目击/爆料': 1.4, 避雷: 1.3, 水帖: .8, 推广: .3, 吐槽: 1.2, 点评: 1.8, 短帖: 1.6, 声明: 1.5, 圈内大事: 2 };
const TITLE_STYLES = [['口语陈述', 5], ['问句', 3], ['带情绪，比如？？？或！', 2], ['很短，6字以内', 2], ['长标题，20字以上', 1.5], ['开头带【】或[]', 1], ['一句吐槽', 1.5], ['标题党', .7]];
const OP_LEN = { 新人报到: 'opShort', 水帖: 'opShort', 闲聊: 'opShort', 吐槽: 'opMid', 八卦: 'opMid', '目击/爆料': 'opMid', 求助: 'opMid', 委托: 'opMid', 经验分享: 'opLong', 讨论: 'opMid', 分享: 'opMid', 点评: 'opMid', 短帖: 'opShort', 声明: 'opShort', 圈内大事: 'opMid' };
/* 大佬发的帖：不发求助、新人提问、日常琐事 */
const TOP_KINDS = [['点评', 3], ['短帖', 3], ['声明', 1], ['圈内大事', 2]];
const RANKS = [['D', 4], ['C', 4], ['B', 2], ['A', .8], ['S', .15]];
const TIER_WORD = { admin: '站长', mod: '版主', top: '大佬', veteran: '老用户', regular: '活跃用户', newbie: '新人', merchant: '商家' };

const activity = a => Math.sqrt(a.stats.posts + 10) * ({ top: .15, admin: .2, mod: .45, newbie: .8 }[a.tier] ?? 1);

/* 新路人：一半默认名或字母数字，一半让模型起 */
export function passer(f, { named = null } = {}) {
    const id = uid(f, 'p');
    const name = named ?? (chance(.2) ? defaultName(f.profile.name) : latinName());
    const now = f.clock.now;
    const lvl = weighted([[1, 6], [2, 3], [3, 2], [4, 1]])[0];
    f.accounts[id] = account(f, id, {
        name, kind: 'passer', level: lvl, joined: now - (lvl === 1 ? real(1 * D, 60 * D) : real(30 * D, 700 * D)),
        avatar: /用户_/.test(name) ? null : avatarFor(name, .45), stats: { threads: 1, posts: int(lvl * 8, lvl * 90), likes: int(0, lvl * 40) },
    });
    return id;
}

export function pickResident(f, filter = () => true) {
    const all = Object.values(f.accounts).filter(a => (a.kind === 'resident' || a.kind === 'staff') && filter(a));
    // 改版：正在给某个版块/分区挑作者时，只挑有发言权限的
    const fit = all.filter(a => eligible(f, a));
    const pool = fit.length ? fit : all;
    return pool.length ? weighted(pool, activity).id : null;
}

/* 作者的描述不用网名（可能还没起好），用身份和性格 */
export const authorDesc = (a, f = null) => `${a.name ?? TIER_WORD[a.tier] ?? '用户'}（${[f && a.group && `身份组：${groupName(f, a.group)}`, a.name ? TIER_WORD[a.tier] : '', a.alias && `外号「${a.alias}」`, a.persona?.traits?.split('；')[0], a.persona?.voice?.split('；')[0], a.tier === 'top' && '话少、有分量，不发萌新问题和日常琐事'].filter(Boolean).join('，')}）`;

/* 作者是大佬：换成大佬会发的类型，求助、新人、交易版不去；委托只发高等级的 */
export function topSlot(f, s) {
    if (f.accounts[s.author]?.tier !== 'top') return s;
    let b = f.profile.boards.find(x => x.id === s.board);
    if (b?.kind === 'task' && f.profile.modules.tasks) { s.kind = '委托'; s.rank = chance(.7) ? 'A' : 'S'; }
    else {
        if (!['chat', 'news', 'topic'].includes(b?.kind)) {
            const ok = f.profile.boards.filter(x => ['chat', 'news', 'topic'].includes(x.kind));
            if (ok.length) { b = weighted(ok, x => x.traffic); Object.assign(s, { board: b.id, boardName: b.name }); }
        }
        s.kind = weighted(TOP_KINDS)[0];
        if (s.topic && !/^(热点|传闻)/.test(s.topic)) s.topic = null;
    }
    s.tags = KIND_TAG[s.kind] ? [KIND_TAG[s.kind]] : [];
    if (chance(.5)) s.titleStyle = '很短，6字以内';
    return s;
}
/* 结算里给帖子换作者（关注的人、专门找用户的人）：大佬照样换类型，回复数按新类型算 */
export function retarget(f, s, who) {
    const k = s.kind;
    Object.assign(s, { author: who, authorDesc: authorDesc(f.accounts[who], f), newName: null });
    topSlot(f, s);
    if (s.kind !== k) s.replies = Math.min(300, Math.round(s.replies * (REPLY_X[s.kind] ?? 1) / (REPLY_X[k] ?? 1)));
    if (f.accounts[who]?.tier === 'top' && !s.replies) s.replies = int(3, 12);
    return s;
}

/* 话题种子：一个论坛里不重复地发下去 */
function topicSeed(f, used) {
    const own = f.gen.topics ?? [];
    const list = own.length && (f.gen.strict || chance(.5)) ? own : TOPICS[f.gen.genre];
    const pool = list.filter(x => !used.has(x));
    const t = pick(pool.length ? pool : list);
    used.add(t);
    return t;
}

function listSlots(f, n, startI, seeds) {
    const p = f.profile, now = f.clock.now;
    const live = p.boards.filter(b => b.kind !== 'announce' && !b.off);
    const boards = live.length ? live : p.boards.filter(b => b.kind !== 'announce');
    const slots = [];
    for (let k = 0; k < n; k++) {
        const b = weighted(boards, x => x.traffic);
        // 改版：先定分区，作者只从有权限的人里挑
        let sec = pickSection(f, b);
        setGenCtx({ board: b.id, section: sec?.id ?? null });
        let kind = weighted(THREAD_KINDS[b.kind] ?? THREAD_KINDS.topic)[0];
        // 作者：新人版多是新面孔；其余常驻、路人混着来
        let author, desc, newName = null;
        const r = R();
        if (b.kind === 'newbie' ? r < .75 : r < .38) {
            if (chance(.5)) { newName = nameStyle(); author = null; desc = `新用户（网名风格：${newName}）`; }
            else { author = passer(f); desc = f.accounts[author].name; }
        } else {
            author = b.kind === 'newbie' ? pickResident(f, a => a.tier === 'newbie') ?? pickResident(f) : pickResident(f, a => a.tier !== 'top' || !['help', 'trade'].includes(b.kind));
            desc = authorDesc(f.accounts[author], f);
        }
        const top = f.accounts[author]?.tier === 'top' ? topSlot(f, { board: b.id, boardName: b.name, kind, author, topic: null }) : null;
        if (top) kind = top.kind;
        const ageMs = Math.min(40 * D, Math.max(40 * M, lognormal(Math.log(2.2 * D), 1)));
        let at = nightlyTime(dayStart(now - ageMs));
        if (at > now - 20 * M) at = now - int(20, 300) * M;
        let replies = chance(.11) ? 0 : Math.round(lognormal(1.75, 1.15) * (REPLY_X[kind] ?? 1) * Math.min(1.6, .7 + (now - at) / (4 * D)));
        replies = Math.min(999, top && !replies ? int(5, 20) : replies);
        let last = { at, by: author };
        if (replies > 0) {
            const lastAgo = Math.min(now - at - M, lognormal(Math.log(replies > 40 ? 40 * M : 3 * H), 1.4));
            const lastAt = Math.max(at + 2 * M, now - Math.max(M, lastAgo));
            last = { at: lastAt, by: chance(.55) ? pickResident(f) : passer(f) };
        }
        const views = replies ? Math.round(replies * real(12, 40) + int(15, 150)) : int(4, 60);
        const topic = top || ['委托', '组队', '新人报到'].includes(kind) || chance(.25) ? null : `话题:${topicSeed(f, seeds)}`;
        const bid = top?.board ?? b.id;
        if (bid !== b.id) sec = pickSection(f, p.boards.find(x => x.id === bid));
        // 改版 r5：事件库不再抽题（分区写法里的例子只当参考）
        const events = [];
        slots.push({
            i: startI + k, board: bid, section: sec?.id ?? null, boardName: sec ? `${top?.boardName ?? b.name}·${sec.name}${sec.anon ? '（匿名区，不署名）' : ''}` : top?.boardName ?? b.name, kind, tags: KIND_TAG[kind] ? [KIND_TAG[kind]] : [], author, authorDesc: desc, newName,
            at, replies, last, views, likes: Math.round(views * real(.004, .03)), titleStyle: top?.titleStyle ?? weighted(TITLE_STYLES)[0], topic: events.length ? null : topic, events, rank: top?.rank,
        });
    }
    setGenCtx(null);
    return slots;
}

/* 热点、传闻分给回复多的帖子（覆盖掉话题种子） */
function assignTopics(f, slots, usedTopics) {
    const p = f.profile, g = f.gen;
    const hot = p.hot.filter(h => !usedTopics.has(h));
    const pub = g.public.filter(h => !usedTopics.has(h));
    const byReplies = [...slots].filter(s => ['chat', 'news', 'topic', 'help'].includes(p.boards.find(b => b.id === s.board)?.kind)).sort((a, b) => b.replies - a.replies);
    const pool = shuffle(byReplies.slice(0, 10));
    for (const h of hot.slice(0, 2)) { const s = pool.shift(); if (!s) break; s.topic = `热点：${h}`; usedTopics.add(h); if (s.replies < 30) s.replies += int(20, 80); }
    for (const h of pub.slice(0, 1)) { const s = pool.shift(); if (!s) break; s.topic = `传闻：${h}`; usedTopics.add(h); }
}

function makeTask(f, s, o) {
    const now = f.clock.now;
    const id = uid(f, 'k');
    const deadline = s.at + int(2, 10) * D;
    let status = 'open', takenBy = null;
    const vets = () => pickResident(f, a => ['top', 'veteran', 'regular'].includes(a.tier));
    if (deadline < now) { status = chance(.55) ? 'done' : 'expired'; if (status === 'done') takenBy = vets(); }
    else if (chance(.25)) { status = 'taken'; takenBy = vets(); }
    const need = s.kind === '组队' ? int(3, 5) : 1;
    const applicants = Array.from({ length: weighted([[0, 3], [1, 3], [2, 2], [3, 1]])[0] }, () => pickResident(f)).filter((x, i, a) => x && a.indexOf(x) === i && x !== takenBy);
    f.tasks[id] = {
        id, title: '', issuer: s.author, thread: null, rank: s.rank ?? weighted(RANKS)[0], reward: str(o?.reward, 30) || '面议', location: str(o?.location, 30) || '未注明',
        deadline, status, takenBy, need, applicants, summary: str(o?.summary, 80),
    };
    return id;
}

const LIST_KEYS = ['标题', '开头', '网名', '报酬', '地点', '情况'];

const titleKey = t => t.replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();

export function applyList(f, slots, got) {
    let made = 0;
    const seen = new Set(Object.values(f.threads).map(t => titleKey(t.title)));
    for (const s of slots) {
        if (s.done) continue;
        const slot = got.get(String(s.i));
        if (!slot) continue;
        const v = parseFields(slot.name ? `${slot.name}：${slot.text}` : slot.text, LIST_KEYS);
        const title = str(v['标题'], 60).replace(/^["“「]|["”」]$/g, '');
        if (!title) continue;
        // 两批并行写，偶尔撞题：后来的那条直接不要
        if (seen.has(titleKey(title))) { s.done = true; continue; }
        seen.add(titleKey(title));
        let author = s.author;
        if (!author) {
            const want = str(v['网名'], 16).replace(/^[@＠]/, '');
            const taken = want && Object.values(f.accounts).some(a => a.name === want);
            setGenCtx({ board: s.board, section: s.section ?? null });
            author = passer(f, { named: want && !taken ? want : null });
            setGenCtx(null);
        }
        const id = uid(f, 't');
        const t = {
            id, board: s.board, section: s.section ?? null, title, author, at: s.at, tags: s.tags, pinned: 0, digest: s.replies > 80 && chance(.25), locked: false,
            views: s.views, replies: s.replies, likes: s.likes, heat: 0, last: { ...s.last, by: s.last.by ?? author }, excerpt: str(v['开头'], 120),
            floors: [], task: null, favorited: false, poll: null,
            seed: { kind: s.kind, brief: s.topic ?? '', len: OP_LEN[s.kind] ?? 'opMid', total: s.replies + 1, last: null },
        };
        if (s.replies === 0) t.last = { at: s.at, by: author };
        t.seed.last = { ...t.last };
        if ((s.kind === '委托' || s.kind === '组队') && f.profile.modules.tasks) {
            t.task = makeTask(f, { ...s, author }, { reward: v['报酬'], location: v['地点'], summary: v['情况'] });
            const k = f.tasks[t.task];
            k.title = title.replace(/^[【[][^】\]]*[】\]]\s*/, '');
            k.thread = id;
            if (k.status === 'done') t.tags = ['已完成'];
        }
        f.threads[id] = t;
        s.done = true;
        s.tid = id;
        made++;
    }
    return made;
}

/* 至少写出一个才算这次调用有效；没写到的留给下一轮补 */
export const anySlot = text => {
    const got = parseSlots(text);
    if (!got.size) throw new Error('一个都没写出来');
    return got;
};

/* 一次要完；被截断就只为缺的那几条再要一次，最多补三轮 */
export async function fill(slots, call, apply, rounds = 4) {
    for (let r = 0; r < rounds; r++) {
        const todo = slots.filter(s => !s.done);
        if (!todo.length) return;
        const got = await call(todo, r);
        const before = todo.length;
        apply(got);
        if (slots.filter(s => !s.done).length === before) throw new Error('这一轮一条都没写成，可能是格式不对');
    }
    if (slots.some(s => !s.done)) throw new Error(`还有 ${slots.filter(s => !s.done).length} 条没写出来`);
}

/* 置顶、欢迎通知、热度 */
/* 热度：回复越多越热，四天没人回就凉到底；用户点过推热门的另加，一天半退到三分之一多 */
export const fireHeat = (t, now) => t.fire ? t.fire.pts * Math.exp(-Math.max(0, now - t.fire.at) / (1.5 * D)) : 0;
export function heatOf(t, now) {
    const hrs = (now - t.last.at) / H;
    return Math.min(99, Math.round(Math.log2(t.replies + 1) * 14 * Math.max(.15, 1 - hrs / 96) + fireHeat(t, now)));
}

/* 结算时的新帖：用建站的名额逻辑，再把发帖时间挪进这段时间里，回复数按帖子的年纪算 */
/* open：前几个是普通新帖（后面的留给关注的人、膜拜热议，会换掉话题），传闻只放在这几个里 */
export function listSlotsIn(f, n, from, to, open = n) {
    const slots = listSlots(f, n, 1, new Set());
    const mine = slots.slice(0, open);
    // 聊天里刚传开的事：一件一个帖，放速报、闲聊这类版块（v0.10.31）。这次排的帖里没有这类版块的，挪一个过去
    const q = f.gen.pubQueue ?? [];
    const bk = s => f.profile.boards.find(b => b.id === s.board)?.kind;
    const fit = f.profile.boards.filter(b => b.kind === 'news').length ? ['news'] : ['chat', 'topic'];
    const ok = f.profile.boards.filter(b => fit.includes(b.kind) || b.kind === 'chat' || b.kind === 'topic');
    const free = s => !/^(热点|传闻)/.test(s.topic ?? '') && !s.rank;
    for (const s of [...mine.filter(x => fit.includes(bk(x))), ...mine.filter(x => ['chat', 'topic'].includes(bk(x))), ...mine]) {
        if (!q.length) break;
        if (!free(s)) continue;
        if (!['news', 'chat', 'topic'].includes(bk(s))) {
            if (!ok.length) continue;
            const b = weighted(ok, x => x.traffic);
            const sec = pickSection(f, b);
            Object.assign(s, { board: b.id, section: sec?.id ?? null, boardName: sec ? `${b.name}·${sec.name}` : b.name, kind: weighted(THREAD_KINDS[b.kind] ?? THREAD_KINDS.topic)[0], events: [] });
            s.tags = KIND_TAG[s.kind] ? [KIND_TAG[s.kind]] : [];
        }
        s.topic = `传闻：${q.shift()}`;
    }
    // 改版 r6.8：正文里写到的帖子，排在最前面，照正文的版块 / 分区 / 匿名 / 楼数来
    const seen = f.gen.seenPosts ?? [];
    for (const s of slots) {
        if (!seen.length) break;
        if (s.rank) continue;
        const x = seen.shift();
        const hay = `${x.title} ${x.what}`;
        // 版块名开头几个字在正文里出现得越多越像（「圣玛丽校园论坛」→「圣玛丽茶话间」）；分区名对上再加分，写了匿名就只挑匿名区
        const near = bb => { let k = 0; while (k < (bb.name ?? '').length && hay.includes(bb.name.slice(0, k + 1))) k++; return k; };
        const wantAnon = /匿名/.test(hay);
        let b = null, sec = null, best = 0;
        for (const bb of f.profile.boards.filter(z => z.on !== false)) {
            const nb = near(bb) * 2;
            for (const ss of [null, ...(bb.sections ?? []).filter(z => !z.off)]) {
                if (wantAnon && ss && !ss.anon) continue;
                const sc = nb + (ss && ss.name && hay.includes(ss.name) ? ss.name.length : 0) + (wantAnon && ss?.anon ? 3 : 0);
                if (sc > best) { best = sc; b = bb; sec = ss; }
            }
        }
        if (b) {
            sec ??= pickSection(f, b);
            Object.assign(s, { board: b.id, section: sec?.id ?? null, boardName: sec ? `${b.name}·${sec.name}` : b.name, kind: weighted(THREAD_KINDS[b.kind] ?? THREAD_KINDS.topic)[0], events: [] });
            s.tags = KIND_TAG[s.kind] ? [KIND_TAG[s.kind]] : [];
        }
        s.topic = `正文里写到论坛上有这个帖子，必须照正文写，标题就用「${x.title}」，内容、楼里的讨论要和正文对得上：${x.what}`;
        const cn = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
        const zh = /([一二两三四五六七八九]?)([十百])([一二三四五六七八九]?)\s*[多几余]?\s*[楼层]/.exec(x.what);
        const floors = /(\d+)\s*[多几余]?\s*[楼层]/.exec(x.what)?.[1]
            ?? (zh ? (cn[zh[1]] ?? 1) * (zh[2] === '百' ? 100 : 10) + (cn[zh[3]] ?? 0) : null);
        if (floors) s.minReplies = Math.min(300, Number(floors));
    }
    f.gen.seenPosts = seen;
    for (const s of slots) {
        s.at = sampleTime(from, to);
        const age = to - s.at;
        s.replies = chance(.2) ? 0 : Math.min(300, Math.round(lognormal(1.4, 1) * (REPLY_X[s.kind] ?? 1) * Math.min(1, age / D)));
        if (s.minReplies) s.replies = Math.max(s.replies, s.minReplies);
        if (f.accounts[s.author]?.tier === 'top' && !s.replies) s.replies = int(3, 12);
        s.last = s.replies ? { at: sampleTime(Math.min(to, s.at + 2 * M), to), by: chance(.6) ? pickResident(f) : passer(f) } : { at: s.at, by: s.author };
        s.views = s.replies ? Math.round(s.replies * real(12, 40) + int(10, 80)) : int(2, 40);
        s.likes = Math.round(s.views * real(.004, .03));
    }
    return slots;
}

function finish(f) {
    const p = f.profile, now = f.clock.now;
    const staff = Object.values(f.accounts).filter(a => a.kind === 'staff');
    const admin = staff.find(a => a.tier === 'admin') ?? staff[0];
    const rulesAt = Math.max(p.founded, now - int(20, 200) * D);
    f.threads.rules = {
        id: 'rules', board: 'announce', title: `【必读】${p.name}版规`, author: admin.id, at: rulesAt, tags: [], pinned: 2, digest: false, locked: true,
        views: Math.round(p.stats.members * real(.8, 2.5)), replies: 0, likes: Math.round(p.stats.members * real(.03, .1)), heat: 10,
        last: { at: rulesAt, by: admin.id }, excerpt: '', floors: [], task: null, favorited: false, poll: null,
        seed: { kind: '版规', brief: `站长发的版规。要点：${f.gen.rules.join('；') || '自拟'}`, len: 'opMid', total: 1, last: { at: rulesAt, by: admin.id } },
    };
    const tb = p.boards.find(b => b.kind === 'task');
    if (tb && p.modules.tasks) {
        const mod = f.accounts[tb.mods[0]] ?? admin;
        const at = now - int(30, 240) * D;
        f.threads.taskrule = {
            id: 'taskrule', board: tb.id, title: `${p.names.task}发单 / 接单须知`, author: mod.id, at, tags: [], pinned: 1, digest: false, locked: true,
            views: Math.round(p.stats.members * real(.3, 1)), replies: 0, likes: int(80, 600), heat: 8, last: { at, by: mod.id }, excerpt: '', floors: [], task: null, favorited: false, poll: null,
            seed: { kind: '须知', brief: `版主写的发${p.names.task}、接${p.names.task}的规矩：怎么写标题、报酬怎么担保、新人注意什么`, len: 'opMid', total: 1, last: { at, by: mod.id } },
        };
    }
    // 建好后不久可能有一帖在捧榜上的大佬（列表和起名同时写，建站时还不知道大佬叫什么，所以放到之后的结算里）
    if (p.modules.ranking && chance(.6)) f.talk = [{ type: 'worship' }];
    for (const t of Object.values(f.threads)) {
        if (t.pinned) continue;
        const hrs = (now - t.last.at) / H;
        t.heat = heatOf(t, now);
    }
    f.notices.push({ id: 'n1', type: 'system', at: f.accounts.me.joined + 2 * M, from: f.gen.system, post: null, thread: 'rules', text: `欢迎来到${p.name}。发帖前先看版规。`, read: false });
    // 「风云榜·一二三」按建好时的风云值排，不按名额顺序
    rerank(f);
    for (const a of Object.values(f.accounts)) delete a.pending;
}

/* ---------- 流程 ----------
 * 读资料 → 论坛设定（唯一带大资料的一次）→ 常驻用户和两批帖子列表同时写 */
export function newJob(chatId, { hint = '', src = {}, auto = false, strict = false, sums = null, preset = null } = {}) {
    return { chatId, hint, src, auto, strict, preset, step: 0, status: 'idle', error: '', detail: '', sub: '', data: sums ? { sums: { ...sums } } : {}, started: 0, parts: {} };
}

/* 存进聊天的那份：只留能接着建的部分 */
export const snapshot = job => ({ v: 1, hint: job.hint, src: job.src, auto: !!job.auto, strict: !!job.strict, preset: job.preset ?? null, step: job.step, status: job.status, error: job.error, detail: job.detail, parts: job.parts, data: job.data });

/* 从聊天里读回来：没跑完的记成暂停；常驻用户的名额在 castAll 里和 castSlots 是同一批对象，存盘后要重新连上 */
export function revive(chatId, s) {
    const job = newJob(chatId, { hint: s.hint ?? '', src: s.src ?? {}, auto: !!s.auto, strict: !!s.strict, preset: s.preset ?? null });
    Object.assign(job, { step: s.step ?? 0, status: s.status === 'error' ? 'error' : 'paused', error: s.error ?? '', detail: s.detail ?? '', parts: { ...(s.parts ?? {}) }, data: s.data ?? {} });
    const d = job.data;
    if (d.castAll && d.castSlots) d.castAll = [...d.castSlots, ...d.castAll.slice(d.castSlots.length)];
    for (const [k, v] of Object.entries(job.parts)) if (v === 'run') job.parts[k] = 'wait';
    return job;
}

export async function runJob(job, { onUpdate = () => {}, signal } = {}) {
    job.status = 'running';
    job.error = '';
    job.detail = '';
    job.started = Date.now();
    onUpdate();
    const d = job.data;
    const onProgress = (n, think) => { job.chars = n; job.think = think; };
    try {
        if (job.step === 0) {
            job.chars = 0;
            d.src = await gather(job.src, { signal, cache: d.sums ??= {}, onProgress, onSub: x => { job.sub = x; job.chars = 0; onUpdate(); } });
            job.step = 1;
            onUpdate();
        }
        if (job.step === 1) {
            job.chars = 0;
            const sp = setupParts(d.src, job.hint, job.strict);
            d.setup = await ask({ system: SYSTEM, world: sp.world, prompt: sp.task, parse: t => checkSetup(parseJson(t)), signal, onProgress });
            // 数据库里有当前时间：论坛从这个时间开始（年份不像真的就照模型给的）
            if (parseNow(d.src.dbNow) != null) d.setup.now = d.src.dbNow;
            const f = makeForum(d.setup, job.hint, { wi: job.src?.wi ?? null, strict: !!job.strict });
            // 改版：建站第一步选的预设（排版、版块、分区、身份组、规则）
            if (job.preset) applyState(f, job.preset, { build: true });
            // 数据库：没勾就一直不读；读的话记下现在的表，之后结算时比
            if (job.src?.db === false) f.gen.dbOff = true;
            const dbOn = !f.gen.dbOff && !!dbCheck(f);
            // 世界书快照：之后结算时比，新出来的才算新发生的事
            try { f.gen.wiSnap = (await wiFresh(f.gen.wi, null, { skipDb: dbOn })).snap; } catch { /* 第一次结算时再记 */ }
            // 整理过的世界书要点：重建时接着用
            const wiSum = Object.fromEntries(Object.entries(d.sums ?? {}).filter(([k]) => k.startsWith('wi:')));
            if (Object.keys(wiSum).length) f.gen.wiSum = wiSum;
            d.castSlots = castSlots(f);
            seedCast(f, d.castSlots);
            d.chars = d.src.chars.map((c, k) => ({ ...c, i: d.castSlots.length + k + 1 }));
            d.listSlots = [];
            const seeds = new Set();
            const used = new Set();
            for (let b = 0; b < LIST_TOTAL / LIST_BATCH; b++) {
                const slots = listSlots(f, LIST_BATCH, b * LIST_BATCH + 1, seeds);
                assignTopics(f, slots, used);
                d.listSlots.push(slots);
            }
            d.f = f;
            job.parts = { cast: 'wait', list: 'wait' };
            job.step = 2;
            onUpdate();
        }
        if (job.step === 2) {
            const f = d.f;
            const context = forumContext(f);
            const castAll = d.castAll ??= [...d.castSlots, ...d.chars.map(c => ({ i: c.i, char: c }))];
            // 几个请求同时在写：字数加起来显示
            const prog = new Map();
            const track = key => (n, think) => {
                prog.set(key, [n, think]);
                job.chars = [...prog.values()].reduce((x, v) => x + v[0], 0);
                job.think = [...prog.values()].reduce((x, v) => x + (v[1] || 0), 0);
            };
            const castTask = async () => {
                job.parts.cast = 'run'; onUpdate();
                await fill(castAll, todo => ask({
                    system: SYSTEM, context, prompt: castPrompt(f, todo.filter(s => !s.char), todo.filter(s => s.char).map(s => ({ ...s.char, i: s.i }))),
                    parse: anySlot, signal, onProgress: track('cast'),
                }), got => applyCast(f, castAll, got, d.src.chars));
                job.parts.cast = 'done'; onUpdate();
            };
            const listTask = async (slots, k) => {
                await fill(slots, todo => {
                    const existing = Object.values(f.threads).map(t => t.title).slice(-40);
                    return ask({ system: SYSTEM, context, prompt: listPrompt(f, todo, existing), parse: anySlot, signal, onProgress: track(`list${k}`) });
                }, got => { applyList(f, slots, got); onUpdate(); });
            };
            const lists = async () => {
                job.parts.list = 'run'; onUpdate();
                const res = await Promise.allSettled(d.listSlots.map((x, k) => (x.every(s => s.done) ? null : listTask(x, k))));
                const bad = res.find(r => r.status === 'rejected');
                if (bad) throw bad.reason;
                job.parts.list = 'done'; onUpdate();
            };
            const res = await Promise.allSettled([
                job.parts.cast === 'done' ? null : castTask().catch(e => { job.parts.cast = 'err'; throw e; }),
                job.parts.list === 'done' ? null : lists().catch(e => { job.parts.list = 'err'; throw e; }),
            ]);
            const bad = res.find(r => r.status === 'rejected');
            if (bad) throw bad.reason;
            settleCast(f, d.castSlots);
            // 改版 r4：核对分区（失败就跳过）
            if (!d.verified) {
                job.sub = '核对分区'; onUpdate();
                await verifySections(f, d.listSlots.flat().map(x => x.tid).filter(Boolean), signal);
                d.verified = true; job.sub = '';
            }
            // 帖子里写过的作者名字可能还是待定：起名完成后再统一描述
            finish(f);
            fixAuthors(f);
            job.step = STEPS.length;
        }
        signal?.throwIfAborted?.();
        job.status = 'done';
        onUpdate();
        return d.f;
    } catch (e) {
        // 取消或切走聊天：进度留着（已经存进聊天了），回来接着建
        if (signal?.aborted || e?.name === 'AbortError') return null;
        job.status = 'error';
        job.error = e?.message || String(e);
        job.detail = e?.detail || e?.stack || '';
        console.error('[stforum] 建站失败', e);
        onUpdate();
        return null;
    }
}

/* 改版：发帖作者不合规时换人，没有合适的人就新建路人 */
setPasser(f => passer(f));
