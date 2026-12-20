/* 酒馆论坛 —— 顶栏按钮打开全屏论坛，每个聊天一份 */
import { open, close, isOpen, badgeFor, abortJobs, jobState, setChat } from './src/app.js';
import { config, saveConfig, applyCss } from './src/config.js';
import { hint, esc } from './src/ui.js';
import { forumOf, setForum, clearJob } from './src/store.js';
import { syncNote } from './src/gen/dates.js';
import { localVersion, checkUpdate, applyUpdate } from './src/update.js';

const ctx = () => SillyTavern.getContext();
const chatKey = () => ctx().getCurrentChatId?.() ?? null;

function setBadge(n) {
    const b = document.querySelector('#stf-top .stf-top-badge');
    if (!b) return;
    b.textContent = n ? (n > 99 ? '99+' : String(n)) : '';
    b.classList.toggle('on', !!n);
}

/* 气泡右上角：后台建站中转圈，出错红色感叹号（盖住未读数） */
function paintTop() {
    const el = document.getElementById('stf-top');
    if (!el) return;
    const st = jobState(chatKey()) ?? '';
    if (el.dataset.state === st) return;
    el.dataset.state = st;
    el.querySelector('.stf-top-state').innerHTML = st === 'busy' ? '<i class="fa-solid fa-circle-notch fa-spin"></i>' : st === 'err' ? '!' : '';
    el.querySelector('.drawer-icon').title = st === 'err' ? '论坛：建站出错了' : st === 'busy' ? '论坛：正在建站' : '论坛';
}

function toggle() {
    if (isOpen()) return close();
    const id = chatKey();
    if (!id) return toastr.info('先打开一个聊天');
    open(id, { badge: setBadge, closed: () => { setBadge(badgeFor(id)); paintTop(); } });
}

/* 顶栏按钮：仿 .drawer 结构，沿用主题的顶栏样式；放在清理大师的 ⋯ 前面 */
function ensureButton() {
    const holder = document.getElementById('top-settings-holder');
    if (!holder || document.getElementById('stf-top')) return;
    const html = `
<div id="stf-top" class="drawer" data-state="">
  <div class="drawer-toggle"><div class="drawer-icon fa-solid fa-comments fa-fw closedIcon" title="论坛"></div><span class="stf-top-badge"></span><span class="stf-top-state"></span></div>
</div>`;
    const more = document.getElementById('ftt-more-top');
    if (more) more.insertAdjacentHTML('beforebegin', html);
    else holder.insertAdjacentHTML('beforeend', html);
    holder.querySelector('#stf-top .drawer-toggle').addEventListener('click', toggle);
    paintTop();
}

/* 扩展面板：新开的聊天自动建论坛。没建过论坛时不能开（要用建站时定下的设置），和论坛设定里的同一个开关 */
function ensurePanel() {
    const host = document.getElementById('extensions_settings2') ?? document.getElementById('extensions_settings');
    if (!host || document.getElementById('stf-ext')) return;
    host.insertAdjacentHTML('beforeend', `
<div id="stf-ext" class="stf-ext">
  <div class="inline-drawer">
    <div class="inline-drawer-toggle inline-drawer-header"><b>酒馆论坛</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div>
    <div class="inline-drawer-content">
      <div class="stf-ext-row"><label class="checkbox_label" for="stf-ext-newchat"><input type="checkbox" id="stf-ext-newchat"><span>为新聊天自动创建论坛</span></label>${hint('先建好第一个论坛才能打开。之后在只有开场白的新聊天里，用上次建站的设置在后台自动建。')}</div>
      <div class="stf-ext-row"><div class="menu_button menu_button_icon" id="stf-ext-import"><i class="fa-solid fa-file-import"></i><span>导入论坛</span></div><input type="file" id="stf-ext-file" accept=".json,application/json" hidden></div>
      <div class="stf-ext-row"><div class="menu_button menu_button_icon" id="stf-ext-update"><i class="fa-solid fa-arrows-rotate"></i><span>检查更新</span></div><small class="stf-ext-ver" id="stf-ext-ver"></small></div>
    </div>
  </div>
</div>`);
    document.getElementById('stf-ext-newchat').addEventListener('change', e => saveConfig({ gen: { newChat: e.target.checked } }));
    const file = document.getElementById('stf-ext-file');
    document.getElementById('stf-ext-import').addEventListener('click', () => { if (!chatKey()) return toastr.info('先打开一个聊天'); file.value = ''; file.click(); });
    file.addEventListener('change', () => file.files?.[0] && importForum(file.files[0]));
    updater();
    syncPanel();
}

/* 检查更新 → 有新版才变成「更新到 vX」→ 更新完变成「刷新页面」 */
function updater() {
    const btn = document.getElementById('stf-ext-update'), ver = document.getElementById('stf-ext-ver');
    let mode = 'check', next = '';
    const set = (m, icon, text) => { mode = m; btn.innerHTML = `<i class="fa-solid ${icon}"></i><span>${esc(text)}</span>`; };
    const idle = m => m === 'update' ? set('update', 'fa-download', next ? `更新到 v${next}` : '更新到新版') : set('check', 'fa-arrows-rotate', '检查更新');
    const showVer = async () => { const v = await localVersion(); ver.textContent = v ? `v${v}` : ''; return v; };
    showVer();
    btn.addEventListener('click', async () => {
        if (mode === 'busy') return;
        if (mode === 'reload') return location.reload();
        const was = mode;
        btn.classList.add('disabled');
        set('busy', 'fa-circle-notch fa-spin', was === 'update' ? '正在更新' : '正在检查');
        try {
            if (was === 'update') {
                await applyUpdate();
                const v = await showVer();
                set('reload', 'fa-rotate-right', '刷新页面');
                toastr.success(v ? `已更新到 v${v}，刷新页面后生效` : '已更新，刷新页面后生效');
            } else {
                const r = await checkUpdate();
                if (r.state === 'new') { next = r.remote; idle('update'); }
                else { idle('check'); if (r.state === 'latest') toastr.success('已经是最新版'); else toastr.warning('这份不是用酒馆的「安装扩展」装的，没法自动更新'); }
            }
        } catch (e) {
            idle(was);
            toastr.error(e.status === 403 ? '没有权限更新全局扩展' : String(e.message ?? e).slice(0, 200), was === 'update' ? '更新失败' : '检查更新失败');
        } finally { btn.classList.remove('disabled'); }
    });
}

