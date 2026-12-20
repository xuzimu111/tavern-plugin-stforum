/* 自己捏的 NPC（改版 r6）：f.gen.npcs 里存设定，同步成论坛里的固定用户（kind resident，带 npc 标记）。
 * 真实身份、说话风格放进 persona（生成帖子时 AI 会看到）；活跃程度决定发帖量和被挑中的机会。
 * 删掉的 NPC 不删账号（已经发过的帖子要留着），只是不再被挑来发帖 */
import { account } from './build.js';
import { avatarFor, levelOf, int } from './rand.js';
import { setStateHook } from '../struct.js';

const TIER = { high: 'veteran', mid: 'regular', low: 'newbie' };
const POSTS = { high: [800, 2400], mid: [120, 700], low: [5, 60] };
const D = 86400e3;

export function syncNpcs(f) {
    const list = f.gen?.npcs ?? [];
    const keep = new Set();
    for (const n of list) {
        if (!n?.id) continue;
        const id = `npc_${n.id}`;
        keep.add(id);
        const name = String(n.name || '').trim() || `NPC_${n.id.slice(-4)}`;
        const persona = { traits: String(n.real || '').trim(), voice: String(n.style || '').trim() };
        const tier = TIER[n.freq] ?? 'regular';
        let a = f.accounts[id];
        if (!a) {
            const [lo, hi] = POSTS[n.freq] ?? POSTS.mid;
            const posts = int(lo, hi);
            a = f.accounts[id] = account(f, id, {
                name, kind: 'resident', tier, level: levelOf(posts), persona, group: n.group ?? null,
                joined: Math.max(f.profile.founded ?? 0, f.clock.now - int(60, 900) * D),
                stats: { threads: Math.round(posts / 8), posts, likes: Math.round(posts * 1.5) },
                avatar: avatarFor(name),
            });
        }
        a.npc = true;
        a.kind = 'resident';
        if (a.name !== name) { a.name = name; if (!a.avatar?.img) a.avatar = avatarFor(name); }
        a.persona = { ...(a.persona ?? {}), ...persona };
        a.tier = tier;
        a.group = n.group ?? null;
    }
    // 删掉的：留账号，不再发帖
    for (const a of Object.values(f.accounts)) if (a.npc && !keep.has(a.id) && a.kind === 'resident') a.kind = 'retired';
}

/* 角色卡里的角色：设定页里给他们选的身份组 */
export function syncCharGroups(f, map) {
    if (!map) return;
    for (const a of Object.values(f.accounts)) if (a.kind === 'character' && a.charRef && a.charRef in map) a.group = map[a.charRef] || null;
}

setStateHook((f, st) => { syncNpcs(f); syncCharGroups(f, st.charGroups); });
