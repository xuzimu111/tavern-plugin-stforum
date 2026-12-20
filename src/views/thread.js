/* 帖子详情与发帖 */
import { acc, board, opOf, postsOf, nameMap, createThread, replyThread, replySub, toggleLike, toggleFavorite, vote, daysSinceJoin, me, touch, flush, statsOf, syncClock } from '../store.js';
import { config } from '../config.js';
import { busy, hold, release, prio, failed, genPage, genSubs, missingOn, pageRange } from '../gen/thread.js';
import { settle, fireThread, dmPlanNow, dmRun } from '../gen/settle.js';
import { esc, ago, stamp, date, num, avatar, userLink, badges, tagChips, rich, line, plain, icon, lvChip, prefixTag, rankName, expPct, errorBox, progressText, hotMark, names as modNames } from '../ui.js';
import { pager, boardTag } from './home.js';
import { taskCard } from './tasks.js';
import { relayAdd } from '../gen/dates.js';
import { capSkip } from '../gen/clock.js';
import { mask, userCan, sectionOf, groupName, liveBoards, liveSections, boardOf, sectionIn, hasGroups } from '../struct.js';

const PER = 20;
const SUB_FOLD = 3;
const FLOOR_NAME = { 2: '沙发', 3: '板凳', 4: '地板' };

/* 改版：身份组标签、分区标签、没有发言权限时的提示 */
const grpChip = (f, a) => (!a || a.anon || !a.group || !groupName(f, a.group)) ? '' : `<span class="stf-chip stf-chip-grp">${esc(groupName(f, a.group))}</span>`;
const secTag = (f, t) => { const s = sectionOf(f, t); return s ? `<span class="stf-sectag${s.anon ? ' stf-sectag-anon' : ''}">${esc(s.name)}</span>` : ''; };
const NO_POST = `${icon('eye', 'fa-regular')}你所在的身份组在这里只能浏览，不能发言`;

/* 正在写概要的帖子（只在这次打开页面期间有效） */
const writing = new Set();
/* 回传状态：按钮上显示 */
const relayMark = (f, t) => { const x = (f.relay ?? []).find(r => r.tid === t.id); return !x ? '' : x.status === 'sent' ? '已回传' : x.status === 'writing' ? '写概要中' : '待确认'; };

const floorLabel = n => n === 1 ? '楼主' : FLOOR_NAME[n] ?? `${n}楼`;

/* 生成中的帖子、楼层见 gen/thread.js 的 busy */
const SPIN = '<i class="fa-solid fa-circle-notch fa-spin"></i>';
const skelFloor = () => '<div class="stf-skel-floor"><span class="stf-skel-av"></span><div class="stf-skel stf-skel-run"><i></i><i></i></div></div>';

/* 示例论坛是纯模板，不生成 */
const isSample = f => !!f.gen?.sample;
const fixBtn = `<button type="button" class="stf-btn stf-btn-sm" data-act="settings" data-sec="api">${icon('sliders')}调整设置</button>`;
/* 自定义接口是流式的，生成中显示已写字数；直接改那几个字，不重绘 */
const progress = new Map();
/* 同一个帖子一次只写一页（后一页要接着前一页的楼层和出场的人）：
 * 正在写的是哪一页；用户在另一页点了生成，记下来，前一页写完接着写 */
const runningPage = new Map();
const pending = new Map();
const chars = key => `<small class="stf-gen-chars" data-k="${esc(key)}">${progressText(...(progress.get(key) ?? []))}</small>`;
function showProgress(key, n, think) {
    progress.set(key, [n, think]);
    document.querySelectorAll(`#stf-root .stf-gen-chars[data-k="${CSS.escape(key)}"]`).forEach(el => (el.textContent = progressText(n, think)));
}
const errOf = (t, page) => failed.get(`${t.id}:${page}`);

function gap(f, t, page, from, to) {
    const range = from === to ? `第 ${from} 楼` : `第 ${from}–${to} 楼`;
    const bp = runningPage.get(t.id);
    if (busy.has(t.id) && bp && bp !== page) {
        const waits = (config().gen.auto && !failed.has(`${t.id}:${page}`)) || pending.get(t.id) === page;
        return waits
            ? `<div class="stf-gap"><span>${range}尚未生成</span><span class="stf-gap-note">${SPIN}第 ${bp} 页写完就接着写这一页</span></div>`
            : `<div class="stf-gap"><span>${range}尚未生成</span><button class="stf-btn stf-btn-sm" data-act="gen">${icon('wand-magic-sparkles')}生成</button></div>`;
    }
    if (busy.has(t.id)) return `<div class="stf-gap stf-gap-run">${skelFloor()}${skelFloor()}<span class="stf-gap-note">${SPIN}正在生成${range}${chars(t.id)}</span></div>`;
    if (isSample(f)) return `<div class="stf-gap"><span>${range}尚未生成</span></div>`;
    const err = errOf(t, page);
    // 正文也没生成时，报错已经显示在正文那里了
    const dup = !f.posts[`${t.id}#1`];
    if (err) return `<div class="stf-gap stf-gap-err"><span>${range}生成失败</span><button class="stf-btn stf-btn-sm" data-act="gen">${icon('rotate-right')}重试</button>${dup ? '' : errorBox(err.message, err.detail, fixBtn)}</div>`;
    return `<div class="stf-gap"><span>${range}尚未生成</span><button class="stf-btn stf-btn-sm" data-act="gen">${icon('wand-magic-sparkles')}生成</button></div>`;
}

/* “回复 某某：”接在正文第一段前面，不单独占一行 */
function withReplyTo(html, to) {
    if (!to) return html;
    const tag = `<span class="stf-reply-to">回复 ${userLink(to)}：</span>`;
    return html.startsWith('<p>') ? `<p>${tag}${html.slice(3)}` : tag + html;
}

function pollHtml(t) {
    const poll = t.poll;
    const total = poll.options.reduce((s, o) => s + o.votes, 0);
    const voted = poll.voted !== null;
    return `
<div class="stf-poll${voted ? ' voted' : ''}">
  <div class="stf-poll-head">${icon('square-poll-horizontal')}单选投票 · ${num(total)} 人参与</div>
  ${poll.options.map((o, i) => {
        const pct = total ? Math.round(o.votes / total * 100) : 0;
        return `<button class="stf-poll-opt${poll.voted === i ? ' mine' : ''}" data-act="vote" data-i="${i}" ${voted ? 'disabled' : ''} style="--pct:${voted ? pct : 0}%">
      <span class="stf-poll-text">${esc(o.text)}${poll.voted === i ? icon('check') : ''}</span>${voted ? `<span class="stf-poll-pct">${pct}%</span>` : ''}</button>`;
    }).join('')}
</div>`;
}

