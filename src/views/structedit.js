/* ===== 改版新增：版块 · 分区 · 功能 / 身份组 / 导入条目 的编辑器 =====
 * 建站页和设定页共用。整份状态挂在表单上（form._se），每次改动写进隐藏的 struct_json，
 * 表单的「有未保存的改动」靠它判断；保存时读这一份。编辑器里的输入框都不带 name，不参与表单本身 */
import { esc, icon, hint } from '../ui.js';
import { normalize, newId, MODULES, parseEvents, GUIDE_MAX } from '../struct.js';
import { config, saveConfig } from '../config.js';
import { fromCurrent, fromFile, tokens } from '../stimport.js';

const ctx = () => SillyTavern.getContext();
const CAT = { ok: ['可用', 'ok'], warn: ['建议看看', 'warn'], bad: ['不建议', 'bad'] };

const getAt = (o, path) => path.split('.').reduce((x, k) => x?.[k], o);
function setAt(o, path, v) {
    const ks = path.split('.');
    const last = ks.pop();
    const t = ks.reduce((x, k) => x?.[k], o);
    if (t) t[last] = v;
}

/* ---------- 各块的 HTML ---------- */
function chips(st, path, list, { inherit = false } = {}) {
    if (!st.groups.length) return '';
    const cur = Array.isArray(list) ? list : null;
    const own = cur !== null;
    const btn = g => `<button type="button" class="stf-se-chip${own && cur.includes(g.id) ? ' on' : ''}" data-se-act="perm" data-path="${path}" data-g="${esc(g.id)}"${inherit && !own ? ' disabled' : ''}>${esc(g.name)}</button>`;
    const allOn = own && !cur.length;
    return `<div class="stf-se-perm">${inherit ? `<button type="button" class="stf-se-chip stf-se-inh${own ? '' : ' on'}" data-se-act="perm-own" data-path="${path}">${own ? '自定义' : '跟随版块'}</button>` : ''}${inherit && !own ? '' : `${st.groups.map(btn).join('')}${allOn ? '<small class="stf-se-all">都不选＝所有人</small>' : ''}`}</div>`;
}
const permRow = (label, html) => html ? `<div class="stf-se-prow"><span>${label}</span>${html}</div>` : '';

function noGroupNote(st) {
    return !st.groups.length ? `<div class="stf-se-note">${icon('circle-info')}在「身份组」里添加身份组后，这里才能设置谁能看、谁能发。</div>` : '';
}

/* 改版 r6：版块、分区、功能拆成三块 */
function boardsHtml(st) {
    const boards = st.boards.map((b, i) => `
    <div class="stf-se-board${b.off ? ' off' : ''}">
      <div class="stf-se-row">
        <input class="text_pole stf-se-name" data-se-f="boards.${i}.name" value="${esc(b.name)}" placeholder="版块名" maxlength="16">
        <label class="stf-se-tog"><input type="checkbox" data-se-f="boards.${i}.off" data-se-type="on"${b.off ? '' : ' checked'}><span>开</span></label>
        <button type="button" class="stf-ibtn stf-ibtn-sm" data-se-act="del-board" data-i="${i}" title="删除版块">${icon('trash-can', 'fa-regular')}</button>
      </div>
      <input class="text_pole stf-se-desc" data-se-f="boards.${i}.desc" value="${esc(b.desc)}" placeholder="一句话说明（页面显示，AI 也会读）" maxlength="80">
      ${permRow('可看', chips(st, `boards.${i}.view`, b.view))}
      ${permRow('可发', chips(st, `boards.${i}.post`, b.post))}
      <label class="stf-se-tog stf-se-hot"><input type="checkbox" data-se-f="boards.${i}.hot" data-se-type="bool"${b.hot !== false ? ' checked' : ''}><span>这个版块显示热榜</span></label>
    </div>`).join('');
    return `${noGroupNote(st)}
    ${st.boards.length ? '' : '<div class="stf-subtle stf-se-pad">还没有版块。不填就让 AI 按世界书自己想。</div>'}
    ${boards}
    <button type="button" class="stf-btn stf-btn-sm" data-se-act="add-board">${icon('plus')}添加版块</button>`;
}

