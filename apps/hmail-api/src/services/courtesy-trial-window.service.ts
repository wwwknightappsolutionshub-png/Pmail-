import { PANEL_WORKSPACE_WELCOME_TRIAL_DAYS } from "../data/addon-catalog.js";
import { emailBtn, wrapBrandedEmail } from "../data/email-brand-shell.js";
import { PMAIL_ADDONS_URL } from "../data/email-cta-urls.js";
import { prisma } from "../lib/prisma.js";
import { sendPlatformEmail } from "./platform-email.service.js";

/** Complimentary Panel workspace access and marketing pause both end at this instant. */
export const COURTESY_TRIAL_ENDS_AT = new Date("2027-03-31T23:59:59.999Z");

const EXTENSION_EMAIL_TYPE = "courtesy_trial_extension_2027_03_31";
const ENDING_SOON_DAYS = ["2027-03-01", "2027-03-15"] as const;

export function isCourtesyWindowOpen(now = new Date()): boolean {
  return now.getTime() < COURTESY_TRIAL_ENDS_AT.getTime();
}

/** startedAt such that the existing +7-day rule ends at COURTESY_TRIAL_ENDS_AT. */
export function courtesyPanelTrialStartedAt(): Date {
  const startedAt = new Date(COURTESY_TRIAL_ENDS_AT.getTime());
  startedAt.setDate(startedAt.getDate() - PANEL_WORKSPACE_WELCOME_TRIAL_DAYS);
  return startedAt;
}

function greetingName(displayName: string | null, email: string): string {
  const raw = (displayName || email.split("@")[0] || "there").trim();
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function extensionMail(name: string): { subject: string; html: string; text: string } {
  const subject = "Your PMail+ complimentary trial now runs through 31 March 2027";
  const html = wrapBrandedEmail({
    brandName: "PMail+",
    brandTag: "Mail workspace",
    headline: "Your complimentary trial has been extended",
    subhead: "Mailbox switcher and Panel workspace tools stay open through 31 March 2027",
    bodyHtml: `<p>Hi ${name},</p>
<p>Your <strong>PMail+</strong> complimentary Panel workspace trial now runs through <strong>31 March 2027</strong>. The mailbox switcher and your other trial tools stay available until then.</p>
<p>No action is required. Sign in and continue using your workspace.</p>`,
  });
  const text = `Hi,

Your PMail+ complimentary Panel workspace trial now runs through 31 March 2027. The mailbox switcher and your other trial tools stay available until then.

No action is required. Sign in and continue using your workspace.

— PMail+`;
  return { subject, html, text };
}

function endingSoonMail(name: string): { subject: string; html: string; text: string } {
  const subject = "Your PMail+ trial period will be ending soon";
  const html = wrapBrandedEmail({
    brandName: "PMail+",
    brandTag: "Mail workspace",
    headline: "Your trial period will be ending soon",
    subhead: "Complimentary access runs through 31 March 2027",
    bodyHtml: `<p>Hi ${name},</p>
<p>Your complimentary <strong>PMail+</strong> trial period will be ending soon. Access runs through <strong>31 March 2027</strong>.</p>
<p>${emailBtn(PMAIL_ADDONS_URL, "Upgrade")}</p>`,
  });
  const text = `Hi,

Your PMail+ trial period will be ending soon. Complimentary access runs through 31 March 2027.

Upgrade: ${PMAIL_ADDONS_URL}

— PMail+`;
  return { subject, html, text };
}

async function sendLoggedCourtesyEmail(input: {
  tenantId: string;
  email: string;
  displayName: string | null;
  emailType: string;
  build: (name: string) => { subject: string; html: string; text: string };
}): Promise<"sent" | "skipped" | "failed"> {
  const already = await prisma.addonEmailLog.findFirst({
    where: { tenantId: input.tenantId, userEmail: input.email, emailType: input.emailType },
  });
  if (already) return "skipped";

  const name = greetingName(input.displayName, input.email);
  const mail = input.build(name);
  try {
    await sendPlatformEmail({
      to: input.email,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      templateSlug: input.emailType,
    });
  } catch (err) {
    console.error(`[courtesy-trial] ${input.emailType} failed for ${input.email}`, err instanceof Error ? err.message : err);
    return "failed";
  }

  await prisma.addonEmailLog.create({
    data: { tenantId: input.tenantId, userEmail: input.email, emailType: input.emailType },
  });
  return "sent";
}

export async function applyCourtesyTrialClocks(): Promise<{ usersUpdated: number; addonTrialsUpdated: number }> {
  const startedAt = courtesyPanelTrialStartedAt();
  const users = await prisma.user.updateMany({
    data: { panelWorkspaceTrialStartedAt: startedAt },
  });
  const trials = await prisma.tenantAddonTrial.findMany({ select: { id: true } });
  for (const trial of trials) {
    await prisma.tenantAddonTrial.update({
      where: { id: trial.id },
      data: { endsAt: COURTESY_TRIAL_ENDS_AT, status: "active" },
    });
  }
  return { usersUpdated: users.count, addonTrialsUpdated: trials.length };
}

export async function sendCourtesyTrialExtensionEmails(delayMs = 0): Promise<{ sent: number; skipped: number; failed: number }> {
  const users = await prisma.user.findMany({
    select: { email: true, displayName: true, tenantId: true },
    orderBy: { email: "asc" },
  });
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  for (const user of users) {
    const result = await sendLoggedCourtesyEmail({
      tenantId: user.tenantId,
      email: user.email,
      displayName: user.displayName,
      emailType: EXTENSION_EMAIL_TYPE,
      build: extensionMail,
    });
    if (result === "sent") sent += 1;
    else if (result === "skipped") skipped += 1;
    else failed += 1;
    if (delayMs > 0 && result === "sent") {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return { sent, skipped, failed };
}

/** Sends the ending-soon notice once per user on 1 March 2027 and 15 March 2027 (UTC). */
export async function processCourtesyTrialEndingSoonEmails(now = new Date()): Promise<void> {
  const day = now.toISOString().slice(0, 10);
  if (!ENDING_SOON_DAYS.includes(day as (typeof ENDING_SOON_DAYS)[number])) return;

  const emailType = `courtesy_trial_ending_${day.replace(/-/g, "_")}`;
  const users = await prisma.user.findMany({
    select: { email: true, displayName: true, tenantId: true },
    orderBy: { email: "asc" },
  });
  for (const user of users) {
    await sendLoggedCourtesyEmail({
      tenantId: user.tenantId,
      email: user.email,
      displayName: user.displayName,
      emailType,
      build: endingSoonMail,
    });
  }
}
