import { Customer, CustomerDetail, CustomerFilterCriteria, CustomerPageResult, ICustomerRepository, CustomerAddress, CustomerNote, CustomerBookingSummary, CustomerComplaintSummary } from '../domain/types';
import { httpClient } from '../../../core/api/httpClient';
import {
  clearSharedEntityKey,
  fetchRemainingPagesParallel,
  mapWithConcurrency,
} from '../../../core/api/paginatedFetch';
import { findRecordInPaginatedList } from '../../../core/api/entityResolution';
import {
  formatPhoneNumber,
  getCustomerPhone,
  setCustomerPhone,
  getCustomerEmail,
  setCustomerEmail,
  setCustomerName,
  clearPhoneDirectoryLookupCache,
  markCustomerDetailLookupAttempted,
  extractSearchMobileDigits,
  extractCanonicalMobileDigits,
  matchesPhoneDigits,
} from '../../../core/utils/phoneDirectory';

import { env } from '../../../core/config/env';
import { mapHttpErrorToDomainError } from '../../../core/errors/errorMapper';
import { ServerFailureError, NotFoundError } from '../../../core/errors/DomainError';
import { addCanonicalLocality, matchesLocalityFilterValue } from '../domain/localityOptions';

const MOCK_CUSTOMERS: CustomerDetail[] = [
  {
    id: 'C-1092',
    name: 'Anand Sharma',
    phone: '+91 98450 12312',
    unmaskedPhone: '+91 98450 12312',
    maskedPhone: '+91 98450 12312',
    maskedEmail: 'a****@gmail.com',
    locality: 'Kondapur',
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    totalBookings: 3,
    activeBookings: 1,
    registeredDate: 'Recent',
    preferredLanguage: 'English, Hindi',
    fullAddress: 'Flat 402, Aditya Sunshine, Raghavendra Colony, Kondapur, Hyderabad',
    totalSpendINR: 1497,
    openGrievances: 1,
    notes: ['Preferred morning trial slots', 'Requested Hindi/Telugu speaking housekeeper'],
    bookings: [
      { bookingId: 'B-84920', category: 'House Maid', workerName: 'Sunita Devi', status: 'CONFIRMED', date: 'Recent' },
      { bookingId: 'B-81204', category: 'Cook', workerName: 'Meena Bai', status: 'COMPLETED', date: 'Prior' },
      { bookingId: 'B-79012', category: 'Cleaning Helper', workerName: 'Ramesh Yadav', status: 'COMPLETED', date: 'Prior' },
    ],
    complaints: [
      {
        ticketId: 'TKT-1082',
        disputeCategory: 'SERVICE_QUALITY',
        serviceCategory: 'House Maid',
        status: 'IN_PROGRESS',
        createdAt: 'Recent',
        description: 'Trial maid arrived 45 minutes late and skipped kitchen cleaning duties.',
      },
    ],
  },
  {
    id: 'C-2091',
    name: 'Priya Reddy',
    phone: '+91 97450 23444',
    unmaskedPhone: '+91 97450 23444',
    maskedPhone: '+91 97450 23444',
    maskedEmail: 'p****@yahoo.com',
    locality: 'Gachibowli',
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    totalBookings: 1,
    activeBookings: 1,
    registeredDate: 'Recent',
    preferredLanguage: 'Telugu, English',
    fullAddress: 'Villa 18, Golf View Enclave, Financial District, Gachibowli, Hyderabad',
    totalSpendINR: 1999,
    openGrievances: 0,
    notes: ['Demands certified South Indian Cook'],
    bookings: [
      { bookingId: 'B-84912', category: 'Cook', workerName: undefined, status: 'MATCHING_IN_PROGRESS', date: 'Recent' },
    ],
    complaints: [],
  },
  {
    id: 'C-3810',
    name: 'Rajesh Kumar',
    phone: '+91 99450 34589',
    unmaskedPhone: '+91 99450 34589',
    maskedPhone: '+91 99450 34589',
    maskedEmail: 'r****@outlook.com',
    locality: 'Madhapur',
    status: 'SUSPENDED',
    verificationStatus: 'PENDING',
    totalBookings: 5,
    activeBookings: 0,
    registeredDate: 'Prior',
    preferredLanguage: 'Hindi',
    fullAddress: 'Plot 89, Silicon Valley Layout, Image Hospital Lane, Madhapur, Hyderabad',
    totalSpendINR: 2495,
    openGrievances: 0,
    notes: ['Suspended due to repeated payment chargeback dispute on trial fee'],
    bookings: [
      { bookingId: 'B-84890', category: 'Driver', workerName: 'Ramesh Yadav', status: 'TRIAL_SCHEDULED', date: 'Recent' },
      { bookingId: 'B-82110', category: 'Driver', workerName: 'Devendra Singh', status: 'CANCELLED', date: 'Prior' },
    ],
    complaints: [],
  },
  {
    id: 'C-4102',
    name: 'Sneha Patel',
    phone: '+91 96450 45631',
    unmaskedPhone: '+91 96450 45631',
    maskedPhone: '+91 96450 45631',
    maskedEmail: 's****@gmail.com',
    locality: 'HITEC City',
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    totalBookings: 2,
    activeBookings: 1,
    registeredDate: 'Recent',
    preferredLanguage: 'Gujarati, English',
    fullAddress: 'Tower B - 1201, My Home Bhooja, HITEC City, Hyderabad',
    totalSpendINR: 1298,
    openGrievances: 0,
    notes: ['Requested background-checked infant babysitter'],
    bookings: [
      { bookingId: 'B-84888', category: 'Babysitter', workerName: 'Kavita Kumari', status: 'REPLACEMENT_REQUESTED', date: 'Recent' },
      { bookingId: 'B-80911', category: 'Babysitter', workerName: 'Meena Bai', status: 'COMPLETED', date: 'Prior' },
    ],
    complaints: [],
  },
  {
    id: 'C-5520',
    name: 'Venkatesh Iyer',
    phone: '+91 94451 22377',
    unmaskedPhone: '+91 94451 22377',
    maskedPhone: '+91 94451 22377',
    maskedEmail: 'v****@gmail.com',
    locality: 'Kukatpally',
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    totalBookings: 1,
    activeBookings: 1,
    registeredDate: 'Recent',
    preferredLanguage: 'Tamil, Telugu',
    fullAddress: 'Phase 2, HIG-45, KPHB Colony, Kukatpally, Hyderabad',
    totalSpendINR: 499,
    openGrievances: 0,
    notes: ['Driver required for daily school pick & drop'],
    bookings: [
      { bookingId: 'B-84922', category: 'Driver', workerName: undefined, status: 'MATCHING_IN_PROGRESS', date: 'Recent' },
    ],
    complaints: [],
  },
  {
    id: 'C-6780',
    name: 'Neha Gupta',
    phone: '+91 93456 78955',
    unmaskedPhone: '+91 93456 78955',
    maskedPhone: '+91 93456 78955',
    maskedEmail: 'n****@gmail.com',
    locality: 'Jubilee Hills',
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    totalBookings: 4,
    activeBookings: 0,
    registeredDate: 'Prior',
    preferredLanguage: 'Hindi, English',
    fullAddress: 'Road No 36, Jubilee Hills, Hyderabad',
    totalSpendINR: 3996,
    openGrievances: 0,
    notes: ['Elderly companion trial scheduled'],
    bookings: [
      { bookingId: 'B-83119', category: 'Elderly Care', workerName: 'Anil Rao', status: 'COMPLETED', date: 'Prior' },
    ],
    complaints: [],
  },
];

function extractPhoneString(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (obj.masked) return String(obj.masked);
    if (obj.number) {
      const code = obj.countryCode ? `${obj.countryCode} ` : '';
      return `${code}${obj.number}`;
    }
    if (obj.nationalNumber) {
      const code = obj.countryCode ? `${obj.countryCode} ` : '+91 ';
      return `${code}${obj.nationalNumber}`;
    }
    if (obj.formatted) return String(obj.formatted);
  }
  return '';
}

function extractEmailString(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (obj.email) return String(obj.email);
    if (obj.address) return String(obj.address);
  }
  return '';
}

function maskCustomerEmail(email: string): string {
  const parts = email.split('@');
  if (parts.length === 2 && parts[0] && parts[1]) {
    const firstChar = parts[0][0];
    return `${firstChar}****@${parts[1]}`;
  }
  return 'c****@sevanest.internal';
}

const CUSTOMER_ADDRESS_CACHE_TTL_MS = 5 * 60 * 1000;

interface CachedCustomerAddressMeta {
  addresses?: Array<Record<string, unknown>>;
  locality?: string;
  city?: string;
  area?: string;
  fullAddress?: string;
  address?: string;
  cachedAt: number;
}

