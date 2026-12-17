import { SCENES, FX_SPEC, FX_DEFAULTS, TORCH_SPEC } from '../shared/scenes.js';
import { CAL_SPEC, SPOT_SPEC } from './torch.js';
import { GEM_MODES, mergeGemState } from '../shared/gems.js';
import { SCREENS, HEARTBEAT_TIMEOUT_MS, SCOPE_QUERY } from '../shared/protocol.js';
import { h, slider, fmtClock, fmtTimeOfDay } from './ui.js';
import { UI_SIZES, uiSize, setUiSize } from './uiscale.js';
import { hotkeysOn, setHotkeys } from './hotkeys.js';
import { MODES, getMode, setMode } from './mode.js';

/* ======================================================================= */
/* Top bar: show clock, scene/cue timers, output status + open buttons      */
/* ======================================================================= */
const CLOCK_KEY = 'minde-stage:clock';

export class TopBar {
  constructor(show, outputs) {
    this.show = show;
    this.outputs = outputs; // Map screen -> Map(id -> {t, fps})
    this.clock = { running: false, startedAt: 0, acc: 0 };
    try {
      Object.assign(this.clock, JSON.parse(localStorage.getItem(CLOCK_KEY) || '{}'));
    } catch {
      /* ignore */
    }
    this.clockVal = document.getElementById('clock-val');
    this.sceneClock = document.getElementById('scene-clock');
    this.cueClock = document.getElementById('cue-clock');
    this.startBtn = document.getElementById('clock-start');
    this.resetBtn = document.getElementById('clock-reset');
    this.startBtn.addEventListener('click', () => this.toggleClock());
    this.resetBtn.addEventListener('click', () => this.resetClock());
    this.buildOutputs(document.getElementById('outputs'));
    this.buildTools(document.getElementById('outputs'));
    this.tick();
    setInterval(() => this.tick(), 250);
  }

  saveClock() {
    localStorage.setItem(CLOCK_KEY, JSON.stringify(this.clock));
  }
  elapsed() {
    return this.clock.acc + (this.clock.running ? Date.now() - this.clock.startedAt : 0);
  }
  toggleClock() {
    if (this.clock.running) {
      this.clock.acc = this.elapsed();
      this.clock.running = false;
      this.show.log('sys', `หยุดนาฬิกาการแสดง ${fmtClock(this.clock.acc)}`);
    } else {
      this.clock.startedAt = Date.now();
      this.clock.running = true;
      this.show.log('sys', 'เริ่มนาฬิกาการแสดง');
    }
    this.saveClock();
    this.tick();
  }
  resetClock() {
    this.clock = { running: false, startedAt: 0, acc: 0 };
    this.saveClock();
    this.show.log('sys', 'รีเซ็ตนาฬิกาการแสดง');
    this.tick();
  }
  /** UI size (S/M/L) + output links popover (other browser / other machine) */
  buildTools(root) {
    const sizeBtns = UI_SIZES.map((s) =>
      h('button', { title: `ขนาดตัวหนังสือ ${s.th} · ${s.id}`, onclick: () => (setUiSize(s.id), refreshSize(), this.show.log('sys', `ขนาดหน้าจอ → ${s.th} (${s.id})`)) }, s.id),
    );
    const refreshSize = () => sizeBtns.forEach((b, i) => b.classList.toggle('on', UI_SIZES[i].id === uiSize()));
    refreshSize();

    this.linksBtn = h('button', { class: 'links-btn', title: 'ลิงก์จอแสดงผล — เปิดในเบราว์เซอร์อื่น / เครื่องอื่น', onclick: (e) => (e.stopPropagation(), this.toggleLinks()) }, h('i', { class: 'rdot' }), 'ลิงก์จอ');
    this.pop = h('div', { class: 'links-pop', hidden: true, onclick: (e) => e.stopPropagation() });
    document.addEventListener('click', () => (this.pop.hidden = true));
    window.addEventListener('minde-relay', (e) => {
      this.relay = e.detail;
      this.linksBtn.classList.toggle('relay-ok', !!e.detail.live);
      this.linksBtn.title = `Relay ${e.detail.live ? 'เชื่อมต่อแล้ว' : 'ยังไม่เชื่อมต่อ'} — ลิงก์จอแสดงผลสำหรับเบราว์เซอร์อื่น / เครื่องอื่น`;
    });
    // "คีย์ลัด ON/OFF": a stray key press must not change the show
    const hk = h('input', { type: 'checkbox', class: 'switch' });
    hk.checked = hotkeysOn();
    hk.addEventListener('change', () => {
      setHotkeys(hk.checked);
      this.show.log('sys', `คีย์ลัด ${hk.checked ? 'ON' : 'OFF — ปุ่ม 1–8 ← → B T X Esc ไม่ทำงาน'}`);
    });
    const syncHk = () => document.body.classList.toggle('hotkeys-off', !hotkeysOn());
    window.addEventListener('minde-hotkeys', syncHk);
    syncHk();
    this.hotkeys = h('label', { class: 'toggle small inline hotkeys-tg', title: 'คีย์ลัด 1–8, ← →, B, T, X, Esc — ปิดเพื่อกันกดพลาด' }, hk, h('span', {}, h('b', {}, 'คีย์ลัด'), h('small', {}, 'Hotkeys')));
    const pf = h('input', { type: 'checkbox', class: 'switch' });
    pf.checked = !!this.show.state.perf;
    pf.addEventListener('change', () => this.show.setPerf(pf.checked));
    this.show.addEventListener('change', () => (pf.checked = !!this.show.state.perf));
    this.perfTg = h('label', { class: 'toggle small inline hotkeys-tg', title: 'โหมดประสิทธิภาพ — เพิ่ม FPS: ภาพฉายละเอียดน้อยลง, กล้อง 480p, โมเดลเดียวต่อฉาก' }, pf, h('span', {}, h('b', {}, 'โหมดเร็ว'), h('small', {}, 'Performance')));
    const modeBtns = MODES.map((m) => h('button', { title: m.id === 'show' ? 'โหมดแสดง — เห็นเฉพาะของที่ใช้ตอนแสดง' : 'โหมดตั้งค่า — เห็นทุกอย่าง', onclick: () => (setMode(m.id), refreshMode()) }, m.th));
    const refreshMode = () => modeBtns.forEach((b, i) => b.classList.toggle('on', MODES[i].id === getMode()));
    refreshMode();
    root.append(h('div', { class: 'ui-size mode-sw' }, modeBtns), this.perfTg, this.hotkeys, this.linksBtn, h('div', { class: 'ui-size' }, h('span', {}, 'ขนาด'), sizeBtns), this.pop);
    // warn when another operator page posts to the same relay (it would fight over the outputs)
    this.otherOps = 0;
    setInterval(async () => {
      if (!this.relay?.ok) return;
      try {
        const r = await fetch(new URL('./__relay/info', location.href), { cache: 'no-store' });
        if (!r.ok) return;
        const n = (await r.json()).operators || 0;
        if (n > 1 && this.otherOps <= 1) this.show.log('sys', `⚠ มีหน้า operator เปิดอยู่ ${n} หน้าต่าง — ปิดหน้าที่ไม่ใช้ ไม่เช่นนั้นจอจะรับคำสั่งจากหลายที่`);
        this.otherOps = n;
        this.linksBtn.classList.toggle('warn', n > 1);
        this.linksBtn.lastChild.textContent = n > 1 ? `⚠ operator ×${n}` : 'ลิงก์จอ';
      } catch {
        /* server restarting */
      }
    }, 5000);
  }

