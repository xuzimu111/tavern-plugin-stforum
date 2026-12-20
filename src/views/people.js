/* 个人主页、消息、私信 */
import { isAnon, groups, myGroup, moduleOn, moduleName } from '../struct.js';
import { persona as stPersona } from '../gen/context.js';
import { acc, unread, dmWith, sendDm, readDm, readNotices, toggleFollow, updateMe, updateProfile, nameMap, statsOf, syncClock, touch, flush } from '../store.js';
import { planDm, planDate, dateReact } from '../gen/settle.js';
import { DAYS, LIVE, STATUS, whenAt, whenText, makeDate, acceptDate, syncNote, briefDates } from '../gen/dates.js';
import { publicCard, sectLabel, wantCard, fillCards, PHOTO_ASK } from '../gen/cards.js';
import { relOf } from '../gen/rel.js';
import { esc, ago, stamp, date, num, avatar, userLink, badges, line, plain, icon, empty } from '../ui.js';
import { threadList } from './home.js';
import { dmSoon } from './thread.js';

/* 改版 r4：编辑资料时换头像前，先把表单里没保存的字留在草稿里 */
function keepDraft(d, form) {
    if (!d || !form) return;
    d.name = form.name.value; d.signature = form.signature.value; d.card = readCard(form);
    d.intro = form.intro?.value ?? d.intro;
    d.persona = { follow: !!form.persona_follow?.checked, text: form.persona_text?.value ?? '' };
    if (form.mygroup) d.group = form.mygroup.value || null;
}
/* 图片压成 160×160 的小图（居中裁成正方形），存进聊天里不占地方 */
async function squash(blob, size = 160) {
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const k = Math.min(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, (bmp.width - k) / 2, (bmp.height - k) / 2, k, k, 0, 0, size, size);
    bmp.close?.();
    return c.toDataURL('image/jpeg', .85);
}

const readCard = form => ({ gender: form.gender.value, age: parseInt(form.age.value, 10) || null, role: form.role.value.trim(), sect: form.sect.value.trim(), place: form.place.value.trim() });
const SWATCHES = ['#5b7fb8', '#4f9d8f', '#c47a4a', '#8a6bb0', '#b85c6e', '#6b8f4e', '#4a8fb8', '#a58a3c', '#3c3c48', '#d0566a'];

/* 个人主页 */
function userReplies(f, aid) {
    const out = [];
    for (const p of Object.values(f.posts)) {
        if (p.floor > 1 && p.author === aid && !p.deleted && !p.hidden && (aid === f.me || !isAnon(f, f.threads[p.thread]))) out.push({ at: p.at, t: f.threads[p.thread], text: p.text, floor: p.floor });
        for (const s of p.subs) if (s.author === aid && (aid === f.me || !isAnon(f, f.threads[p.thread]))) out.push({ at: s.at, t: f.threads[p.thread], text: s.text, floor: p.floor, sub: true });
    }
    return out.sort((a, b) => b.at - a.at);
}

/* 和用户的关系（只有用户自己看得到）：熟人、朋友这些是一种颜色，不对付、对头是红的 */
const relChip = (f, a) => {
    const { name, lv } = relOf(f, a.id);
    return lv ? `<span class="stf-chip stf-rel stf-rel-${lv > 0 ? (lv >= 3 ? 'close' : 'good') : 'bad'}">${name}</span>` : '';
};
/* 关注、粉丝列表：头像、名字、签名；有关系的排前面（熟的在前，对头在后）；关注列表里可以直接取关 */
function peopleList(f, list, unfollow, emptyText) {
    if (!list.length) return `<section class="stf-card stf-list">${empty(emptyText, 'user-group')}</section>`;
    const rank = a => { const { v, lv } = relOf(f, a.id); return lv > 0 ? 1000 + v : lv < 0 ? 500 + v : 0; };
    list = [...list].sort((x, y) => rank(y) - rank(x));
    return `<section class="stf-card stf-list">${list.map(a => `
<div class="stf-conv" data-act="user" data-id="${esc(a.id)}">
  ${avatar(a, 'md')}
  <div class="stf-conv-body"><div class="stf-conv-head"><span class="stf-conv-name">${esc(a.name)}</span>${badges(a)}${relChip(f, a)}</div><div class="stf-conv-last">${esc(a.signature || '这个人很懒，什么都没写')}</div></div>
  <div class="stf-conv-side">${unfollow ? `<button class="stf-btn stf-btn-sm" data-act="follow" data-id="${esc(a.id)}">已关注</button>` : a.followed ? '<span class="stf-tag">互相关注</span>' : ''}</div>
</div>`).join('')}</section>`;
}

