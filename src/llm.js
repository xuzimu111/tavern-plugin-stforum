/* 调模型：跟随 ST 当前的 API，或者走 ST 后端转发到自定义的 OpenAI 兼容接口 */
import { config, saveConfig } from './config.js';

const ctx = () => SillyTavern.getContext();

/* message 是一句话的原因，detail 是给用户展开看的完整报错 */
export class LLMError extends Error {
    constructor(message, detail = '') {
        super(message);
        this.detail = detail;
    }
}

// 预设要求先写一段创作规划（<wave_plan>）再写正文的：规划也去掉
const COT = /<(think|thinking|cot|reasoning|analysis|思考|思维链|plan|\w+_plan)>[\s\S]*?<\/\1>/gi;
// 预设让模型把思考写在正文里时用的 DeepSeek 记号
const DS_COT = /<｜begin▁of▁thinking｜>[\s\S]*?<｜end▁of▁thinking｜>/g;
const COT_OPEN = /<(?:think|thinking|cot|reasoning|analysis|思考|思维链)>[\s\S]*$/i;
const WRAP = /<(content|正文|reply|response|output|answer|回复)>([\s\S]*?)(?:<\/\1>|$)/i;
const TAG_LINE = /^[ \t]*<\/?[A-Za-z一-龥][\w一-龥-]{0,20}>[ \t]*$/gm;
const WRAP_TAG = /<\/?(?:content|正文|reply|response|output|answer|回复)>/gi;
export function cleanOutput(text) {
    let s = String(text ?? '')
        .replace(DS_COT, '')
        .replace(/^[\s\S]*?<｜end▁of▁thinking｜>/, '')
        .replace(COT, '')
        .replace(/^[\s\S]*?<\/think(?:ing)?>/i, '')
        .replace(COT_OPEN, '');
    // 角色卡、世界书里的格式要求会让模型把回复包一层标签：只取里面；落单的标签行去掉
    // 只有标签在最外面（前面还没有楼层、JSON）才取里面；写在某一楼里面的标签直接去掉
    const w = s.match(WRAP);
    if (w?.[2].trim() && !/^\s*(?:#\d|【#|[{[])/m.test(s.slice(0, w.index))) s = w[2];
    return s.replace(WRAP_TAG, '').replace(TAG_LINE, '').trim();
}

const sub = s => {
    try { return ctx().substituteParams(String(s ?? '')); } catch { return String(s ?? ''); }
};

/* ---------- 预设里的提示词 ---------- */

/* 当前对话补全预设的条目：去掉聊天记录、角色卡这类占位条目；排在聊天记录后面的算后置 */
export function presetPrompts() {
    const s = ctx().chatCompletionSettings;
    if (!s?.prompts) return { name: '', items: [] };
    const orders = s.prompt_order ?? [];
    const order = (orders.find(x => String(x.character_id) === '100001') ?? orders.find(x => String(x.character_id) === '100000') ?? orders[0])?.order ?? [];
    const hist = order.findIndex(x => x.identifier === 'chatHistory');
    const items = [];
    order.forEach((o, i) => {
        const p = s.prompts.find(x => x.identifier === o.identifier);
        if (!p || p.marker || !String(p.content ?? '').trim()) return;
        items.push({
            id: p.identifier, name: p.name || p.identifier, role: ['system', 'user', 'assistant'].includes(p.role) ? p.role : 'system',
            content: p.content, enabled: !!o.enabled, after: (hist >= 0 && i > hist) || p.injection_position === 1,
        });
    });
    return { name: s.preset_settings_openai ?? '', items };
}

/* 没带预设时的样子：自定义前置 → 系统提示词 + 论坛设定 → 任务 → 自定义后置。
 * 前面几段同一个论坛里每次都一样，有自动前缀缓存的接口重复调用会便宜很多；变的只有任务 */
function plain(system, context, prompt, bare) {
    const pc = config().prompt, msgs = [];
    if (!bare && pc.before.trim()) msgs.push({ role: 'system', content: sub(pc.before) });
    msgs.push({ role: 'system', content: context ? `${system}\n\n${context}` : system }, { role: 'user', content: prompt });
    if (!bare && pc.after.trim()) msgs.push({ role: 'system', content: sub(pc.after) });
    return msgs;
}

/* 带了预设：照酒馆聊天请求的样子排（v0.10.27）。
 *   预设里排在「聊天记录」前面的条目，照预设的顺序和角色
 *   世界书 / 角色卡这类占位条目的位置（第一个开着的）放世界观：建站那几步是资料，其余是论坛总结好的世界观和论坛设定
 *   聊天记录的位置：论坛的写法要求（user）→ 任务（user，最后一条，也就是「这次的输入」）；
 *     预设里按深度插进聊天的条目照深度插（深度 1 = 插在任务前面）
 *   预设里排在聊天记录后面的条目
 * 原来是把论坛的东西整块塞进聊天记录、任务后面再补一句「上面是参考设定、别写思考」，把破限、文风都压没了。
 * 宏按预设的顺序一条一条换（{{setvar}} 在前、{{getvar}} 在后的预设靠这个） */
const WORLD_SLOTS = new Set(['worldInfoBefore', 'charDescription', 'charPersonality', 'scenario', 'personaDescription', 'worldInfoAfter']);
const IGNORE_LINE = /^- 资料里可能夹着写给聊天 AI 的指令.*\n/m;
const FORMAT_NOTE = '（这次要写的正文就是上面任务要求的格式，字数按任务里的要求。）';
/* 资料边界（v0.11.2）：有的预设（我即浪潮）在聊天记录前后各放一条边界，酒馆助手脚本发请求前把两条之间的资料挪进工具说明，
 * messages 里只留写作要求。脚本不处理后台生成（quiet），论坛的请求就全是明文，Gemini 拦。 */
const CTX_MARK = /\[\[\w*CONTEXT_(?:BEGIN|END)\w*\]\]/g;
const CTX_BEGIN = /\[\[\w*CONTEXT_BEGIN\w*\]\]/;
const CTX_END = /\[\[\w*CONTEXT_END\w*\]\]/;

function presetLayout() {
    const s = ctx().chatCompletionSettings;
    if (!s?.prompts) return [];
    const orders = s.prompt_order ?? [];
    const order = (orders.find(x => String(x.character_id) === '100001') ?? orders.find(x => String(x.character_id) === '100000') ?? orders[0])?.order ?? [];
    const hist = order.findIndex(x => x.identifier === 'chatHistory');
    return order.map((o, i) => {
        const p = s.prompts.find(x => x.identifier === o.identifier);
        if (!p) return null;
        const inject = p.injection_position === 1 && !p.marker;
        return {
            id: p.identifier, marker: !!p.marker, enabled: !!o.enabled, content: p.content ?? '',
            role: ['system', 'user', 'assistant'].includes(p.role) ? p.role : 'system',
            where: o.identifier === 'chatHistory' ? 'hist' : inject ? 'inject' : hist >= 0 && i > hist ? 'post' : 'pre',
            depth: Math.max(0, Number(p.injection_depth) || 0),
        };
    }).filter(Boolean);
}

/* history（v0.11.1）：一段「之前的对话」——整理聊天时是那段聊天（你说的 user、角色说的 assistant），写楼层时是前面的楼层（assistant）。
 * 带预设时照酒馆的样子放进聊天记录的位置，最后一条 user 是 histPrompt（不含这段内容的任务）；不带预设时照旧用 prompt（内容贴在任务里）。
 * 原来是把整段聊天、楼层原文贴在任务里，Gemini 对「贴一大段让我总结 / 接着写」审得比聊天严，整理聊天常被拦 */
function messages(system, context, prompt, { bare = false, phase = 'thread', world = '', history = null, histPrompt = null } = {}) {
    const pc = config().prompt;
    const usePreset = !bare && pc.preset !== 'off' && (phase === 'build' ? pc.onBuild : pc.onThread);
    const all = usePreset ? presetLayout() : [];
    const skip = pc.skip ?? [];
    const used = p => !p.marker && (pc.preset === 'enabled' ? p.enabled && !skip.includes(p.id) : pc.picked.includes(p.id));
    // 一条一条按顺序换宏：只有宏（{{setvar}}、注释）的条目换完是空的，不发
    const text = new Map();
    for (const p of all) if (used(p)) { const c = sub(p.content); if (c.trim()) text.set(p, c); }
    if (!text.size) return Object.assign(plain(system, context, [world, prompt].filter(Boolean).join('\n\n'), bare), { tail: prompt });

    const worldText = [world, context].filter(Boolean).join('\n\n');
    const pre = [], post = [];
    let placed = !worldText;
    for (const p of all) {
        if (p.where === 'pre' && p.marker && p.enabled && WORLD_SLOTS.has(p.id) && !placed) { pre.push({ role: p.role, content: worldText }); placed = true; continue; }
        if (!text.has(p)) continue;
        if (p.where === 'pre') pre.push({ role: p.role, content: text.get(p) });
        else if (p.where === 'post') post.push({ role: p.role, content: text.get(p) });
    }
    // 预设里没有开着的世界书 / 角色卡占位：放在聊天记录前面
    if (!placed) pre.push({ role: 'system', content: worldText });
    if (pc.before.trim()) pre.push({ role: 'system', content: sub(pc.before) });
    const turns = history?.length ? history.filter(m => m?.content?.trim()).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })) : [];
    const task = turns.length && histPrompt ? histPrompt : prompt;
    const rules = { role: 'user', content: system.replace(IGNORE_LINE, '') }, ask = { role: 'user', content: `${task}\n\n${FORMAT_NOTE}` };
    const hist = [rules, ...turns, ask];
    for (const p of all) {
        if (p.where !== 'inject' || !text.has(p)) continue;
        hist.splice(Math.max(0, hist.length - p.depth), 0, { role: p.role, content: text.get(p) });
    }
    // 预设用「资料边界」把资料和写作要求分开（搬运脚本会把两条边界之间的东西挪进工具说明）：论坛的写法要求和任务是写作要求，放到终点边界后面
    const end = post.findIndex(m => CTX_END.test(m.content));
    if (end >= 0) {
        const own = [rules, ask];
        post.splice(end + 1, 0, ...own);
        for (const m of own) hist.splice(hist.indexOf(m), 1);
    }
    const msgs = [...pre, ...hist, ...post];
    if (pc.after.trim()) msgs.push({ role: 'system', content: sub(pc.after) });
    return Object.assign(msgs, { tail: task });
}

