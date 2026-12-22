/* 论坛设定：世界观诊断的结果，用户可以改 */
import { updateProfile, clearForum } from '../store.js';
import { wiField, fillWi, readWi } from './wi.js';
import { dbState } from '../gen/db.js';
import { config, saveConfig, applyCss } from '../config.js';
import { esc, icon, names, hint, seg, sw, plain } from '../ui.js';
import { apiFields, promptFields, readSettings, wirePrompts } from './apiform.js';
import { noteText, relaySet, relayDel, RELAY_HEAD, RELAY_MAX, relaySent } from '../gen/dates.js';
import { flush } from '../store.js';
import { stateOf, applyState } from '../struct.js';
import { calField, fillCal, readCal } from './calendar.js';
import { setYear, calibrate, fmtDate, storyYear, scanStatus } from '../gen/clock.js';
import { seBoards, seSections, seModules, seGroups, seSt, seLib, seHidden, seRulesBox, wireStruct, readState, download } from './structedit.js';
import { setForum } from '../store.js';

const ctx = () => SillyTavern.getContext();

const CARRIERS = ['互联网论坛', '内部网络', '告示板', '其他'];
const STYLES = [['normal', '普通论坛'], ['tieba', '贴吧'], ['nga', 'NGA'], ['anon', '匿名版'], ['douban', '豆瓣小组']];
const SPEEDS = [['1', '和现实一样'], ['3', '3 倍'], ['5', '5 倍'], ['10', '10 倍'], ['follow', '跟随正文']];
const REFRESH = [['0', '关'], ['1', '1 分钟'], ['3', '3 分钟'], ['5', '5 分钟']];
const SKIPS = [['0', '关'], ['10', '10 分钟'], ['30', '30 分钟'], ['60', '1 小时'], ['180', '3 小时']];
const LIVELY = [['1', '正常'], ['1.5', '热闹'], ['2', '很热闹']];
const DMS = [['1', '正常'], ['2', '多'], ['4', '很多']];
const ACCENTS = ['#3451b2', '#1f6fd1', '#0e7490', '#2f7d4f', '#b45309', '#c2410c', '#be123c', '#6d3fc0', '#475569'];

/* 改版 r6：七个分区，从左到右 */
const TABS = [['prompt', 'feather', '预设'], ['api', 'plug', '生成接口'], ['profile', 'id-card', '论坛资料'], ['memory', 'comment-dots', '论坛记忆'], ['time', 'clock', '时间与活跃'], ['look', 'display', '外观'], ['data', 'database', '数据']];
const TAB_IDS = TABS.map(x => x[0]);

