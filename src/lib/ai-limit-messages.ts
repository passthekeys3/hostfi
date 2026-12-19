// Limit wording and links. Only type imports, so client components can use it.

import type { Plan } from "@/lib/feature-gates";

/** Where upgrade links in limit messages and notices point. */
export const UPGRADE_URL = "/dashboard/billing";

/** Shown once when Free has used its monthly AI categorizations. */
export function categorizationLimitNotice(limit: number): string {
  return `You've used this month's ${limit} AI categorizations on Free`;
}

/** Status shown on an inbox item whose email was stored without AI parsing. */
export const EMAIL_NOT_PARSED_NOTICE = "Not parsed: monthly limit reached";

/** Error for Ask AI when a plan's monthly question allowance is used up. */
export function askLimitMessage(plan: Plan, limit: number): string {
  if (plan === "pro") {
    return `You've reached Pro's fair-use cap of ${limit} Ask AI questions per month. You can keep asking from your own AI assistant (Claude, ChatGPT and others) connected to HostFi, which doesn't count toward this limit. Or upgrade to Business for unlimited questions.`;
  }
  return `You've reached this month's limit of ${limit} Ask AI questions. Upgrade your plan for more, or try again next month.`;
}

/** When the monthly allowance can't be checked (a database error), the call is not made. */
export const AI_LIMIT_UNAVAILABLE_MESSAGE =
  "We couldn't check your monthly AI allowance just now. Please try again in a minute.";

export function emailParseLimitMessage(limit: number): string {
  return `Free plan allows ${limit} email bill parses per month. Upgrade to Pro for unlimited parsing, or try again next month.`;
}
