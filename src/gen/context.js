/* 读取卡面资料：角色卡、用户人设、世界书、聊天记录。都有字数上限 */
import { complete } from '../llm.js';
import { fnv, isDbEntry, dbState, dbBuild } from './db.js';
import { config } from '../config.js';

const ctx = () => SillyTavern.getContext();

const LIMIT = { wiNew: 4000, card: 3000, cardOther: 1200, persona: 1200, world: 30000, worldEntry: 600, index: 1500, chat: 16000, recent: 8000, msg: 1500, oldMsg: 500, chunk: 18000, chunkMax: 60000, chunks: 12, first: 1200 };

const cut = (s, n) => {
    s = String(s ?? '').trim();
    return s.length > n ? `${s.slice(0, n)}…` : s;
};

/* 提示词模板扩展（ST-Prompt-Template）的 <% %> 代码：对论坛没用；被截断的残句经过酒馆时还会被它拿去跑、报错（v0.11.6）。
 * 整段去掉，没收尾的从 <% 去到最后，落单的 %> 也去掉 */
export const noEjs = s => String(s ?? '').replace(/<%[\s\S]*?%>/g, '').replace(/<%[\s\S]*$/, '').replace(/%>/g, '');

const sub = s => {
    const t = noEjs(s);
    try { return ctx().substituteParams(t); } catch { return t; }
};