function subsHtml(f, p, r, names) {
    const now = f.clock.now;
    const open = r.open?.includes(p.id);
    const shown = open ? p.subs : p.subs.slice(0, SUB_FOLD);
    const th = f.threads[p.thread];
    const rows = shown.map(s => {
        const a = mask(f, th, acc(f, s.author)), to = s.to ? mask(f, th, acc(f, s.to)) : null;
        return `<div class="stf-sub" data-act="reply-sub" data-pid="${esc(p.id)}" data-to="${esc(s.author)}">
  ${avatar(a, 'xs')}<div class="stf-sub-body"><span class="stf-sub-who">${userLink(a)}${s.author === f.threads[p.thread].author ? '<span class="stf-chip stf-chip-op">楼主</span>' : ''}${to ? `<span class="stf-sub-to">回复</span>${userLink(to)}` : ''}：</span><span class="stf-sub-text">${line(s.text, names)}</span><span class="stf-sub-time">${ago(s.at, now)}</span></div>
</div>`;
    }).join('');
    const hiddenGen = p.subs.length - shown.length;
    const missing = p.subTotal - p.subs.length;
    let more = '';
    if (!open && (hiddenGen > 0 || missing > 0)) more = `<button class="stf-sub-more" data-act="subs-open" data-pid="${esc(p.id)}">共 ${p.subTotal} 条回复${icon('chevron-down')}</button>`;
    else if (open && missing > 0) more = subsMissing(f, p, '回复');
    const th2 = f.threads[p.thread], can = th2 && !th2.locked && userCan(f, th2.board, th2.section);
    return `<div class="stf-subs">${rows}${more}${can ? `<button class="stf-sub-add" data-act="reply-floor" data-pid="${esc(p.id)}">${icon('pen')}我也说一句</button>` : ''}</div>`;
}

function floorHtml(f, t, p, r, names) {
    const now = f.clock.now;
    const no = `<span class="stf-floor-no">${floorLabel(p.floor)}</span>`;
    if (p.deleted) {
        return `<div class="stf-floor stf-floor-gone" id="stf-f${p.floor}">${icon('trash-can', 'fa-regular')}<span>该楼层已被${p.deleted === 'mod' ? '管理员' : '作者'}删除</span>${no}</div>`;
    }
    const a = mask(f, t, acc(f, p.author));
    const isOp = p.floor === 1;
    const q = p.quote ? f.posts[p.quote] : null;
    const replyTo = p.replyTo ? mask(f, t, acc(f, p.replyTo)) : null;
    const content = p.hidden
        ? `<div class="stf-content stf-masked">${icon('ban')}该用户已被封禁，发言已屏蔽</div>`
        : `${q ? `<div class="stf-quote">${icon('quote-left')}<span>引用 ${floorLabel(q.floor)} ${esc(mask(f, t, acc(f, q.author))?.name ?? '')}：${esc(plain(q.text, 50))}</span></div>` : ''}
           <div class="stf-content">${withReplyTo(rich(p.text, names), replyTo)}</div>
           ${isOp && t.poll ? pollHtml(t) : ''}`;
    const canReply = !t.locked && !p.hidden && userCan(f, t.board, t.section);
    return `
<article class="stf-floor${isOp ? ' stf-floor-op' : ''}${p.author === f.me ? ' stf-floor-mine' : ''}" id="stf-f${p.floor}">
  <div class="stf-floor-side" data-act="user" data-id="${esc(a.id)}">${avatar(a, isOp ? 'lg' : 'md')}</div>
  <div class="stf-floor-body">
    <div class="stf-floor-head">${userLink(a)}${grpChip(f, a)}${a.anon ? (!isOp && p.author === t.author ? '<span class="stf-chip stf-chip-op">楼主</span>' : '') : badges(a, { op: !isOp && p.author === t.author })}${no}</div>
    ${content}
    <div class="stf-floor-foot">
      <span class="stf-floor-time">${stamp(p.at, now)}</span>
      <span class="grow"></span>
      ${canReply ? `<button class="stf-act" data-act="quote" data-pid="${esc(p.id)}">${icon('quote-right')}<span>引用</span></button>
      <button class="stf-act" data-act="reply-floor" data-pid="${esc(p.id)}">${icon('comment', 'fa-regular')}<span>回复</span></button>` : ''}
      <button class="stf-act${p.liked ? ' liked' : ''}" data-act="like" data-pid="${esc(p.id)}">${icon('thumbs-up', p.liked ? 'fa-solid' : 'fa-regular')}<span>${p.likes || '赞'}</span></button>
    </div>
    ${!isOp && (p.subs.length || p.subTotal) ? subsHtml(f, p, r, names) : ''}
  </div>
</article>`;
}

function pendingOp(f, t) {
    const a = acc(f, t.author);
    return `
<article class="stf-floor stf-floor-op stf-floor-pending" id="stf-f1">
  <div class="stf-floor-side">${avatar(a, 'lg')}</div>
  <div class="stf-floor-body">
    <div class="stf-floor-head">${userLink(a)}${badges(a)}<span class="stf-floor-no">楼主</span></div>
    ${pendingBody(f, t)}
    <div class="stf-floor-foot"><span class="stf-floor-time">${stamp(t.at, f.clock.now)}</span><span class="grow"></span>${pendingFoot(f, t)}</div>
  </div>
</article>`;
}

function replyBar(f, t, r) {
    if (t.locked) return `<div class="stf-replybar stf-replybar-locked">${icon('lock')}该帖已锁定</div>`;
    if (!userCan(f, t.board, t.section)) return `<div class="stf-replybar stf-replybar-locked">${NO_POST}</div>`;
    const tg = r.target;
    return `
<form class="stf-replybar" data-form="reply">
  ${tg ? `<div class="stf-reply-target">${icon(tg.quote ? 'quote-right' : 'reply')}<span>${esc(tg.label)}</span><button type="button" class="stf-ibtn stf-ibtn-sm" data-act="reply-cancel" title="取消">${icon('xmark')}</button></div>` : ''}
  <div class="stf-reply-row">
    <textarea class="text_pole stf-reply-input" name="text" rows="1" data-keep="reply" placeholder="${tg && !tg.quote ? '回复…' : '说点什么…'}"></textarea>
    <button class="stf-btn stf-btn-primary" type="submit">${icon('paper-plane')}<span>发送</span></button>
  </div>
</form>`;
}

/* 当前页要显示的东西：楼层、空缺、没生成的正文 */
function layout(f, t, r) {
    const posts = postsOf(f, t);
    if (r.op) return { items: posts.filter(p => p.author === t.author && !p.deleted).map(p => ({ k: 'post', p })), page: 1, pages: 1 };
    const total = t.replies + 1;
    const pages = Math.max(1, Math.ceil(total / PER));
    const page = r.page === 'last' ? pages : Math.min(Math.max(1, r.page), pages);
    const lo = (page - 1) * PER + 1, hi = Math.min(page * PER, total);
    const byFloor = new Map(posts.map(p => [p.floor, p]));
    const items = [];
    let gapFrom = null;
    for (let n = lo; n <= hi; n++) {
        const p = byFloor.get(n);
        if (!p) {
            if (n === 1) items.push({ k: 'pending' });
            else gapFrom ??= n;
            continue;
        }
        if (gapFrom !== null) { items.push({ k: 'gap', from: gapFrom, to: n - 1 }); gapFrom = null; }
        items.push({ k: 'post', p });
    }
    if (gapFrom !== null) items.push({ k: 'gap', from: gapFrom, to: hi });
    return { items, page, pages };
}

const isRun = t => busy.has(t.id);
const genBtn = label => `<button class="stf-btn stf-btn-sm" data-act="gen">${icon('wand-magic-sparkles')}${label}</button>`;
/* 没生成的正文：示例论坛直接显示摘要；生成失败时附上报错 */
function pendingBody(f, t) {
    if (isSample(f) && !isRun(t)) return t.excerpt ? `<div class="stf-content"><p>${esc(t.excerpt)}</p></div>` : '<div class="stf-skel"><i></i><i></i><i></i></div>';
    const err = !isRun(t) && errOf(t, 1);
    return `<div class="stf-skel${isRun(t) ? ' stf-skel-run' : ''}"><i></i><i></i><i></i></div>${err ? errorBox(err.message, err.detail, fixBtn) : ''}`;
}
function pendingFoot(f, t) {
    if (isRun(t)) return `<span class="stf-gap-note">${SPIN}正在生成${chars(t.id)}</span>`;
    if (isSample(f)) return '';
    return errOf(t, 1) ? `<button class="stf-btn stf-btn-sm" data-act="gen">${icon('rotate-right')}重试</button>` : genBtn('生成正文');
}

