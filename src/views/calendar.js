/* 日历编辑器（改版 r5）：放在「时间与活跃」下面，每个论坛一份。
 * 按月份分组，默认收起；点开一条改名字、类型、日期、提前几天、描述，可以删。可以新增、导入 GM 节日模板。
 * 编辑中的数据在 form._cal，存成隐藏的 cal_json（脏检查靠它），保存时写进 f.gen.calendar */
import { esc, icon, hint } from '../ui.js';
import { TYPES, normEntry, normCalendar, calStatus, whenText, startMonth, fromGm, weekName } from '../gen/calendar.js';
import { storyYear, fmtDate } from '../gen/clock.js';

const opts = (list, cur) => list.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(l)}</option>`).join('');
const MONTHS = Array.from({ length: 12 }, (_, i) => [i + 1, `${i + 1} 月`]);
const DAYS = Array.from({ length: 31 }, (_, i) => [i + 1, `${i + 1} 日`]);
const NTH = [[1, '第 1 个'], [2, '第 2 个'], [3, '第 3 个'], [4, '第 4 个'], [5, '第 5 个'], [-1, '最后一个']];
const WEEKS = [1, 2, 3, 4, 5, 6, 0].map(w => [w, weekName(w)]);
const sel = (k, list, cur) => `<select class="text_pole" data-cal="${k}">${opts(list, cur)}</select>`;
const num = (k, v, min, max) => `<input class="text_pole stf-cal-num" type="number" inputmode="numeric" data-cal="${k}" value="${esc(v)}" min="${min}" max="${max}">`;

export const calField = () => `<div class="stf-cal" data-cal-box>
  <div class="stf-cal-bar">
    <small class="stf-cal-n"></small>
    <span class="grow"></span>
    <button type="button" class="stf-btn stf-btn-sm" data-cal-act="import" title="可以导入本插件导出的日历，也可以导入 GM 节日模板">${icon('file-import')}导入日历</button>
    <button type="button" class="stf-btn stf-btn-sm" data-cal-act="export">${icon('file-export')}导出</button>
    <button type="button" class="stf-btn stf-btn-sm" data-cal-act="add">${icon('plus')}新增</button>
    <input type="file" accept=".json,application/json" hidden data-cal-file>
  </div>
  <div class="stf-cal-today"></div>
  <div class="stf-cal-list"></div>
  <input type="hidden" name="cal_json" value="">
</div>`;

function itemHtml(e, y, now, open) {
    const st = calStatus([e], now);
    const tag = st.active.length ? '<span class="stf-cal-tag stf-cal-now">进行中</span>' : st.soon.length ? `<span class="stf-cal-tag stf-cal-soon">${st.soon[0].days} 天后</span>` : '';
    const dates = e.type === 'day' ? `<div class="stf-cal-row">${sel('m', MONTHS, e.m)}${sel('d', DAYS, e.d)}</div>`
        : e.type === 'range' ? `<div class="stf-cal-row"><span>从</span>${sel('m', MONTHS, e.m)}${sel('d', DAYS, e.d)}</div><div class="stf-cal-row"><span>到</span>${sel('m2', MONTHS, e.m2)}${sel('d2', DAYS, e.d2)}</div>`
        : e.type === 'nth' ? `<div class="stf-cal-row">${sel('m', MONTHS, e.m)}${sel('n', NTH, e.n)}${sel('w', WEEKS, e.w)}</div><div class="stf-cal-row"><span>持续</span>${num('days', e.days, 1, 60)}<span>天</span></div>`
        : `<div class="stf-cal-row">${num('y', e.y, 1000, 9999)}<span>年</span>${sel('m', MONTHS, e.m)}${sel('d', DAYS, e.d)}</div><div class="stf-cal-row"><span>持续</span>${num('days', e.days, 1, 60)}<span>天</span></div>`;
    return `<details class="stf-cal-item" data-id="${esc(e.id)}"${open ? ' open' : ''}>
  <summary>${icon('chevron-right')}<b>${esc(e.name)}</b>${tag}<span class="grow"></span><small>${esc(whenText(e, y, true))}</small></summary>
  <div class="stf-cal-edit">
    <label class="stf-field"><span>名字</span><input class="text_pole" data-cal="name" value="${esc(e.name)}" maxlength="40"></label>
    <label class="stf-field"><span>类型</span>${sel('type', TYPES, e.type)}</label>
    <div class="stf-field"><span>日期${e.type === 'nth' ? `<small class="stf-subtle">　${esc(whenText(e, y))}</small>` : ''}</span>${dates}</div>
    <div class="stf-field"><span>提前几天算「快到了」${hint('这几天里，生成帖子时会告诉 AI 这个节日快到了，大家会开始讨论。0 就是不提前。')}</span><div class="stf-cal-row">${num('lead', e.lead, 0, 60)}<span>天</span></div></div>
    <label class="stf-field"><span>描述${hint('正在过这个节日时，这段话会带给 AI，写这个节日的气氛、大家会做什么。')}</span><textarea class="text_pole" data-cal="text" rows="3" maxlength="600">${esc(e.text)}</textarea></label>
    <div class="stf-cal-foot"><button type="button" class="stf-btn stf-btn-sm stf-btn-danger" data-cal-act="del">${icon('trash-can', 'fa-regular')}删除</button></div>
  </div>
