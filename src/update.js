/* 检查更新 / 更新：用酒馆自带的扩展接口（服务器上 git fetch / git pull）。
 * 只有用酒馆「安装扩展」填仓库地址装的（扩展文件夹是 git 仓库）才能更新；手动拷文件装的查不了。
 * 原版酒馆和 TauriTavern 都能用（TauriTavern 的这两个接口保留了原版的格式，git 是它自己实现的）。
 * 有没有新版看 git：远程分支上有本地没有的提交就算有。新版的版本号另外从 GitLab / GitHub 读 manifest.json，读不到就不显示。 */
const ROOT = new URL('../', import.meta.url);
const NAME = decodeURIComponent(ROOT.pathname.replace(/\/$/, '').split('/').pop());
const ctx = () => SillyTavern.getContext();

async function api(path, global) {
    const r = await fetch(`/api/extensions/${path}`, { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ extensionName: NAME, global }) });
    if (!r.ok) {
        const e = new Error((await r.text().catch(() => '')) || r.statusText);
        e.status = r.status;
        throw e;
    }
    return r.json();
}

export async function localVersion() {
    try { return (await (await fetch(new URL('manifest.json', ROOT), { cache: 'no-store' })).json()).version ?? ''; } catch { return ''; }
}

/* 仓库地址 → 远程 manifest.json 的地址（GitLab 用 API，GitHub 用 raw；都允许跨域）。别的托管不读 */
export function manifestUrl(remote, branch) {
    const m = /^(?:https?:\/\/|git@)(gitlab\.com|github\.com)[/:]([^?#]+?)(?:\.git)?\/?$/.exec((remote ?? '').trim());
    if (!m || !branch) return null;
    const [, host, path] = m;
    return host === 'gitlab.com'
        ? `https://gitlab.com/api/v4/projects/${encodeURIComponent(path)}/repository/files/manifest.json/raw?ref=${encodeURIComponent(branch)}`
        : `https://raw.githubusercontent.com/${path}/${encodeURIComponent(branch)}/manifest.json`;
}

async function remoteVersion(remote, branch) {
    const url = manifestUrl(remote, branch);
    if (!url) return '';
    try {
        const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
        return r.ok ? (await r.json()).version ?? '' : '';
    } catch { return ''; }
}

/* 装在当前用户的扩展目录还是全局目录：问酒馆的扩展列表（原版酒馆和 TauriTavern 都有 /api/extensions/discover，
 * 同名时当前用户的优先，和实际加载的那份一致）。列表拿不到时退回老办法：先按当前用户查，出错再查全局
 * （TauriTavern 找不到扩展时不一定回 404，所以不只看 404） */
let global = null;
async function where() {
    try {
        const r = await fetch('/api/extensions/discover', { headers: ctx().getRequestHeaders() });
        if (r.ok) {
            const hit = (await r.json()).find(x => x?.name === `third-party/${NAME}`);
            if (hit?.type === 'global' || hit?.type === 'local') return hit.type === 'global';
        }
    } catch { /* 拿不到就退回去 */ }
    return null;
}
async function version() {
    global ??= await where();
    if (global !== null) return api('version', global);
    try { const v = await api('version', false); global = false; return v; } catch (e) {
        try { const v = await api('version', true); global = true; return v; } catch { throw e; }
    }
}

/* → { state: 'nogit' | 'latest' | 'new', remote } */
export async function checkUpdate() {
    const v = await version();
    if (!v.currentCommitHash) return { state: 'nogit' };
    if (v.isUpToDate) return { state: 'latest' };
    return { state: 'new', remote: await remoteVersion(v.remoteUrl, v.currentBranchName) };
}

export async function applyUpdate() {
    if (global === null) await version();
    return api('update', global);
}
