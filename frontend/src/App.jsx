import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, animate as animateValue, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion';
import { createPortal } from 'react-dom';
import PaginationFooter from './PaginationFooter';
import { DEFAULT_PAGE_SIZE, deduplicateItems, usePaginatedList } from './pagination';
import { TiltSurface, useAccountMotionTier } from './accountFx.jsx';
import { SUPABASE_ENABLED } from './lib/supabaseClient';
import {
  completeSupabaseAuthProfile,
  createSupabaseTransaction,
  fetchSupabaseTransactions,
  fetchSupabaseTrash,
  getSupabaseSessionUser,
  permanentlyDeleteSupabaseTransaction,
  restoreSupabaseTransaction,
  sendSupabaseOtp,
  settleSupabaseTransaction,
  signInWithSupabase,
  signOutSupabase,
  softDeleteSupabaseTransaction,
  subscribeSupabaseRealtime,
  updateSupabaseProfile,
  verifySupabaseOtp,
} from './lib/supabaseData';
import mutationPolicy from '../../shared/mutationPolicy.json';
import authPolicy from '../../shared/authPolicy.json';
import {
  AlertTriangle, Archive, Bell, BarChart3, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, CircleUserRound, Download, Eye, EyeOff, Flame, History, Home, KeyRound, Lock, LockKeyhole, MoreVertical, Plus, Scale, Settings2, Shield, Unlock, UserRound,
  Search, X, Pencil, Check, Trash2, ContactRound, TrendingDown, TrendingUp,
  HandCoins, Send, LoaderCircle, RotateCcw, RefreshCw,
} from 'lucide-react';

const MODULES = {
  income: { label: 'Total Income', short: 'Earnings', color: '#10B981', category: 'Salary' },
  expenditure: { label: 'Total Expenditure', short: 'Expenditure', color: '#FF5A36', category: 'Food' },
  collect: { label: 'To Collect', short: 'To Collect', color: '#F59E0B', category: 'Loan' },
  pay: { label: 'To Pay', short: 'To Pay', color: '#B84DFF', category: 'Loan' },
};
const CelebrationOverlay = lazy(() => import('./CelebrationOverlay.jsx'));
const AccountAurora = lazy(() => import('./AccountAurora.jsx'));
const ACCOUNT_SECTION_ACCENTS = {
  profile: '#10b981',
  stats: '#22d3ee',
  export: '#14b8a6',
  deleted: '#fb7185',
  reconciliation: '#f59e0b',
  preferences: '#a78bfa',
  session: '#818cf8',
};
const PAGE_PATHS = {
  home: '/',
  search: '/search',
  reminder: '/reminder',
  history: '/history',
  account: '/account',
  person: '/person',
  trash: '/bin',
};
const pageFromPath = (pathname) => ({
  '/account': 'account',
  '/profile': 'account',
  '/search': 'home',
  '/reminder': 'reminder',
  '/history': 'history',
  '/person': 'person',
  '/bin': 'trash',
}[pathname] || 'home');
const ACTION_ICONS = {
  income: TrendingUp,
  expenditure: Flame,
  collect: HandCoins,
  pay: Send,
};
const CARD_ICONS = {
  income: TrendingUp,
  expenditure: TrendingDown,
  collect: HandCoins,
  pay: Send,
};
const SOUND_URLS = {
  income: '/sounds/earning.mp3',
  expenditure: '/sounds/expenditure.mp3',
  delete: '/sounds/delete.mp3',
};
const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const REMOTE_AUTH_ENABLED = true;
const MUTATION_TIMEOUT_MS = mutationPolicy.timeoutMs;
const OTP_DIGIT_COUNT = authPolicy.otpDigits;
const PASSWORD_MODE_HINT_SCHEMA = 1;
const PAGE_SIZE = DEFAULT_PAGE_SIZE;
const STORAGE_KEY = 'money-tracker.records.v1';
const INVALID_RECORDS_BACKUP_KEY = 'money-tracker.records.invalid-snapshot.v1';
const REMINDERS_KEY = 'money-tracker.reminders.v1';
const TRASH_KEY = 'money-tracker.trash.v1';
const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const PREFERENCES_KEY = 'money-tracker.preferences.v1';
const AUTH_USER_CACHE_KEY = 'money-tracker.auth-user.v1';
const SOUND_PREFERENCES_KEY = 'money-tracker.sound-preferences.v1';
const HAPTICS_KEY = 'money-tracker.haptics.v1';
const PASSWORD_MODE_HINT_KEY = 'money-tracker.password-mode-hint.v1';
const EMPTY_RECORDS = Object.freeze([]);
const readLocalStorage = (key) => {
  try {
    return window.localStorage.getItem(key);
  } catch (error) {
    if (import.meta.env.DEV) console.warn(`Could not read local storage key "${key}".`, error);
    return null;
  }
};
const clearPrivateBrowserData = (userId) => {
  const removals = [
    clearUserLedgerCache(userId),
    userId ? removeLocalStorage(reminderCacheKey(userId)) : true,
    userId ? removeLocalStorage(`money-tracker.profile.v1.${encodeURIComponent(String(userId))}`) : true,
    removeLocalStorage(STORAGE_KEY),
    removeLocalStorage(INVALID_RECORDS_BACKUP_KEY),
    removeLocalStorage(REMINDERS_KEY),
    removeLocalStorage(TRASH_KEY),
  ];
  const sessionCleared = Object.keys(MODULES)
    .map((type) => removeSessionStorage(`draft-${type}`))
    .every(Boolean);
  return removals.every(Boolean) && sessionCleared;
};
const writeLocalStorage = (key, value) => {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch (error) {
    if (import.meta.env.DEV) console.warn(`Could not write local storage key "${key}".`, error);
    return false;
  }
};
const readPasswordModeHint = (email) => {
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!normalizedEmail) return null;
  try {
    const saved = JSON.parse(readLocalStorage(`${PASSWORD_MODE_HINT_KEY}.${encodeURIComponent(normalizedEmail)}`) || 'null');
    if (!saved || saved.schemaVersion !== PASSWORD_MODE_HINT_SCHEMA ||
      !['alphanumeric', 'numeric'].includes(saved.passwordMode)) return null;
    if (saved.passwordMode === 'numeric' &&
      (!Number.isSafeInteger(saved.passwordDigitLength) || saved.passwordDigitLength < 4)) return null;
    return {
      passwordMode: saved.passwordMode,
      passwordDigitLength: saved.passwordMode === 'numeric' ? saved.passwordDigitLength : null,
    };
  } catch {
    return null;
  }
};
const writePasswordModeHint = (user) => {
  const email = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '';
  const passwordMode = user?.passwordMode;
  const passwordDigitLength = Number(user?.passwordDigitLength);
  if (!email || !['alphanumeric', 'numeric'].includes(passwordMode) ||
    (passwordMode === 'numeric' && passwordDigitLength !== OTP_DIGIT_COUNT)) return false;
  return writeLocalStorage(`${PASSWORD_MODE_HINT_KEY}.${encodeURIComponent(email)}`, JSON.stringify({
    schemaVersion: PASSWORD_MODE_HINT_SCHEMA,
    passwordMode,
    passwordDigitLength: passwordMode === 'numeric' ? passwordDigitLength : null,
  }));
};
const removeLocalStorage = (key) => {
  try {
    window.localStorage.removeItem(key);
    return true;
  } catch (error) {
    if (import.meta.env.DEV) console.warn(`Could not remove local storage key "${key}".`, error);
    return false;
  }
};
const readSessionStorage = (key) => {
  try {
    return window.sessionStorage.getItem(key);
  } catch (error) {
    if (import.meta.env.DEV) console.warn(`Could not read session storage key "${key}".`, error);
    return null;
  }
};
const writeSessionStorage = (key, value) => {
  try {
    window.sessionStorage.setItem(key, value);
    return true;
  } catch (error) {
    if (import.meta.env.DEV) console.warn(`Could not write session storage key "${key}".`, error);
    return false;
  }
};
const removeSessionStorage = (key) => {
  try {
    window.sessionStorage.removeItem(key);
    return true;
  } catch (error) {
    if (import.meta.env.DEV) console.warn(`Could not remove session storage key "${key}".`, error);
    return false;
  }
};
const isActiveLedgerRecord = (record) => Boolean(record && record.status !== 'deleted' &&
  !record.deletedAt && !record.deleted_at && record.in_bin !== true);
const isLedgerRecord = (record) => Boolean(
  record && typeof record === 'object' && !Array.isArray(record) &&
  (typeof record.id === 'string' || typeof record.id === 'number' ||
    typeof record._id === 'string' || typeof record._id === 'number') &&
  Object.prototype.hasOwnProperty.call(MODULES, record.type) &&
  typeof record.name === 'string' && typeof record.date === 'string' &&
  Number.isFinite(Number(record.amount)) && Number(record.amount) >= 0 &&
  (record.remainingAmount == null || (Number.isFinite(Number(record.remainingAmount)) && Number(record.remainingAmount) >= 0)) &&
  (record.phone == null || typeof record.phone === 'string') &&
  (record.status == null || typeof record.status === 'string') &&
  (record.settlements == null || (Array.isArray(record.settlements) &&
    record.settlements.every((settlement) => settlement && typeof settlement === 'object' &&
      Number.isFinite(Number(settlement.amount)))))
);
const isFiniteNonNegative = (value) => Number.isFinite(Number(value)) && Number(value) >= 0;
const isValidSummary = (summary) => Boolean(
  summary && typeof summary === 'object' && !Array.isArray(summary) &&
  Object.keys(MODULES).every((type) => isFiniteNonNegative(summary[type]))
);
const isValidStats = (stats) => Boolean(
  stats && typeof stats === 'object' && !Array.isArray(stats) &&
  isFiniteNonNegative(stats.totalCount) &&
  stats.pendingCounts && typeof stats.pendingCounts === 'object' && !Array.isArray(stats.pendingCounts) &&
  Object.keys(MODULES).every((type) => isFiniteNonNegative(stats.pendingCounts[type]))
);

const readSoundPreferences = () => {
  try {
    const saved = JSON.parse(readLocalStorage(SOUND_PREFERENCES_KEY) || '{}');
    return {
      income: saved.income !== false,
      expenditure: saved.expenditure !== false,
      delete: saved.delete !== false,
      combination: saved.combination !== false,
    };
  } catch {
    return { income: true, expenditure: true, delete: true, combination: true };
  }
};
const readCachedAuthenticatedUser = () => {
  try {
    const saved = JSON.parse(readLocalStorage(AUTH_USER_CACHE_KEY) || 'null');
    return saved && typeof saved.id === 'string' && saved.id &&
      typeof saved.email === 'string' && typeof saved.name === 'string' ? saved : null;
  } catch {
    return null;
  }
};
const getAuthUserId = (user) => String(user?.id || user?._id || '');
const cacheAuthenticatedUser = (user) => {
  try {
    return writeLocalStorage(AUTH_USER_CACHE_KEY, JSON.stringify({
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone || user.contactPhone || '',
    }));
  } catch {
    return false;
  }
};
const clearCachedAuthenticatedUser = () => {
  return removeLocalStorage(AUTH_USER_CACHE_KEY);
};
const LEDGER_CACHE_SCHEMA = 1;
const DEFAULT_LEDGER_CACHE_QUERY = 'home:all:newest:v1';
const ledgerCacheKey = (userId) => `paisaflow:v1:${encodeURIComponent(String(userId))}:ledger`;
const readUserLedgerCache = (userId) => {
  if (!userId) return null;
  try {
    const saved = JSON.parse(readLocalStorage(ledgerCacheKey(userId)) || 'null');
    if (saved?.schemaVersion !== LEDGER_CACHE_SCHEMA || String(saved.userId) !== String(userId) ||
      saved.queryKey !== DEFAULT_LEDGER_CACHE_QUERY || !Array.isArray(saved.records) ||
      !isValidSummary(saved.summary) || !isValidStats(saved.stats) ||
      !Number.isFinite(Number(saved.updatedAt)) || !Number.isFinite(Number(saved.version))) return null;
    return {
      ...saved,
      records: saved.records.filter(isLedgerRecord).filter(isActiveLedgerRecord),
      accountRecords: Array.isArray(saved.accountRecords)
        ? saved.accountRecords.filter(isLedgerRecord).filter(isActiveLedgerRecord)
        : null,
    };
  } catch {
    return null;
  }
};
const readInitialUserLedgerCache = () => {
  if (!REMOTE_AUTH_ENABLED) return null;
  const cachedUser = readCachedAuthenticatedUser();
  return cachedUser ? readUserLedgerCache(cachedUser.id) : null;
};
const reminderCacheKey = (userId) => `paisaflow:v1:${encodeURIComponent(String(userId))}:reminders`;
const readUserReminders = (userId) => {
  if (!userId) return [];
  try {
    const saved = JSON.parse(readLocalStorage(reminderCacheKey(userId)) || 'null');
    if (saved?.schemaVersion !== LEDGER_CACHE_SCHEMA || String(saved.userId) !== String(userId) ||
      !Array.isArray(saved.reminders) || !Number.isFinite(Number(saved.updatedAt))) return [];
    return saved.reminders.filter((reminder) =>
      reminder && typeof reminder === 'object' && !Array.isArray(reminder) &&
      (typeof reminder.id === 'string' || typeof reminder.id === 'number'));
  } catch {
    return [];
  }
};
const writeUserLedgerCache = (userId, patch) => {
  if (!userId) return false;
  try {
    const key = ledgerCacheKey(userId);
    const previous = readUserLedgerCache(userId);
    const now = Date.now();
    const snapshot = {
      schemaVersion: LEDGER_CACHE_SCHEMA,
      userId: String(userId),
      queryKey: DEFAULT_LEDGER_CACHE_QUERY,
      updatedAt: now,
      version: Math.max(now, Number(previous?.version || 0) + 1),
      records: previous?.records || [],
      summary: previous?.summary || null,
      stats: previous?.stats || null,
      cursor: previous?.cursor || null,
      hasMore: Boolean(previous?.hasMore),
      accountRecords: previous?.accountRecords || null,
      ...patch,
    };
    return writeLocalStorage(key, JSON.stringify(snapshot));
  } catch {
    return false;
  }
};
const clearUserLedgerCache = (userId) => {
  if (!userId) return true;
  try {
    return removeLocalStorage(ledgerCacheKey(userId));
  } catch {
    return false;
  }
};
const applyTransactionEventToLedgerCache = (userId, operation, incomingRecord, recordId) => {
  const cached = readUserLedgerCache(userId);
  if (!cached) return;
  const records = cached.records;
  const candidate = incomingRecord ? normalizeApiRecord(incomingRecord) : null;
  const record = isLedgerRecord(candidate) ? candidate : null;
  const previous = record && records.find((item) => String(item.id) === String(record.id));
  const incomingVersion = new Date(record?.updatedAt || 0).getTime();
  const previousVersion = new Date(previous?.updatedAt || 0).getTime();
  if (record && previous && incomingVersion && previousVersion > incomingVersion) return;
  const amountFor = (item) => item?.type === 'collect' || item?.type === 'pay'
    ? Number(item.remainingAmount ?? (item.status === 'settled' ? 0 : item.amount))
    : Number(item?.amount || 0);
  let summary = { ...cached.summary };
  let stats = {
    ...cached.stats,
    pendingCounts: { ...(cached.stats.pendingCounts || {}) },
  };
  let accountRecords = Array.isArray(cached.accountRecords) ? [...cached.accountRecords] : null;
  if (record && ['created', 'settled', 'restored'].includes(operation)) {
    if (operation === 'created' && !previous || operation === 'restored' || operation === 'settled') {
      records.splice(0, records.length, ...[record, ...records.filter((item) => String(item.id) !== String(record.id))]);
    } else {
      records.splice(records.findIndex((item) => String(item.id) === String(record.id)), 1, record);
    }
    if (operation === 'created' && !previous || operation === 'restored') {
      summary[record.type] = Number(summary[record.type] || 0) + amountFor(record);
      stats.totalCount = Number(stats.totalCount || 0) + 1;
    } else if (operation === 'settled' && previous) {
      summary[record.type] = Math.max(0, Number(summary[record.type] || 0) + amountFor(record) - amountFor(previous));
    }
    const pendingDelta = Number(record.status === 'pending') - Number(previous?.status === 'pending');
    stats.pendingCounts[record.type] = Math.max(0, Number(stats.pendingCounts[record.type] || 0) + pendingDelta);
    if (accountRecords) {
      const accountPrevious = accountRecords.find((item) => String(item.id) === String(record.id));
      if (operation === 'created' && !accountPrevious || operation === 'restored' || operation === 'settled') {
        accountRecords = [record, ...accountRecords.filter((item) => String(item.id) !== String(record.id))];
      } else {
        accountRecords = accountRecords.map((item) => String(item.id) === String(record.id) ? record : item);
      }
    }
  } else if (record && operation === 'binned') {
    records.splice(0, records.length, ...records.filter((item) => String(item.id) !== String(record.id)));
    summary[record.type] = Math.max(0, Number(summary[record.type] || 0) - amountFor(previous || record));
    stats.totalCount = Math.max(0, Number(stats.totalCount || 0) - 1);
    if ((previous || record).status === 'pending') {
      stats.pendingCounts[record.type] = Math.max(0, Number(stats.pendingCounts[record.type] || 0) - 1);
    }
    if (accountRecords) accountRecords = accountRecords.filter((item) => String(item.id) !== String(record.id));
  } else if (operation === 'permanently_deleted') {
    records.splice(0, records.length, ...records.filter((item) => String(item.id) !== String(recordId)));
  }
  writeUserLedgerCache(userId, {
    records: records.slice(0, PAGE_SIZE),
    summary,
    stats,
    cursor: null,
    hasMore: false,
    accountRecords,
  });
};

