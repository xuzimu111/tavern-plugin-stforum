/* 档案：性别、年龄、身份、门派 / 所属、所在地、长相。自称可以和实际有点出入（年龄、身份），照片按实际长相。
 * 新面孔（招呼帖里符合要求的、被引荐来的、潜水号）当场建号；常驻要用到时才补（来应征、约好见面、要照片） */
import { ask, parseSlots, parseFields } from '../llm.js';
import { SYSTEM, forumContext, cardPrompt } from './prompts.js';
import { HABITS, AGES, ONLINE } from './corpus.js';
import { FLAVORS, account } from './build.js';
import { int, real, chance, pick, defaultName, latinName, nameStyle, avatarFor } from './rand.js';
import { touch } from '../store.js';
import { plain } from '../ui.js';

const D = 86400e3, Y = 365 * D;
/* 用户在私信里要照片 */
export const PHOTO_ASK = /照片|相片|自拍|发张图|发个图|看看你|长什么样|长啥样|露个脸|真人/;
export const sectLabel = f => f.gen?.genre === 'ancient' ? '门派' : '所属';
const FIELDS = [['gender', '性别'], ['age', '年龄'], ['role', '身份'], ['sect', null], ['place', '所在地']];

/* 新面孔：潜水很久的老号或者刚注册的，发帖很少；need 是要它来干什么（符合要求的、被引荐的），模型起名、写档案 */
export function newFace(f, { need = null, avoid = [] } = {}) {
    const genre = f.gen.genre, now = f.clock.now;
    const id = `p${f.seq++}`;
    const used = new Set(avoid.map(a => a?.persona?.traits?.split('；')[0]));
    const flavor = need ? pick(FLAVORS.filter(x => !used.has(x) && !/潜水|外地刚来/.test(x))) : '潜水很久，很少发帖';
    const voice = `${pick(HABITS[genre] ?? HABITS.modern)}；${pick(AGES[genre] ?? AGES.modern)}；常在${pick(ONLINE)}`;
    const posts = int(0, 8);
    // 一半用默认名；符合要求来的多半让模型起个像样的名
    const plainName = chance(need ? .3 : .5) ? defaultName(f.profile.name) : !need ? latinName() : null;
    f.accounts[id] = account(f, id, {
        name: plainName, kind: 'passer', level: posts > 4 ? 2 : 1, joined: now - real(20 * D, 3 * Y),
        avatar: plainName && !/用户_/.test(plainName) && chance(.5) ? avatarFor(plainName) : null,
        stats: { threads: int(0, 1), posts, likes: int(0, posts * 2) }, persona: { voice, traits: flavor, active: '' },
    });
    const a = f.accounts[id];
    a.face = need?.role ?? 'lurk';
    if (need) { a.need = need; a.needCard = true; if (!plainName) { a.pending = true; a.style = nameStyle(); } }
    touch();
    return a;
}

/* 要用到档案的常驻：rel 是和某个要求的关系（部分符合 / 不符合），没有就按人设写 */
export function wantCard(a, rel = null) {
    if (!a || a.card) return;
    a.needCard = true;
    if (rel) a.need = { ...(a.need ?? {}), ...rel };
}

/* 给提示词看的：实际档案（自称和实际不一样时一起写） */
export function cardText(f, a, { claim = true } = {}) {
    const c = a?.card;
    if (!c) return '';
    const sect = sectLabel(f);
    const real = [c.gender, c.age && `${c.age}岁`, c.role, c.sect && `${sect}：${c.sect}`, c.place && `在${c.place}`].filter(Boolean).join('，');
    const lie = claim && c.claim && [c.claim.age && `年龄说自己${c.claim.age}岁`, c.claim.role && `身份说自己是${c.claim.role}`].filter(Boolean).join('、');
    return `${real}${c.look ? `；长相：${c.look}` : ''}${lie ? `；对外${lie}（实际不是，别主动说破）` : ''}`;
}
/* 自己填的资料（主页上显示的）：自称的那份，有人空几项 */
export function publicCard(f, a) {
    const c = a?.card;
    if (!c) return [];
    const sect = sectLabel(f);
    const v = { gender: c.gender, age: (c.claim?.age ?? c.age) && `${c.claim?.age ?? c.age}岁`, role: c.claim?.role ?? c.role, sect: c.sect, place: c.place };
    return FIELDS.map(([k, label]) => [label ?? sect, v[k]]).filter(([, x], i) => x && !(c.hide ?? []).includes(FIELDS[i][0]));
}
export const userCardText = (f, a) => publicCard(f, a).map(([k, v]) => `${k}：${v}`).join('，');

