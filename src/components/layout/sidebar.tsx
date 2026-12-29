"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react"; // [CUSTOM EDIT] audit: scroll active nav into view
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import {
  Bell,
  // [CUSTOM EDIT] Bot, GitBranch, Workflow, Zap imports commented out
  // with their hidden nav items below (see navItems note) — restore
  // them together when un-hiding those items.
  Crown,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Radio,
  Settings,
  Package, // [CUSTOM EDIT] Products nav icon (product catalog)
  MessagesSquare, // [CUSTOM EDIT] Facebook channel nav icon (Phase 2 #1)
  Camera, // [CUSTOM EDIT] Instagram channel nav icon (Phase 2 #2)
  Music2, // [CUSTOM EDIT] TikTok channel nav icon (Phase 2 #4)
  Globe, // [CUSTOM EDIT] Website live chat nav icon (Phase 2 #3)
  Mail, // [CUSTOM EDIT] Email inbox nav icon (Chatwoot-gap #5)
  ShoppingBag, // [CUSTOM EDIT] Orders nav icon (order management)
  BarChart3, // [CUSTOM EDIT] Reports nav icon (Chatwoot-gap #4)
  PhoneCall, // [CUSTOM EDIT] Calls nav icon (call centre lite)
  Target, // [CUSTOM EDIT] Ad Attribution nav icon
  Plug, // [CUSTOM EDIT] Connections hub nav icon
  Inbox, // [CUSTOM EDIT] Omni Inbox nav icon
  Shield,
  User,
  UserCog,
  Users,
  UsersRound,
  X,
} from "lucide-react";
import type { AccountRole } from "@/lib/auth/roles";
// [CUSTOM EDIT] Customizable company branding (Settings -> Branding)
import { BrandMark } from "@/features/branding/brand-mark";
// [CUSTOM EDIT] Role permissions + View as role
import { useRolePreview, ViewAsPicker } from "@/features/role-permissions/view-as";
import { navVisible } from "@/features/role-permissions/logic";

// Per-role chip metadata used in the sidebar's account strip + the
// Members tab roster. Keeping this near both consumers in a single
// place avoids drift between the two surfaces — when a designer
// wants to recolour "agent" rows, this is the one diff.
const ROLE_CHIP: Record<
  AccountRole,
  { icon: typeof Crown; labelKey: string; className: string }
> = {
  owner: {
    icon: Crown,
    labelKey: "roleOwner",
    // Amber: scarce, immutable, "the boss" — gets visual emphasis.
    className:
      "border-amber-500/40 bg-amber-500/10 text-amber-300",
  },
  admin: {
    icon: Shield,
    labelKey: "roleAdmin",
    // Primary-tinted: significant but not as scarce as owner.
    className:
      "border-primary/40 bg-primary/10 text-primary",
  },
  agent: {
    icon: UserCog,
    labelKey: "roleAgent",
    // Neutral slate: the operational default.
    className:
      "border-border bg-muted text-foreground",
  },
  viewer: {
    icon: User,
    labelKey: "roleViewer",
    // Muted slate: read-only role; visually quieter than agent.
    className:
      "border-border bg-card text-muted-foreground",
  },
};
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface NavItem {
  href: string;
  labelKey: string;
  icon: typeof LayoutDashboard;
  /**
   * When true, the nav row renders a small "Beta" chip after the label.
   * Purely informational — doesn't affect routing or access.
   */
  beta?: boolean;
}

