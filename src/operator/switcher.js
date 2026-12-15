import { SCENES } from '../shared/scenes.js';
import { h } from './ui.js';

const pad2 = (n) => String(n).padStart(2, '0');

/**
 * Left column: 8 scene buttons (one click = live now), the live scene's sub-cue buttons
 * (one click = fire), Blackout and Pre-show.
 */
export class SceneSwitcher {
  constructor(gridRoot, cuesRoot, transportRoot, show) {
    this.show = show;
    this.cuesRoot = cuesRoot;
    this.cuesHead = document.getElementById('subcue-title');
    this.sceneBtns = SCENES.map((sc, i) => {
      const b = h(
        'button',
        {
          class: 'scene-btn',
          style: { '--sc': sc.color, '--thumb': `url("${new URL(`./scenes/${sc.image}.jpg`, location.href).href}")` },
          title: `${sc.th} · ${sc.en} — คลิกเดียวขึ้นจอทันที (ปุ่ม ${sc.num})`,
          onclick: () => show.switchScene(i),
        },
        h('span', { class: 'sb-thumb' }),
        h('span', { class: 'sb-num' }, pad2(sc.num)),
        h('span', { class: 'sb-live' }, 'LIVE'),
        h('span', { class: 'sb-text' }, h('b', {}, sc.th), h('small', {}, `${sc.en} · ${sc.moodTh}`)),
        h('span', { class: 'sb-prog' }, h('i')),
      );
      return b;
    });
    gridRoot.append(...this.sceneBtns);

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
      if (r === 'cue' || r === 'reset' || r === 'blackout' || r === 'init') this.render();
    });
    this.render();
  }

  render() {
    const s = this.show;
    const live = s.state.scene;
    this.sceneBtns.forEach((b, i) => {
      b.classList.toggle('live', i === live);
      b.classList.toggle('done', live >= 0 && i < live);
      const n = SCENES[i].cues.length;
      b.querySelector('.sb-prog i').style.width = i === live ? `${((s.state.cue + 1) / n) * 100}%` : i < live ? '100%' : '0%';
    });
    this.boBtn.classList.toggle('on', !!s.state.blackout);

    const scene = s.scene;
    if (!scene) {
      this.cuesHead.textContent = 'คิวย่อย · SUB-CUES';
      this.cuesRoot.replaceChildren(h('div', { class: 'cues-empty' }, 'Pre-show · จอดำ', h('small', {}, 'คลิกฉาก 1 (หรือกด 1) เพื่อเริ่มการแสดง')));
      return;
    }
    this.cuesHead.textContent = `คิวย่อย ฉาก ${scene.num} · ${scene.en}`;
    this.cuesRoot.style.setProperty('--sc', scene.color);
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
    );
  }
}
