/**
 * Cups & Pups — custom inline SVG icon set (24×24, 1.75 stroke, round caps).
 * Built with createElementNS from static path data — no innerHTML.
 * Platform glyphs are generic (camera / chat bubble), not third-party logos.
 */
const NS = 'http://www.w3.org/2000/svg';

const P = {
  home: ['M4 11.5 12 5l8 6.5', 'M6 10v9h12v-9', 'M10 19v-5h4v5'],
  users: ['M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z', 'M2.5 20c.8-3.6 3.3-5.5 6.5-5.5s5.7 1.9 6.5 5.5', 'M16 4.5a3.3 3.3 0 0 1 0 6.4', 'M18 14.8c1.9.6 3.1 2.3 3.5 5.2'],
  user: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M4.5 20.5c1-4 3.9-6 7.5-6s6.5 2 7.5 6'],
  funnel: ['M3.5 5h17l-6.5 8v5.5l-4 2V13Z'],
  camera: ['M4 8h3l1.6-2.5h6.8L17 8h3v11H4Z', 'M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z', 'M17.5 10.5h.01'],
  chat: ['M5 18.5 4 21l3.4-1.4A8.5 8.5 0 1 0 5 18.5Z', 'M8.5 10.5h7', 'M8.5 13.5h4.5'],
  card: ['M3.5 6.5h17v11h-17Z', 'M3.5 10h17', 'M7 14.5h4'],
  scan: ['M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8', 'M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8', 'M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16', 'M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16', 'M4 12h16'],
  gamepad: ['M7.5 7.5h9a4.5 4.5 0 0 1 4.4 5.4l-.8 4a2.4 2.4 0 0 1-4.1 1.2L14 16h-4l-2 2.1a2.4 2.4 0 0 1-4.1-1.2l-.8-4A4.5 4.5 0 0 1 7.5 7.5Z', 'M8 10.5v3', 'M6.5 12h3', 'M15.5 11h.01', 'M17.5 13h.01'],
  scissors: ['M6.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z', 'M6.5 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z', 'M8.6 7.6 20 17', 'M8.6 16.4 20 7', 'M12.5 12h.01'],
  paw: ['M12 20c-3 0-5-1.6-5-3.6 0-2.4 2.4-5 5-5s5 2.6 5 5c0 2-2 3.6-5 3.6Z', 'M6 10.5a1.8 2.2 0 1 0 0-4.4 1.8 2.2 0 0 0 0 4.4Z', 'M18 10.5a1.8 2.2 0 1 0 0-4.4 1.8 2.2 0 0 0 0 4.4Z', 'M9.5 7a1.8 2.3 0 1 0 0-4.6A1.8 2.3 0 0 0 9.5 7Z', 'M14.5 7a1.8 2.3 0 1 0 0-4.6 1.8 2.3 0 0 0 0 4.6Z'],
  calendar: ['M4.5 6.5h15v13h-15Z', 'M4.5 10.5h15', 'M8.5 4v4', 'M15.5 4v4'],
  ticket: ['M3.5 8a2 2 0 0 0 0 4 2 2 0 0 1 0 4v2h17v-2a2 2 0 0 1 0-4 2 2 0 0 0 0-4V6h-17Z', 'M14 6v12'],
  receipt: ['M6 3.5h12v17l-2-1.3-2 1.3-2-1.3-2 1.3-2-1.3-2 1.3Z', 'M9 8h6', 'M9 11.5h6', 'M9 15h3.5'],
  database: ['M12 8.5c4.1 0 7.5-1.3 7.5-3s-3.4-3-7.5-3-7.5 1.3-7.5 3 3.4 3 7.5 3Z', 'M4.5 5.5v13c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-13', 'M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3'],
  logout: ['M14 4.5h4.5v15H14', 'M10 8l-4 4 4 4', 'M6 12h9'],
  plus: ['M12 5v14', 'M5 12h14'],
  search: ['M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Z', 'm20 20-4.7-4.7'],
  bell: ['M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15Z', 'M10 20.5a2 2 0 0 0 4 0'],
  check: ['m5 12.5 4.5 4.5L19 7.5'],
  x: ['M6 6l12 12', 'M18 6 6 18'],
  edit: ['M4.5 19.5 5 16l10.5-10.5a2.1 2.1 0 0 1 3 3L8 19Z', 'M14 7l3 3'],
  archive: ['M3.5 5h17v4h-17Z', 'M5 9v10.5h14V9', 'M10 13h4'],
  clock: ['M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17Z', 'M12 7.5V12l3 2'],
  play: ['M8 5.5v13l10-6.5Z'],
  pause: ['M8.5 5.5v13', 'M15.5 5.5v13'],
  stop: ['M6.5 6.5h11v11h-11Z'],
  chevronRight: ['m9.5 6 6 6-6 6'],
  chevronLeft: ['m14.5 6-6 6 6 6'],
  chevronDown: ['m6 9.5 6 6 6-6'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  download: ['M12 4v11', 'm7.5 10.5 4.5 4.5 4.5-4.5', 'M5 19.5h14'],
  upload: ['M12 15V4', 'M7.5 8.5 12 4l4.5 4.5', 'M5 19.5h14'],
  refresh: ['M19.5 12a7.5 7.5 0 1 1-2.2-5.3', 'M19.5 4.5v4h-4'],
  alert: ['M12 4 2.8 19.5h18.4Z', 'M12 10v4.5', 'M12 17h.01'],
  info: ['M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17Z', 'M12 11v5', 'M12 8h.01'],
  cup: ['M4.5 9h12v5a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5Z', 'M16.5 10.5h1.5a2.5 2.5 0 0 1 0 5h-2', 'M8 3.5c-.8 1 .8 2-.1 3', 'M11.5 3.5c-.8 1 .8 2-.1 3'],
  star: ['m12 4 2.4 5 5.4.6-4 3.7 1.1 5.4L12 16l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6Z'],
  phone: ['M5 4.5h3.5l1.5 4-2 1.5a10 10 0 0 0 6 6l1.5-2 4 1.5V19a1.5 1.5 0 0 1-1.6 1.5A15.5 15.5 0 0 1 3.5 6.1 1.5 1.5 0 0 1 5 4.5Z'],
  mail: ['M3.5 6h17v12h-17Z', 'm4 6.5 8 6.5 8-6.5'],
  arrowRight: ['M5 12h14', 'm13 6 6 6-6 6'],
  trash: ['M5 7h14', 'M9.5 7V4.5h5V7', 'M6.5 7l1 13h9l1-13'],
  kanban: ['M4 4.5h4.5v15H4Z', 'M9.75 4.5h4.5v10h-4.5Z', 'M15.5 4.5H20v7h-4.5Z'],
  list: ['M9 7h11', 'M9 12h11', 'M9 17h11', 'M4.5 7h.01', 'M4.5 12h.01', 'M4.5 17h.01'],
  keyboard: ['M3 7h18v10H3Z', 'M6.5 10h.01', 'M10 10h.01', 'M13.5 10h.01', 'M17 10h.01', 'M7.5 14h9'],
  link: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
  send: ['M4 12 20 4l-4 16-4-6.5Z', 'M12 13.5 20 4'],
  stamp: ['M12 3.5a3.5 3.5 0 0 0-2 6.4V13H6v3.5h12V13h-4V9.9a3.5 3.5 0 0 0-2-6.4Z', 'M5 20h14'],
  sparkle: ['M12 3.5 13.6 9l5.4 1.6-5.4 1.7L12 18l-1.6-5.7L5 10.6 10.4 9Z', 'M18.5 16.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7Z'],
  monitor: ['M3.5 5h17v11h-17Z', 'M9 20h6', 'M12 16v4'],
  filter: ['M4 6h16', 'M7 12h10', 'M10 18h4'],
  external: ['M14 4.5h5.5V10', 'M19.5 4.5 11 13', 'M17 13.5v6H4.5V7h6'],
  wifi: ['M4.5 10a11 11 0 0 1 15 0', 'M7.5 13a6.5 6.5 0 0 1 9 0', 'M12 17h.01'],
  heart: ['M12 19.5S4 15 4 9.5A4 4 0 0 1 12 7a4 4 0 0 1 8 2.5c0 5.5-8 10-8 10Z'],
  // billing & kitchen
  minus: ['M5 12h14'],
  table: ['M3.5 9h17', 'M5 9 6.5 5h11L19 9', 'M7 9v10', 'M17 9v10', 'M7 14h10'],
  box: ['M4 8 12 4l8 4v8.5L12 20.5 4 16.5Z', 'M4 8l8 4 8-4', 'M12 12v8.5'],
  chart: ['M4.5 19.5h15', 'M7 16v-4', 'M11 16V8', 'M15 16v-6', 'M19 16V5'],
  printer: ['M7 9V4h10v5', 'M6 17.5H4.5V10h15v7.5H18', 'M7 14h10v6H7Z', 'M16.5 12h.01'],
  percent: ['M6 18 18 6', 'M7.5 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z', 'M16.5 18a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z'],
  gear: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z', 'M12 3.5v2.2', 'M12 18.3v2.2', 'M3.5 12h2.2', 'M18.3 12h2.2', 'm6 6 1.6 1.6', 'm16.4 16.4 1.6 1.6', 'm6 18 1.6-1.6', 'm16.4 7.6 1.6-1.6'],
  qr: ['M4 4h6v6H4Z', 'M14 4h6v6h-6Z', 'M4 14h6v6H4Z', 'M14 14h2.5v2.5H14Z', 'M17.5 17.5H20V20h-2.5Z', 'M14 19.5h1.5', 'M19.5 14V15.5', 'M6.5 6.5h1', 'M16.5 6.5h1', 'M6.5 16.5h1'],
  copy: ['M9 9h10.5v10.5H9Z', 'M15 9V4.5H4.5V15H9'],
  move: ['M12 3.5v17', 'M3.5 12h17', 'm9 6.5 3-3 3 3', 'm9 17.5 3 3 3-3', 'm6.5 9-3 3 3 3', 'm17.5 9 3 3-3 3'],
  wifiOff: ['M4.5 10a11 11 0 0 1 5-2.7', 'M14.5 7.3a11 11 0 0 1 5 2.7', 'M7.5 13a6.5 6.5 0 0 1 4.5-1.9', 'M12 17h.01', 'M4 4l16 16'],
  cloud: ['M7 18.5a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 9.5a4.5 4.5 0 0 1-.5 9Z'],
  utensils: ['M7 3.5v17', 'M4.5 3.5V8a2.5 2.5 0 0 0 5 0V3.5', 'M17 20.5v-17c-2 1-3.5 3.5-3.5 7h3.5'],
  tag: ['M3.5 12V4.5H11l9 9-7.5 7.5Z', 'M7.5 8.5h.01'],
  hold: ['M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17Z', 'M10 9v6', 'M14 9v6'],
  cash: ['M3 7h18v10H3Z', 'M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z', 'M6 10v4', 'M18 10v4'],
  flame: ['M12 20.5c3.3 0 5.5-2.3 5.5-5.4 0-3.3-2.4-5.4-3.4-8.6-1.6 1.4-2.1 3-2.1 4.5-1-.6-1.8-1.8-2-3.2C8 9.4 6.5 11.7 6.5 15.1c0 3.1 2.2 5.4 5.5 5.4Z'],
  volume: ['M4 9.5h3.5L12 5.5v13l-4.5-4H4Z', 'M15.5 9a4 4 0 0 1 0 6', 'M18 6.5a7.5 7.5 0 0 1 0 11']
};

export const ICON_NAMES = Object.keys(P);

export function icon(name, { size = 20, label = null, className = '' } = {}) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('class', `icon ${className}`.trim());
  if (label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
  } else {
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
  }
  for (const d of P[name] || P.info) {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

/** Brand mark: a cup wearing a paw print, with two animated steam curls. */
export function brandMark({ size = 44, animated = true } = {}) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('class', `brand-mark${animated ? ' is-animated' : ''}`);
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
    return el;
  };
  add('path', { class: 'steam steam-a', d: 'M24 6c-3 3 3 5 0 9', fill: 'none', stroke: '#A8B99C', 'stroke-width': '3', 'stroke-linecap': 'round' });
  add('path', { class: 'steam steam-b', d: 'M34 4c-3 3 3 5 0 9', fill: 'none', stroke: '#F2BAA2', 'stroke-width': '3', 'stroke-linecap': 'round' });
  add('path', { d: 'M48 30h3a7 7 0 0 1 0 14h-5', fill: 'none', stroke: '#47352D', 'stroke-width': '4', 'stroke-linecap': 'round' });
  add('path', { d: 'M10 22h40v16a18 18 0 0 1-18 18h-4a18 18 0 0 1-18-18Z', fill: '#F5D98D', stroke: '#47352D', 'stroke-width': '4', 'stroke-linejoin': 'round' });
  add('ellipse', { cx: '30', cy: '43', rx: '6', ry: '5', fill: '#47352D' });
  add('ellipse', { cx: '21.5', cy: '35', rx: '2.6', ry: '3.2', fill: '#47352D' });
  add('ellipse', { cx: '27', cy: '31', rx: '2.6', ry: '3.2', fill: '#47352D' });
  add('ellipse', { cx: '33', cy: '31', rx: '2.6', ry: '3.2', fill: '#47352D' });
  add('ellipse', { cx: '38.5', cy: '35', rx: '2.6', ry: '3.2', fill: '#47352D' });
  return svg;
}