const rupees = (value) => {
  const amount = Number(value || 0);
  return `₹${amount.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
};

function AnimatedCurrency({ value, reducedMotion, animateChanges = true }) {
  const amount = Number(value || 0);
  const count = useMotionValue(amount);
  const display = useTransform(count, (current) => rupees(current));

  useEffect(() => {
    if (reducedMotion || !animateChanges) {
      count.set(amount);
      return undefined;
    }
    const animation = animateValue(count, amount, { duration: 0.45, ease: 'easeOut' });
    return () => animation.stop();
  }, [amount, count, reducedMotion, animateChanges]);

  return <motion.strong>{display}</motion.strong>;
}
function AnimatedAccountCurrency({ value, fullMotion, animateChanges = true }) {
  const amount = Number(value || 0);
  const count = useMotionValue(amount);
  const display = useTransform(count, (current) => rupees(current));
  const hasAnimated = useRef(false);

  useEffect(() => {
    if (!fullMotion || !animateChanges) {
      count.set(amount);
      return undefined;
    }
    if (hasAnimated.current) {
      count.set(amount);
      return undefined;
    }
    hasAnimated.current = true;
    const animation = animateValue(count, amount, { duration: 0.55, ease: 'easeOut' });
    return () => animation.stop();
  }, [amount, count, fullMotion, animateChanges]);

  return <motion.span>{display}</motion.span>;
}
const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const toLocalDateInput = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const getTransactionsUrl = ({ activeModule, range, search, amountSort, sortBy, selectedPerson, cursor, status, paymentMode }) => {
  const query = new URLSearchParams({ limit: '40' });
  if (activeModule) query.set('type', activeModule);
  if (range.from) query.set('from', range.from);
  if (range.to) query.set('to', range.to);
  if (search.trim()) query.set('search', search.trim());
  const sort = amountSort ? `amount_${amountSort}` : sortBy === 'oldest' ? 'date_asc' : sortBy === 'name' ? 'name_asc' : '';
  if (sort) query.set('sort', sort);
  if (status) query.set('status', status);
  if (paymentMode) query.set('paymentMode', paymentMode);
  if (selectedPerson?.phone) query.set('phone', selectedPerson.phone);
  else if (selectedPerson?.name) query.set('search', selectedPerson.name);
  if (cursor) query.set('cursor', cursor);
  return `${API_BASE}/api/transactions?${query.toString()}`;
};
const normalizeApiRecord = (record) => {
  const parsedCreatedAt = new Date(record?.createdAt).getTime();
  return {
    ...(record && typeof record === 'object' ? record : {}),
    createdAt: Number.isFinite(parsedCreatedAt) ? parsedCreatedAt : 0,
  };
};
const normalizeApiRecords = (records) => Array.isArray(records)
  ? records.map(normalizeApiRecord).filter(isLedgerRecord)
  : [];
const makeId = () => crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
const CLIENT_SYNC_ID = makeId();
const bytesToHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const deriveLocalPinHash = async (pin, saltHex, iterations) => {
  const salt = new Uint8Array(saltHex.match(/.{2}/g).map((part) => parseInt(part, 16)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return bytesToHex(new Uint8Array(bits));
};
const normalizePhone = (phone = '') => {
  const digits = String(phone).replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
};
const sanitizeMobile = (value = '') => String(value).replace(/\D/g, '').slice(0, 10);
const isValidEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value || '').trim());
const parseLocalDate = (value) => {
  if (!value) return null;
  const [year, month, day] = value.split('-').map(Number);
  return year && month && day ? new Date(year, month - 1, day) : null;
};
const totalsForType = (items, type) => items
  .filter((record) => record.type === type)
  .reduce((sum, record) => sum + Number(type === 'collect' || type === 'pay'
    ? (record.remainingAmount ?? (record.status === 'settled' ? 0 : record.amount))
    : record.amount || 0), 0);
const normalizeAccountType = (type) => String(type || '').toLowerCase().replace(/^to_/, '');
const accountRecordAmount = (record, type) => {
  const amount = type === 'collect' || type === 'pay'
    ? record.remainingAmount ?? (record.status === 'settled' ? 0 : record.amount)
    : record.amount;
  const value = Number(amount ?? 0);
  return Number.isFinite(value) ? value : 0;
};
const accountTypeTotal = (items, type) => items.reduce((total, record) => {
  if (!isActiveLedgerRecord(record)) return total;
  return normalizeAccountType(record.type) === type ? total + accountRecordAmount(record, type) : total;
}, 0);
const formatDateLabel = (value) => {
  const date = parseLocalDate(value);
  return date ? date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Choose date';
};

function usePopupPosition(open, anchorRef, preferredWidth, estimatedHeight) {
  const [position, setPosition] = useState(null);
  useEffect(() => {
    if (!open) {
      setPosition(null);
      return undefined;
    }
    const update = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const bounds = anchor.getBoundingClientRect();
      const width = Math.min(preferredWidth, window.innerWidth - 24);
      const height = Math.min(estimatedHeight, window.innerHeight - 24);
      const dockTop = document.querySelector('.bottom-nav')?.getBoundingClientRect().top ?? window.innerHeight;
      const fabTop = document.querySelector('.fab-wrap')?.getBoundingClientRect().top ?? window.innerHeight;
      const safeBottom = Math.min(window.innerHeight - 12, dockTop, fabTop) - 8;
      const below = safeBottom - bounds.bottom;
      const above = bounds.top - 12;
      const top = below >= height || below >= above
        ? Math.min(bounds.bottom + 8, safeBottom - height)
        : Math.max(12, bounds.top - height - 8);
      setPosition({
        position: 'fixed',
        top,
        left: Math.max(12, Math.min(bounds.left, window.innerWidth - width - 12)),
        width,
        maxHeight: Math.max(120, window.innerHeight - 24),
      });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, anchorRef, preferredWidth, estimatedHeight]);
  return position;
}

function SciFiSelect({ label, value, options, onChange, tone, displayPrefix = '', emptyLabel, disabled = false }) {
  const id = useId();
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const optionRefs = useRef([]);
  const items = options.map((option) => typeof option === 'string' ? { value: option, label: option } : option);
  const selectedIndex = Math.max(0, items.findIndex((option) => option.value === value));
  const triggerLabel = value === '' && emptyLabel
    ? emptyLabel
    : `${displayPrefix ? `${displayPrefix} ` : ''}${items[selectedIndex]?.label ?? items[0]?.label}`;
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(selectedIndex);
  const position = usePopupPosition(open, triggerRef, 280, Math.min(items.length * 42 + 16, 340));
  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  useEffect(() => {
    if (!open) return undefined;
    const frame = window.requestAnimationFrame(() => optionRefs.current[activeIndex]?.focus());
    const onOutside = (event) => {
      if (!triggerRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false);
    };
    const onEscape = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('pointerdown', onOutside);
    window.addEventListener('keydown', onEscape);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('keydown', onEscape);
    };
  }, [open, activeIndex]);
  const moveFocus = (nextIndex) => {
    const index = (nextIndex + items.length) % items.length;
    setActiveIndex(index);
    optionRefs.current[index]?.focus();
  };
  const handleMenuKeyDown = (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); moveFocus(activeIndex + 1); }
    if (event.key === 'ArrowUp') { event.preventDefault(); moveFocus(activeIndex - 1); }
    if (event.key === 'Home') { event.preventDefault(); moveFocus(0); }
    if (event.key === 'End') { event.preventDefault(); moveFocus(items.length - 1); }
    if (event.key === 'Escape') { event.preventDefault(); close(); }
  };
  return <>
    <button
      ref={triggerRef}
      className="sci-select-trigger"
      style={tone ? { '--module': tone } : undefined}
      type="button"
      role="combobox"
      aria-label={label}
      aria-haspopup="listbox"
      aria-controls={id}
      aria-expanded={open}
      disabled={disabled}
      onClick={() => {
        if (open) setOpen(false);
        else {
          setActiveIndex(selectedIndex);
          setOpen(true);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          setActiveIndex(selectedIndex);
          setOpen(true);
        }
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          setOpen((current) => !current);
        }
      }}
    >
      <span>{triggerLabel}</span><ChevronDown size={15} aria-hidden="true" />
    </button>
    {open && position && createPortal(
      <div ref={menuRef} id={id} className="sci-select-menu" role="listbox" aria-label={label} style={{ ...position, '--module': tone || '#a88cff' }} onKeyDown={handleMenuKeyDown}>
        {items.map((option, index) => (
          <button
            ref={(element) => { optionRefs.current[index] = element; }}
            key={option.value}
            className={index === selectedIndex ? 'selected' : ''}
            style={MODULES[option.value]?.color ? { '--option-module': MODULES[option.value].color } : undefined}
            type="button"
            role="option"
            aria-selected={index === selectedIndex}
            tabIndex={activeIndex === index ? 0 : -1}
            onFocus={() => setActiveIndex(index)}
            onClick={() => {
              onChange(option.value);
              close();
            }}
          >
            {option.label}
          </button>
        ))}
      </div>,
      document.body
    )}
  </>;
}

function DatePicker({ label, value, onChange, min, max, tone, displayPrefix = '' }) {
  const id = useId();
  const triggerRef = useRef(null);
  const popupRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => parseLocalDate(value) || new Date());
  const [pickerView, setPickerView] = useState('days');
  const position = usePopupPosition(open, triggerRef, 304, 350);
  const year = month.getFullYear();
  const minDate = parseLocalDate(min);
  const maxDate = parseLocalDate(max);
  const todayValue = today();
  const todayDate = parseLocalDate(todayValue);
  const monthStart = new Date(month.getFullYear(), month.getMonth(), 1);
  const firstDay = new Date(monthStart);
  firstDay.setDate(firstDay.getDate() - ((firstDay.getDay() + 6) % 7));
  const months = Array.from({ length: 12 }, (_, index) => new Date(year, index, 1));
  const years = Array.from({ length: 12 }, (_, index) => year - 5 + index);
  const days = Array.from({ length: 42 }, (_, index) => {
    const date = new Date(firstDay);
    date.setDate(firstDay.getDate() + index);
    return date;
  });
  const yearIsSelectable = (candidateYear) => {
    const first = new Date(candidateYear, 0, 1);
    const last = new Date(candidateYear, 11, 31);
    return (!minDate || last >= minDate) && (!maxDate || first <= maxDate);
  };
  const monthIsSelectable = (candidateMonth) => {
    const first = new Date(year, candidateMonth.getMonth(), 1);
    const last = new Date(year, candidateMonth.getMonth() + 1, 0);
    return (!minDate || last >= minDate) && (!maxDate || first <= maxDate);
  };
  const close = () => {
    setOpen(false);
    setPickerView('days');
    triggerRef.current?.focus();
  };
  useEffect(() => {
    if (!open) return undefined;
    const onOutside = (event) => {
      if (!triggerRef.current?.contains(event.target) && !popupRef.current?.contains(event.target)) setOpen(false);
    };
    const onEscape = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('pointerdown', onOutside);
    window.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('keydown', onEscape);
    };
  }, [open]);
  const shiftMonth = (amount) => setMonth((current) => new Date(current.getFullYear(), current.getMonth() + amount, 1));
  const chooseDate = (dateValue) => {
    onChange(dateValue);
    close();
  };
  return <>
    <button
      ref={triggerRef}
      className="date-trigger"
      style={tone ? { '--module': tone } : undefined}
      type="button"
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={id}
      onClick={() => {
        if (open) setOpen(false);
        else {
          setMonth(parseLocalDate(value) || new Date());
          setPickerView('days');
          setOpen(true);
        }
      }}
    >
      <CalendarDays size={16} aria-hidden="true" /><span>{displayPrefix
        ? value ? `${displayPrefix} · ${formatDateLabel(value)}` : `${displayPrefix} date`
        : value ? formatDateLabel(value) : `Choose ${label}`}</span>
    </button>
    {open && position && createPortal(
      <div ref={popupRef} id={id} className="date-popover" role="dialog" aria-label={`${label} calendar`} style={{ ...position, '--module': tone || '#a88cff' }}>
        <div className="calendar-heading">
          <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)}><ChevronLeft size={17} /></button>
          <div className="calendar-title-selectors">
            <button type="button" aria-label="Choose month" aria-expanded={pickerView === 'months'} onClick={() => setPickerView((current) => current === 'months' ? 'days' : 'months')}>{month.toLocaleDateString('en-IN', { month: 'long' })}<ChevronDown size={13} /></button>
            <button type="button" aria-label="Choose year" aria-expanded={pickerView === 'years'} onClick={() => setPickerView((current) => current === 'years' ? 'days' : 'years')}>{year}<ChevronDown size={13} /></button>
          </div>
          <button
            type="button"
            className="calendar-today-jump"
            aria-label={`Go to today, ${todayDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}`}
            title="Go to today"
            onClick={() => { setMonth(new Date(todayDate.getFullYear(), todayDate.getMonth(), 1)); setPickerView('days'); }}
          >{todayDate.getDate()}</button>
          <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)}><ChevronRight size={17} /></button>
        </div>
        {pickerView === 'days' && <div className="calendar-grid" role="grid" aria-label={label}>
          {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((day) => <span className="calendar-weekday" key={day}>{day}</span>)}
          {days.map((date) => {
            const dateValue = toLocalDateInput(date);
            const disabled = Boolean((min && dateValue < min) || (max && dateValue > max));
            const isCurrentMonth = date.getMonth() === month.getMonth();
            const isToday = dateValue === todayValue;
            return <button
              type="button"
              key={dateValue}
              className={`${dateValue === value ? 'selected' : ''} ${isToday ? 'today' : ''} ${isCurrentMonth ? '' : 'outside-month'}`}
              aria-label={date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}
              aria-current={isToday ? 'date' : undefined}
              aria-pressed={dateValue === value}
              disabled={disabled}
              onClick={() => chooseDate(dateValue)}
            >{date.getDate()}</button>;
          })}
        </div>}
        {pickerView === 'months' && <div className="calendar-choice-grid month-choice-grid" aria-label="Choose month">
          {months.map((candidate) => {
            const candidateMonth = candidate.getMonth();
            return <button
              type="button"
              key={candidateMonth}
              className={candidateMonth === month.getMonth() ? 'selected' : ''}
              disabled={!monthIsSelectable(candidate)}
              onClick={() => { setMonth((current) => new Date(current.getFullYear(), candidateMonth, 1)); setPickerView('days'); }}
            >{candidate.toLocaleDateString('en-IN', { month: 'short' })}</button>;
          })}
        </div>}
        {pickerView === 'years' && <>
          <div className="calendar-choice-grid year-choice-grid" aria-label="Choose year">
            {years.map((candidateYear) => <button
              type="button"
              key={candidateYear}
              className={candidateYear === year ? 'selected' : ''}
              disabled={!yearIsSelectable(candidateYear)}
              onClick={() => { setMonth((current) => new Date(candidateYear, current.getMonth(), 1)); setPickerView('days'); }}
            >{candidateYear}</button>)}
          </div>
        </>}
      </div>,
      document.body
    )}
  </>;
}
function IconFor({ type }) {
  const Icon = CARD_ICONS[type];
  return <Icon size={17} aria-hidden="true" />;
}

let submissionAudioContext;
const submissionAudioBuffers = new Map();
const submissionAudioLoads = new Map();
const submissionAudioElements = new Map();
const submissionAudioStopTimers = new Map();
let combinationTickEndTime = 0;
const getSubmissionAudioContext = () => {
  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextConstructor) return null;
  if (!submissionAudioContext) submissionAudioContext = new AudioContextConstructor();
  return submissionAudioContext;
};
const playCombinationWheelTick = (muted) => {
  if (muted) return;
  try {
    const context = getSubmissionAudioContext();
    if (!context) return;
    const scheduleTick = () => {
      if (context.state !== 'running') return;
      const start = Math.max(context.currentTime, combinationTickEndTime);
      const end = start + 0.036;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'square';
      oscillator.frequency.setValueAtTime(2350, start);
      oscillator.frequency.exponentialRampToValueAtTime(1250, end);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.045, start + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(end);
      combinationTickEndTime = end + 0.002;
    };
    if (context.state === 'suspended') {
      context.resume().then(scheduleTick).catch((error) => {
        if (import.meta.env.DEV) console.warn('Could not resume audio for the combination wheel.', error);
      });
    } else {
      scheduleTick();
    }
  } catch (error) {
    if (import.meta.env.DEV) console.warn('Could not initialize the combination wheel sound.', error);
  }
};
const getSubmissionAudioElement = (type) => {
  let audio = submissionAudioElements.get(type);
  if (!audio) {
    audio = new Audio();
    audio.preload = 'auto';
    audio.volume = 1;
    audio.addEventListener('error', () => console.warn(`Could not load the ${type} sound file.`), { once: true });
    audio.src = SOUND_URLS[type];
    audio.load();
    submissionAudioElements.set(type, audio);
  }
  return audio;
};
const loadSubmissionSound = (type, context) => {
  const cachedBuffer = submissionAudioBuffers.get(type);
  if (cachedBuffer) return Promise.resolve(cachedBuffer);
  const pendingLoad = submissionAudioLoads.get(type);
  if (pendingLoad) return pendingLoad;
  const load = fetch(SOUND_URLS[type])
    .then((response) => {
      if (!response.ok) throw new Error(`Sound file returned HTTP ${response.status}`);
      return response.arrayBuffer();
    })
    .then((data) => context.decodeAudioData(data))
    .then((buffer) => {
      submissionAudioBuffers.set(type, buffer);
      return buffer;
    })
    .catch((error) => {
      submissionAudioLoads.delete(type);
      console.warn(`Could not decode the ${type} sound; using HTML audio or a synthesized fallback.`, error);
      return null;
    });
  submissionAudioLoads.set(type, load);
  return load;
};
const playSynthesizedSubmissionCue = (context, type) => {
  const now = context.currentTime;
  if (type === 'income') {
    [880, 1320, 1760].forEach((frequency, index) => {
      const start = now + index * 0.07;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.11, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.25);
    });
    return;
  }
  if (type === 'expenditure') {
    const noiseBuffer = context.createBuffer(1, Math.ceil(context.sampleRate * 0.12), context.sampleRate);
    const noiseData = noiseBuffer.getChannelData(0);
    for (let index = 0; index < noiseData.length; index += 1) noiseData[index] = (Math.random() * 2 - 1) * (1 - index / noiseData.length);
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const noiseGain = context.createGain();
    const oscillator = context.createOscillator();
    const toneGain = context.createGain();
    noise.buffer = noiseBuffer;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, now);
    noiseGain.gain.setValueAtTime(0.0001, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.11, now + 0.008);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(165, now);
    oscillator.frequency.exponentialRampToValueAtTime(90, now + 0.16);
    toneGain.gain.setValueAtTime(0.0001, now);
    toneGain.gain.exponentialRampToValueAtTime(0.075, now + 0.01);
    toneGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
    noise.connect(filter).connect(noiseGain).connect(context.destination);
    oscillator.connect(toneGain).connect(context.destination);
    noise.start(now);
    noise.stop(now + 0.13);
    oscillator.start(now);
    oscillator.stop(now + 0.18);
    return;
  }
  if (type === 'delete') {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(660, now);
    oscillator.frequency.exponentialRampToValueAtTime(390, now + 0.16);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.12, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.2);
  }
};
const unlockSubmissionAudio = () => {
  Object.keys(SOUND_URLS).forEach((type) => {
    try {
      const audio = getSubmissionAudioElement(type);
      audio.muted = true;
      const playback = audio.play();
      if (playback && typeof playback.then === 'function') {
        playback.then(() => {
          audio.pause();
          audio.currentTime = 0;
          audio.muted = false;
        }).catch((error) => {
          audio.muted = false;
          console.warn(`Could not unlock ${type} HTML audio.`, error);
        });
      } else {
        audio.pause();
        audio.currentTime = 0;
        audio.muted = false;
      }
    } catch (error) {
      console.warn(`Could not initialize ${type} HTML audio.`, error);
    }
  });
  try {
    const context = getSubmissionAudioContext();
    if (!context) {
      console.warn('Web Audio is unavailable; HTML audio will be used for transaction sounds.');
      return;
    }
    if (context.state === 'suspended') {
      context.resume().catch((error) => console.warn('Could not unlock transaction audio.', error));
    }
    Object.keys(SOUND_URLS).forEach((type) => { void loadSubmissionSound(type, context); });
  } catch (error) {
    console.warn('Could not initialize transaction audio.', error);
  }
};
const prepareSubmissionCue = (type) => {
  if (type !== 'income' && type !== 'expenditure') return;
  try {
    if (readLocalStorage('money-tracker.silent') === 'true') return;
    const context = getSubmissionAudioContext();
    if (!context) return;
    if (context.state === 'suspended') {
      context.resume().catch((error) => console.warn('Could not prepare transaction audio.', error));
    }
    void loadSubmissionSound(type, context);
  } catch (error) {
    console.warn(`Could not prepare the ${type} sound.`, error);
  }
};
const playDecodedSubmissionSound = (context, type, buffer) => {
  const now = context.currentTime;
  const duration = type === 'expenditure' ? Math.min(buffer.duration, 0.65) : buffer.duration;
  const source = context.createBufferSource();
  const compressor = context.createDynamicsCompressor();
  const gain = context.createGain();
  let peak = 0;
  for (let channelIndex = 0; channelIndex < buffer.numberOfChannels; channelIndex += 1) {
    const samples = buffer.getChannelData(channelIndex);
    for (let sampleIndex = 0; sampleIndex < samples.length; sampleIndex += 1) {
      peak = Math.max(peak, Math.abs(samples[sampleIndex]));
    }
  }
  source.buffer = buffer;
  compressor.threshold.setValueAtTime(-12, now);
  compressor.knee.setValueAtTime(10, now);
  compressor.ratio.setValueAtTime(4, now);
  compressor.attack.setValueAtTime(0.003, now);
  compressor.release.setValueAtTime(0.15, now);
  gain.gain.setValueAtTime(Math.min(8, (type === 'income' ? 0.86 : 0.72) / Math.max(peak, 0.001)), now);
  if (type === 'expenditure') {
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1500, now);
    source.connect(filter).connect(compressor);
  } else {
    source.connect(compressor);
  }
  compressor.connect(gain).connect(context.destination);
  source.start(now, 0, duration);
};
const playHtmlSubmissionSound = async (type) => {
  const audio = getSubmissionAudioElement(type);
  const stopTimer = submissionAudioStopTimers.get(type);
  if (stopTimer) window.clearTimeout(stopTimer);
  submissionAudioStopTimers.delete(type);
  audio.pause();
  audio.currentTime = 0;
  audio.muted = false;
  audio.volume = 1;
  const playback = audio.play();
  if (playback && typeof playback.then === 'function') await playback;
  if (audio.paused) throw new Error('The audio element did not start playback.');
  if (type === 'expenditure') {
    const timer = window.setTimeout(() => {
      if (submissionAudioStopTimers.get(type) !== timer) return;
      audio.pause();
      audio.currentTime = 0;
      submissionAudioStopTimers.delete(type);
    }, 650);
    submissionAudioStopTimers.set(type, timer);
  }
};
const playSoundCue = async (type) => {
  if (!Object.prototype.hasOwnProperty.call(SOUND_URLS, type)) return;
  try {
    if (readLocalStorage(HAPTICS_KEY) === 'true' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(type === 'income' ? [18, 24, 18] : type === 'delete' ? [12, 18, 12] : [32]);
    }
  } catch {
    // Haptics are optional and should never interrupt a successful transaction action.
  }
  let context;
  try {
    if (readLocalStorage('money-tracker.silent') === 'true') return;
    if (JSON.parse(readLocalStorage(SOUND_PREFERENCES_KEY) || '{}')[type] === false) return;
  } catch (error) {
    console.warn('Could not read the sound preference.', error);
    return;
  }
  try {
    try {
      context = getSubmissionAudioContext();
      if (context?.state === 'suspended') await context.resume();
      if (context?.state === 'running') {
        const buffer = await loadSubmissionSound(type, context);
        if (buffer) {
          playDecodedSubmissionSound(context, type, buffer);
          return;
        }
      }
    } catch (error) {
      console.warn(`Could not play the decoded ${type} sound; trying HTML audio.`, error);
    }
    try {
      await playHtmlSubmissionSound(type);
      return;
    } catch (error) {
      console.warn(`Could not play the ${type} audio file.`, error);
    }
    if (!context) context = getSubmissionAudioContext();
    if (context?.state === 'suspended') await context.resume();
    if (context?.state === 'running') {
      playSynthesizedSubmissionCue(context, type);
      return;
    }
    console.warn(`Transaction sound is blocked because audio is unavailable or suspended (${type}).`);
  } catch (error) {
    console.warn('Could not play the sound.', error);
    if (context?.state === 'running') {
      try {
        playSynthesizedSubmissionCue(context, type);
      } catch (fallbackError) {
        console.warn('Could not play the synthesized sound.', fallbackError);
      }
    }
  }
};
const playSubmissionCue = (type) => {
  if (type !== 'income' && type !== 'expenditure') return;
  return playSoundCue(type);
};
const playDeleteSound = () => playSoundCue('delete');
const MAX_COMBINATION_FLICK_STEPS = 5;
const COMBINATION_WHEEL_GESTURE_IDLE_MS = 160;
const COMBINATION_WHEEL_STEP_PIXELS = 12;
function CombinationWheelLock({
  value,
  onChange,
  muted,
  reducedMotion,
  label,
  variant = 'compact',
  invalid = false,
  errorMessage = '',
  errorId,
  onBlur,
}) {
  const wheelCount = OTP_DIGIT_COUNT;
  const currentValue = String(value || '').replace(/\D/g, '').slice(0, wheelCount).padStart(wheelCount, '0');
  const wheelValueRef = useRef(currentValue);
  const dragStarts = useRef(new Map());
  const wheelRefs = useRef([]);
  const wheelGestureRef = useRef(new Map());
  useEffect(() => {
    wheelValueRef.current = currentValue;
  }, [currentValue]);
  const applyValue = (nextValue, index, shouldTick = true) => {
    const digits = wheelValueRef.current.split('');
    if (digits[index] === nextValue) return;
    digits[index] = nextValue;
    wheelValueRef.current = digits.join('');
    if (shouldTick) playCombinationWheelTick(muted);
    onChange(wheelValueRef.current);
  };
  const stepWheel = (index, direction, steps = 1) => {
    if (!Number.isInteger(steps) || steps < 1) return;
    const digits = wheelValueRef.current.split('');
    for (let step = 0; step < steps; step += 1) {
      digits[index] = String((Number(digits[index]) + direction + 10) % 10);
      playCombinationWheelTick(muted);
    }
    wheelValueRef.current = digits.join('');
    onChange(wheelValueRef.current);
  };
  const stepWheelRef = useRef(stepWheel);
  useEffect(() => {
    stepWheelRef.current = stepWheel;
  }, [stepWheel]);
  useEffect(() => {
    const listeners = wheelRefs.current.map((wheel, index) => {
      if (!wheel) return null;
      const handleWheel = (event) => {
        event.preventDefault();
        const gestures = wheelGestureRef.current;
        const gesture = gestures.get(index) || { steps: 0, timer: null };
        window.clearTimeout(gesture.timer);
        gesture.timer = window.setTimeout(() => gestures.delete(index), COMBINATION_WHEEL_GESTURE_IDLE_MS);
        if (gesture.steps >= MAX_COMBINATION_FLICK_STEPS) {
          gestures.set(index, gesture);
          return;
        }
        gesture.steps += 1;
        gestures.set(index, gesture);
        const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
        stepWheelRef.current(index, horizontal ? (event.deltaX > 0 ? 1 : -1) : (event.deltaY > 0 ? -1 : 1));
      };
      wheel.addEventListener('wheel', handleWheel, { passive: false });
      return () => wheel.removeEventListener('wheel', handleWheel);
    });
    return () => {
      listeners.forEach((removeListener) => removeListener?.());
      wheelGestureRef.current.forEach((gesture) => window.clearTimeout(gesture.timer));
      wheelGestureRef.current.clear();
    };
  }, []);
  const handlePointerDown = (event, index) => {
    if (event.button !== undefined && event.button !== 0) return;
    dragStarts.current.set(index, { pointerId: event.pointerId, x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const handlePointerUp = (event, index) => {
    const start = dragStarts.current.get(index);
    dragStarts.current.delete(index);
    if (!start || start.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - start.x;
    const deltaY = event.clientY - start.y;
    const horizontal = Math.abs(deltaX) > Math.abs(deltaY);
    const delta = horizontal ? deltaX : deltaY;
    const steps = Math.min(MAX_COMBINATION_FLICK_STEPS, Math.floor(Math.abs(delta) / COMBINATION_WHEEL_STEP_PIXELS));
    if (steps) stepWheel(index, horizontal ? (delta > 0 ? 1 : -1) : (delta < 0 ? 1 : -1), steps);
  };
  const handlePaste = (event) => {
    const pastedDigits = event.clipboardData?.getData('text').replace(/\D/g, '').slice(0, wheelCount);
    if (!pastedDigits) return;
    event.preventDefault();
    const nextValue = pastedDigits.padEnd(wheelCount, '0');
    wheelValueRef.current = nextValue;
    onChange(nextValue);
  };
  return <div
    className={`auth-combination-device auth-device-shell-${variant} ${reducedMotion ? 'reduced-motion' : ''}`}
    role="group"
    aria-label={label}
    aria-invalid={invalid || undefined}
    aria-describedby={invalid ? errorId : undefined}
    onPaste={handlePaste}
    onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) onBlur?.();
    }}
  >
    {variant === 'padlock' && <div className="auth-device-shackle" aria-hidden="true" />}
    {variant === 'shield' && <Shield className="auth-device-shield" size={40} aria-hidden="true" />}
    {variant === 'shield' && <KeyRound className="auth-device-key" size={33} aria-hidden="true" />}
    <div className="auth-device-body">
      <div className="auth-device-rim">
        <div className="combination-wheel-lock">
          {currentValue.split('').map((digit, index) => {
      const number = Number(digit);
      return <div className="combination-wheel-column" key={`wheel-${index}`} style={{ '--wheel-index': index }}>
        <button
          type="button"
          className="combination-wheel-step increment"
          aria-label={`Increase digit ${index + 1}`}
          onClick={() => stepWheel(index, 1)}
        >+</button>
        <div
          className="combination-wheel"
          role="spinbutton"
          tabIndex={0}
          aria-label={`${label}, digit ${index + 1}`}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          aria-valuemin={0}
          aria-valuemax={9}
          aria-valuenow={number}
          ref={(element) => { wheelRefs.current[index] = element; }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowUp') { event.preventDefault(); stepWheel(index, 1); }
            if (event.key === 'ArrowDown') { event.preventDefault(); stepWheel(index, -1); }
            if (event.key === 'ArrowRight') { event.preventDefault(); stepWheel(index, 1); }
            if (event.key === 'ArrowLeft') { event.preventDefault(); stepWheel(index, -1); }
            if (/^\d$/.test(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey) {
              event.preventDefault();
              const nextDigit = event.key;
              applyValue(nextDigit, index);
              wheelRefs.current[Math.min(index + 1, wheelCount - 1)]?.focus();
            }
          }}
          onPointerDown={(event) => handlePointerDown(event, index)}
          onPointerUp={(event) => handlePointerUp(event, index)}
          onPointerCancel={(event) => dragStarts.current.delete(index)}
        >
          <span className="combination-wheel-number previous">{(number + 9) % 10}</span>
          <span
            key={`${index}-${digit}`}
            className="combination-wheel-number selected"
          >{number}</span>
          <span className="combination-wheel-number next">{(number + 1) % 10}</span>
        </div>
        <button
          type="button"
          className="combination-wheel-step decrement"
          aria-label={`Decrease digit ${index + 1}`}
          onClick={() => stepWheel(index, -1)}
        >−</button>
      </div>;
          })}
        </div>
      </div>
      <span className="auth-wheel-instruction">DRAG / SCROLL / TYPE</span>
    </div>
    {invalid && errorMessage && <small id={errorId} className="auth-field-error auth-wheel-error" role="alert">{errorMessage}</small>}
  </div>;
}
const getTrashExpiry = (record) => {
  const explicitExpiry = new Date(record?.expiresAt || '').getTime();
  if (Number.isFinite(explicitExpiry)) return explicitExpiry;
  const deletedAt = new Date(record?.deletedAt || record?.deleted_at || '').getTime();
  return Number.isFinite(deletedAt) ? deletedAt + TRASH_RETENTION_MS : 0;
};
const getTrashDaysRemaining = (record, now = Date.now()) => Math.max(0, Math.ceil((getTrashExpiry(record) - now) / 86400000));
function readPreferences() {
  try {
    const saved = JSON.parse(readLocalStorage(PREFERENCES_KEY));
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}
const profileSettingsKey = (user) => {
  const identity = user?.id || user?._id || user?.email || 'local';
  return `money-tracker.profile.v1.${encodeURIComponent(identity)}`;
};
const readProfileSettings = (user, fallbackAvatar = '🌌') => {
  try {
    const saved = JSON.parse(readLocalStorage(profileSettingsKey(user)) || '{}');
    return {
      bio: typeof saved.bio === 'string' ? saved.bio : '',
      avatar: typeof saved.avatar === 'string' ? saved.avatar : fallbackAvatar,
    };
  } catch {
    return { bio: '', avatar: fallbackAvatar };
  }
};
const readTransactionDraft = (type) => {
  const textFields = ['name', 'phone', 'amount', 'paymentMode', 'category', 'customCategory', 'date', 'dueDate', 'note', 'time'];
  try {
    const saved = JSON.parse(readSessionStorage(`draft-${type}`) || '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved) ||
      (saved.schemaVersion != null && saved.schemaVersion !== 1)) return {};
    const draft = Object.fromEntries(textFields
      .filter((field) => typeof saved[field] === 'string')
      .map((field) => [field, saved[field]]));
    if (typeof saved.remindMe === 'boolean') draft.remindMe = saved.remindMe;
    return draft;
  } catch {
    return {};
  }
};

function App() {
  const systemReducedMotion = useReducedMotion();
  const [records, setRecords] = useState(() => readInitialUserLedgerCache()?.records || []);
  const [deletedRecords, setDeletedRecords] = useState([]);
  const [trashTotalCount, setTrashTotalCount] = useState(0);
  const [trashCursor, setTrashCursor] = useState(null);
  const [trashHasMore, setTrashHasMore] = useState(false);
  const [trashSnapshotUserId, setTrashSnapshotUserId] = useState('');
  const [preferences, setPreferences] = useState(readPreferences);
  const [lowPower3D, setLowPower3D] = useState(() => readLocalStorage('money-tracker.low-power-3d') === 'true');
  const [pinLockEnabled, setPinLockEnabled] = useState(() => Boolean(readLocalStorage('money-tracker.pin-lock')));
  const [appLocked, setAppLocked] = useState(false);
  const [unlockPin, setUnlockPin] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [page, setPage] = useState(() => pageFromPath(window.location.pathname));
  const [navigationVersion, setNavigationVersion] = useState(0);
  const [activeModule, setActiveModule] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [paymentModeFilter, setPaymentModeFilter] = useState('');
  const [range, setRange] = useState({ from: '', to: '' });
  const [sortBy, setSortBy] = useState('newest');
  const [paginationResetVersion, setPaginationResetVersion] = useState(0);
  const [fabOpen, setFabOpen] = useState(false);
  const [formType, setFormType] = useState('');
  const [csvOpen, setCsvOpen] = useState(false);
  const [authPromptOpen, setAuthPromptOpen] = useState(false);
  const [selectedPerson, setSelectedPerson] = useState(null);
  const [reminders, setReminders] = useState([]);
  const [toast, setToast] = useState('');
  const [toastModule, setToastModule] = useState('');
  const [effect, setEffect] = useState(null);
  const [homeCoinFlows, setHomeCoinFlows] = useState([]);
  const homeCoinFlowTimers = useRef(new Map());
  const homeCoinFlowCounts = useRef(new Map());
  const [flippingRecordId, setFlippingRecordId] = useState(null);
  const [settlementRecord, setSettlementRecord] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [lastDeleted, setLastDeleted] = useState(null);
  const toastTimer = useRef(null);
  const searchInputRef = useRef(null);
  const fabWrapRef = useRef(null);
  const mainScrollRef = useRef(null);
  const [mutationStatus, setMutationStatus] = useState(null);
  const [remoteSyncVersion, setRemoteSyncVersion] = useState(0);
  const activeMutationRef = useRef(null);
  const remoteFetchGeneration = useRef(0);
  const trashFetchGeneration = useRef(0);
  const recordsRef = useRef(records);
  const syncDebounceTimer = useRef(null);
  const syncSourceRef = useRef(null);
  const privacyClearFrame = useRef(null);
  const seenSyncEventIds = useRef(new Set());
  useEffect(() => () => {
    homeCoinFlowTimers.current.forEach((timer) => window.clearTimeout(timer));
    homeCoinFlowTimers.current.clear();
    homeCoinFlowCounts.current.clear();
    window.clearTimeout(syncDebounceTimer.current);
    if (privacyClearFrame.current) window.cancelAnimationFrame(privacyClearFrame.current);
    if (activeMutationRef.current) {
      window.clearTimeout(activeMutationRef.current.timer);
      activeMutationRef.current.controller.abort();
      activeMutationRef.current = null;
    }
  }, []);
  useEffect(() => {
    recordsRef.current = records;
  }, [records]);
  const [silent, setSilent] = useState(() => readLocalStorage('money-tracker.silent') === 'true');
  const [soundPreferences, setSoundPreferences] = useState(readSoundPreferences);
  const [hapticsEnabled, setHapticsEnabled] = useState(() => readLocalStorage(HAPTICS_KEY) === 'true');
  const [authUser, setAuthUser] = useState(() => REMOTE_AUTH_ENABLED ? readCachedAuthenticatedUser() : null);
  const [remoteMode, setRemoteMode] = useState(() => REMOTE_AUTH_ENABLED && Boolean(readCachedAuthenticatedUser()));
  const [isAuthHydrating, setIsAuthHydrating] = useState(REMOTE_AUTH_ENABLED);
  const [verifiedAuthUserId, setVerifiedAuthUserId] = useState('');
  const [privacyClearing, setPrivacyClearing] = useState(false);
  const [remoteSnapshotUserId, setRemoteSnapshotUserId] = useState(() => readInitialUserLedgerCache()?.userId || '');
  const [remoteCursor, setRemoteCursor] = useState(() => readInitialUserLedgerCache()?.cursor || null);
  const [remoteHasMore, setRemoteHasMore] = useState(() => Boolean(readInitialUserLedgerCache()?.hasMore));
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [apiError, setApiError] = useState('');
  const [remoteSummary, setRemoteSummary] = useState(() => readInitialUserLedgerCache()?.summary || null);
  const [remoteStats, setRemoteStats] = useState(() => readInitialUserLedgerCache()?.stats || null);
  const [cachedAccountRecords, setCachedAccountRecords] = useState(() => {
    const recordsSnapshot = readInitialUserLedgerCache()?.accountRecords;
    return Array.isArray(recordsSnapshot) ? recordsSnapshot : null;
  });
  const [lastSync, setLastSync] = useState(() => {
    const updatedAt = readInitialUserLedgerCache()?.updatedAt;
    return updatedAt ? new Date(Number(updatedAt)).toISOString() : '';
  });
  const authUserId = getAuthUserId(authUser);
  const isAuthenticated = Boolean(
    REMOTE_AUTH_ENABLED && remoteMode && !isAuthHydrating && !privacyClearing &&
    authUserId && verifiedAuthUserId === authUserId,
  );
  const sessionIdentityRef = useRef(`${remoteMode ? 'remote' : 'local'}:${authUserId}`);
  const hasCurrentRemoteSnapshot = Boolean(authUserId && remoteSnapshotUserId === authUserId);
  const homeDataLoading = isAuthHydrating || privacyClearing || (isAuthenticated && !hasCurrentRemoteSnapshot);
  const displayRecords = isAuthenticated && hasCurrentRemoteSnapshot ? records : EMPTY_RECORDS;
  const displayDeletedRecords = isAuthenticated && trashSnapshotUserId === authUserId
    ? deletedRecords : EMPTY_RECORDS;
  const displayReminders = isAuthenticated ? reminders : EMPTY_RECORDS;
  const [trashError, setTrashError] = useState('');
  const [trashLoading, setTrashLoading] = useState(false);
  const [accountCsvOpen, setAccountCsvOpen] = useState(false);
  const [csvExportRecords, setCsvExportRecords] = useState([]);
  const [reducedMotion3D, setReducedMotion3D] = useState(() => readLocalStorage('money-tracker.reduced-3d') === 'true');
  const motionIsReduced = Boolean(systemReducedMotion || lowPower3D || reducedMotion3D);
  const ambientTone = activeModule || 'default';
  const overlayOpen = Boolean(appLocked || formType || settlementRecord || csvOpen || accountCsvOpen || confirmation || authPromptOpen);
  const dockShouldYield = overlayOpen;
  const amountSort = sortBy === 'amount-low' ? 'asc' : sortBy === 'amount-high' ? 'desc' : '';
  const flashToast = (message, duration = 2400, module = '') => {
    setToast(message);
    setToastModule(module);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      setToast('');
      setToastModule('');
    }, duration);
  };
  const closeTransactionSync = () => {
    syncSourceRef.current?.close();
    syncSourceRef.current = null;
  };
  const clearPrivateAppState = (userId, message = '', clearProfileCache = true) => {
    closeTransactionSync();
    remoteFetchGeneration.current += 1;
    trashFetchGeneration.current += 1;
    if (activeMutationRef.current) {
      window.clearTimeout(activeMutationRef.current.timer);
      activeMutationRef.current.controller.abort();
      activeMutationRef.current = null;
    }
    const profileCleared = clearProfileCache ? clearCachedAuthenticatedUser() : true;
    const privateDataCleared = clearPrivateBrowserData(userId);
    setPrivacyClearing(true);
    if (privacyClearFrame.current) window.cancelAnimationFrame(privacyClearFrame.current);
    privacyClearFrame.current = window.requestAnimationFrame(() => {
      privacyClearFrame.current = window.requestAnimationFrame(() => {
        privacyClearFrame.current = null;
        setPrivacyClearing(false);
      });
    });
    setAuthUser(null);
    setVerifiedAuthUserId('');
    setRemoteMode(false);
    setIsAuthHydrating(false);
    setRemoteSnapshotUserId('');
    setTrashSnapshotUserId('');
    setRemoteSummary(null);
    setRemoteStats(null);
    setRemoteCursor(null);
    setRemoteHasMore(false);
    setCachedAccountRecords(null);
    setLastSync('');
    setRecords([]);
    setReminders([]);
    setDeletedRecords([]);
    setHomeCoinFlows([]);
    setEffect(null);
    setFlippingRecordId(null);
    setTrashTotalCount(0);
    setTrashCursor(null);
    setTrashHasMore(false);
    setCsvExportRecords([]);
    setSelectedPerson(null);
    setFormType('');
    setSettlementRecord(null);
    setConfirmation(null);
    setCsvOpen(false);
    setAccountCsvOpen(false);
    setAuthPromptOpen(false);
    setFabOpen(false);
    setLastDeleted(null);
    setMutationStatus(null);
    setRemoteLoading(false);
    setRefreshing(false);
    setTrashLoading(false);
    setTrashError('');
    setToast('');
    setToastModule('');
    seenSyncEventIds.current.clear();
    const cleanupError = !profileCleared || !privateDataCleared
      ? 'This browser could not clear all local account data.'
      : '';
    setApiError([message, cleanupError].filter(Boolean).join(' '));
  };
  const requireAuthenticated = () => {
    if (!isAuthenticated) throw new Error('Sign in is required to view or change personal records.');
  };
  const runRemoteMutation = async ({ url, init, execute, label, idempotencyKey = makeId(), retry }) => {
    requireAuthenticated();
    if (activeMutationRef.current) {
      throw new Error('Another change is still being confirmed. Wait for it to finish, then retry.');
    }
    const operationId = makeId();
    const controller = new AbortController();
    const operation = { id: operationId, controller, timer: null };
    const headers = {
      ...(init?.headers || {}),
      'Idempotency-Key': idempotencyKey,
      'X-Client-Id': CLIENT_SYNC_ID,
    };
    activeMutationRef.current = operation;
    setApiError('');
    setMutationStatus({ state: 'pending', label });
    const request = (async () => {
      if (typeof execute === 'function') {
        const body = await execute();
        if (!body?.success || body.committed !== true) {
          const error = new Error(body?.message || 'The server did not confirm the database commit.');
          error.code = body?.code || 'MUTATION_REJECTED';
          throw error;
        }
        return body;
      }
      const requestInit = {
        ...init,
        headers,
        credentials: 'include',
        signal: controller.signal,
      };
      let response = await fetch(url, requestInit);
      if (response.status === 401) {
        const sessionResponse = await fetch(`${API_BASE}/api/auth/session`, {
          credentials: 'include',
          signal: controller.signal,
        });
        const sessionBody = await sessionResponse.json().catch(() => ({}));
        if (sessionResponse.ok && sessionBody?.authenticated) {
          response = await fetch(url, requestInit);
        }
      }
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success || body.committed !== true) {
        const error = new Error(body?.message || 'The server did not confirm the database commit.');
        error.status = response.status;
        error.code = body?.code || 'MUTATION_REJECTED';
        throw error;
      }
      return body;
    })();
    const timeout = new Promise((_, reject) => {
      operation.timer = window.setTimeout(() => {
        controller.abort();
        const error = new Error('Operation rejected: the server did not confirm the database commit before the timeout.');
        error.code = 'MUTATION_TIMEOUT';
        reject(error);
      }, MUTATION_TIMEOUT_MS);
    });
    try {
      const body = await Promise.race([request, timeout]);
      if (activeMutationRef.current !== operation) {
        throw new Error('Operation rejected: this request is no longer active.');
      }
      setMutationStatus(null);
      requestRemoteResync();
      return body;
    } catch (error) {
      const message = /^Operation rejected:/i.test(error?.message || '')
        ? error.message
        : `Operation rejected: ${error?.message || 'the server could not confirm the database commit.'}`;
      const rejectedError = new Error(message);
      rejectedError.code = error?.code || 'MUTATION_REJECTED';
      if (activeMutationRef.current === operation) {
        setMutationStatus({
          state: 'rejected',
          label,
          message,
          retry: typeof retry === 'function' && (!error?.status || error.status >= 500) ? retry : null,
        });
      }
      throw rejectedError;
    } finally {
      window.clearTimeout(operation.timer);
      if (activeMutationRef.current === operation) activeMutationRef.current = null;
    }
  };
  const requestRemoteResync = () => {
    remoteFetchGeneration.current += 1;
    trashFetchGeneration.current += 1;
    setRefreshing(false);
    if (document.visibilityState !== 'visible') return;
    window.clearTimeout(syncDebounceTimer.current);
    syncDebounceTimer.current = window.setTimeout(() => {
      setRemoteSyncVersion((version) => version + 1);
    }, 100);
  };
  const scrollNavigationToTop = () => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    mainScrollRef.current?.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    if (mainScrollRef.current) mainScrollRef.current.scrollTop = 0;
  };
  const requestNavigationScrollReset = () => {
    setNavigationVersion((version) => version + 1);
    scrollNavigationToTop();
  };
  const updateLocation = (nextPage, replace = false) => {
    const nextPath = PAGE_PATHS[nextPage] || '/';
    if (window.location.pathname === nextPath) return;
    window.history[replace ? 'replaceState' : 'pushState']({ page: nextPage }, '', nextPath);
  };
  useEffect(() => {
    if (window.location.pathname === '/profile') updateLocation('account', true);
    const onPopState = () => {
      const currentPath = window.location.pathname;
      const nextPage = pageFromPath(currentPath);
      if (currentPath === '/profile') updateLocation('account', true);
      setPage(nextPage);
      setSearchOpen(currentPath === '/search');
      setFabOpen(false);
      requestNavigationScrollReset();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  useEffect(() => {
    scrollNavigationToTop();
  }, [page, navigationVersion]);
  const confirmPendingAction = async () => {
    const action = confirmation?.onConfirm;
    setConfirmation(null);
    if (action) {
      try {
        await action();
      } catch (error) {
        setApiError(error?.message || 'The requested action could not be completed.');
      }
    }
  };

  useEffect(() => {
    Object.keys(SOUND_URLS).forEach((type) => {
      try {
        getSubmissionAudioElement(type);
      } catch (error) {
        console.warn(`Could not preload the ${type} sound.`, error);
      }
    });
  }, []);

  useEffect(() => {
    let unlocked = false;
    const unlock = () => {
      if (unlocked) return;
      unlocked = true;
      document.removeEventListener('pointerdown', unlock, true);
      document.removeEventListener('keydown', unlock, true);
      unlockSubmissionAudio();
    };
    document.addEventListener('pointerdown', unlock, true);
    document.addEventListener('keydown', unlock, true);
    return () => {
      document.removeEventListener('pointerdown', unlock, true);
      document.removeEventListener('keydown', unlock, true);
    };
  }, []);

  useEffect(() => {
    if (!overlayOpen) return undefined;
    const root = document.documentElement;
    const body = document.body;
    const previousRootOverflow = root.style.overflow;
    const previousBodyOverflow = body.style.overflow;
    const previousRootOverscroll = root.style.overscrollBehavior;
    const previousBodyOverscroll = body.style.overscrollBehavior;
    root.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    root.style.overscrollBehavior = 'none';
    body.style.overscrollBehavior = 'none';
    return () => {
      root.style.overflow = previousRootOverflow;
      body.style.overflow = previousBodyOverflow;
      root.style.overscrollBehavior = previousRootOverscroll;
      body.style.overscrollBehavior = previousBodyOverscroll;
    };
  }, [overlayOpen]);

  useEffect(() => {
    if (!isAuthenticated) {
      setReminders([]);
      return;
    }
    setReminders(readUserReminders(authUserId));
  }, [isAuthenticated, authUserId]);
  useEffect(() => {
    if (!isAuthenticated) return;
    const snapshot = {
      schemaVersion: LEDGER_CACHE_SCHEMA,
      userId: authUserId,
      updatedAt: Date.now(),
      reminders,
    };
    if (!writeLocalStorage(reminderCacheKey(authUserId), JSON.stringify(snapshot))) {
      setApiError('Could not save this account’s reminder cache.');
    }
  }, [isAuthenticated, authUserId, reminders]);
  useEffect(() => {
    writeLocalStorage(PREFERENCES_KEY, JSON.stringify(preferences));
  }, [preferences]);
  useEffect(() => {
    writeLocalStorage(SOUND_PREFERENCES_KEY, JSON.stringify(soundPreferences));
  }, [soundPreferences]);
  useEffect(() => {
    writeLocalStorage('money-tracker.low-power-3d', String(lowPower3D));
  }, [lowPower3D]);
  useEffect(() => {
    writeLocalStorage('money-tracker.reduced-3d', String(reducedMotion3D));
  }, [reducedMotion3D]);
  useEffect(() => {
    if (!pinLockEnabled || appLocked) return undefined;
    let timer;
    const resetTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setAppLocked(true), 5 * 60 * 1000);
    };
    ['pointerdown', 'keydown', 'touchstart'].forEach((event) => window.addEventListener(event, resetTimer, { passive: true }));
    resetTimer();
    return () => {
      window.clearTimeout(timer);
      ['pointerdown', 'keydown', 'touchstart'].forEach((event) => window.removeEventListener(event, resetTimer));
    };
  }, [pinLockEnabled, appLocked]);
  useEffect(() => {
    let active = true;
    if (!SUPABASE_ENABLED && !readCachedAuthenticatedUser()) {
      setAuthUser(null);
      setVerifiedAuthUserId('');
      setRemoteMode(false);
      setIsAuthHydrating(false);
      return () => { active = false; };
    }
    setIsAuthHydrating(true);
    const restoreSession = async () => {
      let restoreError = null;
      try {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            if (SUPABASE_ENABLED) {
              const supaUser = await getSupabaseSessionUser();
              if (!supaUser) {
                if (active) {
                  const cachedUser = readCachedAuthenticatedUser();
                  clearPrivateAppState(cachedUser?.id, cachedUser
                    ? 'Your account session has expired. Please sign in again.'
                    : '');
                }
                return;
              }
              if (active) {
                setAuthUser(supaUser);
                setVerifiedAuthUserId(getAuthUserId(supaUser));
                setRemoteMode(true);
                if (!cacheAuthenticatedUser(supaUser)) setApiError('Your session is active, but this browser could not save the profile cache.');
              }
              return;
            }
            const response = await fetch(`${API_BASE}/api/auth/session`, { credentials: 'include' });
            const body = await response.json().catch(() => ({}));
            if (!response.ok || !body?.success) {
              throw new Error(body?.message || 'Could not restore your account session.');
            }
            if (!body.authenticated || !body.user) {
              if (active) {
                const cachedUser = readCachedAuthenticatedUser();
                clearPrivateAppState(cachedUser?.id, cachedUser
                  ? 'Your account session has expired. Please sign in again.'
                  : '');
              }
              return;
            }
            if (active) {
              setAuthUser(body.user);
              setVerifiedAuthUserId(getAuthUserId(body.user));
              setRemoteMode(true);
              if (!cacheAuthenticatedUser(body.user)) setApiError('Your session is active, but this browser could not save the profile cache.');
            }
            return;
          } catch (error) {
            restoreError = error;
            if (attempt === 0) await new Promise((resolve) => window.setTimeout(resolve, 300));
          }
        }
        if (active && restoreError) {
          setApiError(restoreError instanceof TypeError
            ? 'Network unavailable — your session could not be verified. Personal data remains hidden.'
            : restoreError?.message || 'Could not verify your account session.');
        }
      } finally {
        if (active) setIsAuthHydrating(false);
      }
    };
    void restoreSession();
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const handleAuthStorageChange = (event) => {
      if (event.key !== AUTH_USER_CACHE_KEY || !authUserId) return;
      const cachedUser = readCachedAuthenticatedUser();
      if (cachedUser && getAuthUserId(cachedUser) === authUserId) return;
      clearPrivateAppState(
        authUserId,
        cachedUser
          ? 'The signed-in account changed in another tab. Please sign in again.'
          : 'You were signed out in another tab. Please sign in again.',
        !cachedUser,
      );
    };
    window.addEventListener('storage', handleAuthStorageChange);
    return () => window.removeEventListener('storage', handleAuthStorageChange);
  }, [authUserId]);
  useEffect(() => {
    const identity = `${remoteMode ? 'remote' : 'guest'}:${authUserId}`;
    if (sessionIdentityRef.current === identity) return;
    sessionIdentityRef.current = identity;
    seenSyncEventIds.current.clear();
    if (remoteMode && authUserId) {
      const cachedLedger = readUserLedgerCache(authUserId);
      setRecords(cachedLedger?.records || []);
      setRemoteSummary(cachedLedger?.summary || null);
      setRemoteStats(cachedLedger?.stats || null);
      setRemoteSnapshotUserId(cachedLedger?.userId || '');
      setRemoteCursor(cachedLedger?.cursor || null);
      setRemoteHasMore(Boolean(cachedLedger?.hasMore));
      setCachedAccountRecords(Array.isArray(cachedLedger?.accountRecords) ? cachedLedger.accountRecords : null);
      setLastSync(cachedLedger ? new Date(Number(cachedLedger.updatedAt)).toISOString() : '');
      setDeletedRecords([]);
      setTrashTotalCount(0);
      setTrashCursor(null);
      setTrashHasMore(false);
      setTrashSnapshotUserId('');
    } else {
      setRemoteSnapshotUserId('');
      setRemoteSummary(null);
      setRemoteStats(null);
      setRemoteCursor(null);
      setRemoteHasMore(false);
      setCachedAccountRecords(null);
      setLastSync('');
      setRecords([]);
      setDeletedRecords([]);
      setTrashTotalCount(0);
      setReminders([]);
      setTrashSnapshotUserId('');
    }
  }, [authUserId, remoteMode]);
  useEffect(() => {
    if (!isAuthenticated || !authUserId) return undefined;
    let active = true;
    if (SUPABASE_ENABLED) {
      const unsubscribeRealtime = subscribeSupabaseRealtime(authUserId, () => {
        if (active && document.visibilityState === 'visible' && navigator.onLine) {
          requestRemoteResync();
        }
      });
      const reconcileWhenOnline = () => {
        if (document.visibilityState === 'visible' && navigator.onLine) requestRemoteResync();
      };
      document.addEventListener('visibilitychange', reconcileWhenOnline);
      window.addEventListener('online', reconcileWhenOnline);
      return () => {
        active = false;
        unsubscribeRealtime();
        document.removeEventListener('visibilitychange', reconcileWhenOnline);
        window.removeEventListener('online', reconcileWhenOnline);
      };
    }
    let source;
    try {
      source = new EventSource(
        `${API_BASE}/api/transactions/events?clientId=${encodeURIComponent(CLIENT_SYNC_ID)}`,
        { withCredentials: true },
      );
      syncSourceRef.current = source;
    } catch (error) {
      if (import.meta.env.DEV) console.error('Could not initialize the transaction sync stream.', error);
      setApiError('Live sync could not start. Your saved records are still available; use Refresh to reconcile.');
      return undefined;
    }
    let profileRequest = 0;
    const refreshProfile = async () => {
      const requestId = ++profileRequest;
      try {
        const response = await fetch(`${API_BASE}/api/auth/session`, { credentials: 'include' });
        const body = await response.json().catch(() => ({}));
        if (active && requestId === profileRequest && response.ok && body?.success &&
          !body.authenticated) {
          clearPrivateAppState(authUserId, 'Your account session is no longer valid. Please sign in again.');
          return;
        }
        if (!active || requestId !== profileRequest || !response.ok || !body?.success ||
          !body.user || getAuthUserId(body.user) !== authUserId) return;
        setAuthUser(body.user);
        if (!cacheAuthenticatedUser(body.user)) {
          setApiError('Profile synced, but this browser could not save the profile cache.');
        }
      } catch {
        return;
      }
    };
    const resync = (refreshUser = true) => {
      if (active) {
        if (document.visibilityState !== 'visible' || !navigator.onLine) return;
        requestRemoteResync();
        if (refreshUser) void refreshProfile();
      }
    };
    const receiveSyncEvent = (event) => {
      if (!active) return;
      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!payload?.eventId || String(payload.userId) !== authUserId ||
        seenSyncEventIds.current.has(payload.eventId)) return;
      seenSyncEventIds.current.add(payload.eventId);
      if (seenSyncEventIds.current.size > 1000) {
        const oldest = seenSyncEventIds.current.values().next().value;
        seenSyncEventIds.current.delete(oldest);
      }
      if (payload.entity === 'profile' && payload.payload?.profile) {
        void refreshProfile();
        return;
      }
      if (payload.entity === 'transaction') {
        const operation = payload.operation;
        const incoming = payload.payload?.record;
        const candidate = incoming ? normalizeApiRecord(incoming) : null;
        const record = isLedgerRecord(candidate) ? candidate : null;
        setTrashSnapshotUserId(authUserId);
        const existing = record && recordsRef.current.find((item) => String(item.id) === String(record.id));
        const incomingVersion = new Date(record?.updatedAt || 0).getTime();
        const existingVersion = new Date(existing?.updatedAt || 0).getTime();
        const isStale = Boolean(record && existing && incomingVersion && existingVersion > incomingVersion);
        if (!isStale && operation !== 'permanently_deleted') {
          applyTransactionEventToLedgerCache(authUserId, operation, incoming, payload.recordId);
        } else if (operation === 'permanently_deleted') {
          applyTransactionEventToLedgerCache(authUserId, operation, null, payload.recordId);
        }
        if (record && !isStale) {
          setCachedAccountRecords((current) => {
            if (!Array.isArray(current)) return current;
            if (operation === 'binned') return current.filter((item) => String(item.id) !== String(record.id));
            if (operation === 'permanently_deleted') return current;
            return [record, ...current.filter((item) => String(item.id) !== String(record.id))];
          });
          if (operation === 'binned') {
            setRecords((current) => current.filter((item) => String(item.id) !== String(record.id)));
            setDeletedRecords((current) => [record, ...current.filter((item) => String(item.id) !== String(record.id))]);
            setTrashTotalCount((count) => count + 1);
          } else if (operation === 'restored') {
            setRecords((current) => [record, ...current.filter((item) => String(item.id) !== String(record.id))]);
            setDeletedRecords((current) => current.filter((item) => String(item.id) !== String(record.id)));
            setTrashTotalCount((count) => Math.max(0, count - 1));
          } else if (operation === 'created' || operation === 'settled') {
            setRecords((current) => [record, ...current.filter((item) => String(item.id) !== String(record.id))]);
          }
          if (operation !== 'permanently_deleted') {
            const valueFor = (item) => item?.type === 'collect' || item?.type === 'pay'
              ? Number(item.remainingAmount ?? (item.status === 'settled' ? 0 : item.amount)) : Number(item?.amount || 0);
            let delta = 0;
            if ((operation === 'created' && !existing) || operation === 'restored') delta = valueFor(record);
            if (operation === 'binned') delta = -valueFor(existing || record);
            if (operation === 'settled' && existing) delta = valueFor(record) - valueFor(existing);
            if (delta || (operation === 'created' && !existing) || operation === 'binned' || operation === 'restored') {
              setRemoteSummary((summary) => summary ? {
                ...summary,
                [record.type]: Math.max(0, Number(summary[record.type] || 0) + delta),
              } : summary);
            }
            if (operation === 'created' || operation === 'binned' || operation === 'restored' ||
              (operation === 'settled' && existing)) {
              setRemoteStats((stats) => {
                if (!stats) return stats;
                const wasPending = existing?.status === 'pending';
                const isPending = record.status === 'pending' && operation !== 'binned';
                return {
                  ...stats,
                  totalCount: Math.max(0, Number(stats.totalCount || 0) +
                    (operation === 'created' ? Number(!existing) : operation === 'binned' ? -1 : operation === 'restored' ? 1 : 0)),
                  pendingCounts: {
                    ...stats.pendingCounts,
                    [record.type]: Math.max(0, Number(stats.pendingCounts?.[record.type] || 0) +
                      (Number(isPending) - Number(wasPending))),
                  },
                };
              });
            }
          }
        } else if (operation === 'permanently_deleted') {
          setDeletedRecords((current) => current.filter((item) => String(item.id) !== String(payload.recordId)));
          setTrashTotalCount((count) => Math.max(0, count - 1));
        }
        resync(false);
        return;
      }
      resync();
    };
    source.addEventListener('ready', () => resync());
    source.addEventListener('sync', receiveSyncEvent);
    source.onopen = () => resync();
    const reconcileWhenOnline = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) resync();
    };
    const fallbackTimer = window.setInterval(reconcileWhenOnline, 20000);
    const onVisibilityChange = () => {
      reconcileWhenOnline();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('online', reconcileWhenOnline);
    return () => {
      active = false;
      source.close();
      if (syncSourceRef.current === source) syncSourceRef.current = null;
      window.clearInterval(fallbackTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('online', reconcileWhenOnline);
    };
  }, [isAuthenticated, authUserId]);
  useEffect(() => {
    if (!isAuthenticated || !authUserId) return undefined;
    const controller = new AbortController();
    let active = true;
    const generation = ++remoteFetchGeneration.current;
    const requestedUserId = authUserId;
    const timer = window.setTimeout(async () => {
      setRemoteLoading(true);
      setRefreshing(false);
      try {
        const body = SUPABASE_ENABLED
          ? await fetchSupabaseTransactions({
              userId: authUserId,
              activeModule,
              range,
              search,
              amountSort,
              sortBy,
              selectedPerson,
              status: statusFilter === 'overdue' ? 'pending' : statusFilter,
              paymentMode: paymentModeFilter,
            })
          : await (async () => {
              const response = await fetch(getTransactionsUrl({
                activeModule, range, search, amountSort, sortBy, selectedPerson,
                status: statusFilter === 'overdue' ? 'pending' : statusFilter,
                paymentMode: paymentModeFilter,
              }), {
                credentials: 'include',
                signal: controller.signal,
              });
              const parsed = await response.json();
              if (!response.ok || !parsed.success) throw new Error(parsed.message || 'Could not load your cloud transactions.');
              return parsed;
            })();
        if (!active || generation !== remoteFetchGeneration.current || requestedUserId !== authUserId) return;
        setRecords(normalizeApiRecords(body.records));
        setRemoteSummary(body.summary);
        setRemoteStats({ totalCount: body.totalCount, pendingCounts: body.pendingCounts });
        setRemoteSnapshotUserId(requestedUserId);
        setRemoteCursor(body.nextCursor);
        setRemoteHasMore(Boolean(body.nextCursor));
        setLastSync(new Date().toISOString());
        setApiError('');
      } catch (error) {
        if (active && generation === remoteFetchGeneration.current && error.name !== 'AbortError') setApiError(error.message);
      } finally {
        if (active && generation === remoteFetchGeneration.current) setRemoteLoading(false);
      }
    }, search.trim() ? 220 : 0);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [isAuthenticated, authUserId, activeModule, range, search, amountSort, sortBy, selectedPerson, statusFilter, paymentModeFilter, remoteSyncVersion]);
  const isDefaultLedgerView = !activeModule && !selectedPerson && !range.from && !range.to &&
    !search.trim() && !statusFilter && !paymentModeFilter && sortBy === 'newest';
  useEffect(() => {
    if (!isAuthenticated || !hasCurrentRemoteSnapshot || !isDefaultLedgerView ||
      !remoteSummary || !remoteStats) return;
    const saved = writeUserLedgerCache(authUserId, {
      records: records.filter(isActiveLedgerRecord),
      summary: remoteSummary,
      stats: remoteStats,
      cursor: remoteCursor,
      hasMore: remoteHasMore,
      accountRecords: cachedAccountRecords,
    });
    if (!saved) setApiError('Could not save this account’s local ledger cache.');
  }, [
    isAuthenticated, hasCurrentRemoteSnapshot, isDefaultLedgerView, authUserId,
    records, remoteSummary, remoteStats, remoteCursor, remoteHasMore, cachedAccountRecords,
  ]);
  useEffect(() => {
    if (!isAuthenticated || !authUserId) return undefined;
    let active = true;
    const generation = ++trashFetchGeneration.current;
    (SUPABASE_ENABLED
      ? fetchSupabaseTrash({ userId: authUserId, limit: 1 })
      : fetch(`${API_BASE}/api/transactions/trash?limit=1`, { credentials: 'include' })
          .then(async (response) => {
            const body = await response.json();
            if (!response.ok || !body.success) throw new Error(body.message || 'Could not load the Bin count.');
            return body;
          }))
      .then((body) => {
        if (active && generation === trashFetchGeneration.current) {
          setTrashTotalCount(Number(body.totalCount) || 0);
          setTrashSnapshotUserId(authUserId);
        }
      })
      .catch((error) => {
        if (active && generation === trashFetchGeneration.current) setTrashError(error.message);
      });
    return () => { active = false; };
  }, [isAuthenticated, authUserId, remoteSyncVersion]);
  useEffect(() => {
    const checkDueReminders = () => {
      if (!isAuthenticated) return;
      if (!('Notification' in window) || Notification.permission !== 'granted') return;
      const currentDate = today();
      const currentTime = new Date().toTimeString().slice(0, 5);
      const due = [
        ...reminders.filter((item) => item.date === currentDate && (!item.time || currentTime >= item.time)),
        ...records.filter((item) => item.remindMe && item.dueDate === currentDate && item.status === 'pending'),
      ];
      due.forEach((item) => {
        const key = `money-tracker.notified.${item.id}.${currentDate}`;
        if (readSessionStorage(key)) return;
        writeSessionStorage(key, 'true');
        const title = item.title || `Payment reminder: ${item.name}`;
        const body = item.title ? 'Your personal reminder is due today.' : `${item.type === 'collect' ? 'Collect' : 'Pay'} ${rupees(item.remainingAmount ?? item.amount)} today.`;
        if (navigator.serviceWorker?.controller) {
          navigator.serviceWorker.ready.then((registration) => registration.showNotification(title, { body, icon: '/icons/paisaflow.svg', tag: key }));
        } else {
          new Notification(title, { body });
        }
      });
    };
    checkDueReminders();
    const timer = window.setInterval(checkDueReminders, 60_000);
    return () => window.clearInterval(timer);
  }, [records, reminders, isAuthenticated]);
  useEffect(() => {
    const close = (event) => {
      const popupOpen = document.querySelector('.date-popover, .sci-select-menu, .row-menu');
      if (event.key === 'Escape' && document.querySelector('.confirmation-modal')) {
        setConfirmation(null);
        return;
      }
      if (event.key === 'Escape' && !popupOpen) {
        setFabOpen(false);
        setAuthPromptOpen(false);
        setFormType('');
        setSettlementRecord(null);
        setCsvOpen(false);
        setAccountCsvOpen(false);
      }
      if (event.key === '/' && !popupOpen && !document.activeElement?.matches('input, textarea, select, [contenteditable="true"], [role="combobox"], [role="option"]')) {
        event.preventDefault();
        requestNavigationScrollReset();
        setPage('home'); setSearchOpen(true);
      }
    };
    const closeMenuOutside = (event) => {
      if (fabWrapRef.current && !fabWrapRef.current.contains(event.target)) setFabOpen(false);
    };
    window.addEventListener('keydown', close);
    document.addEventListener('pointerdown', closeMenuOutside);
    return () => {
      window.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', closeMenuOutside);
    };
  }, []);
  useEffect(() => {
    if ((page !== 'home' && page !== 'history') || !searchOpen) return undefined;
    let frame = 0;
    let attempts = 0;
    const focusWhenReady = () => {
      if (searchInputRef.current) {
        searchInputRef.current.focus();
        return;
      }
      if (attempts++ < 60) frame = window.requestAnimationFrame(focusWhenReady);
    };
    frame = window.requestAnimationFrame(focusWhenReady);
    return () => window.cancelAnimationFrame(frame);
  }, [page, searchOpen]);

  const totals = useMemo(() => Object.keys(MODULES).reduce((acc, type) => {
    if (remoteMode) {
      acc[type] = isAuthenticated && hasCurrentRemoteSnapshot && remoteSummary
        ? Number(remoteSummary[type] || 0)
        : 0;
      return acc;
    }
    acc[type] = displayRecords.filter((item) => item.type === type && isActiveLedgerRecord(item))
      .reduce((sum, item) => sum + Number(type === 'collect' || type === 'pay'
        ? (item.remainingAmount ?? (item.status === 'settled' ? 0 : item.amount)) : item.amount || 0), 0);
    return acc;
  }, {}), [displayRecords, remoteMode, remoteSummary, hasCurrentRemoteSnapshot, isAuthenticated]);
  const filtered = useMemo(() => {
    let result = deduplicateItems(displayRecords.filter(isActiveLedgerRecord));
    if (activeModule) result = result.filter((item) => item.type === activeModule);
    if (selectedPerson) result = result.filter((item) => selectedPerson.phone
      ? normalizePhone(item.phone) === selectedPerson.phone
      : String(item.name || '').toLowerCase() === selectedPerson.name.toLowerCase());
    if (range.from) result = result.filter((item) => item.date >= range.from);
    if (range.to) result = result.filter((item) => item.date <= range.to);
    if (search.trim()) {
      const needle = search.toLowerCase();
      result = result.filter((item) =>
        [item.name, item.phone, item.note, item.category, item.paymentMode]
          .some((value) => String(value || '').toLowerCase().includes(needle)));
    }
    if (statusFilter === 'pending') result = result.filter((item) => item.status === 'pending');
    if (statusFilter === 'settled') result = result.filter((item) => ['settled', 'completed'].includes(item.status));
    if (statusFilter === 'overdue') result = result.filter((item) => item.status === 'pending' && item.dueDate && item.dueDate < today());
    if (paymentModeFilter) result = result.filter((item) => item.paymentMode === paymentModeFilter);
    result.sort((a, b) => {
      if (sortBy === 'amount-low') return Number(a.amount) - Number(b.amount);
      if (sortBy === 'amount-high') return Number(b.amount) - Number(a.amount);
      if (sortBy === 'oldest') return a.date.localeCompare(b.date) || a.createdAt - b.createdAt;
      if (sortBy === 'name') return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' }) || a.date.localeCompare(b.date);
      return b.date.localeCompare(a.date) || b.createdAt - a.createdAt;
    });
    return result;
  }, [displayRecords, activeModule, selectedPerson, range, search, statusFilter, paymentModeFilter, sortBy]);

  const transactionResetKey = JSON.stringify([
    page, activeModule, statusFilter, paymentModeFilter, range.from, range.to,
    search.trim(), sortBy, selectedPerson?.phone || selectedPerson?.name || '', paginationResetVersion,
  ]);

  const triggerHomeCoinFlow = (type, direction) => {
    if (page !== 'home' || motionIsReduced) return;
    const card = document.querySelector(`.kpi-card[data-kpi-type="${type}"]`);
    if (!card) return;
    const target = card.getBoundingClientRect();
    const fab = document.querySelector('.fab')?.getBoundingClientRect();
    const endX = target.left + target.width / 2;
    const endY = target.top + target.height / 2;
    const startX = direction === 'incoming' && fab ? fab.left + fab.width / 2 : endX;
    const startY = direction === 'incoming' && fab ? fab.top + fab.height / 2 : endY;
    const count = 10;
    const coins = Array.from({ length: count }, (_, index) => {
      const spread = (index - (count - 1) / 2) * 7;
      if (direction === 'incoming') {
        return {
          left: startX + spread,
          top: startY + spread * 0.35,
          dx: endX - startX - spread * 0.72,
          dy: endY - startY - spread * 0.35,
        };
      }
      const angle = -Math.PI / 2 + (index / count) * Math.PI * 1.1;
      const distance = 90 + (index % 4) * 26;
      return {
        left: startX + Math.cos(angle) * 8,
        top: startY + Math.sin(angle) * 8,
        dx: Math.cos(angle) * distance,
        dy: Math.sin(angle) * distance,
      };
    });
    const id = makeId();
    homeCoinFlowCounts.current.set(type, (homeCoinFlowCounts.current.get(type) || 0) + 1);
    card.setAttribute('data-flow-active', direction);
    setHomeCoinFlows((current) => [...current, { id, type, direction, coins }]);
    const timer = window.setTimeout(() => {
      homeCoinFlowTimers.current.delete(id);
      setHomeCoinFlows((current) => current.filter((flow) => flow.id !== id));
      const remaining = Math.max(0, (homeCoinFlowCounts.current.get(type) || 1) - 1);
      if (remaining) homeCoinFlowCounts.current.set(type, remaining);
      else {
        homeCoinFlowCounts.current.delete(type);
        document.querySelector(`.kpi-card[data-kpi-type="${type}"]`)?.removeAttribute('data-flow-active');
      }
    }, 1120);
    homeCoinFlowTimers.current.set(id, timer);
  };

  const saveRecord = async (record, idempotencyKey = makeId()) => {
    requireAuthenticated();
    let savedRecord = { ...record, id: makeId(), createdAt: Date.now(), remainingAmount: ['collect', 'pay'].includes(record.type) ? record.amount : 0 };
    if (record.type === 'income' || record.type === 'expenditure') prepareSubmissionCue(record.type);
    if (remoteMode) {
      const body = await runRemoteMutation({
        url: `${API_BASE}/api/transactions`,
        label: `Saving ${MODULES[record.type].short}`,
        idempotencyKey,
        execute: SUPABASE_ENABLED
          ? () => createSupabaseTransaction(authUserId, record, idempotencyKey)
          : undefined,
        init: {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...record, idempotencyKey }),
        },
        retry: () => saveRecord(record, idempotencyKey),
      });
      savedRecord = normalizeApiRecord(body.record);
      applyTransactionEventToLedgerCache(authUserId, 'created', body.record, body.record.id);
      setRemoteSummary((summary) => ({ ...(summary || {}), [record.type]: Number(summary?.[record.type] || 0) + (['collect', 'pay'].includes(record.type) ? record.amount : record.amount) }));
      setRemoteStats((stats) => stats ? {
        ...stats,
        totalCount: Number(stats.totalCount || 0) + 1,
        pendingCounts: ['collect', 'pay'].includes(record.type)
          ? { ...stats.pendingCounts, [record.type]: Number(stats.pendingCounts?.[record.type] || 0) + 1 }
          : stats.pendingCounts,
      } : stats);
    }
    setRecords((current) => [savedRecord, ...current]);
    setCachedAccountRecords((current) => Array.isArray(current)
      ? [savedRecord, ...current.filter((item) => String(item.id) !== String(savedRecord.id))]
      : current);
    triggerHomeCoinFlow(record.type, ['income', 'collect'].includes(record.type) ? 'incoming' : 'outgoing');
    if (record.type === 'income' || record.type === 'expenditure') playSubmissionCue(record.type);
    const threeCelebration = !motionIsReduced && ['income', 'expenditure'].includes(record.type);
    const effectId = makeId();
    setEffect({ id: effectId, type: record.type });
    if (!threeCelebration) window.setTimeout(() => setEffect(null), 1150);
    setFormType('');
    flashToast(`${MODULES[record.type].short} added`, 2400, record.type);
  };
  const settleRecord = async (record, settlement, idempotencyKey = settlement.idempotencyKey || makeId()) => {
    requireAuthenticated();
    const balancePaise = Math.round(Number(record.remainingAmount ?? record.amount) * 100);
    const settledPaise = Math.round(settlement.amount * 100);
    let updated = {
      ...record,
      remainingAmount: Math.max(0, balancePaise - settledPaise) / 100,
      settlements: [...(record.settlements || []), settlement],
    };
    if (remoteMode) {
      const requestSettlement = { ...settlement, idempotencyKey };
      const body = await runRemoteMutation({
        url: `${API_BASE}/api/transactions/${encodeURIComponent(record.id)}/settlements`,
        label: 'Saving settlement',
        idempotencyKey,
        execute: SUPABASE_ENABLED
          ? () => settleSupabaseTransaction(authUserId, record, requestSettlement, idempotencyKey)
          : undefined,
        init: {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestSettlement),
        },
        retry: () => settleRecord(record, requestSettlement, idempotencyKey),
      });
      updated = normalizeApiRecord(body.record);
      applyTransactionEventToLedgerCache(authUserId, 'settled', body.record, body.record.id);
      setRemoteSummary((summary) => summary ? { ...summary, [record.type]: Math.max(0, Number(summary[record.type] || 0) - settlement.amount) } : summary);
    }
    if (updated.remainingAmount <= 0) updated.status = 'settled';
    if (updated.status === 'settled') {
      setFlippingRecordId(record.id);
      window.setTimeout(() => setFlippingRecordId(null), 720);
    }
    setEffect({ id: makeId(), type: record.type, kind: 'settlement' });
    window.setTimeout(() => setEffect(null), 1150);
    setRecords((current) => current.map((item) => item.id === record.id ? updated : item));
    setCachedAccountRecords((current) => Array.isArray(current)
      ? current.map((item) => item.id === record.id ? updated : item)
      : current);
    triggerHomeCoinFlow(record.type, 'outgoing');
    setSettlementRecord(null);
    flashToast('Settlement saved', 2400, record.type);
  };
  const deleteRecord = async (id, { batch = false, idempotencyKey = makeId() } = {}) => {
    requireAuthenticated();
    const removed = records.find((item) => item.id === id);
    if (!removed) return null;
    let serverDeletedRecord = null;
    if (remoteMode && removed) {
      const body = await runRemoteMutation({
        url: `${API_BASE}/api/transactions/${encodeURIComponent(id)}`,
        label: 'Moving transaction to Bin',
        idempotencyKey,
        execute: SUPABASE_ENABLED
          ? () => softDeleteSupabaseTransaction(authUserId, id)
          : undefined,
        init: { method: 'DELETE' },
        retry: () => deleteRecord(id, { batch, idempotencyKey }),
      });
      if (body.record) serverDeletedRecord = normalizeApiRecord(body.record);
      if (body.record) applyTransactionEventToLedgerCache(authUserId, 'binned', body.record, body.record.id);
      const decrement = ['collect', 'pay'].includes(removed.type)
        ? Number(removed.remainingAmount ?? (removed.status === 'settled' ? 0 : removed.amount))
        : Number(removed.amount);
      setRemoteSummary((summary) => summary ? { ...summary, [removed.type]: Math.max(0, Number(summary[removed.type] || 0) - decrement) } : summary);
      setRemoteStats((stats) => stats ? {
        ...stats,
        totalCount: Math.max(0, Number(stats.totalCount || 0) - 1),
        pendingCounts: removed.status === 'pending'
          ? { ...stats.pendingCounts, [removed.type]: Math.max(0, Number(stats.pendingCounts?.[removed.type] || 0) - 1) }
          : stats.pendingCounts,
      } : stats);
    }
    const deletedAt = new Date();
    const trashedRecord = serverDeletedRecord || {
      ...removed,
      deletedAt: deletedAt.toISOString(),
      expiresAt: new Date(deletedAt.getTime() + TRASH_RETENTION_MS).toISOString(),
    };
    setRecords((current) => current.filter((item) => item.id !== id));
    setCachedAccountRecords((current) => Array.isArray(current)
      ? current.filter((item) => item.id !== id)
      : current);
    if (!batch) triggerHomeCoinFlow(removed.type, 'outgoing');
    setDeletedRecords((current) => [trashedRecord, ...current.filter((item) => item.id !== id)]);
    setTrashTotalCount((count) => count + 1);
    if (!batch) {
      setLastDeleted([trashedRecord]);
      window.clearTimeout(toastTimer.current);
      setToast('Moved to Bin');
      setToastModule(removed.type);
      toastTimer.current = window.setTimeout(() => {
        setLastDeleted(null);
        setToast('');
        setToastModule('');
      }, 5000);
      void playDeleteSound();
    }
    return trashedRecord;
  };
  const bulkDeleteRecords = async (ids) => {
    requireAuthenticated();
    const requestedIds = new Set(ids.map(String));
    const candidates = records.filter((record) => requestedIds.has(String(record.id)));
    const deleted = [];
    const rejectedIds = [];
    for (const record of candidates) {
      try {
        const trashedRecord = await deleteRecord(record.id, { batch: true });
        if (trashedRecord) deleted.push(trashedRecord);
      } catch {
        rejectedIds.push(String(record.id));
      }
    }
    if (deleted.length) {
      [...new Set(deleted.map((record) => record.type))].forEach((type) => triggerHomeCoinFlow(type, 'outgoing'));
      setLastDeleted(deleted);
      window.clearTimeout(toastTimer.current);
      setToast(`${deleted.length} moved to Bin`);
      setToastModule(deleted.length === 1 ? deleted[0].type : '');
      toastTimer.current = window.setTimeout(() => {
        setLastDeleted(null);
        setToast('');
        setToastModule('');
      }, 5000);
      void playDeleteSound();
    }
    if (rejectedIds.length) {
      setMutationStatus({
        state: 'rejected',
        label: 'Bulk delete',
        message: `Operation rejected: ${rejectedIds.length} of ${candidates.length} records were not confirmed. Committed records remain in the Bin.`,
        retry: () => bulkDeleteRecords(rejectedIds),
      });
    }
    return deleted.map((record) => String(record.id));
  };
  const undoLastDelete = () => {
    requireAuthenticated();
    if (!lastDeleted) return;
    window.clearTimeout(toastTimer.current);
    const pending = Array.isArray(lastDeleted) ? lastDeleted : [lastDeleted];
    (async () => {
      for (const record of pending) {
        try {
          await restoreDeleted(record);
        } catch (error) {
          setApiError(error.message);
          return;
        }
      }
    })();
  };

  const resetFilters = () => {
    setActiveModule('');
    setStatusFilter('');
    setPaymentModeFilter('');
    setRange({ from: '', to: '' });
    setSortBy('newest');
    setSearch('');
    setSelectedPerson(null);
  };
  const showHome = () => {
    requestNavigationScrollReset();
    updateLocation('home');
    resetFilters();
    setPage('home');
    setSearchOpen(false);
    setFabOpen(false);
  };
  const navigate = (next) => {
    requestNavigationScrollReset();
    if (next === 'home') {
      showHome();
      return;
    }
    updateLocation(next);
    setPage(next);
    setFabOpen(false);
    setSearchOpen(false);
    setSearch('');
  };
  const hasActiveFilters = Boolean(
    activeModule || statusFilter || paymentModeFilter ||
    range.from || range.to || search.trim() || sortBy !== 'newest'
  );
  const updateDateRange = (key, value) => {
    setRange((current) => ({ ...current, [key]: value }));
  };
  const showSearch = () => {
    requestNavigationScrollReset();
    updateLocation('search');
    setPage('home');
    setSearchOpen(true);
    setFabOpen(false);
  };
  const openPerson = (record) => {
    if (!isAuthenticated) return;
    requestNavigationScrollReset();
    updateLocation('person');
    setSelectedPerson({ phone: normalizePhone(record.phone), name: record.name });
    setActiveModule('');
    setRange({ from: '', to: '' });
    setSearch('');
    setStatusFilter('');
    setPaymentModeFilter('');
    setSortBy('newest');
    setPage('person');
  };
  const loadMore = async () => {
    if (!isAuthenticated) return false;
    if (remoteMode) {
      if (!remoteCursor || remoteLoading) return false;
      const generation = ++remoteFetchGeneration.current;
      setRemoteLoading(true);
      try {
        const body = SUPABASE_ENABLED
          ? await fetchSupabaseTransactions({
              userId: authUserId,
              activeModule,
              range,
              search,
              amountSort,
              sortBy,
              selectedPerson,
              offset: Number(remoteCursor) || 0,
              status: statusFilter === 'overdue' ? 'pending' : statusFilter,
              paymentMode: paymentModeFilter,
            })
          : await (async () => {
              const response = await fetch(getTransactionsUrl({
                activeModule, range, search, amountSort, sortBy, selectedPerson, cursor: remoteCursor,
                status: statusFilter === 'overdue' ? 'pending' : statusFilter,
                paymentMode: paymentModeFilter,
              }), { credentials: 'include' });
              const parsed = await response.json();
              if (!response.ok || !parsed.success) throw new Error(parsed.message || 'Could not load more records.');
              return parsed;
            })();
        if (generation !== remoteFetchGeneration.current) return false;
        setRecords((current) => [...current, ...normalizeApiRecords(body.records)]);
        setRemoteCursor(body.nextCursor);
        setRemoteHasMore(Boolean(body.nextCursor));
        return true;
      } catch (error) {
        if (generation === remoteFetchGeneration.current) setApiError(error.message);
        return false;
      } finally {
        if (generation === remoteFetchGeneration.current) setRemoteLoading(false);
      }
    }
    return true;
  };
  const refreshCurrentView = async () => {
    requireAuthenticated();
    if (refreshing || remoteLoading) return;
    setPaginationResetVersion((version) => version + 1);
    setRefreshing(true);
    setRemoteLoading(true);
    const generation = ++remoteFetchGeneration.current;
    try {
      const body = SUPABASE_ENABLED
        ? await fetchSupabaseTransactions({
            userId: authUserId,
            activeModule,
            range,
            search,
            amountSort,
            sortBy,
            selectedPerson,
            status: statusFilter === 'overdue' ? 'pending' : statusFilter,
            paymentMode: paymentModeFilter,
          })
        : await (async () => {
            const response = await fetch(getTransactionsUrl({
              activeModule, range, search, amountSort, sortBy, selectedPerson,
              status: statusFilter === 'overdue' ? 'pending' : statusFilter,
              paymentMode: paymentModeFilter,
            }), { credentials: 'include' });
            const parsed = await response.json();
            if (!response.ok || !parsed.success) throw new Error(parsed.message || 'Could not refresh transactions.');
            return parsed;
          })();
      if (generation !== remoteFetchGeneration.current) return;
      setRecords(normalizeApiRecords(body.records));
      setRemoteSummary(body.summary);
      setRemoteStats({ totalCount: body.totalCount, pendingCounts: body.pendingCounts });
      setRemoteSnapshotUserId(authUserId);
      setRemoteCursor(body.nextCursor);
      setRemoteHasMore(Boolean(body.nextCursor));
      setLastSync(new Date().toISOString());
      setApiError('');
      flashToast('Records refreshed');
    } catch (error) {
      if (generation === remoteFetchGeneration.current) setApiError(error.message);
    } finally {
      if (generation === remoteFetchGeneration.current) {
        setRefreshing(false);
        setRemoteLoading(false);
      }
    }
  };
  const postAuth = async (endpoint, payload) => {
    const response = await fetch(`${API_BASE}/api/auth/${endpoint}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const responseText = await response.text();
    let body = {};
    if (responseText) {
      try {
        body = JSON.parse(responseText);
      } catch {
        const plainMessage = responseText.trim();
        if (plainMessage.length <= 240 && !/[<>]/.test(plainMessage)) body.message = plainMessage;
      }
    }
    if (!response.ok || !body?.success) {
      const retryAfter = Number(response.headers.get('Retry-After'));
      const retryHint = Number.isFinite(retryAfter) && retryAfter > 0
        ? ` Try again in about ${Math.ceil(retryAfter / 60)} minute(s).`
        : '';
      const fallbackMessage = response.status === 429
        ? `Too many requests. Please wait before trying again.${retryHint}`
        : endpoint === 'reset-password' && response.status === 400
          ? 'Password reset was rejected. Verify your email again to request a fresh code, then submit once.'
          : `The request failed (${response.status}). Please try again.`;
      const requestError = new Error(body?.message || fallbackMessage);
      requestError.status = response.status;
      requestError.retryAfterSeconds = retryAfter;
      requestError.endpoint = endpoint;
      requestError.field = typeof body?.field === 'string' ? body.field : '';
      throw requestError;
    }
    if (['login', 'register', 'reset-password'].includes(endpoint) && (!body.user || typeof body.user.email !== 'string')) {
      throw new Error('The server returned an incomplete sign-in response. Please try again.');
    }
    return body;
  };
  const fetchAllRemoteRecords = async () => {
    requireAuthenticated();
    const allRecords = [];
    let cursor = null;
    let pageCount = 0;
    do {
      const body = SUPABASE_ENABLED
        ? await fetchSupabaseTransactions({
            userId: authUserId,
            offset: Number(cursor) || 0,
          })
        : await (async () => {
            const response = await fetch(getTransactionsUrl({
              activeModule: '',
              range: { from: '', to: '' },
              search: '',
              amountSort: '',
              selectedPerson: null,
              cursor,
            }), { credentials: 'include' });
            const parsed = await response.json();
            if (!response.ok || !parsed.success) throw new Error(parsed.message || 'Could not export cloud records.');
            return parsed;
          })();
      allRecords.push(...normalizeApiRecords(body.records));
      cursor = body.nextCursor;
      pageCount += 1;
      if (pageCount >= 1000 && cursor) throw new Error('Export stopped at 40,000 records. Narrow the export or contact support.');
    } while (cursor);
    if (remoteMode && authUserId) {
      if (!writeUserLedgerCache(authUserId, {
        accountRecords: allRecords,
        records: records.filter(isActiveLedgerRecord),
        summary: remoteSummary,
        stats: remoteStats,
      })) {
        setApiError('Could not save this account’s local balance cache.');
      } else {
        setCachedAccountRecords(allRecords);
      }
    }
    return allRecords;
  };
  const downloadBlob = (content, filename, type) => {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const exportJsonBackup = async () => {
    requireAuthenticated();
    const exportRecords = remoteMode ? await fetchAllRemoteRecords() : records;
    downloadBlob(JSON.stringify({
      format: 'PaisaFlow',
      version: 1,
      exportedAt: new Date().toISOString(),
      currency: 'INR',
      records: exportRecords,
      reminders,
    }, null, 2), `paisaflow-backup-${today()}.json`, 'application/json');
  };
  const forceSync = async () => {
    requireAuthenticated();
    setRemoteLoading(true);
    const generation = ++remoteFetchGeneration.current;
    try {
      const body = SUPABASE_ENABLED
        ? await fetchSupabaseTransactions({ userId: authUserId })
        : await (async () => {
            const response = await fetch(getTransactionsUrl({
              activeModule: '',
              range: { from: '', to: '' },
              search: '',
              amountSort: '',
              selectedPerson: null,
            }), { credentials: 'include' });
            const parsed = await response.json();
            if (!response.ok || !parsed.success) throw new Error(parsed.message || 'Could not sync transactions.');
            return parsed;
          })();
      if (generation !== remoteFetchGeneration.current) return;
      setRecords(normalizeApiRecords(body.records));
      setRemoteSummary(body.summary);
      setRemoteStats({ totalCount: body.totalCount, pendingCounts: body.pendingCounts });
      setRemoteSnapshotUserId(authUserId);
      setRemoteCursor(body.nextCursor);
      setRemoteHasMore(Boolean(body.nextCursor));
      setLastSync(new Date().toISOString());
      setApiError('');
      flashToast('Cloud records synced');
    } catch (error) {
      if (generation === remoteFetchGeneration.current) setApiError(error.message);
    } finally {
      if (generation === remoteFetchGeneration.current) setRemoteLoading(false);
    }
  };
  const loadTrash = async (filters = null, cursor = null, append = false) => {
    requireAuthenticated();
    const generation = ++trashFetchGeneration.current;
    const body = SUPABASE_ENABLED
      ? await fetchSupabaseTrash({
          userId: authUserId,
          search: filters?.search || '',
          type: filters?.type || '',
          from: filters?.deletedFrom || '',
          to: filters?.deletedTo || '',
          offset: Number(cursor) || 0,
        })
      : await (async () => {
          const params = new URLSearchParams();
          if (filters) {
            params.set('limit', String(PAGE_SIZE));
            if (filters.type) params.set('type', filters.type);
            if (filters.paymentMode) params.set('paymentMode', filters.paymentMode);
            if (filters.deletedFrom) params.set('deletedFrom', filters.deletedFrom);
            if (filters.deletedTo) params.set('deletedTo', filters.deletedTo);
            if (filters.window) params.set('window', filters.window);
            if (filters.sort) params.set('sort', filters.sort);
            if (filters.search?.trim()) params.set('search', filters.search.trim());
          }
          if (cursor) params.set('cursor', cursor);
          const suffix = params.toString();
          const response = await fetch(`${API_BASE}/api/transactions/trash${suffix ? `?${suffix}` : ''}`, { credentials: 'include' });
          const parsed = await response.json();
          if (!response.ok || !parsed.success) throw new Error(parsed.message || 'Could not load recently deleted records.');
          return parsed;
        })();
    if (generation !== trashFetchGeneration.current) return body;
    setDeletedRecords((current) => append ? [...current, ...body.records] : body.records);
    setTrashTotalCount(Number(body.totalCount) || 0);
    setTrashSnapshotUserId(authUserId);
    setTrashCursor(body.nextCursor || null);
    setTrashHasMore(Boolean(body.nextCursor));
    return body;
  };
  const openTrash = async () => {
    setTrashLoading(true);
    setTrashError('');
    try {
      await loadTrash({});
    } catch (error) {
      setTrashError(error.message);
    } finally {
      setTrashLoading(false);
    }
  };
  const refreshTrashPage = async (filters) => {
    setTrashLoading(true);
    setTrashError('');
    try {
      await loadTrash(filters);
    } catch (error) {
      setTrashError(error.message);
    } finally {
      setTrashLoading(false);
    }
  };
  const loadMoreTrashPage = async (filters, cursor) => {
    if (!isAuthenticated || !remoteMode || !cursor || trashLoading) return false;
    setTrashLoading(true);
    setTrashError('');
    try {
      await loadTrash(filters, cursor, true);
      return true;
    } catch (error) {
      setTrashError(error.message);
      return false;
    } finally {
      setTrashLoading(false);
    }
  };
  const showTrash = () => {
    if (!isAuthenticated) return;
    requestNavigationScrollReset();
    updateLocation('trash');
    setPage('trash');
    setSearchOpen(false);
    setSearch('');
    setFabOpen(false);
    setTrashError('');
  };
  const restoreDeleted = async (record, idempotencyKey = makeId()) => {
    requireAuthenticated();
    let restoredRecord = { ...record, deletedAt: null, expiresAt: null };
    if (remoteMode) {
      const body = await runRemoteMutation({
        url: `${API_BASE}/api/transactions/${encodeURIComponent(record.id)}/restore`,
        label: 'Restoring transaction',
        idempotencyKey,
        execute: SUPABASE_ENABLED
          ? () => restoreSupabaseTransaction(authUserId, record.id)
          : undefined,
        init: { method: 'POST' },
        retry: () => restoreDeleted(record, idempotencyKey),
      });
      restoredRecord = normalizeApiRecord(body.record);
      applyTransactionEventToLedgerCache(authUserId, 'restored', body.record, body.record.id);
      setRecords((current) => [restoredRecord, ...current.filter((item) => item.id !== record.id)]);
      setCachedAccountRecords((current) => Array.isArray(current)
        ? [restoredRecord, ...current.filter((item) => item.id !== record.id)]
        : current);
      setRemoteSummary((summary) => summary ? {
        ...summary,
        [record.type]: Number(summary[record.type] || 0) + (['collect', 'pay'].includes(record.type) ? record.remainingAmount ?? record.amount : record.amount),
      } : summary);
      setRemoteStats((stats) => stats ? {
        ...stats,
        totalCount: Number(stats.totalCount || 0) + 1,
        pendingCounts: record.status === 'pending'
          ? { ...stats.pendingCounts, [record.type]: Number(stats.pendingCounts?.[record.type] || 0) + 1 }
          : stats.pendingCounts,
      } : stats);
    } else {
      setRecords((current) => [restoredRecord, ...current]);
    }
    setDeletedRecords((current) => current.filter((item) => item.id !== record.id));
    triggerHomeCoinFlow(record.type, 'incoming');
    setTrashTotalCount((count) => Math.max(0, count - 1));
    setLastDeleted((current) => {
      const batch = Array.isArray(current) ? current : current ? [current] : [];
      const remaining = batch.filter((item) => item.id !== record.id);
      return remaining.length ? remaining : null;
    });
    flashToast('Record restored');
  };
  const permanentlyDelete = async (record, idempotencyKey = makeId()) => {
    requireAuthenticated();
    if (remoteMode) {
      await runRemoteMutation({
        url: `${API_BASE}/api/transactions/${encodeURIComponent(record.id)}/permanent`,
        label: 'Permanently deleting transaction',
        idempotencyKey,
        execute: SUPABASE_ENABLED
          ? () => permanentlyDeleteSupabaseTransaction(authUserId, record.id)
          : undefined,
        init: { method: 'DELETE' },
        retry: () => permanentlyDelete(record, idempotencyKey),
      });
      applyTransactionEventToLedgerCache(authUserId, 'permanently_deleted', null, record.id);
    }
    setDeletedRecords((current) => current.filter((item) => item.id !== record.id));
    setTrashTotalCount((count) => Math.max(0, count - 1));
    setLastDeleted((current) => {
      const batch = Array.isArray(current) ? current : current ? [current] : [];
      const remaining = batch.filter((item) => item.id !== record.id);
      return remaining.length ? remaining : null;
    });
    flashToast('Record permanently deleted');
    void playDeleteSound();
  };
  const updateProfile = async (details, idempotencyKey = makeId()) => {
    requireAuthenticated();
    const body = await runRemoteMutation({
      url: `${API_BASE}/api/auth/profile`,
      label: 'Saving profile',
      idempotencyKey,
      execute: SUPABASE_ENABLED
        ? () => updateSupabaseProfile(authUserId, details)
        : undefined,
      init: {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(details),
      },
      retry: () => updateProfile(details, idempotencyKey),
    });
    setAuthUser(body.user);
    if (!cacheAuthenticatedUser(body.user)) setApiError('Profile updated, but this browser could not save the profile cache.');
    flashToast('Profile updated');
  };
  const openFullCsvExport = async () => {
    requireAuthenticated();
    try {
      setRemoteLoading(true);
      setCsvExportRecords(remoteMode ? await fetchAllRemoteRecords() : records);
      setAccountCsvOpen(true);
    } catch (error) {
      setApiError(error.message);
    } finally {
      setRemoteLoading(false);
    }
  };
  const importLocalBackup = (backup) => {
    requireAuthenticated();
    if (remoteMode) throw new Error('Switch to local mode to import a backup. Cloud account imports are not enabled.');
    const incomingRecords = backup.records;
    const incomingReminders = backup.reminders || [];
    if (!Array.isArray(incomingRecords) || !Array.isArray(incomingReminders)) {
      throw new Error('This backup must contain records and reminders arrays.');
    }
    if (incomingRecords.some((record) =>
      !record || !Object.keys(MODULES).includes(record.type) || typeof record.name !== 'string' ||
      !Number.isFinite(Number(record.amount)) || Number(record.amount) <= 0 ||
      typeof record.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(record.date))) {
      throw new Error('The backup contains a transaction with invalid type, name, amount, or date.');
    }
    setRecords((current) => [...new Map([...current, ...incomingRecords.map((record) => ({
      ...record,
      id: record.id || makeId(),
      createdAt: Number(record.createdAt) || Date.now(),
    }))].map((record) => [record.id, record])).values()]);
    setReminders((current) => [...new Map([...current, ...incomingReminders.map((item) => ({
      ...item,
      id: item.id || makeId(),
    }))].map((item) => [item.id, item])).values()]);
    flashToast('Backup merged into this device');
  };
  const clearLocalData = () => {
    requireAuthenticated();
    const hadTrackerData = records.length > 0 || reminders.length > 0 || deletedRecords.length > 0;
    setRecords([]);
    setReminders([]);
    setDeletedRecords([]);
    setTrashTotalCount(0);
    setTrashCursor(null);
    setTrashHasMore(false);
    removeLocalStorage(STORAGE_KEY);
    removeLocalStorage(INVALID_RECORDS_BACKUP_KEY);
    removeLocalStorage(REMINDERS_KEY);
    removeLocalStorage(TRASH_KEY);
    flashToast('This device’s tracker data cleared');
    if (hadTrackerData) void playDeleteSound();
  };
  const enablePinLock = async (pin) => {
    if (!crypto.subtle) throw new Error('Secure local PIN storage is unavailable in this browser.');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const saltHex = bytesToHex(salt);
    const iterations = 150000;
    const hash = await deriveLocalPinHash(pin, saltHex, iterations);
    if (!writeLocalStorage('money-tracker.pin-lock', JSON.stringify({ salt: saltHex, hash, iterations }))) {
      throw new Error('Could not save the local PIN in browser storage.');
    }
    setPinLockEnabled(true);
    flashToast('Five-minute screen lock enabled');
  };
  const disablePinLock = () => {
    removeLocalStorage('money-tracker.pin-lock');
    setPinLockEnabled(false);
    setAppLocked(false);
    setUnlockPin('');
    setUnlockError('');
  };
  const unlockApp = async (event) => {
    event.preventDefault();
    try {
      const saved = JSON.parse(readLocalStorage('money-tracker.pin-lock') || 'null');
      if (!saved?.salt || !saved?.hash || !Number.isInteger(saved.iterations)) {
        throw new Error('Local PIN is unavailable. Disable it from storage or reload the app.');
      }
      const hash = await deriveLocalPinHash(unlockPin, saved.salt, saved.iterations);
      if (hash !== saved.hash) {
        setUnlockError('That PIN did not match.');
        setUnlockPin('');
        return;
      }
      setAppLocked(false);
      setUnlockPin('');
      setUnlockError('');
    } catch (error) {
      setUnlockError(error.message);
    }
  };
  const startAuthenticatedSession = (body) => {
    const nextUserId = getAuthUserId(body.user);
    writePasswordModeHint(body.user);
    if (authUserId && authUserId !== nextUserId) {
      closeTransactionSync();
      clearPrivateBrowserData(authUserId);
    }
    const ledgerCache = readUserLedgerCache(nextUserId);
    setAuthUser(body.user);
    setVerifiedAuthUserId(nextUserId);
    setRemoteMode(true);
    setIsAuthHydrating(false);
    setRemoteSnapshotUserId(ledgerCache?.userId || '');
    setRecords(ledgerCache?.records || []);
    setRemoteSummary(ledgerCache?.summary || null);
    setRemoteStats(ledgerCache?.stats || null);
    setRemoteCursor(ledgerCache?.cursor || null);
    setRemoteHasMore(Boolean(ledgerCache?.hasMore));
    setCachedAccountRecords(Array.isArray(ledgerCache?.accountRecords) ? ledgerCache.accountRecords : null);
    setDeletedRecords([]);
    setReminders(readUserReminders(nextUserId));
    setTrashTotalCount(0);
    setTrashSnapshotUserId('');
    setAuthPromptOpen(false);
    setApiError(cacheAuthenticatedUser(body.user) ? '' : 'Signed in, but this browser could not save the profile cache.');
    setPage('account');
    updateLocation('account');
    requestNavigationScrollReset();
  };
  const signIn = async ({ email, password }, onVerified) => {
    const body = SUPABASE_ENABLED
      ? await signInWithSupabase({ email, password })
      : await postAuth('login', { email, password });
    await onVerified?.();
    startAuthenticatedSession(body);
  };
  const sendOtp = (email, purpose) => SUPABASE_ENABLED
    ? sendSupabaseOtp(email)
    : postAuth('send-otp', { email, purpose });
  const verifyOtp = (email, otp, purpose) => SUPABASE_ENABLED
    ? verifySupabaseOtp(email, otp)
    : postAuth('verify-otp', { email, otp, purpose });
  const sendEmailChangeOtp = (email) => {
    requireAuthenticated();
    return postAuth('change-email/send-otp', { email });
  };
  const verifyEmailChangeOtp = (email, otp) => {
    requireAuthenticated();
    return postAuth('change-email/verify-otp', { email, otp });
  };
  const changeEmail = async (email, verificationToken) => {
    requireAuthenticated();
    const body = await postAuth('change-email', { email, verificationToken });
    setAuthUser(body.user);
    writePasswordModeHint(body.user);
    if (!cacheAuthenticatedUser(body.user)) setApiError('Email updated, but this browser could not save the profile cache.');
    flashToast('Sign-in email updated');
  };
  const signUp = async (details, onVerified) => {
    const body = SUPABASE_ENABLED
      ? await completeSupabaseAuthProfile(details)
      : await postAuth('register', details);
    await onVerified?.();
    startAuthenticatedSession(body);
  };
  const resetPassword = async (details, onVerified) => {
    const body = SUPABASE_ENABLED
      ? await completeSupabaseAuthProfile(details)
      : await postAuth('reset-password', details);
    await onVerified?.();
    startAuthenticatedSession(body);
  };
  const signOut = async () => {
    closeTransactionSync();
    setIsAuthHydrating(true);
    try {
      if (SUPABASE_ENABLED) {
        await signOutSupabase();
      } else {
        const response = await fetch(`${API_BASE}/api/auth/logout`, { method: 'POST', credentials: 'include' });
        const body = await response.json().catch(() => ({}));
        if (!response.ok && response.status !== 401) {
          throw new Error(body.message || 'Could not end the cloud session. Please try again.');
        }
      }
    } catch (error) {
      setIsAuthHydrating(false);
      setRemoteSyncVersion((version) => version + 1);
      throw error;
    }
    clearPrivateAppState(authUserId);
    flashToast('Signed out successfully');
  };
  const requestSignOut = () => setConfirmation({
    title: 'Sign out of this account?',
    message: 'Your account data remains saved. This device will return to the sign-in screen.',
    confirmLabel: 'Sign out',
    onConfirm: signOut,
  });

  const renderAccountPage = (compactAuth = false) => <AccountPage
    key={`${compactAuth ? 'inline' : 'account'}-${isAuthenticated ? authUserId : 'guest'}`}
    compactAuth={compactAuth}
    user={isAuthenticated ? authUser : null}
    apiError={apiError}
    records={displayRecords}
    reminders={displayReminders}
    deletedRecords={displayDeletedRecords}
    cachedAccountRecords={isAuthenticated ? cachedAccountRecords : null}
    remoteStats={isAuthenticated && hasCurrentRemoteSnapshot ? remoteStats : null}
    remoteSummary={isAuthenticated && hasCurrentRemoteSnapshot ? remoteSummary : null}
    remoteMode={isAuthenticated}
    remoteLoading={isAuthenticated && (remoteLoading || homeDataLoading)}
    isAuthHydrating={isAuthHydrating}
    lastSync={isAuthenticated ? lastSync : ''}
    preferences={preferences}
    onPreferencesChange={setPreferences}
    onLoadAccountRecords={() => isAuthenticated ? fetchAllRemoteRecords() : Promise.resolve([])}
    lowPower3D={lowPower3D}
    onLowPower3DChange={setLowPower3D}
    reducedMotion3D={reducedMotion3D}
    onReducedMotion3DChange={setReducedMotion3D}
    systemReducedMotion={Boolean(systemReducedMotion)}
    pinLockEnabled={pinLockEnabled}
    onEnablePinLock={enablePinLock}
    onDisablePinLock={disablePinLock}
    onRequestConfirm={setConfirmation}
    onRequestSignOut={requestSignOut}
    onLockNow={() => setAppLocked(true)}
    onBackToTracker={() => compactAuth ? setAuthPromptOpen(false) : navigate('home')}
    onSignIn={signIn}
    onSignUp={signUp}
    onSendOtp={sendOtp}
    onVerifyOtp={verifyOtp}
    onResetPassword={resetPassword}
    onUpdateProfile={updateProfile}
    onSendEmailChangeOtp={sendEmailChangeOtp}
    onVerifyEmailChangeOtp={verifyEmailChangeOtp}
    onChangeEmail={changeEmail}
    onForceSync={forceSync}
    onExportCsv={openFullCsvExport}
    onExportJson={exportJsonBackup}
    onImportBackup={importLocalBackup}
    onOpenTrash={openTrash}
    onLoadMoreTrash={loadMoreTrashPage}
    trashCursor={trashCursor}
    trashHasMore={trashHasMore}
    trashTotalCount={isAuthenticated ? trashTotalCount : 0}
    trashLoading={isAuthenticated && trashLoading}
    trashError={isAuthenticated ? trashError : ''}
    onRestoreDeleted={restoreDeleted}
    onPermanentlyDelete={permanentlyDelete}
    silent={silent}
    onSilentChange={(value) => { setSilent(value); writeLocalStorage('money-tracker.silent', String(value)); }}
    soundPreferences={soundPreferences}
    onSoundPreferencesChange={setSoundPreferences}
    hapticsEnabled={hapticsEnabled}
    onHapticsChange={(value) => { setHapticsEnabled(value); writeLocalStorage(HAPTICS_KEY, String(value)); }}
    onClear={clearLocalData}
  />;
  const renderAuthGate = (message) => <section className="auth-data-gate" aria-label="Sign in required">
    <div className="auth-data-gate-message"><LockKeyhole size={18} /><div><b>Sign in required</b><p>{message}</p></div></div>
    {isAuthHydrating || privacyClearing
      ? <div className="account-auth-loading" role="status"><LoaderCircle className="inline-spinner" size={22} />Restoring your account session…</div>
      : renderAccountPage(true)}
  </section>;
  const openEntryForm = (type) => {
    if (!isAuthenticated) {
      setFabOpen(false);
      setAuthPromptOpen(true);
      return;
    }
    setFormType(type);
    setFabOpen(false);
  };
  const homeRefreshActive = refreshing || remoteLoading || (homeDataLoading && !apiError);
  const totalsCards = (
    <div className="kpi-grid">
      {Object.entries(MODULES).map(([type, meta]) => (
        <div key={type} data-kpi-type={type} className={`kpi-card ${activeModule === type ? 'active' : ''}`} style={{ '--module': meta.color }}>
          <span className="kpi-glow" aria-hidden="true" />
          <motion.button
            whileTap={{ scale: 0.97 }}
            className="kpi-card-main"
            type="button"
            aria-pressed={activeModule === type}
            disabled={homeDataLoading}
            onClick={() => setActiveModule((current) => current === type ? '' : type)}
          >
            <span className="kpi-top"><span>{meta.label}</span>{activeModule !== type && <b><IconFor type={type} /></b>}</span>
            {homeDataLoading
              ? <span className="home-skeleton-value home-skeleton-shimmer" aria-hidden="true" />
              : <AnimatedCurrency value={totals[type]} reducedMotion={motionIsReduced} animateChanges={!remoteMode} />}
          </motion.button>
          {activeModule === type && <button className="kpi-clear" type="button" aria-label={`Clear ${meta.short} filter`} onClick={() => setActiveModule('')}><X size={15} /></button>}
        </div>
      ))}
    </div>
  );
  const renderTransactionFilterPanel = () => (
    <div className="filter-panel">
      {searchOpen && <label className="search-field">
        <Search size={17} aria-hidden="true" />
        <input id="global-search" ref={searchInputRef} className="search-input" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, phone, note…" aria-label="Search transactions" />
        {search && <button type="button" className="search-clear" onClick={() => { setSearch(''); searchInputRef.current?.focus(); }} aria-label="Clear search"><X size={18} /></button>}
      </label>}
      <div className="filter-grid">
        <div className="filter-control"><SciFiSelect label="Transaction type" tone={MODULES[activeModule]?.color} value={activeModule} onChange={setActiveModule} options={[
          { value: '', label: 'All Transactions' }, { value: 'income', label: 'Earnings' }, { value: 'expenditure', label: 'Expenditure' }, { value: 'collect', label: 'To Collect' }, { value: 'pay', label: 'To Pay' },
        ]} /></div>
        <div className="filter-control"><SciFiSelect label="Payment status" emptyLabel="Payment status" value={statusFilter} onChange={setStatusFilter} options={[
          { value: '', label: 'All Status' }, { value: 'pending', label: 'Pending' }, { value: 'settled', label: 'Settled / Completed' }, { value: 'overdue', label: 'Overdue' },
        ]} /></div>
        <div className="filter-control"><SciFiSelect label="Sort" displayPrefix="↑↓" value={sortBy} onChange={setSortBy} options={[
          { value: 'newest', label: 'Latest' }, { value: 'oldest', label: 'Oldest First' }, { value: 'amount-high', label: 'Amount: High → Low' }, { value: 'amount-low', label: 'Amount: Low → High' }, { value: 'name', label: 'Name: A → Z' },
        ]} /></div>
        <div className="filter-control"><SciFiSelect label="Payment mode" emptyLabel="Payment mode" value={paymentModeFilter} onChange={setPaymentModeFilter} options={[
          { value: '', label: 'All Modes' }, { value: 'UPI', label: 'UPI' }, { value: 'Cash', label: 'Cash' }, { value: 'Cheque', label: 'Cheque' },
        ]} /></div>
        <div className="filter-control"><DatePicker displayPrefix="From" label="From Date" tone={MODULES[activeModule]?.color} value={range.from} max={range.to || undefined} onChange={(value) => updateDateRange('from', value)} /></div>
        <div className="filter-control"><DatePicker displayPrefix="To" label="To Date" tone={MODULES[activeModule]?.color} value={range.to} min={range.from || undefined} onChange={(value) => updateDateRange('to', value)} /></div>
      </div>
      <div className="filter-actions">
        {hasActiveFilters && <button type="button" className="reset-filters" onClick={resetFilters}><RotateCcw size={14} />Reset filters</button>}
        <button type="button" className="icon-button" onClick={() => setCsvOpen(true)} aria-label="Download filtered transactions as CSV"><Download size={18} /><span>Download CSV</span></button>
      </div>
    </div>
  );
  const binCount = isAuthenticated && trashSnapshotUserId === authUserId
    ? trashTotalCount : 0;
  const handleAmbientPointer = (event) => {
    if (motionIsReduced || event.pointerType !== 'mouse') return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - bounds.left) / bounds.width - 0.5) * 22;
    const y = ((event.clientY - bounds.top) / bounds.height - 0.5) * 22;
    event.currentTarget.style.setProperty('--pointer-x', `${x}px`);
    event.currentTarget.style.setProperty('--pointer-y', `${y}px`);
  };
  const stageMotion = motionIsReduced
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : {
      initial: { opacity: 0, rotateY: 9, z: -70, scale: 0.975 },
      animate: { opacity: 1, rotateY: 0, z: 0, scale: 1 },
      exit: { opacity: 0, rotateY: -8, z: -65, scale: 0.98 },
    };

  return (
    <div className={`money-app ${page === 'account' ? 'account-page-active' : ''} ${page === 'account' && !isAuthenticated ? 'auth-page-active' : ''} ${motionIsReduced ? 'motion-reduced' : ''}`} onPointerMove={handleAmbientPointer} onClick={(event) => {
      if (fabOpen && !event.target.closest('.fab-wrap') && !event.target.closest('.transaction-sheet')) setFabOpen(false);
    }}>
      <div className={`ambient-backdrop ${motionIsReduced ? 'ambient-reduced' : ''}`} data-tone={ambientTone} aria-hidden="true" />
      {appLocked && <div className="pin-lock-overlay"><form onSubmit={unlockApp}><div className="identity-avatar"><span>🔐</span><small>LOCKED</small></div><span className="auth-kicker">PAISAFLOW PRIVACY LOCK</span><h1>Welcome back</h1><p>Enter your local PIN to continue.</p><input type="password" inputMode="numeric" autoComplete="current-password" value={unlockPin} onChange={(event) => setUnlockPin(event.target.value.replace(/\D/g, '').slice(0, 6))} minLength={6} maxLength={6} required aria-label="Local PIN" />{unlockError && <p className="form-error" role="alert">{unlockError}</p>}<button className="save-button" type="submit" disabled={unlockPin.length !== 6}>Unlock PaisaFlow</button></form></div>}
      <header className={`top-status ${page === 'home' ? 'home-status' : ''}`}>
        {page === 'account' && isAuthenticated
          ? <div className="account-top-status"><span><i className="status-dot" />Account <b>• {authUser.name || 'Signed in'}</b></span></div>
          : page !== 'home' && page !== 'account' && isAuthenticated && <div><span className="status-dot" /> Cloud Sync <b>• {authUser?.name || 'Connected'}</b></div>}
        <span className="top-date-pill" aria-label={`Today, ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`}><CalendarDays size={13} aria-hidden="true" />{new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
      </header>

      <AnimatePresence>
        {mutationStatus && <motion.div
          key={`${mutationStatus.state}-${mutationStatus.label}`}
          className={`mutation-status ${mutationStatus.state}`}
          role={mutationStatus.state === 'rejected' ? 'alert' : 'status'}
          aria-live={mutationStatus.state === 'rejected' ? 'assertive' : 'polite'}
          initial={{ y: -8, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -8, opacity: 0 }}
        >
          {mutationStatus.state === 'pending'
            ? <LoaderCircle className="mutation-spinner" size={17} aria-hidden="true" />
            : <AlertTriangle size={17} aria-hidden="true" />}
          <span>{mutationStatus.state === 'pending'
            ? `Please wait a few seconds while we confirm ${mutationStatus.label.toLowerCase()} on the server…`
            : mutationStatus.message}</span>
          {mutationStatus.state === 'rejected' && mutationStatus.retry && <button
            type="button"
            className="mutation-retry"
            onClick={() => {
              const retry = mutationStatus.retry;
              setMutationStatus(null);
              void Promise.resolve(retry()).catch(() => {});
            }}
          >Retry</button>}
          {mutationStatus.state === 'rejected' && <button
            type="button"
            className="mutation-dismiss"
            aria-label="Dismiss operation status"
            onClick={() => setMutationStatus(null)}
          ><X size={15} /></button>}
        </motion.div>}
      </AnimatePresence>

      <main className="app-main" ref={mainScrollRef}>
        {apiError && <div className="api-error" role="status"><span>{apiError}</span><button onClick={() => setApiError('')} aria-label="Dismiss error"><X size={15} /></button></div>}
        <AnimatePresence mode="wait">
          {page === 'home' && (
            <motion.section key="home" className="page route-stage" aria-busy={homeDataLoading} {...stageMotion} transition={{ type: 'spring', stiffness: 190, damping: 24 }}>
              {totalsCards}
              {homeDataLoading
                ? <><div className="home-skeleton-count home-skeleton-shimmer" aria-hidden="true" /><HomeFeedSkeleton /></>
                : isAuthenticated
                  ? <>
                    {renderTransactionFilterPanel()}
                    <div className="feed-heading">
                      <div><span>Activity</span><h1>{activeModule ? MODULES[activeModule].label : 'All Transactions'}</h1></div>
                      <div className="feed-count-actions">
                        <b>{filtered.length} {filtered.length === 1 ? 'record' : 'records'}</b>
                        <RecordRefreshButton refreshing={homeRefreshActive} onRefresh={refreshCurrentView} />
                      </div>
                    </div>
                    <TransactionList records={filtered} onOpen={openPerson} onDelete={deleteRecord} onBulkDelete={bulkDeleteRecords} onRequestConfirm={setConfirmation} onSettled={setSettlementRecord} reducedMotion={motionIsReduced} flippingRecordId={flippingRecordId} emptyType={activeModule} hasMore={remoteMode && remoteHasMore} loading={remoteLoading} onLoadMore={loadMore} resetKey={transactionResetKey} />
                  </>
                  : renderAuthGate('Sign in or create an account to see your personal balances and transactions.')}
            </motion.section>
          )}

          {page === 'person' && (
            <motion.section key="person" className="page route-stage" {...stageMotion} transition={{ type: 'spring', stiffness: 190, damping: 24 }}>
              <button className="back-button" onClick={() => navigate('home')}>← Back</button>
              {isAuthenticated
                ? <PersonLedger records={filtered} person={selectedPerson?.name || ''} onDelete={deleteRecord} onBulkDelete={bulkDeleteRecords} onRequestConfirm={setConfirmation} onSettled={setSettlementRecord} reducedMotion={motionIsReduced} flippingRecordId={flippingRecordId} refreshing={refreshing || (remoteMode && remoteLoading)} onRefresh={refreshCurrentView} hasMore={remoteMode && remoteHasMore} loading={remoteLoading} onLoadMore={loadMore} resetKey={transactionResetKey} />
                : renderAuthGate('Sign in to view this person’s ledger or manage their transactions.')}
            </motion.section>
          )}

          {page === 'reminder' && (
            <motion.section key="reminder" className="page route-stage" {...stageMotion} transition={{ type: 'spring', stiffness: 190, damping: 24 }}>
              {isAuthenticated
                ? <>
                  <div className="page-title"><div><span>Scheduled alerts</span><h1>Reminders</h1></div><button className="circle-add" onClick={() => openEntryForm('reminder')}><Plus /></button></div>
                  <ReminderPage records={displayRecords} reminders={displayReminders} hasMore={remoteMode && remoteHasMore} loading={remoteLoading} onLoadMore={loadMore} resetKey={transactionResetKey} />
                </>
                : renderAuthGate('Sign in to view or manage your personal reminders.')}
            </motion.section>
          )}

          {page === 'history' && (
            <motion.section key="history" className="page route-stage" {...stageMotion} transition={{ type: 'spring', stiffness: 190, damping: 24 }}>
              <div className="page-title history-page-title">
                <div><span>Complete ledger</span><h1>History</h1></div>
                {isAuthenticated && <div className="history-page-actions">
                  <button type="button" className="bin-entry-button" onClick={showTrash} aria-label={`Open Bin, ${binCount} deleted records`}>
                    <Trash2 size={17} /><span>Bin</span><b>{binCount}</b>
                  </button>
                  <button type="button" className="icon-button" onClick={() => { if (searchOpen) setSearch(''); setSearchOpen(!searchOpen); }} aria-label={searchOpen ? 'Close History search' : 'Search History'}><Search size={17} /></button>
                </div>}
              </div>
              {isAuthenticated
                ? <>
                  {renderTransactionFilterPanel()}
                  <div className="feed-heading">
                    <div><span>Activity</span><h1>{activeModule ? MODULES[activeModule].label : 'All Transactions'}</h1></div>
                    <div className="feed-count-actions">
                      <b>{filtered.length} {filtered.length === 1 ? 'record' : 'records'}</b>
                      <RecordRefreshButton refreshing={refreshing || (remoteMode && remoteLoading)} onRefresh={refreshCurrentView} />
                    </div>
                  </div>
                  <TransactionList records={filtered} onOpen={openPerson} onDelete={deleteRecord} onBulkDelete={bulkDeleteRecords} onRequestConfirm={setConfirmation} onSettled={setSettlementRecord} reducedMotion={motionIsReduced} flippingRecordId={flippingRecordId} hasMore={remoteMode && remoteHasMore} loading={remoteLoading} onLoadMore={loadMore} resetKey={transactionResetKey} />
                </>
                : renderAuthGate('Sign in to view your history, search records, or export personal data.')}
            </motion.section>
          )}

          {page === 'trash' && (
            <motion.section key="trash" className="page route-stage" {...stageMotion} transition={{ type: 'spring', stiffness: 190, damping: 24 }}>
              <button className="back-button" onClick={() => navigate('history')}>← Back to History</button>
              {isAuthenticated ? <TrashBinPage
                records={displayDeletedRecords}
                refreshKey={remoteSyncVersion}
                remoteMode={remoteMode}
                loading={trashLoading}
                error={trashError}
                cursor={trashCursor}
                hasMore={trashHasMore}
                totalCount={trashTotalCount}
                onRefresh={refreshTrashPage}
                onLoadMore={loadMoreTrashPage}
                onRestore={restoreDeleted}
                onPermanentlyDelete={permanentlyDelete}
                onRequestConfirm={setConfirmation}
              /> : renderAuthGate('Sign in to view, restore, or permanently delete records in your Bin.')}
            </motion.section>
          )}

          {page === 'account' && (
            <motion.section key="account" className="page route-stage" {...stageMotion} transition={{ type: 'spring', stiffness: 190, damping: 24 }}>
              {isAuthHydrating || privacyClearing
                ? <div className="account-auth-loading" role="status"><LoaderCircle className="inline-spinner" size={22} />Restoring your account session…</div>
                : renderAccountPage()}
            </motion.section>
          )}
        </AnimatePresence>
      </main>

      {homeCoinFlows.map((flow) => createPortal(
        <div key={flow.id} className={`home-coin-flow ${flow.direction}`} style={{ '--module': MODULES[flow.type].color }} aria-hidden="true">
          {flow.coins.map((coin, index) => {
            const dx = coin.dx;
            const dy = coin.dy;
            return <i
              key={`${flow.id}-${index}`}
              style={{
                left: coin.left,
                top: coin.top,
                '--flow-dx': `${dx}px`,
                '--flow-dy': `${dy}px`,
                '--flow-mid-x': `${dx * 0.52}px`,
                '--flow-mid-y': `${dy * 0.52 - 48}px`,
                '--flow-spin': `${480 + index * 37}deg`,
                '--flow-delay': `${index * 24}ms`,
              }}
            >₹</i>;
          })}
        </div>,
        document.body,
        flow.id
      ))}
      {effect && !motionIsReduced && !effect.kind && ['income', 'expenditure'].includes(effect.type) && (
        <Suspense fallback={null}>
          <CelebrationOverlay
            key={effect.id}
            type={effect.type}
            onComplete={() => setEffect((current) => current?.id === effect.id ? null : current)}
          />
        </Suspense>
      )}
      <AnimatePresence>
        {effect && (motionIsReduced || effect.kind || !['income', 'expenditure'].includes(effect.type)) && <motion.div
          key={effect.id}
          className={`submission-effect ${effect.type} ${effect.kind || ''}`}
          style={{ '--module': MODULES[effect.type].color }}
          initial={motionIsReduced ? { opacity: 0 } : { opacity: 0, scale: 0.2, rotateX: 65, z: -80 }}
          animate={{ opacity: 1 }}
          exit={motionIsReduced ? { opacity: 0 } : { opacity: 0, scale: 1.65, rotateY: 170, z: 90 }}
        >
          {(effect.type === 'income' || (effect.kind === 'settlement' && effect.type === 'collect')) && Array.from({ length: 14 }, (_, index) => <i key={index} style={{ '--i': index }}>₹</i>)}
          {(effect.type !== 'income' || effect.kind === 'settlement') && <i className="energy-core" />}
        </motion.div>}
      </AnimatePresence>

      {createPortal(<>
        <div className={`fab-wrap ${dockShouldYield ? 'dock-obscured' : ''}`} ref={fabWrapRef}>
          <AnimatePresence>
            {fabOpen && (
              <motion.div id="add-transaction-menu" className={`fab-menu ${motionIsReduced ? 'motion-reduced-menu' : ''}`} role="group" aria-label="Choose transaction type" initial={motionIsReduced ? { opacity: 0 } : { opacity: 0, rotateX: -26, y: 16, z: -16 }} animate={motionIsReduced ? { opacity: 1 } : { opacity: 1, rotateX: 0, y: 0, z: 0 }} exit={motionIsReduced ? { opacity: 0, transition: { duration: 0.08 } } : { opacity: 0, rotateX: -18, y: 12, z: -12, transition: { duration: 0.12, ease: 'easeOut' } }} transition={motionIsReduced ? { duration: 0.08 } : { type: 'spring', stiffness: 280, damping: 24 }}>
                {Object.entries(MODULES).map(([type, meta], index) => {
                  const ActionIcon = ACTION_ICONS[type];
                  return <motion.button type="button" key={type} style={{ '--module': meta.color }} initial={motionIsReduced ? { opacity: 0 } : { y: 20, opacity: 0, scale: 0.78, rotateX: -28, z: -16 }} animate={motionIsReduced ? { opacity: 1 } : { y: 0, opacity: 1, scale: 1, rotateX: 0, z: 0 }} exit={motionIsReduced ? { opacity: 0, transition: { duration: 0.08 } } : { y: 12, opacity: 0, scale: 0.84, transition: { duration: 0.1, ease: 'easeOut' } }} transition={motionIsReduced ? { duration: 0.08 } : { delay: index * 0.045, type: 'spring', stiffness: 360, damping: 22 }} onClick={() => openEntryForm(type)}>
                    <i><ActionIcon size={16} aria-hidden="true" /></i><span>{meta.short}</span>
                  </motion.button>;
                })}
              </motion.div>
            )}
          </AnimatePresence>
          <motion.button type="button" className={`fab ${fabOpen ? 'open' : ''}`} whileTap={motionIsReduced ? undefined : { scale: 0.88, rotateZ: 12 }} animate={{ rotate: fabOpen && !motionIsReduced ? 45 : 0 }} transition={motionIsReduced ? { duration: 0 } : { type: 'spring', stiffness: 320, damping: 20 }} onClick={() => {
            if (!isAuthenticated) {
              setFabOpen(false);
              setAuthPromptOpen(true);
              return;
            }
            setFabOpen((open) => !open);
          }} aria-label={fabOpen ? 'Close add menu' : 'Add transaction'} aria-expanded={fabOpen} aria-controls="add-transaction-menu"><Plus /></motion.button>
        </div>

        <nav className={`bottom-nav ${dockShouldYield ? 'dock-obscured' : ''} ${motionIsReduced ? 'motion-reduced-dock' : ''}`} aria-label="Primary navigation">
          {[
            ['home', 'Home', Home], ['search', 'Search', Search], ['reminder', 'Reminder', Bell], ['history', 'History', History], ['account', 'Account', CircleUserRound],
          ].map(([key, label, Icon]) => {
            const active = key === 'search'
              ? page === 'home' && searchOpen
              : key === 'history'
                ? (page === 'history' || page === 'trash')
                : page === key && !searchOpen;
            const onClick = key === 'home' ? showHome : key === 'search' ? showSearch : () => navigate(key);
            return <button type="button" key={key} className={active ? 'active' : ''} aria-label={label} aria-current={active ? 'page' : undefined} onClick={onClick}>
              <Icon size={21} /><span>{label}</span>{key === 'reminder' && <i className="notify-dot" />}
            </button>;
          })}
        </nav>
      </>, document.body)}

      <AnimatePresence>
        {authPromptOpen && <motion.div
          className="auth-prompt-backdrop"
          role="presentation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={(event) => { if (event.target === event.currentTarget) setAuthPromptOpen(false); }}
        >
          <motion.section
            className="auth-prompt-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Sign in required to manage transactions"
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            onClick={(event) => event.stopPropagation()}
          >
            <button type="button" className="auth-prompt-close" aria-label="Close sign-in prompt" onClick={() => setAuthPromptOpen(false)}><X size={18} /></button>
            {renderAuthGate('Sign in or create an account before adding or managing transactions.')}
          </motion.section>
        </motion.div>}
        {formType && <TransactionForm key={`transaction-form-${formType}`} type={formType} defaultPaymentMode={preferences.paymentMode || 'UPI'} onClose={() => setFormType('')} onSave={saveRecord} records={displayRecords} remoteHasMore={remoteMode && remoteHasMore} remoteLoading={remoteLoading} onLoadMore={loadMore} resetKey={transactionResetKey} onReminderSave={(reminder) => {
          requireAuthenticated();
          setReminders((current) => [{ ...reminder, id: makeId() }, ...current]);
          setFormType('');
          flashToast('Reminder added');
        }} />}
        {settlementRecord && <SettlementForm key={`settlement-${settlementRecord.id}`} record={settlementRecord} onClose={() => setSettlementRecord(null)} onSave={(settlement) => settleRecord(settlementRecord, settlement)} />}
        {csvOpen && <CsvModal key="filtered-csv" records={filtered} onClose={() => setCsvOpen(false)} />}
        {accountCsvOpen && <CsvModal key="account-csv" records={csvExportRecords} showTypeSelection onClose={() => setAccountCsvOpen(false)} />}
        {confirmation && <ConfirmationModal confirmation={confirmation} onCancel={() => setConfirmation(null)} onConfirm={confirmPendingAction} />}
        {toast && <motion.div key="tracker-toast" className="toast" style={{ '--module': MODULES[toastModule]?.color || '#10B981' }} initial={{ y: -8, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -8, opacity: 0 }}><span className="toast-message">{toast}</span>{lastDeleted && <button onClick={undoLastDelete}>Undo</button>}</motion.div>}
      </AnimatePresence>
    </div>
  );
}

