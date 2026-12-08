/**
 * Billing, POS, kitchen & inventory acceptance tests (Developer 2, FR-8–10).
 * Runs on the separate `cups_pups_test` database; every suite starts freshly seeded.
 */
import { suite, test, assert, assertEqual, assertRejects } from './harness.js';
import * as db from '../shared/db.js';
import { uid } from '../shared/utils.js';
import {
  computeBill, validateDiscount, validateTenders, normalizeLine, saveOrder, sendToKitchen, checkout, cancelOrder,
  placeWebsiteOrder, setTicketStatus, moveOrderTable, releaseTable, tableStates, refundInvoice, setBillRequested, invoiceDepartmentSplit
} from '../shared/orders.js';
import { createBillingHandoff, settleOrder, gamingBalance } from '../shared/transactions.js';
import { lookupMembership, quickAddCustomer } from '../shared/identity.js';
import { auth as billingAuth } from '../billing/js/services/auth.js';
import { createAuth } from '../shared/auth.js';
import { KITCHEN_ROLES } from '../shared/config.js';
import { saveMenuItem, setArchived, saveBillingSettings, saveTable } from '../billing/js/services/catalog.js';
import { recordStock, saveItem } from '../billing/js/services/inventory.js';
import { newCart, cartFromOrder, loadCart, persistCart, flushCart } from '../billing/js/services/cart.js';
import { computeReport, toCSV, loadReportData } from '../billing/js/services/reports.js';
import { simulateSync, exportQueue } from '../billing/js/services/sync.js';

const owner = { id: 'usr_owner', role: 'owner', name: 'Meera Kapoor' };
const cashier = { id: 'usr_cashier', role: 'cashier', name: 'Sameer Joshi' };
const kitchenUser = { id: 'usr_kitchen', role: 'kitchen', name: 'Farah Qureshi' };
const H = 3600;

const menuLine = (id, name, category, price, qty = 1, extra = {}) => ({ lineId: uid('ln'), itemType: 'menuItem', refId: id, name, category, qty, basePaise: price, modifiers: [], note: '', kitchen: true, ...extra });
const capp = (qty = 1) => menuLine('mnu_capp', 'Cappuccino', 'coffee', 18000, qty);
const fries = (qty = 1) => menuLine('mnu_fries', 'Masala fries', 'snacks', 15000, qty);
const qty = async (id) => (await db.get('inventoryItems', id)).quantity;
const range = () => ({ from: new Date(Date.now() - 400 * 864e5), to: new Date(Date.now() + 864e5) });

/* ---------------------------------------------------------------- */
suite('Billing · money, tax & tenders');

test('bill maths: percent discount → tax on discounted amount → rupee round-off (integer paise)', () => {
  const lines = [normalizeLine(capp(2)), normalizeLine(fries(1))];
  const b = computeBill(lines, { discount: { type: 'percent', value: 10 }, taxBps: 500, roundOff: true });
  assertEqual(b.subtotalPaise, 51000, 'subtotal');
  assertEqual(b.discountPaise, 5100, 'discount');
  assertEqual(b.taxablePaise, 45900, 'taxable');
  assertEqual(b.taxPaise, 2295, 'tax 5% half-up');
  assertEqual(b.roundOffPaise, 5, 'round-off to nearest rupee');
  assertEqual(b.totalPaise, 48200, 'total');
  const noRound = computeBill(lines, { discount: { type: 'amount', value: 1234 }, taxBps: 500, roundOff: false });
  assertEqual(noRound.totalPaise, 51000 - 1234 + Math.round((51000 - 1234) * 0.05), 'amount discount, no round-off');
  assert(Number.isInteger(noRound.totalPaise), 'integer paise');
});

test('modifiers add to the unit price; invalid quantities are refused', async () => {
  const l = normalizeLine({ ...capp(3), modifiers: [{ id: 'mod_oat', name: 'Oat milk', pricePaise: 4000 }] });
  assertEqual(l.unitPaise, 22000, 'unit with modifier');
  assertEqual(l.totalPaise, 66000, 'line total');
  let threw = false; try { normalizeLine(capp(0)); } catch { threw = true; }
  assert(threw, 'qty 0 refused');
  threw = false; try { normalizeLine(capp(100)); } catch { threw = true; }
  assert(threw, 'qty 100 refused');
});

