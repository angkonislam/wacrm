import type { SupabaseClient } from '@supabase/supabase-js';

import {
  findPhoneCountry,
  phoneCountryLikePattern,
  phoneMatchesCountry,
} from '@/lib/contacts/phone-country';
import { fetchAllInChunks, fetchAllPages } from '@/lib/supabase/paged-query';
// [CUSTOM EDIT] Opt-in/Opt-out (roadmap #6): opted-out contacts are
// always excluded from marketing broadcasts (see
// src/features/opt-in-out/README.md).
import {
  filterBroadcastAudience,
  isMarketingTemplateCategory,
  isMissingOptInColumn,
  shouldExcludeFromBroadcast,
} from '@/features/opt-in-out/logic';
import type { Contact } from '@/types';

export type CustomFieldOperator = 'is' | 'is_not' | 'contains';

export interface CustomFieldFilter {
  fieldId: string;
  operator: CustomFieldOperator;
  value: string;
}

// [CUSTOM EDIT] 'manual' audience type + contactIds added (manual-select
// broadcast, see src/features/manual-select-broadcast/README.md).
export type AudienceType = 'all' | 'tags' | 'custom_field' | 'csv' | 'manual';

export interface CsvAudienceRow {
  phone: string;
  name?: string;
}

export interface AudienceConfig {
  type: AudienceType;
  tagIds?: string[];
  customField?: CustomFieldFilter;
  csvContacts?: CsvAudienceRow[];
  /** Manually picked contact ids (audience type 'manual'). */
  contactIds?: string[];
  excludeTagIds?: string[];
  countryCode?: string;
  // [CUSTOM EDIT] Opt-in/Opt-out: Meta template category. Marketing
  // (and unknown/missing, the safe default) excludes opted-out
  // contacts; Utility/Authentication do not.
  templateCategory?: string;
}

