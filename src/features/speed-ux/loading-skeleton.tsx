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

/** [CUSTOM EDIT] QA fix 2026-12-29: in-list skeleton so a channel
 * list never flashes a false "no conversations" empty state while
 * its first fetch is still running. */
export function ConversationListSkeleton() {
  return (
    <div className="space-y-1" aria-busy="true" aria-label="Loading conversations">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 rounded-md px-3 py-2.5">
          <div className="h-9 w-9 shrink-0 animate-pulse rounded-full bg-muted" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Bubble-shaped placeholder while a thread's messages load. */
export function ThreadSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading messages">
      <div className="h-10 w-2/3 animate-pulse rounded-3xl rounded-bl-md bg-muted" />
      <div className="ml-auto h-10 w-1/2 animate-pulse rounded-3xl rounded-br-md bg-muted" />
      <div className="h-14 w-3/5 animate-pulse rounded-3xl rounded-bl-md bg-muted" />
    </div>
  );
}