function useFilteredSelection(records) {
  const recordIds = records.map((record) => String(record.id));
  const recordKey = recordIds.join('\u0000');
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const previousRecordKey = useRef(recordKey);

  useEffect(() => {
    if (previousRecordKey.current === recordKey) return;
    previousRecordKey.current = recordKey;
    setSelectedIds(new Set());
    setSelectionMode(false);
  }, [recordKey]);

  useEffect(() => {
    if (!selectionMode) return undefined;
    const onOutsidePointer = (event) => {
      if (!(event.target instanceof Element)) return;
      if (!event.target.closest('.multi-select-bar,.transaction-row,.trash-bin-row')) {
        setSelectedIds(new Set());
        setSelectionMode(false);
      }
    };
    const onEscape = (event) => {
      if (event.key === 'Escape') {
        setSelectedIds(new Set());
        setSelectionMode(false);
      }
    };
    document.addEventListener('pointerdown', onOutsidePointer);
    window.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('pointerdown', onOutsidePointer);
      window.removeEventListener('keydown', onEscape);
    };
  }, [selectionMode]);

  const enterSelection = (id) => {
    setSelectionMode(true);
    setSelectedIds((current) => new Set(current).add(String(id)));
  };
  const toggleSelection = (id) => {
    setSelectionMode(true);
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(String(id))) next.delete(String(id));
      else next.add(String(id));
      return next;
    });
  };
  const selectAll = () => {
    const allSelected = recordIds.length > 0 && recordIds.every((id) => selectedIds.has(id));
    setSelectionMode(true);
    setSelectedIds(allSelected ? new Set() : new Set(recordIds));
  };
  const exitSelection = () => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  };
  const allSelected = recordIds.length > 0 && recordIds.every((id) => selectedIds.has(id));
  return { selectionMode, selectedIds, allSelected, recordIds, enterSelection, toggleSelection, selectAll, exitSelection };
}

