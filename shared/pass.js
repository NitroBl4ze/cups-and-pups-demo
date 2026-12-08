/**
 * Cups & Pups — shared digital membership pass (wallet-style PREVIEW).
 * Used by /crm/ and /website/pass.html. This is a visual pass only — it is not a
 * signed Apple Wallet / Google Wallet pass (that needs a production signing service).
 */
import { h, formatDate, hoursLabel } from './utils.js';
import { qrSvg } from './qr.js';
import { icon, brandMark } from './icons.js';
import { effectiveMembershipStatus, gamingBalance } from './transactions.js';

const ACCENTS = { peach: '#F2BAA2', lavender: '#C2B4DF', sage: '#A8B99C', butter: '#F5D98D' };

export function renderPass({ membership, customer, type, brand = {} }) {
  const status = effectiveMembershipStatus(membership);
  const bal = gamingBalance(membership);
  const goal = type?.stampGoal || 10;
  const stamps = Math.min(membership.stamps || 0, goal);
  const accent = ACCENTS[type?.accent] || ACCENTS.butter;

  let qr;
  try {
    qr = qrSvg(membership.code, { title: `QR code for membership ${membership.code}`, dark: '#2E221C' });
    qr.classList.add('pass-qr-svg');
  } catch (err) {
    qr = h('p', { class: 'pass-qr-fallback' }, 'QR unavailable — use the code below.');
  }

  const stampRow = h('ol', { class: 'pass-stamps', 'aria-label': `${stamps} of ${goal} stamps collected` });
  for (let i = 0; i < goal; i++) {
    stampRow.appendChild(h('li', { class: i < stamps ? 'is-filled' : '' }, i < stamps ? icon('paw', { size: 16 }) : null));
  }

  return h('article', {
    class: `pass pass-${status}`,
    style: { '--pass-accent': accent },
    'aria-label': `${brand.name || 'Cups & Pups'} membership pass for ${customer?.name || 'member'}`
  },
  h('header', { class: 'pass-head' },
    h('div', { class: 'pass-brand' }, brandMark({ size: 34, animated: false }),
      h('div', null, h('strong', null, brand.name || 'Cups & Pups'), h('span', null, brand.poweredBy || 'Powered by Z3Connect'))),
    h('span', { class: `pass-status pass-status-${status}` }, status)),
  h('div', { class: 'pass-body' },
    h('p', { class: 'pass-type' }, type?.name || membership.type),
    h('p', { class: 'pass-name' }, customer?.name || 'Member'),
    h('dl', { class: 'pass-meta' },
      h('div', null, h('dt', null, 'Member ID'), h('dd', { class: 'mono' }, membership.code)),
      h('div', null, h('dt', null, status === 'expired' ? 'Expired' : 'Valid until'), h('dd', null, formatDate(membership.expiresAt))),
      h('div', null, h('dt', null, 'Studio time'), h('dd', null, bal.purchased > 0 ? `${hoursLabel(bal.available)} left` : '—'))),
    h('div', { class: 'pass-stamp-block' },
      h('span', { class: 'pass-stamp-label' }, `Stamps · ${stamps}/${goal}`), stampRow)),
  h('footer', { class: 'pass-foot' },
    h('div', { class: 'pass-qr' }, qr),
    h('p', { class: 'pass-code mono', 'aria-label': `Manual code ${membership.code.split('').join(' ')}` }, membership.code),
    h('p', { class: 'pass-note' }, 'Wallet-style preview · not a signed Apple Wallet pass')));
}