test('discount validation: percent 0–100 (2 dp), amount ≤ subtotal', () => {
  const bad = [[{ type: 'percent', value: 101 }, 1000], [{ type: 'percent', value: 12.345 }, 1000], [{ type: 'amount', value: 5000 }, 4000], [{ type: 'amount', value: 10.5 }, 4000], [{ type: 'bogus', value: 5 }, 4000]];
  for (const [d, sub] of bad) { let threw = false; try { validateDiscount(d, sub); } catch { threw = true; } assert(threw, `should refuse ${JSON.stringify(d)}`); }
  assertEqual(validateDiscount({ type: 'percent', value: 12.5, reason: 'Staff' }, 1000).value, 12.5, 'valid percent');
  assertEqual(validateDiscount(null, 1000), null, 'no discount');
});

test('tenders: cash change, split, non-cash over-payment and short payment refused', () => {
  const cash = validateTenders(48200, [{ method: 'cash', amountPaise: 50000 }]);
  assertEqual(cash.changePaise, 1800, 'change');
  assertEqual(cash.applied[0].amountPaise, 48200, 'cash applied = total');
  const split = validateTenders(12000, [{ method: 'upi', amountPaise: 10000 }, { method: 'cash', amountPaise: 5000 }]);
  assertEqual(split.changePaise, 3000, 'change from cash part');
  assertEqual(split.applied.map((a) => a.amountPaise), [10000, 2000], 'applied amounts');
  for (const bad of [[{ method: 'upi', amountPaise: 13000 }], [{ method: 'card', amountPaise: 11000 }], [{ method: 'cash', amountPaise: 0 }], [{ method: 'cheque', amountPaise: 12000 }], []]) {
    let threw = false; try { validateTenders(12000, bad); } catch (e) { threw = e.code === 'payment'; }
    assert(threw, `should refuse ${JSON.stringify(bad)}`);
  }
  assertEqual(validateTenders(5000, [{ method: 'card', amountPaise: 'full' }]).applied[0].amountPaise, 5000, 'full shorthand');
});

/* ---------------------------------------------------------------- */
suite('Billing · checkout');

test('cash checkout writes order, invoice, payment, recipe stock movements and sync entries atomically', async () => {
  const beans = await qty('inv_beans'); const milk = await qty('inv_milk');
  const cart = newCart({ lines: [capp(2), fries(1)] });
  const res = await checkout({ cart, tenders: [{ method: 'cash', amountPaise: 60000 }], actor: cashier });
  assertEqual(res.order.status, 'paid', 'order paid');
  assertEqual(res.invoice.totalPaise, 53600, 'total 510 + 5% = 535.50 → rounded to ₹536');
  assertEqual(res.changePaise, 6400, 'change');
  const pays = await db.getAllByIndex('payments', 'invoiceId', res.invoice.id);
  assertEqual(pays.length, 1, 'one payment');
  assertEqual(pays[0].simulated, false, 'cash is not simulated');
  assertEqual(await qty('inv_beans'), beans - 36, 'beans deducted 2×18 g');
  assertEqual(await qty('inv_milk'), milk - 300, 'milk deducted 2×150 ml');
  const moves = (await db.getAll('stockMovements')).filter((m) => m.refId === res.invoice.id);
  assertEqual(moves.length, 2, 'two sale movements');
  assert(moves.every((m) => m.type === 'sale' && m.delta < 0), 'sale movements negative');
  const q = (await db.getAll('syncQueue')).filter((x) => x.type === 'outbound' && (x.entityId === res.invoice.id || x.entityId === res.order.id));
  assert(q.length >= 2 && q.every((x) => x.status === 'pending'), 'sync entries pending');
  assert(res.ticket && res.ticket.items.length === 2, 'counter order goes to the kitchen on payment');
});

test('double-tapped Charge (concurrent calls, same cart) bills exactly once', async () => {
  const cart = newCart({ lines: [capp(1)] });
  const tenders = [{ method: 'cash', amountPaise: 'full' }];
  const [a, b] = await Promise.all([checkout({ cart, tenders, actor: cashier }), checkout({ cart, tenders, actor: cashier })]);
  assertEqual(a.order.id, b.order.id, 'same order');
  assert(a.alreadyPaid !== b.alreadyPaid, 'second call reports alreadyPaid');
  const invoices = await db.getAllByIndex('invoices', 'orderId', a.order.id);
  assertEqual(invoices.length, 1, 'one invoice');
  assertEqual((await db.getAllByIndex('payments', 'invoiceId', invoices[0].id)).length, 1, 'one payment');
  const again = await checkout({ orderId: a.order.id, tenders, actor: cashier });
  assert(again.alreadyPaid, 'paying a paid order is a no-op');
});

