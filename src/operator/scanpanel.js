/**
 * "สแกนแร่ · มือถือ" panel: pairs the phone scanner (scanner.html) with the backdrop output.
 * QR code + room code, link status (from the backdrop heartbeat), computer beep switch + test,
 * and a check that the backup video file exists. It never changes scene, cue or sound by itself.
 */
import qrcode from 'qrcode-generator';
import { h } from './ui.js';
import { newRoom, normRoom } from '../shared/scanlink.js';

const URL_KEY = 'minde-scan-url';
const PROD_PAGE = 'https://minde-stage.vercel.app/scanner.html';

/** the phone needs HTTPS for its camera: use this site when it is https, else the deployed page */
function defaultPage() {
  if (location.protocol === 'https:') return new URL('./scanner.html', location.href).href;
  return PROD_PAGE;
}

export class ScanPanel {
  constructor(root, show) {
    this.root = root;
    this.show = show;
    this.page = localStorage.getItem(URL_KEY) || defaultPage();
    this.build();
    this.draw();
    show.addEventListener('change', () => this.draw());
    setInterval(() => this.status(), 1000);
    this.checkBackup();
  }

  room() {
    return normRoom(this.show.state.scan?.room);
  }

  link() {
    const r = this.room();
    if (!r) return '';
    const u = new URL(this.page, location.href);
    u.searchParams.set('room', r);
    return u.href;
  }

  build() {
    this.qr = h('img', { class: 'sc-qr', alt: 'QR' });
    this.code = h('b', { class: 'sc-code' }, '------');
    this.url = h('input', { class: 'sc-url', type: 'text', spellcheck: 'false', value: this.page });
    this.url.addEventListener('change', () => {
      this.page = this.url.value.trim() || defaultPage();
      localStorage.setItem(URL_KEY, this.page);
      this.draw();
    });
    this.beep = h('input', { type: 'checkbox', class: 'switch' });
    this.beep.addEventListener('change', () => this.show.setScan({ beep: this.beep.checked }));
    this.stBackdrop = h('li', {});
    this.stPhone = h('li', {});
    this.stSound = h('li', {});
    this.stBackup = h('li', {});
    this.copied = h('small', { class: 'sc-copied' });
    this.root.replaceChildren(
      h('div', { class: 'pane-head' }, h('span', { class: 'mon-tag floor' }, 'SCAN'), h('span', { class: 'prog-label' }, 'สแกนแร่ · เชื่อมมือถือ (WebRTC)')),
      h(
        'div',
        { class: 'fc-body sc-body' },
        h(
          'div',
          { class: 'sc-top' },
          this.qr,
          h(
            'div',
            { class: 'sc-info' },
            h('div', { class: 'sc-lbl' }, 'รหัสห้อง · ROOM'),
            this.code,
            h('div', { class: 'fc-row' }, h('button', { class: 'mini', onclick: () => this.copy() }, 'คัดลอกลิงก์'), h('button', { class: 'mini', onclick: () => this.renew() }, 'สร้างรหัสใหม่'), this.copied),
            h('div', { class: 'sc-help' }, 'สแกน QR ด้วยมือถือ → กด "Start scanner" · หรือเปิดลิงก์แล้วพิมพ์รหัสห้อง · ต้องเป็น https:// เท่านั้น (กล้องมือถือ)'),
          ),
        ),
        h('label', { class: 'sc-field' }, h('span', {}, 'ที่อยู่หน้าสแกน (https)'), this.url),
        h('ul', { class: 'sc-status' }, this.stBackdrop, this.stPhone, this.stSound, this.stBackup),
        h(
          'div',
          { class: 'fc-row' },
          h('label', { class: 'toggle small inline' }, this.beep, h('span', {}, h('b', {}, 'เสียงบี๊ปเมื่อเจอแร่ (ออกจากคอมพิวเตอร์)'))),
          h('button', { class: 'mini', onclick: () => this.show.setScan({ test: (this.show.state.scan?.test || 0) + 1 }) }, 'ทดสอบเสียงบี๊ป'),
        ),
        h('div', { class: 'sc-help' }, 'ใช้ฉาก 2.3 "สแกนแร่": คิว MS1 = ภาพสดจากมือถือ · คิว MS2 = วิดีโอสำรอง (กดเปลี่ยนเองได้ทุกเมื่อ)'),
      ),
    );
  }

