/* 渲染小工具：转义、时间、头像、徽章、正文 */

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pad = n => String(n).padStart(2, '0');
/* 由 id 算出一个稳定的五位数，用作网址里的帖子号、用户号 */
export function idNum(id) {
    let h = 2166136261;
    for (const c of String(id)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    return 10000 + ((h >>> 0) % 90000);
}

export const num = n => n >= 10000 ? `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万` : String(n);

/* 时间：论坛时钟是 UTC 墙上时间，一律用 getUTC* */
function dayStart(ms) { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); }

export function ago(at, now) {
    const d = now - at;
    if (d < 60e3) return '刚刚';
    if (d < 3600e3) return `${Math.floor(d / 60e3)}分钟前`;
    const a = new Date(at);
    const hm = `${pad(a.getUTCHours())}:${pad(a.getUTCMinutes())}`;
    const days = Math.round((dayStart(now) - dayStart(at)) / 86400e3);
    if (days === 0) return `${Math.floor(d / 3600e3)}小时前`;
    if (days === 1) return `昨天 ${hm}`;
    if (days < 7) return `${days}天前`;
    if (a.getUTCFullYear() === new Date(now).getUTCFullYear()) return `${pad(a.getUTCMonth() + 1)}-${pad(a.getUTCDate())}`;
    return `${a.getUTCFullYear()}-${pad(a.getUTCMonth() + 1)}-${pad(a.getUTCDate())}`;
}

export function stamp(at, now) {
    const a = new Date(at);
    const hm = `${pad(a.getUTCHours())}:${pad(a.getUTCMinutes())}`;
    const days = Math.round((dayStart(now) - dayStart(at)) / 86400e3);
    if (now - at < 3600e3) return ago(at, now);
    if (days === 0) return hm;
    if (days === 1) return `昨天 ${hm}`;
    const md = `${pad(a.getUTCMonth() + 1)}-${pad(a.getUTCDate())}`;
    return a.getUTCFullYear() === new Date(now).getUTCFullYear() ? `${md} ${hm}` : `${a.getUTCFullYear()}-${md}`;
}

export function date(at) {
    const a = new Date(at);
    return `${a.getUTCFullYear()}-${pad(a.getUTCMonth() + 1)}-${pad(a.getUTCDate())}`;
}

export function deadline(at, now) {
    const d = at - now;
    if (d <= 0) return `已于 ${date(at).slice(5)} 截止`;
    if (d < 86400e3) return `${Math.max(1, Math.round(d / 3600e3))}小时后截止`;
    return `${Math.round(d / 86400e3)}天后截止`;
}

/* 头像：图片 > 文字 > 图标 > 默认头像 */
export function avatar(acc, size = 'md') {
    const a = acc?.avatar;
    const cls = `stf-av stf-av-${size}`;
    if (!a) return `<span class="${cls} stf-av-default"><i class="fa-solid fa-user"></i></span>`;
    if (a.img) return `<span class="${cls}"><img src="${esc(a.img)}" alt="" loading="lazy"></span>`;
    const inner = a.icon ? `<i class="fa-solid fa-${esc(a.icon)}"></i>` : esc(a.text);
    return `<span class="${cls}" style="--av:${esc(a.bg)}">${inner}</span>`;
}

export function userLink(acc, extra = '') {
    if (!acc) return '<span class="stf-name">已注销</span>';
    return `<a class="stf-name${acc.banned ? ' stf-banned' : ''}${extra}" data-act="user" data-id="${esc(acc.id)}">${esc(acc.name)}</a>`;
}

/* 等级、头衔 */
export function badges(acc, { op = false } = {}) {
    if (!acc) return '';
    const out = [];
    if (op) out.push('<span class="stf-chip stf-chip-op">楼主</span>');
    if (acc.verified) out.push('<span class="stf-chip stf-chip-verified"><i class="fa-solid fa-circle-check"></i>认证</span>');
    if (acc.level > 0) {
        const tier = acc.level >= 10 ? 4 : acc.level >= 7 ? 3 : acc.level >= 4 ? 2 : 1;
        out.push(`<span class="stf-lv stf-lv-${tier}">Lv.${acc.level}</span>`);
    }
    if (acc.title) {
        const kind = acc.titleKind ?? (/站长|版主|系统/.test(acc.title) ? 'staff' : /风云榜/.test(acc.title) ? 'fame' : /新人/.test(acc.title) ? 'new' : 'plain');
        out.push(`<span class="stf-chip stf-chip-${kind}">${esc(acc.title)}</span>`);
    }
    if (acc.banned) out.push('<span class="stf-chip stf-chip-banned">已封禁</span>');
    return out.join('');
}

/* 等级称号（老式风格的用户信息栏用） */
const RANKS = ['', '新手上路', '注册会员', '中级会员', '高级会员', '金牌会员', '资深会员', '老会员', '论坛元老', '镇站之宝', '传说', '传说', '传说'];
export const rankName = a => a.title && !/新人/.test(a.title) ? a.title : RANKS[a.level] ?? '会员';
export const expPct = a => `${18 + (idNum(a.id) % 75)}%`;
export const lvTier = lv => lv >= 10 ? 4 : lv >= 7 ? 3 : lv >= 4 ? 2 : 1;
export const lvChip = a => a?.level > 0 ? `<span class="stf-lv stf-lv-${lvTier(a.level)}">Lv.${a.level}</span>` : '';

