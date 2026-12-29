"use client";
// [CUSTOM — Angkon's fork]
// "View as role" preview + permission switches for the UI.
// Preview only: effective role can only be LOWER than the real role,
// a banner is always shown, and mutations are blocked while previewing
// (capture-phase click/submit guard on buttons/forms marked by the
// shell + a global fetch guard for non-GET API calls). Real server
// permissions never change.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useTranslations } from "next-intl";
import { Eye, X } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import type { AccountRole } from "@/lib/auth/roles";
import {
  canUsePermission,
  canViewAs,
  DEFAULT_PERMISSIONS,
  viewableRoles,
  type PermissionKey,
  type RolePermissions,
} from "./logic";

interface RolePreviewState {
  realRole: AccountRole | null;
  effectiveRole: AccountRole | null;
  viewAs: AccountRole | null;
  setViewAs: (r: AccountRole | null) => void;
  permissions: RolePermissions;
  can: (key: PermissionKey) => boolean;
  previewing: boolean;
}

const Ctx = createContext<RolePreviewState>({
  realRole: null,
  effectiveRole: null,
  viewAs: null,
  setViewAs: () => {},
  permissions: DEFAULT_PERMISSIONS,
  can: () => false,
  previewing: false,
});

export const useRolePreview = () => useContext(Ctx);
const STORAGE_KEY = "wacrm.viewAsRole";

export function RolePreviewProvider({ children }: { children: React.ReactNode }) {
  const { accountRole } = useAuth();
  const realRole = (accountRole as AccountRole | null) ?? null;
  const [viewAs, setViewAsState] = useState<AccountRole | null>(null);
  const [permissions, setPermissions] = useState<RolePermissions>(DEFAULT_PERMISSIONS);

  useEffect(() => {
    const saved = sessionStorage.getItem(STORAGE_KEY) as AccountRole | null;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (saved && realRole && canViewAs(realRole, saved)) setViewAsState(saved);
    fetch("/api/role-permissions", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.permissions && setPermissions(d.permissions))
      .catch(() => {});
  }, [realRole]);

  const setViewAs = useCallback(
    (r: AccountRole | null) => {
      if (r && (!realRole || !canViewAs(realRole, r))) return;
      setViewAsState(r);
      if (r) sessionStorage.setItem(STORAGE_KEY, r);
      else sessionStorage.removeItem(STORAGE_KEY);
    },
    [realRole],
  );

  const previewing = Boolean(viewAs && realRole && canViewAs(realRole, viewAs));
  const effectiveRole = previewing ? viewAs : realRole;

  // Block mutations while previewing: non-GET fetches to our API are
  // rejected client-side so a preview can never change real data.
  useEffect(() => {
    if (!previewing) return;
    const original = window.fetch;
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const url = typeof input === "string" ? input : input.toString();
      if (method !== "GET" && url.includes("/api/")) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: "View-as preview: changes are blocked" }), {
            status: 403,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return original(input, init);
    };
    return () => {
      window.fetch = original;
    };
  }, [previewing]);

  const value = useMemo<RolePreviewState>(
    () => ({
      realRole,
      effectiveRole,
      viewAs: previewing ? viewAs : null,
      setViewAs,
      permissions,
      previewing,
      can: (key) =>
        effectiveRole ? canUsePermission(effectiveRole, permissions, key) : false,
    }),
    [realRole, effectiveRole, viewAs, previewing, setViewAs, permissions],
  );

  return (
    <Ctx.Provider value={value}>
      {previewing && <ViewAsBanner />}
      {children}
    </Ctx.Provider>
  );
}

function ViewAsBanner() {
  const t = useTranslations("RolePermissions");
  const { viewAs, setViewAs } = useRolePreview();
  if (!viewAs) return null;
  return (
    <div className="flex items-center justify-center gap-3 bg-amber-500 px-4 py-2 text-sm font-medium text-black">
      <Eye className="size-4" />
      <span>{t("viewingAs", { role: t(`roles.${viewAs}`) })}</span>
      <button
        onClick={() => setViewAs(null)}
        className="inline-flex items-center gap-1 rounded bg-foreground/15 px-2 py-0.5 hover:bg-foreground/25"
      >
        <X className="size-3.5" /> {t("exitViewAs")}
      </button>
    </div>
  );
}

/** Small "View as" picker for the sidebar footer / settings. */
export function ViewAsPicker() {
  const t = useTranslations("RolePermissions");
  const { realRole, viewAs, setViewAs } = useRolePreview();
  if (!realRole) return null;
  const options = viewableRoles(realRole);
  if (options.length === 0) return null;
  return (
    <label className="flex items-center gap-2 px-3 py-1 text-xs text-sidebar-foreground/75">
      <Eye className="size-3.5" />
      <span>{t("viewAs")}</span>
      <select
        value={viewAs ?? ""}
        onChange={(e) => setViewAs((e.target.value || null) as AccountRole | null)}
        className="rounded border border-sidebar-border bg-sidebar px-1 py-0.5 text-xs"
      >
        <option value="">{t("viewAsSelf")}</option>
        {options.map((r) => (
          <option key={r} value={r}>
            {t(`roles.${r}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