function SelectionToolbar({ selectedCount, allSelected, onSelectAll, onCancel, children }) {
  return <div className="multi-select-bar" role="toolbar" aria-label="Bulk actions">
    <strong aria-live="polite">{selectedCount} selected</strong>
    <button type="button" className="multi-select-all" role="checkbox" aria-checked={allSelected} onClick={onSelectAll}>
      <span className={`selection-check-box ${allSelected ? 'checked' : ''}`}>{allSelected && <Check size={13} />}</span>
      Select all
    </button>
    <div className="multi-select-actions">{children}</div>
    <button type="button" className="multi-select-cancel" aria-label="Cancel selection" title="Cancel" onClick={onCancel}><X size={17} /></button>
  </div>;
}

function useRowPointerGesture({ enabled, swipeEnabled = false, reducedMotion = false, onLongPress, onSwipe, swipeElementRef }) {
  const gestureRef = useRef(null);
  const suppressClickUntil = useRef(0);
  const resetTimer = useRef(null);

  useEffect(() => () => {
    window.clearTimeout(gestureRef.current?.timer);
    window.clearTimeout(resetTimer.current);
  }, []);

  const resetSwipe = (row, inner) => {
    if (!row || !inner) return;
    inner.style.transition = `translate ${reducedMotion ? 1 : 280}ms cubic-bezier(.2,.8,.2,1)`;
    inner.style.translate = '0px 0px';
    row.style.setProperty('--swipe-progress', '0');
    row.style.setProperty('--swipe-scale', '.72');
    window.clearTimeout(resetTimer.current);
    resetTimer.current = window.setTimeout(() => {
      inner.style.transition = '';
      row.removeAttribute('data-swipe-active');
    }, reducedMotion ? 10 : 300);
  };

  const onPointerDown = (event) => {
    suppressClickUntil.current = 0;
    if (!enabled || event.button !== 0 || !event.isPrimary) return;
    if (event.target instanceof Element && event.target.closest('.row-actions-trigger,.row-delete,.trash-bin-actions,.row-selection-toggle,.trash-selection-toggle')) return;
    const row = event.currentTarget;
    const gesture = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: 0,
      axis: '',
      longPressed: false,
      timer: null,
    };
    gesture.timer = window.setTimeout(() => {
      if (gestureRef.current !== gesture || gesture.axis) return;
      gesture.longPressed = true;
      suppressClickUntil.current = Date.now() + 900;
      onLongPress();
    }, 500);
    gestureRef.current = gesture;
    if (swipeEnabled) row.style.setProperty('--swipe-progress', '0');
  };

  const onPointerMove = (event) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId || gesture.longPressed) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (!gesture.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 10) {
      window.clearTimeout(gesture.timer);
      gesture.axis = Math.abs(dy) > Math.abs(dx) * 1.1 ? 'vertical' : dx > 0 ? 'right' : 'left';
      if (gesture.axis === 'right' && swipeEnabled) {
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Pointer may already have been canceled. */ }
      }
    }
    if (gesture.axis === 'right' && swipeEnabled) {
      const distance = Math.max(0, dx);
      gesture.x = distance;
      const row = event.currentTarget;
      const progress = Math.min(1, distance / Math.max(1, row.clientWidth * 0.65));
      const inner = swipeElementRef.current;
      row.setAttribute('data-swipe-active', 'true');
      row.style.setProperty('--swipe-progress', String(progress));
      row.style.setProperty('--swipe-scale', String(.72 + progress * .38));
      if (inner) {
        inner.style.transition = 'none';
        inner.style.translate = `${distance}px 0px`;
      }
      event.preventDefault();
    }
  };

  const onPointerUp = async (event) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    window.clearTimeout(gesture.timer);
    gestureRef.current = null;
    if (gesture.longPressed) return;
    if (gesture.axis === 'left') {
      suppressClickUntil.current = Date.now() + 900;
      return;
    }
    if (gesture.axis !== 'right' || !swipeEnabled) return;

    suppressClickUntil.current = Date.now() + 900;
    const row = event.currentTarget;
    const inner = swipeElementRef.current;
    if (gesture.x < row.clientWidth * 0.65 || !inner) {
      resetSwipe(row, inner);
      return;
    }

    const targetX = Math.max(window.innerWidth, row.clientWidth) + 32;
    let success = false;
    if (typeof inner.animate === 'function') {
      const animation = inner.animate(
        [{ translate: `${gesture.x}px 0px` }, { translate: `${targetX}px 0px` }],
        { duration: reducedMotion ? 1 : 260, easing: 'cubic-bezier(.45,0,1,1)', fill: 'forwards' },
      );
      const animationFinished = await animation.finished.then(() => true, () => false);
      if (!animationFinished || !row.isConnected) {
        animation.cancel();
        return;
      }
      success = Boolean(await onSwipe());
      if (!success) animation.cancel();
    } else {
      inner.style.transition = `translate ${reducedMotion ? 1 : 260}ms ease-in`;
      inner.style.translate = `${targetX}px 0px`;
      await new Promise((resolve) => window.setTimeout(resolve, reducedMotion ? 1 : 260));
      success = Boolean(await onSwipe());
    }
    if (!success) resetSwipe(row, inner);
  };

  const onPointerCancel = (event) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    window.clearTimeout(gesture.timer);
    gestureRef.current = null;
    if (gesture.axis === 'right') resetSwipe(event.currentTarget, swipeElementRef.current);
  };

  const onClickCapture = (event) => {
    if (Date.now() < suppressClickUntil.current) {
      suppressClickUntil.current = 0;
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const onContextMenu = (event) => {
    if (enabled) event.preventDefault();
  };

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onClickCapture, onContextMenu };
}

