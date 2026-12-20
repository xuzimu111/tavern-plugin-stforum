/* 委托大厅与风云榜（模块） */
import { acc, acceptTask, abandonTask, deliverTask, fameRank } from '../store.js';
import { chatAnchor } from '../gen/dates.js';
import { planTask } from '../gen/settle.js';
import { esc, deadline, avatar, userLink, badges, icon, empty, names } from '../ui.js';

const STATUS = { open: '可接', taken: '进行中', done: '已完成', expired: '已过期' };
const FILTERS = [['all', '全部'], ['open', '可接'], ['taken', '进行中'], ['closed', '已结束'], ['mine', '我接的']];

export function taskCard(f, k, { inThread = false, focus = false } = {}) {
    const now = f.clock.now;
    const issuer = acc(f, k.issuer), taker = k.takenBy ? acc(f, k.takenBy) : null;
    const mine = k.takenBy === f.me;
    const team = k.need > 1 ? `<span>${icon('users')}${k.applicants.length + 1}/${k.need} 人</span>` : '';
    const applied = k.need === 1 && k.applicants.length ? `<span>${icon('hand')}${k.applicants.length} 人留言</span>` : '';
    const sent = mine && k.status === 'taken' && k.mine?.delivered;
    let act = '';
    if (k.status === 'open') act = `<button class="stf-btn stf-btn-sm stf-btn-primary" data-act="task-accept" data-id="${esc(k.id)}">接取</button>`;
    else if (mine && k.status === 'taken' && !sent) act = `<button class="stf-btn stf-btn-sm" data-act="task-abandon" data-id="${esc(k.id)}">放弃</button><button class="stf-btn stf-btn-sm stf-btn-primary" data-act="task-deliver" data-id="${esc(k.id)}">交付</button>`;
    const label = sent ? '待确认' : mine && k.status === 'taken' ? '我接的' : mine && k.status === 'done' ? '我完成的' : STATUS[k.status];
    return `
<section class="stf-card stf-task stf-task-${k.status}${mine ? ' stf-task-mine' : ''}${focus ? ' stf-flash' : ''}" id="stf-k-${esc(k.id)}">
  <div class="stf-task-top"><span class="stf-rank stf-rank-${k.rank}">${k.rank}</span><span class="stf-task-title">${esc(k.title)}</span><span class="stf-task-status">${label}</span></div>
  <div class="stf-task-summary">${esc(k.summary)}</div>
  <div class="stf-task-meta">
    <span>${icon('location-dot')}${esc(k.location)}</span>
    <span>${icon('clock', 'fa-regular')}${deadline(k.deadline, now)}</span>
    <span>${icon('user', 'fa-regular')}${userLink(issuer)}</span>
    ${team}${applied}
    ${taker && !mine ? `<span>${icon('user-check')}${userLink(taker)} ${k.status === 'done' ? '完成' : '已接'}</span>` : ''}
  </div>
  <div class="stf-task-foot">
    <span class="stf-task-reward">${icon('coins')}${esc(k.reward)}</span>
    <span class="grow"></span>
    ${!inThread && k.thread ? `<button class="stf-btn stf-btn-sm" data-act="thread" data-id="${esc(k.thread)}">${icon('file-lines', 'fa-regular')}帖子</button>` : ''}
    ${act}
  </div>
</section>`;
}

function rankList(f, title, ico, rows, score) {
    return `
<section class="stf-card stf-rank-card">
  <h3 class="stf-card-title">${icon(ico)}${title}</h3>
  <ol class="stf-rank-list">${rows.map((a, i) => `
    <li data-act="user" data-id="${esc(a.id)}"><span class="stf-hot-no stf-hot-${i + 1}">${i + 1}</span>${avatar(a, 'md')}
      <div class="stf-rank-who"><span class="stf-rank-name">${esc(a.name)}</span><span class="stf-rank-badges">${badges(a)}</span></div>
      <span class="stf-rank-score">${score(a)}</span></li>`).join('')}</ol>
</section>`;
}

