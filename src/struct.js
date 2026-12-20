/* ===== 改版新增（第二轮）：版块 · 分区 · 功能 · 身份组 · 论坛预设 =====
 * 数据都挂在论坛上：
 *   profile.groups    [{ id, name }]          身份组
 *   profile.myGroup   id                      用户自己属于哪组
 *   profile.boards[]  .sections [{ id, name, desc, anon, off, view, post }]  分区（view/post 为 null 时跟随版块）
 *                     .view / .post [组id]    空 = 所有人
 *                     .off  .hot              版块开关、这个版块显示热榜
 *   profile.modules   { tasks, ranking, hot, ads }   功能开关
 *   profile.names     { task, rank, hot, ads }       功能名字
 *   profile.mview     { tasks:[], ranking:[], hot:[], ads:[] }  功能谁能看
 *   thread.section    分区 id
 *   account.group     身份组 id
 *   f.ui.skin         这个论坛自己的风格（modern / classic / theme / campus）
 *   f.gen.customRules 论坛内容生成规则（两千字内）
 *   f.gen.stEntries   从酒馆预设导入的条目 [{ id, name, content, on, cat, tags }]
 *   f.ads             { day, items:[{ title, text }] }  广告位 */
import { weighted, pick } from './gen/rand.js';
import { normCalendar } from './gen/calendar.js';
import { touch } from './store.js';

export const MODULES = [['hot', '今日热榜'], ['ads', '广告'], ['tasks', '委托'], ['ranking', '风云榜']];
const NAME_KEY = { hot: 'hot', ads: 'ads', tasks: 'task', ranking: 'rank' };
/* 改版 r4：规则、事件库不限字数（只防误贴整本书的上限）；分区「怎么写」也放宽 */
export const RULES_MAX = 200000;
export const EVENTS_MAX = 400000;
export const GUIDE_MAX = 4000;
/* 估一下 token：中文大约一字一个，英文大约四个字母一个 */
export const tokens = t => { const s = String(t ?? ''); const cjk = (s.match(/[\u3000-\u9fff\uff00-\uffef]/g) ?? []).length; return Math.round(cjk + (s.length - cjk) / 4); };
const LOW = /老师|教师|教职|校友|家长|教练|管理|staff|teacher|alumni|admin/i;
const COLORS = ['#1677ff', '#c41d7f', '#d46b08', '#389e0d', '#722ed1', '#08979c', '#d48806', '#1d39c4'];

/* ---------- 读 ---------- */
export const groups = f => f?.profile?.groups ?? [];
export const hasGroups = f => groups(f).length > 0;
export const groupName = (f, id) => groups(f).find(g => g.id === id)?.name ?? '';
export const myGroup = f => f?.profile?.myGroup ?? null;
export const boardOf = (f, id) => f?.profile?.boards?.find(b => b.id === id) ?? null;
export const sectionIn = (b, id) => (id && b?.sections?.find(s => s.id === id)) || null;
export const sectionOf = (f, t) => sectionIn(boardOf(f, t?.board), t?.section);
export const moduleName = (f, k) => f?.profile?.names?.[NAME_KEY[k]] || MODULES.find(m => m[0] === k)?.[1] || k;
export const isCampus = f => f?.ui?.skin === 'campus';
/* 用户填过版块（预设）：原来的「站务公告」藏起来 */
export const custom = f => !!f?.profile?.custom;

const allow = (list, gid) => !Array.isArray(list) || !list.length || (gid != null && list.includes(gid));
function permList(f, bid, sid, key) {
    const b = boardOf(f, bid);
    if (!b) return null;
    const s = sectionIn(b, sid);
    return s && Array.isArray(s[key]) ? s[key] : b[key];
}
export const canPost = (f, gid, bid, sid = null) => !hasGroups(f) || allow(permList(f, bid, sid, 'post'), gid);
export const canView = (f, gid, bid, sid = null) => !hasGroups(f) || allow(permList(f, bid, sid, 'view'), gid);
export const userCan = (f, bid, sid = null) => canPost(f, myGroup(f), bid, sid);
export const userSees = (f, bid, sid = null) => canView(f, myGroup(f), bid, sid);
export const moduleOn = (f, k) => !!f?.profile?.modules?.[k] && allow(f.profile.mview?.[k], hasGroups(f) ? myGroup(f) : null);

