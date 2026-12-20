/* 世界书挂载（改版 r4）：建站页和论坛设定共用。
 * 论坛只读自己挂进来的书：从酒馆的世界书里挑，或者上传 json（存成论坛自己的副本，不碰酒馆）。
 * 每本书折叠，展开逐条勾。存法 wi = { books: [{ name, file }], files: { 书名: 条目[] }, skip: [键] }。
 * 老论坛（没有 books）第一次打开时，用这个聊天挂着的书预填，保存后就转成新存法 */
import { wiOwn, wiUsed, mountedBooks, allBookNames, bookItems, loadBook } from '../gen/context.js';
import { esc, icon } from '../ui.js';

export const wiField = () => `<div class="stf-wi stf-wi-own" data-wi>
  <div class="stf-wi-bar">
    <button type="button" class="stf-btn stf-btn-sm" data-wi-act="pick">${icon('plus')}从酒馆添加</button>
    <button type="button" class="stf-btn stf-btn-sm" data-wi-act="upload">${icon('upload')}上传文件</button>
    <span class="grow"></span>
    <button type="button" class="stf-btn stf-btn-sm stf-btn-ghost" data-wi-act="export" title="导出挂书方案">${icon('file-export')}</button>
    <button type="button" class="stf-btn stf-btn-sm stf-btn-ghost" data-wi-act="import" title="导入挂书方案">${icon('file-import')}</button>
    <input type="file" accept=".json,application/json" hidden data-wi-file="book">
    <input type="file" accept=".json,application/json" hidden data-wi-file="plan">
  </div>
  <div class="stf-wi-picker" hidden></div>
  <div class="stf-wi-body"><span class="stf-subtle">读取中…</span></div>
  <input type="hidden" name="wi_json" value="">
</div>`;

const dbOn = box => box.dataset.dbon === '1' || !!box.closest('form')?.querySelector('input[name="db"]:checked');
const SAFE = n => String(n ?? '').trim().slice(0, 60) || '未命名';

/* 上传的世界书：酒馆导出的 { entries: { uid: {...} } }，也认直接是条目数组的 */
export function parseBook(text) {
    const j = JSON.parse(text);
    const raw = Array.isArray(j) ? j : Array.isArray(j?.entries) ? j.entries : Object.values(j?.entries ?? j?.data?.character_book?.entries ?? {});
    const out = raw.map((e, i) => ({
        uid: e.uid ?? e.id ?? i,
        comment: String(e.comment ?? e.name ?? ''),
        key: Array.isArray(e.key) ? e.key : Array.isArray(e.keys) ? e.keys : [],
        content: String(e.content ?? ''),
        constant: !!e.constant,
        order: Number(e.order ?? e.insertion_order ?? 0),
        disable: !!(e.disable ?? (e.enabled === false)),
    })).filter(e => e.content.trim());
    if (!out.length) throw new Error('没有找到条目');
    return out;
}

function state(box) { return box._wi; }
function sync(box) {
    const st = state(box), skip = [];
    for (const x of box.querySelectorAll('input[name="wi"]')) if (!x.checked) skip.push(x.value);
    st.skip = skip;
    const files = {};
    for (const b of st.books) if (b.file && st.files[b.name]) files[b.name] = st.files[b.name];
    const v = JSON.stringify({ books: st.books, files, skip });
    const h = box.querySelector('input[name="wi_json"]');
    if (h.value !== v) { h.value = v; h.dispatchEvent(new Event('input', { bubbles: true })); }
    count(box);
}

function count(box) {
    const on = dbOn(box);
    box.classList.toggle('stf-wi-dbon', on);
    const shown = scope => [...scope.querySelectorAll('input[name="wi"]')].filter(x => !(on && x.closest('[data-db]')));
    const all = shown(box), n = all.filter(x => x.checked).length, books = state(box).books.length;
    const text = books ? `${books} 本 · ${n}/${all.length} 条` : '未挂载';
    for (const el of (box.closest('form') ?? box).querySelectorAll('.stf-wi-count')) el.textContent = text;
    for (const b of box.querySelectorAll('.stf-wi-book')) {
        const i = shown(b);
        b.querySelector('.stf-wi-n').textContent = `${i.filter(x => x.checked).length}/${i.length}`;
    }
}

