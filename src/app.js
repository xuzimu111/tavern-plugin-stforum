/* 全屏论坛：外壳、路由、事件分发 */
import { fixAuthors, moduleOn, moduleName, applyState, stateOf } from './struct.js';
import { forumOf, hasForum, unread, me, flush, clearForum, startClock, stopClock, syncClock } from './store.js';
import { config, saveConfig } from './config.js';
import { syncNote } from './gen/dates.js';
import { esc, icon, avatar, num, idNum, names } from './ui.js';
import * as home from './views/home.js';
import * as thread from './views/thread.js';
import { liveSpeed } from './gen/clock.js';
import './gen/npc.js';
import * as people from './views/people.js';
import * as tasks from './views/tasks.js';
import * as settings from './views/settings.js';
import * as builder from './views/build.js';
import * as apiform from './views/apiform.js';
import { nextDue } from './gen/settle.js';
import { chatBusy } from './llm.js';
import { dbWatch, dbChanged } from './gen/db.js';

const VIEWS = { ...home.views, ...thread.views, ...people.views, ...tasks.views, ...settings.views, ...builder.views };
const ACTIONS = { ...home.actions, ...thread.actions, ...people.actions, ...tasks.actions, ...settings.actions, ...builder.actions, ...apiform.actions };
/* 没有论坛也能打开的页面 */
const STANDALONE = new Set(['build']);
export function abortJobs() { builder.abortAll(); thread.stopPrefetch(); }
export const jobState = id => builder.jobState(id);

let root = null, main = null, chatId = null, stack = [], hooks = {};
/* 示例论坛只是预览：放在内存里，不存进聊天；关掉论坛就没了 */
let preview = null;
/* 论坛设定和铃铛、我一样是顶层页（没有返回箭头），但取消、保存后回到进来之前的页面 */
let beforeSettings = null;
/* 预览里只能浏览：这些动作改东西，挡掉 */
const WRITES = new Set(['relay', 'relay-ok', 'relay-back', 'relay-del', 'compose', 'insert', 'reply-floor', 'reply-sub', 'quote', 'like', 'fav', 'vote', 'task-accept', 'task-abandon', 'task-deliver', 'follow',
    'edit-profile', 'av-color', 'av-upload', 'av-st', 'dm-with', 'settings', 'gen', 'gen-subs', 'rebuild', 'forum-delete', 'export', 'date-new', 'date-ok', 'date-no', 'date-cancel', 'date-memo', 'fire', 'dm-pin', 'dm-skip']);

export const isOpen = () => !!root;

/* 给视图和动作用的上下文 */
const app = {
    get f() { return preview ?? forumOf(chatId); },
    get preview() { return !!preview; },
    get open() { return !!root; },
    startPreview(f) { preview = f; stack = [tabRoute('home')]; render({ top: true }); },
    endPreview() { preview = null; stack = [{ v: 'build' }]; render({ top: true }); },
    get chatId() { return chatId; },
    get route() { return stack[stack.length - 1]; },
    // 改版：风格按论坛各自存（f.ui.skin），没有就用全局的；校园墙是现代风格 + 自己的首页
    get layout() { return app.f?.ui?.skin ?? config().ui.skin; },
    get skin() { const s = app.layout; return s === 'campus' ? 'modern' : s; },
    get campus() { return app.layout === 'campus'; },
    go(route) { saveScroll(); stack.push({ ...route }); render({ top: true }); },
    swap(route) { stack[stack.length - 1] = { ...route }; render({ top: true }); },
    reset(route) { beforeSettings = null; stack = [{ ...route }]; render({ top: true }); },
    replace(patch) { keepDrafts(); Object.assign(app.route, patch); render({ top: patch.page !== undefined }); },
    tab(name) {
        const r = tabRoute(name);
        if (!r) return;
        // 切页面只换页面：结算只在打开论坛、点刷新、自动更新到点时
        beforeSettings = null;
        stack = [r];
        render({ top: true });
    },
    // tab：直接打开设定的某一类（楼层报错框里的「调整设置」→ 生成接口）
    settings(tab = null) {
        if (app.route.v === 'settings') { if (tab && app.route.tab !== tab) { app.route.tab = tab; render({ top: true }); } return; }
        saveScroll();
        beforeSettings = stack;
        stack = [{ v: 'settings', tab }];
        render({ top: true });
    },
    back() {
        if (stack.length > 1) { stack.pop(); render({ restore: true }); }
        else if (app.route.v === 'settings') { const prev = beforeSettings; beforeSettings = null; if (prev) { stack = prev; render({ restore: true }); } else app.tab('home'); }
        else close();
    },
    rerender() { keepDrafts(); render(); },
    chrome() { renderChrome(); },
    reshell() { if (root) { build(); render({ restore: true }); } },
    toast(msg, type = 'info') { globalThis.toastr?.[type]?.(msg); },
    wake() { dueCheck(); },
    badge() { hooks.badge?.(app.f ? unread(app.f).total : 0); },
    scrollTo(sel) { requestAnimationFrame(() => main.querySelector(sel)?.scrollIntoView({ block: 'center', behavior: 'smooth' })); },
};

