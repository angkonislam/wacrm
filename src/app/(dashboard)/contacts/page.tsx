'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { toast } from 'sonner';
import type { Contact, Tag, ContactTag } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Search,
  Plus,
  Upload,
  MoreHorizontal,
  Pencil,
  Trash2,
  Loader2,
  Users,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  Filter,
  X,
  Send,
  ShoppingBag, // [CUSTOM EDIT] Create-order action icon
  History, // [CUSTOM EDIT] Customer-history action icon (roadmap #8)
} from 'lucide-react';
import { ContactForm } from '@/components/contacts/contact-form';
import { ContactDetailView } from '@/components/contacts/contact-detail-view';
import { ImportModal } from '@/components/contacts/import-modal';
import { CustomFieldsManager } from '@/components/contacts/custom-fields-manager';
import { PhoneCountrySelect } from '@/components/contacts/phone-country-select';
import { phoneCountryLikePattern } from '@/lib/contacts/phone-country';
import { useCan } from '@/hooks/use-can';
import { GatedButton } from '@/components/ui/gated-button';
import { useLocale, useTranslations } from 'next-intl';
import {
  contactSearchFilter,
  contactSearchPattern,
} from '@/lib/contacts/search-filter';
import { pageAfterRangeError, pageAfterShrink } from '@/lib/contacts/page-bounds';
// [CUSTOM EDIT] Opt-in/Opt-out (roadmap #6): badge/filter/stats/bulk.
import { OptInBadge, setContactOptIn } from '@/features/opt-in-out/opt-in-ui';
import {
  contactOptInStatus,
  isMissingOptInColumn,
  type MarketingOptInStatus,
} from '@/features/opt-in-out/logic';
// [CUSTOM EDIT] Customer History (roadmap #8): segment badges/filter,
// history sheet, repeat-rate/top-customer stats.
import { useAuth } from '@/hooks/use-auth';
import {
  ContactsHistoryStats,
  CustomerHistorySheet,
  SegmentBadges,
  fetchContactsByIds,
  loadSegmentContactIds,
  loadSummariesForContacts,
} from '@/features/customer-history/customer-history-ui';
import {
  CUSTOMER_SEGMENTS,
  type CustomerSummary,
  type SegmentFilter,
} from '@/features/customer-history/logic';

const PAGE_SIZE = 25;

interface ContactWithTags extends Contact {
  tags?: Tag[];
}

