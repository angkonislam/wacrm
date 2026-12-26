import type { Metadata } from "next";
import type { ReactNode } from "react";
import { MessageSquare } from "lucide-react";
// [CUSTOM EDIT] Mode toggle + shop branding on auth pages.
import { ModeToggle } from "@/components/layout/mode-toggle";

// Shared metadata for auth pages (login / signup / forgot-password).
// None of these should be indexed — they'd compete with the marketing
// landing in SERPs and offer nothing to a searcher who hasn't already
// signed up. Each page still gets its own <title> via its own
// metadata.title override below the route group layout.
export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export default function AuthLayout({ children }: { children: ReactNode }) {
  // [CUSTOM EDIT] Corner branding ("Miya'R Dokan") + light/dark
  // toggle reachable on login/signup/forgot/reset pages. The pages
  // themselves are themed by the CSS tokens in globals.css.
  return (
    <div className="relative">
      <div className="absolute left-4 top-4 z-10 flex items-center gap-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <MessageSquare className="h-4 w-4" />
        </div>
        <span className="text-sm font-semibold text-foreground">
          Miya&apos;R Dokan
        </span>
      </div>
      <ModeToggle className="absolute right-4 top-3 z-10" />
      {children}
    </div>
  );
}
