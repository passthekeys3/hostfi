import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  /** Optional back link for sub-pages. */
  back?: { href: string; label: string };
}

/**
 * Shared dashboard page header: H1, gray subtitle and right-aligned actions.
 * On phones the actions stack under the title.
 */
export function PageHeader({ title, subtitle, actions, back }: PageHeaderProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
      <div className="flex items-start sm:items-center gap-3 sm:gap-4 min-w-0">
        {back && (
          <Link
            href={back.href}
            aria-label={back.label}
            className="p-2 hover:bg-gray-100 rounded-xl transition-colors duration-150 min-w-[44px] min-h-[44px] flex items-center justify-center shrink-0"
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </Link>
        )}
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{title}</h1>
          {subtitle && (
            <div className="text-gray-600 mt-1 sm:mt-2 text-sm leading-relaxed max-w-3xl">{subtitle}</div>
          )}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}