const customerDetailAddressCache = new Map<string, CachedCustomerAddressMeta>();
const customerDetailFetchedAtMap = new Map<string, number>();
const cachedCustomerLocalityMap = new Map<string, string>();
let unfilteredLocalityCatalogWarmed = false;

export function clearCustomerDetailAddressCache(): void {
  customerDetailAddressCache.clear();
  customerDetailFetchedAtMap.clear();
  cachedCustomerLocalityMap.clear();
  unfilteredLocalityCatalogWarmed = false;
  clearSharedEntityKey('customers:all');
  clearPhoneDirectoryLookupCache();
}

function hasFreshDetailFetch(id: string, userId?: string): boolean {
  const now = Date.now();
  for (const key of [id, userId]) {
    if (!key) continue;
    const ts = customerDetailFetchedAtMap.get(key);
    if (ts && now - ts < CUSTOMER_ADDRESS_CACHE_TTL_MS) {
      return true;
    }
    if (ts) customerDetailFetchedAtMap.delete(key);
  }
  return false;
}

function cacheCustomerContactsFromDetail(target: Record<string, unknown>, fallbackId?: string): void {
  const profileObj = (target.profile && typeof target.profile === 'object' ? target.profile : {}) as Record<string, unknown>;
  const userObj = (target.user && typeof target.user === 'object' ? target.user : {}) as Record<string, unknown>;
  const id = String(target.id || target.customerId || target._id || fallbackId || '');
  const userId = String(target.userId || userObj.id || '') || undefined;
  const keys = [fallbackId, id, userId].filter(Boolean) as string[];

  const name = String(
    target.name ||
    target.fullName ||
    profileObj.fullName ||
    profileObj.name ||
    userObj.fullName ||
    userObj.name ||
    ''
  ).trim();
  if (name && name.toLowerCase() !== 'customer' && name.toLowerCase() !== 'user') {
    keys.forEach((k) => setCustomerName(k, name));
  }

  const rawMobile = extractPhoneString(
    target.unmaskedPhone ||
    target.mobile ||
    target.phone ||
    target.phoneNumber ||
    profileObj.mobile ||
    profileObj.phone ||
    userObj.mobile ||
    userObj.phone
  ).trim();
  if (rawMobile && !rawMobile.includes('*')) {
    keys.forEach((k) => setCustomerPhone(k, rawMobile));
  }

  const rawEmail = extractEmailString(
    target.unmaskedEmail ||
    target.email ||
    profileObj.email ||
    userObj.email
  ).trim();
  if (rawEmail && !rawEmail.includes('*')) {
    keys.forEach((k) => setCustomerEmail(k, rawEmail));
  }
}

function cacheCustomerAddressesFromDetail(raw: Record<string, unknown>, fallbackId?: string): void {
  const profileObj = (raw.profile && typeof raw.profile === 'object' ? raw.profile : {}) as Record<string, unknown>;
  const userObj = (raw.user && typeof raw.user === 'object' ? raw.user : {}) as Record<string, unknown>;
  const id = String(raw.id || raw.customerId || raw._id || fallbackId || '');
  const userId = String(raw.userId || userObj.id || '') || undefined;
  const addresses = Array.isArray(raw.addresses) ? (raw.addresses as Array<Record<string, unknown>>) : undefined;
  const meta: CachedCustomerAddressMeta = {
    ...(addresses ? { addresses } : {}),
    ...(raw.locality || profileObj.locality ? { locality: String(raw.locality || profileObj.locality) } : {}),
    ...(raw.city || profileObj.city ? { city: String(raw.city || profileObj.city) } : {}),
    ...(raw.area ? { area: String(raw.area) } : {}),
    ...(raw.fullAddress || profileObj.fullAddress ? { fullAddress: String(raw.fullAddress || profileObj.fullAddress) } : {}),
    ...(raw.address || profileObj.address ? { address: String(raw.address || profileObj.address) } : {}),
    cachedAt: Date.now(),
  };

  if (id) customerDetailAddressCache.set(id, meta);
  if (userId) customerDetailAddressCache.set(userId, meta);
  if (fallbackId && fallbackId !== id) customerDetailAddressCache.set(fallbackId, meta);

  const rawPhone = extractPhoneString(
    raw.unmaskedPhone ||
    raw.mobile ||
    raw.phone ||
    profileObj.mobile ||
    profileObj.phone ||
    userObj.mobile ||
    userObj.phone ||
    ''
  );
  if (rawPhone && !rawPhone.includes('*')) {
    if (id) setCustomerPhone(id, rawPhone);
    if (userId) setCustomerPhone(userId, rawPhone);
    if (fallbackId && fallbackId !== id) setCustomerPhone(fallbackId, rawPhone);
  }

  const rawEmail = extractEmailString(
    raw.unmaskedEmail ||
    raw.email ||
    profileObj.email ||
    userObj.email ||
    ''
  );
  if (rawEmail && !rawEmail.includes('*')) {
    if (id) setCustomerEmail(id, rawEmail);
    if (userId) setCustomerEmail(userId, rawEmail);
    if (fallbackId && fallbackId !== id) setCustomerEmail(fallbackId, rawEmail);
  }
}

function getFreshCachedAddresses(id?: string, userId?: string): CachedCustomerAddressMeta | undefined {
  const now = Date.now();
  const entry = (id ? customerDetailAddressCache.get(id) : undefined) || (userId ? customerDetailAddressCache.get(userId) : undefined);
  if (!entry) return undefined;
  if (now - entry.cachedAt > CUSTOMER_ADDRESS_CACHE_TTL_MS) {
    if (id) customerDetailAddressCache.delete(id);
    if (userId) customerDetailAddressCache.delete(userId);
    return undefined;
  }
  return entry;
}

function formatUniqueAddressParts(parts: Array<unknown>): string {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    const text = String(part).trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      cleaned.push(text);
    }
  }
  return cleaned.join(', ');
}

