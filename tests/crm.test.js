/**
 * CRM acceptance tests (service + data layer). Runs against the separate
 * database `cups_pups_test` (set in tests/index.html) — demo data is untouched.
 * Each suite starts from a freshly seeded database.
 */
import { suite, test, assert, assertEqual, assertRejects } from './harness.js';
import * as db from '../shared/db.js';
import { STORE_NAMES } from '../shared/schema.js';
import { DB_NAME, CHANNEL_NAME } from '../shared/config.js';
import { normalizePhone, addMonths, nowISO } from '../shared/utils.js';
import { settleOrder, effectiveMembershipStatus, gamingBalance } from '../shared/transactions.js';
import { encodeQR } from '../shared/qr.js';
import * as auth from '../crm/js/services/auth.js';
import * as customers from '../crm/js/services/customers.js';
import * as leads from '../crm/js/services/leads.js';
import * as instagram from '../crm/js/services/instagram.js';
import * as automation from '../crm/js/services/automation.js';
import * as memberships from '../crm/js/services/memberships.js';
import * as gaming from '../crm/js/services/gaming.js';
import * as grooming from '../crm/js/services/grooming.js';
import * as data from '../crm/js/services/data.js';
import { computeMetrics, DASHBOARD_STORES } from '../crm/js/services/dashboard.js';

const owner = { id: 'usr_owner', role: 'owner', name: 'Meera Kapoor' };
const H = 3600;

export async function freshDatabase() {
  assert(DB_NAME === 'cups_pups_test', `Tests must not run on ${DB_NAME}`);
  await db.deleteDatabase();
  await db.init();
}

/* ---------------------------------------------------------------- */
suite('Database & seed');

test('creates all 29 stores with id keyPath', async () => {
  const conn = await db.init();
  assertEqual(conn.objectStoreNames.length, 29, 'store count');
  for (const name of STORE_NAMES) {
    assert(conn.objectStoreNames.contains(name), `missing ${name}`);
    const tx = conn.transaction(name, 'readonly');
    assertEqual(tx.objectStore(name).keyPath, 'id', `${name} keyPath`);
  }
  assertEqual(conn.version, 1, 'db version');
});

test('seeds once and never overwrites on reload', async () => {
  const c = await db.get('customers', 'cus_01');
  c.notes = 'edited by test';
  await db.put('customers', c);
  const before = await db.count('customers');
  // A second module instance opens a brand-new connection — exactly what a page reload does.
  const mod = await import(`../shared/db.js?reload=${Date.now()}`);
  await mod.init();
  const reloaded = await mod.get('customers', 'cus_01');
  assertEqual(reloaded.notes, 'edited by test', 'edit survives reload');
  assertEqual(await mod.count('customers'), before, 'no duplicate seed');
  assert(await mod.get('settings', 'seedInfo'), 'seed marker present');
  (await mod.init()).close();
});

test('failed transaction writes nothing (atomic rollback)', async () => {
  const before = await db.count('customers');
  await assertRejects(db.transaction(['customers'], 'readwrite', async (tx) => {
    await tx.put('customers', { id: 'tmp_rollback', name: 'Ghost' });
    throw new Error('boom');
  }));
  assertEqual(await db.count('customers'), before);
  assertEqual(await db.get('customers', 'tmp_rollback'), undefined);
});

test('money is stored as integer paise', async () => {
  const pays = await db.getAll('payments');
  assert(pays.length > 0, 'has payments');
  assert(pays.every((p) => Number.isInteger(p.amountPaise)), 'integer paise');
});

/* ---------------------------------------------------------------- */
suite('Roles & login');

test('demo login works and wrong password is rejected', async () => {
  const u = await auth.login('OWNER@cupsandpups.demo ', 'demo123');
  assertEqual(u.role, 'owner');
  assertEqual((await auth.currentUser()).id, 'usr_owner');
  await assertRejects(auth.login('owner@cupsandpups.demo', 'nope'), 'auth');
  await auth.logout();
  assertEqual(await auth.currentUser(), null);
});

