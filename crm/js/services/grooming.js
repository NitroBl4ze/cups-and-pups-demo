/**
 * Pet grooming: pets, configurable services, appointments with groomer & pet
 * overlap prevention, status workflow, rescheduling, and completion → history,
 * simulated WhatsApp and billing handoff (one transaction for the handoff).
 * Workflow and prices are provisional demo values.
 */
import * as db from '../../../shared/db.js';
import { ENUMS, RULES } from '../../../shared/config.js';
import { uid, nowISO, cleanText, rupeesToPaise, formatDateTime } from '../../../shared/utils.js';
import { BusinessError, logActivity, audit, createBillingHandoffInTx, HANDOFF_STORES } from '../../../shared/transactions.js';
import { queueTrigger } from './automation.js';

export const TRANSITIONS = Object.freeze({
  pending: ['confirmed', 'cancelled'],
  confirmed: ['in_progress', 'cancelled', 'pending'],
  in_progress: ['completed', 'cancelled'],
  completed: [],
  cancelled: ['pending']
});

const APPT_STORES = [...new Set(['appointments', 'pets', 'groomingServices', 'customers', 'users', 'activities', 'auditLogs', ...HANDOFF_STORES])];

/* ---------- pets ---------- */

export function validatePet(data) {
  const errors = {};
  if (!data.ownerId) errors.ownerId = 'Choose the owner.';
  if (cleanText(data.name, 60).length < 1) errors.name = 'Enter the pet’s name.';
  if (!ENUMS.species.includes(data.species)) errors.species = 'Choose a species.';
  if (data.ageYears !== '' && data.ageYears != null) {
    const a = Number(data.ageYears);
    if (!Number.isFinite(a) || a < 0 || a > 40) errors.ageYears = 'Age must be between 0 and 40.';
  }
  return errors;
}

export async function savePet(data, actor) {
  const errors = validatePet(data);
  if (Object.keys(errors).length) { const e = new BusinessError('Please fix the highlighted fields.', 'validation'); e.fields = errors; throw e; }
  return db.transaction(['pets', 'customers', 'activities'], 'readwrite', async (tx) => {
    const owner = await tx.get('customers', data.ownerId);
    if (!owner) throw new BusinessError('Owner not found.', 'not_found');
    const existing = data.id ? await tx.get('pets', data.id) : null;
    const t = nowISO();
    const pet = {
      ...(existing || {}), id: existing?.id || uid('pet'), ownerId: data.ownerId, name: cleanText(data.name, 60), species: data.species,
      breed: cleanText(data.breed, 60), ageYears: data.ageYears === '' || data.ageYears == null ? null : Number(data.ageYears),
      preferences: cleanText(data.preferences, 500), notes: cleanText(data.notes, 500), archived: existing?.archived || false,
      createdAt: existing?.createdAt || t, updatedAt: t
    };
    await tx.put('pets', pet);
    if (!owner.interests.includes('grooming')) { owner.interests = [...owner.interests, 'grooming']; owner.updatedAt = t; await tx.put('customers', owner); }
    await logActivity(tx, { type: existing ? 'pet_updated' : 'pet_created', customerId: owner.id, entityId: pet.id, actorId: actor?.id, summary: `${existing ? 'Updated' : 'Added'} pet ${pet.name} (${pet.breed || pet.species})` });
    return pet;
  }, { source: 'grooming' });
}

/* ---------- services ---------- */

export async function saveService(data, actor) {
  const name = cleanText(data.name, 60);
  if (name.length < 2) throw new BusinessError('Name the service.', 'validation');
  const dur = Math.round(Number(data.durationMin));
  if (!Number.isFinite(dur) || dur < 10 || dur > 480) throw new BusinessError('Duration must be 10–480 minutes.', 'validation');
  const price = rupeesToPaise(data.price);
  if (Number.isNaN(price)) throw new BusinessError('Enter a valid price.', 'validation');
  return db.transaction(['groomingServices', 'activities'], 'readwrite', async (tx) => {
    const existing = data.id ? await tx.get('groomingServices', data.id) : null;
    const t = nowISO();
    const svc = { ...(existing || {}), id: existing?.id || uid('svc'), name, durationMin: dur, pricePaise: price, description: cleanText(data.description, 200), active: Boolean(data.active ?? true), createdAt: existing?.createdAt || t, updatedAt: t };
    await tx.put('groomingServices', svc);
    await logActivity(tx, { type: 'grooming_service', entityId: svc.id, actorId: actor?.id, summary: `Service “${svc.name}” saved` });
    return svc;
  }, { source: 'grooming' });
}

/* ---------- appointments ---------- */

const overlaps = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;