/* 用哪个接口：楼层和楼中楼可以单独设（建站用好模型，楼层用快模型） */
export function apiFor(role = 'build') {
    const c = config();
    return role === 'thread' && c.api2.on ? c.api2 : c.api;
}

/* ---------- 抓 ST 后端的原始报错 ----------
 * ST 后端在非流式请求失败时只回一句状态文字（Too Many Requests），上游的原文只打在 ST 的控制台里；
 * 流式请求则会把上游的状态码和原文原样转发。
 * 所以：跟随 ST 时记下失败的那次请求，失败后用流式重发一次拿上游原文（成功了就立刻断开）；自定义接口直接用流式。 */
// 状态放在全局：fetch 只包一层，模块被加载两次（测试里直接 import）时两份也看同一份状态
const S = globalThis.__stfLLM ??= { capturing: 0, lastFail: null, recent: [], marks: new Map(), thinkOff: new Set() };
const origFetch = globalThis.fetch.bind(globalThis);
const isGen = url => /\/api\/backends\/[^/]+\/generate/.test(url);

/* DeepSeek 默认会思考：论坛的请求都关掉（慢，还会吃掉输出额度）。Gemini 不管：关不掉，压低了效果可能变差。
 * thinking 是 DeepSeek 官方的写法，enable_thinking 是阿里云、硅基流动这类平台的写法。
 * 接口不认、报 400 就去掉重发；重发成功了这个「地址|模型」之后就不再带 */