  async toggleLinks() {
    if (!this.pop.hidden) {
      this.pop.hidden = true;
      return;
    }
    let info = null;
    try {
      const r = await fetch(new URL('./__relay/info', location.href), { cache: 'no-store' });
      if (r.ok) info = await r.json();
    } catch {
      /* no relay */
    }
    const base = location.pathname.replace(/[^/]*$/, '');
    const urlFor = (host, id) => `${location.protocol}//${host}${base}stage.html?screen=${id}${SCOPE_QUERY}`;
    const copy = async (text, btn) => {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const ta = h('textarea', {}, text);
        document.body.append(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      btn.classList.add('copied');
      btn.textContent = '✓ คัดลอกแล้ว';
      setTimeout(() => (btn.classList.remove('copied'), (btn.textContent = 'คัดลอก')), 1500);
    };
    const row = (label, url) => {
      const cb = h('button', { class: 'mini', onclick: () => copy(url, cb) }, 'คัดลอก');
      return h(
        'div',
        { class: 'link-row' },
        h('b', {}, label),
        h('code', { title: url }, url),
        cb,
        h('button', { class: 'mini', title: 'เปิดในเบราว์เซอร์นี้', onclick: () => window.open(url, '_blank', 'noopener,popup=yes,width=1280,height=720') }, '↗'),
      );
    };
    const port = info?.port || location.port;
    const rows = [];
    for (const s of SCREENS) rows.push(row(`${s.en} · เครื่องนี้`, urlFor(location.host, s.id)));
    for (const ip of info?.ips || []) for (const s of SCREENS) rows.push(row(`${s.en} · LAN`, urlFor(`${ip}:${port}`, s.id)));
    this.pop.replaceChildren(
      h('h3', {}, 'ลิงก์จอแสดงผล ', h('small', {}, 'OUTPUT LINKS')),
      h(
        'p',
        {},
        'เปิดลิงก์นี้ในเบราว์เซอร์อื่น (Edge / Firefox) หรือในเครื่องอื่นที่อยู่ในวง LAN เดียวกัน แล้วลากหน้าต่างไปที่จอโปรเจกเตอร์และกด F เพื่อเต็มจอ จอจะตามคิวผ่าน relay ของเซิร์ฟเวอร์นี้',
      ),
      h(
        'div',
        { class: 'proj-row' },
        h('b', {}, 'เปิดบนโปรเจกเตอร์'),
        ...SCREENS.map((s) => h('button', { class: 'mini proj-btn', title: `เปิด ${s.en} ที่จอที่สอง แล้วคลิกหนึ่งครั้งเพื่อเต็มจอ`, onclick: () => this.openOnProjector(s.id) }, `⛶ ${s.en}`)),
      ),
      ...rows,
      h(
        'div',
        { class: 'links-foot' },
        info
          ? `Relay: ${this.relay?.live ? 'เชื่อมต่อแล้ว' : 'กำลังเชื่อมต่อ'} · จอที่รับอยู่ ${info.clients.down} · ${info.ips.length ? '' : 'ไม่พบ IP ของวง LAN · '}ใช้ได้เฉพาะตอนที่ npm run dev / preview ยังเปิดอยู่`
          : 'ไม่พบ relay — เปิดผ่าน npm run dev หรือ npm run preview เพื่อใช้กับเบราว์เซอร์อื่น',
      ),
    );
    this.pop.hidden = false;
  }

  /** open an output window on the second monitor (Window Management API: Chrome / Edge) */
  async openOnProjector(id) {
    const url = `./stage.html?screen=${id}&projector=1${SCOPE_QUERY}`;
    let target = null;
    try {
      if ('getScreenDetails' in window) {
        const d = await window.getScreenDetails();
        const others = d.screens.filter((sc) => sc !== d.currentScreen).sort((a, b) => a.availLeft - b.availLeft || a.availTop - b.availTop);
        target = others[Math.min(SCREENS.findIndex((s) => s.id === id), others.length - 1)] || null;
        if (!target) this.show.log('sys', 'ไม่พบจอที่สอง — ต่อโปรเจกเตอร์/จอที่สอง (โหมดขยายจอ) แล้วลองใหม่');
      } else {
        this.show.log('sys', 'เบราว์เซอร์นี้ไม่รองรับการเลือกจอ — ใช้ Chrome หรือ Edge');
      }
    } catch {
      this.show.log('sys', 'ไม่ได้รับอนุญาตให้ดูรายการจอ — กดอนุญาตตอนเบราว์เซอร์ถาม แล้วลองใหม่');
    }
    const feat = target
      ? `noopener,popup=yes,left=${target.availLeft},top=${target.availTop},width=${target.availWidth},height=${target.availHeight}`
      : 'noopener,popup=yes,width=1280,height=720';
    window.open(url, '_blank', feat);
    this.show.log('sys', target ? `เปิด ${id} บนจอที่สอง (${target.label || 'จอที่สอง'}) — คลิกหนึ่งครั้งที่หน้านั้นเพื่อเต็มจอ` : `เปิดหน้าต่าง ${id} (ลากไปจอโปรเจกเตอร์เอง)`);
  }

  buildOutputs(root) {
    this.pills = {};
    for (const s of SCREENS) {
      const dot = h('i', { class: 'dot' });
      const state = h('small', {}, 'not open');
      const pill = h('div', { class: 'out-pill' }, dot, h('span', { class: 'out-name' }, h('b', {}, s.en), state));
      const open = h(
        'button',
        {
          class: 'out-open',
          title: `เปิดหน้าต่าง ${s.en} (stage.html?screen=${s.id}) แล้วลากไปจอโปรเจกเตอร์`,
          onclick: () => {
            // noopener: the output gets its own browser process, so heavy camera/model work in this
            // page can never stall the projector (sync still works via BroadcastChannel/localStorage)
            window.open(`./stage.html?screen=${s.id}${SCOPE_QUERY}`, '_blank', 'noopener,popup=yes,width=1280,height=720');
            this.show.log('sys', `เปิดหน้าต่าง ${s.en}`);
            setTimeout(() => {
              if (!this.pills[s.id].pill.classList.contains('ok') && !this.pills[s.id].pill.classList.contains('on'))
                this.show.log('sys', `${s.en} ยังไม่เชื่อมต่อ — ถ้าไม่มีหน้าต่างใหม่ ให้อนุญาตป็อปอัปสำหรับหน้านี้`);
            }, 4000);
          },
        },
        '↗',
      );
      root.append(h('div', { class: 'out' }, pill, open));
      this.pills[s.id] = { pill, state };
    }
  }

  tick() {
    const st = this.show.state;
    this.clockVal.textContent = fmtClock(this.elapsed());
    this.startBtn.textContent = this.clock.running ? '❚❚' : '▶';
    this.startBtn.classList.toggle('on', this.clock.running);
    const now = Date.now();
    this.sceneClock.textContent = st.scene >= 0 ? fmtClock(now - st.sceneStartedAt, false) : '--:--';
    this.cueClock.textContent = st.scene >= 0 ? fmtClock(now - st.cueStartedAt, false) : '--:--';
    for (const s of SCREENS) {
      const ids = this.outputs.get(s.id);
      let alive = 0;
      let fps = 0;
      if (ids) {
        for (const [id, info] of ids) {
          if (now - info.t < HEARTBEAT_TIMEOUT_MS) {
            alive++;
            fps = info.fps;
          } else ids.delete(id);
        }
      }
      const p = this.pills[s.id];
      p.pill.classList.toggle('ok', alive > 0);
      p.state.textContent = alive > 0 ? `connected${alive > 1 ? ` ×${alive}` : ''} · ${fps} fps` : 'not open';
    }
  }
}

/* ======================================================================= */
/* Centre: PGM monitor (+ mouse torch) and current scene / note pane        */
/* ======================================================================= */
export class Monitors {
  constructor(show, torch) {
    this.show = show;
    this.torch = torch;
    this.iframe = document.getElementById('program-frame');
    // the preview follows ONLY this operator tab (op id filter, same-browser channel, no relay)
    this.iframe.src = `./stage.html?screen=backdrop&preview=1&op=${encodeURIComponent(show.lock?.id || '')}${SCOPE_QUERY}`;
    this.progLabel = document.getElementById('program-label');
    this.progBadge = document.getElementById('program-badge');
    this.info = document.getElementById('info-pane');
    document.getElementById('program-reload').addEventListener('click', () => {
      this.iframe.src = this.iframe.src;
    });

    // drag on the program monitor = move the torch directly in stage coordinates
    const wrap = document.getElementById('pgm-wrap');
    const toStage = (e) => {
      const r = wrap.getBoundingClientRect();
      return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
    };
    let drag = false;
    // "📍 วางที่จุดคลิกบน PGM" (Torch tab → GEMS): the next click drops a gem there instead of moving the torch
    let gemArm = false;
    window.addEventListener('minde-gem-arm', (e) => {
      gemArm = !!e.detail;
      wrap.classList.toggle('gem-arm', gemArm);
    });
    wrap.addEventListener('pointerdown', (e) => {
      if (gemArm) {
        const p = toStage(e);
        show.gemDrop(p.x, p.y);
        gemArm = false;
        wrap.classList.remove('gem-arm');
        window.dispatchEvent(new CustomEvent('minde-gem-armed', { detail: false }));
        return;
      }
      drag = true;
      wrap.setPointerCapture(e.pointerId);
      wrap.classList.add('dragging');
      torch.setMouse(toStage(e));
    });
    wrap.addEventListener('pointermove', (e) => drag && torch.setMouse(toStage(e)));
    const up = () => {
      if (!drag) return;
      drag = false;
      wrap.classList.remove('dragging');
      torch.setMouse(null);
    };
    wrap.addEventListener('pointerup', up);
    wrap.addEventListener('pointercancel', up);

    // PGM bar: torch quick toggle + crosshair test
    this.torchSw = h('input', { type: 'checkbox', class: 'switch' });
    this.torchSw.addEventListener('change', () => show.setFx('torch', this.torchSw.checked, { log: true, fadeMs: 600 }));
    this.testSw = h('input', { type: 'checkbox', class: 'switch' });
    this.testSw.addEventListener('change', () => show.setTorchTest(this.testSw.checked));
    this.selfSw = h('input', { type: 'checkbox', class: 'switch' });
    this.selfSw.addEventListener('change', () => show.setSelfCam(this.selfSw.checked));
    document.getElementById('pgm-bar').append(
      h(
        'div',
        { class: 'cam-row' },
        h('label', { class: 'toggle small inline' }, this.torchSw, h('span', {}, h('b', {}, 'ไฟฉาย'), h('small', {}, 'Torch'))),
        h('label', { class: 'toggle small inline' }, this.testSw, h('span', {}, h('b', {}, 'จุดทดสอบ'), h('small', {}, 'Crosshair'))),
        h('label', { class: 'toggle small inline', title: 'ตัดตัวเราจากกล้องไปยืนในฉาก Backdrop' }, this.selfSw, h('span', {}, h('b', {}, 'ตัวเราในฉาก'), h('small', {}, 'Me in scene'))),
      ),
      h('div', { class: 'cam-row hint-row' }, h('span', {}, 'ลากเมาส์บนจอนี้ = เลื่อนไฟฉาย (ซ้อม / ไม่มีกล้อง)'), (this.torchSrc = h('span', { class: 'pgm-src' }, ''))),
    );
    torch.addEventListener('tick', () => {
      const n = torch.out.filter(Boolean).length;
      const txt = torch.src === 'none' || !n ? 'ไม่มีจุดไฟ' : `${torch.src === 'mouse' ? 'เมาส์' : 'กล้อง'} · ${n} จุด`;
      if (this.torchSrc.textContent !== txt) this.torchSrc.textContent = txt;
    });

    show.addEventListener('change', (e) => {
      if (e.detail.reason !== 'pulse') this.render(e.detail.reason);
    });
    this.render('init');
  }