/* 一个请求写完这次要用的档案（新面孔顺便起名），最多 8 个；没写到的下次再来 */
/* 一次只跑一个：几段私信同时在写时可能都来补档案，排队，后来的重新看还缺谁（档案定了就不变，不能两边各写一份） */
let cardLock = Promise.resolve();
export function fillCards(f, signal) {
    const run = cardLock.then(() => fillCards0(f, signal));
    cardLock = run.catch(() => {});
    return run;
}
async function fillCards0(f, signal) {
    const todo = Object.values(f.accounts).filter(a => a.id !== f.me && !a.card && a.needCard).sort((x, y) => (y.pending ? 1 : 0) - (x.pending ? 1 : 0)).slice(0, 8);
    if (!todo.length) return 0;
    const items = todo.map((a, i) => {
        const n = a.need ?? {}, t = n.tid ? f.threads[n.tid] : null;
        const seen = t?.invite ? t.invite.by.map(id => f.accounts[id]).filter(x => x?.card && x.face === 'match' && x.id !== a.id).map(x => `${x.name}（${cardText(f, x, { claim: false }).split('；')[0]}）`) : [];
        return {
            i: i + 1, a, dev: chance(.3) ? (chance(.7) ? 'age' : 'role') : null,
            line: [
                a.pending ? `新用户（${a.persona.traits}；${a.persona.voice}；网名风格：${a.style}）` : `已有用户「${a.name}」（${[a.persona?.traits, a.persona?.voice].filter(Boolean).join('；') || '普通用户'}）`,
                n.req && ({ match: `符合楼主在《${t?.title ?? ''}》里的要求「${n.req}」`, partial: `只符合楼主要求「${n.req}」的一部分`, nomatch: `不符合楼主要求「${n.req}」` })[n.role],
                n.introBy && `是「${f.accounts[n.introBy]?.name ?? '网友'}」认识的人`,
                seen.length && `已经来过的符合者：${seen.slice(0, 5).join('；')}，这个人要和他们明显不一样`,
            ].filter(Boolean).join('｜'),
        };
    });
    let got;
    try {
        got = await ask({
            system: SYSTEM, context: forumContext(f), signal, role: 'thread',
            prompt: cardPrompt(items.map(x => ({ i: x.i, line: x.line, name: !!x.a.pending, role: x.dev === 'role' }))),
            parse: text => { const m = parseSlots(text); if (!m.size) throw new Error('一个档案都没写出来'); return m; },
        });
    } catch (e) {
        if (e?.name === 'AbortError') throw e;
        console.warn('[stforum] 写档案失败', e);
        return 0;
    }
    const names = new Set(Object.values(f.accounts).map(a => a.name).filter(Boolean));
    let n = 0;
    for (const x of items) {
        const slot = got.get(String(x.i));
        if (!slot) continue;
        const v = parseFields(slot.name ? `${slot.name}：${slot.text}` : slot.text, ['网名', '性别', '年龄', '身份', '门派', '所属', '所在地', '长相', '自称']);
        const a = x.a;
        if (a.pending) {
            let name = plain(v['网名'] ?? '', 16).replace(/^[「“"]|[」”"]$/g, '');
            if (!name) continue;
            for (let k = 2; names.has(name); k++) name = `${name.replace(/\d+$/, '')}${k}`;
            names.add(name);
            a.name = name;
            a.avatar = chance(.5) ? avatarFor(name) : null;
            delete a.pending;
            delete a.style;
        }
        const age = parseInt(String(v['年龄'] ?? '').match(/\d+/)?.[0], 10) || null;
        const card = {
            gender: /女/.test(v['性别'] ?? '') ? '女' : /男/.test(v['性别'] ?? '') ? '男' : '',
            age, role: plain(v['身份'] ?? '', 24), sect: plain(v['门派'] ?? v['所属'] ?? '', 16).replace(/^[（(]?(无|没有|空)[)）]?$/, ''),
            place: plain(v['所在地'] ?? '', 16), look: plain(v['长相'] ?? '', 80),
        };
        if (!card.look) continue;
        // 自称和实际的出入：年龄差 1–5 岁（多半往小了说），或者身份说得好听一点
        if (x.dev === 'age' && age) card.claim = { age: age > 22 && chance(.75) ? age - int(1, 5) : age + int(1, 3) };
        if (x.dev === 'role' && v['自称'] && plain(v['自称'], 24) !== card.role) card.claim = { role: plain(v['自称'], 24) };
        // 主页资料：有人空几项
        card.hide = [['gender', .1], ['age', .3], ['role', .15], ['sect', .25], ['place', .25]].filter(([, p]) => chance(p)).map(([k]) => k);
        a.card = card;
        delete a.needCard;
        n++;
    }
    touch();
    return n;
}
