import { describe, expect, it } from "vitest";
import { isCredentialRejection } from "../integrations/pms-route-helpers";

describe("isCredentialRejection", () => {
  it("treats rejected client ids, secrets and keys as permanent", () => {
    expect(isCredentialRejection(new Error('Guesty token error (401): {"error":"invalid_client","error_description":"The client secret supplied for a confidential client is invalid."}'))).toBe(true);
    expect(isCredentialRejection(new Error("Guesty token error (400): {\"errorCode\":\"invalid_client\"}"))).toBe(true);
    expect(isCredentialRejection(new Error('Hostaway token error (403): {"status":"fail"}'))).toBe(true);
    expect(isCredentialRejection(new Error("Lodgify API error (403 /properties): "))).toBe(true);
    expect(isCredentialRejection(new Error("Lodgify API error (401 /properties): "))).toBe(true);
    expect(isCredentialRejection(new Error("Hospitable refresh token expired (90 days). User must reconnect."))).toBe(true);
    expect(isCredentialRejection(new Error('Hospitable token refresh failed (400): {"hint":"Check the `refresh_token` parameter"}'))).toBe(true);
  });

  it("does not stop syncing for rate limits, server errors, network errors or a 404", () => {
    expect(isCredentialRejection(new Error("Guesty token error (429): slow down"))).toBe(false);
    expect(isCredentialRejection(new Error("Hostaway token error (404): Resource not found"))).toBe(false);
    expect(isCredentialRejection(new Error("Hostaway token error (500): oops"))).toBe(false);
    expect(isCredentialRejection(new Error("Lodgify API error (500 /properties): "))).toBe(false);
    expect(isCredentialRejection(new Error("Lodgify API error (429 /properties): "))).toBe(false);
    expect(isCredentialRejection(new Error("Hospitable token refresh failed (503): down"))).toBe(false);
    expect(isCredentialRejection(new Error("fetch failed"))).toBe(false);
    expect(isCredentialRejection(undefined)).toBe(false);
  });
});