/* 用户看得到的版块、分区 */
export function liveBoards(f) {
    return (f?.profile?.boards ?? []).filter(b => !b.off && !(custom(f) && b.kind === 'announce') && userSees(f, b.id));
}
export const liveSections = (f, b) => (b?.sections ?? []).filter(s => !s.off && userSees(f, b.id, s.id));
/* 帖子在不在用户能看的地方：版块关了、删了、没权限看的，列表里不出现 */
export function threadVisible(f, t) {
    const b = boardOf(f, t.board);
    if (!b) return false;
    if (b.off && !(b.kind === 'announce' && !custom(f))) return false;
    if (custom(f) && b.kind === 'announce') return false;
    if (!userSees(f, b.id, t.section)) return false;
    const s = sectionIn(b, t.section);
    return !(s && s.off);
}

/* ---------- 匿名区：显示时把作者遮掉 ---------- */
export const isAnon = (f, t) => !!sectionOf(f, t)?.anon;
export function mask(f, t, a) {
    if (!a || !t || !isAnon(f, t)) return a;
    return { ...a, id: 'anon', name: a.id === f.me ? '匿名（我）' : '匿名', avatar: null, title: '', level: 0, verified: false, alias: null, banned: false, group: null, anon: true };
}

/* ---------- 热榜 ---------- */
export function hotOf(f, bid, n = 5) {
    return Object.values(f.threads).filter(t => t.board === bid && !t.pinned && threadVisible(f, t))
        .sort((a, b) => (b.heat ?? 0) - (a.heat ?? 0) || b.replies - a.replies).slice(0, n);
}
export const hotSet = f => new Set(liveBoards(f).flatMap(b => hotOf(f, b.id).map(t => t.id)));

/* ---------- 生成时用：给帖子挑分区、给账号挑身份组 ---------- */
let genCtx = null;
export const setGenCtx = c => { genCtx = c; };
export const getGenCtx = () => genCtx;

export function pickSection(f, b, gid = null) {
    const secs = (b?.sections ?? []).filter(s => !s.off);
    if (!secs.length) return null;
    const w = s => (/公告|通知|notice|announce/i.test(s.name) ? .3 : s.anon ? .8 : 1) * (gid == null || canPost(f, gid, b.id, s.id) ? 1 : 0);
    const ok = secs.filter(s => w(s) > 0);
    return ok.length ? weighted(ok, w) : null;
}

const groupWeight = g => (LOW.test(g.name) ? .12 : 1);
export function pickGroup(f, c = genCtx) {
    const gs = groups(f);
    if (!gs.length) return null;
    let pool = c ? gs.filter(g => canPost(f, g.id, c.board, c.section)) : gs;
    if (!pool.length) pool = gs;
    return weighted(pool, groupWeight).id;
}
/* 作者筛选：当前生成的是哪个版块/分区，就只挑有发言权限的人（没分组的人先放行，之后补组） */
export const eligible = (f, a, c = genCtx) => !c || !hasGroups(f) || !a.group || canPost(f, a.group, c.board, c.section);

