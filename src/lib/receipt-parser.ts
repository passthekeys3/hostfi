import type { ExpenseCategory } from "@/lib/expense-categories";
import {
  callClaudeForJson,
  jsonCategory,
  jsonDate,
  jsonNumber,
  jsonString,
  SKIP_CATEGORY_INSTRUCTION,
  type ModelJson,
  type ParseOptions,
} from "@/lib/claude-json";

export interface ParsedReceipt {
  vendor_name: string;
  amount: number;
  date: string | null;
  category_suggestion: ExpenseCategory;
  items: Array<{
    description: string;
    amount: number;
  }>;
  payment_method?: string;
  tax_amount?: number;
  subtotal?: number;
  confidence: number;
  raw_text?: string;
  /** true when the category was left for the user because the monthly limit was used up. */
  category_skipped?: boolean;
}

const RECEIPT_SYSTEM_PROMPT = `You are a receipt parser for a property management expense tracker. Extract structured data from receipt images or text.

Return ONLY valid JSON with this exact structure:
{
  "vendor_name": "string - business name (e.g. The Home Depot, Target, Lowe's)",
  "amount": number - total amount charged,
  "date": "YYYY-MM-DD or null",
  "category_suggestion": "string - one of: utility, cleaning, insurance, maintenance, mortgage, mortgage_interest, rent, supplies, taxes, management, subscription, improvement, other",
  "items": [{"description": "string", "amount": number}],
  "payment_method": "string or null - e.g. Visa ending 4521",
  "tax_amount": number or null,
  "subtotal": number or null,
  "confidence": number between 0 and 1,
  "raw_text": "string - the text you read from the receipt"
}

Category inference rules:
- Hardware stores (Home Depot, Lowe's, Ace) → "maintenance" or "supplies" depending on items
- Cleaning services, maid services → "cleaning"
- Insurance companies, policy payments → "insurance"
- Plumbers, electricians, HVAC, handyman → "maintenance"
- Toiletries, linens, consumables, Amazon household → "supplies"
- Property tax, TOT, lodging tax → "taxes"
- Software, SaaS, smart lock subscriptions → "subscription"
- Renovation materials, furniture, appliances → "improvement"
- Property management, co-host fees → "management"
- Utility companies (electric, gas, water, internet) → "utility"
- Mortgage payments (owners) → "mortgage"
- Mortgage interest only (e.g. Form 1098 interest) → "mortgage_interest"
- Rent/lease payments to landlord (arbitrage operators) → "rent"
- If unclear, use "other"

Rules:
- Use the TOTAL amount (including tax), not subtotal
- Parse all visible line items
- Set confidence based on image quality and data clarity
- If a field is unreadable, use null`;

export async function parseReceipt(
  imageBase64: string,
  mimeType: string = "image/jpeg",
  options: ParseOptions = {}
): Promise<ParsedReceipt> {
  const categorize = options.categorize !== false;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error('AI not configured: ANTHROPIC_API_KEY is required for receipt parsing');
  }

  const parsed = await callClaudeForJson({
    apiKey,
    system: categorize ? RECEIPT_SYSTEM_PROMPT : RECEIPT_SYSTEM_PROMPT + SKIP_CATEGORY_INSTRUCTION,
    maxTokens: 2048,
    usage: { userId: options.userId ?? null, feature: "receipt_scan" },
    content: [
      {
        type: "image",
        source: {
          type: "base64",
          media_type: mimeType,
          data: imageBase64,
        },
      },
      {
        type: "text",
        text: "Parse this receipt and extract all data. Return only JSON.",
      },
    ],
  });

  const confidence = jsonNumber(parsed.confidence);
  const items = Array.isArray(parsed.items) ? parsed.items : [];
  return {
    vendor_name: jsonString(parsed.vendor_name, 200) ?? "Unknown",
    amount: Math.max(0, jsonNumber(parsed.amount) ?? 0),
    date: jsonDate(parsed.date),
    category_suggestion: categorize ? jsonCategory(parsed.category_suggestion) : "other",
    ...(categorize ? {} : { category_skipped: true }),
    items: items
      .filter((item): item is ModelJson => !!item && typeof item === "object")
      .map(item => ({ description: jsonString(item.description, 200) ?? "", amount: jsonNumber(item.amount) ?? 0 }))
      .slice(0, 200),
    payment_method: jsonString(parsed.payment_method, 50) ?? undefined,
    tax_amount: jsonNumber(parsed.tax_amount) ?? undefined,
    subtotal: jsonNumber(parsed.subtotal) ?? undefined,
    confidence: confidence === null ? 0.5 : Math.min(1, Math.max(0, confidence)),
    raw_text: jsonString(parsed.raw_text, 20_000) ?? undefined,
  };
}
