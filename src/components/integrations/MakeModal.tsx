"use client";

import { AutomationWebhookModal, type AutomationTemplate } from "./AutomationWebhookModal";
import type { ModalProps } from "./types";

const TEMPLATE_EVENT_MAP: Record<string, string[]> = {
  expense_slack: ['expense.created'],
  anomaly_email: ['anomaly.detected'],
  receipt_drive: ['receipt.parsed'],
  custom: [],
};

const TEMPLATES: AutomationTemplate[] = [
  { id: "expense_slack", name: "New expense → Slack alert", desc: "Post a message to Slack whenever a new expense is recorded", icon: "SL", color: "bg-[#4A154B]" },
  { id: "anomaly_email", name: "Anomaly → email alert", desc: "Send an email when AI detects an unusual charge", icon: "EM", color: "bg-[#EA4335]" },
  { id: "receipt_drive", name: "Emailed bill → Google Drive", desc: "Log each bill you forward by email", icon: "GD", color: "bg-[#4285F4]" },
  { id: "custom", name: "Custom webhook", desc: "Choose any events and enter your own webhook URL", icon: "⚙️", color: "bg-gray-600" },
];

export function MakeModal({ onClose }: ModalProps) {
  return (
    <AutomationWebhookModal
      onClose={onClose}
      name="Make"
      logoSrc="/logos/make.svg"
      tagline="Visual automation platform"
      templates={TEMPLATES}
      templateEventMap={TEMPLATE_EVENT_MAP}
      theme={{
        stepCurrent: "bg-[#6D00CC]",
        selectedItem: "border-[#6D00CC] bg-[#6D00CC]/5",
        accent: "accent-[#6D00CC]",
        primaryButton: "bg-[#6D00CC] hover:bg-[#5C00AD]",
        iconBox: "bg-[#6D00CC]/10",
        iconText: "text-[#6D00CC]",
        inputFocus: "focus:ring-[#6D00CC]/20 focus:border-[#6D00CC]",
        summaryBox: "bg-[#6D00CC]/5 border-[#6D00CC]/20",
        link: "text-[#6D00CC] bg-[#6D00CC]/10 border-[#6D00CC]/20 hover:bg-[#6D00CC]/20",
      }}
      templatesHeading="Pre-built scenarios"
      templatesSubheading="Select a scenario to get started, or create a custom webhook"
      templateWord="scenario"
      connectHint="Paste your Make webhook URL"
      urlPlaceholder="https://hook.make.com/..."
      urlInstructions={<>In Make, add a &quot;Webhooks&quot; → &quot;Custom webhook&quot; module, then paste the URL here.</>}
      successMessage="Your Make webhook subscription is now active."
      dashboardUrl="https://www.make.com/en/scenarios"
      dashboardLabel="Open Make dashboard"
    />
  );
}