/* 每个版块的说明、分区、权限，写给生成用的模型看 */
export function structText(f) {
    const p = f.profile, g = f.gen ?? {};
    const gs = groups(f);
    const names = list => (Array.isArray(list) && list.length ? list.map(id => groupName(f, id)).filter(Boolean).join('、') : '');
    const lines = [];
    if (gs.length) lines.push(`【身份组】${gs.map(x => x.name).join('、')}。每个论坛用户都属于其中一组，只能在有发言权限的版块、分区里发帖和回复；没有权限的版块只能潜水看，看到的东西可以带回自己能发言的地方讨论。`);
    const bs = (p.boards ?? []).filter(b => !b.off && !(custom(f) && b.kind === 'announce'));
    if (bs.some(b => b.sections?.length || b.post?.length)) {
        lines.push('【版块与分区】');
        for (const b of bs) {
            const who = names(b.post);
            lines.push(`- ${b.name}：${b.desc || ''}${who ? `（只有 ${who} 能发言）` : ''}`);
            for (const s of (b.sections ?? []).filter(x => !x.off)) {
                const sw = Array.isArray(s.post) ? names(s.post) : '';
                lines.push(`  · ${s.name}：${s.desc || ''}${s.anon ? '（匿名区：帖子和回复都不署名）' : ''}${sw ? `（只有 ${sw} 能发）` : ''}`);
            }
        }
    }
    const rules = String(g.customRules ?? '').trim();
    if (rules) lines.push(`【论坛内容生成规则】（用户写的，优先照这个来）\n${rules}`);
    const st = (g.stEntries ?? []).filter(x => x.on && x.content?.trim());
    if (st.length) lines.push(`【写作风格参考】（从用户的酒馆预设导入，只学风格和内容要求，不改变论坛的输出格式）\n${st.map(x => x.content.trim()).join('\n\n')}`);
    return lines.join('\n');
}

/* ---------- 事件库（改版 r4）----------
 * 一行一个事件，开头挂标签：#分区名、#版块名、#版块名·分区名、#全部，可以挂好几个。没标签的行不算。
 * 生成某个分区的帖子时程序从对得上的行里抽几条，让模型从里面挑一个写；抽过的降低再抽中的机会 */
const TAG = /^#([^\s#]+)\s*/;
export function parseEvents(text) {
    const out = [];
    for (const raw of String(text ?? '').split('\n')) {
        let t = raw.trim();
        const tags = [];
        let m;
        while ((m = TAG.exec(t))) { tags.push(m[1].replace(/[-/.．・]/g, '·')); t = t.slice(m[0].length); }
        t = t.trim();
        if (tags.length && t) out.push({ tags, text: t });
    }
    return out;
}
const evKey = t => { let h = 2166136261; for (const c of t) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(36); };
export function eventsFor(f, b, sec) {
    if (!b) return [];
    const ok = new Set(['全部', b.name, ...(sec ? [sec.name, `${b.name}·${sec.name}`] : [])]);
    return parseEvents(f.gen?.events).filter(e => e.tags.some(t => ok.has(t)));
}
export function pickEvents(f, b, sec, n = 3) {
    const pool = eventsFor(f, b, sec);
    if (!pool.length) return [];
    f.gen.evUsed ??= {};
    const used = f.gen.evUsed, out = [];
    const left = [...pool];
    while (out.length < n && left.length) {
        const e = weighted(left, x => 1 / (1 + (used[evKey(x.text)] ?? 0)));
        left.splice(left.indexOf(e), 1);
        out.push(e.text);
    }
    for (const t of out) used[evKey(t)] = (used[evKey(t)] ?? 0) + 1;
    // 只记最近用过的：太多了就整体减半
    const ks = Object.keys(used);
    if (ks.length > 3000) for (const k of ks) { used[k] = Math.floor(used[k] / 2); if (!used[k]) delete used[k]; }
    return out;
}
/* 分区「怎么写」：生成这个分区的帖子时带上 */
export const guideOf = sec => String(sec?.guide ?? '').trim();

/* ---------- 发帖作者的权限：事后检查，不合规就改组或换人 ---------- */
let passerFn = null;
export const setPasser = fn => { passerFn = fn; };

function substitute(f, bid, sid, avoid, memo) {
    const key = `${avoid}|${bid}|${sid}`;
    if (memo.has(key)) return memo.get(key);
    const ok = a => a.id !== f.me && a.id !== avoid && a.group && canPost(f, a.group, bid, sid);
    const res = Object.values(f.accounts).filter(a => (a.kind === 'resident' || a.kind === 'staff') && ok(a));
    const pas = Object.values(f.accounts).filter(a => a.kind === 'passer' && ok(a));
    let id = (res.length && Math.random() < .6 ? pick(res) : pick(pas) ?? pick(res))?.id;
    if (!id && passerFn) {
        id = passerFn(f);
        const g = groups(f).filter(x => canPost(f, x.id, bid, sid));
        if (f.accounts[id]) f.accounts[id].group = g.length ? weighted(g, groupWeight).id : null;
    }
    id ??= avoid;
    memo.set(key, id);
    return id;
}