</details>`;
}

function sync(box) {
    const h = box.querySelector('input[name="cal_json"]');
    const v = JSON.stringify(box._cal.list);
    if (h.value !== v) { h.value = v; h.dispatchEvent(new Event('input', { bubbles: true })); }
}

function render(box, openId = null) {
    const { f, list } = box._cal;
    const y = storyYear(f), now = f.clock.now;
    const open = new Set([...box.querySelectorAll('.stf-cal-item[open]')].map(d => d.dataset.id));
    if (openId) open.add(openId);
    const groups = new Map();
    for (const e of [...list].sort((a, b) => (startMonth(a, y) - startMonth(b, y)) || ((a.d ?? 0) - (b.d ?? 0)))) {
        const m = e.type === 'once' && e.y !== y ? 0 : startMonth(e, y);
        if (!groups.has(m)) groups.set(m, []);
        groups.get(m).push(e);
    }
    // 从这个月开始往后排，快到的在上面
    const cm = new Date(now).getUTCMonth() + 1, rank = m => m ? (m - cm + 12) % 12 : 99;
    const order = [...groups.keys()].sort((a, b) => rank(a) - rank(b));
    box.querySelector('.stf-cal-list').innerHTML = list.length
        ? order.map(m => `<div class="stf-cal-month">${m ? `${m} 月` : '别的年份的单次活动'}</div>${groups.get(m).map(e => itemHtml(e, y, now, open.has(e.id))).join('')}`).join('')
        : '<div class="stf-subtle stf-cal-empty">还没有节日。可以「导入日历」（本插件导出的日历或 GM 节日模板），也可以「新增」自己写。</div>';
    const { active, soon } = calStatus(list, now);
    box.querySelector('.stf-cal-today').innerHTML = `${icon('calendar-day')}<span>论坛今天 ${esc(fmtDate(now, { time: false }))}${active.length ? ` · 正在：${esc(active.map(x => x.e.name).join('、'))}` : ''}${soon.length ? ` · 快到了：${esc(soon.map(x => `${x.e.name}（${x.days} 天后）`).join('、'))}` : ''}${!active.length && !soon.length ? ' · 没有在过的节日' : ''}</span>`;
    box.querySelector('.stf-cal-n').textContent = list.length ? `${list.length} 个` : '';
    sync(box);
}

export function fillCal(host, f) {
    const box = host?.querySelector('[data-cal-box]');
    if (!box || !f) return;
    box._cal = { f, list: normCalendar(f.gen?.calendar) };
    render(box);
    if (box._wired) return;
    box._wired = true;
    const say = (t, k = 'info') => { try { toastr[k](t); } catch { /* */ } };
    box.addEventListener('click', e => {
        const b = e.target.closest('[data-cal-act]');
        if (!b) return;
        const act = b.dataset.calAct, st = box._cal;
        if (act === 'add') {
            const n = new Date(st.f.clock.now);
            const ent = normEntry({ name: '新节日', type: 'day', m: n.getUTCMonth() + 1, d: n.getUTCDate(), lead: 3 });
            st.list.push(ent);
            return render(box, ent.id);
        }
        if (act === 'import') return box.querySelector('[data-cal-file]').click();
        if (act === 'export') {
            const list = normCalendar(st.list);
            if (!list.length) return say('日历是空的');
            const blob = new Blob([JSON.stringify({ stforumCalendar: 1, list }, null, 2)], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob); a.download = '论坛日历.json'; a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 4000);
            return;
        }
        if (act === 'del') {
            e.preventDefault();
            const id = b.closest('.stf-cal-item')?.dataset.id;
            const ent = st.list.find(x => x.id === id);
            if (ent && confirm(`删除「${ent.name}」？`)) { st.list = st.list.filter(x => x !== ent); render(box); }
        }
    });
    const edit = e => {
        const k = e.target.dataset?.cal;
        if (!k) return;
        const item = e.target.closest('.stf-cal-item'), st = box._cal;
        const ent = st.list.find(x => x.id === item?.dataset.id);
        if (!ent) return;
        const v = e.target.value;
        const next = normEntry({ ...ent, [k]: ['name', 'text', 'type'].includes(k) ? v : +v });
        Object.assign(ent, next);
        // 改了类型、日期、名字：重画（顺序、显示的日期会变）；打字中的名字和描述等失焦再画
        if (e.type === 'change' && k !== 'text') render(box, ent.id);
        else sync(box);
    };
    box.addEventListener('input', edit);
    box.addEventListener('change', async e => {
        if (e.target.matches('[data-cal-file]')) {
            const fl = e.target.files?.[0];
            e.target.value = '';
            if (!fl) return;
            try {
                const raw = JSON.parse(await fl.text());
                const got = raw?.stforumCalendar ? normCalendar(raw.list ?? []) : Array.isArray(raw?.calendar) ? normCalendar(raw.calendar) : fromGm(raw), st = box._cal;
                const dup = got.filter(g => st.list.some(x => x.name === g.name));
                let over = false;
                if (dup.length) over = confirm(`有 ${dup.length} 个节日已经在日历里了（比如「${dup[0].name}」）。\n确定 = 用文件里的覆盖；取消 = 跳过它们，只加新的`);
                let add = 0, rep = 0;
                for (const g of got) {
                    const i = st.list.findIndex(x => x.name === g.name);
                    if (i < 0) { st.list.push(g); add++; } else if (over) { st.list[i] = { ...g, id: st.list[i].id }; rep++; }
                }
                render(box);
                say(`导入了 ${add} 个节日${rep ? `，覆盖了 ${rep} 个` : ''}`, 'success');
            } catch (err) { say(`导入失败：${err.message || err}`, 'error'); }
            return;
        }
        edit(e);
    });
}

export function readCal(form, prev) {
    const box = form.querySelector('[data-cal-box]');
    if (!box?._cal) return prev;
    return normCalendar(box._cal.list);
}
