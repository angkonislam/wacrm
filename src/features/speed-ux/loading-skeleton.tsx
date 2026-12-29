// [CUSTOM — Angkon's fork] Instant loading skeleton shown the moment a
// section is clicked (Next.js loading.tsx). Theme tokens only
// (bg-muted / bg-card / border-border) so it follows light/dark +
// accent. Its presence also lets Next prefetch sections ahead of the
// click, which is the real speed win on shared hosting.
export function SectionLoadingSkeleton() {
  return (
    <div className="flex h-full min-h-0 flex-1 gap-3 p-3" aria-busy="true" aria-label="Loading">
      <div className="hidden w-80 shrink-0 flex-col gap-2 md:flex">
        <div className="h-9 animate-pulse rounded-md bg-muted" />
        {Array.from({ length: 7 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 rounded-lg border border-border bg-card p-3">
            <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-muted" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
            </div>
          </div>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="h-12 animate-pulse rounded-lg border border-border bg-card" />
        <div className="flex-1 animate-pulse rounded-lg border border-border bg-card" />
        <div className="h-11 animate-pulse rounded-md bg-muted" />
      </div>
    </div>
  );
}
