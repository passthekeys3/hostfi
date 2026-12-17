import { describe, it, expect, vi } from "vitest";
import {
  askLimitMessage,
  categorizationLimitNotice,
  checkMonthlyLimit,
  countMonthlyUsage,
  isOverLimit,
  monthlyLimit,
  startOfMonthUtc,
} from "../ai-limits";

/** Fake service client whose usage count query resolves to `count`. */
function dbWithCount(count: number | null, error: unknown = null) {
  const calls: { table?: string; eq?: [string, unknown]; in?: [string, unknown]; gte?: [string, string] } = {};
  const query: Record<string, unknown> = {};
  query.select = () => query;
  query.eq = (col: string, val: unknown) => ((calls.eq = [col, val]), query);
  query.in = (col: string, val: unknown) => ((calls.in = [col, val]), query);
  query.gte = (col: string, val: string) => ((calls.gte = [col, val]), Promise.resolve({ count, error }));
  const from = vi.fn((table: string) => ((calls.table = table), query));
  return { db: { from } as never, from, calls };
}

describe("monthlyLimit", () => {
  it("reads the limits from the plan config", () => {
    expect(monthlyLimit("free", "categorize")).toBe(50);
    expect(monthlyLimit("free", "email_parse")).toBe(5);
    expect(monthlyLimit("free", "ask")).toBe(0);
    expect(monthlyLimit("pro", "ask")).toBe(300);
    expect(monthlyLimit("pro", "categorize")).toBe(Infinity);
    expect(monthlyLimit("pro", "email_parse")).toBe(Infinity);
    expect(monthlyLimit("business", "ask")).toBe(Infinity);
    expect(monthlyLimit("business", "categorize")).toBe(Infinity);
    expect(monthlyLimit("business", "email_parse")).toBe(Infinity);
  });
});

describe("startOfMonthUtc", () => {
  it("is the first instant of the UTC month", () => {
    expect(startOfMonthUtc(new Date("2026-12-17T15:30:00Z")).toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("uses UTC at the edges, not the server's local time", () => {
    expect(startOfMonthUtc(new Date("2026-12-31T23:59:59.999Z")).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(startOfMonthUtc(new Date("2027-01-01T00:00:00.000Z")).toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });
});

describe("isOverLimit", () => {
  it("allows calls until the limit is reached", () => {
    expect(isOverLimit(49, 50)).toBe(false);
    expect(isOverLimit(50, 50)).toBe(true);
    expect(isOverLimit(51, 50)).toBe(true);
    expect(isOverLimit(1_000_000, Infinity)).toBe(false);
  });
});

describe("countMonthlyUsage", () => {
  it("counts this user's usage events since the start of the UTC month", async () => {
    const { db, calls } = dbWithCount(7);
    const used = await countMonthlyUsage(db, "user-1", "email_parse", new Date("2026-12-17T10:00:00Z"));
    expect(used).toBe(7);
    expect(calls.table).toBe("ai_usage_events");
    expect(calls.eq).toEqual(["user_id", "user-1"]);
    expect(calls.in).toEqual(["feature", ["email_parse"]]);
    expect(calls.gte).toEqual(["created_at", "2026-12-01T00:00:00.000Z"]);
  });

  it("counts every AI call that suggests a category toward categorizations", async () => {
    const { db, calls } = dbWithCount(0);
    await countMonthlyUsage(db, "user-1", "categorize");
    expect(calls.in?.[1]).toEqual(["categorize", "receipt_scan", "email_parse", "bill_parse"]);
  });

  it("returns null when the count cannot be read", async () => {
    expect((await countMonthlyUsage(dbWithCount(null, { message: "x" }).db, "u", "ask"))).toBeNull();
    const throwing = { from: () => { throw new Error("down"); } } as never;
    expect(await countMonthlyUsage(throwing, "u", "ask")).toBeNull();
  });
});

describe("checkMonthlyLimit", () => {
  it.each([
    [49, false],
    [50, true],
    [51, true],
  ])("Free AI categorizations at %i used: limited=%s", async (used, limited) => {
    const { db } = dbWithCount(used);
    const result = await checkMonthlyLimit(db, "u", "free", "categorize");
    expect(result).toEqual({ limited, used, limit: 50 });
  });

  it.each([
    [4, false],
    [5, true],
    [6, true],
  ])("Free email parses at %i used: limited=%s", async (used, limited) => {
    const { db } = dbWithCount(used);
    expect((await checkMonthlyLimit(db, "u", "free", "email_parse")).limited).toBe(limited);
  });

  it.each([
    [299, false],
    [300, true],
    [301, true],
  ])("Pro Ask AI at %i used: limited=%s", async (used, limited) => {
    const { db } = dbWithCount(used);
    const result = await checkMonthlyLimit(db, "u", "pro", "ask");
    expect(result).toEqual({ limited, used, limit: 300 });
  });

  it("never limits Business Ask AI and does not query usage", async () => {
    const { db, from } = dbWithCount(100_000);
    const result = await checkMonthlyLimit(db, "u", "business", "ask");
    expect(result.limited).toBe(false);
    expect(from).not.toHaveBeenCalled();
  });

  it("keeps Pro categorizations and email parses unlimited", async () => {
    const { db, from } = dbWithCount(100_000);
    expect((await checkMonthlyLimit(db, "u", "pro", "categorize")).limited).toBe(false);
    expect((await checkMonthlyLimit(db, "u", "pro", "email_parse")).limited).toBe(false);
    expect((await checkMonthlyLimit(db, "u", "business", "email_parse")).limited).toBe(false);
    expect(from).not.toHaveBeenCalled();
  });

  it("does not limit when the count cannot be read or there is no client", async () => {
    expect((await checkMonthlyLimit(dbWithCount(null, { message: "x" }).db, "u", "free", "categorize")).limited).toBe(false);
    expect((await checkMonthlyLimit(null, "u", "free", "categorize")).limited).toBe(false);
  });
});

describe("limit messages", () => {
  it("names the categorization limit and plan", () => {
    expect(categorizationLimitNotice(50)).toBe("You've used this month's 50 AI categorizations on Free");
  });

  it("names the Pro fair-use cap and suggests Business", () => {
    const message = askLimitMessage("pro", 300);
    expect(message).toContain("300");
    expect(message).toContain("fair-use");
    expect(message).toContain("Business");
  });
});
