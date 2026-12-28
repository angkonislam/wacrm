import {
  Coins,
  FileText,
  Inbox,
  KeyRound,
  LayoutGrid,
  Palette,
  Building2, // [CUSTOM EDIT] Company branding (Settings -> Branding)
  PlugZap,
  Shield,
  ShoppingCart, // [CUSTOM EDIT] WooCommerce Sync (roadmap #2)
  DatabaseBackup, // [CUSTOM EDIT] Backup / Export (roadmap #9)
  MessagesSquare, // [CUSTOM EDIT] Facebook channel (Phase 2 #1)
  Camera, // [CUSTOM EDIT] Instagram channel (Phase 2 #2)
  Music2, // [CUSTOM EDIT] TikTok channel (Phase 2 #4)
  Globe, // [CUSTOM EDIT] Website live chat (Phase 2 #3)
  Tag, // [CUSTOM EDIT] Labels + team assign (Chatwoot-gap #2)
  Bot, // [CUSTOM EDIT] Automation Rules (Chatwoot-gap #3)
  Mail, // [CUSTOM EDIT] Email inbox (Chatwoot-gap #5)
  Smartphone, // [CUSTOM EDIT] PWA + push (Chatwoot-gap #6)
  Tags,
  User,
  UsersRound,
  Zap,
  type LucideIcon,
} from 'lucide-react';

/**
 * Settings information architecture for the redesigned page.
 *
 * The flat tab strip became a grouped left rail with a new Overview
 * landing. The URL query param stays `?tab=` (deep-linkable, and it
 * keeps the existing links in sidebar.tsx / header.tsx working) — we
 * just map the old values onto the new sections.
 */
