"use client";

import { AutomationWebhookModal, type AutomationTemplate } from "./AutomationWebhookModal";
import type { ModalProps } from "./types";

// Template ID to event_types mapping
const TEMPLATE_EVENT_MAP: Record<string, string[]> = {
  expense_slack: ['expense.created'],
  anomaly_email: ['anomaly.detected'],
  monthly_sheets: ['report.monthly'],
  receipt_drive: ['receipt.parsed'],
  bill_sms: ['bill.due_soon', 'bill.overdue'],
  weekly_email: ['report.weekly'],
  custom: [], // User picks events
};

const TEMPLATES: AutomationTemplate[] = [
  { id: "expense_slack", name: "New Expense → Slack", desc: "Post a Slack message when a new expense is recorded", icon: "SL", color: "bg-[#4A154B]" },
  { id: "anomaly_email", name: "Anomaly Detected → Email", desc: "Send an email alert when AI flags an unusual charge", icon: "EM", color: "bg-[#EA4335]" },
  { id: "monthly_sheets", name: "Monthly Report → Google Sheets", desc: "Export monthly P&L to a Google Sheet on the 1st", icon: "GS", color: "bg-[#0F9D58]" },
  { id: "receipt_drive", name: "New Receipt → Google Drive", desc: "Save every parsed receipt to a Drive folder", icon: "GD", color: "bg-[#4285F4]" },
  { id: "bill_sms", name: "Bill Due → SMS", desc: "Text reminder 3 days before a bill is due", icon: "SM", color: "bg-[#F22F46]" },
  { id: "weekly_email", name: "Weekly Digest → Email", desc: "Send weekly spending summary to your email", icon: "EM", color: "bg-[#EA4335]" },
  { id: "custom", name: "Custom Webhook", desc: "Choose any events and enter your own webhook URL", icon: "⚙️", color: "bg-gray-600" },
];

export function ZapierModal({ onClose }: ModalProps) {
  return (
    <AutomationWebhookModal
      onClose={onClose}
      name="Zapier"
      logoSrc="/logos/zapier.svg"
      tagline="Automate with 5,000+ apps"
      templates={TEMPLATES}
      templateEventMap={TEMPLATE_EVENT_MAP}
      theme={{
        stepCurrent: "bg-[#FF4A00]",
        selectedItem: "border-[#FF4A00] bg-[#FF4A00]/5",
        accent: "accent-[#FF4A00]",
        primaryButton: "bg-[#FF4A00] hover:bg-[#E54400]",
        iconBox: "bg-[#FF4A00]/10",
        iconText: "text-[#FF4A00]",
        inputFocus: "focus:ring-[#FF4A00]/20 focus:border-[#FF4A00]",
        summaryBox: "bg-[#FF4A00]/5 border-[#FF4A00]/20",
        link: "text-[#FF4A00] bg-[#FF4A00]/10 border-[#FF4A00]/20 hover:bg-[#FF4A00]/20",
      }}
      templatesHeading="Pre-built Zap templates"
      templatesSubheading="Select a template to get started quickly, or create a custom webhook"
      templateWord="template"
      connectHint="Paste your Zapier Webhook URL (or any webhook endpoint)"
      urlPlaceholder="https://hooks.zapier.com/hooks/catch/..."
      urlInstructions={<>In Zapier, create a Zap with &quot;Webhooks by Zapier&quot; → &quot;Catch Hook&quot; trigger, then paste the URL here.</>}
      successMessage="Your webhook subscription is now active."
      dashboardUrl="https://zapier.com/app/zaps"
      dashboardLabel="Open Zapier Dashboard"
    />
  );
}
