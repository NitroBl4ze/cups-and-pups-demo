/**
 * Cups & Pups — fictional demo seed data for ALL modules.
 * Written once, the first time the database is opened (see db.js ensureSeeded).
 * Never overwritten on reload; only the confirmed "Reset demo data" action re-seeds.
 *
 * Every person, phone number and email here is fictional (emails use the
 * reserved example.com domain). Dates are generated relative to the seed time.
 */
import { RULES } from './config.js';

export const SEED_VERSION = 1;

function mulberry32(a) {
  return function rand() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildSeed(now = new Date()) {
  const rand = mulberry32(20261203);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const iso = (d) => new Date(d).toISOString();
  const at = (dayOffset, hour = 0, minute = 0) => {
    const d = new Date(now);
    d.setDate(d.getDate() + dayOffset);
    d.setHours(hour, minute, 0, 0);
    return d;
  };
  const minsAgo = (m) => new Date(now.getTime() - m * 60000);
  const T = iso(now);
  const meta = (createdAt = T) => ({ createdAt: iso(createdAt), updatedAt: iso(createdAt) });

  /* ---------- users (demo logins — NOT secure) ---------- */
  const users = [
    { id: 'usr_owner', name: 'Meera Kapoor', email: 'owner@cupsandpups.demo', role: 'owner', demoPassword: 'demo123', color: 'peach', active: true },
    { id: 'usr_manager', name: 'Arjun Rao', email: 'manager@cupsandpups.demo', role: 'manager', demoPassword: 'demo123', color: 'sage', active: true },
    { id: 'usr_crm', name: 'Tara Menon', email: 'crm@cupsandpups.demo', role: 'crm', demoPassword: 'demo123', color: 'lavender', active: true },
    { id: 'usr_groom1', name: 'Kabir Shah', email: 'grooming@cupsandpups.demo', role: 'grooming', demoPassword: 'demo123', color: 'butter', active: true },
    { id: 'usr_groom2', name: 'Nisha Pillai', email: 'nisha@cupsandpups.demo', role: 'grooming', demoPassword: 'demo123', color: 'sage', active: true },
    { id: 'usr_gaming', name: 'Dev Iyer', email: 'gaming@cupsandpups.demo', role: 'gaming', demoPassword: 'demo123', color: 'lavender', active: true },
    // Billing & kitchen (added by the billing seed addendum on databases seeded earlier)
    { id: 'usr_cashier', name: 'Sameer Joshi', email: 'cashier@cupsandpups.demo', role: 'cashier', demoPassword: 'demo123', color: 'butter', active: true },
    { id: 'usr_kitchen', name: 'Farah Qureshi', email: 'kitchen@cupsandpups.demo', role: 'kitchen', demoPassword: 'demo123', color: 'peach', active: true },
    { id: 'usr_inventory', name: 'Vikram Bose', email: 'inventory@cupsandpups.demo', role: 'inventory', demoPassword: 'demo123', color: 'sage', active: true }
  ].map((u) => ({ ...u, ...meta(at(-120)) }));

  /* ---------- settings ---------- */
  const settings = [
    { id: 'brand', name: 'Cups & Pups', tagline: 'Café · Grooming · Gaming · Events', poweredBy: 'Powered by Z3Connect', ...meta() },
    {
      id: 'membershipTypes', ...meta(),
      items: [
        { key: 'cozy', name: 'Cozy Club', pricePaise: 99900, stampGoal: 10, includedSeconds: 0, accent: 'peach', perk: 'Every 10th coffee on us' },
        { key: 'gamer', name: 'Gamer Pass', pricePaise: 149900, stampGoal: 10, includedSeconds: 5 * 3600, accent: 'lavender', perk: '5 studio hours included' },
        { key: 'pup', name: 'Pup Pal', pricePaise: 199900, stampGoal: 8, includedSeconds: 0, accent: 'sage', perk: '10% off every groom' },
        { key: 'all', name: 'All Access', pricePaise: 349900, stampGoal: 10, includedSeconds: 10 * 3600, accent: 'butter', perk: 'Café, grooming, gaming & events' }
      ]
    },
    { id: 'instagram', connected: true, simulated: true, handle: '@cupsandpups.demo', connectedAt: iso(at(-40, 11)), lastSyncAt: iso(minsAgo(190)), samplesUsed: 0, ...meta() },
    { id: 'automation', simulatedFailureRate: 0, lastRunAt: null, lowBalanceSeconds: RULES.lowGamingBalanceSeconds, ...meta() },
    { id: 'gaming', pricePerHourPaise: 24900, ...meta() }
  ];

  /* ---------- customers ---------- */
  const people = [
    ['Aanya Sharma', '9000010101', ['cafe', 'grooming', 'membership'], 'instagram', 'whatsapp'],
    ['Rohan Verma', '9000010102', ['gaming', 'cafe'], 'walk_in', 'whatsapp'],
    ['Ishita Banerjee', '9000010103', ['grooming', 'events'], 'website', 'email'],
    ['Kunal Desai', '9000010104', ['gaming', 'membership'], 'referral', 'whatsapp'],
    ['Priya Nair', '9000010105', ['cafe', 'events'], 'instagram', 'whatsapp'],
    ['Vikram Joshi', '9000010106', ['gaming'], 'walk_in', 'phone'],
    ['Sneha Kulkarni', '9000010107', ['grooming', 'cafe'], 'whatsapp', 'whatsapp'],
    ['Aditya Malhotra', '9000010108', ['gaming', 'events', 'membership'], 'instagram', 'whatsapp'],
    ['Zara Khan', '9000010109', ['grooming', 'membership'], 'referral', 'whatsapp'],
    ['Nikhil Reddy', '9000010110', ['cafe'], 'walk_in', 'none'],
    ['Diya Chatterjee', '9000010111', ['events', 'cafe'], 'website', 'email'],
    ['Arnav Gupta', '9000010112', ['gaming', 'cafe'], 'instagram', 'whatsapp'],
    ['Meghna Iyer', '9000010113', ['grooming'], 'manual', 'phone'],
    ['Farhan Siddiqui', '9000010114', ['gaming', 'membership'], 'whatsapp', 'whatsapp'],
    ['Pooja Hegde', '9000010115', ['cafe', 'grooming', 'events'], 'instagram', 'whatsapp'],
    ['Siddharth Bose', '9000010116', ['gaming'], 'referral', 'whatsapp'],
    ['Kavya Rao', '9000010117', ['grooming', 'cafe'], 'website', 'whatsapp'],
    ['Yash Agarwal', '9000010118', ['gaming', 'events'], 'walk_in', 'whatsapp'],
    ['Riya Thomas', '9000010119', ['cafe', 'membership'], 'instagram', 'email'],
    ['Omar Qureshi', '9000010120', ['grooming', 'gaming'], 'manual', 'whatsapp'],
    ['Tanvi Mehta', '9000010121', ['events'], 'website', 'whatsapp'],
    ['Harsh Pandey', '9000010122', ['gaming', 'cafe'], 'instagram', 'whatsapp'],
    ['Ananya Krishnan', '9000010123', ['grooming', 'membership', 'cafe'], 'referral', 'whatsapp'],
    ['Leela Fernandes', '9000010124', ['cafe', 'events'], 'walk_in', 'phone']
  ];
  const customers = people.map(([name, phone, interests, source, pref], i) => {
    const created = at(-(150 - i * 6), 10 + (i % 8));
    const email = `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`;
    return {
      id: `cus_${String(i + 1).padStart(2, '0')}`,
      name, phone, phoneNormalized: phone, email, emailNormalized: email,
      interests, source, contactPreference: pref,
      membershipStatus: 'none',
      notes: i === 0 ? 'Prefers oat milk. Biscuit is anxious around dryers — hand towel only.' : (i === 3 ? 'Plays competitive FPS, likes Pixel Den 2.' : ''),
      registeredAt: iso(created),
      consent: { whatsapp: pref !== 'none' && i !== 12, marketing: i % 3 !== 0, updatedAt: iso(created) },
      archived: false,
      ...meta(created)
    };
  });
  const C = (n) => `cus_${String(n).padStart(2, '0')}`;

  /* ---------- pets ---------- */
  const petRows = [
    ['pet_01', C(1), 'Biscuit', 'dog', 'Indie', 3, 'Gentle with paws; anxious around dryers. Towel dry only.'],
    ['pet_02', C(3), 'Mochi', 'cat', 'Persian', 5, 'Matting behind ears. Light sedation not allowed — owner present.'],
    ['pet_03', C(7), 'Bruno', 'dog', 'Labrador', 6, 'Loves the bath. Sensitive skin: oatmeal shampoo only.'],
    ['pet_04', C(9), 'Pepper', 'dog', 'Beagle', 2, 'Escape artist. Double-clip the leash.'],
    ['pet_05', C(9), 'Coco', 'dog', 'Shih Tzu', 4, 'Teddy cut, keep face fluffy.'],
    ['pet_06', C(13), 'Simba', 'dog', 'Golden Retriever', 7, 'Senior — short sessions, joint support mat.'],
    ['pet_07', C(15), 'Luna', 'cat', 'Siamese', 3, 'Nail trim only, very vocal.'],
    ['pet_08', C(17), 'Oreo', 'rabbit', 'Holland Lop', 2, 'Nail trim and brush. No water.'],
    ['pet_09', C(20), 'Toffee', 'dog', 'Pomeranian', 5, 'Puppy cut, bow on the left ear.'],
    ['pet_10', C(23), 'Kaju', 'dog', 'Indie', 4, 'Rescue — calm, treat-motivated.'],
    ['pet_11', C(23), 'Nimbu', 'cat', 'Indian Shorthair', 1, 'First groom — keep it short.'],
    ['pet_12', C(1), 'Rolo', 'dog', 'Dachshund', 8, 'Back care: support under chest when lifting.']
  ];
  const pets = petRows.map(([id, ownerId, name, species, breed, ageYears, preferences]) => ({
    id, ownerId, name, species, breed, ageYears, preferences, notes: '', archived: false, ...meta(at(-90))
  }));

  /* ---------- grooming services ---------- */
  const groomingServices = [
    { id: 'svc_bath', name: 'Bath & blow-dry', durationMin: 45, pricePaise: 79900, description: 'Shampoo, conditioner, gentle blow-dry and brush-out.' },
    { id: 'svc_cut', name: 'Haircut & styling', durationMin: 60, pricePaise: 119900, description: 'Breed-standard or custom cut with finishing spritz.' },
    { id: 'svc_nail', name: 'Nail trim', durationMin: 15, pricePaise: 29900, description: 'Clip, file and paw-pad balm.' },
    { id: 'svc_full', name: 'Full grooming', durationMin: 120, pricePaise: 219900, description: 'Bath, cut, nails, ears and teeth — the works.' },
    { id: 'svc_spa', name: 'Spa day', durationMin: 90, pricePaise: 179900, description: 'Oatmeal soak, massage, blueberry facial.' }
  ].map((s) => ({ ...s, active: true, ...meta(at(-120)) }));
  const svc = Object.fromEntries(groomingServices.map((s) => [s.id, s]));

  /* ---------- appointments ---------- */
  const appt = (id, customerId, petId, serviceId, groomerId, start, status, notes = '') => {
    const end = new Date(start.getTime() + svc[serviceId].durationMin * 60000);
    const rec = {
      id, customerId, petId, serviceId, groomerId, startAt: iso(start), endAt: iso(end), status, notes,
      billingOrderId: null, completedAt: null, cancelledReason: null,
      history: [{ at: iso(at(-3, 12)), status: 'pending', by: 'usr_crm', note: 'Booked' }],
      ...meta(at(-3, 12))
    };
    if (status !== 'pending') rec.history.push({ at: iso(at(-2, 10)), status: 'confirmed', by: 'usr_groom1', note: 'Confirmed with owner' });
    if (status === 'completed') { rec.completedAt = iso(end); rec.history.push({ at: iso(end), status: 'completed', by: groomerId, note: 'Groom complete' }); }
    if (status === 'in_progress') rec.history.push({ at: iso(start), status: 'in_progress', by: groomerId, note: 'Started' });
    if (status === 'cancelled') { rec.cancelledReason = 'Owner travelling'; rec.history.push({ at: iso(at(-1, 9)), status: 'cancelled', by: 'usr_crm', note: 'Owner travelling' }); }
    return rec;
  };
  const appointments = [
    appt('apt_01', C(1), 'pet_01', 'svc_bath', 'usr_groom1', at(0, 10, 0), 'completed', 'Towel dry only'),
    appt('apt_02', C(9), 'pet_05', 'svc_cut', 'usr_groom2', at(0, 11, 30), 'in_progress', 'Teddy cut'),
    appt('apt_03', C(7), 'pet_03', 'svc_spa', 'usr_groom1', at(0, 14, 0), 'confirmed'),
    appt('apt_04', C(15), 'pet_07', 'svc_nail', 'usr_groom2', at(0, 16, 30), 'pending'),
    appt('apt_05', C(20), 'pet_09', 'svc_full', 'usr_groom1', at(1, 10, 0), 'confirmed'),
    appt('apt_06', C(23), 'pet_10', 'svc_bath', 'usr_groom2', at(1, 12, 0), 'pending', 'First visit for Kaju'),
    appt('apt_07', C(17), 'pet_08', 'svc_nail', 'usr_groom1', at(2, 15, 0), 'confirmed'),
    appt('apt_08', C(13), 'pet_06', 'svc_bath', 'usr_groom2', at(3, 11, 0), 'confirmed', 'Senior care — joint mat'),
    appt('apt_09', C(3), 'pet_02', 'svc_full', 'usr_groom1', at(4, 13, 0), 'pending'),
    appt('apt_10', C(1), 'pet_12', 'svc_cut', 'usr_groom2', at(-6, 10, 0), 'completed'),
    appt('apt_11', C(9), 'pet_04', 'svc_bath', 'usr_groom1', at(-12, 15, 0), 'completed'),
    appt('apt_12', C(23), 'pet_11', 'svc_nail', 'usr_groom2', at(-3, 17, 0), 'cancelled'),
    appt('apt_13', C(7), 'pet_03', 'svc_bath', 'usr_groom1', at(-21, 11, 0), 'completed'),
    appt('apt_14', C(15), 'pet_07', 'svc_spa', 'usr_groom2', at(-30, 12, 0), 'completed')
  ];

  /* ---------- gaming ---------- */
  const gamingPackages = [
    { id: 'pkg_1h', name: 'Quick Play', hours: 1, seconds: 3600, pricePaise: 24900, custom: false },
    { id: 'pkg_5h', name: 'Weekend Warrior', hours: 5, seconds: 18000, pricePaise: 109900, custom: false },
    { id: 'pkg_10h', name: 'Main Character', hours: 10, seconds: 36000, pricePaise: 199900, custom: false },
    { id: 'pkg_custom', name: 'Custom hours', hours: null, seconds: null, pricePaise: 24900, pricePerHourPaise: 24900, custom: true }
  ].map((p) => ({ ...p, active: true, provisional: true, ...meta(at(-120)) }));

  const gamingStations = [
    { id: 'stn_1', name: 'Pixel Den 1', kind: 'PC', spec: 'RTX rig · 240Hz' },
    { id: 'stn_2', name: 'Pixel Den 2', kind: 'PC', spec: 'RTX rig · 240Hz' },
    { id: 'stn_3', name: 'Couch Co-op', kind: 'PS5', spec: '65" · 4 controllers' },
    { id: 'stn_4', name: 'Retro Corner', kind: 'Switch', spec: 'Handheld + dock' },
    { id: 'stn_5', name: 'Sim Rig', kind: 'PC', spec: 'Wheel, pedals, bucket seat' },
    { id: 'stn_6', name: 'VR Bay', kind: 'VR', spec: 'Standalone headset · 3×3m' }
  ].map((s, i) => ({ ...s, order: i, active: true, ...meta(at(-120)) }));

  /* ---------- memberships ---------- */
  const H = 3600;
  const mem = (id, code, customerId, type, issuedDaysAgo, purchasedH, usedS, stamps, extra = {}) => {
    const issued = at(-issuedDaysAgo, 11);
    const expires = new Date(issued); expires.setFullYear(expires.getFullYear() + 1);
    return {
      id, code, customerId, type, issuedAt: iso(issued), expiresAt: iso(expires), status: 'active',
      stamps, rewardsRedeemed: 0, gamingSecondsPurchased: purchasedH * H, gamingSecondsUsed: usedS,
      renewals: [], suspendedReason: null, notes: '', ...meta(issued), ...extra
    };
  };
  const memberships = [
    mem('mem_01', 'CP-7KQ2-M9XA', C(1), 'all', 200, 10, 4 * H + 1500, 7),
    mem('mem_02', 'CP-R4TW-8HNE', C(4), 'gamer', 120, 10, 2 * H + 600, 3),
    mem('mem_03', 'CP-PX9D-3CVB', C(8), 'gamer', 60, 5, 4 * H + 1200, 2),
    mem('mem_04', 'CP-H6MZ-Q2LK', C(9), 'pup', 300, 0, 0, 6),
    mem('mem_05', 'CP-W3JF-5YRU', C(14), 'gamer', 353, 5, 1 * H, 4),
    mem('mem_06', 'CP-N8BS-T4GD', C(19), 'cozy', 30, 0, 0, 9),
    mem('mem_07', 'CP-Z2EC-6PWQ', C(23), 'all', 90, 10, 1 * H + 900, 5),
    mem('mem_08', 'CP-K5VA-9MFH', C(16), 'gamer', 400, 5, 3 * H, 1),
    mem('mem_09', 'CP-B7UL-2XTN', C(2), 'gamer', 45, 5, 5 * H, 0),
    mem('mem_10', 'CP-D3GY-8RKS', C(12), 'gamer', 150, 5, 0, 2, { status: 'suspended', suspendedReason: 'Chargeback under review (demo)' })
  ];
  const memStatus = (m) => (m.status === 'suspended' ? 'suspended' : (new Date(m.expiresAt) < now ? 'expired' : 'active'));
  for (const m of memberships) {
    const c = customers.find((x) => x.id === m.customerId);
    if (c) { c.membershipStatus = memStatus(m); if (!c.interests.includes('membership')) c.interests.push('membership'); }
  }

  const gsess = (id, membershipId, customerId, stationId, start, durationS, status, extra = {}) => ({
    id, membershipId, customerId, stationId, status,
    startedAt: iso(start), lastResumedAt: status === 'active' ? iso(start) : null,
    pausedAt: null, accumulatedSeconds: status === 'active' ? 0 : durationS,
    endedAt: status === 'ended' ? iso(new Date(start.getTime() + durationS * 1000)) : null,
    chargedSeconds: status === 'ended' ? durationS : 0, endReason: status === 'ended' ? 'staff' : null,
    flagged: false, staffId: 'usr_gaming', pauses: [], ...meta(start), ...extra
  });
  const gamingSessions = [
    gsess('gs_01', 'mem_02', C(4), 'stn_2', minsAgo(35), 0, 'active'),
    gsess('gs_02', 'mem_07', C(23), 'stn_3', minsAgo(70), 1500, 'paused', { pausedAt: iso(minsAgo(45)), pauses: [{ at: iso(minsAgo(45)), reason: 'Snack break' }] }),
    gsess('gs_03', 'mem_01', C(1), 'stn_1', at(-1, 18), 2 * H, 'ended'),
    gsess('gs_04', 'mem_03', C(8), 'stn_5', at(-2, 19), 4 * H + 1200, 'ended'),
    gsess('gs_05', 'mem_02', C(4), 'stn_2', at(-4, 20), 2 * H + 600, 'ended'),
    gsess('gs_06', 'mem_09', C(2), 'stn_4', at(-6, 17), 5 * H, 'ended'),
    gsess('gs_07', 'mem_01', C(1), 'stn_6', at(-8, 16), 2 * H + 1500, 'ended'),
    gsess('gs_08', 'mem_05', C(14), 'stn_1', at(-10, 21), H, 'ended'),
    gsess('gs_09', 'mem_07', C(23), 'stn_3', at(-15, 15), H + 900, 'ended'),
    gsess('gs_10', 'mem_08', C(16), 'stn_2', at(-60, 15), 3 * H, 'ended')
  ];

  /* ---------- campaigns ---------- */
  const campaigns = [
    { id: 'cmp_groom', name: 'Pawsome Weekend Grooming', platform: 'instagram', status: 'active', objective: 'Grooming bookings', interest: 'grooming', startDate: iso(at(-20)), endDate: iso(at(25)), budgetPaise: 1500000 },
    { id: 'cmp_retro', name: 'Retro Game Night Launch', platform: 'instagram', status: 'active', objective: 'Gaming studio sign-ups', interest: 'gaming', startDate: iso(at(-9)), endDate: iso(at(20)), budgetPaise: 2000000 },
    { id: 'cmp_monsoon', name: 'Monsoon Café Menu', platform: 'instagram', status: 'ended', objective: 'Café footfall', interest: 'cafe', startDate: iso(at(-70)), endDate: iso(at(-35)), budgetPaise: 800000 }
  ].map((c) => ({ ...c, simulated: true, ...meta(at(-25)) }));

  /* ---------- leads ---------- */
  const leadRows = [
    ['Mira Saxena', '9000020201', 'grooming', 'instagram', 'new', 'high', 0, 'cmp_groom', 'usr_crm', 'Asked about spa day for a Shih Tzu.'],
    ['Rahul Khanna', '9000020202', 'gaming', 'instagram', 'new', 'medium', 1, 'cmp_retro', 'usr_crm', 'Wants a 10-hour pack for weekend.'],
    ['Neha Sood', '9000020203', 'events', 'website', 'contacted', 'medium', 0, null, 'usr_crm', 'Birthday party for 12 kids, needs café space.'],
    ['Imran Sheikh', '9000020204', 'membership', 'whatsapp', 'follow_up', 'high', -1, null, 'usr_manager', 'Comparing All Access vs Gamer Pass.'],
    ['Shreya Pillai', '9000020205', 'grooming', 'referral', 'follow_up', 'medium', 0, null, 'usr_crm', 'Referred by Zara. Two cats.'],
    ['Gaurav Mishra', '9000020206', 'gaming', 'walk_in', 'booked', 'low', 2, null, 'usr_gaming', 'Booked trial hour Saturday.'],
    ['Alisha Dsouza', '9000020207', 'cafe', 'instagram', 'contacted', 'low', 3, 'cmp_monsoon', 'usr_crm', 'Corporate coffee order enquiry.'],
    ['Varun Bhat', '9000020208', 'gaming', 'instagram', 'new', 'medium', null, 'cmp_retro', null, 'Commented on reel: “price for VR?”'],
    ['Sanya Kapoor', '9000020209', 'grooming', 'website', 'booked', 'high', 1, null, 'usr_groom1', 'Booked full groom — awaiting deposit.'],
    ['Tejas Patil', '9000020210', 'events', 'manual', 'lost', 'low', null, null, 'usr_crm', 'Chose another venue.'],
    ['Zara Khan', '9000010109', 'membership', 'instagram', 'converted', 'medium', null, 'cmp_groom', 'usr_crm', 'Matched existing customer; upgraded to Pup Pal.'],
    ['Karan Sethi', '9000020212', 'gaming', 'referral', 'contacted', 'medium', -2, null, 'usr_gaming', 'Esports team practice slots.'],
    ['Nandini Rao', '9000020213', 'cafe', 'walk_in', 'new', 'low', 4, null, null, 'Loved the paw-print latte.'],
    ['Abhishek Jain', '9000020214', 'grooming', 'whatsapp', 'follow_up', 'medium', 1, null, 'usr_groom2', 'Senior dog, needs gentle handling.'],
    ['Fatima Ali', '9000020215', 'events', 'instagram', 'new', 'high', 0, 'cmp_retro', 'usr_crm', 'Wants to host a retro tournament.'],
    ['Riya Thomas', '9000010119', 'membership', 'website', 'converted', 'high', null, null, 'usr_manager', 'Converted to Cozy Club.'],
    ['Manav Arora', '9000020217', 'gaming', 'instagram', 'lost', 'low', null, 'cmp_retro', 'usr_gaming', 'Too far from home.'],
    ['Ira Chauhan', '9000020218', 'grooming', 'instagram', 'contacted', 'medium', 2, 'cmp_groom', 'usr_crm', 'Asked for weekend slots.']
  ];
  const leads = leadRows.map(([name, phone, interest, source, status, priority, fu, campaignId, assigneeId, notes], i) => {
    const created = at(-(i % 6) - (status === 'converted' || status === 'lost' ? 12 : 0), 9 + (i % 9), (i * 7) % 60);
    const email = `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`;
    return {
      id: `lead_${String(i + 1).padStart(2, '0')}`, name, phone, phoneNormalized: phone, email, emailNormalized: email,
      interest, source, status, priority, assigneeId, campaignId,
      followUpAt: fu == null ? null : iso(at(fu, 11 + (i % 5))),
      notes, externalRef: source === 'instagram' ? `ig_seed_${i + 1}` : null,
      convertedCustomerId: null, convertedAt: status === 'converted' ? iso(at(-5)) : null,
      lostReason: status === 'lost' ? notes : null,
      consent: { whatsapp: true, marketing: true },
      ...meta(created)
    };
  });
  leads.find((l) => l.id === 'lead_11').convertedCustomerId = C(9);
  leads.find((l) => l.id === 'lead_16').convertedCustomerId = C(19);

  /* ---------- automation rules ---------- */
  const automationRules = [
    { id: 'rule_welcome', trigger: 'enquiry_welcome', name: 'Enquiry welcome', enabled: true, offsetMinutes: 0, template: 'Hi {{customer}}! 🐾 Thanks for reaching out to Cups & Pups. We’ve noted your interest and a team member will message you shortly.' },
    { id: 'rule_groom_confirm', trigger: 'grooming_confirmation', name: 'Grooming confirmation', enabled: true, offsetMinutes: 0, template: 'Hi {{customer}}, {{pet}}’s grooming is confirmed for {{appointment_date}}. Reply here if you need to reschedule.' },
    { id: 'rule_groom_remind', trigger: 'grooming_reminder', name: 'Grooming reminder', enabled: true, offsetMinutes: -1440, template: 'Reminder: {{pet}} has a grooming appointment on {{appointment_date}}. See you both soon! ✂️' },
    { id: 'rule_groom_done', trigger: 'grooming_completion', name: 'Grooming completed', enabled: true, offsetMinutes: 0, template: '{{pet}} is fresh, fluffy and ready for pickup, {{customer}}! 🛁' },
    { id: 'rule_low_balance', trigger: 'gaming_low_balance', name: 'Low gaming balance', enabled: true, offsetMinutes: 0, template: 'Heads up {{customer}} — your pass {{membership_id}} has {{remaining_hours}} of studio time left. Top up at the counter. 🎮' },
    { id: 'rule_mem_expiry', trigger: 'membership_expiry', name: 'Membership expiry', enabled: true, offsetMinutes: -10080, template: 'Hi {{customer}}, your Cups & Pups pass {{membership_id}} expires on {{expiry_date}}. Renew to keep your stamps and perks!' },
    { id: 'rule_event_reg', trigger: 'event_registration', name: 'Event registration', enabled: true, offsetMinutes: 0, template: 'You’re in, {{customer}}! 🎉 Registration confirmed for {{event_name}} on {{event_date}}.' },
    { id: 'rule_event_remind', trigger: 'event_reminder', name: 'Event reminder', enabled: false, offsetMinutes: -1440, template: 'See you tomorrow at {{event_name}}, {{customer}}! Doors open 30 minutes early.' }
  ].map((r) => ({ ...r, channel: 'whatsapp', simulated: true, ...meta(at(-60)) }));

  /* ---------- messages (simulated history) ---------- */
  const msg = (id, ruleId, trigger, customerId, body, status, when, extra = {}) => ({
    id, ruleId, trigger, customerId, channel: 'whatsapp', to: customers.find((c) => c.id === customerId)?.phone || '',
    body, status, scheduledFor: iso(when), sentAt: status === 'sent' ? iso(when) : null,
    attempts: status === 'scheduled' ? 0 : 1, error: null, dedupeKey: `seed:${id}`, simulated: true,
    relatedType: null, relatedId: null, ...meta(when), ...extra
  });
  const messages = [
    msg('msg_01', 'rule_groom_done', 'grooming_completion', C(1), 'Biscuit is fresh, fluffy and ready for pickup, Aanya Sharma! 🛁', 'sent', at(0, 10, 50), { relatedType: 'appointment', relatedId: 'apt_01', dedupeKey: 'grooming_completion:apt_01' }),
    msg('msg_02', 'rule_groom_confirm', 'grooming_confirmation', C(7), `Hi Sneha Kulkarni, Bruno’s grooming is confirmed for ${at(0, 14).toDateString()} 2:00 pm. Reply here if you need to reschedule.`, 'sent', at(-2, 10), { relatedType: 'appointment', relatedId: 'apt_03', dedupeKey: 'grooming_confirmation:apt_03' }),
    msg('msg_03', 'rule_low_balance', 'gaming_low_balance', C(8), 'Heads up Aditya Malhotra — your pass CP-PX9D-3CVB has 0.7 h of studio time left. Top up at the counter. 🎮', 'failed', at(-2, 23, 30), { error: 'Simulated provider timeout', dedupeKey: 'gaming_low_balance:gs_04' }),
    msg('msg_04', 'rule_welcome', 'enquiry_welcome', null, 'Hi Mira Saxena! 🐾 Thanks for reaching out to Cups & Pups…', 'sent', at(0, 9, 5), { to: '9000020201', leadId: 'lead_01', dedupeKey: 'enquiry_welcome:lead_01' }),
    msg('msg_05', 'rule_event_reg', 'event_registration', C(5), 'You’re in, Priya Nair! 🎉 Registration confirmed for Puppy Social Hour.', 'sent', at(-1, 18), { relatedType: 'registration', relatedId: 'reg_01', dedupeKey: 'event_registration:reg_01' }),
    msg('msg_06', 'rule_welcome', 'enquiry_welcome', null, 'Hi Nandini Rao! 🐾 Thanks for reaching out…', 'skipped', at(-1, 12), { to: '9000020213', leadId: 'lead_13', error: 'No WhatsApp consent recorded', dedupeKey: 'enquiry_welcome:lead_13' })
  ];

  /* ---------- billing-owned: menu, tables, inventory, orders, invoices, payments ---------- */
  // Prices are provisional demo values in integer paise. Recipes deduct inventory (g / ml / pcs) at checkout.
  const R = (...pairs) => pairs.map(([itemId, qty]) => ({ itemId, qty }));
  const menuRows = [
    // id, name, category, paise, description, recipe, kitchen
    ['mnu_esp', 'Espresso', 'coffee', 12000, 'A short, syrupy double shot of our house Arabica.', R(['inv_beans', 18])],
    ['mnu_capp', 'Cappuccino', 'coffee', 18000, 'Double shot under a deep cap of silky foam.', R(['inv_beans', 18], ['inv_milk', 150])],
    ['mnu_latte', 'Café latte', 'coffee', 19000, 'Mellow, milky and made for lingering.', R(['inv_beans', 18], ['inv_milk', 220])],
    ['mnu_paw', 'Paw-print latte', 'coffee', 24000, 'Our signature latte with cocoa paw-print art.', R(['inv_beans', 18], ['inv_milk', 200], ['inv_cocoa', 5])],
    ['mnu_mocha', 'Mocha', 'coffee', 22000, 'Espresso, steamed milk and dark cocoa.', R(['inv_beans', 18], ['inv_milk', 180], ['inv_cocoa', 20])],
    ['mnu_chai', 'Masala chai', 'tea', 12000, 'Assam leaves simmered with ginger, cardamom and milk.', R(['inv_tea', 6], ['inv_spice', 3], ['inv_milk', 120], ['inv_sugar', 10])],
    ['mnu_lemongrass', 'Lemongrass green tea', 'tea', 13000, 'Light, bright and caffeine-gentle.', R(['inv_tea', 4])],
    ['mnu_brew', 'Cold brew', 'cold', 22000, 'Steeped for 18 hours, served over big ice.', R(['inv_beans', 30])],
    ['mnu_iced', 'Iced latte', 'cold', 21000, 'Double shot, cold milk, lots of ice.', R(['inv_beans', 18], ['inv_milk', 200])],
    ['mnu_lemonade', 'Mint lemonade', 'cold', 14000, 'Fresh mint, lime and a little fizz.', R(['inv_lemonade', 60])],
    ['mnu_soda', 'Sparkling water', 'cold', 8000, 'Chilled 330 ml bottle.', R(['inv_soda', 1]), false],
    ['mnu_garlic', 'Cheesy garlic bread', 'snacks', 17000, 'Sourdough, garlic butter, bubbling cheese.', R(['inv_bread', 2], ['inv_cheese', 1])],
    ['mnu_fries', 'Masala fries', 'snacks', 15000, 'Crisp fries with our house spice dust.', []],
    ['mnu_cookie', 'Oat & raisin cookie', 'snacks', 7000, 'Baked every morning.', R(['inv_cookies', 1]), false],
    ['mnu_chips', 'Masala chips', 'snacks', 6000, 'Grab-and-go packet.', R(['inv_chips', 1]), false],
    ['mnu_pesto', 'Pesto paneer sandwich', 'sandwiches', 28000, 'Grilled paneer, basil pesto and cheese on sourdough.', R(['inv_bread', 2], ['inv_paneer', 80], ['inv_cheese', 1])],
    ['mnu_avo', 'Avocado toast', 'sandwiches', 32000, 'Smashed avocado, chilli flakes, lime, sourdough.', R(['inv_bread', 2], ['inv_avocado', 1])],
    ['mnu_club', 'Veg club sandwich', 'sandwiches', 26000, 'Triple-decker with slaw and cheese.', R(['inv_bread', 3], ['inv_cheese', 1])],
    ['mnu_brownie', 'Walnut brownie', 'desserts', 16000, 'Fudgy, nutty, warm if you like.', R(['inv_brownie', 1])],
    ['mnu_cheese', 'Blueberry cheesecake', 'desserts', 26000, 'Baked New York style, blueberry compote.', []],
    ['mnu_sundae', 'Brownie sundae', 'desserts', 24000, 'Warm brownie, vanilla ice cream, chocolate sauce.', R(['inv_brownie', 1], ['inv_icecream', 100])],
    ['mnu_bowl', 'Paneer tikka rice bowl', 'meals', 34000, 'Charred paneer, jeera rice, mint chutney.', R(['inv_paneer', 120], ['inv_rice', 150])],
    ['mnu_pasta', 'Arrabbiata penne', 'meals', 31000, 'Slow tomato sauce with a chilli kick.', []],
    ['mnu_khichdi', 'Comfort khichdi bowl', 'meals', 24000, 'Moong dal khichdi with ghee and papad.', R(['inv_rice', 120])],
    ['mnu_fuel', 'Gamer fuel combo', 'specials', 39900, 'Cold brew + cheesy garlic bread for long sessions.', R(['inv_beans', 30], ['inv_bread', 2], ['inv_cheese', 1])],
    ['mnu_hotchoc', 'Marshmallow hot chocolate', 'specials', 19000, 'Thick cocoa topped with toasted marshmallows.', R(['inv_milk', 200], ['inv_cocoa', 25])],
    ['mnu_pupcup', 'Pup cup (dog-safe)', 'specials', 9000, 'Dog-safe frozen yoghurt treat for your pup.', R(['inv_treats', 80])]
  ];
  const menuItems = menuRows.map(([id, name, category, pricePaise, description, recipe, kitchen = true], i) => ({
    id, name, category, pricePaise, description, recipe, kitchen, available: id !== 'mnu_pasta', archived: false, vegetarian: true, image: null, sortOrder: i, ...meta(at(-120))
  }));
  const tables = Array.from({ length: 8 }, (_, i) => ({
    id: `tbl_${i + 1}`, code: `TBL-${String(i + 1).padStart(3, '0')}`, name: `Table ${String(i + 1).padStart(2, '0')}`, seats: i < 4 ? 2 : 4,
    zone: i < 5 ? 'Café floor' : 'Garden', active: true, sortOrder: i, ...meta(at(-120))
  }));
  const invRows = [
    // id, name, sku, category, unit, quantity, reorderLevel, unitCostPaise (per unit), supplier
    ['inv_beans', 'Arabica coffee beans', 'BEAN-01', 'ingredients', 'g', 18000, 3000, 120, 'Hillside Roasters'],
    ['inv_milk', 'Whole milk', 'MILK-01', 'beverages', 'ml', 42000, 10000, 6, 'Nandi Dairy Co.'],
    ['inv_oat', 'Oat milk', 'MILK-02', 'beverages', 'ml', 4000, 5000, 25, 'Nandi Dairy Co.'],
    ['inv_tea', 'Assam tea leaves', 'TEA-01', 'ingredients', 'g', 2500, 500, 80, 'Brahmaputra Leaf Traders'],
    ['inv_spice', 'Chai spice mix', 'TEA-02', 'ingredients', 'g', 900, 300, 150, 'Brahmaputra Leaf Traders'],
    ['inv_cocoa', 'Dark cocoa powder', 'BAKE-01', 'ingredients', 'g', 2000, 500, 90, 'Cocoa Corner'],
    ['inv_sugar', 'Sugar', 'BAKE-02', 'ingredients', 'g', 15000, 3000, 5, 'Daily Mart Wholesale'],
    ['inv_bread', 'Sourdough slices', 'BAKE-03', 'ingredients', 'pcs', 60, 20, 1500, 'Crumb & Co. Bakery'],
    ['inv_cheese', 'Cheese slices', 'DAIRY-01', 'ingredients', 'pcs', 40, 20, 1200, 'Nandi Dairy Co.'],
    ['inv_paneer', 'Paneer', 'DAIRY-02', 'ingredients', 'g', 3000, 1000, 45, 'Nandi Dairy Co.'],
    ['inv_avocado', 'Avocados', 'PROD-01', 'ingredients', 'pcs', 6, 8, 6000, 'Greenleaf Produce'],
    ['inv_rice', 'Jeera rice (raw)', 'GRAIN-01', 'ingredients', 'g', 10000, 2000, 12, 'Daily Mart Wholesale'],
    ['inv_icecream', 'Vanilla ice cream', 'DAIRY-03', 'ingredients', 'ml', 4000, 2000, 30, 'Polar Scoops'],
    ['inv_brownie', 'Walnut brownies (baked)', 'BAKE-04', 'packaged', 'pcs', 12, 6, 4000, 'Crumb & Co. Bakery'],
    ['inv_lemonade', 'Mint lemonade base', 'BEV-01', 'beverages', 'ml', 3000, 1000, 20, 'Greenleaf Produce'],
    ['inv_soda', 'Sparkling water 330 ml', 'BEV-02', 'beverages', 'pcs', 48, 24, 3500, 'Daily Mart Wholesale'],
    ['inv_cookies', 'Oat & raisin cookies', 'PACK-01', 'packaged', 'pcs', 30, 12, 2500, 'Crumb & Co. Bakery'],
    ['inv_chips', 'Masala chips packets', 'PACK-02', 'packaged', 'pcs', 25, 10, 2000, 'Daily Mart Wholesale'],
    ['inv_treats', 'Pup cup base (dog-safe)', 'PET-01', 'packaged', 'g', 4000, 1000, 40, 'Happy Tails Supplies'],
    ['inv_shampoo', 'Oatmeal pet shampoo', 'GRM-01', 'cleaning', 'ml', 6000, 1500, 15, 'Happy Tails Supplies'],
    ['inv_sanitiser', 'Surface sanitiser', 'CLN-01', 'cleaning', 'ml', 5000, 1000, 8, 'CleanSweep Supplies'],
    ['inv_cups', 'Takeaway cups (12 oz)', 'CONS-01', 'consumables', 'pcs', 400, 150, 600, 'EcoPack Supplies'],
    ['inv_napkins', 'Paper napkins', 'CONS-02', 'consumables', 'pcs', 1200, 300, 50, 'EcoPack Supplies']
  ];
  const inventoryItems = invRows.map(([id, name, sku, category, unit, quantity, reorderLevel, unitCostPaise, supplier]) => ({
    id, name, sku, category, unit, quantity, reorderLevel, unitCostPaise, supplier: `${supplier} (fictional)`, archived: false, ...meta(at(-60))
  }));
  const stockMovements = inventoryItems.map((it) => ({
    id: `stk_open_${it.id}`, itemId: it.id, type: 'opening', delta: it.quantity, balanceAfter: it.quantity, reason: 'Opening stock (seed)', refType: null, refId: null, actorId: 'usr_inventory', ...meta(at(-60))
  }));
  const billingSettings = {
    id: 'billing', taxBps: RULES.defaultTaxBps, taxLabel: 'GST', roundOff: true, recipeDeduction: true, kitchenSound: false,
    receiptHeader: '12 Fictional Lane, Indiranagar, Bengaluru', gstin: 'DEMO-GSTIN-NOT-REAL', receiptFooter: 'Thank you — paws & play again soon!',
    modifiers: [
      { id: 'mod_oat', name: 'Oat milk', pricePaise: 4000, categories: ['coffee', 'tea', 'cold'], recipe: R(['inv_oat', 150]) },
      { id: 'mod_shot', name: 'Extra shot', pricePaise: 5000, categories: ['coffee', 'cold'], recipe: R(['inv_beans', 9]) },
      { id: 'mod_decaf', name: 'Decaf', pricePaise: 0, categories: ['coffee'], recipe: [] },
      { id: 'mod_lesssugar', name: 'Less sugar', pricePaise: 0, categories: ['coffee', 'tea', 'cold'], recipe: [] },
      { id: 'mod_noice', name: 'No ice', pricePaise: 0, categories: ['cold'], recipe: [] },
      { id: 'mod_cheese', name: 'Extra cheese', pricePaise: 3000, categories: ['snacks', 'sandwiches', 'meals'], recipe: R(['inv_cheese', 1]) },
      { id: 'mod_scoop', name: 'Ice-cream scoop', pricePaise: 6000, categories: ['desserts'], recipe: R(['inv_icecream', 80]) },
      { id: 'mod_spicy', name: 'Make it spicy', pricePaise: 0, categories: ['snacks', 'sandwiches', 'meals'], recipe: [] }
    ],
    ...meta()
  };
  settings.push(billingSettings);

  const orders = []; const invoices = []; const payments = [];
  let orderNo = 1001;
  const addPaidOrder = (when, customerId, lines, kind = 'cafe', source = 'billing', extra = {}) => {
    const subtotal = lines.reduce((s, l) => s + l.totalPaise, 0);
    const tax = Math.round(subtotal * RULES.gstRate);
    const n = orderNo++;
    const oid = `ord_${n}`; const iid = `inv_${n}`; const pid = `pay_${n}`;
    const method = pick(['upi', 'upi', 'card', 'cash']);
    orders.push({ id: oid, orderNumber: `O-${n}`, kind, source, channel: kind === 'cafe' ? pick(['dine_in', 'takeaway']) : 'crm', customerId, tableId: kind === 'cafe' ? pick(tables).id : null, status: 'paid', lines, subtotalPaise: subtotal, discountPaise: 0, taxPaise: tax, roundOffPaise: 0, totalPaise: subtotal + tax, idempotencyKey: `seed:order:${n}`, invoiceId: iid, meta: {}, createdBy: kind === 'cafe' ? 'usr_cashier' : 'usr_manager', paidAt: iso(when), tableReleasedAt: kind === 'cafe' ? iso(when) : null, ...meta(when), ...extra });
    invoices.push({ id: iid, invoiceNumber: `INV-${n}`, orderId: oid, orderNumber: `O-${n}`, customerId, lines, subtotalPaise: subtotal, discountPaise: 0, taxPaise: tax, taxBps: RULES.defaultTaxBps, roundOffPaise: 0, totalPaise: subtotal + tax, status: 'paid', channel: null, tableId: null, cashierId: kind === 'cafe' ? 'usr_cashier' : 'usr_manager', issuedAt: iso(when), paidAt: iso(when), idempotencyKey: `seed:invoice:${n}`, ...meta(when) });
    payments.push({ id: pid, invoiceId: iid, orderId: oid, customerId, amountPaise: subtotal + tax, tenderedPaise: subtotal + tax, changePaise: 0, method, status: 'captured', simulated: method !== 'cash', source: 'billing', paidAt: iso(when), ...meta(when) });
    return oid;
  };
  const line = (item, qty = 1, type = 'menuItem') => ({ lineId: `ln_${orderNo}_${item.id}`, itemType: type, refId: item.id, name: item.name, category: item.category || null, qty, unitPaise: item.pricePaise, modifiers: [], note: '', totalPaise: item.pricePaise * qty });
  for (let d = -29; d <= 0; d++) {
    const count = d === 0 ? 5 : 2 + Math.floor(rand() * 4);
    for (let k = 0; k < count; k++) {
      const hour = d === 0 ? Math.min(8 + k * 1, Math.max(8, now.getHours() - 1)) : 8 + Math.floor(rand() * 12);
      const when = at(d, hour, Math.floor(rand() * 60));
      if (when > now) continue;
      const lines = [line(pick(menuItems), 1 + Math.floor(rand() * 2))];
      if (rand() > 0.5) lines.push(line(pick(menuItems)));
      const customerId = rand() > 0.35 ? pick(customers).id : null;
      addPaidOrder(when, customerId, lines);
    }
  }
  // Grooming handed off earlier and paid through billing.
  for (const a of appointments.filter((x) => x.status === 'completed')) {
    const s = svc[a.serviceId];
    const oid = addPaidOrder(new Date(a.endAt), a.customerId, [line(s, 1, 'groomingService')], 'grooming', 'crm', { idempotencyKey: `grooming:${a.id}`, meta: { appointmentId: a.id } });
    a.billingOrderId = oid;
  }
  // Gaming packages purchased through billing.
  addPaidOrder(at(-10, 19), C(4), [line(gamingPackages[2], 1, 'gamingPackage')], 'gaming_topup', 'crm', { idempotencyKey: 'seed:topup:mem_02', meta: { membershipId: 'mem_02', seconds: 36000 } });
  addPaidOrder(at(-30, 18), C(23), [line(gamingPackages[2], 1, 'gamingPackage')], 'gaming_topup', 'crm', { idempotencyKey: 'seed:topup:mem_07', meta: { membershipId: 'mem_07', seconds: 36000 } });

  // Seeded orders/invoices share one number line; record table + channel on invoices too.
  for (const inv of invoices) { const o = orders.find((x) => x.id === inv.orderId); inv.channel = o.channel; inv.tableId = o.tableId; }

  /* ---------- live café floor right now: open table orders, a QR order, a held takeaway, kitchen tickets ---------- */
  const kitchenTickets = [];
  let kotNo = 100;
  const M = Object.fromEntries(menuItems.map((m) => [m.id, m]));
  const liveLine = (orderId, id, qty, sentQty, extra = {}) => {
    const it = M[id];
    return { lineId: `ln_${orderId}_${id}`, itemType: 'menuItem', refId: id, name: it.name, category: it.category, qty, unitPaise: it.pricePaise, basePaise: it.pricePaise, modifiers: [], note: '', totalPaise: it.pricePaise * qty, kitchen: it.kitchen, sentQty, ...extra };
  };
  const liveOrder = (oid, tableNo, channel, source, lines, createdMinsAgo, extra = {}) => {
    const n = orderNo++;
    const subtotal = lines.reduce((s2, l) => s2 + l.totalPaise, 0);
    const tax = Math.round(subtotal * RULES.defaultTaxBps / 10000);
    const raw = subtotal + tax;
    const roundOff = Math.round(raw / 100) * 100 - raw;
    const o = {
      id: oid, orderNumber: `O-${n}`, kind: 'cafe', source, channel, customerId: null, tableId: tableNo ? `tbl_${tableNo}` : null, status: 'open', lines,
      subtotalPaise: subtotal, discount: null, discountPaise: 0, taxBps: RULES.defaultTaxBps, taxPaise: tax, roundOffPaise: roundOff, totalPaise: raw + roundOff,
      idempotencyKey: `seed:live:${oid}`, invoiceId: null, held: false, billRequested: false, note: '', meta: {}, createdBy: source === 'website' ? null : 'usr_cashier', ...meta(minsAgo(createdMinsAgo)), ...extra
    };
    orders.push(o);
    return o;
  };
  const ticket = (o, items, status, createdMinsAgo, extra = {}) => {
    const k = ++kotNo;
    const created = minsAgo(createdMinsAgo);
    const history = [{ status: 'new', at: iso(created), by: o.createdBy }];
    const stepAt = (m) => iso(new Date(created.getTime() + m * 60000));
    if (['accepted', 'preparing', 'ready', 'served'].includes(status)) history.push({ status: 'accepted', at: stepAt(1), by: 'usr_kitchen' });
    if (['preparing', 'ready', 'served'].includes(status)) history.push({ status: 'preparing', at: stepAt(2), by: 'usr_kitchen' });
    if (['ready', 'served'].includes(status)) history.push({ status: 'ready', at: stepAt(Math.max(3, createdMinsAgo - 4)), by: 'usr_kitchen' });
    if (status === 'served') history.push({ status: 'served', at: stepAt(Math.max(4, createdMinsAgo - 2)), by: 'usr_cashier' });
    kitchenTickets.push({
      id: `kot_seed_${k}`, kotNumber: `KOT-${k}`, orderId: o.id, orderNumber: o.orderNumber, tableId: o.tableId, tableName: o.tableId ? tables.find((t) => t.id === o.tableId).name : null,
      channel: o.channel, source: o.source, items: items.map((l) => ({ lineId: l.lineId, name: l.name, qty: l.sentQty, modifiers: l.modifiers, note: l.note })),
      status, history, idempotencyKey: `seed:kot:${k}`, ...meta(created), updatedAt: history[history.length - 1].at, ...extra
    });
  };
  {
    const o2 = liveOrder('ord_live_t2', 2, 'dine_in', 'billing', [], 14);
    o2.lines = [liveLine(o2.id, 'mnu_capp', 2, 2), liveLine(o2.id, 'mnu_pesto', 1, 1, { note: 'No onions please' })];
    ticket(o2, o2.lines, 'preparing', 12);
    const o5 = liveOrder('ord_live_t5', 5, 'dine_in', 'billing', [], 22);
    o5.lines = [liveLine(o5.id, 'mnu_brew', 1, 1), liveLine(o5.id, 'mnu_avo', 1, 1), liveLine(o5.id, 'mnu_pupcup', 1, 1)];
    ticket(o5, o5.lines, 'ready', 20);
    const o3 = liveOrder('ord_live_t3', 3, 'dine_in', 'billing', [], 55, { billRequested: true, customerId: C(6) });
    o3.lines = [liveLine(o3.id, 'mnu_chai', 2, 2), liveLine(o3.id, 'mnu_garlic', 1, 1), liveLine(o3.id, 'mnu_brownie', 2, 2)];
    ticket(o3, o3.lines, 'served', 50);
    const o7 = liveOrder('ord_live_t7', 7, 'qr', 'website', [], 3, { guestName: 'Ishaan', note: 'Ordered from the table QR' });
    o7.lines = [liveLine(o7.id, 'mnu_iced', 2, 2), liveLine(o7.id, 'mnu_fries', 1, 1)];
    ticket(o7, o7.lines, 'new', 3);
    const held = liveOrder('ord_live_held', null, 'takeaway', 'billing', [], 9, { held: true, heldLabel: 'Kavya — waiting for friend' });
    held.lines = [liveLine(held.id, 'mnu_latte', 1, 0), liveLine(held.id, 'mnu_cookie', 2, 0)];
    for (const o of [o2, o5, o3, o7, held]) {
      o.subtotalPaise = o.lines.reduce((s2, l) => s2 + l.totalPaise, 0);
      o.taxPaise = Math.round(o.subtotalPaise * RULES.defaultTaxBps / 10000);
      const raw = o.subtotalPaise + o.taxPaise;
      o.roundOffPaise = Math.round(raw / 100) * 100 - raw;
      o.totalPaise = raw + o.roundOffPaise;
      if (o.lines.some((l) => l.sentQty > 0)) o.status = 'sent_to_kitchen';
    }
  }
  settings.push({ id: 'counters', order: orderNo, invoice: orderNo, kot: kotNo, ...meta() });

  /* ---------- website-owned: events & registrations ---------- */
  const events = [
    { id: 'evt_social', title: 'Puppy Social Hour', slug: 'puppy-social-hour', category: 'pets', startAt: iso(at(3, 17, 0)), endAt: iso(at(3, 19, 0)), venue: 'Garden lawn', capacity: 20, pricePaise: 29900, status: 'published', description: 'Off-leash play for small and medium pups, with pup cups and a photo corner.' },
    { id: 'evt_arcade', title: 'Retro Arcade Night', slug: 'retro-arcade-night', category: 'gaming', startAt: iso(at(6, 19, 30)), endAt: iso(at(6, 23, 0)), venue: 'Gaming studio', capacity: 24, pricePaise: 49900, status: 'published', description: 'Couch co-op classics, a high-score ladder and pixel-art cookies.' },
    { id: 'evt_latte', title: 'Latte Art Workshop', slug: 'latte-art-workshop', category: 'cafe', startAt: iso(at(10, 11, 0)), endAt: iso(at(10, 13, 0)), venue: 'Coffee bar', capacity: 10, pricePaise: 99900, status: 'published', description: 'Hearts, tulips and — yes — paw prints. Take home a milk jug.' },
    { id: 'evt_adopt', title: 'Adopt-a-Pal Drive', slug: 'adopt-a-pal', category: 'pets', startAt: iso(at(17, 10, 0)), endAt: iso(at(17, 16, 0)), venue: 'Whole venue', capacity: 80, pricePaise: 0, status: 'published', description: 'Meet rescue pups and kittens from partner shelters. Free entry.' },
    { id: 'evt_brunch', title: 'Board Game Brunch', slug: 'board-game-brunch', category: 'cafe', startAt: iso(at(-5, 11, 0)), endAt: iso(at(-5, 14, 0)), venue: 'Café floor', capacity: 16, pricePaise: 39900, status: 'published', description: 'Bottomless chai and a library of 60 board games.' }
  ].map((e) => ({ ...e, ...meta(at(-25)) }));
  const regRows = [
    ['reg_01', 'evt_social', C(5), 1, 'paid', 'registered'], ['reg_02', 'evt_social', C(1), 2, 'paid', 'registered'], ['reg_03', 'evt_social', C(9), 1, 'pending', 'registered'],
    ['reg_04', 'evt_social', C(15), 1, 'paid', 'registered'], ['reg_05', 'evt_arcade', C(8), 2, 'paid', 'registered'], ['reg_06', 'evt_arcade', C(18), 1, 'pending', 'registered'],
    ['reg_07', 'evt_arcade', C(4), 1, 'paid', 'registered'], ['reg_08', 'evt_arcade', C(22), 3, 'paid', 'registered'], ['reg_09', 'evt_latte', C(11), 1, 'paid', 'registered'],
    ['reg_10', 'evt_latte', C(19), 1, 'pending', 'registered'], ['reg_11', 'evt_adopt', C(21), 2, 'paid', 'registered'], ['reg_12', 'evt_brunch', C(11), 2, 'paid', 'checked_in'],
    ['reg_13', 'evt_brunch', C(24), 1, 'paid', 'checked_in'], ['reg_14', 'evt_brunch', C(5), 1, 'paid', 'no_show']
  ];
  const eventRegistrations = regRows.map(([id, eventId, customerId, tickets, paymentStatus, attendance], i) => {
    const ev = events.find((e) => e.id === eventId); const c = customers.find((x) => x.id === customerId);
    const created = at(-(6 - (i % 5)), 12 + (i % 6));
    return { id, eventId, customerId, name: c.name, phone: c.phone, email: c.email, tickets, paymentStatus, attendance, amountPaise: ev.pricePaise * tickets, paymentId: null, source: 'website', ...meta(created) };
  });

  const websiteContent = [
    { id: 'wc_hero', section: 'hero', title: 'Coffee, cuddles & co-op', body: 'A neighbourhood café where pups get pampered and players get their game on.', ...meta(at(-25)) },
    { id: 'wc_about', section: 'about', title: 'About Cups & Pups', body: 'Café, grooming salon, gaming studio and events venue — under one leafy roof.', ...meta(at(-25)) }
  ];

  /* ---------- activities (timeline + notifications) ---------- */
  const act = (id, type, customerId, entityId, summary, when, extra = {}) => ({ id, type, customerId, entityId, actorId: extra.actorId || 'usr_crm', summary, meta: extra.meta || {}, ...meta(when) });
  const activities = [
    act('act_01', 'grooming_completed', C(1), 'apt_01', 'Biscuit’s bath & blow-dry completed', at(0, 10, 45), { actorId: 'usr_groom1' }),
    act('act_02', 'gaming_started', C(4), 'gs_01', 'Started session on Pixel Den 2', minsAgo(35), { actorId: 'usr_gaming' }),
    act('act_03', 'lead_created', null, 'lead_01', 'New Instagram lead: Mira Saxena (Pawsome Weekend Grooming)', at(0, 9, 2)),
    act('act_04', 'instagram_import', null, 'cmp_groom', 'Instagram sync imported 2 leads, skipped 0 duplicates', minsAgo(190), { meta: { imported: 2, duplicates: 0, simulated: true } }),
    act('act_05', 'membership_stamp', C(19), 'mem_06', 'Stamp added — 9 of 10', at(-1, 9, 40), { actorId: 'usr_manager' }),
    act('act_06', 'customer_created', C(24), C(24), 'Customer profile created', at(-12, 10)),
    act('act_07', 'gaming_ended', C(8), 'gs_04', 'Ended session · 4h 20m deducted', at(-2, 23, 30), { actorId: 'usr_gaming' }),
    act('act_08', 'note', C(1), C(1), 'Called to confirm Rolo’s next haircut — prefers mornings', at(-4, 15), { actorId: 'usr_crm' }),
    act('act_09', 'membership_created', C(19), 'mem_06', 'Cozy Club pass issued', at(-30, 11), { actorId: 'usr_crm' }),
    act('act_10', 'lead_converted', C(9), 'lead_11', 'Lead Zara Khan converted — matched existing customer profile', at(-5, 13), { actorId: 'usr_crm' })
  ];

  return {
    settings, users, customers, leads, activities, memberships, gamingPackages, gamingStations, gamingSessions,
    pets, groomingServices, appointments, automationRules, messages, campaigns, menuItems, inventoryItems,
    stockMovements, tables, orders, kitchenTickets, invoices, payments, events, eventRegistrations,
    websiteContent, media: [], syncQueue: [], auditLogs: []
  };
}
