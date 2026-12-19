import { supabase, SUPABASE_ENABLED } from './supabaseClient';

const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const normalizePhoneKey = (value = '') => {
  const digits = String(value).replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
};

const toPaise = (amount) => {
  const raw = String(amount ?? '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
};

export const serializeSupabaseUser = (authUser, profile = null) => {
  if (!authUser) return null;
  const meta = authUser.user_metadata || {};
  const passwordMode = profile?.password_mode || meta.password_mode || 'alphanumeric';
  return {
    id: String(authUser.id),
    name: profile?.name || meta.name || String(authUser.email || '').split('@')[0] || 'User',
    email: profile?.email || authUser.email || '',
    phone: profile?.contact_phone || meta.contact_phone || '',
    contactPhone: profile?.contact_phone || meta.contact_phone || '',
    role: 'user',
    passwordMode,
    passwordDigitLength: passwordMode === 'numeric' ? 6 : null,
  };
};

export const serializeSupabaseTransaction = (row) => {
  const deletedAt = row.deleted_at || null;
  const expiresAt = row.expires_at || (deletedAt
    ? new Date(new Date(deletedAt).getTime() + TRASH_RETENTION_MS).toISOString()
    : null);
  return {
    id: String(row.id),
    idempotencyKey: row.idempotency_key || '',
    type: row.type,
    name: row.name,
    phone: row.phone || '',
    amount: Number(row.amount_paise || 0) / 100,
    remainingAmount: Number(row.remaining_paise ?? row.amount_paise ?? 0) / 100,
    paymentMode: row.payment_mode,
    category: row.category || '',
    date: row.date,
    time: row.time || '',
    dueDate: row.due_date || '',
    status: row.status,
    remindMe: Boolean(row.remind_me),
    note: row.note || '',
    settlements: Array.isArray(row.settlements) ? row.settlements : [],
    deletedAt,
    expiresAt,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

export const fetchSupabaseProfile = async (authUser) => {
  if (!SUPABASE_ENABLED || !supabase || !authUser?.id) return null;
  const { data } = await supabase
    .from('profiles')
    .select('id, name, email, contact_phone, password_mode, password_digit_length')
    .eq('id', authUser.id)
    .maybeSingle();
  return serializeSupabaseUser(authUser, data);
};

export const getSupabaseSessionUser = async () => {
  if (!SUPABASE_ENABLED || !supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error || !data?.session?.user) return null;
  return fetchSupabaseProfile(data.session.user);
};

export const signInWithSupabase = async ({ email, password }) => {
  const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  if (error) throw new Error(error.message || 'Invalid email or password.');
  const user = await fetchSupabaseProfile(data.user);
  return { success: true, user };
};

export const sendSupabaseOtp = async (email) => {
  const { error } = await supabase.auth.signInWithOtp({
    email: email.trim().toLowerCase(),
    options: { shouldCreateUser: true },
  });
  if (error) throw new Error(error.message || 'Could not send verification code.');
  return { success: true, message: 'Verification code sent. It expires in 5 minutes.' };
};

export const verifySupabaseOtp = async (email, token) => {
  const { data, error } = await supabase.auth.verifyOtp({
    email: email.trim().toLowerCase(),
    token: String(token || '').trim(),
    type: 'email',
  });
  if (error || !data?.session) throw new Error(error?.message || 'Verification code is invalid or expired.');
  return { success: true, verificationToken: data.session.access_token };
};

export const completeSupabaseAuthProfile = async ({ name, email, password, passwordMode }) => {
  const { data: updated, error } = await supabase.auth.updateUser({
    password,
    data: {
      ...(name ? { name: name.trim() } : {}),
      password_mode: passwordMode,
    },
  });
  if (error) throw new Error(error.message || 'Could not save password.');
  const authUser = updated.user;
  await supabase.from('profiles').upsert({
    id: authUser.id,
    ...(name ? { name: name.trim() } : {}),
    email: email.trim().toLowerCase(),
    password_mode: passwordMode,
    password_digit_length: passwordMode === 'numeric' ? 6 : null,
  }, { onConflict: 'id' });
  const user = await fetchSupabaseProfile(authUser);
  return { success: true, user };
};

export const updateSupabaseProfile = async (userId, { name, contactPhone }) => {
  const { data, error } = await supabase
    .from('profiles')
    .update({ name: name.trim(), contact_phone: contactPhone.trim() })
    .eq('id', userId)
    .select('id, name, email, contact_phone, password_mode, password_digit_length')
    .single();
  if (error) throw new Error(error.message || 'Could not update profile.');
  const { data: authData } = await supabase.auth.getUser();
  return { success: true, committed: true, user: serializeSupabaseUser(authData?.user, data) };
};

export const signOutSupabase = async () => {
  if (!supabase) return;
  await supabase.auth.signOut();
};

export const fetchSupabaseSummaryAndStats = async (userId) => {
  const { data, error } = await supabase
    .from('transactions')
    .select('type, status, amount_paise, remaining_paise')
    .eq('user_id', userId)
    .is('deleted_at', null);
  if (error) throw new Error(error.message || 'Could not load account summary.');
  const summary = { income: 0, expenditure: 0, collect: 0, pay: 0 };
  const pendingCounts = { collect: 0, pay: 0 };
  for (const row of data || []) {
    const amount = Number((row.type === 'collect' || row.type === 'pay')
      ? (row.status === 'pending' ? row.remaining_paise : 0)
      : row.amount_paise) / 100;
    if (row.type in summary) summary[row.type] += amount;
    if (row.status === 'pending' && row.type in pendingCounts) pendingCounts[row.type] += 1;
  }
  return {
    summary,
    stats: { totalCount: (data || []).length, pendingCounts },
  };
};

export const fetchSupabaseTransactions = async ({
  userId,
  activeModule = '',
  range = { from: '', to: '' },
  search = '',
  amountSort = '',
  sortBy = '',
  selectedPerson = null,
  status = '',
  paymentMode = '',
  offset = 0,
  limit = 40,
}) => {
  let query = supabase
    .from('transactions')
    .select('*')
    .eq('user_id', userId)
    .is('deleted_at', null);

  if (activeModule) query = query.eq('type', activeModule);
  if (status === 'settled') query = query.in('status', ['settled', 'completed']);
  else if (status) query = query.eq('status', status);
  if (paymentMode) query = query.eq('payment_mode', paymentMode);
  if (range?.from) query = query.gte('date', range.from);
  if (range?.to) query = query.lte('date', range.to);
  if (selectedPerson?.phone) query = query.eq('phone_key', normalizePhoneKey(selectedPerson.phone));
  if (search.trim()) {
    const term = search.trim().slice(0, 80).replace(/[%_,()]/g, '');
    if (term) query = query.or(`name.ilike.%${term}%,phone.ilike.%${term}%,note.ilike.%${term}%,category.ilike.%${term}%`);
  }

  if (amountSort === 'asc') query = query.order('amount_paise', { ascending: true }).order('id', { ascending: true });
  else if (amountSort === 'desc') query = query.order('amount_paise', { ascending: false }).order('id', { ascending: false });
  else if (sortBy === 'name_asc') query = query.order('name', { ascending: true }).order('id', { ascending: true });
  else if (sortBy === 'date_asc') query = query.order('date', { ascending: true }).order('created_at', { ascending: true });
  else query = query.order('date', { ascending: false }).order('created_at', { ascending: false });

  const start = Number(offset) || 0;
  const pageSize = Math.min(40, Math.max(1, Number(limit) || 40));
  query = query.range(start, start + pageSize);

  const [{ data, error }, totals] = await Promise.all([
    query,
    start === 0 ? fetchSupabaseSummaryAndStats(userId) : Promise.resolve(null),
  ]);
  if (error) throw new Error(error.message || 'Could not load cloud transactions.');
  const rows = data || [];
  const hasMore = rows.length > pageSize;
  const records = rows.slice(0, pageSize).map(serializeSupabaseTransaction);
  return {
    success: true,
    records,
    nextCursor: hasMore ? String(start + pageSize) : null,
    hasMore,
    ...(totals || {}),
  };
};

export const createSupabaseTransaction = async (userId, payload, idempotencyKey) => {
  const amountPaise = toPaise(payload.amount);
  if (!amountPaise) throw new Error('Enter a valid amount greater than zero.');
  const isPendingType = payload.type === 'collect' || payload.type === 'pay';
  const row = {
    user_id: userId,
    idempotency_key: idempotencyKey,
    type: payload.type,
    name: String(payload.name || '').trim(),
    phone: String(payload.phone || '').trim(),
    phone_key: normalizePhoneKey(payload.phone),
    amount_paise: amountPaise,
    remaining_paise: isPendingType ? amountPaise : 0,
    payment_mode: payload.paymentMode,
    category: String(payload.category || '').trim(),
    date: payload.date,
    time: payload.time || '',
    due_date: payload.dueDate || null,
    status: isPendingType ? 'pending' : 'completed',
    remind_me: Boolean(payload.remindMe),
    note: String(payload.note || '').trim(),
    settlements: [],
  };
  const { data, error } = await supabase
    .from('transactions')
    .upsert(row, { onConflict: 'user_id,idempotency_key' })
    .select('*')
    .single();
  if (error) throw new Error(error.message || 'Could not save transaction.');
  return { success: true, committed: true, record: serializeSupabaseTransaction(data) };
};

export const settleSupabaseTransaction = async (userId, record, settlementPayload, idempotencyKey) => {
  const settlePaise = toPaise(settlementPayload.amount);
  if (!settlePaise) throw new Error('Enter a valid settlement amount.');
  const { data: current, error: fetchError } = await supabase
    .from('transactions')
    .select('*')
    .eq('id', record.id)
    .eq('user_id', userId)
    .is('deleted_at', null)
    .single();
  if (fetchError || !current) throw new Error('Transaction not found.');

  const existingSettlements = Array.isArray(current.settlements) ? current.settlements : [];
  if (existingSettlements.some((item) => item.idempotencyKey === idempotencyKey)) {
    return { success: true, committed: true, record: serializeSupabaseTransaction(current) };
  }
  const nextRemaining = Math.max(0, Number(current.remaining_paise) - settlePaise);
  const nextSettlements = [
    ...existingSettlements,
    {
      id: idempotencyKey,
      idempotencyKey,
      amount: settlePaise / 100,
      date: settlementPayload.date,
      paymentMode: settlementPayload.paymentMode,
      note: settlementPayload.note || '',
    },
  ];
  const { data, error } = await supabase
    .from('transactions')
    .update({
      remaining_paise: nextRemaining,
      status: nextRemaining === 0 ? 'settled' : 'pending',
      settlements: nextSettlements,
    })
    .eq('id', record.id)
    .eq('user_id', userId)
    .select('*')
    .single();
  if (error) throw new Error(error.message || 'Could not settle transaction.');
  return { success: true, committed: true, record: serializeSupabaseTransaction(data) };
};

export const softDeleteSupabaseTransaction = async (userId, id) => {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + TRASH_RETENTION_MS);
  const { data, error } = await supabase
    .from('transactions')
    .update({ deleted_at: now.toISOString(), expires_at: expiresAt.toISOString() })
    .eq('id', id)
    .eq('user_id', userId)
    .select('*')
    .single();
  if (error) throw new Error(error.message || 'Could not move transaction to Trash.');
  return { success: true, committed: true, record: serializeSupabaseTransaction(data) };
};

export const restoreSupabaseTransaction = async (userId, id) => {
  const { data, error } = await supabase
    .from('transactions')
    .update({ deleted_at: null, expires_at: null })
    .eq('id', id)
    .eq('user_id', userId)
    .gt('expires_at', new Date().toISOString())
    .select('*')
    .single();
  if (error) throw new Error(error.message || 'Could not restore transaction.');
  return { success: true, committed: true, record: serializeSupabaseTransaction(data) };
};

export const permanentlyDeleteSupabaseTransaction = async (userId, id) => {
  const { error } = await supabase
    .from('transactions')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)
    .not('deleted_at', 'is', null);
  if (error) throw new Error(error.message || 'Could not permanently delete transaction.');
  return { success: true, committed: true, alreadyDeleted: false };
};

export const fetchSupabaseTrash = async ({ userId, search = '', type = '', from = '', to = '', offset = 0, limit = 40 }) => {
  const nowIso = new Date().toISOString();
  let query = supabase
    .from('transactions')
    .select('*', { count: 'exact' })
    .eq('user_id', userId)
    .not('deleted_at', 'is', null)
    .gt('expires_at', nowIso)
    .order('deleted_at', { ascending: false });

  if (type) query = query.eq('type', type);
  if (from) query = query.gte('date', from);
  if (to) query = query.lte('date', to);
  if (search.trim()) {
    const term = search.trim().slice(0, 80).replace(/[%_,()]/g, '');
    if (term) query = query.or(`name.ilike.%${term}%,phone.ilike.%${term}%,note.ilike.%${term}%`);
  }

  const start = Number(offset) || 0;
  const pageSize = Math.min(40, Math.max(1, Number(limit) || 40));
  query = query.range(start, start + pageSize);

  const { data, count, error } = await query;
  if (error) throw new Error(error.message || 'Could not load Trash Bin.');
  const rows = data || [];
  const hasMore = rows.length > pageSize;
  return {
    success: true,
    records: rows.slice(0, pageSize).map(serializeSupabaseTransaction),
    totalCount: Number(count || 0),
    nextCursor: hasMore ? String(start + pageSize) : null,
    hasMore,
  };
};

export const subscribeSupabaseRealtime = (userId, onEvent) => {
  if (!SUPABASE_ENABLED || !supabase || !userId) return () => {};
  const channel = supabase
    .channel(`paisaflow-sync-${userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'transactions', filter: `user_id=eq.${userId}` },
      () => onEvent('transaction'),
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'profiles', filter: `id=eq.${userId}` },
      () => onEvent('profile'),
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
};