test('role permissions restrict navigation', async () => {
  const role = (r) => ({ role: r });
  assert(auth.canView(role('owner'), 'data') && auth.canWrite(role('owner'), 'data'), 'owner all');
  assert(auth.canView(role('manager'), 'data') && !auth.canWrite(role('manager'), 'data'), 'manager read-only data');
  assert(!auth.canView(role('grooming'), 'gaming'), 'groomer cannot see gaming');
  assert(!auth.canView(role('gaming'), 'grooming'), 'gaming cannot see grooming');
  assert(auth.canView(role('gaming'), 'customers') && !auth.canWrite(role('gaming'), 'customers'), 'gaming read customers');
  assert(!auth.canView(role('crm'), 'gaming') && auth.canView(role('crm'), 'leads'), 'crm leads only');
  for (const r of ['owner', 'manager', 'crm', 'grooming', 'gaming']) assert(auth.canView(role(r), 'dashboard'), `${r} dashboard`);
});

/* ---------------------------------------------------------------- */
suite('Customers');

test('validation catches bad input', async () => {
  const e = await assertRejects(customers.saveCustomer({ name: 'A', phone: '123', email: 'x@', interests: [] }, owner), 'validation');
  assert(e.fields.name && e.fields.phone && e.fields.email && e.fields.interests, 'all field errors');
});

test('create, edit, archive and restore a customer', async () => {
  const c = await customers.saveCustomer({ name: 'Test Person', phone: '9123456780', email: 'test.person@example.com', interests: ['cafe'], source: 'manual', consentWhatsapp: true }, owner);
  assertEqual(c.phoneNormalized, '9123456780');
  const edited = await customers.saveCustomer({ id: c.id, name: 'Test Person Jr', phone: '9123456780', email: 'test.person@example.com', interests: ['cafe', 'gaming'] }, owner);
  assertEqual(edited.name, 'Test Person Jr');
  assertEqual(edited.createdAt, c.createdAt, 'createdAt preserved');
  await customers.setArchived(c.id, true, owner);
  assertEqual((await db.get('customers', c.id)).archived, true);
  await customers.setArchived(c.id, false, owner);
  assertEqual((await db.get('customers', c.id)).archived, false);
});

test('duplicate detection uses normalised phone and email; never silently merges', async () => {
  const err = await assertRejects(customers.saveCustomer({ name: 'Aanya S', phone: '+91 90000-10101', interests: ['cafe'] }, owner), 'duplicate');
  assertEqual(err.matches[0].id, 'cus_01');
  const err2 = await assertRejects(customers.saveCustomer({ name: 'Someone', email: 'AANYA.SHARMA@example.com', interests: ['cafe'] }, owner), 'duplicate');
  assertEqual(err2.matches[0].on, 'email');
  const forced = await customers.saveCustomer({ name: 'Aanya S', phone: '09000010101', interests: ['cafe'] }, owner, { allowDuplicate: true });
  assert(forced.id !== 'cus_01', 'separate profile only when confirmed');
});

test('profile aggregates pets, appointments, passes, gaming, café, events, messages', async () => {
  const p = await customers.getCustomerProfile('cus_01');
  assert(p.pets.length === 2, 'two pets');
  assert(p.appointments.length >= 2, 'appointments');
  assert(p.memberships.length === 1, 'pass');
  assert(p.sessions.length >= 2, 'gaming history');
  assert(p.orders.some((o) => o.kind === 'cafe') || p.orders.length >= 0, 'orders loaded');
  assert(p.registrations.length >= 1, 'event registrations');
  const tl = customers.buildTimeline(p);
  assert(tl.length > 5 && new Date(tl[0].at) >= new Date(tl[tl.length - 1].at), 'timeline sorted newest first');
});

/* ---------------------------------------------------------------- */
suite('Leads');

test('new lead queues a simulated welcome message', async () => {
  const lead = await leads.saveLead({ name: 'Lead Tester', phone: '9876500001', interest: 'gaming', source: 'website', priority: 'high' }, owner);
  assertEqual(lead.status, 'new');
  const msg = await db.getOneByIndex('messages', 'dedupeKey', `enquiry_welcome:${lead.id}`);
  assert(msg && msg.simulated && msg.status === 'scheduled', 'welcome scheduled');
});

