/* 结算：打开论坛（以及刷新、回首页）时，把剧情里过去的这段时间补上。
 * 现在几点由模型看新消息判断；谁回帖、回几条、开几个新帖由代码定，模型只写新帖和给用户的回复 */
import { ask, parseSlots } from '../llm.js';
import { SYSTEM, TIME_SYSTEM, timePrompt, NEWS_SYSTEM, newsPrompt, listPrompt, forumContext, dmPrompt, ratePrompt, inviteWhy, dmWhy } from './prompts.js';
import { relOf, bumpRel, relLine, relMemos } from './rel.js';
import { newFace, wantCard, cardText, userCardText, fillCards, PHOTO_ASK } from './cards.js';
import { cleanMessage, wiFresh } from './context.js';
import { dbState, dbCheck } from './db.js';
import { verifySections } from './verify.js';
import { follow, readStatus, scanStatus } from './clock.js';
import { listSlotsIn, applyList, fill, anySlot, heatOf, fireHeat, pickResident, passer, retarget } from './build.js';
import { genPage, genSubs, PER, descOf, cleanText, prio } from './thread.js';
import { rerank, dmWith, fameRank } from '../store.js';
import { config } from '../config.js';
import { plain } from '../ui.js';
import { makeDate, acceptDate, parseWhen, dateLine, judgeItems, parseJudge, syncNote, briefDates, LIVE, STATUS } from './dates.js';
import { int, real, chance, pick, weighted, lognormal, poisson, hourMean, sampleTime } from './rand.js';

const M = 60e3, H = 3600e3, D = 86400e3;
const ctx = () => SillyTavern.getContext();
const uid = (f, p) => `${p}${f.seq++}`;
/* 一次结算最多开几个新帖：隔了很久再打开，也不一次跑一堆请求 */
export const MAX_NEW = 15;
/* 一次结算最多为用户写几回（回帖、私信、@，每回一个请求），剩下的下次接着写 */
const MAX_MINE = 8;
/* 模型判断失败时：每条消息算 10 分钟，最多两天 */
const PER_MSG = 10 * M;
/* 帖子被顶起来以后热度消退的快慢 */
const TAU = 1.5 * D;

const texts = list => list.filter(m => m && !m.is_system && typeof m.mes === 'string' && m.mes.trim());

/* ---------- 一、过了多久：模型看新消息判断（能看出“第二天”“三天后”） ---------- */
const CN = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function cnNum(s) {
    if (/^\d+(\.\d+)?$/.test(s)) return +s;
    if (s === '半') return .5;
    let n = 0, cur = 0;
    for (const ch of s) {
        if (ch === '十') { n += (cur || 1) * 10; cur = 0; } else if (ch in CN) cur = CN[ch]; else return NaN;
    }
    return n + cur;
}
const unitMs = u => /年/.test(u) ? 365 * D : /月/.test(u) ? 30 * D : /周|星期|礼拜/.test(u) ? 7 * D : /天|日/.test(u) ? D : /时|钟头/.test(u) ? 60 * M : M;
/* 「过了：2天5小时」「过了：半小时」「过了：三天」→ 毫秒；读不出来是 null */
export function parseElapsed(text) {
    const s = String(text).match(/过了[：:]\s*([^\n]+)/)?.[1] ?? String(text);
    let total = 0, hit = false;
    // 「一个半小时」「两天半」：多出来的半个单位
    for (const m of s.matchAll(/([\d.]+|[零一二两三四五六七八九十]+|半)\s*(个半|个)?\s*(年|月|星期|礼拜|周|天|日|小时|钟头|分钟|分)(半)?/g)) {
        const n = cnNum(m[1]) + (m[2] === '个半' || m[4] ? .5 : 0);
        if (Number.isNaN(n)) continue;
        total += n * unitMs(m[3]);
        hit = true;
    }
    if (hit) return total;
    return /不到|几乎没|刚刚|几秒|片刻/.test(s) ? M : null;
}

/* 聊天里传开的事（v0.10.31）：「传开：短名｜一句话」，进论坛的公开事件和热点，排进接下来的新帖 */
function parseNews(text) {
    const out = [];
    for (const m of String(text).matchAll(/^\s*传开[:：]\s*([^｜|\n]+?)\s*[｜|]\s*(.+?)\s*$/gm)) {
        const title = m[1].replace(/[「」]/g, '').trim().slice(0, 16), what = m[2].trim().slice(0, 80);
        if (title && what && !/^(无|没有)/.test(title)) out.push({ title, what });
    }
    return out.slice(0, 3);
}
/* 改版 r6.8：正文里写到的论坛帖子 */
function parseForumSeen(text) {
    const out = [];
    for (const m of String(text).matchAll(/^\s*论坛上[:：]\s*([^｜|\n]+?)\s*[｜|]\s*(.+?)\s*$/gm)) {
        const title = m[1].replace(/[「」《》]/g, '').trim().slice(0, 30), what = m[2].trim().slice(0, 160);
        if (title && what && !/^(无|没有)/.test(title)) out.push({ title, what });
    }
    return out.slice(0, 2);
}
function addNews(f, news) {
    const g = f.gen, p = f.profile;
    for (const n of news.filter(x => x.seen)) {
        if ((g.seenPosts ?? []).some(x => x.title === n.title)) continue;
        (g.seenPosts ??= []).push({ title: n.title, what: n.what });
    }
    g.seenPosts = (g.seenPosts ?? []).slice(-4);
    news = news.filter(x => !x.seen);
    for (const n of news) {
        if (g.public?.includes(n.what) || p.hot?.includes(n.title)) continue;
        g.public = [...(g.public ?? []), n.what].slice(-8);
        p.hot = [n.title, ...(p.hot ?? []).filter(h => h !== n.title)].slice(0, 6);
        (g.pubQueue ??= []).push(n.what);
    }
    g.pubQueue = (g.pubQueue ?? []).slice(-4);
}

/* db：数据库新记的（v0.11.5）；known：数据库里的时间已经走了这么久，不用再问过了多久 */
async function judgeTime(f, chat, from, signal, items = [], out = new Map(), news = [], wi = null, db = null, known = null) {
    const msgs = texts(chat.slice(from));
    if (!msgs.length) return known ?? 0;
    const fallback = Math.min(msgs.length * PER_MSG, 2 * D);
    const before = texts(chat.slice(Math.max(0, from - 2), from)).map(m => `${m.name}：${cleanMessage(m.mes).slice(-200)}`);
    // 消息多时每条少给一点；跳时间的话多半写在开头
    const cap = Math.max(100, Math.floor(9000 / msgs.length));
    const line = m => {
        const t = cleanMessage(m.mes);
        return `${m.name}：${t.length > cap ? `${t.slice(0, Math.ceil(cap * .7))}……${t.slice(-Math.floor(cap * .3))}` : t}`;
    };
    try {
        const t = await ask({
            system: TIME_SYSTEM, prompt: timePrompt(before, msgs.map(line), items, wi?.text, { db: db?.text, known: known != null }), signal, role: 'thread', bare: true,
            parse: text => {
                const v = known ?? parseElapsed(text);
                if (v == null) throw new Error('没有找到过了多久');
                for (const [k, x] of parseJudge(text, items)) out.set(k, x);
                news.splice(0, news.length, ...parseNews(text), ...parseForumSeen(text).map(x => ({ ...x, seen: true })));
                if (wi) wi.ok = true;
                if (db) db.ok = true;
                return v;
            },
        });
        if (known != null) return known;
        // 至少一分钟；一下过了一年以上多半是看错了
        return t > 366 * D ? fallback : Math.max(M, t);
    } catch (e) {
        if (e?.name === 'AbortError') throw e;
        if (known != null) { console.warn('[stforum] 看聊天里传开的事失败', e); return known; }
        console.warn('[stforum] 判断剧情时间失败，按每条消息 10 分钟算', e);
        return fallback;
    }
}

/* 世界书和上次结算时比（v0.11.3）：新出来的行交给判断时间那个请求一起看；聊天没动、只有世界书变了时单问一次传开的事。
 * 问成功了才换快照，没问成下次再带上 */
async function readWi(f, skipDb = false) {
    try { return await wiFresh(f.gen.wi, f.gen.wiSnap, { skipDb }); }
    catch (e) { console.warn('[stforum] 读世界书失败', e); return null; }
}
async function judgeNews(wi, db, signal, news) {
    try {
        const t = await ask({ system: NEWS_SYSTEM, prompt: newsPrompt(wi?.text, db?.text), signal, role: 'thread', bare: true, parse: text => [...parseNews(text), ...parseForumSeen(text).map(x => ({ ...x, seen: true }))] });
        news.splice(0, news.length, ...t);
        if (wi) wi.ok = true;
        if (db) db.ok = true;
    } catch (e) {
        if (e?.name === 'AbortError') throw e;
        console.warn('[stforum] 看世界书里传开的事失败', e);
    }
}

/* ---------- 二、这段时间的动静：只动数字 ---------- */
/* 一个帖子在这段时间里预计多几条回复：回复多的、刚有人回的更容易被顶；凉了很久的偶尔有人挖坟 */
function bumpExpect(t, from, to) {
    const tau = TAU / D, span = (to - from) / D, a0 = Math.max(0, from - t.last.at) / D;
    const c = .8 * Math.pow(t.replies + 2, .75);
    return c * (.01 * span + .75 * tau * Math.exp(-a0 / tau) * (1 - Math.exp(-span / tau)));
}

/* 回帖的人：常驻多，老路人、新路人少一些 */
function replier(f) {
    const r = Math.random();
    if (r < .6) { const id = pickResident(f, a => a.id !== f.me); if (id) return id; }
    if (r < .82) { const ps = Object.values(f.accounts).filter(a => a.kind === 'passer' && a.name); if (ps.length) return pick(ps).id; }
    return passer(f);
}

/* 帖子多了 k 条回复：每次顶之前的最后一楼记成分段点，没生成的楼按分段排时间 */
function addReplies(t, k, lastAt, by) {
    const oldTotal = t.replies + 1;
    const s = t.seed ?? { kind: '', brief: '', len: 'opMid' };
    const marks = [...(s.marks ?? []), { n: oldTotal, at: t.last.at }].slice(-8);
    t.replies += k;
    t.last = { at: lastAt, by };
    t.seed = { ...s, total: t.replies + 1, last: { ...t.last }, marks };
}

function notify(f, n) {
    f.notices.push({ id: uid(f, 'n'), read: false, post: null, thread: null, text: '', ...n });
}

function simulate(f, from, to, res) {
    const hm = hourMean(from, to), days = (to - from) / D;
    const boardOf = id => f.profile.boards.find(b => b.id === id);
    // 别人的帖子被顶（用户自己的帖子按下面的安排来）
    for (const t of Object.values(f.threads)) {
        if (t.pinned || t.locked || t.author === f.me) continue;
        const k = Math.min(300, poisson(bumpExpect(t, from, to) * hm));
        if (!k) continue;
        const start = Math.max(from, t.last.at);
        let lastAt = start;
        for (let i = 0; i < Math.min(k, 30); i++) lastAt = Math.max(lastAt, sampleTime(start, to, TAU));
        addReplies(t, k, lastAt, replier(f));
        t.views += Math.round(k * real(8, 25));
        const b = boardOf(t.board);
        if (b?.stats) b.stats.posts += k;
        res.replies += k;
    }
    // 推热门那一波：别人的帖子按排好的时间加回复（用户自己的帖子并进排好的回复里）
    for (const t of Object.values(f.threads)) {
        if (!t.fireQ?.length || t.author === f.me) continue;
        const got = t.fireQ.filter(at => at <= to);
        t.fireQ = t.fireQ.filter(at => at > to);
        if (!t.fireQ.length) delete t.fireQ;
        if (!got.length || t.locked) continue;
        addReplies(t, got.length, Math.max(t.last.at, got[got.length - 1]), replier(f));
        t.views += Math.round(got.length * real(8, 25));
        const b = boardOf(t.board);
        if (b?.stats) b.stats.posts += got.length;
        res.replies += got.length;
    }
    likeMine(f, from, to, hm, res);
    tasks(f, from, to, days);
    // 新帖：论坛越大越多
    const members = f.profile.stats?.members ?? 5000;
    const perDay = members < 3000 ? 5 : members > 30000 ? 14 : 9;
    return { fresh: Math.min(MAX_NEW, poisson(perDay * days * hm)), follow: followPosts(f, days, hm) };
}

/* 用户的帖子和回复有人点赞。主题帖按热度来（v0.11.4）：回复多、吸引人、推过热门的赞多，还热着就一直有人赞 */
function likeMine(f, from, to, hm, res) {
    for (const p of Object.values(f.posts)) {
        if (p.author !== f.me || p.deleted) continue;
        const t = f.threads[p.thread], op = p.floor === 1 && t?.author === f.me;
        const a0 = Math.max(0, from - p.at) / D, a1 = Math.max(0, to - p.at) / D;
        const hot = op ? heatOf(t, to) : 0;
        if (a0 > 5 && hot < 40) continue;
        const rate = op ? (2.5 + .3 * Math.min(200, t.replies) + (t.fire ? 8 : 0)) * (1 + .2 * ((p.rate?.att ?? 2) - 2)) : .8;
        const decay = a0 > 5 ? (to - from) / D * .1 : Math.exp(-a0 / 1.2) - Math.exp(-a1 / 1.2);
        const k = poisson(Math.max(0, rate) * 1.2 * decay * hm);
        if (!k) continue;
        p.likes += k;
        if (op) t.likes = Math.max(t.likes ?? 0, p.likes);
        f.accounts[f.me].stats.likes += k;
        const at = sampleTime(Math.max(from, p.at), to), by = replier(f);
        notify(f, { type: 'like', at, from: by, post: p.id, thread: p.thread, count: k });
        // 点赞的人有时顺手关注
        if (chance(1 - .97 ** (k * lively(f)))) addFan(f, by, at, res);
    }
}

