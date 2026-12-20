/* 龙血玄黄·数据库（v0.11.5）：装了这个插件时直接读它的表格，不再从世界书里读它写进去的条目。
 * 认表靠表名和列名：纪要表（概览、纪要、时间跨度）、全局数据表（当前时间、地点）、重要角色表（姓名、介绍、离场、经历）。
 * 没装、表是空的、一张都认不出来：照旧读世界书 */
const D = 864e5;
const api = () => globalThis.AutoCardUpdaterAPI ?? null;

export const fnv = s => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36);
};
const cut = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };

/* 数据库写进世界书的条目：表格、纪要、人物索引、包装（可能带隔离前缀「ACU-[码]-」、外部导入前缀） */
const ENTRY = /TavernDB-ACU-|(?:^|-)小?总结条目\d+$|(?:^|-)重要人物条目\d+$/;
export const isDbEntry = e => ENTRY.test(String(e?.comment ?? '').trim());

/* 「2024-03-15 16:00」「2024年3月15日 16时」→ 毫秒（年份不限：只拿来算差） */
export function dbTime(s) {
    const m = String(s ?? '').match(/(\d{1,6})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?(?:[^\d~～]{0,8}?(\d{1,2})\s*[:：时點点]\s*(\d{1,2})?)?/);
    if (!m) return null;
    const d = new Date(0);
    d.setUTCFullYear(+m[1], +m[2] - 1, +m[3]);
    d.setUTCHours(+(m[4] ?? 0), +(m[5] ?? 0), 0, 0);
    const t = d.getTime();
    return Number.isFinite(t) ? t : null;
}

/* exportTableAsJson：{ mate, sheet_xxx: { name, content: [表头, ...行] } }，第 0 列是行号 */
function sheets(data) {
    const out = [];
    for (const [k, v] of Object.entries(data ?? {})) {
        if (!k.startsWith('sheet_') || !Array.isArray(v?.content) || !Array.isArray(v.content[0])) continue;
        const head = v.content[0].map(x => String(x ?? '').trim());
        const rows = v.content.slice(1).filter(Array.isArray).map(r => r.map(x => (x == null ? '' : String(x)).trim())).filter(r => r.some((x, i) => i > 0 && x));
        out.push({ name: String(v.name ?? '').trim(), head, rows });
    }
    return out;
}
const col = (t, re, not = null) => t ? t.head.findIndex((h, i) => i > 0 && re.test(h) && !not?.test(h)) : -1;
const at = (r, i) => (i > 0 ? r[i] ?? '' : '');

const BRIEF = /概览|概要|摘要|简述|梗概/;
const FULL = /纪要|总结|内容|经过|详情|事件/;
function findLog(ts) {
    const ok = t => !/大纲|选项|任务|物品|背包|技能|角色|人物/.test(t.name) && (col(t, BRIEF) > 0 || col(t, FULL, BRIEF) > 0);
    return ts.find(t => /纪要/.test(t.name) && ok(t)) ?? ts.find(t => /总结|大事记|日志|编年|记录/.test(t.name) && ok(t))
        ?? ts.find(t => col(t, BRIEF) > 0 && col(t, /纪要/) > 0);
}
const NOW = /当前时间|^时间$|cur_?time|current_?time/i;
function findGlobal(ts, skip) {
    const ok = t => t !== skip && col(t, NOW, /上轮|上次|经过/) > 0;
    return ts.find(t => /全局|世界|状态/.test(t.name) && ok(t)) ?? ts.find(ok);
}
const NAME = /姓名|名字|名称|^name$/i;
function findPeople(ts) {
    const ok = t => !/主角/.test(t.name) && col(t, NAME) > 0;
    return ts.find(t => /角色|人物|npc|人员/i.test(t.name) && ok(t));
}
const DEAD = /死亡|已死|身亡|阵亡|陨落|殒命|去世|已故|遇害|丧生/;
const PRIVATE = /选项|背包|物品|技能|装备|大纲|主角/;

