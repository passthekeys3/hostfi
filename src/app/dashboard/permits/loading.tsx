import { SkeletonHeader, SkeletonLine, SkeletonCard } from "@/components/skeleton";

export default function PermitsLoading() {
  return (
    <div className="space-y-6 sm:space-y-8">
      <SkeletonHeader />
      {[1, 2].map(i => (
        <SkeletonCard key={i} className="p-5">
          <SkeletonLine width="w-48" height="h-5" />
          <div className="mt-4 space-y-3">
            {[1, 2].map(j => (
              <div key={j} className="flex items-center gap-4">
                <SkeletonLine width="w-24" height="h-4" />
                <SkeletonLine width="w-40" height="h-4" />
                <SkeletonLine width="w-20" height="h-4" className="ml-auto" />
              </div>
            ))}
          </div>
        </SkeletonCard>
      ))}
    </div>
  );
}