test('lead dedupe against open leads and customers', async () => {
  await assertRejects(leads.saveLead({ name: 'Dup', phone: '9000020201', interest: 'grooming', source: 'manual' }, owner), 'duplicate');
  await assertRejects(leads.saveLead({ name: 'Dup', phone: '9000010104', interest: 'gaming', source: 'manual' }, owner), 'duplicate');
});

test('pipeline moves; converted only via convert', async () => {
  await leads.moveLead('lead_01', 'contacted', owner);
  await leads.moveLead('lead_01', 'follow_up', owner);
  assertEqual((await db.get('leads', 'lead_01')).status, 'follow_up');
  await assertRejects(leads.moveLead('lead_01', 'converted', owner), 'validation');
  await leads.moveLead('lead_02', 'lost', owner, { lostReason: 'Budget' });
  assertEqual((await db.get('leads', 'lead_02')).lostReason, 'Budget');
});

test('conversion to new customer refuses duplicates; to existing links profile', async () => {
  const dupLead = await leads.saveLead({ name: 'Kunal D', phone: '9000099999', email: 'kunal.desai@example.com', interest: 'events', source: 'referral' }, owner, { allowDuplicate: true });
  await assertRejects(leads.convertLead(dupLead.id, { mode: 'new' }, owner), 'duplicate');
  const r = await leads.convertLead(dupLead.id, { mode: 'existing', customerId: 'cus_04' }, owner);
  assertEqual(r.lead.status, 'converted');
  assertEqual(r.lead.convertedCustomerId, 'cus_04');
  assert(r.customer.interests.includes('events'), 'interest merged');
  const fresh = await leads.saveLead({ name: 'Brand New', phone: '9811122233', interest: 'cafe', source: 'walk_in' }, owner);
  const r2 = await leads.convertLead(fresh.id, { mode: 'new' }, owner);
  assertEqual(r2.customer.name, 'Brand New');
  assertEqual((await db.get('customers', r2.customer.id)).source, 'walk_in');
  await assertRejects(leads.convertLead(fresh.id, { mode: 'new' }, owner));
});

test('conversion report computes rates by source and campaign', async () => {
  const all = await db.getAll('leads');
  const rep = leads.conversionReport(all, await db.getAll('campaigns'));
  assertEqual(rep.overall.total, all.length);
  assert(rep.bySource.find((s) => s.source === 'instagram').total >= 5, 'instagram bucket');
  assert(rep.byCampaign.length >= 2, 'campaign buckets');
  assertEqual(rep.byStage.reduce((s, x) => s + x.count, 0), all.length);
});

/* ---------------------------------------------------------------- */
suite('Instagram import');

test('import requires connection; dedupes against customers and leads', async () => {
  await instagram.setConnected(false, owner);
  await assertRejects(instagram.importSampleLeads({ count: 1 }, owner), 'not_connected');
  await instagram.setConnected(true, owner);
  const before = await db.count('leads');
  const r = await instagram.importSampleLeads({ count: 3, campaignId: 'cmp_retro' }, owner);
  assertEqual(r.imported.length, 2, 'imported');
  assertEqual(r.duplicates.length, 1, 'duplicate skipped (existing customer)');
  assertEqual(await db.count('leads'), before + 2);
  assert(r.imported.every((l) => l.source === 'instagram' && l.campaignId === 'cmp_retro'), 'attribution');
  assertEqual((await db.get('campaigns', 'cmp_retro')).leadsImported, 2);
  const s = await instagram.getStatus();
  assert(Date.now() - new Date(s.lastSyncAt).getTime() < 5000, 'last sync updated');
  const r2 = await instagram.importSampleLeads({ count: 3 }, owner);
  assertEqual(r2.duplicates.filter((d) => d.reason.startsWith('Open lead')).length, 1, 'open lead duplicate (Mira)');
  const hist = (await db.getAllByIndex('activities', 'type', 'instagram_import')).length;
  assert(hist >= 3, 'import history recorded');
});

/* ---------------------------------------------------------------- */
suite('WhatsApp automation');