export default function ContactsPage() {
  const router = useRouter();
  const t = useTranslations('Contacts.page');
  const tOpt = useTranslations('OptInOut'); // [CUSTOM EDIT] roadmap #6
  const tHist = useTranslations('CustomerHistory'); // [CUSTOM EDIT] roadmap #8
  const { accountId } = useAuth(); // [CUSTOM EDIT] roadmap #8
  const locale = useLocale();
  const tGate = useTranslations('GatedButton');
  const supabase = createClient();
  const canEdit = useCan('send-messages');
  const canEditSettings = useCan('edit-settings');

  const [contacts, setContacts] = useState<ContactWithTags[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  // Tag filter — contacts shown must have ANY of these tags (OR).
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [countryCode, setCountryCode] = useState<string | null>(null);
  // [CUSTOM EDIT] Opt-in/Opt-out filter + stats (roadmap #6).
  const [optInFilter, setOptInFilter] = useState<'all' | MarketingOptInStatus>('all');
  const [optInStats, setOptInStats] = useState<{
    optedIn: number;
    optedOut: number;
    unknown: number;
  } | null>(null);
  // [CUSTOM EDIT] Customer History (roadmap #8): segment filter +
  // per-row summaries (bulk-loaded) + history sheet target.
  const [segmentFilter, setSegmentFilter] = useState<SegmentFilter>('all');
  const [summaryState, setSummaryState] = useState<{
    key: string;
    map: Map<string, CustomerSummary>;
  }>({ key: '', map: new Map() });
  const [historyContact, setHistoryContact] = useState<Contact | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editContact, setEditContact] = useState<Contact | null>(null);
  const [editContactTags, setEditContactTags] = useState<ContactTag[]>([]);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailContactId, setDetailContactId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [customFieldsOpen, setCustomFieldsOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Contact | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Bulk selection (page-scoped — only the loaded rows are selectable)
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);

  // All tags for display
  const [tagsMap, setTagsMap] = useState<Record<string, Tag>>({});

  // Guards against out-of-order fetch responses: each fetchContacts run
  // claims a sequence number and only the latest is allowed to commit its
  // results. Without this, rapidly toggling tag filters could let a slower
  // earlier request resolve last and render stale rows.
  const fetchSeq = useRef(0);

  const fetchTags = useCallback(async () => {
    const { data } = await supabase.from('tags').select('*');
    if (data) {
      const map: Record<string, Tag> = {};
      data.forEach((t) => (map[t.id] = t));
      setTagsMap(map);
      // Drop any filter selections whose tag no longer exists (e.g. a tag
      // deleted elsewhere) so it can't linger invisibly in the query.
      setSelectedTagIds((prev) => {
        const pruned = prev.filter((id) => map[id]);
        return pruned.length === prev.length ? prev : pruned;
      });
    }
  }, [supabase]);

  const fetchContacts = useCallback(async () => {
    const seq = ++fetchSeq.current;
    setLoading(true);
    // The visible rows are about to change — drop any selection that
    // referred to the old page/search results so the bulk bar can't
    // act on rows the user can no longer see.
    setSelected(new Set());

    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    const term = search.trim();
    const phonePattern = phoneCountryLikePattern(countryCode);

    let contactRows: Contact[];
    let count: number;
    let countIsExact = true;

    // [CUSTOM EDIT] Customer History (roadmap #8): segment filter is
    // account-wide (computed from the orders window), so the filtered
    // list can feed select-all -> "Message selected" targeting. The
    // other filters then apply to that set client-side.
    if (segmentFilter !== 'all') {
      const { ids, pending } = await loadSegmentContactIds(
        segmentFilter,
        accountId,
      );
      if (seq !== fetchSeq.current) return;
      if (pending) toast.error(tHist('pending'));
      let rows = pending ? [] : await fetchContactsByIds(ids);
      if (seq !== fetchSeq.current) return;
      if (term) {
        const q = term.toLowerCase();
        rows = rows.filter((c) =>
          [c.name ?? '', c.phone, c.email ?? '']
            .join(' ')
            .toLowerCase()
            .includes(q),
        );
      }
      if (optInFilter !== 'all') {
        rows = rows.filter((c) => contactOptInStatus(c) === optInFilter);
      }
      if (countryCode) {
        rows = rows.filter((c) =>
          (c.phone_normalized ?? c.phone.replace(/\D/g, '')).startsWith(
            countryCode,
          ),
        );
      }
      if (selectedTagIds.length > 0 && rows.length > 0) {
        const tagged = new Set<string>();
        for (let i = 0; i < rows.length; i += 100) {
          const part = rows.slice(i, i + 100).map((c) => c.id);
          const { data: tagRows } = await supabase
            .from('contact_tags')
            .select('contact_id')
            .in('contact_id', part)
            .in('tag_id', selectedTagIds);
          tagRows?.forEach((r) => tagged.add(r.contact_id));
        }
        if (seq !== fetchSeq.current) return;
        rows = rows.filter((c) => tagged.has(c.id));
      }
      count = rows.length;
      contactRows = rows.slice(from, to + 1);
    } else if (selectedTagIds.length > 0) {
      // Tag filter active — resolve it server-side (join + distinct +
      // windowed total count + pagination) so a tag covering many
      // contacts can't silently truncate the result or overflow an IN
      // clause. See migration 025_filter_contacts_by_tags.
      const { data, error } = await supabase.rpc('filter_contacts_by_tags', {
        p_tag_ids: selectedTagIds,
        p_search: contactSearchPattern(term),
        p_phone_pattern: phonePattern,
        p_limit: PAGE_SIZE,
        p_offset: from,
      });
      if (seq !== fetchSeq.current) return; // superseded by a newer fetch
      if (error) {
        toast.error(t('toastFailedLoad'));
        setLoading(false);
        return;
      }
      const rows = (data ?? []) as { contact: Contact; total_count: number }[];
      contactRows = rows.map((r) => r.contact);
      // [CUSTOM EDIT] Opt-in filter with tag filter: the tag RPC has
      // no opt-in parameter, so filter the returned page here.
      if (optInFilter !== 'all') {
        contactRows = contactRows.filter(
          (c) => contactOptInStatus(c) === optInFilter,
        );
      }
      count = rows.length > 0 ? Number(rows[0].total_count) : 0;
      countIsExact = rows.length > 0;
    } else {
      let query = supabase
        .from('contacts')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(from, to);

      const searchFilter = contactSearchFilter(term, { includeEmail: true });
      if (searchFilter) query = query.or(searchFilter);
      if (phonePattern) query = query.like('phone_normalized', phonePattern);
      // [CUSTOM EDIT] Opt-in/Opt-out filter (roadmap #6).
      if (optInFilter !== 'all') {
        query = query.eq('marketing_opt_in', optInFilter);
      }

      const { data, count: exactCount, error } = await query;
      if (seq !== fetchSeq.current) return; // superseded by a newer fetch
      const pageInRange = error
        ? pageAfterRangeError(page, PAGE_SIZE, error)
        : null;
      if (pageInRange !== null && pageInRange !== page) {
        setPage(pageInRange);
        return;
      }
      if (error) {
        // [CUSTOM EDIT] Pre-merge: opt-in column not applied yet.
        toast.error(
          isMissingOptInColumn(error)
            ? tOpt('toastPending')
            : t('toastFailedLoad'),
        );
        setLoading(false);
        return;
      }
      contactRows = data ?? [];
      count = exactCount ?? 0;
    }

    setTotalCount(count);

    const boundedPage = pageAfterShrink(page, count, PAGE_SIZE, countIsExact);
    if (contactRows.length === 0 && boundedPage !== page) {
      setPage(boundedPage);
      return;
    }

    if (contactRows.length === 0) {
      setContacts([]);
      setLoading(false);
      return;
    }

    // Fetch tags for these contacts
    const contactIds = contactRows.map((c) => c.id);
    const { data: contactTags } = await supabase
      .from('contact_tags')
      .select('contact_id, tag_id')
      .in('contact_id', contactIds);
    if (seq !== fetchSeq.current) return; // superseded by a newer fetch

    const tagsByContact: Record<string, string[]> = {};
    contactTags?.forEach((ct) => {
      if (!tagsByContact[ct.contact_id]) tagsByContact[ct.contact_id] = [];
      tagsByContact[ct.contact_id].push(ct.tag_id);
    });

    const enriched: ContactWithTags[] = contactRows.map((c) => ({
      ...c,
      tags: (tagsByContact[c.id] ?? [])
        .map((tid) => tagsMap[tid])
        .filter(Boolean),
    }));

    setContacts(enriched);
    setLoading(false);
  }, [supabase, page, search, selectedTagIds, countryCode, optInFilter, segmentFilter, accountId, tagsMap, t, tOpt, tHist]);

  // Load-once-on-mount-ish data fetches. Each setter inside runs
  // inside an async promise completion (Supabase await), not
  // synchronously in the effect body, so the cascade the lint rule
  // warns about doesn't apply here.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchTags();
  }, [fetchTags]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchContacts();
  }, [fetchContacts]);

  // [CUSTOM EDIT] Opt-in/Opt-out stats for broadcast planning.
  const fetchOptInStats = useCallback(async () => {
    const countFor = (status: MarketingOptInStatus) =>
      supabase
        .from('contacts')
        .select('id', { count: 'exact', head: true })
        .eq('marketing_opt_in', status);
    const [inRes, outRes, unknownRes] = await Promise.all([
      countFor('opted_in'),
      countFor('opted_out'),
      countFor('unknown'),
    ]);
    if (inRes.error || outRes.error || unknownRes.error) {
      setOptInStats(null); // pre-merge: hide instead of erroring
      return;
    }
    setOptInStats({
      optedIn: inRes.count ?? 0,
      optedOut: outRes.count ?? 0,
      unknown: unknownRes.count ?? 0,
    });
  }, [supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchOptInStats();
  }, [fetchOptInStats, contacts.length]);

  // [CUSTOM EDIT] Customer History (roadmap #8): bulk-load order
  // summaries for the visible rows (one orders query, no N+1) so
  // each row can show its segment badges.
  const contactsKey = contacts.map((c) => c.id).join(',');
  const summariesLoaded = summaryState.key === contactsKey;
  const summaries = summariesLoaded
    ? summaryState.map
    : new Map<string, CustomerSummary>();
  useEffect(() => {
    let cancelled = false;
    const key = contacts.map((c) => c.id).join(',');
    loadSummariesForContacts(contacts.map((c) => c.id))
      .then(({ summaries: loaded }) => {
        if (!cancelled) setSummaryState({ key, map: loaded });
      })
      .catch(() => {
        if (!cancelled) setSummaryState({ key, map: new Map() });
      });
    return () => {
      cancelled = true;
    };
  }, [contacts]);

  // [CUSTOM EDIT] Opt-in/Opt-out: row toggle + bulk set (agent+).
  async function handleOptInToggle(contact: Contact) {
    const status = contactOptInStatus(contact);
    const result = await setContactOptIn(
      contact.id,
      status,
      status === 'opted_in' ? 'opt_out' : 'opt_in',
    );
    if (result === 'ok') {
      toast.success(tOpt('toastUpdated'));
      fetchContacts();
      fetchOptInStats();
    } else {
      toast.error(tOpt(result === 'pending' ? 'toastPending' : 'toastFailed'));
    }
  }

  async function handleBulkOptIn(action: 'opt_in' | 'opt_out') {
    const ids = [...selected];
    if (ids.length === 0) return;
    const now = new Date().toISOString();
    const patch =
      action === 'opt_in'
        ? {
            marketing_opt_in: 'opted_in',
            opt_in_at: now,
            opt_in_source: 'manual',
            opt_out_reason: null,
          }
        : {
            marketing_opt_in: 'opted_out',
            opt_out_at: now,
            opt_out_reason: 'manual',
          };
    const { error } = await supabase.from('contacts').update(patch).in('id', ids);
    if (error) {
      toast.error(
        tOpt(isMissingOptInColumn(error) ? 'toastPending' : 'toastFailed'),
      );
      return;
    }
    toast.success(tOpt('toastBulkUpdated', { count: ids.length }));
    setSelected(new Set());
    fetchContacts();
    fetchOptInStats();
  }

  function openAddForm() {
    setEditContact(null);
    setEditContactTags([]);
    setFormOpen(true);
  }

  async function openEditForm(contact: Contact) {
    const { data } = await supabase
      .from('contact_tags')
      .select('*')
      .eq('contact_id', contact.id);
    setEditContact(contact);
    setEditContactTags(data ?? []);
    setFormOpen(true);
  }

  function openDetail(contactId: string) {
    setDetailContactId(contactId);
    setDetailOpen(true);
  }

  function confirmDelete(contact: Contact) {
    setDeleteTarget(contact);
    setDeleteConfirmOpen(true);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);

    const { error } = await supabase
      .from('contacts')
      .delete()
      .eq('id', deleteTarget.id);

    if (error) {
      toast.error(t('toastFailedDelete'));
    } else {
      toast.success(t('toastDeleted'));
      fetchContacts();
    }

    setDeleting(false);
    setDeleteConfirmOpen(false);
    setDeleteTarget(null);
  }

  const allOnPageSelected =
    contacts.length > 0 && contacts.every((c) => selected.has(c.id));
  const someOnPageSelected = contacts.some((c) => selected.has(c.id));

  function toggleSelectAll() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        contacts.forEach((c) => next.delete(c.id));
      } else {
        contacts.forEach((c) => next.add(c.id));
      }
      return next;
    });
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleBulkDelete() {
    const ids = [...selected];
    if (ids.length === 0) return;
    setDeleting(true);

    const { error } = await supabase.from('contacts').delete().in('id', ids);

    if (error) {
      toast.error(t('toastBulkFailedDelete'));
    } else {
      toast.success(t('toastBulkDeleted', { count: ids.length }));
      setSelected(new Set());
      fetchContacts();
    }

    setDeleting(false);
    setBulkDeleteOpen(false);
  }

  const totalPages = Math.ceil(totalCount / PAGE_SIZE);
  const hasNext = page < totalPages - 1;
  const hasPrev = page > 0;

  // Tag filter helpers. Every change resets to page 0 — the result set
  // shrinks/grows so page N may no longer be valid (mirrors the search box).
  const allTags = Object.values(tagsMap).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const hasActiveFilters =
    search.trim().length > 0 ||
    selectedTagIds.length > 0 ||
    countryCode !== null ||
    optInFilter !== 'all' ||
    segmentFilter !== 'all'; // [CUSTOM EDIT] roadmap #6 + #8

  function toggleTagFilter(tagId: string) {
    setSelectedTagIds((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId]
    );
    setPage(0);
  }

  function clearTagFilters() {
    setSelectedTagIds([]);
    setPage(0);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {totalCount > 0 ? t('subtitle', { count: totalCount }) : t('subtitleZero')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canEditSettings && (
            <Button
              variant="outline"
              onClick={() => setCustomFieldsOpen(true)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              <SlidersHorizontal className="size-4" />
              {t('customFieldsBtn')}
            </Button>
          )}
          <GatedButton
            variant="outline"
            canAct={canEdit}
            gateReason={tGate('reasons.addOrImportContacts')}
            onClick={() => setImportOpen(true)}
            className="border-border text-muted-foreground hover:bg-muted"
          >
            <Upload className="size-4" />
            {t('importBtn')}
          </GatedButton>
          <GatedButton
            canAct={canEdit}
            gateReason={tGate('reasons.addOrImportContacts')}
            onClick={openAddForm}
            className="bg-primary hover:bg-primary/90 text-primary-foreground"
          >
            <Plus className="size-4" />
            {t('addContactBtn')}
          </GatedButton>
        </div>
      </div>

      {/* Search + tag filter */}
      <div className="space-y-2">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                // Reset pagination when the query changes — the result
                // set shrinks/grows, page N may no longer be valid.
                setPage(0);
              }}
              placeholder={t('searchPlaceholder')}
              className="pl-8 bg-card border-border text-foreground placeholder:text-muted-foreground"
            />
          </div>

          <Popover>
            <PopoverTrigger
              render={
                <Button
                  variant="outline"
                  className="border-border text-muted-foreground hover:bg-muted shrink-0"
                />
              }
            >
              <Filter className="size-4" />
              {t('filterByTags')}
              {selectedTagIds.length > 0 && (
                <span className="ml-1 inline-flex items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">
                  {selectedTagIds.length}
                </span>
              )}
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 p-0">
              <div className="flex items-center justify-between px-3 py-2 border-b border-border">
                <span className="text-sm font-medium text-popover-foreground">
                  {t('filterByTags')}
                </span>
                {selectedTagIds.length > 0 && (
                  <button
                    onClick={clearTagFilters}
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    {t('clearAll')}
                  </button>
                )}
              </div>
              {allTags.length === 0 ? (
                <p className="px-3 py-4 text-sm text-muted-foreground text-center">
                  {t('noTagsYet')}
                </p>
              ) : (
                <div className="max-h-64 overflow-y-auto py-1">
                  {allTags.map((tag) => (
                    <label
                      key={tag.id}
                      className="flex items-center gap-2.5 px-3 py-1.5 cursor-pointer hover:bg-muted/50"
                    >
                      <Checkbox
                        checked={selectedTagIds.includes(tag.id)}
                        onCheckedChange={() => toggleTagFilter(tag.id)}
                        aria-label={t('filterByTag', { name: tag.name })}
                      />
                      <span
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: tag.color }}
                      />
                      <span className="text-sm text-popover-foreground truncate">
                        {tag.name}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </PopoverContent>
          </Popover>

          <PhoneCountrySelect
            value={countryCode}
            onChange={(next) => {
              setCountryCode(next);
              setPage(0);
            }}
            className="shrink-0 hover:bg-muted"
          />

          {/* [CUSTOM EDIT] Opt-in/Opt-out filter (roadmap #6) */}
          <select
            value={optInFilter}
            onChange={(e) => {
              setOptInFilter(e.target.value as 'all' | MarketingOptInStatus);
              setPage(0);
            }}
            aria-label={tOpt('filterLabel')}
            className="h-9 shrink-0 rounded-md border border-border bg-card px-2 text-sm text-foreground"
          >
            <option value="all">{tOpt('filterAll')}</option>
            <option value="opted_in">{tOpt('badge.opted_in')}</option>
            <option value="opted_out">{tOpt('badge.opted_out')}</option>
            <option value="unknown">{tOpt('badge.unknown')}</option>
          </select>

          {/* [CUSTOM EDIT] Customer History segment filter (roadmap #8) */}
          <select
            value={segmentFilter}
            onChange={(e) => {
              setSegmentFilter(e.target.value as SegmentFilter);
              setPage(0);
            }}
            aria-label={tHist('filterLabel')}
            className="h-9 shrink-0 rounded-md border border-border bg-card px-2 text-sm text-foreground"
          >
            <option value="all">{tHist('filterAll')}</option>
            {CUSTOMER_SEGMENTS.map((segment) => (
              <option key={segment} value={segment}>
                {tHist(`segment.${segment}`)}
              </option>
            ))}
          </select>
        </div>

        {/* [CUSTOM EDIT] Opt-in stats for broadcast planning */}
        {optInStats && (
          <p className="text-xs text-muted-foreground">
            {tOpt('stats', optInStats)}
          </p>
        )}

        {/* [CUSTOM EDIT] Customer History stats (roadmap #8) */}
        <ContactsHistoryStats accountId={accountId} />

        {/* Active tag-filter chips */}
        {selectedTagIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedTagIds.map((id) => {
              const tag = tagsMap[id];
              if (!tag) return null;
              return (
                <span
                  key={id}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: tag.color + '20',
                    color: tag.color,
                  }}
                >
                  {tag.name}
                  <button
                    onClick={() => toggleTagFilter(id)}
                    aria-label={t('removeTagFilter', { name: tag.name })}
                    className="hover:opacity-70"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              );
            })}
            <button
              onClick={clearTagFilters}
              className="text-xs text-muted-foreground hover:text-foreground px-1"
            >
              {t('clearAll')}
            </button>
          </div>
        )}
      </div>

      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/40 px-4 py-2">
          <p className="text-sm text-foreground">
            {t('selectedCount', { count: selected.size })}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSelected(new Set())}
              className="text-muted-foreground hover:text-foreground"
            >
              {t('clearSelection')}
            </Button>
            <GatedButton
              size="sm"
              canAct={canEdit}
              gateReason={tGate('reasons.createBroadcasts')}
              // [CUSTOM EDIT] Manual-select: deep-link picked ids to the wizard.
              onClick={() =>
                router.push(
                  `/broadcasts/new?contacts=${[...selected].join(',')}`,
                )
              }
              className="bg-primary hover:bg-primary/90 text-primary-foreground"
            >
              <Send className="size-4" />
              {t('messageSelected', { count: selected.size })}
            </GatedButton>
            {/* [CUSTOM EDIT] Bulk opt-in/opt-out (roadmap #6) */}
            <GatedButton
              variant="outline"
              size="sm"
              canAct={canEdit}
              gateReason={tGate('reasons.addOrImportContacts')}
              onClick={() => handleBulkOptIn('opt_in')}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {tOpt('bulkMarkOptedIn')}
            </GatedButton>
            <GatedButton
              variant="outline"
              size="sm"
              canAct={canEdit}
              gateReason={tGate('reasons.addOrImportContacts')}
              onClick={() => handleBulkOptIn('opt_out')}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {tOpt('bulkMarkOptedOut')}
            </GatedButton>
            <GatedButton
              variant="destructive"
              size="sm"
              canAct={canEdit}
              gateReason={tGate('reasons.deleteContacts')}
              onClick={() => setBulkDeleteOpen(true)}
            >
              <Trash2 className="size-4" />
              {t('deleteSelected')}
            </GatedButton>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="rounded-lg border border-border overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="w-10">
                <Checkbox
                  checked={allOnPageSelected}
                  indeterminate={!allOnPageSelected && someOnPageSelected}
                  onCheckedChange={toggleSelectAll}
                  disabled={contacts.length === 0}
                  aria-label={t('selectAllOnPage')}
                />
              </TableHead>
              <TableHead className="text-muted-foreground">{t('tableColumns.name')}</TableHead>
              <TableHead className="text-muted-foreground">{t('tableColumns.phone')}</TableHead>
              <TableHead className="text-muted-foreground hidden md:table-cell">{t('tableColumns.email')}</TableHead>
              <TableHead className="text-muted-foreground hidden lg:table-cell">{t('tableColumns.company')}</TableHead>
              <TableHead className="text-muted-foreground hidden md:table-cell">{t('tableColumns.tags')}</TableHead>
              {/* [CUSTOM EDIT] Opt-in/Opt-out badge column (roadmap #6) */}
              <TableHead className="text-muted-foreground hidden sm:table-cell">{tOpt('column')}</TableHead>
              {/* [CUSTOM EDIT] Customer History segment column (roadmap #8) */}
              <TableHead className="text-muted-foreground hidden md:table-cell">{tHist('column')}</TableHead>
              <TableHead className="text-muted-foreground hidden lg:table-cell">{t('tableColumns.createdAt')}</TableHead>
              <TableHead className="text-muted-foreground w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow className="border-border">
                <TableCell colSpan={10} className="text-center py-12">
                  <div className="flex flex-col items-center gap-2">
                    <Loader2 className="size-6 animate-spin text-primary" />
                    <p className="text-sm text-muted-foreground">{t('loading')}</p>
                  </div>
                </TableCell>
              </TableRow>
            ) : contacts.length === 0 ? (
              <TableRow className="border-border">
                <TableCell colSpan={10} className="text-center py-12">
                  <div className="flex flex-col items-center gap-2">
                    <Users className="size-8 text-muted-foreground" />
                    <p className="text-sm text-muted-foreground">
                      {hasActiveFilters
                        ? t('noContactsMatch')
                        : t('noContactsYet')}
                    </p>
                    {!hasActiveFilters && (
                      <GatedButton
                        canAct={canEdit}
                        gateReason={tGate('reasons.addOrImportContacts')}
                        variant="outline"
                        size="sm"
                        onClick={openAddForm}
                        className="mt-2 border-border text-muted-foreground hover:bg-muted"
                      >
                        <Plus className="size-3.5" />
                        {t('addFirstContact')}
                      </GatedButton>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              contacts.map((contact) => (
                <TableRow
                  key={contact.id}
                  className="border-border hover:bg-muted/50 cursor-pointer"
                  onClick={() => openDetail(contact.id)}
                >
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    <Checkbox
                      checked={selected.has(contact.id)}
                      onCheckedChange={() => toggleSelect(contact.id)}
                      aria-label={t('selectContact', { name: contact.name || contact.phone })}
                    />
                  </TableCell>
                  <TableCell className="text-foreground font-medium">
                    {contact.name || <span className="text-muted-foreground italic">{t('unnamed')}</span>}
                  </TableCell>
                  <TableCell className="text-muted-foreground font-mono text-xs">
                    {contact.phone}
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden md:table-cell text-sm">
                    {contact.email || <span className="text-muted-foreground">-</span>}
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden lg:table-cell text-sm">
                    {contact.company || <span className="text-muted-foreground">-</span>}
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    <div className="flex flex-wrap gap-1">
                      {contact.tags && contact.tags.length > 0 ? (
                        contact.tags.slice(0, 3).map((tag) => (
                          <span
                            key={tag.id}
                            className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: tag.color + '20',
                              color: tag.color,
                            }}
                          >
                            {tag.name}
                          </span>
                        ))
                      ) : (
                        <span className="text-muted-foreground text-xs">-</span>
                      )}
                      {contact.tags && contact.tags.length > 3 && (
                        <span className="text-[10px] text-muted-foreground">
                          +{contact.tags.length - 3}
                        </span>
                      )}
                    </div>
                  </TableCell>
                  {/* [CUSTOM EDIT] Opt-in/Opt-out badge (roadmap #6) */}
                  <TableCell className="hidden sm:table-cell">
                    <OptInBadge status={contactOptInStatus(contact)} />
                  </TableCell>
                  {/* [CUSTOM EDIT] Customer History segments (roadmap #8) */}
                  <TableCell className="hidden md:table-cell">
                    {summariesLoaded ? (
                      <SegmentBadges
                        segments={
                          summaries.get(contact.id)?.segments ?? ['new']
                        }
                      />
                    ) : (
                      <span className="text-muted-foreground text-xs">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs hidden lg:table-cell">
                    {new Date(contact.created_at).toLocaleDateString(locale, {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-muted-foreground hover:text-foreground"
                            onClick={(e) => e.stopPropagation()}
                          />
                        }
                      >
                        <MoreHorizontal className="size-4" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        className="bg-popover border-border"
                      >
                        {/* [CUSTOM EDIT] Customer history (roadmap #8) */}
                        <DropdownMenuItem
                          onClick={(e) => {
                            e.stopPropagation();
                            setHistoryContact(contact);
                            setHistoryOpen(true);
                          }}
                          className="text-popover-foreground focus:bg-muted focus:text-foreground"
                        >
                          <History className="size-4" />
                          {tHist('menuHistory')}
                        </DropdownMenuItem>
                        {/* [CUSTOM EDIT] Create order for this contact (order management) */}
                        <DropdownMenuItem
                          onClick={(e) => {
                            e.stopPropagation();
                            router.push(`/orders?contact=${contact.id}`);
                          }}
                          className="text-popover-foreground focus:bg-muted focus:text-foreground"
                        >
                          <ShoppingBag className="size-4" />
                          {t('createOrder')}
                        </DropdownMenuItem>
                        {/* [CUSTOM EDIT] Opt-in/Opt-out toggle (roadmap #6) */}
                        {canEdit && (
                          <DropdownMenuItem
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOptInToggle(contact);
                            }}
                            className="text-popover-foreground focus:bg-muted focus:text-foreground"
                          >
                            {contactOptInStatus(contact) === 'opted_in'
                              ? tOpt('markOptedOut')
                              : tOpt('markOptedIn')}
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditForm(contact);
                          }}
                          className="text-popover-foreground focus:bg-muted focus:text-foreground"
                        >
                          <Pencil className="size-4" />
                          {t('editAction')}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator className="bg-border" />
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={(e) => {
                            e.stopPropagation();
                            confirmDelete(contact);
                          }}
                        >
                          <Trash2 className="size-4" />
                          {t('deleteAction')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-xs text-muted-foreground">
            {t('showingPagination', {
              start: page * PAGE_SIZE + 1,
              end: Math.min((page + 1) * PAGE_SIZE, totalCount),
              total: totalCount
            })}
          </p>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="icon-sm"
              disabled={!hasPrev}
              onClick={() => setPage((p) => p - 1)}
              className="border-border text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="text-xs text-muted-foreground px-2">
              {t('pageCount', { page: page + 1, total: totalPages })}
            </span>
            <Button
              variant="outline"
              size="icon-sm"
              disabled={!hasNext}
              onClick={() => setPage((p) => p + 1)}
              className="border-border text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}

      {/* [CUSTOM EDIT] Customer History sheet (roadmap #8) */}
      <CustomerHistorySheet
        contact={historyContact}
        open={historyOpen}
        onOpenChange={setHistoryOpen}
      />

      {/* Contact Form Dialog */}
      <ContactForm
        open={formOpen}
        onOpenChange={setFormOpen}
        contact={editContact}
        contactTags={editContactTags}
        onSaved={() => {
          fetchContacts();
          fetchTags();
        }}
        onViewExisting={(id) => {
          setFormOpen(false);
          openDetail(id);
        }}
      />

      {/* Contact Detail Sheet */}
      <ContactDetailView
        open={detailOpen}
        onOpenChange={setDetailOpen}
        contactId={detailContactId}
        onUpdated={fetchContacts}
      />

      {/* Import Modal */}
      <ImportModal
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={fetchContacts}
      />

      {/* Custom Fields Manager (admin+) */}
      {canEditSettings && (
        <CustomFieldsManager
          open={customFieldsOpen}
          onOpenChange={setCustomFieldsOpen}
        />
      )}

      {/* Delete Confirmation */}
      <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">{t('deleteContactTitle')}</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {t('deleteContactDesc', { name: deleteTarget?.name || deleteTarget?.phone || '' })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="bg-popover border-border">
            <Button
              variant="outline"
              onClick={() => setDeleteConfirmOpen(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {t('cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={deleting}
            >
              {deleting && <Loader2 className="size-4 animate-spin" />}
              {t('deleteBtn')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Delete Confirmation */}
      <Dialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">
              {t('deleteBulkTitle')}
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {t('deleteBulkDesc', { count: selected.size })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="bg-popover border-border">
            <Button
              variant="outline"
              onClick={() => setBulkDeleteOpen(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {t('cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleBulkDelete}
              disabled={deleting}
            >
              {deleting && <Loader2 className="size-4 animate-spin" />}
              {t('deleteBtn')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
