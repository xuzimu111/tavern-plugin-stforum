/* 首页（帖子列表）与搜索。三种风格的列表行和首页布局各写一份 */
import { acc, board, listThreads, opOf, search, me, unread, statsOf, fameRank } from '../store.js';
import { esc, ago, stamp, num, avatar, tagChips, plain, icon, empty, badges, lvChip, prefixTag, names, hotMark } from '../ui.js';
import { liveBoards, liveSections, sectionOf, hotOf, hotSet, mask, groupName, moduleOn, moduleName, adsStale, adDay, threadVisible } from '../struct.js';
import { ask } from '../llm.js';
import { SYSTEM, forumContext } from '../gen/prompts.js';
import { touch, flush } from '../store.js';

const PAGE = 20;
const POSTS_PER_PAGE = 20;

export const boardTag = b => b ? `<span class="stf-btag" style="--bc:${esc(b.color ?? 'var(--stf-c1)')}" data-act="board" data-id="${esc(b.id)}">${esc(b.name)}</span>` : '';

const excerptOf = (f, t) => {
    const op = opOf(f, t);
    return t.pinned ? '' : op ? plain(op.text, 80) : t.excerpt;
};

/* 跟随主题：卡片行 */
/* 改版 r5：四种排版的列表都带分区标签、身份组，匿名区隐藏作者 */
const secMini = (f, t) => { const s = sectionOf(f, t); return s ? `<span class="stf-sectag stf-sectag-mini${s.anon ? ' stf-sectag-anon' : ''}">${esc(s.name)}</span>` : ''; };
const grpMini = (f, a) => (!a || a.anon || !a.group || !groupName(f, a.group)) ? '' : `<span class="stf-chip stf-chip-grp">${esc(groupName(f, a.group))}</span>`;

function rowTheme(f, t, showBoard) {
    const now = f.clock.now;
    const a = mask(f, t, acc(f, t.author)), last = mask(f, t, acc(f, t.last.by));
    const ex = excerptOf(f, t);
    const noReply = t.replies === 0;
    return `
<div class="stf-row${t.pinned ? ' stf-row-pinned' : ''}" data-act="thread" data-id="${esc(t.id)}">
  <div class="stf-row-main">
    <div class="stf-row-title">${tagChips(t)}<span class="stf-row-text">${esc(t.title)}</span></div>
    ${ex ? `<div class="stf-row-ex">${esc(ex)}</div>` : ''}
    <div class="stf-row-meta">
      <span class="stf-row-author" data-act="user" data-id="${esc(a.id)}">${avatar(a, 'xs')}<span>${esc(a.name)}</span></span>${grpMini(f, a)}
      <span>${ago(t.at, now)}</span>
      <span class="grow"></span>
      ${secMini(f, t)}${showBoard ? boardTag(board(f, t.board)) : ''}
      <span class="stf-row-mstat">${icon('comment', 'fa-regular')} ${num(t.replies)}</span>
    </div>
  </div>
  <div class="stf-row-side">
    <div class="stf-row-count${noReply ? ' stf-dim' : ''}">${icon('comment', 'fa-regular')}<b>${num(t.replies)}</b></div>
    <div class="stf-row-last">${noReply ? '暂无回复' : `${esc(last?.name ?? '')} · ${ago(t.last.at, now)}`}</div>
  </div>
</div>`;
}

/* 现代：头像 + 标题 + 回复数胶囊 */
function rowModern(f, t, showBoard) {
    const now = f.clock.now;
    const a = mask(f, t, acc(f, t.author)), last = mask(f, t, acc(f, t.last.by));
    const hot = t.replies >= 50;
    return `
<div class="stf-mrow${t.pinned ? ' stf-mrow-pinned' : ''}" data-act="thread" data-id="${esc(t.id)}">
  <span class="stf-mrow-av" data-act="user" data-id="${esc(a.id)}">${avatar(a, 'mrow')}</span>
  <div class="stf-mrow-main">
    <div class="stf-mrow-title">${t.pinned ? `<span class="stf-mpin" title="置顶">${icon('thumbtack')}</span>` : ''}${prefixTag(t)}<span class="stf-mrow-text">${esc(t.title)}</span>${hotMark(t)}${t.digest ? '<span class="stf-mdigest">精</span>' : ''}${t.locked ? `<span class="stf-mlock" title="已锁定">${icon('lock')}</span>` : ''}</div>
    <div class="stf-mrow-meta">
      <span class="stf-mrow-author" data-act="user" data-id="${esc(a.id)}">${esc(a.name)}</span>${grpMini(f, a)}<span>·</span><span>${ago(t.at, now)}</span>
      ${t.replies ? `<span class="stf-mrow-last"><span>·</span><span>最后回复 <b>${esc(last?.name ?? '')}</b> ${ago(t.last.at, now)}</span></span>` : ''}
    </div>
  </div>
  <div class="stf-mrow-side">
    <span class="stf-pill${t.replies ? hot ? ' stf-pill-hot' : '' : ' stf-pill-zero'}">${num(t.replies)}</span>
    ${secMini(f, t)}${showBoard ? boardTag(board(f, t.board)) : ''}
  </div>
</div>`;
}

