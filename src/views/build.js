/* 建站：这个聊天还没有论坛时显示；设定里“重新生成”也走这里 */
import { setForum, forumOf, jobOf, saveJob, clearJob, startClock } from '../store.js';
import { config, saveConfig } from '../config.js';
import { buildMockForum } from '../mock.js';
import { STEPS, newJob, runJob, snapshot, revive } from '../gen/build.js';
import { chatSize, characters } from '../gen/context.js';
import { dbState } from '../gen/db.js';
import { esc, icon, avatar, prefixTag, num, errorBox, progressText, sw } from '../ui.js';
import { apiFields, promptFields, readSettings, readApi, readApi2, readPrompt, apiSummary, promptSummary, wirePrompts } from './apiform.js';
import { wiField, fillWi, readWi } from './wi.js';
import { hint } from '../ui.js';
import { prefetchHome } from './thread.js';
import { seBoards, seSections, seModules, seGroups, seSt, seLib, seHidden, seRules, wireStruct, currentState } from './structedit.js';
import { blankState } from '../struct.js';
import { seg } from '../ui.js';

/* 建站任务按聊天记着；不依赖论坛开着，关着时在后台建 */
const jobs = new Map();
let timer = null, waitTimer = null;
/* 新开的聊天、回来接着建：等一会儿再开始，免得快速切聊天时白发请求 */
const WAIT = 3000;
const ctx = () => SillyTavern.getContext();
const painted = () => document.dispatchEvent(new CustomEvent('stf-state'));

export function abortAll() {
    clearTimeout(waitTimer);
    waitTimer = null;
    for (const job of jobs.values()) { job.token = (job.token ?? 0) + 1; job.ctrl?.abort(); }
    jobs.clear();
    painted();
}

export const hasJob = chatId => jobs.has(chatId);

/* 顶栏气泡：建站中转圈，出错红色感叹号 */
export function jobState(chatId) {
    const st = jobs.get(chatId)?.status;
    return st === 'error' ? 'err' : st === 'running' || st === 'paused' ? 'busy' : null;
}

const srcOf = g => ({ card: g.card, world: g.world, chat: g.chat, range: g.range, db: g.db !== false });
/* 新开的聊天：用户还没说过话（只有开场白） */
const isNewChat = () => !(ctx().chat ?? []).some(m => m.is_user);

/* 切到一个聊天：有没建完的就接着建；新开的聊天按设置自动建 */
export function onChat(app, chatId) {
    clearTimeout(waitTimer);
    waitTimer = null;
    if (!chatId) return painted();
    const f = forumOf(chatId), g = config().gen;
    if (f && !f.gen?.sample && !g.ready) saveConfig({ gen: { ready: true } });
    const saved = jobOf(chatId);
    if (saved && !jobs.has(chatId)) jobs.set(chatId, revive(chatId, saved));
    if (!jobs.has(chatId) && !f && g.newChat && g.ready && isNewChat()) {
        jobs.set(chatId, Object.assign(newJob(chatId, { src: srcOf(g), auto: true }), { status: 'paused' }));
    }
    const job = jobs.get(chatId);
    if (job?.status === 'paused') {
        waitTimer = setTimeout(() => {
            waitTimer = null;
            if (ctx().getCurrentChatId?.() === chatId && jobs.get(chatId) === job && job.status === 'paused') start(app, job);
        }, WAIT);
    }
    painted();
}

const SPIN = '<i class="fa-solid fa-circle-notch fa-spin"></i>';
const opt = (v, cur, label) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${label}</option>`;

/* ---------- 表单 ---------- */
/* v0.11.4：要求在最前；资料是三块可点的卡片；接口、提示词在右边只显示一行摘要，点「修改」才展开 */
const tile = (name, ico, label, meta, on) => `<label class="stf-btile"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}>
  <span class="stf-btile-ck">${icon('check')}</span>${icon(ico)}<b>${label}</b><span class="stf-btile-meta">${meta}</span></label>`;

// 摘要放在 summary 里：details 收着时里面别的东西都不显示
const cfgBox = (key, title, sum, open, body) => `<details class="stf-bcfg" data-cfg="${key}"${open ? ' open' : ''}>
  <summary><span class="stf-bcfg-top"><b>${title}</b><span class="stf-bcfg-edit"><span>修改</span><span>收起</span></span></span><span class="stf-bcfg-sum">${sum}</span></summary>
  <div class="stf-bcfg-body">${body}</div>