function sectionsHtml(st) {
    if (!st.boards.length) return '<div class="stf-subtle stf-se-pad">先在「版块」里添加版块，再给它加分区。</div>';
    return noGroupNote(st) + st.boards.map((b, i) => `
    <div class="stf-se-secs">
      <div class="stf-se-sub">${esc(b.name || '未命名版块')}<small>${b.sections.length} 个分区</small></div>
      ${b.sections.map((s, j) => `
      <div class="stf-se-sec${s.off ? ' off' : ''}">
        <div class="stf-se-row">
          <input class="text_pole stf-se-name" data-se-f="boards.${i}.sections.${j}.name" value="${esc(s.name)}" placeholder="分区名" maxlength="12">
          <label class="stf-se-tog"><input type="checkbox" data-se-f="boards.${i}.sections.${j}.anon" data-se-type="bool"${s.anon ? ' checked' : ''}><span>匿名</span></label>
          <label class="stf-se-tog"><input type="checkbox" data-se-f="boards.${i}.sections.${j}.off" data-se-type="on"${s.off ? '' : ' checked'}><span>开</span></label>
          <button type="button" class="stf-ibtn stf-ibtn-sm" data-se-act="del-sec" data-i="${i}" data-j="${j}" title="删除分区">${icon('xmark')}</button>
        </div>
        <input class="text_pole stf-se-desc" data-se-f="boards.${i}.sections.${j}.desc" value="${esc(s.desc)}" placeholder="一句话说明（页面上显示）" maxlength="80">
        <details class="stf-se-guide"${s.guide ? ' open' : ''}><summary>${icon('chevron-right')}这个分区怎么写<small class="stf-se-gcount">${s.guide ? `约 ${tokens(s.guide)} token` : '可选'}</small></summary>
          <textarea class="text_pole" data-se-f="boards.${i}.sections.${j}.guide" rows="4" maxlength="${GUIDE_MAX}" placeholder="口吻、帖子长短、回复区的气氛、这里不会出现什么，也可以写几个例子。只在生成这个分区的帖子时带上。">${esc(s.guide ?? '')}</textarea>
        </details>
        ${permRow('可看', chips(st, `boards.${i}.sections.${j}.view`, s.view, { inherit: true }))}
        ${permRow('可发', chips(st, `boards.${i}.sections.${j}.post`, s.post, { inherit: true }))}
      </div>`).join('')}
      <button type="button" class="stf-btn stf-btn-sm" data-se-act="add-sec" data-i="${i}">${icon('plus')}给「${esc(b.name || '版块')}」添加分区</button>
    </div>`).join('');
}

function modulesHtml(st) {
    return `<div class="stf-subtle stf-se-pad">代码自带的功能，只能开关、改名、设定谁能看。关掉只是藏起来，内容不删。</div>
    ${MODULES.map(([k]) => { const m = st.modules[k]; return `
    <div class="stf-se-mod">
      <div class="stf-se-row">
        <input class="text_pole stf-se-name" data-se-f="modules.${k}.name" value="${esc(m.name)}" maxlength="8">
        <label class="stf-se-tog"><input type="checkbox" data-se-f="modules.${k}.on" data-se-type="bool"${m.on ? ' checked' : ''}><span>开</span></label>
      </div>
      ${permRow('可看', chips(st, `modules.${k}.view`, m.view))}
    </div>`; }).join('')}`;
}

