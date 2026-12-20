import { config } from './config.js';
import { liveSpeed } from './gen/clock.js';
/* 每个聊天一份论坛，存在聊天的 metadata 里：跟着聊天文件走，分支、导出都会带上 */
const ctx = () => SillyTavern.getContext();
const KEY = 'stforum';
const SCHEMA = 1;

const isCurrent = chatId => !!chatId && ctx().getCurrentChatId?.() === chatId;

export function forumOf(chatId) {
    if (!isCurrent(chatId)) return null;
    const f = ctx().chatMetadata?.[KEY];
    return f && f.schema === SCHEMA ? f : null;
}

export const hasForum = chatId => !!forumOf(chatId);

/* 写入：只有还停在同一个聊天时才写，免得生成途中切了聊天，把论坛写进别的聊天 */
export function setForum(chatId, f) {
    if (!isCurrent(chatId)) return false;
    ctx().chatMetadata[KEY] = f;
    dirty = true;
    flush();
    return true;
}

export function clearForum(chatId) {
    if (!isCurrent(chatId)) return false;
    delete ctx().chatMetadata[KEY];
    dirty = true;
    flush();
    return true;
}

/* 建站进度：每走一步存一次，关掉页面、切走聊天后回来接着建。和论坛分开存，旧论坛在新的建好之前不动 */
const JOB = 'stforum_build';
export const jobOf = chatId => (isCurrent(chatId) ? ctx().chatMetadata?.[JOB] ?? null : null);
export function saveJob(chatId, snap, now = false) {
    if (!isCurrent(chatId)) return false;
    ctx().chatMetadata[JOB] = snap;
    // 走完一步立刻写盘（防抖要等一秒多，这时关掉页面这一步就白做了）
    if (now) { dirty = false; ctx().saveMetadata(); } else { dirty = true; flush(); }
    return true;
}
export function clearJob(chatId) {
    if (!isCurrent(chatId) || !ctx().chatMetadata?.[JOB]) return false;
    delete ctx().chatMetadata[JOB];
    dirty = true;
    flush();
    return true;
}

let dirty = false;
export const touch = () => { dirty = true; };
export function flush() {
    if (!dirty) return;
    dirty = false;
    ctx().saveMetadataDebounced();
}

/* 查询 */
export const acc = (f, id) => f.accounts[id];
export const me = f => f.accounts[f.me];
export const board = (f, id) => f.profile.boards.find(b => b.id === id);
export const postsOf = (f, t) => t.floors.map(id => f.posts[id]);
export const opOf = (f, t) => f.posts[`${t.id}#1`] ?? null;
export const generated = t => Math.max(0, t.floors.length - 1);
export const lastFloor = t => t.replies + 1;

export function nameMap(f) {
    const m = new Map();
    for (const a of Object.values(f.accounts)) m.set(a.name, a.id);
    return m;
}

export function unread(f) {
    const n = f.notices.filter(x => !x.read).length;
    const d = Object.values(f.dms).reduce((s, x) => s + (x.unread || 0), 0);
    return { notices: n, dms: d, total: n + d };
}

export function daysSinceJoin(f) {
    return (f.clock.now - me(f).joined) / 86400e3;
}

/* 修改。每次用户操作把论坛时钟往前推一点，保证先后顺序 */
/* 论坛时钟：论坛开着时按现实时间 × 流速走，关着、标签页在后台时停；一次最多补 30 分钟现实时间（挂机不会一下跳很远） */
const LIVE_CAP = 30 * 60e3;
export function syncClock(f) {
    const c = f.clock, t = Date.now();
    if (c.real) c.now += Math.round(Math.min(Math.max(0, t - c.real), LIVE_CAP) * liveSpeed());
    c.real = t;
    touch();
    return c.now;
}
export function startClock(f) { if (f?.clock) { f.clock.real = Date.now(); touch(); } }
export function stopClock(f) { if (f?.clock?.real) { syncClock(f); f.clock.real = null; } }
/* 用户的每个动作：先对一下钟，再保证时间往前走了一点（同一秒里发两条也分得开先后） */
const tick = f => {
    const before = f.clock.now;
    syncClock(f);
    if (f.clock.now - before < 1000) f.clock.now = before + 1000;
    return f.clock.now;
};
const uid = (f, p) => `${p}${f.seq++}`;

