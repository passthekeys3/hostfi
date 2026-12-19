"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { LayoutDashboard, Building2, Receipt, Settings, Menu, X, Inbox, BarChart3, Bell, GitCompareArrows, FileText, Calculator, Upload, MessageSquare, DollarSign, Link2, CreditCard, LogOut, Lock, Handshake, BookOpen, ExternalLink, Scale, Landmark, Users, ScrollText, TrendingDown, Timer, ChevronDown, FolderArchive, Car, ClipboardCheck, CalendarClock, Plug } from "lucide-react";
import { usePlan } from "@/hooks/usePlan";
import { SHOW_PARTNERS } from "@/lib/feature-flags";
import { useDashboardData } from "@/hooks/useDashboardData";
import { canAccessFeature } from "@/lib/feature-gates";
import { useState, useEffect, useRef, useMemo, useSyncExternalStore } from "react";

interface NavItem {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  badge: number;
  badgeColor?: 'red';
  feature?: string;
}

interface NavSection {
  id: string;
  label?: string;
  collapsible: boolean;
  items: NavItem[];
}

const COLLAPSED_KEY = "hostfi_sidebar_collapsed";
const COLLAPSED_EVENT = "hostfi:sidebar-collapsed";
const DEFAULT_COLLAPSED = ["taxes", "insights", "account"];

function subscribeCollapsed(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(COLLAPSED_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(COLLAPSED_EVENT, callback);
  };
}

function readCollapsedRaw(): string | null {
  try {
    return localStorage.getItem(COLLAPSED_KEY);
  } catch {
    return null;
  }
}

function parseCollapsed(raw: string | null): string[] {
  if (!raw) return DEFAULT_COLLAPSED;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === "string");
  } catch {
    // ignore malformed storage
  }
  return DEFAULT_COLLAPSED;
}

function useNavSections(): NavSection[] {
  const { alerts, anomalies, loading } = useDashboardData();

  return useMemo(() => {
    // Inbox: count of unprocessed parsed emails (new_parsed alerts)
    const inboxCount = loading ? 0 : alerts.filter(a => a.type === 'new_parsed').length;
    // Alerts: count of active (non-resolved) anomalies + overdue/due_soon alerts
    const alertCount = loading ? 0 : (
      anomalies.filter(a => a.status === 'new' || a.status === 'acknowledged').length +
      alerts.filter(a => a.type === 'overdue').length
    );

    const sections: NavSection[] = [
      {
        id: "overview",
        collapsible: false,
        items: [
          { href: "/dashboard", label: "Overview", icon: LayoutDashboard, badge: 0 },
          { href: "/dashboard/inbox", label: "Inbox", icon: Inbox, badge: inboxCount },
          { href: "/dashboard/alerts", label: "Alerts", icon: Bell, badge: alertCount, badgeColor: 'red' as const },
        ],
      },
      {
        id: "money",
        label: "Money",
        collapsible: false,
        items: [
          { href: "/dashboard/properties", label: "Properties", icon: Building2, badge: 0 },
          { href: "/dashboard/expenses", label: "Expenses", icon: Receipt, badge: 0 },
          { href: "/dashboard/revenue", label: "Revenue", icon: DollarSign, badge: 0 },
          { href: "/dashboard/statements", label: "Statements", icon: ScrollText, badge: 0 },
        ],
      },
      {
        id: "taxes",
        label: "Taxes",
        collapsible: true,
        items: [
          { href: "/dashboard/tax", label: "Tax prep", icon: Calculator, badge: 0, feature: 'tax-prep' },
          { href: "/dashboard/depreciation", label: "Depreciation", icon: TrendingDown, badge: 0, feature: 'tax-prep' },
          { href: "/dashboard/str-tracker", label: "STR tax tracker", icon: Timer, badge: 0, feature: 'tax-prep' },
          { href: "/dashboard/mileage", label: "Mileage log", icon: Car, badge: 0 },
          { href: "/dashboard/reconciliation", label: "1099-K", icon: Scale, badge: 0 },
          { href: "/dashboard/nec", label: "1099-NEC", icon: Users, badge: 0 },
          { href: "/dashboard/occupancy-tax", label: "Occupancy tax", icon: Landmark, badge: 0 },
          { href: "/dashboard/permits", label: "Permits", icon: ClipboardCheck, badge: 0 },
          { href: "/dashboard/cpa-package", label: "CPA package", icon: FolderArchive, badge: 0, feature: 'cpa-package' },
        ],
      },
      {
        id: "insights",
        label: "Insights",
        collapsible: true,
        items: [
          { href: "/dashboard/analytics", label: "Analytics", icon: BarChart3, badge: 0 },
          { href: "/dashboard/cash-flow", label: "Cash flow", icon: CalendarClock, badge: 0 },
          { href: "/dashboard/reports", label: "Reports", icon: FileText, badge: 0, feature: 'reports' },
          { href: "/dashboard/benchmarking", label: "Benchmarking", icon: GitCompareArrows, badge: 0, feature: 'benchmarking' },
          { href: "/dashboard/ask", label: "Ask AI", icon: MessageSquare, badge: 0, feature: 'ask-ai' },
          { href: "/dashboard/connect-ai", label: "Use your own AI", icon: Plug, badge: 0, feature: 'mcp-connector' },
        ],
      },
      {
        id: "account",
        label: "Account",
        collapsible: true,
        items: [
          { href: "/dashboard/integrations", label: "Integrations", icon: Link2, badge: 0, feature: 'integrations' },
          { href: "/dashboard/import", label: "Import", icon: Upload, badge: 0 },
          ...(SHOW_PARTNERS ? [{ href: "/dashboard/partners", label: "Partners", icon: Handshake, badge: 0 }] : []),
          { href: "/dashboard/billing", label: "Billing", icon: CreditCard, badge: 0 },
          { href: "/dashboard/settings", label: "Settings", icon: Settings, badge: 0 },
        ],
      },
    ];

    return sections;
  }, [alerts, anomalies, loading]);
}