function quoteOf(f, p) {
    const q = p.quote ? f.posts[p.quote] : null;
    return q ? `<div class="stf-quote">${icon('quote-left')}<span>引用 ${floorLabel(q.floor)} ${esc(mask(f, f.threads[p.thread], acc(f, q.author))?.name ?? '')}：${esc(plain(q.text, 50))}</span></div>` : '';
}

function contentOf(f, t, p, names) {
    if (p.hidden) return `<div class="stf-content stf-masked">${icon('ban')}该用户已被封禁，发言已屏蔽</div>`;
    const replyTo = p.replyTo ? acc(f, p.replyTo) : null;
    return `${quoteOf(f, p)}<div class="stf-content">${withReplyTo(rich(p.text, names), replyTo)}</div>${p.floor === 1 && t.poll ? pollHtml(t) : ''}`;
}

/* 楼中楼：折叠逻辑共用，三种风格的外观不同 */
function subsState(f, p, r) {
    const open = r.open?.includes(p.id);
    const shown = open ? p.subs : p.subs.slice(0, SUB_FOLD);
    return { open, shown, folded: p.subs.length - shown.length, missing: p.subTotal - p.subs.length };
}

function subsMissing(f, p, label) {
    const n = p.subTotal - p.subs.length;
    if (busy.has(p.id)) return `<div class="stf-gap stf-gap-sub stf-gap-run">${skelFloor()}<span class="stf-gap-note">${SPIN}正在生成${chars(p.id)}</span></div>`;
    if (isSample(f)) return `<div class="stf-gap stf-gap-sub"><span>还有 ${n} 条${label}尚未生成</span></div>`;
    const err = failed.get(p.id);
    if (err) return `<div class="stf-gap stf-gap-sub stf-gap-err"><span>${label}生成失败</span><button class="stf-btn stf-btn-sm" data-act="gen-subs" data-pid="${esc(p.id)}">${icon('rotate-right')}重试</button>${errorBox(err.message, err.detail, fixBtn)}</div>`;
    return `<div class="stf-gap stf-gap-sub"><span>还有 ${n} 条${label}尚未生成</span><button class="stf-btn stf-btn-sm" data-act="gen-subs" data-pid="${esc(p.id)}">${icon('wand-magic-sparkles')}生成</button></div>`;
}

/* 跑一次生成：期间显示加载，结束后存档、重绘。
 * 流式写回的楼层，正在看这个帖子就随写随显示（最多 0.35 秒重绘一次） */
async function run(app, key, job, failKey = key, { quiet = false, viewing = () => true, page = 0 } = {}) {
    if (busy.has(key)) return false;
    const f = app.f;
    if (!f || isSample(f)) return false;
    hold(key);
    if (page) runningPage.set(key, page);
    failed.delete(failKey);
    progress.delete(key);
    if (viewing()) app.rerender();
    let timer = null;
    const partial = () => {
        if (timer || !viewing()) return;
        timer = setTimeout(() => { timer = null; if (app.f === f && viewing()) app.rerender(); }, 350);
    };
    try {
        const n = await job(f, (c, think) => showProgress(key, c, think), partial);
        if (app.f === f) { touch(); flush(); }
        if (!n && !quiet) app.toast('这次没有生成出内容，可以再试一次', 'warning');
        return true;
    } catch (e) {
        if (e?.name === 'AbortError') return false;
        failed.set(failKey, { message: e?.message ?? String(e), detail: e?.detail || e?.stack || '' });
        if (!quiet) app.toast(`生成失败：${e?.message ?? e}`, 'error');
        return false;
    } finally {
        clearTimeout(timer);
        release(key);
        runningPage.delete(key);
        progress.delete(key);
        // 用户在另一页点过生成：还在看这个帖子就接着写他现在这一页
        if (pending.delete(key) && app.f === f && viewing() && app.route.v === 'thread' && !app.route.op) setTimeout(() => runPage(app, key, app.route.page), 0);
        if (app.f === f && viewing()) app.rerender();
    }
}

const viewingThread = (app, tid) => () => app.route?.v === 'thread' && app.route.id === tid;

function runPage(app, tid, page) {
    const t = app.f.threads[tid];
    if (!t) return;
    const p = pageRange(t, page).page;
    // 用户点开的帖子不排队
    const qi = queue.indexOf(tid);
    if (qi >= 0 && p === 1) { queue.splice(qi, 1); total--; paintBg(); }
    if (busy.has(tid)) {
        if (runningPage.get(tid) !== p) { pending.set(tid, p); app.rerender(); }
        return;
    }
    return run(app, tid, (f, onProgress, onPartial) => genPage(f, tid, p, { onProgress, onPartial }), `${tid}:${p}`, { viewing: viewingThread(app, tid), page: p });
}

/* ---------- 预生成首页第一页的帖子：排队，同时最多 N 个 ---------- */
const queue = [];
let active = 0, total = 0, finished = 0, broken = 0, epoch = 0, ctrl = new AbortController();

export function prefetchHome(app) {
    const f = app.f;
    if (!f || isSample(f) || !config().gen.prefetch) return;
    const ts = Object.values(f.threads);
    const ids = [...ts.filter(t => t.pinned === 2), ...ts.filter(t => !t.pinned).sort((a, b) => b.last.at - a.last.at).slice(0, 20)]
        .filter(t => missingOn(f, t, 1).length && !failed.has(`${t.id}:1`) && !queue.includes(t.id) && !busy.has(t.id))
        .map(t => t.id);
    if (!ids.length) return;
    if (!active && !queue.length) { total = 0; finished = 0; broken = 0; }
    queue.push(...ids);
    total += ids.length;
    pump(app);
}

/* ---------- 结算：打开论坛、刷新、回首页时，把剧情里过去的时间补上，然后预生成首页 ---------- */
let settling = null, note = '', lastRun = 0;
export const sinceUpdate = () => Date.now() - lastRun;
const DUR = ms => ms < 3600e3 ? `${Math.max(1, Math.round(ms / 60e3))} 分钟` : ms < 86400e3 ? `${Math.round(ms / 3600e3)} 小时` : `${Math.round(ms / 86400e3)} 天`;