/* 关注的人：按各自的活跃程度发新帖（每人一次最多两帖），发了就通知 */
const POST_RATE = { admin: .4, mod: .5, top: .3, veteran: .7, regular: .8, newbie: .6, merchant: 1 };
function followPosts(f, days, hm) {
    const out = [];
    for (const a of Object.values(f.accounts)) {
        if (!a.followed || a.id === f.me || a.banned || a.kind === 'system') continue;
        const rate = a.kind === 'character' ? [.1, .3, .6, 1][a.freq ?? 1] ?? .3 : ['passer', 'official'].includes(a.kind) ? .3 : POST_RATE[a.tier] ?? .5;
        const k = Math.min(2, poisson(rate * days * hm));
        for (let i = 0; i < k; i++) out.push(a.id);
    }
    return out;
}

/* 和用户打过交道的人：在用户帖子里回过帖、回过用户的楼中楼、用户在 TA 帖子里回过 */
function knownOf(f) {
    const ids = new Set();
    for (const p of Object.values(f.posts)) {
        const t = f.threads[p.thread];
        if (!t) continue;
        if (t.author === f.me && p.author !== f.me) ids.add(p.author);
        if (p.author === f.me && t.author !== f.me) ids.add(t.author);
        for (const s of p.subs) if (s.author !== f.me && (s.to === f.me || p.author === f.me)) ids.add(s.author);
    }
    return [...ids].filter(id => { const a = f.accounts[id]; return a && id !== f.me && !a.banned && !['system', 'official'].includes(a.kind); });
}

/* 委托：有人接、做完、过期；用户接的过期了发通知 */
function tasks(f, from, to, days) {
    const name = f.profile.names?.task ?? '委托';
    const vets = () => pickResident(f, a => ['top', 'veteran', 'regular'].includes(a.tier));
    for (const k of Object.values(f.tasks)) {
        const title = f.threads[k.thread]?.title || k.title || k.summary || '';
        if (k.status === 'open') {
            if (to > k.deadline) k.status = 'expired';
            else if (chance(1 - Math.exp(-days * .35))) { k.status = 'taken'; k.takenBy = vets(); }
        } else if (k.status === 'taken' && k.takenBy === f.me) {
            // 交付了就等委托人确认，不算过期
            if (to > k.deadline && !k.mine?.delivered) {
                k.status = 'expired';
                notify(f, { type: 'task', at: k.deadline, from: f.gen.system, thread: k.thread, text: `你接的${name}「${title}」过期了` });
            }
        } else if (k.status === 'taken' && (to > k.deadline + 2 * D || chance(1 - Math.exp(-days * .3)))) {
            k.status = 'done';
            const a = f.accounts[k.takenBy];
            // 风云值不封顶：封在 99 的话前几名迟早并列
            if (a) { a.tasksDone = (a.tasksDone ?? 0) + 1; if (f.profile.modules?.ranking && a.fame) a.fame += Math.ceil(Math.random() * 3); }
        }
    }
}

/* ---------- 三、新帖：模型写标题和开头 ---------- */
async function newThreads(f, n, follow, from, to, signal, res) {
    const before = Object.keys(f.threads).length;
    const talks = (f.talk ?? []).splice(0);
    const slots = listSlotsIn(f, n + follow.length + talks.length, from, to, n);
    // 关注的人发的帖：换上作者
    follow.forEach((id, i) => { retarget(f, slots[n + i], id).follow = true; });
    talks.forEach((x, i) => talkSlot(f, slots[n + follow.length + i], x));
    callSlot(f, slots, to);
    const context = forumContext(f);
    try {
        await fill(slots, todo => ask({
            system: SYSTEM, context, prompt: listPrompt(f, todo, Object.values(f.threads).map(t => t.title).slice(-40)), parse: anySlot, signal,
        }), got => applyList(f, slots, got), 2);
        await verifySections(f, slots.map(x => x.tid).filter(Boolean), signal);
    } catch (e) {
        if (e?.name === 'AbortError') throw e;
        console.warn('[stforum] 结算时写新帖失败', e);
    }
    const made = Object.keys(f.threads).length - before;
    f.profile.stats.threads = (f.profile.stats.threads ?? 0) + made;
    res.threads += made;
    for (const s of slots) {
        const t = s.tid && f.threads[s.tid];
        if (!t) continue;
        if (s.follow) { notify(f, { type: 'follow', at: t.at, from: t.author, thread: t.id }); res.follow++; }
        if (s.call) {
            const tag = `@${s.call.name}`;
            if (!t.excerpt.includes(tag)) t.excerpt = `${tag} ${t.excerpt}`;
            notify(f, { type: 'mention', at: t.at, from: t.author, thread: t.id, text: t.excerpt });
            res.at++;
            f.callAt = t.at;
        }
    }
}

/* 论坛里在聊的事：捧榜上大佬的帖（建好后一次）、风云榜名次变了。作者不是大佬，放在闲聊、速报类版块 */
function talkSlot(f, s, x) {
    const rank = f.profile.names?.rank ?? '风云榜';
    let topic = null;
    if (x.type === 'worship') {
        const a = pick(Object.values(f.accounts).filter(a => a.tier === 'top' && a.deeds && a.name && !a.banned));
        if (a) topic = `膜拜：${rank}上的 ${a.name}${a.alias ? `（外号「${a.alias}」）` : ''}的事迹——${a.deeds}。楼主在捧这位大佬`;
    } else if (x.type === 'rank') topic = `热议：${rank}变动——${x.text}。大家在聊这件事`;
    else if (x.type === 'met' || x.type === 'stood') {
        // 见过面的人发帖说这事、被放鸽子的人发帖挂人：作者就是 TA，开头 @用户
        const d = f.dates?.[x.date], a = f.accounts[x.who], me = f.accounts[f.me]?.name;
        if (!d || !a || a.banned || !me) return;
        retarget(f, s, a.id);
        const ok = f.profile.boards.filter(b => ['chat', 'topic'].includes(b.kind));
        if (ok.length && !ok.some(b => b.id === s.board)) { const b = pick(ok); Object.assign(s, { board: b.id, boardName: b.name }); }
        s.call = { name: me, about: x.type === 'met' ? `和他见过面了（${d.place}${d.outcome ? `，${d.outcome}` : ''}），发帖说说这次见面` : `约了在 ${d.place} 见面，他没来，发帖挂他放鸽子` };
        Object.assign(s, { kind: x.type === 'met' ? '分享' : '吐槽', tags: [], topic: null, talk: true });
        return;
    }
    if (!topic) return;
    const ok = f.profile.boards.filter(b => ['chat', 'news', 'topic'].includes(b.kind));
    if (ok.length && !ok.some(b => b.id === s.board)) { const b = pick(ok); Object.assign(s, { board: b.id, boardName: b.name }); }
    if (f.accounts[s.author]?.tier === 'top' || !s.author) retarget(f, s, pickResident(f, a => a.tier !== 'top' && a.kind !== 'staff'));
    Object.assign(s, { kind: '讨论', tags: [], topic, talk: true, replies: s.replies + int(15, 50) });
}

/* 风云榜名次变了：系统通知；一半的时候之后有人开帖聊 */
const rankIds = f => f.profile.modules?.ranking ? fameRank(f).slice(0, f.profile.rankN ?? 3).map(a => a.id) : [];
function rankNews(f, before, after, at) {
    const rank = f.profile.names?.rank ?? '风云榜', CN = '一二三四五';
    const lines = [];
    after.forEach((id, i) => {
        const old = before.indexOf(id), name = f.accounts[id]?.name;
        if (old === -1) lines.push(`${name} 上榜，排第${CN[i]}`);
        else if (i < old) lines.push(`${name} 升至第${CN[i]}`);
    });
    if (!lines.length) return;
    notify(f, { type: 'system', at, from: f.gen.system, text: `${rank}更新：${lines.join('；')}` });
    if (chance(.5)) (f.talk ??= []).push({ type: 'rank', text: lines.join('；') });
}
/* 之前建的论坛：大佬的等级按资历补上 */
function upgradeTops(f) {
    for (const a of Object.values(f.accounts)) if (a.tier === 'top' && a.level < 8) a.level = 8 + (a.id.charCodeAt(a.id.length - 1) % 3);
}

/* 有人专门开帖 @用户：看到用户最近发的东西来找他（隔八小时以上才有一次） */
function callSlot(f, slots, to) {
    const meName = f.accounts[f.me]?.name;
    if (!meName || to - (f.callAt ?? 0) < 8 * H || !chance(.35)) return;
    const recent = Object.values(f.posts).filter(p => p.author === f.me && !p.deleted && to - p.at < 3 * D && f.threads[p.thread]);
    const s = slots.find(x => !x.follow && !x.talk && !['委托', '组队', '新人报到'].includes(x.kind));
    if (!recent.length || !s) return;
    const p = pick(recent), t = f.threads[p.thread];
    // 开帖的人：对头三成来挂人；熟人以上优先（越熟越常）；再是打过交道的
    const ok = id => reachable(f, f.accounts[id]);
    const foe = pick(Object.values(f.accounts).filter(a => relOf(f, a.id).lv === -2 && ok(a.id)).map(a => a.id));
    const pals = Object.values(f.accounts).filter(a => relOf(f, a.id).lv >= 2 && ok(a.id));
    const hostile = foe && chance(.3);
    const who = hostile ? foe : pals.length && chance(.6) ? weighted(pals.map(a => [a.id, relOf(f, a.id).lv]))[0] : pick(knownOf(f).filter(ok)) ?? s.author ?? pickResident(f, a => a.id !== f.me);
    if (who && who !== s.author) retarget(f, s, who);
    const said = `「${t.title}」里${p.floor === 1 ? '发的帖' : '说的'}「${plain(p.text, 40)}」`;
    s.call = { name: meName, about: hostile ? `你和他是对头，看到他在${said}，开帖挂他：阴阳怪气、挑刺、翻旧账，不要脏话` : `看到他在${said}，专门开帖找他（追问、请教、抬杠或者约他，挑一个说得通的）${relOf(f, who).lv >= 2 ? `；你们是${relOf(f, who).name}，口气熟一点` : ''}` };
}

/* ---------- 四、给用户的回复：时间提前排好，到点了才写 ---------- */
const schedFor = (n, mu, sigma, base, cap) => Array.from({ length: n }, () => base + Math.min(cap, Math.round(lognormal(Math.log(mu), sigma)))).sort((a, b) => a - b);
/* ---------- 用户发的东西有多招人：热闹程度 × 内容加成（只加不减） ---------- */
const lively = () => config().gen.lively || 1;
/* 私信多少（设定里，1 / 2 / 4）：招呼帖来的人、火了和推热门招来的私信乘它；大于 1 时每天主动私信不设上限 */
const dmK = () => config().gen.dms || 1;
const ASK = /[？?]/;
/* 叫私信：约架看火气；招呼（买卖、找人、交流）按有意分来人。打分失败时按字眼估 */
const FIGHT = /不服|有种|单挑|来找我|约个地方|敢来/;
const INVITE_RE = /有意|私聊|私信|私我|详谈/;
const guessInv = text => FIGHT.test(text) || !INVITE_RE.test(text) ? null : /出|收|卖|买|换|价|元|灵石|包邮|成色/.test(text) ? '买卖' : /组队|招|搭子|收徒|拜师|切磋|缺人/.test(text) ? '找人' : '交流';
const CHG_RE = /降价|便宜|加送|再送|送一|改成|补充|现在只要/;
const fansOf = f => Object.values(f.accounts).filter(a => a.fan);
/* 能来找用户的人：不是用户、没封禁、不是系统和官方；角色小号先不参与（用户说以后再定） */
const talker = (f, a) => a && a.id !== f.me && !a.banned && !['system', 'official', 'character'].includes(a.kind);
/* 主动凑上来的（关注、私信、插嘴、起哄、开帖找）：大佬不跟没上榜的用户凑 */
const reachable = (f, a) => talker(f, a) && (a.tier !== 'top' || onBoard(f, f.me));
function boostOf(f, p, t) {
    const r = p?.rate ?? {};
    let b = 1 + .15 * Math.max(0, (r.att ?? 2) - 2) + .2 * Math.max(0, (r.con ?? 1) - 2) + (r.ask ?? ASK.test(p?.text ?? '') ? .3 : 0);
    if (t && t.author !== f.me && t.heat >= 80) b += .4;
    if (t?.author === f.me && p?.floor === 1) b += Math.min(.5, fansOf(f).length * .05);
    return b * lively(f);
}
/* 用户的帖子：大多有人回，热闹的版块回得多；第一条常在一二十分钟内（论坛时间，默认流速下现实几分钟） */
function threadSched(f, t) {
    const brd = f.profile.boards.find(x => x.id === t.board), b = boostOf(f, f.posts[`${t.id}#1`], t);
    const n = chance(.08 / b) ? 0 : Math.min(120, Math.round(lognormal(1.5 + .15 * (brd?.traffic ?? 3), .8) * b));
    // 熟人以上、粉丝更可能来回：放进出场的人里，楼层分作者时优先（熟人以上在前）；对头偶尔也来（来了就唱反调）
    const has = id => (t.cast ?? []).includes(id);
    const friends = Object.values(f.accounts).filter(a => relOf(f, a.id).lv >= 2 && reachable(f, a) && !has(a.id)).sort((x, y) => y.rel.v - x.rel.v).map(a => a.id).slice(0, 3);
    const foes = Object.values(f.accounts).filter(a => relOf(f, a.id).lv < 0 && reachable(f, a) && !has(a.id) && chance(.3)).map(a => a.id).slice(0, 1);
    const fans = fansOf(f).map(a => a.id).filter(id => !has(id) && !friends.includes(id)).sort(() => Math.random() - .5).slice(0, 3);
    if (friends.length || fans.length || foes.length) t.cast = [...(t.cast ?? [t.author]), ...friends, ...fans, ...foes];
    return schedFor(n, 20 * M / Math.sqrt(b), 1.3, t.at, 4 * D);
}
/* 用户在别人帖子里的回复：一半没人理，有人理的多是楼中楼一两句；招人的回复被回得多、快 */
function floorSched(f, p) {
    const b = boostOf(f, p, f.threads[p.thread]) * talkBack(f, f.accounts[targetOf(f, p, p)], p);
    if (chance(.5 / b)) return [];
    return schedFor(weighted([[1, 5], [2, 3], [3, 1]])[0] + (b >= 1.6 ? 1 : 0) + (b >= 2.4 ? 1 : 0), 12 * M / Math.sqrt(b), 1.2, p.at, 2 * D);
}
/* 用户的楼中楼：被回的人接着回，聊得越久越容易停（第一轮 75%，之后每轮 ×0.8；没聊过的 45%）；偶尔有第三个人插嘴 */
function subPlan(f, p, s) {
    const t = f.threads[p.thread], me = f.accounts[f.me].name;
    const target = s.to && s.to !== f.me ? s.to : p.author !== f.me ? p.author : null;
    const out = [];
    const a = f.accounts[target];
    if (!a || a.banned || a.kind === 'system') return out;
    const rounds = p.subs.filter(x => x.author === target && x.to === f.me && x.at < s.at).length;
    const b = lively(f) * (1 + (ASK.test(s.text) ? .3 : 0) + (t?.heat >= 80 ? .3 : 0)) * talkBack(f, a, s);
    if (chance(Math.min(.9, (rounds ? .75 * .8 ** (rounds - 1) : .45) * b))) out.push({ at: Math.min(s.at + D, dmDelay(a, s.at)), author: target, to: f.me });
    // 吵起来了（用户这句冲、或者对方是不对付的）：朋友以上 35%（乘热闹程度，最多 60%）来帮腔
    const heated = (s.rate?.con ?? 1) >= 3 || relOf(f, target).lv < 0;
    const pal = heated && pick(Object.values(f.accounts).filter(x => relOf(f, x.id).lv >= 3 && x.id !== target && reachable(f, x)).map(x => x.id));
    if (pal && chance(Math.min(.6, .35 * lively(f)))) {
        out.push({ at: s.at + Math.min(D, Math.round(lognormal(Math.log(15 * M), 1))), author: pal, to: target,
            rel: `帮腔：你是 ${me} 的${relOf(f, pal).name}，看到 ${a.name} 和他争起来，站在 ${me} 这边回 ${a.name}，不要脏话` });
    } else if (chance(Math.min(.4, .12 * lively(f)))) {
        const third = pick((t?.cast ?? []).filter(id => id !== target && reachable(f, f.accounts[id]))) ?? pickResident(f, x => reachable(f, x) && x.id !== target);
        if (third) {
            const toMe = chance(.5);
            out.push({ at: s.at + Math.min(D, Math.round(lognormal(Math.log(20 * M), 1))), author: third, to: toMe ? f.me : target,
                rel: `插嘴：看到 ${me} 和 ${a.name} 在聊，插一句，回 ${toMe ? me : a.name}` });
        }
    }
    return out.sort((x, y) => x.at - y.at);
}

