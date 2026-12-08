/**
 * Leads: pipeline New → Contacted → Follow-up → Booked → Converted / Lost,
 * assignment, follow-ups, activity, conversion (to existing or new customer)
 * and conversion reporting.
 */
import * as db from '../../../shared/db.js';
import { ENUMS, label } from '../../../shared/config.js';
import { uid, nowISO, normalizePhone, normalizeEmail, isValidPhone, isValidEmail, cleanText } from '../../../shared/utils.js';
import { BusinessError, logActivity, audit } from '../../../shared/transactions.js';
import { findDuplicateCustomers, buildCustomerRecord } from './customers.js';
import { queueTrigger } from './automation.js';

export const PIPELINE = ['new', 'contacted', 'follow_up', 'booked', 'converted', 'lost'];
export const OPEN_STATUSES = ['new', 'contacted', 'follow_up', 'booked'];

export function validateLead(data) {
  const errors = {};
  if (cleanText(data.name, 120).length < 2) errors.name = 'Enter a name (at least 2 characters).';
  if (!data.phone && !data.email) errors.phone = 'Add a phone number or email.';
  if (data.phone && !isValidPhone(data.phone)) errors.phone = 'Enter a 10-digit Indian mobile number.';
  if (data.email && !isValidEmail(data.email)) errors.email = 'Enter a valid email address.';
  if (!ENUMS.interests.includes(data.interest)) errors.interest = 'Pick an interest.';
  if (!ENUMS.leadSources.includes(data.source)) errors.source = 'Pick a source.';
  if (data.status && !PIPELINE.includes(data.status)) errors.status = 'Unknown stage.';
  if (data.priority && !ENUMS.leadPriorities.includes(data.priority)) errors.priority = 'Unknown priority.';
  if (data.followUpAt && Number.isNaN(new Date(data.followUpAt).getTime())) errors.followUpAt = 'Invalid date.';
  return errors;
}

/** Open leads or customers sharing the normalised phone/email. */
export async function findLeadDuplicates({ phone, email, excludeId = null }, tx = null) {
  const p = normalizePhone(phone);
  const e = normalizeEmail(email);
  const run = async (t) => {
    const leads = new Map();
    if (p) for (const l of await t.getAllByIndex('leads', 'phoneNormalized', p)) leads.set(l.id, l);
    if (e) for (const l of await t.getAllByIndex('leads', 'emailNormalized', e)) leads.set(l.id, l);
    if (excludeId) leads.delete(excludeId);
    const customers = await findDuplicateCustomers({ phone, email }, t);
    return { leads: [...leads.values()], customers: customers.map((c) => c.customer) };
  };
  return tx ? run(tx) : db.transaction(['leads', 'customers'], 'readonly', run);
}

export function buildLeadRecord(data, existing = null) {
  const t = nowISO();
  const phone = cleanText(data.phone, 20);
  const email = cleanText(data.email, 160);
  return {
    ...(existing || {}),
    id: existing?.id || uid('lead'),
    name: cleanText(data.name, 120),
    phone, phoneNormalized: normalizePhone(phone) || undefined,
    email, emailNormalized: normalizeEmail(email) || undefined,
    interest: data.interest,
    source: data.source,
    status: data.status || existing?.status || 'new',
    priority: data.priority || 'medium',
    assigneeId: data.assigneeId || null,
    followUpAt: data.followUpAt || null,
    notes: cleanText(data.notes, 2000),
    campaignId: data.campaignId ?? existing?.campaignId ?? null,
    externalRef: data.externalRef ?? existing?.externalRef ?? undefined,
    convertedCustomerId: existing?.convertedCustomerId || null,
    convertedAt: existing?.convertedAt || null,
    lostReason: existing?.lostReason || null,
    consent: { whatsapp: Boolean(data.consentWhatsapp ?? existing?.consent?.whatsapp ?? true), marketing: Boolean(data.consentMarketing ?? existing?.consent?.marketing ?? false) },
    contactPreference: 'whatsapp',
    createdAt: existing?.createdAt || t,
    updatedAt: t
  };
}