export function fixAuthors(f) {
    if (!f || f.gen?.sample || !hasGroups(f)) return 0;
    let changed = 0;
    const me = f.accounts[f.me];
    if (me && myGroup(f) && me.group !== myGroup(f)) { me.group = myGroup(f); changed++; }
    // 还没分组的账号（以前建的、私信里来的人）：先随机补一个，下面再按发过帖的地方调整
    for (const a of Object.values(f.accounts)) if (!a.group && a.id !== f.me) { a.group = pickGroup(f, null); changed++; }
    const ids = groups(f).map(g => g.id);
    const memo = new Map();
    // 换了人以后，替补的人自己的发帖地方也变了：再查一遍，最多几轮
    for (let pass = 0; pass < 4; pass++) {
        let moved = 0;
        const need = new Map();
        const add = (aid, t, ref) => {
            if (!aid || aid === f.me || String(aid).startsWith('?') || !f.accounts[aid]) return;
            if (!need.has(aid)) need.set(aid, []);
            need.get(aid).push({ bid: t.board, sid: t.section ?? null, ref });
        };
        for (const t of Object.values(f.threads)) add(t.author, t, { t });
        for (const p of Object.values(f.posts)) {
            const t = f.threads[p.thread];
            if (!t) continue;
            add(p.author, t, { p });
            for (const s of p.subs ?? []) add(s.author, t, { s });
        }
        for (const [aid, list] of need) {
            const a = f.accounts[aid];
            const fits = g => list.every(x => canPost(f, g, x.bid, x.sid));
            if (a.group && fits(a.group)) continue;
            const full = ids.filter(fits);
            if (full.length) { a.group = weighted(full.map(id => groups(f).find(g => g.id === id)), groupWeight).id; moved++; continue; }
            const best = ids.map(g => [g, list.filter(x => canPost(f, g, x.bid, x.sid)).length]).sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
            a.group = best;
            moved++;
            for (const x of list) {
                if (canPost(f, best, x.bid, x.sid)) continue;
                const sub = substitute(f, x.bid, x.sid, aid, memo);
                if (x.ref.t) { x.ref.t.author = sub; if (x.ref.t.last?.by === aid) x.ref.t.last.by = sub; }
                if (x.ref.p) x.ref.p.author = sub;
                if (x.ref.s) x.ref.s.author = sub;
            }
        }
        changed += moved;
        if (!moved) break;
        memo.clear();
    }
    if (changed) touch();
    return changed;
}

/* ---------- 预设 / 编辑器的状态 ----------
 * 预设、建站页、设定页都用同一个形状：
 * { v, layout, groups, myGroup, boards:[{ id, name, desc, off, hot, view, post, sections:[...] }], modules:{ k:{ on, name, view } }, rules, st:[...] } */
let idSeq = 0;
export const newId = p => `${p}${Date.now().toString(36)}${(idSeq++).toString(36)}`;

export function blankState() {
    return { v: 1, layout: '', groups: [], myGroup: null, boards: [], modules: Object.fromEntries(MODULES.map(([k, n]) => [k, { on: k === 'hot' || k === 'ads', name: n, view: [] }])), rules: '', events: '', st: [] };
}

const arr = v => (Array.isArray(v) ? v : []);
const s = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const ids = (v, ok) => (Array.isArray(v) ? v.filter(x => ok.has(x)) : []);

