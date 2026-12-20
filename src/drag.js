/* 改版新增：可拖动的悬浮小胶囊（右下角「预生成首页帖子」那个）
 * 拖动换位置；松手时靠近左右边缘就吸过去，缩成一个小圈；点小圈展开，再拖走或等它自己收起。
 * 位置存在 localStorage，下次打开论坛还在原处 */
const SNAP = 56;      // 离边缘多近就吸附（px）
const MOVE = 6;       // 挪多少才算拖动，不算点击

const load = key => { try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; } };
const save = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* 存不了就算了 */ } };

export function makeDraggable(el, key, { tap = true } = {}) {
    if (!el || el.dataset.drag) return;
    el.dataset.drag = '1';
    el.classList.add('stf-drag');
    const box = () => el.offsetParent ?? el.parentElement;

    function place(st) {
        if (!st) return;
        const b = box();
        if (!b) return;
        const H = b.clientHeight, W = b.clientWidth;
        const top = Math.min(Math.max(8, st.y * H), Math.max(8, H - el.offsetHeight - 8));
        Object.assign(el.style, { top: `${top}px`, bottom: 'auto' });
        el.classList.toggle('stf-docked', !!st.docked);
        el.dataset.side = st.side ?? '';
        if (st.docked) {
            Object.assign(el.style, st.side === 'left' ? { left: '6px', right: 'auto' } : { right: '6px', left: 'auto' });
        } else if (st.x == null) {
            // 从小圈展开：贴着原来那一边
            Object.assign(el.style, st.side === 'left' ? { left: '8px', right: 'auto' } : { right: '8px', left: 'auto' });
        } else {
            const left = Math.min(Math.max(8, st.x * W), Math.max(8, W - el.offsetWidth - 8));
            Object.assign(el.style, { left: `${left}px`, right: 'auto' });
        }
    }

    let st = load(key);
    place(st);
    // 刚建好时还没放进页面、或者藏着（hidden），量不出尺寸：每次显示出来时再放一次
    new MutationObserver(() => { if (!el.hidden && !start) requestAnimationFrame(() => place(st)); }).observe(el, { attributes: true, attributeFilter: ['hidden'] });

    let start = null, dragging = false;
    el.addEventListener('pointerdown', e => {
        if (e.button > 0) return;
        const b = box(), r = el.getBoundingClientRect(), br = b.getBoundingClientRect();
        start = { x: e.clientX, y: e.clientY, left: r.left - br.left, top: r.top - br.top };
        dragging = false;
        el.setPointerCapture?.(e.pointerId);
    });
    el.addEventListener('pointermove', e => {
        if (!start) return;
        const dx = e.clientX - start.x, dy = e.clientY - start.y;
        if (!dragging && Math.hypot(dx, dy) < MOVE) return;
        if (!dragging) { dragging = true; el.classList.remove('stf-docked'); el.classList.add('stf-dragging'); }
        const b = box();
        const left = Math.min(Math.max(0, start.left + dx), b.clientWidth - el.offsetWidth);
        const top = Math.min(Math.max(0, start.top + dy), b.clientHeight - el.offsetHeight);
        Object.assign(el.style, { left: `${left}px`, top: `${top}px`, right: 'auto', bottom: 'auto' });
        e.preventDefault();
    });
    const end = e => {
        if (!start) return;
        const b = box(), W = b.clientWidth, H = b.clientHeight;
        const r = el.getBoundingClientRect(), br = b.getBoundingClientRect();
        const left = r.left - br.left, top = r.top - br.top;
        if (dragging) {
            const nearL = left < SNAP, nearR = W - (left + el.offsetWidth) < SNAP;
            st = { x: left / W, y: top / H, docked: nearL || nearR, side: nearL ? 'left' : nearR ? 'right' : (left + el.offsetWidth / 2 < W / 2 ? 'left' : 'right') };
        } else if (!tap) {
            // 按钮（刷新）：点一下照常是按钮自己的动作，这里不管
            start = null;
            return;
        } else if (el.classList.contains('stf-docked')) {
            // 点小圈：在原地展开
            st = { ...(st ?? {}), docked: false, x: null, y: top / H };
        } else {
            // 点展开的胶囊：收回边上
            st = { ...(st ?? { x: left / W, y: top / H }), docked: true, side: st?.side ?? (left + el.offsetWidth / 2 < W / 2 ? 'left' : 'right') };
        }
        el.classList.remove('stf-dragging');
        // 拖完松手时浏览器还会补一个 click：按钮的话吞掉，免得拖一下就刷新
        if (dragging && !tap) el.addEventListener('click', ev => { ev.stopPropagation(); ev.preventDefault(); }, { capture: true, once: true });
        start = null;
        dragging = false;
        place(st);
        save(key, st);
        e?.preventDefault?.();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    // 换横竖屏、改窗口大小：按比例放回去
    window.addEventListener('resize', () => place(st));
}