/* manual：点了刷新（什么都没变时也说一声）；auto：自动更新（只在有人回复用户时提示）。论坛关着时（关闭后继续更新）不提示，只更新未读数 */
export function updateForum(app, { manual = false, auto = false } = {}) {
    const f = app.f;
    if (!f || isSample(f) || app.preview) return null;
    if (settling) return settling;
    lastRun = Date.now();
    const my = epoch, signal = ctrl.signal;
    settling = (async () => {
        try {
            // 论坛开着的这段时间也算：按流速把时钟拨过去，再一起结算
            syncClock(f);
            paintBg();
            const onNote = x => { note = x; paintBg(); };
            const toast = m => { if (app.open) app.toast(m, 'info'); };
            // 和用户有关的：写好就显示；后面还要写新帖时先提示这些，不用等新帖。told 记着已经提示过的数
            const MINE = [['mine', n => `${n} 条回复你的`], ['dm', n => `${n} 条新私信`], ['at', n => `${n} 人@了你`], ['task', n => `${n} 个${modNames(f).task}已确认`], ['follow', n => `关注的人发了 ${n} 个新帖`], ['fan', n => `${n} 人关注了你`]];
            const told = {};
            let skipped = 0, led = false, said = false;
            const fresh = r => MINE.map(([k, s]) => (r[k] ?? 0) > (told[k] ?? 0) && s(r[k] - (told[k] ?? 0))).filter(Boolean);
            // 开头那句：快进了多久；聊天里过了一段时间说过了多久，论坛自己走的不说。只说一次
            const lead = r => led ? '' : skipped ? `快进了 ${DUR(skipped)}` : r.jumped >= 5 * 60e3 ? `论坛过了 ${DUR(r.jumped)}` : '';
            const onMine = (r, done, later) => {
                if (my !== epoch || app.f !== f) return;
                touch(); flush(); app.rerender(); badge();
                const bits = done && later ? fresh(r) : [];
                if (!bits.length) return;
                const h = lead(r);
                toast(h ? `${h}：${bits.join('，')}` : bits.join('，'));
                for (const [k] of MINE) told[k] = r[k] ?? 0;
                led ||= !!h; said = true;
            };
            const res = await settle(f, { signal, onNote, onMine });
            if (my !== epoch || app.f !== f) return;
            // 点刷新什么都没有：按设定快进一段再结算一次
            const KEYS = ['threads', 'replies', 'mine', 'dm', 'at', 'follow', 'task', 'fan'];
            const skip = manual ? capSkip(f, (config().gen.skip || 0) * 60e3) : 0;
            if (skip && KEYS.every(k => !res[k])) {
                f.clock.now += skip;
                skipped = skip;
                const more = await settle(f, { signal, onNote, onMine });
                if (my !== epoch || app.f !== f) return;
                for (const k of KEYS) res[k] += more[k];
            }
            touch(); flush();
            // 剩下的：新帖、新回复（点刷新、快进、聊天里过了一段时间才说），以及新帖里和用户有关的
            const wide = manual || skipped || res.jumped >= 5 * 60e3, h = lead(res);
            const bits = [...(wide ? [res.threads && `${res.threads} 个新帖`, res.replies && `${res.replies} 条新回复`] : []), ...fresh(res)].filter(Boolean);
            if (h) toast(`${h}${bits.length ? `：${bits.join('，')}` : skipped ? '，还是没有新动态' : ''}`);
            else if (bits.length) toast(bits.join('，'));
            else if (manual && !said) toast('暂时没有新动态');
            app.rerender(); badge();
        } catch (e) {
            if (e?.name !== 'AbortError') console.warn('[stforum] 结算失败', e);
        } finally {
            if (my === epoch) { note = ''; settling = null; paintBg(); }
        }
        if (my === epoch && app.f === f) prefetchHome(app);
    })();
    // 点了就开始转（上面同步跑的那一段还没拿到 settling）
    paintBg();
    return settling;
}

const canFire = (f, t) => !!t && !t.locked && !t.pinned && !isSample(f);
/* 论坛关着时顶栏按钮的未读数（开着时重绘会更新） */
const badge = () => document.dispatchEvent(new Event('stf-state'));

/* ---------- 私信快路：用户发完私信（或约定卡）停手 8 秒（输入框里还在打字就再等），对方在线就马上回，不等结算 ---------- */
const dmTimers = new Map();
let lastTyped = 0;
document.addEventListener('input', e => { if (e.target?.matches?.('#stf-root textarea[data-keep="dm"]')) lastTyped = Date.now(); }, true);
export function dmSoon(app, did, wait = 8000) {
    clearTimeout(dmTimers.get(did));
    dmTimers.set(did, setTimeout(() => {
        dmTimers.delete(did);
        const box = document.querySelector('#stf-root textarea[data-keep="dm"]');
        const typing = box?.value.trim() && Date.now() - lastTyped < 8000;
        if (typing) return dmSoon(app, did, 8000 - (Date.now() - lastTyped) + 50);
        dmNow(app, did);
    }, wait));
}
async function dmNow(app, did) {
    const f = app.f, my = epoch;
    if (!f || isSample(f)) return;
    // 正在结算就等它完（结算里也会写到点的私信）
    if (settling) await settling.catch?.(() => {});
    const d = f.dms[did];
    if (my !== epoch || app.f !== f || !d) return;
    syncClock(f);
    const qs = dmPlanNow(f, d);
    touch(); flush();
    if (!qs.length) return;
    try {
        const res = await dmRun(f, d, qs, ctrl.signal);
        if (my !== epoch || app.f !== f) return;
        touch(); flush();
        // 不在这段私信里时提示一声
        const r = app.route;
        if (res.dm && app.open && !(r?.v === 'dm' && r.id === did)) app.toast(`${res.dm} 条新私信`, 'info');
        app.rerender(); badge();
    } catch (e) { if (e?.name !== 'AbortError') console.warn('[stforum] 私信快路', e); }
}

export function stopPrefetch() {
    for (const t of dmTimers.values()) clearTimeout(t);
    dmTimers.clear();
    settling = null;
    note = '';
    queue.length = 0;
    prio.wake = null;
    ctrl.abort();
    ctrl = new AbortController();
    epoch++;
    active = total = finished = broken = 0;
    paintBg();
}

function pump(app) {
    // 结算在写和用户有关的：先让路（已经发出去的不撤），写完了它会叫 wake
    prio.wake = () => pump(app);
    if (prio.n) { paintBg(); return; }
    const limit = Math.max(1, Number(config().api.concurrency) || 3);
    while (active < limit && queue.length) {
        const tid = queue.shift();
        const f = app.f, t = f?.threads[tid];
        if (!t || busy.has(tid) || !missingOn(f, t, 1).length) { finished++; continue; }
        active++;
        const my = epoch, signal = ctrl.signal;
        run(app, tid, (ff, onProgress, onPartial) => genPage(ff, tid, 1, { signal, onProgress, onPartial }), `${tid}:1`, { quiet: true, viewing: viewingThread(app, tid), page: 1 })
            .then(ok => { if (my !== epoch) return; if (ok) finished++; else broken++; })
            .finally(() => { if (my !== epoch) return; active--; paintBg(); pump(app); });
    }
    paintBg();
}

/* 右下角的小提示：预生成进行到哪了 */
/* 改版 r5：后台有没有在忙（底栏中间的刷新按钮据此转圈，忙的时候点它看进度） */
export const isBusy = () => !!settling || active > 0 || queue.length > 0;
export function paintBg() {
    // 结算时刷新按钮一直转
    const root = document.getElementById('stf-root');
    root?.classList.toggle('stf-settling', !!settling);
    const busyNow = isBusy();
    root?.classList.toggle('stf-busy', busyNow);
    if (!busyNow) root?.classList.remove('stf-bgopen');
    const lab = root?.querySelector('.stf-tab-refresh > span');
    if (lab) lab.textContent = busyNow ? '更新中' : '刷新';
    const el = document.querySelector('#stf-root .stf-bgtask');
    if (!el) return;
    const on = active > 0 || queue.length > 0;
    el.hidden = !(on || note) || !root?.classList.contains('stf-bgopen');
    if (note) el.innerHTML = `${SPIN}<span>${esc(note)}</span>`;
    else if (on) el.innerHTML = `${SPIN}<span>预生成首页帖子 ${finished + broken}/${total}</span>${broken ? `<small>${broken} 个失败</small>` : ''}`;
}

