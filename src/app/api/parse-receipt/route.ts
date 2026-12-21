import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { parseReceipt } from "@/lib/receipt-parser";
import { READABLE_IMAGE_TYPES } from "@/lib/claude-json";
import { createRateLimiter } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { RECEIPT_LIMITS, type Plan } from "@/lib/feature-gates";
import { getServiceClient } from "@/lib/supabase/service";
import {
  UPGRADE_URL,
  categorizationLimitNotice,
  checkMonthlyLimit,
  startOfMonthUtc,
} from "@/lib/ai-limits";

const isRateLimited = createRateLimiter('parse-receipt', 20, 60_000);

const MAX_PAYLOAD_SIZE = 5_242_880; // 5MB (receipts can be larger images)

export async function POST(request: NextRequest) {
  try {
    // Require authenticated user
    const auth = await authenticateRequest();
    if (!auth.authenticated) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Rate limiting by user
    if (isRateLimited(auth.userId)) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    // Check receipt scanning limits by plan
    const supabase = await createClient();
    let categorize = true;
    let categorizationLimit = 0;
    if (supabase) {
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("plan")
        .eq("id", auth.userId)
        .single();
      if (profileError) {
        // Not the same as being on Free: a paid host must not be told to upgrade.
        return NextResponse.json({ error: "We couldn't check your plan. Please try again." }, { status: 503 });
      }
      const userPlan = (profile?.plan || "free") as Plan;
      const limit = RECEIPT_LIMITS[userPlan];

      if (limit !== Infinity) {
        // Count scans this month
        const startOfMonth = startOfMonthUtc();
        const { count } = await supabase
          .from("expenses")
          .select("id", { count: "exact", head: true })
          .eq("user_id", auth.userId)
          .eq("source", "receipt_scan")
          .gte("created_at", startOfMonth.toISOString());

        if ((count ?? 0) >= limit) {
          return NextResponse.json(
            { error: `Free plan allows ${limit} receipt scans per month. Upgrade to Pro for unlimited scanning.` },
            { status: 403 }
          );
        }
      }

      // Free's monthly AI categorizations: past the limit the receipt is still
      // read, but the category is left for the user to pick.
      const categorizations = await checkMonthlyLimit(getServiceClient(), auth.userId, userPlan, "categorize");
      categorize = !categorizations.limited;
      categorizationLimit = categorizations.limit;
    }

    // Payload size check
    const contentLength = request.headers.get("content-length");
    if (contentLength && parseInt(contentLength) > MAX_PAYLOAD_SIZE) {
      return NextResponse.json({ error: "Payload too large" }, { status: 413 });
    }

    const body = await request.json();

    // Input validation
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    const { imageBase64, mimeType } = body as {
      imageBase64: string;
      mimeType: string;
    };

    if (!imageBase64) {
      return NextResponse.json(
        { error: "imageBase64 is required" },
        { status: 400 }
      );
    }

    if (![...READABLE_IMAGE_TYPES, 'application/pdf'].includes(mimeType)) {
      return NextResponse.json({ error: "This file type can't be scanned. Use a JPG, PNG, WebP or PDF." }, { status: 400 });
    }

    const result = await parseReceipt(imageBase64, mimeType, { userId: auth.userId, categorize });
    if (!categorize) {
      return NextResponse.json({
        ...result,
        notice: categorizationLimitNotice(categorizationLimit),
        upgrade_url: UPGRADE_URL,
      });
    }
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof NextResponse) return error;
    console.error('parse-receipt error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