function bookHtml(b, items, skip) {
    return `<details class="stf-wi-book" data-book="${esc(b.name)}"${items.length && items.every(x => x.db) ? ' data-db="1"' : ''}>
  <summary class="stf-wi-bname">${icon('chevron-right')}${icon(b.file ? 'file-lines' : 'book')}<b>${esc(b.name)}</b><small class="stf-wi-src">${b.file ? '文件' : '酒馆'}</small><span class="grow"></span><small class="stf-wi-n"></small><button type="button" class="stf-wi-x" data-wi-act="remove" title="移除这本">${icon('xmark')}</button></summary>
  ${items.length ? `<div class="stf-wi-tools"><button type="button" data-wi-act="all">全选</button><button type="button" data-wi-act="none">全不选</button></div>
  <div class="stf-wi-items">${items.map(x => `<label class="stf-pr-item"${x.db ? ' data-db="1"' : ''}><input type="checkbox" name="wi" value="${esc(x.key)}"${skip.has(x.key) ? '' : ' checked'}><span class="stf-pr-name">${esc(x.title)}</span></label>`).join('')}</div>` : '<span class="stf-subtle stf-wi-none">这本书没有可读的条目（或者已经不在酒馆里了）</span>'}
</details>`;
}

async function render(box) {
    const st = state(box), body = box.querySelector('.stf-wi-body');
    const open = new Set([...box.querySelectorAll('.stf-wi-book[open]')].map(d => d.dataset.book));
    const skip = new Set(st.skip);
    const parts = [];
    for (const b of st.books) {
        let items = [];
        try { items = await bookItems(b.name, b.file ? st.files : null); } catch { /* 书没了 */ }
        parts.push(bookHtml(b, items, skip));
    }
    if (!box.isConnected) return;
    body.innerHTML = parts.join('') || '<span class="stf-subtle stf-wi-none">还没有挂世界书。点「从酒馆添加」挑几本，或者上传一个世界书文件。</span>';
    for (const d of body.querySelectorAll('.stf-wi-book')) if (open.has(d.dataset.book)) d.open = true;
    sync(box);
}

async function showPicker(box) {
    const pk = box.querySelector('.stf-wi-picker');
    if (!pk.hidden) { pk.hidden = true; return; }
    const have = new Set(state(box).books.filter(b => !b.file).map(b => b.name));
    const names = (await allBookNames()).filter(n => !have.has(n));
    pk.innerHTML = names.length
        ? `<div class="stf-wi-picklist">${names.map(n => `<label class="stf-pr-item"><input type="checkbox" value="${esc(n)}"><span class="stf-pr-name">${esc(n)}</span></label>`).join('')}</div>
  <div class="stf-wi-pickfoot"><button type="button" class="stf-btn stf-btn-sm stf-btn-ghost" data-wi-act="pick-cancel">取消</button><button type="button" class="stf-btn stf-btn-sm stf-btn-primary" data-wi-act="pick-ok">挂上选中的</button></div>`
        : `<span class="stf-subtle stf-wi-none">酒馆里没有别的世界书了</span><div class="stf-wi-pickfoot"><button type="button" class="stf-btn stf-btn-sm stf-btn-ghost" data-wi-act="pick-cancel">关闭</button></div>`;
    pk.hidden = false;
}

function download(name, obj) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const say = (t, kind = 'info') => { try { toastr[kind](t); } catch { /* 没有 toastr */ } };

