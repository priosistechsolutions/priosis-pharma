import type { PlatformContactSettings } from "./types.js";
import { DEFAULT_WHATSAPP_ENQUIRY_TEMPLATE } from "./defaultConfig.js";

const E164_REGEX = /^\+[1-9]\d{7,14}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeInternationalPhone(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";

  const cleaned = trimmed.replace(/[\s\-().]/g, "");
  if (cleaned.startsWith("00")) {
    const plusPrefixed = `+${cleaned.slice(2)}`;
    return E164_REGEX.test(plusPrefixed) ? plusPrefixed : "";
  }
  const normalized = cleaned.startsWith("+") ? cleaned : `+${cleaned}`;
  return E164_REGEX.test(normalized) ? normalized : "";
}

export function isValidInternationalPhone(raw: string | null | undefined): boolean {
  return normalizeInternationalPhone(raw).length > 0;
}

export function normalizeContactEmail(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim();
  return EMAIL_REGEX.test(trimmed) ? trimmed : "";
}

export function buildWhatsAppRedirectUrl(
  internationalPhone: string | null | undefined,
  message?: string | null
): string | null {
  const normalized = normalizeInternationalPhone(internationalPhone);
  if (!normalized) return null;
  const digitsOnly = normalized.slice(1);
  if (!digitsOnly) return null;

  const base = `https://wa.me/${digitsOnly}`;
  if (!message || !message.trim()) return base;
  return `${base}?text=${encodeURIComponent(message)}`;
}

export function buildMailtoUrl(
  email: string | null | undefined,
  subject?: string,
  body?: string
): string | null {
  const valid = normalizeContactEmail(email);
  if (!valid) return null;
  const params = new URLSearchParams();
  if (subject) params.set("subject", subject);
  if (body) params.set("body", body);
  const query = params.toString();
  return query ? `mailto:${valid}?${query}` : `mailto:${valid}`;
}

export function buildTelUrl(internationalPhone: string | null | undefined): string | null {
  const normalized = normalizeInternationalPhone(internationalPhone);
  return normalized ? `tel:${normalized}` : null;
}

function sanitizeTemplateValue(raw: string): string {
  return raw.replace(/[\r\n\t]+/g, " ").trim();
}

export interface WhatsAppEnquiryTemplateVars {
  pharmacyName: string;
  accountId: string;
  enquiryId: string;
  durationLabel: string;
  discountPercent: number | string;
  payableAmount: string;
}

export function renderWhatsAppEnquiryMessage(
  template: string | null | undefined,
  vars: WhatsAppEnquiryTemplateVars
): string {
  const baseTemplate =
    template && template.trim().length > 0
      ? template
      : DEFAULT_WHATSAPP_ENQUIRY_TEMPLATE;

  const map: Record<string, string> = {
    pharmacyName: sanitizeTemplateValue(vars.pharmacyName),
    accountId: sanitizeTemplateValue(vars.accountId),
    enquiryId: sanitizeTemplateValue(vars.enquiryId),
    durationLabel: sanitizeTemplateValue(vars.durationLabel),
    discountPercent: sanitizeTemplateValue(String(vars.discountPercent)),
    payableAmount: sanitizeTemplateValue(vars.payableAmount),
  };

  return baseTemplate.replace(/\{\{(\w+)\}\}/g, (_, key: string) => map[key] ?? "");
}

export function validatePlatformContactSettings(settings: PlatformContactSettings): string[] {
  const errors: string[] = [];

  if (settings.membership.whatsappEnabled) {
    if (!isValidInternationalPhone(settings.membership.whatsappNumber)) {
      errors.push(
        "Membership WhatsApp number must use valid international E.164 format (e.g., +919876543210) when enabled."
      );
    }
  } else if (
    settings.membership.whatsappNumber.trim() &&
    !isValidInternationalPhone(settings.membership.whatsappNumber)
  ) {
    errors.push("Membership WhatsApp number format is invalid. Use international E.164 format (e.g., +919876543210).");
  }

  if (settings.membership.emailEnabled && !normalizeContactEmail(settings.membership.email)) {
    errors.push("Membership enquiry email must be a valid email address when enabled.");
  }

  if (settings.support.whatsappEnabled && !isValidInternationalPhone(settings.support.whatsappNumber)) {
    errors.push("Customer support WhatsApp number must use international E.164 format when enabled.");
  }

  if (settings.support.emailEnabled && !normalizeContactEmail(settings.support.email)) {
    errors.push("Customer support email must be a valid email address when enabled.");
  }

  if (settings.support.phoneEnabled && !isValidInternationalPhone(settings.support.phoneNumber)) {
    errors.push("Customer support phone number must use international E.164 format when enabled.");
  }

  return errors;
}

export function hasActiveMembershipEnquiryChannel(settings: PlatformContactSettings): boolean {
  const waOk =
    settings.membership.whatsappEnabled &&
    isValidInternationalPhone(settings.membership.whatsappNumber);
  const emailOk =
    settings.membership.emailEnabled &&
    Boolean(normalizeContactEmail(settings.membership.email));
  return waOk || emailOk;
}

export function hasActiveSupportChannel(settings: PlatformContactSettings): boolean {
  const waOk =
    settings.support.whatsappEnabled &&
    isValidInternationalPhone(settings.support.whatsappNumber);
  const emailOk =
    settings.support.emailEnabled &&
    Boolean(normalizeContactEmail(settings.support.email));
  const phoneOk =
    settings.support.phoneEnabled &&
    isValidInternationalPhone(settings.support.phoneNumber);
  return waOk || emailOk || phoneOk;
}