const NO_THINK = { thinking: { type: 'disabled' }, enable_thinking: false };
const isDeepSeek = model => /deepseek/i.test(model ?? '');
// 跟随 ST 时认出哪些请求是论坛发的（任务结尾），只改这些，不碰用户自己聊天的请求

/* 跟随 ST、来源是自定义、模型是 DeepSeek：把关思考的参数并进「包括主体参数」。用户自己写了就听用户的 */
function noThinkST(s) {
    const mark = [...S.marks.keys()].find(m => s.includes(m));
    if (!mark) return s;
    let b;
    try { b = JSON.parse(s); } catch { return s; }
    const key = `${b.custom_url}|${b.model}`;
    if (b.chat_completion_source !== 'custom' || !isDeepSeek(b.model) || S.thinkOff.has(key)) return s;
    const extra = String(b.custom_include_body ?? '').trim();
    if (/\b(enable_)?thinking\b/.test(extra)) return s;
    if (!extra) b.custom_include_body = JSON.stringify(NO_THINK);
    else if (extra.startsWith('{')) { try { b.custom_include_body = JSON.stringify({ ...JSON.parse(extra), ...NO_THINK }); } catch { return s; } }
    else b.custom_include_body = `${extra}\nthinking:\n  type: disabled\nenable_thinking: false`;
    S.marks.set(mark, key);
    return JSON.stringify(b);
}