/* 老式：表格行（标题 / 作者 / 回复·查看 / 最后发表） */
function rowClassic(f, t, showBoard) {
    const now = f.clock.now;
    const a = mask(f, t, acc(f, t.author)), last = mask(f, t, acc(f, t.last.by));
    const pages = Math.ceil((t.replies + 1) / POSTS_PER_PAGE);
    const pl = p => `<a data-act="thread" data-id="${esc(t.id)}" data-p="${p}">${p}</a>`;
    const pageLinks = pages > 1 ? `<span class="stf-cpages">[ ${pages <= 4 ? Array.from({ length: pages }, (_, i) => pl(i + 1)).join(' ') : `${pl(1)} ${pl(2)} … ${pl(pages)}`} ]</span>` : '';
    const ico = t.pinned ? 'thumbtack' : t.locked ? 'lock' : 'folder';
    return `
<div class="stf-crow${t.pinned ? ' stf-crow-pinned' : ''}${t.heat >= 80 ? ' stf-crow-hot' : ''}" data-act="thread" data-id="${esc(t.id)}">
  <span class="stf-crow-ico">${icon(ico, t.pinned || t.locked ? 'fa-solid' : 'fa-regular')}</span>
  <div class="stf-crow-title">
    ${secMini(f, t)}${prefixTag(t)}<a class="stf-crow-text">${esc(t.title)}</a>
    ${t.digest ? '<span class="stf-cbadge stf-cbadge-digest">精</span>' : ''}${t.heat >= 80 && !t.pinned ? '<span class="stf-cbadge stf-cbadge-hot">热</span>' : ''}
    ${pageLinks}
    <span class="grow"></span>
    ${showBoard ? boardTag(board(f, t.board)) : ''}
  </div>
  <div class="stf-crow-by"><a data-act="user" data-id="${esc(a.id)}">${esc(a.name)}</a>${grpMini(f, a)}<small>${stamp(t.at, now).split(' ')[0]}</small></div>
  <div class="stf-crow-num"><b class="${t.replies >= 50 ? 'stf-chot' : ''}">${t.replies}</b><small>${t.views}</small></div>
  <div class="stf-crow-last"><a data-act="user" data-id="${esc(last?.id ?? '')}">${esc(last?.name ?? '')}</a><small>${ago(t.last.at, now)}</small></div>
</div>`;
}

const CLASSIC_HEAD = '<div class="stf-chead"><span></span><span>标题</span><span>作者</span><span>回复 / 查看</span><span>最后发表</span></div>';

/* ===== 改版：校园墙 ===== */
const SEC_TONE = ['a', 'b', 'c', 'd'];
function secTone(f, t, s) {
    if (s.anon) return 'anon';
    if (/公告|通知|notice/i.test(s.name)) return 'notice';
    const b = f.profile.boards.find(x => x.id === t.board);
    const i = Math.max(0, (b?.sections ?? []).indexOf(s));
    return SEC_TONE[i % SEC_TONE.length];
}
/* 改版 r4b：排序和显示的时间对得上。最新发布显示发帖时间，最新回复显示最后回复时间 */
function rowCampus(f, t, hot, sort = 'new') {
    const now = f.clock.now;
    const a0 = acc(f, t.author), a = mask(f, t, a0);
    const sec = sectionOf(f, t);
    const grp = a && !a.anon && a0?.group ? groupName(f, a0.group) : '';
    return `
<div class="stf-mrow stf-cw-row${t.pinned ? ' stf-mrow-pinned' : ''}" data-act="thread" data-id="${esc(t.id)}">
  <span class="stf-cw-av"${a?.anon ? '' : ` data-act="user" data-id="${esc(a?.id ?? '')}"`}>${avatar(a, 'mrow')}${grp ? `<small class="stf-cw-grp">${esc(grp)}</small>` : ''}</span>
  <div class="stf-mrow-main">
    <div class="stf-mrow-title">${t.pinned ? `<span class="stf-mpin" title="置顶">${icon('thumbtack')}</span>` : ''}${prefixTag(t)}<span class="stf-mrow-text">${esc(t.title)}</span>${hot.has(t.id) ? '<span class="stf-cw-fire" title="上了热榜">🔥</span>' : ''}${t.locked ? `<span class="stf-mlock" title="已锁定">${icon('lock')}</span>` : ''}</div>
    <div class="stf-mrow-meta"><span class="stf-mrow-author">${esc(a?.name ?? '')}</span><span>·</span><span>${sort === 'reply' && t.last?.at && t.replies ? `${ago(t.last.at, now)}回复` : ago(t.at, now)}</span></div>
  </div>
  <div class="stf-mrow-side">
    <span class="stf-pill${t.replies ? t.replies >= 50 ? ' stf-pill-hot' : '' : ' stf-pill-zero'}">${num(t.replies)}</span>
    ${sec ? `<span class="stf-sectag stf-sectag-${secTone(f, t, sec)}">${esc(sec.name)}</span>` : ''}
  </div>
</div>`;
}