test('invalid payment writes nothing (no order, no stock change)', async () => {
  const beans = await qty('inv_beans');
  const cart = newCart({ lines: [capp(1)] });
  await assertRejects(checkout({ cart, tenders: [{ method: 'cash', amountPaise: 1000 }], actor: cashier }), 'payment');
  await assertRejects(checkout({ cart, tenders: [{ method: 'upi', amountPaise: 99999 }], actor: cashier }), 'payment');
  assertEqual(await db.getOneByIndex('orders', 'idempotencyKey', `pos:${cart.key}`), undefined, 'no order saved');
  assertEqual(await qty('inv_beans'), beans, 'stock untouched');
});

test('insufficient stock blocks checkout and leaves stock unchanged; never negative', async () => {
  await recordStock({ itemId: 'inv_avocado', kind: 'adjustment', countedQty: '1', reason: 'Test count' }, owner);
  const cart = newCart({ lines: [menuLine('mnu_avo', 'Avocado toast', 'sandwiches', 32000, 2)] });
  const err = await assertRejects(checkout({ cart, tenders: [{ method: 'cash', amountPaise: 'full' }], actor: cashier }), 'insufficient_stock');
  assert(err.details?.[0]?.includes('Avocado'), 'details name the item');
  assertEqual(await qty('inv_avocado'), 1, 'stock unchanged');
  await assertRejects(recordStock({ itemId: 'inv_avocado', kind: 'outward', qty: '5', reason: 'Too many' }, owner), 'insufficient_stock');
});

test('held cart survives a refresh; held order resumes and is charged once', async () => {
  const user = { id: 'usr_test_cart' };
  const cart = newCart({ lines: [capp(1), fries(2)], note: 'test' });
  persistCart(user, cart);
  await flushCart();
  const back = await loadCart(user);
  assertEqual(back.lines.length, 2, 'cart restored after "refresh"');
  assertEqual(back.key, cart.key, 'same idempotency key');
  const held = await saveOrder({ ...back, held: true, heldLabel: 'Riya' }, cashier);
  assert(held.held && held.status === 'open', 'held order saved');
  const resumed = cartFromOrder(held);
  resumed.lines[1].qty = 3;
  const res = await checkout({ cart: resumed, tenders: [{ method: 'cash', amountPaise: 'full' }], actor: cashier });
  assertEqual(res.order.id, held.id, 'same order paid');
  assertEqual(res.order.lines[1].qty, 3, 'edit applied');
  assertEqual(res.order.held, false, 'no longer held');
});

test('stale edits are refused (conflict), paid orders cannot be cancelled, cancel needs a reason', async () => {
  const o = await saveOrder(newCart({ lines: [fries(1)] }), cashier);
  const tabA = cartFromOrder(o); const tabB = cartFromOrder(o);
  tabA.lines[0].qty = 2;
  await saveOrder(tabA, cashier);
  tabB.lines[0].qty = 5;
  await assertRejects(saveOrder(tabB, cashier), 'conflict');
  await assertRejects(cancelOrder({ orderId: o.id, reason: '', actor: cashier }), 'validation');
  const c = await cancelOrder({ orderId: o.id, reason: 'Guest left', actor: cashier });
  assertEqual(c.status, 'cancelled', 'cancelled');
  await assertRejects(checkout({ orderId: o.id, tenders: [{ method: 'cash', amountPaise: 'full' }], actor: cashier }), 'cancelled');
  const paid = await checkout({ cart: newCart({ lines: [fries(1)] }), tenders: [{ method: 'cash', amountPaise: 'full' }], actor: cashier });
  await assertRejects(cancelOrder({ orderId: paid.order.id, reason: 'oops', actor: cashier }), 'already_paid');
});

/* ---------------------------------------------------------------- */
suite('Billing · tables & kitchen');