/** Returns conflicting appointments for the groomer or the pet in [startAt, endAt). */
export async function findConflicts(tx, { groomerId, petId, startAt, endAt, excludeId = null }) {
  const s = new Date(startAt).getTime(); const e = new Date(endAt).getTime();
  const active = (a) => a.id !== excludeId && a.status !== 'cancelled' && a.status !== 'completed' && overlaps(s, e, new Date(a.startAt).getTime(), new Date(a.endAt).getTime());
  const byGroomer = (await tx.getAllByIndex('appointments', 'groomerId', groomerId)).filter(active);
  const byPet = petId ? (await tx.getAllByIndex('appointments', 'petId', petId)).filter(active) : [];
  return { groomer: byGroomer, pet: byPet.filter((a) => !byGroomer.some((g) => g.id === a.id)) };
}

export function validateAppointment(data) {
  const errors = {};
  if (!data.customerId) errors.customerId = 'Choose the customer.';
  if (!data.petId) errors.petId = 'Choose the pet.';
  if (!data.serviceId) errors.serviceId = 'Choose a service.';
  if (!data.groomerId) errors.groomerId = 'Choose a groomer.';
  const start = new Date(data.startAt);
  if (!data.startAt || Number.isNaN(start.getTime())) errors.startAt = 'Choose a date and time.';
  else if (start.getHours() < RULES.groomingDayStartHour || start.getHours() >= RULES.groomingDayEndHour) errors.startAt = `The salon books between ${RULES.groomingDayStartHour}:00 and ${RULES.groomingDayEndHour}:00.`;
  return errors;
}

/** Creates or reschedules/edits an appointment with overlap checks inside one transaction. */
export async function saveAppointment(data, actor) {
  const errors = validateAppointment(data);
  if (Object.keys(errors).length) { const e = new BusinessError('Please fix the highlighted fields.', 'validation'); e.fields = errors; throw e; }
  const result = await db.transaction(APPT_STORES, 'readwrite', async (tx) => {
    const [svc, pet, groomer, customer] = await Promise.all([
      tx.get('groomingServices', data.serviceId), tx.get('pets', data.petId), tx.get('users', data.groomerId), tx.get('customers', data.customerId)
    ]);
    if (!svc || !svc.active) throw new BusinessError('That service is not available.', 'validation');
    if (!pet || pet.ownerId !== data.customerId) throw new BusinessError('That pet does not belong to this customer.', 'validation');
    if (!groomer || groomer.role !== 'grooming') throw new BusinessError('Choose a groomer.', 'validation');
    if (!customer) throw new BusinessError('Customer not found.', 'not_found');
    const existing = data.id ? await tx.get('appointments', data.id) : null;
    if (existing && ['completed', 'cancelled', 'in_progress'].includes(existing.status) && (existing.startAt !== new Date(data.startAt).toISOString() || existing.groomerId !== data.groomerId)) {
      throw new BusinessError(`A ${existing.status.replace('_', ' ')} appointment can’t be rescheduled.`);
    }
    const startAt = new Date(data.startAt).toISOString();
    const endAt = new Date(new Date(startAt).getTime() + svc.durationMin * 60000).toISOString();
    const endLocal = new Date(endAt);
    if (endLocal.getHours() + endLocal.getMinutes() / 60 > RULES.groomingDayEndHour) throw new BusinessError(`That service would run past ${RULES.groomingDayEndHour}:00 closing.`, 'validation');
    const conflicts = await findConflicts(tx, { groomerId: data.groomerId, petId: data.petId, startAt, endAt, excludeId: existing?.id });
    if (conflicts.groomer.length) {
      const c = conflicts.groomer[0];
      throw Object.assign(new BusinessError(`${groomer.name} is already booked ${formatDateTime(c.startAt)}–${new Date(c.endAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`, 'conflict'), { conflicts });
    }
    if (conflicts.pet.length) throw Object.assign(new BusinessError(`${pet.name} already has an appointment at that time.`, 'conflict'), { conflicts });
    const t = nowISO();
    const rescheduled = existing && (existing.startAt !== startAt || existing.groomerId !== data.groomerId);
    const appt = {
      ...(existing || {}), id: existing?.id || uid('apt'), customerId: data.customerId, petId: data.petId, serviceId: data.serviceId, groomerId: data.groomerId,
      startAt, endAt, status: existing?.status || 'pending', notes: cleanText(data.notes, 500), billingOrderId: existing?.billingOrderId || null,
      completedAt: existing?.completedAt || null, cancelledReason: existing?.cancelledReason || null,
      history: [...(existing?.history || []), { at: t, status: existing?.status || 'pending', by: actor?.id || null, note: existing ? (rescheduled ? `Rescheduled to ${formatDateTime(startAt)}` : 'Details edited') : 'Booked' }],
      createdAt: existing?.createdAt || t, updatedAt: t
    };
    await tx.put('appointments', appt);
    await logActivity(tx, { type: existing ? 'grooming_updated' : 'grooming_booked', customerId: appt.customerId, entityId: appt.id, actorId: actor?.id, summary: `${svc.name} for ${pet.name} ${existing ? (rescheduled ? 'rescheduled to' : 'updated ·') : 'booked ·'} ${formatDateTime(startAt)} with ${groomer.name}` });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: existing ? 'update' : 'create', store: 'appointments', recordId: appt.id });
    return { appt, pet, rescheduled };
  }, { source: 'grooming' });
  if (result.rescheduled && result.appt.status === 'confirmed') {
    await queueTrigger({ trigger: 'grooming_confirmation', customerId: result.appt.customerId, dedupeKey: `grooming_confirmation:${result.appt.id}:${result.appt.startAt}`, relatedType: 'appointment', relatedId: result.appt.id, vars: { pet: result.pet.name, appointment_date: formatDateTime(result.appt.startAt) } });
  }
  return result.appt;
}