function TransactionList({
  records, onOpen, onDelete, onBulkDelete, onRequestConfirm, onSettled, reducedMotion = false,
  flippingRecordId, emptyType = '', hasMore = false, loading = false, onLoadMore, resetKey,
}) {
  const pagination = usePaginatedList(records, { pageSize: PAGE_SIZE, hasMore, loading, onLoadMore, resetKey });
  const selection = useFilteredSelection(records);
  const [bulkBusy, setBulkBusy] = useState(false);
  const runBulkDelete = async (ids) => {
    setBulkBusy(true);
    try {
      const deleted = await onBulkDelete(ids);
      const deletedSet = new Set((deleted || []).map(String));
      if (deletedSet.size) selection.exitSelection();
    } finally {
      setBulkBusy(false);
    }
  };
  if (!pagination.totalCount) return <>
    <div className="empty-state" style={{ '--empty-tone': MODULES[emptyType]?.color || '#00E5FF' }}><div className="empty-orb" aria-hidden="true"><span>₹</span></div><h3>No records found</h3><p>Try another filter or add a transaction.</p></div>
    <PaginationFooter
      visibleCount={0}
      totalCount={hasMore ? null : 0}
      hasMore={pagination.canLoadMore}
      loading={loading}
      onLoadMore={pagination.loadMore}
      pageSize={PAGE_SIZE}
    />
  </>;
  return <>
    {selection.selectionMode && <SelectionToolbar
      selectedCount={selection.selectedIds.size}
      allSelected={selection.allSelected}
      onSelectAll={selection.selectAll}
      onCancel={selection.exitSelection}
    >
      <button type="button" className="bulk-action-button danger" disabled={bulkBusy || !selection.selectedIds.size} onClick={() => runBulkDelete([...selection.selectedIds])}>Delete Selected</button>
      <button type="button" className="bulk-action-button danger" disabled={bulkBusy || !selection.recordIds.length} onClick={() => runBulkDelete(selection.recordIds)}>Delete All Filtered</button>
    </SelectionToolbar>}
    <div className="transaction-list">
      {pagination.items.map((item, index) => {
        const key = item.id ?? item.idempotencyKey ?? item.idempotency_key ?? `${item.name || 'record'}-${item.date || ''}-${item.createdAt || index}`;
        return <SelectableTransactionRow
          key={key}
          item={item}
          index={index}
          onOpen={onOpen}
          onDelete={onDelete}
          onRequestConfirm={onRequestConfirm}
          onSettled={onSettled}
          reducedMotion={reducedMotion}
          flippingRecordId={flippingRecordId}
          selectionMode={selection.selectionMode}
          selected={selection.selectedIds.has(String(item.id))}
          onToggleSelection={() => selection.toggleSelection(item.id)}
          onLongPress={() => selection.enterSelection(item.id)}
        />;
      })}
    </div>
    <PaginationFooter
      visibleCount={pagination.visibleCount}
      totalCount={hasMore ? null : pagination.totalCount}
      hasMore={pagination.canLoadMore}
      loading={loading}
      onLoadMore={pagination.loadMore}
      pageSize={PAGE_SIZE}
    />
  </>;
}

function SelectableTransactionRow({ item, index, onOpen, onDelete, onRequestConfirm, onSettled, reducedMotion, flippingRecordId, selectionMode, selected, onToggleSelection, onLongPress }) {
  const meta = MODULES[item.type];
  const isSettlement = ['collect', 'pay'].includes(item.type);
  const settled = isSettlement && ['settled', 'completed'].includes(item.status);
  const innerRef = useRef(null);
  const requestDelete = () => onRequestConfirm({
    title: 'Delete this transaction?',
    message: `Delete ${item.name || 'this transaction'}? You can undo it for 5 seconds.`,
    confirmLabel: 'Delete transaction',
    onConfirm: () => onDelete(item.id),
  });
  const gesture = useRowPointerGesture({
    enabled: !selectionMode,
    swipeEnabled: !selectionMode,
    reducedMotion,
    onLongPress,
    onSwipe: () => onDelete(item.id),
    swipeElementRef: innerRef,
  });
  const activateRow = () => selectionMode ? onToggleSelection() : onOpen(item);
  return <motion.article
    className={`transaction-row ${flippingRecordId === item.id && !reducedMotion ? 'is-flipping' : ''} ${settled && !reducedMotion ? 'is-settled' : ''}`}
    data-selected={selected ? 'true' : undefined}
    key={item.id ?? item.idempotencyKey ?? item.idempotency_key ?? `${item.name || 'record'}-${item.date || ''}-${item.createdAt || index}`}
    style={{ '--module': meta.color }}
    initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 20, z: -35, rotateX: -13, scale: 0.94 }}
    whileInView={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, z: 0, rotateX: 0, scale: 1 }}
    viewport={{ once: true, amount: 0.15 }}
    transition={{ delay: reducedMotion ? 0 : Math.min(index * 0.018, 0.2), type: 'spring', stiffness: 160, damping: 22 }}
    onClickCapture={gesture.onClickCapture}
    onClick={(event) => { if (selectionMode && !(event.target instanceof Element && event.target.closest('button'))) onToggleSelection(); }}
    onPointerDown={gesture.onPointerDown}
    onPointerMove={gesture.onPointerMove}
    onPointerUp={gesture.onPointerUp}
    onPointerCancel={gesture.onPointerCancel}
    onContextMenu={gesture.onContextMenu}
  >
    {!selectionMode && <div className="swipe-delete-backdrop" aria-hidden="true"><Trash2 size={21} /><span>Move to Bin</span></div>}
    <div className="transaction-inner" ref={innerRef}>
      <div className="transaction-face transaction-face-front">
        <button className="row-main" role={selectionMode ? 'checkbox' : undefined} aria-checked={selectionMode ? selected : undefined} aria-label={selectionMode ? `Select ${item.name || 'transaction'}` : undefined} onClick={activateRow}>
          <span className={`row-avatar ${selectionMode ? 'row-selection-avatar' : ''}`} aria-hidden="true">{selectionMode ? selected ? <Check size={20} /> : <span className="selection-empty-box" /> : item.name?.[0]?.toUpperCase() || '?'}</span>
          <span className="row-copy"><b>{item.name || 'Unnamed'}</b><small>{item.phone || 'No mobile'} • {item.date}</small>{isSettlement && <small className="row-state">{settled ? 'Settled' : item.dueDate && item.dueDate < today() ? 'Overdue' : 'Pending'}</small>}</span>
        </button>
        <div className="row-end"><b>{rupees(isSettlement ? (item.remainingAmount ?? item.amount) : item.amount)}</b>{!selectionMode && <RowActions item={item} isSettlement={isSettlement} settled={settled} onSettled={onSettled} onRequestDelete={requestDelete} />}</div>
      </div>
      {isSettlement && <div className="transaction-face transaction-face-back">
        <button className="row-main" role={selectionMode ? 'checkbox' : undefined} aria-checked={selectionMode ? selected : undefined} aria-label={selectionMode ? `Select ${item.name || 'transaction'}` : undefined} onClick={activateRow}><span className={`row-avatar ${selectionMode ? 'row-selection-avatar' : ''}`} aria-hidden="true">{selectionMode ? selected ? <Check size={20} /> : <span className="selection-empty-box" /> : <Check size={18} />}</span><span className="row-copy"><b>{item.name || 'Unnamed'}</b><small>{item.date} · {rupees(item.amount)} original amount</small></span></button>
        <div className="row-end"><span className="settled-pill">SETTLED</span>{!selectionMode && <button type="button" className="row-delete" aria-label={`Delete ${item.name || 'transaction'}`} onClick={requestDelete}><Trash2 size={16} /></button>}</div>
      </div>}
    </div>
  </motion.article>;
}