async function withContext<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to fetch ${label}: ${message}`);
  }
}

export function fetchTaggedContactIds(
  db: SupabaseClient,
  tagIds: readonly string[],
): Promise<Set<string>> {
  return withContext('contact tags', async () => {
    const rows = await fetchAllInChunks<{ contact_id: string }, string>(
      tagIds,
      (slice, from, to) =>
        db
          .from('contact_tags')
          .select('contact_id')
          .in('tag_id', slice)
          .order('id')
          .range(from, to),
    );
    return new Set(rows.map((row) => row.contact_id));
  });
}

export function fetchCustomFieldContactIds(
  db: SupabaseClient,
  filter: CustomFieldFilter,
): Promise<Set<string>> {
  return withContext('custom field matches', async () => {
    const { fieldId, operator, value } = filter;
    const rows = await fetchAllPages<{ contact_id: string }>((from, to) => {
      let query = db
        .from('contact_custom_values')
        .select('contact_id')
        .eq('custom_field_id', fieldId);
      if (operator === 'is') query = query.eq('value', value);
      else if (operator === 'is_not') query = query.neq('value', value);
      else query = query.ilike('value', `%${value}%`);
      return query.order('id').range(from, to);
    });
    return new Set(rows.map((row) => row.contact_id));
  });
}

export function fetchContactsByIds(
  db: SupabaseClient,
  ids: readonly string[],
): Promise<Contact[]> {
  return withContext('contacts', () =>
    fetchAllInChunks<Contact, string>(ids, (slice, from, to) =>
      db.from('contacts').select('*').in('id', slice).order('id').range(from, to),
    ),
  );
}

export function fetchAllContacts(
  db: SupabaseClient,
  phonePattern: string | null = null,
): Promise<Contact[]> {
  return withContext('contacts', () =>
    fetchAllPages<Contact>((from, to) => {
      const query = db.from('contacts').select('*');
      const filtered = phonePattern
        ? query.like('phone_normalized', phonePattern)
        : query;
      return filtered.order('id').range(from, to);
    }),
  );
}

export function fetchCountryContactIds(
  db: SupabaseClient,
  phonePattern: string,
): Promise<Set<string>> {
  return withContext('contacts by country', async () => {
    const rows = await fetchAllPages<{ id: string }>((from, to) =>
      db
        .from('contacts')
        .select('id')
        .like('phone_normalized', phonePattern)
        .order('id')
        .range(from, to),
    );
    return new Set(rows.map((row) => row.id));
  });
}

function hasUnknownCountry(audience: AudienceConfig): boolean {
  return Boolean(audience.countryCode) && !findPhoneCountry(audience.countryCode);
}

function csvRowsInCountry(audience: AudienceConfig): CsvAudienceRow[] {
  const rows = audience.csvContacts ?? [];
  const { countryCode } = audience;
  if (!countryCode) return rows;
  return rows.filter((row) => phoneMatchesCountry(row.phone, countryCode));
}

async function fetchCountryFilter(
  db: SupabaseClient,
  audience: AudienceConfig,
): Promise<Set<string> | null> {
  const pattern = phoneCountryLikePattern(audience.countryCode);
  return pattern ? fetchCountryContactIds(db, pattern) : null;
}

async function fetchExcludedIds(
  db: SupabaseClient,
  audience: AudienceConfig,
): Promise<Set<string>> {
  if (!audience.excludeTagIds || audience.excludeTagIds.length === 0) {
    return new Set();
  }
  return fetchTaggedContactIds(db, audience.excludeTagIds);
}

function hasCustomFieldFilter(
  audience: AudienceConfig,
): audience is AudienceConfig & { customField: CustomFieldFilter } {
  return Boolean(audience.customField?.fieldId);
}

/**
 * Which of the given contact ids actually exist and are visible to
 * the caller. Manual selections arrive as raw ids from the client
 * (picker state, or a `?contacts=` deep link), so they are never
 * trusted as-is: RLS scopes this lookup to the caller's account and
 * foreign or deleted ids simply do not come back.
 */
export function fetchExistingContactIds(
  db: SupabaseClient,
  ids: readonly string[],
): Promise<Set<string>> {
  return withContext('contacts', async () => {
    const rows = await fetchAllInChunks<{ id: string }, string>(
      [...new Set(ids)],
      (slice, from, to) =>
        db.from('contacts').select('id').in('id', slice).order('id').range(from, to),
    );
    return new Set(rows.map((row) => row.id));
  });
}

async function fetchAudienceContactIds(
  db: SupabaseClient,
  audience: AudienceConfig,
): Promise<Set<string> | null> {
  if (audience.type === 'manual') {
    if (!audience.contactIds || audience.contactIds.length === 0) return null;
    return new Set(audience.contactIds);
  }
  if (audience.type === 'tags' && audience.tagIds && audience.tagIds.length > 0) {
    return fetchTaggedContactIds(db, audience.tagIds);
  }
  if (audience.type === 'custom_field' && hasCustomFieldFilter(audience)) {
    return fetchCustomFieldContactIds(db, audience.customField);
  }
  return null;
}

// [CUSTOM EDIT] Opt-in/Opt-out helpers. Pre-merge (migration 079 not
// applied) the column is missing: treat as "nobody opted out yet" so
// the preview behaves exactly like before instead of erroring.
export async function fetchOptedOutContactIds(
  db: SupabaseClient,
): Promise<Set<string>> {
  try {
    const rows = await fetchAllPages<{ id: string }>((from, to) =>
      db
        .from('contacts')
        .select('id')
        .eq('marketing_opt_in', 'opted_out')
        .order('id')
        .range(from, to),
    );
    return new Set(rows.map((row) => row.id));
  } catch (err) {
    if (isMissingOptInColumn(err)) return new Set();
    throw err;
  }
}

async function fetchOptedOutCsvCount(
  db: SupabaseClient,
  rows: CsvAudienceRow[],
): Promise<number> {
  const keys = [
    ...new Set(rows.map((r) => r.phone.replace(/\D/g, '')).filter(Boolean)),
  ];
  if (keys.length === 0) return 0;
  try {
    const existing = await fetchAllInChunks<
      { phone_normalized: string | null; marketing_opt_in?: string | null },
      string
    >(keys, (slice, from, to) =>
      db
        .from('contacts')
        .select('phone_normalized, marketing_opt_in')
        .in('phone_normalized', slice)
        .order('id')
        .range(from, to),
    );
    const optedOutKeys = new Set(
      existing
        .filter((c) => c.marketing_opt_in === 'opted_out')
        .map((c) => c.phone_normalized),
    );
    return keys.filter((k) => optedOutKeys.has(k)).length;
  } catch (err) {
    if (isMissingOptInColumn(err)) return 0;
    throw err;
  }
}

export async function resolveAudienceContacts(
  db: SupabaseClient,
  audience: AudienceConfig,
  resolveCsv: (rows: CsvAudienceRow[]) => Promise<Contact[]>,
): Promise<Contact[]> {
  if (hasUnknownCountry(audience)) return [];
  const excluded = await fetchExcludedIds(db, audience);
  // [CUSTOM EDIT] Opt-in/Opt-out hard rule: marketing broadcasts
  // never include opted-out contacts, whatever the audience type
  // (all/tags/custom-field/CSV/manual-select alike).
  const keep = (contact: Contact) =>
    !excluded.has(contact.id) &&
    !shouldExcludeFromBroadcast(contact, audience.templateCategory);

  if (audience.type === 'all') {
    const pattern = phoneCountryLikePattern(audience.countryCode);
    return (await fetchAllContacts(db, pattern)).filter(keep);
  }
  if (audience.type === 'csv') {
    const rows = csvRowsInCountry(audience);
    if (rows.length === 0) return [];
    return (await resolveCsv(rows)).filter(keep);
  }

  const ids = await fetchAudienceContactIds(db, audience);
  if (!ids) return [];
  const inCountry = await fetchCountryFilter(db, audience);
  const wanted = [...ids].filter(
    (id) => !excluded.has(id) && (!inCountry || inCountry.has(id)),
  );
  if (wanted.length === 0) return [];
  const contacts = await fetchContactsByIds(db, wanted);
  // [CUSTOM EDIT] Opt-in/Opt-out: drop opted-out (manual picks too).
  return filterBroadcastAudience(contacts, audience.templateCategory)
    .included;
}

export interface AudienceCount {
  /** Contacts who will actually receive the broadcast. */
  count: number | null;
  /** [CUSTOM EDIT] Opted-out contacts held back from this marketing
   *  broadcast (0 for Utility/Authentication templates). */
  excludedOptedOut: number;
}

// [CUSTOM EDIT] Opt-in/Opt-out: detailed count so the wizard can show
// "N will receive · M opted-out excluded". countAudience() below
// keeps its original number-only shape for existing callers/tests.
export async function countAudienceDetailed(
  db: SupabaseClient,
  audience: AudienceConfig,
): Promise<AudienceCount> {
  if (hasUnknownCountry(audience)) return { count: 0, excludedOptedOut: 0 };
  const marketing = isMarketingTemplateCategory(audience.templateCategory);

  if (audience.type === 'csv') {
    if (!audience.csvContacts || audience.csvContacts.length === 0) {
      return { count: null, excludedOptedOut: 0 };
    }
    const rows = csvRowsInCountry(audience);
    const excludedOptedOut = marketing
      ? await fetchOptedOutCsvCount(db, rows)
      : 0;
    return {
      count: Math.max(0, rows.length - excludedOptedOut),
      excludedOptedOut,
    };
  }

  const optedOut = marketing
    ? await fetchOptedOutContactIds(db)
    : new Set<string>();

  if (audience.type === 'all' && phoneCountryLikePattern(audience.countryCode)) {
    const inCountry = await fetchCountryFilter(db, audience);
    const excluded = await fetchExcludedIds(db, audience);
    let size = 0;
    let excludedOptedOut = 0;
    for (const id of inCountry ?? []) {
      if (excluded.has(id)) continue;
      if (optedOut.has(id)) excludedOptedOut++;
      else size++;
    }
    return { count: size, excludedOptedOut };
  }

  if (audience.type === 'all') {
    const { count, error } = await db
      .from('contacts')
      .select('id', { count: 'exact', head: true });
    if (error) throw new Error(`Failed to count contacts: ${error.message}`);
    const total = count ?? 0;
    const excluded = await fetchExcludedIds(db, audience);
    // Opted-out contacts already removed by an exclude-tag are not
    // double-counted as opt-out exclusions.
    let excludedOptedOut = 0;
    for (const id of optedOut) if (!excluded.has(id)) excludedOptedOut++;
    return {
      count: Math.max(0, total - excluded.size - excludedOptedOut),
      excludedOptedOut,
    };
  }

  if (audience.type === 'custom_field' && !audience.customField?.value) {
    return { count: null, excludedOptedOut: 0 };
  }

  const ids = await fetchAudienceContactIds(db, audience);
  if (!ids) return { count: null, excludedOptedOut: 0 };
  // Manual ids are client-supplied; count only ones that resolve to a
  // real, account-visible contact so the estimate matches the send.
  const verified =
    audience.type === 'manual'
      ? await fetchExistingContactIds(db, [...ids])
      : ids;
  const excluded = await fetchExcludedIds(db, audience);
  const inCountry = await fetchCountryFilter(db, audience);
  let size = 0;
  let excludedOptedOut = 0;
  for (const id of verified) {
    if (excluded.has(id) || (inCountry && !inCountry.has(id))) continue;
    if (optedOut.has(id)) excludedOptedOut++;
    else size++;
  }
  return { count: size, excludedOptedOut };
}

export async function countAudience(
  db: SupabaseClient,
  audience: AudienceConfig,
): Promise<number | null> {
  return (await countAudienceDetailed(db, audience)).count;
}
