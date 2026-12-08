/**
 * Instagram demo integration — SIMULATED. No Meta API, no scraping, no credentials.
 * "Connecting" flips a local flag. "Syncing" imports fictional sample leads from a
 * fixed pool, deduplicating against leads and customers by normalised phone/email
 * and by external reference.
 */
import * as db from '../../../shared/db.js';
import { uid, nowISO, normalizePhone, normalizeEmail, cleanText, rupeesToPaise } from '../../../shared/utils.js';
import { BusinessError, logActivity, audit } from '../../../shared/transactions.js';
import { buildLeadRecord } from './leads.js';
import { queueTrigger } from './automation.js';

/** Fictional sample pool. Some entries intentionally match existing records to show dedupe. */
export const SAMPLE_POOL = [
  { ref: 'ig_s01', name: 'Kiara Sen', phone: '9000030301', interest: 'grooming', note: 'DM: “Do you groom huskies?”' },
  { ref: 'ig_s02', name: 'Aryan Kohli', phone: '9000030302', interest: 'gaming', note: 'Lead form: Retro night tickets' },
  { ref: 'ig_s03', name: 'Aanya Sharma', phone: '9000010101', interest: 'events', note: 'Existing customer replied to story' },
  { ref: 'ig_s04', name: 'Maya Lobo', phone: '9000030304', interest: 'cafe', note: 'Asked about vegan desserts' },
  { ref: 'ig_s05', name: 'Rehan Dutta', phone: '9000030305', interest: 'membership', note: 'Lead form: All Access pricing' },
  { ref: 'ig_s06', name: 'Mira Saxena', phone: '9000020201', interest: 'grooming', note: 'Second enquiry from same person' },
  { ref: 'ig_s07', name: 'Simran Gill', phone: '9000030307', interest: 'grooming', note: 'Wants spa day for two cats' },
  { ref: 'ig_s08', name: 'Advait Kulkarni', phone: '9000030308', interest: 'gaming', note: 'Esports team booking' },
  { ref: 'ig_s09', name: 'Noor Fatima', phone: '9000030309', interest: 'events', note: 'Birthday party enquiry' },
  { ref: 'ig_s10', name: 'Jai Malhotra', phone: '9000030310', interest: 'cafe', note: 'Remote-work friendly? Wi-Fi?' },
  { ref: 'ig_s11', name: 'Tara Nambiar', phone: '9000030311', interest: 'grooming', note: 'Puppy first groom' },
  { ref: 'ig_s12', name: 'Ritvik Shetty', phone: '9000030312', interest: 'gaming', note: 'VR bay availability' },
  { ref: 'ig_s13', name: 'Elena DSilva', phone: '9000030313', interest: 'membership', note: 'Gamer Pass for her son' },
  { ref: 'ig_s14', name: 'Pranav Rao', phone: '9000030314', interest: 'events', note: 'Adopt-a-Pal volunteering' },
  { ref: 'ig_s15', name: 'Zoya Merchant', phone: '9000030315', interest: 'grooming', note: 'Nail trim for rabbit' }
].map((s) => ({ ...s, email: `${s.name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com` }));

export async function getStatus() {
  return (await db.get('settings', 'instagram')) || { id: 'instagram', connected: false, simulated: true, samplesUsed: 0 };
}

export async function setConnected(connected, actor, handle = '@cupsandpups.demo') {
  return db.transaction(['settings', 'activities', 'auditLogs'], 'readwrite', async (tx) => {
    const s = (await tx.get('settings', 'instagram')) || { id: 'instagram', createdAt: nowISO(), samplesUsed: 0 };
    s.connected = Boolean(connected);
    s.simulated = true;
    s.handle = cleanText(handle, 60) || '@cupsandpups.demo';
    if (connected) s.connectedAt = nowISO();
    s.updatedAt = nowISO();
    await tx.put('settings', s);
    await logActivity(tx, { type: 'instagram_connection', actorId: actor?.id, summary: connected ? `Instagram ${s.handle} connected (simulated)` : 'Instagram disconnected (simulated)' });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: connected ? 'connect' : 'disconnect', store: 'settings', recordId: 'instagram' });
    return s;
  }, { source: 'instagram' });
}

/**
 * Imports `count` sample leads (next in the pool, wrapping around).
 * Returns { imported: [...leads], duplicates: [{name, reason}], campaignId }.
 */
