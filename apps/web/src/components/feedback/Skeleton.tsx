/** Placeholder block. Decorative; the wrapping SkeletonList announces loading once. */
export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-xl bg-ink-100 ${className}`}
      data-testid="skeleton"
    />
  );
}

export function SkeletonList({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <ul aria-hidden="true" className="space-y-3">
        {Array.from({ length: rows }, (_, i) => (
          <li key={i} className="rounded-2xl bg-white p-4 shadow-card ring-1 ring-ink-100">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="mt-2 h-4 w-1/2" />
            <Skeleton className="mt-4 h-5 w-24" />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SkeletonPage({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" className="mx-auto max-w-3xl px-4 py-10">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="space-y-4">
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    </div>
  );
}
