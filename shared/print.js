/**
 * Browser printing for receipts, KOTs, table tents and report summaries.
 * The node is cloned into a dedicated print root; while printing, only that root is
 * visible (the app UI is hidden by @media print). Works offline — it is plain
 * window.print(). No printer hardware integration is claimed: the browser's print
 * dialog decides the printer (a thermal printer set to 80 mm paper works like any other).
 */
import { h, clear } from './utils.js';

const STYLE_ID = 'cp-print-style';
const PAGE_ID = 'cp-print-page';

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const css = `
#cp-print-root { display: none; }
@media print {
  body.cp-printing > *:not(#cp-print-root) { display: none !important; }
  body.cp-printing #cp-print-root { display: block !important; }
  body.cp-printing { background: #fff !important; }
  #cp-print-root * { box-shadow: none !important; animation: none !important; }
}`;
  document.head.appendChild(h('style', { id: STYLE_ID }, css));
}

/**
 * page: '80mm' (thermal receipt/KOT), 'a4', or 'a6' (table tent card).
 * Resolves after the print dialog closes.
 */
export function printNode(node, { page = '80mm' } = {}) {
  ensureStyle();
  let root = document.getElementById('cp-print-root');
  if (!root) { root = h('div', { id: 'cp-print-root', 'aria-hidden': 'true' }); document.body.appendChild(root); }
  clear(root).appendChild(node.cloneNode(true));
  root.dataset.page = page;
  document.getElementById(PAGE_ID)?.remove();
  const size = page === '80mm' ? '80mm auto' : page === 'a6' ? 'A6 portrait' : 'A4 portrait';
  const margin = page === '80mm' ? '3mm' : '12mm';
  document.head.appendChild(h('style', { id: PAGE_ID }, `@media print { @page { size: ${size}; margin: ${margin}; } }`));
  document.body.classList.add('cp-printing');
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      document.body.classList.remove('cp-printing');
      window.removeEventListener('afterprint', finish);
      resolve();
    };
    window.addEventListener('afterprint', finish);
    // window.print() blocks in most browsers; the timeout covers ones that don't fire afterprint.
    setTimeout(() => { try { window.print(); } finally { setTimeout(finish, 500); } }, 30);
  });
}
