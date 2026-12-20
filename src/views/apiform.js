/* 生成接口和提示词的表单：建站页和论坛设定共用 */
import { config } from '../config.js';
import { presetPrompts, testConnection } from '../llm.js';
import { esc, hint, icon, seg, sw } from '../ui.js';

const CONFLICT = '不要写规定输出格式的提示词，比如思维链、状态栏、字数要求、把回复包在标签里。会和论坛自己的格式冲突，导致生成失败，或者楼层里多出奇怪的标签。';
const PRESET_CONFLICT = '照酒馆聊天请求的样子发：预设条目按原来的顺序，论坛的任务当作这次的输入放在最后。预设里的字数要求、状态栏这类和论坛格式打架时，把它们取消勾选。';
const SRC = [['st', '跟随酒馆'], ['custom', '自定义']];

const stLength = () => {
    const c = SillyTavern.getContext();
    return c.mainApi === 'openai' ? c.chatCompletionSettings?.openai_max_tokens : null;
};

/* 自定义接口那几格：p 是 name 前缀（api / api2）；跟随酒馆时藏起来 */
const customFields = (p, a) => `
      <label class="stf-field stf-span2 stf-api-c"><span>API 地址</span><input class="text_pole" name="${p}_url" value="${esc(a.url)}" placeholder="https://api.example.com/v1" autocomplete="off"></label>
      <label class="stf-field stf-api-c"><span>API Key</span><input class="text_pole" type="password" name="${p}_key" value="${esc(a.key)}" autocomplete="new-password"></label>
      <label class="stf-field stf-api-c"><span>模型</span><input class="text_pole" name="${p}_model" value="${esc(a.model)}" autocomplete="off"></label>
      <label class="stf-field stf-api-c"><span>最大输出</span><input class="text_pole" type="number" name="${p}_max" min="256" max="1000000" step="256" value="${Number(a.maxTokens) > 0 ? esc(a.maxTokens) : ''}" placeholder="自动"></label>`;

/* 主接口一块、楼层接口一块（开关打开才展开） */
export function apiFields() {
    const { api, api2 } = config();
    const len = stLength();
    const stNote = len ? `<div class="stf-api-st stf-subtle">回复长度跟随酒馆：${esc(len)}</div>` : '';
    return `
<div class="stf-api">
  <section class="stf-api-box stf-api-main">
    <div class="stf-api-head"><b>主接口</b>${seg('api_source', SRC, api.source)}</div>
    ${stNote}
    <div class="stf-grid2">${customFields('api', api)}
      <label class="stf-field"><span>同时请求</span><input class="text_pole" type="number" name="api_conc" min="1" max="8" step="1" value="${esc(api.concurrency)}"></label>
    </div>
    <div class="stf-api-foot"><button type="button" class="stf-btn" data-act="api-test">${icon('signal')}测试连接</button><span class="stf-api-stat" role="status"></span></div>
  </section>
  <section class="stf-api-box stf-api-alt">
    <label class="stf-api-head"><b>楼层用另一个接口</b>${sw('api2_on', api2.on)}</label>
    <div class="stf-api2">
      ${seg('api2_source', SRC, api2.source)}
      ${stNote}
      <div class="stf-grid2 stf-api2-custom">${customFields('api2', api2)}</div>
      <div class="stf-api-foot"><button type="button" class="stf-btn" data-act="api-test" data-set="2">${icon('signal')}测试楼层接口</button><span class="stf-api-stat" role="status"></span></div>
    </div>
  </section>
</div>`;
}

export function promptFields() {
    const pc = config().prompt;
    const { name, items } = presetPrompts();
    const tag = p => p.after ? '<small>后置</small>' : '';
    const row = p => `<label class="stf-pr-item"><input type="checkbox" name="pr_pick" value="${esc(p.id)}" ${pc.picked.includes(p.id) ? 'checked' : ''}><span class="stf-pr-name">${esc(p.name)}</span>${tag(p)}</label>`;
    const on = items.filter(p => p.enabled);
    // 开着的条目默认都用，取消勾的论坛不用（预设本身不动）
    const keep = p => `<label class="stf-pr-item"><input type="checkbox" name="pr_keep" value="${esc(p.id)}" ${(pc.skip ?? []).includes(p.id) ? '' : 'checked'}><span class="stf-pr-name">${esc(p.name)}</span>${tag(p)}</label>`;
    const pill = (n, label, v) => `<label class="stf-tog"><input type="checkbox" name="${n}" ${v ? 'checked' : ''}><span>${label}</span></label>`;
    return `
<div class="stf-prompts">
  <section class="stf-pr-box">
    <div class="stf-srow"><span class="stf-srow-l">预设里的提示词${hint(PRESET_CONFLICT)}</span>${seg('pr_preset', [['off', '不使用'], ['enabled', '开着的条目'], ['pick', '自己选']], pc.preset)}</div>
    <div class="stf-srow stf-pr-scope"><span class="stf-srow-l">用在</span><div class="stf-togs">${pill('pr_build', '建站', pc.onBuild)}${pill('pr_thread', '楼层', pc.onThread)}</div></div>
    <div class="stf-pr-entries">
      <div class="stf-pr-head">${icon('feather')}<b>${esc(name || '当前预设')}</b><span class="grow"></span><small class="stf-pr-count"></small></div>
      <div class="stf-pr-on">${on.length ? on.map(keep).join('') : '<span class="stf-subtle">预设里没有开着的条目</span>'}</div>
      <div class="stf-pr-list">${items.length ? items.map(row).join('') : '<span class="stf-subtle">当前预设没有可用的条目</span>'}</div>
    </div>
  </section>
  <section class="stf-pr-box">
    <div class="stf-pr-cap">自定义提示词</div>
    <div class="stf-grid2">
      <label class="stf-field"><span>前置${hint(CONFLICT)}</span><textarea class="text_pole" name="pr_before" rows="3" placeholder="放在最前面">${esc(pc.before)}</textarea></label>
      <label class="stf-field"><span>后置${hint(CONFLICT)}</span><textarea class="text_pole" name="pr_after" rows="3" placeholder="放在最后面">${esc(pc.after)}</textarea></label>
    </div>
  </section>
</div>`;
}