function HomeFeedSkeleton() {
  return <div className="transaction-list home-feed-skeleton" role="status" aria-label="Loading transactions">
    {Array.from({ length: 5 }, (_, index) => <div className="transaction-row home-skeleton-row" key={index} aria-hidden="true">
      <span className="home-skeleton-avatar home-skeleton-shimmer" />
      <span className="home-skeleton-copy">
        <i className="home-skeleton-name home-skeleton-shimmer" />
        <i className="home-skeleton-detail home-skeleton-shimmer" />
      </span>
      <i className="home-skeleton-amount home-skeleton-shimmer" />
    </div>)}
  </div>;
}

function RecordRefreshButton({ refreshing, onRefresh }) {
  return <button
    type="button"
    className="record-refresh"
    onClick={onRefresh}
    disabled={refreshing}
    aria-label="Refresh records"
    title="Refresh records"
  >
    {refreshing ? <LoaderCircle className="animate-spin" size={15} /> : <RefreshCw size={15} />}
  </button>;
}

function RowActions({ item, isSettlement, settled, onSettled, onRequestDelete }) {
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const [open, setOpen] = useState(false);
  const position = usePopupPosition(open, triggerRef, 168, 112);
  const close = (restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };
  useEffect(() => {
    if (!open) return undefined;
    const onOutside = (event) => {
      if (!triggerRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false);
    };
    const onEscape = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('pointerdown', onOutside);
    window.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('keydown', onEscape);
    };
  }, [open]);
  return <>
    <button
      ref={triggerRef}
      type="button"
      className="row-actions-trigger"
      aria-label={`More actions for ${item.name || 'transaction'}`}
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={() => setOpen((current) => !current)}
    ><MoreVertical size={18} /></button>
    {open && position && createPortal(<div ref={menuRef} className="row-menu" role="menu" style={{ ...position, '--module': MODULES[item.type].color }}>
      {isSettlement && !settled && <button type="button" role="menuitem" onClick={() => { close(false); onSettled(item); }}><Check size={15} />Settle</button>}
      <button type="button" role="menuitem" onClick={() => { close(false); onRequestDelete(); }}><Trash2 size={15} />Delete</button>
    </div>, document.body)}
  </>;
}

function TransactionForm({
  type, defaultPaymentMode = 'UPI', onClose, onSave, records, onReminderSave,
  remoteHasMore = false, remoteLoading = false, onLoadMore, resetKey,
}) {
  const meta = type === 'reminder' ? { label: 'New Reminder', color: '#38BDF8' } : MODULES[type];
  const [draft, setDraft] = useState(() => readTransactionDraft(type));
  const [contactOpen, setContactOpen] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  useEffect(() => {
    writeSessionStorage(`draft-${type}`, JSON.stringify({ schemaVersion: 1, ...draft }));
  }, [draft, type]);
  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
  const categories = type === 'income' ? ['Salary','Freelance','Business','Bonus','Gift','Refund','Other']
    : type === 'expenditure' ? ['Food','Travel','Rent','Bills','Shopping','Health','Education','Entertainment','Other']
    : ['Loan','Family','Business','Other'];
  const supportsCustomCategory = type === 'income' || type === 'expenditure';
  const customCategorySelected = supportsCustomCategory && draft.category === 'Other';

  const save = async (event) => {
    event.preventDefault();
    const rawAmount = String(draft.amount || '').replace(/,/g, '');
    const amount = Number(rawAmount);
    if (!draft.name?.trim() || !/^\d+(?:\.\d{1,2})?$/.test(rawAmount) || !Number.isFinite(amount) || amount <= 0) {
      setSaveError('Enter a name and a positive amount with no more than two decimal places.');
      return;
    }
    const shouldRemind = (type === 'collect' || type === 'pay') && Boolean(draft.remindMe);
    if (shouldRemind && (!draft.dueDate || draft.dueDate < (draft.date || today()))) {
      setSaveError('Choose a due date on or after the On Date, or turn off “Remind me”.');
      return;
    }
    if (shouldRemind && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    setSaving(true);
    setSaveError('');
    try {
      await onSave({
        type, name: draft.name.trim(), phone: sanitizeMobile(draft.phone),
        amount, paymentMode: draft.paymentMode || defaultPaymentMode,
        category: customCategorySelected && draft.customCategory?.trim() ? draft.customCategory.trim() : draft.category || categories[0],
        date: draft.date || today(), dueDate: shouldRemind ? (draft.dueDate || '') : '', status: type === 'collect' || type === 'pay' ? 'pending' : 'completed',
        note: draft.note || '', time: draft.time || '', remindMe: shouldRemind,
      });
      removeSessionStorage(`draft-${type}`);
    } catch (error) {
      setSaveError(error.message);
    } finally {
      setSaving(false);
    }
  };

  const pickContact = async () => {
    if (navigator.contacts?.select) {
      try {
        const contacts = await navigator.contacts.select(['name', 'tel'], { multiple: false });
        const contact = contacts?.[0];
        if (contact) setDraft((d) => ({ ...d, name: contact.name?.[0] || d.name, phone: sanitizeMobile(contact.tel?.[0] || d.phone) }));
        else setContactOpen(true);
      } catch {
        setContactOpen(true);
      }
    } else {
      setContactOpen(true);
    }
  };

  const savedContacts = useMemo(() => [...new Map(records.filter((item) => item.name).map((item) => {
    const id = normalizePhone(item.phone) || item.name.toLowerCase();
    return [id, { id, name: item.name, phone: item.phone || '' }];
  })).values()].filter((item) => `${item.name} ${item.phone}`.toLowerCase().includes(contactSearch.toLowerCase())), [records, contactSearch]);
  const contactPagination = usePaginatedList(savedContacts, {
    pageSize: PAGE_SIZE,
    hasMore: remoteHasMore,
    loading: remoteLoading,
    onLoadMore,
    resetKey: `${contactSearch}:${resetKey || ''}`,
  });

  if (type === 'reminder') return <ReminderForm onClose={onClose} onSave={onReminderSave} />;
  return <motion.div className="sheet-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.form className="transaction-sheet" style={{ '--module': meta.color }} onClick={(event) => event.stopPropagation()} onSubmit={save} initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', damping: 28, stiffness: 260 }}>
      <div className="sheet-grip" /><div className="sheet-head"><div><span>New entry</span><h2>{meta.short}</h2></div><button type="button" aria-label="Close transaction form" onClick={onClose}><X /></button></div>
      <div className="form-grid">
        <label>Name<input value={draft.name || ''} onChange={(e) => set('name', e.target.value)} placeholder="Enter name" required /></label>
        <label>Mobile Number<input inputMode="numeric" maxLength={10} value={sanitizeMobile(draft.phone)} onChange={(e) => set('phone', sanitizeMobile(e.target.value))} onPaste={(event) => { event.preventDefault(); set('phone', sanitizeMobile(event.clipboardData.getData('text'))); }} placeholder="10-digit mobile number" /></label>
        <button type="button" className="contact-button" onClick={pickContact}><ContactRound size={18} /> Pick from contacts</button>
        <label>Amount<input inputMode="decimal" value={draft.amount || ''} onChange={(e) => set('amount', e.target.value.replace(/[^\d.]/g, ''))} placeholder="0.00" required /></label>
        <label>Payment Mode<SciFiSelect tone={meta.color} label="Payment mode" value={draft.paymentMode || defaultPaymentMode} onChange={(value) => set('paymentMode', value)} options={['UPI', 'Cash', 'Cheque']} /></label>
        <label>{type === 'income' ? 'Source' : type === 'expenditure' ? 'Category' : 'From'}<SciFiSelect tone={meta.color} label={type === 'income' ? 'Source' : type === 'expenditure' ? 'Category' : 'From'} value={draft.category || categories[0]} onChange={(value) => setDraft((current) => ({ ...current, category: value, ...(value === 'Other' ? {} : { customCategory: '' }) }))} options={categories} /></label>
        {customCategorySelected && <label className="category-custom-field">Custom category<input value={draft.customCategory || ''} maxLength={60} onChange={(event) => set('customCategory', event.target.value)} placeholder="Specify custom category (optional)" /></label>}
        {type === 'collect' || type === 'pay' ? <>
          <label>On Date<DatePicker tone={meta.color} label="On Date" value={draft.date || today()} onChange={(value) => setDraft((current) => ({ ...current, date: value, dueDate: current.dueDate && current.dueDate < value ? '' : current.dueDate }))} /></label>
          <label className="check-label"><input type="checkbox" checked={!!draft.remindMe} onChange={(event) => setDraft((current) => ({ ...current, remindMe: event.target.checked, dueDate: event.target.checked ? current.dueDate : '' }))} /> Remind me</label>
          {draft.remindMe && <label>Due Date<DatePicker tone={meta.color} label="Due Date" value={draft.dueDate || ''} min={draft.date || today()} onChange={(value) => set('dueDate', value)} /></label>}
        </> : <>
          <label>On Date<DatePicker tone={meta.color} label="On Date" value={draft.date || today()} onChange={(value) => set('date', value)} /></label>
          <button type="button" className="today-button" onClick={() => { set('date', today()); set('time', new Date().toTimeString().slice(0, 5)); }}>Today</button>
        </>}
        <label className="note-field"><span><Pencil size={15} /> Note</span><textarea value={draft.note || ''} onChange={(e) => set('note', e.target.value)} placeholder="Optional details or #tag" /></label>
      </div>
      {saveError && <p className="form-error">{saveError}</p>}
      <button className="save-button" type="submit" disabled={saving}>{saving ? 'Saving…' : `Save ${meta.short}`}</button>
      {contactOpen && <div className="contact-overlay" onClick={(event) => { if (event.target === event.currentTarget) setContactOpen(false); }}><div className="contact-dialog" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head"><div><span>Saved contacts</span><h2>Choose a person</h2></div><button type="button" aria-label="Close contacts" onClick={() => setContactOpen(false)}><X /></button></div>
        <input className="contact-search" value={contactSearch} onChange={(event) => setContactSearch(event.target.value)} placeholder="Search name or number" autoFocus />
        <div className="contact-results">{contactPagination.items.map((contact) => <button type="button" key={contact.id} onClick={() => { setDraft((d) => ({ ...d, name: contact.name, phone: sanitizeMobile(contact.phone) })); setContactOpen(false); }}>
          <span className="row-avatar">{contact.name[0].toUpperCase()}</span><span>{contact.name}<small>{contact.phone || 'No number saved'}</small></span><Check size={17} />
        </button>)}
          {!savedContacts.length && <p className="muted">No saved contacts yet. Enter the details manually or use the device contact picker on a supported browser.</p>}
        </div>
        <PaginationFooter
          visibleCount={contactPagination.visibleCount}
          totalCount={remoteHasMore ? null : contactPagination.totalCount}
          hasMore={contactPagination.canLoadMore}
          loading={remoteLoading}
          onLoadMore={contactPagination.loadMore}
          pageSize={PAGE_SIZE}
        />
        <button type="button" className="done-button" onClick={() => setContactOpen(false)}>Done</button>
      </div></div>}
    </motion.form>
  </motion.div>;
}

function SettlementForm({ record, onClose, onSave }) {
  const [amount, setAmount] = useState(String(record.remainingAmount ?? record.amount));
  const [paymentMode, setPaymentMode] = useState(record.paymentMode || 'UPI');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const remaining = Number(record.remainingAmount ?? record.amount);
  const submit = async (event) => {
    event.preventDefault();
    const paid = Number(amount);
    if (!Number.isFinite(paid) || paid <= 0 || Math.round(paid * 100) > Math.round(remaining * 100)) {
      setError('Enter an amount above zero and no greater than the remaining balance.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({ amount: paid, paymentMode, date, note });
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  };
  return <motion.div className="sheet-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.form className="small-sheet" onClick={(event) => event.stopPropagation()} onSubmit={submit} initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}>
      <div className="sheet-grip" /><div className="sheet-head"><div><span>{record.type === 'collect' ? 'Payment received' : 'Payment made'}</span><h2>Record settlement</h2></div><button type="button" aria-label="Close settlement" onClick={onClose}><X /></button></div>
      <div className="net-card" style={{ '--module': MODULES[record.type].color }}><span>Outstanding balance</span><strong>{rupees(remaining)}</strong></div>
      <div className="form-grid">
        <label>Amount received/paid<input type="number" min="0.01" max={remaining} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} required /></label>
        <label>Payment mode<SciFiSelect tone={MODULES[record.type].color} label="Payment mode" value={paymentMode} onChange={setPaymentMode} options={['UPI', 'Cash', 'Cheque']} /></label>
        <label>On Date<DatePicker tone={MODULES[record.type].color} label="On Date" value={date} onChange={setDate} /></label>
        <label>Note<input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Optional" /></label>
      </div>
      {error && <p className="form-error">{error}</p>}
      <button className="save-button" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save settlement'}</button>
    </motion.form>
  </motion.div>;
}

function ReminderForm({ onClose, onSave }) {
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(today());
  const [time, setTime] = useState('09:00');
  return <motion.div className="sheet-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.form className="small-sheet" onClick={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); onSave({ title: title.trim(), date, time }); }} initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}>
      <div className="sheet-grip" /><div className="sheet-head"><div><span>New alert</span><h2>Add Reminder</h2></div><button type="button" aria-label="Close reminder form" onClick={onClose}><X /></button></div>
      <label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} required /></label>
      <div className="form-grid"><label>On Date<DatePicker label="On Date" value={date} onChange={setDate} /></label><label>Time<input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label></div>
      <button className="save-button" type="submit">Add Reminder</button>
    </motion.form>
  </motion.div>;
}

function ReminderPage({ records, reminders, hasMore = false, loading = false, onLoadMore, resetKey }) {
  const allReminders = useMemo(() => {
    const dueItems = records.filter((item) => (item.type === 'collect' || item.type === 'pay') && item.remindMe && item.dueDate && item.status !== 'settled')
      .map((item) => ({ ...item, reminderDate: item.dueDate, title: item.type === 'collect' ? `Collect from ${item.name}` : `Pay ${item.name}`, reminderAmount: item.remainingAmount ?? item.amount }));
    return [...reminders.map((item) => ({ ...item, reminderDate: item.date })), ...dueItems]
      .sort((a, b) => a.reminderDate.localeCompare(b.reminderDate));
  }, [records, reminders]);
  const pagination = usePaginatedList(allReminders, { pageSize: PAGE_SIZE, hasMore, loading, onLoadMore, resetKey });
  return <>
    {pagination.totalCount ? <div className="reminder-list">{pagination.items.map((item, index) => {
      const key = item.id ?? item.idempotencyKey ?? item.idempotency_key ?? `${item.title || item.name}-${item.reminderDate}-${index}`;
      return <article key={key} style={{ '--module': MODULES[item.type]?.color || '#38BDF8' }}>
        <span className="ring"><Bell size={18} /></span><div><b>{item.title || item.name}</b><small>{item.reminderDate}{item.time ? ` • ${item.time}` : ''}</small></div><strong>{item.reminderAmount ? rupees(item.reminderAmount) : 'Reminder'}</strong>
      </article>;
    })}</div> : <div className="empty-state" style={{ '--empty-tone': '#B84DFF' }}><div className="empty-orb" aria-hidden="true"><Bell size={24} /></div><h3>No due reminders</h3><p>Due-date reminders will appear here.</p></div>}
    <PaginationFooter
      visibleCount={pagination.visibleCount}
      totalCount={hasMore ? null : pagination.totalCount}
      hasMore={pagination.canLoadMore}
      loading={loading}
      onLoadMore={pagination.loadMore}
      pageSize={PAGE_SIZE}
    />
  </>;
}

function PersonLedger({
  records, person, onDelete, onBulkDelete, onRequestConfirm, onSettled, reducedMotion, flippingRecordId,
  refreshing, onRefresh, hasMore, loading, onLoadMore, resetKey,
}) {
  const [dateRange, setDateRange] = useState({ from: '', to: '' });
  const [paymentMode, setPaymentMode] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');
  const [sortByAmount, setSortByAmount] = useState('newest');
  const visibleRecords = useMemo(() => {
    let result = records.filter(isActiveLedgerRecord);
    if (dateRange.from) result = result.filter((record) => record.date >= dateRange.from);
    if (dateRange.to) result = result.filter((record) => record.date <= dateRange.to);
    if (paymentMode) result = result.filter((record) => record.paymentMode === paymentMode);
    if (paymentStatus === 'pending') result = result.filter((record) => record.status === 'pending');
    if (paymentStatus === 'settled') result = result.filter((record) => ['settled', 'completed'].includes(record.status));
    if (paymentStatus === 'overdue') result = result.filter((record) => record.status === 'pending' && record.dueDate && record.dueDate < today());
    result.sort((first, second) => {
      if (sortByAmount === 'amount-high') return Number(second.amount) - Number(first.amount);
      if (sortByAmount === 'amount-low') return Number(first.amount) - Number(second.amount);
      return second.date.localeCompare(first.date) || Number(second.createdAt || 0) - Number(first.createdAt || 0);
    });
    return result;
  }, [records, dateRange, paymentMode, paymentStatus, sortByAmount]);
  const collect = records.filter((r) => r.type === 'collect').reduce((s, r) => s + Number(r.remainingAmount ?? (r.status === 'settled' ? 0 : r.amount)), 0);
  const pay = records.filter((r) => r.type === 'pay').reduce((s, r) => s + Number(r.remainingAmount ?? (r.status === 'settled' ? 0 : r.amount)), 0);
  const balanceModule = collect >= pay ? 'collect' : 'pay';
  return <>
    <div className="person-head"><span className="person-avatar">{String(person).charAt(0).toUpperCase()}</span><div><span>Person ledger</span><h1>{records[0]?.name || person}</h1></div></div>
    <div className="net-card" style={{ '--module': MODULES[balanceModule].color }}><span>Net balance</span><strong>{collect >= pay ? `${rupees(collect - pay)} to collect` : `${rupees(pay - collect)} to pay`}</strong></div>
    <div className="filter-grid person-filter-grid" role="group" aria-label="Filter this person's ledger">
      <div className="filter-control"><DatePicker displayPrefix="From" label="From date" value={dateRange.from} max={dateRange.to || undefined} onChange={(value) => setDateRange((current) => ({ ...current, from: value }))} /></div>
      <div className="filter-control"><DatePicker displayPrefix="To" label="To date" value={dateRange.to} min={dateRange.from || undefined} onChange={(value) => setDateRange((current) => ({ ...current, to: value }))} /></div>
      <div className="filter-control"><SciFiSelect label="Payment mode" emptyLabel="Payment mode" value={paymentMode} onChange={setPaymentMode} options={[
        { value: '', label: 'All Modes' }, { value: 'UPI', label: 'UPI' }, { value: 'Cash', label: 'Cash' }, { value: 'Cheque', label: 'Cheque' },
      ]} /></div>
      <div className="filter-control"><SciFiSelect label="Payment status" emptyLabel="Payment status" value={paymentStatus} onChange={setPaymentStatus} options={[
        { value: '', label: 'All Status' }, { value: 'pending', label: 'Pending' }, { value: 'settled', label: 'Settled / Completed' }, { value: 'overdue', label: 'Overdue' },
      ]} /></div>
      <div className="filter-control"><SciFiSelect label="Amount sort" displayPrefix="↑↓" value={sortByAmount} onChange={setSortByAmount} options={[
        { value: 'newest', label: 'Latest' }, { value: 'amount-high', label: 'Amount: High → Low' }, { value: 'amount-low', label: 'Amount: Low → High' },
      ]} /></div>
    </div>
    <div className="ledger-record-count">
      <b>{visibleRecords.length} {visibleRecords.length === 1 ? 'record' : 'records'}</b>
      <RecordRefreshButton refreshing={refreshing} onRefresh={onRefresh} />
    </div>
    <TransactionList
      records={visibleRecords}
      onOpen={() => {}}
      onDelete={onDelete}
      onBulkDelete={onBulkDelete}
      onRequestConfirm={onRequestConfirm}
      onSettled={onSettled}
      reducedMotion={reducedMotion}
      flippingRecordId={flippingRecordId}
      hasMore={hasMore}
      loading={loading}
      onLoadMore={onLoadMore}
      resetKey={JSON.stringify([resetKey, dateRange, paymentMode, paymentStatus, sortByAmount])}
    />
  </>;
}

function TrashBinRecordRow({ record, selectionMode, selected, onToggleSelection, onLongPress, onRestore, onPermanentDelete }) {
  const gesture = useRowPointerGesture({
    enabled: !selectionMode,
    onLongPress,
  });
  const remainingDays = getTrashDaysRemaining(record);
  const expiryDate = new Date(getTrashExpiry(record)).toLocaleDateString();
  return <article
    className="trash-bin-row"
    data-selection-mode={selectionMode ? 'true' : undefined}
    data-selected={selected ? 'true' : undefined}
    style={{ '--module': MODULES[record.type]?.color || '#38BDF8' }}
    onClickCapture={gesture.onClickCapture}
    onClick={(event) => { if (selectionMode && !(event.target instanceof Element && event.target.closest('button'))) onToggleSelection(); }}
    onPointerDown={gesture.onPointerDown}
    onPointerMove={gesture.onPointerMove}
    onPointerUp={gesture.onPointerUp}
    onPointerCancel={gesture.onPointerCancel}
    onContextMenu={gesture.onContextMenu}
  >
    <div className="trash-bin-copy">
      {selectionMode && <button
        type="button"
        className={`trash-selection-toggle ${selected ? 'checked' : ''}`}
        role="checkbox"
        aria-checked={selected}
        aria-label={`${selected ? 'Deselect' : 'Select'} ${record.name || 'deleted record'}`}
        onClick={onToggleSelection}
      >{selected && <Check size={14} />}</button>}
      <b>{record.name || 'Unnamed'}</b>
      <span>{MODULES[record.type]?.short || record.type} · {rupees(record.amount)} · {record.paymentMode || 'No mode'}</span>
      <small>{record.phone || 'No mobile'} · Deleted {record.deletedAt ? new Date(record.deletedAt).toLocaleDateString() : 'recently'} · Expires {expiryDate}</small>
    </div>
    <span className="trash-expiry-badge">Auto-deletes in {remainingDays}d</span>
    <div className="trash-bin-actions">
      <button type="button" className="trash-restore-button" onClick={onRestore}>Restore</button>
      <button type="button" className="trash-delete-button" onClick={onPermanentDelete}>Delete Forever</button>
    </div>
  </article>;
}

function TrashBinPage({ records, refreshKey, remoteMode, loading, error, cursor, hasMore, totalCount, onRefresh, onLoadMore, onRestore, onPermanentlyDelete, onRequestConfirm }) {
  const [filters, setFilters] = useState({
    type: '',
    paymentMode: '',
    deletedFrom: '',
    deletedTo: '',
    window: '',
    sort: 'deleted-newest',
    search: '',
  });
  const [actionError, setActionError] = useState('');
  const searchTimer = useRef(null);
  const filterRef = useRef(filters);
  filterRef.current = filters;

  useEffect(() => {
    if (remoteMode) onRefresh(filterRef.current);
    return () => window.clearTimeout(searchTimer.current);
  }, [remoteMode, refreshKey]);

  const updateFilter = (key, value) => {
    const updated = { ...filterRef.current, [key]: value };
    filterRef.current = updated;
    setFilters(updated);
    if (!remoteMode) return;
    window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => onRefresh(updated), key === 'search' ? 240 : 0);
  };
  const resetFilters = () => {
    const defaults = {
      type: '', paymentMode: '', deletedFrom: '', deletedTo: '',
      window: '', sort: 'deleted-newest', search: '',
    };
    filterRef.current = defaults;
    setFilters(defaults);
    if (remoteMode) onRefresh(defaults);
  };
  const filteredRecords = useMemo(() => {
    const now = Date.now();
    const search = filters.search.trim().toLowerCase();
    const result = records.filter((record) => {
      const deletedTime = new Date(record.deletedAt || '').getTime();
      const deletedDate = Number.isFinite(deletedTime) ? new Date(deletedTime).toISOString().slice(0, 10) : '';
      const daysRemaining = getTrashDaysRemaining(record, now);
      if (getTrashExpiry(record) <= now) return false;
      if (filters.type && record.type !== filters.type) return false;
      if (filters.paymentMode && record.paymentMode !== filters.paymentMode) return false;
      if (filters.deletedFrom && deletedDate < filters.deletedFrom) return false;
      if (filters.deletedTo && deletedDate > filters.deletedTo) return false;
      if (filters.window === 'expiring-soon' && (daysRemaining < 1 || daysRemaining > 7)) return false;
      if (filters.window === 'days-8-15' && (daysRemaining < 8 || daysRemaining > 15)) return false;
      if (filters.window === 'days-16-30' && (daysRemaining < 16 || daysRemaining > 30)) return false;
      if (search && ![record.name, record.phone, record.note]
        .some((value) => String(value || '').toLowerCase().includes(search))) return false;
      return true;
    });
    result.sort((first, second) => {
      if (filters.sort === 'deleted-oldest' || filters.sort === 'expires-soonest') {
        return new Date(first.deletedAt) - new Date(second.deletedAt);
      }
      if (filters.sort === 'amount-high') return Number(second.amount) - Number(first.amount);
      if (filters.sort === 'amount-low') return Number(first.amount) - Number(second.amount);
      return new Date(second.deletedAt) - new Date(first.deletedAt);
    });
    return result;
  }, [records, filters]);
  const pagination = usePaginatedList(filteredRecords, {
    pageSize: PAGE_SIZE,
    hasMore: remoteMode && hasMore,
    loading,
    onLoadMore: () => onLoadMore(filters, cursor),
    resetKey: JSON.stringify(filters),
  });
  const visibleRecords = pagination.items;
  const selection = useFilteredSelection(filteredRecords);
  const [bulkBusy, setBulkBusy] = useState(false);
  const visibleCountLabel = remoteMode
    ? `${pagination.totalCount} of ${totalCount} ${totalCount === 1 ? 'record' : 'records'}`
    : `${pagination.totalCount} ${pagination.totalCount === 1 ? 'record' : 'records'}`;
  const refresh = () => {
    pagination.reset();
    return onRefresh(filters);
  };
  const runRestore = async (record) => {
    setActionError('');
    try {
      await onRestore(record);
      return true;
    } catch (restoreError) {
      setActionError(restoreError.message);
      return false;
    }
  };
  const updateSelectionAfterAction = (succeededIds) => {
    if (succeededIds.length) selection.exitSelection();
  };
  const runRestoreBulk = async (targetRecords) => {
    setBulkBusy(true);
    setActionError('');
    const succeeded = [];
    try {
      for (const record of targetRecords) {
        if (await runRestore(record)) succeeded.push(String(record.id));
      }
      updateSelectionAfterAction(succeeded);
    } finally {
      setBulkBusy(false);
    }
  };
  const runPermanentDeleteBulk = async (targetRecords) => {
    setBulkBusy(true);
    setActionError('');
    const succeeded = [];
    try {
      for (const record of targetRecords) {
        try {
          await onPermanentlyDelete(record);
          succeeded.push(String(record.id));
        } catch (deleteError) {
          setActionError(deleteError.message);
        }
      }
      updateSelectionAfterAction(succeeded);
    } finally {
      setBulkBusy(false);
    }
  };
  const requestPermanentDelete = (record) => onRequestConfirm({
    title: 'Delete this record forever?',
    message: `${record.name || 'This transaction'} will be permanently removed and cannot be restored.`,
    confirmLabel: 'Delete forever',
    onConfirm: async () => {
      setActionError('');
      try {
        await onPermanentlyDelete(record);
      } catch (deleteError) {
        setActionError(deleteError.message);
      }
    },
  });
  const requestBulkPermanentDelete = (targetRecords) => onRequestConfirm({
    title: targetRecords.length === 1 ? 'Delete this record forever?' : `Delete ${targetRecords.length} records forever?`,
    message: targetRecords.length === 1
      ? 'This record will be permanently removed and cannot be restored.'
      : 'These records will be permanently removed and cannot be restored.',
    confirmLabel: 'Delete forever',
    onConfirm: () => runPermanentDeleteBulk(targetRecords),
  });
  return <>
    <div className="page-title trash-page-title"><div><span>30-day recovery window</span><h1>Bin / Trash</h1></div></div>
    <div className="filter-panel trash-filter-panel">
      <label className="search-field">
        <Search size={17} aria-hidden="true" />
        <input className="search-input" value={filters.search} onChange={(event) => updateFilter('search', event.target.value)} placeholder="Search name, mobile, or note…" aria-label="Search Bin" />
        {filters.search && <button type="button" className="search-clear" onClick={() => updateFilter('search', '')} aria-label="Clear Bin search"><X size={18} /></button>}
      </label>
      <div className="filter-grid trash-filter-grid">
        <div className="filter-control"><SciFiSelect label="Original type" emptyLabel="Original type" value={filters.type} onChange={(value) => updateFilter('type', value)} options={[
          { value: '', label: 'All' }, { value: 'income', label: 'Earnings' }, { value: 'expenditure', label: 'Expenditure' }, { value: 'collect', label: 'To Collect' }, { value: 'pay', label: 'To Pay' },
        ]} /></div>
        <div className="filter-control"><SciFiSelect label="Payment mode" emptyLabel="Payment mode" value={filters.paymentMode} onChange={(value) => updateFilter('paymentMode', value)} options={[
          { value: '', label: 'All' }, { value: 'UPI', label: 'UPI' }, { value: 'Cash', label: 'Cash' }, { value: 'Cheque', label: 'Cheque' },
        ]} /></div>
        <div className="filter-control"><DatePicker displayPrefix="From" label="Deleted from date" value={filters.deletedFrom} max={filters.deletedTo || undefined} onChange={(value) => updateFilter('deletedFrom', value)} /></div>
        <div className="filter-control"><DatePicker displayPrefix="To" label="Deleted to date" value={filters.deletedTo} min={filters.deletedFrom || undefined} onChange={(value) => updateFilter('deletedTo', value)} /></div>
        <div className="filter-control"><SciFiSelect label="Expiry window" emptyLabel="Expiry window" value={filters.window} onChange={(value) => updateFilter('window', value)} options={[
          { value: '', label: 'All' }, { value: 'expiring-soon', label: 'Expiring Soon (≤ 7 days)' }, { value: 'days-8-15', label: '8–15 days left' }, { value: 'days-16-30', label: '16–30 days left' },
        ]} /></div>
        <div className="filter-control"><SciFiSelect label="Trash sort" displayPrefix="↑↓" value={filters.sort} onChange={(value) => updateFilter('sort', value)} options={[
          { value: 'deleted-newest', label: 'Newest Deleted' }, { value: 'deleted-oldest', label: 'Oldest Deleted' }, { value: 'expires-soonest', label: 'Expiring Soonest' }, { value: 'amount-high', label: 'Amount: High → Low' }, { value: 'amount-low', label: 'Amount: Low → High' },
        ]} /></div>
      </div>
      <div className="filter-actions">
        <button type="button" className="reset-filters" onClick={resetFilters}><RotateCcw size={14} />Reset filters</button>
        <RecordRefreshButton refreshing={loading} onRefresh={refresh} />
      </div>
    </div>
    {(error || actionError) && <p className="form-error trash-error" role="alert">{actionError || error}</p>}
    <div className="feed-heading trash-feed-heading">
      <div><span>Deleted records</span><h1>Bin contents</h1></div>
      <b>{visibleCountLabel}</b>
    </div>
    {selection.selectionMode && <SelectionToolbar
      selectedCount={selection.selectedIds.size}
      allSelected={selection.allSelected}
      onSelectAll={selection.selectAll}
      onCancel={selection.exitSelection}
    >
      <button type="button" className="bulk-action-button restore" disabled={bulkBusy || !selection.selectedIds.size} onClick={() => runRestoreBulk(filteredRecords.filter((record) => selection.selectedIds.has(String(record.id))))}>Restore Selected</button>
      <button type="button" className="bulk-action-button restore" disabled={bulkBusy || !filteredRecords.length} onClick={() => runRestoreBulk(filteredRecords)}>Restore All</button>
      <button type="button" className="bulk-action-button danger" disabled={bulkBusy || !selection.selectedIds.size} onClick={() => requestBulkPermanentDelete(filteredRecords.filter((record) => selection.selectedIds.has(String(record.id))))}>Delete Forever</button>
    </SelectionToolbar>}
    {visibleRecords.length ? <div className="trash-bin-list">
      {visibleRecords.map((record) => {
        return <TrashBinRecordRow
          key={record.id}
          record={record}
          selectionMode={selection.selectionMode}
          selected={selection.selectedIds.has(String(record.id))}
          onToggleSelection={() => selection.toggleSelection(record.id)}
          onLongPress={() => selection.enterSelection(record.id)}
          onRestore={() => runRestore(record)}
          onPermanentDelete={() => requestPermanentDelete(record)}
        />;
      })}
    </div> : <div className="empty-state"><div className="empty-orb" aria-hidden="true"><Trash2 size={22} /></div><h3>No matching records in Bin</h3><p>Deleted transactions remain recoverable for 30 days.</p></div>}
    <PaginationFooter
      visibleCount={pagination.visibleCount}
      totalCount={remoteMode && hasMore ? null : pagination.totalCount}
      hasMore={pagination.canLoadMore}
      loading={loading}
      onLoadMore={pagination.loadMore}
      pageSize={PAGE_SIZE}
    />
  </>;
}