test('dine-in order → KOT; extra items create a new ticket only for new quantities', async () => {
  const { order, ticket } = await sendToKitchen({ cart: newCart({ channel: 'dine_in', tableId: 'tbl_1', lines: [capp(2)] }), actor: cashier });
  assertEqual(ticket.items[0].qty, 2, 'first KOT has 2');
  const snap = await db.snapshot(['tables', 'orders', 'kitchenTickets']);
  assertEqual(tableStates(snap.tables, snap.orders, snap.kitchenTickets).get('tbl_1').status, 'order_pending', 'table shows order pending');
  const cart = cartFromOrder(order);
  cart.lines[0].qty = 3;
  cart.lines.push(fries(1));
  const second = await sendToKitchen({ cart, actor: cashier });
  assertEqual(second.ticket.items.map((i) => `${i.qty}×${i.name}`), ['1×Cappuccino', '1×Masala fries'], 'only the new quantities');
  const locked = cartFromOrder(second.order);
  locked.lines[0].qty = 1;
  await assertRejects(saveOrder(locked, cashier), 'sent_locked');
  await assertRejects(saveOrder(newCart({ channel: 'dine_in', tableId: 'tbl_1', lines: [fries(1)] }), cashier), 'table_busy');
});

test('kitchen flow, invalid transitions, cancel reason, and table status derivation', async () => {
  const { order, ticket } = await sendToKitchen({ cart: newCart({ channel: 'dine_in', tableId: 'tbl_4', lines: [capp(1)] }), actor: cashier });
  await assertRejects(setTicketStatus({ ticketId: ticket.id, status: 'ready', actor: kitchenUser }), 'invalid_transition');
  const state = async () => { const s = await db.snapshot(['tables', 'orders', 'kitchenTickets']); return tableStates(s.tables, s.orders, s.kitchenTickets).get('tbl_4').status; };
  await setTicketStatus({ ticketId: ticket.id, status: 'accepted', actor: kitchenUser });
  assertEqual(await state(), 'preparing', 'accepted counts as preparing');
  await setTicketStatus({ ticketId: ticket.id, status: 'preparing', actor: kitchenUser });
  await setTicketStatus({ ticketId: ticket.id, status: 'ready', actor: kitchenUser });
  assertEqual(await state(), 'ready', 'ready wins');
  const again = await setTicketStatus({ ticketId: ticket.id, status: 'ready', actor: kitchenUser });
  assert(again.unchanged, 'repeat is a no-op (two screens)');
  await setTicketStatus({ ticketId: ticket.id, status: 'served', actor: kitchenUser });
  assertEqual(await state(), 'occupied', 'served, unpaid → occupied');
  await setBillRequested({ orderId: order.id, actor: cashier });
  assertEqual(await state(), 'bill_pending', 'bill requested');
  await checkout({ orderId: order.id, tenders: [{ method: 'card', amountPaise: 'full' }], actor: cashier });
  assertEqual(await state(), 'available', 'paid + all served → table released');
  // cancel unlocks quantities
  const t2 = await sendToKitchen({ cart: newCart({ channel: 'dine_in', tableId: 'tbl_6', lines: [fries(2)] }), actor: cashier });
  await assertRejects(setTicketStatus({ ticketId: t2.ticket.id, status: 'cancelled', actor: kitchenUser, reason: '' }), 'validation');
  await setTicketStatus({ ticketId: t2.ticket.id, status: 'cancelled', actor: kitchenUser, reason: 'Out of potatoes' });
  const o2 = await db.get('orders', t2.order.id);
  assertEqual(o2.lines[0].sentQty, 0, 'cancelled quantities can be removed again');
});

