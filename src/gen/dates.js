/* 约定：私信里任意一方发卡，另一方接受才算。接受后带进聊天（往发给聊天模型的内容里附一段），
 * 见没见由结算时判断剧情时间的那个请求顺手判断。时间按剧情算：论坛自己走的那部分不算 */
import { plain } from '../ui.js';
import { touch } from '../store.js';
import { cleanMessage } from './context.js';
import { cardText, wantCard } from './cards.js';
import { ask } from '../llm.js';
import { SYSTEM, forumContext, briefPrompt } from './prompts.js';
import { relLine } from './rel.js';
import { config } from '../config.js';

const ctx = () => SillyTavern.getContext();
const M = 60e3, H = 3600e3, D = 86400e3;
const pad = n => String(n).padStart(2, '0');
const dayStart = ms => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };

export const DAYS = [[0, '今天'], [1, '明天'], [2, '后天'], [3, '三天后'], [7, '一周后']];
export const LIVE = ['pending', 'accepted'];

/* 发卡那一刻往后数第几天、几点（论坛时间，按 UTC 墙上时间存） */
export const whenAt = (from, day, h, m) => dayStart(from) + day * D + h * H + m * M;

/* 卡片上显示的时间：相对 now 的今天、明天，再远写日期 */
export function whenText(at, now) {
    const d = new Date(at), hm = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
    const days = Math.round((dayStart(at) - dayStart(now)) / D);
    const word = { [-1]: '昨天', 0: '今天', 1: '明天', 2: '后天' }[days];
    return `${word ?? `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`} ${hm}`;
}

