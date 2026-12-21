import { describe, expect, it } from "vitest";
import { heardMetadata, isAiSource } from "../heard";

describe("heardMetadata", () => {
  it("keeps an AI choice and a cleaned prompt", () => {
    expect(heardMetadata("chatgpt", "  airbnb\n bookkeeping <app> ")).toEqual({ heard_from: "chatgpt", ai_prompt: "airbnb bookkeeping app" });
  });
  it("drops the prompt for non-AI choices", () => {
    expect(heardMetadata("accountant", "x")).toEqual({ heard_from: "accountant" });
  });
  it("ignores unknown or missing choices", () => {
    expect(heardMetadata("tiktok", "x")).toEqual({});
    expect(heardMetadata(undefined, undefined)).toEqual({});
  });
  it("caps the prompt at 500 characters", () => {
    expect(heardMetadata("claude", "a".repeat(800)).ai_prompt).toHaveLength(500);
  });
  it("knows which choices are AI assistants", () => {
    expect(isAiSource("gemini")).toBe(true);
    expect(isAiSource("youtube")).toBe(false);
  });
});