test('move an unpaid order to a free table (tickets follow); busy table refused; release after payment', async () => {
  const { order, ticket } = await sendToKitchen({ cart: newCart({ channel: 'dine_in', tableId: 'tbl_8', lines: [capp(1)] }), actor: cashier });
  await assertRejects(moveOrderTable({ orderId: order.id, tableId: 'tbl_2', actor: cashier }), 'table_busy');
  await moveOrderTable({ orderId: order.id, tableId: 'tbl_4', actor: cashier });
  assertEqual((await db.get('kitchenTickets', ticket.id)).tableId, 'tbl_4', 'ticket moved');
  await checkout({ orderId: order.id, tenders: [{ method: 'cash', amountPaise: 'full' }], actor: cashier });
  const s = await db.snapshot(['tables', 'orders', 'kitchenTickets']);
  assertEqual(tableStates(s.tables, s.orders, s.kitchenTickets).get('tbl_4').status, 'order_pending', 'paid but ticket not served → still held');
  await releaseTable({ tableId: 'tbl_4', actor: cashier });
  const s2 = await db.snapshot(['tables', 'orders', 'kitchenTickets']);
  assertEqual(tableStates(s2.tables, s2.orders, s2.kitchenTickets).get('tbl_4').status, 'available', 'released');
  await assertRejects(releaseTable({ tableId: 'tbl_2', actor: cashier }), 'table_busy');
});

test('guest QR order: prices from the database, idempotent resubmit, add-on ticket, invalid table & sold-out refused', async () => {
  const key = uid('qr');
  const r1 = await placeWebsiteOrder({ tableCode: 'tbl-004', clientKey: key, guestName: 'Ishaan', items: [{ menuItemId: 'mnu_capp', qty: 2, modifierIds: ['mod_oat', 'mod_not_allowed'] }] });
  assertEqual(r1.order.channel, 'qr', 'qr channel');
  assertEqual(r1.order.lines[0].unitPaise, 18000 + 4000, 'price from DB + allowed modifier only');
  assert(r1.ticket && r1.ticket.items[0].qty === 2, 'KOT created');
  const dup = await placeWebsiteOrder({ tableCode: 'TBL-004', clientKey: key, items: [{ menuItemId: 'mnu_capp', qty: 2 }] });
  assert(dup.duplicate, 'resubmit detected');
  assertEqual((await db.getAllByIndex('kitchenTickets', 'orderId', r1.order.id)).length, 1, 'no second ticket');
  const r2 = await placeWebsiteOrder({ tableCode: 'TBL-004', clientKey: uid('qr'), items: [{ menuItemId: 'mnu_fries', qty: 1 }] });
  assertEqual(r2.order.id, r1.order.id, 'appended to the open table order');
  assertEqual(r2.ticket.items.map((i) => i.name), ['Masala fries'], 'add-on ticket has only the new item');
  await assertRejects(placeWebsiteOrder({ tableCode: 'TBL-999', clientKey: uid('qr'), items: [{ menuItemId: 'mnu_capp', qty: 1 }] }), 'invalid_table');
  await assertRejects(placeWebsiteOrder({ tableCode: 'TBL-001', clientKey: uid('qr'), items: [{ menuItemId: 'mnu_pasta', qty: 1 }] }), 'unavailable');
  // the cashier can edit the QR order without losing its table
  const edit = cartFromOrder(await db.get('orders', r1.order.id));
  edit.lines.push(menuLine('mnu_esp', 'Espresso', 'coffee', 12000, 1));
  const saved = await saveOrder(edit, cashier);
  assertEqual(saved.tableId, 'tbl_4', 'table kept after POS edit');
});

/* ---------------------------------------------------------------- */
suite('Billing · menu, stock & refunds');

test('menu CRUD with validation; archive hides from sale; settings and tables save', async () => {
  await assertRejects(saveMenuItem({ name: 'Free thing', category: 'coffee', price: '0' }, owner), 'validation');
  await assertRejects(saveMenuItem({ name: 'Espresso', category: 'coffee', price: '100' }, owner), 'validation');
  await assertRejects(saveMenuItem({ name: 'Ghost', category: 'coffee', price: '100', recipe: [{ itemId: 'inv_nope', qty: 1 }] }, owner), 'validation');
  const m = await saveMenuItem({ name: 'Rose latte', category: 'specials', price: '260', recipe: [{ itemId: 'inv_milk', qty: 200 }] }, owner);
  assertEqual(m.pricePaise, 26000, 'price in paise');
  const edited = await saveMenuItem({ id: m.id, name: 'Rose latte', category: 'specials', price: '275.50', recipe: m.recipe }, owner);
  assertEqual(edited.pricePaise, 27550, 'edited price');
  await setArchived(m.id, true, owner);
  const arch = await db.get('menuItems', m.id);
  assert(arch.archived && !arch.available, 'archived and unavailable');
  await assertRejects(placeWebsiteOrder({ tableCode: 'TBL-001', clientKey: uid('qr'), items: [{ menuItemId: m.id, qty: 1 }] }), 'unavailable');
  await saveBillingSettings({ taxBps: 1200 }, owner);
  const b = await checkout({ cart: newCart({ lines: [fries(1)] }), tenders: [{ method: 'cash', amountPaise: 'full' }], actor: cashier });
  assertEqual(b.invoice.taxPaise, 1800, 'new tax rate applied');
  const t = await saveTable({ name: 'Garden 1', seats: 6, zone: 'Garden' }, owner);
  assertEqual(t.code, 'TBL-009', 'next permanent code');
  await assertRejects(saveTable({ id: 'tbl_2', name: 'Table 02', seats: 2, active: false }, owner), 'table_busy');
});