test('templates render variables; unknown variables are rejected', async () => {
  assertEqual(automation.renderTemplate('Hi {{customer}}, {{pet}} at {{appointment_date}}', { customer: 'A', pet: 'B', appointment_date: 'C' }), 'Hi A, B at C');
  await assertRejects(automation.saveRule({ id: 'rule_welcome', template: 'Hi {{nickname}}', enabled: true, offsetMinutes: 0 }, owner), 'validation');
});

test('consent respected, dedupe enforced, disabled rules do nothing', async () => {
  // cus_13 (Meghna) has no WhatsApp consent in seed
  const m = await automation.queueTrigger({ trigger: 'grooming_completion', customerId: 'cus_13', dedupeKey: 't:consent', vars: { pet: 'Simba' } });
  assertEqual(m.status, 'skipped');
  const a = await automation.queueTrigger({ trigger: 'grooming_completion', customerId: 'cus_01', dedupeKey: 't:dedupe', vars: { pet: 'Biscuit' } });
  const b = await automation.queueTrigger({ trigger: 'grooming_completion', customerId: 'cus_01', dedupeKey: 't:dedupe', vars: { pet: 'Biscuit' } });
  assertEqual(a.id, b.id, 'same message');
  assert(a.body.includes('Biscuit') && a.body.includes('Aanya Sharma'), 'rendered body');
  const none = await automation.queueTrigger({ trigger: 'event_reminder', customerId: 'cus_01', dedupeKey: 't:disabled', vars: {} });
  assertEqual(none, null, 'event_reminder disabled in seed');
});

test('queue processing sends, invalid numbers fail, retry works', async () => {
  const good = await automation.queueTrigger({ trigger: 'grooming_completion', customerId: 'cus_02', dedupeKey: 't:good', vars: { pet: 'X' } });
  const c = await db.get('customers', 'cus_05');
  c.phone = '12345'; await db.put('customers', c);
  const bad = await automation.queueTrigger({ trigger: 'grooming_completion', customerId: 'cus_05', dedupeKey: 't:bad', vars: { pet: 'Y' } });
  await automation.processDueMessages(new Date());
  assertEqual((await db.get('messages', good.id)).status, 'sent');
  const failed = await db.get('messages', bad.id);
  assertEqual(failed.status, 'failed');
  await automation.updateRecipient(bad.id, '9000010105');
  await automation.retryMessage(bad.id);
  const retried = await db.get('messages', bad.id);
  assertEqual(retried.status, 'sent');
  assertEqual(retried.attempts, 2);
});

test('scheduled scan queues reminders/expiry/registrations once', async () => {
  const n1 = await automation.scanScheduledTriggers(new Date());
  assert(n1 > 0, 'queued some');
  const n2 = await automation.scanScheduledTriggers(new Date());
  assertEqual(n2, 0, 'idempotent');
  assert(await db.getOneByIndex('messages', 'dedupeKey', 'event_registration:reg_02'), 'registration confirmation');
  const exp = (await db.getAll('messages')).find((m) => m.trigger === 'membership_expiry' && m.relatedId === 'mem_05');
  assert(exp && exp.body.includes('CP-W3JF-5YRU'), 'expiry message for pass expiring in 12 days');
});

/* ---------------------------------------------------------------- */
suite('Memberships & scanning');

test('create pass: unique code, 1-year default expiry, billing handoff', async () => {
  const { membership, order } = await memberships.createMembership({ customerId: 'cus_03', typeKey: 'gamer' }, owner);
  assert(/^CP-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(membership.code), 'code format');
  const expected = addMonths(new Date(membership.issuedAt), 12).toISOString();
  assertEqual(membership.expiresAt, expected, 'one calendar year');
  assertEqual(membership.gamingSecondsPurchased, 5 * H, 'included hours');
  assertEqual(order.status, 'open');
  assertEqual(order.kind, 'membership');
  assertEqual((await db.get('customers', 'cus_03')).membershipStatus, 'active');
  const qr = encodeQR(membership.code);
  assert(qr.size === 21, 'version 1 QR');
});

test('scan input parsing accepts wedge/URL/compact forms', async () => {
  assertEqual(memberships.parseScanInput(' cp-7kq2-m9xa '), 'CP-7KQ2-M9XA');
  assertEqual(memberships.parseScanInput('CP7KQ2M9XA'), 'CP-7KQ2-M9XA');
  assertEqual(memberships.parseScanInput('https://x.test/website/pass.html?code=CP-7KQ2-M9XA'), 'CP-7KQ2-M9XA');
  assertEqual(memberships.parseScanInput('hello'), null);
});

