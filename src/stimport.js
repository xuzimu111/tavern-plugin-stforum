/* ===== 改版新增：酒馆预设 → 论坛预设 =====
 * 按「条目是做什么的」分类，不按题材：会把论坛格式搞坏的（思维链、状态栏、字数、输出格式、标签包裹、小剧场这类部件）标成不建议；
 * 成人向内容只贴标签，不自动排除。宏清理掉，转换后单独存一份副本。 */
import { presetPrompts } from './llm.js';

const RULES = [
    // [分类, 标签, 条目名的规则, 内容的规则]
    ['bad', '思维链', /cot|思维链|思考|思路|草稿|thinking|think\b|story_prep|场记|解读用户|剧情节拍|打磨|检查|自检/i, /<\/?(think|thinking|cot|story_prep|reasoning)[^>]*>|\[目标[:：]|逐项|逐点|禁止合并|思维链|先思考|思考过程|step by step/i],
    ['bad', '状态栏', /状态栏|状态面板|status|面板|hud/i, /状态栏|status panel|<status|statusbar/i],
    ['bad', '字数要求', /字数|字以上|字以内|word ?count|长度/i, /\d{3,5}\s*[-~～到至]\s*\d{3,5}\s*字|不少于\s*\d+\s*字|minwc|maxwc|字数下限|字数要求/i],
    ['bad', '输出格式', /格式|输出|部件|顺序|尾部|顶部格式|format/i, /输出格式|按以下格式|格式要求|部件输出|<content>|<\/content>/i],
    ['bad', '小剧场/摘要/选项', /小剧场|剧场|摘要|总结|选项|彩蛋|成就|备忘|笔记|评论区|文生图|填表|变量/i, /<(meow_FM|branches|ws_\w+|littletheatre|bbs)>|setvar::ws_|剧情选项/i],
    ['warn', '破甲/越狱', /破甲|越狱|jailbreak|头部|顶部/i, null],
];
const ADULT = /nsfw|r18|18\+|成人|色情|涩|瑟|淫|dirty|性爱|调教/i;

export function clean(text) {
    return String(text ?? '')
        .replace(/\{\{\/\/[\s\S]*?\}\}/g, '')
        .replace(/\{\{(setvar|addvar|incvar|decvar)::[\s\S]*?\}\}/gi, '')
        .replace(/\{\{getvar::[^}]*\}\}/gi, '')
        .replace(/\{\{trim\}\}/gi, '')
        .replace(/\{\{random::([^}]*)\}\}/gi, (_, a) => a.split('::')[0])
        .replace(/\{\{user\}\}/gi, '主角').replace(/\{\{char\}\}/gi, '角色')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

export function classify(name, content) {
    const tags = [];
    let cat = 'ok';
    const rank = { ok: 0, warn: 1, bad: 2 };
    for (const [c, tag, nameRe, bodyRe] of RULES) {
        if ((nameRe && nameRe.test(name)) || (bodyRe && bodyRe.test(content))) {
            tags.push(tag);
            if (rank[c] > rank[cat]) cat = c;
        }
    }
    const raw = String(content ?? '');
    const c = clean(raw);
    // 预设里的分隔条目、只有一个标签的包裹条目：拆出来单用会让标签落单
    if (c.length < 40 && /<\/?[^>]+>|^[|｜━—\s~=]+/.test(c)) { tags.push('分隔/包裹条目'); if (cat === 'ok') cat = 'warn'; }
    if (/\{\{(setvar|getvar)/i.test(raw) && cat === 'ok') { cat = 'warn'; tags.push('含变量宏'); }
    if (clean(raw).length > 4000) { if (cat === 'ok') cat = 'warn'; tags.push('很长'); }
    if (ADULT.test(name) || ADULT.test(raw.slice(0, 600))) tags.push('成人向');
    return { cat, tags };
}

/* 中文大约一字一 token，英文四个字母一 token */
export function tokens(text) {
    const s = String(text ?? '');
    const cjk = (s.match(/[\u3400-\u9fff\uf900-\ufaff]/g) ?? []).length;
    return Math.round(cjk + (s.length - cjk) / 4);
}

function toEntries(items) {
    return items.filter(p => String(p.content ?? '').trim()).map((p, i) => {
        const content = clean(p.content);
        const { cat, tags } = classify(p.name ?? '', p.content ?? '');
        return { id: `e${Date.now().toString(36)}${i}`, name: String(p.name ?? `条目${i + 1}`).trim().slice(0, 60), content, on: cat === 'ok' && !!p.enabled, cat, tags };
    }).filter(e => e.content);
}

/* 当前酒馆用的预设 */
export function fromCurrent() {
    const { name, items } = presetPrompts();
    return { name, entries: toEntries(items) };
}

/* 酒馆导出的预设文件：{ prompts, prompt_order } 或者包在 data 里 */
export function fromFile(json) {
    const d = json?.data?.prompts ? json.data : json;
    const prompts = Array.isArray(d?.prompts) ? d.prompts : [];
    if (!prompts.length) throw new Error('文件里没有预设条目');
    const po = d.prompt_order;
    let order = [];
    if (Array.isArray(po) && po.length) order = po[0]?.order ? (po.find(x => String(x.character_id) === '100001') ?? po.find(x => String(x.character_id) === '100000') ?? po[0]).order : po;
    const on = new Map(order.map(x => [x.identifier, !!x.enabled]));
    const byId = new Map(prompts.map(p => [p.identifier, p]));
    const seq = order.length ? order.map(o => byId.get(o.identifier)).filter(Boolean) : prompts;
    const items = seq.filter(p => !p.marker).map(p => ({ name: p.name || p.identifier, content: p.content, enabled: on.has(p.identifier) ? on.get(p.identifier) : p.enabled !== false }));
    return { name: json?.name ?? '', entries: toEntries(items) };
}