/* 进帖子时，这一页有没生成的就自动生成 */
function autoGen(app, r) {
    const f = app.f, t = f?.threads[r.id];
    if (!t || r.op || isSample(f) || !config().gen.auto || busy.has(t.id)) return;
    const { page } = pageRange(t, r.page);
    if (failed.has(`${t.id}:${page}`) || !missingOn(f, t, page).length) return;
    setTimeout(() => app.route?.v === 'thread' && app.route.id === t.id && runPage(app, t.id, page), 0);
}

function subsModern(f, p, r, names) {
    const now = f.clock.now, st = subsState(f, p, r);
    const rows = st.shown.map(s => {
        const th = f.threads[p.thread];
        const a = mask(f, th, acc(f, s.author)), to = s.to ? mask(f, th, acc(f, s.to)) : null;
        return `<div class="stf-msub" data-act="reply-sub" data-pid="${esc(p.id)}" data-to="${esc(s.author)}">${userLink(a)}${s.author === f.threads[p.thread].author ? '<span class="stf-chip stf-chip-op">楼主</span>' : ''}${to ? `<span class="stf-sub-to">回复</span>${userLink(to)}` : ''}：<span class="stf-sub-text">${line(s.text, names)}</span><span class="stf-sub-time">${ago(s.at, now)}</span></div>`;
    }).join('');
    let more = '';
    if (!st.open && (st.folded > 0 || st.missing > 0)) more = `<button class="stf-sub-more" data-act="subs-open" data-pid="${esc(p.id)}">展开其余 ${p.subTotal - st.shown.length} 条回复</button>`;
    else if (st.open && st.missing > 0) more = subsMissing(f, p, '回复');
    return `<div class="stf-msubs">${rows}${more}</div>`;
}

function subsClassic(f, p, r, names) {
    const now = f.clock.now, st = subsState(f, p, r);
    const th = f.threads[p.thread];
    const rows = st.shown.map(s => {
        const a = mask(f, th, acc(f, s.author)), to = s.to ? mask(f, th, acc(f, s.to)) : null;
        return `<div class="stf-csub" data-act="reply-sub" data-pid="${esc(p.id)}" data-to="${esc(s.author)}">${userLink(a)}<span class="stf-csub-text">${to ? `回复 ${userLink(to)}：` : ''}${line(s.text, names)}</span><span class="stf-sub-time">${stamp(s.at, now)}</span></div>`;
    }).join('');
    let more = '';
    if (!st.open && (st.folded > 0 || st.missing > 0)) more = `<button class="stf-sub-more" data-act="subs-open" data-pid="${esc(p.id)}">查看全部 ${p.subTotal} 条点评 ›</button>`;
    else if (st.open && st.missing > 0) more = subsMissing(f, p, '点评');
    return `<div class="stf-csubs"><div class="stf-csubs-head">点评</div>${rows}${more}</div>`;
}

/* —— 跟随主题 —— */
function threadTheme(app, t, r, L, names) {
    const f = app.f, b = board(f, t.board);
    const body = L.items.map(x => x.k === 'post' ? floorHtml(f, t, x.p, r, names) : x.k === 'gap' ? gap(f, t, L.page, x.from, x.to) : pendingOp(f, t)).join('');
    const task = t.task ? f.tasks[t.task] : null;
    return `
<div class="stf-narrow stf-thread">
  <div class="stf-crumbs"><a data-act="board" data-id="${esc(b?.id ?? '')}">${icon(b?.icon ?? 'folder')}${esc(b?.name ?? '')}</a></div>
  <section class="stf-card stf-t-head">
    <h1 class="stf-t-title">${tagChips(t)}<span>${esc(t.title)}</span>${secTag(f, t)}</h1>
    <div class="stf-t-meta">
      <span>${icon('eye', 'fa-regular')}${num(t.views)}</span>
      <span>${icon('comment', 'fa-regular')}${num(t.replies)}</span>
      <span class="grow"></span>
      <button class="stf-tbtn${r.op ? ' active' : ''}" data-act="only-op">${icon('user-pen')}只看楼主</button>
      <button class="stf-tbtn${t.favorited ? ' active' : ''}" data-act="fav">${icon('star', t.favorited ? 'fa-solid' : 'fa-regular')}${t.favorited ? '已收藏' : '收藏'}</button>
      <button class="stf-tbtn${relayMark(f, t) ? ' active' : ''}" data-act="relay" title="写成概要，确认后带回正文">${icon('thumbtack')}${relayMark(f, t) || '回传'}</button>
      ${canFire(f, t) ? `<button class="stf-tbtn" data-act="fire" title="推热门">${icon('fire')}推热门</button>` : ''}
    </div>
  </section>
  ${task ? taskCard(f, task, { inThread: true }) : ''}
  <section class="stf-card stf-floors">${body}</section>
  ${r.op ? '' : pager(L.page, L.pages, 'tpage')}
  ${replyBar(f, t, r)}
</div>`;
}

/* —— 现代：主题帖一张卡，回复一张卡 —— */
function floorModern(f, t, p, r, names) {
    const no = `<span class="stf-floor-no">${p.floor <= 4 ? floorLabel(p.floor) : `#${p.floor}`}</span>`;
    if (p.deleted) return `<div class="stf-mfloor stf-mfloor-gone" id="stf-f${p.floor}">${icon('trash-can', 'fa-regular')}<span>该回复已被${p.deleted === 'mod' ? '管理员' : '作者'}删除</span><span class="grow"></span>${no}</div>`;
    const a = mask(f, t, acc(f, p.author));
    const canReply = !t.locked && !p.hidden && userCan(f, t.board, t.section);
    return `
<div class="stf-mfloor${p.author === f.me ? ' stf-mfloor-mine' : ''}" id="stf-f${p.floor}">
  <span class="stf-mfloor-av" data-act="user" data-id="${esc(a.id)}">${avatar(a, 'md')}</span>
  <div class="stf-mfloor-body">
    <div class="stf-mfloor-head">${userLink(a)}${grpChip(f, a)}${lvChip(a)}${p.author === t.author ? '<span class="stf-chip stf-chip-op">楼主</span>' : ''}${a.title && !/新人/.test(a.title) ? badges({ title: a.title, level: 0 }) : ''}<span class="stf-mtime">${ago(p.at, f.clock.now)}</span><span class="grow"></span>${no}</div>
    ${contentOf(f, t, p, names)}
    ${p.subs.length || p.subTotal ? subsModern(f, p, r, names) : ''}
    <div class="stf-mfloor-acts">
      ${canReply ? `<button class="stf-act" data-act="quote" data-pid="${esc(p.id)}">引用</button><button class="stf-act" data-act="reply-floor" data-pid="${esc(p.id)}">回复</button>` : ''}
      <button class="stf-act${p.liked ? ' liked' : ''}" data-act="like" data-pid="${esc(p.id)}">${icon('heart', p.liked ? 'fa-solid' : 'fa-regular')}<span>${p.likes || ''}</span></button>
    </div>
  </div>
</div>`;
}