export function createThread(f, { board: b, section = null, title, text, tags = [] }) {
    const now = tick(f);
    const id = uid(f, 'u');
    const op = { id: `${id}#1`, thread: id, floor: 1, author: f.me, at: now, text, likes: 0, liked: false, subs: [], subTotal: 0 };
    f.posts[op.id] = op;
    f.threads[id] = {
        id, board: b, section, title, author: f.me, at: now, tags, pinned: 0, digest: false, locked: false, views: 1, replies: 0, likes: 0, heat: 0,
        last: { at: now, by: f.me }, excerpt: '', floors: [op.id], task: null, favorited: false, poll: null, mine: true,
    };
    me(f).stats.threads++;
    return id;
}

/* 风云榜：首页侧栏、榜单页、头衔都按这一份排名（同分时委托多的在前） */
export function fameRank(f) {
    return Object.values(f.accounts)
        .filter(a => a.fame > 0 && !['staff', 'system', 'official'].includes(a.kind))
        .sort((x, y) => y.fame - x.fame || (y.tasksDone ?? 0) - (x.tasksDone ?? 0) || (x.id < y.id ? -1 : 1));
}

/* 「榜名·一二三」头衔跟着名次走：前几名（建站时的大佬人数，最多 5）拿头衔，掉出去的换回原来的头衔 */
export function rerank(f) {
    const p = f.profile;
    if (!p.modules?.ranking) return;
    const all = Object.values(f.accounts);
    p.rankN ??= Math.min(5, Math.max(1, all.filter(a => a.titleKind === 'fame').length));
    const top = fameRank(f).slice(0, p.rankN);
    const keep = new Set(top.map(a => a.id));
    for (const a of all) {
        if (a.titleKind !== 'fame' || keep.has(a.id)) continue;
        a.title = a.baseTitle ?? '';
        a.titleKind = a.baseTitleKind;
        delete a.baseTitle;
        delete a.baseTitleKind;
    }
    top.forEach((a, i) => {
        if (a.titleKind !== 'fame') { a.baseTitle = a.title ?? ''; a.baseTitleKind = a.titleKind; }
        a.title = `${p.names?.rank ?? '风云榜'}·${'一二三四五'[i]}`;
        a.titleKind = 'fame';
    });
    touch();
}

/* 用户自己的主题、回复、获赞按论坛里实际有的算，和个人主页的列表对得上；别人的是建站时定的（含没生成的旧帖） */
export function statsOf(f, a) {
    if (!a || a.id !== f.me) return a?.stats ?? { threads: 0, posts: 0, likes: 0 };
    let threads = 0, posts = 0, likes = 0;
    for (const t of Object.values(f.threads)) if (t.author === f.me) threads++;
    for (const p of Object.values(f.posts)) {
        if (p.author === f.me && !p.deleted) {
            likes += p.likes ?? 0;
            if (p.floor > 1 && !p.hidden) posts++;
        }
        for (const s of p.subs) if (s.author === f.me) { posts++; likes += s.likes ?? 0; }
    }
    return { threads, posts, likes };
}

export function replyThread(f, tid, text, quote = null) {
    const t = f.threads[tid];
    const now = tick(f);
    const floor = t.replies + 2;
    const id = `${tid}#${floor}`;
    f.posts[id] = { id, thread: tid, floor, author: f.me, at: now, text, likes: 0, liked: false, deleted: null, hidden: false, quote, replyTo: null, subs: [], subTotal: 0 };
    t.floors.push(id);
    t.replies++;
    t.last = { at: now, by: f.me };
    me(f).stats.posts++;
    return id;
}

export function replySub(f, pid, text, to = null) {
    const p = f.posts[pid];
    const now = tick(f);
    p.subs.push({ id: `${pid}.${p.subs.length + 1}`, author: f.me, at: now, text, to, likes: 0, liked: false, mine: true });
    p.subTotal++;
    f.threads[p.thread].last = { at: now, by: f.me };
    me(f).stats.posts++;
}