/* 改版 r6：身份组 + 成员（我、角色卡里的角色、自己捏的 NPC） */
const FREQ = [['high', '常发帖'], ['mid', '偶尔'], ['low', '潜水']];
const grpSel = (st, attrs, cur) => `<select class="text_pole stf-se-gsel" ${attrs}><option value="">不分组</option>${st.groups.map(g => `<option value="${esc(g.id)}"${g.id === cur ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select>`;
function groupsHtml(st) {
    const groups = `
    <div class="stf-se-cap">身份组<small>${st.groups.length} 个</small></div>
    ${st.groups.map((g, i) => `
    <div class="stf-se-row stf-se-grp">
      <input class="text_pole stf-se-name" data-se-f="groups.${i}.name" value="${esc(g.name)}" placeholder="身份组名" maxlength="16">
      <button type="button" class="stf-ibtn stf-ibtn-sm" data-se-act="del-group" data-i="${i}" title="删除">${icon('trash-can', 'fa-regular')}</button>
    </div>`).join('') || '<div class="stf-subtle stf-se-pad">还没有身份组。留空＝不分组，大家都能在所有地方发言。</div>'}
    <button type="button" class="stf-btn stf-btn-sm" data-se-act="add-group">${icon('plus')}添加身份组</button>`;
    const chars = Object.keys(st.charGroups ?? {});
    const members = `
    <div class="stf-se-cap">成员<small>其他路人由 AI 自己分组</small></div>
    <div class="stf-se-row stf-se-mem"><span class="stf-se-mtag stf-se-mtag-me">我</span><span class="stf-se-mname">我自己</span>${grpSel(st, 'data-se-act="me-group"', st.myGroup)}</div>
    ${chars.map(n => `<div class="stf-se-row stf-se-mem"><span class="stf-se-mtag stf-se-mtag-char">角色</span><span class="stf-se-mname">${esc(n)}</span>${grpSel(st, `data-se-act="char-group" data-n="${esc(n)}"`, st.charGroups[n])}</div>`).join('')}
    ${st.npcs.map((p, i) => `
    <details class="stf-se-npc"${p._open ? ' open' : ''}>
      <summary class="stf-se-row stf-se-mem"><span class="stf-se-mtag stf-se-mtag-npc">NPC</span><span class="stf-se-mname">${esc(p.name || '未命名')}</span><small class="stf-se-mgrp">${esc(st.groups.find(g => g.id === p.group)?.name ?? '不分组')} · ${esc(FREQ.find(x => x[0] === p.freq)?.[1] ?? '偶尔')}</small></summary>
      <div class="stf-se-npcb">
        <label class="stf-field"><span>网名</span><input class="text_pole" data-se-f="npcs.${i}.name" value="${esc(p.name)}" maxlength="20" placeholder="在论坛上用的名字"></label>
        <label class="stf-field"><span>身份组</span>${grpSel(st, `data-se-f="npcs.${i}.group"`, p.group)}</label>
        <label class="stf-field"><span>真实身份${hint('他是谁、和谁什么关系。只给 AI 看，论坛里的人不知道。')}</span><textarea class="text_pole" data-se-f="npcs.${i}.real" rows="3" maxlength="600" placeholder="比如：圣约翰高三，橄榄球队四分卫，和 Harper 是邻居">${esc(p.real)}</textarea></label>
        <label class="stf-field"><span>说话风格</span><input class="text_pole" data-se-f="npcs.${i}.style" value="${esc(p.style)}" maxlength="120" placeholder="比如：全小写，爱用 lol，嘴硬"></label>
        <div class="stf-field"><span>活跃程度</span><div class="stf-se-row">${FREQ.map(([v, l]) => `<label class="stf-se-tog"><input type="radio" name="npcfreq_${esc(p.id)}" data-se-f="npcs.${i}.freq" value="${v}"${p.freq === v ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
        <div class="stf-se-npcfoot"><button type="button" class="stf-btn stf-btn-sm stf-btn-danger" data-se-act="del-npc" data-i="${i}">${icon('trash-can', 'fa-regular')}删除这个 NPC</button></div>
      </div>
    </details>`).join('')}
    <button type="button" class="stf-btn stf-btn-sm" data-se-act="add-npc">${icon('user-plus')}添加 NPC</button>`;
    return groups + members;
}

function stHtml(st) {
    const on = st.st.filter(e => e.on);
    const total = on.reduce((n, e) => n + tokens(e.content), 0);
    return `
    <div class="stf-se-row stf-se-stbtns">
      <button type="button" class="stf-btn stf-btn-sm" data-se-act="st-current">${icon('feather')}读取当前酒馆预设</button>
      <button type="button" class="stf-btn stf-btn-sm" data-se-act="st-file">${icon('file-import')}上传预设文件</button>
      ${st.st.length ? `<button type="button" class="stf-btn stf-btn-sm" data-se-act="st-export">${icon('file-export')}导出</button><button type="button" class="stf-btn stf-btn-sm" data-se-act="st-clear">${icon('eraser')}清空</button>` : ''}
      <input type="file" class="stf-se-stfile" accept=".json,application/json" hidden>
    </div>
    ${st.st.length ? `<div class="stf-se-sttotal">已勾选 ${on.length} / ${st.st.length} 条 · 约 ${total} token · 按住左边的 ≡ 上下拖动换顺序，顺序就是带给 AI 的顺序</div>` : '<div class="stf-subtle stf-se-pad">还没导入。导入后会存一份副本，改正文预设不会影响这里。</div>'}
    ${st.st.map((e, i) => `
    <div class="stf-se-st stf-se-st-${e.cat}" data-i="${i}">
      <div class="stf-se-row">
        <span class="stf-se-drag" data-drag="${i}" title="按住拖动换位置" aria-label="拖动">${icon('grip-lines')}</span>
        <label class="stf-se-tog"><input type="checkbox" data-se-f="st.${i}.on" data-se-type="bool"${e.on ? ' checked' : ''}></label>
        <span class="stf-se-stname">${esc(e.name)}</span>
        <span class="stf-se-cat stf-se-cat-${CAT[e.cat][1]}">${CAT[e.cat][0]}</span>
        <button type="button" class="stf-ibtn stf-ibtn-sm" data-se-act="st-dup" data-i="${i}" title="复制一条放在下面">${icon('clone', 'fa-regular')}</button>
        <button type="button" class="stf-ibtn stf-ibtn-sm" data-se-act="st-del" data-i="${i}" title="删掉这条">${icon('xmark')}</button>
      </div>
      <div class="stf-se-sttags">${e.tags.map(t => `<span>${esc(t)}</span>`).join('')}<small>约 ${tokens(e.content)} token</small></div>
      <details><summary>查看 / 修改内容</summary><textarea class="text_pole" rows="6" data-se-f="st.${i}.content">${esc(e.content)}</textarea></details>
    </div>`).join('')}`;
}

function libHtml() {
    const names = Object.keys(config().presets ?? {});
    return `
    <div class="stf-se-row stf-se-lib">
      <select class="text_pole stf-se-libsel">${names.length ? names.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('') : '<option value="">还没有保存的预设</option>'}</select>
      <button type="button" class="stf-btn stf-btn-sm" data-se-act="lib-apply"${names.length ? '' : ' disabled'}>${icon('check')}套用</button>
    </div>
    <div class="stf-se-row stf-se-lib">
      <button type="button" class="stf-btn stf-btn-sm" data-se-act="lib-save">${icon('floppy-disk', 'fa-regular')}另存为</button>
      <button type="button" class="stf-btn stf-btn-sm" data-se-act="lib-del"${names.length ? '' : ' disabled'}>${icon('trash-can', 'fa-regular')}删除</button>
      <button type="button" class="stf-btn stf-btn-sm" data-se-act="lib-import">${icon('file-import')}导入</button>
      <button type="button" class="stf-btn stf-btn-sm" data-se-act="lib-export">${icon('file-export')}导出</button>
      <input type="file" class="stf-se-libfile" accept=".json,application/json" hidden>
    </div>`;
}

/* 放进表单的几个容器 */
export const seBoards = () => '<div class="stf-se" data-se="boards"></div>';
export const seSections = () => '<div class="stf-se" data-se="sections"></div>';
export const seModules = () => '<div class="stf-se" data-se="modules"></div>';
export const seGroups = () => '<div class="stf-se" data-se="groups"></div>';
export const seSt = () => '<div class="stf-se" data-se="st"></div>';
export const seLib = () => '<div class="stf-se" data-se="lib"></div>';
export const seHidden = st => `<input type="hidden" name="struct_json" value="${esc(JSON.stringify(normalize(st)))}">`;
export const seRules = rules => `<label class="stf-field stf-se-rules"><span>论坛内容生成规则${hint('写整个论坛的风格和底线：语言、气质、实名和匿名的区别、不能出现的内容。每次生成都会整段带上，不限字数。不要写输出格式、思维链、字数要求。')}</span><textarea class="text_pole" name="pr_rules" rows="8" placeholder="留空就让 AI 按世界书自己判断">${esc(rules ?? '')}</textarea><small class="stf-se-count" data-count="rules"></small></label>`;
export const seRulesBox = rules => `<div class="stf-se-rules"><textarea class="text_pole" name="pr_rules" rows="10" placeholder="留空就让 AI 按世界书自己判断" aria-label="论坛内容生成规则">${esc(rules ?? '')}</textarea><small class="stf-se-count" data-count="rules"></small></div>`;
export const seEvents = events => `<label class="stf-field stf-se-rules stf-se-events"><span>事件库${hint('一行一个事件，开头挂标签：#分区名、#版块名、#版块名·分区名，或者 #全部，可以挂好几个。生成某个分区的帖子时，程序从对得上的事件里抽 3 条让 AI 挑一个写；抽过的会降低再被抽中的机会。没挂标签的行不算。只写分区名时，所有同名分区都能抽到。')}</span><textarea class="text_pole" name="pr_events" rows="10" spellcheck="false" placeholder="#匿名 有人在楼道捡到一封没署名的情书&#10;#约伴 周六去镇上二手书店，求搭子&#10;#约伴 #互助 谁有多的计算器借一下&#10;#圣约翰更衣室·球场 今天输了比赛，教练脸黑了一整节训练&#10;#全部 期中考试成绩出来了">${esc(events ?? '')}</textarea><small class="stf-se-count" data-count="events"></small></label>`;

/* ---------- 绑定 ---------- */
export function readState(form) {
    try { return normalize(JSON.parse(form.struct_json?.value || '{}')); } catch { return normalize({}); }
}

export function wireStruct(form, { onLayout = null } = {}) {
    if (!form || form._seWired) return;
    form._seWired = true;
    form._se = readState(form);
    const st = () => form._se;
    const HTML = { boards: boardsHtml, sections: sectionsHtml, modules: modulesHtml, groups: groupsHtml, st: stHtml, lib: libHtml };
    const paint = (which = Object.keys(HTML)) => {
        for (const w of which) {
            const host = form.querySelector(`[data-se="${w}"]`);
            if (!host) continue;
            // 重画时保留展开着的 NPC
            if (w === 'groups') host.querySelectorAll('.stf-se-npc').forEach((d, k) => { if (st().npcs[k]) st().npcs[k]._open = d.open; });
            host.innerHTML = HTML[w](st());
        }
    };
    const sync = () => {
        form.struct_json.value = JSON.stringify(st());
        form.struct_json.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const count = () => {
        const r = form.pr_rules, c = form.querySelector('[data-count="rules"]');
        if (r && c) c.textContent = r.value.trim() ? `约 ${tokens(r.value)} token · 每次生成都会带上` : '';
        const ev = form.pr_events, ce = form.querySelector('[data-count="events"]');
        if (ev && ce) {
            const lines = ev.value.split('\n').filter(x => x.trim()), n = parseEvents(ev.value).length, bad = lines.length - n;
            ce.textContent = lines.length ? `${n} 条事件${bad ? ` · ${bad} 行没挂标签，不算` : ''} · 每次只带抽中的` : '';
        }
    };
    form.pr_rules?.addEventListener('input', count);
    form.pr_events?.addEventListener('input', count);
    count();
    paint();
    wireStDrag(form, (a, b) => { const list = st().st; const [x] = list.splice(a, 1); list.splice(b, 0, x); paint(['st']); sync(); });

    form.addEventListener('input', e => {
        const el = e.target, path = el.dataset?.seF;
        if (!path) return;
        const type = el.dataset.seType;
        setAt(st(), path, type === 'bool' ? el.checked : type === 'on' ? !el.checked : el.value);
        // 改身份组名字：版块、分区、功能里的权限按钮和成员下拉跟着改名
        if (path.startsWith('groups.')) paint(['boards', 'sections', 'modules']);
        if (path.startsWith('boards.') && path.endsWith('.name') && !path.includes('sections')) paint(['sections']);
        if (path.startsWith('npcs.') && (el.tagName === 'SELECT' || el.type === 'radio')) paint(['groups']);
        if (path.startsWith('st.') && type) paint(['st']);
        if (type) el.closest('.stf-se-board, .stf-se-sec')?.classList.toggle('off', path.endsWith('.off') && !el.checked);
        if (/^npcs\.\d+\.name$/.test(path)) { const m = el.closest('.stf-se-npc')?.querySelector(':scope > summary .stf-se-mname'); if (m) m.textContent = el.value.trim() || '未命名'; }
        if (path.endsWith('.guide')) { const c = el.closest('.stf-se-guide')?.querySelector('.stf-se-gcount'); if (c) c.textContent = el.value.trim() ? `约 ${tokens(el.value)} token` : '可选'; }
        sync();
    });

    form.addEventListener('click', async e => {
        const el = e.target.closest('[data-se-act]');
        if (!el || !form.contains(el)) return;
        const a = el.dataset.seAct, s = st(), i = +el.dataset.i, j = +el.dataset.j;
        if (el.tagName === 'BUTTON') e.preventDefault();
        switch (a) {
            case 'add-board': s.boards.push({ id: newId('b'), name: `版块${s.boards.length + 1}`, desc: '', off: false, hot: true, view: [], post: [], sections: [] }); break;
            case 'del-board': s.boards.splice(i, 1); break;
            case 'add-sec': s.boards[i].sections.push({ id: newId('s'), name: `分区${s.boards[i].sections.length + 1}`, desc: '', guide: '', anon: false, off: false, view: null, post: null }); break;
            case 'del-sec': s.boards[i].sections.splice(j, 1); break;
            case 'add-group': s.groups.push({ id: newId('g'), name: `身份组${s.groups.length + 1}` }); break;
            case 'del-group': {
                const g = s.groups.splice(i, 1)[0];
                if (s.myGroup === g?.id) s.myGroup = null;
                const drop = l => (Array.isArray(l) ? l.filter(x => x !== g?.id) : l);
                for (const b of s.boards) { b.view = drop(b.view); b.post = drop(b.post); for (const c of b.sections) { c.view = drop(c.view); c.post = drop(c.post); } }
                for (const k of Object.keys(s.modules)) s.modules[k].view = drop(s.modules[k].view);
                break;
            }
            case 'me': s.myGroup = s.groups[i]?.id ?? null; break;
            case 'add-npc': s.npcs.push({ id: newId('n'), name: '', group: s.groups[0]?.id ?? null, real: '', style: '', freq: 'mid', _open: true }); break;
            case 'del-npc': {
                const p0 = s.npcs[i];
                const ok = await ctx().callGenericPopup(`删除 NPC「${p0?.name || '未命名'}」？已经发过的帖子会留着。`, ctx().POPUP_TYPE.CONFIRM, '', { okButton: '删除', cancelButton: '取消' });
                if (ok !== ctx().POPUP_RESULT.AFFIRMATIVE) return;
                s.npcs.splice(i, 1);
                break;
            }
            case 'st-dup': { const e0 = s.st[i]; if (e0) s.st.splice(i + 1, 0, { ...e0, name: `${e0.name}（副本）` }); break; }
            case 'st-export': {
                download(`论坛-酒馆预设条目.json`, { stforumSt: 1, entries: s.st });
                return;
            }
            case 'perm': {
                const path = el.dataset.path, g = el.dataset.g;
                const cur = getAt(s, path);
                const list = Array.isArray(cur) ? cur : [];
                setAt(s, path, list.includes(g) ? list.filter(x => x !== g) : [...list, g]);
                break;
            }
            case 'perm-own': { const path = el.dataset.path; setAt(s, path, Array.isArray(getAt(s, path)) ? null : []); break; }
            case 'st-current': {
                try {
                    const r = fromCurrent();
                    if (!r.entries.length) { toastr.info('当前酒馆预设里没有可用的条目'); return; }
                    mergeSt(s, r.entries);
                    toastr.success(`读入 ${r.entries.length} 条（${r.name || '当前预设'}），不建议用的已经取消勾选`);
                } catch (err) { toastr.error(String(err?.message ?? err)); return; }
                break;
            }
            case 'st-file': form.querySelector('.stf-se-stfile')?.click(); return;
            case 'st-clear': s.st = []; break;
            case 'st-del': s.st.splice(i, 1); break;
            case 'lib-apply': {
                const name = form.querySelector('.stf-se-libsel')?.value;
                const p = name && config().presets?.[name];
                if (!p) return;
                applyLoaded(form, normalize(p), onLayout);
                toastr.success(`已套用「${name}」，点保存后生效`);
                return;
            }
            case 'lib-save': {
                const name = String(await ctx().callGenericPopup('给这套预设起个名字', ctx().POPUP_TYPE.INPUT, form.querySelector('.stf-se-libsel')?.value || '') ?? '').trim();
                if (!name) return;
                saveConfig({ presets: { [name]: current(form) } });
                paint(['lib']);
                const sel = form.querySelector('.stf-se-libsel');
                if (sel) sel.value = name;
                toastr.success(`已保存「${name}」`);
                return;
            }
            case 'lib-del': {
                const name = form.querySelector('.stf-se-libsel')?.value;
                if (!name) return;
                const ok = await ctx().callGenericPopup(`删除预设「${name}」？`, ctx().POPUP_TYPE.CONFIRM, '', { okButton: '删除', cancelButton: '取消' });
                if (ok !== ctx().POPUP_RESULT.AFFIRMATIVE) return;
                delete config().presets[name];
                ctx().saveSettingsDebounced();
                paint(['lib']);
                return;
            }
            case 'lib-export': {
                const nm = form.querySelector('.stf-se-libsel')?.value || '论坛预设';
                download(`论坛预设-${nm.replace(/[\\/:*?"<>|]/g, '')}.json`, { stforumPreset: 1, name: nm, ...current(form) });
                return;
            }
            case 'lib-import': form.querySelector('.stf-se-libfile')?.click(); return;
            default: return;
        }
        paint();
        sync();
    });

    form.addEventListener('change', async e => {
        const el = e.target;
        if (el.matches('[data-se-act="me-group"]')) { st().myGroup = el.value || null; paint(['groups']); sync(); return; }
        if (el.matches('[data-se-act="char-group"]')) { st().charGroups[el.dataset.n] = el.value || null; sync(); return; }
        if (el.matches('.stf-se-stfile') && el.files?.[0]) {
            try {
                const raw = JSON.parse(await el.files[0].text());
                const r = raw?.stforumSt ? { entries: raw.entries ?? [] } : fromFile(raw);
                mergeSt(st(), r.entries);
                paint(['st']);
                sync();
                toastr.success(`读入 ${r.entries.length} 条，不建议用的已经取消勾选`);
            } catch (err) { toastr.error(`读不了这个文件：${err?.message ?? err}`); }
            el.value = '';
        }
        if (el.matches('.stf-se-libfile') && el.files?.[0]) {
            try {
                const raw = JSON.parse(await el.files[0].text());
                const p = normalize(raw);
                const name = String(raw.name || el.files[0].name.replace(/\.json$/i, '')).slice(0, 30);
                saveConfig({ presets: { [name]: { ...p } } });
                applyLoaded(form, p, onLayout);
                const sel = form.querySelector('.stf-se-libsel');
                if (sel) sel.value = name;
                toastr.success(`已导入并套用「${name}」，点保存后生效`);
            } catch (err) { toastr.error(`读不了这个文件：${err?.message ?? err}`); }
            el.value = '';
        }
    });

    function applyLoaded(f0, p, cb) {
        f0._se = p;
        if (f0.pr_rules) { f0.pr_rules.value = p.rules ?? ''; count(); f0.pr_rules.dispatchEvent(new Event('input', { bubbles: true })); }
        if (f0.pr_events) { f0.pr_events.value = p.events ?? ''; count(); f0.pr_events.dispatchEvent(new Event('input', { bubbles: true })); }
        if (p.layout) cb?.(p.layout);
        paint();
        sync();
    }
}

/* 编辑器里的状态 + 规则文本框 + 选中的排版，一起算「现在这套」 */
function current(form) {
    const s = normalize(form._se);
    s.rules = form.pr_rules?.value ?? s.rules;
    s.events = form.pr_events?.value ?? s.events;
    const lay = form.querySelector('input[name="ui_skin"]:checked, input[name="build_layout"]:checked')?.value;
    if (lay) s.layout = lay;
    return s;
}
export const currentState = current;

function mergeSt(s, entries) {
    const key = e => `${e.name}\n${e.content}`;
    const have = new Set(s.st.map(key));
    for (const e of entries) if (!have.has(key(e))) s.st.push(e);
}

export function download(name, obj) {
    const blob = new Blob([typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2)], { type: typeof obj === 'string' ? 'text/plain' : 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/* 酒馆预设条目：按住 ≡ 上下拖，松手换位置（手机、电脑都行） */
export function wireStDrag(form, onMove) {
    if (form._stDrag) return;
    form._stDrag = true;
    let from = -1, over = -1, ghost = null;
    const rowAt = y => [...form.querySelectorAll('.stf-se-st[data-i]')].find(r => { const b = r.getBoundingClientRect(); return y >= b.top && y <= b.bottom; });
    const clear = () => form.querySelectorAll('.stf-se-st.drop-before, .stf-se-st.drop-after, .stf-se-st.dragging').forEach(r => r.classList.remove('drop-before', 'drop-after', 'dragging'));
    form.addEventListener('pointerdown', e => {
        const h = e.target.closest('[data-drag]');
        if (!h) return;
        e.preventDefault();
        from = +h.dataset.drag;
        over = from;
        h.closest('.stf-se-st')?.classList.add('dragging');
        try { h.setPointerCapture(e.pointerId); } catch { /* */ }
        ghost = h;
    });
    form.addEventListener('pointermove', e => {
        if (from < 0) return;
        e.preventDefault();
        clear();
        form.querySelector(`.stf-se-st[data-i="${from}"]`)?.classList.add('dragging');
        const r = rowAt(e.clientY);
        if (!r) return;
        const b = r.getBoundingClientRect(), i = +r.dataset.i, after = e.clientY > b.top + b.height / 2;
        over = after ? i + 1 : i;
        r.classList.add(after ? 'drop-after' : 'drop-before');
        // 拖到边上自动滚
        const sc = form.closest('.stf-main');
        if (sc) { const sb = sc.getBoundingClientRect(); if (e.clientY < sb.top + 40) sc.scrollBy(0, -12); else if (e.clientY > sb.bottom - 40) sc.scrollBy(0, 12); }
    }, { passive: false });
    const end = () => {
        if (from < 0) return;
        clear();
        const a = from, b = over;
        from = -1; over = -1; ghost = null;
        if (b === a || b === a + 1) return;
        onMove(a, b > a ? b - 1 : b);
    };
    form.addEventListener('pointerup', end);
    form.addEventListener('pointercancel', end);
}