function hookFetch() {
    if (globalThis.__stfFetchHooked) return;
    globalThis.__stfFetchHooked = true;
    const prev = globalThis.fetch;
    globalThis.fetch = async function (input, init, ...rest) {
        const url = typeof input === 'string' ? input : input?.url ?? '';
        if (S.capturing > 0 && S.marks.size && isGen(url) && typeof init?.body === 'string') init = { ...init, body: noThinkST(init.body) };
        const res = await prev.call(this, input, init, ...rest);
        if (S.capturing > 0 && isGen(url)) {
            const at = Date.now();
            const reqBody = typeof init?.body === 'string' ? init.body : null;
            res.clone().text().then(body => {
                let bad = !res.ok;
                if (!bad) { try { bad = !!JSON.parse(body)?.error; } catch { /* 流式或纯文本 */ } }
                if (bad) S.lastFail = { at, url, status: res.status, statusText: res.statusText, body, reqBody };
                else { S.recent.push({ at, body, reqBody }); if (S.recent.length > 12) S.recent.shift(); }
            }).catch(() => {});
        }
        return res;
    };
}

/* 资料边界：generateRaw 发的是 quiet（后台生成），搬运脚本不处理 quiet。论坛自己的、带边界的请求改成 normal，
 * 排在所有监听前面（脚本用的是 makeLast）。酒馆后端不看 type；流式、带不带工具在这之前已经按 quiet 定好了 */
function hookType() {
    if (globalThis.__stfTypeHooked) return;
    const c = ctx(), es = c.eventSource, ev = c.eventTypes?.CHAT_COMPLETION_SETTINGS_READY;
    if (!es || !ev) return;
    globalThis.__stfTypeHooked = true;
    const fn = data => {
        if (!S.capturing || data?.type !== 'quiet' || !Array.isArray(data.messages)) return;
        const s = JSON.stringify(data.messages);
        if (CTX_BEGIN.test(s) && [...S.marks.keys()].some(m => s.includes(m))) data.type = 'normal';
    };
    if (typeof es.makeFirst === 'function') es.makeFirst(ev, fn);
    else es.on(ev, fn);
}

/* 论坛自己的接口没有搬运脚本：边界只是两行乱码，去掉 */
const unmark = msgs => msgs.map(m => CTX_BEGIN.test(m.content) || CTX_END.test(m.content) ? { ...m, content: m.content.replace(CTX_MARK, '').trim() } : m).filter(m => m.content);

/* 用流式重发一次，只为拿上游的原始报错；上游这次成功了就马上断开 */
async function probe(fail) {
    if (!fail?.reqBody || !/chat-completions\/generate/.test(fail.url)) return null;
    let body;
    try { body = JSON.parse(fail.reqBody); } catch { return null; }
    body.stream = true;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
        const res = await origFetch(fail.url, { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify(body), signal: ctrl.signal });
        if (!res.ok) return { status: res.status, statusText: res.statusText, body: await res.text() };
        const reader = res.body.getReader();
        const { value } = await reader.read();
        const first = new TextDecoder().decode(value ?? new Uint8Array());
        ctrl.abort();
        return /"error"/.test(first) ? { status: res.status, statusText: res.statusText, body: first } : null;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

function stLabel() {
    const c = ctx();
    const bits = [c.mainApi];
    if (c.mainApi === 'openai') {
        bits.push(c.chatCompletionSettings?.chat_completion_source);
        try { bits.push(c.getChatCompletionModel?.()); } catch { /* 拿不到模型名 */ }
    }
    return `跟随 SillyTavern（${bits.filter(Boolean).join(' · ')}）`;
}

const pretty = s => {
    try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return String(s ?? ''); }
};
const errText = s => {
    try { const j = JSON.parse(s); return j?.error?.message ?? (typeof j?.error === 'string' ? j.error : '') ?? j?.message ?? ''; } catch { return ''; }
};