  render(reason) {
    const s = this.show;
    const st = s.state;
    const scene = s.scene;
    const cue = s.cue;
    this.torchSw.checked = !!st.fx.torch;
    this.testSw.checked = !!st.torchTest;
    this.selfSw.checked = !!st.selfCam;
    if (reason === 'fx') return;
    this.progLabel.textContent = scene ? `${scene.num}. ${scene.th} · ${cue.id} ${cue.en}` : 'PRE-SHOW · จอดำ';
    this.progBadge.textContent = st.blackout ? 'BLACKOUT' : scene ? 'LIVE' : 'STANDBY';
    this.progBadge.className = `badge ${st.blackout ? 'bo' : scene ? 'live' : ''}`;

    if (!this.info) return; // the scene-note panel was removed from the layout
    if (!scene) {
      this.info.style.setProperty('--sc', '#e8a33c');
      this.info.replaceChildren(
        h('div', { class: 'info-scene' }, h('small', {}, 'SCENE'), h('b', {}, '—'), h('span', {}, 'Pre-show')),
        h(
          'div',
          { class: 'note-body' },
          h('div', { class: 'note-title' }, h('b', {}, 'ก่อนเริ่มการแสดง'), h('span', {}, 'Pre-show · จอดำ')),
          h('p', { class: 'note-text' }, 'เปิดหน้าต่าง Backdrop (ปุ่ม ↗ ด้านบน) ลากไปจอโปรเจกเตอร์ กด F ให้เต็มจอ เปิดกล้อง แล้วคลิกฉาก 1 เพื่อเริ่ม'),
        ),
      );
      return;
    }
    const next = scene.cues[st.cue + 1];
    this.info.style.setProperty('--sc', scene.color);
    this.info.replaceChildren(
      h(
        'div',
        { class: 'info-scene' },
        h('small', {}, `SCENE ${scene.num} / ${SCENES.filter((x) => !x.deleted).length}`),
        h('b', {}, String(scene.num).padStart(2, '0')),
        h('span', { class: 'mood-tag' }, scene.mood),
      ),
      h(
        'div',
        { class: 'note-body' },
        h(
          'div',
          { class: 'note-title' },
          h('b', {}, scene.th),
          h('span', {}, scene.en),
          h('span', { class: 'cue-chip' }, `คิว ${cue.id} · ${cue.th} (${st.cue + 1}/${scene.cues.length})`),
        ),
        h('p', { class: 'note-text' }, cue.note || '—'),
        h('div', { class: 'note-next' }, next ? `→ คิวถัดไปในฉากนี้ (กด →): ${next.id} ${next.th} · ${next.en}` : '■ คิวสุดท้ายของฉากนี้ — คลิกฉากถัดไปเมื่อพร้อม'),
      ),
    );
  }
}

/* ======================================================================= */
/* Right column: tabbed Effects / Torch / Calibration                       */
/* ======================================================================= */
export class EffectsPanel {
  constructor(root, show, torch, plan = null) {
    this.show = show;
    this.torch = torch;
    this.plan = plan;
    this.sliders = {};
    this.calSliders = {};
    const s = show;

    this.tabs = {};
    const tabBar = h('div', { class: 'tabs' });
    const bodies = {};
    const addTab = (id, th, en) => {
      const b = h('button', { class: 'tab', dataset: { tab: id }, onclick: () => this.showTab(id) }, h('b', {}, th), h('small', {}, en));
      tabBar.append(b);
      this.tabs[id] = b;
      bodies[id] = h('div', { class: 'panel-body tab-body', dataset: { tab: id } });
      return bodies[id];
    };
    const fxBody = addTab('fx', 'เอฟเฟกต์', 'FX');
    const torchBody = addTab('torch', 'ไฟฉาย', 'TORCH');
    const calBody = addTab('cal', 'ปรับเทียบ', 'CALIBRATE');
    addTab('models', 'โมเดล', 'MODELS'); // filled by ModelsPanel (operator/models.js)
    this.bodies = bodies;

    const head = h('div', { class: 'panel-head tabs-head' }, tabBar, h('button', { class: 'mini', title: 'คืนค่าเริ่มต้นของคิวปัจจุบัน', onclick: () => s.resetSceneFx() }, '↺ ค่าฉาก'));

    /* ---- FX tab ---- */
    const fxList = this.sliderList(FX_SPEC);
    const groupHead = (th, en) => h('div', { class: 'fx-group' }, h('b', {}, th), h('small', {}, en));
    fxList.querySelector('.fx-dimmer')?.before(groupHead('ภาพรวม', 'MASTER'));
    fxList.querySelector('.fx-crack')?.before(groupHead('เอฟเฟกต์ฉาก', 'SCENE FX'));
    fxBody.append(fxList);
    this.thermal = h('input', { type: 'checkbox', class: 'switch' });
    this.thermal.addEventListener('change', () => s.setFx('thermal', this.thermal.checked, { log: true, fadeMs: 600 }));
    this.captions = h('input', { type: 'checkbox', class: 'switch' });
    this.captions.addEventListener('change', () => s.setCaptions(this.captions.checked));
    this.cueFades = h('input', { type: 'checkbox', class: 'switch' });
    this.cueFades.addEventListener('change', () => {
      s.prefs.useCueFades = this.cueFades.checked;
      s.savePrefs();
      s.log('sys', `ใช้เวลาเฟดของคิว ${this.cueFades.checked ? 'ON' : 'OFF (ใช้สไลเดอร์ Fade time)'}`);
    });
    fxBody.prepend(
      h(
        'div',
        { class: 'hits' },
        h('button', { class: 'hit amber', onclick: () => (s.pulse('miracle'), s.log('fx', 'Miracle burst')) }, '✦', h('span', {}, 'ปาฏิหาริย์'), h('small', {}, 'Miracle')),
        h('button', { class: 'hit', onclick: () => (s.pulse('hit'), s.log('fx', 'Shake hit')) }, '≋', h('span', {}, 'กระแทก'), h('small', {}, 'Shake hit')),
        h('button', { class: 'hit', onclick: () => (s.pulse('flash'), s.log('fx', 'Flash')) }, '◎', h('span', {}, 'แฟลช'), h('small', {}, 'Flash')),
      ),
    );
    fxBody.append(
      h(
        'div',
        { class: 'toggles two' },
        h('label', { class: 'toggle' }, this.thermal, h('span', {}, h('b', {}, 'ภาพความร้อน'), h('small', {}, 'Thermal · T'))),
        h('label', { class: 'toggle' }, this.captions, h('span', {}, h('b', {}, 'ข้อความบนจอ'), h('small', {}, 'Captions'))),
        h('label', { class: 'toggle' }, this.cueFades, h('span', {}, h('b', {}, 'เฟดตามคิว'), h('small', {}, 'Cue fade times'))),
      ),
    );

    /* ---- Torch tab ---- */
    this.torchOn = h('input', { type: 'checkbox', class: 'switch' });
    this.torchOn.addEventListener('change', () => s.setFx('torch', this.torchOn.checked, { log: true, fadeMs: 600 }));
    this.torchTest = h('input', { type: 'checkbox', class: 'switch' });
    this.torchTest.addEventListener('change', () => s.setTorchTest(this.torchTest.checked));
    this.torchStatus = h('div', { class: 'torch-status' });
    torchBody.append(
      h(
        'div',
        { class: 'toggles two first' },
        h('label', { class: 'toggle' }, this.torchOn, h('span', {}, h('b', {}, 'เปิดไฟฉาย'), h('small', {}, 'Torch on/off'))),
        h('label', { class: 'toggle' }, this.torchTest, h('span', {}, h('b', {}, 'จุดทดสอบบนจอ'), h('small', {}, 'Crosshair test'))),
      ),
      this.sliderList(TORCH_SPEC),
      this.torchStatus,
      h('p', { class: 'tab-note' }, 'ไฟฉายตามมือนักแสดง (สูงสุด 2 มือ) จากกล้อง หรือลากเมาส์บนจอ PGM/CAM · ค่าเริ่มต้นตั้งตามฉาก (ฉาก 3–4 เปิด มืดมาก)'),
    );
    this.buildSpotSection(torchBody);
    this.buildGemSection(torchBody);
    torch.addEventListener('tick', () => {
      const pts = torch.out.filter(Boolean);
      const txt = pts.length ? pts.map((p, i) => `#${i + 1} x ${p.x.toFixed(2)} y ${p.y.toFixed(2)}`).join('   ') : 'ไม่มีจุดไฟ · no torch points';
      if (this.torchStatus.textContent !== txt) this.torchStatus.textContent = txt;
    });

    /* ---- Calibration tab ---- */
    this.mirror = h('input', { type: 'checkbox', class: 'switch' });
    this.mirror.addEventListener('change', () => torch.setCal('mirror', this.mirror.checked));
    const calList = h('div', { class: 'fx-list' });
    for (const spec of CAL_SPEC) {
      const fmt = (v) => (spec.key.startsWith('scale') || spec.key === 'reach' ? `×${Number(v).toFixed(2)}` : spec.key === 'hold' ? `${Number(v).toFixed(2)}s` : `${Math.round(v * 100)}%`);
      const sl = slider({ min: spec.min, max: spec.max, step: spec.step, value: torch.cal[spec.key], format: fmt, onInput: (v) => torch.setCal(spec.key, v) });
      this.calSliders[spec.key] = sl;
      calList.append(h('div', { class: `fx-row cal-row` }, h('label', { class: 'fx-label' }, h('b', {}, spec.th), h('small', {}, spec.en)), sl.readout, sl.input));
    }
    calBody.append(
      h(
        'div',
        { class: 'toggles two first' },
        h('label', { class: 'toggle' }, this.mirror, h('span', {}, h('b', {}, 'กระจก'), h('small', {}, 'Mirror camera'))),
        h('label', { class: 'toggle' }, (this.calTest = h('input', { type: 'checkbox', class: 'switch' })), h('span', {}, h('b', {}, 'จุดทดสอบบนจอ'), h('small', {}, 'Crosshair test'))),
      ),
      calList,
      h('div', { class: 'cal-actions' }, h('button', { class: 'mini', onclick: () => (torch.resetCal(), s.log('sys', 'รีเซ็ตการปรับเทียบกล้อง')) }, '↺ รีเซ็ตการปรับเทียบ')),
      h('p', { class: 'tab-note' }, 'เปิด "จุดทดสอบ" แล้วให้นักแสดงยกมือที่มุมเวที ปรับเลื่อน/ขยายจนกากบาทบนจอตรงกับมือ · ค่าถูกบันทึกในเครื่องนี้'),
    );
    this.calTest.addEventListener('change', () => s.setTorchTest(this.calTest.checked));
    torch.addEventListener('calibration', () => this.refresh());

    window.addEventListener('minde-mode', (e) => e.detail === 'show' && ['cal', 'models'].includes(localStorage.getItem('minde-stage:fx-tab')) && this.showTab('fx'));
    root.append(head, ...Object.values(bodies));
    this.showTab(localStorage.getItem('minde-stage:fx-tab') || 'fx');
    show.addEventListener('change', () => this.refresh());
    this.refresh();
  }