</details>`;
const apiSumHtml = s => `<span class="stf-bcfg-line"><i class="stf-bcfg-dot${s.ok ? '' : ' bad'}"></i>${esc(s.text)}</span><span class="stf-bcfg-sub">${esc(s.sub)}</span><span class="stf-bcfg-sub stf-bcfg-floor">${esc(s.floor)}</span>`;
const promptSumHtml = s => `<span class="stf-bcfg-line">${esc(s.text)}</span>${s.sub ? `<span class="stf-bcfg-sub">${esc(s.sub)}</span>` : ''}`;

const dbMeta = st => [st.logs.length && `纪要 ${num(st.logs.length)}`, st.people.length && `人物 ${num(st.people.length)}`, !st.logs.length && !st.people.length && st.nowText].filter(Boolean).join(' · ');

function formHtml(rebuild) {
    const { gen: g, api, api2, prompt: pc } = config();
    const n = chatSize();
    const ranges = [20, 50, 100, 200].filter(x => x < n);
    const cur = ranges.includes(Number(g.range)) ? g.range : 0;
    const chars = characters().map(c => c.name).filter(Boolean);
    const db = dbState();
    const sum = apiSummary(api, api2);
    // 接口还没配好（自定义没填地址）时直接展开
    const apiOpen = !sum.ok || (api2.on && api2.source === 'custom' && !api2.url);
    return `
<form class="stf-build-card stf-build-form" data-form="build">
  <div class="stf-bhead">
    <div class="stf-build-logo">${icon('comments')}</div>
    <h2 class="stf-build-title">${rebuild ? '重新生成论坛' : '建立论坛'}</h2>
  </div>
  <div class="stf-bbody">
    <div class="stf-bmain">
      <section class="stf-bsec stf-bpreset">
        <div class="stf-bsec-title">预设与排版${hint('先选排版；有保存过的论坛预设可以直接套用。版块、分区、身份组、规则都可以留空，留空就让 AI 按世界书自己想。')}</div>
        <div class="stf-srow"><span class="stf-srow-l">排版</span>${seg('build_layout', [['modern', '现代'], ['classic', '老式'], ['theme', '跟随主题'], ['campus', '校园墙']], ['modern', 'classic', 'theme'].includes(config().ui.skin) ? config().ui.skin : 'modern')}</div>
        ${seLib()}
        <details class="stf-bpreset-more">
          <summary>编辑预设内容：身份组 · 版块 · 分区 · 功能 · 规则 · 导入</summary>
          <div class="stf-bsec-title">身份组</div>${seGroups()}
          <div class="stf-bsec-title">版块</div>${seBoards()}
          <div class="stf-bsec-title">分区</div>${seSections()}
          <div class="stf-bsec-title">功能</div>${seModules()}
          ${seRules('')}
          <div class="stf-bsec-title">酒馆预设导入</div>${seSt()}
        </details>
        ${seHidden(blankState())}
      </section>
      <section class="stf-bsec">
        <div class="stf-bsec-title">资料</div>
        <div class="stf-btiles">
          ${tile('card', 'user', '角色卡', esc(chars.join('、') || '没有角色'), g.card)}
          ${tile('world', 'book', '世界书', '<span class="stf-wi-count">未挂载</span>', g.world)}
          ${n > 0 ? tile('chat', 'list-ul', '聊天记录', `${num(n)} 条`, g.chat) : ''}
          ${db ? tile('db', 'database', '数据库', esc(dbMeta(db)), g.db !== false) : ''}
        </div>
        <div class="stf-bmore">
          ${n > 0 ? `<label class="stf-build-range"><span>聊天记录范围</span><select class="text_pole" name="chat_range">${ranges.map(x => opt(x, cur, `最近 ${x} 条`)).join('')}${opt(0, cur, `全部 ${num(n)} 条`)}</select></label>` : ''}
        </div>
        <div class="stf-bsec-title stf-wi-title">挂载世界书${hint('论坛只读这里挂上的书，和聊天挂着哪几本无关。可以从酒馆的世界书里挑，也可以上传文件（存成论坛自己的副本）。每本书点开可以逐条勾。')}</div>
        ${wiField()}
      </section>
    </div>
    <aside class="stf-bside">
      <div class="stf-bsec-title">生成设置</div>
      ${cfgBox('api', '接口', apiSumHtml(sum), apiOpen, apiFields())}
    </aside>
  </div>
  <div class="stf-bfoot">
    ${rebuild ? '<span></span>' : `<button type="button" class="stf-btn stf-btn-ghost" data-act="build-sample">${icon('eye', 'fa-regular')}预览示例</button>`}
    <button class="stf-btn stf-btn-primary stf-bgo" type="submit">${icon('wand-magic-sparkles')}生成论坛</button>
  </div>