const opt = (v, cur, label = v, dis = false) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''} ${dis ? 'disabled' : ''}>${esc(label)}</option>`;
const row = (label, ctl) => `<div class="stf-srow"><span class="stf-srow-l">${label}</span>${ctl}</div>`;
const swRow = (label, name, on) => `<label class="stf-srow"><span class="stf-srow-l">${label}</span>${sw(name, on)}</label>`;
const field = (label, ctl, cls = '') => `<label class="stf-field${cls}"><span>${label}</span>${ctl}</label>`;
const card = (body, cls = '') => `<section class="stf-set-card${cls}">${body}</section>`;
const cap = text => `<div class="stf-set-cap">${text}</div>`;

/* 改版 r6：功能块。条目类可以折叠（记住开合），多行框不折叠；标题字体统一 */
const BLK_KEY = 'stf-blk-open';
const blkOpen = () => { try { return new Set(JSON.parse(localStorage.getItem(BLK_KEY) || '[]')); } catch { return new Set(); } };
function blk(id, title, body, { fold = true, tip = '', meta = '', cls = '' } = {}) {
    const head = `<span class="stf-blk-t">${title}</span>${tip ? hint(tip) : ''}<span class="grow"></span>${meta}`;
    if (!fold) return `<section class="stf-blk${cls}" data-blk="${id}"><div class="stf-blk-h">${head}</div><div class="stf-blk-b">${body}</div></section>`;
    return `<details class="stf-blk stf-blk-fold${cls}" data-blk="${id}"${blkOpen().has(id) ? ' open' : ''}><summary class="stf-blk-h">${icon('chevron-right')}${head}</summary><div class="stf-blk-b">${body}</div></details>`;
}
function wireBlk(form) {
    form.addEventListener('toggle', e => {
        const d = e.target;
        if (!d.matches?.('details.stf-blk-fold')) return;
        const set = blkOpen();
        if (d.open) set.add(d.dataset.blk); else set.delete(d.dataset.blk);
        try { localStorage.setItem(BLK_KEY, JSON.stringify([...set])); } catch { /* */ }
    }, true);
}

function nav(tab) {
    return TABS.map(([id, ico, label]) => `<button type="button" class="stf-set-tab${id === tab ? ' on' : ''}" data-act="set-tab" data-tab="${id}"${id === tab ? ' aria-current="page"' : ''}>${icon(ico)}<span class="grow">${label}</span></button>`).join('');
}

const pane = (id, tab, title, body, meta = '') => `
    <section class="stf-set-pane" data-pane="${id}"${id === tab ? '' : ' hidden'}>
      <div class="stf-set-h"><h2>${title}</h2>${meta}</div>
      ${body}
    </section>`;

function siteBody(p) {
    const cur = (p.accent || '#3451b2').toLowerCase(), custom = !ACCENTS.includes(cur);
    return `
      <div class="stf-set-id">
        <span class="stf-set-logo" style="--ac:${esc(p.accent || '#3451b2')}">${esc(p.logo || p.name?.[0] || '论')}</span>
        <div><div class="stf-set-idname"><b data-pv="name">${esc(p.name)}</b><small data-pv="sub">${esc(p.sub ?? '')}</small></div>
        <div class="stf-set-idsub"><span data-pv="slogan">${esc(p.slogan ?? '')}</span><span data-pv="domain">${esc(p.domain ?? '')}</span></div></div>
      </div>
      <div class="stf-grid2 stf-set-pad">
        ${field('论坛名', `<input class="text_pole" name="name" value="${esc(p.name)}">`)}
        ${field('分站', `<input class="text_pole" name="sub" value="${esc(p.sub ?? '')}">`)}
        ${field('标语', `<input class="text_pole" name="slogan" value="${esc(p.slogan ?? '')}">`, ' stf-span2')}
        ${field('标志字', `<input class="text_pole" name="logo" maxlength="2" value="${esc(p.logo ?? '')}">`)}
        ${field('网址', `<input class="text_pole" name="domain" value="${esc(p.domain ?? '')}" placeholder="forum.example.com">`)}
      </div>
      ${row('站点主色', `<div class="stf-accs" role="radiogroup">${ACCENTS.map(c => `<label class="stf-acc" style="--sc:${c}"><input type="radio" name="accent_pick" value="${c}"${c === cur ? ' checked' : ''} aria-label="${c}"></label>`).join('')}
          <label class="stf-acc stf-acc-custom" style="--sc:${esc(custom ? cur : '#ffffff')}"><input type="radio" name="accent_pick" value="custom"${custom ? ' checked' : ''} aria-label="自定义颜色"><input type="color" name="accent_custom" value="${esc(custom ? cur : '#3451b2')}" aria-label="选颜色">${icon('plus')}</label></div>`)}`;
}

/* 论坛资料分区：世界书、论坛资料、版块、分区、功能、身份组 */
function profilePane(p, f) {
    return blk('wi', '世界书', (dbState() ? swRow('读数据库表格', 'db', !f.gen.dbOff) : '') + wiField(), { tip: '论坛只读这里挂上的书，和聊天挂着哪几本无关。', meta: '<small class="stf-wi-count stf-blk-meta"></small>' })
        + blk('site', '论坛资料', siteBody(p))
        + blk('boards', '版块', `<div class="stf-set-pad">${seBoards()}</div>`, { tip: '一句话说明会显示在页面上。已经建好的论坛删掉版块后，里面的旧帖子就看不到了。' })
        + blk('sections', '分区', `<div class="stf-set-pad">${seSections()}</div>`, { tip: '「这个分区怎么写」只在生成这个分区的帖子时带上：写口吻、氛围、禁忌，也可以写几个例子。' })
        + blk('modules', '功能', `<div class="stf-set-pad">${seModules()}</div>`)
        + blk('groups', '身份组', `<div class="stf-set-pad">${seGroups()}</div>`, { tip: '论坛用户分成几组，在版块、分区里设定哪些组能看、能发。成员里可以给自己、角色卡里的角色选组，也可以捏 NPC：NPC 会成为论坛里的固定用户，照设定发帖。' });
}

/* 预设分区：酒馆预设导入、论坛内容生成规则 */
function presetPane(f) {
    return blk('st', '酒馆预设导入', `<div class="stf-set-pad">${seSt()}</div>`, { tip: '从当前酒馆预设或预设文件里挑条目，存一份副本给论坛用。会把论坛格式搞坏的（思维链、状态栏、字数、输出格式、小剧场等）默认不勾；成人向内容只贴标签，要不要用你自己决定。' })
        + blk('rules', '论坛内容生成规则', `<div class="stf-set-pad">${seRulesBox(f.gen?.customRules ?? '')}</div>`, { fold: false, tip: '写整个论坛的风格和底线：语言、气质、实名和匿名的区别、不能出现的内容。每次生成都会整段带上。不要写输出格式、思维链、字数要求。' });
}

/* ===== 改版新增：回传正文（社区记忆页） ===== */
const RELAY_ST = { writing: '写概要中', draft: '待确认', sent: '已回传' };
function relayItems(f) {
    const list = f.relay ?? [];
    const live = new Set(relaySent(f).slice(0, RELAY_MAX).map(x => x.id));
    const rows = list.map(x => {
        const st = x.status === 'sent' && !live.has(x.id) ? 'old' : x.status;
        const label = st === 'old' ? `已回传（超过 ${RELAY_MAX} 条，暂不带）` : RELAY_ST[x.status] ?? x.status;
        const btns = x.status === 'writing' ? `<button type="button" class="stf-btn stf-btn-sm" data-act="relay-del">${icon('trash-can', 'fa-regular')}删除</button>`
            : x.status === 'sent'
                ? `<button type="button" class="stf-btn stf-btn-sm" data-act="relay-ok">${icon('floppy-disk', 'fa-regular')}保存修改</button><button type="button" class="stf-btn stf-btn-sm" data-act="relay-back">${icon('rotate-left')}撤回</button><button type="button" class="stf-btn stf-btn-sm" data-act="relay-del">${icon('trash-can', 'fa-regular')}删除</button>`
                : `<button type="button" class="stf-btn stf-btn-sm stf-btn-primary" data-act="relay-ok">${icon('check')}确认回传</button><button type="button" class="stf-btn stf-btn-sm" data-act="relay-del">${icon('trash-can', 'fa-regular')}删除</button>`;
        return `<div class="stf-relay" data-rid="${esc(x.id)}">
          <div class="stf-relay-top"><span class="stf-relay-st stf-relay-${st}">${esc(label)}</span><span class="stf-relay-src" data-act="thread" data-id="${esc(x.tid)}">《${esc(x.title ?? '')}》${icon('chevron-right')}</span></div>
          <textarea class="text_pole stf-relay-text" rows="2" maxlength="80"${x.status === 'writing' ? ' disabled' : ''}>${esc(x.text ?? '')}</textarea>
          <div class="stf-relay-btns">${btns}</div>
        </div>`;
    }).join('');
    let pv = '';
    try { pv = noteText(f); } catch (e) { console.warn('[stforum] 预览回传内容失败', e); }
    return `${rows || '<div class="stf-set-pad stf-subtle">还没有。在帖子里点「📌 回传」，概要会出现在这里。</div>'}
        <div class="stf-set-pad stf-relay-pvh">正文模型实际收到的内容${hint('原样显示现在附进聊天里的那一段（包括约定、委托和回传）。没有内容就什么都不带。本站梗和热点不会传进正文。')}</div>
        <pre class="stf-set-pad stf-relay-pv">${esc(pv || '（现在什么都没带）')}</pre>`;
}

function relaySettings() {
    const g = config().gen;
    const DEPTHS = [['1', '1'], ['2', '2'], ['4', '4（默认）'], ['6', '6'], ['8', '8']];
    return blk('relayset', '回传设置', row(`注入深度${hint('附在聊天记录倒数第几条的位置。数字越小越靠近最新消息，影响越强。')}`, `<select class="text_pole stf-srow-sel" name="relay_depth">${DEPTHS.map(([v, l]) => opt(v, String(g.relayDepth ?? 4), l)).join('')}</select>`)
        + `<label class="stf-field stf-set-pad"><span>给正文模型的说明${hint('放在回传概要前面的一段话。留空就用默认的。')}</span><textarea class="text_pole" name="relay_head" rows="4" placeholder="${esc(RELAY_HEAD)}">${esc(g.relayHead ?? '')}</textarea></label>`);
}

function memoryPane(p, f) {
    return blk('relay', '回传正文', `<div class="stf-relay-wrap">${relayItems(f)}</div>`, { tip: `在帖子里点「📌 回传」，论坛模型会写一句概要放到这里。你确认之后才会带进正文，可以先改字。最多同时带 ${RELAY_MAX} 条最近确认的。`, meta: `<small class="stf-blk-meta">${(f.relay ?? []).length} 条</small>` })
        + relaySettings()
        + blk('hot', '热点', `<div class="stf-chips stf-set-pad">${p.hot.map((h, i) => `<span class="stf-set-hot${i ? '' : ' first'}">${i ? '' : icon('fire')}${esc(h)}</span>`).join('') || '<span class="stf-subtle">还没有</span>'}</div>`, { tip: '论坛里最近在聊的事，只在论坛内部用，正文不知道。' })
        + blk('memes', '本站梗', `<ul class="stf-set-memes">${p.memes.map(m => `<li${m.thread ? ` data-act="thread" data-id="${esc(m.thread)}"` : ''}><b>${esc(m.text)}</b><span>${esc(m.note)}</span>${m.thread ? icon('chevron-right') : ''}</li>`).join('') || '<li class="stf-subtle">还没有</li>'}</ul>`, { tip: '论坛里流传的梗，生成帖子时 AI 会自然地用上。只在论坛内部用，正文不知道；想让角色知道某件事，用回传。' });
}

/* 风格三选一：带一张小样 */
const SKIN_CARDS = [['modern', '现代'], ['classic', '老式'], ['theme', '跟随主题'], ['campus', '校园墙']];
function lookPane(f) {
    const ui = config().ui;
    const cur = f?.ui?.skin ?? ui.skin;
    return blk('skin', '风格', `<div class="stf-skins stf-set-pad">${SKIN_CARDS.map(([v, l]) => `<label class="stf-skin stf-skin-${v}"><input type="radio" name="ui_skin" value="${v}"${cur === v ? ' checked' : ''}>
        <span class="stf-skin-pv" aria-hidden="true"><i></i><i></i><i></i></span><span class="stf-skin-name">${l}${icon('check')}</span></label>`).join('')}</div>`, { tip: '只对这个论坛生效。校园墙：版块 → 分区两层，顶部有热榜和广告位。' })
        + blk('urlbar', '网址栏', swRow('显示网址栏', 'ui_urlbar', ui.urlbar))
        + blk('css', '自定义 CSS', `
          <div class="stf-set-pad stf-css-box">
            <textarea class="text_pole stf-css-text" name="ui_css" rows="10" spellcheck="false" placeholder="/* 例：把帖子卡片改成圆角暖色 */\n#stf-root .stf-app { --stf-c1: #A57F7B; }">${esc(ui.css ?? '')}</textarea>
            <div class="stf-css-btns">
              <button type="button" class="stf-btn stf-btn-sm" data-act="css-upload">${icon('file-import')}导入 .css</button>
              <button type="button" class="stf-btn stf-btn-sm" data-act="css-export">${icon('file-export')}导出</button>
              <button type="button" class="stf-btn stf-btn-sm" data-act="css-clear">${icon('eraser')}清空</button>
              <input type="file" class="stf-css-file" accept=".css,text/css,text/plain" hidden>
            </div>
          </div>`, { fold: false, tip: '写在这里的样式会盖过论坛自带的样式，保存后立即生效，所有论坛共用。论坛最外层是 #stf-root，里面是 .stf-app。刷新按钮的颜色：#stf-root { --stf-refresh-bg: #颜色; }' });
}

/* datetime-local 用的格式（论坛时间本来就是「本地时间当 UTC 存」） */
const dtVal = t => { const d = new Date(t), p = x => String(x).padStart(2, '0'); return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`; };
const dtParse = v => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v ?? ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : NaN; };