function composer(f, t, r, skin) {
    if (t.locked) return `<div class="stf-composer stf-composer-locked">${icon('lock')}该帖已锁定，不能回复</div>`;
    if (!userCan(f, t.board, t.section)) return `<div class="stf-composer stf-composer-locked">${NO_POST}</div>`;
    const tg = r.target;
    const target = tg ? `<div class="stf-reply-target">${icon(tg.quote ? 'quote-right' : 'reply')}<span>${esc(tg.label)}</span><button type="button" class="stf-ibtn stf-ibtn-sm" data-act="reply-cancel" title="取消">${icon('xmark')}</button></div>` : '';
    const tools = `
      <button type="button" class="stf-act" data-act="insert" data-ins="[图:]" data-at="3">${icon('image', 'fa-regular')}<span>图片</span></button>
      <button type="button" class="stf-act" data-act="insert" data-ins="****" data-at="2">${icon('bold')}<span>粗体</span></button>
      <button type="button" class="stf-act" data-act="insert" data-ins="||||" data-at="2">${icon('eye-slash', 'fa-regular')}<span>黑幕</span></button>`;
    const box = `
  ${target}
  <textarea class="text_pole stf-reply-input" name="text" rows="4" data-keep="reply" placeholder="${tg && !tg.quote ? '回复…' : '说点什么……'}"></textarea>
  <div class="stf-composer-row"><div class="stf-composer-tools">${tools}</div><span class="grow"></span>${skin === 'classic' ? '<small class="stf-composer-hint">Ctrl + Enter 快速发表</small>' : ''}<button class="stf-btn stf-btn-primary" type="submit">${icon('paper-plane')}<span>${skin === 'classic' ? '发表回复' : '回复'}</span></button></div>`;
    if (skin === 'classic') {
        const m = me(f);
        return `
<section class="stf-cpost stf-cquick">
  <aside class="stf-cpost-side">${avatar(m, 'cl')}${userLink(m)}</aside>
  <form class="stf-cpost-main stf-composer" data-form="reply"><label class="stf-composer-label">快速回复</label>${box}</form>
</section>`;
    }
    return `<form class="stf-box stf-composer" data-form="reply"><label class="stf-composer-label">添加回复</label>${box}</form>`;
}

function threadModern(app, t, r, L, names) {
    const f = app.f, b = board(f, t.board), a = mask(f, t, acc(f, t.author)), op = opOf(f, t), now = f.clock.now;
    const task = t.task ? f.tasks[t.task] : null;
    const replies = L.items.filter(x => !(x.k === 'post' && x.p.floor === 1) && x.k !== 'pending');
    const body = replies.map(x => x.k === 'post' ? floorModern(f, t, x.p, r, names) : gap(f, t, L.page, x.from, x.to)).join('');
    return `
<div class="stf-narrow stf-thread stf-mthread">
  <article class="stf-box stf-marticle" id="stf-f1">
    <div class="stf-mcrumb"><a data-act="tab" data-to="home">${esc(f.profile.name)}</a> › <a data-act="board" data-id="${esc(b?.id ?? '')}">${esc(b?.name ?? '')}</a></div>
    <h1 class="stf-mtitle-h">${prefixTag(t)}${esc(t.title)}${hotMark(t)}${t.digest ? '<span class="stf-mdigest">精</span>' : ''}${t.locked ? `<span class="stf-mlock" title="已锁定">${icon('lock')}</span>` : ''}</h1>
    <div class="stf-mmeta"><span data-act="user" data-id="${esc(a.id)}">${avatar(a, 'xs')}</span>${userLink(a)}${grpChip(f, a)}${lvChip(a)}<span>·</span><span>${ago(t.at, now)}</span><span>·</span><span>${num(t.views)} 次浏览</span><span class="grow"></span>${boardTag(b)}${secTag(f, t)}</div>
    ${task ? taskCard(f, task, { inThread: true }) : ''}
    ${op ? contentOf(f, t, op, names) : `${pendingBody(f, t)}<div class="stf-mpending">${pendingFoot(f, t)}</div>`}
    <div class="stf-mbar">
      ${op ? `<button class="stf-act${op.liked ? ' liked' : ''}" data-act="like" data-pid="${esc(op.id)}">${icon('heart', op.liked ? 'fa-solid' : 'fa-regular')}<span>${op.likes || '赞'}</span></button>` : ''}
      <button class="stf-act${t.favorited ? ' liked' : ''}" data-act="fav" title="${t.favorited ? '已收藏' : '收藏'}">${icon('star', t.favorited ? 'fa-solid' : 'fa-regular')}<span>${t.favorited ? '已收藏' : '收藏'}</span></button>
      <button class="stf-act${relayMark(f, t) ? ' liked' : ''}" data-act="relay" title="写成概要，确认后带回正文">${icon('thumbtack')}<span>${relayMark(f, t) || '回传'}</span></button>
      <button class="stf-act${r.op ? ' liked' : ''}" data-act="only-op" title="只看楼主">${icon('user-pen')}<span>只看楼主</span></button>
      ${canFire(f, t) ? `<button class="stf-act" data-act="fire" title="推热门">${icon('fire')}<span>推热门</span></button>` : ''}
      <span class="grow"></span>
      ${op && !t.locked && userCan(f, t.board, t.section) ? `<button class="stf-act" data-act="reply-floor" data-pid="${esc(op.id)}">${icon('reply')}<span>回复</span></button>` : ''}
    </div>
  </article>
  <section class="stf-box stf-mreplies">
    <div class="stf-mreplies-head"><b>${num(t.replies)} 条回复</b>${t.replies ? `<span>最后回复 ${ago(t.last.at, now)}</span>` : ''}</div>
    ${body || `<div class="stf-mempty">还没有人回复</div>`}
    ${r.op ? '' : pager(L.page, L.pages, 'tpage')}
  </section>
  ${composer(f, t, r, 'modern')}
</div>`;
}

/* —— 老式：每楼左边是用户信息栏 —— */
function postClassic(f, t, p, r, names) {
    const label = floorLabel(p.floor);
    if (p.deleted) return `<div class="stf-cpost stf-cpost-gone" id="stf-f${p.floor}"><span>提示：该帖被管理员或版主屏蔽</span><span class="grow"></span><b>${label}</b></div>`;
    const a = mask(f, t, acc(f, p.author));
    const canReply = !t.locked && !p.hidden && userCan(f, t.board, t.section);
    return `
<article class="stf-cpost${p.author === f.me ? ' stf-cpost-mine' : ''}" id="stf-f${p.floor}">
  ${classicSide(f, a)}
  <div class="stf-cpost-main">
    <div class="stf-cpost-head">${p.floor === 1 ? '<span class="stf-cop">楼主</span>' : ''}<span>发表于 ${stamp(p.at, f.clock.now)}</span><span class="stf-sep">|</span><a data-act="only-op">${r.op ? '查看全部' : '只看该作者'}</a><span class="grow"></span><b class="stf-cfloor">${label}</b></div>
    <div class="stf-cpost-body">${contentOf(f, t, p, names)}</div>
    ${p.floor > 1 && (p.subs.length || p.subTotal) ? subsClassic(f, p, r, names) : ''}
    ${a.signature && !p.hidden && !a.anon ? `<div class="stf-csig">${esc(a.signature)}</div>` : ''}
    <div class="stf-cpost-acts"><span class="grow"></span>
      ${canReply ? `<a data-act="reply-floor" data-pid="${esc(p.id)}">回复</a><a data-act="quote" data-pid="${esc(p.id)}">引用</a>` : ''}
      <a class="${p.liked ? 'stf-cliked' : ''}" data-act="like" data-pid="${esc(p.id)}">支持 ${p.likes || ''}</a>
    </div>
  </div>
</article>`;
}