  /** "สปอตไลท์ตามตัว" — shape of the person spotlights (shown while the model runs in the live scene) */
  buildSpotSection(body) {
    const t = this.torch;
    const list = h('div', { class: 'fx-list' });
    this.spotSliders = {};
    for (const spec of SPOT_SPEC) {
      const fmt = (v) => (spec.key === 'soft' ? `${Math.round(v * 100)}%` : `×${Number(v).toFixed(2)}`);
      const sl = slider({ min: spec.min, max: spec.max, step: spec.step, value: t.spot[spec.key], format: fmt, onInput: (v) => t.setSpot(spec.key, v), onChange: (v) => this.show.log('fx', `สปอตไลท์ ${spec.en} → ${fmt(v)}`) });
      this.spotSliders[spec.key] = sl;
      list.append(h('div', { class: 'fx-row' }, h('label', { class: 'fx-label' }, h('b', {}, spec.th), h('small', {}, spec.en)), sl.readout, sl.input));
    }
    this.spotStatus = h('div', { class: 'torch-status' });
    this.spotSec = h(
      'div',
      { class: 'sub-sec spot-sec' },
      h('div', { class: 'sub-head' }, h('b', {}, 'สปอตไลท์ตามตัว'), h('small', {}, 'PERSON SPOTLIGHT · ขนาดตามตัวคน (ไกล = เล็ก) · สูงสุด 2 คน')),
      list,
      this.spotStatus,
    );
    body.append(this.spotSec);
    t.addEventListener('tick', () => {
      const sp = t.spotsOut || [];
      const txt = sp.length ? sp.map((p) => `#${p.n}${p.lost ? '?' : ''} x ${p.x.toFixed(2)} y ${p.y.toFixed(2)} · ${p.w.toFixed(2)}×${p.h.toFixed(2)}`).join('   ') : 'ยังไม่พบคน · no person';
      if (this.spotStatus.textContent !== txt) this.spotStatus.textContent = txt;
      const on = !!this.plan?.config().models.includes('spot_person');
      if (this.spotSec.hidden === on) this.spotSec.hidden = !on;
    });
  }