/* 用户的楼中楼谁来接：v0.9 之前排好的照旧（作者是被回的人），新的按这一版排；放了一天以上的旧楼中楼不再补 */
function whoOf(f, p, s) {
    if (!s.who) {
        const by = s.to && s.to !== f.me ? s.to : p.author;
        if (s.sched) s.who = s.sched.map(at => ({ at, author: by, to: f.me }));
        else s.who = f.clock.now - s.at > D ? [] : subPlan(f, p, s);
        s.sched = s.who.map(x => x.at);
        s.schedN ??= 0;
    }
    return s.who;
}

const due = (o, make, now) => {
    o.sched ??= make();
    o.schedN ??= 0;
    return o.sched.slice(o.schedN).filter(x => x <= now);
};

async function realizeMine(f, signal, res, onNote, onMine) {
    const now = f.clock.now;
    // 每件事带一个 key（哪段私信、哪个帖子）：同一个 key 的排队写，不同的可以同时写
    const jobs = [], add = (key, run) => jobs.push({ key, run });
    // 私信先来：一个请求一回，最像「有人理你」
    const dmDue = [];
    for (const k of Object.values(f.tasks)) if (k.takenBy === f.me) planTask(f, k);
    for (const d of Object.values(f.dms)) {
        planDm(f, d);
        // 还没起好名的新面孔先等档案
        if (f.accounts[d.with]?.pending) continue;
        for (const q of d.queue ?? []) if (q.at <= now && !busyQ.has(q)) dmDue.push([d, q]);
    }
    // 同一个人这次有几件事到点：合成一回写（不然后写的看不到先写的，会重复、对不上）
    const byDm = new Map();
    for (const [d, q] of dmDue.sort((a, b) => a[1].at - b[1].at)) byDm.set(d, [...(byDm.get(d) ?? []), q]);
    for (const [d, qs] of byDm) add(`dm:${d.id}`, () => dmJob(f, d, qs, signal, res));
    // 委托结了：委托人去帖子里结单，@用户
    for (const k of Object.values(f.tasks)) {
        const m = k.mine, t = f.threads[k.thread];
        if (k.takenBy !== f.me || !m?.thanksAt || m.thanked || m.thanksAt > now || !t) continue;
        const name = f.accounts[f.me].name;
        add(`t:${t.id}`, async () => {
            if (await callFloor(f, t, { at: m.thanksAt, by: k.issuer, rel: `楼主结单：这单已经由 ${name} 完成了，感谢他，顺便说说结果` }, signal, res)) m.thanked = true;
            else if ((m.tries = (m.tries ?? 0) + 1) >= 3) m.thanked = true; else m.thanksAt = f.clock.now + 30 * M;
        });
    }
    for (const t of Object.values(f.threads)) {
        if (t.author !== f.me || t.locked) continue;
        // 推热门多排的一批：并进还没到的那些里（已经写出来的不动）
        if (t.fireQ?.length) {
            t.sched ??= threadSched(f, t);
            const n = t.schedN ?? 0;
            t.sched = [...t.sched.slice(0, n), ...[...t.sched.slice(n), ...t.fireQ].sort((a, b) => a - b)];
            delete t.fireQ;
        }
        const d = due(t, () => threadSched(f, t), now);
        if (d.length) add(`t:${t.id}`, () => mineThread(f, t, d, signal, res));
        // 被 @ 来的人在帖子里自荐
        for (const x of t.invite?.selfQ ?? []) {
            if (x.done || x.at > now || !f.accounts[x.by]?.name) continue;
            add(`t:${t.id}`, async () => {
                if (await callFloor(f, t, { at: x.at, by: x.by, rel: `自荐：有人在楼里 @ 了你，说你符合楼主的要求（${t.invite.req?.text ?? ''}）。你来回楼主，按你的真实情况介绍自己` }, signal, res)) x.done = true;
                else if ((x.tries = (x.tries ?? 0) + 1) >= 3) x.done = true;
            });
        }
    }
    for (const p of Object.values(f.posts)) {
        const t = f.threads[p.thread];
        if (!t || p.deleted) continue;
        // 用户自己帖子里的回复会以新楼层的形式来，不另外排
        if (p.author === f.me && p.floor > 1 && t.author !== f.me) {
            const d = due(p, () => floorSched(f, p), now);
            if (d.length) add(`t:${p.thread}`, () => mineSubs(f, p, d.map(at => ({ at, to: null })), d.length, signal, res, o => o.schedN += d.length));
            // 有时候有人在帖子里另起一楼 @用户
            p.callAt ??= now - p.at < 2 * D && chance(Math.min(.6, .22 * boostOf(f, p, t))) ? p.at + Math.min(2 * D, Math.round(lognormal(Math.log(40 * M), 1.2))) : 0;
            if (p.callAt && p.callAt <= now && !p.called && !t.locked) add(`t:${p.thread}`, async () => { if (await callFloor(f, t, callFor(f, t, p), signal, res)) p.called = true; });
        }
        // 用户的楼中楼（在谁的楼下面都算）：被回的人接着回，有人插嘴
        for (const s of p.subs) {
            if (s.author !== f.me) continue;
            const d = whoOf(f, p, s).slice(s.schedN).filter(x => x.at <= now);
            if (d.length) add(`t:${p.thread}`, () => mineSubs(f, p, d, d.length, signal, res, () => (s.schedN += d.length)));
        }
    }
    // 用户 @ 了别人：对方来回应
    for (const [o, p] of mineContent(f)) {
        o.ats ??= now - o.at > D ? [] : planAts(f, o, p);
        for (const x of [...o.ats, ...(o.callR ?? [])]) {
            if (x.done || x.at > now) continue;
            const t = f.threads[p.thread];
            if (x.kind === 'sub') add(`t:${p.thread}`, () => mineSubs(f, p, [{ at: x.at, author: x.by, to: f.me, rel: x.rel }], 1, signal, res, () => (x.done = true)));
            else if (t && !t.locked) add(`t:${t.id}`, async () => { if (await callFloor(f, t, { at: x.at, by: x.by, rel: x.rel }, signal, res)) x.done = true; else if ((x.tries = (x.tries ?? 0) + 1) >= 3) x.done = true; });
        }
    }
    await pool(jobs.slice(0, MAX_MINE), onNote, () => onMine?.(res, false));
}

/* 同时写几件（数量跟设定里的「同时请求」走）；同一段私信、同一个帖子的一件一件来（它们改的是同一处，退回时也要对得上）。
 * 写的时候首页预生成先不开新的（prio），让给和用户有关的 */
async function pool(list, onNote, onDone) {
    if (!list.length) return;
    const limit = Math.max(1, Math.min(8, Number(config().api.concurrency) || 3));
    const waiting = [...list], keys = new Set();
    let active = 0, done = 0, err = null;
    onNote?.(`有人找你 0/${list.length}`);
    prio.n++;
    try {
        await new Promise(resolve => {
            const next = () => {
                // 有一件被取消或者抛了错：不再开新的，等正在写的收尾
                if (err) waiting.length = 0;
                for (let i = 0; i < waiting.length && active < limit;) {
                    const j = waiting[i];
                    if (keys.has(j.key)) { i++; continue; }
                    waiting.splice(i, 1);
                    keys.add(j.key);
                    active++;
                    Promise.resolve().then(j.run).catch(e => { err ??= e; }).finally(() => {
                        keys.delete(j.key);
                        active--;
                        done++;
                        if (!err) { onNote?.(`有人找你 ${done}/${list.length}`); onDone?.(); }
                        next();
                    });
                }
                if (!active && !waiting.length) resolve();
            };
            next();
        });
    } finally {
        prio.n--;
        if (!prio.n) prio.wake?.();
    }
    if (err) throw err;
}

/* 用户的帖子多了几楼：写出来，每楼一条通知。写失败就退回去，下次再来 */
async function mineThread(f, t, d, signal, res) {
    const k = d.length, oldTotal = t.replies + 1;
    const keep = { replies: t.replies, last: { ...t.last }, seed: t.seed ? structuredClone(t.seed) : null, views: t.views };
    addReplies(t, k, d[k - 1], replier(f));
    t.views += Math.round(k * real(6, 20));
    const total = t.replies + 1;
    const times = { ...(t.seed.times ?? {}) };
    d.forEach((at, i) => { times[oldTotal + 1 + i] = at; });
    t.seed.times = times;
    // 求助帖：有人回「私你了」，然后真的私信（一帖最多两个）
    const helps = [];
    if (isHelp(f, t)) for (let n = oldTotal + 1; n <= total && (t.helpN ?? 0) + helps.length < 2; n++) {
        if (!chance(Math.min(.3, .1 * lively(f)))) continue;
        const by = pickResident(f, a => reachable(f, a) && !helps.some(h => h.by === a.id));
        if (!by || !reachOk(f, times[n], 'help')) continue;
        helps.push({ n, by });
        t.seed.force = { ...(t.seed.force ?? {}), [n]: { author: by, rel: '回复楼主：说自己知道点门道、能帮上忙，已经私信楼主了，帖子里不细说', len: 'one' } };
    }
    // 楼里引荐：排好的被 @ 的人（已经起好名的）放进这几楼里
    const tags = [], v = t.invite;
    if (v?.tagQ?.length) {
        const free = Array.from({ length: k }, (_, i) => oldTotal + 1 + i).filter(n => !t.seed.force?.[n]);
        for (const xid of v.tagQ.filter(id => f.accounts[id]?.name)) {
            if (!free.length) break;
            const n = free.splice(int(0, free.length - 1), 1)[0], x = f.accounts[xid];
            const by = pick((t.cast ?? []).filter(id => id !== f.me && id !== xid && f.accounts[id]?.name)) ?? pickResident(f, a => a.id !== f.me);
            if (!by) break;
            tags.push({ n, x: xid, by });
            t.seed.force = { ...(t.seed.force ?? {}), [n]: { author: by, rel: `引荐：在楼里 @${x.name}，说 TA 符合楼主的要求（${v.req.text}），喊 TA 来看看（正文里要有“@${x.name}”）`, len: 'short' } };
        }
    }
    const pages = [...new Set(Array.from({ length: k }, (_, i) => Math.ceil((oldTotal + 1 + i) / PER)))];
    let ok = false;
    try {
        for (const pg of pages) await genPage(f, t.id, pg, { signal });
        ok = true;
    } catch (e) {
        if (e?.name !== 'AbortError') console.warn('[stforum] 给用户的帖子写回复失败', e);
    } finally {
        if (!ok) {
            for (let n = oldTotal + 1; n <= total; n++) delete f.posts[`${t.id}#${n}`];
            t.floors = t.floors.filter(id => f.posts[id]);
            Object.assign(t, { replies: keep.replies, last: keep.last, views: keep.views });
            if (keep.seed) t.seed = keep.seed; else delete t.seed;
        }
    }
    if (!ok) return;
    t.schedN += k;
    const con = f.posts[`${t.id}#1`]?.rate?.con ?? 1;
    for (let n = oldTotal + 1; n <= total; n++) {
        const p = f.posts[`${t.id}#${n}`];
        if (!p || p.deleted || p.author === f.me) continue;
        notify(f, { type: 'reply', at: p.at, from: p.author, post: p.id, thread: t.id });
        res.mine++;
        // 关系：来回用户的帖子 +0.3（同一帖每人只算一次）
        if (!(t.relBy ??= []).includes(p.author)) { t.relBy.push(p.author); bumpRel(f, p.author, .3, p.at); }
        if (chance((con >= 4 ? .04 : .02) * lively(f) * (fireHeat(t, p.at) > 10 ? 2 : 1))) addFan(f, p.author, p.at, res);
    }
    // 被 @ 的人七成有回应：一半来帖子里自荐，一半私信楼主
    const op = f.posts[`${t.id}#1`];
    for (const g of tags) {
        const p = f.posts[`${t.id}#${g.n}`], x = f.accounts[g.x];
        if (!p || p.author !== g.by || !x) continue;
        if (!p.text.includes(`@${x.name}`)) p.text = `@${x.name} ${p.text}`;
        v.tagQ = v.tagQ.filter(id => id !== g.x);
        v.tags = (v.tags ?? 0) + 1;
        if (!chance(.7)) continue;
        const at = p.at + Math.round(lognormal(Math.log(60 * M), .8));
        if (chance(.5)) {
            queueDm(f, g.x, { at, why: 'invite', inv: v.kind, role: 'match', req: v.req.text, flavor: 'tagged', photo: chance(photoFirst(x, v)), offline: v.offline, tid: t.id, about: `「${f.accounts[g.by]?.name}」在对方的帖子「${t.title}」里 @ 了你：${plain(p.text, 80)}。帖子原文：${plain(op?.text ?? '', 120)}` });
            dmWith(f, g.x).invite = { tid: t.id, at };
        } else (v.selfQ ??= []).push({ at, by: g.x });
    }
    for (const h of helps) {
        const p = f.posts[`${t.id}#${h.n}`];
        if (!p || p.author !== h.by) continue;
        t.helpN = (t.helpN ?? 0) + 1;
        const op = f.posts[`${t.id}#1`];
        queueDm(f, h.by, { at: p.at + Math.round(real(1, 6) * M), why: 'help', about: `对方的求助帖「${t.title}」：${plain(op?.text ?? t.excerpt, 150)}\n你在帖子里回的：${plain(p.text, 60)}` });
    }
}