export function toggleLike(f, pid) {
    touch();
    const p = f.posts[pid];
    if (!p) return;
    p.liked = !p.liked;
    p.likes += p.liked ? 1 : -1;
}

export function vote(f, tid, i) {
    touch();
    const poll = f.threads[tid]?.poll;
    if (!poll || poll.voted !== null) return;
    poll.voted = i;
    poll.options[i].votes++;
}

export function toggleFavorite(f, tid) {
    touch();
    const t = f.threads[tid];
    t.favorited = !t.favorited;
}

export function toggleFollow(f, aid) {
    touch();
    const a = f.accounts[aid];
    a.followed = !a.followed;
}

export function acceptTask(f, kid) {
    const k = f.tasks[kid];
    if (k.status !== 'open') return false;
    k.status = 'taken';
    k.takenBy = f.me;
    k.mine = { at: tick(f) };
    return true;
}

export function abandonTask(f, kid) {
    touch();
    const k = f.tasks[kid];
    if (k.takenBy !== f.me || k.mine?.delivered) return;
    k.status = 'open';
    k.takenBy = null;
    k.mine = null;
    // 委托人还没发的私信（交代、催进度）都撤掉
    for (const d of Object.values(f.dms)) if (d.queue) d.queue = d.queue.filter(q => q.kid !== kid);
}

/* 交付：等委托人来确认 */
export function deliverTask(f, kid, text) {
    const k = f.tasks[kid];
    if (k.takenBy !== f.me || k.status !== 'taken') return false;
    k.mine ??= { at: f.clock.now };
    k.mine.delivered = { at: tick(f), text };
    return true;
}

export function dmWith(f, aid) {
    let d = Object.values(f.dms).find(x => x.with === aid);
    if (!d) {
        touch();
        const id = uid(f, 'dm');
        d = f.dms[id] = { id, with: aid, unread: 0, msgs: [] };
    }
    return d;
}

export function sendDm(f, did, text) {
    const d = f.dms[did];
    d.msgs.push({ from: f.me, at: tick(f), text });
}

export function readDm(f, did) {
    touch();
    if (f.dms[did]) f.dms[did].unread = 0;
}

export function readNotices(f, types) {
    touch();
    for (const n of f.notices) if (types.includes(n.type)) n.read = true;
}

export function updateMe(f, patch) {
    touch();
    Object.assign(me(f), patch);
}

export function updateProfile(f, patch) {
    touch();
    Object.assign(f.profile, patch);
}

/* 排序与筛选 */
export function listThreads(f, { board: b = 'all', sort = 'reply' } = {}) {
    const every = Object.values(f.threads);
    const inBoard = b === 'all' ? every : every.filter(t => t.board === b);
    // 全站置顶到处都显示，版块置顶只在本版块显示
    const pinned = every.filter(t => t.pinned === 2 || (t.pinned === 1 && b !== 'all' && t.board === b))
        .sort((x, y) => y.pinned - x.pinned || y.at - x.at);
    let rest = inBoard.filter(t => !pinned.includes(t));
    if (sort === 'digest') rest = rest.filter(t => t.digest);
    const key = { reply: t => t.last.at, new: t => t.at, hot: t => t.heat * 1e13 + t.last.at, digest: t => t.last.at }[sort] ?? (t => t.last.at);
    rest.sort((x, y) => key(y) - key(x));
    return { pinned, rest };
}

export function search(f, q) {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const hits = [];
    for (const t of Object.values(f.threads)) {
        const op = opOf(f, t);
        const hay = `${t.title} ${t.excerpt} ${op?.text ?? ''}`.toLowerCase();
        if (words.every(w => hay.includes(w))) hits.push({ t, inTitle: words.some(w => t.title.toLowerCase().includes(w)) });
    }
    return hits.sort((a, b) => b.inTitle - a.inTitle || b.t.last.at - a.t.last.at).map(h => h.t);
}