  /** "อัญมณี · GEMS" — the grab-and-throw crystals on the stage (a visual toy; never fires a cue) */
  buildGemSection(body) {
    const s = this.show;
    const g = () => mergeGemState(s.state.gems);
    this.gemScene = h('input', { type: 'checkbox', class: 'switch' });
    this.gemScene.addEventListener('change', () => {
      const i = s.state.scene;
      if (i < 0) return;
      const scenes = [...g().scenes];
      scenes[i] = this.gemScene.checked;
      s.setGems({ scenes }, `ฉาก ${i + 1} ${this.gemScene.checked ? 'ON' : 'OFF'}`);
    });
    this.gemSceneBtns = SCENES.map((sc, i) =>
      h(
        'button',
        {
          class: 'seg-btn gem-scene',
          title: `อัญมณีในฉาก ${i + 1} · ${sc.th}`,
          onclick: () => {
            const scenes = [...g().scenes];
            scenes[i] = !scenes[i];
            s.setGems({ scenes }, `ฉาก ${i + 1} ${scenes[i] ? 'ON' : 'OFF'}`);
          },
        },
        String(i + 1),
      ),
    );
    this.gemCountBtns = [1, 2, 3, 4, 5].map((n) => h('button', { class: 'seg-btn', onclick: () => s.setGems({ count: n }, `จำนวน ${n}`) }, String(n)));
    this.gemModeBtns = GEM_MODES.map((m) => h('button', { class: 'seg-btn', title: m.en, onclick: () => s.setGems({ mode: m.id }, `โหมดหยิบ ${m.th}`) }, h('b', {}, m.th), h('small', {}, m.en)));
    const fmtX = (v) => `×${Number(v).toFixed(2)}`;
    this.gemSize = slider({ min: 0.5, max: 2, step: 0.05, value: g().size, format: fmtX, onInput: (v) => s.setGems({ size: v }), onChange: (v) => s.log('fx', `อัญมณี ขนาด ${fmtX(v)}`) });
    this.gemGlow = slider({ min: 0, max: 2, step: 0.05, value: g().glow, format: fmtX, onInput: (v) => s.setGems({ glow: v }), onChange: (v) => s.log('fx', `อัญมณี แสง ${fmtX(v)}`) });
    this.gemSound = h('input', { type: 'checkbox', class: 'switch' });
    this.gemSound.addEventListener('change', () => s.setGems({ sound: this.gemSound.checked }, `เสียงตอนหยิบ (sfx_miracle) ${this.gemSound.checked ? 'ON' : 'OFF'}`));
    this.gemArmBtn = h(
      'button',
      {
        class: 'mini',
        title: 'กดแล้วคลิกหนึ่งครั้งบนจอ PGM เพื่อวางอัญมณีที่จุดนั้น',
        onclick: () => {
          this.gemArmed = !this.gemArmed;
          window.dispatchEvent(new CustomEvent('minde-gem-arm', { detail: this.gemArmed }));
          this.refreshGems();
        },
      },
      '📍 วางที่จุดคลิกบน PGM',
    );
    window.addEventListener('minde-gem-armed', (e) => {
      this.gemArmed = e.detail;
      this.refreshGems();
    });
    this.gemLiveLbl = h('small', {}, '');
    body.append(
      h(
        'div',
        { class: 'sub-sec gem-sec' },
        h('div', { class: 'sub-head' }, h('b', {}, 'อัญมณี'), h('small', {}, 'GEMS · หยิบ / ถือ / โยน ด้วยมือ (ของเล่นบนจอ ไม่สั่งคิว)')),
        h('div', { class: 'toggles two first' }, h('label', { class: 'toggle' }, this.gemScene, h('span', {}, h('b', {}, 'อัญมณีในฉากนี้'), this.gemLiveLbl)), h('label', { class: 'toggle' }, this.gemSound, h('span', {}, h('b', {}, 'เสียงตอนหยิบ'), h('small', {}, 'Gem sound · sfx_miracle · ปิดเป็นค่าเริ่มต้น')))),
        h('div', { class: 'gem-row' }, h('span', { class: 'lbl' }, 'เปิดในฉาก'), h('div', { class: 'seg gem-scenes' }, this.gemSceneBtns)),
        h('div', { class: 'gem-row' }, h('span', { class: 'lbl' }, 'จำนวน'), h('div', { class: 'seg' }, this.gemCountBtns)),
        h('div', { class: 'gem-row' }, h('span', { class: 'lbl' }, 'วิธีหยิบ'), h('div', { class: 'seg gem-modes' }, this.gemModeBtns)),
        h('div', { class: 'fx-list' }, h('div', { class: 'fx-row' }, h('label', { class: 'fx-label' }, h('b', {}, 'ขนาด'), h('small', {}, 'Size')), this.gemSize.readout, this.gemSize.input), h('div', { class: 'fx-row' }, h('label', { class: 'fx-label' }, h('b', {}, 'แสงเรือง'), h('small', {}, 'Glow')), this.gemGlow.readout, this.gemGlow.input)),
        h('div', { class: 'cal-actions' }, h('button', { class: 'mini', onclick: () => s.gemReset() }, '↺ วางอัญมณีใหม่ (respawn)'), this.gemArmBtn),
        h(
          'p',
          { class: 'tab-note' },
          'กำมือ: เอามือไปที่อัญมณีแล้วกำมือ = หยิบ · แบมือ = ปล่อย/โยน (ตามความเร็วมือ) · ค้างมือ (โมเดลตัวคน→มือ ไกล ซึ่งไม่รู้ว่ากำหรือแบ): ค้างมือนิ่งบนอัญมณี ~0.6 วิ = หยิบ · สะบัดเร็ว = โยน · ถือแล้วค้างนิ่งอีก ~0.6 วิ = วางลง · อัตโนมัติ = กำมือสำหรับโมเดลมือ/ท่ามือ, ค้างมือสำหรับโมเดลตัว · ทดสอบด้วยเมาส์: กดค้างบนอัญมณีในจอ PGM แล้วลาก ปล่อยเมาส์ = โยน',
        ),
      ),
    );
  }