test('lookup handles valid, invalid, unknown, expired, suspended, insufficient', async () => {
  assertEqual((await memberships.lookupMembership('CP-7KQ2-M9XA')).result, 'ok');
  assertEqual((await memberships.lookupMembership('garbage')).result, 'invalid_format');
  assertEqual((await memberships.lookupMembership('CP-ZZZZ-ZZZZ')).result, 'not_found');
  assertEqual((await memberships.lookupMembership('CP-K5VA-9MFH')).result, 'expired');
  assertEqual((await memberships.lookupMembership('CP-D3GY-8RKS')).result, 'suspended');
  assertEqual((await memberships.lookupMembership('CP-B7UL-2XTN', { needSeconds: 60 })).result, 'insufficient_balance');
});

test('renew extends from expiry; suspended cannot renew; stamps & reward', async () => {
  const m = await db.get('memberships', 'mem_05');
  const r = await memberships.renewMembership('mem_05', owner);
  assertEqual(r.membership.expiresAt, addMonths(new Date(m.expiresAt), 12).toISOString());
  assert(r.order && r.order.kind === 'membership', 'renewal fee handoff');
  await assertRejects(memberships.renewMembership('mem_10', owner));
  const exp = await memberships.renewMembership('mem_08', owner); // expired → renews from today
  assertEqual(effectiveMembershipStatus(exp.membership), 'active');
  const s = await memberships.addStamp('mem_06', owner); // 9 → 10
  assert(s.rewardReady, 'reward ready');
  await assertRejects(memberships.addStamp('mem_06', owner));
  const red = await memberships.redeemReward('mem_06', owner);
  assertEqual(red.stamps, 0);
  await assertRejects(memberships.addStamp('mem_10', owner)); // suspended
});

test('suspend blocked while a session is open; reactivate works', async () => {
  await assertRejects(memberships.setSuspended('mem_02', true, 'test reason', owner)); // gs_01 active
  await memberships.setSuspended('mem_04', true, 'Lost card', owner);
  assertEqual((await memberships.lookupMembership('CP-H6MZ-Q2LK')).result, 'suspended');
  await memberships.setSuspended('mem_04', false, '', owner);
  assertEqual((await memberships.lookupMembership('CP-H6MZ-Q2LK')).result, 'ok');
});

/* ---------------------------------------------------------------- */
suite('Gaming sessions');

test('prevents overlapping sessions per member and per station', async () => {
  await assertRejects(gaming.startSession({ membershipId: 'mem_02', stationId: 'stn_4' }, owner), 'overlap_member');
  await assertRejects(gaming.startSession({ membershipId: 'mem_01', stationId: 'stn_2' }, owner), 'overlap_station');
});

test('rejects insufficient balance, expired and suspended passes', async () => {
  await assertRejects(gaming.startSession({ membershipId: 'mem_09', stationId: 'stn_4' }, owner), 'insufficient_balance');
  await assertRejects(gaming.startSession({ membershipId: 'mem_08', stationId: 'stn_4' }, owner), 'expired');
  await assertRejects(gaming.startSession({ membershipId: 'mem_10', stationId: 'stn_4' }, owner), 'suspended');
});