export function mapBackendCustomerToCustomer(item: Record<string, unknown>): Customer {
  const userObj = (item.user && typeof item.user === 'object' ? item.user : {}) as Record<string, unknown>;
  const profileObj = (item.profile && typeof item.profile === 'object' ? item.profile : {}) as Record<string, unknown>;

  const id = String(item.id || item.customerId || item._id || userObj.id || '');
  const firstName = String(item.firstName || profileObj.firstName || userObj.firstName || '');
  const lastName = String(item.lastName || profileObj.lastName || userObj.lastName || '');
  const combinedName = [firstName, lastName].filter(Boolean).join(' ');
  const name = String(item.name || item.fullName || profileObj.fullName || userObj.fullName || combinedName || 'Customer User');

  const userId = String(item.userId || userObj.id || '') || undefined;
  const rawPhone = extractPhoneString(
    item.unmaskedPhone ||
    item.phone ||
    item.mobile ||
    item.phoneNumber ||
    profileObj.phone ||
    profileObj.mobile ||
    userObj.phone ||
    userObj.mobile ||
    ''
  );
  const cachedPhone = getCustomerPhone(id) || (userId ? getCustomerPhone(userId) : undefined);
  const rawCleanPhone = cachedPhone || (rawPhone && !rawPhone.includes('*') ? formatPhoneNumber(rawPhone) : undefined);
  if (rawCleanPhone) {
    setCustomerPhone(id, rawCleanPhone);
    if (userId) setCustomerPhone(userId, rawCleanPhone);
  }

  const maskedPhone = String(
    rawCleanPhone ||
    (rawPhone && !rawPhone.includes('*') ? formatPhoneNumber(rawPhone) : undefined) ||
    item.unmaskedPhone ||
    item.phone ||
    item.mobile ||
    item.maskedPhone ||
    item.mobileMasked ||
    profileObj.maskedPhone ||
    (rawPhone ? formatPhoneNumber(rawPhone) : '')
  );

  const rawEmail = extractEmailString(item.unmaskedEmail || item.email || profileObj.email || userObj.email || '');
  const cachedEmail = getCustomerEmail(id) || (userId ? getCustomerEmail(userId) : undefined);
  const rawCleanEmail = cachedEmail || (rawEmail && !rawEmail.includes('*') ? rawEmail : undefined);
  if (rawCleanEmail) {
    setCustomerEmail(id, rawCleanEmail);
    if (userId) setCustomerEmail(userId, rawCleanEmail);
  }

  const maskedEmail = String(
    item.maskedEmail ||
    item.emailMasked ||
    profileObj.maskedEmail ||
    (rawCleanEmail || (rawEmail ? maskCustomerEmail(rawEmail) : 'c****@sevanest.internal'))
  );

  const rawStatus = String(item.accountStatus || item.status || userObj.status || '').toUpperCase();
  const isSuspended = rawStatus === 'SUSPENDED' || rawStatus === 'INACTIVE' || rawStatus === 'BLOCKED';
  const status: Customer['status'] = isSuspended ? 'SUSPENDED' : 'ACTIVE';

  const cachedAddrMeta = getFreshCachedAddresses(id, userId);
  const inlineAddresses = Array.isArray(item.addresses) ? (item.addresses as Array<Record<string, unknown>>) : [];
  const rawAddresses = inlineAddresses.length > 0 ? inlineAddresses : (cachedAddrMeta?.addresses || []);
  const defaultAddr = rawAddresses.find((a) => Boolean(a?.isDefault)) || rawAddresses[0];
  const addrLocality = defaultAddr
    ? formatUniqueAddressParts([defaultAddr.area, defaultAddr.city])
    : '';
  const allAddressesFull = rawAddresses
    .map((addr) => formatUniqueAddressParts([addr.line, addr.line2, addr.area, addr.city, addr.pincode]))
    .filter(Boolean)
    .join(' | ');

  const locality = String(
    item.locality ||
    item.city ||
    profileObj.locality ||
    profileObj.city ||
    item.area ||
    cachedAddrMeta?.locality ||
    addrLocality ||
    cachedAddrMeta?.city ||
    cachedAddrMeta?.area ||
    'Hyderabad'
  );
  const resolvedCity = String(
    item.city ||
    profileObj.city ||
    cachedAddrMeta?.city ||
    ''
  ).trim();
  const rawAddressSummary = formatUniqueAddressParts([
    item.area || cachedAddrMeta?.area,
    item.locality || cachedAddrMeta?.locality,
    resolvedCity,
  ]);
  const fullAddressRaw = String(
    item.fullAddress ||
    allAddressesFull ||
    item.address ||
    profileObj.fullAddress ||
    profileObj.address ||
    cachedAddrMeta?.fullAddress ||
    cachedAddrMeta?.address ||
    rawAddressSummary ||
    ''
  ).trim();

  const rawExplicitBookingCount =
    item.totalBookings ??
    item.bookingsCount ??
    item.bookingCount;
  const hasExplicitBookingCount =
    rawExplicitBookingCount !== undefined &&
    rawExplicitBookingCount !== null &&
    rawExplicitBookingCount !== '' &&
    Number.isFinite(Number(rawExplicitBookingCount)) &&
    Number(rawExplicitBookingCount) >= 0;

  const totalBookings = Number(
    hasExplicitBookingCount
      ? rawExplicitBookingCount
      : (userId ? customerBookingCountCache.get(userId) : undefined) ??
        customerBookingCountCache.get(id) ??
        (Array.isArray(item.bookings) ? item.bookings.length : 0)
  );

  // Seed booking-count cache from batched list API fields so CustomersListPage skips per-row N+1 calls
  if (hasExplicitBookingCount) {
    if (id) customerBookingCountCache.set(id, totalBookings);
    if (userId) customerBookingCountCache.set(userId, totalBookings);
  }

  const registeredDate = String(
    item.registeredDate ||
    item.createdAt ||
    item.registrationDate ||
    userObj.createdAt ||
    'Recent'
  );

  const rawVerifStatus = String(
    item.verificationStatus ||
    item.kycStatus ||
    profileObj.verificationStatus ||
    profileObj.kycStatus ||
    ''
  ).toUpperCase();
  const verificationStatus: Customer['verificationStatus'] =
    rawVerifStatus === 'VERIFIED'
      ? 'VERIFIED'
      : rawVerifStatus === 'REJECTED'
        ? 'REJECTED'
        : 'PENDING';

  const preferredLanguage = String(item.preferredLanguage || profileObj.preferredLanguage || profileObj.language || '') || undefined;

  return {
    id,
    userId,
    name,
    maskedPhone,
    maskedEmail,
    locality,
    ...(fullAddressRaw ? { fullAddress: fullAddressRaw } : {}),
    status,
    verificationStatus,
    totalBookings,
    registeredDate,
    preferredLanguage,
    phone: rawCleanPhone,
    unmaskedPhone: rawCleanPhone,
    mobile: rawCleanPhone,
    email: rawCleanEmail,
    unmaskedEmail: rawCleanEmail,
  };
}

export function mapBackendCustomerDetailToCustomerDetail(
  data: Record<string, unknown>,
  etag?: string,
  fetchedNotes?: Array<string | CustomerNote>,
  fetchedBookings?: CustomerBookingSummary[],
  fetchedComplaints?: CustomerComplaintSummary[],
  totalBookingsCount?: number
): CustomerDetail {
  const summary = mapBackendCustomerToCustomer(data);
  const profileObj = (data.profile && typeof data.profile === 'object' ? data.profile : {}) as Record<string, unknown>;
  const userObj = (data.user && typeof data.user === 'object' ? data.user : {}) as Record<string, unknown>;

  const rawAddresses = Array.isArray(data.addresses) ? data.addresses : [];
  const addresses: CustomerAddress[] = rawAddresses.map((a: Record<string, unknown>) => ({
    id: String(a.id || ''),
    line: String(a.line || ''),
    line2: a.line2 ? String(a.line2) : null,
    area: String(a.area || ''),
    city: String(a.city || ''),
    state: a.state ? String(a.state) : null,
    pincode: String(a.pincode || ''),
    label: a.label ? String(a.label) : null,
    latitude: typeof a.latitude === 'number' ? a.latitude : null,
    longitude: typeof a.longitude === 'number' ? a.longitude : null,
    isDefault: Boolean(a.isDefault),
    isActive: a.isActive !== false,
  }));

  const defaultAddr = addresses.find((a) => a.isDefault) || addresses[0];
  const formattedAddr = defaultAddr
    ? [defaultAddr.line, defaultAddr.line2, defaultAddr.area, defaultAddr.city, defaultAddr.pincode]
      .filter(Boolean)
      .join(', ')
    : '';

  const fullAddress = String(
    data.fullAddress ||
    formattedAddr ||
    data.address ||
    profileObj.address ||
    profileObj.fullAddress ||
    `${summary.locality}, Hyderabad`
  );

  const rawBookings = fetchedBookings !== undefined
    ? fetchedBookings
    : Array.isArray(data.bookings)
      ? (data.bookings as CustomerBookingSummary[])
      : Array.isArray(data.recentBookings)
        ? (data.recentBookings as CustomerBookingSummary[])
        : [];

  const rawComplaints = fetchedComplaints !== undefined
    ? fetchedComplaints
    : Array.isArray(data.complaints)
      ? (data.complaints as Record<string, unknown>[]).map((c: Record<string, unknown>) => ({
        ticketId: String(c.id || c.ticketId || ''),
        disputeCategory: String(c.disputeCategory || c.category || 'General Support'),
        serviceCategory: c.serviceCategory ? String(c.serviceCategory) : undefined,
        status: String(c.status || 'OPEN'),
        createdAt: String(c.createdAt || 'Recent'),
        description: c.description ? String(c.description) : undefined,
      }))
      : Array.isArray(data.tickets)
        ? (data.tickets as Record<string, unknown>[]).map((c: Record<string, unknown>) => ({
          ticketId: String(c.id || c.ticketId || ''),
          disputeCategory: String(c.disputeCategory || c.category || 'General Support'),
          serviceCategory: c.serviceCategory ? String(c.serviceCategory) : undefined,
          status: String(c.status || 'OPEN'),
          createdAt: String(c.createdAt || 'Recent'),
          description: c.description ? String(c.description) : undefined,
        }))
        : [];

  const rawNotes: Array<string | CustomerNote> = fetchedNotes !== undefined
    ? fetchedNotes
    : Array.isArray(data.notes)
      ? (data.notes as Array<string | CustomerNote>)
      : [];

  const activeBookings = rawBookings.filter((b) =>
    ['CONFIRMED', 'ACTIVE', 'INTERVIEW_TRIAL_SCHEDULED', 'MATCHED'].includes(String(b.status).toUpperCase())
  ).length || Number(data.activeBookings ?? 0);

  const totalBookings = totalBookingsCount !== undefined
    ? totalBookingsCount
    : (rawBookings.length || Number(data.totalBookings ?? summary.totalBookings ?? 0));

  const openGrievances = rawComplaints.filter((c) =>
    ['OPEN', 'IN_PROGRESS', 'ESCALATED', 'INVESTIGATION_PENDING'].includes(String(c.status).toUpperCase())
  ).length || Number(data.openGrievances ?? 0);

  const rawDetailPhone = extractPhoneString(data.unmaskedPhone || data.mobile || data.phone || profileObj.phone || profileObj.mobile || '');
  const unmaskedPhone = (rawDetailPhone && !rawDetailPhone.includes('*'))
    ? formatPhoneNumber(rawDetailPhone)
    : summary.unmaskedPhone || summary.phone;
  if (unmaskedPhone) {
    setCustomerPhone(summary.id, unmaskedPhone);
    if (summary.userId) setCustomerPhone(summary.userId, unmaskedPhone);
  }

  const rawDetailEmail = extractEmailString(
    data.unmaskedEmail ||
    data.email ||
    profileObj.email ||
    profileObj.unmaskedEmail ||
    userObj.email ||
    ''
  );
  const cachedEmail = getCustomerEmail(summary.id) || (summary.userId ? getCustomerEmail(summary.userId) : undefined);
  const unmaskedEmail = (rawDetailEmail && !rawDetailEmail.includes('*'))
    ? rawDetailEmail
    : (data.unmaskedEmail ? String(data.unmaskedEmail) : (cachedEmail || summary.unmaskedEmail || summary.email));
  if (unmaskedEmail) {
    setCustomerEmail(summary.id, unmaskedEmail);
    if (summary.userId) setCustomerEmail(summary.userId, unmaskedEmail);
  }

  return {
    ...summary,
    totalBookings,
    etag: etag || (data.etag as string | undefined),
    fullAddress,
    addresses,
    unmaskedPhone,
    unmaskedEmail,
    email: unmaskedEmail,
    totalSpendINR: Number(data.totalSpendINR ?? data.totalSpend ?? 0),
    activeBookings,
    openGrievances,
    notes: rawNotes,
    bookings: rawBookings,
    complaints: rawComplaints,
  };
}