  draw() {
    const r = this.room();
    this.code.textContent = r || '------';
    this.beep.checked = this.show.state.scan?.beep !== false;
    if (document.activeElement !== this.url) this.url.value = this.page;
    const link = this.link();
    if (!link) {
      this.qr.removeAttribute('src');
      return;
    }
    try {
      const q = qrcode(0, 'M');
      q.addData(link);
      q.make();
      this.qr.src = q.createDataURL(6, 3);
    } catch {
      this.qr.removeAttribute('src'); // link too long for a QR: use the typed room code
    }
  }

  renew() {
    if (this.room() && !window.confirm('สร้างรหัสห้องใหม่? มือถือที่เชื่อมอยู่จะหลุด ต้องสแกน QR ใหม่')) return;
    this.show.setScan({ room: newRoom() });
  }

  async copy() {
    const link = this.link();
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      this.copied.textContent = 'คัดลอกแล้ว';
    } catch {
      this.copied.textContent = 'คัดลอกไม่ได้ — เลือกจากช่องที่อยู่';
    }
    setTimeout(() => (this.copied.textContent = ''), 2500);
  }

  async checkBackup() {
    const has = async (f) => {
      try {
        const r = await fetch(`./scenes/video/${f}`, { method: 'HEAD', cache: 'no-store' });
        return r.ok && !/text\/html/.test(r.headers.get('content-type') || '');
      } catch {
        return false;
      }
    };
    this.backupFile = (await has('mineral_scan_backup.mp4')) || (await has('mineral_scan_backup.webm'));
    this.status();
  }

  status() {
    // first run: make a room code so the QR is ready (only the active operator page may write it)
    if (!this.room() && this.show.active) this.show.setScan({ room: newRoom() });
    const st = window.mindeScanStatus;
    const fresh = st && Date.now() - st.t < 4000;
    const row = (el, ok, text) => {
      el.className = ok === true ? 'ok' : ok === false ? 'bad' : '';
      el.textContent = text;
    };
    row(this.stBackdrop, fresh ? true : false, fresh ? 'จอฉากหลัง: เปิดอยู่' : 'จอฉากหลัง: ยังไม่เปิด (ต้องเปิดหน้าจอฉากหลังไว้ จึงจะรับภาพมือถือได้)');
    if (!fresh) row(this.stPhone, null, 'มือถือ: -');
    else if (!st.room) row(this.stPhone, null, 'มือถือ: ยังไม่มีรหัสห้อง');
    else if (st.live) row(this.stPhone, true, st.mineral ? 'มือถือ: เชื่อมต่อแล้ว · พบแร่!' : 'มือถือ: เชื่อมต่อแล้ว');
    else row(this.stPhone, null, st.link === 'broker' ? 'มือถือ: กำลังต่อเซิร์ฟเวอร์จับคู่… (ต้องมีอินเทอร์เน็ต)' : 'มือถือ: รอมือถือเชื่อมต่อ…');
    row(this.stSound, fresh ? !!st.audio : null, fresh ? (st.audio ? 'เสียงบี๊ป: พร้อม' : 'เสียงบี๊ป: ยังไม่เปิด — คลิกที่หน้าต่างฉากหลัง 1 ครั้ง (เบราว์เซอร์ต้องการให้คลิกก่อน)') : 'เสียงบี๊ป: -');
    row(this.stBackup, this.backupFile === undefined ? null : !!this.backupFile, this.backupFile ? 'วิดีโอสำรอง: พบไฟล์' : this.backupFile === false ? 'วิดีโอสำรอง: ไม่พบไฟล์ scenes/video/mineral_scan_backup.mp4' : 'วิดีโอสำรอง: กำลังตรวจ…');
  }
}