function classicSide(f, a) {
    if (a?.anon) return `
  <aside class="stf-cpost-side stf-cpost-anon">
    <span class="stf-user">${esc(a.name)}</span>
    <span>${avatar(a, 'cl')}</span>
  </aside>`;
    const st = statsOf(f, a);
    return `
  <aside class="stf-cpost-side">
    ${userLink(a)}
    <span data-act="user" data-id="${esc(a.id)}">${avatar(a, 'cl')}</span>
    ${a.group && groupName(f, a.group) ? `<div class="stf-cgrp">${esc(groupName(f, a.group))}</div>` : ''}
    <div class="stf-crank">${lvChip(a)}<span class="stf-crank-name${a.title && !/新人/.test(a.title) ? ' stf-crank-title' : ''}">${esc(rankName(a))}</span></div>
    ${a.level > 0 ? `<div class="stf-cexp"><i style="width:${expPct(a)}"></i></div>` : ''}
    <div class="stf-cstats"><div><b>${num(st.threads)}</b>主题</div><div><b>${num(st.posts)}</b>帖子</div><div><b>${num(st.likes)}</b>积分</div></div>
    <div class="stf-cjoined">注册时间 ${date(a.joined)}</div>
  </aside>`;
}

function pendingClassic(f, t) {
    return `
<article class="stf-cpost stf-cpost-pending" id="stf-f1">
  ${classicSide(f, mask(f, t, acc(f, t.author)))}
  <div class="stf-cpost-main">
    <div class="stf-cpost-head"><span class="stf-cop">楼主</span><span>发表于 ${stamp(t.at, f.clock.now)}</span><span class="grow"></span><b class="stf-cfloor">楼主</b></div>
    <div class="stf-cpost-body">${pendingBody(f, t)}</div>
    <div class="stf-cpost-acts"><span class="grow"></span>${pendingFoot(f, t)}</div>
  </div>
</article>`;
}

function threadClassic(app, t, r, L, names) {
    const f = app.f, b = board(f, t.board);
    const task = t.task ? f.tasks[t.task] : null;
    const body = L.items.map(x => x.k === 'post' ? postClassic(f, t, x.p, r, names) : x.k === 'gap' ? `<div class="stf-cgap">${gap(f, t, L.page, x.from, x.to)}</div>` : pendingClassic(f, t)).join('');
    const pg = r.op ? '' : pager(L.page, L.pages, 'tpage');
    return `
<div class="stf-cthread">
  <div class="stf-ccrumbs"><a data-act="tab" data-to="home">${esc(f.profile.name)}</a> › <a data-act="board" data-id="${esc(b?.id ?? '')}">${esc(b?.name ?? '')}</a> › ${esc(t.title)}</div>
  <div class="stf-cact"><button class="stf-cbtn" data-act="compose">发帖</button>${t.locked || !userCan(f, t.board, t.section) ? '' : '<button class="stf-cbtn stf-cbtn-alt" data-act="reply-cancel">回复</button>'}<span class="grow"></span>${pg}</div>
  <section class="stf-ctitle">
    <div class="stf-ctitle-stat">查看: <b>${t.views}</b><span class="stf-sep">|</span>回复: <b>${t.replies}</b></div>
    <div class="stf-ctitle-main">${boardTag(b)}${secTag(f, t)}<h1>${prefixTag(t)}${esc(t.title)}</h1>${t.digest ? '<span class="stf-cbadge stf-cbadge-digest">精</span>' : ''}${t.heat >= 80 && !t.pinned ? '<span class="stf-cbadge stf-cbadge-hot">热</span>' : ''}${t.locked ? icon('lock') : ''}<span class="grow"></span>${canFire(f, t) ? '<a data-act="fire">推热门</a>' : ''}<a data-act="fav">${t.favorited ? '已收藏' : '收藏'}</a><a data-act="relay">${relayMark(f, t) || '回传'}</a></div>
  </section>
  ${task ? taskCard(f, task, { inThread: true }) : ''}
  ${body}
  <div class="stf-cact"><span class="grow"></span>${pg}</div>
  ${composer(f, t, r, 'classic')}
</div>`;
}

const THREADS = { theme: threadTheme, modern: threadModern, classic: threadClassic };

function threadView(app, r) {
    const f = app.f, t = f.threads[r.id];
    if (!t) return '<div class="stf-narrow"><div class="stf-empty">帖子不存在或已被删除</div></div>';
    return (THREADS[app.skin] ?? threadModern)(app, t, r, layout(f, t, r), nameMap(f));
}

/* 发帖 */
const COMPOSE_TAGS = ['求助', '讨论', '分享', '出', '收', '避雷'];

function composeView(app, r) {
    const f = app.f;
    const days = daysSinceJoin(f);
    const staff = me(f).kind === 'staff';
    // 改版：关掉的版块不出现；没有发言权限的版块灰掉；选了版块再选分区
    const bl = liveBoards(f).filter(b => b.kind !== 'announce' || !f.profile.custom);
    const opts = bl.map(b => {
        const noPerm = !userCan(f, b.id) && !(b.sections ?? []).some(x => !x.off && userCan(f, b.id, x.id));
        const lock = (b.staffOnly && !staff) || (b.minDays && days < b.minDays) || noPerm;
        const why = noPerm ? '（只能浏览）' : b.staffOnly ? '（仅管理员）' : b.minDays ? `（注册满${b.minDays}天）` : '';
        return `<option value="${b.id}" ${lock ? 'disabled' : ''} ${r.board === b.id && !lock ? 'selected' : ''}>${esc(b.name)}${lock ? why : ''}</option>`;
    }).join('');
    const cb = boardOf(f, r.board) ?? bl.find(b => userCan(f, b.id));
    const secs = cb ? liveSections(f, cb) : [];
    const secOpts = secs.map(x => { const ok = userCan(f, cb.id, x.id); return `<option value="${x.id}" ${ok ? '' : 'disabled'} ${r.sec === x.id && ok ? 'selected' : ''}>${esc(x.name)}${x.anon ? '（匿名发布）' : ''}${ok ? '' : '（只能浏览）'}</option>`; }).join('');
    const tags = r.tags ?? [];
    return `
<form class="stf-narrow stf-compose" data-form="compose">
  <section class="stf-card stf-form">
    <div class="stf-field"><label>版块</label><select class="text_pole" name="board">${opts}</select></div>
    ${secs.length ? `<div class="stf-field"><label>分区</label><select class="text_pole" name="section">${secOpts}</select></div>` : ''}
    <div class="stf-field"><label>标题</label><input class="text_pole" name="title" maxlength="40" data-keep="title" autocomplete="off"></div>
    <div class="stf-field"><label>标签</label><div class="stf-chips">${COMPOSE_TAGS.map(x => `<button type="button" class="stf-chip-btn${tags.includes(x) ? ' active' : ''}" data-act="ctag" data-t="${x}">${x}</button>`).join('')}</div></div>
    <div class="stf-field"><label>正文</label>
      <textarea class="text_pole stf-compose-text" name="text" rows="10" data-keep="text"></textarea>
      <div class="stf-tools">
        <button type="button" class="stf-act" data-act="insert" data-ins="[图:]" data-at="3">${icon('image', 'fa-regular')}<span>图片</span></button>
        <button type="button" class="stf-act" data-act="insert" data-ins="****" data-at="2">${icon('bold')}<span>粗体</span></button>
        <button type="button" class="stf-act" data-act="insert" data-ins="||||" data-at="2">${icon('eye-slash', 'fa-regular')}<span>黑幕</span></button>
      </div>
    </div>
    <div class="stf-form-actions"><button type="button" class="stf-btn" data-act="back">取消</button><button class="stf-btn stf-btn-primary" type="submit">${icon('paper-plane')}发布</button></div>
  </section>
</form>`;
}