function isItemActive(pathname: string, href: string) {
  return href === "/dashboard" ? pathname === "/dashboard" : pathname.startsWith(href);
}

function SidebarUser() {
  const [user, setUser] = useState<{ email?: string; name?: string; plan?: string } | null>(null);
  const router = useRouter();

  useEffect(() => {
    const loadUser = async () => {
      try {
        const { createClient } = await import("@/lib/supabase/client");
        const supabase = createClient();
        if (!supabase) return;
        const { data: { user: authUser } } = await supabase.auth.getUser();
        if (!authUser) return;
        const { data: profile } = await supabase.from('profiles').select('full_name, plan').eq('id', authUser.id).single();
        setUser({
          email: authUser.email,
          name: profile?.full_name || authUser.email?.split('@')[0] || 'User',
          plan: profile?.plan || 'free',
        });
      } catch (error) {
        console.error("Failed to load user profile:", error);
      }
    };

    loadUser();
    const handlePlanUpdated = () => { loadUser(); };
    window.addEventListener('hostfi:plan-updated', handlePlanUpdated);
    return () => window.removeEventListener('hostfi:plan-updated', handlePlanUpdated);
  }, []);

  const handleLogout = async () => {
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      if (supabase) await supabase.auth.signOut();
    } catch (error) {
      console.error("Failed to sign out:", error);
    }
    router.push('/login');
  };

  const initial = (user?.name || user?.email || 'U')[0].toUpperCase();
  const planLabel = user?.plan === 'free' ? 'Free plan' : user?.plan === 'pro' ? 'Pro plan' : user?.plan === 'business' ? 'Business plan' : user?.plan || 'Free plan';

  return (
    <div className="px-5 py-4 border-t border-gray-100">
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-xs font-semibold text-gray-600">{initial}</div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-medium text-gray-900 truncate">{user?.name || 'Loading...'}</p>
          <p className="text-[10px] text-gray-500">{planLabel}</p>
        </div>
        <button
          onClick={handleLogout}
          aria-label="Log out"
          className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

export function Sidebar() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const { plan } = usePlan();
  const sections = useNavSections();
  // Ids of sections the user collapsed, persisted in localStorage. The server snapshot
  // (and first client render) uses the defaults so hydration stays consistent.
  const collapsedRaw = useSyncExternalStore(subscribeCollapsed, readCollapsedRaw, () => null);
  const collapsed = useMemo(() => parseCollapsed(collapsedRaw), [collapsedRaw]);

  const toggleSection = (id: string) => {
    const next = collapsed.includes(id) ? collapsed.filter((v) => v !== id) : [...collapsed, id];
    try {
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
    } catch {
      // ignore unavailable storage
    }
    window.dispatchEvent(new Event(COLLAPSED_EVENT));
  };

  // Close sidebar on route change (mobile)
  const prevPathname = useRef(pathname);
  useEffect(() => {
    if (prevPathname.current !== pathname) {
      setOpen(false);
      prevPathname.current = pathname;
    }
  }, [pathname]);

  const NavLink = ({ item }: { item: NavItem }) => {
    const isActive = isItemActive(pathname, item.href);
    const locked = item.feature ? !canAccessFeature(plan, item.feature) : false;
    return (
      <Link
        href={item.href}
        onClick={() => setOpen(false)}
        aria-label={item.badge > 0 ? `${item.label}, ${item.badge} notifications` : item.label}
        aria-current={isActive ? "page" : undefined}
        className={cn(
          "flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium transition-all duration-150 relative min-h-[36px] focus:outline-none focus:ring-2 focus:ring-teal-500/40",
          isActive
            ? "bg-teal-50 text-teal-700 font-semibold"
            : "text-gray-500 hover:text-gray-900 hover:bg-gray-50"
        )}
      >
        {isActive && (
          <div className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-5 bg-teal-500 rounded-r-full" aria-hidden="true" />
        )}
        <item.icon className={cn("w-[18px] h-[18px]", isActive ? "text-teal-600" : "")} aria-hidden="true" />
        {item.label}
        {locked && (
          <Lock className="w-3.5 h-3.5 text-gray-300 ml-auto" aria-hidden="true" />
        )}
        {!locked && item.badge > 0 && (
          <span className={cn(
            "ml-auto min-w-[20px] h-[20px] flex items-center justify-center text-[10px] font-bold rounded-full leading-none",
            'badgeColor' in item && item.badgeColor === 'red'
              ? 'bg-rose-500 text-white'
              : 'bg-teal-500 text-white'
          )} aria-hidden="true">
            {item.badge}
          </span>
        )}
      </Link>
    );
  };

  return (
    <>
      {/* Skip to main content link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-1/2 focus:-translate-x-1/2 focus:z-[100] focus:px-4 focus:py-2 focus:bg-teal-500 focus:text-white focus:rounded-lg focus:text-sm focus:font-medium"
      >
        Skip to main content
      </a>

      {/* Mobile toggle */}
      <button
        onClick={() => setOpen(!open)}
        aria-label="Toggle navigation"
        aria-expanded={open}
        className="lg:hidden fixed top-4 left-4 z-50 p-2.5 bg-white rounded-lg shadow-md border border-gray-200/60 min-w-[44px] min-h-[44px] flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-teal-500/40"
      >
        {open ? <X className="w-5 h-5" aria-hidden="true" /> : <Menu className="w-5 h-5" aria-hidden="true" />}
      </button>

      {/* Overlay */}
      {open && <div className="lg:hidden fixed inset-0 bg-black/40 z-30 backdrop-blur-sm" onClick={() => setOpen(false)} />}

      {/* Sidebar */}
      <aside className={cn(
        "fixed lg:static inset-y-0 left-0 z-40 w-[260px] shrink-0 bg-white flex flex-col transition-transform lg:translate-x-0 border-r border-gray-200/60",
        open ? "translate-x-0" : "-translate-x-full"
      )}>
        {/* Logo */}
        <div className="px-5 py-6 border-b border-gray-100">
          <Link href="/dashboard" className="flex items-center gap-3" onClick={() => setOpen(false)}>
            <div className="w-9 h-9 rounded-lg flex items-center justify-center shadow-sm overflow-hidden">
              <Image src="/logo.svg" alt="HostFi" width={36} height={36} />
            </div>
            <div>
              <span className="text-lg font-bold tracking-tight text-gray-900">HostFi</span>
            </div>
          </Link>
        </div>

        {/* Nav — single scrollable area */}
        <nav aria-label="Main navigation" className="flex-1 px-3 py-3 overflow-y-auto scrollbar-hide">
          {sections.map((section) => {
            const hasActive = section.items.some((item) => isItemActive(pathname, item.href));
            const isCollapsed = section.collapsible && collapsed.includes(section.id) && !hasActive;
            const listId = `nav-section-${section.id}`;
            return (
              <div key={section.id} className={section.label ? "mt-3" : undefined}>
                {section.label && section.collapsible && (
                  <button
                    type="button"
                    onClick={() => toggleSection(section.id)}
                    aria-expanded={!isCollapsed}
                    aria-controls={listId}
                    className="flex w-full items-center justify-between px-3 py-1.5 mb-0.5 rounded-md text-[10px] font-semibold uppercase tracking-widest text-gray-500 hover:text-gray-900 focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                  >
                    {section.label}
                    <ChevronDown className={cn("w-3.5 h-3.5 transition-transform", isCollapsed ? "-rotate-90" : "")} aria-hidden="true" />
                  </button>
                )}
                {section.label && !section.collapsible && (
                  <p className="px-3 py-1.5 mb-0.5 text-[10px] font-semibold uppercase tracking-widest text-gray-500">{section.label}</p>
                )}
                <ul id={listId} className="space-y-0.5" role="list" hidden={isCollapsed}>
                  {section.items.map((item) => (
                    <li key={item.href}>
                      <NavLink item={item} />
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          <div className="my-3 mx-3 border-t border-gray-100" />
          <a
            href="https://docs.hostfi.ai"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium text-gray-500 hover:text-gray-900 hover:bg-gray-50 transition-all duration-150"
          >
            <BookOpen className="w-[18px] h-[18px]" aria-hidden="true" />
            Help & docs
            <ExternalLink className="w-3 h-3 ml-auto text-gray-300" aria-hidden="true" />
          </a>
        </nav>
        
        <SidebarUser />
      </aside>
    </>
  );
}
