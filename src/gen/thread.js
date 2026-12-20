/* 帖子内容懒生成：点进哪一页生成哪一页。楼层的作者、长短、回复关系、时间由代码定，模型只写字 */
import { ask, cleanOutput, parseSlots } from '../llm.js';
import { SYSTEM, pagePrompt, subsPrompt, lenText, forumContext } from './prompts.js';
import { fillerPool } from './corpus.js';
import { worldInfo } from './context.js';
import { dbState } from './db.js';
import { cardText } from './cards.js';
import { relOf } from './rel.js';
import { config } from '../config.js';
import { plain } from '../ui.js';
import { R, int, chance, pick, weighted, lognormal, hash01, defaultName, latinName, nameStyle, avatarFor } from './rand.js';

export const PER = 20;
const M = 60e3;

/* 正在生成的：帖子 id 或楼层 id */
export const busy = new Set();
/* 同一个帖子（或同一楼的楼中楼）一次只让一处写：帖子页自己的生成、首页预生成、结算里给用户写回复都走 genPage / genSubs，
 * 原来结算那边不占 busy，用户正看着这个帖子时两边会同时写同样的几楼，后写完的把先写完的盖掉。
 * hold / release 按次数记，几处都占着时最后一处放了才算空 */
const holds = new Map(), chain = new Map();
export function hold(key) { holds.set(key, (holds.get(key) ?? 0) + 1); busy.add(key); }
export function release(key) {
    const n = (holds.get(key) ?? 1) - 1;
    if (n > 0) holds.set(key, n); else { holds.delete(key); busy.delete(key); }
}
/* 排队：前一处写完再开始（开始时重新看还缺什么，前一处写好的不会再写） */
async function serial(key, job) {
    hold(key);
    const prev = chain.get(key) ?? Promise.resolve();
    let done;
    const gate = new Promise(r => { done = r; });
    const tail = prev.then(() => gate);
    chain.set(key, tail);
    try {
        await prev;
        return await job();
    } finally {
        done();
        if (chain.get(key) === tail) chain.delete(key);
        release(key);
    }
}

/* 结算正在写和用户有关的（有人找你）时 n > 0：首页预生成先不开新的请求，写完了 wake 接着来 */
export const prio = { n: 0, wake: null };
/* 生成失败的页或楼层 → 报错；自动生成不再重试，等用户点 */
export const failed = new Map();

const uid = (f, p) => `${p}${f.seq++}`;
const postId = (t, n) => `${t.id}#${n}`;
const seedOf = t => ({ kind: '', brief: '', len: 'opMid', total: t.replies + 1, last: t.last, ...(t.seed ?? {}) });

export function totalFloors(t) { return t.replies + 1; }
export function pageRange(t, page) {
    const total = totalFloors(t);
    const pages = Math.max(1, Math.ceil(total / PER));
    const p = page === 'last' ? pages : Math.min(Math.max(1, Number(page) || 1), pages);
    return { page: p, pages, lo: (p - 1) * PER + 1, hi: Math.min(p * PER, total) };
}

export function missingOn(f, t, page) {
    const { lo, hi } = pageRange(t, page);
    const out = [];
    for (let n = lo; n <= hi; n++) if (!f.posts[postId(t, n)]) out.push(n);
    return out;
}

/* ---------- 时间 ---------- */
function floorTime(f, t, n) {
    const s = seedOf(t);
    const last = s.last ?? t.last;
    // 给用户的回复：时间是提前排好的
    if (s.times?.[n]) return s.times[n];
    if (n >= s.total) return last.at;
    // 结算时被顶起来过：每次顶之前的最后一楼是一个分段点，后来的楼排在它后面
    const pts = [{ n: 1, at: t.at }, ...(s.marks ?? []).filter(m => m.n > 1 && m.n < s.total), { n: s.total, at: last.at }];
    let i = 0;
    while (i < pts.length - 2 && n >= pts[i + 1].n) i++;
    const a = pts[i], b = pts[i + 1];
    const span = Math.max(M, b.at - a.at);
    const x = Math.min(1, Math.max(0, (n - a.n + (hash01(`${t.id}:${n}`) - .5) * .8) / Math.max(1, b.n - a.n)));
    return a.at + 30e3 + Math.round(span * Math.pow(x, 1.6));
}

