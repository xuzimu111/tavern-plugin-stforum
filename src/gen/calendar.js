/* 日历（改版 r5）：每个论坛一份，存在 f.gen.calendar，跟预设一起走。
 * 条目四种：
 *   day    固定某天        { m, d }
 *   range  固定一段（可跨年）{ m, d, m2, d2 }
 *   nth    每年第几个星期几  { m, n: 1-5 或 -1（最后一个）, w: 0-6（周日=0）, days }
 *   once   单次活动        { y, m, d, days }
 * 每条还有 lead（提前几天算「快到了」）和 text（生成时带给模型的描述）。
 * 时间按「本地年月日当 UTC 存」，和论坛时钟一致 */
import { newId } from '../struct.js';

const D = 86400e3;
const day0 = (y, m, d) => Date.UTC(y, m - 1, d);
const WD = '日一二三四五六';
export const TYPES = [['day', '固定一天'], ['range', '固定一段日子'], ['nth', '每年第几个星期几'], ['once', '单次活动']];
export const weekName = w => `周${WD[w] ?? '?'}`;

const int = (v, lo, hi, def) => { const n = Math.round(+v); return Number.isFinite(n) && n >= lo && n <= hi ? n : def; };
export function normEntry(e) {
    const type = TYPES.some(([k]) => k === e?.type) ? e.type : 'day';
    const out = {
        id: String(e?.id || newId('c')).slice(0, 40),
        name: String(e?.name ?? '').trim().slice(0, 40) || '未命名',
        type,
        m: int(e?.m, 1, 12, 1), d: int(e?.d, 1, 31, 1),
        lead: int(e?.lead, 0, 60, 3),
        text: String(e?.text ?? '').slice(0, 600),
    };
    if (type === 'range') { out.m2 = int(e?.m2, 1, 12, out.m); out.d2 = int(e?.d2, 1, 31, out.d); }
    if (type === 'nth') { out.n = [1, 2, 3, 4, 5, -1].includes(+e?.n) ? +e.n : 1; out.w = int(e?.w, 0, 6, 1); out.days = int(e?.days, 1, 60, 1); }
    if (type === 'once') { out.y = int(e?.y, 1000, 9999, 2023); out.days = int(e?.days, 1, 60, 1); }
    return out;
}
export const normCalendar = list => (Array.isArray(list) ? list : []).slice(0, 300).map(normEntry);

/* 某年第 n 个星期 w（n=-1 为最后一个） */
function nthDay(y, m, n, w) {
    if (n === -1) {
        const last = new Date(Date.UTC(y, m, 0)); // 当月最后一天
        const back = (last.getUTCDay() - w + 7) % 7;
        return day0(y, m, last.getUTCDate() - back);
    }
    const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const d = 1 + ((w - first + 7) % 7) + (n - 1) * 7;
    return d > new Date(Date.UTC(y, m, 0)).getUTCDate() ? null : day0(y, m, d);
}

/* 条目在 y 年那一次：[开始那天 0 点, 结束那天 24 点) */
export function windowIn(e, y) {
    if (e.type === 'day') { const s = day0(y, e.m, e.d); return [s, s + D]; }
    if (e.type === 'range') {
        const s = day0(y, e.m, e.d);
        let t = day0(y, e.m2, e.d2);
        if (t < s) t = day0(y + 1, e.m2, e.d2);
        return [s, t + D];
    }
    if (e.type === 'nth') { const s = nthDay(y, e.m, e.n, e.w); return s == null ? null : [s, s + e.days * D]; }
    if (e.type === 'once') { if (y !== e.y) return null; const s = day0(e.y, e.m, e.d); return [s, s + e.days * D]; }
    return null;
}

/* now 这一刻：正在进行的、快到了的 */
export function calStatus(list, now) {
    const y = new Date(now).getUTCFullYear(), today = Math.floor(now / D) * D;
    const active = [], soon = [];
    for (const e of list ?? []) {
        let hit = null, next = null;
        for (const yy of [y - 1, y, y + 1]) {
            const w = windowIn(e, yy);
            if (!w) continue;
            if (w[0] <= now && now < w[1]) hit = w;
            else if (w[0] > now && (!next || w[0] < next[0])) next = w;
        }
        if (hit) active.push({ e, w: hit });
        else if (next && e.lead > 0) {
            const days = Math.round((next[0] - today) / D);
            if (days >= 1 && days <= e.lead) soon.push({ e, w: next, days });
        }
    }
    soon.sort((a, b) => a.days - b.days);
    return { active, soon };
}

