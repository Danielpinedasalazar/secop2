/**
 * The one skeleton block.
 *
 * RankingSkeleton and EntidadSkeleton each declared their own identical copy of
 * this, so a change to the placeholder tint had to be made twice or the two
 * loading states drifted apart.
 *
 * `animate-pulse` is safe to use unconditionally now: the global
 * prefers-reduced-motion rule in globals.css stops it. That matters most here,
 * because the drill-down's skeleton can run for ~25 s against a cold container
 * and a full-page pulsing block is exactly what that media query exists for.
 */
export function Block({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-hairline ${className}`} />;
}