function neighbors(f, t, n) {
    let prev = t.at, next = Infinity;
    for (const id of t.floors) {
        const p = f.posts[id];
        if (!p) continue;
        if (p.floor < n && p.at > prev) prev = p.at;
        if (p.floor > n && p.at < next) next = p.at;
    }
    return { prev, next };
}

/* ---------- 人 ---------- */
const PASSER_FLAVOR = ['路人，随口一说', '路过看热闹的', '爱抬杠的路人', '热心路人', '潜水很久难得冒泡', '刚注册的', '只看不说，偶尔插一句', '凑热闹的学生'];

function makePasser(f, name) {
    const id = uid(f, 'p');
    const lvl = weighted([[1, 6], [2, 3], [3, 2], [4, 1]])[0];
    const nm = name ?? (chance(.2) ? defaultName(f.profile.name) : latinName());
    f.accounts[id] = {
        id, name: nm, kind: 'passer', level: lvl, title: '', verified: false, banned: false,
        avatar: /用户_/.test(nm) ? null : avatarFor(nm, .45), signature: '', joined: f.clock.now - (lvl === 1 ? int(1, 60) : int(30, 700)) * 86400e3,
        stats: { threads: 0, posts: int(lvl * 8, lvl * 90), likes: int(0, lvl * 40) }, fame: 0, tasksDone: 0, followed: false,
        persona: { voice: '', traits: pick(PASSER_FLAVOR), active: '' }, charRef: null, tier: null,
    };
    return id;
}

const activity = a => Math.sqrt((a.stats?.posts ?? 0) + 10) * ({ top: .12, admin: .15, mod: .4 }[a.tier] ?? 1);

function newParticipant(f, t, plan) {
    const taken = new Set([...plan.castIds, ...plan.newcomers.map(x => x.ph)]);
    // 卡里的角色很少出现，一个帖子里最多一个
    const chars = Object.values(f.accounts).filter(a => a.kind === 'character');
    if (!chars.some(a => taken.has(a.id))) for (const a of chars) if (a.freq > 0 && chance(a.freq * .005)) return a.id;
    const r = R();
    if (r < .55) {
        const pool = Object.values(f.accounts).filter(a => (a.kind === 'resident' || a.kind === 'staff') && !taken.has(a.id) && a.id !== f.me);
        if (pool.length) return weighted(pool, activity).id;
    }
    if (r < .78) return makePasser(f);
    const ph = `?${plan.newcomers.length}`;
    plan.newcomers.push({ ph, style: nameStyle(), label: `新用户${'ABCDEFGHJK'[plan.newcomers.length] ?? plan.newcomers.length}` });
    return ph;
}

function nameOf(f, plan, id) {
    if (id?.startsWith('?')) return plan.newcomers.find(x => x.ph === id)?.label ?? '新用户';
    return f.accounts[id]?.name ?? '路人';
}

export function descOf(f, a) {
    if (!a.persona) a.persona = { voice: '', traits: pick(PASSER_FLAVOR), active: '' };
    const p = a.persona;
    // 大佬：写进 TA 自己的描述里，楼层和楼中楼都用得上
    const top = a.tier === 'top' && `${f.profile.names?.rank ?? '榜'}上的大佬${a.alias ? `，外号「${a.alias}」` : ''}${a.deeds ? `，圈里都知道 TA ${a.deeds}` : ''}；话少，一两句，有分量；别人见了 TA 多半喊前辈、捧场、起哄，少数不服`;
    // 有档案的带上真实情况（性别、年龄、身份、长相），写自荐、写照片时对得上
    const card = a.card && cardText(f, a);
    // 和用户的关系：朋友会帮腔，对头会唱反调（「你们之间的事」是私信里的，不放进帖子）
    const r = a.id !== f.me && relOf(f, a.id), me = f.accounts[f.me]?.name;
    const rel = r?.lv > 0 ? `和${me}是论坛上的${r.name}` : r?.lv < 0 ? `和${me}${r.name === '对头' ? '是对头' : '不对付'}` : '';
    const grp = a.group && (f.profile.groups ?? []).find(g => g.id === a.group)?.name;
    return [grp && `身份组：${grp}`, a.level > 0 ? `Lv${a.level}` : '', a.title, top, p.voice, p.traits, card && `真实情况：${card}`, rel].filter(Boolean).join('，') || '普通用户';
}

