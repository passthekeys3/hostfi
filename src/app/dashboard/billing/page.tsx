"use client";

import { useState, useEffect } from "react";
import { Check, CreditCard, Zap, Crown, Building2, ArrowRight, Shield, AlertCircle, Mail, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

import { PageHeader } from "@/components/page-header";
import { PlanChangeDialog } from "@/components/plan-change-dialog";
import { planChangeSummary } from "@/lib/plan-change-summary";
import {
  extraPropertyQuantity,
  formatExtraPropertyPrice,
  includedProperties,
  TRIAL_DAYS,
  type ExtraPropertyInterval,
  type PaidPlan,
} from "@/lib/extra-properties";
type BillingPeriod = "monthly" | "annual";
type PlanId = "free" | "pro" | "business";
type SubscriptionStatus = "active" | "past_due" | "canceled" | "trialing" | null;

interface UserPlan {
  plan: PlanId;
  subscriptionStatus: SubscriptionStatus;
  stripeConfigured: boolean;
}

interface BillingDetails {
  propertyCount: number | null;
  /** Unix seconds, only while trialing. */
  trialEnd: number | null;
  billingInterval: ExtraPropertyInterval | null;
}

const PLANS = [
  {
    id: "free" as PlanId,
    name: "Free",
    monthlyPrice: 0,
    annualPrice: 0,
    icon: Building2,
    description: "Everything you need to get started",
    properties: "3 properties",
    features: [
      "Up to 3 properties",
      "Receipt scanning (3/mo)",
      "Revenue tracking (CSV)",
      "Basic analytics",
      "1099-K & 1099-NEC tracking",
    ],
    notIncluded: [
      "Ask AI financial assistant",
      "Schedule E tax export",
      "Anomaly detection",
      "Unlimited receipt scanning",
      "PMS integrations",
    ],
  },
  {
    id: "pro" as PlanId,
    name: "Pro",
    monthlyPrice: 15,
    annualPrice: 12,
    icon: Zap,
    description: "For growing portfolios",
    badge: "Most popular",
    properties: "10 properties included",
    extraPropertyRate: "$2.50/property beyond 10",
    features: [
      "Up to 10 properties",
      "+$2.50/mo per property beyond 10 ($24/yr on yearly)",
      "Unlimited AI categorization and bill parsing",
      "Ask AI: 300 questions/month (fair use)",
      "AI monthly summaries",
      "Full anomaly detection",
      "Schedule E tax export",
      "Depreciation",
      "STR tax tracker",
      "CPA package",
      "Unlimited receipt scanning",
      "Unlimited email parsing",
    ],
    notIncluded: [
      "Cross-property benchmarking",
      "Slack integration",
      "Priority support",
    ],
  },
  {
    id: "business" as PlanId,
    name: "Business",
    monthlyPrice: 49,
    annualPrice: 39,
    icon: Crown,
    description: "For teams and property managers",
    properties: "25 properties included",
    extraPropertyRate: "$2/property beyond 25",
    features: [
      "Up to 25 properties",
      "+$2/mo per property beyond 25 ($19.20/yr on yearly)",
      "Everything in Pro",
      "Cross-property benchmarking",
      "Slack integration",
      "Priority support",
    ],
    notIncluded: [],
  },
];

function notifyPlanUpdated() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("hostfi:plan-updated"));
  }
}