function hotBox(f, b, open) {
    const list = hotOf(f, b.id, 5);
    if (!list.length) return '';
    const shown = open ? list : list.slice(0, 2);
    return `
<section class="stf-box stf-cw-hot">
  <div class="stf-cw-hot-head"><b>${esc(b.name)} · ${esc(moduleName(f, 'hot'))}</b><span class="grow"></span>${list.length > 2 ? `<button class="stf-cw-more" data-act="cw-hot">${open ? '收起' : `展开 ${list.length} 条`}${icon(open ? 'chevron-up' : 'chevron-down')}</button>` : ''}</div>
  <ol class="stf-cw-hot-list">${shown.map((t, i) => `<li data-act="thread" data-id="${esc(t.id)}"><span class="stf-cw-no stf-cw-no-${i + 1}">${i + 1}</span><span class="stf-cw-hot-t">${esc(t.title)}</span>${icon('chevron-right')}</li>`).join('')}</ol>
</section>`;
}

function adsBox(f) {
    const items = f.ads?.items ?? [];
    if (!items.length) return '';
    return `
<section class="stf-cw-ads" aria-label="${esc(moduleName(f, 'ads'))}">
  <div class="stf-cw-ads-track">${items.map((x, i) => `<div class="stf-cw-ad stf-cw-ad-${i % 3}"><small class="stf-cw-ad-tag">${esc(moduleName(f, 'ads'))}</small><b>${esc(x.title)}</b><span>${esc(x.text)}</span>${x.note ? `<em>${esc(x.note)}</em>` : ''}</div>`).join('')}</div>
  ${items.length > 1 ? `<div class="stf-cw-ads-dots" aria-hidden="true">${items.map((_, i) => `<i${i ? '' : ' class="on"'}></i>`).join('')}</div>` : ''}
</section>`;
}