/* 读当前的表。认不出任何东西就是 null */
export function dbState() {
    const a = api();
    if (typeof a?.exportTableAsJson !== 'function') return null;
    let ts;
    try { ts = sheets(a.exportTableAsJson()); } catch (e) { console.warn('[stforum] 读数据库失败', e); return null; }
    if (!ts.length) return null;
    const log = findLog(ts), glob = findGlobal(ts, log), ppl = findPeople(ts);

    let logs = [];
    if (log) {
        const ib = col(log, BRIEF), iff = col(log, FULL, BRIEF), it = col(log, /时间/), ip = col(log, /地点|位置/), ic = col(log, /编码|索引|编号/);
        logs = log.rows.map(r => {
            const brief = at(r, ib), full = at(r, iff), time = at(r, it);
            return { brief, full, time, place: at(r, ip), key: at(r, ic) || fnv(`${time}|${brief}|${full.slice(0, 80)}`) };
        }).filter(x => x.brief || x.full);
    }
    let now = null, nowText = '', place = '';
    if (glob?.rows.length) {
        const r = glob.rows[0];
        nowText = at(r, col(glob, NOW, /上轮|上次|经过/));
        now = dbTime(nowText);
        const rank = h => (/主要/.test(h) ? 0 : /次要/.test(h) ? 1 : 2);
        const places = glob.head.map((h, i) => [h, i]).filter(([h, i]) => i > 0 && /地点|地区|位置|场景/.test(h) && !/上轮|上次/.test(h)).sort((x, y) => rank(x[0]) - rank(y[0]));
        place = [...new Set(places.map(([, i]) => r[i]).filter(Boolean))].join(' · ');
    }
    let people = [];
    if (ppl) {
        const iname = col(ppl, NAME), iin = col(ppl, /一句话|介绍|简介/) > 0 ? col(ppl, /一句话|介绍|简介/) : col(ppl, /身份/), ist = col(ppl, /离场|在场|状态|存活/), ipa = col(ppl, /过往|经历|近况/);
        people = ppl.rows.map(r => {
            const raw = at(r, iname), status = at(r, ist);
            return { name: raw.replace(/[（(][^）)]*[)）]/g, '').trim(), intro: at(r, iin), past: at(r, ipa), dead: DEAD.test(`${raw} ${status}`) };
        }).filter(p => p.name);
    }
    const me = ts.find(t => /主角/.test(t.name) && t.rows.length);
    const meText = me ? cut(me.head.map((h, i) => (i > 0 && me.rows[0][i] && me.rows[0][i].length <= 80 ? `${h}：${me.rows[0][i]}` : '')).filter(Boolean).join('；'), 400) : '';
    const other = ts.filter(t => ![log, glob, ppl, me].includes(t) && t.rows.length && !PRIVATE.test(t.name)).map(t => ({
        name: t.name, text: cut(t.rows.map(r => t.head.map((h, i) => (i > 0 && r[i] ? `${h}：${cut(r[i], 120)}` : '')).filter(Boolean).join('；')).join('\n'), 1200),
    }));
    if (!logs.length && !people.length && now == null) return null;
    return { now, nowText, place, logs, people, me: meText, other };
}

/* 建站用的一块资料 */
export function dbBuild(st) {
    if (!st) return '';
    const out = [];
    if (st.nowText || st.place) out.push(`【现在】${[st.nowText, st.place].filter(Boolean).join('，')}`);
    if (st.logs.length) {
        const lines = [];
        let used = 0;
        for (let i = st.logs.length - 1; i >= 0 && used < 6000; i--) {
            const x = st.logs[i], l = `${x.time ? `${x.time}｜` : ''}${x.brief || cut(x.full, 60)}`;
            lines.unshift(l);
            used += l.length;
        }
        if (lines.length < st.logs.length) lines.unshift(`（更早的 ${st.logs.length - lines.length} 段略）`);
        out.push(`【剧情经过，按先后，一段一句】\n${lines.join('\n')}`);
        const recent = st.logs.filter(x => x.full).slice(-3);
        if (recent.length) out.push(`【最近几段的详细纪要】\n${recent.map(x => `${x.time ? `${x.time}${x.place ? `｜${x.place}` : ''}\n` : ''}${cut(x.full, 800)}`).join('\n\n')}`);
    }
    if (st.people.length) {
        const lines = [];
        let used = 0;
        for (const p of st.people.slice(0, 40)) {
            const l = `${p.name}${p.dead ? '（已死）' : ''}：${cut(p.intro, 80)}${p.past ? `；${cut(p.past, 120)}` : ''}`;
            if (used + l.length > 4000) break;
            lines.push(l);
            used += l.length;
        }
        out.push(`【故事里的重要人物】（论坛上的人不一定认识他们：只有公开身份、出过名、做过公开的事的才可能被听说）\n${lines.join('\n')}`);
    }
    if (st.me) out.push(`【主角】${st.me}`);
    let rest = 3000;
    for (const t of st.other) {
        if (rest <= 0) break;
        const s = cut(t.text, rest);
        out.push(`【${t.name}】\n${s}`);
        rest -= s.length;
    }
    return out.join('\n\n');
}