/* 导入的、旧版的都整理成规整的样子 */
export function normalize(x) {
    const st = blankState();
    if (!x || typeof x !== 'object') return st;
    st.layout = ['modern', 'classic', 'theme', 'campus'].includes(x.layout) ? x.layout : '';
    st.groups = arr(x.groups).filter(g => g && s(g.name).trim()).map(g => ({ id: s(g.id, 40) || newId('g'), name: s(g.name, 16).trim() }));
    const gid = new Set(st.groups.map(g => g.id));
    st.myGroup = gid.has(x.myGroup) ? x.myGroup : null;
    st.boards = arr(x.boards).filter(b => b && s(b.name).trim()).slice(0, 12).map(b => ({
        id: s(b.id, 40) || newId('b'), name: s(b.name, 16).trim(), desc: s(b.desc, 80), off: !!b.off, hot: b.hot !== false,
        view: ids(b.view, gid), post: ids(b.post, gid),
        sections: arr(b.sections).filter(c => c && s(c.name).trim()).slice(0, 12).map(c => ({
            id: s(c.id, 40) || newId('s'), name: s(c.name, 12).trim(), desc: s(c.desc, 80), guide: s(c.guide, GUIDE_MAX), anon: !!c.anon, off: !!c.off,
            view: Array.isArray(c.view) ? ids(c.view, gid) : null, post: Array.isArray(c.post) ? ids(c.post, gid) : null,
        })),
    }));
    for (const [k] of MODULES) {
        const m = x.modules?.[k];
        if (m) st.modules[k] = { on: !!m.on, name: s(m.name, 8).trim() || st.modules[k].name, view: ids(m.view, gid) };
    }
    st.rules = s(x.rules, RULES_MAX);
    // 改版 r5：事件库不要了，旧的事件按分区接到「这个分区怎么写」末尾当例子
    st.events = '';
    if (s(x.events, EVENTS_MAX).trim()) mergeEvents(st.boards, s(x.events, EVENTS_MAX));
    st.calendar = Array.isArray(x.calendar) ? normCalendar(x.calendar) : null;
    // 改版 r6：自己捏的 NPC、角色卡里角色的身份组
    st.npcs = (Array.isArray(x.npcs) ? x.npcs : []).slice(0, 60).map(n => ({
        id: s(n?.id, 40) || newId('n'), name: s(n?.name, 20).trim(), group: gid.has(n?.group) ? n.group : null,
        real: s(n?.real, 600), style: s(n?.style, 120), freq: ['high', 'mid', 'low'].includes(n?.freq) ? n.freq : 'mid',
    }));
    st.charGroups = {};
    for (const [k, v] of Object.entries(x.charGroups ?? {})) st.charGroups[String(k).slice(0, 40)] = gid.has(v) ? v : null;
    st.st = arr(x.st).filter(e => e && s(e.content, 20000).trim()).map(e => ({ id: s(e.id, 60) || newId('e'), name: s(e.name, 60) || '条目', content: s(e.content, 20000), on: e.on !== false, cat: ['ok', 'warn', 'bad'].includes(e.cat) ? e.cat : 'ok', tags: arr(e.tags).map(t => s(t, 12)).slice(0, 6) }));
    return st;
}

/* 论坛现在的样子 → 编辑器状态 */
export function stateOf(f) {
    const p = f.profile, g = f.gen ?? {};
    return normalize({
        layout: f.ui?.skin ?? '',
        groups: p.groups ?? [], myGroup: p.myGroup ?? null,
        boards: (p.boards ?? []).filter(b => b.kind !== 'announce').map(b => ({ id: b.id, name: b.name, desc: b.desc, off: b.off, hot: b.hot, view: b.view, post: b.post, sections: b.sections ?? [] })),
        modules: Object.fromEntries(MODULES.map(([k]) => [k, { on: !!p.modules?.[k], name: moduleName(f, k), view: p.mview?.[k] ?? [] }])),
        rules: g.customRules ?? '', events: g.events ?? '', st: g.stEntries ?? [], calendar: g.calendar ?? [],
        npcs: g.npcs ?? [],
        charGroups: Object.fromEntries(Object.values(f.accounts ?? {}).filter(a => a.kind === 'character' && a.charRef).map(a => [a.charRef, a.group ?? null])),
    });
}