/* 导入论坛（设定里导出的 JSON），原样放进当前聊天。只把「上次结算时聊天有几条」对齐到这个聊天：
 * 不然这里已有的消息会被当成新剧情，论坛时间一下跳好几天 */
async function importForum(file) {
    const c = ctx(), id = chatKey();
    if (!id) return toastr.info('先打开一个聊天');
    let f = null;
    try { f = JSON.parse(await file.text()); } catch { /* 不是 JSON */ }
    if (!f || f.schema !== 1 || !f.profile || !f.accounts || !f.threads || !f.clock || f.gen?.sample) return toastr.warning('不是论坛导出的文件');
    const old = forumOf(id), busy = jobState(id);
    if (old || busy) {
        const text = old ? `这个聊天已经有论坛「${esc(old.profile.name)}」，导入会替换掉它。` : '这个聊天正在建论坛，导入会停掉建站。';
        if (await c.callGenericPopup(text, c.POPUP_TYPE.CONFIRM, '', { okButton: '导入', cancelButton: '取消' }) !== c.POPUP_RESULT.AFFIRMATIVE) return;
        if (chatKey() !== id) return;
    }
    if (isOpen()) close(true);
    abortJobs();
    clearJob(id);
    f.clock.msg = (c.chat ?? []).length;
    f.clock.real = null;
    if (!setForum(id, f)) return;
    syncNote(f);
    setBadge(badgeFor(id));
    paintTop();
    toastr.success(`已导入「${f.profile.name}」`);
}

function syncPanel() {
    const box = document.getElementById('stf-ext-newchat');
    if (!box) return;
    const g = config().gen;
    box.checked = !!g.newChat && !!g.ready;
    box.disabled = !g.ready;
    box.closest('.checkbox_label').classList.toggle('stf-ext-off', !g.ready);
}

const { eventSource, eventTypes } = ctx();
eventSource.on(eventTypes.APP_READY, () => { ensureButton(); ensurePanel(); });
let lastChat = chatKey();
eventSource.on(eventTypes.CHAT_CHANGED, () => {
    const id = chatKey();
    if (id !== lastChat) {
        if (isOpen()) close(true);
        abortJobs();
        lastChat = id;
    }
    setChat(id);
    // 酒馆切聊天时清空了扩展提示词：按这个聊天的论坛重新附上约定和委托
    syncNote(forumOf(id));
    setBadge(badgeFor(id));
    paintTop();
});
document.addEventListener('stf-state', () => { paintTop(); if (!isOpen()) setBadge(badgeFor(chatKey())); });

/* ===== 改版新增：正文里提到「刷论坛」 =====
 * 设定里三选一：off 关闭 / hint 回复写完后弹小提示，点了才打开 / open 回复写完直接打开。
 * 只看用户发的字，不经过模型。等模型回完（GENERATION_ENDED，旧版酒馆没有就用 MESSAGE_RECEIVED）再动，免得盖住正在生成的回复 */
const FORUM_WORDS = /(刷|看|逛|上|翻|打开|点开|登录|登上|浏览)(了|着|起)?(翻|一?下|一会儿?|一眼)?(学校的?|校园|匿名)?论坛/;
let wantOpen = null;
eventSource.on(eventTypes.MESSAGE_SENT, idx => {
    const mode = config().gen.chatMode ?? 'off';
    if (mode === 'off') return;
    const m = ctx().chat?.[idx];
    if (!m?.is_user || !FORUM_WORDS.test(m.mes ?? '')) return;
    const id = chatKey(), f = id && forumOf(id);
    if (!f || f.gen?.sample) return;
    wantOpen = { id, mode };
});
const openIfWanted = () => {
    if (!wantOpen) return;
    const { id, mode } = wantOpen;
    wantOpen = null;
    if (id !== chatKey() || isOpen()) return;
    const go = () => { if (!isOpen() && chatKey() === id) toggle(); };
    if (mode === 'open') return setTimeout(go, 600);
    toastr.info('点这里打开论坛', '📱 刷论坛？', { onclick: go, timeOut: 7000, extendedTimeOut: 3000, closeButton: true });
};
eventSource.on(eventTypes.GENERATION_ENDED ?? eventTypes.MESSAGE_RECEIVED, openIfWanted);
if (eventTypes.GENERATION_STOPPED) eventSource.on(eventTypes.GENERATION_STOPPED, openIfWanted);
eventSource.on(eventTypes.CHAT_CHANGED, () => { wantOpen = null; });

/* 自定义 CSS：启动时放进页面，之后保存设定时会重新写 */
applyCss();
eventSource.on(eventTypes.APP_READY, applyCss);
document.addEventListener('stf-config', syncPanel);
ensureButton();
ensurePanel();