function tabRoute(name) {
    if (!app.f) return { v: 'build' };
    const m = app.f.profile.modules;
    if (name === 'home') return { v: 'home', board: 'all', sort: 'reply', page: 1 };
    if (name === 'tasks') return m.tasks ? { v: 'tasks', tab: 'list', filter: 'all' } : null;
    if (name === 'rank') return m.ranking ? { v: 'tasks', tab: 'rank', filter: 'all' } : null;
    if (name === 'msgs') return { v: 'msgs', tab: 'reply' };
    if (name === 'me') return { v: 'user', id: app.f.me, tab: 'threads' };
    return null;
}

const rootTab = () => {
    const r = stack[0];
    if (!app.f) return '';
    if (r.v === 'user' && r.id === app.f.me) return 'me';
    if (r.v === 'tasks') return r.tab === 'rank' && app.skin !== 'theme' ? 'rank' : 'tasks';
    if (r.v === 'settings') return '';
    return ['home', 'msgs'].includes(r.v) ? r.v : 'home';
};

/* 外壳：三种风格的顶部不一样，其余共用 */
const I = {
    back: `<button class="stf-ibtn stf-back" data-act="back" title="返回">${icon('arrow-left')}</button>`,
    brand: '<a class="stf-brand" data-act="tab" data-to="home"><span class="stf-logo"></span><span class="stf-brand-name"></span><span class="stf-brand-sub"></span></a>',
    mtitle: '<div class="stf-mtitle"></div>',
    search: '<form class="stf-search" data-form="search"><i class="fa-solid fa-magnifying-glass"></i><input class="stf-search-input" type="search" name="q" placeholder="搜索帖子" autocomplete="off"></form>',
    msearch: `<button class="stf-ibtn stf-msearch" data-act="search" title="搜索">${icon('magnifying-glass')}</button>`,
    settings: `<button class="stf-ibtn stf-hset" data-act="settings" title="论坛设定">${icon('sliders')}</button>`,
    close: `<button class="stf-ibtn stf-hclose" data-act="close" title="关闭">${icon('xmark')}</button>`,
    // 改版 r6.6：右上角「返回上一级」，进到帖子、个人页等深一层时才出现；和关闭论坛的 × 长得不一样
    rback: `<button class="stf-rback" data-act="back" title="返回上一级">${icon('chevron-left')}<span>返回</span></button>`,
};

const HEADS = {
    theme: () => `<header class="stf-head">${I.back}${I.brand}${I.mtitle}<nav class="stf-nav"></nav>${I.search}${I.msearch}${I.rback}${I.settings}${I.close}</header>`,
    modern: () => `
<header class="stf-head">
  ${I.back}${I.brand}${I.mtitle}<nav class="stf-nav"></nav><span class="grow"></span>${I.search}${I.msearch}
  <button class="stf-ibtn stf-bell" data-act="tab" data-to="msgs" title="消息">${icon('bell', 'fa-regular')}<b class="stf-dot stf-unread"></b></button>
  <a class="stf-head-me" data-act="tab" data-to="me" title="我"></a>
  ${I.rback}${I.settings}${I.close}
</header>`,
    classic: () => `
<div class="stf-ctop">
  <span class="stf-ctop-site"></span><span class="grow"></span>
  <a class="stf-ctop-me" data-act="tab" data-to="me"></a><span class="stf-sep">|</span>
  <a data-act="tab" data-to="msgs">消息<b class="stf-unread-paren"></b></a><span class="stf-sep">|</span>
  <a data-act="settings">设定</a><span class="stf-sep stf-ctop-close">|</span>
  <a class="stf-ctop-close" data-act="close">关闭${icon('xmark')}</a>
</div>
<header class="stf-head">
  ${I.back}
  <a class="stf-brand" data-act="tab" data-to="home"><span class="stf-logo"></span><span class="stf-brand-name"></span><span class="stf-brand-meta"><span class="stf-brand-sub"></span><span class="stf-slogan"></span></span></a>
  ${I.mtitle}<span class="grow"></span>
  <form class="stf-search" data-form="search"><input class="stf-search-input" type="search" name="q" placeholder="请输入搜索内容" autocomplete="off"><button type="submit">搜索</button></form>
  ${I.msearch}${I.rback}${I.settings}${I.close}
</header>
<nav class="stf-cnav"><div class="stf-nav"></div><span class="stf-cnav-stats"></span></nav>`,
};