/* 用户的楼、楼中楼被回复：在那一楼下面补楼中楼 */
async function mineSubs(f, p, force, k, signal, res, done) {
    const before = p.subs.length;
    const keep = p.subTotal;
    p.subTotal = Math.max(p.subTotal, p.subs.length) + k;
    let ok = false;
    try {
        await genSubs(f, p.id, { signal, force });
        ok = true;
    } catch (e) {
        if (e?.name !== 'AbortError') console.warn('[stforum] 给用户的回复写楼中楼失败', e);
    } finally {
        if (!ok) { p.subs.length = before; p.subTotal = keep; }
    }
    if (!ok) return;
    done(p);
    for (const s of p.subs.slice(before)) {
        if (s.author === f.me || (p.author !== f.me && s.to !== f.me)) continue;
        notify(f, { type: 'reply', at: s.at, from: s.author, post: p.id, thread: p.thread, sub: s.id, text: s.text });
        res.mine++;
        // 关系：楼中楼里和用户来回一句 +0.5；用户那句冲（争议 ≥ 4）的 -1
        const mineS = p.subs.filter(x => x.author === f.me && x.at < s.at).at(-1);
        bumpRel(f, s.author, (mineS?.rate?.con ?? (p.author === f.me ? p.rate?.con : 1) ?? 1) >= 4 ? -1 : .5, s.at);
        // 来回聊过两轮以上的，有时会关注用户
        if (p.subs.filter(x => x.author === s.author && x.to === f.me).length >= 2 && chance(.1 * lively(f))) addFan(f, s.author, s.at, res);
    }
}

/* 有人在帖子里 @用户：帖子末尾加一楼，作者和说什么定好，写出来后发「提到了你」 */
function callFor(f, t, p) {
    const name = f.accounts[f.me].name, said = `「${plain(p.text, 40)}」`;
    const cast = (t.cast ?? []).filter(id => id !== f.me && id !== t.author && f.accounts[id] && !f.accounts[id].banned);
    if (chance(.4)) return { at: p.callAt, by: t.author, rel: `楼主回复 #${p.floor}（${name}）说的${said}` };
    const by = cast.length && chance(.6) ? pick(cast) : pickResident(f, a => a.id !== f.me && a.id !== t.author) ?? t.author;
    return { at: p.callAt, by, rel: `接着 #${p.floor}（${name}）说的${said}专门找他：追问、附和或者抬杠` };
}
async function callFloor(f, t, { at, by, rel }, signal, res) {
    const tag = `@${f.accounts[f.me].name}`;
    at = Math.min(f.clock.now, Math.max(at, t.last.at + M));
    const keep = { replies: t.replies, last: { ...t.last }, seed: t.seed ? structuredClone(t.seed) : null };
    addReplies(t, 1, at, by);
    const n = t.replies + 1, id = `${t.id}#${n}`;
    t.seed.times = { ...(t.seed.times ?? {}), [n]: at };
    t.seed.force = { ...(t.seed.force ?? {}), [n]: { author: by, rel: `${rel}（正文以“${tag} ”开头）`, len: chance(.6) ? 'short' : 'one' } };
    let ok = false;
    try {
        await genPage(f, t.id, Math.ceil(n / PER), { signal });
        ok = !!f.posts[id];
    } catch (e) {
        if (e?.name !== 'AbortError') console.warn('[stforum] 写 @用户的楼失败', e);
    } finally {
        if (!ok) {
            delete f.posts[id];
            t.floors = t.floors.filter(x => f.posts[x]);
            Object.assign(t, { replies: keep.replies, last: keep.last });
            if (keep.seed) t.seed = keep.seed; else delete t.seed;
        }
    }
    if (!ok) return false;
    const p = f.posts[id];
    if (!p.text.includes(tag)) p.text = `${tag} ${p.text}`;
    notify(f, { type: 'mention', at: p.at, from: p.author, post: id, thread: t.id });
    res.at++;
    return true;
}