/* 聊天消息里常有状态栏、HTML、代码块，只留文字 */
export function cleanMessage(text) {
    return noEjs(text)
        .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function chatMessages() {
    return (ctx().chat ?? []).filter(m => m && !m.is_system && typeof m.mes === 'string' && m.mes.trim());
}

/* 选中的聊天：最近 range 条，0 是全部 */
function pickChat(range) {
    const msgs = chatMessages().map((m, i) => ({ ...m, no: i + 1 }));
    return range > 0 ? msgs.slice(-range) : msgs;
}

const line = (m, cap) => `${m.name}：${cut(cleanMessage(m.mes), cap)}`;

/* 太长的部分分段让模型整理成要点 */
async function summarize(part, total, opts) {
    const { onSub, signal, cache } = opts;
    // turn：当作一条对话发时的样子。单聊里用户和角色的话不带名字（和酒馆一样），群聊、旁白带上名字
    const group = !!ctx().groupId, main = ctx().name2;
    let lines = part.map(m => ({ no: m.no, text: line(m, LIMIT.oldMsg), user: !!m.is_user,
        turn: m.is_user || (!group && m.name === main) ? cut(cleanMessage(m.mes), LIMIT.oldMsg) : line(m, LIMIT.oldMsg) }));
    const size = lines.reduce((s, x) => s + x.text.length, 0);
    // 段数有上限：先加大每段，还放不下就均匀抽样
    let chunk = Math.max(LIMIT.chunk, Math.ceil(size / LIMIT.chunks));
    if (chunk > LIMIT.chunkMax) {
        const keep = Math.floor(lines.length * LIMIT.chunkMax * LIMIT.chunks / size);
        const step = lines.length / Math.max(1, keep);
        lines = Array.from({ length: keep }, (_, k) => lines[Math.floor(k * step)]);
        chunk = LIMIT.chunkMax;
    }
    const groups = [];
    let cur = [], used = 0;
    for (const l of lines) {
        if (used + l.text.length > chunk && cur.length) { groups.push(cur); cur = []; used = 0; }
        cur.push(l); used += l.text.length;
    }
    if (cur.length) groups.push(cur);
    const out = [];
    for (let g = 0; g < groups.length; g++) {
        const grp = groups[g];
        const key = `${grp[0].no}-${grp[grp.length - 1].no}`;
        onSub?.(`整理聊天 ${g + 1}/${groups.length}`);
        if (!cache[key]) {
            const ask = which => `${which}聊天记录的第 ${key} 条（共 ${total} 条）。用要点写出：
- 发生了哪些事（按先后）
- 出现的人物、身份和关系
- 地点、组织、世界设定的细节
- 哪些事旁人可能看到或听说
400 字以内。`;
            cache[key] = await complete({
                system: '你在整理角色扮演的聊天记录，给之后设计一个论坛做参考。只写要点，不评价，不续写。',
                prompt: `${ask('下面是')}

<聊天记录>
${grp.map(x => x.text).join('\n')}
</聊天记录>`,
                // 带预设时：这段聊天照酒馆的样子一条一条放（用户说的 user、其他人说的 assistant），最后才是整理的要求
                history: grp.map(x => ({ role: x.user ? 'user' : 'assistant', content: x.turn })), histPrompt: ask('上面是'),
                maxTokens: 1500, signal, onProgress: opts.onProgress,
            });
        }
        out.push(`【第 ${key} 条的要点】\n${cache[key]}`);
    }
    onSub?.('');
    return out.join('\n\n');
}

/* 聊天记录：放得下就原文；放不下时，最新的一段留原文，更早的整理成要点 */
export async function chatContext(range, opts = {}) {
    const msgs = pickChat(range);
    if (!msgs.length) return '';
    const total = chatMessages().length;
    const full = msgs.map(m => line(m, LIMIT.msg));
    const size = full.reduce((s, x) => s + x.length + 1, 0);
    if (size <= LIMIT.chat) return full.join('\n');
    const recent = [];
    let used = 0, k = msgs.length - 1;
    for (; k >= 0; k--) {
        const l = full[k];
        if (used + l.length > LIMIT.recent && recent.length) break;
        recent.unshift(l);
        used += l.length;
    }
    const older = msgs.slice(0, k + 1);
    const sums = older.length ? await summarize(older, total, { cache: opts.cache ?? {}, ...opts }) : '';
    return [sums, `【最近的聊天原文】\n${recent.join('\n')}`].filter(Boolean).join('\n\n');
}

export const chatSize = () => chatMessages().length;

/* 角色卡：单聊是当前角色，群聊是成员 */
export function characters() {
    const c = ctx();
    const out = [];
    if (c.groupId) {
        const g = c.groups?.find(x => x.id == c.groupId);
        for (const av of g?.members ?? []) {
            const ch = c.characters.find(x => x.avatar === av);
            if (ch && !g.disabled_members?.includes(av)) out.push({ name: ch.name, text: cut(sub(ch.description), LIMIT.cardOther), world: ch.data?.extensions?.world ?? '', avatar: ch.avatar });
            if (out.length >= 5) break;
        }
        return out;
    }
    const ch = c.characters?.[c.characterId];
    if (!ch) return out;
    const fields = c.getCharacterCardFields?.() ?? {};
    const parts = [
        fields.description && cut(noEjs(fields.description), LIMIT.card),
        fields.personality && `性格：${cut(noEjs(fields.personality), 800)}`,
        fields.scenario && `情景：${cut(noEjs(fields.scenario), 800)}`,
    ].filter(Boolean);
    out.push({ name: ch.name, text: parts.join('\n'), world: ch.data?.extensions?.world ?? '', avatar: ch.avatar });
    return out;
}

export function persona() {
    const fields = ctx().getCharacterCardFields?.() ?? {};
    return cut(noEjs(fields.persona), LIMIT.persona);
}

const WORLDISH = /世界|设定|背景|组织|势力|机构|地点|地图|城|区|规则|体系|能力|异能|历史|社会|常识|势力|门派|宗|国|种族|论坛|网络|局/;

/* ---------- 世界书条目：哪些论坛不读（v0.10.30）----------
 * 有的条目是写给聊天模型的格式（状态栏、变量、HTML），读进论坛会把格式带歪。
 * 建站页和论坛设定里按条目勾；像格式的默认不勾。存法 wi = { skip: [], keep: [] }（键是「书名::uid」）：
 * skip 是用户取消勾的普通条目，keep 是用户勾回来的像格式的条目；新加的条目照默认来 */
const FORMAT_TITLE = /状态栏|格式|输出|变量|美化|前端|模板|面板|initvar|mvu|html|css|正则|思维链|\bcot\b|小剧场|选项|指令|规则.*输出/i;
const FORMAT_BODY = /状态栏|输出格式|格式要求|按以下格式|按照以下格式|<\/?(?:div|span|details|summary|style|script|table|tr|td|br|font)\b|```|\{\{(?:setvar|getvar|addvar|setglobalvar)|<UpdateVariable>|_\.set\(|StatusPlaceHolder|<\/?\w+>[\s\S]*<\/?\w+>[\s\S]*<\/?\w+>[\s\S]*<\/?\w+>/i;
const titleOf = e => (e.comment || (e.key ?? []).join('/')).trim();
export const wiKey = (book, e) => `${book}::${e.uid}`;
export const looksFormat = e => FORMAT_TITLE.test(titleOf(e)) || FORMAT_BODY.test(e.content ?? '');
/* 改版 r4：论坛自己挂书（wi.books 是数组时）。挂进来的书条目全默认读，不再按格式过滤；
 * 文件上传的书存在 wi.files[书名] 里，不碰酒馆的世界书。没有 books 的老论坛照原来的读法 */
export const wiOwn = wi => Array.isArray(wi?.books);
export function wiUsed(wi, book, e) {
    const k = wiKey(book, e);
    if (wiOwn(wi)) return !wi.skip?.includes(k);
    return looksFormat(e) ? !!wi?.keep?.includes(k) : !wi?.skip?.includes(k);
}

/* 这个聊天会读到的世界书：角色的（含附加的）、聊天绑定的、全局选中的 */
async function bookNames(wi = null) {
    if (wiOwn(wi)) return wi.books.map(b => b.name).filter(Boolean);
    return mountedBooks();
}
/* 这个聊天在酒馆里挂着的书（老论坛用；设定页把老论坛转成自己挂书时也用它预填） */
export async function mountedBooks() {
    const c = ctx(), out = new Set(characters().map(x => x.world).filter(Boolean));
    if (c.chatMetadata?.world_info) out.add(c.chatMetadata.world_info);
    try {
        const w = await import('/scripts/world-info.js');
        for (const n of w.selected_world_info ?? []) out.add(n);
        const avatars = new Set(characters().map(x => x.avatar).filter(Boolean));
        for (const l of w.world_info?.charLore ?? []) if (avatars.has(l.name)) for (const n of l.extraBooks ?? []) out.add(n);
    } catch { /* 拿不到全局的就算了 */ }
    return [...out];
}

/* 酒馆里所有世界书的名字 */
export async function allBookNames() {
    try {
        const w = await import('/scripts/world-info.js');
        return [...(w.world_names ?? [])];
    } catch { return []; }
}
export async function loadBook(name) {
    const data = await ctx().loadWorldInfo(name);
    return Object.values(data?.entries ?? {});
}

async function bookEntries(names, all = false, wi = null) {
    const out = [];
    for (const name of names) {
        try {
            const file = wiOwn(wi) && wi.books.find(b => b.name === name)?.file;
            const data = file ? { entries: wi.files?.[name] ?? [] } : await ctx().loadWorldInfo(name);
            for (const e of Object.values(data?.entries ?? {})) if ((all || !e.disable) && e.content?.trim()) out.push({ ...e, book: name });
        } catch { /* 书不存在 */ }
    }
    return out;
}

/* 世界书快照（v0.11.3）：结算时和上次比，新出来的行当作这段时间发生的事（数据库这类插件每轮往世界书里写纪要）。
 * 只存每行的哈希。快照记所有条目（关着的、不读的也记），免得改了勾选、开了条目就把老内容当新的；
 * 新内容只取开着、论坛读的条目。短行、表格分隔线不算 */
/* skipDb：读数据库表格时，数据库写进世界书的条目不算（v0.11.5，新内容从表格里比） */
async function wiLines(wi, skipDb = false) {
    const out = [];
    for (const e of await bookEntries(await bookNames(wi), true, wi)) {
        if (skipDb && isDbEntry(e)) continue;
        const live = !e.disable && wiUsed(wi, e.book, e), title = titleOf(e) || '条目';
        for (const raw of noEjs(e.content).split('\n')) {
            const t = raw.trim();
            if (t.length < 8 || /^[|\-\s:=*#>]+$/.test(t)) continue;
            out.push({ h: fnv(t), t, live, title });
        }
    }
    return out;
}

/* 和快照比：snap 是新快照，text 是新出来的行（按条目分组，多了留后面的：纪要、日志往后加）。
 * 第一次（没有旧快照）、一下变了大半（换了书、刚绑上一本）只记快照，不算新内容 */
export async function wiFresh(wi, old, { skipDb = false } = {}) {
    const lines = await wiLines(wi, skipDb);
    const snap = [...new Set(lines.map(l => l.h))].join(' ');
    if (old == null) return { snap, text: '', n: 0 };
    const had = new Set(old.split(' ')), seen = new Set();
    const fresh = lines.filter(l => l.live && !had.has(l.h) && !seen.has(l.h) && seen.add(l.h));
    if (fresh.length > 150 && fresh.length > lines.length / 2) return { snap, text: '', n: 0 };
    const pick = [];
    let used = 0;
    for (let i = fresh.length - 1; i >= 0 && used < LIMIT.wiNew; i--) {
        const t = cut(sub(fresh[i].t), 600);
        pick.unshift({ ...fresh[i], t });
        used += t.length;
    }
    const groups = [];
    for (const l of pick) {
        if (groups.at(-1)?.title !== l.title) groups.push({ title: l.title, rows: [] });
        groups.at(-1).rows.push(l.t);
    }
    return { snap, text: groups.map(g => `【${g.title}】\n${g.rows.join('\n')}`).join('\n'), n: fresh.length };
}

/* 一本书的条目，给挂书面板用：file 为真时从 files 里取 */
export async function bookItems(name, files = null) {
    const raw = files ? (files[name] ?? []) : await loadBook(name);
    return raw.filter(e => !e.disable && e.content?.trim()).map(e => ({ key: wiKey(name, e), title: titleOf(e) || `条目 ${e.uid}`, db: isDbEntry(e) }));
}

/* 给勾选列表用：每本书的条目 */
export async function wiList(wi = null) {
    const names = await bookNames(wi);
    const all = await bookEntries(names, false, wi);
    return names.map(book => ({ book, entries: all.filter(e => e.book === book).map(e => ({ key: wiKey(book, e), title: titleOf(e) || `条目 ${e.uid}`, auto: looksFormat(e), db: isDbEntry(e), e })) })).filter(b => b.entries.length);
}

/* ST 按最近聊天会激活的条目 */
/* 自己挂书时：不用酒馆的激活（它只认聊天挂着的书），按关键词自己找。常驻的、关键词出现在最近聊天里的算触发 */
function keyHit(e, text) {
    if (e.constant) return true;
    for (const k of e.key ?? []) {
        const t = String(k ?? '').trim();
        if (!t) continue;
        const re = /^\/(.+)\/([a-z]*)$/i.exec(t);
        try { if (re ? new RegExp(re[1], re[2]).test(text) : text.toLowerCase().includes(t.toLowerCase())) return true; } catch { /* 坏正则 */ }
    }
    return false;
}
async function ownTriggered(wi, scan = null) {
    const lines = scan ?? chatMessages().slice(-20).map(m => `${m.name}: ${m.mes}`).reverse();
    const text = lines.join('\n');
    const es = (await bookEntries(await bookNames(wi), false, wi)).filter(e => wiUsed(wi, e.book, e) && keyHit(e, text));
    return es.map(e => e.content.trim()).join('\n');
}

async function triggered(scan = null, wi = null) {
    const c = ctx();
    if (wiOwn(wi)) { try { return await ownTriggered(wi, scan); } catch { return ''; } }
    try {
        const lines = scan ?? chatMessages().slice(-20).map(m => `${m.name}: ${m.mes}`).reverse();
        const r = await c.getWorldInfoPrompt(lines, c.maxContext || 8192, true);
        const depth = (r?.worldInfoDepth ?? []).flatMap(d => d.entries ?? []).join('\n');
        return [r?.worldInfoString, depth].filter(Boolean).join('\n');
    } catch (e) {
        console.warn('[stforum] 读取世界书失败', e);
        return '';
    }
}

/* 世界书：先放 ST 按最近聊天会激活的条目，再补跟世界观有关的条目，剩下的只列标题。不读的条目从里面去掉 */
export async function worldInfo({ scan = null, limit = LIMIT.world, index = true, wi = null, skipDb = false } = {}) {
    const entries = await bookEntries(await bookNames(wi), false, wi);
    const off = entries.filter(e => !wiUsed(wi, e.book, e) || (skipDb && isDbEntry(e)));
    const drop = text => {
        let t = text;
        for (const e of off) for (const v of new Set([e.content.trim(), sub(e.content).trim()])) if (v) t = t.split(v).join('');
        return t.replace(/\n{3,}/g, '\n\n').trim();
    };
    let activated = await triggered(scan, wi);
    activated = cut(drop(sub(drop(activated))), Math.round(limit * .75));
    if (!index) return activated;

    // 没被触发的条目也读（v0.10.31，原来只读标题像设定的，其余只给标题，人物、地点全靠模型猜）：
    // 设定类在前、常驻其次、其余按书里的顺序，每条最多 600 字，放不下的才只列标题
    const extra = [], titles = [];
    let used = activated.length;
    const rest = entries.filter(e => !off.includes(e) && !activated.includes(sub(e.content).trim().slice(0, 40)));
    rest.sort((a, b) => WORLDISH.test(titleOf(b)) - WORLDISH.test(titleOf(a)) || (b.constant ? 1 : 0) - (a.constant ? 1 : 0) || (a.order ?? 0) - (b.order ?? 0));
    for (const e of rest) {
        const body = `【${titleOf(e) || '条目'}】${cut(sub(e.content), LIMIT.worldEntry)}`;
        if (used + body.length <= limit) { extra.push(body); used += body.length; }
        else if (titleOf(e)) titles.push(titleOf(e));
    }
    const idx = cut(titles.join('、'), LIMIT.index);
    return [activated, extra.join('\n'), idx && `（其他条目，只有标题：${idx}）`].filter(Boolean).join('\n\n');
}

/* ---------- 建站读的世界书（v0.11.5）----------
 * 加起来放得下（3 万字）就整本原文（原来每条只读 600 字，放不下的只给标题）。
 * 放不下时从最大的书开始：这本书分段，每段一个请求整理成要点；
 * 要点按这段的内容存着，重建、接着建时不再整理。这本书里被最近聊天触发的条目仍放原文 */
const WI = { budget: 30000, piece: 15000, pieceMax: 60000, pieces: 16, hot: 8000, hotEntry: 1500 };
const digested = new Map();

function piecesOf(items, size) {
    const cap = Math.min(WI.pieceMax, Math.max(WI.piece, Math.ceil(size / WI.pieces)));
    const each = Math.ceil(size / Math.ceil(size / cap)), lim = Math.min(cap, Math.ceil(each * 1.15));
    // 按行装，一行不拆；一行比一段还长（整本写在一条里）才切开，切的时候把这段填满。最后剩个零头就并进上一段
    const out = [];
    let cur = '';
    const flush = () => { if (cur) out.push(cur); cur = ''; };
    for (const t of items) for (let line of t.split('\n')) {
        for (;;) {
            const room = lim - cur.length - (cur ? 1 : 0);
            if (line.length <= room) { cur += (cur ? '\n' : '') + line; break; }
            if (line.length <= lim || room < 200) { flush(); if (line.length <= lim) continue; }
            const r = lim - cur.length - (cur ? 1 : 0);
            cur += (cur ? '\n' : '') + line.slice(0, r);
            line = line.slice(r);
            flush();
        }
    }
    if (cur && out.length && cur.length < each / 4 && out.at(-1).length + cur.length < cap * 1.1) out[out.length - 1] += `\n${cur}`;
    else flush();
    return out.slice(0, WI.pieces);
}

async function pool(tasks, n) {
    const out = new Array(tasks.length);
    let next = 0;
    const run = async () => { while (next < tasks.length) { const k = next++; out[k] = await tasks[k](); } };
    await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, run));
    return out;
}

export async function worldForBuild({ wi = null, skipDb = false, cache = {}, signal, onSub, onProgress } = {}) {
    const entries = (await bookEntries(await bookNames(wi), false, wi)).filter(e => wiUsed(wi, e.book, e) && !(skipDb && isDbEntry(e)));
    if (!entries.length) return '';
    const books = new Map();
    for (const e of entries) {
        const body = sub(e.content).trim();
        if (!body) continue;
        const t = `【${titleOf(e) || '条目'}】${body}`;
        if (!books.has(e.book)) books.set(e.book, { name: e.book, items: [], size: 0 });
        const b = books.get(e.book);
        b.items.push({ e, t });
        b.size += t.length + 1;
    }
    // 加起来放得下就都放原文；放不下从最大的书开始整理，直到剩下的放得下
    const list = [...books.values()], long = new Set();
    let rest = list.reduce((s, b) => s + b.size, 0);
    for (const b of [...list].sort((x, y) => y.size - x.size)) {
        if (rest <= WI.budget) break;
        long.add(b);
        rest -= b.size;
    }
    if (!long.size) return list.map(b => b.items.map(x => x.t).join('\n')).join('\n\n');

    // 太长的书：被触发的条目放原文
    const act = sub(await triggered(null, wi));
    const hot = [];
    let hotUsed = 0;
    for (const b of long) for (const x of b.items) {
        if (hotUsed >= WI.hot || !act.includes(sub(x.e.content).trim().slice(0, 40))) continue;
        const t = cut(x.t, WI.hotEntry);
        hot.push(t);
        hotUsed += t.length;
    }
    const jobs = [];
    for (const b of long) {
        const ps = piecesOf(b.items.map(x => x.t), b.size);
        ps.forEach((p, k) => jobs.push({ book: b.name, k: k + 1, n: ps.length, text: p, key: `wi:${fnv(p)}:${p.length}` }));
    }
    let done = jobs.filter(j => cache[j.key] || digested.has(j.key)).length;
    const prog = new Map();
    const tell = () => onSub?.(`整理世界书 ${done}/${jobs.length}`);
    tell();
    const sums = await pool(jobs.map(j => async () => {
        if (!cache[j.key] && digested.has(j.key)) cache[j.key] = digested.get(j.key);
        if (!cache[j.key]) {
            cache[j.key] = await complete({
                system: '你在整理一本世界书（角色扮演的设定资料），给之后设计一个论坛做参考。只写要点，不评价，不续写。',
                world: j.text,
                prompt: `上面是世界书「${j.book}」的第 ${j.k}/${j.n} 部分。用要点写出：
- 世界观、规则、力量或科技体系
- 地方、势力、组织、机构
- 有名的人物（身份、名声、和谁有关系）
- 发生过的大事
- 这里的人怎么生活、怎么说话、有什么常识和忌讳
没写到的就跳过，专有名词照原文。800 字以内。`,
                maxTokens: 1500, signal,
                onProgress: n => { prog.set(j.key, n); onProgress?.([...prog.values()].reduce((x, y) => x + y, 0)); },
            });
            done++;
            tell();
        }
        digested.set(j.key, cache[j.key]);
        return cache[j.key];
    }), Math.max(1, Math.min(8, Number(config().api.concurrency) || 3)));
    onSub?.('');
    const out = list.filter(b => !long.has(b)).map(b => b.items.map(x => x.t).join('\n'));
    for (const b of long) {
        const mine = jobs.map((j, i) => [j, sums[i]]).filter(([j]) => j.book === b.name);
        out.push(`【世界书「${b.name}」的要点（原文太长，分 ${mine.length} 段整理）】\n${mine.map(([, s]) => s).join('\n\n')}`);
    }
    if (hot.length) out.push(`【最近聊天里提到的条目原文】\n${hot.join('\n')}`);
    return out.join('\n\n');
}

/* 建站时用的全部资料。db：数据库的表格（读它时世界书里数据库写的条目就不读了） */
export async function gather(src = {}, opts = {}) {
    const c = ctx();
    const chars = src.card === false ? [] : characters();
    const st = src.db === false ? null : dbState();
    const world = src.world === false ? '' : await worldForBuild({ ...opts, wi: src.wi, skipDb: !!st });
    const range = Number(src.range) || 0;
    const chat = src.chat === false ? '' : await chatContext(range, opts);
    const picked = src.chat === false ? 0 : pickChat(range).length;
    const db = dbBuild(st);
    return {
        user: c.name1 || '用户',
        char: c.name2 || '',
        chars,
        persona: src.card === false ? '' : persona(),
        world,
        chat,
        db,
        dbNow: st?.nowText ?? '',
        info: { chars: chars.map(x => x.name), world: world.length, chat: picked, db: db.length },
    };
}
