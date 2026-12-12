import crypto from "crypto";
import { cookies } from "next/headers";

export const ACCESS_COOKIE_NAME = "study_hub_owner_session";

export function isPinProtectionEnabled(): boolean {
  return Boolean(process.env.STUDY_HUB_ACCESS_PIN?.trim());
}

function deriveSessionSignature(pin: string): string {
  return crypto
    .createHmac("sha256", pin)
    .update("study-hub-single-user-owner-v1")
    .digest("hex");
}

export function verifyAccessPin(candidatePin: string): boolean {
  const configuredPin = process.env.STUDY_HUB_ACCESS_PIN?.trim();
  if (!configuredPin) return true;
  const a = Buffer.from(candidatePin.trim());
  const b = Buffer.from(configuredPin);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createAccessCookieValue(): string {
  const configuredPin = process.env.STUDY_HUB_ACCESS_PIN?.trim() ?? "";
  return deriveSessionSignature(configuredPin);
}

export async function isAuthorizedRequest(): Promise<boolean> {
  const configuredPin = process.env.STUDY_HUB_ACCESS_PIN?.trim();
  if (!configuredPin) return true;

  const cookieStore = await cookies();
  const token = cookieStore.get(ACCESS_COOKIE_NAME)?.value ?? "";
  const expected = deriveSessionSignature(configuredPin);
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

