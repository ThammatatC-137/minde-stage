import { SCENES } from '../shared/scenes.js';
import { sceneOrder, hiddenScenes, labelOf } from '../shared/custom.js';
import { h } from './ui.js';

const pad2 = (n) => (typeof n === 'number' || /^\d+$/.test(String(n)) ? String(n).padStart(2, '0') : String(n));

/**
 * Left column: 8 scene buttons (one click = live now), the live scene's sub-cue buttons
 * (one click = fire), Blackout and Pre-show.
 */
const MEDIA_TYPES = { mp4: 'video', webm: 'video', mov: 'video', jpg: 'image', jpeg: 'image', png: 'image', webp: 'image' };

/** upload a picture / video to the dev server (public/scenes/user/); resolves { type, file } */
async function uploadMedia(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const type = MEDIA_TYPES[ext];
  if (!type) throw new Error('รองรับ mp4 / webm / mov / jpg / png / webp');
  const res = await fetch(new URL(`./__relay/media?name=${encodeURIComponent(file.name)}`, location.href).href, { method: 'POST', body: file });
  if (!res.ok) throw new Error(res.status === 404 || res.status === 405 ? 'อัปโหลดได้เฉพาะตอนรัน npm run dev (เว็บ Vercel ไม่มีที่เก็บไฟล์)' : `อัปโหลดไม่สำเร็จ (${res.status})`);
  const { file: name } = await res.json();
  return { type, file: `user/${name}` };
}

/**
 * Left column: scene buttons in running order (one click = live now), add / reorder / remove scenes,
 * the live scene's sub-cue buttons (one click = fire), the video loop switch, Blackout and Pre-show.
 */
export class SceneSwitcher {
  constructor(gridRoot, cuesRoot, transportRoot, show) {
    this.show = show;
    this.gridRoot = gridRoot;
    this.cuesRoot = cuesRoot;
    this.cuesHead = document.getElementById('subcue-title');
    this.sceneBtns = [];
    this.editing = false;

    this.grid = h('div', { class: 'scene-grid-inner' });
    this.tools = h('div', { class: 'scene-tools' });
    this.hiddenRow = h('div', { class: 'scene-hidden' });
    this.addForm = this.buildAddForm();
    gridRoot.append(this.grid, this.tools, this.addForm, this.hiddenRow);
    this.editBtn = h('button', { class: 'mini', title: 'สลับลำดับ / เอาฉากออก', onclick: () => this.setEditing(!this.editing) }, '⇅ จัดลำดับ');
    this.addBtn = h('button', { class: 'mini', title: 'เพิ่มฉากใหม่', onclick: () => this.addForm.classList.toggle('open') }, '＋ เพิ่มฉาก');
    this.tools.append(this.addBtn, this.editBtn);

    this.boBtn = h('button', { class: 'tbtn blackout', title: 'Blackout — B', onclick: () => show.toggleBlackout() }, '■', h('span', {}, 'BLACKOUT'));
    this.resetBtn = h(
      'button',
      {
        class: 'tbtn ghost',
        title: 'กลับไปก่อนเริ่มการแสดง (จอดำ)',
        onclick: () => {
          if (confirm('รีเซ็ตการแสดงกลับไปก่อนฉาก 1 (จอดำ)?')) show.resetShow();
        },
      },
      '⟲',
      h('span', {}, 'PRE-SHOW'),
    );
    transportRoot.append(this.boBtn, this.resetBtn);

    show.addEventListener('change', (e) => {
      const r = e.detail.reason;
      if (r === 'scenes' || r === 'adopt' || r === 'init') this.buildGrid();
      if (r === 'cue' || r === 'reset' || r === 'blackout' || r === 'init' || r === 'scenes' || r === 'loop' || r === 'adopt') this.render();
    });
    this.buildGrid();
    this.render();
  }

  setEditing(on) {
    this.editing = on;
    this.grid.classList.toggle('editing', on);
    this.editBtn.classList.toggle('on', on);
    this.sceneBtns.forEach((b) => (b.draggable = on));
    this.editBtn.textContent = on ? '✓ เสร็จ · ลากปุ่มฉากเพื่อสลับที่' : '⇅ จัดลำดับ';
    this.hiddenRow.classList.toggle('show', on);
  }

  rename(index) {
    const s = this.show;
    const lab = labelOf(s.state, index);
    const th = prompt('ชื่อฉาก (ว่าง = ชื่อเดิม)', lab.th);
    if (th === null) return;
    const num = prompt('เลขบนปุ่ม เช่น 1.1 หรือ 03 (ว่าง = เลขเดิม)', lab.num || '');
    if (num === null) return;
    s.setLabel(index, { th: th.trim() === SCENES[index].th ? '' : th.trim(), num: num.trim() });
  }