export async function saveLead(data, actor, { allowDuplicate = false } = {}) {
  const errors = validateLead(data);
  if (Object.keys(errors).length) {
    const err = new BusinessError('Please fix the highlighted fields.', 'validation');
    err.fields = errors;
    throw err;
  }
  const result = await db.transaction(['leads', 'customers', 'activities', 'auditLogs'], 'readwrite', async (tx) => {
    const existing = data.id ? await tx.get('leads', data.id) : null;
    if (data.id && !existing) throw new BusinessError('This lead no longer exists.', 'not_found');
    if (!existing && !allowDuplicate) {
      const dup = await findLeadDuplicates({ phone: data.phone, email: data.email }, tx);
      const openDup = dup.leads.filter((l) => OPEN_STATUSES.includes(l.status));
      if (openDup.length || dup.customers.length) {
        const err = new BusinessError(
          [openDup.length ? `open lead ${openDup.map((l) => l.name).join(', ')}` : '', dup.customers.length ? `customer ${dup.customers.map((c) => c.name).join(', ')}` : '']
            .filter(Boolean).join(' and ').replace(/^/, 'Already known as ') + '.', 'duplicate');
        err.matches = { leads: openDup.map((l) => ({ id: l.id, name: l.name })), customers: dup.customers.map((c) => ({ id: c.id, name: c.name })) };
        throw err;
      }
    }
    const record = buildLeadRecord(data, existing);
    await tx.put('leads', record);
    await logActivity(tx, { type: existing ? 'lead_updated' : 'lead_created', entityId: record.id, actorId: actor?.id, summary: existing ? `Lead ${record.name} updated` : `New lead: ${record.name} (${label(record.source)})` });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: existing ? 'update' : 'create', store: 'leads', recordId: record.id, summary: record.name });
    return { record, isNew: !existing };
  }, { source: 'crm' });
  if (result.isNew) {
    await queueTrigger({ trigger: 'enquiry_welcome', leadId: result.record.id, dedupeKey: `enquiry_welcome:${result.record.id}`, relatedType: 'lead', relatedId: result.record.id });
  }
  return result.record;
}

/** Moves a lead to another stage (used by Kanban drag, keyboard move and buttons). */
export async function moveLead(leadId, status, actor, { lostReason = '' } = {}) {
  if (!PIPELINE.includes(status)) throw new BusinessError('Unknown stage.', 'validation');
  if (status === 'converted') throw new BusinessError('Use “Convert” so the lead is linked to a customer profile.', 'validation');
  return db.transaction(['leads', 'activities', 'auditLogs'], 'readwrite', async (tx) => {
    const lead = await tx.get('leads', leadId);
    if (!lead) throw new BusinessError('Lead not found.', 'not_found');
    if (lead.status === 'converted') throw new BusinessError('Converted leads are closed. Open the customer profile instead.');
    if (lead.status === status) return lead;
    const from = lead.status;
    lead.status = status;
    lead.lostReason = status === 'lost' ? cleanText(lostReason, 300) || 'Not specified' : null;
    lead.updatedAt = nowISO();
    await tx.put('leads', lead);
    await logActivity(tx, { type: 'lead_stage', entityId: lead.id, actorId: actor?.id, summary: `${lead.name}: ${label(from)} → ${label(status)}${status === 'lost' ? ` (${lead.lostReason})` : ''}` });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: 'stage', store: 'leads', recordId: lead.id, summary: `${from}→${status}` });
    return lead;
  }, { source: 'crm' });
}

export async function updateLeadFields(leadId, patch, actor) {
  return db.transaction(['leads', 'activities'], 'readwrite', async (tx) => {
    const lead = await tx.get('leads', leadId);
    if (!lead) throw new BusinessError('Lead not found.', 'not_found');
    const changes = [];
    if ('assigneeId' in patch) { lead.assigneeId = patch.assigneeId || null; changes.push('assignee'); }
    if ('followUpAt' in patch) {
      if (patch.followUpAt && Number.isNaN(new Date(patch.followUpAt).getTime())) throw new BusinessError('Invalid follow-up date.', 'validation');
      lead.followUpAt = patch.followUpAt || null; changes.push('follow-up');
    }
    if ('priority' in patch) { lead.priority = patch.priority; changes.push('priority'); }
    lead.updatedAt = nowISO();
    await tx.put('leads', lead);
    await logActivity(tx, { type: 'lead_updated', entityId: lead.id, actorId: actor?.id, summary: `${lead.name}: ${changes.join(', ')} updated` });
    return lead;
  }, { source: 'crm' });
}

export async function addLeadNote(leadId, text, actor) {
  const note = cleanText(text, 1000);
  if (note.length < 2) throw new BusinessError('Write a short note first.', 'validation');
  return db.transaction(['leads', 'activities'], 'readwrite', async (tx) => {
    const lead = await tx.get('leads', leadId);
    if (!lead) throw new BusinessError('Lead not found.', 'not_found');
    lead.updatedAt = nowISO();
    await tx.put('leads', lead);
    return logActivity(tx, { type: 'lead_note', entityId: leadId, actorId: actor?.id, summary: note });
  }, { source: 'crm' });
}