const URLBAR = `
<div class="stf-urlbar">
  <button class="stf-ubtn stf-ub-back" data-act="back" aria-label="后退">${icon('arrow-left')}</button>
  <button class="stf-ubtn" disabled aria-label="前进">${icon('arrow-right')}</button>
  <button class="stf-ubtn stf-ub-reload" data-act="reload" aria-label="刷新">${icon('rotate-right')}</button>
  <div class="stf-url">${icon('lock')}<span class="stf-url-text"></span></div>
  <button class="stf-ubtn stf-ub-close" data-act="close" aria-label="关闭">${icon('xmark')}</button>
</div>`;

function build() {
    const { urlbar } = config().ui;
    const skin = app.skin;
    root.dataset.skin = skin;
    root.dataset.layout = app.campus ? 'campus' : '';
    root.classList.toggle('stf-urlbar-on', !!urlbar);
    // 改版 r5：刷新和进度都在底栏正中间，四种排版一样，没有悬浮球
    root.innerHTML = `<div class="stf-app stf-hasbar" role="dialog" aria-label="论坛">${urlbar ? URLBAR : ''}${(HEADS[skin] ?? HEADS.modern)()}<main class="stf-main"><div class="stf-view"></div></main><nav class="stf-tabbar"></nav><div class="stf-bgtask" hidden></div><div class="stf-previewbar" hidden>${icon('eye', 'fa-regular')}<span>示例预览 · 只能浏览</span><button type="button" class="stf-btn stf-btn-sm" data-act="preview-exit">${icon('arrow-left')}返回</button></div></div>`;
    main = root.querySelector('.stf-main');
    stickBottom(main);
}

/* 网址：老式是 Discuz 的写法，其余是 V2EX 的写法 */
function urlOf(f, r) {
    const classic = app.skin === 'classic';
    const t = r.id && f.threads[r.id], a = r.id && f.accounts[r.id];
    const page = typeof r.page === 'number' ? r.page : 1;
    switch (r.v) {
        case 'home':
            if (r.board !== 'all') return classic ? `/forum-${r.board}-${r.page}.html` : `/go/${r.board}${r.page > 1 ? `?p=${r.page}` : ''}`;
            return classic ? '/forum.php' : r.page > 1 ? `/?p=${r.page}` : '/';
        case 'thread': return classic ? `/thread-${idNum(r.id)}-${page}-1.html` : `/t/${idNum(r.id)}${page > 1 ? `?p=${page}` : ''}`;
        case 'user': return classic ? `/space-uid-${idNum(r.id)}.html` : `/member/${encodeURIComponent(a?.name ?? r.id)}`;
        case 'msgs': return classic ? `/home.php?mod=space&do=${r.tab === 'dm' ? 'pm' : 'notice'}` : r.tab === 'dm' ? '/messages' : '/notifications';
        case 'dm': return classic ? `/home.php?mod=space&do=pm&touid=${idNum(f.dms[r.id]?.with ?? '')}` : `/messages/${encodeURIComponent(f.accounts[f.dms[r.id]?.with]?.name ?? '')}`;
        case 'tasks': return classic ? `/plugin.php?id=tasks${r.tab === 'rank' ? ':rank' : ''}` : r.tab === 'rank' ? '/top' : '/tasks';
        case 'search': return classic ? `/search.php?q=${encodeURIComponent(r.q ?? '')}` : `/search?q=${encodeURIComponent(r.q ?? '')}`;
        case 'compose': return classic ? `/forum.php?mod=post&action=newthread&fid=${r.board ?? ''}` : `/new/${r.board ?? ''}`;
        case 'settings': return classic ? '/admin.php' : '/settings';
        default: return '/';
    }
}

function navItems(f) {
    const u = unread(f), m = f.profile.modules, n = names(f);
    if (app.skin === 'modern') return [['home', '首页'], m.tasks && ['tasks', n.task], m.ranking && ['rank', n.rank]].filter(Boolean);
    if (app.skin === 'classic') return [['home', '首页'], m.tasks && ['tasks', `${n.task}大厅`], m.ranking && ['rank', n.rank], ['me', '我的']].filter(Boolean);
    return [['home', '首页'], m.tasks && ['tasks', n.task], ['msgs', '消息', u.total], ['me', '我']].filter(Boolean);
}