function wire(box) {
    if (box._wired) return;
    box._wired = true;
    box.addEventListener('click', async e => {
        const el = e.target.closest('[data-wi-act]');
        if (!el) return;
        const act = el.dataset.wiAct, st = state(box);
        if (['remove', 'all', 'none'].includes(act)) e.preventDefault();
        const book = el.closest('.stf-wi-book');
        if (act === 'pick') return showPicker(box);
        if (act === 'pick-cancel') { box.querySelector('.stf-wi-picker').hidden = true; return; }
        if (act === 'pick-ok') {
            const add = [...box.querySelectorAll('.stf-wi-picker input:checked')].map(x => x.value);
            for (const n of add) if (!st.books.some(b => b.name === n && !b.file)) st.books.push({ name: n });
            box.querySelector('.stf-wi-picker').hidden = true;
            return render(box);
        }
        if (act === 'upload') return box.querySelector('[data-wi-file="book"]').click();
        if (act === 'import') return box.querySelector('[data-wi-file="plan"]').click();
        if (act === 'export') {
            sync(box);
            return download('论坛挂书方案.json', { type: 'stforum-wi', ...JSON.parse(box.querySelector('input[name="wi_json"]').value) });
        }
        if (act === 'remove' && book) {
            const name = book.dataset.book, b = st.books.find(x => x.name === name);
            st.books = st.books.filter(x => x !== b);
            if (b?.file) delete st.files[name];
            book.remove();
            return render(box);
        }
        if ((act === 'all' || act === 'none') && book) {
            for (const x of book.querySelectorAll('input[name="wi"]')) x.checked = act === 'all';
            return sync(box);
        }
    });
    box.addEventListener('change', async e => {
        if (e.target.name === 'wi') return sync(box);
        const kind = e.target.dataset?.wiFile;
        if (!kind) return;
        const fl = e.target.files?.[0];
        e.target.value = '';
        if (!fl) return;
        const st = state(box);
        try {
            const text = await fl.text();
            if (kind === 'book') {
                const entries = parseBook(text);
                let name = SAFE(fl.name.replace(/\.json$/i, '')), k = 2;
                while (st.books.some(b => b.name === name)) name = `${SAFE(fl.name.replace(/\.json$/i, ''))} (${k++})`;
                st.books.push({ name, file: true });
                st.files[name] = entries;
                say(`已挂上「${name}」，${entries.length} 条`, 'success');
            } else {
                const j = JSON.parse(text);
                if (j?.type !== 'stforum-wi' || !Array.isArray(j.books)) throw new Error('这不是论坛的挂书方案文件');
                st.books = j.books.map(b => ({ name: SAFE(b.name), ...(b.file ? { file: true } : {}) }));
                st.files = j.files ?? {};
                st.skip = Array.isArray(j.skip) ? j.skip : [];
                const lost = st.books.filter(b => b.file && !st.files[b.name]).length;
                say(`已导入挂书方案：${st.books.length} 本${lost ? `（${lost} 本文件书缺内容）` : ''}`, 'success');
            }
            await render(box);
        } catch (err) { say(`读取失败：${err.message || err}`, 'error'); }
    });
    (box.closest('form') ?? box).addEventListener('change', e => { if (e.target.name === 'db') count(box); });
}

/* wi：这个论坛存的；老论坛（没有 books）用聊天挂着的书预填，原来不读的条目保持不勾 */
export async function fillWi(host, wi, { db = false, legacy = false } = {}) {
    const box = host?.querySelector('[data-wi]');
    if (!box) return;
    box.dataset.dbon = db ? '1' : '';
    let st;
    if (wiOwn(wi)) st = { books: wi.books.map(b => ({ ...b })), files: { ...(wi.files ?? {}) }, skip: [...(wi.skip ?? [])] };
    else {
        st = { books: [], files: {}, skip: [] };
        if (wi || legacy) {
            // 老论坛：沿用聊天挂着的书，原来不读（含像格式的默认不读）的条目记进 skip
            try {
                for (const name of await mountedBooks()) {
                    st.books.push({ name });
                    for (const e of await loadBook(name)) if (!e.disable && e.content?.trim() && !wiUsed(wi, name, e)) st.skip.push(`${name}::${e.uid}`);
                }
            } catch { /* 读不到就空着 */ }
        }
    }
    box._wi = st;
    wire(box);
    await render(box);
    box.dataset.loaded = '1';
}

/* 列表还没读出来（或者没有这一栏）时沿用原来的 */
export function readWi(form, prev = null) {
    const box = form.querySelector('[data-wi][data-loaded]');
    if (!box) return prev;
    sync(box);
    try { return JSON.parse(box.querySelector('input[name="wi_json"]').value); } catch { return prev; }
}