/* 改版 r5：这个论坛的时间（故事年份、手动校准、最近读到的状态栏日期）和日历 */
function clockCard(f) {
    // 改版 r6.7：打开设置时现读一次最近的聊天，不用等刷新论坛
    try { scanStatus(f, ctx().chat); } catch { /* */ }
    const sb = f.clock.sb;
    const sbText = sb ? `${sb.y ? `${sb.y}年` : ''}${sb.m}月${sb.d}日${sb.h != null ? ` ${String(sb.h).padStart(2, '0')}:${String(sb.mi).padStart(2, '0')}` : ''}` : '';
    return blk('clock-forum', '这个论坛的时间', row(`故事年份${hint('状态栏日期没写年份时用这一年。改了以后，整座论坛（帖子、回复、私信的时间）会一起挪到这一年。留空就用论坛现在的年份。')}`, `<input class="text_pole stf-srow-sel" type="number" inputmode="numeric" name="clock_year" value="${esc(f.gen?.year ?? '')}" placeholder="${storyYear(f)}" min="1000" max="9999" style="width:6.5em">`)
        + row(`论坛现在${hint('抽风了可以在这里手动改。整座论坛的时间会一起平移，往回调也不会出现「未来的帖子」。')}`, `<input class="text_pole stf-srow-sel" type="datetime-local" name="clock_now" value="${dtVal(f.clock.now)}" data-orig="${dtVal(f.clock.now)}">`)
        + `<div class="stf-set-pad stf-subtle stf-clock-now">${esc(fmtDate(f.clock.now))}${sbText ? ` · 最近从状态栏读到：${esc(sbText)} <a data-act="clock-sb">对齐到它</a>` : ' · 还没从状态栏读到日期'}</div>`)
        + blk('cal', '日历', `<div class="stf-set-pad">${calField()}</div>`, { tip: '每个论坛一份。生成帖子时会告诉 AI 今天是哪天、正在过什么节、什么节快到了。', meta: `<small class="stf-blk-meta">${(f.gen?.calendar ?? []).length || ''}${(f.gen?.calendar ?? []).length ? ' 个' : ''}</small>` });
}

