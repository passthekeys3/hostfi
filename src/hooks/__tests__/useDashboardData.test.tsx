import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const container = document.createElement("div");
document.body.appendChild(container);
let root = createRoot(container);
const render = (el: React.ReactElement) => { act(() => { root.render(el); }); return { rerender: render }; };
const screen = { getByTestId: (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement };
async function waitFor(fn: () => void) {
  for (let i = 0; i < 50; i++) {
    try { await act(async () => { await new Promise(r => setTimeout(r, 5)); }); fn(); return; } catch { /* retry */ }
  }
  fn();
}

let pathname = "/dashboard";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

const getSession = vi.fn();
const from = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { getSession }, from }),
}));

// In place before the hook wraps window.fetch.
const originalFetch = vi.fn(async () => new Response("{}"));
window.fetch = originalFetch as unknown as typeof window.fetch;

import { DashboardDataProvider, useDashboardData } from "../useDashboardData";

function makeQuery(rows: unknown[]) {
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.eq = () => q;
  q.order = () => q;
  q.limit = () => q;
  q.range = (from: number, to: number) => makeQuery(rows.slice(from, to + 1));
  (q as { then: unknown }).then = (res: (v: unknown) => unknown) => res(failing ? { data: null, error: { message: "down" } } : { data: rows, error: null });
  return q;
}

let propertyRows: { id: string; name: string }[] = [];
let expenseRows: { id: string }[] = [];
let failing = false;
beforeEach(() => {
  act(() => root.unmount());
  root = createRoot(container);
  getSession.mockReset().mockResolvedValue({ data: { session: { user: {} } } });
  from.mockReset().mockImplementation((t: string) => makeQuery(t === "properties" ? propertyRows : t === "expenses" ? expenseRows : []));
  propertyRows = [{ id: "1", name: "A" }];
  pathname = "/dashboard";
  expenseRows = [];
  failing = false;
  vi.useRealTimers();
});

function Consumer({ id }: { id: string }) {
  const { properties, expenses, loading, error } = useDashboardData();
  return <div data-testid={id} data-expenses={expenses.length} data-error={String(error)}>{loading ? "loading" : properties.map(p => p.name).join(",")}</div>;
}

describe("DashboardDataProvider", () => {
  it("fetches once for multiple consumers", async () => {
    render(<DashboardDataProvider><Consumer id="a" /><Consumer id="b" /></DashboardDataProvider>);
    await waitFor(() => expect(screen.getByTestId("a").textContent).toBe("A"));
    expect(screen.getByTestId("b").textContent).toBe("A");
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(from).toHaveBeenCalledTimes(6);
  });

  it("re-fetches on the next page after a save, without loading flashing back", async () => {
    const tree = () => <DashboardDataProvider><Consumer id="a" /></DashboardDataProvider>;
    const { rerender } = render(tree());
    await waitFor(() => expect(screen.getByTestId("a").textContent).toBe("A"));
    propertyRows = [{ id: "1", name: "A" }, { id: "2", name: "B" }];
    await window.fetch("/api/properties", { method: "POST" });
    pathname = "/dashboard/expenses";
    rerender(tree());
    expect(screen.getByTestId("a").textContent).toBe("A"); // stale, not loading
    await waitFor(() => expect(screen.getByTestId("a").textContent).toBe("A,B"));
    expect(getSession).toHaveBeenCalledTimes(2);
  });

  it("reuses the loaded data when nothing was saved, until it gets old", async () => {
    const tree = () => <DashboardDataProvider><Consumer id="a" /></DashboardDataProvider>;
    const { rerender } = render(tree());
    await waitFor(() => expect(screen.getByTestId("a").textContent).toBe("A"));
    await window.fetch("/api/properties"); // a read
    pathname = "/dashboard/expenses";
    rerender(tree());
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(getSession).toHaveBeenCalledTimes(1);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61_000 });
    pathname = "/dashboard/revenue";
    rerender(tree());
    await waitFor(() => expect(getSession).toHaveBeenCalledTimes(2));
  });

  it("loads more than one page of rows", async () => {
    expenseRows = Array.from({ length: 2500 }, (_, i) => ({ id: String(i) }));
    render(<DashboardDataProvider><Consumer id="a" /></DashboardDataProvider>);
    await waitFor(() => expect(screen.getByTestId("a").dataset.expenses).toBe("2500"));
  });

  it("reports a failed load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    failing = true;
    render(<DashboardDataProvider><Consumer id="a" /></DashboardDataProvider>);
    await waitFor(() => expect(screen.getByTestId("a").dataset.error).toBe("true"));
  });

  it("falls back to standalone fetching outside a provider", async () => {
    render(<Consumer id="a" />);
    await waitFor(() => expect(screen.getByTestId("a").textContent).toBe("A"));
  });

  it("returns empty data and stops loading when logged out", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    render(<DashboardDataProvider><Consumer id="a" /></DashboardDataProvider>);
    await waitFor(() => expect(screen.getByTestId("a").textContent).toBe(""));
    expect(from).not.toHaveBeenCalled();
  });
});
