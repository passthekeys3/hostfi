import { SkeletonHeader, SkeletonStatCard, SkeletonChartCard, SkeletonTable } from "@/components/skeleton";

export default function CashFlowLoading() {
  return (
    <div className="space-y-6 sm:space-y-10">
      <SkeletonHeader />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5">
        <SkeletonStatCard />
        <SkeletonStatCard />
        <SkeletonStatCard />
        <SkeletonStatCard />
      </div>
      <SkeletonChartCard />
      <SkeletonTable rows={6} columns={5} />
    </div>
  );
}