/* ---------- 用户 @ 别人：对方来回应 ---------- */
/* 用户写的东西：[对象, 所在的楼]。主题帖、回楼是楼本身，楼中楼是那条楼中楼 */
function* mineContent(f) {
    for (const p of Object.values(f.posts)) {
        if (p.deleted) continue;
        if (p.author === f.me) yield [p, p];
        for (const s of p.subs) if (s.author === f.me) yield [s, p];
    }
}
const AT_RATE = { resident: .7, staff: .6, passer: .4 };
/* 一条最多处理三个人；楼中楼里 @ 就在同一楼回，回楼里 @ 多半在用户那楼下回、有时另起一楼，主题帖里 @ 就来帖子里回一楼 */
/* 正文里 @ 了谁：网名后面可能直接接字（「@小明你好」），所以按网名找，长的先找 */
function atIds(f, text) {
    const ids = [];
    let rest = text ?? '';
    for (const a of Object.values(f.accounts).filter(x => x.name).sort((x, y) => y.name.length - x.name.length)) {
        if (!rest.includes(`@${a.name}`)) continue;
        ids.push(a.id);
        rest = rest.replaceAll(`@${a.name}`, '');
    }
    return ids;
}
function planAts(f, o, p) {
    const me = f.accounts[f.me].name, out = [], ids = atIds(f, o.text);
    for (const id of ids.slice(0, 3)) {
        const a = f.accounts[id];
        // 大佬被没上榜的人 @，多半不理
        const rate = a?.tier === 'top' && !onBoard(f, f.me) ? .25 : AT_RATE[a?.kind] ?? .5;
        if (!talker(f, a) || !chance(Math.min(.9, rate * lively(f)))) continue;
        const staff = a.kind === 'staff' ? `（你是${a.tier === 'admin' ? '站长' : '版主'}，用管理身份回应：处理、提醒版规或者移帖之类）` : '';
        const said = `「${plain(o.text, 40)}」`;
        const at = Math.min(o.at + D, dmDelay(a, o.at));
        if (o !== p) out.push({ by: id, at, kind: 'sub', rel: `${me} 在楼中楼里 @ 了你，回应他说的${said}${staff}` });
        else if (p.floor > 1 && chance(.6)) out.push({ by: id, at, kind: 'sub', rel: `${me} 在 #${p.floor} @ 了你，在他那楼下面回应他说的${said}${staff}` });
        else out.push({ by: id, at, kind: 'floor', rel: `${me} 在${p.floor === 1 ? '主题帖' : ` #${p.floor} `}里 @ 了你，来回应他说的${said}${staff}` });
    }
    return out;
}

/* ---------- 火气：叫人私信来不来、被怼了回不回，看性格 ---------- */
const TEMPER = [[3, /冲动|上头|杠精|唱反调|毒舌|嘴硬|炫耀|较真/], [2, /话痨|接梗|玩梗|起哄|吃瓜|老派/], [0, /潜水|佛系|随缘|谨慎|刚来/], [1, /理性|老好人|考据|打工|学生|暖心|安慰|神秘|可爱/]];
const onBoard = (f, id) => rankIds(f).includes(id);
/* 3 忍不了、2 看情况、1 一般不接、0 不会来；站务另算；大佬不跟没上榜的人计较 */
function temperOf(f, a) {
    if (!a) return 0;
    if (a.kind === 'staff') return 'staff';
    if (a.tier === 'top') return onBoard(f, f.me) ? 2 : 0;
    // 先看性格那一段，对不上再看身份
    const [flavor, ...rest] = (a.persona?.traits ?? '').split('；');
    for (const t of [flavor, rest.join('；')]) for (const [v, re] of TEMPER) if (re.test(t)) return v;
    return 1;
}
/* 被冲着说了（争议 ≥ 3）回不回嘴 */
const TALK_BACK = { 0: .5, 1: .8, 2: 1.2, 3: 1.5, staff: 1 };
const talkBack = (f, a, o) => a && (o?.rate?.con ?? 1) >= 3 ? TALK_BACK[temperOf(f, a)] : 1;

/* 用户冲着说话的人：楼中楼回的人、回楼回的那层、@ 的第一个人，都没有就是楼主 */
function targetOf(f, o, p) {
    const t = f.threads[p.thread];
    const at = atIds(f, o.text).find(id => id !== f.me);
    if (o !== p) return o.to && o.to !== f.me ? o.to : at ?? (p.author !== f.me ? p.author : null);
    const prev = p.replyTo ? f.posts[`${t.id}#${p.replyTo}`] : null;
    if (prev && prev.author !== f.me) return prev.author;
    return at ?? (t && t.author !== f.me ? t.author : null);
}
const CALL_P = { 0: 0, 1: .15, 2: .45, 3: .8 };
/* 用户在帖子里叫人私信：被点名的来不来看火气，三天内连着叫同一个人越叫越容易来；不来的帖子里回一句；
 * 大佬不来，有时有人替他出头；围观的起哄、偶尔私信；吵得太凶版主下场。只看一天内、打过分的 */
function planCalls(f) {
    const now = f.clock.now, me = f.accounts[f.me].name, L = lively(f);
    for (const [o, p] of mineContent(f)) {
        const t = f.threads[p.thread], r = o.rate;
        if (!t || !r || o.reacted || now - o.at > D) continue;
        o.reacted = true;
        const out = o.callR = [];
        const kind = o === p && p.floor === 1 ? 'floor' : 'sub';
        const target = targetOf(f, o, p), a = f.accounts[target];
        const cast = (t.cast ?? []).filter(id => id !== target && reachable(f, f.accounts[id]));
        const later = m => o.at + Math.min(D, Math.round(lognormal(Math.log(m * M), 1)));
        let started = false;
        if (r.call) {
            if (a && talker(f, a)) {
                const tm = temperOf(f, a);
                const calls = ((f.calls ??= {})[target] ??= []).filter(x => now - x < 3 * D);
                calls.push(o.at);
                f.calls[target] = calls;
                const n = calls.length;
                if (tm === 'staff') {
                    if (chance(.6)) out.push({ by: target, at: dmDelay(a, o.at), kind, rel: `${me} 在帖子里叫你私信。你是${a.tier === 'admin' ? '站长' : '版主'}，用管理身份回应：提醒版规，论坛里不许约架` });
                } else if (tm && chance(Math.min(.95, (CALL_P[tm] + .2 * (n - 1)) * L + .05 * Math.max(0, r.con - 3)))) {
                    const theirs = (o !== p ? whoOf(f, p, o) : []).filter(x => x.author === target).map(x => x.at);
                    const at = Math.max(dmDelay(a, o.at), ...theirs.map(x => x + int(5, 20) * M));
                    queueDm(f, target, { at, why: a.tier === 'top' ? 'call-top' : `call-${tm}`, about: `你在「${t.title}」里被 ${me} 点名：${plain(o.text, 120)}` });
                } else if (a.tier === 'top' && tm === 0) {
                    // 大佬不理；护短的人替他出头
                    const guard = pickResident(f, x => talker(f, x) && x.tier !== 'top' && [2, 3].includes(temperOf(f, x)));
                    if (guard && chance(.4)) {
                        const why = `${me} 在帖子里叫 ${a.name}（${f.profile.names?.rank ?? '榜'}上的大佬）私信，你觉得他不配`;
                        if (chance(.5)) queueDm(f, guard, { at: later(40), why: 'call-guard', about: `${why}：${plain(o.text, 120)}` });
                        else out.push({ by: guard, at: later(30), kind, rel: `替 ${a.name} 出头：${why}，怼回去（比如“你也配约我们 ${a.name}？”）` });
                    }
                } else {
                    const line = tm === 0 ? (n === 1 ? (chance(.6) ? null : 'cold') : n === 2 ? 'cold' : 'mock') : chance(.5) ? (tm === 1 ? 'dodge' : 'mock') : null;
                    const REL = {
                        cold: `${me} 在帖子里叫你私信，你没兴趣，冷淡回一句（比如“没空”）`,
                        dodge: `${me} 在帖子里叫你私信，你不想去，打个太极（比如“有话帖子里说”）`,
                        mock: `${me} 在帖子里${n > 1 ? `第 ${n} 次` : ''}叫你私信，你不去，嘲讽一句（比如“就会在帖子里喊”）`,
                    };
                    if (line) out.push({ by: target, at: dmDelay(a, o.at), kind, rel: REL[line] });
                }
            } else if (!target) {
                // 开帖叫板没点名：火气大的人有时接招（3 档的更容易）
                const pool = Object.values(f.accounts).filter(x => x.kind === 'resident' && reachable(f, x) && [2, 3].includes(temperOf(f, x)));
                for (let i = Math.min(2 * dmK(), poisson(.9 * L * dmK())); i > 0 && pool.length; i--) {
                    const x = weighted(pool, y => temperOf(f, y) === 3 ? 3 : 1);
                    pool.splice(pool.indexOf(x), 1);
                    queueDm(f, x.id, { at: Math.max(o.at + 10 * M, dmDelay(x, o.at)), why: `call-${temperOf(f, x)}`, about: `${me} 开帖叫板，没点名，谁不服就私信：${plain(o.text, 120)}` });
                }
            }
            // 围观的：起哄、偶尔私信（劝架、递消息、八卦）
            const watcher = pick(cast.filter(id => [2, 3].includes(temperOf(f, f.accounts[id])))) ?? pick(cast);
            if (watcher && chance(Math.min(.6, .35 * L))) out.push({ by: watcher, at: later(15), kind, rel: `起哄：看到 ${me} 在帖子里叫${a ? ` ${a.name} ` : '人'}私信，起哄（“约起来！”“坐等直播”之类）` });
            const peer = pick(cast.filter(id => id !== watcher));
            if (peer && chance(Math.min(.3, .12 * L))) queueDm(f, peer, { at: later(60), why: 'call-watch', about: `你在「${t.title}」里看到 ${me} 和人吵：${plain(o.text, 120)}` });
        } else if (r.inv) started = planInvite(f, o, p, t, target);
        // 自己的招呼帖里又回了一句：算顶帖
        if (!started && t.author === f.me && t.invite && !(o === p && p.floor === 1)) bumpInvite(f, o, t);
        // 吵得太凶：版主下场提醒（一帖一次）
        const rounds = o !== p ? p.subs.filter(x => x.author === target && x.to === f.me).length : 0;
        if (!t.warned && (r.con >= 5 || (r.con >= 4 && rounds >= 3)) && chance(.35)) {
            const mod = f.accounts[f.profile.boards.find(b => b.id === t.board)?.mods?.[0]];
            if (mod && talker(f, mod)) { out.push({ by: mod.id, at: later(45), kind, rel: `你是版主：${me} 在这里和人吵得太凶，出来提醒版规（别吵架、别约架）` }); t.warned = true; }
        }
    }
}

/* ---------- 招呼私信：出东西、找人、交流，按有意分来人（不占每天主动私信的名额） ---------- */
const INV_BASE = [0, .5, 1, 2, 3.5, 5];
const OFFLINE = /面交|当面|线下|面基|见面|切磋|自提|自取|同城|上门|带路|一起去|出发/;
const fameK = f => (onBoard(f, f.me) ? 1.3 : 1) * (1 + Math.min(.3, fansOf(f).length * .05));
/* 自己帖子里第一次招呼：来一波，至少一个人；在别处回人时叫对方私我：那个人基本都会来 */
function planInvite(f, o, p, t, target) {
    const r = o.rate;
    if (t.author === f.me && !t.invite) {
        const op = f.posts[`${t.id}#1`];
        const mean = INV_BASE[r.want] * fameK(f) * lively(f) * dmK();
        const all = `${t.title} ${op?.text ?? ''} ${o.text}`;
        t.invite = { kind: r.inv, want: r.want, mean, at: o.at, bumpAt: o.at, bumps: 0, by: [], offline: OFFLINE.test(all), photo: PHOTO_RE.test(all), req: r.req ? { text: r.req, rare: r.rare || 3 } : null };
        const about = `对方的帖子「${t.title}」：${plain(op?.text ?? o.text, 150)}${o !== op ? `；后来又说：${plain(o.text, 80)}` : ''}`;
        inviteWave(f, t, Math.max(1, Math.min(8 * dmK(), poisson(mean))), o.at, about, { low: r.want <= 1 || mean < 1, first: true });
        returnees(f, t, o.at, about);
        return true;
    }
    const a = f.accounts[target];
    if (target && target !== f.me && talker(f, a) && chance(.9)) queueDm(f, target, { at: dmDelay(a, o.at), why: 'invite-reply', tid: t.id, about: `你在「${t.title}」里和对方说话，对方回你：${plain(o.text, 120)}` });
    return false;
}
/* 又发了招呼帖：之前因为别的招呼帖私信聊过、关系认识以上的人，按关系回来找（认识 20%、熟人 35%、朋友以上 50%，
 * 私信多 / 很多时 ×1.4 / ×2，最多 90%），不占这一波的人数；一般一两个小时到，一天内 */
const AGAIN_P = [0, .2, .35, .5, .5];
function returnees(f, t, from, about) {
    const v = t.invite;
    for (const d of Object.values(f.dms)) {
        const a = f.accounts[d.with], { lv } = relOf(f, d.with);
        if (!d.invite || d.invite.tid === t.id || lv < 1 || !reachable(f, a) || v.by.includes(a.id) || !d.msgs.some(m => m.from === a.id)) continue;
        if (!chance(Math.min(.9, AGAIN_P[lv] * Math.sqrt(dmK())))) continue;
        const at = from + Math.max(10 * M, Math.min(D, Math.round(lognormal(Math.log(1.5 * H), .8))));
        v.by.push(a.id);
        queueDm(f, a.id, { at, why: 'invite', inv: v.kind, role: 'known', req: v.req?.text, flavor: 'again', oldTitle: f.threads[d.invite.tid]?.title, offline: v.offline, tid: t.id, about });
        d.invite = { tid: t.id, at };
    }
}
/* 来的是什么人：有要求时符合的按稀有度（1–5：50% / 40% / 30% / 20% / 12%），部分符合 20%，看热闹 15%，其余不符合但感兴趣；
 * 没要求时 15% 看热闹，其余感兴趣 */
const MATCH_P = [0, .5, .4, .3, .2, .12];
const roleOf = v => {
    if (!v.req) return chance(.15) ? 'look' : 'in';
    const r = Math.random(), m = MATCH_P[v.req.rare] ?? .3;
    return r < m ? 'match' : r < m + .2 ? 'partial' : r < m + .35 ? 'look' : 'nomatch';
};
const PHOTO_RE = /照片|相片|自拍|附图|有图|露脸|真人/;
const matchesOf = (f, t) => (t.invite?.by ?? []).map(id => f.accounts[id]).filter(a => a?.face === 'match');
/* 符合的人第一次私信就带照片：自信、爱炫耀的多，谨慎、潜水的少；帖子里要照片的多 */
const photoFirst = (a, v) => Math.max(0, .2 + (/炫耀|自信|冲动|话痨/.test(a.persona?.traits ?? '') ? .2 : 0) - (/谨慎|潜水|佛系/.test(a.persona?.traits ?? '') ? .1 : 0) + (v.photo ? .4 : 0));
/* 一波人：符合的是新面孔（模型按要求写档案，和之前来过的不一样）；其余一半是帖子里说过话的、四分之一是潜水号；
 * 第一个半小时左右到，其余一天内陆续来；交流类偶尔有人唱反调（最多三分之一）；不符合的三成提出介绍认识的人 */
function inviteWave(f, t, n, from, about, { low = false, first = false } = {}) {
    const v = t.invite;
    const ok = a => reachable(f, a) && !v.by.includes(a.id);
    const maxCon = v.kind === '交流' && n >= 2 ? Math.max(1, Math.floor(n / 3)) : 0;
    const times = Array.from({ length: n }, (_, i) => from + Math.max(5 * M, Math.min(D, Math.round(lognormal(Math.log(i ? 3 * H : 30 * M), i ? 1 : .8))))).sort((x, y) => x - y);
    const roles = times.map(() => roleOf(v));
    if (first && v.req && !roles.includes('match')) roles[int(0, roles.length - 1)] = 'match';
    let cons = 0;
    for (const [i, at] of times.entries()) {
        const role = roles[i];
        let a;
        if (role === 'match') a = newFace(f, { need: { tid: t.id, role, req: v.req.text }, avoid: matchesOf(f, t) });
        else {
            const cast = (t.cast ?? []).filter(id => id !== f.me && ok(f.accounts[id]));
            const id = chance(.25) ? null : cast.length && chance(.5) ? pick(cast) : pickResident(f, ok);
            a = id ? f.accounts[id] : newFace(f);
            if (v.req && role !== 'look') wantCard(a, { tid: t.id, role, req: v.req.text });
        }
        v.by.push(a.id);
        const tm = temperOf(f, a);
        let flavor = low && i === 0 && role !== 'match' ? 'low' : null;
        if (!flavor && role !== 'match' && role !== 'look' && cons < maxCon && chance([2, 3].includes(tm) ? .35 : .1)) { flavor = 'con'; cons++; }
        if (!flavor && v.req && (role === 'partial' || role === 'nomatch') && chance(.3)) flavor = 'offer';
        queueDm(f, a.id, { at, why: 'invite', inv: v.kind, role, req: v.req?.text, flavor, photo: role === 'match' && chance(photoFirst(a, v)), offline: v.offline, tid: t.id, about });
        dmWith(f, a.id).invite = { tid: t.id, at };
    }
}
/* 自己的招呼帖里回了一句：帖子被顶上去，来一小波（第一波的三分之一，3 小时内不再算，连着顶每次 ×0.6）；
 * 改了条件、有意分变高：按新分的六成来一波，之前来过的一半回头，不受 3 小时限制 */
function bumpInvite(f, o, t) {
    const v = t.invite, r = o.rate, op = f.posts[`${t.id}#1`];
    const about = `对方的帖子「${t.title}」：${plain(op?.text ?? '', 120)}；后来又说：${plain(o.text, 100)}`;
    // 没打出分、按字眼估出改了条件的：当作有意分高了一档
    const want = r.guess && r.chg ? Math.min(5, v.want + 1) : r.want ?? 0;
    if (r.chg && want > v.want) {
        const before = [...v.by];
        Object.assign(v, { want, mean: INV_BASE[want] * fameK(f) * lively(f) * dmK(), bumps: 0, bumpAt: o.at });
        if (r.req) v.req = { text: r.req, rare: r.rare || v.req?.rare || 3 };
        for (const id of before) {
            const a = f.accounts[id];
            if (reachable(f, a) && chance(.5)) queueDm(f, id, { at: dmDelay(a, o.at), why: 'invite', inv: v.kind, role: a.face === 'match' ? 'match' : 'in', req: v.req?.text, flavor: 'back', offline: v.offline, tid: t.id, about });
        }
        inviteWave(f, t, Math.min(8 * dmK(), poisson(v.mean * .6)), o.at, about);
        return;
    }
    if (o.at - v.bumpAt < 3 * H) return;
    inviteWave(f, t, Math.min(8 * dmK(), poisson(v.mean / 3 * .6 ** v.bumps)), o.at, about);
    v.bumps++;
    v.bumpAt = o.at;
}

/* ---------- 关注用户、主动私信 ---------- */
function addFan(f, id, at, res) {
    const a = f.accounts[id];
    if (!reachable(f, a) || a.fan) return;
    a.fan = at;
    bumpRel(f, id, 1, at);
    notify(f, { type: 'fan', at, from: id });
    res.fan = (res.fan ?? 0) + 1;
}
const isHelp = (f, t) => t.tags?.some(x => /求助|求问|提问/.test(x)) || f.profile.boards.find(b => b.id === t.board)?.kind === 'help' || f.posts[`${t.id}#1`]?.rate?.ask;
/* 主动私信的上限：每个论坛日 2 条，当天用户有内容火了每条加 1–2，最多 6；广告另算，两天最多一条 */
function reachOk(f, at, why) {
    const day = Math.floor(at / D);
    if (why === 'ad') { if (at - (f.adAt ?? -Infinity) < 2 * D) return false; f.adAt = at; return true; }
    const r = f.reach ??= {};
    for (const k of Object.keys(r)) if (+k < day - 7) delete r[k];
    const e = r[day] ??= { n: 0, bonus: 0 };
    if (dmK() <= 1 && e.n >= Math.min(6, 2 + e.bonus)) return false;
    e.n++;
    return true;
}
/* 火了招来的私信：争议大的多是来怼的；当天主动私信的上限加 bonus */
function hotDms(f, p, t, n, bonus, start, to) {
    const con = p.rate?.con ?? 1;
    const r = (f.reach ??= {})[Math.floor(start / D)] ??= { n: 0, bonus: 0 };
    r.bonus += bonus;
    const about = `${p.floor === 1 ? `对方发的帖「${t.title}」` : `对方在「${t.title}」里回的`}：${plain(p.text, 150)}`;
    for (let i = 0; i < n; i++) {
        // 优先是帖子里说过话的人
        const ok = x => reachable(f, x) && to - (x.dmAt ?? -Infinity) > D;
        const cast = (t?.cast ?? []).filter(id => id !== f.me && ok(f.accounts[id]));
        // 两成是平时不说话的潜水号
        const a = chance(.2) ? newFace(f).id : cast.length && chance(.7) ? pick(cast) : pickResident(f, ok);
        const at = start + Math.round(lognormal(Math.log(40 * M), 1));
        if (!a || !reachOk(f, at, 'hot')) continue;
        queueDm(f, a, { at, why: chance(con >= 4 ? .6 : .3) ? 'hot-con' : 'hot-pro', about });
    }
}
function queueDm(f, id, q) {
    const d = dmWith(f, id);
    (d.queue ??= []).push(q);
    f.accounts[id].dmAt = q.at;
}
/* 用户最近三天发的东西：熟人来聊时当话头，免得翻出很久以前的事 */
function recentAbout(f, at) {
    const p = Object.values(f.posts).filter(x => x.author === f.me && !x.deleted && x.at <= at && at - x.at < 3 * D).sort((x, y) => y.at - x.at)[0], t = p && f.threads[p.thread];
    return t ? `对方最近${p.floor === 1 ? `发了帖「${t.title}」` : `在「${t.title}」里回了`}：${plain(p.text, 100)}（可以拿来当话头，也可以不提）` : undefined;
}
/* 每次结算：熟人来找、商家广告、用户的内容火了招来的私信 */
function planReach(f, from, to) {
    const days = (to - from) / D, hm = hourMean(from, to), L = lively(f);
    if (days <= 0) return;
    const known = new Set(knownOf(f));
    for (const a of fansOf(f)) {
        if (!known.has(a.id) || !reachable(f, a) || to - (a.dmAt ?? -Infinity) < 3 * D || relOf(f, a.id).lv >= 2) continue;
        if (!chance(1 - Math.exp(-.15 * L * days * hm))) continue;
        const at = sampleTime(from, to);
        if (reachOk(f, at, 'chat')) queueDm(f, a.id, { at, why: 'chat', about: recentAbout(f, at) });
    }
    // 熟人以上主动来找：每天熟人约 0.15 次、朋友 0.3、挚友 0.5（乘热闹程度和时段），隔开 2 天 / 1 天 / 半天
    for (const a of Object.values(f.accounts)) {
        const lv = relOf(f, a.id).lv;
        if (lv < 2 || !reachable(f, a) || to - (a.dmAt ?? -Infinity) < { 2: 2 * D, 3: D, 4: D / 2 }[lv]) continue;
        if (!chance(1 - Math.exp(-[0, 0, .15, .3, .5][lv] * L * days * hm))) continue;
        const at = sampleTime(from, to);
        if (reachOk(f, at, 'chat')) queueDm(f, a.id, { at, why: 'friend', about: recentAbout(f, at) });
    }
    const shops = Object.values(f.accounts).filter(a => a.tier === 'merchant' && talker(f, a));
    if (shops.length && chance(1 - Math.exp(-.2 * L * days))) {
        const at = sampleTime(from, to);
        if (reachOk(f, at, 'ad')) queueDm(f, pick(shops).id, { at, why: 'ad' });
    }
    // 火了：争议大，或者主题帖回复过了 20 条
    for (const p of Object.values(f.posts)) {
        if (p.author !== f.me || p.deleted || p.hot || to - p.at > 2 * D) continue;
        const t = f.threads[p.thread], con = p.rate?.con ?? 1;
        if (!(con >= 4 || (p.floor === 1 && t?.author === f.me && t.replies >= 20))) continue;
        p.hot = true;
        hotDms(f, p, t, Math.min(3, weighted([[1, 4], [2, 3], [3, 1]])[0] + (L > 1 ? 1 : 0)) * dmK(), con >= 5 ? 2 : 1, Math.max(from, p.at), to);
    }
    // 用户给自己的帖子推了热门：也算火了（小火招来 1 条私信，大火 2–3 条，爆火 3–4 条），点几次算几次
    for (const t of Object.values(f.threads)) {
        const q = t.fireHot, p = f.posts[`${t.id}#1`];
        if (!q?.length) continue;
        delete t.fireHot;
        if (t.author !== f.me || !p) continue;
        p.hot = true;
        for (const x of q) { const L = FIRE[x.lvl ?? (x.big ? 2 : 1)]; hotDms(f, p, t, int(...L.dm) * dmK(), L.bonus, x.at, to); }
    }
    // 有要求的招呼帖：发帖后三天里，符合的人陆续来（稀有度 1–5 每天约 1 / 0.7 / 0.45 / 0.3 / 0.2 个）
    for (const t of Object.values(f.threads)) {
        const v = t.invite;
        if (t.author !== f.me || !v?.req || t.locked) continue;
        const a0 = Math.max(from, v.at + 2 * H), a1 = Math.min(to, v.at + 3 * D);
        if (a1 <= a0) continue;
        const op = f.posts[`${t.id}#1`];
        for (let k = Math.min(3 * dmK(), poisson(TRICKLE[v.req.rare] * (a1 - a0) / D * L * dmK())); k > 0; k--) {
            const a = newFace(f, { need: { tid: t.id, role: 'match', req: v.req.text }, avoid: matchesOf(f, t) });
            const at = sampleTime(a0, a1);
            v.by.push(a.id);
            queueDm(f, a.id, { at, why: 'invite', inv: v.kind, role: 'match', req: v.req.text, photo: chance(photoFirst(a, v)), offline: v.offline, tid: t.id, about: `对方的帖子「${t.title}」：${plain(op?.text ?? t.excerpt ?? '', 150)}` });
            dmWith(f, a.id).invite = { tid: t.id, at };
        }
    }
}
const TRICKLE = [0, 1, .7, .45, .3, .2];

/* 有要求的招呼帖：楼里有人 @ 一个符合的人（「这不就是你吗」），一帖最多 3 次。先把被 @ 的人建出来、起好名，写楼时用 */
function planTags(f) {
    const now = f.clock.now;
    for (const t of Object.values(f.threads)) {
        const v = t.invite;
        if (t.author !== f.me || !v?.req || t.locked || !t.sched) continue;
        const k = t.sched.slice(t.schedN ?? 0).filter(x => x <= now).length;
        v.tagQ ??= [];
        for (let i = 0; i < k && (v.tags ?? 0) + v.tagQ.length < 3; i++) {
            if (!chance(Math.min(.25, .08 * lively(f)))) continue;
            const x = newFace(f, { need: { tid: t.id, role: 'match', req: v.req.text }, avoid: matchesOf(f, t) });
            v.tagQ.push(x.id);
            v.by.push(x.id);
        }
    }
}

/* ---------- 给用户刚发的主题帖、回楼打分（一个请求打完），打不了就按问号、长度估 ---------- */
async function rateMine(f, signal) {
    const now = f.clock.now, items = [];
    for (const p of Object.values(f.posts)) {
        const t = f.threads[p.thread];
        if (!t || p.deleted) continue;
        // 回自己的帖子：带上原帖，好判断改没改条件
        const own = t.author === f.me, op = f.posts[`${t.id}#1`];
        const mine = own ? `自己的帖子《${t.title}》` : `《${t.title}》`, orig = own && op ? `（回自己的帖子，原帖：${plain(op.text, 100)}）` : '';
        if (p.author === f.me && !p.rate && !(p.floor === 1 ? t.sched : p.sched) && now - p.at <= 2 * D) {
            const prev = p.replyTo ? f.posts[`${t.id}#${p.replyTo}`] : null;
            const where = p.floor === 1 ? `主题帖《${t.title}》` : `在${mine}里回帖${prev ? `，回 #${prev.floor}（${plain(prev.text, 40)}）` : ''}${orig}`;
            items.push({ p, parent: p, i: items.length + 1, where, text: plain(p.text, 300), own: own && p.floor > 1 });
        }
        // 楼中楼也打分（在楼中楼里吵架、叫人私信也算）
        for (const s of p.subs) {
            if (s.author !== f.me || s.rate || s.who || now - s.at > 2 * D) continue;
            const to = f.accounts[s.to && s.to !== f.me ? s.to : p.author];
            const last = [...p.subs].reverse().find(x => x.at < s.at && x.author === to?.id)?.text ?? p.text;
            items.push({ p: s, parent: p, i: items.length + 1, where: `在${mine}#${p.floor} 的楼中楼里回 ${to?.name ?? '楼主'}（${plain(last, 40)}）${orig}`, text: plain(s.text, 200), own });
        }
    }
    if (!items.length) return;
    const guess = x => {
        const text = x.p.text ?? '', inv = guessInv(text);
        return { att: 2 + (text.length > 120 ? 1 : 0) + (/[！!]{2}|速来|急|求助/.test(text) ? 1 : 0), con: /傻|蠢|垃圾|滚|呵呵|就这|笑死|不服/.test(text) ? 4 : 1, ask: ASK.test(text), call: FIGHT.test(text), inv, want: inv ? 2 : 0, chg: x.own && CHG_RE.test(text), guess: true };
    };
    const KIND = { 约架: 'fight', 是: 'fight', 买卖: '买卖', 找人: '找人', 交流: '交流' };
    try {
        const got = await ask({
            system: SYSTEM, context: forumContext(f), signal, role: 'thread',
            prompt: ratePrompt(f.accounts[f.me].name, items),
            parse: text => {
                const m = new Map();
                for (const line of text.split('\n')) {
                    const i = /^\s*#(\d+)/.exec(line)?.[1], att = /吸引[:：]\s*(\d)/.exec(line)?.[1], con = /争议[:：]\s*(\d)/.exec(line)?.[1], ask = /提问[:：]\s*(是|否)/.exec(line)?.[1];
                    if (!i || !att || !con || !ask || m.has(+i)) continue;
                    const x = items.find(y => y.i === +i), g = x ? guess(x) : {};
                    const call = /叫私信[:：]\s*(约架|买卖|找人|交流|是|否)/.exec(line)?.[1];
                    const k = call ? KIND[call] : g.call ? 'fight' : g.inv;
                    const want = /有意[:：]\s*(\d)/.exec(line)?.[1], chg = /改条件[:：]\s*(是|否)/.exec(line)?.[1];
                    const req = /要求[:：]\s*([^｜|\n]+)/.exec(line)?.[1]?.trim().replace(/^[（(]?(无|没有|不写)[)）]?$/, ''), rare = /稀有[:：]\s*(\d)/.exec(line)?.[1];
                    m.set(+i, { att: +att, con: +con, ask: ask === '是', call: k === 'fight', inv: k && k !== 'fight' ? k : null, want: Math.min(5, +(want ?? (k && k !== 'fight' ? 2 : 0))), chg: !!x?.own && (chg ? chg === '是' : !!g.chg), req: req ? plain(req, 40) : null, rare: req ? Math.min(5, Math.max(1, +(rare ?? 3))) : 0 });
                }
                if (!m.size) throw new Error('没有打出分');
                return m;
            },
        });
        for (const x of items) x.p.rate = got.get(x.i) ?? guess(x);
    } catch (e) {
        if (e?.name === 'AbortError') throw e;
        console.warn('[stforum] 打分失败，按问号和长度估', e);
        for (const x of items) x.p.rate = guess(x);
    }
    // 关系：用户回了谁（回楼、楼中楼、@ 的人）+0.3，说得冲（争议 ≥ 4）的 -1；叫人约架的另算
    for (const x of items) {
        if (x.p.floor === 1) continue;
        const to = targetOf(f, x.p, x.parent);
        if (to) bumpRel(f, to, x.p.rate.call ? -2 : x.p.rate.con >= 4 ? -1 : .3, x.p.at);
    }
}

/* ---------- 私信：对方什么时候回、回不回由代码定，模型写这一方的几条消息 ---------- */
const ONLINE_H = { 深夜: [23, 0, 1, 2], 凌晨: [0, 1, 2, 3, 4], 晚上: [19, 20, 21, 22, 23], 午休: [11, 12, 13], 白天: [9, 10, 11, 12, 13, 14, 15, 16, 17] };
/* 这个人这会儿在不在线：看人设里的「常在…」（论坛时间按 UTC 墙上时间存） */
function onlineAt(a, t) {
    const when = /常在(深夜|凌晨|晚上|午休|周末|随时在线|白天)/.exec(a.persona?.voice ?? '')?.[1] ?? (/白天/.test(a.persona?.active ?? '') ? '白天' : null);
    const d = new Date(t), h = d.getUTCHours(), wd = d.getUTCDay();
    if (when === '随时在线') return true;
    if (when === '周末') return ((wd === 0 || wd === 6) && h >= 10) || h >= 21;
    if (when) return ONLINE_H[when].includes(h);
    return h >= 19 || h <= 1 || h === 12 || h === 13;
}
/* 在线的几分钟就回；不在线的一半过阵子看到，一半等到 TA 常上线的时候 */
function dmDelay(a, from) {
    if (onlineAt(a, from)) return from + Math.min(H, Math.round(lognormal(Math.log(3 * M), .9)));
    if (chance(.5)) return from + Math.min(6 * H, Math.round(lognormal(Math.log(40 * M), 1)));
    let t = from;
    for (let i = 0; i < 48 && !onlineAt(a, t); i++) t += H;
    return Math.max(from + 5 * M, t - (t % H) + Math.round(lognormal(Math.log(20 * M), .8)));
}
const REPLY_RATE = { resident: .85, staff: .75, passer: .65, character: .7, official: .9 };
const canDm = a => a && !a.banned && a.kind !== 'system';

/* 用户发了私信：排好对方什么时候回。用户连发几条只回一次。
 * 正在聊（对方先找的用户，或者 6 小时内回过）一定回；用户主动找、聊冷了的按身份掷。一小时内回过的算在线，几分钟就回 */
export function planDm(f, d) {
    const a = f.accounts[d.with];
    d.queue ??= [];
    if (!canDm(a)) return;
    const mine = d.msgs.filter(m => m.from === f.me).at(-1), theirs = d.msgs.filter(m => m.from !== f.me).at(-1);
    if (!mine || (theirs && theirs.at >= mine.at) || mine.at <= (d.rolledAt ?? 0)) return;
    d.rolledAt = mine.at;
    if (d.queue.some(q => q.why === 'reply' || q.why === 'date')) return;
    const active = d.msgs[0].from !== f.me || (theirs && mine.at - theirs.at < 6 * H) || relOf(f, a.id).lv >= 1;
    if (!active && !chance(REPLY_RATE[a.kind] ?? .7)) return;
    const at = theirs && mine.at - theirs.at < H ? mine.at + Math.min(H, Math.round(lognormal(Math.log(3 * M), .9))) : dmDelay(a, mine.at);
    d.queue.push({ at, why: 'reply' });
}

/* 私信快路（用户发完私信或约定卡、停手 8 秒后，不等结算）：在线的（一小时内回过、或者正是他上网的时段）回复马上到点。
 * 返回现在就该写的那几件事；正在写的记在 busyQ（只在内存里），结算时跳过，免得写两遍 */
const busyQ = new WeakSet();
export function dmPlanNow(f, d) {
    planDm(f, d);
    const a = f.accounts[d.with], now = f.clock.now;
    if (!a || a.pending) return [];
    const theirs = d.msgs.filter(m => m.from !== f.me).at(-1);
    const online = (theirs && now - theirs.at < H) || onlineAt(a, now);
    if (online) for (const q of d.queue ?? []) if (q.why === 'reply' || q.why === 'date') q.at = Math.min(q.at, now);
    return (d.queue ?? []).filter(q => q.at <= now && !busyQ.has(q));
}
export async function dmRun(f, d, qs, signal) {
    const res = { threads: 0, replies: 0, mine: 0, dm: 0, at: 0, follow: 0, task: 0, fan: 0 };
    for (const q of qs) busyQ.add(q);
    try { await dmJob(f, d, qs, signal, res); } finally { for (const q of qs) busyQ.delete(q); }
    return res;
}

/* ---------- 约定 ---------- */
/* 用户发了约定卡：对方一定会回（接不接由模型定，代码给个倾向） */
export function planDate(f, d, x) {
    const a = f.accounts[d.with];
    d.queue ??= [];
    if (!canDm(a)) return;
    d.rolledAt = Math.max(d.rolledAt ?? 0, ...d.msgs.filter(m => m.from === f.me).map(m => m.at));
    d.queue = d.queue.filter(q => q.why !== 'reply');
    d.queue.push({ at: dmDelay(a, f.clock.now), why: 'date' });
}
/* 对方愿不愿意去：生人低、粉丝高；被叫过私信的看火气；大佬不跟没上榜的用户见 */
function dateLean(f, a) {
    if (a.tier === 'top' && !onBoard(f, f.me)) return .05;
    const tm = temperOf(f, a);
    if ((f.calls?.[a.id] ?? []).length) return { 0: .15, 1: .35, 2: .6, 3: .85 }[tm] ?? .4;
    // 冲着招呼帖来的：有求于用户，和粉丝一样愿意
    const inv = Object.values(f.dms).find(d => d.with === a.id)?.invite;
    const base = Math.max(a.fan ? .7 : knownOf(f).includes(a.id) ? .5 : .3, inv && f.clock.now - inv.at < 3 * D ? .7 : 0);
    // 关系：熟人、朋友、挚友更愿意，不对付、对头不太愿意
    const lv = relOf(f, a.id).lv, rel = lv >= 2 ? .15 * (lv - 1) : lv < 0 ? -.2 * -lv : 0;
    return Math.max(.05, Math.min(.95, (tm === 0 ? base * .6 : base) + rel));
}
const leanText = p => p >= .6 ? '你多半愿意去' : p >= .3 ? '去不去都行，看你自己' : '你多半不想去，除非对方给了很好的理由';
/* 对方能不能主动发卡：三天内跟这个人有过卡就不发；被叫出来、交接委托、线下帮忙时明说可以约 */
function canPropose(f, a, q) {
    if (!reachable(f, a) || a.kind === 'official') return null;
    if (Object.values(f.dates ?? {}).some(x => x.with === a.id && (LIVE.includes(x.status) || f.clock.now - x.created < 3 * D))) return null;
    // 招呼帖本身是线下的事（面交、面基、切磋）：可以直接约（一起来好几张卡也行，用户自己挑）
    if (q.why === 'invite' && q.offline && q.flavor !== 'con') return 'strong';
    return ['call-3', 'call-top', 'task-accept', 'help'].includes(q.why) ? 'strong' : 'maybe';
}
/* 拒绝、取消、见过了、没去：对方的反应看火气 */
export function dateReact(f, x, kind) {
    const a = f.accounts[x.with];
    if (!canDm(a)) return;
    const tm = temperOf(f, a), t = typeof tm === 'number' ? tm : 1;
    // 关系：见了面 +4；用户没去 -3（火气大的 -5）；用户取消 -1；用户拒了对方的卡 -0.5
    bumpRel(f, a.id, { met: 4, missed: t === 3 ? -5 : -3, cancelled: -1, declined: -.5 }[kind] ?? 0);
    const d = f.dms[x.dm] ?? dmWith(f, x.with);
    d.queue ??= [];
    const about = `你们的约定：${dateLine(x, x.created)}${x.outcome ? `；见面经过：${x.outcome}` : ''}`;
    const push = (why, at) => { d.queue.push({ at, why, about }); a.dmAt = at; };
    const now = f.clock.now;
    if (kind === 'met') {
        push('date-met', now + Math.min(D, Math.round(lognormal(Math.log(60 * M), 1))));
        if (chance(.3)) (f.talk ??= []).push({ type: 'met', who: a.id, date: x.id });
    } else if (kind === 'missed') {
        if (!t) return;
        push(t === 3 ? 'date-missed-3' : 'date-missed', dmDelay(a, now));
        if (t === 3 && chance(.5)) (f.talk ??= []).push({ type: 'stood', who: a.id, date: x.id });
    } else if (chance({ 0: .2, 1: .5, 2: .6, 3: .9 }[t])) push(`date-${kind}`, dmDelay(a, now));
}
/* 判断剧情时间时顺手问的结果：见了就了结；说没见的到点算没去；委托做完了就自动交付 */
function applyJudge(f, got) {
    for (const [it, r] of got) {
        if (it.kind === 'date') {
            const x = it.ref;
            if (r.yes) { x.status = 'met'; x.outcome = r.how; x.doneAt = f.clock.now; dateReact(f, x, 'met'); }
            else if (r.no) x.saidNo = true;
        } else if (r.yes) {
            const k = it.ref;
            k.mine ??= { at: f.clock.now };
            k.mine.delivered = { at: f.clock.now, text: r.how || '（在剧情里做完了）', auto: true };
            notify(f, { type: 'task', at: f.clock.now, from: f.gen.system, text: `委托「${k.title}」在剧情里做完了，已经交付` });
            planTask(f, k);
        }
    }
}
/* 剧情时间过了约定时间还没见：说了没见的到点就算，没提到的再等三小时 */
function checkMissed(f) {
    const s = f.clock.story ?? 0;
    for (const x of Object.values(f.dates ?? {})) {
        if (x.status !== 'accepted' || !x.story) continue;
        if ((x.saidNo && s >= x.story.due) || s >= x.story.due + 3 * H) { x.status = 'missed'; x.doneAt = f.clock.now; dateReact(f, x, 'missed'); }
    }
}

/* 用户接的委托：委托人多半会私信交代，快到期还没交付会来催，交付后来确认 */
export function planTask(f, k) {
    if (k.takenBy !== f.me || k.status !== 'taken') return;
    const m = k.mine ??= { at: f.clock.now };
    const d = dmWith(f, k.issuer);
    d.queue ??= [];
    if (!m.planned) {
        m.planned = true;
        if (chance(.85)) d.queue.push({ at: m.at + Math.min(3 * H, Math.round(lognormal(Math.log(8 * M), 1))), why: 'task-accept', kid: k.id });
        const left = k.deadline - m.at;
        if (left > 2 * H && chance(.7)) d.queue.push({ at: k.deadline - Math.min(6 * H, left / 3), why: 'task-remind', kid: k.id });
    }
    if (m.delivered && !d.queue.some(q => q.kid === k.id && q.why === 'task-done')) {
        d.queue.push({ at: m.delivered.at + Math.min(D, Math.round(lognormal(Math.log(20 * M), 1))), why: 'task-done', kid: k.id });
    }
}

/* 最早什么时候有人要来找用户（私信、委托结单）：论坛开着时到点自动更新一次 */
export function nextDue(f) {
    let t = Infinity;
    for (const d of Object.values(f.dms ?? {})) if (!f.accounts[d.with]?.pending) for (const q of d.queue ?? []) if (!busyQ.has(q)) t = Math.min(t, q.at);
    for (const k of Object.values(f.tasks ?? {})) if (k.mine?.thanksAt && !k.mine.thanked) t = Math.min(t, k.mine.thanksAt);
    return t;
}

const TASK_FAME = { D: 1, C: 2, B: 3, A: 5, S: 8 };
/* 委托人确认完成：只结一次 */
function finishTask(f, k, at, res) {
    if (k.status === 'done') return;
    k.status = 'done';
    bumpRel(f, k.issuer, 3, at);
    const me = f.accounts[f.me];
    me.tasksDone = (me.tasksDone ?? 0) + 1;
    if (f.profile.modules?.ranking) me.fame = (me.fame ?? 0) + (TASK_FAME[k.rank] ?? 2);
    const t = f.threads[k.thread];
    if (t) t.tags = ['已完成'];
    notify(f, { type: 'task', at, from: k.issuer, thread: k.thread, text: `${f.profile.names?.task ?? '委托'}「${k.title}」已确认完成，报酬：${k.reward}` });
    res.task++;
    if (t && !t.locked && chance(.5)) k.mine.thanksAt = at + Math.round(lognormal(Math.log(8 * M), .8));
}

const dropQ = (d, q) => { d.queue = (d.queue ?? []).filter(x => x !== q); };
/* 用户要照片：发不发由模型按人设定，代码给倾向（熟人、冲着帖子来的更愿意，潜水、谨慎的不太愿意） */
function photoLean(f, a, d) {
    const lv = relOf(f, a.id).lv;
    const p = .5 + (a.fan || knownOf(f).includes(a.id) ? .2 : 0) + (d.invite ? .15 : 0) - (temperOf(f, a) === 0 ? .25 : 0) + (lv >= 2 ? .1 * (lv - 1) : lv < 0 ? -.2 : 0);
    return p >= .6 ? '你多半愿意发，聊得投机、对方给的条件好就更愿意' : p >= .35 ? '发不发看你们聊得怎么样、对方开的条件好不好（比如报酬高）' : '你多半不想发，除非对方给了很好的理由（比如报酬很高）';
}
/* 用户同意了介绍：那个认识的人过 1–6 小时来私信，开头说是谁介绍来的 */
function introFriend(f, a, tid) {
    const t = f.threads[tid], v = t?.invite;
    if (!v?.req) return;
    const x = newFace(f, { need: { tid, role: 'match', req: v.req.text, introBy: a.id }, avoid: matchesOf(f, t) });
    const at = f.clock.now + Math.round(real(1, 6) * H), op = f.posts[`${tid}#1`];
    v.by.push(x.id);
    queueDm(f, x.id, { at, why: 'invite', inv: v.kind, role: 'match', req: v.req.text, flavor: 'intro', introName: a.name, photo: chance(photoFirst(x, v)), offline: v.offline, tid, about: `「${a.name}」把你介绍给对方。对方的帖子「${t.title}」：${plain(op?.text ?? '', 150)}` });
    dmWith(f, x.id).invite = { tid, at };
}
/* 关系带来的关注：用户关注了对方 +1（一次）；到了朋友，七成回关；成了对头，一半取关（各只掷一次） */
function relSync(f, res) {
    for (const a of Object.values(f.accounts)) {
        if (a.id === f.me) continue;
        if (a.followed && !a.rel?.fl) { bumpRel(f, a.id, 1); if (a.rel) a.rel.fl = true; }
        const { lv } = relOf(f, a.id), r = a.rel;
        if (!r) continue;
        if (lv >= 3 && !a.fan && !r.fb) { r.fb = true; if (chance(.7)) addFan(f, a.id, f.clock.now, res); }
        if (lv <= -2 && a.fan && !r.uf) { r.uf = true; if (chance(.5)) delete a.fan; }
    }
}
/* 不是用户先说话的私信，按来意加减关系 */
const WHY_REL = { 'hot-con': -1, 'hot-pro': 1, 'call-3': -1, 'call-2': -.5, 'call-guard': -1 };
/* 一个人这次到点的几件事（qs，按时间排）合成一回写：接在这段私信最后面，看得到全部记录 */
async function dmJob(f, d, qs, signal, res) {
    const a = f.accounts[d.with], me = f.accounts[f.me];
    // 委托相关的：委托已经不归用户了（放弃、过期）就不发；催进度时已经交付了也不发
    const stale = q => q.why.startsWith('task-') && (() => { const k = f.tasks[q.kid]; return !k || k.takenBy !== f.me || (q.why !== 'task-done' && k.status !== 'taken') || (q.why === 'task-remind' && k.mine?.delivered); })();
    for (const q of qs.filter(stale)) dropQ(d, q);
    qs = qs.filter(q => !stale(q));
    if (!qs.length) return;
    for (const q of qs) if (q.why === 'task-done' && !q.finished) { finishTask(f, f.tasks[q.kid], q.at, res); q.finished = true; }
    if (!canDm(a)) { for (const q of qs) dropQ(d, q); return; }
    const kq = qs.find(q => q.kid), k = kq ? f.tasks[kq.kid] : null;
    const dates = f.dates ?? {};
    // 时间：排好的时间，但不早于这段私信的最后一条（用户后来又发了的，等用户说完再回，一起回）
    const last = Math.max(0, ...d.msgs.map(m => m.at));
    const due = qs[0].at;
    const start = Math.min(f.clock.now, last >= due ? last + int(1, 3) * M : due);
    const say = m => m.date && dates[m.date] ? `[约定卡：${dateLine(dates[m.date], m.at)}｜${m.from === f.me ? '我' : '对方'}发的｜${STATUS[dates[m.date].status] ?? '还没回应'}]`
        : m.photo ? `[发了一张照片：${m.text.replace(/^\[图[:：]|\]$/g, '')}]` : plain(m.text, 150);
    const history = d.msgs.filter(m => m.at <= start).slice(-12).map(m => `${m.from === f.me ? me.name : a.name}：${say(m)}`).join('\n');
    // 隔得久：告诉模型过了多久，别装作秒回
    const lastMsg = d.msgs.filter(m => m.at <= start).at(-1);
    const gap = lastMsg && start - lastMsg.at >= 2 * H ? `上一条消息是${ago(start - lastMsg.at)}前${lastMsg.from === f.me ? '对方' : '你自己'}发的，现在才接着说` : '';
    // 用户发来的卡还没回：这一回先决定接不接；没有待回的卡时，看能不能主动约
    const card = Object.values(dates).find(x => x.dm === d.id && x.by === f.me && x.status === 'pending');
    const lean = card ? dateLean(f, a) : 0;
    const props = card ? [] : qs.map(q => canPropose(f, a, q));
    const propose = props.includes('strong') ? 'strong' : props.find(Boolean) ?? null;
    const task = k ? `${k.title}｜报酬：${k.reward}｜地点：${k.location}｜情况：${k.summary || '见帖子'}${k.mine?.delivered ? `｜对方的交付说明：${k.mine.delivered.text || '（没写）'}` : ''}` : '';
    // 照片：符合要求的人第一次私信就带；用户要照片时看倾向（没档案的当场补一份）
    const since = Math.max(0, ...d.msgs.filter(m => m.from !== f.me).map(m => m.at));
    const asked = d.msgs.some(m => m.from === f.me && m.at > since && m.at <= start && PHOTO_ASK.test(m.text));
    if ((asked || qs.some(q => q.photo)) && !a.card) { wantCard(a); try { await fillCards(f, signal); } catch (e) { if (e?.name === 'AbortError') throw e; } }
    const photo = !a.card ? null : qs.some(q => q.photo) ? 'first' : asked ? photoLean(f, a, d) : null;
    // 之前说要介绍认识的人：看用户回没回、同不同意
    const intro = d.intro?.status === 'offered' && d.msgs.some(m => m.from === f.me && m.at > d.intro.at && m.at <= start);
    // 要做的事：几件一起时编号；正在聊着的人又冲着招呼帖来，就顺着聊天提来意，不当成第一次来
    const talking = d.msgs.some(m => m.from !== f.me && start - m.at < 6 * H);
    const whys = [...new Set(qs.map(q => q.why === 'invite' && talking && q.flavor !== 'back' ? '你也看到了对方的帖子（见起因），顺着现在的聊天提一下你的来意。' : dmWhy(q)))];
    const unanswered = d.msgs.some(m => m.from === f.me && m.at > since && m.at <= start);
    if (unanswered && !qs.some(q => ['reply', 'date'].includes(q.why))) whys.unshift(dmWhy({ why: 'reply' }));
    const whyText = whys.length > 1 ? `这次要一起说的：${whys.map((w, i) => `${i + 1}. ${w}`).join(' ')}` : whys[0];
    const about = [...new Set(qs.map(q => q.about).filter(Boolean))].join('；');
    const n = Math.max(whys.length > 1 ? 2 : 1, weighted([[1, 45], [2, 35], [3, 20]])[0]);
    try {
        const got = await ask({
            system: SYSTEM, context: forumContext(f), signal, role: 'thread',
            prompt: dmPrompt({ who: a.name, desc: descOf(f, a), me: me.name, shared: sharedWith(f, a.id, start), rel: relLine(f, a), task, about, history, gap, whyText, n,
                card: card && { line: dateLine(card, card.created), lean: leanText(lean) }, propose,
                self: cardText(f, a), them: userCardText(f, me), photo, intro }),
            parse: text => {
                // 「回应：接受」「约定：明天21点｜南门茶馆｜交货」「照片：…」「介绍：是」先拿出来，剩下的是消息
                const reply = /回应[:：]\s*(接受|拒绝)/.exec(text)?.[1];
                const offer = /约定[:：]\s*([^\n｜|]+)[｜|]([^\n｜|]+)(?:[｜|]([^\n]*))?/.exec(text);
                const pic = /^\s*照片[:：]\s*(.+)$/m.exec(text)?.[1]?.trim();
                const yes = /^\s*介绍[:：]\s*(是|否)/m.exec(text)?.[1];
                const like = /^\s*好感[:：]\s*([+＋-－]?\s*\d)/m.exec(text)?.[1]?.replace(/[＋\s]/g, '').replace('－', '-');
                const rest = text.replace(/^.*回应[:：].*$/m, '').replace(/^.*约定[:：].*$/m, '').replace(/^\s*照片[:：].*$/m, '').replace(/^\s*介绍[:：].*$/m, '').replace(/^\s*好感[:：].*$/m, '');
                // 只发了照片也算（这时可以一条消息都没有）
                const only = photo && pic && !/#\s*\d/.test(rest);
                const g = only ? new Map() : parseSlots(rest);
                if (!g.get('1')?.text && !(photo && pic)) throw new Error('一条都没写出来');
                return { g, reply, offer, pic, yes, like };
            },
        });
        let at = start, made = 0;
        for (let i = 1; i <= n; i++) {
            const text = cleanText(got.g.get(String(i))?.text, a.name);
            if (!text) continue;
            d.msgs.push({ from: a.id, at: Math.min(at, f.clock.now), text });
            at += Math.round(real(5, 40) * 1000);
            made++;
        }
        // 照片：场景是模型写的，长相照档案，不会和本人对不上
        if (photo && got.pic && a.card?.look) {
            d.msgs.push({ from: a.id, at: Math.min(at, f.clock.now), text: `[图:${plain(got.pic, 60).replace(/[\[\]]/g, '')}。${a.card.look}]`, photo: true });
            at += Math.round(real(5, 30) * 1000);
            made++;
        }
        const oq = qs.find(q => q.flavor === 'offer');
        if (oq) d.intro = { tid: oq.tid, status: 'offered', at: start };
        if (intro && got.yes) {
            d.intro.status = got.yes === '是' ? 'yes' : 'no';
            if (got.yes === '是') introFriend(f, a, d.intro.tid);
        }
        if (card) {
            // 模型没写回应就按倾向掷
            if ((got.reply ?? (chance(lean) ? '接受' : '拒绝')) === '接受') acceptDate(f, card); else card.status = 'declined';
        } else if (propose && got.offer) {
            makeDate(f, d, a.id, parseWhen(got.offer[1], Math.min(at, f.clock.now)), got.offer[2].trim(), (got.offer[3] ?? '').trim(), Math.min(at, f.clock.now));
            made++;
        }
        d.msgs.sort((x, y) => x.at - y.at);
        d.unread = (d.unread || 0) + made;
        res.dm += made;
        // 关系：用户说了话、对方回了是一轮 +1，再加模型打的好感（-2 到 +2）；来怼的、来支持的、被叫出来的另算
        const like = Math.max(-2, Math.min(2, +got.like || 0));
        bumpRel(f, a.id, (unanswered ? 1 + like : 0) + qs.reduce((n, q) => n + (WHY_REL[q.why] ?? 0), 0), start);
        for (const q of qs) dropQ(d, q);
    } catch (e) {
        if (e?.name === 'AbortError') return;
        console.warn('[stforum] 写私信失败', e);
        // 不放弃：过一阵再试（10、20、30 分钟，之后每 30 分钟），到点就自动更新，不退避会一直重试
        for (const q of qs) { q.tries = (q.tries ?? 0) + 1; q.at = f.clock.now + Math.min(30, 10 * 2 ** (q.tries - 1)) * M; }
    }
}

/* 两人在论坛上的来往，给私信当背景：最近的三条（两周内），带多久以前，免得翻出很久以前的事。提示词里「你」是对方，「对方」是用户 */
function sharedWith(f, id, now = f.clock.now) {
    const out = [];
    for (const p of Object.values(f.posts)) {
        const t = f.threads[p.thread];
        if (!t || p.deleted) continue;
        let line = null, at = p.at;
        if (p.author === id && t.author === f.me) line = `你在对方的帖子「${t.title}」里回过：${plain(p.text, 50)}`;
        else if (p.author === f.me && t.author === id && p.floor > 1) line = `对方在你的帖子「${t.title}」里回过：${plain(p.text, 50)}`;
        else if (p.author === f.me && p.subs.some(s => s.author === id)) { line = `你在「${t.title}」里回复过对方说的：${plain(p.text, 50)}`; at = Math.max(...p.subs.filter(s => s.author === id).map(s => s.at)); }
        else if (p.author === id && p.subs.some(s => s.author === f.me)) { line = `对方在「${t.title}」里回复过你说的：${plain(p.text, 50)}`; at = Math.max(...p.subs.filter(s => s.author === f.me).map(s => s.at)); }
        if (line && at <= now && now - at < 14 * D) out.push([at, line]);
    }
    return out.sort((x, y) => y[0] - x[0]).slice(0, 3).map(([at, line]) => `（${ago(now - at)}前）${line}`).join('\n');
}
/* 多久以前：分钟 / 小时 / 天 */
const ago = ms => ms < H ? `${Math.max(1, Math.round(ms / M))} 分钟` : ms < D ? `${Math.round(ms / H)} 小时` : `${Math.round(ms / D)} 天`;

/* ---------- 流程 ---------- */
/* 推热门的三档（1 小火、2 大火、3 爆火）：别人的帖子多来现有回复的几成（ratio）、至少 min 条、最多 max 条；
 * 用户自己的帖子多排 own 条；回复时间的中位数 mid、最晚 cap；热度加 pts；用户自己的帖子招 dm 条私信、当天私信上限加 bonus */
const FIRE = {
    1: { ratio: [.3, .5], min: 10, max: 80, own: [12, 20], mid: 30 * M, cap: 12 * H, pts: 35, dm: [1, 1], bonus: 1 },
    2: { ratio: [.8, 1.2], min: 25, max: 200, own: [30, 50], mid: 50 * M, cap: D, pts: 60, dm: [2, 3], bonus: 2 },
    3: { ratio: [2, 3], min: 60, max: 400, own: [80, 120], mid: 80 * M, cap: 2 * D, pts: 90, dm: [3, 4], bonus: 3 },
};
/* 推热门（用户在帖子里点的，不限次数）：热度加一截、慢慢退；别人的帖子接下来多来一波回复；
 * 用户自己的帖子多排一批回复，还算火了：招私信、回帖的人关注用户的机会翻倍 */
export function fireThread(f, tid, lvl) {
    const t = f.threads[tid], now = f.clock.now, L = FIRE[lvl];
    if (!t || !L || t.locked || t.pinned) return false;
    const mine = t.author === f.me;
    const n = mine ? int(...L.own) : Math.min(L.max, Math.max(L.min, Math.round(t.replies * real(...L.ratio))));
    const times = Array.from({ length: n }, () => now + Math.max(M, Math.min(L.cap, Math.round(lognormal(Math.log(L.mid), 1.1)))));
    t.fireQ = [...(t.fireQ ?? []), ...times].sort((a, b) => a - b);
    t.fire = { at: now, pts: Math.round(fireHeat(t, now) + L.pts) };
    t.heat = heatOf(t, now);
    if (mine) (t.fireHot ??= []).push({ at: now, lvl });
    return true;
}

/* onMine(res, done, later)：和用户有关的写好一处就叫一次（done=false），全部写完再叫一次（done=true，later：后面还要写新帖） */
export async function settle(f, { signal, onNote, onMine } = {}) {
    const c = f.clock, chat = ctx().chat ?? [];
    const res = { jumped: 0, replies: 0, threads: 0, mine: 0, dm: 0, at: 0, follow: 0, task: 0, fan: 0 };
    // v0.7 之前建的论坛：从现在开始算
    c.msg ??= chat.length;
    c.settled ??= c.now;
    c.story ??= 0;
    if (chat.length < c.msg) c.msg = chat.length;
    // 数据库（v0.11.5）：表里的当前时间走了多久、新记的纪要、人物变化。读它时世界书里它写的条目不算
    const st = f.gen.dbOff ? null : dbState();
    const db = dbCheck(f, st);
    const dbNew = db?.text ? db : null;
    const wi = await readWi(f, !!st);
    if (wi && !wi.text) f.gen.wiSnap = wi.snap;
    const wiNew = wi?.text ? wi : null;
    if (chat.length > c.msg) {
        onNote?.('正在对时间');
        // 聊天里过了多久就给论坛加多久（论坛开着时自己也在走，两边累加）；剧情时间另记一份，约定按它算。
        // 数据库里的时间走了就照它，不问模型；还没走（数据库还没填）先让模型估，记着，数据库填上后扣掉
        const items = judgeItems(f), got = new Map(), news = [];
        const known = db?.dt > 0 ? db.dt : null;
        res.jumped = await judgeTime(f, chat, c.msg, signal, items, got, news, wiNew, dbNew, known);
        // 改版 r5：跟随正文时，状态栏写的日期比论坛晚就对齐过去（只进不退）
        if (follow()) {
            const sb = readStatus(f, chat.slice(c.msg)) ?? scanStatus(f, chat);
            if (sb != null && sb > c.now) res.jumped = sb - c.now;
        }
        addNews(f, news);
        res.news = news.length;
        c.now += res.jumped;
        c.story += res.jumped;
        c.msg = chat.length;
        db?.tick(known == null && st.now != null ? res.jumped : 0);
        applyJudge(f, got);
    } else {
        // 聊天没动：数据库补填了时间就照它走；世界书、数据库有新内容单问一次传开的事
        if (db?.dt > 0) { res.jumped = db.dt; c.now += db.dt; c.story += db.dt; }
        db?.tick();
        if (wiNew || dbNew) {
            const news = [];
            await judgeNews(wiNew, dbNew, signal, news);
            addNews(f, news);
            res.news = news.length;
        }
    }
    if (wiNew?.ok) f.gen.wiSnap = wiNew.snap;
    if (db && (!dbNew || dbNew.ok)) db.commit();
    checkMissed(f);
    const from = c.settled, to = c.now;
    upgradeTops(f);
    const r0 = rankIds(f);
    let { fresh = 0, follow = [] } = to > from ? simulate(f, from, to, res) : {};
    // 有刚传开的事：这次至少开一两个帖聊它
    if (to > from && f.gen.pubQueue?.length) fresh = Math.max(fresh, Math.min(2, f.gen.pubQueue.length));
    // 正文里写到的论坛帖子：不管过没过时间，这次一定开出来
    if (f.gen.seenPosts?.length) fresh = Math.max(fresh, Math.min(4, f.gen.seenPosts.length + (f.gen.pubQueue?.length ? 1 : 0)));
    c.settled = to;
    const r1 = rankIds(f);
    rankNews(f, r0, r1, to);
    // 先写和用户有关的（打分、私信、回用户的楼），再写别人发的新帖
    await rateMine(f, signal);
    planReach(f, from, to);
    planCalls(f);
    planTags(f);
    // 新面孔起名、要用到的档案（来应征的、约好见面的、要照片的）：一个请求写完
    if (Object.values(f.accounts).some(a => a.needCard && !a.card)) { onNote?.('有人找你'); await fillCards(f, signal); }
    await realizeMine(f, signal, res, onNote, onMine);
    // 这次结算里刚约好的人：补上档案，带进聊天的那段才有长相
    if (Object.values(f.accounts).some(a => a.needCard && !a.card && !a.pending)) await fillCards(f, signal);
    // 约好的见面：写 / 重写要点（私信里又聊了的）
    await briefDates(f, signal);
    relSync(f, res);
    // 熟人以上：写 / 重写「你们之间的事」
    await relMemos(f, signal);
    syncNote(f);
    // 新帖排在最后：关注的人发帖、专门开帖 @用户也在这一批里
    const later = !!(fresh || follow.length || (to > from && f.talk?.length));
    onMine?.(res, true, later);
    if (later) {
        onNote?.('有人发了新帖');
        await newThreads(f, fresh, follow, from, to, signal, res);
    }
    rankNews(f, r1, rankIds(f), c.now);
    for (const t of Object.values(f.threads)) if (!t.pinned) t.heat = heatOf(t, c.now);
    rerank(f);
    syncNote(f);
    return res;
}

/* 给测试脚本看概率用 */
export const _mech = { likeMine, parseNews, addNews, onlineAt, boostOf, threadSched, floorSched, subPlan, planAts, planReach, reachOk, addFan, temperOf, targetOf, planCalls, rankNews, rankIds, planInvite, inviteWave, returnees, bumpInvite, INV_BASE, planTags, introFriend, roleOf };