  pickCover(index, ev) {
    if (ev?.shiftKey) return this.show.setCover(index, null);
    const inp = h('input', { type: 'file', accept: '.jpg,.jpeg,.png,.webp,image/*' });
    inp.addEventListener('change', async () => {
      const f = inp.files[0];
      if (!f) return;
      try {
        const m = await uploadMedia(f);
        if (m.type !== 'image') throw new Error('หน้าปกต้องเป็นรูปภาพ');
        this.show.setCover(index, m.file);
      } catch (err) {
        alert(err.message || err);
      }
    });
    inp.click();
  }

  buildAddForm() {
    const name = h('input', { class: 'inp', type: 'text', placeholder: 'ชื่อฉาก', maxlength: 40 });
    const color = h('input', { type: 'color', value: '#4fb3c8', title: 'สีของฉาก' });
    const file = h('input', { type: 'file', accept: '.mp4,.webm,.mov,.jpg,.jpeg,.png,.webp,video/*,image/*' });
    const msg = h('small', { class: 'scene-add-msg' }, 'เลือกภาพหรือวิดีโอ (ไม่ใส่ก็ได้ = จอดำ)');
    const ok = h('button', { class: 'mini on', type: 'button' }, 'เพิ่ม');
    ok.addEventListener('click', async () => {
      ok.disabled = true;
      try {
        let media = null;
        if (file.files[0]) {
          msg.textContent = 'กำลังอัปโหลด…';
          media = await uploadMedia(file.files[0]);
        }
        this.show.addScene({ th: name.value.trim(), color: color.value, media });
        name.value = '';
        file.value = '';
        msg.textContent = 'เพิ่มแล้ว';
        this.addForm.classList.remove('open');
      } catch (err) {
        msg.textContent = `⚠ ${err.message || err}`;
      }
      ok.disabled = false;
    });
    return h('div', { class: 'scene-add' }, name, color, file, ok, msg);
  }

