import { describe, it, expect } from "vitest";
import { anthropicText, HAIKU_MODEL, replyControls, SONNET_MODEL } from "../ai-models";

describe("anthropicText", () => {
  it("reads a text block that follows a thinking block", () => {
    const text = anthropicText({
      content: [
        { type: "thinking", text: "" },
        { type: "text", text: '{"amount": 12}' },
      ],
    });
    expect(text).toBe('{"amount": 12}');
  });

  it("returns an empty string when the model sent no text", () => {
    expect(anthropicText({ content: [{ type: "thinking" }] })).toBe("");
    expect(anthropicText({})).toBe("");
  });
});

describe("model ids", () => {
  it("points at the current Claude generation", () => {
    expect(SONNET_MODEL).toBe("claude-sonnet-5-5");
    expect(HAIKU_MODEL).toBe("claude-haiku-5-5");
    expect(SONNET_MODEL).not.toContain("20250514");
    expect(HAIKU_MODEL).not.toContain("20241022");
  });
});

describe("replyControls", () => {
  it("turns off up-front thinking so a short JSON reply is not cut off", () => {
    expect(replyControls(HAIKU_MODEL)).toEqual({
      thinking: { type: "disabled" },
      output_config: { effort: "low" },
    });
    expect(replyControls(SONNET_MODEL)).toEqual({
      thinking: { type: "between_tools" },
      output_config: { effort: "low" },
    });
    expect(replyControls(SONNET_MODEL, "medium").output_config.effort).toBe("medium");
  });
});