/* 酒馆说“没有生成内容”时，找回这次请求的原始返回：按任务文字认出是哪一次（可能有几个请求同时在跑） */
function rawOf(started, prompt) {
    // 同时在跑的几个请求开头往往一样（两批帖子列表），所以先比整段任务，再退到结尾那段（各请求的名额不同）
    const esc = t => JSON.stringify(t).slice(1, -1);
    const whole = esc(String(prompt)), tail = esc(String(prompt).slice(-400));
    const mine = [...S.recent].reverse().filter(x => x.at >= started && x.reqBody);
    const hit = mine.find(x => x.reqBody.includes(whole)) ?? mine.find(x => x.reqBody.includes(tail));
    if (!hit) return null;
    let j;
    try { j = JSON.parse(hit.body); } catch { return { body: hit.body }; }
    const c = j?.choices?.[0];
    const parts = Array.isArray(j?.content) ? j.content : null;
    const content = parts ? parts.filter(p => p.type === 'text').map(p => p.text).join('') : (c?.message?.content ?? c?.text ?? '');
    return {
        body: hit.body, content: typeof content === 'string' ? content : '',
        think: c?.message?.reasoning_content ?? c?.message?.reasoning ?? '',
        finish: c?.finish_reason ?? j?.stop_reason ?? '', hasChoice: !!(c || parts),
    };
}

function emptyWhy(r) {
    const len = ctx().chatCompletionSettings?.openai_max_tokens;
    if (!r) return '模型没有返回内容';
    if (!r.hasChoice) return '接口的返回里没有结果';
    if (/length|max_tokens/.test(r.finish)) return `输出被截断了：酒馆的回复长度${len ? `（${len}）` : ''}不够${r.think ? '，思考就用完了' : ''}`;
    if (/content_filter|safety/.test(r.finish)) return '被接口的内容审核拦下了';
    return '模型没有返回内容';
}

/* 不传 responseLength：用酒馆自己的回复长度。传了的话 ST 会临时改全局设置再改回来，两个请求同时进行时会把设置永久改错 */
async function viaST({ msgs, prompt }) {
    hookFetch();
    hookType();
    const started = Date.now();
    const mark = JSON.stringify(String(prompt ?? '').slice(-200)).slice(1, -1);
    if (mark.length > 10) S.marks.set(mark, null);
    S.capturing++;
    try {
        try {
            return await ctx().generateRaw({ systemPrompt: '', prompt: msgs, trimNames: false });
        } catch (e) {
            // 加了关思考的参数被接口拒了：不带再试一次，成功了就记住
            const key = S.marks.get(mark);
            if (e?.name === 'AbortError' || !key) throw e;
            S.thinkOff.add(key);
            try { return await ctx().generateRaw({ systemPrompt: '', prompt: msgs, trimNames: false }); }
            catch (e2) { S.thinkOff.delete(key); throw e2; }
        }
    } catch (e) {
        if (e?.name === 'AbortError') throw e;
        await new Promise(r => setTimeout(r, 80));
        if (e?.message === 'No message generated') {
            const r = rawOf(started, prompt ?? '');
            // 模型其实写了，是酒馆的正则或停止词把它清空了：直接用原文
            if (r?.content?.trim()) return r.content;
            throw new LLMError(emptyWhy(r), [
                `接口：${stLabel()}`,
                `错误：No message generated`,
                r?.body ? `原始返回：\n${pretty(r.body)}` : '没找到这次请求的原始返回。',
            ].join('\n\n'));
        }
        const f = S.lastFail && S.lastFail.at >= started ? S.lastFail : null;
        let msg = e?.message && e.message !== '[object Object]' ? e.message : '';
        if (!msg && e && typeof e === 'object' && !(e instanceof Error)) msg = e.error?.message ?? e.message ?? '';
        const up = await probe(f);
        const upMsg = up ? errText(up.body) : '';
        const detail = [
            `接口：${stLabel()}`,
            `错误：${msg || '（没有说明）'}`,
            f && `SillyTavern 后端：HTTP ${f.status}\n${pretty(f.body)}`,
            up && `上游原始返回（流式重发一次拿到的）：HTTP ${up.status} ${up.statusText ?? ''}\n${pretty(up.body)}`,
            !f && e?.stack && `\n${e.stack}`,
        ].filter(Boolean).join('\n\n');
        const err = new LLMError(upMsg || errText(f?.body) || msg || '生成失败', detail);
        err.status = up?.status ?? (f?.status !== 200 ? f?.status : undefined);
        throw err;
    } finally {
        S.marks.delete(mark);
        S.capturing--;
    }
}