test('stock: inward, wastage (reason required), adjustment diff; ledger balances match', async () => {
  const before = await qty('inv_milk');
  await recordStock({ itemId: 'inv_milk', kind: 'inward', qty: '5000', unitCost: '0.07', supplier: 'Test Dairy (fictional)' }, owner);
  await assertRejects(recordStock({ itemId: 'inv_milk', kind: 'wastage', qty: '100', reason: '' }, owner), 'validation');
  await recordStock({ itemId: 'inv_milk', kind: 'wastage', qty: '200', reason: 'Spilt' }, owner);
  const { movement } = await recordStock({ itemId: 'inv_milk', kind: 'adjustment', countedQty: String(before + 4700), reason: 'Count' }, owner);
  assertEqual(movement.delta, -100, 'adjustment records the difference');
  assertEqual(await qty('inv_milk'), before + 4700, 'final quantity');
  const ledger = (await db.getAllByIndex('stockMovements', 'itemId', 'inv_milk')).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  assertEqual(ledger[ledger.length - 1].balanceAfter, before + 4700, 'ledger balance');
  const item = await saveItem({ name: 'Test syrup', sku: 'tst-syr', category: 'ingredients', unit: 'ml', reorderLevel: '100', openingQty: '500' }, owner);
  assertEqual(item.quantity, 500, 'opening stock via movement');
  await assertRejects(saveItem({ name: 'Dup', sku: 'TST-SYR', category: 'ingredients', unit: 'ml', reorderLevel: '0' }, owner), 'validation');
});

test('refund = reversal: negative payments, optional restock, idempotent, owner/manager only', async () => {
  const beans = await qty('inv_beans');
  const sale = await checkout({ cart: newCart({ lines: [capp(1)] }), tenders: [{ method: 'upi', amountPaise: 'full' }], actor: cashier });
  assertEqual(await qty('inv_beans'), beans - 18, 'deducted');
  await assertRejects(refundInvoice({ invoiceId: sale.invoice.id, reason: 'x', actor: cashier }), 'forbidden');
  const r = await refundInvoice({ invoiceId: sale.invoice.id, reason: 'Wrong drink', actor: owner, restock: true });
  assertEqual(r.invoice.status, 'refunded', 'invoice kept, marked refunded');
  assertEqual(r.refunds[0].amountPaise, -sale.invoice.totalPaise, 'negative payment');
  assertEqual(await qty('inv_beans'), beans, 'restocked by reversal movements');
  const again = await refundInvoice({ invoiceId: sale.invoice.id, reason: 'again', actor: owner });
  assert(again.alreadyRefunded, 'second refund is a no-op');
  assertEqual((await db.getAllByIndex('payments', 'invoiceId', sale.invoice.id)).length, 2, 'original + one refund');
  const sale2 = await checkout({ cart: newCart({ lines: [capp(1)] }), tenders: [{ method: 'cash', amountPaise: 'full' }], actor: cashier });
  await refundInvoice({ invoiceId: sale2.invoice.id, reason: 'Spilled', actor: owner, restock: false });
  assertEqual(await qty('inv_beans'), beans - 18, 'no restock when wasted');
});

/* ---------------------------------------------------------------- */
suite('Billing · CRM handoffs & entitlements');