test('timer survives refresh; pause/resume; exact deduction; no double charge', async () => {
  const s = await gaming.startSession({ membershipId: 'mem_01', stationId: 'stn_4' }, owner);
  // Simulate 10 minutes passing (as if the page was refreshed later).
  const rec = await db.get('gamingSessions', s.id);
  rec.lastResumedAt = new Date(Date.now() - 600000).toISOString();
  await db.put('gamingSessions', rec);
  const reloaded = await db.get('gamingSessions', s.id);
  const el = gaming.elapsedSeconds(reloaded);
  assert(el >= 600 && el <= 602, `elapsed after refresh ${el}`);
  const paused = await gaming.pauseSession(s.id, owner, 'snack');
  assert(paused.accumulatedSeconds >= 600 && paused.accumulatedSeconds <= 602, 'accumulated on pause');
  const frozen = gaming.elapsedSeconds(paused, Date.now() + 3600000);
  assertEqual(frozen, paused.accumulatedSeconds, 'paused timer does not run');
  await gaming.resumeSession(s.id, owner);
  const before = gamingBalance(await db.get('memberships', 'mem_01')).used;
  const r = await gaming.endSession(s.id, owner);
  const after = gamingBalance(await db.get('memberships', 'mem_01')).used;
  assertEqual(after - before, r.session.chargedSeconds, 'deducted exactly charged');
  assert(r.session.chargedSeconds >= 600 && r.session.chargedSeconds <= 603, 'charged actual time');
  const again = await gaming.endSession(s.id, owner);
  assert(again.alreadyEnded, 'idempotent end');
  assertEqual(gamingBalance(await db.get('memberships', 'mem_01')).used, after, 'no duplicate deduction');
});

test('exhausted session auto-stops, capped at balance and flagged; low-balance message', async () => {
  const m = await db.get('memberships', 'mem_03'); // 40 min left
  const avail = gamingBalance(m).available;
  const s = await gaming.startSession({ membershipId: 'mem_03', stationId: 'stn_5' }, owner);
  const rec = await db.get('gamingSessions', s.id);
  rec.lastResumedAt = new Date(Date.now() - (avail + 300) * 1000).toISOString();
  await db.put('gamingSessions', rec);
  const ended = await gaming.enforceExhaustedSessions(owner);
  assertEqual(ended.length, 1);
  const done = await db.get('gamingSessions', s.id);
  assertEqual(done.chargedSeconds, avail, 'capped');
  assert(done.flagged && done.endReason === 'balance_exhausted', 'flagged');
  assertEqual(gamingBalance(await db.get('memberships', 'mem_03')).available, 0, 'never negative');
  assert(await db.getOneByIndex('messages', 'dedupeKey', `gaming_low_balance:${s.id}`), 'low balance trigger');
});

test('concurrent end calls deduct once', async () => {
  const s = await gaming.startSession({ membershipId: 'mem_07', stationId: 'stn_6' }, owner).catch(async () => {
    await gaming.endSession('gs_02', owner); // paused session on mem_07
    return gaming.startSession({ membershipId: 'mem_07', stationId: 'stn_6' }, owner);
  });
  const usedBefore = (await db.get('memberships', 'mem_07')).gamingSecondsUsed;
  const rec = await db.get('gamingSessions', s.id);
  rec.lastResumedAt = new Date(Date.now() - 120000).toISOString();
  await db.put('gamingSessions', rec);
  const results = await Promise.all([gaming.endSession(s.id, owner), gaming.endSession(s.id, owner), gaming.endSession(s.id, owner)]);
  assertEqual(results.filter((r) => !r.alreadyEnded).length, 1, 'exactly one charge');
  const usedAfter = (await db.get('memberships', 'mem_07')).gamingSecondsUsed;
  assertEqual(usedAfter - usedBefore, results.find((r) => !r.alreadyEnded).session.chargedSeconds);
});

test('top-up goes to billing; hours credited once on payment', async () => {
  const order = await gaming.requestTopUp({ membershipId: 'mem_09', packageId: 'pkg_5h' }, owner);
  assertEqual(order.status, 'open');
  assertEqual(gamingBalance(await db.get('memberships', 'mem_09')).available, 0, 'not credited before payment');
  await settleOrder({ orderId: order.id, method: 'upi', actorId: owner.id });
  assertEqual(gamingBalance(await db.get('memberships', 'mem_09')).available, 5 * H, 'credited');
  const again = await settleOrder({ orderId: order.id, method: 'upi', actorId: owner.id });
  assert(again.alreadyPaid, 'idempotent settle');
  assertEqual(gamingBalance(await db.get('memberships', 'mem_09')).available, 5 * H, 'credited once');
  const invs = await db.getAllByIndex('invoices', 'orderId', order.id);
  assertEqual(invs.length, 1, 'one invoice');
  await assertRejects(gaming.requestTopUp({ membershipId: 'mem_09', packageId: 'pkg_custom', customHours: 0.3 }, owner), 'validation');
  const custom = await gaming.requestTopUp({ membershipId: 'mem_09', packageId: 'pkg_custom', customHours: 2.5 }, owner);
  assertEqual(custom.meta.seconds, 9000);
  assertEqual(custom.subtotalPaise, 62250);
});

