/* 论坛时间跟随正文（改版 r5）
 * - 流速选「跟随正文」时，论坛开着不自己走，只在剧情往前走时才变日期。
 * - 每次结算从新消息里找状态栏的日期（Date: 9月4日 / Time: 07:25），比论坛晚就对齐过去；比论坛早或者没写，就按模型判断的「过了多久」。只进不退。
 * - 故事年份：状态栏没写年份时用它；没设就用论坛现在的年份。跨过 12 月到 1 月自动加一年。
 * - 手动校准：把整座论坛（帖子、回复、私信……所有时间）一起平移，往回调也不会出现「未来的帖子」。
 * 时间都按「本地年月日时分当 UTC 存」，和论坛别处一致 */
import { config } from '../config.js';

export const follow = () => config().gen?.speed === 'follow';
export const liveSpeed = () => follow() ? 0 : (+config().gen?.speed || 1);

const D = 86400e3;
const yearOf = t => new Date(t).getUTCFullYear();
const monthOf = t => new Date(t).getUTCMonth() + 1;
export const storyYear = f => +f.gen?.year || yearOf(f.clock.now);

/* 从一段文字里找状态栏日期：返回 { y?, m, d, h?, mi? } 或 null */
const DATE_RE = /(?<![A-Za-z])(?:Date|日期)\s*[:：]\s*(?:(\d{4})\s*[年\-/.]\s*)?(\d{1,2})\s*[月\-/.]\s*(\d{1,2})\s*日?/i;
const DT_RE = /(?<![A-Za-z])(?:Time|时间|Date|日期)\s*[:：]\s*(?:(\d{4})\s*[年\-/.]\s*)?(\d{1,2})\s*[月\-/.]\s*(\d{1,2})\s*日?(?:\s*(?:星期.|周.)?\s*(\d{1,2})\s*[:：]\s*(\d{2}))?/i;
const TIME_RE = /(?<![A-Za-z])(?:Time|时间)\s*[:：]\s*(\d{1,2})\s*[:：]\s*(\d{2})(?:\s*[-–—~～至到]\s*(\d{1,2})\s*[:：]\s*(\d{2}))?/i;
export function parseStatus(text) {
    // 改版 r6.7：状态栏常被包在 HTML 标签、加粗符号、引用里，先剥掉再认；全角数字换成半角
    const s = String(text ?? '')
        .replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '')
        .replace(/<[^>]*>/g, '\n').replace(/&nbsp;|&#160;/g, ' ')
        .replace(/[*_`~|#>]/g, ' ')
        .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
    // 「日期：9月4日」，或者日期和钟点写在同一行「时间：2023年09月04日 08:30 星期一」
    const m = DATE_RE.exec(s) ?? DT_RE.exec(s);
    if (!m) return null;
    const out = { y: m[1] ? +m[1] : null, m: +m[2], d: +m[3] };
    if (out.m < 1 || out.m > 12 || out.d < 1 || out.d > 31) return null;
    // 「07:58 - 08:15」这种时间段取后面那个
    const tm = m[4] != null ? null : TIME_RE.exec(s);
    const t = m[4] != null ? [null, m[4], m[5]] : tm && (tm[3] != null ? [null, tm[3], tm[4]] : tm);
    if (t && +t[1] < 24 && +t[2] < 60) { out.h = +t[1]; out.mi = +t[2]; }
    return out;
}

/* 状态栏日期 → 时间戳：没写年份用故事年份，月份比论坛现在小很多（跨年）就加一年 */
export function statusMs(f, st) {
    if (!st) return null;
    let y = st.y ?? storyYear(f);
    if (st.y == null) {
        const cur = monthOf(f.clock.now);
        if (st.m < cur - 6) y += 1;
    }
    const h = st.h ?? new Date(f.clock.now).getUTCHours(), mi = st.mi ?? new Date(f.clock.now).getUTCMinutes();
    return Date.UTC(y, st.m - 1, st.d, h, mi);
}

/* msgs：这次结算看的新消息（最新的在后）。找最后一条带日期的 */
/* 最近几楼里找状态栏：设置页打开时、刷新时都用 */
export function scanStatus(f, chat, n = 30) {
    return readStatus(f, (chat ?? []).slice(-n).filter(m => !m?.is_system));
}

export function readStatus(f, msgs) {
    for (let i = msgs.length - 1; i >= 0; i--) {
        const st = parseStatus(msgs[i]?.mes);
        if (st) {
            f.clock.sb = { ...st, seen: Date.now() };
            return statusMs(f, st);
        }
    }
    return null;
}

/* 整座论坛的时间平移 delta 毫秒：所有像时间戳的数字一起挪（现实时间的字段不动） */
const SKIP = new Set(['real', 'built', 'seen', 'sentAt', 'story', 'evUsed', 'wiSnap', 'files', 'stEntries', 'calendar']);
const isStamp = v => typeof v === 'number' && v > 6e11 && v < 4.2e12;
export function shiftForum(f, delta) {
    if (!delta) return;
    const seen = new Set();
    const walk = o => {
        if (!o || typeof o !== 'object' || seen.has(o)) return;
        seen.add(o);
        for (const k of Object.keys(o)) {
            if (SKIP.has(k)) continue;
            const v = o[k];
            if (isStamp(v)) o[k] = v + delta;
            else if (v && typeof v === 'object') walk(v);
        }
    };
    walk(f);
}

/* 手动校准到某个时刻 */
export function calibrate(f, target) {
    if (!Number.isFinite(target)) return 0;
    const delta = Math.round(target - f.clock.now);
    shiftForum(f, delta);
    return delta;
}

/* 改故事年份：月日时分不变，换到那一年（有最近读到的状态栏日期就对齐它） */
export function setYear(f, y) {
    y = Math.round(+y);
    f.gen ??= {};
    if (!y || y < 1000 || y > 9999) { delete f.gen.year; return; }
    f.gen.year = y;
    const sb = f.clock.sb;
    const n = new Date(f.clock.now);
    const target = sb ? Date.UTC(sb.y ?? y, sb.m - 1, sb.d, sb.h ?? n.getUTCHours(), sb.mi ?? n.getUTCMinutes())
        : Date.UTC(y, n.getUTCMonth(), n.getUTCDate(), n.getUTCHours(), n.getUTCMinutes());
    calibrate(f, target);
}

/* 跟随正文时，刷新快进不跨过今天 */
export function capSkip(f, ms) {
    if (!follow()) return ms;
    const n = f.clock.now, end = Math.floor(n / D) * D + D - 60e3;
    return Math.max(0, Math.min(ms, end - n));
}

export const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
export function fmtDate(t, { time = true } = {}) {
    const d = new Date(t);
    const p = x => String(x).padStart(2, '0');
    return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${WEEK[d.getUTCDay()]}${time ? ` ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}` : ''}`;
}