const navItems: NavItem[] = [
  { href: "/dashboard", labelKey: "dashboard", icon: LayoutDashboard },
  // [CUSTOM EDIT] Inbox = all platforms in one list (2026-12-29);
  // WhatsApp sits with the other channels below (route /inbox kept)
  { href: "/omni", labelKey: "omniInbox", icon: Inbox },
  { href: "/inbox", labelKey: "inbox", icon: MessageSquare },
  // [CUSTOM EDIT] Facebook channel (Phase 2 #1)
  { href: "/facebook", labelKey: "facebook", icon: MessagesSquare },
  // [CUSTOM EDIT] Instagram channel (Phase 2 #2)
  { href: "/instagram", labelKey: "instagram", icon: Camera },
  // [CUSTOM EDIT] TikTok channel (Phase 2 #4)
  { href: "/tiktok", labelKey: "tiktok", icon: Music2 },
  // [CUSTOM EDIT] Website live chat (Phase 2 #3)
  { href: "/website", labelKey: "website", icon: Globe },
  // [CUSTOM EDIT] Email inbox (Chatwoot-gap #5)
  { href: "/email", labelKey: "email", icon: Mail },
  { href: "/notifications", labelKey: "notifications", icon: Bell },
  { href: "/contacts", labelKey: "contacts", icon: Users },
  // [CUSTOM EDIT] Order Management (roadmap #1)
  { href: "/orders", labelKey: "orders", icon: ShoppingBag },
  // [CUSTOM EDIT] Product Catalog (roadmap #7)
  { href: "/products", labelKey: "products", icon: Package },
  // [CUSTOM EDIT] Call Centre Lite (callback queue + call logs)
  { href: "/calls", labelKey: "calls", icon: PhoneCall },
  // [CUSTOM EDIT] Reports + CSAT (Chatwoot-gap #4)
  { href: "/reports", labelKey: "reports", icon: BarChart3 },
  // [CUSTOM EDIT] Ad Attribution
  { href: "/attribution", labelKey: "attribution", icon: Target },
  { href: "/broadcasts", labelKey: "broadcasts", icon: Radio },
  // [CUSTOM EDIT] Redundant upstream nav items hidden (2026-12-27):
  // Pipelines, upstream Automations, Flows and AI Agents overlap
  // Angkon's own features (automation rules live in Settings) and
  // clutter the sidebar for the shop/client use. ONLY the nav rows
  // are hidden — pages, routes and code are untouched and still work
  // by direct URL (/pipelines, /automations, /flows, /agents). This
  // sidebar is also the mobile drawer, so one edit covers both.
  // To restore: uncomment the four rows below + the Bot/GitBranch/
  // Workflow/Zap icon imports at the top of this file.
  // { href: "/pipelines", labelKey: "pipelines", icon: GitBranch },
  // { href: "/automations", labelKey: "automations", icon: Zap },
  // { href: "/flows", labelKey: "flows", icon: Workflow, beta: true },
  // { href: "/agents", labelKey: "aiAgents", icon: Bot },
];

const bottomNavItems = [
  // [CUSTOM EDIT] Connections hub — all channel/helper setups in one place
  { href: "/connections", labelKey: "connections", icon: Plug },
  { href: "/settings", labelKey: "settings", icon: Settings },
];

interface SidebarProps {
  /** Controlled on mobile by the Header's hamburger button. Ignored on lg+. */
  open?: boolean;
  onClose?: () => void;
}

import { useTranslations } from "next-intl";