  refreshGems() {
    if (!this.gemScene) return;
    const st = this.show.state;
    const g = mergeGemState(st.gems);
    this.gemScene.disabled = st.scene < 0;
    this.gemScene.checked = st.scene >= 0 && !!g.scenes[st.scene];
    this.gemLiveLbl.textContent = st.scene >= 0 ? `Gems · ฉาก ${st.scene + 1}` : 'Gems · เลือกฉากก่อน';
    this.gemSceneBtns.forEach((b, i) => b.classList.toggle('on', !!g.scenes[i]));
    this.gemCountBtns.forEach((b, i) => b.classList.toggle('on', g.count === i + 1));
    this.gemModeBtns.forEach((b, i) => b.classList.toggle('on', g.mode === GEM_MODES[i].id));
    this.gemSize.set(g.size);
    this.gemGlow.set(g.glow);
    this.gemSound.checked = !!g.sound;
    this.gemArmBtn.classList.toggle('on', !!this.gemArmed);
    this.gemArmBtn.textContent = this.gemArmed ? '📍 คลิกบน PGM เพื่อวาง… (ยกเลิก)' : '📍 วางที่จุดคลิกบน PGM';
  }

  sliderList(specs) {
    const s = this.show;
    const list = h('div', { class: 'fx-list' });
    for (const spec of specs) {
      const fmt = (v) => (spec.unit === 's' ? `${Number(v).toFixed(1)}s` : `${Math.round(v)}%`);
      const sl = slider({
        min: spec.min,
        max: spec.max,
        step: spec.step,
        value: s.state.fx[spec.key] ?? FX_DEFAULTS[spec.key],
        format: fmt,
        onInput: (v) => s.setFx(spec.key, v),
        onChange: (v) => s.log('fx', `${spec.en} → ${fmt(v)}`),
      });
      this.sliders[spec.key] = sl;
      const extra =
        spec.key === 'crack'
          ? h(
              'div',
              { class: 'fx-extra' },
              h('button', { class: 'mini amber', title: 'X', onclick: () => s.dig('ปุ่มเอฟเฟกต์') }, '+ ขุด'),
              h('button', { class: 'mini', title: 'Z', onclick: () => s.undig('ปุ่มเอฟเฟกต์') }, '− ลด'),
              h('button', { class: 'mini', onclick: () => s.setFx('crack', 0, { log: true, fadeMs: 1500 }) }, 'รีเซ็ต'),
            )
          : null;
      list.append(
        h(
          'div',
          { class: `fx-row fx-${spec.key}` },
          h('label', { class: 'fx-label', title: 'ดับเบิลคลิกเพื่อคืนค่าฉาก', ondblclick: () => this.resetOne(spec.key) }, h('b', {}, spec.th), h('small', {}, spec.en)),
          sl.readout,
          sl.input,
          extra,
        ),
      );
    }
    return list;
  }

  showTab(id) {
    if (!this.tabs[id]) id = 'fx';
    for (const k in this.tabs) {
      this.tabs[k].classList.toggle('on', k === id);
      this.bodies[k].hidden = k !== id;
    }
    localStorage.setItem('minde-stage:fx-tab', id);
  }

