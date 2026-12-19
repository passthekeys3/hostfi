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

export interface ParsedBill {
  vendor_name: string;
  amount: number;
  due_date: string | null;
  billing_period: string | null;
  category_suggestion: ExpenseCategory;
  account_number: string | null;
  confidence: number;
  raw_text?: string;
  /** true when the category was left for the user because the monthly limit was used up. */
  category_skipped?: boolean;
}

const BILL_SYSTEM_PROMPT = `You are a bill/invoice parser for a property management expense tracker. Extract structured data from forwarded utility bills, invoices, and statements.

Return ONLY valid JSON with this exact structure:
{
  "vendor_name": "string - company name (e.g. SoCalGas, Florida Power & Light, Spectrum)",
  "amount": number - amount due,
  "due_date": "YYYY-MM-DD or null",
  "billing_period": "string or null - e.g. Jan 1 - Jan 31, 2026",
  "category_suggestion": "string - one of: utility, cleaning, insurance, maintenance, mortgage, mortgage_interest, supplies, taxes, management, subscription, improvement, other",
  "account_number": "string or null - last 4 digits if visible",
  "confidence": number between 0 and 1,
  "raw_text": "string - key text you extracted"
}

Category inference rules:
- Electric, gas, water, sewer, trash, internet, cable, phone → "utility"
- Insurance companies, policy renewals → "insurance"
- Property tax, HOA, lodging tax, TOT → "taxes"
- Cleaning services, maid services → "cleaning"
- Plumbers, electricians, HVAC, handyman, contractors → "maintenance"
- Software, SaaS, smart locks, PMS fees → "subscription"
- Property management, co-host fees → "management"
- Mortgage payments, rent payments → "mortgage"
- Mortgage interest statements (Form 1098) → "mortgage_interest"
- Hardware stores, renovation → "improvement"
- Household supplies, linens, toiletries → "supplies"
- If unclear, use "other"

Rules:
- Use the TOTAL AMOUNT DUE, not previous balance or partial amounts
- Extract the due date, not the statement date
- Set confidence based on how clearly you can read the data
- If a field is unreadable, use null`;

export function toParsedBill(parsed: ModelJson, categorize: boolean): ParsedBill {
  const confidence = jsonNumber(parsed.confidence);
  return {
    vendor_name: jsonString(parsed.vendor_name, 200) ?? "Unknown",
    amount: Math.max(0, jsonNumber(parsed.amount) ?? 0),
    due_date: jsonDate(parsed.due_date),
    billing_period: jsonString(parsed.billing_period, 100),
    category_suggestion: categorize ? jsonCategory(parsed.category_suggestion) : "other",
    ...(categorize ? {} : { category_skipped: true }),
    account_number: jsonString(parsed.account_number, 100),
    confidence: confidence === null ? 0.5 : Math.min(1, Math.max(0, confidence)),
    raw_text: jsonString(parsed.raw_text, 20_000) ?? undefined,
  };
}

function parseSetup(options: ParseOptions) {
  const categorize = options.categorize !== false;
  return {
    categorize,
    system: categorize ? BILL_SYSTEM_PROMPT : BILL_SYSTEM_PROMPT + SKIP_CATEGORY_INSTRUCTION,
    usage: { userId: options.userId ?? null, feature: "email_parse" as const, claimId: options.claimId ?? null },
  };
}

export async function parseBillFromText(
  emailBody: string,
  options: ParseOptions = {}
): Promise<ParsedBill> {
  const { system, usage, categorize } = parseSetup(options);
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error('AI not configured: ANTHROPIC_API_KEY is required for bill parsing');
  }

  const parsed = await callClaudeForJson({
    apiKey,
    system,
    usage,
    maxTokens: 1024,
    content: `Parse this forwarded bill/invoice email and extract the billing data. Return only JSON.\n\n---\n${emailBody.slice(0, 8000)}`,
  });

  return toParsedBill(parsed, categorize);
}

export async function parseBillFromAttachment(
  base64Content: string,
  contentType: string,
  options: ParseOptions = {}
): Promise<ParsedBill> {
  const { system, usage, categorize } = parseSetup(options);
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error('AI not configured: ANTHROPIC_API_KEY is required for bill parsing');
  }

  // For PDFs, we extract text and parse. For images, use vision.
  if (contentType === "application/pdf") {
    // Claude can handle PDFs via document type
    const parsed = await callClaudeForJson({
      apiKey,
      system,
      usage,
      maxTokens: 1024,
      content: [
        {
          type: "document",
          source: {
            type: "base64",
            media_type: "application/pdf",
            data: base64Content,
          },
        },
        {
          type: "text",
          text: "Parse this bill/invoice document and extract the billing data. Return only JSON.",
        },
      ],
    });
    return toParsedBill(parsed, categorize);
  }

  // Image attachments (PNG, JPEG)
  const parsed = await callClaudeForJson({
    apiKey,
    system,
    usage,
    maxTokens: 1024,
    content: [
      {
        type: "image",
        source: {
          type: "base64",
          media_type: contentType,
          data: base64Content,
        },
      },
      {
        type: "text",
        text: "Parse this bill/invoice and extract the billing data. Return only JSON.",
      },
    ],
  });
  return toParsedBill(parsed, categorize);
}