function timePane(f) {
    const g = config().gen;
    return blk('clock-live', '论坛时间', row(`流速${hint('跟随正文：论坛开着时不自己走，只在剧情往前走时才变日期。会读状态栏里的「Date: 9月4日」「Time: 07:25」，比论坛晚就对齐过去，比论坛早就不理（只进不退）；刷新时快进也不会跨过今天。')}`, seg('gen_speed', SPEEDS, String(g.speed)))
        + row('自动更新', seg('gen_refresh', REFRESH, g.refresh))
        + row(`刷新时快进${hint('如果有新动态则自动结算，没有则直接快进')}`, `<select class="text_pole stf-srow-sel" name="gen_skip">${SKIPS.map(([v, l]) => opt(v, String(g.skip), l)).join('')}</select>`)
        + swRow('关闭后继续更新', 'gen_bg', g.background), { tip: '所有论坛共用。' })
        + blk('active', '活跃', row('热闹程度', seg('gen_lively', LIVELY, g.lively ?? 1)) + row('私信多少', seg('gen_dms', DMS, g.dms ?? 1)), { tip: '所有论坛共用。' })
        + (f ? clockCard(f) : '');
}

function apiPane() {
    const g = config().gen;
    return apiFields() + chatModeCard() + blk('genopt', '生成选项', swRow('进帖子时自动生成', 'gen_auto', g.auto) + swRow('进论坛后预生成首页帖子', 'gen_prefetch', g.prefetch) + swRow('为新聊天自动创建论坛', 'gen_newchat', g.newChat)
        + swRow(`生成后核对分区${hint('帖子列表写完后，用一个很短的请求核对每个标题是不是放对了分区，放错的自动挪过去。多一次很便宜的调用。')}`, 'gen_verify', g.verify !== false), { fold: false });
}

