import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/supabase/service", () => ({ getServiceClient: () => null }));

import { fileBlock } from "../claude-json";
import { parseReceipt } from "../receipt-parser";

const reply = (stop_reason = "end_turn", text = '{"vendor_name":"Target","amount":9.5}') =>
  new Response(JSON.stringify({ stop_reason, content: [{ type: "text", text }], usage: {} }), { status: 200 });

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["setTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("reading documents with Claude", () => {
  it("sends a PDF receipt as a document", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(reply());
    await parseReceipt("abc", "application/pdf");
    const sent = JSON.parse(fetchSpy.mock.calls[0][1]!.body as string);
    expect(sent.messages[0].content[0]).toEqual({
      type: "document", source: { type: "base64", media_type: "application/pdf", data: "abc" },
    });
  });

  it("sends photos as images and refuses types Claude can't read", () => {
    expect(fileBlock("abc", "image/jpg")).toMatchObject({ type: "image", source: { media_type: "image/jpeg" } });
    expect(() => fileBlock("abc", "image/heic")).toThrow("can't be read");
  });

  it.each([["refusal", "declined"], ["max_tokens", "too long"]])("fails on %s instead of using a partial answer", async (reason, message) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(reply(reason));
    await expect(parseReceipt("abc")).rejects.toThrow(message);
  });

  it("tries once more when Claude is busy, then gives up", async () => {
    const busy = () => new Response("overloaded", { status: 529 });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(busy()).mockResolvedValueOnce(reply());
    const first = parseReceipt("abc");
    await vi.advanceTimersByTimeAsync(1000);
    expect((await first).vendor_name).toBe("Target");

    fetchSpy.mockReset().mockImplementation(async () => busy());
    const second = expect(parseReceipt("abc")).rejects.toThrow("unavailable");
    await vi.advanceTimersByTimeAsync(1000);
    await second;
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("does not retry a request Claude rejects", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("bad", { status: 400 }));
    await expect(parseReceipt("abc")).rejects.toThrow("unavailable");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