function AccountPage({
  user,
  compactAuth,
  apiError,
  records,
  reminders,
  deletedRecords,
  cachedAccountRecords,
  remoteStats,
  remoteSummary,
  remoteMode,
  remoteLoading,
  isAuthHydrating,
  lastSync,
  preferences,
  onPreferencesChange,
  onLoadAccountRecords,
  lowPower3D,
  onLowPower3DChange,
  reducedMotion3D,
  onReducedMotion3DChange,
  systemReducedMotion,
  pinLockEnabled,
  onEnablePinLock,
  onDisablePinLock,
  onRequestConfirm,
  onRequestSignOut,
  onLockNow,
  onBackToTracker,
  onSignIn,
  onSignUp,
  onSendOtp,
  onVerifyOtp,
  onResetPassword,
  onUpdateProfile,
  onSendEmailChangeOtp,
  onVerifyEmailChangeOtp,
  onChangeEmail,
  onForceSync,
  onExportCsv,
  onExportJson,
  onImportBackup,
  onOpenTrash,
  onLoadMoreTrash,
  trashCursor,
  trashHasMore,
  trashTotalCount,
  trashLoading,
  trashError,
  onRestoreDeleted,
  onPermanentlyDelete,
  silent,
  onSilentChange,
  soundPreferences,
  onSoundPreferencesChange,
  hapticsEnabled,
  onHapticsChange,
  onClear,
}) {
  const [mode, setMode] = useState('signin');
  const [step, setStep] = useState('details');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordMode, setPasswordMode] = useState('alphanumeric');
  const [signInPasswordMode, setSignInPasswordMode] = useState('alphanumeric');
  const [numericHintNeedsReset, setNumericHintNeedsReset] = useState(false);
  const [otp, setOtp] = useState('');
  const [verificationToken, setVerificationToken] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [rateLimit, setRateLimit] = useState({ endpoint: '', until: 0 });
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [notice, setNotice] = useState('');
  const [profileName, setProfileName] = useState(user?.name || '');
  const [profilePhone, setProfilePhone] = useState(() => sanitizeMobile(user?.phone || ''));
  const [profileBio, setProfileBio] = useState(() => readProfileSettings(user, preferences.avatar || '🌌').bio);
  const [profileAvatar, setProfileAvatar] = useState(() => readProfileSettings(user, preferences.avatar || '🌌').avatar);
  const [profileEditing, setProfileEditing] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [balanceRevealed, setBalanceRevealed] = useState(false);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [accountLedgerRecords, setAccountLedgerRecords] = useState(() =>
    remoteMode && Array.isArray(cachedAccountRecords) ? cachedAccountRecords : null);
  const [hubError, setHubError] = useState('');
  const [backupPreview, setBackupPreview] = useState(null);
  const [wipeStep, setWipeStep] = useState(0);
  const [wipeConfirm, setWipeConfirm] = useState('');
  const [actualBalance, setActualBalance] = useState('');
  const [reconcileMode, setReconcileMode] = useState('UPI');
  const [permission, setPermission] = useState(() => 'Notification' in window ? Notification.permission : 'unavailable');
  const [notificationMessage, setNotificationMessage] = useState('');
  const [profileSaved, setProfileSaved] = useState(false);
  const [emailChangeOpen, setEmailChangeOpen] = useState(false);
  const [emailChangeStep, setEmailChangeStep] = useState('details');
  const [newEmail, setNewEmail] = useState('');
  const [emailOtp, setEmailOtp] = useState('');
  const [emailChangeMessage, setEmailChangeMessage] = useState('');
  const [pinValue, setPinValue] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [activeHubSection, setActiveHubSection] = useState('profile');
  const [showAllHubSections, setShowAllHubSections] = useState(false);
  const [authFeedback, setAuthFeedback] = useState('idle');
  const authFeedbackTimer = useRef(null);
  useEffect(() => {
    if (!rateLimit.until) return undefined;
    const timer = window.setTimeout(
      () => setRateLimit({ endpoint: '', until: 0 }),
      Math.max(0, rateLimit.until - Date.now())
    );
    return () => window.clearTimeout(timer);
  }, [rateLimit]);
  const isRateLimited = (...endpoints) => rateLimit.until > Date.now() && endpoints.includes(rateLimit.endpoint);
  const authMotionTier = useAccountMotionTier({
    animationsEnabled: !lowPower3D,
    batterySaver: reducedMotion3D,
  });
  useEffect(() => () => window.clearTimeout(authFeedbackTimer.current), []);
  const playAuthFeedback = (state) => new Promise((resolve) => {
    window.clearTimeout(authFeedbackTimer.current);
    setAuthFeedback(state);
    const duration = authMotionTier === 'full' ? (state === 'success' ? 920 : 720) : 0;
    authFeedbackTimer.current = window.setTimeout(() => {
      setAuthFeedback('idle');
      resolve();
    }, duration);
  });
  const showAuthFailure = () => {
    window.clearTimeout(authFeedbackTimer.current);
    setAuthFeedback('failure');
    authFeedbackTimer.current = window.setTimeout(() => setAuthFeedback('idle'), authMotionTier === 'full' ? 760 : 0);
  };
  const accountRootRef = useRef(null);
  const [documentVisible, setDocumentVisible] = useState(() => document.visibilityState === 'visible');
  const [heroVisible, setHeroVisible] = useState(false);
  const motionTier = useAccountMotionTier({
    animationsEnabled: !lowPower3D,
    batterySaver: reducedMotion3D,
  });
  const accountMotionReduced = motionTier !== 'full';
  const showHubSection = (section) => showAllHubSections || activeHubSection === section;
  useEffect(() => {
    const updateVisibility = () => setDocumentVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', updateVisibility);
    return () => document.removeEventListener('visibilitychange', updateVisibility);
  }, []);
  useEffect(() => {
    const root = accountRootRef.current;
    const hero = root?.querySelector('.account-net-card');
    if (!hero || typeof IntersectionObserver === 'undefined') {
      setHeroVisible(Boolean(hero));
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => setHeroVisible(Boolean(entry?.isIntersecting)), { threshold: 0.08 });
    observer.observe(hero);
    return () => observer.disconnect();
  }, [user]);
  useEffect(() => {
    const root = accountRootRef.current;
    if (!root || !showAllHubSections || typeof IntersectionObserver === 'undefined') return undefined;
    const ratios = new Map();
    let updateTimer = 0;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        ratios.set(entry.target.getAttribute('data-account-section'), entry.isIntersecting ? entry.intersectionRatio : 0);
      });
      window.clearTimeout(updateTimer);
      updateTimer = window.setTimeout(() => {
        const [section, ratio] = [...ratios.entries()].sort((first, second) => second[1] - first[1])[0] || [];
        if (section && ratio > 0.2) setActiveHubSection(section);
      }, 90);
    }, { threshold: [0.2, 0.4, 0.6, 0.8] });
    root.querySelectorAll('[data-account-section]').forEach((section) => observer.observe(section));
    return () => {
      window.clearTimeout(updateTimer);
      observer.disconnect();
    };
  }, [user, showAllHubSections]);
  const pendingCollect = remoteMode ? Number(remoteStats?.pendingCounts?.collect || 0) : records.filter((record) => record.type === 'collect' && record.status === 'pending').length;
  const pendingPay = remoteMode ? Number(remoteStats?.pendingCounts?.pay || 0) : records.filter((record) => record.type === 'pay' && record.status === 'pending').length;
  const activeRecords = deduplicateItems(records.filter(isActiveLedgerRecord));
  const incomeTotal = remoteMode && Number.isFinite(Number(remoteSummary?.income))
    ? Number(remoteSummary.income)
    : accountTypeTotal(activeRecords, 'income');
  const expenditureTotal = remoteMode && Number.isFinite(Number(remoteSummary?.expenditure))
    ? Number(remoteSummary.expenditure)
    : accountTypeTotal(activeRecords, 'expenditure');
  const totalToCollect = remoteMode && Number.isFinite(Number(remoteSummary?.collect))
    ? Number(remoteSummary.collect)
    : accountTypeTotal(activeRecords, 'collect');
  const totalToPay = remoteMode && Number.isFinite(Number(remoteSummary?.pay))
    ? Number(remoteSummary.pay)
    : accountTypeTotal(activeRecords, 'pay');
  const netBalance = incomeTotal + totalToPay - totalToCollect - expenditureTotal;
  const ledgerForModes = accountLedgerRecords || (!remoteMode ? records : []);
  const modeBalances = useMemo(() => {
    const balances = { UPI: 0, Cash: 0, Cheque: 0 };
    const modeKey = (value) => Object.keys(balances).find((key) => key.toLowerCase() === String(value || '').toLowerCase());
    for (const record of ledgerForModes) {
      if (!isActiveLedgerRecord(record)) continue;
      const type = normalizeAccountType(record.type);
      const paymentMode = modeKey(record.paymentMode || record.payment_mode);
      if (!paymentMode) continue;
      const amount = accountRecordAmount(record, type);
      if (type === 'income') balances[paymentMode] += amount;
      if (type === 'expenditure') balances[paymentMode] -= amount;
      if (type === 'collect') balances[paymentMode] -= amount;
      if (type === 'pay') balances[paymentMode] += amount;
    }
    return balances;
  }, [ledgerForModes]);
  const deletedVisible = useMemo(
    () => deletedRecords.filter((record) => getTrashExpiry(record) > Date.now()),
    [deletedRecords]
  );
  const deletedPagination = usePaginatedList(deletedVisible, {
    pageSize: PAGE_SIZE,
    hasMore: remoteMode && trashHasMore,
    loading: trashLoading,
    onLoadMore: () => onLoadMoreTrash({}, trashCursor),
    resetKey: remoteMode,
  });
  const reconcileLedger = records.reduce((sum, record) => {
    let total = 0;
    if (record.paymentMode === reconcileMode) {
      if (record.type === 'income') total += Number(record.amount || 0);
      if (record.type === 'expenditure') total -= Number(record.amount || 0);
    }
    for (const settlement of record.settlements || []) {
      if (settlement.paymentMode !== reconcileMode) continue;
      total += record.type === 'collect' ? Number(settlement.amount || 0) : record.type === 'pay' ? -Number(settlement.amount || 0) : 0;
    }
    return sum + total;
  }, 0);
  const reconcileDifference = actualBalance === '' ? null : Number(actualBalance) - reconcileLedger;

  useEffect(() => {
    setProfileName(user?.name || '');
    setProfilePhone(sanitizeMobile(user?.phone || ''));
    const savedProfile = readProfileSettings(user, preferences.avatar || '🌌');
    setProfileBio(savedProfile.bio);
    setProfileAvatar(savedProfile.avatar);
    setProfileEditing(false);
  }, [user?.id, user?._id, user?.email, user?.name, user?.phone]);
  useEffect(() => {
    if (user) {
      setMode('signin');
      setStep('details');
      setPassword('');
      setConfirmPassword('');
      setOtp('');
      setVerificationToken('');
      setError('');
      setFieldErrors({});
      setNotice('');
      setBalanceRevealed(false);
      setAccountLedgerRecords(Array.isArray(cachedAccountRecords) ? cachedAccountRecords : null);
    }
  }, [Boolean(user)]);
  useEffect(() => {
    if (remoteMode && Array.isArray(cachedAccountRecords)) setAccountLedgerRecords(cachedAccountRecords);
  }, [user?.id, user?._id, remoteMode, cachedAccountRecords]);
  useEffect(() => {
    if (!remoteMode || !balanceRevealed) return undefined;
    let active = true;
    setBalanceLoading(true);
    setHubError('');
    onLoadAccountRecords()
      .then((allRecords) => {
        if (!Array.isArray(allRecords)) throw new Error('Could not load the complete account ledger.');
        if (active) setAccountLedgerRecords(deduplicateItems(allRecords));
      })
      .catch((loadError) => {
        if (active) {
          setBalanceRevealed(false);
          setHubError(loadError?.message || 'Could not load the complete account ledger.');
        }
      })
      .finally(() => {
        if (active) setBalanceLoading(false);
      });
    return () => { active = false; };
  }, [remoteMode, balanceRevealed, lastSync]);

  const changeMode = (nextMode) => {
    window.clearTimeout(authFeedbackTimer.current);
    setAuthFeedback('idle');
    setMode(nextMode);
    setStep('details');
    setPassword('');
    setConfirmPassword('');
    setOtp('');
    setVerificationToken('');
    setError('');
    setFieldErrors({});
    setNotice('');
    setPasswordMode('alphanumeric');
    if (nextMode === 'signin') {
      const hint = readPasswordModeHint(email);
      setSignInPasswordMode(hint?.passwordMode || 'alphanumeric');
      setNumericHintNeedsReset(hint?.passwordMode === 'numeric' && hint.passwordDigitLength !== OTP_DIGIT_COUNT);
    }
  };
  const updateEmailAndDetectMode = (value) => {
    updateAuthField(setEmail, value, 'email');
    const hint = readPasswordModeHint(value);
    setSignInPasswordMode(hint?.passwordMode || 'alphanumeric');
    setNumericHintNeedsReset(hint?.passwordMode === 'numeric' && hint.passwordDigitLength !== OTP_DIGIT_COUNT);
    setPassword('');
    setFieldErrors((current) => {
      const next = { ...current };
      delete next.password;
      return next;
    });
  };
  const chooseSignInMode = (nextMode) => {
    setSignInPasswordMode(nextMode);
    setPassword('');
    setError('');
    setFieldErrors({});
  };
  const choosePasswordMode = (nextMode) => {
    setPasswordMode(nextMode);
    setPassword('');
    setConfirmPassword('');
    setError('');
    setFieldErrors({});
  };
  const runBusy = async (operation) => {
    if (busyRef.current) return;
    busyRef.current = true;
    window.clearTimeout(authFeedbackTimer.current);
    setAuthFeedback('idle');
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await operation();
    } catch (operationError) {
      showAuthFailure();
      if (operationError?.status === 429) {
        const retryAfterSeconds = Number(operationError.retryAfterSeconds);
        setRateLimit({
          endpoint: operationError.endpoint || '',
          until: Date.now() + (retryAfterSeconds > 0 ? retryAfterSeconds : 60) * 1000,
        });
      }
      const rawMessage = operationError?.message || '';
      const message = operationError instanceof TypeError || /failed to fetch|network error|load failed/i.test(rawMessage)
        ? 'Network unavailable — please try again.'
        : /invalid (?:contact|email|credentials).*password/i.test(rawMessage)
          ? 'Invalid email or password.'
          : rawMessage || 'The request could not be completed. Please try again.';
      if (mode === 'forgot' && step === 'new-password' &&
        /verify your email|verification token|reset token|token.*(?:invalid|expired)|verification.*(?:invalid|expired)/i.test(message)) {
        setVerificationToken('');
        setOtp('');
        setStep('otp');
        setFieldErrors({});
        setNotice(`${message} Enter a fresh code or request another one.`);
        setError('');
        return;
      }
      const serverField = ['name', 'email', 'password', 'confirmPassword', 'otp'].includes(operationError?.field)
        ? operationError.field
        : '';
      if (mode === 'forgot' && step === 'new-password' && serverField === 'email') {
        setVerificationToken('');
        setStep('details');
        setFieldErrors({ email: message });
        setError('');
        return;
      }
      const failedField = serverField || (mode === 'signin' && /invalid email or password/i.test(message)
        ? 'password'
        : step === 'otp' && /otp|verification code/i.test(message)
          ? 'otp'
          : step === 'new-password' && /password/i.test(message)
            ? /confirm|match/i.test(message) ? 'confirmPassword' : 'password'
            : mode === 'signup' && step === 'details' && /email|already registered/i.test(message)
              ? 'email'
              : '');
      if (failedField) {
        setFieldErrors((current) => ({ ...current, [failedField]: message }));
        setError('');
      } else {
        setError(message);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const getAuthFieldError = (field) => {
    if (field === 'name' && mode === 'signup' && step === 'details' && !name.trim()) {
      return 'Please enter your name.';
    }
    if (field === 'email' && (mode === 'signin' || step === 'details')) {
      if (!email.trim()) return 'Please enter your email address.';
      if (!isValidEmail(email)) return 'Please enter a valid email address.';
    }
    if (field === 'password' && (
      mode === 'signin' || (mode === 'signup' && step === 'details') || (mode === 'forgot' && step === 'new-password')
    )) {
      const numeric = mode === 'signin' ? signInPasswordMode === 'numeric' : passwordMode === 'numeric';
      if (numeric) {
        return new RegExp(`^\\d{${OTP_DIGIT_COUNT}}$`).test(password)
          ? ''
          : `Enter exactly ${OTP_DIGIT_COUNT} digits using the wheels or keypad.`;
      }
      if (!password) return 'Please enter your password.';
      if (password.length < 8) return 'Your password must be at least 8 characters.';
      if (password.length > 128) return 'Your password must be no more than 128 characters.';
    }
    if (field === 'confirmPassword' && (
      (mode === 'signup' && step === 'details') || (mode === 'forgot' && step === 'new-password')
    )) {
      const numeric = passwordMode === 'numeric';
      if (numeric && !new RegExp(`^\\d{${OTP_DIGIT_COUNT}}$`).test(confirmPassword)) {
        return `Enter exactly ${OTP_DIGIT_COUNT} digits to confirm your password.`;
      }
      if (!numeric && !confirmPassword) return 'Please confirm your password.';
      if (password !== confirmPassword) return 'Passwords do not match.';
    }
    if (field === 'otp' && (mode === 'signup' || mode === 'forgot') && step === 'otp' &&
      !new RegExp(`^\\d{${OTP_DIGIT_COUNT}}$`).test(otp)) {
      return `Enter the ${OTP_DIGIT_COUNT}-digit verification code.`;
    }
    return '';
  };
  const validateAuthField = (field) => {
    const message = getAuthFieldError(field);
    setFieldErrors((current) => ({ ...current, [field]: message }));
    return message;
  };
  const validateCurrentAuthForm = () => {
    const fields = mode === 'signin'
      ? ['email', 'password']
      : step === 'details'
        ? mode === 'signup' ? ['name', 'email', 'password', 'confirmPassword'] : ['email']
        : step === 'otp' ? ['otp'] : ['password', 'confirmPassword'];
    const nextErrors = Object.fromEntries(fields
      .map((field) => [field, getAuthFieldError(field)])
      .filter(([, message]) => message));
    setFieldErrors(nextErrors);
    setError('');
    return Object.keys(nextErrors).length === 0;
  };
  const signIn = (event) => {
    event.preventDefault();
    if (!validateCurrentAuthForm()) return;
    runBusy(() => onSignIn({ email: email.trim(), password }, () => playAuthFeedback('success')));
  };
  const requestEmailOtp = async () => {
    if (!isValidEmail(email)) throw new Error(email.trim() ? 'Please enter a valid email address.' : 'Please enter your email address.');
    const purpose = mode === 'signup' ? 'register' : 'reset_password';
    const result = await onSendOtp(email.trim(), purpose);
    setOtp('');
    setVerificationToken('');
    setStep('otp');
    setNotice(result.message || 'Verification code sent.');
  };
  const sendCode = (event) => {
    event.preventDefault();
    if (!validateCurrentAuthForm()) return;
    runBusy(requestEmailOtp);
  };
  const verifyCode = (event) => {
    event.preventDefault();
    if (!validateCurrentAuthForm()) return;
    runBusy(async () => {
      const purpose = mode === 'signup' ? 'register' : 'reset_password';
      const result = await onVerifyOtp(email.trim(), otp, purpose);
      setVerificationToken(result.verificationToken);
      if (mode === 'signup') {
        await onSignUp({ name: name.trim(), email: email.trim(), password, passwordMode, verificationToken: result.verificationToken }, () => playAuthFeedback('success'));
      } else {
        await playAuthFeedback('success');
        setStep('new-password');
        setNotice('Email verified. Choose a new password.');
      }
    });
  };
  const saveNewPassword = (event) => {
    event.preventDefault();
    if (!validateCurrentAuthForm()) return;
    runBusy(() => onResetPassword({ email: email.trim(), password, passwordMode, verificationToken }, () => playAuthFeedback('success')));
  };
  const runHubAction = async (action) => {
    setHubError('');
    try {
      await action();
    } catch (actionError) {
      setHubError(actionError?.message || 'This action could not be completed. Please try again.');
    }
  };
  const saveProfile = async (event) => {
    event.preventDefault();
    if (profilePhone && profilePhone.length !== 10) {
      setHubError('Enter a complete 10-digit phone number, or leave it blank.');
      return;
    }
    setProfileBusy(true);
    setHubError('');
    try {
      await onUpdateProfile({ name: profileName, contactPhone: sanitizeMobile(profilePhone) });
      try {
        writeLocalStorage(profileSettingsKey(user), JSON.stringify({ bio: profileBio.trim(), avatar: profileAvatar }));
      } catch {
        throw new Error('Name and phone were saved, but this browser could not save the bio and avatar.');
      }
      setProfileEditing(false);
      setProfileSaved(true);
      window.setTimeout(() => setProfileSaved(false), 2200);
    } catch (profileError) {
      setHubError(profileError.message);
    } finally {
      setProfileBusy(false);
    }
  };
  const cancelProfileEdit = () => {
    setProfileName(user?.name || '');
    setProfilePhone(sanitizeMobile(user?.phone || ''));
    const savedProfile = readProfileSettings(user, preferences.avatar || '🌌');
    setProfileBio(savedProfile.bio);
    setProfileAvatar(savedProfile.avatar);
    setProfileEditing(false);
    setHubError('');
  };
  const toggleBalanceVisibility = async () => {
    if (balanceRevealed) {
      setBalanceRevealed(false);
      setBalanceLoading(false);
      return;
    }
    setBalanceRevealed(true);
  };
  const submitEmailChange = async (event) => {
    event.preventDefault();
    await runHubAction(async () => {
      if (emailChangeStep === 'details') {
        const result = await onSendEmailChangeOtp(newEmail.trim());
        setEmailChangeStep('otp');
        setEmailChangeMessage(result.message);
        return;
      }
      if (emailChangeStep === 'otp') {
        const result = await onVerifyEmailChangeOtp(newEmail.trim(), emailOtp);
        await onChangeEmail(newEmail.trim(), result.verificationToken);
        setEmailChangeOpen(false);
        setEmailChangeStep('details');
        setEmailOtp('');
        setNewEmail('');
        setEmailChangeMessage('');
      }
    });
  };
  const requestNotifications = async () => {
    if (!('Notification' in window)) {
      setPermission('unavailable');
      setNotificationMessage('This browser does not support notifications.');
      return;
    }
    const nextPermission = Notification.permission === 'default'
      ? await Notification.requestPermission()
      : Notification.permission;
    setPermission(nextPermission);
    setNotificationMessage(nextPermission === 'granted'
      ? 'Notifications are enabled.'
      : 'Allow notifications in your browser settings to receive alerts.');
  };
  const testNotification = async () => {
    if (!('Notification' in window)) {
      setNotificationMessage('This browser does not support notifications.');
      return;
    }
    const nextPermission = Notification.permission === 'default'
      ? await Notification.requestPermission()
      : Notification.permission;
    setPermission(nextPermission);
    if (nextPermission !== 'granted') {
      setNotificationMessage('Notification permission is not enabled.');
      return;
    }
    if (navigator.serviceWorker?.controller) {
      const registration = await navigator.serviceWorker.ready;
      await registration.showNotification('PaisaFlow test alert', {
        body: 'Your device notifications are working.',
        icon: '/icons/paisaflow.svg',
        tag: 'paisaflow-test-notification',
      });
    } else {
      new Notification('PaisaFlow test alert', { body: 'Your device notifications are working.' });
    }
    setNotificationMessage('Test notification sent.');
  };
  const saveLocalPin = async (event) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(pinValue) || pinValue !== pinConfirm) {
      setHubError('Enter the same six-digit numeric PIN twice.');
      return;
    }
    await runHubAction(async () => {
      await onEnablePinLock(pinValue);
      setPinValue('');
      setPinConfirm('');
    });
  };
  const readBackupFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    setHubError('');
    if (!file) return;
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error('Backup files must be smaller than 10 MB.');
      const parsed = JSON.parse(await file.text());
      if (parsed?.format !== 'PaisaFlow' || parsed.version !== 1 || !Array.isArray(parsed.records)) {
        throw new Error('This is not a supported PaisaFlow JSON backup.');
      }
      setBackupPreview(parsed);
    } catch (backupError) {
      setHubError(backupError.message || 'Could not read the backup file.');
    }
  };
  const submitHandler = mode === 'signin' ? signIn : step === 'details' ? sendCode : step === 'otp' ? verifyCode : saveNewPassword;
  const updateAuthField = (setter, value, field) => {
    setter(value);
    if (field) {
      setFieldErrors((current) => {
        const next = { ...current };
        delete next[field];
        if (field === 'password') delete next.confirmPassword;
        return next;
      });
    }
    if (error) setError('');
    if (authFeedback !== 'idle') {
      window.clearTimeout(authFeedbackTimer.current);
      setAuthFeedback('idle');
    }
  };
  const authTitle = mode === 'signin' ? 'Welcome back'
    : mode === 'signup' ? step === 'otp' ? 'Verify your email' : 'Create your account'
      : step === 'details' ? 'Reset your password' : step === 'otp' ? 'Verify your email' : 'Choose a new password';
  const authDescription = mode === 'signin' ? 'Unlock your personal money space.'
    : mode === 'signup' ? step === 'otp' ? `Enter the ${OTP_DIGIT_COUNT}-digit code sent to ${email}.` : 'Create your account with a name, email and password.'
      : step === 'details' ? 'Enter your email and we’ll send a one-time verification code.'
        : step === 'otp' ? `Enter the ${OTP_DIGIT_COUNT}-digit code sent to ${email}.` : 'Your email is verified. Choose a new password.';
  return <>
    {user ? <div ref={accountRootRef} className={`account-hub-shell ${accountMotionReduced ? 'account-motion-reduced' : ''}`} data-fx={motionTier} data-section={activeHubSection} data-avatar={profileAvatar} data-paused={documentVisible ? 'false' : 'true'}>
      <div className="page-title"><div><span>Your money space</span><h1>Account hub</h1></div></div>
      <section className="account-balance-panel">
        <TiltSurface className="account-net-card">
          {motionTier === 'full' && heroVisible && documentVisible && <Suspense fallback={null}><AccountAurora accent={ACCOUNT_SECTION_ACCENTS[activeHubSection] || ACCOUNT_SECTION_ACCENTS.profile} /></Suspense>}
          <div className="account-net-heading"><div><span>LIVE LEDGER</span><h2>Net balance</h2></div><motion.button type="button" className={`vault-toggle ${balanceRevealed ? 'revealed' : ''}`} aria-label={balanceRevealed ? 'Hide net balance and payment breakdown' : 'Reveal net balance and payment breakdown'} aria-pressed={balanceRevealed} onClick={toggleBalanceVisibility} whileTap={accountMotionReduced ? undefined : { scale: 0.96, rotateX: 8 }}><span className="vault-toggle-icon"><AnimatePresence mode="wait" initial={false}><motion.span key={balanceRevealed ? 'unlocked' : 'locked'} initial={accountMotionReduced ? false : { rotateY: -90, scale: 0.5, opacity: 0 }} animate={{ rotateY: 0, scale: 1, opacity: 1 }} exit={accountMotionReduced ? undefined : { rotateY: 90, scale: 0.5, opacity: 0 }} transition={accountMotionReduced ? { duration: 0 } : { type: 'spring', stiffness: 280, damping: 18 }}>{balanceRevealed ? <Unlock size={19} /> : <Lock size={19} />}</motion.span></AnimatePresence></span><span className="vault-toggle-copy"><b>{balanceRevealed ? 'Hide' : 'Reveal'}</b><small>{balanceRevealed ? 'Vault open' : 'Vault sealed'}</small></span><span className="vault-toggle-eye">{balanceRevealed ? <Eye size={14} /> : <EyeOff size={14} />}</span></motion.button></div>
          <div className="vault-balance-stage">
            <div className="vault-orbit-layer" aria-hidden="true"><i className="vault-orbit orbit-a" /><i className="vault-orbit orbit-b" /><span className="vault-coin coin-a">₹</span><span className="vault-coin coin-b">₹</span><span className="vault-coin coin-c">✦</span></div>
            <motion.strong key={balanceRevealed ? `balance-${netBalance}` : 'balance-hidden'} initial={balanceRevealed && !accountMotionReduced ? { opacity: 0, rotateX: -45, y: 7, filter: 'blur(8px)' } : false} animate={{ opacity: 1, rotateX: 0, y: 0, filter: 'blur(0px)' }} transition={accountMotionReduced ? { duration: 0 } : { type: 'spring', stiffness: 170, damping: 20 }}>{balanceRevealed ? rupees(netBalance) : '₹ ••••••'}</motion.strong>
          </div>
          <small>Income + To Pay − To Collect − Expenditure</small>
          {balanceRevealed && <div className="payment-mode-ledger">
            <div className="payment-mode-heading"><b>Payment-mode net</b>{balanceLoading && <LoaderCircle size={16} className="inline-spinner" aria-label="Loading complete ledger" />}</div>
            {balanceLoading && !accountLedgerRecords
              ? <p>Loading complete ledger…</p>
              : accountLedgerRecords || !remoteMode
                ? <div className="payment-mode-values">{Object.entries(modeBalances).map(([modeName, amount]) => <span key={modeName}><small>{modeName}</small><b>{rupees(amount)}</b></span>)}</div>
                : <p>Payment-mode details are unavailable until the complete ledger loads.</p>}
          </div>}
        </TiltSurface>
        <div className="account-module-balances">
          {[
            ['income', 'Total Income', incomeTotal],
            ['expenditure', 'Total Expenditure', expenditureTotal],
            ['collect', 'To Collect', totalToCollect],
            ['pay', 'To Pay', totalToPay],
          ].map(([type, label, amount]) => <TiltSurface as="article" key={type} className={`balance-mini balance-${type}`}><span>{label}</span><b><AnimatedAccountCurrency value={amount} fullMotion={motionTier === 'full'} animateChanges={!remoteMode} /></b></TiltSurface>)}
        </div>
      </section>
      <nav className="account-section-launcher" aria-label="Account sections">
        <div className="account-launcher-heading"><div><span>COMMAND DECK</span><b>Jump to a section</b></div><div className="account-view-toggle" role="group" aria-label="Section display"><button type="button" aria-pressed={showAllHubSections} onClick={() => setShowAllHubSections(true)}>All Sections</button><button type="button" aria-pressed={!showAllHubSections} onClick={() => setShowAllHubSections(false)}>Compact View</button></div></div>
        <div className="account-launcher-grid">
          {[
            ['profile', 'Profile', UserRound],
            ['stats', 'Quick Stats', BarChart3],
            ['export', 'Export & Restore', Archive],
            ['deleted', 'Recently Deleted', Trash2],
            ['reconciliation', 'Reconciliation', Scale],
            ['preferences', 'Preferences', Settings2],
            ['session', 'Session', Shield],
          ].map(([section, label, SectionIcon]) => <TiltSurface as="button" type="button" key={section} className={`account-launcher-card ${activeHubSection === section && !showAllHubSections ? 'active' : ''}`} aria-pressed={activeHubSection === section && !showAllHubSections} onClick={() => { setActiveHubSection(section); setShowAllHubSections(false); }}><span><SectionIcon size={16} /></span><b>{label}</b></TiltSurface>)}
        </div>
      </nav>
      {showHubSection('profile') && <TiltSurface as="section" className="hub-section identity-section" data-account-section="profile" data-active={activeHubSection === 'profile'}>
        <div className="hub-section-head"><div><span>HOLOGRAPHIC IDENTITY</span><h2>Your profile</h2></div><b className="status-pill">{remoteMode ? 'CLOUD ACCOUNT' : 'LOCAL PROFILE'}</b></div>
        <TiltSurface className="identity-card">
          <div className="identity-avatar"><span>{profileAvatar}</span><small>PAISAFLOW</small></div>
          <div className="identity-copy"><h3>{user.name || profileName || 'Money explorer'}</h3><p>{user.email}</p><span>{profileBio || 'Money tracker'} · INR (₹)</span></div>
        </TiltSurface>
        {!profileEditing && <div className="hub-actions profile-edit-actions"><button type="button" className="hub-action" onClick={() => setProfileEditing(true)}><Pencil size={16} />Edit profile</button></div>}
        <form className="profile-form" onSubmit={saveProfile}>
          <label>Display name<input value={profileName} maxLength={80} disabled={!profileEditing} onChange={(event) => setProfileName(event.target.value)} required /></label>
          <label>Email / handle<input value={user.email || ''} readOnly aria-describedby="email-edit-note" /></label>
          <small id="email-edit-note">Changing your sign-in email requires the separate OTP verification flow below.</small>
          <label>Phone<input inputMode="numeric" value={profilePhone} maxLength={10} disabled={!profileEditing} onChange={(event) => setProfilePhone(sanitizeMobile(event.target.value))} onPaste={(event) => { event.preventDefault(); setProfilePhone(sanitizeMobile(event.clipboardData.getData('text'))); }} placeholder="10-digit mobile number" /></label>
          <label>Bio / role tag<input value={profileBio} maxLength={80} disabled={!profileEditing} onChange={(event) => setProfileBio(event.target.value)} placeholder="e.g. Personal finance" /></label>
          <label>Holo badge<SciFiSelect label="Holo badge" disabled={!profileEditing} value={profileAvatar} onChange={setProfileAvatar} options={[
            { value: '🌌', label: 'Cosmic orbit' }, { value: '💎', label: 'Prism core' }, { value: '🪐', label: 'Planet ring' }, { value: '⚡', label: 'Energy spark' }, { value: '🌠', label: 'Star trail' },
          ]} /></label>
          {profileEditing && <div className="hub-actions"><button className="save-button" type="submit" disabled={profileBusy}>{profileBusy ? 'Saving profile…' : profileSaved ? 'Profile saved ✓' : 'Save profile'}</button><button type="button" className="hub-action" disabled={profileBusy} onClick={cancelProfileEdit}>Cancel</button></div>}
        </form>
        <div className="email-change">
          {!emailChangeOpen
            ? <button className="hub-action compact-action" onClick={() => { setEmailChangeOpen(true); setEmailChangeMessage(''); }}>Change sign-in email</button>
            : <form onSubmit={submitEmailChange}>
              {emailChangeStep === 'details'
                ? <label>New sign-in email<input type="email" autoComplete="email" value={newEmail} onChange={(event) => setNewEmail(event.target.value)} required /></label>
                : <div className="auth-otp-field">
                  <span className="auth-wheel-label">EMAIL VERIFICATION CODE</span>
                  <CombinationWheelLock
                    value={emailOtp}
                    onChange={setEmailOtp}
                    muted={silent || !soundPreferences.combination}
                    reducedMotion={accountMotionReduced}
                    label="Email verification code"
                  />
                </div>}
              <div><button className="hub-action compact-action" type="submit" disabled={emailChangeStep === 'otp' && emailOtp.length !== OTP_DIGIT_COUNT}>{emailChangeStep === 'details' ? 'Send verification code' : 'Verify & update email'}</button><button type="button" className="hub-action compact-action" onClick={() => { setEmailChangeOpen(false); setEmailChangeStep('details'); }}>Cancel</button></div>
              {emailChangeMessage && <small role="status">{emailChangeMessage}</small>}
            </form>}
        </div>
      </TiltSurface>}
      {showHubSection('stats') && <TiltSurface as="section" className="hub-section" data-account-section="stats" data-active={activeHubSection === 'stats'}>
        <div className="hub-section-head"><div><span>LEDGER PULSE</span><h2>Quick stats</h2></div></div>
        <div className="hub-stat-grid">
          <TiltSurface as="article"><span>Active records</span><b>{remoteMode ? Number(remoteStats?.totalCount ?? records.length) : records.filter(isActiveLedgerRecord).length}</b><small>{remoteMode ? 'cloud ledger' : 'browser ledger'}</small></TiltSurface>
          <TiltSurface as="article"><span>To collect</span><b>{pendingCollect}</b><small>open balances</small></TiltSurface>
          <TiltSurface as="article"><span>To pay</span><b>{pendingPay}</b><small>open balances</small></TiltSurface>
          <TiltSurface as="article"><span>Last sync</span><b>{remoteMode ? lastSync ? new Date(lastSync).toLocaleTimeString() : 'Ready' : 'Not synced'}</b><small>{remoteMode ? 'cloud session' : 'browser backup'}</small></TiltSurface>
        </div>
        {balanceRevealed && <div className="stats-mode-ledger" aria-label="Payment-mode net balances">
          {(accountLedgerRecords || !remoteMode)
            ? Object.entries(modeBalances).map(([modeName, amount]) => <span key={modeName}><small>{modeName}</small><b>{rupees(amount)}</b></span>)
            : <span role="status">Loading payment-mode balances…</span>}
        </div>}
      </TiltSurface>}
      {showHubSection('export') && <TiltSurface as="section" className="hub-section" data-account-section="export" data-active={activeHubSection === 'export'}>
        <div className="hub-section-head"><div><span>PORTABLE LEDGER</span><h2>Export & restore</h2></div></div>
        <p className="hub-description">Save a full JSON snapshot or export ledger entries by category. Restore a PaisaFlow JSON backup to this device.</p>
        <div className="hub-actions">
          <button className="hub-action" onClick={() => runHubAction(onExportCsv)}><Download size={17} />Download full CSV</button>
          <button className="hub-action" onClick={() => runHubAction(onExportJson)}><Download size={17} />Download full JSON</button>
          <label className={`hub-action file-action ${remoteMode ? 'disabled' : ''}`}><input type="file" accept="application/json,.json" disabled={remoteMode} onChange={readBackupFile} />Import JSON backup</label>
        </div>
        {remoteMode && <p className="hub-hint">Import is local-only. Exporting cloud transactions is available.</p>}
        {backupPreview && <div className="backup-preview"><b>Backup preview</b><span>{backupPreview.records.length} records · {(backupPreview.reminders || []).length} reminders</span><div><button className="hub-action" onClick={() => setBackupPreview(null)}>Cancel</button><button className="hub-action danger-action" disabled={remoteMode} onClick={() => runHubAction(() => { onImportBackup(backupPreview); setBackupPreview(null); })}>Merge into this device</button></div></div>}
      </TiltSurface>}
      {showHubSection('deleted') && <TiltSurface as="section" className="hub-section" data-account-section="deleted" data-active={activeHubSection === 'deleted'}>
        <div className="hub-section-head"><div><span>RECOVERY WINDOW</span><h2>Recently deleted</h2></div><button className="hub-action compact-action" disabled={trashLoading} onClick={() => { deletedPagination.reset(); return runHubAction(onOpenTrash); }}>{trashLoading ? 'Loading…' : 'Refresh trash'}</button></div>
        <p className="hub-description">Restore deleted records within 30 days, or permanently remove them.</p>
        {trashError && <p className="form-error" role="alert">{trashError}</p>}
        {deletedPagination.totalCount || (remoteMode && trashHasMore) ? <>
          {deletedPagination.totalCount ? <div className="trash-list">{deletedPagination.items.map((record) => <TiltSurface as="article" key={record.id}><div><b>{record.name}</b><span>{MODULES[record.type]?.short} · {rupees(record.amount)} · {record.deletedAt ? new Date(record.deletedAt).toLocaleDateString() : 'Recently deleted'}</span></div><button className="hub-action compact-action" onClick={() => runHubAction(() => onRestoreDeleted(record))}>Restore</button><button className="hub-action compact-action danger-action" onClick={() => onRequestConfirm({ title: 'Permanently delete this record?', message: 'This record will be removed immediately and cannot be restored.', confirmLabel: 'Permanently delete', onConfirm: () => runHubAction(() => onPermanentlyDelete(record)) })}>Delete</button></TiltSurface>)}</div> : <p className="hub-empty">No available records in this batch; load more to continue.</p>}
          <PaginationFooter
            visibleCount={deletedPagination.visibleCount}
            totalCount={remoteMode && trashHasMore ? null : remoteMode ? trashTotalCount : deletedPagination.totalCount}
            hasMore={deletedPagination.canLoadMore}
            loading={trashLoading}
            onLoadMore={deletedPagination.loadMore}
            pageSize={PAGE_SIZE}
          />
        </> : <p className="hub-empty">No recently deleted records are available.</p>}
      </TiltSurface>}
      {showHubSection('reconciliation') && <TiltSurface as="section" className="hub-section" data-account-section="reconciliation" data-active={activeHubSection === 'reconciliation'}>
        <div className="hub-section-head"><div><span>REALITY CHECK</span><h2>Balance reconciliation</h2></div></div>
        <p className="hub-description">Compare your actual balance with income, expenditure, and completed settlements in the selected payment mode.</p>
        <div className="reconcile-controls"><label>Payment mode<SciFiSelect label="Reconciliation payment mode" value={reconcileMode} onChange={setReconcileMode} options={['UPI', 'Cash', 'Cheque']} /></label><label>Actual balance (₹)<input type="number" step="0.01" value={actualBalance} onChange={(event) => setActualBalance(event.target.value)} placeholder="Enter your actual balance" /></label></div>
        <div className="reconcile-result"><span>Ledger net for loaded records</span><b>{rupees(reconcileLedger)}</b>{reconcileDifference !== null && <small className={Math.abs(reconcileDifference) < 0.01 ? 'balanced' : 'mismatch'}>{Math.abs(reconcileDifference) < 0.01 ? 'Balances match ✓' : `${rupees(reconcileDifference)} ${reconcileDifference > 0 ? 'unrecorded' : 'over-recorded'} difference`}</small>}</div>
      </TiltSurface>}
      {showHubSection('preferences') && <TiltSurface as="section" className="hub-section" data-account-section="preferences" data-active={activeHubSection === 'preferences'}>
        <div className="hub-section-head"><div><span>DEVICE & MOTION</span><h2>Preferences</h2></div></div>
        <div className="preference-grid">
          <label>Default reminder lead<SciFiSelect label="Default reminder lead" value={preferences.reminderLead || 'due-date'} onChange={(value) => onPreferencesChange((current) => ({ ...current, reminderLead: value }))} options={[{ value: 'due-date', label: 'On due date' }, { value: '1-day', label: '1 day before' }]} /></label>
          <label>Default payment mode<SciFiSelect label="Default payment mode" value={preferences.paymentMode || 'UPI'} onChange={(value) => onPreferencesChange((current) => ({ ...current, paymentMode: value }))} options={['UPI', 'Cash', 'Cheque']} /></label>
        </div>
        <div className="preference-row"><span><b>3D Sci-Fi animations</b><small>GPU-friendly motion across the app</small></span><button className={`toggle-pill ${lowPower3D ? 'off' : 'on'}`} role="switch" aria-checked={!lowPower3D} aria-pressed={!lowPower3D} onClick={() => onLowPower3DChange((value) => !value)}>{lowPower3D ? 'Off' : 'On'}</button></div>
        <div className="preference-row"><span><b>Reduced / Battery Saver 3D</b><small>Lower movement and visual load</small></span><button className={`toggle-pill ${reducedMotion3D ? 'on' : 'off'}`} role="switch" aria-checked={reducedMotion3D} aria-pressed={reducedMotion3D} onClick={() => onReducedMotion3DChange((value) => !value)}>{reducedMotion3D ? 'On' : 'Off'}</button></div>
        <div className="preference-row"><span><b>Sound & haptics</b><small>{silent ? 'All audio cues muted' : 'Audio cues enabled'}</small></span><button className={`toggle-pill ${silent ? 'off' : 'on'}`} role="switch" aria-label={silent ? 'Enable all sounds' : 'Mute all sounds'} aria-checked={!silent} aria-pressed={!silent} onClick={() => onSilentChange(!silent)}>{silent ? 'Muted' : 'On'}</button></div>
        {[
          ['income', 'Earnings sound'],
          ['expenditure', 'Expenditure sound'],
          ['delete', 'Delete sound'],
          ['combination', 'Combination wheel tick'],
        ].map(([soundType, label]) => <div className="preference-row" key={soundType}><span><b>{label}</b><small>{soundPreferences[soundType] && !silent ? 'Enabled' : 'Muted'}</small></span><button className={`toggle-pill ${soundPreferences[soundType] && !silent ? 'on' : 'off'}`} role="switch" aria-label={`${soundPreferences[soundType] ? 'Disable' : 'Enable'} ${label.toLowerCase()}`} aria-checked={soundPreferences[soundType]} aria-pressed={soundPreferences[soundType]} disabled={silent} onClick={() => onSoundPreferencesChange((current) => ({ ...current, [soundType]: !current[soundType] }))}>{soundPreferences[soundType] ? 'On' : 'Off'}</button></div>)}
        <div className="preference-row"><span><b>Haptic feedback</b><small>{hapticsEnabled ? 'Short device vibration after successful actions' : 'Disabled or unsupported on this device'}</small></span><button className={`toggle-pill ${hapticsEnabled ? 'on' : 'off'}`} role="switch" aria-label={hapticsEnabled ? 'Disable haptic feedback' : 'Enable haptic feedback'} aria-checked={hapticsEnabled} aria-pressed={hapticsEnabled} onClick={() => onHapticsChange(!hapticsEnabled)}>{hapticsEnabled ? 'On' : 'Off'}</button></div>
        <div className="preference-row"><span><b>Notifications</b><small>Device permission: {permission}</small></span><button className="hub-action compact-action" onClick={() => runHubAction(requestNotifications)}>Enable</button></div>
        <button className="hub-action" onClick={() => runHubAction(testNotification)}>Test notification now</button>
        {notificationMessage && <p className="hub-hint" role="status">{notificationMessage}</p>}
        <div className="pin-preference">
          <div className="preference-row"><span><b>Auto-lock PIN</b><small>{pinLockEnabled ? 'Locks after 5 minutes idle' : 'Optional local screen privacy lock'}</small></span><b className={`status-pill ${pinLockEnabled ? 'connected' : ''}`}>{pinLockEnabled ? 'ENABLED' : 'OFF'}</b></div>
          {pinLockEnabled
            ? <div className="hub-actions"><button className="hub-action" onClick={onLockNow}>Lock now</button><button className="hub-action danger-action" onClick={() => onRequestConfirm({ title: 'Disable the local PIN lock?', message: 'Anyone with access to this device can open the local tracker without entering your PIN.', confirmLabel: 'Disable PIN', onConfirm: onDisablePinLock })}>Disable PIN</button></div>
            : <form className="pin-setup" onSubmit={saveLocalPin}><label>Choose a six-digit PIN<input type="password" inputMode="numeric" autoComplete="new-password" value={pinValue} onChange={(event) => setPinValue(event.target.value.replace(/\D/g, '').slice(0, 6))} minLength={6} maxLength={6} required /></label><label>Confirm PIN<input type="password" inputMode="numeric" autoComplete="new-password" value={pinConfirm} onChange={(event) => setPinConfirm(event.target.value.replace(/\D/g, '').slice(0, 6))} minLength={6} maxLength={6} required /></label><button className="hub-action" type="submit">Enable five-minute lock</button><small>This is a local screen lock only; it does not encrypt data or replace account security.</small></form>}
        </div>
        <p className="hub-hint">System reduced-motion preference is {systemReducedMotion ? 'active' : 'not active'}.</p>
      </TiltSurface>}
      {showHubSection('session') && <TiltSurface as="section" className="hub-section" data-account-section="session" data-active={activeHubSection === 'session'}>
        <div className="hub-section-head session-section-head"><div><span>SESSION STATUS</span><h2>Account session</h2></div>{user && remoteMode && <button type="button" className="top-signout-button" onClick={onRequestSignOut} disabled={isAuthHydrating}>Sign out</button>}<b className={`status-pill ${remoteMode ? 'connected' : ''}`}>{isAuthHydrating ? 'RESTORING' : remoteMode ? 'ACTIVE' : 'LOCAL'}</b></div>
        <p className="hub-description">{remoteMode ? `Signed in as ${user.email}. Your account session is active.` : 'Your current ledger is stored in this browser.'}</p>
        <div className="hub-actions"><button className="hub-action" disabled={remoteLoading || isAuthHydrating} onClick={() => runHubAction(onForceSync)}>{remoteLoading ? 'Refreshing…' : 'Refresh account data'}</button></div>
      </TiltSurface>}
      {!remoteMode && showHubSection('session') && <TiltSurface as="section" className="hub-section wipe-section" data-account-section="session" data-active={activeHubSection === 'session'}>
        <div className="hub-section-head"><div><span>PROTECTED ACTION</span><h2>Clear local data</h2></div></div>
        <p className="hub-description">This only clears records and reminders stored in this browser.</p>
        {wipeStep === 0
          ? <button className="hub-action danger-action" onClick={() => setWipeStep(1)}>Start two-step clear</button>
          : <div className="wipe-confirm"><label>Type WIPE to confirm<input value={wipeConfirm} onChange={(event) => setWipeConfirm(event.target.value)} /></label><div><button className="hub-action" onClick={() => { setWipeStep(0); setWipeConfirm(''); }}>Cancel</button><button className="hub-action danger-action" disabled={wipeConfirm !== 'WIPE'} onClick={() => { onClear(); setWipeStep(0); setWipeConfirm(''); }}>Clear device data</button></div></div>}
      </TiltSurface>}
    </div> : <section className={`auth-experience auth-${mode} ${compactAuth ? 'auth-inline' : ''}`} data-fx={authMotionTier} data-auth-feedback={authFeedback}>
      {!compactAuth && <div className="auth-hero">
        <div className="auth-kicker"><i /> PAISAFLOW <span>•</span> MONEY IN MOTION</div>
        <h1>Make money<br /><em>move beautifully.</em></h1>
        <p>A brighter space for every earning, expense, and rupee you’re managing.</p>
        <div className="auth-tags"><span>INCOME</span><span>SPENDING</span><span>BALANCES</span></div>
        <div className="auth-orbit" aria-hidden="true">
          <div className="orbit-ring ring-one" /><div className="orbit-ring ring-two" />
          <div className="orbit-globe auth-lock-shell"><LockKeyhole className="auth-lock-icon" size={40} /><i>SECURE</i></div>
          <KeyRound className="auth-metal-key" size={54} />
          <span className="auth-lock-spark spark-one" /><span className="auth-lock-spark spark-two" /><span className="auth-lock-shockwave" />
          <div className="orbit-chip chip-income"><b>↗</b> Income</div>
          <div className="orbit-chip chip-spend"><b>✦</b> Spending</div>
          <div className="orbit-chip chip-balance">YOUR MONEY · YOUR FLOW</div>
        </div>
      </div>}
      <TiltSurface className="auth-panel">
        {!compactAuth && <button type="button" className="auth-home auth-home-inline" onClick={onBackToTracker}>← Back to tracker</button>}
        {(mode === 'signin' || (mode === 'signup' && step === 'details')) && <div className="auth-tabs" role="tablist" aria-label="Account options">
          <button type="button" role="tab" aria-selected={mode === 'signin'} className={mode === 'signin' ? 'active' : ''} onClick={() => changeMode('signin')}>Sign in</button>
          <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'active' : ''} onClick={() => changeMode('signup')}>Create account</button>
        </div>}
        {mode === 'forgot' && <button type="button" className="auth-back" onClick={() => changeMode('signin')}>← Back to sign in</button>}
        <div className="auth-form-heading"><span>{mode === 'signin' ? 'YOUR PERSONAL MONEY SPACE' : mode === 'signup' ? 'A FRESH START' : 'ACCOUNT RECOVERY'}</span><h2>{authTitle}</h2><p>{authDescription}</p></div>
        {mode !== 'signin' && <div className={`auth-progress progress-${step}`} aria-hidden="true"><i /><i /><i /></div>}
        <form className="signin-form auth-form" noValidate onSubmit={submitHandler}>
        {mode === 'signin' && <>
          <label className={fieldErrors.email ? 'auth-field-invalid' : ''}>Email<input type="email" value={email} onChange={(event) => updateEmailAndDetectMode(event.target.value)} onBlur={() => validateAuthField('email')} autoComplete="email" required aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? 'auth-error-email' : undefined} />{fieldErrors.email && <small id="auth-error-email" className="auth-field-error" role="alert">{fieldErrors.email}</small>}</label>
          {signInPasswordMode === 'numeric' ? <>
            <span className="auth-wheel-label">6-DIGIT NUMERIC PASSWORD</span>
            <CombinationWheelLock
              value={password}
              onChange={(nextPassword) => updateAuthField(setPassword, nextPassword, 'password')}
              muted={silent || !soundPreferences.combination}
              reducedMotion={authMotionTier !== 'full'}
              label="Numeric password"
              variant="padlock"
              invalid={Boolean(fieldErrors.password)}
              errorMessage={fieldErrors.password}
              errorId="auth-error-password"
              onBlur={() => validateAuthField('password')}
            />
            {numericHintNeedsReset && <p className="auth-legacy-hint" role="status">Older numeric passwords must be reset to six digits.</p>}
            <button type="button" className="text-button auth-mode-switch" onClick={() => chooseSignInMode('alphanumeric')}>Use alphanumeric password instead</button>
          </> : <>
            <label className={fieldErrors.password ? 'auth-field-invalid' : ''}>Password<input type="password" value={password} onChange={(event) => updateAuthField(setPassword, event.target.value, 'password')} onBlur={() => validateAuthField('password')} autoComplete="current-password" minLength={8} maxLength={128} required aria-invalid={Boolean(fieldErrors.password)} aria-describedby={fieldErrors.password ? 'auth-error-password' : undefined} />{fieldErrors.password && <small id="auth-error-password" className="auth-field-error" role="alert">{fieldErrors.password}</small>}</label>
            <button type="button" className="text-button auth-mode-switch" onClick={() => chooseSignInMode('numeric')}>Use numeric 6-wheel lock instead</button>
          </>}
          <button type="button" className="text-button align-right" onClick={() => changeMode('forgot')}>Forgot password?</button>
          <button className="save-button" type="submit" disabled={busy || isRateLimited('login')} aria-busy={busy}>{busy && <LoaderCircle className="inline-spinner" size={17} aria-hidden="true" />}{busy ? 'Signing in…' : 'Sign in'}</button>
          <p className="switch-auth">New here? <button type="button" className="text-button" onClick={() => changeMode('signup')}>Create an account</button></p>
        </>}
        {mode === 'signup' && step === 'details' && <>
          <label className={fieldErrors.name ? 'auth-field-invalid' : ''}>Name<input value={name} onChange={(event) => updateAuthField(setName, event.target.value, 'name')} onBlur={() => validateAuthField('name')} autoComplete="name" maxLength={80} required aria-invalid={Boolean(fieldErrors.name)} aria-describedby={fieldErrors.name ? 'auth-error-name' : undefined} />{fieldErrors.name && <small id="auth-error-name" className="auth-field-error" role="alert">{fieldErrors.name}</small>}</label>
          <label className={fieldErrors.email ? 'auth-field-invalid' : ''}>Email<input type="email" value={email} onChange={(event) => updateAuthField(setEmail, event.target.value, 'email')} onBlur={() => validateAuthField('email')} autoComplete="email" required aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? 'auth-error-email' : undefined} />{fieldErrors.email && <small id="auth-error-email" className="auth-field-error" role="alert">{fieldErrors.email}</small>}</label>
          {passwordMode === 'numeric' ? <>
            <div className="auth-password-wheel-field">
              <span className="auth-wheel-label">SET 6-DIGIT PASSWORD</span>
              <CombinationWheelLock value={password} onChange={(value) => updateAuthField(setPassword, value, 'password')} muted={silent || !soundPreferences.combination} reducedMotion={authMotionTier !== 'full'} label="New numeric password" variant="shield" invalid={Boolean(fieldErrors.password)} errorMessage={fieldErrors.password} errorId="auth-error-password" onBlur={() => validateAuthField('password')} />
            </div>
            <div className="auth-password-wheel-field">
              <span className="auth-wheel-label">CONFIRM PASSWORD</span>
              <CombinationWheelLock value={confirmPassword} onChange={(value) => updateAuthField(setConfirmPassword, value, 'confirmPassword')} muted={silent || !soundPreferences.combination} reducedMotion={authMotionTier !== 'full'} label="Confirm numeric password" invalid={Boolean(fieldErrors.confirmPassword)} errorMessage={fieldErrors.confirmPassword} errorId="auth-error-confirm-password" onBlur={() => validateAuthField('confirmPassword')} />
            </div>
            <button type="button" className="text-button auth-mode-switch" onClick={() => choosePasswordMode('alphanumeric')}>Use alphanumeric password instead</button>
          </> : <>
            <label className={fieldErrors.password ? 'auth-field-invalid' : ''}>Password<input type="password" value={password} onChange={(event) => updateAuthField(setPassword, event.target.value, 'password')} onBlur={() => validateAuthField('password')} autoComplete="new-password" minLength={8} maxLength={128} required aria-invalid={Boolean(fieldErrors.password)} aria-describedby={fieldErrors.password ? 'auth-error-password' : undefined} />{fieldErrors.password && <small id="auth-error-password" className="auth-field-error" role="alert">{fieldErrors.password}</small>}</label>
            <label className={fieldErrors.confirmPassword ? 'auth-field-invalid' : ''}>Confirm password<input type="password" value={confirmPassword} onChange={(event) => updateAuthField(setConfirmPassword, event.target.value, 'confirmPassword')} onBlur={() => validateAuthField('confirmPassword')} autoComplete="new-password" minLength={8} maxLength={128} required aria-invalid={Boolean(fieldErrors.confirmPassword)} aria-describedby={fieldErrors.confirmPassword ? 'auth-error-confirm-password' : undefined} />{fieldErrors.confirmPassword && <small id="auth-error-confirm-password" className="auth-field-error" role="alert">{fieldErrors.confirmPassword}</small>}</label>
            <button type="button" className="text-button auth-mode-switch" onClick={() => choosePasswordMode('numeric')}>Use numeric 6-digit password instead</button>
          </>}
          <button className="save-button" type="submit" disabled={busy || isRateLimited('send-otp')} aria-busy={busy}>{busy && <LoaderCircle className="inline-spinner" size={17} aria-hidden="true" />}{busy ? 'Sending code…' : 'Send email OTP'}</button>
          <p className="switch-auth">Already registered? <button type="button" className="text-button" onClick={() => changeMode('signin')}>Sign in</button></p>
        </>}
        {mode === 'forgot' && step === 'details' && <>
          <label className={fieldErrors.email ? 'auth-field-invalid' : ''}>Email<input type="email" value={email} onChange={(event) => updateAuthField(setEmail, event.target.value, 'email')} onBlur={() => validateAuthField('email')} autoComplete="email" required aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? 'auth-error-email' : undefined} />{fieldErrors.email && <small id="auth-error-email" className="auth-field-error" role="alert">{fieldErrors.email}</small>}</label>
          <button className="save-button" type="submit" disabled={busy || isRateLimited('send-otp')} aria-busy={busy}>{busy && <LoaderCircle className="inline-spinner" size={17} aria-hidden="true" />}{busy ? 'Sending code…' : 'Send OTP'}</button>
        </>}
        {(mode === 'signup' || mode === 'forgot') && step === 'otp' && <>
          <div className="auth-otp-field">
            <span className="auth-wheel-label">6-DIGIT VERIFICATION CODE</span>
          <CombinationWheelLock
            value={otp}
            onChange={(nextOtp) => updateAuthField(setOtp, nextOtp, 'otp')}
            muted={silent || !soundPreferences.combination}
            reducedMotion={authMotionTier !== 'full'}
            label="One-time password"
            variant="compact"
            invalid={Boolean(fieldErrors.otp)}
            errorMessage={fieldErrors.otp}
            errorId="auth-error-otp"
            onBlur={() => validateAuthField('otp')}
          />
            <small>Paste a code or focus a dial and type.</small>
          </div>
          <button className="save-button" type="submit" disabled={busy || isRateLimited('verify-otp') || (mode === 'signup' && isRateLimited('register'))} aria-busy={busy}>{busy && <LoaderCircle className="inline-spinner" size={17} aria-hidden="true" />}{busy ? 'Verifying…' : mode === 'signup' ? 'Verify and create account' : 'Verify OTP'}</button>
          <p className="switch-auth">Didn’t get a code? <button type="button" className="text-button" disabled={busy || isRateLimited('send-otp')} onClick={() => runBusy(requestEmailOtp)}>Resend OTP</button></p>
        </>}
        {mode === 'forgot' && step === 'new-password' && <>
          {passwordMode === 'numeric' ? <>
            <div className="auth-password-wheel-field">
              <span className="auth-wheel-label">SET 6-DIGIT PASSWORD</span>
              <CombinationWheelLock value={password} onChange={(value) => updateAuthField(setPassword, value, 'password')} muted={silent || !soundPreferences.combination} reducedMotion={authMotionTier !== 'full'} label="New numeric password" variant="shield" invalid={Boolean(fieldErrors.password)} errorMessage={fieldErrors.password} errorId="auth-error-password" onBlur={() => validateAuthField('password')} />
            </div>
            <div className="auth-password-wheel-field">
              <span className="auth-wheel-label">CONFIRM PASSWORD</span>
              <CombinationWheelLock value={confirmPassword} onChange={(value) => updateAuthField(setConfirmPassword, value, 'confirmPassword')} muted={silent || !soundPreferences.combination} reducedMotion={authMotionTier !== 'full'} label="Confirm numeric password" invalid={Boolean(fieldErrors.confirmPassword)} errorMessage={fieldErrors.confirmPassword} errorId="auth-error-confirm-password" onBlur={() => validateAuthField('confirmPassword')} />
            </div>
            <button type="button" className="text-button auth-mode-switch" onClick={() => choosePasswordMode('alphanumeric')}>Use alphanumeric password instead</button>
          </> : <>
            <label className={fieldErrors.password ? 'auth-field-invalid' : ''}>New password<input type="password" value={password} onChange={(event) => updateAuthField(setPassword, event.target.value, 'password')} onBlur={() => validateAuthField('password')} autoComplete="new-password" minLength={8} maxLength={128} required aria-invalid={Boolean(fieldErrors.password)} aria-describedby={fieldErrors.password ? 'auth-error-password' : undefined} />{fieldErrors.password && <small id="auth-error-password" className="auth-field-error" role="alert">{fieldErrors.password}</small>}</label>
            <label className={fieldErrors.confirmPassword ? 'auth-field-invalid' : ''}>Confirm new password<input type="password" value={confirmPassword} onChange={(event) => updateAuthField(setConfirmPassword, event.target.value, 'confirmPassword')} onBlur={() => validateAuthField('confirmPassword')} autoComplete="new-password" minLength={8} maxLength={128} required aria-invalid={Boolean(fieldErrors.confirmPassword)} aria-describedby={fieldErrors.confirmPassword ? 'auth-error-confirm-password' : undefined} />{fieldErrors.confirmPassword && <small id="auth-error-confirm-password" className="auth-field-error" role="alert">{fieldErrors.confirmPassword}</small>}</label>
            <button type="button" className="text-button auth-mode-switch" onClick={() => choosePasswordMode('numeric')}>Use numeric 6-digit password instead</button>
          </>}
          <button className="save-button" type="submit" disabled={busy || isRateLimited('reset-password')} aria-busy={busy}>{busy && <LoaderCircle className="inline-spinner" size={17} aria-hidden="true" />}{busy ? 'Saving password…' : 'Save new password'}</button>
        </>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {apiError && <p className="form-error" role="alert">{apiError}</p>}
        {notice && <p className="form-success" role="status">{notice}</p>}
        <p className="local-note">Never share your password or OTP.</p>
        </form>
      </TiltSurface>
    </section>}
    {user && hubError && <p className="form-error hub-global-error" role="alert">{hubError}</p>}
  </>;
}