/* 条目数（22 / 24）跟着勾选变 */
export function wirePrompts(host) {
    const box = host?.querySelector('.stf-prompts');
    if (!box) return;
    const update = () => {
        const mode = box.querySelector('input[name="pr_preset"]:checked')?.value;
        const list = box.querySelectorAll(mode === 'pick' ? 'input[name="pr_pick"]' : 'input[name="pr_keep"]');
        const n = [...list].filter(x => x.checked).length;
        box.querySelector('.stf-pr-count').textContent = list.length ? `${n} / ${list.length}` : '';
    };
    update();
    box.addEventListener('change', update);
}

const val = (form, n) => form[n]?.value.trim() ?? '';
const maxOf = (form, n) => Math.max(0, Math.round(Number(val(form, n)) || 0));

export function readApi(form) {
    return {
        source: val(form, 'api_source') || 'st', url: val(form, 'api_url'), key: val(form, 'api_key'), model: val(form, 'api_model'),
        maxTokens: maxOf(form, 'api_max'), concurrency: Math.min(8, Math.max(1, Math.round(Number(val(form, 'api_conc')) || 3))),
    };
}

export function readApi2(form) {
    return {
        on: !!form.api2_on?.checked, source: val(form, 'api2_source') || 'custom',
        url: val(form, 'api2_url'), key: val(form, 'api2_key'), model: val(form, 'api2_model'), maxTokens: maxOf(form, 'api2_max'),
    };
}

export function readPrompt(form) {
    return {
        preset: val(form, 'pr_preset') || 'off',
        onBuild: form.pr_build ? form.pr_build.checked : true,
        onThread: form.pr_thread ? form.pr_thread.checked : true,
        picked: [...form.querySelectorAll('input[name="pr_pick"]:checked')].map(x => x.value),
        skip: [...form.querySelectorAll('input[name="pr_keep"]:not(:checked)')].map(x => x.value),
        before: form.pr_before?.value ?? '',
        after: form.pr_after?.value ?? '',
    };
}

/* 两组接口 + 提示词，保存时一起写 */
/* 改版 r4：表单里没有提示词那几项（建站页去掉了）就不动原来的提示词设置 */
export const readSettings = form => ({ api: readApi(form), api2: readApi2(form), ...(form.querySelector('[name="pr_preset"]') ? { prompt: readPrompt(form) } : {}) });

/* 建站页的摘要：接口一行、提示词一行 */
const host = url => { try { return new URL(url).host; } catch { return url; } };
export function apiSummary(api, api2) {
    const len = stLength();
    const main = api.source === 'custom'
        ? { ok: !!api.url, text: api.url ? `自定义 · ${api.model || '未填模型'}` : '自定义 · 还没填地址', sub: api.url ? host(api.url) : '' }
        : { ok: true, text: '跟随酒馆', sub: len ? `回复长度 ${len}` : '' };
    const floor = !api2.on ? '楼层：同主接口' : api2.source === 'custom' ? `楼层：${api2.model || host(api2.url) || '还没填'}` : '楼层：跟随酒馆';
    return { ...main, sub: [main.sub, `同时 ${api.concurrency} 个`].filter(Boolean).join(' · '), floor };
}
export function promptSummary(pc) {
    const { name, items } = presetPrompts();
    if (pc.preset === 'off') return { text: '不用预设', sub: pc.before.trim() || pc.after.trim() ? '有自定义提示词' : '' };
    const on = items.filter(p => p.enabled);
    const n = pc.preset === 'pick' ? pc.picked.length : on.length - on.filter(p => (pc.skip ?? []).includes(p.id)).length;
    const total = pc.preset === 'pick' ? items.length : on.length;
    const where = [pc.onBuild && '建站', pc.onThread && '楼层'].filter(Boolean).join('、') || '都不用';
    return { text: name || '当前预设', sub: `${pc.preset === 'pick' ? '选了' : '开着的条目'} ${n} / ${total} · ${where}` };
}

export const actions = {
    'api-test': async (app, el) => {
        if (el.disabled) return;
        el.disabled = true;
        el.classList.add('stf-btn-busy');
        const stat = el.parentElement?.querySelector('.stf-api-stat');
        if (stat) { stat.textContent = ''; stat.dataset.ok = ''; }
        try {
            const form = el.closest('form');
            const reply = await testConnection(el.dataset.set === '2' ? readApi2(form) : readApi(form));
            if (stat) { stat.textContent = '连接成功'; stat.dataset.ok = '1'; }
            app.toast(`连接成功：${reply}`, 'success');
        } catch (e) {
            if (stat) { stat.textContent = '连接失败'; stat.dataset.ok = '0'; }
            app.toast(`连接失败：${e?.message ?? e}`, 'error');
            console.warn('[stforum] 测试连接失败', e?.detail ?? e);
        } finally {
            el.disabled = false;
            el.classList.remove('stf-btn-busy');
        }
    },
};