const customerBookingCountCache = new Map<string, number>();

export function clearCustomerBookingCountCache(): void {
  customerBookingCountCache.clear();
}

export function setCustomerBookingCountCache(id: string, count: number): void {
  customerBookingCountCache.set(id, count);
}

export function getCustomerBookingCountFromCache(id: string): number | undefined {
  return customerBookingCountCache.get(id);
}

export async function fetchCustomerBookingCount(
  customerId: string,
  userId?: string
): Promise<number> {
  const targetId = (userId && userId.trim()) ? userId.trim() : (customerId && customerId.trim());
  if (!targetId) return 0;

  if (customerBookingCountCache.has(targetId)) {
    return customerBookingCountCache.get(targetId)!;
  }
  if (customerBookingCountCache.has(customerId)) {
    return customerBookingCountCache.get(customerId)!;
  }

  const response = await httpClient.get<{
    data?: Array<Record<string, unknown>>;
    items?: Array<Record<string, unknown>>;
    meta?: { page?: number; limit?: number; total?: number; count?: number };
  }>('/admin/bookings', {
    params: {
      customerUserId: targetId,
      limit: 1,
    },
  });

  const raw = response.data;
  let count = 0;
  if (raw && typeof raw === 'object') {
    if (raw.meta && typeof raw.meta.total === 'number') {
      count = raw.meta.total;
    } else if (raw.meta && typeof raw.meta.count === 'number') {
      count = raw.meta.count;
    } else {
      const list = Array.isArray(raw.data)
        ? raw.data
        : Array.isArray(raw.items)
          ? raw.items
          : Array.isArray(raw)
            ? (raw as unknown as Array<Record<string, unknown>>)
            : [];
      const uniqueIds = new Set<string>();
      list.forEach((b: Record<string, unknown>) => {
        const id = String(b.id || b.bookingId || '');
        if (id) uniqueIds.add(id);
      });
      count = uniqueIds.size || list.length;
    }
  }

  customerBookingCountCache.set(targetId, count);
  if (customerId && customerId !== targetId) {
    customerBookingCountCache.set(customerId, count);
  }

  return count;
}

function isUuidOrCustomerId(str: string): boolean {
  if (!str) return false;
  const trimmed = str.trim();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
    return true;
  }
  if (/^C-\d+$/i.test(trimmed)) {
    return true;
  }
  return false;
}

function parseCustomerListPayload(rawPayload: unknown): {
  list: Record<string, unknown>[];
  meta?: Record<string, unknown>;
} {
  if (Array.isArray(rawPayload)) {
    return { list: rawPayload as Record<string, unknown>[] };
  }
  if (!rawPayload || typeof rawPayload !== 'object') {
    return { list: [] };
  }
  const rawData = rawPayload as Record<string, unknown>;
  let list: Record<string, unknown>[] = [];
  let meta: Record<string, unknown> | undefined;

  if (rawData.meta && typeof rawData.meta === 'object') {
    meta = rawData.meta as Record<string, unknown>;
  }
  if (Array.isArray(rawData.items)) {
    list = rawData.items as Record<string, unknown>[];
  } else if (Array.isArray(rawData.customers)) {
    list = rawData.customers as Record<string, unknown>[];
  } else if (Array.isArray(rawData.data)) {
    list = rawData.data as Record<string, unknown>[];
  } else if (rawData.data && typeof rawData.data === 'object') {
    const nested = rawData.data as Record<string, unknown>;
    if (nested.meta && typeof nested.meta === 'object') {
      meta = nested.meta as Record<string, unknown>;
    }
    if (Array.isArray(nested.items)) {
      list = nested.items as Record<string, unknown>[];
    } else if (Array.isArray(nested.customers)) {
      list = nested.customers as Record<string, unknown>[];
    } else if (Array.isArray(nested.data)) {
      list = nested.data as Record<string, unknown>[];
    }
  }
  return { list, meta };
}

function matchesCustomerFilter(customer: Customer, filter?: CustomerFilterCriteria): boolean {
  if (filter?.status && filter.status !== 'ALL' && customer.status !== filter.status) {
    return false;
  }
  if (
    filter?.verificationStatus &&
    filter.verificationStatus !== 'ALL' &&
    customer.verificationStatus !== filter.verificationStatus
  ) {
    return false;
  }
  if (filter?.locality && filter.locality !== 'ALL') {
    if (!matchesLocalityFilterValue(customer.locality, customer.fullAddress, filter.locality)) {
      return false;
    }
  }
  return true;
}

function matchesRawCustomerKeyword(raw: Record<string, unknown>, termLower: string): boolean {
  const mapped = mapBackendCustomerToCustomer(raw);
  const textCandidates = [
    mapped.name,
    mapped.id,
    mapped.userId,
    mapped.locality,
    mapped.fullAddress,
    mapped.email,
    mapped.unmaskedEmail,
    raw.city,
    raw.area,
    raw.locality,
    raw.address,
    raw.fullAddress,
  ];
  if (Array.isArray(raw.addresses)) {
    for (const addr of raw.addresses as Array<Record<string, unknown>>) {
      if (addr && typeof addr === 'object') {
        textCandidates.push(addr.area, addr.city, addr.line, addr.line2, addr.pincode, addr.label);
      }
    }
  }
  for (const cand of textCandidates) {
    if (cand && String(cand).toLowerCase().includes(termLower)) {
      return true;
    }
  }
  const mobileDigits = extractSearchMobileDigits(termLower);
  if (mobileDigits && mobileDigits.length >= 2) {
    const phoneCandidates = [
      mapped.unmaskedPhone,
      mapped.phone,
      mapped.mobile,
      getCustomerPhone(mapped.id),
      mapped.userId ? getCustomerPhone(mapped.userId) : undefined,
      mapped.maskedPhone,
    ].filter(Boolean) as string[];
    for (const p of phoneCandidates) {
      if (matchesPhoneDigits(p, mobileDigits)) return true;
    }
  }
  return false;
}

function sortRawCustomersNewestFirst(list: Record<string, unknown>[]): Record<string, unknown>[] {
  return [...list].sort((a, b) => {
    const msA = Date.parse(String(a.registeredDate || a.createdAt || a.registrationDate || ''));
    const msB = Date.parse(String(b.registeredDate || b.createdAt || b.registrationDate || ''));
    if (!Number.isNaN(msA) && !Number.isNaN(msB)) return msB - msA;
    if (!Number.isNaN(msB)) return 1;
    if (!Number.isNaN(msA)) return -1;
    return 0;
  });
}

function mergeRawCustomerLists(primary: Record<string, unknown>[], secondary: Record<string, unknown>[]): Record<string, unknown>[] {
  const seen = new Set<string>();
  const merged: Record<string, unknown>[] = [];
  for (const item of [...primary, ...secondary]) {
    const key = String(item.id || item.customerId || item._id || item.userId || '');
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    merged.push(item);
  }
  return merged;
}

export class RealCustomerRepository implements ICustomerRepository {
  private inFlightDetailFetches = new Map<string, Promise<Record<string, unknown> | null>>();