function renderChrome() {
    const f = app.f, r = app.route, view = VIEWS[r.v];
    const el = root.querySelector('.stf-app');
    el.classList.toggle('stf-noforum', !f);
    el.classList.toggle('stf-preview', !!preview);
    root.querySelector('.stf-previewbar').hidden = !preview;
    if (!f) {
        el.dataset.view = r.v;
        el.classList.toggle('stf-deep', stack.length > 1);
        root.querySelectorAll('.stf-mtitle').forEach(x => (x.textContent = view.title?.(app, r) ?? ''));
        root.querySelectorAll('.stf-nav, .stf-tabbar').forEach(x => (x.innerHTML = ''));
        app.badge();
        return;
    }
    const p = f.profile;
    const $ = (sel, fn) => root.querySelectorAll(sel).forEach(fn);
    const u = unread(f);
    const dot = n => n ? `<b class="stf-dot">${n > 99 ? '99+' : n}</b>` : '';
    el.dataset.view = r.v;
    el.classList.toggle('stf-deep', stack.length > 1);
    root.style.setProperty('--stf-site', p.accent || '#3451b2');

    $('.stf-logo', x => (x.textContent = p.logo || p.name.slice(0, 1)));
    $('.stf-brand-name', x => (x.textContent = p.name));
    $('.stf-brand-sub', x => (x.textContent = p.sub ?? ''));
    $('.stf-slogan', x => (x.textContent = p.slogan ?? ''));
    $('.stf-ctop-site', x => (x.textContent = `${p.name}${p.sub ? ` · ${p.sub}` : ''}`));
    $('.stf-ctop-me', x => (x.textContent = me(f).name));
    // 默认头像本身是灰底方块，放在顶栏像按下没弹起来，所以换成和铃铛一样的图标按钮
    $('.stf-head-me', x => { const m = me(f); x.classList.toggle('stf-ibtn', !m.avatar); x.innerHTML = m.avatar ? avatar(m, 'sm') : icon('circle-user', 'fa-regular'); });
    $('.stf-unread', x => { x.textContent = u.total > 99 ? '99+' : u.total || ''; x.hidden = !u.total; });
    $('.stf-unread-paren', x => (x.textContent = u.total ? `(${u.total})` : ''));
    $('.stf-cnav-stats', x => (x.textContent = `今日 ${num(p.stats.today)}　主题 ${num(p.stats.threads)}　会员 ${num(p.stats.members)}`));
    $('.stf-mtitle', x => (x.textContent = view.title?.(app, r) ?? p.name));

    const active = rootTab();
    $('.stf-nav', x => (x.innerHTML = navItems(f).map(([k, label, n]) =>
        `<a class="stf-nav-item${k === active ? ' active' : ''}" data-act="tab" data-to="${k}">${label}${dot(n)}</a>`).join('')));

    // 改版 r5：四种排版同一个底栏：首页 · 消息 · 刷新 · 发帖 · 我（委托、排行在「我」的主页里）
    const busyNow = thread.isBusy?.() ?? false;
    const tab = ([k, label, ico, n]) => `<a class="stf-tab${k === active ? ' active' : ''}" data-act="tab" data-to="${k}">${icon(ico)}<span>${label}</span>${dot(n)}</a>`;
    const tabs = [
        tab(['home', '首页', 'house']),
        tab(['msgs', '消息', 'bell', u.total]),
        `<a class="stf-tab stf-tab-refresh" data-act="refresh" title="刷新" aria-label="刷新">${icon('rotate-right')}<span>${busyNow ? '更新中' : '刷新'}</span></a>`,
        `<a class="stf-tab" data-act="compose">${icon('pen-to-square')}<span>发帖</span></a>`,
        tab(['me', '我', 'user']),
    ];
    $('.stf-tabbar', x => (x.innerHTML = tabs.join('')));

    $('.stf-url-text', x => {
        const path = urlOf(f, r);
        x.innerHTML = `<b>${esc(p.domain || 'forum.local')}</b>${esc(path)}`;
    });
    $('.stf-ub-back', x => (x.disabled = stack.length <= 1));

    const q = root.querySelector('.stf-search-input');
    if (q && document.activeElement !== q) q.value = r.v === 'search' ? (r.q ?? '') : '';
    app.badge();
}

