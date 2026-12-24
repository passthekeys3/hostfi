"use client";

import { useState, useRef, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { EXPENSE_CATEGORY_CONFIG, ALL_EXPENSE_CATEGORIES, FREQUENCY_LABELS, getCategoryColorClasses, type ExpenseCategory, type ExpenseFrequency } from "@/lib/expense-categories";
import { useDashboardData } from "@/hooks/useDashboardData";
import { cn, todayDateInput } from "@/lib/utils";
import { Check, Camera, Info, Paperclip } from "lucide-react";
import { RECEIPT_ACCEPT, validateReceiptFile } from "@/lib/receipt-files";
import { attachReceipt } from "@/lib/receipt-storage";
import ReceiptUpload from "@/components/receipt-upload";
import { entryErrorMessage, selectableProperties } from "@/lib/property-status";
import { dayOfMonth, nextFrom, REPEAT_FREQUENCIES } from "@/lib/recurring";

import { PageHeader } from "@/components/page-header";
function NewExpenseForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { properties } = useDashboardData();
  const categoryParam = searchParams.get("category");
  const preselectedCategory = categoryParam && (ALL_EXPENSE_CATEGORIES as string[]).includes(categoryParam)
    ? (categoryParam as ExpenseCategory)
    : null;

  const [selectedCategory, setSelectedCategory] = useState<ExpenseCategory | null>(preselectedCategory);
  const [isRecurring, setIsRecurring] = useState(searchParams.get("recurring") === "1");
  const [frequency, setFrequency] = useState<ExpenseFrequency>("monthly");
  const [isUnpaid, setIsUnpaid] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [loading, setLoading] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [categoryError, setCategoryError] = useState(false);
  const [receiptApplied, setReceiptApplied] = useState(false);
  const [receiptImageData, setReceiptImageData] = useState<{ base64: string; mimeType: string } | null>(null);
  // File saved with the expense (picked here, or the scanned image).
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptFileError, setReceiptFileError] = useState<string | null>(null);
  const [expenseSaved, setExpenseSaved] = useState(false);
  const receiptFileRef = useRef<HTMLInputElement>(null);
  const [todayStr, setTodayStr] = useState("");

  // Form refs for auto-fill
  const amountRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const vendorRef = useRef<HTMLInputElement>(null);

  // Hydration-safe date
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- today's date is read on the client only, to avoid a server/client mismatch
    setTodayStr(todayDateInput());
  }, []);

  const handleReceiptData = (data: {
    amount: number;
    vendor: string;
    date: string;
    category: ExpenseCategory | null;
    imageData?: { base64: string; mimeType: string; file?: File };
  }) => {
    if (amountRef.current) amountRef.current.value = data.amount.toFixed(2);
    if (dateRef.current) dateRef.current.value = data.date;
    if (vendorRef.current) vendorRef.current.value = data.vendor;
    // A null category (AI categorization skipped) leaves the choice to the user
    setSelectedCategory((prev) => data.category ?? prev);
    setReceiptApplied(true);
    setReceiptOpen(false);
    if (data.imageData) {
      setReceiptImageData({ base64: data.imageData.base64, mimeType: data.imageData.mimeType });
      // Keep the scanned image with the expense when it is a type we can store.
      const scanned = data.imageData.file;
      if (scanned) pickReceiptFile(scanned, true);
    }
  };

  const pickReceiptFile = (file: File | undefined, fromScan = false) => {
    if (!file) return;
    const check = validateReceiptFile(file);
    if (!check.ok) {
      setReceiptFileError(fromScan ? `The scanned image was not saved with the expense. ${check.error}` : check.error);
      if (!fromScan) setReceiptFile(null);
      return;
    }
    setReceiptFileError(null);
    setReceiptFile(file);
  };

  const clearReceiptFile = () => {
    setReceiptFile(null);
    setReceiptFileError(null);
    if (receiptFileRef.current) receiptFileRef.current.value = "";
  };

  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedCategory) {
      setCategoryError(true);
      setError(null);
      document.getElementById("expense-category-label")?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    setLoading(true);
    setError(null);

    try {
      const form = new FormData(e.currentTarget);
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      if (!supabase) { setError("Database not configured."); setLoading(false); return; }
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { setError("You must be logged in."); setLoading(false); return; }

      const propertyId = form.get("property") as string;
      const amount = parseFloat(form.get("amount") as string);
      const date = form.get("date") as string;
      const vendor = form.get("vendor") as string || null;
      const notes = form.get("notes") as string || null;
      const description = vendor || (selectedCategory ? selectedCategory.charAt(0).toUpperCase() + selectedCategory.slice(1) : "Expense");

      const dueDate = isUnpaid ? (form.get("due_date") as string) || null : null;

      const { data: insertedExpense, error: insertError } = await supabase.from("expenses").insert({
        user_id: user.id,
        property_id: propertyId,
        category: selectedCategory,
        description,
        vendor,
        amount,
        date,
        status: isUnpaid ? "pending" : "paid",
        due_date: dueDate,
        notes,
        is_recurring: isRecurring,
        frequency: isRecurring ? frequency : "one-time",
        source: receiptApplied ? "receipt_scan" : "manual",
      }).select("id").single();

      if (insertError) { setError(entryErrorMessage(insertError, insertError.message)); setLoading(false); return; }

      // Set up the repeat. The daily job adds the next ones from here.
      let repeatFailed = false;
      if (isRecurring) {
        const firstDate = dueDate ?? date;
        const { data: rule, error: ruleError } = await supabase.from("recurring_expenses").insert({
          user_id: user.id,
          property_id: propertyId,
          category: selectedCategory,
          description,
          vendor,
          amount,
          frequency,
          notes,
          next_due_date: nextFrom(firstDate, frequency, todayDateInput()),
          day_of_month: dayOfMonth(firstDate),
          add_as_paid: !isUnpaid,
        }).select("id").single();
        if (ruleError) {
          console.error("Failed to set up the recurring expense:", ruleError);
          repeatFailed = true;
        } else {
          const { error: linkError } = await supabase.from("expenses").update({ recurring_expense_id: rule.id }).eq("id", insertedExpense.id);
          if (linkError) console.error("Failed to link the expense to its recurring expense:", linkError);
        }
      }

      // Save the receipt file with the expense. Straight to Storage with the user's session.
      if (receiptFile && insertedExpense?.id) {
        try {
          await attachReceipt(supabase, { userId: user.id, expenseId: insertedExpense.id, file: receiptFile });
        } catch (uploadError) {
          console.error('Receipt upload failed after the expense was added:', uploadError);
          setError(`The expense was added, but the receipt file was not saved${repeatFailed ? " and it won't repeat" : ""}. ${uploadError instanceof Error ? uploadError.message : ''} You can attach the receipt from the expense in your list.`);
          setExpenseSaved(true);
          setLoading(false);
          return;
        }
      }

      // Fire-and-forget: sync to Google Sheets if connected
      const selectedProperty = properties.find(p => p.id === propertyId);
      if (selectedProperty) {
        fetch("/api/integrations/google/sync-expense", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            expense: {
              date,
              property_name: selectedProperty.name,
              category: selectedCategory || "other",
              amount,
              description,
              notes: notes || "",
            },
          }),
        }).catch(() => {}); // Ignore errors - sync is optional
      }

      // Fire-and-forget: check for anomaly and trigger alert if needed
      if (insertedExpense?.id) {
        fetch("/api/alerts/check-expense", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            expense_id: insertedExpense.id,
            user_id: user.id,
          }),
        }).catch(() => {}); // Ignore errors - alerts are optional
      }

      // Fire-and-forget: upload receipt to Google Drive if connected and receipt was used
      if (receiptImageData && selectedProperty) {
        const ext = receiptImageData.mimeType.includes("png") ? "png" : receiptImageData.mimeType.includes("pdf") ? "pdf" : "jpg";
        const fileName = `${date}-${vendor || selectedCategory || "receipt"}.${ext}`.replace(/[^a-zA-Z0-9.-]/g, "_");
        fetch("/api/integrations/google/upload-receipt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileName,
            fileContent: receiptImageData.base64,
            mimeType: receiptImageData.mimeType,
            propertyName: selectedProperty.name,
          }),
        }).catch(() => {}); // Ignore errors - Drive backup is optional
      }

      if (repeatFailed) {
        setError("The expense was added, but it won't repeat. To set that up, add the next one with \"Make this recurring\" on.");
        setExpenseSaved(true);
        setLoading(false);
        return;
      }
      router.push("/dashboard/expenses");
    } catch (error) {
      console.error('Failed to add expense:', error);
      setError("Something went wrong. Please try again.");
      setLoading(false);
    }
  };

  const inputClass = "w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500/20 text-sm transition-all";

  return (
    <div className="space-y-10">
      <PageHeader title="Add expense" subtitle="Record a new expense for one of your properties" back={{ href: "/dashboard/expenses", label: "Back to expenses" }} />

      {error && (
        <div className="max-w-2xl mb-4 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700 flex items-center gap-2">
          <Info className="w-4 h-4 shrink-0" /> {error}
          {expenseSaved && (
            <button type="button" onClick={() => router.push("/dashboard/expenses")} className="ml-auto shrink-0 font-medium underline">Go to expenses</button>
          )}
        </div>
      )}
      {/* Receipt Scanner Section */}
      <div className="max-w-2xl">
        {receiptApplied && !receiptOpen ? (
          <div className="flex items-center justify-between gap-3 px-5 py-4 rounded-2xl border bg-teal-50/50 border-teal-200/60">
            <div className="flex items-center gap-3 min-w-0">
              <span className="flex items-center justify-center w-9 h-9 rounded-xl bg-teal-100 text-teal-600 shrink-0">
                <Check className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium">Receipt scanned ✓</p>
                <p className="text-xs text-muted-foreground mt-0.5">Data auto-filled from receipt. Review the details below.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setReceiptOpen(true)}
              className="shrink-0 min-h-[44px] px-3 text-sm font-medium text-teal-700 hover:text-teal-800"
            >
              Scan another
            </button>
          </div>
        ) : (
          <div className="rounded-2xl border border-gray-200/60 bg-white p-4 sm:p-5 shadow-[0_2px_8px_rgba(0,0,0,0.08)]">
            <div className="flex items-center gap-3 mb-3">
              <span className="flex items-center justify-center w-9 h-9 rounded-xl bg-gray-100 text-muted-foreground shrink-0">
                <Camera className="w-4 h-4" />
              </span>
              <div>
                <p className="text-sm font-medium">Scan a receipt</p>
                <p className="text-xs text-muted-foreground mt-0.5">Take a photo or upload a receipt to auto-fill the details, or enter them below.</p>
              </div>
            </div>
            <ReceiptUpload onDataReady={handleReceiptData} />
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-6 max-w-2xl">
        {/* Category */}
        <div>
          <p id="expense-category-label" className="block text-sm font-medium mb-2">
            Category <span className="text-rose-500" aria-hidden="true">*</span>
          </p>
          <div
            role="radiogroup"
            aria-labelledby="expense-category-label"
            aria-required="true"
            className="flex flex-wrap gap-2"
          >
            {ALL_EXPENSE_CATEGORIES.map((cat) => {
              const config = EXPENSE_CATEGORY_CONFIG[cat];
              const colors = getCategoryColorClasses(config.color);
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => { setSelectedCategory(cat); setCategoryError(false); }}
                  className={cn(
                    "inline-flex items-center gap-2 min-h-[44px] px-3 py-2 rounded-xl border text-sm font-medium transition-all",
                    active
                      ? cn(colors.bg, "border-teal-500 ring-2 ring-teal-500/20 text-gray-900")
                      : "bg-white border-gray-200 text-gray-700 hover:border-teal-400/60 hover:bg-gray-50"
                  )}
                >
                  <config.icon className="w-4 h-4 shrink-0" />
                  <span>{config.label}</span>
                </button>
              );
            })}
          </div>
          {categoryError && !selectedCategory && (
            <p role="alert" className="mt-2 text-sm text-rose-600">Choose a category for this expense.</p>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">Property</label>
          <select name="property" className={inputClass} required>
            <option value="">Select property...</option>
            {selectableProperties(properties).map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          {properties.some((p) => p.status === "inactive") && (
            <p className="mt-1.5 text-xs text-muted-foreground">Inactive properties aren&apos;t listed. Reactivate one on its property page to add entries to it.</p>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">Amount</label>
          <div className="relative">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground text-lg">$</span>
            <input
              ref={amountRef}
              name="amount"
              type="number"
              step="0.01"
              min="0"
              required
              placeholder="0.00"
              className="w-full pl-9 pr-4 py-3.5 bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500/20 text-lg font-semibold transition-all"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-2">Date</label>
            <input ref={dateRef} name="date" type="date" defaultValue={todayStr} key={todayStr} required className={inputClass} />
          </div>
          <div>
            <label className="block text-sm font-medium mb-2">Vendor / description</label>
            <input ref={vendorRef} name="vendor" type="text" placeholder="e.g. CleanBnB, Home Depot..." className={inputClass} />
          </div>
        </div>

        {/* Receipt file */}
        <div>
          <label htmlFor="expense-receipt-file" className="block text-sm font-medium mb-2">Receipt file <span className="text-muted-foreground font-normal">(optional)</span></label>
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={receiptFileRef}
              id="expense-receipt-file"
              type="file"
              accept={RECEIPT_ACCEPT}
              onChange={e => pickReceiptFile(e.target.files?.[0])}
              className="sr-only"
            />
            <button type="button" onClick={() => receiptFileRef.current?.click()} className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 bg-white border border-gray-200 rounded-xl text-sm font-medium hover:bg-gray-50">
              <Paperclip className="w-4 h-4" aria-hidden="true" /> {receiptFile ? "Choose another file" : "Attach a file"}
            </button>
            {receiptFile && (
              <span className="flex items-center gap-2 text-sm text-gray-600 min-w-0">
                <span className="truncate">{receiptFile.name}</span>
                <button type="button" onClick={clearReceiptFile} className="shrink-0 font-medium text-red-600 hover:underline">Remove</button>
              </span>
            )}
          </div>
          {receiptFileError && <p role="alert" className="mt-2 text-sm text-rose-600">{receiptFileError}</p>}
          <p className="mt-2 text-xs text-muted-foreground">JPG, PNG, WebP, HEIC or PDF, up to 10 MB. A scanned receipt is attached automatically.</p>
        </div>

        {/* Unpaid bill: the due date drives the due and overdue reminders */}
        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-3 min-h-[44px] cursor-pointer text-sm font-medium">
            <input
              type="checkbox"
              checked={isUnpaid}
              onChange={(e) => setIsUnpaid(e.target.checked)}
              className="w-5 h-5 rounded border-gray-300 accent-teal-600"
            />
            I haven&apos;t paid this yet
          </label>
        </div>

        {isUnpaid && (
          <div>
            <label htmlFor="expense-due-date" className="block text-sm font-medium mb-2">Due date</label>
            <input id="expense-due-date" name="due_date" type="date" required className={inputClass} />
            <p className="mt-1.5 text-xs text-muted-foreground">HostFi lists it under Alerts when it&apos;s due soon or overdue. Email and Slack reminders are set up under Integrations.</p>
          </div>
        )}

        {/* Recurring toggle */}
        <div className="flex items-center gap-3">
          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={isRecurring}
              onChange={(e) => setIsRecurring(e.target.checked)}
              className="sr-only peer"
            />
            <div className="w-10 h-[22px] bg-gray-200 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-teal-500/20 rounded-full peer peer-checked:after:translate-x-[18px] rtl:peer-checked:after:-translate-x-[18px] peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:rounded-full after:h-[18px] after:w-[18px] after:transition-all after:shadow-sm peer-checked:bg-teal-500"></div>
          </label>
          <span className="text-sm font-medium">Make this recurring</span>
        </div>

        {isRecurring && (
          <div>
            <label className="block text-sm font-medium mb-2">Frequency</label>
            <select value={frequency} onChange={(e) => setFrequency(e.target.value as ExpenseFrequency)} className={inputClass}>
              {REPEAT_FREQUENCIES.map((key) => (
                <option key={key} value={key}>{FREQUENCY_LABELS[key]}</option>
              ))}
            </select>
            <p className="mt-1.5 text-xs text-muted-foreground">
              {isUnpaid
                ? "HostFi adds the next ones for you as unpaid, a week before each due date."
                : "HostFi adds the next ones for you on the day, already marked as paid."}
              {" "}Change or pause it under Expenses, Recurring.
            </p>
          </div>
        )}

        {/* Notes */}
        {!showNotes ? (
          <button type="button" onClick={() => setShowNotes(true)} className="text-sm text-accent hover:underline font-medium">
            + Add notes
          </button>
        ) : (
          <div>
            <label className="block text-sm font-medium mb-2">Notes</label>
            <textarea
              name="notes"
              rows={3}
              placeholder="Any additional details..."
              className={`${inputClass} resize-none`}
            />
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row gap-3 pt-2">
          <button
            type="button"
            onClick={() => router.back()}
            className="w-full sm:w-auto min-h-[44px] px-4 py-2.5 bg-white text-foreground font-medium rounded-xl hover:bg-gray-100 transition-all duration-200 border border-gray-200 shadow-sm"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={loading || expenseSaved}
            className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 bg-teal-600 text-white font-medium rounded-xl hover:bg-teal-700 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
          >
            {loading ? "Adding..." : "Add expense"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function NewExpensePage() {
  return (
    <Suspense>
      <NewExpenseForm />
    </Suspense>
  );
}
