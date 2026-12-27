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
import { WhatsAppConfig } from '@/components/settings/whatsapp-config';
import { TemplateManager } from '@/components/settings/template-manager';
import { QuickRepliesManager } from '@/components/settings/quick-replies-manager';
import { FieldsAndTagsPanel } from '@/components/settings/fields-and-tags-panel';
import { DealsSettings } from '@/components/settings/deals-settings';
import { InboxSettings } from '@/components/settings/inbox-settings';
import { MembersTab } from '@/components/settings/members-tab';
import { ApiKeysSettings } from '@/components/settings/api-keys-settings';
// [CUSTOM EDIT] WooCommerce Sync (roadmap #2)
import { WooCommerceSettingsPanel } from '@/features/woocommerce-sync/settings-panel';
// [CUSTOM EDIT] Backup / Export (roadmap #9)
import { BackupSettingsPanel } from '@/features/backup-export/settings-panel';
// [CUSTOM EDIT] Facebook channel (Phase 2 #1)
import { FacebookSettingsPanel } from '@/features/facebook-channel/settings-panel';
// [CUSTOM EDIT] Instagram channel (Phase 2 #2)
import { InstagramSettingsPanel } from '@/features/instagram-channel/settings-panel';
// [CUSTOM EDIT] TikTok channel (Phase 2 #4)
import { TikTokSettingsPanel } from '@/features/tiktok-channel/settings-panel';
// [CUSTOM EDIT] Website live chat (Phase 2 #3)
import { WebsiteSettingsPanel } from '@/features/website-chat/settings-panel';
// [CUSTOM EDIT] Labels + team assign (Chatwoot-gap #2)
import { LabelsSettingsPanel } from '@/features/labels-team-assign/settings-panel';
// [CUSTOM EDIT] Automation Rules (Chatwoot-gap #3)
import { AutomationRulesSettingsPanel } from '@/features/automation-rules/settings-panel';
// [CUSTOM EDIT] Email inbox (Chatwoot-gap #5)
import { EmailSettingsPanel } from '@/features/email-inbox/settings-panel';
// [CUSTOM EDIT] PWA + push (Chatwoot-gap #6)
import { MobileAppSettingsPanel } from '@/features/pwa-push/settings-panel';
// [CUSTOM EDIT] AI Sales Agent (feature 6 of 8)
import { AiSalesAgentSettingsPanel } from '@/features/ai-sales-agent/settings-panel';
import {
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

  // [CUSTOM EDIT] Audit fixes: switching sections starts at the top
  // instead of keeping the previous section's scroll position.
  useEffect(() => {
    document.querySelector('main')?.scrollTo({ top: 0 });
  }, [section]);

  const go = (next: SettingsSection) => {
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

  const panel: Record<SettingsSection, ReactNode> = {
    overview: <SettingsOverview onSelect={go} />,
    profile: <ProfileForm />,
    security: <SecurityPanel />,
    appearance: <AppearancePanel />,
    whatsapp: <WhatsAppConfig />,
    templates: <TemplateManager />,
    'quick-replies': <QuickRepliesManager />,
    fields: <FieldsAndTagsPanel />,
    inbox: <InboxSettings />,
    deals: <DealsSettings />,
    members: <MembersTab />,
    api: <ApiKeysSettings />,
    // [CUSTOM EDIT] WooCommerce Sync (roadmap #2)
    woocommerce: <WooCommerceSettingsPanel />,
    // [CUSTOM EDIT] Backup / Export (roadmap #9)
    backup: <BackupSettingsPanel />,
    // [CUSTOM EDIT] Facebook channel (Phase 2 #1)
    facebook: <FacebookSettingsPanel />,
    // [CUSTOM EDIT] Instagram channel (Phase 2 #2)
    instagram: <InstagramSettingsPanel />,
    // [CUSTOM EDIT] TikTok channel (Phase 2 #4)
    tiktok: <TikTokSettingsPanel />,
    // [CUSTOM EDIT] Website live chat (Phase 2 #3)
    website: <WebsiteSettingsPanel />,
    // [CUSTOM EDIT] Labels + team assign (Chatwoot-gap #2)
    labels: <LabelsSettingsPanel />,
    // [CUSTOM EDIT] Automation Rules (Chatwoot-gap #3)
    'automation-rules': <AutomationRulesSettingsPanel />,
    // [CUSTOM EDIT] Email inbox (Chatwoot-gap #5)
    email: <EmailSettingsPanel />,
    // [CUSTOM EDIT] PWA + push (Chatwoot-gap #6)
    mobile: <MobileAppSettingsPanel />,
    // [CUSTOM EDIT] AI Sales Agent (feature 6 of 8)
    'ai-agent': <AiSalesAgentSettingsPanel />,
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