/**
 * Converts a lead. mode 'existing' links to `customerId`; mode 'new' creates a
 * customer from the lead (refusing if a duplicate exists, unless allowDuplicate).
 */
export async function convertLead(leadId, { mode, customerId = null, allowDuplicate = false }, actor) {
  return db.transaction(['leads', 'customers', 'activities', 'auditLogs'], 'readwrite', async (tx) => {
    const lead = await tx.get('leads', leadId);
    if (!lead) throw new BusinessError('Lead not found.', 'not_found');
    if (lead.status === 'converted') throw new BusinessError('This lead is already converted.');
    let customer;
    if (mode === 'existing') {
      customer = await tx.get('customers', customerId);
      if (!customer) throw new BusinessError('Choose the customer to link this lead to.', 'validation');
      if (!customer.interests.includes(lead.interest)) {
        customer.interests = [...customer.interests, lead.interest];
        customer.updatedAt = nowISO();
        await tx.put('customers', customer);
      }
    } else if (mode === 'new') {
      const dups = await findDuplicateCustomers({ phone: lead.phone, email: lead.email }, tx);
      if (dups.length && !allowDuplicate) {
        const err = new BusinessError(`A customer with the same ${dups[0].on} exists: ${dups[0].customer.name}. Link to them instead, or confirm a separate profile.`, 'duplicate');
        err.matches = dups.map((d) => ({ id: d.customer.id, name: d.customer.name, on: d.on }));
        throw err;
      }
      customer = buildCustomerRecord({
        name: lead.name, phone: lead.phone, email: lead.email, interests: [lead.interest], source: lead.source,
        contactPreference: 'whatsapp', notes: lead.notes, consentWhatsapp: lead.consent?.whatsapp, consentMarketing: lead.consent?.marketing
      });
      await tx.add('customers', customer);
      await logActivity(tx, { type: 'customer_created', customerId: customer.id, entityId: customer.id, actorId: actor?.id, summary: `Customer created from ${label(lead.source)} lead` });
    } else {
      throw new BusinessError('Pick how to convert this lead.', 'validation');
    }
    lead.status = 'converted';
    lead.convertedCustomerId = customer.id;
    lead.convertedAt = nowISO();
    lead.updatedAt = lead.convertedAt;
    await tx.put('leads', lead);
    await logActivity(tx, { type: 'lead_converted', customerId: customer.id, entityId: lead.id, actorId: actor?.id, summary: `Lead ${lead.name} converted${mode === 'existing' ? ' — linked to existing profile' : ' — new profile'}` });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: 'convert', store: 'leads', recordId: lead.id, summary: customer.id });
    return { lead, customer };
  }, { source: 'crm' });
}

/** Conversion report by source and by campaign. */
export function conversionReport(leads, campaigns = []) {
  const bucket = () => ({ total: 0, converted: 0, lost: 0, open: 0 });
  const bySource = {}; const byCampaign = {};
  for (const l of leads) {
    const s = (bySource[l.source] ||= bucket());
    s.total++;
    if (l.status === 'converted') s.converted++; else if (l.status === 'lost') s.lost++; else s.open++;
    if (l.campaignId) {
      const c = (byCampaign[l.campaignId] ||= bucket());
      c.total++;
      if (l.status === 'converted') c.converted++; else if (l.status === 'lost') c.lost++; else c.open++;
    }
  }
  const rate = (b) => (b.total ? Math.round((b.converted / b.total) * 100) : 0);
  const totals = leads.reduce((acc, l) => { acc.total++; if (l.status === 'converted') acc.converted++; return acc; }, { total: 0, converted: 0 });
  return {
    overall: { ...totals, rate: totals.total ? Math.round((totals.converted / totals.total) * 100) : 0 },
    bySource: Object.entries(bySource).map(([source, b]) => ({ source, ...b, rate: rate(b) })).sort((a, b) => b.total - a.total),
    byCampaign: Object.entries(byCampaign).map(([campaignId, b]) => ({ campaignId, name: campaigns.find((c) => c.id === campaignId)?.name || 'Unknown campaign', ...b, rate: rate(b) })),
    byStage: PIPELINE.map((s) => ({ status: s, count: leads.filter((l) => l.status === s).length }))
  };
}

export function isFollowUpDue(lead, now = new Date()) {
  if (!lead.followUpAt || !OPEN_STATUSES.includes(lead.status)) return false;
  const end = new Date(now); end.setHours(23, 59, 59, 999);
  return new Date(lead.followUpAt) <= end;
}