/**
 * Small illustrated scenes for empty states. `kind`: pup | cat | controller | cup | calendar | inbox
 * Hand-built from primitives, palette-tinted; animation classes respect reduced motion via CSS.
 */
export function illustration(kind = 'pup', { size = 132 } = {}) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 160 120');
  svg.setAttribute('width', size);
  svg.setAttribute('height', Math.round(size * 0.75));
  svg.setAttribute('class', `illus illus-${kind}`);
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs, parent = svg) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    parent.appendChild(el);
    return el;
  };
  const ink = '#47352D';
  add('ellipse', { cx: '80', cy: '108', rx: '56', ry: '7', fill: '#EDE4D3' });
  if (kind === 'pup') {
    const tail = add('g', { class: 'wag' });
    add('path', { d: 'M108 70c12-4 16-16 12-24', fill: 'none', stroke: ink, 'stroke-width': '5', 'stroke-linecap': 'round' }, tail);
    add('path', { d: 'M46 104V78c0-14 12-22 30-22s32 6 32 22v26', fill: '#F2BAA2', stroke: ink, 'stroke-width': '4', 'stroke-linejoin': 'round' });
    add('circle', { cx: '56', cy: '50', r: '24', fill: '#F2BAA2', stroke: ink, 'stroke-width': '4' });
    add('path', { d: 'M36 36c-8 4-10 18-4 24 4-6 8-12 10-18', fill: '#47352D' });
    add('path', { d: 'M74 34c8 2 12 16 8 24-5-5-9-11-12-17', fill: '#47352D' });
    add('circle', { cx: '48', cy: '50', r: '3', fill: ink });
    add('circle', { cx: '64', cy: '50', r: '3', fill: ink });
    add('ellipse', { cx: '56', cy: '60', rx: '5', ry: '3.5', fill: ink });
    add('path', { d: 'M52 66c2 3 6 3 8 0', fill: 'none', stroke: ink, 'stroke-width': '2.5', 'stroke-linecap': 'round' });
  } else if (kind === 'controller') {
    const g = add('g', { class: 'bob' });
    add('path', { d: 'M52 44h56a20 20 0 0 1 19.6 24l-3.4 17a10 10 0 0 1-17 5L98 80H62l-9.2 10a10 10 0 0 1-17-5l-3.4-17A20 20 0 0 1 52 44Z', fill: '#C2B4DF', stroke: ink, 'stroke-width': '4', 'stroke-linejoin': 'round' }, g);
    add('path', { d: 'M56 56v16M48 64h16', stroke: ink, 'stroke-width': '4', 'stroke-linecap': 'round' }, g);
    add('circle', { cx: '104', cy: '58', r: '4', fill: '#F2BAA2', stroke: ink, 'stroke-width': '2' }, g);
    add('circle', { cx: '114', cy: '68', r: '4', fill: '#A8B99C', stroke: ink, 'stroke-width': '2' }, g);
    for (const [x, y, c] of [[30, 26, '#F5D98D'], [130, 22, '#F2BAA2'], [138, 50, '#A8B99C']]) {
      add('path', { class: 'twinkle', d: `M${x} ${y - 6}h2v4h4v2h-4v4h-2v-4h-4v-2h4Z`, fill: c });
    }
  } else if (kind === 'cup') {
    add('path', { class: 'steam steam-a', d: 'M68 18c-5 5 5 9 0 15', fill: 'none', stroke: '#A8B99C', 'stroke-width': '4', 'stroke-linecap': 'round' });
    add('path', { class: 'steam steam-b', d: 'M86 14c-5 5 5 9 0 15', fill: 'none', stroke: '#F2BAA2', 'stroke-width': '4', 'stroke-linecap': 'round' });
    add('path', { d: 'M110 56h5a12 12 0 0 1 0 24h-8', fill: 'none', stroke: ink, 'stroke-width': '5', 'stroke-linecap': 'round' });
    add('path', { d: 'M42 44h70v28a32 32 0 0 1-32 32h-6a32 32 0 0 1-32-32Z', fill: '#FAF6ED', stroke: ink, 'stroke-width': '4', 'stroke-linejoin': 'round' });
    add('path', { d: 'M46 52h62', stroke: '#F5D98D', 'stroke-width': '8' });
  } else if (kind === 'calendar') {
    add('rect', { x: '40', y: '28', width: '80', height: '72', rx: '8', fill: '#FFFFFF', stroke: ink, 'stroke-width': '4' });
    add('path', { d: 'M40 46h80', stroke: ink, 'stroke-width': '4' });
    add('path', { d: 'M58 20v16M102 20v16', stroke: ink, 'stroke-width': '4', 'stroke-linecap': 'round' });
    add('circle', { cx: '80', cy: '72', r: '12', fill: '#A8B99C' });
    add('path', { d: 'm74 72 4 4 8-8', fill: 'none', stroke: ink, 'stroke-width': '3', 'stroke-linecap': 'round' });
  } else if (kind === 'cat') {
    add('path', { class: 'wag', d: 'M104 98c18 0 22-18 10-26', fill: 'none', stroke: ink, 'stroke-width': '5', 'stroke-linecap': 'round' });
    add('path', { d: 'M54 104c0-24 10-40 26-40s26 16 26 40Z', fill: '#C2B4DF', stroke: ink, 'stroke-width': '4', 'stroke-linejoin': 'round' });
    add('path', { d: 'M58 40l4-18 12 12h12l12-12 4 18c4 6 4 20-8 26H66c-12-6-12-20-8-26Z', fill: '#C2B4DF', stroke: ink, 'stroke-width': '4', 'stroke-linejoin': 'round' });
    add('path', { d: 'M68 46c2 2 4 2 6 0M86 46c2 2 4 2 6 0', fill: 'none', stroke: ink, 'stroke-width': '3', 'stroke-linecap': 'round' });
    add('path', { d: 'M78 54h4l-2 2.5Z', fill: ink });
  } else {
    add('rect', { x: '36', y: '36', width: '88', height: '62', rx: '10', fill: '#FFFFFF', stroke: ink, 'stroke-width': '4' });
    add('path', { d: 'M36 70h24l6 10h28l6-10h24', fill: 'none', stroke: ink, 'stroke-width': '4', 'stroke-linejoin': 'round' });
    add('path', { class: 'twinkle', d: 'M80 14v12M68 20l4 6M92 20l-4 6', stroke: '#F2BAA2', 'stroke-width': '4', 'stroke-linecap': 'round' });
  }
  return svg;
}
