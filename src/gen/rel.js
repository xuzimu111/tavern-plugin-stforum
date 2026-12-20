/* 关系（v0.10.17）：每个人对用户有一个关系值（account.rel.v），代码按互动加减，私信里模型再打一个好感（-2 到 +2）。不随时间变淡。
 * 档位：陌生 / 认识 / 熟人 / 朋友 / 挚友，往负的是 不对付 / 对头。熟人以上有「你们之间的事」（memo，几行），私信、见面后更新 */
import { ask } from '../llm.js';
import { SYSTEM, forumContext, relMemoPrompt } from './prompts.js';
import { plain } from '../ui.js';
import { descOf } from './thread.js';

const M = 60e3, H = 60 * M, D = 24 * H;
/* [下限, 叫法, 档] 从高到低；档：2 挚友 … -2 对头，0 陌生（不显示） */
const TIERS = [[28, '挚友', 4], [14, '朋友', 3], [6, '熟人', 2], [2, '认识', 1], [-2.99, '', 0], [-7.99, '不对付', -1], [-Infinity, '对头', -2]];
export const tierOf = v => TIERS.find(([min]) => (v ?? 0) >= min);
/* 用户眼里的关系：{v, name, lv}；lv 4 挚友 … 1 认识，0 陌生，-1 不对付，-2 对头 */
export function relOf(f, id) {
    const v = f.accounts[id]?.rel?.v ?? 0, [, name, lv] = tierOf(v);
    return { v, name, lv };
}
/* 加减关系值（-30 到 60）；第一次来往记下时间 */
export function bumpRel(f, id, dv, at = f.clock.now) {
    const a = f.accounts[id];
    if (!a || id === f.me || a.kind === 'system' || a.kind === 'official' || !dv) return;
    const r = a.rel ??= { v: 0, since: at };
    r.v = Math.max(-30, Math.min(60, Math.round((r.v + dv) * 10) / 10));
}
/* 给提示词的：你和对方是什么关系、你们之间的事 */
export function relLine(f, a, { you = '你', them = '对方', both = '你们' } = {}) {
    const r = a.rel, { name, lv } = relOf(f, a.id);
    if (!r || !lv) return '';
    const days = Math.max(1, Math.round((f.clock.now - (r.since ?? f.clock.now)) / D));
    const how = lv > 0 ? `${you}和${them}是论坛上的${name}（来往了大约 ${days} 天）` : `${you}和${them}${name === '对头' ? '是对头' : '不太对付'}（之前在论坛上有过节）`;
    return how + (r.memo?.length ? `；${both}之间的事：${r.memo.join('；')}` : '');
}

/* 你们之间的事：熟人以上、私信又聊了 6 条以上或者见过面，写 / 重写几行（一次结算最多 limit 个） */
export async function relMemos(f, signal, limit = 2) {
    const me = f.accounts[f.me];
    const todo = [];
    for (const a of Object.values(f.accounts)) {
        const r = a.rel;
        if (!r || Math.abs(relOf(f, a.id).lv) < 2 || a.id === f.me) continue;
        const d = Object.values(f.dms ?? {}).find(x => x.with === a.id);
        const n = d?.msgs.length ?? 0;
        const met = Object.values(f.dates ?? {}).filter(x => x.with === a.id && x.status === 'met' && (x.doneAt ?? 0) > (r.memoAt ?? 0));
        if (n - (r.memoN ?? 0) < 6 && !met.length) continue;
        if (r.memoTry?.n >= 2 && r.memoTry.at === n) continue;
        todo.push([a, d, n]);
    }
    for (const [a, d, n] of todo.slice(0, limit)) {
        const r = a.rel;
        const say = m => m.photo ? '[照片]' : m.date ? '[约定卡]' : plain(m.text, 80);
        const history = (d?.msgs ?? []).slice(-30).map(m => `${m.from === f.me ? me.name : a.name}：${say(m)}`).join('\n');
        const dates = Object.values(f.dates ?? {}).filter(x => x.with === a.id && ['met', 'missed', 'cancelled'].includes(x.status))
            .map(x => `${x.status === 'met' ? '见过面' : x.status === 'missed' ? '约了没见成' : '约了又取消'}：${x.what || x.place}${x.outcome ? `，${x.outcome}` : ''}`).slice(-3);
        try {
            const lines = await ask({
                system: SYSTEM, context: forumContext(f), signal, role: 'thread',
                prompt: relMemoPrompt({ who: a.name, desc: descOf(f, a), me: me.name, rel: relOf(f, a.id).name, memo: r.memo ?? [], history, dates }),
                parse: text => {
                    const ls = text.split('\n').map(x => x.trim()).filter(x => /^[-•·*]\s*/.test(x)).map(x => plain(x.replace(/^[-•·*]\s*/, ''), 60)).filter(Boolean);
                    if (ls.length < 1) throw new Error('没写出来');
                    return ls.slice(0, 6);
                },
            });
            Object.assign(r, { memo: lines, memoAt: f.clock.now, memoN: n });
            delete r.memoTry;
        } catch (e) {
            if (e?.name === 'AbortError') throw e;
            r.memoTry = r.memoTry?.at === n ? { at: n, n: r.memoTry.n + 1 } : { at: n, n: 1 };
            console.warn('[stforum] 写你们之间的事失败', e);
        }
    }
}
