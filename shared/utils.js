/**
 * Cups & Pups — shared utilities. Pure functions plus a safe DOM builder.
 * Untrusted text is ALWAYS inserted with textContent / text nodes, never innerHTML.
 */
import { BRAND } from './config.js';

/* ---------- IDs & time ---------- */

export function uid(prefix = '') {
  let id;
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    id = globalThis.crypto.randomUUID();
  } else {
    const bytes = new Uint8Array(16);
    if (globalThis.crypto && globalThis.crypto.getRandomValues) globalThis.crypto.getRandomValues(bytes);
    else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return prefix ? `${prefix}_${id}` : id;
}

export const nowISO = () => new Date().toISOString();

export function stamp(record, isNew = false) {
  const t = nowISO();
  if (isNew || !record.createdAt) record.createdAt = t;
  record.updatedAt = t;
  return record;
}

export function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

/** Adds calendar months, clamping to the last day (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(date, months) {
  const d = new Date(date);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return d;
}

export function startOfDay(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function endOfDay(date = new Date()) {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}

export function startOfWeek(date = new Date()) {
  const d = startOfDay(date);
  const day = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - day);
  return d;
}

export function isSameDay(a, b) {
  const x = new Date(a); const y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

export function daysBetween(a, b) {
  return Math.round((startOfDay(b) - startOfDay(a)) / 86400000);
}

/** yyyy-mm-dd in local time (for <input type="date">). */
export function toDateInput(date) {
  if (!date) return '';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** yyyy-mm-ddThh:mm in local time (for <input type="datetime-local">). */
export function toDateTimeInput(date) {
  if (!date) return '';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return `${toDateInput(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Parses a local date or datetime input value into an ISO string. */
export function fromLocalInput(value) {
  if (!value) return null;
  const d = value.length <= 10 ? new Date(`${value}T00:00:00`) : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const dtf = (opts) => new Intl.DateTimeFormat(BRAND.locale, opts);
const fmtDate = dtf({ day: 'numeric', month: 'short', year: 'numeric' });
const fmtDateShort = dtf({ day: 'numeric', month: 'short' });
const fmtTime = dtf({ hour: 'numeric', minute: '2-digit' });
const fmtWeekday = dtf({ weekday: 'long', day: 'numeric', month: 'long' });

export const formatDate = (d) => (d ? fmtDate.format(new Date(d)) : '—');
export const formatDateShort = (d) => (d ? fmtDateShort.format(new Date(d)) : '—');
export const formatTime = (d) => (d ? fmtTime.format(new Date(d)) : '—');
export const formatDateTime = (d) => (d ? `${fmtDateShort.format(new Date(d))}, ${fmtTime.format(new Date(d))}` : '—');
export const formatWeekday = (d) => fmtWeekday.format(new Date(d));

export function relativeTime(date, now = Date.now()) {
  if (!date) return '—';
  const diff = new Date(date).getTime() - now;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (abs < 60000) return 'just now';
  if (abs < 3600000) return rtf.format(Math.round(diff / 60000), 'minute');
  if (abs < 86400000) return rtf.format(Math.round(diff / 3600000), 'hour');
  if (abs < 86400000 * 30) return rtf.format(Math.round(diff / 86400000), 'day');
  return formatDate(date);
}

/** Seconds → "2h 05m" or "45m 10s". */
export function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(sec).padStart(2, '0')}s`;
}

/** Seconds → "01:05:09" clock face. */
export function formatClock(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export const hoursLabel = (seconds) => {
  const h = (seconds || 0) / 3600;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
};

/* ---------- Money (integer paise) ---------- */

const moneyFmt = new Intl.NumberFormat(BRAND.locale, { style: 'currency', currency: BRAND.currency, maximumFractionDigits: 0, minimumFractionDigits: 0 });
const moneyFmtPaise = new Intl.NumberFormat(BRAND.locale, { style: 'currency', currency: BRAND.currency, maximumFractionDigits: 2, minimumFractionDigits: 2 });

export function formatMoney(paise) {
  const p = Number.isFinite(paise) ? Math.round(paise) : 0;
  // Whole rupees print without decimals (₹999); otherwise always two places (₹3,000.90).
  return (p % 100 === 0 ? moneyFmt : moneyFmtPaise).format(p / 100);
}

/** "1,250.50" → 125050 paise. Returns NaN for invalid input. */
export function rupeesToPaise(value) {
  if (value === '' || value == null) return NaN;
  const n = Number(String(value).replace(/[,₹\s]/g, ''));
  if (!Number.isFinite(n) || n < 0) return NaN;
  return Math.round(n * 100);
}

export const paiseToRupees = (paise) => (Number.isFinite(paise) ? (paise / 100).toFixed(2).replace(/\.00$/, '') : '');

/* ---------- Normalisation & validation ---------- */

/** Normalises Indian mobile numbers to 10 digits; other lengths keep their digits. */
export function normalizePhone(phone) {
  if (!phone) return '';
  let digits = String(phone).replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

export const normalizeEmail = (email) => (email ? String(email).trim().toLowerCase() : '');

export const isValidPhone = (phone) => /^[6-9]\d{9}$/.test(normalizePhone(phone));
export const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim());

export function formatPhone(phone) {
  const n = normalizePhone(phone);
  if (n.length === 10) return `+91 ${n.slice(0, 5)} ${n.slice(5)}`;
  return phone || '—';
}

export function cleanText(value, max = 2000) {
  return String(value == null ? '' : value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}

export function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0] || '').join('').toUpperCase() || '?';
}

/* ---------- Collections ---------- */

export function groupBy(items, keyFn) {
  const map = new Map();
  for (const item of items) {
    const k = keyFn(item);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(item);
  }
  return map;
}

export const byKey = (items, key = 'id') => new Map(items.map((i) => [i[key], i]));

export function sortBy(items, keyFn, dir = 'asc') {
  const m = dir === 'desc' ? -1 : 1;
  return [...items].sort((a, b) => {
    const x = keyFn(a); const y = keyFn(b);
    if (x < y) return -1 * m;
    if (x > y) return 1 * m;
    return 0;
  });
}

export function debounce(fn, ms = 200) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

export function matchesQuery(record, query, fields) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  const qDigits = q.replace(/\D/g, '');
  return fields.some((f) => {
    const v = String(record[f] == null ? '' : record[f]).toLowerCase();
    if (v.includes(q)) return true;
    return qDigits.length >= 3 && v.replace(/\D/g, '').includes(qDigits);
  });
}

/* ---------- Safe DOM builder ---------- */

/**
 * h('div', { class: 'x', onclick: fn, dataset: { id } }, 'text', childNode, [more])
 * Strings become text nodes (safe). Use `html` only with trusted static markup.
 */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class' || k === 'className') el.className = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; } }
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'text') el.textContent = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'required' || k === 'hidden' || k === 'multiple' || k === 'open') el[k] = Boolean(v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  appendChildren(el, children);
  return el;
}

export function appendChildren(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false || child === true) continue;
    el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function clear(el) {
  while (el && el.firstChild) el.removeChild(el.firstChild);
  return el;
}

export function frag(...children) {
  return appendChildren(document.createDocumentFragment(), children);
}

export const prefersReducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Random 4-char groups from an unambiguous alphabet (no 0/O/1/I). */
export function randomCode(groups = 2, size = 4) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(groups * size);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]);
  const out = [];
  for (let g = 0; g < groups; g++) out.push(chars.slice(g * size, (g + 1) * size).join(''));
  return out.join('-');
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export async function dataURLToBlob(dataURL) {
  const res = await fetch(dataURL);
  return res.blob();
}
