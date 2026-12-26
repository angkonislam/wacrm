'use client';

import { useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { fetchAllPages } from '@/lib/supabase/paged-query';
import { Checkbox } from '@/components/ui/checkbox';
import { Loader2, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
// [CUSTOM EDIT] Opt-in/Opt-out badge (roadmap #6).
import { OptInBadge } from '../opt-in-out/opt-in-ui';
import {
  isMissingOptInColumn,
  normalizeOptInStatus,
} from '../opt-in-out/logic';

/**
 * [CUSTOM — Angkon's fork] Manual audience picker: searchable
 * contact list with a checkbox per contact, select-all-visible and
 * clear. Selection lives in the wizard's AudienceConfig.contactIds;
 * this component only edits that list. See CUSTOM-FEATURES.md.
 */

interface PickerContact {
  id: string;
  name: string | null;
  phone: string | null;
  marketing_opt_in?: string | null; // [CUSTOM EDIT] roadmap #6
}

/** Rows rendered at once; search narrows the list beyond this. */
const MAX_RENDERED = 200;

interface ManualContactPickerProps {
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}

export function ManualContactPicker({
  selectedIds,
  onChange,
}: ManualContactPickerProps) {
  const t = useTranslations('Broadcasts.wizard');
  const [contacts, setContacts] = useState<PickerContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [search, setSearch] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function fetchContacts() {
      setLoading(true);
      try {
        const supabase = createClient();
        let rows: PickerContact[];
        try {
          rows = await fetchAllPages<PickerContact>((from, to) =>
            supabase
              .from('contacts')
              .select('id, name, phone, marketing_opt_in')
              .order('name')
              .order('id')
              .range(from, to)
          );
        } catch (err) {
          // [CUSTOM EDIT] Pre-merge: column not applied yet.
          if (!isMissingOptInColumn(err)) throw err;
          rows = await fetchAllPages<PickerContact>((from, to) =>
            supabase
              .from('contacts')
              .select('id, name, phone')
              .order('name')
              .order('id')
              .range(from, to)
          );
        }
        if (!cancelled) setContacts(rows);
      } catch {
        if (!cancelled) setLoadError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    fetchContacts();
    return () => {
      cancelled = true;
    };
  }, []);

  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return contacts;
    return contacts.filter(
      (c) =>
        (c.name ?? '').toLowerCase().includes(term) ||
        (c.phone ?? '').toLowerCase().includes(term)
    );
  }, [contacts, search]);

  const rendered = visible.slice(0, MAX_RENDERED);
  const allVisibleSelected =
    visible.length > 0 && visible.every((c) => selected.has(c.id));
  const someVisibleSelected = visible.some((c) => selected.has(c.id));

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange([...next]);
  }

  function toggleSelectAllVisible() {
    const next = new Set(selected);
    if (allVisibleSelected) {
      visible.forEach((c) => next.delete(c.id));
    } else {
      visible.forEach((c) => next.add(c.id));
    }
    onChange([...next]);
  }

  return (
    <div className="border-border bg-card/50 space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-foreground text-sm font-medium">
          {t('selectAudience.method.manual')}
        </p>
        <p className="text-muted-foreground text-xs">
          {t('selectAudience.manualSelectedCount', { count: selected.size })}
        </p>
      </div>

      <div className="relative">
        <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('selectAudience.manualSearchPlaceholder')}
          className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus:border-primary focus:ring-primary h-9 w-full rounded-lg border pr-2.5 pl-8 text-sm outline-none focus:ring-1"
        />
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-4">
          <Loader2 className="text-primary h-4 w-4 animate-spin" />
          <span className="text-muted-foreground text-xs">
            {t('selectAudience.calculating')}
          </span>
        </div>
      ) : loadError ? (
        <p className="text-muted-foreground py-2 text-xs">
          {t('selectAudience.manualLoadError')}
        </p>
      ) : contacts.length === 0 ? (
        <p className="text-muted-foreground py-2 text-xs">
          {t('selectAudience.manualNoContacts')}
        </p>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <label className="text-foreground flex cursor-pointer items-center gap-2.5 text-sm">
              <Checkbox
                checked={allVisibleSelected}
                indeterminate={!allVisibleSelected && someVisibleSelected}
                onCheckedChange={toggleSelectAllVisible}
                disabled={visible.length === 0}
                aria-label={t('selectAudience.manualSelectAllVisible')}
              />
              {t('selectAudience.manualSelectAllVisible')}
            </label>
            {selected.size > 0 && (
              <button
                type="button"
                onClick={() => onChange([])}
                className="text-muted-foreground hover:text-foreground text-xs"
              >
                {t('selectAudience.manualClear')}
              </button>
            )}
          </div>

          {visible.length === 0 ? (
            <p className="text-muted-foreground py-2 text-xs">
              {t('selectAudience.manualNoResults')}
            </p>
          ) : (
            <div className="border-border max-h-72 overflow-y-auto rounded-lg border">
              {rendered.map((contact) => {
                const label = contact.name?.trim() || contact.phone || '';
                return (
                  <label
                    key={contact.id}
                    className="border-border hover:bg-muted/50 flex cursor-pointer items-center gap-2.5 border-b px-3 py-2 last:border-b-0"
                  >
                    <Checkbox
                      checked={selected.has(contact.id)}
                      onCheckedChange={() => toggle(contact.id)}
                      aria-label={t('selectAudience.manualSelectContact', {
                        name: label,
                      })}
                    />
                    <span className="text-foreground min-w-0 flex-1 truncate text-sm">
                      {contact.name?.trim() || contact.phone}
                    </span>
                    {contact.name?.trim() && contact.phone && (
                      <span className="text-muted-foreground shrink-0 text-xs">
                        {contact.phone}
                      </span>
                    )}
                    {/* [CUSTOM EDIT] Opted-out picks are excluded at
                        send for marketing templates (roadmap #6). */}
                    {normalizeOptInStatus(contact.marketing_opt_in) ===
                      'opted_out' && <OptInBadge status="opted_out" />}
                  </label>
                );
              })}
            </div>
          )}

          {visible.length > rendered.length && (
            <p className="text-muted-foreground text-xs">
              {t('selectAudience.manualShowing', {
                shown: rendered.length,
                total: visible.length,
              })}
            </p>
          )}
        </>
      )}
    </div>
  );
}
