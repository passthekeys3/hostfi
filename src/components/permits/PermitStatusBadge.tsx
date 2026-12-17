import { permitStatus, type PermitStatusKey } from "@/lib/permits";

const STYLES: Record<PermitStatusKey, string> = {
  expired: "bg-rose-50 text-rose-800 border-rose-200",
  soon30: "bg-orange-50 text-orange-800 border-orange-200",
  soon60: "bg-amber-50 text-amber-800 border-amber-200",
  ok: "bg-emerald-50 text-emerald-800 border-emerald-200",
  none: "bg-gray-50 text-gray-600 border-gray-200",
};

export function PermitStatusBadge({ expiresOn, today }: { expiresOn: string | null; today: string }) {
  const status = permitStatus(expiresOn, today);
  return (
    <span className={`text-xs font-semibold px-2.5 py-1 rounded-full border whitespace-nowrap ${STYLES[status.key]}`}>
      {status.label}
    </span>
  );
}