function tasksView(app, r) {
    const f = app.f;
    const n = names(f);
    const tabs = [['list', n.task], ...(f.profile.modules.ranking ? [['rank', n.rank]] : [])];
    const head = `<div class="stf-tabs">${tabs.map(([k, l]) => `<button class="${r.tab === k ? 'active' : ''}" data-act="ktab" data-t="${k}">${l}</button>`).join('')}</div>`;
    if (r.tab === 'rank') {
        const people = Object.values(f.accounts).filter(a => a.kind !== 'system' && a.kind !== 'official');
        const fame = fameRank(f).slice(0, 10);
        const done = people.filter(a => a.tasksDone > 0).sort((a, b) => b.tasksDone - a.tasksDone).slice(0, 10);
        return `<div class="stf-narrow">${head}<div class="stf-rank-grid">
  ${rankList(f, n.rank, 'crown', fame, a => a.fame)}
  ${f.profile.modules.tasks ? rankList(f, `本月${n.task}榜`, 'scroll', done, a => `${a.tasksDone} 单`) : ''}
</div></div>`;
    }
    const order = { open: 0, taken: 1, done: 2, expired: 3 };
    const pick = {
        all: () => true, open: k => k.status === 'open', taken: k => k.status === 'taken',
        closed: k => k.status === 'done' || k.status === 'expired', mine: k => k.takenBy === f.me,
    }[r.filter] ?? (() => true);
    const list = Object.values(f.tasks).filter(pick).sort((a, b) => order[a.status] - order[b.status] || a.deadline - b.deadline);
    return `
<div class="stf-narrow stf-tasks">
  ${head}
  <div class="stf-bar">
    <div class="stf-chips">${FILTERS.map(([k, l]) => `<button class="stf-chip-btn${r.filter === k ? ' active' : ''}" data-act="kfilter" data-f="${k}">${l}</button>`).join('')}</div>
    <button class="stf-btn" data-act="board" data-id="${esc(f.profile.boards.find(b => b.kind === 'task')?.id ?? 'tasks')}">${icon('list')}${n.task}大厅</button>
  </div>
  <div class="stf-task-grid">${list.map(k => taskCard(f, k, { focus: r.focus === k.id })).join('') || empty(`没有符合条件的${n.task}`, 'scroll')}</div>
</div>`;
}

export const views = {
    tasks: {
        render: tasksView, title: app => names(app.f).task,
        after: (app, r) => { if (r.focus) { app.scrollTo(`#stf-k-${r.focus}`); r.focus = null; } },
    },
};

export const actions = {
    ktab: (app, el) => app.replace({ tab: el.dataset.t }),
    kfilter: (app, el) => app.replace({ filter: el.dataset.f }),
    task: (app, el) => app.go({ v: 'tasks', tab: 'list', filter: 'all', focus: el.dataset.id }),
    rank: app => app.go({ v: 'tasks', tab: 'rank', filter: 'all' }),
    'task-accept': (app, el) => {
        const k = app.f.tasks[el.dataset.id];
        if (acceptTask(app.f, k.id)) { k.mine.anchor = chatAnchor(); planTask(app.f, k); app.toast(`已接取：${k.title}`, 'success'); app.wake(); }
        app.rerender();
    },
    'task-abandon': (app, el) => { abandonTask(app.f, el.dataset.id); app.rerender(); },
    'task-deliver': async (app, el) => {
        const k = app.f.tasks[el.dataset.id];
        const c = SillyTavern.getContext();
        const text = await c.callGenericPopup(`交付「${esc(k.title)}」`, c.POPUP_TYPE.INPUT, '', { rows: 4, okButton: '交付', cancelButton: '取消', onOpen: p => { p.mainInput.placeholder = '交付说明（可以不写）'; } });
        if (typeof text !== 'string' || app.f?.tasks[k.id] !== k) return;
        if (deliverTask(app.f, k.id, text.trim().slice(0, 500))) { planTask(app.f, k); app.toast('已交付，等对方确认', 'success'); app.wake(); }
        app.rerender();
    },
};