function homeCampus(app, r) {
    const f = app.f;
    const bs = liveBoards(f);
    if (!bs.length) return `<div class="stf-narrow">${empty('没有能看的版块。去「设定 → 版块 · 分区 · 功能」打开或添加版块', 'table-cells-large')}</div>`;
    const b = bs.find(x => x.id === r.board) ?? bs[0];
    r.board = b.id;
    const secs = liveSections(f, b);
    const sec = secs.find(x => x.id === r.sec) ?? null;
    if (!sec) r.sec = null;
    const sort = ['hot', 'reply'].includes(r.sort) ? r.sort : 'new';
    const hot = hotSet(f);
    const inB = Object.values(f.threads).filter(t => t.board === b.id && threadVisible(f, t) && (!sec || t.section === sec.id));
    const pinned = inB.filter(t => t.pinned).sort((x, y) => y.pinned - x.pinned || y.at - x.at);
    const key = sort === 'hot' ? t => (t.heat ?? 0) * 1e13 + t.replies * 1e9 + t.last.at : sort === 'reply' ? t => t.last?.at ?? t.at : t => t.at;
    const rest = inB.filter(t => !t.pinned).sort((x, y) => key(y) - key(x));
    const pages = Math.max(1, Math.ceil(rest.length / PAGE));
    const page = Math.min(Math.max(1, r.page || 1), pages);
    const rows = [...(page === 1 ? pinned : []), ...rest.slice((page - 1) * PAGE, page * PAGE)];
    const showHot = moduleOn(f, 'hot') && b.hot !== false;
    return `
<div class="stf-cw">
  ${showHot ? hotBox(f, b, !!r.hotOpen) : ''}
  ${moduleOn(f, 'ads') ? adsBox(f) : ''}
  <section class="stf-box stf-cw-main">
    <div class="stf-mtabs stf-cw-boards">${bs.map(x => `<button class="${x.id === b.id ? 'active' : ''}" data-act="cw-board" data-id="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div>
    <div class="stf-cw-secs">
      <div class="stf-cw-chips">${[{ id: '', name: '全部' }, ...secs].map(x => `<button class="${(r.sec ?? '') === x.id ? 'active' : ''}" data-act="cw-sec" data-id="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div>
      <button class="stf-cw-sort" data-act="cw-sort" title="切换排序：最新发布 → 最新回复 → 最热">${{ new: '最新发布', reply: '最新回复', hot: '最热' }[sort]}${icon('arrow-down-wide-short')}</button>
    </div>
    ${(sec?.desc || b.desc) ? `<div class="stf-cw-desc">${esc(sec?.desc || b.desc)}</div>` : ''}
    <div class="stf-mlist">${rows.map(t => rowCampus(f, t, hot, sort)).join('') || empty('这里还没有帖子', 'wind')}</div>
    ${pager(page, pages)}
  </section>
</div>`;
}

/* 广告位：论坛里每过一天换一批，模型按世界观编三条 */
let adsBusy = null;
function ensureAds(app) {
    const f = app.f;
    if (!f || app.preview || f.gen?.sample || !moduleOn(f, 'ads') || !adsStale(f) || adsBusy === f) return;
    adsBusy = f;
    const day = adDay(f);
    ask({
        system: SYSTEM, context: forumContext(f), role: 'thread', bare: true, retries: 1,
        prompt: '给这个论坛首页的横幅广告位写3条小广告。来自这个世界里的商家、社团、学校或镇上的活动、个人小生意，三条类型要不一样，要符合世界观和论坛的气质，像真的广告，有具体的卖点、价格或优惠，不要和用户的剧情扯上关系。\n每条一行，格式：标题｜广告内容｜时间地点或联系方式\n标题10字以内，要抓眼球；广告内容30到50字，写清楚卖什么、有什么好处；最后一栏15字以内，比如「周五 18:00 · 后门停车场」「私信 @老约翰」。只输出3行，不要编号，不要解释。',
        parse: text => {
            const items = String(text ?? '').split('\n').map(l => l.replace(/^[\s\d.、\-*#]+/, '').trim()).filter(l => /[｜|]/.test(l))
                .map(l => { const [t, x, ...rest] = l.split(/[｜|]/); return { title: plain(t, 14), text: plain(x ?? '', 70), note: plain(rest.join(' '), 24) }; }).filter(x => x.title && x.text).slice(0, 3);
            if (!items.length) throw new Error('没写出广告');
            return items;
        },
    }).then(items => {
        f.ads = { day, items };
        touch();
        flush();
        if (app.f === f && app.route?.v === 'home') app.rerender();
    }).catch(e => console.warn('[stforum] 写广告失败', e)).finally(() => { adsBusy = null; });
}

/* 帖子列表：首页、搜索、个人主页共用 */
export function threadList(app, items, { pinned = [], showBoard = true, flat = false, emptyText = '这里还没有帖子' } = {}) {
    const f = app.f, all0 = [...pinned, ...items];
    const none = empty(emptyText, 'wind');
    // 校园墙：只列看得到的帖子，行的样子和首页一样
    if (app.campus) { const hot = hotSet(f); return `<div class="stf-mlist${flat ? '' : ' stf-box'}">${all0.filter(t => threadVisible(f, t)).map(t => rowCampus(f, t, hot)).join('') || none}</div>`; }
    const all = all0.filter(t => threadVisible(f, t));
    if (app.skin === 'modern') return `<div class="stf-mlist${flat ? '' : ' stf-box'}">${all.map(t => rowModern(f, t, showBoard)).join('') || none}</div>`;
    if (app.skin === 'classic') return `<div class="stf-clist${flat ? '' : ' stf-cbox'}">${all.length ? CLASSIC_HEAD : ''}${all.map(t => rowClassic(f, t, showBoard)).join('') || none}</div>`;
    return `<section class="stf-card stf-list">${all.map(t => rowTheme(f, t, showBoard)).join('') || none}</section>`;
}

export function pager(page, pages, act = 'page') {
    if (pages <= 1) return '';
    const btn = (p, label, dis = false, cur = false) =>
        `<button class="stf-pg${cur ? ' active' : ''}" data-act="${act}" data-p="${p}" ${dis ? 'disabled' : ''}>${label}</button>`;
    const nums = [];
    for (let p = 1; p <= pages; p++) {
        if (p === 1 || p === pages || Math.abs(p - page) <= 2) nums.push(btn(p, p, false, p === page));
        else if (nums[nums.length - 1] !== '…') nums.push('…');
    }
    return `<div class="stf-pager">${btn(page - 1, icon('chevron-left'), page <= 1)}${nums.map(x => x === '…' ? '<span class="stf-pg-gap">…</span>' : x).join('')}${btn(page + 1, icon('chevron-right'), page >= pages)}</div>`;
}

function paged(f, r) {
    const lt = listThreads(f, r), pinned = lt.pinned.filter(t => threadVisible(f, t)), rest = lt.rest.filter(t => threadVisible(f, t));
    const pages = Math.max(1, Math.ceil(rest.length / PAGE));
    const page = Math.min(Math.max(1, r.page), pages);
    return { pinned: page === 1 ? pinned : [], rows: rest.slice((page - 1) * PAGE, page * PAGE), page, pages, total: rest.length + pinned.length };
}

const hotThreads = (f, n) => Object.values(f.threads).filter(t => !t.pinned && threadVisible(f, t)).sort((a, b) => b.heat - a.heat).slice(0, n);
const famous = (f, n) => fameRank(f).slice(0, n);
const openTasks = f => Object.values(f.tasks).filter(k => k.status === 'open');

/* —— 跟随主题 —— */
function sideTheme(f) {
    const p = f.profile;
    const open = openTasks(f);
    return `
<aside class="stf-side">
  <section class="stf-card stf-forum-card">
    <div class="stf-forum-id"><span class="stf-logo stf-logo-lg">${esc(p.logo || p.name[0])}</span><div><div class="stf-forum-name">${esc(p.name)}<small>${esc(p.sub ?? '')}</small></div><div class="stf-forum-slogan">${esc(p.slogan ?? '')}</div></div></div>
    <div class="stf-stats">
      <div><b>${num(p.stats.today)}</b><span>今日</span></div>
      <div><b>${num(p.stats.threads)}</b><span>主题</span></div>
      <div><b>${num(p.stats.members)}</b><span>会员</span></div>
      <div><b>${num(p.stats.online)}</b><span>在线</span></div>
    </div>
    <button class="stf-btn stf-btn-primary stf-btn-block" data-act="compose">${icon('pen')}发帖</button>
  </section>
  <section class="stf-card">
    <h3 class="stf-card-title">${icon('fire')}本周热议</h3>
    <ol class="stf-hot">${hotThreads(f, 6).map((t, i) => `<li data-act="thread" data-id="${esc(t.id)}"><span class="stf-hot-no stf-hot-${i + 1}">${i + 1}</span><span class="stf-hot-title">${esc(t.title)}</span><span class="stf-hot-n">${num(t.replies)}</span></li>`).join('')}</ol>
  </section>
  ${p.modules.ranking ? `
  <section class="stf-card">
    <h3 class="stf-card-title">${icon('crown')}${names(f).rank}<a class="stf-more" data-act="rank">全部</a></h3>
    <ol class="stf-rank-mini">${famous(f, 5).map((a, i) => `<li data-act="user" data-id="${esc(a.id)}"><span class="stf-hot-no stf-hot-${i + 1}">${i + 1}</span>${avatar(a, 'sm')}<span class="stf-rank-name">${esc(a.name)}</span><span class="stf-rank-score">${a.fame}</span></li>`).join('')}</ol>
  </section>` : ''}
  ${p.modules.tasks ? `
  <section class="stf-card">
    <h3 class="stf-card-title">${icon('scroll')}${names(f).task}<span class="stf-card-n">${open.length} 个可接</span><a class="stf-more" data-act="tab" data-to="tasks">全部</a></h3>
    <ul class="stf-task-mini">${open.slice(0, 3).map(k => `<li data-act="task" data-id="${esc(k.id)}"><span class="stf-rank stf-rank-${k.rank}">${k.rank}</span><span class="stf-task-mini-title">${esc(k.title)}</span><span class="stf-task-mini-reward">${esc(k.reward)}</span></li>`).join('')}</ul>
  </section>` : ''}
  <div class="stf-side-foot">${esc(p.name)} · ${new Date(p.founded).getUTCFullYear()} 年建站</div>
</aside>`;
}

function homeTheme(app, r) {
    const f = app.f;
    const { pinned, rows, page, pages } = paged(f, r);
    const b = r.board === 'all' ? null : board(f, r.board);
    const chips = [['all', '全部', 'border-all'], ...f.profile.boards.map(x => [x.id, x.name, x.icon])];
    const sorts = [['reply', '最新回复'], ['new', '最新发布'], ['hot', '热门'], ['digest', '精华']];
    return `
<div class="stf-home">
  <div class="stf-col">
    <div class="stf-chips stf-boards">${chips.map(([id, name, ico]) => `<button class="stf-chip-btn${r.board === id ? ' active' : ''}" data-act="board" data-id="${id}">${icon(ico)}${esc(name)}</button>`).join('')}</div>
    ${b ? `
    <section class="stf-card stf-board-head">
      <span class="stf-board-ico">${icon(b.icon)}</span>
      <div class="stf-board-info"><div class="stf-board-name">${esc(b.name)}</div><div class="stf-board-desc">${esc(b.desc)}</div></div>
      <div class="stf-board-mods">版主 ${b.mods.map(id => `<span data-act="user" data-id="${id}">${esc(acc(f, id)?.name ?? '')}</span>`).join('、') || '暂无'}</div>
    </section>` : ''}
    <div class="stf-bar">
      <div class="stf-seg">${sorts.map(([id, name]) => `<button class="${r.sort === id ? 'active' : ''}" data-act="sort" data-s="${id}">${name}</button>`).join('')}</div>
      <button class="stf-btn stf-btn-primary stf-compose-inline" data-act="compose">${icon('pen')}发帖</button>
    </div>
    ${threadList(app, rows, { pinned, showBoard: !b })}
    ${pager(page, pages)}
  </div>
  ${sideTheme(f)}
</div>`;
}

/* —— 现代 —— */
function sideModern(app) {
    const f = app.f, p = f.profile, m = me(f), ms = statsOf(f, m), u = unread(f);
    const open = openTasks(f);
    return `
<aside class="stf-mside">
  <section class="stf-box stf-mme">
    <div class="stf-mme-id" data-act="tab" data-to="me">${avatar(m, 'lg')}<div><div class="stf-mme-name">${esc(m.name)}</div><div class="stf-mme-badges">${badges(m)}</div></div></div>
    <div class="stf-mstats">
      <div><b>${num(ms.threads)}</b><span>主题</span></div>
      <div><b>${num(ms.posts)}</b><span>回复</span></div>
      <div><b>${num(ms.likes)}</b><span>获赞</span></div>
    </div>
    ${u.total ? `<a class="stf-mme-unread" data-act="tab" data-to="msgs">${u.total} 条未读提醒${icon('chevron-right')}</a>` : ''}
  </section>
  <section class="stf-box">
    <h3 class="stf-mside-title">今日热议</h3>
    <ol class="stf-mhot">${hotThreads(f, 6).map((t, i) => `<li data-act="thread" data-id="${esc(t.id)}"><span class="stf-mhot-no${i < 3 ? ' top' : ''}">${i + 1}</span><span class="stf-mhot-title">${esc(t.title)}</span></li>`).join('')}</ol>
  </section>
  ${p.modules.tasks ? `
  <section class="stf-box">
    <h3 class="stf-mside-title">${names(f).task}<small>${open.length} 个可接</small><a class="stf-more" data-act="tab" data-to="tasks">全部${icon('chevron-right')}</a></h3>
    <ul class="stf-task-mini">${open.slice(0, 3).map(k => `<li data-act="task" data-id="${esc(k.id)}"><span class="stf-rank stf-rank-${k.rank}">${k.rank}</span><span class="stf-task-mini-title">${esc(k.title)}</span><span class="stf-task-mini-reward">${esc(k.reward)}</span></li>`).join('')}</ul>
  </section>` : ''}
  ${p.modules.ranking ? `
  <section class="stf-box">
    <h3 class="stf-mside-title">${names(f).rank}<a class="stf-more" data-act="rank">全部${icon('chevron-right')}</a></h3>
    <ol class="stf-rank-mini">${famous(f, 5).map((a, i) => `<li data-act="user" data-id="${esc(a.id)}"><span class="stf-mhot-no${i < 3 ? ' top' : ''}">${i + 1}</span>${avatar(a, 'sm')}<span class="stf-rank-name">${esc(a.name)}</span><span class="stf-rank-score">${a.fame}</span></li>`).join('')}</ol>
  </section>` : ''}
  <section class="stf-box stf-mnums">
    <div>会员 <b>${num(p.stats.members)}</b></div><div>主题 <b>${num(p.stats.threads)}</b></div>
    <div>今日 <b>${num(p.stats.today)}</b></div><div>在线 <b>${num(p.stats.online)}</b></div>
  </section>
  <div class="stf-mfoot">© ${new Date(p.founded).getUTCFullYear()}–${new Date(f.clock.now).getUTCFullYear()} ${esc(p.name)}</div>
</aside>`;
}

function homeModern(app, r) {
    const f = app.f;
    const { pinned, rows, page, pages } = paged(f, r);
    const b = r.board === 'all' ? null : board(f, r.board);
    const digest = r.sort === 'digest';
    const tabs = [['all', '全部'], ...f.profile.boards.map(x => [x.id, x.name])];
    const sorts = [['reply', '最新回复'], ['new', '最新发布'], ['hot', '热门']];
    return `
<div class="stf-mhome">
  <section class="stf-box stf-mmain">
    <div class="stf-mtabs">
      ${tabs.map(([id, name]) => `<button class="${r.board === id && !digest ? 'active' : ''}" data-act="board" data-id="${id}">${esc(name)}</button>`).join('')}
      <button class="${digest ? 'active' : ''}" data-act="sort" data-s="digest">精华</button>
    </div>
    ${b ? `<div class="stf-mboard">${boardTag(b)}<span>${esc(b.desc)}</span><span class="grow"></span><span class="stf-mboard-mods">版主 ${b.mods.map(id => `<a data-act="user" data-id="${id}">${esc(acc(f, id)?.name ?? '')}</a>`).join('、') || '暂无'}</span></div>` : ''}
    <div class="stf-msort">
      ${sorts.map(([id, name]) => `<button class="${r.sort === id ? 'active' : ''}" data-act="sort" data-s="${id}">${name}</button>`).join('')}
      <span class="grow"></span>
      <button class="stf-btn stf-btn-primary stf-btn-sm" data-act="compose">${icon('plus')}发帖</button>
    </div>
    ${threadList(app, rows, { pinned, showBoard: !b, flat: true })}
    ${pager(page, pages)}
  </section>
  ${sideModern(app)}
</div>`;
}

/* —— 老式 —— */
function crumbs(f, parts) {
    return `<div class="stf-ccrumbs"><a data-act="tab" data-to="home">${esc(f.profile.name)}</a>${parts.map(x => ` › ${x}`).join('')}</div>`;
}

function homeClassic(app, r) {
    const f = app.f, p = f.profile, now = f.clock.now;
    const { pinned, rows, page, pages, total } = paged(f, r);
    const b = r.board === 'all' ? null : board(f, r.board);
    const sorts = [['reply', '全部主题'], ['new', '最新'], ['hot', '热门'], ['digest', '精华']];
    const notices = Object.values(f.threads).filter(t => t.pinned).sort((x, y) => y.pinned - x.pinned);
    const lastIn = id => Object.values(f.threads).filter(t => t.board === id).sort((x, y) => y.last.at - x.last.at)[0];
    const online = Object.values(f.accounts).filter(a => a.kind === 'resident' || a.kind === 'staff').sort((x, y) => (y.fame + y.stats.posts / 100) - (x.fame + x.stats.posts / 100)).slice(0, 10);
    return `
<div class="stf-chome">
  ${crumbs(f, b ? [`<a data-act="board" data-id="all">论坛</a>`, esc(b.name)] : ['论坛'])}
  ${!b && notices.length ? `<div class="stf-cnotice">${icon('bullhorn')}<b>公告</b>${notices.map(t => `<a data-act="thread" data-id="${esc(t.id)}">${esc(t.title)}</a>`).join('<span>·</span>')}</div>` : ''}
  ${!b && page === 1 ? `
  <section class="stf-cbox">
    <div class="stf-cbox-head">版块<span class="grow"></span><small>版主: ${[...new Set(p.boards.flatMap(x => x.mods))].map(id => esc(acc(f, id)?.name ?? '')).join('　')}</small></div>
    <div class="stf-cboards">${p.boards.map(x => {
        const lt = lastIn(x.id);
        return `
      <div class="stf-cboard">
        <span class="stf-cboard-ico" style="--bc:${esc(x.color ?? 'var(--stf-c1)')}">${icon(x.icon)}</span>
        <div class="stf-cboard-info">
          <div><a class="stf-cboard-name" data-act="board" data-id="${esc(x.id)}">${esc(x.name)}</a>${x.stats?.today ? ` <span class="stf-ctoday">(今日: ${x.stats.today})</span>` : ''}</div>
          <div class="stf-cboard-desc">${esc(x.desc)}</div>
          <div class="stf-cboard-desc">主题: ${num(x.stats?.threads ?? 0)}, 帖数: ${num(x.stats?.posts ?? 0)}${lt ? `　最后发表: <a data-act="thread" data-id="${esc(lt.id)}">${ago(lt.last.at, now)}</a>` : ''}</div>
        </div>
      </div>`;
    }).join('')}</div>
  </section>` : ''}
  ${b ? `
  <section class="stf-cbox stf-cboard-head">
    <span class="stf-cboard-ico" style="--bc:${esc(b.color ?? 'var(--stf-c1)')}">${icon(b.icon)}</span>
    <div class="stf-cboard-info"><div class="stf-cboard-name">${esc(b.name)}</div><div class="stf-cboard-desc">${esc(b.desc)}</div><div class="stf-cboard-desc">今日: <span class="stf-ctoday">${b.stats?.today ?? 0}</span>　主题: ${num(b.stats?.threads ?? 0)}　版主: ${b.mods.map(id => `<a data-act="user" data-id="${id}">${esc(acc(f, id)?.name ?? '')}</a>`).join(' ')}</div></div>
  </section>` : ''}
  <section class="stf-cbox">
    <div class="stf-ctabs">
      ${sorts.map(([id, name]) => `<button class="${r.sort === id ? 'active' : ''}" data-act="sort" data-s="${id}">${name}</button>`).join('')}
      <span class="grow"></span>
      <button class="stf-cbtn" data-act="compose">发帖</button>
    </div>
    ${threadList(app, rows, { pinned, showBoard: !b, flat: true })}
    <div class="stf-cpager">${pager(page, pages)}<span class="grow"></span><small>共 ${total} 个主题</small></div>
  </section>
  <section class="stf-cbox stf-conline">
    <div><b>在线会员</b>　当前在线 ${num(p.stats.online)} 人（会员 ${Math.round(p.stats.online * 0.15)} 人，游客 ${p.stats.online - Math.round(p.stats.online * 0.15)} 人）</div>
    <div>${online.map(a => `<a data-act="user" data-id="${esc(a.id)}">${esc(a.name)}</a>`).join('　')}　……</div>
  </section>
  <div class="stf-cfoot">© ${new Date(p.founded).getUTCFullYear()}–${new Date(now).getUTCFullYear()} ${esc(p.name)}${p.sub ? ` · ${esc(p.sub)}` : ''}<span class="grow"></span>${esc(p.domain ?? '')}</div>
</div>`;
}

const HOMES = { theme: homeTheme, modern: homeModern, classic: homeClassic };

function searchView(app, r) {
    const f = app.f;
    const hits = r.q ? search(f, r.q) : [];
    return `
<div class="stf-narrow">
  <form class="stf-search-page" data-form="search"><i class="fa-solid fa-magnifying-glass"></i><input class="text_pole" type="search" name="q" value="${esc(r.q ?? '')}" placeholder="搜索帖子" autocomplete="off"><button class="stf-btn stf-btn-primary">搜索</button></form>
  ${r.q ? `<div class="stf-subtle">找到 ${hits.length} 个帖子</div>${threadList(app, hits, { emptyText: '没有找到相关帖子' })}` : ''}
</div>`;
}

export const views = {
    home: {
        render: (app, r) => app.campus ? homeCampus(app, r) : (HOMES[app.skin] ?? homeModern)(app, r),
        title: (app, r) => app.campus ? app.f.profile.name : r.board === 'all' ? app.f.profile.name : board(app.f, r.board)?.name,
        after: app => { if (app.campus) ensureAds(app); },
    },
    search: {
        render: searchView, title: () => '搜索',
        after: (app, r, el) => { if (!r.q) el.querySelector('input[name=q]')?.focus(); },
    },
};

export const actions = {
    board: (app, el) => {
        const id = el.dataset.id;
        if (app.route.v === 'home') app.replace({ board: id, page: 1, sort: app.route.sort === 'digest' ? 'reply' : app.route.sort });
        else app.go({ v: 'home', board: id, sort: 'reply', page: 1 });
    },
    sort: (app, el) => app.replace({ sort: el.dataset.s, page: 1 }),
    'cw-board': (app, el) => app.replace({ board: el.dataset.id, sec: null, page: 1, hotOpen: false }),
    'cw-sec': (app, el) => app.replace({ sec: el.dataset.id || null, page: 1 }),
    'cw-sort': app => app.replace({ sort: { new: 'reply', reply: 'hot', hot: 'new' }[['hot', 'reply'].includes(app.route.sort) ? app.route.sort : 'new'], page: 1 }),
    'cw-hot': app => app.replace({ hotOpen: !app.route.hotOpen }),
    page: (app, el) => app.replace({ page: Number(el.dataset.p) }),
    thread: (app, el) => app.go({ v: 'thread', id: el.dataset.id, page: Number(el.dataset.p) || 1 }),
};
