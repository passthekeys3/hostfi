/** Vercel refuses requests over 4.5 MB, and base64 makes a file a third bigger. */
export const MAX_SCAN_BYTES = 3_000_000;

const SEND_AS_IS = ["image/jpeg", "image/png", "image/webp"];
const LONGEST_SIDE = 2000;

/** The size to draw an image at: at most LONGEST_SIDE on its longer side, never enlarged. */
export function fitWithin(width: number, height: number, longest = LONGEST_SIDE) {
  const scale = Math.min(1, longest / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/**
 * The file to send for scanning. Large photos, and types the reader can't open (HEIC), become a
 * smaller JPG that is still sharp enough to read. Throws a message for the host when it can't.
 */
export async function prepareForScan(file: File): Promise<Blob> {
  if (file.type === "application/pdf") {
    if (file.size > MAX_SCAN_BYTES) throw new Error("This PDF is too big to scan. PDFs can be up to 3 MB.");
    return file;
  }
  if (SEND_AS_IS.includes(file.type) && file.size <= 1_500_000) return file;

  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new Error("Your browser can't open this photo. Save it as a JPG or PNG and try again.");
  }
  const { width, height } = fitWithin(image.width, image.height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = "#fff"; // JPG has no transparency
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
  }
  image.close();
  const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!context || !jpeg || jpeg.size > MAX_SCAN_BYTES) throw new Error("This photo is too big to scan. Try a smaller one.");
  return jpeg;
}