function ConfirmationModal({ confirmation, onCancel, onConfirm }) {
  const titleId = useId();
  const messageId = useId();
  return <motion.div
    className="confirmation-backdrop"
    initial={{ opacity: 0 }}
    animate={{ opacity: 1 }}
    exit={{ opacity: 0 }}
    onClick={(event) => { if (event.target === event.currentTarget) onCancel(); }}
  >
    <motion.section
      className="confirmation-modal"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={messageId}
      initial={{ opacity: 0, scale: 0.94, y: 12 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, y: 8 }}
      onClick={(event) => event.stopPropagation()}
    >
      <span className="confirmation-icon"><AlertTriangle size={21} /></span>
      <h2 id={titleId}>{confirmation.title}</h2>
      <p id={messageId}>{confirmation.message}</p>
      <div className="confirmation-actions">
        <button type="button" className="confirmation-cancel" autoFocus onClick={onCancel}>Cancel</button>
        <button type="button" className="confirmation-accept" onClick={onConfirm}>{confirmation.confirmLabel || 'Confirm'}</button>
      </div>
    </motion.section>
  </motion.div>;
}

function CsvModal({ records, onClose, showTypeSelection = false }) {
  const titleId = useId();
  const [types, setTypes] = useState([]);
  const toggle = (type) => setTypes((current) => current.includes(type) ? current.filter((item) => item !== type) : [...current, type]);
  const exportRecords = showTypeSelection ? records.filter((item) => types.includes(item.type)) : records;
  const safe = (value) => {
    let text = String(value ?? '');
    if (/^\s*[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const download = () => {
    if (!exportRecords.length) return;
    const headers = ['Primary Date','Serial No.','Type','Name','Mobile Number','Amount','Payment Mode','Category/From','Due Date','Status','Note'];
    const rows = exportRecords.map((item, index) => [item.date, index + 1, item.type, item.name, item.phone, item.amount, item.paymentMode, item.category, item.dueDate, item.status, item.note]);
    const csv = '\uFEFF' + [headers, ...rows].map((row) => row.map(safe).join(',')).join('\r\n');
    const link = document.createElement('a');
    const objectUrl = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    link.href = objectUrl;
    link.download = `money-tracker-${today()}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    onClose();
  };
  return <motion.div className="sheet-backdrop" role="presentation" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}><motion.div className="csv-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(event) => event.stopPropagation()} initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}>
    <div className="sheet-grip" /><div className="sheet-head"><div><span>Export records</span><h2 id={titleId}>Download CSV</h2></div><button type="button" aria-label="Close CSV export" onClick={onClose}><X /></button></div>
    <p className="csv-prompt-copy">{showTypeSelection
      ? 'Select transaction categories for this export.'
      : records.length
        ? `Download ${records.length} current record${records.length === 1 ? '' : 's'} as a CSV file?`
        : 'No records match the current filters.'}</p>
    {showTypeSelection && <div className="csv-options">{Object.entries(MODULES).map(([type, meta]) => <label key={type} style={{ '--module': meta.color }}><input type="checkbox" checked={types.includes(type)} onChange={() => toggle(type)} /><span>{meta.label}</span></label>)}</div>}
    {showTypeSelection
      ? <button type="button" className="save-button" disabled={!exportRecords.length} onClick={download}><Download size={18} /> Generate CSV</button>
      : <div className="csv-prompt-actions">
        <button type="button" className="csv-cancel" onClick={onClose}>Cancel</button>
        <button type="button" className="save-button" disabled={!records.length} onClick={download}><Download size={18} /> Download</button>
      </div>}
  </motion.div></motion.div>;
}

export default App;
