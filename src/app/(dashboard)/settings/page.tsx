'use client';

import { Suspense, useEffect, useMemo, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { useAuth } from '@/hooks/use-auth';
import { useTheme } from '@/hooks/use-theme';
import { SettingsRail } from '@/components/settings/settings-rail';
import { SettingsOverview } from '@/components/settings/settings-overview';
import { ProfileForm } from '@/components/settings/profile-form';
import { SecurityPanel } from '@/components/settings/security-panel';
import { AppearancePanel } from '@/components/settings/appearance-panel';
import { TemplateManager } from '@/components/settings/template-manager';
import { QuickRepliesManager } from '@/components/settings/quick-replies-manager';
import { FieldsAndTagsPanel } from '@/components/settings/fields-and-tags-panel';
import { DealsSettings } from '@/components/settings/deals-settings';
import { InboxSettings } from '@/components/settings/inbox-settings';
import { MembersTab } from '@/components/settings/members-tab';
import { ApiKeysSettings } from '@/components/settings/api-keys-settings';
// [CUSTOM EDIT] WooCommerce Sync (roadmap #2)
// [CUSTOM EDIT] Backup / Export (roadmap #9)
import { BackupSettingsPanel } from '@/features/backup-export/settings-panel';
// [CUSTOM EDIT] Facebook channel (Phase 2 #1)
// [CUSTOM EDIT] Instagram channel (Phase 2 #2)
// [CUSTOM EDIT] TikTok channel (Phase 2 #4)
// [CUSTOM EDIT] Website live chat (Phase 2 #3)
// [CUSTOM EDIT] Labels + team assign (Chatwoot-gap #2)
import { LabelsSettingsPanel } from '@/features/labels-team-assign/settings-panel';
// [CUSTOM EDIT] Automation Rules (Chatwoot-gap #3)
import { AutomationRulesSettingsPanel } from '@/features/automation-rules/settings-panel';
// [CUSTOM EDIT] Company branding (Settings -> Branding)
import { BrandingSettingsPanel } from '@/features/branding/settings-panel';
// [CUSTOM EDIT] Role permission switches — inside Team members
import { RolePermissionsPanel } from '@/features/role-permissions/settings-panel';
// [CUSTOM EDIT] Email inbox (Chatwoot-gap #5)
// [CUSTOM EDIT] PWA + push (Chatwoot-gap #6)
// [CUSTOM EDIT] AI Sales Agent (feature 6 of 8)
import {
  isConnectionSection, // [CUSTOM EDIT] Connections dedupe
  resolveSection,
  type SettingsSection,
} from '@/components/settings/settings-sections';

// `useSearchParams` opts this page out of static prerendering unless it
// sits under a Suspense boundary. Without one, the production build hits
// the "missing Suspense with CSR bailout" error and the whole page bails
// to client-side rendering — shipping a settings screen whose rail never
// wires up its click handlers. You land on the section the URL carried
// (the account-menu Settings link points at `?tab=whatsapp`) and can't
// navigate away. Mirror the login/signup split: a thin wrapper supplies
// the boundary; the inner component reads the query string.
export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <SettingsPageInner />
    </Suspense>
  );
}

function SettingsPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { defaultCurrency } = useAuth();
  const { mode } = useTheme();
  const t = useTranslations('Settings');

  // The URL (`?tab=`) is the single source of truth for the active
  // section — deep-linkable, and it keeps the existing links in the
  // app sidebar/header working. Legacy tab values (tags, custom-fields)
  // resolve onto their new home; unknown/empty → the Overview landing.
  const section = resolveSection(searchParams.get('tab'));

  // [CUSTOM EDIT] Connections dedupe (2026-12-27): connection setup
  // lives only on the Connections page. Old deep links
  // (/settings?tab=whatsapp etc.) land there instead.
  useEffect(() => {
    if (isConnectionSection(section)) {
      router.replace(`/connections?setup=${section}`);
    }
  }, [section, router]);

  // [CUSTOM EDIT] Audit fixes: switching sections starts at the top
  // instead of keeping the previous section's scroll position.
  useEffect(() => {
    document.querySelector('main')?.scrollTo({ top: 0 });
  }, [section]);

  const go = (next: SettingsSection) => {
    // [CUSTOM EDIT] Connections dedupe: e.g. Overview WhatsApp tile
    if (isConnectionSection(next)) {
      router.replace(`/connections?setup=${next}`);
      return;
    }
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', next);
    router.replace(`/settings?${params.toString()}`, { scroll: false });
  };

  // Cheap, fetch-free rail hints. The Overview landing carries the
  // full live status/counts; the rail just surfaces the two that are
  // already in context.
  const hints: Partial<Record<SettingsSection, ReactNode>> = useMemo(
    () => ({
      appearance: mode.charAt(0).toUpperCase() + mode.slice(1),
      deals: defaultCurrency,
    }),
    [mode, defaultCurrency],
  );

  // [CUSTOM EDIT] Connections dedupe: connection panels removed —
  // they render inside Connections now.
  const panel: Partial<Record<SettingsSection, ReactNode>> = {
    overview: <SettingsOverview onSelect={go} />,
    profile: <ProfileForm />,
    security: <SecurityPanel />,
    appearance: <AppearancePanel />,
    // [CUSTOM EDIT] Company branding (name + logo)
    branding: <BrandingSettingsPanel />,
    templates: <TemplateManager />,
    'quick-replies': <QuickRepliesManager />,
    fields: <FieldsAndTagsPanel />,
    inbox: <InboxSettings />,
    deals: <DealsSettings />,
    // [CUSTOM EDIT] Roles & permissions lives inside Team members
    // (no separate section) — switches + View-as below the roster.
    members: (
      <div className="space-y-6">
        <MembersTab />
        <RolePermissionsPanel />
      </div>
    ),
    api: <ApiKeysSettings />,
    // [CUSTOM EDIT] WooCommerce Sync (roadmap #2)
    // [CUSTOM EDIT] Backup / Export (roadmap #9)
    backup: <BackupSettingsPanel />,
    // [CUSTOM EDIT] Facebook channel (Phase 2 #1)
    // [CUSTOM EDIT] Instagram channel (Phase 2 #2)
    // [CUSTOM EDIT] TikTok channel (Phase 2 #4)
    // [CUSTOM EDIT] Website live chat (Phase 2 #3)
    // [CUSTOM EDIT] Labels + team assign (Chatwoot-gap #2)
    labels: <LabelsSettingsPanel />,
    // [CUSTOM EDIT] Automation Rules (Chatwoot-gap #3)
    'automation-rules': <AutomationRulesSettingsPanel />,
    // [CUSTOM EDIT] Email inbox (Chatwoot-gap #5)
    // [CUSTOM EDIT] PWA + push (Chatwoot-gap #6)
    // [CUSTOM EDIT] AI Sales Agent (feature 6 of 8)
  };

  return (
    <div>
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          {t('pageTitle')}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('pageDesc')}
        </p>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[236px_minmax(0,1fr)] lg:items-start">
        <SettingsRail active={section} onSelect={go} hints={hints} />
        <div className="min-w-0">{panel[section]}</div>
      </div>
    </div>
  );
}