const CHAT_MODES = [['off', '关闭'], ['hint', '小提示'], ['open', '直接打开']];
function chatModeCard() {
    return blk('chatmode', '正文联动', row(`正文里提到「刷论坛」时${hint('你发的消息里出现「刷论坛」「看一下论坛」「逛了会儿论坛」这类说法时：小提示＝这轮回复写完后弹一个提示，点了才打开；直接打开＝回复写完就打开论坛。只看你发的字，不经过模型。')}`, seg('gen_chatmode', CHAT_MODES, config().gen.chatMode ?? 'off')), { fold: false });
}

function dataPane() {
    return blk('backup', '论坛备份', `<div class="stf-set-pad stf-subtle">导出的是这座论坛的完整备份：帖子、回复、用户、私信、约定、委托，以及这座论坛自己的设置（规则、版块、分区、身份组、NPC、日历、挂的世界书）。导入会替换当前聊天的论坛。</div>
        <div class="stf-set-pad stf-btnrow"><button type="button" class="stf-btn" data-act="forum-import">${icon('file-import')}导入论坛</button><button type="button" class="stf-btn" data-act="export">${icon('file-export')}导出论坛</button><input type="file" class="stf-forum-file" accept=".json,application/json" hidden></div>`)
        + blk('lib', '预设库', `<div class="stf-set-pad stf-subtle">预设是建论坛的蓝图，不含帖子和用户。一套预设包括：排版、身份组、版块、分区（含「这个分区怎么写」）、功能开关、论坛内容生成规则、酒馆预设导入的条目、NPC、日历。所有论坛共用；套用到已经建好的论坛会替换版块。</div><div class="stf-set-pad">${seLib()}</div>`)
        + blk('rebuild', '重新生成论坛', row('换掉帖子、用户、私信，按现在的设置重新建', `<button type="button" class="stf-btn" data-act="rebuild">${icon('rotate')}重新生成</button>`))
        + blk('danger', '删除论坛', row('<b class="stf-set-danger">删掉这个聊天的论坛</b>', `<button type="button" class="stf-btn stf-btn-danger" data-act="forum-delete">${icon('trash-can', 'fa-regular')}删除</button>`), { cls: ' stf-set-dz' });
}