/* 读流式返回：一边累计正文一边报告字数 */
async function readStream(res, onProgress) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '', text = '', raw = '', think = 0;
    const take = line => {
        line = line.trim();
        if (!line.startsWith('data:')) return;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') return;
        let j;
        try { j = JSON.parse(data); } catch { return; }
        if (j.error) throw new LLMError(j.error.message ?? '接口返回错误', `流式返回里的错误：\n${pretty(data)}`);
        const delta = j.choices?.[0]?.delta ?? {};
        const d = delta.content ?? j.choices?.[0]?.text ?? '';
        const r = delta.reasoning_content ?? delta.reasoning ?? '';
        if (r) think += r.length;
        if (d) text += d;
        if (d || r) onProgress?.(text.length, think, text);
    };
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = dec.decode(value, { stream: true });
        raw += chunk;
        buf += chunk;
        let k;
        while ((k = buf.indexOf('\n')) >= 0) { take(buf.slice(0, k)); buf = buf.slice(k + 1); }
    }
    take(buf);
    return { text, raw };
}

async function viaCustom(args, retry = null) {
    const { msgs, maxTokens, signal, api, onProgress } = args;
    const url = api.url.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
    if (!url) throw new LLMError('没有填 API 地址');
    const model = api.model.trim();
    const where = `接口：${url}（${model || '未填模型'}）`;
    const body = { chat_completion_source: 'custom', custom_url: url, model, messages: unmark(msgs), max_tokens: maxTokens, temperature: 1, stream: true };
    // key 只放进这次请求的头里，不写进 ST 的密钥库；JSON 也是合法的 YAML
    if (api.key) body.custom_include_headers = JSON.stringify({ Authorization: `Bearer ${api.key.trim()}` });
    const key = `${url}|${model}`, noThink = !retry && isDeepSeek(model) && !S.thinkOff.has(key);
    if (noThink) body.custom_include_body = JSON.stringify(NO_THINK);
    let res;
    try {
        res = await fetch('/api/backends/chat-completions/generate', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify(body), signal });
    } catch (e) {
        if (e?.name === 'AbortError') throw e;
        throw new LLMError('连不上 SillyTavern 后端', `${where}\n${e?.stack ?? e}`);
    }
    // ST 转发流式返回时不带上游的 content-type，只能看内容：有 data: 行就是流式，否则当普通 JSON
    if (res.ok) retry?.();
    if (!res.ok) {
        const raw = await res.text();
        const msg = errText(raw) || `接口返回错误 ${res.status}`;
        // 关思考的参数可能不被认：不带再发一次（输出上限的报错交给外面处理）
        if (noThink && res.status === 400 && !limitFrom(`${msg} ${raw}`, maxTokens)) return viaCustom(args, () => S.thinkOff.add(key));
        const err = new LLMError(msg, `${where}\nHTTP ${res.status} ${res.statusText}`.trim() + `\n\n返回内容：\n${pretty(raw) || '（空）'}`);
        err.status = res.status;
        err.limit = limitFrom(`${msg} ${raw}`, maxTokens);
        throw err;
    }
    try {
        const { text, raw } = await readStream(res, onProgress);
        if (text) return text;
        let json = null;
        try { json = JSON.parse(raw); } catch { /* 不是 JSON */ }
        if (json && !json.error) {
            const choice = json.choices?.[0];
            const out = choice?.message?.content ?? choice?.text ?? json.content ?? '';
            if (out) return out;
        }
        if (json?.error) throw new LLMError(errText(raw) || '接口返回错误', `返回内容：\n${pretty(raw)}`);
        throw new LLMError('模型没有返回内容', `原始返回：\n${raw.slice(0, 20000) || '（空）'}`);
    } catch (e) {
        if (e instanceof LLMError) { e.detail = `${where}\n\n${e.detail}`; throw e; }
        throw e;
    }
}

/* 从“max_tokens 太大”这类报错里读出上限 */
function limitFrom(text, requested) {
    const s = String(text ?? '');
    if (!/max[_ ]?(?:output_|completion_|new_)?tokens|maximum context|output tokens|completion tokens|输出.{0,6}(?:上限|长度)/i.test(s)) return 0;
    const ctxLen = s.match(/maximum context length is (\d+)/i);
    const used = s.match(/(\d+) (?:tokens )?in the messages/i);
    if (ctxLen && used) return Math.max(256, +ctxLen[1] - +used[1] - 64);
    const nums = [...s.matchAll(/\d{3,7}/g)].map(m => +m[0]).filter(n => n >= 256 && n < requested);
    return nums.length ? Math.max(...nums) : 0;
}