test('gaming hours sold at the POS credit the pass once; refund reverses unused hours', async () => {
  const m0 = await db.get('memberships', 'mem_02');
  const cart = newCart({ customerId: m0.customerId, membershipId: m0.id, lines: [{ lineId: uid('ln'), itemType: 'gamingPackage', refId: 'pkg_5h', name: 'Weekend Warrior', qty: 1, basePaise: 109900, kitchen: false, meta: { membershipId: m0.id, seconds: 5 * H } }] });
  await assertRejects(saveOrder(newCart({ lines: [{ ...cart.lines[0], meta: {} }] }), cashier), 'validation');
  const [a, b] = await Promise.all([checkout({ cart, tenders: [{ method: 'cash', amountPaise: 'full' }], actor: cashier }), checkout({ cart, tenders: [{ method: 'cash', amountPaise: 'full' }], actor: cashier })]);
  const m1 = await db.get('memberships', 'mem_02');
  assertEqual(m1.gamingSecondsPurchased, m0.gamingSecondsPurchased + 5 * H, 'credited exactly once');
  assertEqual(invoiceDepartmentSplit(a.invoice).gaming, a.invoice.totalPaise, 'gaming department');
  assert(a.alreadyPaid || b.alreadyPaid, 'one of the taps was a no-op');
  await refundInvoice({ invoiceId: a.invoice.id, reason: 'Changed mind', actor: owner });
  assertEqual((await db.get('memberships', 'mem_02')).gamingSecondsPurchased, m0.gamingSecondsPurchased, 'hours reversed');
});

test('new pass sold at the POS creates one membership for the chosen customer', async () => {
  const c = await quickAddCustomer({ name: 'Test Pass Buyer', phone: '9812300001' }, cashier);
  const cart = newCart({ customerId: c.id, lines: [{ lineId: uid('ln'), itemType: 'membership', refId: 'cozy', name: 'Cozy Club pass (new)', qty: 1, basePaise: 99900, kitchen: false, meta: { mode: 'new', typeKey: 'cozy' } }] });
  await assertRejects(saveOrder({ ...cart, customerId: null }, cashier), 'validation');
  const res = await checkout({ cart, tenders: [{ method: 'card', amountPaise: 'full' }], actor: cashier });
  const code = res.invoice.lines[0].meta.code;
  const look = await lookupMembership(code);
  assertEqual(look.status, 'ok', 'pass active');
  assertEqual(look.customer.id, c.id, 'right customer');
  await checkout({ cart, tenders: [{ method: 'card', amountPaise: 'full' }], actor: cashier });
  assertEqual((await db.getAllByIndex('memberships', 'customerId', c.id)).length, 1, 'still one pass');
  await assertRejects(quickAddCustomer({ name: 'Someone Else', phone: '9812300001' }, cashier), 'duplicate');
});

test('CRM grooming handoff is charged at the till; handoff marked processed; CRM settle stand-in still idempotent', async () => {
  const { order } = await createBillingHandoff({ kind: 'grooming', customerId: 'cus_03', idempotencyKey: `test:groom:${uid()}`, lines: [{ itemType: 'groomingService', refId: 'svc_bath', name: 'Bath & blow-dry', qty: 1, unitPaise: 79900 }] });
  const res = await checkout({ orderId: order.id, tenders: [{ method: 'cash', amountPaise: 100000 }], actor: cashier });
  assertEqual(res.invoice.totalPaise, order.totalPaise, 'charged the handoff total');
  assertEqual(invoiceDepartmentSplit(res.invoice).grooming, res.invoice.totalPaise, 'grooming department');
  const q = (await db.getAll('syncQueue')).find((x) => x.type === 'billing_handoff' && x.orderId === order.id);
  assertEqual(q.status, 'processed', 'handoff processed');
  const again = await settleOrder({ orderId: order.id, method: 'upi', actorId: 'usr_owner' });
  assert(again.alreadyPaid, 'CRM stand-in cannot pay twice');
});

/* ---------------------------------------------------------------- */
suite('Billing · reports, sync & roles');