function settingsView(app) {
    const f = app.f, r = app.route;
    const p = f.profile, n = names(f);
    const tab = TAB_IDS.includes(r.tab) ? r.tab : 'prompt';
    return `
<form class="stf-set" data-form="settings">
  <nav class="stf-set-nav" aria-label="设定分类">${nav(tab)}</nav>
  <div class="stf-set-main">
    ${pane('prompt', tab, '预设', presetPane(f))}
    ${pane('api', tab, '生成接口', apiPane())}
    ${pane('profile', tab, '论坛资料', profilePane(p, f))}
    ${pane('memory', tab, '论坛记忆', memoryPane(p, f))}
    ${pane('time', tab, '时间与活跃', timePane(f))}
    ${pane('look', tab, '外观', lookPane(f))}
    ${pane('data', tab, '数据', dataPane())}
    ${seHidden(stateOf(f))}
    <div class="stf-savebar" hidden><span class="stf-savebar-dot"></span><span>有未保存的改动</span><span class="grow"></span><button type="button" class="stf-btn stf-btn-sm" data-act="settings-reset">撤销</button><button class="stf-btn stf-btn-sm stf-btn-primary" type="submit">保存</button></div>
  </div>
</form>`;
}

/* 切分类不重绘：表单里别的分类改了还没保存的都留着 */
function showTab(form, id) {
    for (const b of form.querySelectorAll('.stf-set-tab')) {
        const on = b.dataset.tab === id;
        b.classList.toggle('on', on);
        if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    for (const s of form.querySelectorAll('.stf-set-pane')) s.hidden = s.dataset.pane !== id;
    // 手机上分类是横着滑的一排：选中的那个滑到看得见的地方
    form.querySelector('.stf-set-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/* 资料那块的小样跟着输入变；主色：点了自定义的色块就选上它 */
function wireProfile(form) {
    const pv = k => form.querySelector(`[data-pv="${k}"]`);
    const logo = form.querySelector('.stf-set-logo');
    form.addEventListener('input', e => {
        const t = e.target;
        if (['name', 'sub', 'slogan', 'domain'].includes(t.name)) pv(t.name).textContent = t.value;
        if (t.name === 'logo' || t.name === 'name') logo.textContent = form.logo.value || form.name.value[0] || '论';
        if (t.name === 'accent_custom') {
            const c = form.querySelector('input[name="accent_pick"][value="custom"]');
            c.checked = true;
            c.parentElement.style.setProperty('--sc', t.value);
        }
        if (t.name === 'accent_custom' || t.name === 'accent_pick') logo.style.setProperty('--ac', accentOf(form));
    });
}
const accentOf = form => {
    const v = form.querySelector('input[name="accent_pick"]:checked')?.value;
    return v === 'custom' || !v ? form.accent_custom.value : v;
};

/* 回传条目上的按钮：改完只重画回传那一块，表单里别的没保存的改动不动 */
function relayAct(app, el, fn) {
    const box = el.closest('.stf-relay'), wrap = el.closest('.stf-relay-wrap');
    if (!box || !app.f) return;
    const text = plain(box.querySelector('.stf-relay-text')?.value ?? '', 80).trim();
    fn(app.f, box.dataset.rid, text);
    flush();
    if (wrap) wrap.innerHTML = relayItems(app.f);
}

/* 自定义 CSS：选了文件就把内容填进文本框（还要点保存才生效） */
function wireCss(form) {
    const file = form.querySelector('.stf-css-file'), text = form.ui_css;
    if (!file || !text) return;
    file.addEventListener('change', async () => {
        const fl = file.files?.[0];
        if (!fl) return;
        try {
            text.value = await fl.text();
            text.dispatchEvent(new Event('input', { bubbles: true }));
            toastr.info(`已读入 ${fl.name}，点保存后生效`);
        } catch { toastr.error('读不了这个文件'); }
        file.value = '';
    });
}

/* 改版 r6：导入论坛（导出的完整备份）。替换当前聊天的论坛 */
function wireForumFile(app, form) {
    const inp = form.querySelector('.stf-forum-file');
    if (!inp) return;
    inp.addEventListener('change', async () => {
        const fl = inp.files?.[0];
        inp.value = '';
        if (!fl) return;
        let data;
        try { data = JSON.parse(await fl.text()); } catch { return app.toast('读不了这个文件', 'error'); }
        if (!data?.profile || !data?.accounts || !data?.threads || !data?.clock) return app.toast('这不是导出的论坛文件（如果是预设，请到「预设库」导入）', 'error');
        const c = ctx();
        const ok = await c.callGenericPopup(`用「${esc(data.profile.name ?? '导入的论坛')}」替换当前聊天的论坛？现在这座论坛的帖子、用户、私信都会被换掉，建议先导出备份。`, c.POPUP_TYPE.CONFIRM, '', { okButton: '替换', cancelButton: '取消' });
        if (ok !== c.POPUP_RESULT.AFFIRMATIVE) return;
        delete data.gen?.sample;
        data.schema ??= 1;
        setForum(app.chatId, data);
        flush();
        app.toast('已导入', 'success');
        app.reset({ v: 'home' });
    });
}

/* 改了什么才弹出底部的保存栏；改回原样就收起 */
const snapshot = form => [...form.elements].filter(e => e.name).map(e => `${e.name}=${e.type === 'checkbox' || e.type === 'radio' ? e.checked : e.value}`).join('\n');

function watchDirty(app, r, host) {
    const form = host.querySelector('[data-form="settings"]');
    const bar = form?.querySelector('.stf-savebar');
    if (!bar) return;
    const base = snapshot(form);
    const check = () => { bar.hidden = snapshot(form) === base; };
    form.addEventListener('input', check);
    form.addEventListener('change', check);
}

export const views = {
    // 世界书条目要异步读：填好了再记下原样，不然一填完就显示「有未保存的改动」
    settings: {
        render: settingsView, title: () => '论坛设定',
        after: (app, r, host) => {
            const form = host.querySelector('[data-form="settings"]');
            if (form) { wireBlk(form); wireForumFile(app, form); fillCal(host, app.f); wireProfile(form); wirePrompts(form); wireCss(form); wireStruct(form, { onLayout: v => { const r = form.querySelector(`input[name="ui_skin"][value="${v}"]`); if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); } } }); form.querySelector('.stf-set-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
            return fillWi(host, app.f.gen?.wi ?? null, { legacy: true }).then(() => watchDirty(app, r, host));
        },
    },
};

export const actions = {
    'submit:settings': (app, form) => {
        const v = n => form[n].value.trim();
        const p = app.f.profile;
        app.f.gen.wi = readWi(form, app.f.gen.wi ?? null);
        // 数据库开关换了：表格和世界书都从现在重新记
        if (form.db && !form.db.checked !== !!app.f.gen.dbOff) {
            app.f.gen.dbOff = !form.db.checked;
            delete app.f.gen.db;
            delete app.f.gen.wiSnap;
        }
        updateProfile(app.f, {
            name: v('name') || p.name, sub: v('sub'), slogan: v('slogan'), logo: v('logo'), domain: v('domain'), accent: accentOf(form),
        });
        // 改版：版块 · 分区 · 功能 · 身份组 · 规则 · 导入条目 · 这个论坛的风格
        const beforeSkin = app.f.ui?.skin ?? config().ui.skin;
        applyState(app.f, { ...readState(form), rules: form.pr_rules?.value ?? '', layout: v('ui_skin'), calendar: readCal(form, app.f.gen.calendar ?? []) });
        // 改版 r5：论坛时间。手动改了「论坛现在」就照它平移；只改了年份就挪到那一年
        if (form.clock_now) {
            const now0 = form.clock_now.dataset.orig, nowV = form.clock_now.value, yV = form.clock_year.value.trim();
            if (nowV && nowV !== now0) { calibrate(app.f, dtParse(nowV)); if (yV) app.f.gen.year = +yV; }
            else if (yV !== String(app.f.gen.year ?? '')) setYear(app.f, yV);
        }
        const before = { ...config().ui };
        saveConfig({
            ...readSettings(form),
            ui: { urlbar: form.ui_urlbar.checked, css: form.ui_css.value },
            gen: { auto: form.gen_auto.checked, prefetch: form.gen_prefetch.checked, newChat: form.gen_newchat.checked, speed: v('gen_speed') === 'follow' ? 'follow' : +v('gen_speed'), refresh: +v('gen_refresh'), skip: +v('gen_skip'), lively: +v('gen_lively') || 1, dms: +v('gen_dms') || 1, background: form.gen_bg.checked, chatMode: v('gen_chatmode') || 'off', verify: form.gen_verify.checked, relayDepth: +v('relay_depth') || 4, relayHead: form.relay_head.value },
        });
        applyCss();
        app.toast('已保存', 'success');
        app.back();
        const ui = config().ui;
        if ((app.f.ui?.skin ?? ui.skin) !== beforeSkin || ui.urlbar !== before.urlbar) app.reshell();
    },
    'settings-reset': app => app.rerender(),
    'clock-sb': (app, el) => {
        const f = app.f, sb = f.clock.sb, form = el.closest('form');
        if (!sb || !form?.clock_now) return;
        const y = sb.y ?? (+form.clock_year.value || storyYear(f)), n = new Date(f.clock.now);
        form.clock_now.value = dtVal(Date.UTC(y, sb.m - 1, sb.d, sb.h ?? n.getUTCHours(), sb.mi ?? n.getUTCMinutes()));
        form.clock_now.dispatchEvent(new Event('input', { bubbles: true }));
        app.toast('已填好，点保存生效');
    },
    'relay-ok': (app, el) => relayAct(app, el, (f, id, text) => {
        if (!text) return app.toast('概要是空的', 'warning');
        relaySet(f, id, { text, status: 'sent' });
        app.toast('已回传，下一轮正文就会带上', 'success');
    }),
    'relay-back': (app, el) => relayAct(app, el, (f, id) => { relaySet(f, id, { status: 'draft' }); app.toast('已撤回'); }),
    'relay-del': (app, el) => relayAct(app, el, (f, id) => relayDel(f, id)),
    'css-upload': (app, el) => el.closest('form')?.querySelector('.stf-css-file')?.click(),
    'css-export': (app, el) => {
        const t = el.closest('form')?.ui_css;
        if (!t?.value.trim()) return app.toast('CSS 是空的');
        download('论坛自定义.css', t.value);
    },
    'forum-import': (app, el) => el.closest('form')?.querySelector('.stf-forum-file')?.click(),
    'css-clear': (app, el) => {
        const t = el.closest('form')?.ui_css;
        if (!t) return;
        t.value = '';
        t.dispatchEvent(new Event('input', { bubbles: true }));
    },
    'set-tab': (app, el) => {
        app.route.tab = el.dataset.tab;
        showTab(el.closest('form'), el.dataset.tab);
        el.closest('.stf-main')?.scrollTo({ top: 0 });
    },
    rebuild: async app => {
        const c = ctx();
        const ok = await c.callGenericPopup('重新生成会替换现在的论坛：帖子、用户、私信都会换掉。', c.POPUP_TYPE.CONFIRM, '', { okButton: '继续', cancelButton: '取消' });
        if (ok) app.go({ v: 'build' });
    },
    'forum-delete': async app => {
        const c = ctx();
        const ok = await c.callGenericPopup('删除这个聊天的论坛？', c.POPUP_TYPE.CONFIRM, '', { okButton: '删除', cancelButton: '取消' });
        if (ok && clearForum(app.chatId)) app.reset({ v: 'build' });
    },
    export: app => {
        const blob = new Blob([JSON.stringify(app.f, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `forum-${app.f.profile.name}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
};
