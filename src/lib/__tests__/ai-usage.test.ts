import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({
  insert: vi.fn(),
  client: null as unknown,
}));

vi.mock("@/lib/supabase/service", () => ({
  getServiceClient: () => h.client,
}));

import { calculateCostUsd, MODEL_PRICES, recordAiUsage } from "../ai-usage";
import { HAIKU_MODEL, SONNET_MODEL } from "../ai-models";

beforeEach(() => {
  h.insert.mockReset();
  h.insert.mockResolvedValue({ error: null });
  h.client = { from: () => ({ insert: h.insert }) };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("calculateCostUsd", () => {
  it("prices each model per million input and output tokens", () => {
    expect(calculateCostUsd(HAIKU_MODEL, { input_tokens: 1_000_000, output_tokens: 1_000_000 })).toBe(0.6);
    expect(calculateCostUsd(SONNET_MODEL, { input_tokens: 1_000_000, output_tokens: 1_000_000 })).toBe(12);
    expect(calculateCostUsd("claude-opus-5-5", { input_tokens: 1_000_000, output_tokens: 1_000_000 })).toBe(24);
    expect(calculateCostUsd("claude-haiku-4-5", { input_tokens: 1_000_000, output_tokens: 1_000_000 })).toBe(6);
    expect(calculateCostUsd("claude-sonnet-4-6", { input_tokens: 1_000_000, output_tokens: 1_000_000 })).toBe(18);
  });

  it("splits input and output rates", () => {
    // 2,000 in at $2/M + 500 out at $10/M = 0.004 + 0.005
    expect(calculateCostUsd(SONNET_MODEL, { input_tokens: 2000, output_tokens: 500 })).toBe(0.009);
  });

  it("rounds to the 6 decimals the column stores", () => {
    // 1 token at $0.10/M = 0.0000001
    expect(calculateCostUsd(HAIKU_MODEL, { input_tokens: 1, output_tokens: 0 })).toBe(0);
    expect(calculateCostUsd(HAIKU_MODEL, { input_tokens: 12_345, output_tokens: 0 })).toBe(0.001235);
  });

  it("treats missing usage as zero tokens", () => {
    expect(calculateCostUsd(HAIKU_MODEL, {})).toBe(0);
    expect(calculateCostUsd(HAIKU_MODEL, { input_tokens: null, output_tokens: undefined })).toBe(0);
  });

  it("records cost 0 and warns for an unknown model", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(calculateCostUsd("claude-mystery-9", { input_tokens: 1000, output_tokens: 1000 })).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("claude-mystery-9");
  });

  it("has a price for every model id the code uses", () => {
    expect(MODEL_PRICES[HAIKU_MODEL]).toEqual({ input: 0.1, output: 0.5 });
    expect(MODEL_PRICES[SONNET_MODEL]).toEqual({ input: 2, output: 10 });
  });
});

describe("recordAiUsage", () => {
  it("inserts one row from the response usage block", async () => {
    await recordAiUsage({ userId: "user-1", feature: "ask" }, SONNET_MODEL, {
      input_tokens: 2000,
      output_tokens: 500,
    });
    expect(h.insert).toHaveBeenCalledWith({
      user_id: "user-1",
      feature: "ask",
      model: SONNET_MODEL,
      input_tokens: 2000,
      output_tokens: 500,
      cost_usd: 0.009,
    });
  });

  it("logs a call with no user and no usage block", async () => {
    await recordAiUsage({ userId: null, feature: "receipt_scan" }, HAIKU_MODEL, undefined);
    expect(h.insert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: null, input_tokens: 0, output_tokens: 0, cost_usd: 0 })
    );
  });

  it("records an unknown model with cost 0", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await recordAiUsage({ userId: "u", feature: "ask" }, "claude-mystery-9", { input_tokens: 5, output_tokens: 5 });
    expect(h.insert).toHaveBeenCalledWith(expect.objectContaining({ model: "claude-mystery-9", cost_usd: 0 }));
  });

  it("does not throw when the insert returns an error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.insert.mockResolvedValue({ error: { message: "boom" } });
    await expect(
      recordAiUsage({ userId: "u", feature: "ask" }, SONNET_MODEL, { input_tokens: 1, output_tokens: 1 })
    ).resolves.toBeUndefined();
  });

  it("does not throw when the insert throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.insert.mockRejectedValue(new Error("network down"));
    await expect(
      recordAiUsage({ userId: "u", feature: "ask" }, SONNET_MODEL, { input_tokens: 1, output_tokens: 1 })
    ).resolves.toBeUndefined();
  });

  it("does nothing when the service client is not configured", async () => {
    h.client = null;
    await expect(
      recordAiUsage({ userId: "u", feature: "ask" }, SONNET_MODEL, { input_tokens: 1, output_tokens: 1 })
    ).resolves.toBeUndefined();
    expect(h.insert).not.toHaveBeenCalled();
  });
});