/* 视图里带 data-keep 的输入框，重绘前把内容存进路由，重绘后还原 */
function keepDrafts() {
    const r = app.route;
    if (!r || !main) return;
    for (const el of main.querySelectorAll('[data-keep]')) (r.drafts ??= {})[el.dataset.keep] = el.value;
}

function saveScroll() {
    keepDrafts();
    if (app.route && main) app.route.scroll = main.scrollTop;
}

/* 手机键盘弹出来时页面会变矮（酒馆设了 interactive-widget=resizes-content）：原来贴着底的，变矮以后接着贴底，
 * 不然最后几条私信、最后几楼被挡在键盘后面，要自己往下拉 */
let sizer = null;
function stickBottom(el) {
    sizer?.disconnect();
    let pinned = false;
    const near = () => el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    el.addEventListener('scroll', () => { pinned = near(); }, { passive: true });
    sizer = new ResizeObserver(() => { if (pinned && el.scrollHeight > el.clientHeight) el.scrollTop = el.scrollHeight; });
    sizer.observe(el);
}

function render({ top = false, restore = false } = {}) {
    if (!root) return;
    // 论坛被删了或还没建：只留建站和设定
    if (!app.f && !STANDALONE.has(app.route?.v)) stack = [{ v: 'build' }];
    const r = app.route;
    const view = VIEWS[r.v];
    const keep = main.scrollTop;
    // 生成结束时的重绘不能打断正在打字的输入框
    const act = document.activeElement;
    const focusKey = act && main.contains(act) ? act.dataset?.keep : null;
    const sel = focusKey ? [act.selectionStart, act.selectionEnd] : null;
    // 改版：身份组权限，作者不合规的先改掉再画
    // 改版 r5：旧事件库一次性转成分区写法里的例子
    if (app.f && !preview && app.f.gen?.events?.trim()) { try { applyState(app.f, stateOf(app.f)); } catch (e) { console.warn('[stforum] 迁移事件库失败', e); } }
    if (app.f && !preview) { try { fixAuthors(app.f); } catch (e) { console.warn('[stforum] 检查发帖权限失败', e); } }
    renderChrome();
    const host = main.firstElementChild;
    host.innerHTML = view.render(app, r);
    for (const el of host.querySelectorAll('[data-keep]')) {
        const v = r.drafts?.[el.dataset.keep];
        if (v !== undefined) el.value = v;
    }
    main.scrollTop = top ? 0 : restore ? (r.scroll ?? 0) : keep;
    if (focusKey) {
        const el = host.querySelector(`[data-keep="${CSS.escape(focusKey)}"]`);
        if (el) { el.focus({ preventScroll: true }); try { el.setSelectionRange(...sel); } catch { /* 不是文本框 */ } }
    }
    view.after?.(app, r, host);
    thread.paintBg();
    flush();
    // 约定、委托有变化就更新附在聊天里的那段（预览不动真论坛的）
    if (!preview) syncNote(app.f);
    // 重绘会删掉原来有焦点的按钮，焦点掉回 body 后 Esc 就失灵了；ST 的弹窗开着时不抢焦点
    const a = document.activeElement;
    if (!root.contains(a) && !a?.closest?.('dialog')) root.focus({ preventScroll: true });
}

/* 事件 */
function onClick(e) {
    const el = e.target.closest('[data-act]');
    if (!el || !root.contains(el) || el.disabled) return;
    const name = el.dataset.act;
    if (el.tagName === 'A' || el.tagName === 'BUTTON') e.preventDefault();
    if (name === 'preview-exit') return app.endPreview();
    if (preview && WRITES.has(name)) return previewToast();
    if (name === 'user' && el.dataset.id === 'anon') return;
    if (name === 'back') return app.back();
    if (name === 'close') return close();
    if (name === 'tab') return app.tab(el.dataset.to);
    if (name === 'search') return app.go({ v: 'search', q: '' });
    if (name === 'settings') return app.settings(el.dataset.sec ?? null);
    if (name === 'copy-err') return copyText(el.closest('.stf-err')?.querySelector('pre')?.textContent ?? '');
    if (name === 'refresh') {
        // 忙的时候点它看进度，闲的时候就是刷新
        if (thread.isBusy()) { root.classList.toggle('stf-bgopen'); thread.paintBg(); return; }
        if (!preview) thread.updateForum(app, { manual: true });
        thread.paintBg();
        return;
    }
    if (name === 'reload') {
        el.classList.remove('stf-spin');
        void el.offsetWidth;
        el.classList.add('stf-spin');
        // 刷新就是看看有没有新回复：补上论坛里过去的这段时间
        if (!preview) thread.updateForum(app, { manual: true });
        return;
    }
    ACTIONS[name]?.(app, el, e);
    flush();
}