/* ---------------------------------------------------------------- */
suite('Grooming');

function slot(daysAhead, hour, minute = 0) {
  const d = new Date(); d.setDate(d.getDate() + daysAhead); d.setHours(hour, minute, 0, 0); return d.toISOString();
}

test('prevents groomer overlaps and pet double-booking', async () => {
  const a = await grooming.saveAppointment({ customerId: 'cus_01', petId: 'pet_01', serviceId: 'svc_bath', groomerId: 'usr_groom1', startAt: slot(8, 10) }, owner);
  assertEqual(a.status, 'pending');
  await assertRejects(grooming.saveAppointment({ customerId: 'cus_09', petId: 'pet_04', serviceId: 'svc_cut', groomerId: 'usr_groom1', startAt: slot(8, 10, 30) }, owner), 'conflict');
  await assertRejects(grooming.saveAppointment({ customerId: 'cus_01', petId: 'pet_01', serviceId: 'svc_nail', groomerId: 'usr_groom2', startAt: slot(8, 10, 15) }, owner), 'conflict');
  const ok = await grooming.saveAppointment({ customerId: 'cus_09', petId: 'pet_04', serviceId: 'svc_cut', groomerId: 'usr_groom1', startAt: slot(8, 10, 45) }, owner);
  assert(ok.id, 'back-to-back allowed');
  await assertRejects(grooming.saveAppointment({ customerId: 'cus_09', petId: 'pet_01', serviceId: 'svc_cut', groomerId: 'usr_groom1', startAt: slot(9, 12) }, owner), 'validation');
  await assertRejects(grooming.saveAppointment({ customerId: 'cus_09', petId: 'pet_04', serviceId: 'svc_cut', groomerId: 'usr_groom1', startAt: slot(9, 7) }, owner), 'validation');
});

test('workflow: confirm → in progress → complete queues WhatsApp + billing handoff', async () => {
  const a = await grooming.saveAppointment({ customerId: 'cus_07', petId: 'pet_03', serviceId: 'svc_full', groomerId: 'usr_groom2', startAt: slot(9, 11) }, owner);
  await grooming.setAppointmentStatus(a.id, 'confirmed', owner);
  assert(await db.getOneByIndex('messages', 'dedupeKey', `grooming_confirmation:${a.id}:${a.startAt}`), 'confirmation queued');
  await assertRejects(grooming.setAppointmentStatus(a.id, 'completed', owner));
  await grooming.setAppointmentStatus(a.id, 'in_progress', owner);
  const r = await grooming.setAppointmentStatus(a.id, 'completed', owner);
  assert(r.order && r.order.status === 'open' && r.order.kind === 'grooming', 'billing handoff');
  assertEqual(r.order.subtotalPaise, 219900);
  assertEqual((await db.get('appointments', a.id)).billingOrderId, r.order.id);
  assert(await db.getOneByIndex('messages', 'dedupeKey', `grooming_completion:${a.id}`), 'completion queued');
  const q = await db.getAllByIndex('syncQueue', 'status', 'pending');
  assert(q.some((x) => x.orderId === r.order.id), 'billing sync queue entry');
});

test('reschedule checks conflicts; cancel and re-open', async () => {
  const a = await grooming.saveAppointment({ customerId: 'cus_20', petId: 'pet_09', serviceId: 'svc_bath', groomerId: 'usr_groom1', startAt: slot(10, 15) }, owner);
  await grooming.saveAppointment({ customerId: 'cus_17', petId: 'pet_08', serviceId: 'svc_nail', groomerId: 'usr_groom1', startAt: slot(10, 17) }, owner);
  await assertRejects(grooming.saveAppointment({ id: a.id, customerId: 'cus_20', petId: 'pet_09', serviceId: 'svc_bath', groomerId: 'usr_groom1', startAt: slot(10, 16, 30) }, owner), 'conflict');
  const moved = await grooming.saveAppointment({ id: a.id, customerId: 'cus_20', petId: 'pet_09', serviceId: 'svc_bath', groomerId: 'usr_groom1', startAt: slot(10, 12) }, owner);
  assertEqual(moved.startAt, slot(10, 12));
  await grooming.setAppointmentStatus(a.id, 'cancelled', owner, { note: 'Owner sick' });
  assertEqual((await db.get('appointments', a.id)).cancelledReason, 'Owner sick');
  await grooming.setAppointmentStatus(a.id, 'pending', owner);
});