</form>`;
}

/* 展开的表单改了，摘要跟着变 */
function wireBuild(form) {
    const upd = () => {
        const a = form.querySelector('[data-cfg="api"] .stf-bcfg-sum');
        if (a) a.innerHTML = apiSumHtml(apiSummary(readApi(form), readApi2(form)));
    };
    form.addEventListener('input', upd);
    form.addEventListener('change', upd);
    wireStruct(form, { onLayout: v => { const r = form.querySelector(`input[name="build_layout"][value="${v}"]`); if (r) r.checked = true; } });
}

/* 建站时带上的预设：什么都没改（排版也是默认）就不带，完全照原版来 */
function buildPreset(form) {
    const st = currentState(form);
    const def = ['modern', 'classic', 'theme'].includes(config().ui.skin) ? config().ui.skin : 'modern';
    const touched = st.boards.length || st.groups.length || st.rules.trim() || st.st.length || (st.layout && st.layout !== def);
    return touched ? st : null;
}

/* ---------- 进度：边生成边把结果拼出来 ---------- */
const VERB = { read: '正在读取资料', setup: '正在设计论坛', cast: '招募常驻用户', list: '写帖子列表' };

/* 常驻用户和帖子列表是同时写的，各自有状态 */
function stateOf(job, key) {
    if (job.status === 'done') return 'done';
    const i = STEPS.findIndex(s => s[0] === key);
    if (i >= 2) {
        if (job.step < 2) return 'wait';
        const p = job.parts?.[key];
        if (p === 'done') return 'done';
        if (p === 'err') return 'err';
        if (p === 'run') return job.status === 'error' ? 'wait' : 'run';
        return 'wait';
    }
    if (i < job.step) return 'done';
    if (i > job.step) return 'wait';
    return job.status === 'error' ? 'err' : 'run';
}

/* 刚完成的部分播一次出场动画，之后重绘不再播 */
function reveal(job, key) {
    job.shown ??= new Set();
    if (job.shown.has(key)) return '';
    job.shown.add(key);
    return ' stf-live-reveal';
}

const bars = (n, cls = 'stf-live-bar') => Array.from({ length: n }, () => `<i class="${cls}"></i>`).join('');

function srcRow(job) {
    const info = job.data.src?.info;
    if (!info) return `<div class="stf-live-row stf-live-src stf-live-${stateOf(job, 'read')}">${bars(3, 'stf-live-pill')}</div>`;
    const chips = [
        ...info.chars.map(n => [icon('user'), esc(n)]),
        info.world && [icon('book'), `世界书 ${num(info.world)} 字`],
        info.chat && [icon('comments', 'fa-regular'), `聊天 ${info.chat} 条`],
        info.db && [icon('database'), '数据库'],
    ].filter(Boolean);
    return `<div class="stf-live-row stf-live-src${reveal(job, 'src')}">${chips.map(([i, t], k) => `<span class="stf-live-chip" style="--i:${k}">${i}${t}</span>`).join('') || '<span class="stf-live-chip">没有资料</span>'}</div>`;
}

function siteBlock(job) {
    const s = job.data.setup;
    if (!s) {
        return `<div class="stf-live-site stf-live-${stateOf(job, 'setup')}">
  <span class="stf-live-logo stf-live-ph"></span>
  <div class="stf-live-site-text"><i class="stf-live-bar" style="width:42%"></i><i class="stf-live-bar" style="width:64%"></i></div>
  <div class="stf-live-boards">${bars(5, 'stf-live-pill')}</div>
</div>`;
    }
    const boards = (s.boards ?? []).slice(0, 7).map((b, k) => `<span class="stf-live-board" style="--i:${k}">${esc(b.name)}</span>`).join('');
    const name = String(s.name ?? '论坛');
    return `<div class="stf-live-site${reveal(job, 'site')}">
  <span class="stf-live-logo">${esc(String(s.logo || name).slice(0, 1))}</span>
  <div class="stf-live-site-text"><b>${esc(name)}${s.sub ? `<small>${esc(s.sub)}</small>` : ''}</b><span>${esc(s.slogan ?? '')}</span></div>
  <div class="stf-live-boards">${boards}</div>