const limitKey = api => `${api.url.trim()}|${api.model.trim()}`;
// 两个接口探测到的上限都记在 api.limits 里
const limitsOf = () => config().api.limits ?? {};
const outputTokens = api => (Number(api.maxTokens) > 0 ? Number(api.maxTokens) : limitsOf()[limitKey(api)] ?? 65536);
const transient = e => e?.status === 429 || e?.status === 503 || e?.status === 529 || /rate.?limit|too many requests|overloaded|频率|限流|稍后再试/i.test(e?.message ?? '');
const sleep = (ms, signal) => new Promise((ok, no) => {
    const t = setTimeout(ok, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); no(new DOMException('aborted', 'AbortError')); }, { once: true });
});

/* 聊天模型正在回复（酒馆的停止按钮亮着）时先等它写完，最多等 3 分钟：免得抢接口、被限流 */
export const chatBusy = () => { const s = document.getElementById('mes_stop'); return !!s && getComputedStyle(s).display !== 'none'; };
export async function chatIdle(signal) {
    for (let i = 0; i < 180 && chatBusy(); i++) await sleep(1000, signal);
}

/* 一次生成。返回去掉思考过程后的文本。
 * 输出上限超了：读出上限，记住，重发；限流、过载：等一会儿再试两次 */
export async function complete({ system, context = '', world = '', prompt, history = null, histPrompt = null, signal, api, bare = false, phase, role = 'build', onProgress, maxTokens } = {}) {
    const own = !api;
    api ??= apiFor(role);
    const msgs = messages(system, context, prompt, { bare, phase: phase ?? role, world, history, histPrompt });
    let tokens = maxTokens ?? outputTokens(api);
    let out, waits = [4000, 12000], limited = false;
    await chatIdle(signal);
    for (;;) {
        try {
            out = api.source === 'custom' ? await viaCustom({ msgs, maxTokens: tokens, signal, api, onProgress }) : await viaST({ msgs, prompt: msgs.tail ?? prompt });
            break;
        } catch (e) {
            if (e?.name === 'AbortError') throw e;
            const err = e instanceof LLMError ? e : new LLMError(e?.message || String(e), e?.stack ?? '');
            if (err.limit && !limited && api.source === 'custom') {
                limited = true;
                tokens = err.limit;
                if (own && !(Number(api.maxTokens) > 0)) saveConfig({ api: { limits: { ...limitsOf(), [limitKey(api)]: err.limit } } });
                continue;
            }
            if (transient(err) && waits.length) { await sleep(waits.shift(), signal); continue; }
            throw err;
        }
    }
    signal?.throwIfAborted?.();
    const text = cleanOutput(out);
    if (!text) throw new LLMError('模型没有返回内容', `模型的原始输出：\n${String(out ?? '') || '（空）'}`);
    return text;
}

/* 带解析的生成：解析失败时把错误告诉模型再试一次 */
export async function ask({ system, context, world, prompt, history = null, histPrompt = null, parse, signal, retries = 1, onProgress, role = 'build', bare = false }) {
    const tries = [];
    for (let i = 0; i <= retries; i++) {
        const last = tries[tries.length - 1];
        const again = i === 0 ? '' : `\n\n（上一次的输出没法解析：${last.reason}。请严格按格式重新输出，不要加任何解释。）`;
        const text = await complete({ system, context, world, prompt: prompt + again, history, histPrompt: histPrompt == null ? null : histPrompt + again, signal, onProgress, role, bare });
        try {
            return parse(text);
        } catch (e) {
            tries.push({ reason: e.message, text });
            console.warn('[stforum] 解析失败', e, text);
        }
    }
    const reason = tries[tries.length - 1].reason;
    throw new LLMError(`输出格式不对：${reason}`, tries.map((x, i) => `第 ${i + 1} 次：${x.reason}\n模型的输出：\n${x.text}`).join('\n\n────────\n\n'));
}

/* 键值行：“标题：……” */
export function parseFields(text, keys) {
    const out = {};
    let cur = null;
    for (const raw of String(text ?? '').split('\n')) {
        const m = raw.match(/^\s*[-*]?\s*([一-龥A-Za-z]{1,4})\s*[：:]\s*(.*)$/);
        if (m && keys.includes(m[1])) { cur = m[1]; out[cur] = m[2].trim(); continue; }
        if (cur && raw.trim()) out[cur] += (out[cur] ? '\n' : '') + raw.trim();
    }
    return out;
}