/**
 * Moves an appointment through the workflow. Completing it creates the billing
 * handoff in the SAME transaction; WhatsApp is queued after commit (idempotent).
 */
export async function setAppointmentStatus(appointmentId, status, actor, { note = '' } = {}) {
  const result = await db.transaction(APPT_STORES, 'readwrite', async (tx) => {
    const a = await tx.get('appointments', appointmentId);
    if (!a) throw new BusinessError('Appointment not found.', 'not_found');
    if (a.status === status) return { appt: a, unchanged: true };
    if (!(TRANSITIONS[a.status] || []).includes(status)) throw new BusinessError(`Can’t move from ${a.status.replace('_', ' ')} to ${status.replace('_', ' ')}.`);
    const [svc, pet] = await Promise.all([tx.get('groomingServices', a.serviceId), tx.get('pets', a.petId)]);
    if (status === 'pending' && a.status === 'cancelled') {
      const conflicts = await findConflicts(tx, { groomerId: a.groomerId, petId: a.petId, startAt: a.startAt, endAt: a.endAt, excludeId: a.id });
      if (conflicts.groomer.length || conflicts.pet.length) throw new BusinessError('That slot has been taken since — reschedule instead.', 'conflict');
    }
    const t = nowISO();
    a.status = status;
    if (status === 'cancelled') a.cancelledReason = cleanText(note, 200) || 'Not specified';
    if (status === 'pending') a.cancelledReason = null;
    a.history = [...(a.history || []), { at: t, status, by: actor?.id || null, note: cleanText(note, 200) }];
    a.updatedAt = t;
    let order = null;
    if (status === 'completed') {
      a.completedAt = t;
      ({ order } = await createBillingHandoffInTx(tx, {
        kind: 'grooming', customerId: a.customerId, idempotencyKey: `grooming:${a.id}`, createdBy: actor?.id,
        lines: [{ itemType: 'groomingService', refId: svc.id, name: `${svc.name} — ${pet?.name || 'pet'}`, qty: 1, unitPaise: svc.pricePaise }],
        meta: { appointmentId: a.id, petId: a.petId }
      }));
      a.billingOrderId = order.id;
    }
    await tx.put('appointments', a);
    await logActivity(tx, { type: `grooming_${status}`, customerId: a.customerId, entityId: a.id, actorId: actor?.id, summary: `${svc?.name || 'Grooming'} for ${pet?.name || 'pet'} → ${status.replace('_', ' ')}${note ? ` (${cleanText(note, 80)})` : ''}` });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: status, store: 'appointments', recordId: a.id });
    return { appt: a, pet, order };
  }, { source: 'grooming' });
  if (!result.unchanged) {
    const { appt, pet } = result;
    if (status === 'confirmed') {
      await queueTrigger({ trigger: 'grooming_confirmation', customerId: appt.customerId, dedupeKey: `grooming_confirmation:${appt.id}:${appt.startAt}`, relatedType: 'appointment', relatedId: appt.id, vars: { pet: pet?.name, appointment_date: formatDateTime(appt.startAt) } });
    }
    if (status === 'completed') {
      await queueTrigger({ trigger: 'grooming_completion', customerId: appt.customerId, dedupeKey: `grooming_completion:${appt.id}`, relatedType: 'appointment', relatedId: appt.id, vars: { pet: pet?.name } });
    }
  }
  return result;
}

/** Suggests the next free start times for a groomer on a day (30-minute grid). */
export async function suggestSlots({ date, serviceId, groomerId, petId = null, limit = 6 }) {
  return db.transaction(['appointments', 'groomingServices'], 'readonly', async (tx) => {
    const svc = await tx.get('groomingServices', serviceId);
    if (!svc) return [];
    const slots = [];
    const day = new Date(date); day.setHours(RULES.groomingDayStartHour, 0, 0, 0);
    const close = new Date(date); close.setHours(RULES.groomingDayEndHour, 0, 0, 0);
    for (let t = day.getTime(); t + svc.durationMin * 60000 <= close.getTime() && slots.length < limit; t += 30 * 60000) {
      if (t < Date.now()) continue;
      const startAt = new Date(t).toISOString();
      const endAt = new Date(t + svc.durationMin * 60000).toISOString();
      // eslint-disable-next-line no-await-in-loop
      const c = await findConflicts(tx, { groomerId, petId, startAt, endAt });
      if (!c.groomer.length && !c.pet.length) slots.push(startAt);
    }
    return slots;
  });
}