  buildGrid() {
    const s = this.show;
    const order = sceneOrder(s.state);
    this.sceneBtns = [];
    const ctl = (txt, title, fn) =>
      h('span', { class: 'sb-ed-btn', role: 'button', title, onclick: (e) => { e.stopPropagation(); fn(e); } }, txt);
    order.forEach((i, pos) => {
      const sc = SCENES[i];
      const lab = labelOf(s.state, i);
      const cover = s.state.covers?.[i];
      const thumb = cover ? `./scenes/${cover}` : sc.cover ? `./scenes/${sc.cover}` : sc.media?.type === 'image' ? `./scenes/${sc.media.file}` : sc.custom ? '' : `./scenes/${sc.image}.jpg`;
      const b = h(
        'button',
        {
          class: 'scene-btn',
          style: { '--sc': sc.color, '--thumb': thumb ? `url("${new URL(thumb, location.href).href}")` : 'none' },
          title: `${sc.th} · ${sc.en} — คลิกเดียวขึ้นจอทันที (ปุ่ม ${pos + 1})`,
          onclick: () => s.switchScene(i),
        },
        h('span', { class: 'sb-thumb' }),
        h('span', { class: 'sb-num' }, lab.num ? lab.num : sc.custom ? pad2(pos + 1) : pad2(sc.num)),
        h('span', { class: 'sb-live' }, 'LIVE'),
        h('span', { class: 'sb-text' }, h('b', {}, lab.th), h('small', {}, [sc.en, sc.moodTh].filter(Boolean).join(' · '))),
        h('span', { class: 'sb-prog' }, h('i')),
        h('span', { class: 'sb-ed' }, ctl('🖼', 'เปลี่ยนหน้าปกฉาก (ภาพ) — คลิกขวา/Shift = คืนค่าเดิม', (e) => this.pickCover(i, e)), ctl('◀', 'เลื่อนขึ้น', () => s.moveScene(i, -1)), ctl('▶', 'เลื่อนลง', () => s.moveScene(i, 1)), ctl('✎', 'เปลี่ยนชื่อ / เลขบนปุ่ม', () => this.rename(i)), ctl('✕', sc.custom ? 'ลบฉากนี้' : 'ลบออกจากลำดับ (ใส่กลับได้)', () => confirm(sc.custom ? `ลบฉาก ${lab.th} ถาวร?` : `เอาฉาก ${lab.th} ออกจากลำดับ? (ใส่กลับได้ที่แถบด้านล่าง)`) && s.removeScene(i))),
      );
      b._scene = i;
      b.addEventListener('dragstart', (e) => {
        if (!this.editing) return e.preventDefault();
        this.dragFrom = i;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(i));
        b.classList.add('dragging');
      });
      b.addEventListener('dragend', () => {
        this.dragFrom = null;
        this.sceneBtns.forEach((x) => x.classList.remove('dragging', 'drop-target'));
      });
      b.addEventListener('dragover', (e) => {
        if (this.dragFrom == null || this.dragFrom === i) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        this.sceneBtns.forEach((x) => x.classList.toggle('drop-target', x === b));
      });
      b.addEventListener('drop', (e) => {
        e.preventDefault();
        const from = this.dragFrom;
        this.dragFrom = null;
        if (from != null && from !== i) s.moveSceneTo(from, i);
      });
      this.sceneBtns.push(b);
    });
    this.sceneBtns.forEach((b) => (b.draggable = this.editing));
    this.grid.replaceChildren(...this.sceneBtns);
    this.hiddenRow.replaceChildren(
      ...hiddenScenes(s.state).map((i) => h('button', { class: 'mini', title: 'ใส่กลับเข้าลำดับ', onclick: () => s.restoreScene(i) }, `＋ ${labelOf(s.state, i).th}`)),
    );
    this.hiddenRow.classList.toggle('empty', !this.hiddenRow.children.length);
  }

  render() {
    const s = this.show;
    const live = s.state.scene;
    const liveAt = this.sceneBtns.findIndex((b) => b._scene === live);
    this.sceneBtns.forEach((b, at) => {
      const isLive = b._scene === live;
      const done = liveAt >= 0 && at < liveAt;
      b.classList.toggle('live', isLive);
      b.classList.toggle('done', done);
      const n = SCENES[b._scene].cues.length;
      b.querySelector('.sb-prog i').style.width = isLive ? `${((s.state.cue + 1) / n) * 100}%` : done ? '100%' : '0%';
    });
    this.boBtn.classList.toggle('on', !!s.state.blackout);

    const scene = s.scene;
    if (!scene) {
      this.cuesHead.textContent = 'คิวย่อย · SUB-CUES';
      this.cuesRoot.replaceChildren(h('div', { class: 'cues-empty' }, 'Pre-show · จอดำ', h('small', {}, 'คลิกฉาก 1 (หรือกด 1) เพื่อเริ่มการแสดง')));
      return;
    }
    this.cuesHead.textContent = `คิวย่อย ฉาก ${labelOf(s.state, s.state.scene).num || scene.num} · ${scene.en}`;
    this.cuesRoot.style.setProperty('--sc', scene.color);
    const liveCue = scene.cues[s.state.cue];
    const vid = liveCue?.stage?.video;
    const loopOn = s.state.videoLoop ?? liveCue?.stage?.loop ?? true;
    const loopBtn = vid
      ? h('button', { class: `mini loop-btn${loopOn ? ' on' : ''}`, title: 'วนซ้ำวิดีโอของคิวนี้ / เล่นครั้งเดียว', onclick: () => s.setVideoLoop(!loopOn) }, loopOn ? '⟳ วนซ้ำ: เปิด' : '⟳ วนซ้ำ: ปิด (เล่นครั้งเดียว)')
      : null;
    this.cuesRoot.replaceChildren(
      ...scene.cues.map((cue, ci) => {
        const isLive = ci === s.state.cue;
        const flags = [];
        if (cue.audio?.length) flags.push(h('i', { class: 'flag', title: 'มีเสียง' }, '♪'));
        if (cue.fx && Object.keys(cue.fx).length) flags.push(h('i', { class: 'flag', title: 'เปลี่ยนเอฟเฟกต์' }, 'FX'));
        return h(
          'button',
          {
            class: `cue-btn${isLive ? ' live' : ''}${ci < s.state.cue ? ' done' : ''}`,
            title: cue.note || '',
            onclick: () => s.fireCue(ci),
          },
          h('span', { class: 'cue-id' }, cue.id),
          h('span', { class: 'cue-name' }, h('b', {}, cue.th), h('small', {}, cue.en), cue.note ? h('em', { class: 'cue-note' }, cue.note) : null),
          h('span', { class: 'cue-flags' }, flags),
          h('span', { class: 'cue-state' }, isLive ? 'LIVE' : `${cue.fxFade ?? '–'}s`),
        );
      }),
      ...(loopBtn ? [loopBtn] : []),
    );
  }
}
