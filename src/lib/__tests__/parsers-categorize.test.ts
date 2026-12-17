import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/supabase/service", () => ({ getServiceClient: () => null }));

import { parseReceipt } from "../receipt-parser";
import { parseBillFromText } from "../email-parser";

function mockClaude(json: Record<string, unknown>) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(
      JSON.stringify({
        content: [{ type: "text", text: JSON.stringify(json) }],
        usage: { input_tokens: 100, output_tokens: 20 },
      }),
      { status: 200 }
    )
  );
}

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "test-key";
});
afterEach(() => vi.restoreAllMocks());

describe("skipping AI categorization", () => {
  it("receipt: keeps the category when categorizing", async () => {
    mockClaude({ vendor_name: "Target", amount: 9.5, category_suggestion: "supplies" });
    const result = await parseReceipt("abc", "image/jpeg", { userId: "u" });
    expect(result.category_suggestion).toBe("supplies");
    expect(result.category_skipped).toBeUndefined();
  });

  it("receipt: leaves the category as other and flags it when skipped", async () => {
    const fetchSpy = mockClaude({ vendor_name: "Target", amount: 9.5, category_suggestion: "supplies" });
    const result = await parseReceipt("abc", "image/jpeg", { userId: "u", categorize: false });
    expect(result.category_suggestion).toBe("other");
    expect(result.category_skipped).toBe(true);
    expect(result.amount).toBe(9.5);
    const sent = JSON.parse(fetchSpy.mock.calls[0][1]!.body as string);
    expect(sent.system).toContain("Do not categorize");
  });

  it("email: leaves the category as other and flags it when skipped", async () => {
    mockClaude({ vendor_name: "SoCalGas", amount: 80, category_suggestion: "utility", confidence: 0.9 });
    const result = await parseBillFromText("A bill for $80", { userId: "u", categorize: false });
    expect(result.category_suggestion).toBe("other");
    expect(result.category_skipped).toBe(true);
    expect(result.vendor_name).toBe("SoCalGas");
  });

  it("email: categorizes by default", async () => {
    mockClaude({ vendor_name: "SoCalGas", amount: 80, category_suggestion: "utility", confidence: 0.9 });
    const result = await parseBillFromText("A bill for $80");
    expect(result.category_suggestion).toBe("utility");
  });
});
