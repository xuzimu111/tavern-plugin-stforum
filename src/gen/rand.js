/* 随机工具：统计分布由代码决定，模型只写字 */

export const R = () => Math.random();
export const int = (lo, hi) => lo + Math.floor(R() * (hi - lo + 1));
export const real = (lo, hi) => lo + R() * (hi - lo);
export const chance = p => R() < p;
export const pick = arr => arr[Math.floor(R() * arr.length)];

export function weighted(items, weight = x => x[1]) {
    const total = items.reduce((s, x) => s + Math.max(0, weight(x)), 0);
    let r = R() * total;
    for (const x of items) {
        r -= Math.max(0, weight(x));
        if (r <= 0) return x;
    }
    return items[items.length - 1];
}

export function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(R() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

/* 正态、对数正态：回复数、点赞数这种长尾的东西 */
export function normal() {
    let u = 0, v = 0;
    while (!u) u = R();
    while (!v) v = R();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export const lognormal = (mu, sigma) => Math.exp(mu + sigma * normal());

/* 稳定的伪随机：同一个楼层每次算出来一样 */
export function hash01(key) {
    let h = 2166136261;
    for (const c of String(key)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
}

export const hex = n => Array.from({ length: n }, () => '0123456789abcdef'[int(0, 15)]).join('');

/* 一天里什么时候发帖：晚上多，凌晨少，早上最少 */
const HOUR_W = [3, 2, 1.2, .7, .4, .3, .4, .8, 1.2, 1.5, 1.6, 1.8, 2.2, 1.8, 1.6, 1.6, 1.7, 2, 2.6, 3, 3.4, 3.8, 4, 3.6];
/* 一段时间里的平均活跃度（相对全天平均）：半夜过去的几小时比晚上过去的几小时冷清 */
const HOUR_AVG = HOUR_W.reduce((x, w) => x + w, 0) / 24;
const hourOf = ms => new Date(ms).getUTCHours();
export function hourMean(from, to) {
    if (to - from >= 7 * 86400e3) return 1;
    let sum = 0, n = 0;
    for (let t = from; t < to; t += 3600e3) { sum += HOUR_W[hourOf(t)]; n++; }
    return n ? sum / n / HOUR_AVG : HOUR_W[hourOf(from)] / HOUR_AVG;
}
/* 这段时间里随机一个时刻，晚上多半夜少；decay 给了就越靠前越多 */
export function sampleTime(from, to, decay = 0) {
    if (to <= from) return to;
    const top = Math.max(...HOUR_W);
    for (let i = 0; i < 40; i++) {
        const x = from + R() * (to - from);
        const w = HOUR_W[hourOf(x)] / top * (decay ? Math.exp(-(x - from) / decay) : 1);
        if (R() < w) return Math.round(x);
    }
    return Math.round(from + R() * (to - from));
}
export function poisson(l) {
    if (l <= 0) return 0;
    if (l > 30) return Math.max(0, Math.round(l + Math.sqrt(l) * normal()));
    const L = Math.exp(-l);
    let k = 0, p = 1;
    do { k++; p *= R(); } while (p > L);
    return k - 1;
}

export function nightlyTime(dayStartMs) {
    const h = weighted(HOUR_W.map((w, i) => [i, w]))[0];
    return dayStartMs + h * 3600e3 + int(0, 59) * 60e3;
}

/* 默认用户名：注册了从来没改过名字的人 */
export function defaultName(site) {
    const short = String(site || '').replace(/(论坛|社区|贴吧|网|站|BBS|bbs)$/g, '').slice(0, 4);
    return `${short || '用户'}${short ? '用户' : ''}_${hex(int(4, 5))}`;
}

/* 拼音、英文加数字 */
const SYL = ['xiao', 'lin', 'chen', 'momo', 'lele', 'azhe', 'yu', 'jiu', 'zz', 'kk', 'qq', 'mu', 'an', 'xin', 'hao', 'tian', 'yi', 'wei', 'lu', 'sang', 'ning', 'bai', 'yun', 'fei'];
const WORD = ['sunny', 'lucky', 'neo', 'ace', 'kiko', 'milo', 'coco', 'leo', 'nemo', 'echo', 'mint', 'tofu', 'void', 'rain', 'pluto', 'kiwi', 'oreo', 'zero', 'bean', 'ryan'];
const TAIL = () => pick(['', '_', '']) + pick([String(int(1, 99)), String(int(1990, 2009)), pick(['233', '666', '007', '520', '1024', '0721', '123', '888']), `${int(1, 12)}${String(int(1, 28)).padStart(2, '0')}`]);
export function latinName() {
    const base = chance(.5) ? pick(SYL) + (chance(.4) ? pick(SYL) : '') : pick(WORD);
    const n = base + TAIL();
    return chance(.15) ? n[0].toUpperCase() + n.slice(1) : n;
}

/* 网名风格：交给模型按这个方向起名，免得一水的“夜XX”“XX之X” */
export const NAME_STYLES = [
    ['两三个字的普通昵称', 5],
    ['一句话式网名，5到8个字', 5],
    ['拼音或英文加数字', 4],
    ['身份/地点+的（像“楼下卖菜的”）', 3],
    ['带一个具体名词的随意网名（食物、动物、日常物件）', 4],
    ['英文单词或外号', 2],
    ['看起来像随手乱打的', 1],
];
export const nameStyle = () => weighted(NAME_STYLES)[0];
/* 大佬的网名：不用拼音加数字、一句话式、默认名 */
const TOP_NAME_STYLES = [
    ['名号式，两个字，带这个世界的字眼', 4],
    ['单字，或者一个词', 2],
    ['看着很随意、很短，但圈里都知道是谁', 2],
    ['英文单词或外号', 1],
];
export const topNameStyle = () => weighted(TOP_NAME_STYLES)[0];

/* 头像：一部分人从来不换默认头像 */
const AV_COLORS = ['#3d4a5c', '#7a5c3d', '#c2648f', '#4a8fb8', '#3c3c48', '#8a6bb0', '#7d6a52', '#6b8f4e', '#c46a3c', '#b8913c', '#5a9c5a', '#4f9d8f', '#d98a5b', '#4a4a4a', '#a58a3c', '#8c8c99', '#3f5f7f', '#d0566a', '#555b66', '#c9a227', '#5aa0c8', '#a0a03c', '#b07a5a', '#2b2b2b', '#e0a030', '#b5835a'];
export function avatarFor(name, pDefault = .25) {
    if (chance(pDefault)) return null;
    const s = String(name);
    const cjk = s.match(/[一-鿿]/g);
    const text = cjk ? (chance(.6) ? cjk[0] : cjk[cjk.length - 1]) : (s.match(/[a-zA-Z0-9]/)?.[0] ?? s[0] ?? '?').toUpperCase();
    return { bg: pick(AV_COLORS), text };
}

/* 等级按发帖数 */
const LV = [0, 30, 100, 300, 700, 1200, 1800, 3000, 4500, 6500, 9000, 12000];
export const levelOf = posts => Math.max(1, LV.filter(x => posts >= x).length);