export default function BillingPage() {
  const [billing, setBilling] = useState<BillingPeriod>("monthly");
  const [userPlan, setUserPlan] = useState<UserPlan>({
    plan: "free",
    subscriptionStatus: null,
    stripeConfigured: true,
  });
  const [upgrading, setUpgrading] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [openingPortal, setOpeningPortal] = useState(false);
  const [pendingChange, setPendingChange] = useState<{ plan: PaidPlan; billing: BillingPeriod } | null>(null);
  const [changingPlan, setChangingPlan] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState(false);
  const [loading, setLoading] = useState(true);
  const [details, setDetails] = useState<BillingDetails>({
    propertyCount: null,
    trialEnd: null,
    billingInterval: null,
  });

  // Property count (for the extra-property line) and, for paid plans, trial end and billing
  // interval from Stripe via the sync endpoint.
  const loadBillingDetails = async (plan: PlanId) => {
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      if (!supabase) return;
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      // Billed properties only: inactive ones are not charged as extras.
      const { count } = await supabase
        .from("properties")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .or("status.is.null,status.neq.inactive");
      setDetails((prev) => ({ ...prev, propertyCount: count ?? 0 }));

      if (plan !== "free") {
        const res = await fetch("/api/stripe/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        if (res.ok) {
          const data = await res.json();
          setDetails((prev) => ({
            ...prev,
            trialEnd: typeof data.trialEnd === "number" ? data.trialEnd : null,
            billingInterval: data.billingInterval === "year" ? "year" : data.billingInterval === "month" ? "month" : null,
          }));
        }
      }
    } catch (error) {
      console.error("Failed to load billing details:", error);
    }
  };

  const loadProfilePlan = async () => {
    const { createClient } = await import("@/lib/supabase/client");
    const supabase = createClient();
    if (!supabase) return;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { data: profile } = await supabase
      .from("profiles")
      .select("plan, subscription_status")
      .eq("id", user.id)
      .single();
    const plan = (profile?.plan as PlanId) || "free";
    setUserPlan({
      plan,
      subscriptionStatus: (profile?.subscription_status as SubscriptionStatus) || null,
      stripeConfigured: true,
    });
    await loadBillingDetails(plan);
  };

  // Single ordered initialization: verify Stripe checkout return before loading profile
  // so initial DB reads never race with and overwrite a just-completed upgrade.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const params = new URLSearchParams(window.location.search);
      const upgrade = params.get("upgrade");
      const sessionId = params.get("session_id");

      if (upgrade === "success" || upgrade === "cancelled") {
        window.history.replaceState({}, "", "/dashboard/billing");
      }

      try {
        if (upgrade === "success") {
          setSyncing(true);
          const res = await fetch("/api/stripe/sync", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(sessionId ? { sessionId } : {}),
          });
          const data = await res.json();

          if (!cancelled) {
            if (res.ok && data.plan && data.plan !== "free") {
              const planLabel = PLANS.find((p) => p.id === data.plan)?.name || data.plan;
              setUserPlan({
                plan: data.plan as PlanId,
                subscriptionStatus: (data.subscriptionStatus as SubscriptionStatus) || "active",
                stripeConfigured: true,
              });
              setSuccessMessage(
                data.subscriptionStatus === "trialing"
                  ? `Your ${planLabel} trial has started. No card needed for ${TRIAL_DAYS} days.`
                  : `Successfully upgraded to ${planLabel}! Your new plan is now active.`
              );
              setDetails((prev) => ({
                ...prev,
                trialEnd: typeof data.trialEnd === "number" ? data.trialEnd : null,
                billingInterval: data.billingInterval === "year" ? "year" : data.billingInterval === "month" ? "month" : null,
              }));
              void loadBillingDetails(data.plan as PlanId);
              if (data.duplicateSubscriptionsFound) {
                setDuplicateWarning(true);
              }
              notifyPlanUpdated();
            } else if (res.ok && data.pending) {
              await loadProfilePlan();
              setErrorMessage(
                'Your payment is still being finalized by Stripe. Click "Sync billing status" in a moment instead of paying again.'
              );
            } else {
              await loadProfilePlan();
              setErrorMessage(
                data.error ||
                  'We could not confirm your upgrade automatically yet. Click "Sync billing status" below instead of paying again.'
              );
            }
          }
          if (!cancelled) setSyncing(false);
        } else {
          await loadProfilePlan();
        }
      } catch (error) {
        console.error("Failed to load billing info:", error);
        if (!cancelled) {
          setSyncing(false);
          if (upgrade === "success") {
            setErrorMessage(
              'We could not confirm your upgrade automatically yet. Click "Sync billing status" below instead of paying again.'
            );
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
    // Runs once on mount: it reads the checkout result from the URL and syncs billing a single time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentPlan = userPlan.plan;

  const handleSyncBilling = async () => {
    setSyncing(true);
    setSuccessMessage(null);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/stripe/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();

      if (!res.ok) {
        setErrorMessage(data.error || "Failed to sync billing status. Please try again.");
        return;
      }

      if (data.plan) {
        setUserPlan((prev) => ({
          ...prev,
          plan: data.plan as PlanId,
          subscriptionStatus: (data.subscriptionStatus as SubscriptionStatus) ?? null,
        }));
      }

      if (data.duplicateSubscriptionsFound) {
        setDuplicateWarning(true);
      }

      if (data.synced) {
        const planLabel = PLANS.find((p) => p.id === data.plan)?.name || data.plan;
        setSuccessMessage(`Billing synced — your ${planLabel} plan is active.`);
        notifyPlanUpdated();
      } else {
        setSuccessMessage("Billing status is up to date.");
      }
    } catch (error) {
      console.error("Failed to sync billing status:", error);
      setErrorMessage("Failed to sync billing status. Please try again.");
    } finally {
      setSyncing(false);
    }
  };

  const handleUpgrade = async (planId: PlanId, trial = false, billingOverride?: BillingPeriod) => {
    if (planId === "free" || planId === currentPlan || upgrading) return;
    const billingPeriod = billingOverride ?? billing;

    setUpgrading(trial ? `${planId}-trial` : planId);
    setSuccessMessage(null);
    setErrorMessage(null);

    let navigating = false;

    try {
      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(trial ? { plan: planId, billing: billingPeriod, trial: true } : { plan: planId, billing: billingPeriod }),
      });

      const data = await res.json();

      if (data.changePlan) {
        // Live subscription: switch in the app (after a confirm) instead of through Stripe.
        setPendingChange({ plan: planId as PaidPlan, billing: billingPeriod });
      } else if (data.alreadySubscribed) {
        setUserPlan((prev) => ({
          ...prev,
          plan: (data.plan as PlanId) || prev.plan,
          subscriptionStatus: (data.subscriptionStatus as SubscriptionStatus) || "active",
        }));
        setSuccessMessage(data.message || "Your plan is already active — we've synced your account.");
        notifyPlanUpdated();
      } else if (data.error) {
        if (data.plan) {
          setUserPlan((prev) => ({
            ...prev,
            plan: data.plan as PlanId,
            subscriptionStatus: (data.subscriptionStatus as SubscriptionStatus) || prev.subscriptionStatus,
          }));
          notifyPlanUpdated();
        }
        if (data.error.includes("not configured")) {
          setUserPlan((prev) => ({ ...prev, stripeConfigured: false }));
          setErrorMessage("Stripe is not configured yet. Billing will be available once Stripe is set up.");
        } else {
          setErrorMessage(data.error);
        }
      } else if (data.url) {
        navigating = true;
        window.location.assign(data.url);
      } else {
        setErrorMessage("Something went wrong. Please try again.");
      }
    } catch (error) {
      console.error("Failed to start checkout:", error);
      setErrorMessage("Failed to start checkout. Please try again.");
    } finally {
      if (!navigating) {
        setUpgrading(null);
      }
    }
  };

  const confirmPlanChange = async () => {
    if (!pendingChange || changingPlan) return;
    const { plan, billing: targetBilling } = pendingChange;
    setChangingPlan(true);
    setSuccessMessage(null);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/stripe/change-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan, billing: targetBilling }),
      });
      const data = await res.json();
      setPendingChange(null);

      if (res.status === 400 && plan !== currentPlan) {
        // No live Stripe subscription to change (for example a complimentary plan): use checkout.
        setChangingPlan(false);
        await handleUpgrade(plan, false, targetBilling);
        return;
      }

      if (!res.ok) {
        setErrorMessage(data.error || "We couldn't change your plan. Please try again.");
        return;
      }

      if (data.unchanged) {
        setSuccessMessage("You are already on that plan.");
        return;
      }

      const planLabel = PLANS.find((p) => p.id === data.plan)?.name || data.plan;
      setUserPlan((prev) => ({
        ...prev,
        plan: data.plan as PlanId,
        subscriptionStatus: (data.subscriptionStatus as SubscriptionStatus) || prev.subscriptionStatus,
      }));
      setDetails((prev) => ({ ...prev, billingInterval: data.billing === "annual" ? "year" : "month" }));
      setSuccessMessage(
        `You're on ${planLabel} (${data.billing === "annual" ? "yearly" : "monthly"} billing). The change is prorated on your next invoice.`
      );
      notifyPlanUpdated();
      void loadBillingDetails(data.plan as PlanId);
    } catch (error) {
      console.error("Failed to change plan:", error);
      setPendingChange(null);
      setErrorMessage("We couldn't change your plan. Please try again.");
    } finally {
      setChangingPlan(false);
    }
  };

  const handleOpenPortal = async () => {
    if (openingPortal) return;
    setOpeningPortal(true);
    setSuccessMessage(null);
    setErrorMessage(null);

    let navigating = false;
    try {
      const res = await fetch("/api/stripe/portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json();

      if (data.url) {
        navigating = true;
        window.location.assign(data.url);
      } else {
        setErrorMessage(data.error || "Unable to open the billing portal right now.");
      }
    } catch (error) {
      console.error("Failed to open billing portal:", error);
      setErrorMessage("Unable to open the billing portal right now.");
    } finally {
      if (!navigating) {
        setOpeningPortal(false);
      }
    }
  };

  const handleCancel = async () => {
    if (!confirm("Are you sure you want to cancel your subscription? You'll keep access until the end of your billing period.")) {
      return;
    }

    setCancelling(true);
    setSuccessMessage(null);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/stripe/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });

      const data = await res.json();

      if (data.error && data.error.includes("not configured")) {
        setErrorMessage("Stripe is not configured yet. Cancellation will be available once billing is set up.");
      } else if (data.error) {
        setErrorMessage(data.error);
      } else if (data.success) {
        setSuccessMessage("Your subscription has been cancelled. You'll keep access until the end of your billing period.");
        setUserPlan((prev) => ({ ...prev, subscriptionStatus: "canceled" }));
      } else {
        setErrorMessage(data.error || "Failed to cancel subscription.");
      }
    } catch (error) {
      console.error("Failed to cancel subscription:", error);
      setErrorMessage("Failed to cancel subscription. Please try again.");
    } finally {
      setCancelling(false);
    }
  };

  const currentPlanConfig = PLANS.find((p) => p.id === currentPlan);
  const isTrialing = userPlan.subscriptionStatus === "trialing";
  // In-app plan changes need a live subscription (a subscription set to cancel is handled in the portal).
  const isSubscriber =
    currentPlan !== "free" &&
    (userPlan.subscriptionStatus === "active" ||
      userPlan.subscriptionStatus === "trialing" ||
      userPlan.subscriptionStatus === "past_due");
  const subscriberPeriod: BillingPeriod | null = !isSubscriber
    ? null
    : details.billingInterval === "year"
    ? "annual"
    : details.billingInterval === "month"
    ? "monthly"
    : null;
  // Subscribers see prices for the interval they are billed on; everyone else uses the toggle.
  const shownBilling: BillingPeriod = subscriberPeriod ?? billing;
  const otherPeriod: BillingPeriod = shownBilling === "annual" ? "monthly" : "annual";

  const pendingSummary = pendingChange && currentPlan !== "free"
    ? planChangeSummary({
        fromPlan: currentPlan,
        toPlan: pendingChange.plan,
        fromInterval: details.billingInterval ?? "month",
        toInterval: pendingChange.billing === "annual" ? "year" : "month",
        propertyCount: details.propertyCount,
        trialing: isTrialing,
      })
    : [];
  const pendingTitle = pendingChange
    ? pendingChange.plan === currentPlan
      ? `Switch to ${pendingChange.billing === "annual" ? "yearly" : "monthly"} billing?`
      : `Switch to ${PLANS.find((p) => p.id === pendingChange.plan)?.name}?`
    : "";
  const trialEndLabel = details.trialEnd
    ? new Date(details.trialEnd * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : null;

  // "12 active properties: 10 included + 2 extra at $2.50/mo" (inactive properties are not billed)
  let propertySummary: string | null = null;
  if (currentPlan !== "free" && details.propertyCount !== null) {
    const included = includedProperties(currentPlan);
    const extra = extraPropertyQuantity(currentPlan, details.propertyCount);
    const noun = details.propertyCount === 1 ? "active property" : "active properties";
    if (extra > 0) {
      const rate = formatExtraPropertyPrice(currentPlan, details.billingInterval ?? "month")
        .replace("/month", "/mo")
        .replace("/year", "/yr");
      propertySummary = `${details.propertyCount} ${noun}: ${included} included + ${extra} extra at ${rate}${
        isTrialing ? " (free during your trial)" : ""
      }`;
    } else {
      propertySummary = `${details.propertyCount} of ${included} included properties active`;
    }
  }

  return (
    <div className="space-y-8 pb-24 lg:pb-6">
      {/* Header */}
      <PageHeader title="Billing" subtitle="Manage your subscription and payment methods" />

      {/* Success message */}
      {successMessage && (
        <div className="bg-teal-50 border border-teal-200 rounded-xl p-4 flex items-start gap-3">
          <Check className="w-5 h-5 text-teal-600 mt-0.5 shrink-0" />
          <p className="text-sm text-teal-800">{successMessage}</p>
        </div>
      )}

      {/* Error / warning message */}
      {errorMessage && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" />
          <p className="text-sm text-amber-800">{errorMessage}</p>
        </div>
      )}

      {/* Duplicate subscription alert */}
      {duplicateWarning && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" />
          <div>
            <p className="text-sm font-medium text-amber-900">Multiple active Stripe subscriptions detected</p>
            <p className="text-sm text-amber-800 mt-1">
              Your paid plan is active, and we detected more than one active subscription under your email. Please contact{" "}
              <a href="mailto:support@hostfi.ai?subject=Duplicate%20Subscription%20Refund" className="underline font-medium">
                support@hostfi.ai
              </a>{" "}
              so we can cancel any duplicate and issue a refund right away.
            </p>
          </div>
        </div>
      )}

      {/* Past due warning */}
      {userPlan.subscriptionStatus === "past_due" && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" />
          <div>
            <p className="text-sm font-medium text-amber-800">Payment failed</p>
            <p className="text-sm text-amber-700 mt-1">
              Please update your payment method to keep your {currentPlanConfig?.name} plan features.
            </p>
          </div>
        </div>
      )}

      {/* Current plan banner */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-[0_2px_8px_rgba(0,0,0,0.04)] p-5">
        <div className="flex items-center justify-between flex-wrap gap-4">
          <div>
            <p className="text-xs font-medium text-gray-500 uppercase tracking-wider">Current plan</p>
            <p className="text-lg font-bold text-gray-900 mt-1">
              {loading ? "Loading..." : `${currentPlanConfig?.name} plan`}
            </p>
            <p className="text-sm text-gray-500">
              {currentPlanConfig?.properties}
            </p>
            {propertySummary && <p className="text-sm text-gray-500 mt-0.5">{propertySummary}</p>}
            {isTrialing && (
              <p className="text-sm text-gray-700 mt-1">
                Pro trial: ends {trialEndLabel ?? `in ${TRIAL_DAYS} days or less`}. You go back to Free unless you add a card.
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={cn(
                "px-3 py-1.5 text-xs font-bold border rounded-full uppercase",
                userPlan.subscriptionStatus === "past_due"
                  ? "text-amber-700 bg-amber-50 border-amber-200"
                  : userPlan.subscriptionStatus === "canceled"
                  ? "text-gray-600 bg-gray-50 border-gray-200"
                  : "text-teal-700 bg-teal-50 border-teal-200"
              )}
            >
              {userPlan.subscriptionStatus === "past_due"
                ? "Past due"
                : userPlan.subscriptionStatus === "canceled"
                ? "Cancelling"
                : isTrialing
                ? "Trial"
                : "Active"}
            </span>
            {isTrialing && (
              <button
                onClick={handleOpenPortal}
                disabled={openingPortal}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-500 hover:bg-teal-600 rounded-lg transition-colors disabled:opacity-60"
              >
                {openingPortal ? "Opening portal..." : "Add a card"}
              </button>
            )}
            {subscriberPeriod && (
              <button
                onClick={() => setPendingChange({ plan: currentPlan as PaidPlan, billing: otherPeriod })}
                disabled={changingPlan}
                className="px-3 py-1.5 text-xs font-semibold text-teal-700 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors disabled:opacity-60"
              >
                {otherPeriod === "annual" ? "Switch to yearly billing (save 20%)" : "Switch to monthly billing"}
              </button>
            )}
            <button
              onClick={handleSyncBilling}
              disabled={syncing || loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-600 hover:text-gray-900 bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded-lg transition-colors disabled:opacity-50"
            >
              <RefreshCw className={cn("w-3.5 h-3.5", syncing && "animate-spin")} />
              {syncing ? "Syncing..." : "Sync billing status"}
            </button>
            {currentPlan !== "free" && userPlan.subscriptionStatus !== "canceled" && (
              <button
                onClick={handleCancel}
                disabled={cancelling}
                className="px-3 py-1.5 text-xs font-medium text-gray-500 hover:text-red-600 transition-colors"
              >
                {cancelling ? "Cancelling..." : "Cancel"}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Stripe not configured fallback */}
      {!userPlan.stripeConfigured && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-6 text-center">
          <Mail className="w-10 h-10 text-blue-400 mx-auto mb-3" />
          <h3 className="text-sm font-semibold text-gray-900 mb-2">Upgrade coming soon</h3>
          <p className="text-sm text-gray-600 mb-4">
            Online upgrades are not yet available. Contact us to upgrade your plan.
          </p>
          <a
            href="mailto:support@hostfi.ai?subject=Plan%20Upgrade%20Request"
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-500 hover:bg-blue-600 rounded-lg transition-colors"
          >
            <Mail className="w-4 h-4" />
            Contact us to upgrade
          </a>
        </div>
      )}

      {/* Billing toggle (subscribers switch interval from the plan banner instead) */}
      {!subscriberPeriod && (
      <div className="flex items-center justify-center gap-3">
        <button
          onClick={() => setBilling("monthly")}
          className={cn(
            "px-4 py-2 text-sm font-medium rounded-lg transition-colors",
            billing === "monthly" ? "bg-gray-900 text-white" : "text-gray-500 hover:text-gray-700"
          )}
        >
          Monthly
        </button>
        <button
          onClick={() => setBilling("annual")}
          className={cn(
            "px-4 py-2 text-sm font-medium rounded-lg transition-colors flex items-center gap-2",
            billing === "annual" ? "bg-gray-900 text-white" : "text-gray-500 hover:text-gray-700"
          )}
        >
          Annual
          <span className="px-2 py-0.5 text-[10px] font-bold bg-teal-500 text-white rounded-full">Save 20%</span>
        </button>
      </div>
      )}

      {/* Plan cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {PLANS.map((plan) => {
          const isCurrent = plan.id === currentPlan;
          const price = shownBilling === "annual" ? plan.annualPrice : plan.monthlyPrice;
          const PlanIcon = plan.icon;
          const isFreeDowngrade = plan.id === "free";
          const canSwitchInApp = isSubscriber && plan.id !== "free";

          return (
            <div
              key={plan.id}
              className={cn(
                "bg-white rounded-xl border p-4 sm:p-6 transition-all relative",
                isCurrent
                  ? "border-teal-300 shadow-[0_2px_12px_rgba(20,184,166,0.15)]"
                  : plan.badge
                  ? "border-gray-200 shadow-[0_2px_8px_rgba(0,0,0,0.04)] ring-2 ring-teal-500/20"
                  : "border-gray-200 shadow-[0_2px_8px_rgba(0,0,0,0.04)]"
              )}
            >
              {plan.badge && (
                <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                  <span className="px-3 py-1 text-[10px] font-bold text-white bg-teal-500 rounded-full uppercase tracking-wider">
                    {plan.badge}
                  </span>
                </div>
              )}

              <div className="flex items-center gap-3 mb-4">
                <div
                  className={cn(
                    "w-10 h-10 rounded-xl flex items-center justify-center",
                    plan.id === "business" ? "bg-amber-50" : plan.id === "pro" ? "bg-teal-50" : "bg-gray-50"
                  )}
                >
                  <PlanIcon
                    className={cn(
                      "w-5 h-5",
                      plan.id === "business" ? "text-amber-500" : plan.id === "pro" ? "text-teal-500" : "text-gray-400"
                    )}
                  />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-gray-900">{plan.name}</h3>
                  <p className="text-[11px] text-gray-500">{plan.description}</p>
                </div>
              </div>

              <div className="mb-5">
                <span className="text-3xl font-bold text-gray-900">${price}</span>
                <span className="text-sm text-gray-500">{price > 0 ? "/mo" : ""}</span>
                {shownBilling === "annual" && price > 0 && (
                  <p className="text-[11px] text-teal-600 font-medium mt-1">
                    Billed ${price * 12}/year (save ${(plan.monthlyPrice - plan.annualPrice) * 12}/yr)
                  </p>
                )}
                {price === 0 && <p className="text-[11px] text-gray-500 mt-1">Free forever</p>}
              </div>

              {/* Features */}
              <ul className="space-y-2.5 mb-6">
                {plan.features.map((feature, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs text-gray-700">
                    <Check className="w-3.5 h-3.5 text-teal-500 mt-0.5 shrink-0" />
                    {feature}
                  </li>
                ))}
                {plan.notIncluded.map((feature, i) => (
                  <li key={`not-${i}`} className="flex items-start gap-2 text-xs text-gray-300">
                    <span className="w-3.5 h-3.5 flex items-center justify-center mt-0.5 shrink-0 text-[10px]">—</span>
                    {feature}
                  </li>
                ))}
              </ul>

              {/* Action button */}
              {isCurrent ? (
                <button
                  disabled
                  className="w-full py-2.5 text-sm font-medium text-teal-700 bg-teal-50 border border-teal-200 rounded-lg cursor-default"
                >
                  Current plan
                </button>
              ) : isFreeDowngrade ? (
                <button
                  disabled
                  className="w-full py-2.5 text-sm font-medium text-gray-400 bg-gray-50 border border-gray-200 rounded-lg cursor-not-allowed"
                >
                  Downgrade
                </button>
              ) : canSwitchInApp ? (
                <button
                  onClick={() => setPendingChange({ plan: plan.id as PaidPlan, billing: shownBilling })}
                  disabled={changingPlan || syncing || loading}
                  className="w-full py-2.5 text-sm font-semibold text-gray-700 bg-white border border-gray-200 hover:bg-gray-50 rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  Switch to {plan.name} <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  onClick={() => handleUpgrade(plan.id)}
                  disabled={!!upgrading || syncing || loading}
                  className={cn(
                    "w-full py-2.5 text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-60",
                    plan.badge
                      ? "text-white bg-teal-500 hover:bg-teal-600"
                      : "text-gray-700 bg-white border border-gray-200 hover:bg-gray-50"
                  )}
                >
                  {upgrading === plan.id ? (
                    "Redirecting..."
                  ) : (
                    <>
                      Upgrade to {plan.name} <ArrowRight className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>
              )}

              {plan.id === "pro" && currentPlan === "free" && !isCurrent && (
                <div className="mt-3 text-center">
                  <button
                    onClick={() => handleUpgrade("pro", true)}
                    disabled={!!upgrading || syncing || loading}
                    className="w-full py-2.5 text-sm font-semibold text-teal-700 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors disabled:opacity-60"
                  >
                    {upgrading === "pro-trial" ? "Redirecting..." : `Start ${TRIAL_DAYS}-day free trial`}
                  </button>
                  <p className="text-[11px] text-gray-500 mt-1.5">
                    No card needed. Back to Free after {TRIAL_DAYS} days unless you add a card.
                  </p>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Payment methods */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-[0_2px_8px_rgba(0,0,0,0.04)] p-6">
        <h2 className="text-sm font-semibold text-gray-900 mb-4 flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-gray-400" /> Payment Methods
        </h2>
        {currentPlan === "free" ? (
          <div className="border border-dashed border-gray-200 rounded-lg p-8 text-center">
            <CreditCard className="w-8 h-8 text-gray-300 mx-auto mb-3" />
            <p className="text-sm text-gray-500 mb-1">No payment method on file</p>
            <p className="text-xs text-gray-500">Your payment method will be saved securely by Stripe when you upgrade.</p>
          </div>
        ) : (
          <div className="border border-gray-200 rounded-lg p-6 text-center">
            <CreditCard className="w-8 h-8 text-teal-500 mx-auto mb-3" />
            <p className="text-sm text-gray-700 mb-1">Payment methods are managed securely in Stripe</p>
            <p className="text-xs text-gray-500 mb-4">Update your card or billing details in the Stripe billing portal.</p>
            <button
              onClick={handleOpenPortal}
              disabled={openingPortal}
              className="px-4 py-2 text-xs font-medium text-teal-700 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 transition-colors disabled:opacity-60"
            >
              {openingPortal ? "Opening portal..." : "Manage payment method"}
            </button>
          </div>
        )}
      </div>

      {/* Billing history */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-[0_2px_8px_rgba(0,0,0,0.04)] p-6">
        <h2 className="text-sm font-semibold text-gray-900 mb-4">Billing history</h2>
        {currentPlan === "free" ? (
          <div className="text-center py-6">
            <p className="text-sm text-gray-500">No invoices yet. Upgrade to see billing history.</p>
          </div>
        ) : (
          <div className="text-center py-6">
            <p className="text-sm text-gray-500 mb-3">Your invoices are managed through Stripe.</p>
            <button
              onClick={handleOpenPortal}
              disabled={openingPortal}
              className="text-sm text-teal-600 hover:text-teal-700 font-medium disabled:opacity-60"
            >
              {openingPortal ? "Opening billing portal..." : "View billing portal →"}
            </button>
          </div>
        )}
      </div>

      <PlanChangeDialog
        open={pendingChange !== null}
        title={pendingTitle}
        lines={pendingSummary}
        confirmLabel="Confirm change"
        busy={changingPlan}
        onConfirm={confirmPlanChange}
        onClose={() => setPendingChange(null)}
      />

      {/* Security note */}
      <div className="flex items-start gap-3 p-4 bg-gray-50 rounded-xl border border-gray-200">
        <Shield className="w-5 h-5 text-gray-400 mt-0.5 shrink-0" />
        <div>
          <p className="text-xs font-medium text-gray-700">Secure payments by Stripe</p>
          <p className="text-[11px] text-gray-500 leading-relaxed">
            All payment processing is handled securely by Stripe. HostFi never stores your full card details. PCI DSS
            Level 1 compliant.
          </p>
        </div>
      </div>
    </div>
  );
}