/* ---------- 一页的安排 ---------- */
const FLOOR_LEN = [['one', 34], ['short', 33], ['mid', 25], ['long', 8]];
const CHATTY_LEN = [['one', 50], ['short', 34], ['mid', 13], ['long', 3]];
const CHATTY = /闲聊|水帖|吐槽|新人|八卦|出|收/;

function planPage(f, t, floors, needOp) {
    const s = seedOf(t);
    const cast = t.cast ??= [t.author];
    for (const id of t.floors) { const a = f.posts[id]?.author; if (a && !cast.includes(a) && a !== f.me) cast.push(a); }
    // 用户本人不替他说话：用户的帖子里楼主不回帖，楼中楼也不出现用户
    const mine = t.author === f.me;
    const plan = { castIds: cast.filter(id => id !== f.me), newcomers: [], slots: [], floors: [], brief: '', public: false, world: '' };
    const authorAt = new Map();
    for (const id of t.floors) { const p = f.posts[id]; if (p) authorAt.set(p.floor, p.author); }
    const recent = n => [...authorAt.entries()].filter(([k]) => k < n && k > 1).sort((a, b) => b[0] - a[0]).slice(0, 6);

    if (needOp) {
        const lead = t.excerpt ? `｜开头接上这句：「${t.excerpt}」` : '';
        plan.slots.push({ key: '1', floor: 1, author: t.author, who: `${nameOf(f, plan, t.author)}（楼主）`, len: lenText(s.len), rel: lead.slice(1), kind: 'op' });
        authorAt.set(1, t.author);
    }

    let prevAt = 0;
    for (const n of floors) {
        if (n === 1) continue;
        const prevAuthor = authorAt.get(n - 1);
        // 定好了的楼（结算时有人 @用户）：作者、回复关系都照给的来
        const fx = s.force?.[n];
        let author;
        if (fx) author = fx.author;
        else if (n === s.total && s.last?.by) author = s.last.by;
        else {
            const r = R();
            // 一个帖子里来回说话的就那么几个人，其余是路过插一句的
            const others = plan.castIds.filter(id => id !== t.author && id !== prevAuthor);
            if (r < .12 && prevAuthor !== t.author && !mine) author = t.author;
            else if (r < (others.length >= 2 ? .42 : .26) && others.length) author = pick(others.slice(-6));
            else author = newParticipant(f, t, plan);
        }
        if (!author.startsWith('?') && !plan.castIds.includes(author)) plan.castIds.push(author);
        else if (author.startsWith('?') && !plan.castIds.includes(author)) plan.castIds.push(author);
        authorAt.set(n, author);

        const { prev, next } = neighbors(f, t, n);
        let at = Math.max(floorTime(f, t, n), prev + 20e3, prevAt + 20e3);
        if (next !== Infinity) at = Math.min(at, next - 20e3);
        prevAt = at;

        const fl = { floor: n, author, at, likes: Math.max(0, Math.round(lognormal(.5, 1.3)) - 1), subTotal: 0, subs: [], deleted: null, replyTo: null, quote: null };
        plan.floors.push(fl);
        // 被删的楼：用户自己的楼不删；用户的帖子里只有管理员删（「作者删除」会被当成是用户删的）
        if (!fx && n !== s.total && author !== f.me && chance(mine ? .01 : .02)) { fl.deleted = mine || chance(.3) ? 'mod' : 'self'; continue; }

        const isOp = author === t.author;
        const a = f.accounts[author];
        let len = weighted(CHATTY.test(s.kind) ? CHATTY_LEN : FLOOR_LEN)[0];
        if (a?.tier === 'top') len = chance(.7) ? 'one' : 'short';
        if (len === 'long' && (!a || a.kind === 'passer')) len = 'mid';
        if (isOp && len === 'long') len = 'mid';
        if (len === 'long') fl.likes = fl.likes * 2 + int(0, 6);
        if (n <= 5) fl.likes = Math.round(fl.likes * 1.5);
        if (fx) len = fx.len ?? 'short';

        const targets = recent(n).filter(([, id]) => id !== author);
        let rel = '';
        if (fx) { rel = fx.rel; fl.replyTo = fx.replyTo ?? null; }
        else if (isOp && n > 2) {
            if (targets.length && chance(.7)) { const [k, id] = pick(targets.slice(0, 3)); rel = `楼主回复 #${k}（${nameOf(f, plan, id)}）`; fl.replyTo = id; }
            else rel = '楼主补充';
        } else if (targets.length) {
            const r = R();
            const [k, id] = pick(targets.slice(0, 4));
            if (r < .2) { rel = `回复 #${k}（${nameOf(f, plan, id)}）`; fl.replyTo = id; }
            else if (r < .26) { rel = `引用 #${k}（${nameOf(f, plan, id)}）`; fl.quote = postId(t, k); }
            else if (r < .35) rel = '跑题或者水一句';
            else if (r < .39) { rel = `反驳 #${k}（${nameOf(f, plan, id)}）`; fl.replyTo = id; }
        }
        const slot = { key: String(n), floor: n, author, who: `${nameOf(f, plan, author)}${isOp ? '（楼主）' : ''}`, len: lenText(len), rel, kind: 'floor', fl };
        plan.slots.push(slot);

        // 楼中楼：大部分楼没有，少数很多
        if (!fx && chance(.2)) {
            fl.subTotal = Math.min(60, 1 + Math.floor(lognormal(.4, 1)));
            const shown = Math.min(3, fl.subTotal);
            let last = author, subAt = at;
            for (let j = 1; j <= shown; j++) {
                let sa;
                if (j > 1 && last !== author && chance(.45)) sa = author;
                else if (chance(.25) && author !== t.author && !mine) sa = t.author;
                else {
                    const pool = plan.castIds.filter(id => id !== author && id !== last);
                    sa = pool.length && chance(.5) ? pick(pool) : newParticipant(f, t, plan);
                }
                if (!plan.castIds.includes(sa)) plan.castIds.push(sa);
                const to = j === 1 || sa === last ? null : last;
                subAt = Math.min(f.clock.now, subAt + Math.round(lognormal(Math.log(25 * M), 1.1)));
                const sub = { author: sa, to, at: subAt };
                fl.subs.push(sub);
                plan.slots.push({ key: `${n}.${j}`, floor: n, author: sa, who: `${nameOf(f, plan, sa)}${sa === t.author ? '（楼主）' : ''}`, len: lenText(chance(.7) ? 'one' : 'short'),
                    rel: `回复 ${to ? nameOf(f, plan, to) : `#${n}（${nameOf(f, plan, author)}）`}`, kind: 'sub', sub });
                last = sa;
            }
        }
        // 不带内容的短回复（顶、同问）直接从本地取，不花钱
        if (!fx && len === 'one' && !rel && !isOp && !fl.subTotal && n !== s.total && !author.startsWith('?') && chance(.35)) {
            slot.local = true;
            slot.text = filler(f, plan);
        }
    }
    return plan;
}

function filler(f, plan) {
    const own = f.gen?.phrases ?? [];
    const year = new Date(f.clock?.now ?? Date.now()).getUTCFullYear();
    const pool = own.length && chance(.6) ? own : fillerPool(f.gen?.genre, year);
    plan.usedFiller ??= new Set();
    const fresh = pool.filter(x => !plan.usedFiller.has(x));
    const x = pick(fresh.length ? fresh : pool);
    plan.usedFiller.add(x);
    return x;
}

/* 前面的楼层：正文、这一页之前的几楼、这一页已经有的楼 */
function beforeText(f, t, lo) {
    const lines = [];
    const op = f.posts[postId(t, 1)];
    const opName = f.accounts[t.author]?.name ?? '';
    if (op && !op.deleted) lines.push(`#1 ${opName}（楼主）：${plain(op.text, 300)}`);
    const known = t.floors.map(id => f.posts[id]).filter(p => p && p.floor > 1 && !p.deleted).sort((a, b) => a.floor - b.floor);
    const before = known.filter(p => p.floor < lo).slice(-6);
    const within = known.filter(p => p.floor >= lo);
    if (before.length && before[0].floor > 2) lines.push('……');
    for (const p of [...before, ...within]) lines.push(`#${p.floor} ${f.accounts[p.author]?.name ?? ''}${p.author === f.me ? '（这是用户本人发的）' : ''}：${plain(p.text, 90)}`);
    if (!before.length && lo > 2 && op) lines.push(`（第 2–${lo - 1} 楼已经过去了，大家聊了不少，内容这里省略）`);
    return lines.join('\n');
}

/* 出场人物、前情、设定 */
async function dress(f, t, plan, lo) {
    const s = seedOf(t);
    const ids = [...new Set([t.author, ...plan.slots.map(x => x.author)])];
    plan.cast = ids.map(id => {
        if (id.startsWith('?')) {
            const nc = plan.newcomers.find(x => x.ph === id);
            return { label: nc.label, desc: `新用户，第一次在这帖出现，网名你起（风格：${nc.style}）` };
        }
        const a = f.accounts[id];
        return { label: `${a.name}${id === t.author ? '（楼主）' : ''}`, desc: descOf(f, a) };
    });

    plan.before = beforeText(f, t, lo);

    const k = t.task ? f.tasks[t.task] : null;
    const briefs = [];
    if (s.kind) briefs.push(`类型：${s.kind}`);
    if (/^热点：/.test(s.brief)) briefs.push(`和最近的热点「${s.brief.slice(3)}」有关`);
    else if (/^传闻：/.test(s.brief)) { briefs.push(`说的是一件传开的事：${s.brief.slice(3)}。楼里的人都只是听说，说法不一，可以有误传`); plan.public = true; }
    else if (s.brief) briefs.push(s.brief);
    if (k) briefs.push(`${f.profile.names?.task ?? '委托'}：难度 ${k.rank}，报酬 ${k.reward}，地点 ${k.location}，情况：${k.summary}，状态：${{ open: '还没人接', taken: '已经有人接了', done: '已经完成', expired: '过期没人做' }[k.status]}`);
    plan.brief = briefs.join('；');

    if (config().gen.world) {
        try { plan.world = await worldInfo({ scan: [t.title, t.excerpt, s.brief].filter(Boolean), limit: 2500, index: false, wi: f.gen?.wi, skipDb: !f.gen?.dbOff && !!dbState() }); } catch { plan.world = ''; }
    }
    return plan;
}

/* ---------- 写回 ---------- */
export function cleanText(text, name) {
    let s = String(text ?? '').trim();
    s = s.replace(/^["“「](.*)["”」]$/s, '$1').trim();
    if (name) for (const sep of ['：', ':']) if (s.startsWith(name + sep)) s = s.slice(name.length + 1).trim();
    s = s.replace(/^(?:回复|回)\s*[^：:\n]{1,20}[：:]\s*/, '');
    return s.slice(0, 2000);
}

/* 新用户：第一次写到 TA 的楼时，用模型起的网名建账号 */
function realOf(f, plan, id, got) {
    if (!id?.startsWith('?')) return id;
    if (plan.real.has(id)) return plan.real.get(id);
    let name = '';
    for (const x of plan.slots) if (x.author === id && got.get(x.key)?.name) { name = got.get(x.key).name; break; }
    name = name.replace(/^[@＠]/, '').trim().slice(0, 16);
    if (!name || /新用户|楼主/.test(name) || Object.values(f.accounts).some(a => a.name === name)) name = null;
    const pid = makePasser(f, name);
    plan.real.set(id, pid);
    return pid;
}

function insertFloor(f, t, post) {
    f.posts[post.id] = post;
    if (!t.floors.includes(post.id)) t.floors.push(post.id);
    t.floors.sort((a, b) => (f.posts[a]?.floor ?? 0) - (f.posts[b]?.floor ?? 0));
}

/* 把写好的段落写回帖子。可以反复调用：流式时每写完一段就调一次，已经写回的跳过 */
function applySlots(f, t, plan, got) {
    let n = 0;
    for (const fl of plan.floors) {
        if (!fl.deleted || fl.done) continue;
        insertFloor(f, t, { id: postId(t, fl.floor), thread: t.id, floor: fl.floor, author: realOf(f, plan, fl.author, got), at: fl.at, text: '', likes: 0, liked: false,
            deleted: fl.deleted, hidden: false, quote: null, replyTo: null, subs: [], subTotal: 0 });
        fl.done = true;
    }
    for (const x of plan.slots) {
        if (x.done) continue;
        const raw = x.local ? x.text : got.get(x.key)?.text;
        if (!raw) continue;
        if (x.kind === 'sub' && !f.posts[postId(t, x.floor)]) continue;
        const author = realOf(f, plan, x.author, got);
        const text = x.local ? raw : cleanText(raw, f.accounts[author]?.name);
        if (!text) continue;
        if (x.kind === 'op') {
            insertFloor(f, t, { id: postId(t, 1), thread: t.id, floor: 1, author, at: t.at, text, likes: t.likes ?? 0, liked: false,
                deleted: null, hidden: false, quote: null, replyTo: null, subs: [], subTotal: 0 });
        } else if (x.kind === 'floor') {
            const fl = x.fl;
            insertFloor(f, t, {
                id: postId(t, fl.floor), thread: t.id, floor: fl.floor, author, at: fl.at, text, likes: fl.likes, liked: false, deleted: null, hidden: false,
                quote: fl.quote && f.posts[fl.quote] ? fl.quote : null, replyTo: fl.replyTo ? realOf(f, plan, fl.replyTo, got) : null,
                subs: [], subTotal: fl.subTotal,
            });
        } else {
            const parent = f.posts[postId(t, x.floor)];
            parent.subs.push({ id: `${parent.id}.${parent.subs.length + 1}`, author, at: x.sub.at, text, to: x.sub.to ? realOf(f, plan, x.sub.to, got) : null, likes: 0, liked: false });
            parent.subs.sort((a, b) => a.at - b.at);
            parent.subTotal = Math.max(parent.subTotal, parent.subs.length);
        }
        x.done = true;
        n++;
    }
    return n;
}

function wrapUp(f, t) {
    const cast = t.cast ??= [t.author];
    for (const p of t.floors.map(id => f.posts[id])) {
        if (!p) continue;
        for (const a of [p.author, ...p.subs.map(x => x.author)]) if (a && a !== f.me && !cast.includes(a)) cast.push(a);
    }
    if (!t.seed) t.seed = seedOf(t);
}

/* 流式时：最后一段可能没写完，先不写回 */
function partialGot(text) {
    let got;
    try { got = parseSlots(cleanOutput(text)); } catch { return null; }
    const keys = [...got.keys()];
    got.delete(keys[keys.length - 1]);
    return got;
}

/* 生成一页（缺正文就连正文一起）。一次要完；被截断就只为缺的楼再要一次，最多补两轮 */
export function genPage(f, tid, page, opts) {
    return serial(tid, () => genPage0(f, tid, page, opts));
}
async function genPage0(f, tid, page, { signal, onProgress, onPartial } = {}) {
    const t = f.threads[tid];
    if (!t) return 0;
    const { lo } = pageRange(t, page);
    const floors = missingOn(f, t, page);
    if (!floors.length) return 0;
    const plan = await dress(f, t, planPage(f, t, floors, floors.includes(1)), lo);
    plan.real = new Map();
    let made = 0;
    const context = forumContext(f);
    for (let round = 0; round < 3; round++) {
        const todo = plan.slots.filter(x => !x.done && !x.local);
        if (!todo.length) break;
        if (round > 0) plan.before = beforeText(f, t, lo);
        let seen = 0;
        const prog = (n, think, text) => {
            onProgress?.(n, think);
            if (!onPartial || !text || text.length - seen < 24) return;
            seen = text.length;
            const got = partialGot(text);
            if (got && applySlots(f, t, plan, got)) onPartial();
        };
        // 前面的楼层：带预设时当作模型之前写的（assistant）放进聊天记录的位置，任务里不再贴一遍
        const pp = { ...plan, slots: todo };
        const got = await ask({
            system: SYSTEM, context, prompt: pagePrompt(f, t, pp), signal, onProgress: prog, role: 'thread',
            history: plan.before ? [{ role: 'assistant', content: plan.before }] : null, histPrompt: pagePrompt(f, t, pp, { noBefore: true }),
            parse: text => {
                const g = parseSlots(text);
                if (!todo.some(x => g.get(x.key)?.text)) throw new Error('一段都没写出来');
                return g;
            },
        });
        const n = applySlots(f, t, plan, got);
        made += n;
        if (!n) break;
    }
    // 本地填的短回复、被删的楼：模型那边成功了才一起写回
    made += applySlots(f, t, plan, new Map());
    wrapUp(f, t);
    return made;
}

/* 补楼中楼 */
/* force：结算时给用户的回复，前几条的作者、回谁、时间定好（回复用户的楼、回复用户的楼中楼） */
export function genSubs(f, pid, opts) {
    return serial(pid, () => genSubs0(f, pid, opts));
}
async function genSubs0(f, pid, { signal, onProgress, force = [] } = {}) {
    const p = f.posts[pid];
    const t = p && f.threads[p.thread];
    if (!t) return 0;
    const missing = p.subTotal - p.subs.length;
    if (missing <= 0) return 0;
    const n = Math.min(10, missing);
    const plan = { castIds: [...(t.cast ?? [t.author])], newcomers: [], slots: [] };
    let last = p.subs[p.subs.length - 1]?.author ?? p.author;
    const items = [];
    for (let j = 0; j < n; j++) {
        const fx = force[j];
        let sa = fx?.author && fx.author !== f.me ? fx.author : null;
        if (sa) { /* 定好了 */ }
        else if (last !== p.author && p.author !== f.me && chance(.3)) sa = p.author;
        else {
            const pool = plan.castIds.filter(id => id !== last && id !== f.me);
            sa = pool.length && chance(.45) ? pick(pool) : newParticipant(f, t, plan);
        }
        if (!plan.castIds.includes(sa)) plan.castIds.push(sa);
        const to = fx && 'to' in fx ? fx.to : chance(.5) && sa !== last ? last : null;
        const key = `${p.floor}.${p.subs.length + j + 1}`;
        const prevAt = items[items.length - 1]?.at ?? p.subs[p.subs.length - 1]?.at ?? p.at;
        items.push({ key, author: sa, to, at: fx?.at ?? Math.min(f.clock.now, prevAt + Math.round(lognormal(Math.log(30 * M), 1.2))) });
        plan.slots.push({ key, author: sa, who: `${nameOf(f, plan, sa)}${sa === t.author ? '（楼主）' : ''}`, len: lenText(chance(.75) ? 'one' : 'short'),
            rel: fx?.rel ?? (to ? `回复 ${nameOf(f, plan, to)}` : `回复这一楼（${nameOf(f, plan, p.author)}）`) });
        last = sa;
    }
    const ids = [...new Set(plan.slots.map(x => x.author))];
    plan.cast = ids.map(id => id.startsWith('?')
        ? { label: plan.newcomers.find(x => x.ph === id).label, desc: `新用户，网名你起（风格：${plan.newcomers.find(x => x.ph === id).style}）` }
        : { label: f.accounts[id].name, desc: descOf(f, f.accounts[id]) });
    const op = f.posts[postId(t, 1)];
    plan.op = op ? plain(op.text, 200) : t.excerpt;
    plan.floor = `#${p.floor} ${f.accounts[p.author]?.name ?? ''}：${plain(p.text, 200)}`;
    plan.before = p.subs.slice(-5).map(x => `${f.accounts[x.author]?.name ?? ''}${x.to ? ` 回复 ${f.accounts[x.to]?.name ?? ''}` : ''}：${plain(x.text, 60)}`).join('\n');
    const got = await ask({
        system: SYSTEM, context: forumContext(f), prompt: subsPrompt(f, t, p, plan), signal, onProgress, role: 'thread',
        history: [{ role: 'assistant', content: [`#1 楼主：${plan.op}`, plan.floor, plan.before && `楼中楼：\n${plan.before}`].filter(Boolean).join('\n') }],
        histPrompt: subsPrompt(f, t, p, plan, { noBefore: true }),
        parse: text => {
            const g = parseSlots(text);
            if (!plan.slots.some(x => g.get(x.key)?.text)) throw new Error('一段都没写出来');
            return g;
        },
    });
    plan.real = new Map();
    const real = id => realOf(f, plan, id, got);
    let made = 0;
    for (const it of items) {
        const sa = real(it.author);
        const text = cleanText(got.get(it.key)?.text, f.accounts[sa]?.name);
        if (!text) continue;
        p.subs.push({ id: `${pid}.${p.subs.length + 1}`, author: sa, at: it.at, text, to: it.to ? real(it.to) : null, likes: 0, liked: false });
        made++;
    }
    p.subTotal = Math.max(p.subTotal, p.subs.length);
    return made;
}

/* 测试用 */
export const _mech = { planPage };
