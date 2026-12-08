/**
 * Pass scanner — USB keyboard-emulation scanners (they type the code + Enter),
 * native BarcodeDetector camera scanning where supported (camera requested only
 * after a tap), and manual entry fallback.
 */
import { h, clear, formatDate, formatDateTime, hoursLabel, relativeTime } from '../../../shared/utils.js';
import { label } from '../../../shared/config.js';
import { icon } from '../../../shared/icons.js';
import * as svc from '../services/memberships.js';
import { pageHeader, statusTag, toast, toastError, withBusy, segmented } from '../ui.js';
import { openStartSessionDialog } from '../dialogs.js';

const st = { mode: 'visit', recent: [], last: null };

const RESULT_COPY = {
  ok: { title: 'Valid pass', tone: 'ok', icon: 'check' },
  expired: { title: 'Pass expired', tone: 'bad', icon: 'alert' },
  suspended: { title: 'Pass suspended', tone: 'bad', icon: 'alert' },
  not_found: { title: 'No pass with that code', tone: 'bad', icon: 'x' },
  invalid_format: { title: 'That isn’t a pass code', tone: 'bad', icon: 'x' },
  insufficient_balance: { title: 'Not enough studio time', tone: 'warn', icon: 'alert' }
};

export default {
  title: 'Scan a pass',
  async render(ctx) {
    const resultBox = h('div', { class: 'scan-result', 'aria-live': 'assertive' });
    const input = h('input', { type: 'text', id: 'scan-input', class: 'scan-input', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'CP-XXXX-XXXX', 'aria-describedby': 'scan-help' });
    const video = h('video', { class: 'scan-video', playsinline: true, muted: true, hidden: true, 'aria-label': 'Camera preview' });
    const camStatus = h('p', { class: 'hint', role: 'status' });
    let stream = null; let detectTimer = null;

    const stopCamera = () => {
      clearInterval(detectTimer); detectTimer = null;
      if (stream) { for (const t of stream.getTracks()) t.stop(); stream = null; }
      video.hidden = true;
      camBtn.textContent = '';
      camBtn.append(icon('camera', { size: 18 }), 'Use camera');
    };
    ctx.onCleanup(stopCamera);

    async function lookup(raw, source, silent = false) {
      if (!silent) clear(resultBox).appendChild(h('p', { class: 'hint' }, 'Checking…'));
      try {
        const r = await svc.lookupMembership(raw, { needSeconds: st.mode === 'gaming' ? 60 : 0 });
        st.last = { raw: r.code || raw, source };
        if (!silent) st.recent = [{ at: new Date(), code: r.code || String(raw).slice(0, 24), result: r.result, name: r.customer?.name || null, source }, ...st.recent].slice(0, 6);
        renderResult(r);
        renderRecent();
      } catch (err) { toastError(err); }
      if (!silent) { input.value = ''; input.focus(); }
    }

    function renderResult(r) {
      const copy = RESULT_COPY[r.result];
      const m = r.membership;
      const card = h('article', { class: `scan-card scan-${copy.tone}` },
        h('header', { class: 'scan-card-head' }, icon(copy.icon, { size: 28 }), h('div', null, h('h2', null, copy.title),
          h('p', null, r.result === 'invalid_format' ? `Read “${r.input}”. Pass codes look like CP-7KQ2-M9XA.` : r.result === 'not_found' ? `${r.code} isn’t in this browser’s data.` : `${m.code} · ${label(m.type)}`))));
      if (m) {
        card.append(
          h('div', { class: 'scan-identity' },
            h('p', { class: 'scan-name' }, r.customer?.name || 'Unknown member'),
            statusTag(r.status),
            r.status === 'suspended' && m.suspendedReason ? h('p', { class: 'hint' }, `Reason: ${m.suspendedReason}`) : null),
          h('dl', { class: 'facts facts-inline' },
            h('div', null, h('dt', null, r.status === 'expired' ? 'Expired' : 'Valid until'), h('dd', null, `${formatDate(m.expiresAt)} (${relativeTime(m.expiresAt)})`)),
            h('div', null, h('dt', null, 'Stamps'), h('dd', null, String(m.stamps))),
            h('div', null, h('dt', null, 'Studio time purchased'), h('dd', null, hoursLabel(r.balance.purchased))),
            h('div', null, h('dt', null, 'Used'), h('dd', null, hoursLabel(r.balance.used))),
            h('div', null, h('dt', null, 'Available'), h('dd', { class: r.balance.available < 3600 ? 'warn strong' : 'strong' }, hoursLabel(r.balance.available)))),
          r.activities.length ? h('div', null, h('p', { class: 'eyebrow' }, 'Recent activity'), h('ul', { class: 'mini-log' }, r.activities.map((a) => h('li', null, a.summary, h('span', { class: 'hint' }, ` · ${relativeTime(a.createdAt)}`))))) : null,
          h('div', { class: 'btn-row' },
            ctx.can('memberships') ? h('a', { class: 'btn btn-sm', href: `#/memberships/${m.id}` }, 'Open pass') : null,
            ctx.can('customers') && r.customer ? h('a', { class: 'btn btn-sm', href: `#/customers/${r.customer.id}` }, 'Customer profile') : null,
            r.result === 'ok' && ctx.canWriteRoute('memberships') ? h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: async (e) => withBusy(e.currentTarget, async () => {
              try { const s = await svc.addStamp(m.id, ctx.user); toast(s.rewardReady ? 'Stamp added — reward unlocked!' : `Stamp added (${s.membership.stamps}/${s.goal}).`); } catch (err) { toastError(err); }
            }) }, icon('stamp', { size: 16 }), 'Add café stamp') : null,
            r.result === 'ok' && ctx.canWriteRoute('gaming') && r.balance.available > 0 ? h('button', { class: 'btn btn-sm btn-lavender', type: 'button', onclick: async () => { const s = await openStartSessionDialog({ actor: ctx.user, membershipId: m.id }); if (s) ctx.navigate('gaming'); } }, icon('play', { size: 16 }), 'Start gaming session') : null,
            r.result === 'insufficient_balance' && ctx.can('gaming') ? h('a', { class: 'btn btn-sm btn-lavender', href: '#/gaming?tab=members' }, 'Top up hours') : null));
      }
      clear(resultBox).appendChild(card);
    }

    const recentList = h('ol', { class: 'recent-scans' });
    function renderRecent() {
      clear(recentList);
      for (const r of st.recent) {
        recentList.appendChild(h('li', null, h('span', { class: `scan-dot scan-${RESULT_COPY[r.result].tone}`, 'aria-hidden': 'true' }), h('span', { class: 'mono' }, r.code), h('span', null, r.name || RESULT_COPY[r.result].title), h('span', { class: 'hint' }, `${r.source} · ${r.at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}`)));
      }
    }
    renderRecent();

    const supported = typeof window.BarcodeDetector === 'function';
    const camBtn = h('button', { class: 'btn', type: 'button', onclick: async () => {
      if (stream) { stopCamera(); return; }
      if (!supported) { camStatus.textContent = 'Camera scanning isn’t supported in this browser (BarcodeDetector API). Use a USB scanner or type the code.'; return; }
      try {
        const formats = await window.BarcodeDetector.getSupportedFormats?.() || ['qr_code'];
        if (!formats.includes('qr_code')) { camStatus.textContent = 'This device’s barcode detector can’t read QR codes. Use manual entry.'; return; }
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        video.srcObject = stream; video.hidden = false; await video.play();
        camBtn.textContent = ''; camBtn.append(icon('stop', { size: 18 }), 'Stop camera');
        camStatus.textContent = 'Point the camera at the pass QR code…';
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        detectTimer = setInterval(async () => {
          try {
            const codes = await detector.detect(video);
            if (codes.length) { const raw = codes[0].rawValue; stopCamera(); camStatus.textContent = 'Code read from camera.'; lookup(raw, 'camera'); }
          } catch (_) { /* frame not ready */ }
        }, 350);
      } catch (err) {
        stopCamera();
        camStatus.textContent = err.name === 'NotAllowedError' ? 'Camera permission was declined. You can still scan with a USB scanner or type the code.' : `Camera unavailable: ${err.message}`;
      }
    } }, icon('camera', { size: 18 }), 'Use camera');

    const form = h('form', { class: 'scan-form', onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) lookup(input.value, 'keyboard'); } },
      h('label', { for: 'scan-input', class: 'scan-label' }, 'Scan or type a membership code'),
      h('div', { class: 'scan-row' }, input, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Look up')),
      h('p', { id: 'scan-help', class: 'hint' }, 'USB scanners type the code and press Enter for you — just keep this box focused. Dashes and lowercase are fine.'));

    setTimeout(() => { if (st.last) lookup(st.last.raw, st.last.source, true); if (!document.querySelector('dialog[open]') && document.activeElement?.closest?.('.scan-out') == null) input.focus({ preventScroll: true }); }, 30);

    return h('div', { class: 'page page-scan' },
      pageHeader({ eyebrow: 'Membership', title: 'Scan a pass', lede: 'Check a member in at the café counter or the studio door.' }),
      h('div', { class: 'scan-layout' },
        h('section', { class: 'panel scan-panel' },
          segmented({ name: 'scan-mode', label: 'Checking in for', value: st.mode, onChange: (v) => { st.mode = v; }, options: [{ value: 'visit', label: 'Café visit', icon: 'cup' }, { value: 'gaming', label: 'Gaming session', icon: 'gamepad' }] }),
          form,
          h('div', { class: 'cam-block' }, camBtn, supported ? null : h('span', { class: 'tag' }, 'Camera scan not supported here'), camStatus, video),
          h('div', null, h('p', { class: 'eyebrow' }, 'Recent scans (this tab)'), recentList)),
        h('div', { class: 'scan-out' }, st.last ? resultBox : (resultBox.appendChild(h('div', { class: 'scan-idle' }, icon('scan', { size: 48 }), h('p', null, 'Waiting for a scan…'), h('p', { class: 'hint' }, 'Try CP-7KQ2-M9XA (valid), CP-K5VA-9MFH (expired), CP-D3GY-8RKS (suspended) or CP-B7UL-2XTN in gaming mode (no hours).'))), resultBox))));
  }
};