const CN = { 零: 0, 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const cnNum = s => {
    if (/^\d+$/.test(s)) return +s;
    if (s.length === 1) return CN[s] ?? NaN;
    if (s[0] === '十') return 10 + (CN[s[1]] ?? 0);
    if (s[1] === '十') return CN[s[0]] * 10 + (CN[s[2]] ?? 0);
    return NaN;
};
/* 模型写的「明天21点」「后天晚上九点半」：认不出时间就是明晚八点 */
export function parseWhen(text, from) {
    const s = String(text);
    const dm = /(大后天|后天|明天|明晚|今晚|今天|三天后|一周后|下周)/.exec(s)?.[1];
    const day = { 今天: 0, 今晚: 0, 明天: 1, 明晚: 1, 后天: 2, 大后天: 3, 三天后: 3, 一周后: 7, 下周: 7 }[dm] ?? 1;
    const tm = /([零一两二三四五六七八九十\d]{1,3})\s*[点:：时](半|[零一两二三四五六七八九十\d]{1,3}\s*分?)?/.exec(s);
    let h = tm ? cnNum(tm[1]) : 20, m = 0;
    if (tm?.[2]) m = tm[2] === '半' ? 30 : cnNum(tm[2].replace(/\s*分/, '')) || 0;
    if (!Number.isFinite(h) || h > 24) h = 20;
    if (h < 12 && /晚|下午|傍晚|夜/.test(s) || (dm === '明晚' || dm === '今晚') && h < 12) h += 12;
    let at = whenAt(from, day, h % 24, Math.min(59, m));
    if (at <= from) at += D;
    return at;
}

/* 约定卡：同时作为一条私信放进对话 */
export function makeDate(f, d, by, at, place, what, msgAt = f.clock.now) {
    const id = `dt${f.seq++}`;
    touch();
    const x = { id, dm: d.id, with: d.with, by, created: f.clock.now, at, place: plain(place, 30), what: plain(what, 60), status: 'pending' };
    (f.dates ??= {})[id] = x;
    d.msgs.push({ from: by, at: msgAt, text: `[约定] ${x.place}`, date: id });
    return x;
}

/* 剧情这会儿停在哪：最后一条聊天消息的结尾。聊天模型看剧情本身就知道离定下时过了多久，不用等论坛结算 */
export function chatAnchor() {
    const m = [...(ctx().chat ?? [])].reverse().find(x => !x.is_system && x.mes);
    if (!m) return '';
    const t = cleanMessage(m.mes).replace(/\s+/g, ' ').trim();
    return t.length > 50 ? `…${t.slice(-50)}` : t;
}

/* 接受：从这一刻的剧情时间起，再过多久到点（论坛时间里还差多久就是剧情里还差多久） */
export function acceptDate(f, x) {
    wantCard(f.accounts[x.with]);
    const c = f.clock;
    touch();
    x.status = 'accepted';
    x.anchor = chatAnchor();
    x.story = { at: c.story ?? 0, due: (c.story ?? 0) + Math.max(0, x.at - c.now) };
}

export const STATUS = { accepted: '已接受', declined: '已拒绝', cancelled: '已取消', met: '见过了', missed: '没去成' };
export const dateLine = (x, now) => `${whenText(x.at, now)}｜${x.place}${x.what ? `｜${x.what}` : ''}`;

const agoText = ms => ms < 20 * M ? '刚刚' : ms < 20 * H ? `约 ${Math.max(1, Math.round(ms / H))} 小时前` : `约 ${Math.round(ms / D)} 天前`;
const descShort = a => [a.persona?.traits?.split('；').slice(0, 2).join('，'), a.persona?.voice?.split('；')[0]].filter(Boolean).join('；');

/* 附在聊天里的那段：接受了还没了结的约定、用户接了还没交付的委托 */
export function noteText(f) {
    if (!f || f.gen?.sample) return '';
    const c = f.clock, me = f.accounts?.[f.me]?.name ?? '主角', site = f.profile?.name ?? '论坛';
    const dates = Object.values(f.dates ?? {}).filter(x => x.status === 'accepted');
    const tasks = Object.values(f.tasks ?? {}).filter(k => k.takenBy === f.me && k.status === 'taken' && !k.mine?.delivered);
    const feed = relayText(f);
    if (!dates.length && !tasks.length) return feed;
    const out = [`【论坛上的事】主角在论坛「${site}」上用的网名是「${me}」。下面是主角在论坛上答应下来的事，只是背景：主角去做了才会发生，不要主动往这里引；剧情里已经发生过的，就当它过去了。`];
    for (const x of dates) {
        const a = f.accounts[x.with];
        if (!a) continue;
        const when = x.anchor ? `时间是定下时说的「${whenText(x.at, x.created)}」，定下时剧情停在「${x.anchor}」那里，从那会儿往后算` : `时间是定下时说的「${whenText(x.at, x.created)}」（剧情里${agoText((c.story ?? 0) - (x.story?.at ?? 0))}定的）`;
        const real = cardText(f, a), d = f.dms[x.dm], t = f.threads[d?.invite?.tid];
        // 关系、之间的事、上次见面（关系到了熟人以上或者不对付才有）
        const rel = relLine(f, a, { you: a.name, them: '主角', both: '他们' });
        const last = Object.values(f.dates ?? {}).filter(y => y.with === a.id && y.id !== x.id && y.status === 'met' && y.outcome).sort((p, q) => (q.doneAt ?? 0) - (p.doneAt ?? 0))[0];
        out.push([
            `- 约定：和网友「${a.name}」（${descShort(a)}）约好见面${x.what ? `：${x.what}` : ''}；地点 ${x.place}；${when}。`,
            t && `  来由：${a.name} 是看了主角的帖子《${t.title}》来的。`,
            rel && `  关系：${rel}。`,
            last && `  上次见面：${last.what || last.place}，${last.outcome}。`,
            x.brief?.length ? `  要点：${x.brief.join('；')}。` : lastWords(f, d) && `  私信里最后说的：${lastWords(f, d)}`,
            x.memo && `  主角的备注（和上面不一样时以这个为准）：${x.memo}`,
            real ? `  对方的真实情况：${real}。见面时照这个写，对外说的和实际不一样的地方，主角见了面可能会发现。` : '  对方长什么样你自己定，和人设对得上。',
        ].filter(Boolean).join('\n'));
    }
    for (const k of tasks) {
        const a = f.accounts[k.issuer];
        out.push(`- 委托：接了「${k.title}」，委托人「${a?.name ?? '某人'}」；${k.summary || '详情见帖子'}；地点 ${k.location}；报酬 ${k.reward}${k.mine?.anchor ? `；接下时剧情停在「${k.mine.anchor}」那里` : ''}。`);
    }
    if (feed) out.push(feed);
    return out.join('\n');
}

/* ===== 改版新增：回传正文 =====
 * 帖子上点「📌 回传」→ 论坛模型写一句概要（待确认）→ 用户在「社区记忆」里看、改、确认 → 确认了才附进正文。
 * 只带最近确认的 RELAY_MAX 条；匿名一律不带网名 */
export const RELAY_MAX = 3, RELAY_LEN = 60;
export const RELAY_HEAD = '【论坛回传】下面是主角在学校论坛上刷到的内容概要。论坛大家都在刷，正文里的人可能也看过或听说过，可以在合适的时候自然地提起、议论；但不用每轮都提，没有人知道匿名帖是谁发的，也不要替主角发帖。';

export const relaySent = f => (f?.relay ?? []).filter(x => x.status === 'sent').sort((a, b) => (b.sentAt ?? 0) - (a.sentAt ?? 0));

export function relayText(f) {
    if (!f || f.gen?.sample) return '';
    const items = relaySent(f).slice(0, RELAY_MAX);
    if (!items.length) return '';
    const head = (config().gen.relayHead ?? '').trim() || RELAY_HEAD;
    return [head, ...items.map(x => `- ${x.text}`)].join('\n');
}

/* 给写概要用的帖子材料：不带任何网名 */
function relaySource(f, t) {
    const op = f.posts[`${t.id}#1`];
    const b = f.profile?.boards?.find(x => x.id === t.board)?.name ?? '';
    const replies = (t.floors ?? []).slice(1).map(id => f.posts[id]).filter(p => p && !p.deleted && p.text)
        .sort((a, c) => (c.likes ?? 0) - (a.likes ?? 0)).slice(0, 6).map(p => `- ${plain(p.text, 80)}`);
    return [`版块：${b}`, `标题：${t.title}`, `楼主（${t.author === f.me ? '主角自己' : '某人'}）：${plain(op?.text ?? t.excerpt ?? '', 300)}`, `回复数：${t.replies}`, replies.length ? `部分回复：\n${replies.join('\n')}` : ''].filter(Boolean).join('\n');
}

const relayFallback = (f, t) => plain(`${t.title}：${plain(f.posts[`${t.id}#1`]?.text ?? t.excerpt ?? '', 30)}`, RELAY_LEN);

/* 新建一条待确认的回传，并让模型写概要。写不出来就用标题+开头顶上 */
export async function relayAdd(f, tid) {
    const t = f?.threads?.[tid];
    if (!t) return null;
    const list = (f.relay ??= []);
    const old = list.find(x => x.tid === tid && x.status !== 'sent');
    if (old) return old;
    const x = { id: `rl${f.seq++}`, tid, title: t.title, text: '', status: 'writing', created: f.clock?.now ?? 0 };
    list.unshift(x);
    touch();
    try {
        x.text = await ask({
            system: SYSTEM, context: forumContext(f), role: 'thread', retries: 1, bare: true,
            prompt: `把下面这个论坛帖子压缩成一句话概要，给另一个写故事的作者参考。\n要求：\n- 只写一句，不超过50个汉字；\n- 写清楚帖子在说什么、大家大致什么反应；\n- 不写任何网名或真实姓名，发帖人一律说“有人”或“有人匿名”；\n- 不要思考过程、不要标题、不要解释，只输出一行，格式是：概要：（这一句话）\n\n${relaySource(f, t)}`,
            parse: text => {
                // 先去掉思维链、<think> 这类整块，再找「概要：」那一行（有多个取最后一个）；都没有时取最后一句像样的话
                const raw = String(text ?? '').replace(/<(think|thinking|story_prep|cot)[^>]*>[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, '');
                const tagged = [...raw.matchAll(/概要[:：]\s*(.+)/g)].map(m => m[1].trim()).filter(x => x && !/^[（(]/.test(x));
                const clean = l => l.replace(/^[-*•#>\s「“"]+|[」”"\s]+$/g, '').trim();
                const lines = raw.split('\n').filter(l => !/^\s*#/.test(l)).map(clean).filter(l => l.length >= 6 && l.length <= 140 && !/^(好的|以下|思考|分析|场记|确认|#)/.test(l) && !/[:：]$/.test(l));
                const line = clean(tagged.at(-1) ?? lines.at(-1) ?? '');
                if (!line) throw new Error('没写出概要');
                return plain(line, RELAY_LEN);
            },
        });
    } catch (e) {
        console.warn('[stforum] 写回传概要失败', e);
        x.text = relayFallback(f, t);
        x.err = true;
    }
    x.status = 'draft';
    touch();
    return x;
}

export function relaySet(f, id, patch) {
    const x = (f?.relay ?? []).find(r => r.id === id);
    if (!x) return null;
    Object.assign(x, patch);
    if (patch.status === 'sent') x.sentAt = Date.now();
    touch();
    syncNote(f);
    return x;
}

export function relayDel(f, id) {
    if (!f?.relay) return;
    f.relay = f.relay.filter(r => r.id !== id);
    touch();
    syncNote(f);
}

/* 要点没写出来时：私信里最后几条原文 */
function lastWords(f, d) {
    const msgs = (d?.msgs ?? []).filter(m => !m.date).slice(-4);
    return msgs.map(m => `${f.accounts[m.from]?.name ?? '?'}：${m.photo ? '[照片]' : plain(m.text, 50)}`).join(' / ');
}

/* 约定要点：接受以后读原帖、私信、卡片写几行，带进聊天；之后私信里又聊了就重写。一次最多写 3 个，写不出来同一段私信最多试两次 */
export async function briefDates(f, signal, limit = 3) {
    let n = 0;
    for (const x of Object.values(f.dates ?? {})) {
        if (x.status !== 'accepted' || n >= limit) continue;
        const d = f.dms[x.dm], a = f.accounts[x.with], me = f.accounts[f.me];
        if (!d || !a) continue;
        const at = Math.max(0, ...d.msgs.map(m => m.at));
        if ((x.brief && x.briefAt >= at) || (x.briefTry?.at === at && x.briefTry.n >= 2)) continue;
        n++;
        const t = f.threads[d.invite?.tid], op = t && f.posts[`${t.id}#1`];
        const history = d.msgs.slice(-20).map(m => `${m.from === f.me ? me.name : a.name}：${m.date ? `[约定卡：${dateLine(f.dates?.[m.date] ?? x, m.at)}]` : m.photo ? '[发了一张照片]' : plain(m.text, 150)}`).join('\n');
        try {
            x.brief = await ask({
                system: SYSTEM, context: forumContext(f), signal, role: 'thread',
                prompt: briefPrompt({ me: me.name, who: a.name, post: t && `《${t.title}》${plain(op?.text ?? t.excerpt ?? '', 300)}`, card: `${dateLine(x, x.created)}（${x.by === f.me ? me.name : a.name}发的）`, history }),
                parse: text => {
                    // 有「- 」开头的只要这些（前面的客套话不要）；都没有时至少两行才算
                    const all = text.split('\n').map(l => l.trim()).filter(l => l && !/^【/.test(l) && !/[:：]$/.test(l) && !/^[-•*·\s]*[…\.]+$/.test(l));
                    const BUL = /^(?:[-•*·]|\d+[.、)])\s*/;
                    const use = all.some(l => BUL.test(l)) ? all.filter(l => BUL.test(l)) : all.length >= 2 ? all : [];
                    const lines = use.map(l => plain(l.replace(BUL, ''), 80)).filter(Boolean).slice(0, 5);
                    if (!lines.length) throw new Error('没写出要点');
                    return lines;
                },
            });
            x.briefAt = at;
            delete x.briefTry;
        } catch (e) {
            if (e?.name === 'AbortError') throw e;
            console.warn('[stforum] 写约定要点失败', e);
            x.briefTry = { at, n: x.briefTry?.at === at ? x.briefTry.n + 1 : 1 };
        }
        touch();
    }
    return n;
}

/* 写进酒馆：扩展提示词，放在聊天记录里倒数第四条的位置；没有就清掉。切聊天时酒馆会清空，要重新写 */
export function syncNote(f) {
    const c = ctx();
    if (!c.setExtensionPrompt) return;
    try { c.setExtensionPrompt('stforum', noteText(f), 1, Math.max(0, +config().gen.relayDepth || 4), false, 0); } catch (e) { console.warn('[stforum] 写聊天提示词失败', e); }
}

/* 判断剧情时间的请求里顺手问的：约定见没见、委托做没做 */
export function judgeItems(f) {
    const items = [];
    for (const x of Object.values(f.dates ?? {})) {
        if (x.status !== 'accepted') continue;
        const a = f.accounts[x.with];
        items.push({ kind: 'date', ref: x, label: `约定#${items.filter(i => i.kind === 'date').length + 1}`, text: `主角和网友「${a?.name}」约在 ${x.place}${x.what ? `（${x.what}）` : ''}，时间 ${whenText(x.at, x.created)}` });
    }
    for (const k of Object.values(f.tasks ?? {})) {
        if (k.takenBy !== f.me || k.status !== 'taken' || k.mine?.delivered) continue;
        items.push({ kind: 'task', ref: k, label: `委托#${items.filter(i => i.kind === 'task').length + 1}`, text: `主角接的委托「${k.title}」：${plain(k.summary || '', 60)}（地点 ${k.location}）` });
    }
    return items;
}
/* 「约定#1：见了｜……」「委托#2：做完了｜……」 */
export function parseJudge(text, items) {
    const got = new Map();
    for (const it of items) {
        const m = new RegExp(`${it.label}[:：]\\s*(见了|没见|没提到|做完了|没有|没做)(?:[｜|]\\s*(.+))?`).exec(text);
        if (m) got.set(it, { yes: m[1] === '见了' || m[1] === '做完了', no: m[1] === '没见', how: (m[2] ?? '').trim().slice(0, 80) });
    }
    return got;
}