/* 这一年里的日期，用来在列表上显示、按月份分组 */
export function whenText(e, y, short = false) {
    const p = (m, d) => `${m}/${d}`;
    if (short && e.type === 'nth') { const w = windowIn(e, y); if (w) { const d = new Date(w[0]); return `${p(d.getUTCMonth() + 1, d.getUTCDate())}${e.days > 1 ? ` 起 ${e.days} 天` : ''}`; } }
    if (e.type === 'day') return p(e.m, e.d);
    if (e.type === 'range') return `${p(e.m, e.d)}–${p(e.m2, e.d2)}`;
    if (e.type === 'once') return `${e.y}/${e.m}/${e.d}${e.days > 1 ? ` 起 ${e.days} 天` : ''}`;
    const w = windowIn(e, y);
    const rule = `${e.m}月${e.n === -1 ? '最后一个' : `第${e.n}个`}${weekName(e.w)}`;
    if (!w) return rule;
    const d = new Date(w[0]);
    return `${rule}（${y}年是 ${d.getUTCMonth() + 1}/${d.getUTCDate()}${e.days > 1 ? ` 起 ${e.days} 天` : ''}）`;
}
export function startMonth(e, y) { const w = windowIn(e, y); return w ? new Date(w[0]).getUTCMonth() + 1 : e.m; }

const SEASON = m => (m >= 3 && m <= 5) ? '春天' : (m >= 6 && m <= 8) ? '夏天' : (m >= 9 && m <= 11) ? '秋天' : '冬天';
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/* 生成时带给模型的一段：今天几号、什么季节、在过什么、快到什么 */
export function calText(f, { full = true } = {}) {
    const now = f?.clock?.now;
    if (!now) return '';
    const d = new Date(now);
    const head = `【论坛今天】${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${WEEK[d.getUTCDay()]}，${SEASON(d.getUTCMonth() + 1)}。`;
    const { active, soon } = calStatus(f.gen?.calendar, now);
    const parts = [head];
    if (active.length) parts.push(`正在：${active.map(({ e }) => full && e.text ? `${e.name}（${e.text}）` : e.name).join('；')}。`);
    if (soon.length) parts.push(`快到了：${soon.map(({ e, days }) => `${e.name}（${days}天后）`).join('、')}。`);
    parts.push('帖子内容要合这个日子和季节，不要写不合时令的事。');
    return parts.join('');
}

/* 导入 GM 节日模板（只要公历）。名字里写着「11月第4个周四」「5月最后周一」的转成每年第几个星期几 */
const CN_W = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
export function fromGm(json) {
    const j = typeof json === 'string' ? JSON.parse(json) : json;
    const tpls = j?.模板 ?? j?.templates ?? null;
    if (!tpls || typeof tpls !== 'object') throw new Error('这不是 GM 节日模板文件');
    const out = [];
    for (const [tname, t] of Object.entries(tpls)) {
        for (const h of t?.公历 ?? []) {
            const name = String(h?.名 ?? '').trim();
            if (!name) continue;
            const [m, d] = h.起 ?? [1, 1], [m2, d2] = h.止 ?? h.起 ?? [m, d];
            const text = String(h?.文 ?? '');
            const nth = /(\d{1,2})月第(\d)个(?:星期|周)([日天一二三四五六])/.exec(name);
            const last = /(\d{1,2})月最后(?:一个)?(?:星期|周)([日天一二三四五六])/.exec(name);
            const base = { id: String(h.id ?? '').slice(0, 40) || undefined, name: name.replace(/（[^）]*(?:第\d个|最后)[^）]*）/, '').trim() || name, text, lead: 3, tpl: tname };
            if (nth) out.push(normEntry({ ...base, type: 'nth', m: +nth[1], n: +nth[2], w: CN_W[nth[3]], days: 1 }));
            else if (last) out.push(normEntry({ ...base, type: 'nth', m: +last[1], n: -1, w: CN_W[last[2]], days: 1 }));
            else if (m === m2 && d === d2) out.push(normEntry({ ...base, type: 'day', m, d }));
            else out.push(normEntry({ ...base, type: 'range', m, d, m2, d2 }));
        }
    }
    if (!out.length) throw new Error('模板里没有公历节日');
    return out;
}
