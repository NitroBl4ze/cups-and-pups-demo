/**
 * Dashboard metrics, all calculated from IndexedDB (no hard-coded numbers).
 * Revenue reads billing-owned payments and website-owned paid registrations.
 */
import * as db from '../../../shared/db.js';
import { RULES } from '../../../shared/config.js';
import { startOfDay, endOfDay, isSameDay, addDays } from '../../../shared/utils.js';
import { effectiveMembershipStatus, gamingBalance } from '../../../shared/transactions.js';
import { invoiceDepartmentSplit } from '../../../shared/orders.js';
import { isFollowUpDue, OPEN_STATUSES } from './leads.js';
import { elapsedSeconds } from './gaming.js';

export const DASHBOARD_STORES = ['invoices', 'appointments', 'pets', 'groomingServices', 'users', 'gamingSessions', 'gamingStations', 'memberships', 'customers',
  'leads', 'events', 'eventRegistrations', 'payments', 'orders', 'activities', 'messages'];

export async function loadDashboard(now = new Date()) {
  const d = await db.snapshot(DASHBOARD_STORES);
  return { data: d, metrics: computeMetrics(d, now) };
}

export function computeMetrics(d, now = new Date()) {
  const sod = startOfDay(now); const eod = endOfDay(now);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const weekAgo = addDays(now, -7);
  const inRange = (iso, a, b) => { const t = new Date(iso).getTime(); return t >= a.getTime() && t <= b.getTime(); };

  const todaysAppointments = d.appointments.filter((a) => isSameDay(a.startAt, now) && a.status !== 'cancelled').sort((a, b) => a.startAt.localeCompare(b.startAt));
  const openSessions = d.gamingSessions.filter((s) => s.status !== 'ended');
  const todaysSessions = d.gamingSessions.filter((s) => isSameDay(s.startedAt, now));
  const playedTodaySeconds = todaysSessions.reduce((sum, s) => sum + (s.status === 'ended' ? s.chargedSeconds : elapsedSeconds(s, now)), 0);
  const newLeads = d.leads.filter((l) => new Date(l.createdAt) >= weekAgo);
  const newLeadsToday = d.leads.filter((l) => inRange(l.createdAt, sod, eod));
  const followUps = d.leads.filter((l) => isFollowUpDue(l, now)).sort((a, b) => a.followUpAt.localeCompare(b.followUpAt));
  const overdueFollowUps = followUps.filter((l) => new Date(l.followUpAt) < sod);
  const activeMemberships = d.memberships.filter((m) => effectiveMembershipStatus(m, now) === 'active');
  const warnUntil = addDays(now, RULES.membershipExpiryWarningDays);
  const expiring = activeMemberships.filter((m) => new Date(m.expiresAt) <= warnUntil).sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
  const expired = d.memberships.filter((m) => effectiveMembershipStatus(m, now) === 'expired');
  const lowBalance = activeMemberships.filter((m) => m.gamingSecondsPurchased > 0 && gamingBalance(m).available < RULES.lowGamingBalanceSeconds);
  const upcomingEvents = d.events.filter((e) => e.status === 'published' && new Date(e.startAt) >= now).sort((a, b) => a.startAt.localeCompare(b.startAt));

  const paidRegRevenue = (from, to) => d.eventRegistrations.filter((r) => r.paymentStatus === 'paid' && !r.paymentId && inRange(r.createdAt, from, to)).reduce((s, r) => s + (r.amountPaise || 0), 0);
  // Captured payments minus refunds (refund records carry negative amounts).
  const payRevenue = (from, to) => d.payments.filter((p) => (p.status === 'captured' || p.status === 'refunded') && inRange(p.paidAt, from, to)).reduce((s, p) => s + p.amountPaise, 0);
  // Department split comes from invoice lines (POS bills can mix café, grooming, gaming and passes).
  const deptRevenue = (dep, from, to) => (d.invoices || []).reduce((s, inv) => {
    const split = invoiceDepartmentSplit(inv)[dep] || 0;
    let v = inRange(inv.paidAt || inv.issuedAt, from, to) ? split : 0;
    if (inv.status === 'refunded' && inv.refundedAt && inRange(inv.refundedAt, from, to)) v -= split;
    return s + v;
  }, 0);
  const revenueToday = payRevenue(sod, eod) + paidRegRevenue(sod, eod);
  const revenueMonth = payRevenue(monthStart, eod) + paidRegRevenue(monthStart, eod);
  const byDept = {
    cafe: deptRevenue('cafe', monthStart, eod),
    grooming: deptRevenue('grooming', monthStart, eod),
    gaming: deptRevenue('gaming', monthStart, eod),
    membership: deptRevenue('membership', monthStart, eod),
    events: paidRegRevenue(monthStart, eod)
  };
  const last7 = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(sod, i - 6);
    return { day, paise: payRevenue(startOfDay(day), endOfDay(day)) + paidRegRevenue(startOfDay(day), endOfDay(day)) };
  });
  const pendingHandoffs = d.orders.filter((o) => o.source === 'crm' && o.status === 'open');
  const failedMessages = d.messages.filter((m) => m.status === 'failed');
  const pendingAppointments = todaysAppointments.filter((a) => a.status === 'pending');
  const flaggedSessions = d.gamingSessions.filter((s) => s.flagged && s.endedAt && new Date(s.endedAt) >= addDays(now, -2));

  return {
    todaysAppointments, openSessions, todaysSessions, playedTodaySeconds, newLeads, newLeadsToday,
    openLeads: d.leads.filter((l) => OPEN_STATUSES.includes(l.status)),
    followUps, overdueFollowUps, activeMemberships, expiring, expired, lowBalance, upcomingEvents,
    revenueToday, revenueMonth, byDept, last7, pendingHandoffs, failedMessages, pendingAppointments, flaggedSessions,
    customerCount: d.customers.filter((c) => !c.archived).length,
    recentActivity: [...d.activities].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 12)
  };
}