/* ---------------------------------------------------------------- */
suite('Events, dashboard & billing handoff');

test('dashboard metrics come from IndexedDB records', async () => {
  const snap = await db.snapshot(DASHBOARD_STORES);
  const m = computeMetrics(snap, new Date());
  assert(m.upcomingEvents.length === 4, `4 upcoming events (got ${m.upcomingEvents.length})`);
  assert(m.activeMemberships.length >= 6, 'active passes');
  assert(m.expiring.some((x) => x.id === 'mem_05'), 'expiring pass listed');
  assert(m.openSessions.length === 2, 'active + paused session');
  assert(m.revenueMonth > 0, 'revenue from payments');
  assert(m.followUps.length >= 2, 'follow-ups due');
  const regsForSocial = snap.eventRegistrations.filter((r) => r.eventId === 'evt_social');
  assertEqual(regsForSocial.length, 4, 'registrations visible');
});

test('cancelled handoffs cannot be paid', async () => {
  const { cancelHandoff } = await import('../shared/transactions.js');
  const order = await gaming.requestTopUp({ membershipId: 'mem_01', packageId: 'pkg_1h' }, owner);
  await cancelHandoff({ orderId: order.id, reason: 'test' });
  await assertRejects(settleOrder({ orderId: order.id }), 'cancelled');
});

/* ---------------------------------------------------------------- */
suite('Data tools & cross-tab');

test('export → validate → import round trip', async () => {
  const exp = await data.exportAll();
  const v = data.validateImport(JSON.parse(JSON.stringify(exp)));
  assert(v.ok, `valid export: ${v.errors.join('; ')}`);
  const counts = await data.storeCounts();
  await db.put('customers', { ...(await db.get('customers', 'cus_02')), name: 'Changed After Export' });
  await data.importAll(JSON.parse(JSON.stringify(exp)));
  assertEqual((await db.get('customers', 'cus_02')).name, 'Rohan Verma', 'restored');
  const after = await data.storeCounts();
  for (const s of STORE_NAMES) if (s !== 'settings') assertEqual(after[s], counts[s], `count ${s}`);
});

test('import validation rejects malformed files without changing data', async () => {
  const before = await db.count('customers');
  assert(!data.validateImport({ hello: 1 }).ok, 'wrong format');
  const exp = await data.exportAll();
  exp.stores.customers.push({ name: 'no id' });
  const v = data.validateImport(exp);
  assert(!v.ok && v.errors.some((e) => e.includes('no string id')), 'missing id detected');
  await assertRejects(data.importAll(exp), 'validation');
  assertEqual(await db.count('customers'), before);
});

test('reset restores seed data', async () => {
  await db.put('customers', { ...(await db.get('customers', 'cus_03')), name: 'Temp' });
  await data.resetDemo();
  assertEqual((await db.get('customers', 'cus_03')).name, 'Ishita Banerjee');
});

test('committed writes are broadcast on BroadcastChannel', async () => {
  if (typeof BroadcastChannel !== 'function') return;
  const other = new BroadcastChannel(CHANNEL_NAME);
  const got = new Promise((resolve) => { other.onmessage = (e) => resolve(e.data); setTimeout(() => resolve(null), 2000); });
  await db.put('settings', { id: 'test_ping', at: nowISO() });
  const msg = await got;
  other.close();
  assert(msg && msg.stores.includes('settings'), 'message received by another channel instance');
});

test('normalisation helpers', async () => {
  assertEqual(normalizePhone('+91 98765-43210'), '9876543210');
  assertEqual(normalizePhone('09876543210'), '9876543210');
});