  resetOne(key) {
    const scene = this.show.scene;
    const fx = { ...FX_DEFAULTS, ...(scene ? scene.fx : {}) };
    if (scene) for (let i = 0; i <= this.show.state.cue; i++) Object.assign(fx, scene.cues[i].fx || {});
    this.show.setFx(key, fx[key], { log: true, fadeMs: 600 });
  }

  refresh() {
    const st = this.show.state;
    const fx = st.fx;
    for (const k in this.sliders) this.sliders[k].set(fx[k] ?? FX_DEFAULTS[k]);
    this.thermal.checked = !!fx.thermal;
    this.captions.checked = st.captions !== false;
    this.cueFades.checked = !!this.show.prefs.useCueFades;
    this.torchOn.checked = !!fx.torch;
    this.torchTest.checked = !!st.torchTest;
    this.calTest.checked = !!st.torchTest;
    this.tabs.torch.classList.toggle('lit', !!fx.torch);
    this.mirror.checked = !!this.torch.cal.mirror;
    for (const k in this.calSliders) this.calSliders[k].set(this.torch.cal[k]);
    this.refreshGems();
  }
}

/* ======================================================================= */
/* Manual triggers (dig + vote) — camera dig detection plugs in later       */
/* ======================================================================= */
export class TriggerPanel {
  constructor(root, show, detection) {
    this.show = show;
    const s = show;
    this.flashEl = h('div', { class: 'det-flash' });
    this.crackN = h('b', { class: 'dig-n' }, '0%');
    this.oneN = h('b', { class: 'tally-n' }, '0');
    this.moreN = h('b', { class: 'tally-n' }, '0');
    this.oneBar = h('i');
    this.moreBar = h('i');
    this.voteBox = h(
      'div',
      { class: 'vote-box' },
      h('div', { class: 'vote-head' }, h('span', {}, 'โหวต ฉาก 6 ', h('small', {}, 'VOTE')), h('button', { class: 'mini', onclick: () => s.resetVote() }, 'รีเซ็ต')),
      h(
        'div',
        { class: 'tally one' },
        h('button', { class: 'vote-btn', onclick: () => detection.emit('vote', { side: 'one' }) }, h('b', {}, 'ฝ่ายหนึ่งก้อน'), h('small', {}, 'One piece +1')),
        h('span', { class: 'tally-bar' }, this.oneBar),
        this.oneN,
        h('button', { class: 'mini minus', title: '−1', onclick: () => s.vote('one', -1) }, '−'),
      ),
      h(
        'div',
        { class: 'tally more' },
        h('button', { class: 'vote-btn', onclick: () => detection.emit('vote', { side: 'more' }) }, h('b', {}, 'ฝ่ายขุดเพิ่ม'), h('small', {}, 'Dig more +1')),
        h('span', { class: 'tally-bar' }, this.moreBar),
        this.moreN,
        h('button', { class: 'mini minus', title: '−1', onclick: () => s.vote('more', -1) }, '−'),
      ),
    );
    root.append(
      h('div', { class: 'panel-head' }, h('h2', {}, 'ทริกเกอร์ ', h('small', {}, 'TRIGGERS')), this.flashEl),
      h(
        'div',
        { class: 'panel-body' },
        h(
          'div',
          { class: 'dig-row' },
          h(
            'div',
            { class: 'dig-btns' },
            h('button', { class: 'det-btn amber big', title: 'X', onclick: () => detection.emit('dig') }, h('b', {}, '+ ขุด'), h('small', {}, 'Dig · X')),
            h('button', { class: 'det-btn big dig-minus', title: 'Z — ลดรอยร้าวลงทีละ 4%', onclick: () => show.undig('button') }, h('b', {}, '− ลด'), h('small', {}, 'Undo · Z')),
          ),
          h('div', { class: 'dig-info' }, h('small', {}, 'รอยร้าว · CRACK'), this.crackN, h('small', { class: 'dim' }, 'ตรวจท่าขุดจากกล้อง: รอบถัดไป')),
        ),
        this.voteBox,
      ),
    );
    show.addEventListener('change', () => this.refresh());
    detection.addEventListener('detect', (e) => this.blink(e.detail));
    this.refresh();
  }

  blink(d) {
    this.flashEl.textContent = `● ${d.type}${d.side ? ':' + d.side : ''} · ${d.source}`;
    this.flashEl.classList.remove('on');
    void this.flashEl.offsetWidth;
    this.flashEl.classList.add('on');
  }

  refresh() {
    const st = this.show.state;
    this.crackN.textContent = `${Math.round(st.fx.crack || 0)}%`;
    const v = st.vote;
    const total = Math.max(1, v.one + v.more);
    this.oneN.textContent = v.one;
    this.moreN.textContent = v.more;
    this.oneBar.style.width = `${(v.one / total) * 100}%`;
    this.moreBar.style.width = `${(v.more / total) * 100}%`;
    this.voteBox.classList.toggle('active', st.scene === 5);
  }
}

/* ======================================================================= */
/* Audio panel                                                               */
/* ======================================================================= */
export class AudioPanel {
  constructor(root, show, deck) {
    this.show = show;
    this.deck = deck;
    this.follow = true;
    this.viewScene = Math.max(0, show.state.scene);
    this.sceneSel = h('select', { class: 'sel' }, SCENES.map((sc, i) => h('option', { value: i }, `ฉาก ${sc.num} · ${sc.en}`)));
    this.sceneSel.addEventListener('change', () => {
      this.viewScene = parseInt(this.sceneSel.value, 10);
      this.follow = this.viewScene === show.state.scene;
      this.render();
    });
    this.master = slider({
      min: 0,
      max: 1,
      step: 0.01,
      value: deck.master,
      format: (v) => `${Math.round(v * 100)}%`,
      onInput: (v) => deck.setMaster(v),
    });
    this.autoAudio = h('input', { type: 'checkbox', class: 'switch' });
    this.autoAudio.checked = !!show.prefs.autoAudio;
    this.autoAudio.addEventListener('change', () => {
      show.prefs.autoAudio = this.autoAudio.checked;
      show.savePrefs();
      show.log('audio', `เล่นเสียงอัตโนมัติตามคิว ${this.autoAudio.checked ? 'ON' : 'OFF'}`);
    });
    this.list = h('div', { class: 'audio-list' });
    root.append(
      h(
        'div',
        { class: 'panel-head' },
        h('h2', {}, 'เสียง ', h('small', {}, 'AUDIO')),
        this.sceneSel,
        h('button', { class: 'mini danger', title: 'หยุดเสียงทั้งหมด (Esc)', onclick: () => show.log('audio', `หยุดเสียงทั้งหมด (${deck.stopAll()})`) }, '■ หยุดทั้งหมด'),
      ),
      h(
        'div',
        { class: 'audio-master' },
        h('span', { class: 'lbl' }, 'Master'),
        this.master.input,
        this.master.readout,
        h('label', { class: 'toggle small inline' }, this.autoAudio, h('span', {}, h('b', {}, 'อัตโนมัติ'), h('small', {}, 'Auto'))),
        h('button', { class: 'mini', title: 'ตรวจหาไฟล์เสียงใหม่', onclick: () => (deck.scan(), show.log('audio', 'สแกนไฟล์เสียงใหม่')) }, '⟳'),
      ),
      this.list,
    );
    deck.addEventListener('change', () => this.render());
    show.addEventListener('change', (e) => {
      if (e.detail.reason === 'cue' || e.detail.reason === 'reset') {
        // the list follows the LIVE scene whenever a cue fires
        this.viewScene = Math.max(0, show.state.scene);
        this.follow = true;
        this.render();
      }
    });
    this.render();
    setInterval(() => this.progress(), 250);
  }