/* 标题前缀「[求助]」：取第一个标签 */
const PREFIX = { 求助: 'orange', 推广: 'gray', 连载: 'purple', 委托: 'orange', 组队: 'orange', 投票: 'blue', 已解决: 'green', 已完成: 'green', 避雷: 'red', 出: 'cyan', 收: 'cyan' };
export const prefixTag = t => t.tags[0] && !t.title.startsWith('【') ? `<span class="stf-prefix stf-prefix-${PREFIX[t.tags[0]] ?? 'gray'}">[${esc(t.tags[0])}]</span>` : '';

const TAG_KIND = { 求助: 'help', 已解决: 'ok', 已完成: 'ok', 委托: 'task', 组队: 'task', 投票: 'poll', 连载: 'serial', 避雷: 'warn', 推广: 'ad', 出: 'trade', 收: 'trade' };
export function tagChips(t) {
    const out = [];
    if (t.pinned) out.push(`<span class="stf-tag stf-tag-pin"><i class="fa-solid fa-thumbtack"></i>${t.pinned === 2 ? '全站置顶' : '置顶'}</span>`);
    if (t.digest) out.push('<span class="stf-tag stf-tag-digest">精</span>');
    for (const tag of t.tags) out.push(`<span class="stf-tag stf-tag-${TAG_KIND[tag] ?? 'plain'}">${esc(tag)}</span>`);
    if (t.locked) out.push('<span class="stf-tag stf-tag-lock" title="已锁定"><i class="fa-solid fa-lock"></i></span>');
    return out.join('');
}

/* 模型照着资料里的格式要求包的标签：v0.6.1 之前生成的楼层里还留着，显示时去掉 */
const STRAY = /<\/?(?:content|正文|reply|response|output|answer|回复)>/gi;
const tidy = text => String(text ?? '').replace(STRAY, '').replace(/\s+$/, '');

/* 正文：空行分段；> 引用；[图:描述] 图片占位；**粗体**；||黑幕||；@名字 */
export function rich(text, names) {
    const blocks = tidy(text).replace(/\r/g, '').split(/\n{2,}/);
    return blocks.map(block => {
        const lines = block.split('\n');
        if (lines.every(l => l.startsWith('>'))) {
            return `<blockquote>${lines.map(l => inline(l.replace(/^>\s?/, ''), names)).join('<br>')}</blockquote>`;
        }
        return `<p>${lines.map(l => inline(l, names)).join('<br>')}</p>`;
    }).join('');
}

function inline(line, names) {
    let s = esc(line);
    s = s.replace(/\[图[:：]([^\]]*)\]/g, (_, d) => `<span class="stf-img"><i class="fa-regular fa-image"></i><span>${d || '图片'}</span></span>`);
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\|\|(.+?)\|\|/g, '<span class="stf-spoiler" tabindex="0">$1</span>');
    if (names) {
        s = s.replace(/@([^\s@，。：:！!？?、,]+)/g, (m, n) => {
            const id = names.get(n);
            return id ? `<a class="stf-at" data-act="user" data-id="${esc(id)}">@${n}</a>` : m;
        });
    }
    return s;
}

export const line = (text, names) => inline(tidy(text), names);

export function plain(text, n = 60) {
    const s = tidy(text).replace(/\[图[:：][^\]]*\]/g, '[图片]').replace(/\*\*|\|\|/g, '').replace(/\s+/g, ' ').trim();
    return s.length > n ? `${s.slice(0, n)}…` : s;
}

/* 模块的叫法随世界观变：委托 / 悬赏，风云榜 / 天骄榜 */
export const names = f => ({ task: f.profile.names?.task ?? '委托', rank: f.profile.names?.rank ?? '风云榜' });

export const icon = (name, cls = 'fa-solid') => `<i class="${cls} fa-${name}"></i>`;

/* 热帖火苗（现代）：热度 80 起，老式用「热」字 */
export const hotMark = t => t.heat >= 80 && !t.pinned ? `<span class="stf-mflame" title="热帖">${icon('fire')}</span>` : '';

/* 问号角标：悬停或点一下显示提示 */
export const hint = text => `<span class="stf-hint" tabindex="0" role="note" aria-label="${esc(text)}" data-tip="${esc(text)}">?</span>`;

/* 分段按钮（v0.11.4）：一组 radio，读的时候还是 form[name].value */
export const seg = (name, items, cur) => `<div class="stf-opts" role="radiogroup">${items.map(([v, l]) => `<label class="stf-opt"><input type="radio" name="${name}" value="${esc(v)}"${String(v) === String(cur) ? ' checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;
/* 开关：就是一个 checkbox */
export const sw = (name, on) => `<input type="checkbox" class="stf-sw" role="switch" name="${name}"${on ? ' checked' : ''}>`;

/* 流式生成时的字数：正文还没出来时显示思考了多少 */
export const progressText = (n, think = 0) => (n ? `已写 ${n} 字` : think ? `思考中 · ${think} 字` : '');

/* 报错：一句话 + 完整内容（长的默认折叠），可复制 */
export function errorBox(message, detail = '', extra = '') {
    const long = detail.length > 300 || detail.split('\n').length > 8;
    const more = detail ? `
  <details class="stf-err-more"${long ? '' : ' open'}><summary>完整报错</summary>
    <pre class="stf-err-pre">${esc(detail)}</pre>
    <button type="button" class="stf-btn stf-btn-sm" data-act="copy-err">${icon('copy', 'fa-regular')}复制</button>
  </details>` : '';
    return `<div class="stf-err"><div class="stf-err-msg">${icon('triangle-exclamation')}<span>${esc(message)}</span></div>${more}${extra ? `<div class="stf-err-acts">${extra}</div>` : ''}</div>`;
}

export function empty(text, ico = 'inbox') {
    return `<div class="stf-empty">${icon(ico)}<span>${esc(text)}</span></div>`;
}
