/* 事后核对分区（改版 r4）：帖子列表写完后，用一个很短的请求核对每个标题是不是放对了分区。
 * 只看同一版块里的分区（不跨版块挪），挪过去的分区作者也得有发帖权限。失败了就算了，不影响生成 */
import { ask } from '../llm.js';
import { config } from '../config.js';
import { canPost, hasGroups, sectionIn } from '../struct.js';

const live = b => (b?.sections ?? []).filter(s => !s.off);
const cut = (t, n) => { const s = String(t ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };

export function verifyPrompt(f, items) {
    const boards = [...new Set(items.map(x => x.t.board))].map(id => f.profile.boards.find(b => b.id === id)).filter(Boolean);
    const secs = boards.map(b => `【${b.name}】的分区：\n${live(b).map(s => `- ${s.name}：${cut([s.desc, s.guide].filter(Boolean).join('；'), 120) || '（没有说明）'}${s.anon ? '（匿名区）' : ''}`).join('\n')}`).join('\n');
    const rows = items.map((x, i) => `#${i + 1} [${f.profile.boards.find(b => b.id === x.t.board)?.name}] 现在在：${sectionIn(f.profile.boards.find(b => b.id === x.t.board), x.t.section)?.name ?? '无'}｜${x.t.title}｜${cut(x.t.excerpt, 50)}`).join('\n');
    return `${secs}

下面是刚写好的帖子。判断每个帖子按内容应该在所在版块的哪个分区。
${rows}

每帖一行，格式：#编号 分区名
只能填上面列出的、这个版块里的分区名。拿不准就填它现在所在的分区。不要解释。`;
}

export function parseVerify(text, n) {
    const out = new Map();
    for (const raw of String(text ?? '').split('\n')) {
        const m = raw.match(/^\s*[#＃]?\s*(\d+)\s*[.、:：)]?\s*(.+?)\s*$/);
        if (m && +m[1] >= 1 && +m[1] <= n) out.set(+m[1], m[2].replace(/^[「【\[]|[」】\]]$/g, '').trim());
    }
    if (!out.size) throw new Error('没有读到任何一行');
    return out;
}

/* tids：这批新写的帖子。返回挪了几个 */
export async function verifySections(f, tids, signal) {
    if (config().gen?.verify === false) return 0;
    const items = tids.map(id => f.threads[id]).filter(t => t && t.section && live(f.profile.boards.find(b => b.id === t.board)).length > 1).map(t => ({ t }));
    if (!items.length) return 0;
    let got;
    try {
        got = await ask({ system: '你在帮一个论坛核对帖子有没有放错分区。只按格式输出。', prompt: verifyPrompt(f, items), parse: text => parseVerify(text, items.length), signal, role: 'thread', bare: true, retries: 0 });
    } catch (e) {
        if (e?.name === 'AbortError') throw e;
        console.warn('[stforum] 核对分区失败，跳过', e);
        return 0;
    }
    let moved = 0;
    items.forEach((x, i) => {
        const name = got.get(i + 1);
        if (!name) return;
        const b = f.profile.boards.find(bb => bb.id === x.t.board);
        const to = live(b).find(s => s.name === name) ?? live(b).find(s => name.includes(s.name));
        if (!to || to.id === x.t.section) return;
        const a = f.accounts[x.t.author];
        if (hasGroups(f) && a?.group && !canPost(f, a.group, b.id, to.id)) return;
        x.t.section = to.id;
        moved++;
    });
    if (moved) console.info(`[stforum] 核对分区：挪了 ${moved} 个帖子`);
    return moved;
}