  render() {
    this.sceneSel.value = String(this.viewScene);
    const scene = SCENES[this.viewScene];
    this.rows = [];
    this.list.replaceChildren(
      ...scene.audio.map((a) => {
        const it = this.deck.get(a.id);
        const missing = it.status === 'missing';
        const loading = it.status === 'loading';
        const playing = this.deck.isPlaying(a.id);
        const btn = h(
          'button',
          {
            class: `play${playing ? ' on' : ''}`,
            disabled: missing || loading,
            onclick: () => {
              if (this.deck.isPlaying(a.id)) {
                this.deck.stop(a.id);
                this.show.log('audio', `■ ${a.file}`);
              } else if (this.deck.play(a.id)) this.show.log('audio', `▶ ${a.file}`);
            },
          },
          playing ? '■' : '▶',
        );
        const vol = slider({ min: 0, max: 1, step: 0.01, value: it.volume, onInput: (v) => this.deck.setVolume(a.id, v) });
        const bar = h('i');
        // voice-over lines are recorded by the voice team; until the file is dropped in public/audio the row says so
        const time = h('span', { class: 'a-time', title: missing && a.voice ? `วางไฟล์ public/audio/${a.file}.mp3 แล้วกด ⟳ (สแกนใหม่)` : null }, missing ? (a.voice ? 'รอไฟล์เสียงพากย์' : 'ยังไม่มีไฟล์') : loading ? 'กำลังโหลด…' : fmtDur(it.el.duration));
        this.rows.push({ id: a.id, bar, time, it });
        return h(
          'div',
          { class: `a-row${missing ? ' missing' : ''}${playing ? ' playing' : ''}` },
          btn,
          h('div', { class: 'a-info' }, h('b', {}, a.th, a.loop ? h('em', { class: 'loop', title: 'loop' }, '⟲') : null), h('small', {}, `${a.file}.mp3 · ${a.en}${a.voice ? ' · เสียงพากย์ (ทีมอัดเสียง)' : ''}`), h('span', { class: 'a-prog' }, bar)),
          time,
          h('div', { class: 'a-vol' }, vol.input),
        );
      }),
    );
  }

  progress() {
    if (!this.rows) return;
    for (const r of this.rows) {
      const el = r.it.el;
      if (!el || r.it.status !== 'ready') continue;
      const d = el.duration || 0;
      const p = d ? el.currentTime / d : 0;
      r.bar.style.width = `${p * 100}%`;
      if (!el.paused) r.time.textContent = `${fmtDur(el.currentTime)} / ${fmtDur(d)}`;
    }
  }
}

function fmtDur(s) {
  if (!Number.isFinite(s)) return '--:--';
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

/* ======================================================================= */
/* Event log                                                                 */
/* ======================================================================= */
const LOG_KEY = 'minde-stage:log-collapsed';

export class EventLog {
  constructor(root, getShowTime) {
    this.getShowTime = getShowTime;
    this.root = root;
    this.list = h('ol', { class: 'log-list' });
    this.count = h('small', {}, '0');
    this.toggleBtn = h('button', { class: 'mini log-toggle', title: 'ย่อ / ขยายบันทึก', onclick: () => this.setCollapsed(!this.collapsed) });
    root.append(
      h(
        'div',
        { class: 'panel-head' },
        h('h2', {}, 'บันทึกเหตุการณ์ ', h('small', {}, 'EVENT LOG')),
        this.count,
        h('button', { class: 'mini', onclick: () => this.clear() }, 'ล้าง'),
        this.toggleBtn,
      ),
      this.list,
    );
    this.n = 0;
    // collapsed by default: a one-line strip with the latest entry (frees room for bigger controls)
    this.setCollapsed(localStorage.getItem(LOG_KEY) !== '0');
  }

  setCollapsed(on) {
    this.collapsed = on;
    localStorage.setItem(LOG_KEY, on ? '1' : '0');
    this.root.classList.toggle('collapsed', on);
    this.root.parentElement?.classList.toggle('log-collapsed', on);
    this.toggleBtn.textContent = on ? '▴ ขยาย' : '▾ ย่อ';
  }

  add(kind, text) {
    this.n++;
    this.count.textContent = String(this.n);
    const li = h(
      'li',
      { class: `log-${kind}` },
      h('time', {}, fmtTimeOfDay()),
      h('span', { class: 'log-show' }, this.getShowTime ? this.getShowTime() : ''),
      h('span', { class: 'log-kind' }, kind.toUpperCase()),
      h('span', { class: 'log-text' }, text),
    );
    this.list.prepend(li);
    while (this.list.childElementCount > 300) this.list.lastElementChild.remove();
  }

  clear() {
    this.list.replaceChildren();
    this.n = 0;
    this.count.textContent = '0';
  }
}

/** Floor output (projector 2): its own small monitor, connection status and open button. */
export class FloorMonitor {
  constructor(root, show, topbar) {
    const frame = h('iframe', { title: 'Floor monitor', tabindex: '-1' });
    const badge = h('span', { class: 'badge' }, 'ยังไม่เปิด');
    const load = () => (frame.src = `./stage.html?screen=floor&preview=1&op=${encodeURIComponent(show.lock?.id || '')}${SCOPE_QUERY}`);
    load();
    root.append(
      h('div', { class: 'pane-head' }, h('span', { class: 'mon-tag floor' }, 'FLOOR'), h('span', { class: 'prog-label' }, 'โปรเจกเตอร์ 2 · ฉายพื้น'), badge,
        h('button', { class: 'mini', title: 'โหลดจอพรีวิวใหม่', onclick: load }, '⟳')),
      h('div', { class: 'floor-screen' }, frame),
      h('div', { class: 'floor-bar' },
        h('button', { class: 'mini', title: 'เปิดจอพื้นบนโปรเจกเตอร์ตัวที่ 2 แล้วคลิกหนึ่งครั้งที่หน้านั้นเพื่อเต็มจอ', onclick: () => topbar.openOnProjector('floor') }, '⛶ เปิดบนโปรเจกเตอร์ 2')),
    );
    setInterval(() => {
      const ok = topbar.pills.floor?.pill.classList.contains('ok');
      badge.textContent = ok ? 'เชื่อมต่อแล้ว' : 'ยังไม่เปิด';
      badge.classList.toggle('floor-ok', !!ok);
    }, 500);
  }
}