/* 结算时和上次比。f.gen.db = { t, keys, ppl, lent }
 * dt：数据库里的当前时间往后走了多久（往回走、一下跳了一年以上的当作重来，只换基准）。
 *     数据库还没填新时间时由模型估的那段记在 lent 里，之后数据库的时间追上来，扣掉已经算过的。
 * text：新记的纪要（只算最后一条见过的之后的；合并、导入的不算）、新出现的重要人物、死了的人；问过传开的事（ok）才换基准（commit）。
 * 时间加到论坛上以后才记（tick，more：这次模型估的） */
export function dbCheck(f, st = dbState()) {
    if (!st || f.gen.dbOff) return null;
    const keys = st.logs.map(x => x.key).slice(-400).join(' ');
    const ppl = Object.fromEntries(st.people.map(p => [p.name, p.dead ? 1 : 0]));
    const b = f.gen.db;
    if (!b) { f.gen.db = { t: st.now, keys, ppl, lent: 0 }; return { st, dt: 0, text: '', n: 0, commit() {}, tick() {} }; }
    // 时间算好了先不记：结算中途取消的话下次还要算
    let dt = 0, lent = b.lent || 0;
    if (st.now != null && b.t != null) {
        const raw = st.now - b.t;
        if (raw < 0 || raw > 366 * D) lent = 0;
        else { dt = Math.max(0, raw - lent); lent = Math.max(0, lent - raw); }
    }
    const tick = (more = 0) => { if (st.now != null) b.t = st.now; b.lent = lent + more; };

    const had = new Set(String(b.keys ?? '').split(' ').filter(Boolean));
    let last = -1;
    st.logs.forEach((x, i) => { if (had.has(x.key)) last = i; });
    let fresh = had.size ? st.logs.slice(last + 1).filter(x => !had.has(x.key)) : st.logs;
    if (fresh.length > 30) fresh = [];
    const old = b.ppl ?? {};
    // 一下多出一大批人是导入的，不算
    let come = st.people.filter(p => !(p.name in old));
    if (come.length > 12) come = [];
    const born = come.filter(p => !p.dead), died = st.people.filter(p => p.dead && (old[p.name] === 0 || come.includes(p)));
    const parts = [], lines = [];
    let used = 0;
    for (let i = fresh.length - 1; i >= 0 && used < 3000; i--) {
        const x = fresh[i], l = `${x.time ? `${x.time}｜` : ''}${x.place ? `${x.place}｜` : ''}${x.brief ? `${x.brief}：` : ''}${cut(x.full, 400)}`;
        lines.unshift(l);
        used += l.length;
    }
    if (lines.length) parts.push(`新记的剧情纪要：\n${lines.join('\n')}`);
    if (born.length) parts.push(`新出现的重要人物：\n${born.map(p => `${p.name}：${cut(p.intro, 60)}`).join('\n')}`);
    if (died.length) parts.push(`死了的人：\n${died.map(p => `${p.name}：${cut(p.intro, 60)}`).join('\n')}`);
    return { st, dt, text: parts.join('\n\n'), n: fresh.length + born.length + died.length, tick, commit() { b.keys = keys; b.ppl = ppl; } };
}

/* 表格更新时叫一下（数据库比本插件晚加载：拿不到 API 就过一会再试） */
let watching = null;
export function dbWatch(cb) {
    const a = api();
    if (typeof a?.registerTableUpdateCallback !== 'function') return false;
    if (watching) try { a.unregisterTableUpdateCallback?.(watching); } catch { /* 旧的 */ }
    watching = data => { try { cb(data); } catch (e) { console.warn('[stforum] 数据库回调出错', e); } };
    a.registerTableUpdateCallback(watching);
    return true;
}

/* 和上次比有没有变：时间、纪要、人物（回调很频繁：切聊天、重新发布都会叫） */
export function dbChanged(f) {
    const b = f?.gen?.db;
    if (!b || f.gen.dbOff) return false;
    const st = dbState();
    if (!st) return false;
    if (st.now != null && st.now !== b.t) return true;
    if (st.logs.map(x => x.key).slice(-400).join(' ') !== b.keys) return true;
    return st.people.some(p => b.ppl?.[p.name] !== (p.dead ? 1 : 0));
}
