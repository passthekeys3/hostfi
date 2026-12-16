import { SkeletonHeader, SkeletonLine, SkeletonCard } from "@/components/skeleton";

export default function CpaPackageLoading() {
  return (
    <div className="space-y-6 sm:space-y-8">
      <SkeletonHeader />
      <SkeletonCard className="p-6">
        <div className="space-y-4">
          {[1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="flex items-center justify-between gap-4">
              <SkeletonLine width="w-48" height="h-4" />
              <SkeletonLine width="w-20" height="h-4" />
            </div>
          ))}
        </div>
      </SkeletonCard>
    </div>
  );
}
