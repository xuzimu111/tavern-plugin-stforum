/* 插件设置（全局，存在 ST 的 extensionSettings 里）。论坛内容按聊天存，不在这里 */
const ctx = () => SillyTavern.getContext();

const DEFAULTS = {
    // maxTokens 0 是自动；limits 记着每个“地址|模型”探测到的输出上限
    api: { source: 'st', url: '', key: '', model: '', maxTokens: 0, concurrency: 3, limits: {}, v: 2 },
    // 楼层和楼中楼可以用另一个接口（建站用好模型，楼层用快模型）；关着时都用 api
    api2: { on: false, source: 'custom', url: '', key: '', model: '', maxTokens: 0 },
    ui: { skin: 'modern', urlbar: false, css: '' },
    // newChat：新开的聊天自动建论坛；ready：建好过一个论坛（用那次的设置），之后才能打开 newChat
    // speed：论坛开着时现实 1 分钟 = 论坛几分钟；refresh：自动更新间隔（分钟，0 关）；skip：点刷新没有新动态时快进几分钟（0 关）；lively：热闹程度，和用户有关的回复、关注、私信都乘它；background：论坛关着时也照常走时间、自动更新；dms：私信多少（1 正常 / 2 多 / 4 很多），招呼帖来的人、火了招来的私信乘它，多和很多不设每天的上限
    gen: { auto: true, prefetch: true, chat: true, world: true, card: true, db: true, range: 50, newChat: false, ready: false, speed: 5, refresh: 3, skip: 30, lively: 1, background: false, dms: 1, chatMode: 'off', relayDepth: 4, relayHead: '', verify: true },
    // preset：off 不用 / enabled 用预设里开着的条目（skip 里的论坛不用）/ pick 自己选；onBuild、onThread：建站、楼层各自带不带
    prompt: { preset: 'off', onBuild: true, onThread: true, picked: [], skip: [], before: '', after: '' },
    // 改版：论坛预设库 { 名字: 预设 }
    presets: {},
};

export function config() {
    const all = ctx().extensionSettings;
    const s = all.stforum ??= {};
    // 旧版默认 4096 写死了，改成自动
    if (s.api && s.api.v !== 2) Object.assign(s.api, { maxTokens: 0, v: 2 });
    // v0.6.5 的 scope（all / build）拆成建站、楼层两个开关
    if (s.prompt && 'scope' in s.prompt) { Object.assign(s.prompt, { onBuild: true, onThread: s.prompt.scope !== 'build' }); delete s.prompt.scope; }
    for (const [k, v] of Object.entries(DEFAULTS)) s[k] = { ...v, ...(s[k] ?? {}) };
    return s;
}

export function saveConfig(patch) {
    const s = config();
    for (const [k, v] of Object.entries(patch)) s[k] = { ...s[k], ...v };
    ctx().saveSettingsDebounced();
    // 扩展面板和论坛设定里的开关要同步
    document.dispatchEvent(new CustomEvent('stf-config'));
}

export const skin = () => config().ui.skin;

/* 自定义 CSS（改版新增）：存在 ui.css，放进 <head> 最后一个 <style>，盖过插件自带样式 */
export function applyCss() {
    let el = document.getElementById('stf-user-css');
    if (!el) { el = document.createElement('style'); el.id = 'stf-user-css'; }
    // 每次都挪到 head 最后，保证排在插件 style.css 后面
    document.head.appendChild(el);
    el.textContent = config().ui.css || '';
}