async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
    } catch {
        // 非 https 的局域网地址没有 clipboard API
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;opacity:0';
        root.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
    }
    app.toast('已复制', 'success');
}

let toastAt = 0;
function previewToast() {
    if (Date.now() - toastAt < 1500) return;
    toastAt = Date.now();
    app.toast('示例预览只能浏览', 'info');
}

function onSubmit(e) {
    const form = e.target.closest('[data-form]');
    if (!form) return;
    e.preventDefault();
    if (preview && form.dataset.form !== 'search') return previewToast();
    if (form.dataset.form === 'search') {
        const q = form.q.value.trim();
        if (!q) return;
        if (app.route.v === 'search') app.replace({ q });
        else app.go({ v: 'search', q });
        return;
    }
    ACTIONS[`submit:${form.dataset.form}`]?.(app, form, e);
    flush();
}

function onKey(e) {
    // 论坛开着时，按键不交给 ST（方向键会切换回复、Esc 会关面板）
    e.stopPropagation();
    if (e.key === 'Escape') {
        e.preventDefault();
        const a = document.activeElement;
        if (a && root.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return a.blur();
        return app.back();
    }
    // 私信：回车发送、Shift+回车换行（输入法选字时的回车不算）；其余输入框 Ctrl+回车发送
    const send = e.target.dataset?.enter === 'send' && !e.shiftKey && !e.isComposing && e.keyCode !== 229;
    if (e.key === 'Enter' && (send || e.ctrlKey || e.metaKey)) {
        const form = e.target.closest?.('[data-form]');
        if (form) { e.preventDefault(); form.requestSubmit(); }
    }
}

/* 改版 r6：更新到新版本后，第一次打开论坛先问要不要备份（万一新版读不了旧数据） */
export const MOD_VERSION = '0.11.6-r6';
const ctx = () => SillyTavern.getContext();
let asking = false;
async function versionCheck(id) {
    const cfg = config();
    if (cfg.meta?.lastVersion === MOD_VERSION) return;
    const f = forumOf(id);
    if (f) {
        const c = ctx();
        const ok = await c.callGenericPopup(`<h3>酒馆论坛已更新到 ${MOD_VERSION}</h3><p>新版本会沿用你现在的所有设置和论坛内容。为了保险，可以先把当前论坛备份一份（和「数据 → 导出论坛」一样，之后能用「导入论坛」恢复）。</p>`,
            c.POPUP_TYPE.CONFIRM, '', { okButton: '先备份当前论坛', cancelButton: '保留设置，直接更新' });
        if (ok === c.POPUP_RESULT.AFFIRMATIVE) {
            const blob = new Blob([JSON.stringify(f, null, 2)], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `forum-${f.profile?.name ?? 'backup'}-备份.json`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        }
    }
    saveConfig({ meta: { lastVersion: MOD_VERSION } });
}

/* 改版 r6.1：问号提示。点问号弹出浮层（挂在最外层，不会被框裁掉，贴着屏幕边缘自动挪）；
 * 浮层开着时，点任何地方只负责关掉它，不会顺手点到底下的按钮、折叠栏 */
function wireTips(host) {
    const box = document.createElement('div');
    box.className = 'stf-tipbox';
    box.setAttribute('role', 'tooltip');
    box.hidden = true;
    host.appendChild(box);
    let cur = null;
    const close = () => { if (!cur || !box.isConnected) { cur = null; return; } cur.classList.remove('stf-hint-on'); cur = null; box.hidden = true; };
    const show = h => {
        close();
        if (!box.isConnected) host.appendChild(box);
        cur = h;
        h.classList.add('stf-hint-on');
        box.textContent = h.dataset.tip || h.getAttribute('aria-label') || '';
        box.hidden = false;
        const vw = document.documentElement.clientWidth, vh = window.innerHeight, r = h.getBoundingClientRect();
        const w = Math.min(320, vw - 24);
        box.style.width = `${w}px`;
        const left = Math.max(12, Math.min(r.left + r.width / 2 - w / 2, vw - w - 12));
        box.style.left = `${left}px`;
        const bh = box.offsetHeight;
        const top = r.bottom + 8 + bh > vh - 8 && r.top - 8 - bh > 8 ? r.top - 8 - bh : r.bottom + 8;
        box.style.top = `${Math.max(8, top)}px`;
    };
    host.addEventListener('click', e => {
        if (box.contains(e.target)) { e.preventDefault(); e.stopPropagation(); return close(); }
        const h = e.target.closest?.('.stf-hint');
        if (!cur && !h) return;
        e.preventDefault();
        e.stopPropagation();
        if (h && h !== cur) show(h); else close();
    }, true);
    host.addEventListener('keydown', e => {
        const h = e.target.closest?.('.stf-hint');
        if (h && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); return h === cur ? close() : show(h); }
        if (cur && e.key === 'Escape') { e.stopPropagation(); close(); }
    }, true);
    host.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
}

/* 改版 r6.3：校园墙广告位一次显示一整条，下面小圆点跟着滑动走，6 秒自动换下一条（手指碰过就停一会儿） */
function wireAds(host) {
    let touched = 0;
    const dots = tr => {
        const i = Math.round(tr.scrollLeft / Math.max(1, tr.clientWidth));
        tr.parentElement?.querySelectorAll('.stf-cw-ads-dots i').forEach((d, k) => d.classList.toggle('on', k === i));
    };
    host.addEventListener('scroll', e => { if (e.target.classList?.contains('stf-cw-ads-track')) dots(e.target); }, true);
    host.addEventListener('pointerdown', e => { if (e.target.closest?.('.stf-cw-ads')) touched = Date.now(); }, true);
    const timer = setInterval(() => {
        if (!host.isConnected) return clearInterval(timer);
        if (Date.now() - touched < 12000 || document.hidden) return;
        host.querySelectorAll('.stf-cw-ads-track').forEach(tr => {
            const n = tr.children.length, w = tr.clientWidth;
            if (n < 2 || !w) return;
            const i = Math.round(tr.scrollLeft / w);
            tr.scrollTo({ left: ((i + 1) % n) * w, behavior: 'smooth' });
        });
    }, 6000);
}

/* 改版 r6.6：手机的系统返回手势 / 返回键：论坛里深一层就退一层，在最外层才关论坛 */
let histOn = false;
function onPop() {
    if (!root) { histOn = false; return; }
    if (stack.length > 1 || app.route?.v === 'settings') {
        app.back();
        try { history.pushState({ stforum: 1 }, ''); } catch { /* */ }
    } else { histOn = false; close(); }
}
function histOpen() {
    if (histOn) return;
    try { history.pushState({ stforum: 1 }, ''); histOn = true; window.addEventListener('popstate', onPop); } catch { /* */ }
}
function histClose() {
    window.removeEventListener('popstate', onPop);
    if (histOn && history.state?.stforum) { histOn = false; try { history.back(); } catch { /* */ } }
    histOn = false;
}

/* 打开 / 关闭 */
export async function open(id, h = {}) {
    if (asking) return;
    if (!root) { asking = true; try { await versionCheck(id); } catch (e) { console.warn('[stforum] version check', e); } finally { asking = false; } }
    if (root) { if (id === chatId) return; close(true); }
    hooks = h;
    chatId = id;
    preview = null;
    // v0.6.3 之前「使用示例」会把示例存进聊天；现在示例只是预览，存着的清掉
    if (forumOf(id)?.gen?.sample) clearForum(id);
    // 有没建完的（包括重新生成）先看建站页；重新生成时返回是旧论坛的首页
    stack = !forumOf(id) ? [{ v: 'build' }] : builder.hasJob(id) ? [tabRoute('home'), { v: 'build' }] : [tabRoute('home')];
    root = document.createElement('div');
    root.id = 'stf-root';
    root.tabIndex = -1;
    build();
    histOpen();
    root.addEventListener('click', onClick);
    wireTips(root);
    wireAds(root);
    root.addEventListener('submit', onSubmit);
    root.addEventListener('keydown', onKey);
    // 鼠标事件不冒泡到 html，免得 ST 以为点在面板外面
    for (const t of ['mousedown', 'touchstart']) root.addEventListener(t, e => e.stopPropagation(), { passive: true });
    document.body.appendChild(root);
    render({ top: true });
    void root.offsetWidth;
    root.classList.add('stf-in');
    root.focus({ preventScroll: true });
    // 论坛开着时时钟才走；标签页切到后台时停。关着时也在走的（关闭后继续更新）接着走，不丢那几秒
    const f0 = forumOf(id);
    if (bgFor === id && f0?.clock?.real && config().gen.background) syncClock(f0); else startClock(f0);
    document.addEventListener('visibilitychange', onVisible);
    autoTimer = setInterval(autoUpdate, 15e3);
    // 剧情里过去的时间补上，再接着预生成首页帖子
    thread.updateForum(app);
}

/* 自动更新：按设定的间隔在论坛开着时刷新一次；标签页在后台时不跑 */
let autoTimer = null;
function autoUpdate() {
    const m = config().gen.refresh;
    if (!root || !m || document.hidden || preview) return;
    if (dueCheck()) return;
    if (thread.sinceUpdate() < m * 60e3) return;
    thread.updateForum(app, { auto: true });
}
/* 有人该来私信、结单了：不等自动更新的间隔，到点就更新（自动更新关着时不跑） */
const dueNow = f => { const c = f.clock; return nextDue(f) <= c.now + (c.real ? Math.min(Math.max(0, Date.now() - c.real), 30 * 60e3) * liveSpeed() : 0); };
function dueCheck() {
    const f = forumOf(chatId);
    if (!root || !f || preview || document.hidden || !config().gen.refresh) return false;
    if (!dueNow(f)) return false;
    thread.updateForum(app, { auto: true });
    return true;
}
/* 关闭后继续更新（设定里开）：论坛关着、酒馆页面在前台时，时钟照样按流速走，按自动更新的间隔（关着时按 3 分钟）悄悄结算，到点的私信照常来；
 * 聊天模型在回复时先不跑。bgFor：时钟在为哪个聊天走（换了聊天先从现在起算，存着的旧对表时刻不作数） */
let bgFor = null;
function bgTick() {
    const g = config().gen, f = forumOf(chatId);
    if (root || !g.background || document.hidden || !f || f.gen?.sample || builder.hasJob(chatId)) return;
    if (bgFor !== chatId || !f.clock.real) { startClock(f); bgFor = chatId; return; }
    if (chatBusy()) return;
    if (dueNow(f) || thread.sinceUpdate() >= (g.refresh || 3) * 60e3) thread.updateForum(app);
}
setInterval(bgTick, 15e3);

/* 数据库填完表（v0.11.5）：表里的时间、纪要、人物变了就结算一次。论坛开着，或者开了「关闭后继续更新」时才跑；
 * 聊天模型还在回复时等它回完。数据库比本插件晚加载，拿不到就隔一会再试 */
let dbTimer = null;
function onDbUpdate() {
    clearTimeout(dbTimer);
    dbTimer = setTimeout(() => {
        const f = forumOf(chatId);
        if (!f || f.gen?.sample || preview || builder.hasJob(chatId) || document.hidden) return;
        if (!root && !config().gen.background) return;
        if (chatBusy()) { onDbUpdate(); return; }
        if (dbChanged(f)) thread.updateForum(app);
    }, 3000);
}
(function watchDb(n = 0) {
    if (!dbWatch(onDbUpdate) && n < 40) setTimeout(() => watchDb(n + 1), 5e3);
})();
document.addEventListener('visibilitychange', () => {
    const f = forumOf(chatId);
    if (root || !f || bgFor !== chatId || !config().gen.background) return;
    if (document.hidden) stopClock(f); else startClock(f);
    flush();
});
function onVisible() {
    const f = forumOf(chatId);
    if (!root || !f || preview) return;
    if (document.hidden) stopClock(f); else startClock(f);
    flush();
}

export function close(instant = false) {
    if (!root) return;
    const el = root, f = forumOf(chatId);
    // 关闭后继续更新：时钟不停，交给 bgTick
    if (f && config().gen.background && !preview && !f.gen?.sample) { syncClock(f); bgFor = chatId; } else stopClock(f);
    flush();
    clearInterval(autoTimer);
    document.removeEventListener('visibilitychange', onVisible);
    sizer?.disconnect(); sizer = null;
    root = null; main = null; preview = null; beforeSettings = null;
    histClose();
    hooks.closed?.();
    if (instant || document.body.classList.contains('reduced-motion')) { el.remove(); return; }
    el.classList.remove('stf-in');
    el.classList.add('stf-out');
    setTimeout(() => el.remove(), 260);
}

export function currentChat() { return chatId; }

/* 论坛关着时也跟着当前聊天：后台建站、预生成要用 */
export function setChat(id) {
    if (!root) chatId = id;
    builder.onChat(app, id);
}

export function badgeFor(id) { return hasForum(id) ? unread(forumOf(id)).total : 0; }

/* 外部改了论坛（比如切聊天后），开着的界面重画 */
export function refresh() { if (root) render(); }