</div>`;
}

function peopleBlock(job) {
    const f = job.data.f;
    const st = stateOf(job, 'cast');
    if (!f || st !== 'done') return `<div class="stf-live-sec stf-live-${st}"><div class="stf-live-label">常驻用户</div><div class="stf-live-people">${bars(18, 'stf-live-av')}</div></div>`;
    const people = Object.values(f.accounts).filter(a => ['staff', 'resident', 'character'].includes(a.kind));
    return `<div class="stf-live-sec${reveal(job, 'people')}"><div class="stf-live-label">常驻用户<span>${people.length}</span></div>
  <div class="stf-live-people">${people.slice(0, 28).map((a, k) => `<span class="stf-live-person" style="--i:${k}" title="${esc(a.name)}">${avatar(a, 'sm')}</span>`).join('')}</div></div>`;
}

function threadsBlock(job) {
    const f = job.data.f;
    const st = stateOf(job, 'list');
    const all = f ? Object.values(f.threads).filter(t => !t.pinned) : [];
    const ph = n => Array.from({ length: n }, (_, k) => `<div class="stf-live-thread stf-live-ph"><i class="stf-live-av"></i><i class="stf-live-bar" style="width:${[68, 52, 74, 46, 60][k % 5]}%"></i></div>`).join('');
    if (!all.length) return `<div class="stf-live-sec stf-live-${st}"><div class="stf-live-label">帖子</div>${ph(5)}</div>`;
    const top = all.sort((a, b) => b.last.at - a.last.at).slice(0, 5);
    const anim = reveal(job, `threads${all.length}`);
    return `<div class="stf-live-sec${anim}"><div class="stf-live-label">帖子<span>${all.length}</span></div>
  ${top.map((t, k) => `<div class="stf-live-thread" style="--i:${k}">${avatar(f.accounts[t.author], 'xs')}<span class="stf-live-title">${prefixTag(t)}${esc(t.title)}</span><span class="stf-live-n">${t.replies}</span></div>`).join('')}
  ${st === 'run' ? `<div class="stf-live-run">${ph(1)}</div>` : ''}</div>`;
}

function progressHtml(job) {
    const err = job.status === 'error';
    const seg = STEPS.map(([key, label]) => `<div class="stf-live-seg stf-live-seg-${stateOf(job, key)}"><i></i><span>${label}</span></div>`).join('');
    const key = STEPS[Math.min(job.step, STEPS.length - 1)][0];
    const doing = job.step >= 2 ? `正在${['cast', 'list'].filter(k => job.parts?.[k] === 'run').map(k => VERB[k]).join('、') || '收尾'}` : VERB[key];
    const status = err ? `${icon('triangle-exclamation')}建站中断`
        : job.status === 'done' ? `${icon('check')}建好了`
            : `${SPIN}${doing}${job.sub ? `<small>${esc(job.sub)}</small>` : ''}`;
    return `
<div class="stf-build-card stf-build-live${err ? ' is-err' : ''}${job.status === 'done' ? ' is-done' : ''}">
  <div class="stf-live">
    ${srcRow(job)}
    ${siteBlock(job)}
    ${peopleBlock(job)}
    ${threadsBlock(job)}
  </div>
  <div class="stf-live-steps">${seg}</div>
  <div class="stf-live-status"><span class="stf-live-verb">${status}</span><span class="stf-live-meta"><span class="stf-live-chars">${chars(job)}</span><span class="stf-build-time">${elapsed(job)}</span></span></div>
  ${err ? errorBox(job.error, job.detail) : ''}
  ${err ? `<details class="stf-bsec stf-bfold stf-bfix">
    <summary class="stf-bsec-title">调整设置${icon('chevron-down')}</summary>
    <form class="stf-bfix-form" data-form="buildfix">
      ${apiFields()}
      <div class="stf-build-actions"><button class="stf-btn stf-btn-primary" type="submit">${icon('floppy-disk', 'fa-regular')}保存并继续</button></div>
    </form>
  </details>` : ''}
  <div class="stf-build-actions">
    ${err
        ? `<button class="stf-btn stf-btn-primary" data-act="build-retry">${icon('rotate-right')}重试</button><button class="stf-btn" data-act="build-reset">返回</button>`
        : `<button class="stf-btn" data-act="build-cancel">取消</button>`}
  </div>
</div>`;
}

const chars = job => (job.status === 'running' ? progressText(job.chars, job.think) : '');

function elapsed(job) {
    const s = Math.max(0, Math.floor(((job.status === 'running' ? Date.now() : job.ended ?? Date.now()) - (job.started || Date.now())) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function buildView(app) {
    const job = jobs.get(app.chatId);
    const rebuild = !!app.f;
    const busy = job && job.status !== 'idle';
    return `