test('reports: no double counting — departments sum to net; payments net to collected; events from website', async () => {
  const sale = await checkout({ cart: newCart({ lines: [capp(1), { lineId: uid('ln'), itemType: 'groomingService', refId: 'svc_nail', name: 'Nail trim', qty: 1, basePaise: 29900, kitchen: false }] }), tenders: [{ method: 'cash', amountPaise: 'full' }], actor: cashier });
  await refundInvoice({ invoiceId: (await checkout({ cart: newCart({ lines: [fries(1)] }), tenders: [{ method: 'upi', amountPaise: 'full' }], actor: cashier })).invoice.id, reason: 'test', actor: owner });
  const data = await loadReportData();
  const r = computeReport(data, range());
  const tillDepts = r.departments.cafe + r.departments.grooming + r.departments.gaming + r.departments.membership;
  assertEqual(tillDepts, r.net, 'departments (excl. events) = billed − refunds');
  assertEqual(r.collected, r.net, 'payments net = sales net');
  const paidRegs = data.eventRegistrations.filter((x) => x.paymentStatus === 'paid' && !x.paymentId).reduce((s, x) => s + x.amountPaise, 0);
  assertEqual(r.departments.events, paidRegs, 'events revenue from paid registrations');
  const split = invoiceDepartmentSplit(sale.invoice);
  assertEqual(split.cafe + split.grooming, sale.invoice.totalPaise, 'mixed bill splits exactly');
  assert(split.grooming > split.cafe, 'proportional split');
});

test('CSV export escapes quotes/commas and neutralises formula cells', () => {
  const csv = toCSV([['a', 'b'], ['=SUM(A1)', 'He said "hi", ok'], ['-12.50', '@x']]);
  assertEqual(csv, 'a,b\r\n\'=SUM(A1),"He said ""hi"", ok"\r\n-12.50,\'@x', 'csv');
});

test('sync queue: entries stay pending when the connection returns; labelled simulation; JSON export fields', async () => {
  await checkout({ cart: newCart({ lines: [fries(1)] }), tenders: [{ method: 'cash', amountPaise: 'full' }], actor: cashier });
  window.dispatchEvent(new Event('online'));
  await new Promise((r) => setTimeout(r, 50));
  const pending = (await db.getAll('syncQueue')).filter((q) => q.type === 'outbound' && q.status === 'pending');
  assert(pending.length > 0, 'still pending after an online event');
  const failed = await simulateSync({ failureRate: 1, actor: owner });
  assertEqual(failed.ok, 0, 'all failed at 100%');
  const f = (await db.getAll('syncQueue')).find((q) => q.status === 'failed');
  assertEqual(f.retryCount, 1, 'retry count');
  assert(/Simulated/.test(f.lastError), 'labelled error');
  const ok = await simulateSync({ failureRate: 0, actor: owner });
  assertEqual(ok.failed, 0, 'retry succeeds');
  const all = (await db.getAll('syncQueue')).filter((q) => q.type === 'outbound');
  assert(all.every((q) => q.status !== 'uploaded'), 'nothing claims to be uploaded');
  assert(all.every((q) => q.status === 'simulated'), 'all simulated');
  const exp = await exportQueue();
  const keys = Object.keys(exp.entries[0]).sort().join(',');
  assertEqual(keys, 'createdAt,entityId,entityType,id,lastError,operation,payload,retryCount,status', 'export fields');
});

test('roles & sessions: billing, kitchen and CRM sign-ins are separate; permissions enforced', async () => {
  await assertRejects(billingAuth.login('crm@cupsandpups.demo', 'demo123'), 'forbidden');
  const u = await billingAuth.login('cashier@cupsandpups.demo', 'demo123');
  assertEqual(u.role, 'cashier', 'cashier signs in');
  assertEqual(await db.get('settings', 'session'), undefined, 'CRM session untouched');
  assert(billingAuth.canWrite(u, 'pos') && !billingAuth.canView(u, 'settings') && !billingAuth.canWrite(u, 'menu'), 'cashier permissions');
  const inv = await db.get('users', 'usr_inventory');
  assert(billingAuth.canWrite(inv, 'inventory') && !billingAuth.canView(inv, 'pos'), 'inventory permissions');
  const k = createAuth({ module: 'Kitchen', sessionId: 'session:kitchen-test', allowedRoles: KITCHEN_ROLES });
  await assertRejects(k.login('inventory@cupsandpups.demo', 'demo123'), 'forbidden');
  assertEqual((await k.login('kitchen@cupsandpups.demo', 'demo123')).role, 'kitchen', 'kitchen signs in');
  assertEqual((await billingAuth.currentUser()).id, 'usr_cashier', 'billing session unaffected by kitchen login');
  const seed = await db.get('settings', 'seedInfo');
  assert((seed.addenda || []).includes('billing-v1'), 'billing seed addendum recorded');
});