/* 旧事件库 → 分区写法里的例子。带季节、节日的不要（交给日历），#全部 的不要；每个分区最多 8 条 */
const SEASONAL = /圣诞|万圣|感恩|雪|冬|夏|春假|暑假|寒假|返校|舞会|Prom|超级碗|新年|跨年|情人节|骄傲月|毕业|期中|期末|开学|南瓜|丑毛衣|假期|放假|独立日|复活节|火鸡|烟花|音乐会|义卖/i;
export function mergeEvents(boards, text) {
    const add = new Map();
    for (const ev of parseEvents(text)) {
        if (SEASONAL.test(ev.text)) continue;
        for (const t of ev.tags) {
            if (t === '全部') continue;
            const [bn, sn] = t.includes('·') ? t.split('·') : [null, t];
            for (const b of boards) {
                if (bn && b.name !== bn) continue;
                for (const c of b.sections ?? []) {
                    if (c.name !== sn) continue;
                    const list = add.get(c) ?? [];
                    if (list.length < 8 && !list.includes(ev.text)) list.push(ev.text);
                    add.set(c, list);
                }
            }
        }
    }
    for (const [c, list] of add) {
        if (!list.length) continue;
        const line = `例子：${list.join('；')}`;
        c.guide = `${c.guide ? `${c.guide.trim()}\n` : ''}${line}`.slice(0, GUIDE_MAX);
    }
}

function boardStats(f, traffic) {
    const members = f.profile.stats?.members ?? 5000;
    const threads = Math.round(members * traffic * (.008 + Math.random() * .022));
    return { threads, posts: Math.round(threads * (12 + Math.random() * 18)), today: Math.round(traffic * Math.sqrt(members) * (.06 + Math.random() * .14)) };
}

/* 编辑器状态 → 写回论坛。replaceBoards：建站时用户填了版块就整个换掉；设定里保存时按 id 合并，保留统计和版主 */
/* applyState 之后要做的事（NPC 同步在 gen/npc.js，避免循环引用，由入口注册） */
let stateHook = null;
export const setStateHook = fn => { stateHook = fn; };
export function applyState(f, x, { build = false } = {}) {
    const st = normalize(x);
    const p = f.profile;
    if (st.layout) f.ui = { ...(f.ui ?? {}), skin: st.layout };
    p.groups = st.groups;
    p.myGroup = st.myGroup;
    if (st.boards.length || !build) {
        const old = new Map((p.boards ?? []).map(b => [b.id, b]));
        const announce = (p.boards ?? []).find(b => b.kind === 'announce');
        const next = st.boards.map((b, i) => {
            const o = old.get(b.id);
            const base = o ?? { id: b.id, kind: 'chat', traffic: 3, color: COLORS[i % COLORS.length], icon: 'comments', mods: [], stats: boardStats(f, 3) };
            return { ...base, name: b.name, desc: b.desc, off: b.off, hot: b.hot, view: b.view, post: b.post, sections: b.sections };
        });
        if (build && st.boards.length) p.custom = true;
        // 原来的「站务公告」留着（版规帖还在里面）；用户自己填了版块时不显示
        p.boards = announce ? [announce, ...next] : next;
    }
    p.modules ??= {};
    p.names ??= {};
    p.mview ??= {};
    // 建站时没填版块：委托、排行照 AI 按世界观定的来，只管热榜和广告
    const keepAi = build && !st.boards.length;
    for (const [k] of MODULES) {
        if (keepAi && (k === 'tasks' || k === 'ranking')) continue;
        p.modules[k] = st.modules[k].on;
        p.names[NAME_KEY[k]] = st.modules[k].name;
        p.mview[k] = st.modules[k].view;
    }
    f.gen ??= {};
    f.gen.customRules = st.rules;
    f.gen.events = st.events;
    if (st.calendar) f.gen.calendar = st.calendar;
    f.gen.npcs = st.npcs;
    f.gen.charGroups = st.charGroups;
    stateHook?.(f, st);
    f.gen.stEntries = st.st;
    fixAuthors(f);
    touch();
    return f;
}

/* ---------- 广告位：每过一个论坛日换一批 ---------- */
export const adDay = f => Math.floor((f?.clock?.now ?? 0) / 86400e3);
export const adsStale = f => !f.ads || f.ads.day !== adDay(f) || !f.ads.items?.length;