export function Sidebar({ open = false, onClose }: SidebarProps) {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const { profile, profileLoading, account, accountRole, signOut } = useAuth();
  // [CUSTOM EDIT] effective role respects View-as preview
  const { effectiveRole, permissions } = useRolePreview();
  const visibleNav = navItems.filter((i) => !effectiveRole || navVisible(i.href, effectiveRole, permissions));
  const visibleBottom = bottomNavItems.filter((i) => !effectiveRole || navVisible(i.href, effectiveRole, permissions));
  const totalUnread = useTotalUnread();
  const unreadNotifications = useUnreadNotifications();
  // Only surface the account-name strip when it actually carries
  // information. A solo user's personal account is named after them
  // (the 017 signup trigger seeds it from `full_name`), so showing it
  // here would just duplicate the user name in the footer below. Once
  // the account is renamed or the user joins a shared account, the
  // name diverges and the strip becomes meaningful — that's the signal
  // we gate on. Wait for the profile fetch to settle first, otherwise
  // the strip flashes in once the row resolves (a layout jump).
  const showAccountStrip =
    !profileLoading &&
    !!account?.name &&
    account.name !== profile?.full_name;

  // Close the drawer when route changes — users opened it to navigate,
  // so once they pick a destination the drawer should get out of the way.
  // [CUSTOM EDIT] Audit fix: keep the active item visible — the
  // nav scroll position persisted across pages and cut off the top.
  const navRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    navRef.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [pathname]);

  useEffect(() => {
    onClose?.();
    // Only pathname drives this — onClose identity doesn't need to re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Lock body scroll and allow Escape to close while the drawer is open on
  // mobile. No-ops on desktop because the sidebar isn't positioned there.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  return (
    <>
      {/* Backdrop — only exists on mobile and only when open. Clicking
          it closes the drawer. Hidden from lg+ since the sidebar is
          part of the main flex row there. */}
      <button
        type="button"
        aria-label={t("closeMenu")}
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-30 bg-background/70 backdrop-blur-sm transition-opacity lg:hidden",
          open
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0",
        )}
      />

      <aside
        className={cn(
          // Mobile: fixed drawer that slides in from the left.
          "fixed inset-y-0 left-0 z-40 flex h-full w-64 flex-col border-r border-border bg-card",
          "transition-transform duration-200 ease-out will-change-transform",
          open ? "translate-x-0" : "-translate-x-full",
          // Desktop: static, always visible — reset all the mobile framing.
          "lg:static lg:z-0 lg:w-60 lg:translate-x-0 lg:transition-none",
        )}
        aria-label={t("primaryNav")}
      >
        {/* Logo row. On mobile we put a close button here; on desktop the
            close button is hidden since the sidebar is always-visible. */}
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
          <Link href="/dashboard" className="flex items-center gap-2">
            {/* [CUSTOM EDIT] Company branding from Settings -> Branding
                (name + logo, editable any time; defaults shipped). */}
            <BrandMark />
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("closeMenu")}
            className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Main navigation */}
        <nav ref={navRef} className="flex-1 overflow-y-auto px-3 py-4 [scrollbar-width:thin]"> {/* [CUSTOM EDIT] audit: thin scrollbar */}
          <ul className="flex flex-col gap-1">
            {visibleNav.map((item) => {
              const isActive =
                pathname === item.href ||
                (item.href !== "/dashboard" && pathname.startsWith(item.href));

              const showUnreadDot =
                item.href === "/inbox" && totalUnread > 0 && !isActive;

              // Unlike the inbox dot, the notifications count stays visible
              // even while the page is active — it reflects unread state
              // (cleared by marking notifications read), not "currently
              // viewing this section".
              const showNotificationBadge =
                item.href === "/notifications" && unreadNotifications > 0;

              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      // Taller on mobile so fingers can hit the row reliably (≥44px).
                      "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:py-2",
                      isActive
                        ? "bg-primary/10 text-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <item.icon className="h-4 w-4" />
                    <span className="flex-1">{t(item.labelKey as string)}</span>
                    {item.beta && (
                      <span
                        aria-label={t("beta")}
                        className="rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-amber-300"
                      >
                        {t("beta")}
                      </span>
                    )}
                    {showUnreadDot && (
                      <span
                        aria-label={t("unreadConversations", { count: totalUnread })}
                        className="relative flex h-2 w-2"
                      >
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
                      </span>
                    )}
                    {showNotificationBadge && (
                      <span
                        aria-label={t("unreadNotifications", { count: unreadNotifications })}
                        className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground"
                      >
                        {unreadNotifications > 9 ? "9+" : unreadNotifications}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>

          <div className="my-4 border-t border-border" />

          <ul className="flex flex-col gap-1">
            {visibleBottom.map((item) => {
              const isActive = pathname.startsWith(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:py-2",
                      isActive
                        ? "bg-primary/10 text-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <item.icon className="h-4 w-4" />
                    {t(item.labelKey as string)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* User section */}
        <div className="shrink-0 border-t border-border p-3">
          {/* [CUSTOM EDIT] View as role picker (owner/admin only) */}
          <ViewAsPicker />
          {/* Account name display — surfaced only when the account
              name differs from the user's own name (see
              `showAccountStrip`). For a default solo account the two
              match, so we hide it to avoid duplicating the user name
              below; for renamed or shared accounts it tells the user
              which account they're acting in. */}
          {showAccountStrip && account?.name ? (
            <div className="mb-2 flex items-center gap-2 px-3 text-xs text-muted-foreground">
              <UsersRound className="size-3.5 shrink-0" />
              {/* `title=` exposes the full name on hover when it
                  gets truncated (long account names + narrow
                  sidebars). Cheap a11y win. */}
              <span className="truncate" title={account.name}>
                {account.name}
              </span>
              {accountRole ? (
                // Always render the chip — owners used to be
                // invisible here, which made them indistinguishable
                // from admins at a glance. Now everyone sees their
                // role (with a colour cue) regardless of tier.
                (() => {
                  const meta = ROLE_CHIP[accountRole];
                  const Icon = meta.icon;
                  return (
                    <span
                      className={`ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider ${meta.className}`}
                    >
                      <Icon className="size-3" />
                      {t(meta.labelKey as string)}
                    </span>
                  );
                })()
              ) : null}
            </div>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted/60 focus:bg-muted/60 focus:outline-none data-popup-open:bg-muted/60">
              <Avatar className="size-8 shrink-0">
                {profile?.avatar_url ? (
                  <AvatarImage
                    src={profile.avatar_url}
                    alt={profile.full_name ?? t("defaultAvatar")}
                  />
                ) : null}
                <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">
                  {profile?.full_name?.charAt(0)?.toUpperCase() ??
                    profile?.email?.charAt(0)?.toUpperCase() ??
                    "U"}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">
                  {profile?.full_name ?? t("defaultUser")}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {profile?.email ?? ""}
                </p>
              </div>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              side="top"
              sideOffset={6}
              className="min-w-56 bg-popover text-popover-foreground ring-border"
            >
              <DropdownMenuItem
                render={
                  <Link
                    href="/settings?tab=profile"
                    onClick={onClose}
                    className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                  />
                }
              >
                <User className="size-4" />
                {t("menuProfile")}
              </DropdownMenuItem>
              <DropdownMenuItem
                render={
                  <Link
                    href="/connections?setup=whatsapp"
                    onClick={onClose}
                    className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                  />
                }
              >
                <Settings className="size-4" />
                {t("menuSettings")}
              </DropdownMenuItem>
              <DropdownMenuSeparator className="bg-border" />
              <DropdownMenuItem
                onClick={signOut}
                className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
              >
                <LogOut className="size-4" />
                {t("menuSignOut")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>
    </>
  );
}