<div class="stf-build">
  <div class="stf-build-top">
    ${rebuild ? `<button class="stf-ibtn" data-act="back" title="返回">${icon('arrow-left')}</button>` : ''}
    <span class="grow"></span>
    <button class="stf-ibtn" data-act="close" title="关闭">${icon('xmark')}</button>
  </div>
  ${busy ? progressHtml(job) : formHtml(rebuild)}
</div>`;
}

/* 计时和字数只改那两处文字，不重绘 */
function tick(app) {
    clearInterval(timer);
    timer = setInterval(() => {
        const job = jobs.get(app.chatId);
        const el = document.querySelector('#stf-root .stf-build-time');
        if (!job || job.status !== 'running' || !el) { clearInterval(timer); timer = null; return; }
        el.textContent = elapsed(job);
        const c = document.querySelector('#stf-root .stf-live-chars');
        if (c) c.textContent = chars(job);
    }, 300);
}

async function start(app, job) {
    if (job.status === 'running') return;
    const chatId = job.chatId;
    const token = job.token = (job.token ?? 0) + 1;
    const ctrl = job.ctrl = new AbortController();
    const live = () => job.token === token;
    const viewing = () => app.open && app.chatId === chatId && app.route?.v === 'build';
    // 每一步都存进聊天，关掉页面、切走聊天后回来接着建
    let mark = '';
    const update = () => {
        if (!live()) return;
        if (job.status !== 'done') {
            const m = `${job.status}|${job.step}|${JSON.stringify(job.parts)}`;
            saveJob(chatId, snapshot(job), m !== mark);
            mark = m;
        }
        painted();
        if (viewing()) app.rerender();
    };
    const f = await runJob(job, { onUpdate: update, signal: ctrl.signal });
    job.ended = Date.now();
    if (!live()) return;
    if (!f) return update();
    if (viewing()) { app.rerender(); await new Promise(r => setTimeout(r, 700)); }
    if (!live()) return;
    jobs.delete(chatId);
    clearJob(chatId);
    // 结算从这里开始算：之后的新消息才算剧情往前走
    f.clock.msg = (ctx().chat ?? []).length;
    f.clock.settled = f.clock.now;
    const saved = setForum(chatId, f);
    painted();
    if (!saved) return app.toast('聊天已经切换，这次生成的论坛没有保存', 'warning');
    saveConfig({ gen: { ready: true } });
    app.toast(`「${f.profile.name}」建好了`, 'success');
    if (app.chatId !== chatId) return;
    // 论坛开着时建好的：时钟从现在开始走
    if (app.open) { startClock(f); app.reset({ v: 'home', board: 'all', sort: 'reply', page: 1 }); }
    prefetchHome(app);
}

function drop(app) {
    const job = jobs.get(app.chatId);
    if (job) { job.token = (job.token ?? 0) + 1; job.ctrl?.abort(); }
    jobs.delete(app.chatId);
    clearJob(app.chatId);
    painted();
}

export const views = {
    build: {
        render: buildView, title: () => '建立论坛',
        after: (app, r, host) => {
            const form = host.querySelector('[data-form="build"]');
            if (form) wireBuild(form);
            fillWi(host, app.f?.gen?.wi ?? null);
            const job = jobs.get(app.chatId);
            // 打开论坛时还在等着接着建的，直接开始
            if (job?.status === 'paused') { clearTimeout(waitTimer); waitTimer = null; start(app, job); }
            if (job?.status === 'running' && !timer) tick(app);
        },
    },
};

export const actions = {
    'submit:build': (app, form) => {
        const src = { card: form.card.checked, world: form.world.checked, chat: !!form.chat?.checked, range: Number(form.chat_range?.value ?? 0) };
        if (form.db) src.db = form.db.checked;
        saveConfig({ gen: src, ...readSettings(form) });
        const job = newJob(app.chatId, { hint: '', src: { ...src, wi: readWi(form, app.f?.gen?.wi ?? null) }, strict: false, sums: app.f?.gen?.wiSum, preset: buildPreset(form) });
        jobs.set(app.chatId, job);
        start(app, job);
    },
    'submit:buildfix': (app, form) => {
        saveConfig(readSettings(form));
        const job = jobs.get(app.chatId);
        if (job) start(app, job);
    },
    'build-retry': app => {
        const job = jobs.get(app.chatId);
        if (job) start(app, job);
    },
    'build-reset': app => { drop(app); app.rerender(); },
    'build-cancel': app => { if (!jobs.has(app.chatId)) return; drop(app); app.rerender(); },
    'build-sample': app => app.startPreview(buildMockForum()),
};