  private applyCachedDetailsToRaw(item: Record<string, unknown>): void {
    const id = String(item.id || item.customerId || '');
    const userId = String(item.userId || '') || undefined;
    const cachedAddr = getFreshCachedAddresses(id, userId);
    if (cachedAddr) {
      if (!Array.isArray(item.addresses) && cachedAddr.addresses) {
        item.addresses = cachedAddr.addresses;
      }
      if (!item.locality && cachedAddr.locality) item.locality = cachedAddr.locality;
      if (!item.city && cachedAddr.city) item.city = cachedAddr.city;
      if (!item.area && cachedAddr.area) item.area = cachedAddr.area;
      if (!item.fullAddress && cachedAddr.fullAddress) item.fullAddress = cachedAddr.fullAddress;
    }
  }

  private async fetchCustomerDetailRecord(id: string): Promise<Record<string, unknown> | null> {
    if (!id) return null;
    if (this.inFlightDetailFetches.has(id)) {
      return this.inFlightDetailFetches.get(id)!;
    }
    const promise = (async () => {
      try {
        const res = await httpClient.get<Record<string, unknown>>(`/admin/customers/${encodeURIComponent(id)}`);
        if (!res?.data || typeof res.data !== 'object') return null;
        const raw = res.data;
        const target = (
          raw.customer ||
          (raw.data && typeof raw.data === 'object' && (raw.data as Record<string, unknown>).customer) ||
          raw.data ||
          raw
        ) as Record<string, unknown>;
        if (target && typeof target === 'object') {
          cacheCustomerAddressesFromDetail(target, id);
          cacheCustomerContactsFromDetail(target, id);
          const now = Date.now();
          customerDetailFetchedAtMap.set(id, now);
          if (target.id) customerDetailFetchedAtMap.set(String(target.id), now);
          if (target.userId) customerDetailFetchedAtMap.set(String(target.userId), now);
          const resolvedPhone = getCustomerPhone(id) || (target.id ? getCustomerPhone(String(target.id)) : undefined);
          if (!resolvedPhone || resolvedPhone.includes('*')) {
            markCustomerDetailLookupAttempted([
              id,
              target.id ? String(target.id) : undefined,
              target.userId ? String(target.userId) : undefined,
            ]);
          }
          return target;
        }
        return null;
      } catch (err) {
        const errObj = err as { statusCode?: number; response?: { status?: number } } | null | undefined;
        const status = typeof errObj?.statusCode === 'number' ? errObj.statusCode : errObj?.response?.status;
        if (status === 404) {
          customerDetailFetchedAtMap.set(id, Date.now());
          markCustomerDetailLookupAttempted([id]);
        }
        return null;
      } finally {
        this.inFlightDetailFetches.delete(id);
      }
    })();
    this.inFlightDetailFetches.set(id, promise);
    return promise;
  }

  private async enrichUnmaskedPhonesForItems(list: Record<string, unknown>[]): Promise<void> {
    const uncachedItems = list.filter((item) => {
      const id = String(item.id || item.customerId || '');
      const userId = String(item.userId || '') || undefined;
      if (!id) return false;
      this.applyCachedDetailsToRaw(item);
      if (hasFreshDetailFetch(id, userId)) {
        return false;
      }
      const phone = getCustomerPhone(id);
      const hasAddressData =
        (Array.isArray(item.addresses) && item.addresses.length > 0) ||
        Boolean(item.fullAddress) ||
        Boolean(item.city && item.locality) ||
        Boolean(getFreshCachedAddresses(id, userId));
      return !phone || phone.includes('*') || !hasAddressData;
    });
    if (uncachedItems.length === 0) return;

    await mapWithConcurrency(uncachedItems, 4, async (item) => {
      const id = String(item.id || item.customerId || '');
      try {
        const detailTarget = await this.fetchCustomerDetailRecord(id);
        if (detailTarget) {
          this.applyCachedDetailsToRaw(item);
        }
      } catch {
        // Ignore individual failure
      }
    });
  }

  private async scanCustomersWithFilters(
    termLower: string,
    filter?: CustomerFilterCriteria
  ): Promise<Record<string, unknown>[]> {
    const baseParams: Record<string, unknown> = { limit: 100 };
    if (filter?.status && filter.status !== 'ALL') {
      baseParams.accountStatus = filter.status;
    }
    if (filter?.verificationStatus && filter.verificationStatus !== 'ALL') {
      baseParams.verificationStatus = filter.verificationStatus;
    }

    const firstRes = await httpClient.get<unknown>('/admin/customers', {
      params: { ...baseParams, page: 1 },
    });
    if (!firstRes?.data) return [];

    const firstParsed = parseCustomerListPayload(firstRes.data);
    const collected = [...firstParsed.list];

    const total = Number(firstParsed.meta?.total ?? firstParsed.meta?.totalItems ?? collected.length);
    const totalPages = Math.min(
      Number(firstParsed.meta?.totalPages) || (total > 0 ? Math.ceil(total / 100) : 1),
      25
    );
    if (totalPages > 1) {
      const restLists = await fetchRemainingPagesParallel(
        totalPages,
        async (p) => {
          const nextRes = await httpClient
            .get<unknown>('/admin/customers', { params: { ...baseParams, page: p } })
            .catch(() => null);
          if (!nextRes?.data) return [] as Record<string, unknown>[];
          return parseCustomerListPayload(nextRes.data).list;
        },
        { maxPages: 25, concurrency: 6 }
      );
      for (const pageItems of restLists) {
        if (pageItems.length === 0) break;
        collected.push(...pageItems);
      }
    }

    // Enrich customer details (including saved addresses/localities & unmasked contacts) before keyword/locality filtering
    await this.enrichUnmaskedPhonesForItems(collected);

    // Preserve all discovered clusters across the scanned dataset before applying active filters
    collected.forEach((raw) => {
      addCanonicalLocality(cachedCustomerLocalityMap, mapBackendCustomerToCustomer(raw).locality);
    });
    if ((!filter?.status || filter.status === 'ALL') && !termLower && collected.length > 0) {
      unfilteredLocalityCatalogWarmed = true;
    }

    const matched = collected.filter((raw) => {
      const mapped = mapBackendCustomerToCustomer(raw);
      if (!matchesCustomerFilter(mapped, filter)) return false;
      return !termLower || matchesRawCustomerKeyword(raw, termLower);
    });

    return sortRawCustomersNewestFirst(matched);
  }

  private async searchCustomersByPartialMobile(
    searchDigits: string,
    filter?: CustomerFilterCriteria
  ): Promise<Customer[]> {
    const params: Record<string, unknown> = {
      limit: 100,
      page: 1,
    };
    if (filter?.status && filter.status !== 'ALL') {
      params.accountStatus = filter.status;
    }
    if (filter?.verificationStatus && filter.verificationStatus !== 'ALL') {
      params.verificationStatus = filter.verificationStatus;
    }

    const response = await httpClient
      .get<unknown>('/admin/customers', { params })
      .catch(() => null);
    if (!response?.data) return [];

    const { list, meta } = parseCustomerListPayload(response.data);
    const allRaw = [...list];
    const total = Number(meta?.total ?? meta?.totalItems ?? allRaw.length);
    const totalPages = Math.min(
      Number(meta?.totalPages) || (total > 0 ? Math.ceil(total / 100) : 1),
      25
    );
    for (let p = 2; p <= totalPages; p++) {
      const nextRes = await httpClient
        .get<unknown>('/admin/customers', { params: { ...params, page: p } })
        .catch(() => null);
      if (!nextRes?.data) break;
      const parsed = parseCustomerListPayload(nextRes.data);
      if (parsed.list.length === 0) break;
      allRaw.push(...parsed.list);
    }

    const matchedList = (
      await Promise.all(
        allRaw.map(async (item) => {
          const id = String(item.id || item.customerId || '');
          const userId = String(item.userId || '');
          if (id.toLowerCase().includes(searchDigits) || userId.toLowerCase().includes(searchDigits)) {
            return item;
          }
          let phone = getCustomerPhone(id);
          if (!hasFreshDetailFetch(id, userId) && (!phone || phone.includes('*') || !getFreshCachedAddresses(id, userId))) {
            await this.fetchCustomerDetailRecord(id);
            phone = getCustomerPhone(id);
          }
          this.applyCachedDetailsToRaw(item);
          const rawMobile = String(item.mobile || item.phone || '');
          if (matchesPhoneDigits(phone, searchDigits) || matchesPhoneDigits(rawMobile, searchDigits)) {
            return item;
          }
          return null;
        })
      )
    ).filter(Boolean) as Record<string, unknown>[];

    const result = matchedList.map(mapBackendCustomerToCustomer);
    return result.filter((c) => matchesCustomerFilter(c, filter));
  }

