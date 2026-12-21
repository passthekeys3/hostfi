import { describe, it, expect } from "vitest";
import { fitWithin, prepareForScan } from "../shrink-image";

const file = (bytes: number, type: string) => new File([new Uint8Array(bytes)], "r", { type });

describe("prepareForScan", () => {
  it("keeps the shape of a big photo and never enlarges a small one", () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(800, 1200)).toEqual({ width: 800, height: 1200 });
  });

  it("sends small photos and PDFs unchanged", async () => {
    const photo = file(1000, "image/jpeg");
    const pdf = file(2_900_000, "application/pdf");
    expect(await prepareForScan(photo)).toBe(photo);
    expect(await prepareForScan(pdf)).toBe(pdf);
  });

  it("explains what to do when a file can't be sent", async () => {
    await expect(prepareForScan(file(3_100_000, "application/pdf"))).rejects.toThrow("up to 3 MB");
    await expect(prepareForScan(file(1000, "image/heic"))).rejects.toThrow("JPG or PNG");
  });
});