export async function importSampleLeads({ count = 1, campaignId = null }, actor) {
  const n = Math.max(1, Math.min(10, Math.floor(count)));
  const result = await db.transaction(['settings', 'leads', 'customers', 'campaigns', 'activities', 'auditLogs'], 'readwrite', async (tx) => {
    const s = await tx.get('settings', 'instagram');
    if (!s?.connected) throw new BusinessError('Connect the Instagram demo account first.', 'not_connected');
    let campaign = null;
    if (campaignId) {
      campaign = await tx.get('campaigns', campaignId);
      if (!campaign) throw new BusinessError('Campaign not found.', 'not_found');
    }
    const imported = []; const duplicates = [];
    let cursor = s.samplesUsed || 0;
    for (let i = 0; i < n; i++) {
      const base = SAMPLE_POOL[cursor % SAMPLE_POOL.length];
      const r = Math.floor(cursor / SAMPLE_POOL.length);
      cursor++;
      // After the pool is exhausted, later rounds produce new fictional variants.
      const sample = r === 0 ? base : {
        ...base, ref: `${base.ref}_r${r}`, name: `${base.name.split(' ')[0]} ${['Varma', 'Bhatt', 'Naidu', 'Ghosh', 'Mathur'][r % 5]}`,
        phone: `90000${String(40000 + r * 100 + (cursor % 100)).padStart(5, '0')}`
      };
      if (r > 0) sample.email = `${sample.name.toLowerCase().replace(/[^a-z]+/g, '.')}.${r}@example.com`;
      const p = normalizePhone(sample.phone); const e = normalizeEmail(sample.email);
      const byRef = await tx.getOneByIndex('leads', 'externalRef', sample.ref);
      const leadByPhone = await tx.getAllByIndex('leads', 'phoneNormalized', p);
      const leadByEmail = await tx.getAllByIndex('leads', 'emailNormalized', e);
      const custByPhone = await tx.getAllByIndex('customers', 'phoneNormalized', p);
      const custByEmail = await tx.getAllByIndex('customers', 'emailNormalized', e);
      if (byRef) { duplicates.push({ name: sample.name, reason: 'Already imported (same Instagram reference)' }); continue; }
      const customer = custByPhone[0] || custByEmail[0];
      if (customer) {
        duplicates.push({ name: sample.name, reason: `Existing customer ${customer.name}` });
        await logActivity(tx, { type: 'instagram_enquiry', customerId: customer.id, entityId: customer.id, actorId: actor?.id, summary: `Instagram enquiry (${sample.interest}) — matched existing profile, no new lead created` });
        continue;
      }
      const openLead = [...leadByPhone, ...leadByEmail].find((l) => l.status !== 'converted' && l.status !== 'lost');
      if (openLead) {
        duplicates.push({ name: sample.name, reason: `Open lead ${openLead.name}` });
        await logActivity(tx, { type: 'lead_note', entityId: openLead.id, actorId: actor?.id, summary: `Repeat Instagram enquiry: ${sample.note}` });
        continue;
      }
      const lead = buildLeadRecord({
        name: sample.name, phone: sample.phone, email: sample.email, interest: campaign?.interest || sample.interest,
        source: 'instagram', status: 'new', priority: 'medium', notes: `${sample.note} (simulated import)`,
        campaignId: campaign?.id || null, externalRef: sample.ref, consentWhatsapp: true, consentMarketing: true
      });
      await tx.add('leads', lead);
      imported.push(lead);
    }
    s.samplesUsed = cursor;
    s.lastSyncAt = nowISO();
    s.updatedAt = s.lastSyncAt;
    await tx.put('settings', s);
    if (campaign) {
      campaign.leadsImported = (campaign.leadsImported || 0) + imported.length;
      campaign.updatedAt = nowISO();
      await tx.put('campaigns', campaign);
    }
    await logActivity(tx, {
      type: 'instagram_import', entityId: campaign?.id || null, actorId: actor?.id,
      summary: `Instagram sync imported ${imported.length} lead${imported.length === 1 ? '' : 's'}, skipped ${duplicates.length} duplicate${duplicates.length === 1 ? '' : 's'}${campaign ? ` · ${campaign.name}` : ''}`,
      meta: { imported: imported.length, duplicates: duplicates.length, duplicateDetails: duplicates, campaignId: campaign?.id || null, simulated: true }
    });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: 'import', store: 'leads', recordId: 'instagram', summary: `${imported.length} imported` });
    return { imported, duplicates, campaignId: campaign?.id || null };
  }, { source: 'instagram' });
  for (const lead of result.imported) {
    await queueTrigger({ trigger: 'enquiry_welcome', leadId: lead.id, dedupeKey: `enquiry_welcome:${lead.id}`, relatedType: 'lead', relatedId: lead.id });
  }
  return result;
}

export async function saveCampaign(data, actor) {
  const name = cleanText(data.name, 120);
  if (name.length < 3) throw new BusinessError('Give the campaign a name (3+ characters).', 'validation');
  const budgetPaise = data.budget === '' || data.budget == null ? 0 : rupeesToPaise(data.budget);
  if (Number.isNaN(budgetPaise)) throw new BusinessError('Budget must be a positive amount.', 'validation');
  if (data.startDate && data.endDate && new Date(data.endDate) < new Date(data.startDate)) throw new BusinessError('End date must be after the start date.', 'validation');
  return db.transaction(['campaigns', 'activities'], 'readwrite', async (tx) => {
    const existing = data.id ? await tx.get('campaigns', data.id) : null;
    const t = nowISO();
    const rec = {
      ...(existing || {}), id: existing?.id || uid('cmp'), name, platform: 'instagram', status: data.status || existing?.status || 'active',
      objective: cleanText(data.objective, 200), interest: data.interest || 'cafe', startDate: data.startDate || t, endDate: data.endDate || null,
      budgetPaise, leadsImported: existing?.leadsImported || 0, simulated: true, createdAt: existing?.createdAt || t, updatedAt: t
    };
    await tx.put('campaigns', rec);
    await logActivity(tx, { type: 'campaign', entityId: rec.id, actorId: actor?.id, summary: `${existing ? 'Updated' : 'Created'} campaign “${rec.name}” (simulated)` });
    return rec;
  }, { source: 'instagram' });
}

export async function setCampaignStatus(campaignId, status, actor) {
  if (!['active', 'paused', 'ended'].includes(status)) throw new BusinessError('Unknown campaign status.');
  return db.transaction(['campaigns', 'activities'], 'readwrite', async (tx) => {
    const c = await tx.get('campaigns', campaignId);
    if (!c) throw new BusinessError('Campaign not found.', 'not_found');
    c.status = status; c.updatedAt = nowISO();
    await tx.put('campaigns', c);
    await logActivity(tx, { type: 'campaign', entityId: c.id, actorId: actor?.id, summary: `Campaign “${c.name}” ${status}` });
    return c;
  }, { source: 'instagram' });
}