export const SETTINGS_SECTIONS = [
  'overview',
  'profile',
  'security',
  'appearance',
  'branding', // [CUSTOM EDIT] Company branding (name + logo)
  'roles', // [CUSTOM EDIT] Role permission switches + View as role
  'whatsapp',
  'templates',
  'quick-replies',
  'inbox',
  'fields',
  'deals',
  'members',
  'api',
  'woocommerce', // [CUSTOM EDIT] WooCommerce Sync (roadmap #2)
  'backup', // [CUSTOM EDIT] Backup / Export (roadmap #9)
  'facebook', // [CUSTOM EDIT] Facebook channel (Phase 2 #1)
  'instagram', // [CUSTOM EDIT] Instagram channel (Phase 2 #2)
  'tiktok', // [CUSTOM EDIT] TikTok channel (Phase 2 #4)
  'website', // [CUSTOM EDIT] Website live chat (Phase 2 #3)
  'labels', // [CUSTOM EDIT] Labels + team assign (Chatwoot-gap #2)
  'automation-rules', // [CUSTOM EDIT] Automation Rules (Chatwoot-gap #3)
  'email', // [CUSTOM EDIT] Email inbox (Chatwoot-gap #5)
  'mobile', // [CUSTOM EDIT] PWA + push (Chatwoot-gap #6)
  'ai-agent', // [CUSTOM EDIT] AI Sales Agent (feature 6 of 8)
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

// [CUSTOM EDIT] Connections dedupe (2026-12-27): connection setup
// lives only on the Connections page now. These sections stay in
// the type/resolver so old ?tab= deep links can redirect to
// /connections?setup=…, but the Settings rail hides them.
export const CONNECTION_SECTIONS: readonly SettingsSection[] = [
  'whatsapp',
  'woocommerce',
  'facebook',
  'instagram',
  'tiktok',
  'website',
  'email',
  'mobile',
  'ai-agent',
];

export function isConnectionSection(s: SettingsSection): boolean {
  return CONNECTION_SECTIONS.includes(s);
}

export const DEFAULT_SECTION: SettingsSection = 'overview';

/** Rail grouping. `adminOnly` items are hidden for non-admins. */
export interface SectionMeta {
  id: SettingsSection;
  label: string;
  icon: LucideIcon;
  group: 'top' | 'account' | 'workspace';
}

export const SECTION_META: Record<SettingsSection, SectionMeta> = {
  overview: { id: 'overview', label: 'Overview', icon: LayoutGrid, group: 'top' },
  profile: { id: 'profile', label: 'Your profile', icon: User, group: 'account' },
  security: { id: 'security', label: 'Login & security', icon: Shield, group: 'account' },
  appearance: { id: 'appearance', label: 'Appearance', icon: Palette, group: 'account' },
  // [CUSTOM EDIT] Company branding (name + logo, owner/admin edit)
  branding: { id: 'branding', label: 'Branding', icon: Building2, group: 'workspace' },
  // [CUSTOM EDIT] Role permission switches
  roles: { id: 'roles', label: 'Roles & permissions', icon: Shield, group: 'workspace' },
  whatsapp: { id: 'whatsapp', label: 'WhatsApp', icon: PlugZap, group: 'workspace' },
  templates: { id: 'templates', label: 'Templates', icon: FileText, group: 'workspace' },
  'quick-replies': { id: 'quick-replies', label: 'Quick replies', icon: Zap, group: 'workspace' },
  inbox: { id: 'inbox', label: 'Inbox', icon: Inbox, group: 'workspace' },
  fields: { id: 'fields', label: 'Fields & tags', icon: Tags, group: 'workspace' },
  deals: { id: 'deals', label: 'Deals & currency', icon: Coins, group: 'workspace' },
  members: { id: 'members', label: 'Team members', icon: UsersRound, group: 'workspace' },
  api: { id: 'api', label: 'API keys', icon: KeyRound, group: 'workspace' },
  // [CUSTOM EDIT] WooCommerce Sync (roadmap #2)
  woocommerce: { id: 'woocommerce', label: 'WooCommerce', icon: ShoppingCart, group: 'workspace' },
  // [CUSTOM EDIT] Backup / Export (roadmap #9)
  backup: { id: 'backup', label: 'Backup', icon: DatabaseBackup, group: 'workspace' },
  // [CUSTOM EDIT] Facebook channel (Phase 2 #1)
  facebook: { id: 'facebook', label: 'Facebook', icon: MessagesSquare, group: 'workspace' },
  // [CUSTOM EDIT] Instagram channel (Phase 2 #2)
  instagram: { id: 'instagram', label: 'Instagram', icon: Camera, group: 'workspace' },
  // [CUSTOM EDIT] TikTok channel (Phase 2 #4)
  tiktok: { id: 'tiktok', label: 'TikTok', icon: Music2, group: 'workspace' },
  // [CUSTOM EDIT] Website live chat (Phase 2 #3)
  website: { id: 'website', label: 'Website chat', icon: Globe, group: 'workspace' },
  // [CUSTOM EDIT] Labels + team assign (Chatwoot-gap #2)
  labels: { id: 'labels', label: 'Labels', icon: Tag, group: 'workspace' },
  // [CUSTOM EDIT] Automation Rules (Chatwoot-gap #3)
  'automation-rules': { id: 'automation-rules', label: 'Automation rules', icon: Bot, group: 'workspace' },
  // [CUSTOM EDIT] Email inbox (Chatwoot-gap #5)
  email: { id: 'email', label: 'Email', icon: Mail, group: 'workspace' },
  // [CUSTOM EDIT] PWA + push (Chatwoot-gap #6) — per-user, account group
  mobile: { id: 'mobile', label: 'Mobile app', icon: Smartphone, group: 'account' },
  // [CUSTOM EDIT] AI Sales Agent (feature 6 of 8)
  'ai-agent': { id: 'ai-agent', label: 'AI agent', icon: Bot, group: 'workspace' },
};

export const RAIL_GROUPS: { label: string | null; group: SectionMeta['group'] }[] = [
  { label: null, group: 'top' },
  { label: 'Account', group: 'account' },
  { label: 'Workspace', group: 'workspace' },
];

function isSection(value: string | null): value is SettingsSection {
  return !!value && (SETTINGS_SECTIONS as readonly string[]).includes(value);
}

/**
 * Resolve a raw `?tab=` value to a section. Legacy tabs from the old
 * flat layout collapse onto their new home (Tags + Custom fields → the
 * merged "Fields & tags" section). Anything unknown falls back to the
 * Overview landing.
 */
export function resolveSection(raw: string | null): SettingsSection {
  if (raw === 'tags' || raw === 'custom-fields') return 'fields';
  if (isSection(raw)) return raw;
  return DEFAULT_SECTION;
}