  async getCustomers(filter?: CustomerFilterCriteria): Promise<Customer[]> {
    try {
      const hasLocalityFilter = Boolean(filter?.locality && filter.locality !== 'ALL');
      const term = filter?.searchTerm?.trim();
      if (term && isUuidOrCustomerId(term)) {
        try {
          const detail = await this.getCustomerById(term);
          if (detail && matchesCustomerFilter(detail, filter)) return [detail];
          return [];
        } catch {
          return [];
        }
      }

      if (hasLocalityFilter && (!term || (!extractCanonicalMobileDigits(term) && !extractSearchMobileDigits(term)))) {
        const matchedRaw = await this.scanCustomersWithFilters(term?.toLowerCase() || '', filter);
        await this.enrichUnmaskedPhonesForItems(matchedRaw.slice(0, 20));
        return matchedRaw.map(mapBackendCustomerToCustomer);
      }

      const params: Record<string, unknown> = {};

      if (filter?.status && filter.status !== 'ALL') {
        params.accountStatus = filter.status;
      }
      if (filter?.verificationStatus && filter.verificationStatus !== 'ALL') {
        params.verificationStatus = filter.verificationStatus;
      }

      if (term) {
        const canonicalMobile = extractCanonicalMobileDigits(term);
        const partialMobile = !canonicalMobile ? extractSearchMobileDigits(term) : null;
        if (canonicalMobile) {
          params.mobile = canonicalMobile;
        } else if (partialMobile) {
          return this.searchCustomersByPartialMobile(partialMobile, filter);
        } else if (term.length >= 2) {
          params.name = term;
        } else {
          const matchedRaw = await this.scanCustomersWithFilters(term.toLowerCase(), filter);
          await this.enrichUnmaskedPhonesForItems(matchedRaw.slice(0, 20));
          return matchedRaw.map(mapBackendCustomerToCustomer);
        }
      }

      const response = await httpClient.get<unknown>('/admin/customers', { params });
      let { list } = parseCustomerListPayload(response?.data);

      if (term && params.name) {
        const cityParams: Record<string, unknown> = { ...params, city: term };
        delete cityParams.name;
        const cityRes = await httpClient
          .get<unknown>('/admin/customers', { params: cityParams })
          .catch(() => null);
        const cityList = cityRes?.data ? parseCustomerListPayload(cityRes.data).list : [];
        if (cityList.length > 0) {
          list = mergeRawCustomerLists(list, cityList);
        } else if (list.length === 0) {
          list = await this.scanCustomersWithFilters(term.toLowerCase(), filter);
        }
      }

      await this.enrichUnmaskedPhonesForItems(list);
      return list.map(mapBackendCustomerToCustomer).filter((c) => matchesCustomerFilter(c, filter));
    } catch (err: unknown) {
      const isValidationError =
        (err as { name?: string })?.name === 'ValidationError' ||
        (err as { status?: number })?.status === 400 ||
        (err as { response?: { status?: number } })?.response?.status === 400 ||
        (err instanceof Error && err.message?.toLowerCase().includes('validation failed'));

      if (filter?.searchTerm && isValidationError) {
        return [];
      }
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getCustomersPage(
    filter?: CustomerFilterCriteria,
    page: number = 1,
    limit: number = 20
  ): Promise<CustomerPageResult> {
    try {
      const hasLocalityFilter = Boolean(filter?.locality && filter.locality !== 'ALL');
      const term = filter?.searchTerm?.trim();

      if (term && isUuidOrCustomerId(term)) {
        try {
          const detail = await this.getCustomerById(term);
          if (detail && matchesCustomerFilter(detail, filter)) {
            return {
              items: [detail],
              total: 1,
              page: 1,
              limit,
              hasMore: false,
            };
          }
          return {
            items: [],
            total: 0,
            page: 1,
            limit,
            hasMore: false,
          };
        } catch (err: unknown) {
          const statusCode =
            (err as { statusCode?: number; response?: { status?: number } })?.statusCode ??
            (err as { response?: { status?: number } })?.response?.status;
          if (statusCode === 404) {
            return {
              items: [],
              total: 0,
              page: 1,
              limit,
              hasMore: false,
            };
          }
          throw mapHttpErrorToDomainError(err);
        }
      }

      // Backend /admin/customers has no area/locality query param; filter across full authorized dataset when locality filter is active.
      if (hasLocalityFilter && (!term || (!extractCanonicalMobileDigits(term) && !extractSearchMobileDigits(term)))) {
        const allMatchedRaw = await this.scanCustomersWithFilters(term?.toLowerCase() || '', filter);
        const total = allMatchedRaw.length;
        const startIndex = (page - 1) * limit;
        const pageSlice = allMatchedRaw.slice(startIndex, startIndex + limit);
        await this.enrichUnmaskedPhonesForItems(pageSlice);
        const mappedSlice = pageSlice.map(mapBackendCustomerToCustomer);
        mappedSlice.forEach((c) => addCanonicalLocality(cachedCustomerLocalityMap, c.locality));
        return {
          items: mappedSlice,
          total,
          page,
          limit,
          hasMore: startIndex + limit < total,
          availableLocalities: Array.from(cachedCustomerLocalityMap.values()),
        };
      }

      const params: Record<string, unknown> = {
        page,
        limit,
      };

      if (filter?.status && filter.status !== 'ALL') {
        params.accountStatus = filter.status;
      }
      if (filter?.verificationStatus && filter.verificationStatus !== 'ALL') {
        params.verificationStatus = filter.verificationStatus;
      }

      if (term) {
        const canonicalMobile = extractCanonicalMobileDigits(term);
        const partialMobile = !canonicalMobile ? extractSearchMobileDigits(term) : null;
        if (canonicalMobile) {
          params.mobile = canonicalMobile;
        } else if (partialMobile) {
          const allMatched = await this.searchCustomersByPartialMobile(partialMobile, filter);
          const total = allMatched.length;
          const startIndex = (page - 1) * limit;
          const items = allMatched.slice(startIndex, startIndex + limit);
          return {
            items,
            total,
            page,
            limit,
            hasMore: startIndex + limit < total,
          };
        } else if (term.length >= 2) {
          params.name = term;
        } else {
          const allMatchedRaw = await this.scanCustomersWithFilters(term.toLowerCase(), filter);
          const total = allMatchedRaw.length;
          const startIndex = (page - 1) * limit;
          const pageSlice = allMatchedRaw.slice(startIndex, startIndex + limit);
          await this.enrichUnmaskedPhonesForItems(pageSlice);
          return {
            items: pageSlice.map(mapBackendCustomerToCustomer),
            total,
            page,
            limit,
            hasMore: startIndex + limit < total,
          };
        }
      }

      const response = await httpClient.get<unknown>('/admin/customers', { params });
      let { list, meta } = parseCustomerListPayload(response?.data);

      let matchedCityContext: string | undefined;

      // Support name + city (e.g. "Hyderabad") and fallback to full-dataset scanning across ID, email, area, and address fields.
      if (term && params.name) {
        const cityParams: Record<string, unknown> = { ...params, city: term };
        delete cityParams.name;
        const cityRes = await httpClient
          .get<unknown>('/admin/customers', { params: cityParams })
          .catch(() => null);
        const parsedCity = cityRes?.data ? parseCustomerListPayload(cityRes.data) : { list: [] };

        if (list.length === 0 && parsedCity.list.length > 0) {
          list = parsedCity.list;
          meta = parsedCity.meta;
          matchedCityContext = term;
        } else if (list.length > 0 && parsedCity.list.length > 0) {
          const allMatchedRaw = await this.scanCustomersWithFilters(term.toLowerCase(), filter);
          const total = allMatchedRaw.length;
          const startIndex = (page - 1) * limit;
          const pageSlice = allMatchedRaw.slice(startIndex, startIndex + limit);
          await this.enrichUnmaskedPhonesForItems(pageSlice);
          return {
            items: pageSlice.map(mapBackendCustomerToCustomer),
            total,
            page,
            limit,
            hasMore: startIndex + limit < total,
          };
        } else if (list.length === 0) {
          const allMatchedRaw = await this.scanCustomersWithFilters(term.toLowerCase(), filter);
          const total = allMatchedRaw.length;
          const startIndex = (page - 1) * limit;
          const pageSlice = allMatchedRaw.slice(startIndex, startIndex + limit);
          await this.enrichUnmaskedPhonesForItems(pageSlice);
          return {
            items: pageSlice.map(mapBackendCustomerToCustomer),
            total,
            page,
            limit,
            hasMore: startIndex + limit < total,
          };
        }
      }

      const total = Number(
        meta?.total ??
        meta?.totalItems ??
        meta?.count ??
        list.length
      );
      const currentPage = Number(meta?.page ?? meta?.currentPage ?? page);
      const currentLimit = Number(meta?.limit ?? meta?.itemsPerPage ?? limit);
      const totalPages = meta?.totalPages ? Number(meta.totalPages) : (total > 0 ? Math.ceil(total / currentLimit) : 1);
      const hasMore = currentPage < totalPages && list.length > 0;

      await this.enrichUnmaskedPhonesForItems(list);

      const mappedItems = list.map((raw) => {
        const mapped = mapBackendCustomerToCustomer(raw);
        if (
          matchedCityContext &&
          !mapped.locality.toLowerCase().includes(matchedCityContext.toLowerCase()) &&
          !(mapped.fullAddress || '').toLowerCase().includes(matchedCityContext.toLowerCase())
        ) {
          return {
            ...mapped,
            fullAddress: mapped.fullAddress ? `${mapped.fullAddress}, ${matchedCityContext}` : matchedCityContext,
          };
        }
        return mapped;
      });

      mappedItems.forEach((c) => addCanonicalLocality(cachedCustomerLocalityMap, c.locality));

      // On unfiltered listing, warm complete cluster catalog once if dataset spans multiple pages
      const isUnfiltered =
        !term &&
        (!filter?.status || filter.status === 'ALL') &&
        (!filter?.verificationStatus || filter.verificationStatus === 'ALL') &&
        !hasLocalityFilter;
      if (isUnfiltered) {
        if (total <= list.length) {
          unfilteredLocalityCatalogWarmed = true;
        } else if (!unfilteredLocalityCatalogWarmed) {
          try {
            await this.scanCustomersWithFilters('', undefined);
          } catch {
            // Keep localities accumulated from current page if background scan fails
          }
        }
      }

      return {
        items: mappedItems.filter((c) => matchesCustomerFilter(c, filter)),
        total,
        page: currentPage,
        limit: currentLimit,
        hasMore,
        availableLocalities: Array.from(cachedCustomerLocalityMap.values()),
      };
    } catch (err: unknown) {
      const isValidationError =
        (err as { name?: string })?.name === 'ValidationError' ||
        (err as { status?: number })?.status === 400 ||
        (err as { response?: { status?: number } })?.response?.status === 400 ||
        (err instanceof Error && err.message?.toLowerCase().includes('validation failed'));

      if (filter?.searchTerm && isValidationError) {
        return {
          items: [],
          total: 0,
          page,
          limit,
          hasMore: false,
        };
      }
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getCustomerById(id: string): Promise<CustomerDetail | null> {
    try {
      if (!id || typeof id !== 'string') return null;
      let effectiveId = id;
      let response: { data?: Record<string, unknown>; headers?: Record<string, unknown> };
      try {
        response = await httpClient.get<Record<string, unknown>>(`/admin/customers/${encodeURIComponent(id)}`);
      } catch (err) {
        const mappedErr = mapHttpErrorToDomainError(err);
        if (mappedErr instanceof NotFoundError) {
          const match = await findRecordInPaginatedList('/admin/customers', id).catch(() => null);
          if (match?.id && String(match.id) !== id) {
            effectiveId = String(match.id);
            response = await httpClient.get<Record<string, unknown>>(
              `/admin/customers/${encodeURIComponent(effectiveId)}`
            );
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
      if (!response.data) return null;
      const raw = response.data;
      const target = (raw.customer || (raw.data && typeof raw.data === 'object' && (raw.data as Record<string, unknown>).customer) || raw.data || raw) as Record<string, unknown>;
      if (target && typeof target === 'object') {
        cacheCustomerAddressesFromDetail(target, effectiveId);
      }
      const etag = (response.headers?.['etag'] || response.headers?.etag) as string | undefined;

      const userObj = (target.user && typeof target.user === 'object' ? target.user : {}) as Record<string, unknown>;
      const targetUserId = String(target.userId || userObj.id || '');

      const [notesRes, bookingsRes, ticketsRes] = await Promise.allSettled([
        httpClient.get<{ data?: unknown; items?: unknown } | unknown[]>(
          `/admin/customers/${encodeURIComponent(effectiveId)}/notes`,
          { params: { limit: 100 } }
        ),
        targetUserId
          ? httpClient.get<{ data?: unknown; items?: unknown } | unknown[]>(
            '/admin/bookings',
            { params: { customerUserId: targetUserId, limit: 100 } }
          )
          : Promise.resolve(null),
        targetUserId
          ? httpClient.get<{ data?: unknown; items?: unknown } | unknown[]>(
            '/admin/support/tickets',
            { params: { creatorUserId: targetUserId, limit: 100 } }
          )
          : Promise.resolve(null),
      ]);

      let fetchedNotes: Array<string | CustomerNote> | undefined;
      if (notesRes.status === 'fulfilled' && notesRes.value?.data) {
        const nData = notesRes.value.data as Record<string, unknown>;
        const rawList = Array.isArray(nData) ? nData : Array.isArray(nData.data) ? nData.data : Array.isArray(nData.items) ? nData.items : [];
        if (rawList.length > 0) {
          fetchedNotes = (rawList as Record<string, unknown>[]).map((item) => ({
            id: String(item.id || ''),
            authorId: String(item.authorId || item.author || 'Administrative Staff'),
            note: String(item.note || item.content || item.text || ''),
            createdAt: String(item.createdAt || item.timestamp || ''),
          }));
        }
      }

      let fetchedBookings: CustomerBookingSummary[] | undefined;
      let totalBookingsFromApi: number | undefined;
      if (bookingsRes.status === 'fulfilled' && bookingsRes.value?.data) {
        const bData = bookingsRes.value.data as Record<string, unknown>;
        const rawList = Array.isArray(bData) ? bData : Array.isArray(bData.data) ? bData.data : Array.isArray(bData.items) ? bData.items : [];
        const meta = (bData.meta && typeof bData.meta === 'object' ? bData.meta : {}) as Record<string, unknown>;
        if (typeof meta.total === 'number') {
          totalBookingsFromApi = meta.total;
          if (targetUserId) customerBookingCountCache.set(targetUserId, meta.total);
          customerBookingCountCache.set(id, meta.total);
        }
        if (rawList.length > 0) {
          fetchedBookings = (rawList as Record<string, unknown>[]).map((b) => {
            const cat = (b.category && typeof b.category === 'object' ? b.category : {}) as Record<string, unknown>;
            return {
              bookingId: String(b.id || b.bookingId || ''),
              category: String(cat.name || cat.id || b.serviceCategory || b.category || 'Household Service'),
              workerName: b.workerName ? String(b.workerName) : undefined,
              status: String(b.status || 'CONFIRMED'),
              date: String(b.scheduledAt || b.requestedStartDate || b.startDate || b.createdAt || 'Recent'),
            };
          });
        }
      }

      let fetchedComplaints: CustomerComplaintSummary[] | undefined;
      if (ticketsRes.status === 'fulfilled' && ticketsRes.value?.data) {
        const tData = ticketsRes.value.data as Record<string, unknown>;
        const rawList = Array.isArray(tData) ? tData : Array.isArray(tData.data) ? tData.data : Array.isArray(tData.items) ? tData.items : [];
        if (rawList.length > 0) {
          fetchedComplaints = (rawList as Record<string, unknown>[]).map((t) => {
            const cat = (t.category && typeof t.category === 'object' ? t.category : {}) as Record<string, unknown>;
            return {
              ticketId: String(t.id || t.ticketId || ''),
              disputeCategory: String(cat.name || cat.id || t.disputeCategory || 'General Support'),
              serviceCategory: t.serviceCategory ? String(t.serviceCategory) : undefined,
              status: String(t.status || 'OPEN'),
              createdAt: String(t.createdAt || 'Recent'),
              description: t.description ? String(t.description) : undefined,
            };
          });
        }
      }

      return mapBackendCustomerDetailToCustomerDetail(
        target,
        etag,
        fetchedNotes,
        fetchedBookings,
        fetchedComplaints,
        totalBookingsFromApi
      );
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getCustomerNotes(customerId: string): Promise<CustomerNote[]> {
    try {
      const res = await httpClient.get<{ data?: unknown; items?: unknown } | unknown[]>(
        `/admin/customers/${encodeURIComponent(customerId)}/notes`,
        { params: { limit: 100 } }
      );
      const data = res.data;
      const rawList = Array.isArray(data)
        ? data
        : Array.isArray((data as Record<string, unknown>)?.data)
          ? (data as Record<string, unknown>).data
          : Array.isArray((data as Record<string, unknown>)?.items)
            ? (data as Record<string, unknown>).items
            : [];
      return (rawList as Record<string, unknown>[]).map((item) => ({
        id: String(item.id || ''),
        authorId: String(item.authorId || item.author || 'Administrative Staff'),
        note: String(item.note || item.content || item.text || ''),
        createdAt: String(item.createdAt || item.timestamp || ''),
      }));
    } catch {
      return [];
    }
  }

  async revealPII(customerId: string, _reason: string): Promise<{ phone: string; email: string }> {
    try {
      // Query customer dossier directly without creating fake audit notes
      const response = await httpClient.get<Record<string, unknown>>(`/admin/customers/${encodeURIComponent(customerId)}`);
      const data = response.data;
      const phone = data?.unmaskedPhone || data?.mobile;
      const email = data?.unmaskedEmail || data?.email;
      if (!phone && !email) {
        throw new ServerFailureError('Authorized PII data not returned by backend.');
      }
      return {
        phone: String(phone || 'Unavailable'),
        email: String(email || 'Unavailable'),
      };
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async suspendCustomer(customerId: string, remarks: string): Promise<void> {
    try {
      // 1. Fetch customer to obtain userId
      const customer = await this.getCustomerById(customerId).catch(() => null);
      const targetUserId = customer?.userId || customerId;

      // 2. Change account status via /admin/users/{userId}/status sending If-Match wildcard
      await httpClient.patch(
        `/admin/users/${encodeURIComponent(targetUserId)}/status`,
        {
          status: 'SUSPENDED',
          reason: remarks,
        },
        { headers: { 'If-Match': '*' } }
      );
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async reactivateCustomer(customerId: string): Promise<void> {
    try {
      // 1. Fetch customer to obtain userId
      const customer = await this.getCustomerById(customerId).catch(() => null);
      const targetUserId = customer?.userId || customerId;

      // 2. Reactivate account status via /admin/users/{userId}/status sending If-Match wildcard
      await httpClient.patch(
        `/admin/users/${encodeURIComponent(targetUserId)}/status`,
        {
          status: 'ACTIVE',
          reason: 'Account restored by operations staff',
        },
        { headers: { 'If-Match': '*' } }
      );
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async updateCustomerVerificationStatus(
    customerId: string,
    status: 'PENDING' | 'VERIFIED',
    note?: string
  ): Promise<void> {
    try {
      const customer = await this.getCustomerById(customerId).catch(() => null);
      const ifMatchHeader = customer?.etag || '*';
      await httpClient.patch(
        `/admin/customers/${encodeURIComponent(customerId)}/verification-status`,
        {
          status,
          ...(note?.trim() ? { note: note.trim() } : {}),
        },
        { headers: { 'If-Match': ifMatchHeader } }
      );
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async addCustomerNote(customerId: string, note: string): Promise<void> {
    try {
      if (!note || !note.trim()) {
        throw new Error('Note content cannot be empty.');
      }
      await httpClient.post(`/admin/customers/${encodeURIComponent(customerId)}/notes`, {
        note: note.trim(),
      });
    } catch (err) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getCustomerBookingCount(customerId: string, userId?: string): Promise<number> {
    return fetchCustomerBookingCount(customerId, userId);
  }
}

export class MockCustomerRepository implements ICustomerRepository {
  async getCustomers(filter?: CustomerFilterCriteria): Promise<Customer[]> {
    let result = [...MOCK_CUSTOMERS];

    if (filter?.searchTerm) {
      const term = filter.searchTerm.toLowerCase().trim();
      const mobileDigits = extractSearchMobileDigits(term);

      result = result.filter((c) => {
        if (
          c.name.toLowerCase().includes(term) ||
          c.id.toLowerCase().includes(term) ||
          (c.userId && c.userId.toLowerCase().includes(term)) ||
          c.locality.toLowerCase().includes(term) ||
          (c.fullAddress && c.fullAddress.toLowerCase().includes(term)) ||
          (c.email && c.email.toLowerCase().includes(term)) ||
          (c.unmaskedEmail && c.unmaskedEmail.toLowerCase().includes(term))
        ) {
          return true;
        }
        if (mobileDigits && mobileDigits.length >= 2) {
          const phoneCandidates = [
            c.unmaskedPhone,
            c.phone,
            c.maskedPhone,
            getCustomerPhone(c.id),
          ].filter(Boolean) as string[];

          for (const p of phoneCandidates) {
            if (matchesPhoneDigits(p, mobileDigits)) {
              return true;
            }
          }
        }
        return false;
      });
    }

    if (filter?.status && filter.status !== 'ALL') {
      result = result.filter((c) => c.status === filter.status);
    }

    if (filter?.verificationStatus && filter.verificationStatus !== 'ALL') {
      result = result.filter((c) => c.verificationStatus === filter.verificationStatus);
    }

    if (filter?.locality && filter.locality !== 'ALL') {
      result = result.filter((c) => c.locality === filter.locality);
    }

    return result.map(({ bookings: _b, notes: _n, totalSpendINR: _ts, activeBookings: _ab, openGrievances: _og, complaints: _c, ...summary }) => ({
      ...summary,
      phone: summary.phone || summary.unmaskedPhone,
      unmaskedPhone: summary.unmaskedPhone || summary.phone,
    }));
  }

  async getCustomersPage(
    filter?: CustomerFilterCriteria,
    page: number = 1,
    limit: number = 20
  ): Promise<CustomerPageResult> {
    const all = await this.getCustomers(filter);
    const total = all.length;
    const startIndex = (page - 1) * limit;
    const items = all.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < total;
    const localityMap = new Map<string, string>();
    MOCK_CUSTOMERS.forEach((c) => addCanonicalLocality(localityMap, c.locality));
    return {
      items,
      total,
      page,
      limit,
      hasMore,
      availableLocalities: Array.from(localityMap.values()),
    };
  }

  async getCustomerById(id: string): Promise<CustomerDetail | null> {
    const customer = MOCK_CUSTOMERS.find((c) => c.id === id);
    return customer ? { ...customer } : null;
  }

  async getCustomerNotes(customerId: string): Promise<CustomerNote[]> {
    const customer = MOCK_CUSTOMERS.find((c) => c.id === customerId);
    if (!customer) return [];
    return customer.notes.map((n, idx) => {
      if (typeof n === 'object' && n !== null) return n as CustomerNote;
      return {
        id: `mock-note-${idx}`,
        authorId: 'STAFF-OPS-01',
        note: String(n),
        createdAt: new Date().toISOString(),
      };
    });
  }

  async revealPII(customerId: string, _reason: string): Promise<{ phone: string; email: string }> {
    const customer = MOCK_CUSTOMERS.find((c) => c.id === customerId);
    if (customer) {
      return {
        phone: '+91 98765 43210',
        email: `${customer.name.toLowerCase().replace(/\s+/g, '.')}@example.com`,
      };
    }
    return {
      phone: '+91 98765 43210',
      email: `revealed.${customerId}@example.com`,
    };
  }

  async suspendCustomer(customerId: string, remarks: string): Promise<void> {
    const customer = MOCK_CUSTOMERS.find((c) => c.id === customerId);
    if (customer) {
      customer.status = 'SUSPENDED';
      customer.notes.push(`[ACCOUNT SUSPENDED] ${remarks}`);
    }
  }

  async reactivateCustomer(customerId: string): Promise<void> {
    const customer = MOCK_CUSTOMERS.find((c) => c.id === customerId);
    if (customer) {
      customer.status = 'ACTIVE';
      customer.notes.push('[ACCOUNT REACTIVATED] Account restored by operations staff');
    }
  }

  async updateCustomerVerificationStatus(
    customerId: string,
    status: 'PENDING' | 'VERIFIED',
    note?: string
  ): Promise<void> {
    const customer = MOCK_CUSTOMERS.find((c) => c.id === customerId);
    if (customer) {
      customer.verificationStatus = status;
      customer.notes.push(
        `[VERIFICATION: ${status}]${note?.trim() ? ` ${note.trim()}` : ''}`
      );
    }
  }

  async addCustomerNote(customerId: string, note: string): Promise<void> {
    if (!note || !note.trim()) {
      throw new Error('Note content cannot be empty.');
    }
    const customer = MOCK_CUSTOMERS.find((c) => c.id === customerId);
    if (customer) {
      customer.notes.push(note.trim());
    }
  }

  async getCustomerBookingCount(customerId: string, userId?: string): Promise<number> {
    const customer = MOCK_CUSTOMERS.find((c) => c.id === customerId || (userId && c.userId === userId));
    return customer?.totalBookings ?? customer?.bookings?.length ?? 0;
  }
}

export const CustomerRepositoryImpl = RealCustomerRepository;

export function createCustomerRepository(useMock: boolean = env.VITE_USE_MOCK_AUTH): ICustomerRepository {
  return useMock ? new MockCustomerRepository() : new RealCustomerRepository();
}

export const customerRepository = createCustomerRepository();