function setTarget(app, target) {
    app.route.target = target;
    app.rerender();
    requestAnimationFrame(() => document.querySelector('#stf-root .stf-reply-input')?.focus());
}

export const views = {
    thread: { render: threadView, title: (app, r) => app.f.threads[r.id] ? board(app.f, app.f.threads[r.id].board)?.name : '帖子', after: autoGen },
    compose: {
        render: composeView, title: () => '发帖',
        // 换了版块：分区跟着换（标题、正文的草稿保留）
        after: (app, r, host) => host.querySelector('select[name="board"]')?.addEventListener('change', e => app.replace({ board: e.target.value, sec: null })),
    },
};

export const actions = {
    tpage: (app, el) => app.replace({ page: Number(el.dataset.p) }),
    'only-op': app => app.replace({ op: !app.route.op, page: 1 }),
    fav: app => { toggleFavorite(app.f, app.route.id); app.rerender(); },
    relay: async app => {
        const f = app.f, tid = app.route.id;
        const had = (f.relay ?? []).find(r => r.tid === tid);
        if (had?.status === 'sent') return app.toast('这个帖子已经回传过了，可以在「设定 → 社区记忆」里撤回');
        if (had && had.status !== 'writing') return app.toast('已经在待确认列表里了，去「设定 → 社区记忆」确认');
        if (had && writing.has(tid)) return app.toast('概要还在写');
        // 上次没写完就关了页面：清掉重写
        if (had) f.relay = f.relay.filter(r => r !== had);
        writing.add(tid);
        const p = relayAdd(f, tid);
        app.rerender();
        app.toast('正在写回传概要…');
        const x = await p.finally(() => writing.delete(tid));
        flush();
        if (app.f === f && app.route?.v === 'thread') app.rerender();
        if (x) app.toast(x.err ? '概要没写出来，先用了标题顶上，去「设定 → 社区记忆」修改后确认' : '概要写好了，到「设定 → 社区记忆」确认后才会回传', x.err ? 'warning' : 'success');
    },
    // 推热门：选小火 / 大火 / 爆火，不限次数
    fire: async app => {
        const f = app.f, id = app.route.id, c = SillyTavern.getContext();
        if (!canFire(f, f?.threads[id])) return;
        const r = await c.callGenericPopup('推热门', c.POPUP_TYPE.TEXT, '', { okButton: false, cancelButton: '取消', customButtons: [{ text: '小火', result: 11 }, { text: '大火', result: 12 }, { text: '爆火', result: 13 }], onOpen: p => p.dlg.classList.add('stf-fire-pop') });
        if (![11, 12, 13].includes(r) || app.f !== f) return;
        syncClock(f);
        if (!fireThread(f, id, r - 10)) return;
        touch(); flush();
        app.toast('这帖要火了', 'info');
        app.rerender();
    },
    like: (app, el) => { toggleLike(app.f, el.dataset.pid); app.rerender(); },
    vote: (app, el) => { vote(app.f, app.route.id, Number(el.dataset.i)); app.rerender(); },
    'subs-open': (app, el) => { (app.route.open ??= []).push(el.dataset.pid); app.rerender(); },
    'reply-floor': (app, el) => {
        { const t0 = app.f.threads[app.route.id]; if (t0 && !userCan(app.f, t0.board, t0.section)) return app.toast('你所在的身份组在这里只能浏览'); }
        const p = app.f.posts[el.dataset.pid];
        // 回复楼主 = 回帖；回复其他楼 = 楼中楼
        if (p.floor === 1) return setTarget(app, null);
        setTarget(app, { pid: p.id, to: null, label: `回复 ${floorLabel(p.floor)} ${acc(app.f, p.author).name}` });
    },
    'reply-sub': (app, el, e) => {
        { const t0 = app.f.threads[app.route.id]; if (t0 && !userCan(app.f, t0.board, t0.section)) return app.toast('你所在的身份组在这里只能浏览'); }
        if (e.target.closest('.stf-name, .stf-at')) return;
        const to = el.dataset.to;
        if (to === app.f.me) return;
        setTarget(app, { pid: el.dataset.pid, to, label: `回复 ${acc(app.f, to).name}` });
    },
    quote: (app, el) => {
        { const t0 = app.f.threads[app.route.id]; if (t0 && !userCan(app.f, t0.board, t0.section)) return app.toast('你所在的身份组在这里只能浏览'); }
        const p = app.f.posts[el.dataset.pid];
        setTarget(app, { quote: p.id, label: `引用 ${floorLabel(p.floor)} ${acc(app.f, p.author).name}` });
    },
    'reply-cancel': app => setTarget(app, null),
    gen: app => {
        if (app.route.v !== 'thread') return;
        runPage(app, app.route.id, app.route.page);
    },
    'gen-subs': (app, el) => {
        const pid = el.dataset.pid;
        (app.route.open ??= []).includes(pid) || app.route.open.push(pid);
        run(app, pid, (f, onProgress) => genSubs(f, pid, { onProgress }), pid, { viewing: () => app.route?.v === 'thread' });
    },
    compose: app => {
        const r = app.route;
        const bs = app.f.profile.boards;
        const b = r.v === 'home' && r.board !== 'all' ? r.board : r.v === 'thread' ? app.f.threads[r.id]?.board : (bs.find(x => x.kind === 'chat') ?? bs.find(x => !x.staffOnly))?.id;
        const sec = r.v === 'home' ? r.sec ?? null : r.v === 'thread' ? app.f.threads[r.id]?.section ?? null : null;
        app.go({ v: 'compose', board: b, sec });
    },
    ctag: (app, el) => {
        const tags = app.route.tags ??= [];
        const i = tags.indexOf(el.dataset.t);
        if (i >= 0) tags.splice(i, 1); else tags.push(el.dataset.t);
        app.rerender();
    },
    insert: (_app, el) => {
        const ta = el.closest('form').querySelector('textarea[name=text]');
        const ins = el.dataset.ins, at = Number(el.dataset.at);
        const s = ta.selectionStart, e = ta.selectionEnd, sel = ta.value.slice(s, e);
        const text = ins.slice(0, at) + sel + ins.slice(at);
        ta.setRangeText(text, s, e, 'end');
        if (!sel) ta.setSelectionRange(s + at, s + at);
        ta.focus();
    },
    'submit:reply': (app, form) => {
        const f = app.f, r = app.route;
        const text = form.text.value.trim();
        if (!text) return;
        const tg = r.target;
        form.text.value = '';
        r.drafts && (r.drafts.reply = '');
        r.target = null;
        if (tg && tg.pid) {
            replySub(f, tg.pid, text, tg.to);
            (r.open ??= []).includes(tg.pid) || r.open.push(tg.pid);
            app.rerender();
            return;
        }
        const id = replyThread(f, r.id, text, tg?.quote ?? null);
        r.op = false;
        app.replace({ page: 'last' });
        app.scrollTo(`#stf-f${f.posts[id].floor}`);
    },
    'submit:compose': (app, form) => {
        const title = form.title.value.trim(), text = form.text.value.trim();
        if (!title) return app.toast('标题不能为空', 'warning');
        if (!text) return app.toast('正文不能为空', 'warning');
        const bid = form.board.value, sid = form.section?.value || null;
        if (!userCan(app.f, bid, sid)) return app.toast('你所在的身份组不能在这里发帖', 'warning');
        const id = createThread(app.f, { board: bid, section: sid, title, text, tags: [...(app.route.tags ?? [])] });
        app.swap({ v: 'thread', id, page: 1 });
    },
};
