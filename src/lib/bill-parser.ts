import type { ParsedBill } from "@/lib/types";
import { SONNET_MODEL } from "@/lib/ai-models";
import { callClaudeForJson, jsonDate, jsonNumber, jsonString } from "@/lib/claude-json";

const SYSTEM_PROMPT = `You are a utility bill parser. Extract structured data from bill emails.

Return ONLY valid JSON with this exact structure:
{
  "provider_name": "string - company name (e.g. SoCalGas, LADWP, SCE)",
  "utility_type": "string - one of: electric, gas, water, internet, trash, rent, insurance, other",
  "amount": number,
  "due_date": "YYYY-MM-DD or null",
  "billing_period_start": "YYYY-MM-DD or null",
  "billing_period_end": "YYYY-MM-DD or null",
  "account_number": "string or null",
  "service_address": "string - full address or null",
  "confidence": number between 0 and 1
}

Rules:
- Extract the TOTAL amount due, not individual line items
- For dates, convert to ISO format (YYYY-MM-DD)
- If multiple amounts exist, use the total/amount due
- Set confidence based on how clearly the data was extractable
- If a field is ambiguous or missing, use null
- For utility_type, infer from provider name and context if not explicit`;

export async function parseBillEmail(
  emailBody: string,
  subject: string,
  senderEmail: string,
  attachmentDescriptions?: string[],
  userId: string | null = null
): Promise<ParsedBill> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY is not set. Add it to your .env.local file."
    );
  }

  const userMessage = [
    `From: ${senderEmail}`,
    `Subject: ${subject}`,
    "",
    "Email Body:",
    emailBody,
    ...(attachmentDescriptions?.length
      ? ["", "Attachments:", ...attachmentDescriptions]
      : []),
  ].join("\n");

  const parsed = await callClaudeForJson({
    apiKey,
    model: SONNET_MODEL,
    system: SYSTEM_PROMPT,
    maxTokens: 1024,
    content: userMessage,
    usage: { userId, feature: "bill_parse" },
  });

  return {
    provider_name: jsonString(parsed.provider_name, 200) ?? "Unknown",
    utility_type: jsonString(parsed.utility_type, 50) ?? "other",
    amount: Math.max(0, jsonNumber(parsed.amount) ?? 0),
    due_date: jsonDate(parsed.due_date),
    billing_period_start: jsonDate(parsed.billing_period_start),
    billing_period_end: jsonDate(parsed.billing_period_end),
    account_number: jsonString(parsed.account_number, 100),
    service_address: jsonString(parsed.service_address),
    confidence: Math.min(1, Math.max(0, jsonNumber(parsed.confidence) ?? 0.5)),
  };
}