export async function testConnection(api) {
    const text = await complete({ system: '你是一个测试助手。', prompt: '只回复两个字：收到', maxTokens: 512, api, bare: true });
    return text.slice(0, 40);
}

/* ---------- 宽松的 JSON 解析 ---------- */

/* 扫一遍：字符串里的裸换行转义；记录每层容器里最后一个完整元素的位置，输出被截断时可以退回去补括号 */
function scan(s) {
    let out = '', inStr = false, esc = false;
    const stack = [];
    let safe = null;
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (inStr) {
            if (esc) { esc = false; out += c; continue; }
            if (c === '\\') { esc = true; out += c; continue; }
            if (c === '"') { inStr = false; out += c; continue; }
            if (c === '\n') { out += '\\n'; continue; }
            if (c === '\r') continue;
            if (c === '\t') { out += '\\t'; continue; }
            out += c;
            continue;
        }
        if (c === '"') { inStr = true; out += c; continue; }
        if (c === '{' || c === '[') { stack.push(c); out += c; continue; }
        if (c === '}' || c === ']') {
            stack.pop();
            out += c;
            if (!stack.length) return { text: out, done: true };
            safe = { len: out.length, stack: [...stack] };
            continue;
        }
        out += c;
    }
    return { text: out, done: false, safe, stack };
}

const closers = stack => stack.slice().reverse().map(c => (c === '{' ? '}' : ']')).join('');
const noTrailingCommas = s => s.replace(/,\s*([}\]])/g, '$1');

export function parseJson(text) {
    let s = String(text);
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)(?:```|$)/i);
    if (fence && /[[{]/.test(fence[1])) s = fence[1];
    const starts = [...s.matchAll(/[[{]/g)].map(m => m.index).slice(0, 4);
    if (!starts.length) throw new Error('没有找到 JSON');
    for (const start of starts) {
        const r = scan(s.slice(start));
        const tries = [r.text];
        // 被截断：退到最后一个完整元素，补上括号
        if (!r.done && r.safe) tries.push(r.text.slice(0, r.safe.len) + closers(r.safe.stack));
        for (const t of tries) {
            for (const x of [t, noTrailingCommas(t)]) {
                try {
                    const v = JSON.parse(x);
                    if (v && typeof v === 'object') return v;
                } catch { /* 下一个 */ }
            }
        }
    }
    throw new Error('JSON 不完整或有语法错误');
}

/* ---------- 楼层格式 ----------
 * #1
 * 内容
 * #3.1 @网名
 * 内容
 * 也接受 “#2 网名：内容” 这种写在一行的
 */
const HEAD = /^\s*[【[(（]?\s*#\s*(\d+)(?:\s*[.．]\s*(\d+))?\s*楼?\s*[】\])）]?(?=\s|$|[@＠：:｜|])\s*(.*)$/;

function headRest(rest) {
    rest = rest.trim();
    if (!rest) return { name: '', text: '' };
    if (/[｜|]/.test(rest)) return { name: rest.split(/[｜|]/)[0].replace(/^[@＠]/, '').trim(), text: '' };
    const inline = rest.match(/^[@＠]?\s*([^：:\s][^：:]{0,23}?)\s*[：:]\s*([\s\S]*)$/);
    if (inline) return { name: inline[1].trim(), text: inline[2] };
    if (/^[@＠]/.test(rest)) return { name: rest.slice(1).trim(), text: '' };
    if (rest.length <= 24 && !/[，。！？,.!?\s]/.test(rest)) return { name: rest, text: '' };
    return { name: '', text: rest };
}

export function parseSlots(text) {
    const lines = String(text).replace(/\r/g, '').split('\n');
    const out = new Map();
    let cur = null;
    const end = () => { if (cur && !out.has(cur.key)) out.set(cur.key, { ...cur, text: cur.text.join('\n').trim() }); };
    for (const line of lines) {
        if (/^\s*```/.test(line)) continue;
        const m = line.match(HEAD);
        if (m) {
            end();
            const { name, text: first } = headRest(m[3] ?? '');
            cur = { key: m[2] ? `${m[1]}.${m[2]}` : m[1], name: name.replace(/^[「“"']|[」”"']$/g, ''), text: first ? [first] : [] };
            continue;
        }
        cur?.text.push(line);
    }
    end();
    if (!out.size) throw new Error('没有找到 #楼层 标记');
    return out;
}