function editView(f, a, r) {
    const d = r.draft ??= { name: a.name, signature: a.signature, avatar: a.avatar ? { ...a.avatar } : null, card: { ...(a.card ?? {}) }, intro: a.intro ?? '', persona: { follow: f.gen?.persona?.follow !== false, text: f.gen?.persona?.text ?? '' }, group: myGroup(f) };
    const gs = groups(f), stp = (() => { try { return stPersona(); } catch { return ''; } })();
    const c = d.card ?? {};
    const sel = c => d.avatar?.bg === c && !d.avatar?.img ? ' active' : '';
    return `
<form class="stf-narrow" data-form="profile">
  <section class="stf-card stf-form">
    <div class="stf-edit-av">
      ${avatar({ avatar: d.avatar }, 'xl')}
      <div class="stf-swatches">
        <button type="button" class="stf-swatch stf-swatch-default${d.avatar ? '' : ' active'}" data-act="av-color" data-c="">${icon('user')}</button>
        ${SWATCHES.map(c => `<button type="button" class="stf-swatch${sel(c)}" data-act="av-color" data-c="${c}" style="--av:${c}"></button>`).join('')}
      </div>
      <div class="stf-av-btns">
        <button type="button" class="stf-btn stf-btn-sm" data-act="av-upload">${icon('image', 'fa-regular')}上传图片</button>
        <button type="button" class="stf-btn stf-btn-sm" data-act="av-st">${icon('user-circle', 'fa-regular')}用酒馆头像</button>
        <input type="file" accept="image/*" class="stf-av-file" hidden>
      </div>
    </div>
    <div class="stf-field"><label>头像文字</label><input class="text_pole" name="avtext" maxlength="2" value="${esc(d.avatar?.text ?? '')}" autocomplete="off"></div>
    <div class="stf-field"><label>昵称</label><input class="text_pole" name="name" maxlength="16" value="${esc(d.name)}" autocomplete="off"></div>
    <div class="stf-field"><label>签名</label><input class="text_pole" name="signature" maxlength="40" value="${esc(d.signature)}" autocomplete="off"></div>
    <div class="stf-prof-grid">
      <div class="stf-field"><label>性别</label><select class="text_pole" name="gender">${[['', '不填'], ['男', '男'], ['女', '女']].map(([v, l]) => `<option value="${v}"${(c.gender ?? '') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="stf-field"><label>年龄</label><input class="text_pole" name="age" type="number" min="1" max="999" value="${esc(c.age ?? '')}" autocomplete="off"></div>
      <div class="stf-field"><label>身份</label><input class="text_pole" name="role" maxlength="24" value="${esc(c.role ?? '')}" autocomplete="off"></div>
      <div class="stf-field"><label>${sectLabel(f)}</label><input class="text_pole" name="sect" maxlength="16" value="${esc(c.sect ?? '')}" autocomplete="off"></div>
      <div class="stf-field"><label>所在地</label><input class="text_pole" name="place" maxlength="16" value="${esc(c.place ?? '')}" autocomplete="off"></div>
    </div>
    <div class="stf-field"><label>自我介绍<small class="stf-subtle">　公开，显示在主页上，论坛里的人看得到</small></label><textarea class="text_pole" name="intro" rows="3" maxlength="300" placeholder="比如：圣玛丽高二，文学社，周末常在镇上书店">${esc(d.intro)}</textarea></div>
    ${gs.length ? `<div class="stf-field"><label>我的身份组</label><select class="text_pole" name="mygroup"><option value="">不填</option>${gs.map(g => `<option value="${esc(g.id)}"${g.id === d.group ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div>` : ''}
    <div class="stf-field stf-persona">
      <label>人设<small class="stf-subtle">　不公开，只给 AI 看：让论坛知道「我」是谁</small></label>
      <label class="stf-persona-follow"><input type="checkbox" name="persona_follow"${d.persona.follow ? ' checked' : ''}><span>跟随酒馆的用户人设</span></label>
      <div class="stf-persona-pv">${stp ? esc(stp.slice(0, 400)) + (stp.length > 400 ? '…' : '') : '酒馆里没有填用户人设'}</div>
      <textarea class="text_pole" name="persona_text" rows="5" maxlength="4000" placeholder="写给 AI 看的人设：身份、性格、和谁什么关系">${esc(d.persona.text || (d.persona.follow ? '' : stp))}</textarea>
    </div>
    <div class="stf-form-actions"><button type="button" class="stf-btn" data-act="edit-cancel">取消</button><button class="stf-btn stf-btn-primary" type="submit">保存</button></div>
  </section>
</form>`;
}

function userView(app, r) {
    const f = app.f, a = acc(f, r.id);
    if (!a) return empty('用户不存在', 'user-slash');
    const isMe = a.id === f.me;
    if (isMe && r.edit) return editView(f, a, r);
    // 改版：别人的主页不列匿名区里的帖子，不然一看主页就知道是谁发的
    const threads = Object.values(f.threads).filter(t => t.author === a.id && (a.id === f.me || !isAnon(f, t))).sort((x, y) => y.at - x.at);
    const fans = isMe ? Object.values(f.accounts).filter(x => x.fan).sort((x, y) => y.fan - x.fan) : [];
    const tabs = [['threads', '主题'], ['replies', '回复'], ...(isMe ? [['favs', '收藏'], ['follows', '关注'], ['fans', '粉丝']] : [])];
    let list = '';
    if (r.tab === 'threads') list = threadList(app, threads, { emptyText: '还没有发过主题' });
    else if (r.tab === 'favs') list = threadList(app, Object.values(f.threads).filter(t => t.favorited), { emptyText: '还没有收藏' });
    else if (r.tab === 'follows') list = peopleList(f, Object.values(f.accounts).filter(x => x.followed && x.id !== f.me), true, '还没有关注别人');
    else if (r.tab === 'fans') list = peopleList(f, fans, false, '还没有人关注你');
    else {
        const now = f.clock.now;
        list = `<section class="stf-card stf-list">${userReplies(f, a.id).map(x => `
<div class="stf-urow" data-act="thread" data-id="${esc(x.t.id)}">
  <div class="stf-urow-text">${esc(plain(x.text, 90))}</div>
  <div class="stf-urow-meta">${x.sub ? '楼中楼' : `${x.floor}楼`} · 《${esc(x.t.title)}》 · ${ago(x.at, now)}</div>
</div>`).join('') || empty('还没有回复', 'comment')}</section>`;
    }
    const canDm = !isMe && a.kind !== 'system';
    const st = statsOf(f, a), prof = publicCard(f, a);
    return `
<div class="stf-narrow stf-user">
  <section class="stf-card stf-user-card">
    ${avatar(a, 'xl')}
    <div class="stf-user-info">
      <div class="stf-user-name"><span>${esc(a.name)}</span>${badges(a)}${isMe ? '' : relChip(f, a)}</div>
      <div class="stf-user-sig">${esc(a.signature || '这个人很懒，什么都没写')}</div>
      ${a.intro ? `<div class="stf-user-intro">${esc(a.intro)}</div>` : ''}
      ${prof.length ? `<div class="stf-user-prof">${prof.map(([k, v]) => `<span><em>${esc(k)}</em>${esc(v)}</span>`).join('')}</div>` : ''}
      <div class="stf-user-meta">注册于 ${date(a.joined)}</div>
    </div>
    <div class="stf-user-acts">
      ${isMe ? `<button class="stf-btn" data-act="edit-profile">${icon('pen')}编辑资料</button>` : ''}
      ${isMe && moduleOn(f, 'tasks') ? `<button class="stf-btn" data-act="tab" data-to="tasks">${icon('scroll')}${esc(moduleName(f, 'tasks'))}</button>` : ''}
      ${isMe && moduleOn(f, 'ranking') ? `<button class="stf-btn" data-act="tab" data-to="rank">${icon('crown')}${esc(moduleName(f, 'ranking'))}</button>` : ''}
      ${!isMe && a.kind !== 'system' ? `<button class="stf-btn${a.followed ? '' : ' stf-btn-primary'}" data-act="follow" data-id="${esc(a.id)}">${a.followed ? '已关注' : `${icon('plus')}关注`}</button>` : ''}
      ${canDm ? `<button class="stf-btn" data-act="dm-with" data-id="${esc(a.id)}">${icon('envelope', 'fa-regular')}私信</button>` : ''}
    </div>
    <div class="stf-stats stf-user-stats">
      <div><b>${num(st.threads)}</b><span>主题</span></div>
      <div><b>${num(st.posts)}</b><span>回复</span></div>
      <div><b>${num(st.likes)}</b><span>获赞</span></div>
      ${isMe ? `<div><b>${num(fans.length)}</b><span>粉丝</span></div>` : ''}
      ${a.fame ? `<div><b>${a.fame}</b><span>风云值</span></div>` : ''}
    </div>
  </section>
  <div class="stf-tabs">${tabs.map(([k, l]) => `<button class="${r.tab === k ? 'active' : ''}" data-act="utab" data-t="${k}">${l}</button>`).join('')}</div>
  ${list}
</div>`;
}

/* 消息 */
/* 待回：最后一条是对方发的（看没看过都算），点过「不回了」的等对方再发才算；封禁、系统账号不算 */
const waiting = (f, d) => {
    const last = d.msgs.at(-1), a = f.accounts[d.with];
    return !!last && last.from !== f.me && last.at > (d.skipAt ?? 0) && !!a && !a.banned && a.kind !== 'system';
};
const DM_FILTERS = [['all', '全部'], ['wait', '待回'], ['close', '熟人以上']];
const MSG_TABS = [['reply', '回复', ['reply']], ['mention', '@我', ['mention']], ['like', '赞', ['like']], ['follow', '关注', ['follow', 'fan']], ['system', '系统', ['system', 'task']], ['dm', '私信']];

function noticeHtml(f, n) {
    const now = f.clock.now;
    const from = acc(f, n.from);
    const p = n.post ? f.posts[n.post] : null;
    const t = n.thread ? f.threads[n.thread] : null;
    let what = '', quote = '';
    if (n.type === 'reply') { what = t?.author === f.me && !n.sub ? '回复了你的主题' : '回复了你'; quote = n.text ? plain(n.text, 80) : p ? plain(p.text, 80) : ''; }
    if (n.type === 'like') what = `${n.count > 1 ? `等 ${n.count} 人` : ''}赞了你的${p?.floor === 1 ? '主题' : '回复'}`;
    if (n.type === 'mention') { what = p ? '提到了你' : '发帖提到了你'; quote = n.text ? plain(n.text, 80) : p ? plain(p.text, 80) : ''; }
    if (n.type === 'follow') { what = '发了新帖'; quote = t?.excerpt ? plain(t.excerpt, 80) : ''; }
    if (n.type === 'fan') what = '关注了你';
    if (n.type === 'system' || n.type === 'task') quote = n.text;
    const target = t ? `data-act="notice" data-id="${esc(n.id)}"` : n.type === 'fan' && from ? `data-act="user" data-id="${esc(from.id)}"` : '';
    return `
<div class="stf-notice${n.read ? '' : ' unread'}" ${target}>
  ${avatar(from, 'md')}
  <div class="stf-notice-body">
    <div class="stf-notice-head">${userLink(from)}<span>${what}</span></div>
    ${quote ? `<div class="stf-notice-quote">${esc(quote)}</div>` : ''}
    ${t && n.type !== 'system' ? `<div class="stf-notice-src">${icon('file-lines', 'fa-regular')}${esc(t.title)}</div>` : ''}
  </div>
  <span class="stf-notice-time">${ago(n.at, now)}</span>
</div>`;
}

function msgsView(app, r) {
    const f = app.f, now = f.clock.now;
    const u = unread(f);
    const count = types => f.notices.filter(n => !n.read && types.includes(n.type)).length;
    const tabs = MSG_TABS.map(([k, l, types]) => {
        const n = k === 'dm' ? u.dms : count(types);
        return `<button class="${r.tab === k ? 'active' : ''}" data-act="mtab" data-t="${k}">${l}${n ? `<b class="stf-dot">${n}</b>` : ''}</button>`;
    }).join('');
    let list, chips = '';
    if (r.tab === 'dm') {
        // 置顶的在最上面，其余按最后一条的时间；可以只看待回、熟人以上
        const all = Object.values(f.dms).filter(d => d.msgs.length);
        const by = { all: () => true, wait: d => waiting(f, d), close: d => relOf(f, d.with).lv >= 2 }[r.dmf ?? 'all'] ?? (() => true);
        const convs = all.filter(by).sort((a, b) => (b.pin ? 1 : 0) - (a.pin ? 1 : 0) || b.msgs.at(-1).at - a.msgs.at(-1).at);
        const nWait = all.filter(d => waiting(f, d)).length;
        chips = `<div class="stf-chips stf-dm-filters">${DM_FILTERS.map(([k, l]) => `<button class="stf-chip-btn${(r.dmf ?? 'all') === k ? ' active' : ''}" data-act="dmf" data-f="${k}">${l}${k === 'wait' && nWait ? ` ${nWait}` : ''}</button>`).join('')}</div>`;
        list = (convs.map(d => {
            const a = acc(f, d.with), last = d.msgs.at(-1);
            return `
<div class="stf-conv${d.unread ? ' unread' : ''}${d.pin ? ' pinned' : ''}" data-act="dm" data-id="${esc(d.id)}">
  ${avatar(a, 'md')}
  <div class="stf-conv-body"><div class="stf-conv-head"><span class="stf-conv-name">${esc(a.name)}</span>${a.banned ? '<span class="stf-chip stf-chip-banned">已封禁</span>' : ''}${relChip(f, a)}${waiting(f, d) ? `<button class="stf-chip stf-chip-wait" data-act="dm-skip" data-id="${esc(d.id)}" title="不回了">待回${icon('xmark')}</button>` : ''}</div><div class="stf-conv-last">${last.from === f.me ? '我：' : ''}${esc(plain(last.text, 50))}</div></div>
  <div class="stf-conv-side"><span class="stf-notice-time">${ago(last.at, now)}</span>${d.unread ? `<b class="stf-dot">${d.unread}</b>` : ''}</div>
</div>`;
        }).join('') || empty(r.dmf === 'wait' ? '都回过了' : '还没有私信', 'envelope'));
    } else {
        const types = MSG_TABS.find(x => x[0] === r.tab)[2];
        list = f.notices.filter(n => types.includes(n.type)).sort((a, b) => b.at - a.at).map(n => noticeHtml(f, n)).join('') || empty('暂时没有消息', 'bell-slash');
    }
    return `
<div class="stf-narrow">
  <div class="stf-tabs stf-tabs-scroll">${tabs}</div>
  ${chips}<section class="stf-card stf-list">${list}</section>
</div>`;
}

/* 私信对话 */
function dmView(app, r) {
    const f = app.f, d = f.dms[r.id], a = acc(f, d.with), now = f.clock.now;
    const names = nameMap(f);
    let prev = 0;
    const bubbles = d.msgs.map(m => {
        const mine = m.from === f.me;
        const showTime = m.at - prev > 10 * 60e3;
        prev = m.at;
        const x = m.date && f.dates?.[m.date];
        return `${showTime ? `<div class="stf-dm-time">${stamp(m.at, now)}</div>` : ''}
<div class="stf-dm-msg${mine ? ' mine' : ''}">${mine ? '' : `<span data-act="user" data-id="${esc(a.id)}">${avatar(a, 'sm')}</span>`}${x ? dateCard(f, x, mine) : `<div class="stf-bubble">${line(m.text, names)}</div>`}</div>`;
    }).join('');
    const blocked = a.banned || a.kind === 'system';
    return `
<div class="stf-narrow stf-dm">
  <div class="stf-dm-top">
    <span class="grow"></span>
    <div class="stf-dm-peer" data-act="user" data-id="${esc(a.id)}">${avatar(a, 'sm')}<span>${esc(a.name)}</span>${badges(a)}</div>
    <div class="stf-dm-acts">
      ${waiting(f, d) ? `<button class="stf-btn stf-btn-sm" data-act="dm-skip" aria-label="不回了">${icon('check')}<span>不回了</span></button>` : ''}
      <button class="stf-btn stf-btn-sm${d.pin ? ' active' : ''}" data-act="dm-pin" aria-pressed="${d.pin ? 'true' : 'false'}" aria-label="${d.pin ? '取消置顶' : '置顶'}">${icon('thumbtack')}<span>${d.pin ? '已置顶' : '置顶'}</span></button>
    </div>
  </div>
  <section class="stf-dm-list">${bubbles || empty('打个招呼吧', 'hand')}</section>
  ${blocked ? `<div class="stf-replybar stf-replybar-locked">${icon('ban')}${a.banned ? '对方已被封禁' : '系统账号不接收私信'}</div>` : `
  <form class="stf-replybar" data-form="dm">
    <div class="stf-reply-row"><button type="button" class="stf-btn stf-dm-date" data-act="date-new" aria-label="约定">${icon('calendar-plus', 'fa-regular')}</button><textarea class="text_pole stf-reply-input" name="text" rows="1" data-keep="dm" data-enter="send" placeholder="发私信…"></textarea><button class="stf-btn stf-btn-primary" type="submit">${icon('paper-plane')}<span>发送</span></button></div>
  </form>`}
</div>`;
}

/* 约定卡：对方发来的能接受、拒绝；接受了的能取消 */
function dateCard(f, x, mine) {
    const chip = x.status === 'pending' ? (mine ? '等对方回应' : '等你回应') : STATUS[x.status];
    const id = `data-id="${esc(x.id)}"`;
    const acts = x.status === 'pending' && !mine
        ? `<button class="stf-btn stf-btn-sm" data-act="date-no" ${id}>拒绝</button><button class="stf-btn stf-btn-sm stf-btn-primary" data-act="date-ok" ${id}>接受</button>`
        : x.status === 'accepted' ? `<button class="stf-btn stf-btn-sm" data-act="date-memo" ${id}>${icon('pen')}备注</button><button class="stf-btn stf-btn-sm" data-act="date-cancel" ${id}>取消约定</button>` : '';
    return `<div class="stf-dcard stf-dcard-${x.status}">
  <div class="stf-dcard-head">${icon('calendar', 'fa-regular')}<span>约定</span><span class="stf-dcard-chip">${chip}</span></div>
  <div class="stf-dcard-row">${icon('clock', 'fa-regular')}<span>${whenText(x.at, f.clock.now)}</span></div>
  <div class="stf-dcard-row">${icon('location-dot')}<span>${esc(x.place)}</span></div>
  ${x.what ? `<div class="stf-dcard-row">${icon('comment', 'fa-regular')}<span>${esc(x.what)}</span></div>` : ''}
  ${x.memo ? `<div class="stf-dcard-row stf-dcard-memo">${icon('pen')}<span>${esc(x.memo)}</span></div>` : ''}
  ${acts ? `<div class="stf-dcard-acts">${acts}</div>` : ''}
</div>`;
}

export const views = {
    user: { render: userView, title: (app, r) => r.id === app.f.me ? '我' : acc(app.f, r.id)?.name },
    msgs: {
        render: msgsView, title: () => '消息',
        after: (app, r) => {
            const tab = MSG_TABS.find(x => x[0] === r.tab);
            if (tab?.[2] && app.f.notices.some(n => !n.read && tab[2].includes(n.type))) { readNotices(app.f, tab[2]); app.chrome(); }
        },
    },
    dm: {
        render: dmView, title: (app, r) => acc(app.f, app.f.dms[r.id]?.with)?.name ?? '私信',
        // 刚进来、有新消息时滚到最底（整个页面的底：输入框吸在底部，只把最后一条对齐到底边会被输入框挡住）；
        // 没有新消息的重绘（比如后台结算）不动，免得往上翻记录时被拽下来
        after: (app, r, el) => {
            const main = el.closest('.stf-main'), n = app.f.dms[r.id]?.msgs.length ?? 0;
            if (main && r.seen !== n) { r.seen = n; main.scrollTop = main.scrollHeight; }
            if (app.f.dms[r.id]?.unread) { readDm(app.f, r.id); app.chrome(); }
        },
    },
};

export const actions = {
    user: (app, el) => {
        const id = el.dataset.id;
        if (app.route.v === 'user' && app.route.id === id) return;
        app.go({ v: 'user', id, tab: 'threads' });
    },
    utab: (app, el) => app.replace({ tab: el.dataset.t }),
    follow: (app, el) => { toggleFollow(app.f, el.dataset.id); app.rerender(); },
    'dm-with': (app, el) => app.go({ v: 'dm', id: dmWith(app.f, el.dataset.id).id }),
    dm: (app, el) => app.go({ v: 'dm', id: el.dataset.id }),
    mtab: (app, el) => app.replace({ tab: el.dataset.t }),
    dmf: (app, el) => app.replace({ dmf: el.dataset.f }),
    // 不回了：待回标记去掉，等对方再发才重新算
    'dm-skip': (app, el) => { const d = app.f.dms[el.dataset.id ?? app.route.id]; if (!d) return; d.skipAt = d.msgs.at(-1)?.at ?? 0; touch(); app.rerender(); },
    // 手机上只有图标：按钮换成主色底，再提示一句，免得不知道点上没有
    'dm-pin': app => { const d = app.f.dms[app.route.id]; if (!d) return; if (d.pin) delete d.pin; else d.pin = true; touch(); app.rerender(); app.toast(d.pin ? '已置顶' : '已取消置顶', 'success'); },
    notice: (app, el) => {
        const n = app.f.notices.find(x => x.id === el.dataset.id);
        const p = n.post ? app.f.posts[n.post] : null;
        app.go({ v: 'thread', id: n.thread, page: p ? Math.ceil(p.floor / 20) : 1 });
        if (p) app.scrollTo(`#stf-f${p.floor}`);
    },
    'edit-profile': app => app.replace({ edit: true, draft: null }),
    'edit-cancel': app => app.replace({ edit: false, draft: null }),
    'av-upload': (app, el) => {
        const form = el.closest('form'), inp = form.querySelector('.stf-av-file');
        inp.onchange = async () => {
            const fl = inp.files?.[0];
            inp.value = '';
            if (!fl) return;
            try { keepDraft(app.route.draft, form); app.route.draft.avatar = { img: await squash(fl) }; app.rerender(); }
            catch (e) { app.toast(`图片读不了：${e?.message ?? e}`, 'error'); }
        };
        inp.click();
    },
    'av-st': async (app, el) => {
        const form = el.closest('form');
        try {
            const { user_avatar } = await import('/script.js');
            if (!user_avatar) throw new Error('酒馆里没有选用户头像');
            const res = await fetch(`/User Avatars/${encodeURIComponent(user_avatar)}`);
            if (!res.ok) throw new Error(`读取失败（${res.status}）`);
            keepDraft(app.route.draft, form);
            app.route.draft.avatar = { img: await squash(await res.blob()) };
            app.rerender();
        } catch (e) { app.toast(`没拿到酒馆头像：${e?.message ?? e}`, 'error'); }
    },
    'av-color': (app, el) => {
        const r = app.route, d = r.draft;
        const form = el.closest('form');
        keepDraft(d, form);
        const text = form.avtext.value.trim() || d.name.trim().slice(0, 1);
        d.avatar = el.dataset.c ? { bg: el.dataset.c, text } : null;
        app.rerender();
    },
    'submit:profile': (app, form) => {
        const r = app.route, d = r.draft;
        const name = form.name.value.trim();
        if (!name) return app.toast('昵称不能为空', 'warning');
        const text = form.avtext.value.trim();
        const avatarVal = d.avatar ? { ...d.avatar, text: text || name.slice(0, 1) } : null;
        const card = readCard(form);
        updateMe(app.f, { name, signature: form.signature.value.trim(), avatar: avatarVal, card: Object.values(card).some(Boolean) ? card : null, intro: form.intro.value.trim() });
        app.f.gen ??= {};
        app.f.gen.persona = { follow: form.persona_follow.checked, text: form.persona_text.value.trim() };
        if (form.mygroup) {
            const g = form.mygroup.value || null;
            updateProfile(app.f, { myGroup: g });
            const me = app.f.accounts[app.f.me];
            if (me) me.group = g;
        }
        app.replace({ edit: false, draft: null });
    },
    'date-new': async app => {
        const f = app.f, d = f.dms[app.route.id];
        if (Object.values(f.dates ?? {}).some(x => x.dm === d.id && LIVE.includes(x.status))) return app.toast('已经有一个约定了', 'warning');
        const c = SillyTavern.getContext();
        const opts = (list, v) => list.map(([val, label]) => `<option value="${val}"${val === v ? ' selected' : ''}>${label}</option>`).join('');
        const hours = Array.from({ length: 24 }, (_, h) => [h, `${String(h).padStart(2, '0')} 点`]);
        const html = `<div class="stf-datepop"><h3>约定</h3>
<label>时间</label><div class="stf-datepop-time"><select class="text_pole" name="day">${opts(DAYS, 1)}</select><select class="text_pole" name="hour">${opts(hours, 20)}</select><select class="text_pole" name="min">${opts([[0, '00 分'], [30, '30 分']], 0)}</select></div>
<label>地点</label><input class="text_pole" name="place" maxlength="30" autocomplete="off">
<label>做什么</label><input class="text_pole" name="what" maxlength="60" autocomplete="off">
<div class="stf-datepop-err"></div></div>`;
        let val = null;
        await c.callGenericPopup(html, c.POPUP_TYPE.CONFIRM, '', {
            okButton: '发出', cancelButton: '取消',
            onClosing: p => {
                if (p.result !== c.POPUP_RESULT.AFFIRMATIVE) return true;
                const q = n => p.dlg.querySelector(`[name="${n}"]`), err = p.dlg.querySelector('.stf-datepop-err');
                const place = q('place').value.trim();
                syncClock(f);
                const at = whenAt(f.clock.now, +q('day').value, +q('hour').value, +q('min').value);
                if (!place) { err.textContent = '写个地点'; return false; }
                if (at <= f.clock.now) { err.textContent = '这个时间已经过了'; return false; }
                val = { at, place, what: q('what').value.trim() };
                return true;
            },
        });
        if (!val || app.f !== f || !f.dms[d.id]) return;
        planDate(f, d, makeDate(f, d, f.me, val.at, val.place, val.what));
        dmSoon(app, d.id);
        app.wake();
        app.rerender();
    },
    'date-ok': (app, el) => {
        const x = app.f.dates?.[el.dataset.id];
        if (!x || x.status !== 'pending') return;
        syncClock(app.f);
        acceptDate(app.f, x);
        app.rerender();
        // 约好了：补上对方的档案（长相）、写约定要点（帖子和私信里说好的），带进聊天的那段才对得上
        const f = app.f;
        Promise.all([f.accounts[x.with]?.needCard ? fillCards(f) : 0, briefDates(f)])
            .then(() => { if (app.f === f) { syncNote(f); flush(); } }).catch(() => {});
    },
    'date-memo': async (app, el) => {
        const x = app.f.dates?.[el.dataset.id];
        if (!x || x.status !== 'accepted') return;
        const c = SillyTavern.getContext();
        const v = await c.callGenericPopup('备注', c.POPUP_TYPE.INPUT, x.memo ?? '', { rows: 3, okButton: '保存', cancelButton: '取消' });
        if (typeof v !== 'string') return;
        touch();
        const memo = plain(v, 100);
        if (memo) x.memo = memo; else delete x.memo;
        syncNote(app.f);
        app.rerender();
    },
    'date-no': (app, el) => {
        const x = app.f.dates?.[el.dataset.id];
        if (!x || x.status !== 'pending') return;
        syncClock(app.f);
        touch();
        x.status = 'declined';
        dateReact(app.f, x, 'declined');
        app.wake();
        app.rerender();
    },
    'date-cancel': async (app, el) => {
        const x = app.f.dates?.[el.dataset.id];
        if (!x || x.status !== 'accepted') return;
        const c = SillyTavern.getContext();
        if (await c.callGenericPopup('取消这个约定？', c.POPUP_TYPE.CONFIRM, '', { okButton: '取消约定', cancelButton: '算了' }) !== c.POPUP_RESULT.AFFIRMATIVE) return;
        syncClock(app.f);
        touch();
        x.status = 'cancelled';
        dateReact(app.f, x, 'cancelled');
        app.wake();
        app.rerender();
    },
    'submit:dm': (app, form) => {
        const text = form.text.value.trim();
        if (!text) return;
        sendDm(app.f, app.route.id, text);
        // 要照片：先把对方的档案补上，回的时候照片才对得上
        if (PHOTO_ASK.test(text)) wantCard(app.f.accounts[app.f.dms[app.route.id].with]);
        planDm(app.f, app.f.dms[app.route.id]);
        dmSoon(app, app.route.id);
        app.wake();
        form.text.value = '';
        if (app.route.drafts) app.route.drafts.dm = '';
        app.rerender();
        requestAnimationFrame(() => document.querySelector('#stf-root .stf-reply-input')?.focus());
    },
};

