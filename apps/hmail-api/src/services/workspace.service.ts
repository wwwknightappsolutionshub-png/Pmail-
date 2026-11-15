import { randomBytes } from "node:crypto";
import { prisma } from "../lib/prisma.js";
import {
  clearProviderTokens,
  storeCalendarProviderToken,
  syncProviderCalendarEvents,
} from "./calendar-provider.service.js";

const DEFAULT_STAGES = [
  { slug: "lead", label: "Lead", sortOrder: 0 },
  { slug: "active", label: "Active", sortOrder: 1 },
  { slug: "negotiation", label: "Negotiation", sortOrder: 2 },
  { slug: "won", label: "Won", sortOrder: 3 },
  { slug: "inactive", label: "Inactive", sortOrder: 4 },
];

export async function ensurePipelineStages(tenantId: string) {
  const count = await prisma.crmPipelineStage.count({ where: { tenantId } });
  if (count > 0) return;
  await prisma.crmPipelineStage.createMany({
    data: DEFAULT_STAGES.map((stage) => ({ tenantId, ...stage })),
  });
}

export async function listPipelineStages(tenantId: string) {
  await ensurePipelineStages(tenantId);
  return prisma.crmPipelineStage.findMany({
    where: { tenantId },
    orderBy: { sortOrder: "asc" },
  });
}

export async function listCrmRecords(tenantId: string, userId: string, search?: string) {
  return prisma.crmRecord.findMany({
    where: {
      tenantId,
      userId,
      ...(search
        ? {
            OR: [
              { name: { contains: search } },
              { email: { contains: search } },
              { organization: { contains: search } },
            ],
          }
        : {}),
    },
    orderBy: { updatedAt: "desc" },
  });
}

export async function createCrmRecord(
  tenantId: string,
  userId: string,
  input: {
    name: string;
    email: string;
    phone?: string;
    organization?: string;
    stage?: string;
    notes?: string;
  },
) {
  if (!input.name.trim() || !input.email.trim()) throw new Error("Name and email are required");
  return prisma.crmRecord.create({
    data: {
      tenantId,
      userId,
      name: input.name.trim(),
      email: input.email.trim().toLowerCase(),
      phone: input.phone?.trim() || null,
      organization: input.organization?.trim() || null,
      stage: input.stage?.trim() || "lead",
      notes: input.notes?.trim() || null,
      lastActivity: "Added just now",
    },
  });
}

export async function updateCrmRecord(
  tenantId: string,
  userId: string,
  id: string,
  input: Partial<{
    name: string;
    phone: string;
    organization: string;
    stage: string;
    notes: string;
    lastActivity: string;
  }>,
) {
  const row = await prisma.crmRecord.findFirst({ where: { id, tenantId, userId } });
  if (!row) throw new Error("CRM record not found");
  return prisma.crmRecord.update({
    where: { id },
    data: {
      name: input.name?.trim() ?? undefined,
      phone: input.phone?.trim() ?? undefined,
      organization: input.organization?.trim() ?? undefined,
      stage: input.stage?.trim() ?? undefined,
      notes: input.notes?.trim() ?? undefined,
      lastActivity: input.lastActivity ?? "Updated just now",
    },
  });
}

export async function deleteCrmRecord(tenantId: string, userId: string, id: string) {
  const row = await prisma.crmRecord.findFirst({ where: { id, tenantId, userId } });
  if (!row) throw new Error("CRM record not found");
  await prisma.crmRecord.delete({ where: { id } });
}

export async function listReminders(
  tenantId: string,
  userId: string,
  status?: "pending" | "done" | "all",
) {
  return prisma.workspaceReminder.findMany({
    where: {
      tenantId,
      userId,
      ...(status && status !== "all" ? { status } : {}),
    },
    orderBy: { dueAt: "asc" },
    include: { crmRecord: true },
  });
}

export async function createReminder(
  tenantId: string,
  userId: string,
  input: {
    title: string;
    dueAt: string;
    crmRecordId?: string;
    channel?: string;
  },
) {
  const dueAt = new Date(input.dueAt);
  if (Number.isNaN(dueAt.getTime())) throw new Error("Invalid due date");
  if (!input.title.trim()) throw new Error("Title is required");
  return prisma.workspaceReminder.create({
    data: {
      tenantId,
      userId,
      title: input.title.trim(),
      dueAt,
      crmRecordId: input.crmRecordId || null,
      channel: input.channel ?? "email",
      status: "pending",
    },
  });
}

export async function updateReminder(
  tenantId: string,
  userId: string,
  id: string,
  input: Partial<{ title: string; dueAt: string; status: string; channel: string }>,
) {
  const row = await prisma.workspaceReminder.findFirst({ where: { id, tenantId, userId } });
  if (!row) throw new Error("Reminder not found");
  return prisma.workspaceReminder.update({
    where: { id },
    data: {
      title: input.title?.trim() ?? undefined,
      dueAt: input.dueAt ? new Date(input.dueAt) : undefined,
      status: input.status ?? undefined,
      channel: input.channel ?? undefined,
    },
  });
}

export async function deleteReminder(tenantId: string, userId: string, id: string) {
  const row = await prisma.workspaceReminder.findFirst({ where: { id, tenantId, userId } });
  if (!row) throw new Error("Reminder not found");
  await prisma.workspaceReminder.delete({ where: { id } });
}

async function resolveCalendarMailbox(userId: string, mailAccountId?: string | null) {
  if (mailAccountId) {
    const owned = await prisma.userMailAccount.findFirst({
      where: { id: mailAccountId, userId },
      select: { id: true, isPrimary: true },
    });
    if (owned) return owned;
  }
  return prisma.userMailAccount.findFirst({
    where: { userId },
    orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
    select: { id: true, isPrimary: true },
  });
}

function calendarMailboxWhere(
  tenantId: string,
  userId: string,
  mailbox: { id: string; isPrimary: boolean } | null,
) {
  if (!mailbox) return { tenantId, userId, mailAccountId: "__none__" };
  if (mailbox.isPrimary) {
    return { tenantId, userId, OR: [{ mailAccountId: mailbox.id }, { mailAccountId: null }] };
  }
  return { tenantId, userId, mailAccountId: mailbox.id };
}

export async function listCalendarEvents(
  tenantId: string,
  userId: string,
  from?: string,
  to?: string,
  mailAccountId?: string | null,
) {
  const startFilter: { gte?: Date; lte?: Date } = {};
  if (from) {
    const fromDate = new Date(from);
    if (Number.isNaN(fromDate.getTime())) throw new Error("Invalid from date");
    startFilter.gte = fromDate;
  }
  if (to) {
    const toDate = new Date(to);
    if (Number.isNaN(toDate.getTime())) throw new Error("Invalid to date");
    startFilter.lte = toDate;
  }

  const mailbox = await resolveCalendarMailbox(userId, mailAccountId);
  return prisma.workspaceCalendarEvent.findMany({
    where: {
      ...calendarMailboxWhere(tenantId, userId, mailbox),
      ...(Object.keys(startFilter).length ? { startAt: startFilter } : {}),
    },
    orderBy: { startAt: "asc" },
  });
}

export async function createCalendarEvent(
  tenantId: string,
  userId: string,
  input: {
    title: string;
    startAt: string;
    endAt?: string;
    allDay?: boolean;
    location?: string;
    notes?: string;
  },
  mailAccountId?: string | null,
) {
  const mailbox = await resolveCalendarMailbox(userId, mailAccountId);
  const startAt = new Date(input.startAt);
  if (Number.isNaN(startAt.getTime())) throw new Error("Invalid start date");
  const title = boundedText(input.title, 180);
  if (!title) throw new Error("Title is required");
  const endAt = input.endAt ? new Date(input.endAt) : null;
  if (endAt && Number.isNaN(endAt.getTime())) throw new Error("Invalid end date");

  await prisma.workspaceCalendarEvent.create({
    data: {
      tenantId,
      userId,
      mailAccountId: mailbox?.id ?? null,
      title,
      startAt,
      endAt,
      allDay: input.allDay ?? false,
      location: boundedText(input.location ?? "", 200) || null,
      notes: boundedText(input.notes ?? "", 2000) || null,
      syncSource: "local",
    },
  });

  await applyCalendarReminderSequences(tenantId, userId);

  return prisma.workspaceCalendarEvent.findFirstOrThrow({
    where: { tenantId, userId, mailAccountId: mailbox?.id ?? null, title, startAt },
    orderBy: { createdAt: "desc" },
  });
}

export async function updateCalendarEvent(
  tenantId: string,
  userId: string,
  id: string,
  input: Partial<{
    title: string;
    startAt: string;
    endAt: string | null;
    allDay: boolean;
    location: string;
    notes: string;
  }>,
  mailAccountId?: string | null,
) {
  const mailbox = await resolveCalendarMailbox(userId, mailAccountId);
  const row = await prisma.workspaceCalendarEvent.findFirst({
    where: { id, ...calendarMailboxWhere(tenantId, userId, mailbox) },
  });
  if (!row) throw new Error("Event not found");
  if (row.syncSource !== "local") throw new Error("Synced events cannot be edited here");

  let endAt: Date | null | undefined;
  if (input.endAt === null) {
    endAt = null;
  } else if (input.endAt) {
    endAt = new Date(input.endAt);
    if (Number.isNaN(endAt.getTime())) throw new Error("Invalid end date");
  }

  let startAt: Date | undefined;
  if (input.startAt) {
    startAt = new Date(input.startAt);
    if (Number.isNaN(startAt.getTime())) throw new Error("Invalid start date");
  }

  const title = input.title === undefined ? undefined : boundedText(input.title, 180);
  if (input.title !== undefined && !title) throw new Error("Title is required");

  return prisma.workspaceCalendarEvent.update({
    where: { id },
    data: {
      title,
      startAt,
      endAt,
      allDay: input.allDay ?? undefined,
      location: input.location === undefined ? undefined : boundedText(input.location, 200) || null,
      notes: input.notes === undefined ? undefined : boundedText(input.notes, 2000) || null,
    },
  });
}

export async function deleteCalendarEvent(
  tenantId: string,
  userId: string,
  id: string,
  mailAccountId?: string | null,
) {
  const mailbox = await resolveCalendarMailbox(userId, mailAccountId);
  const row = await prisma.workspaceCalendarEvent.findFirst({
    where: { id, ...calendarMailboxWhere(tenantId, userId, mailbox) },
  });
  if (!row) throw new Error("Event not found");
  await prisma.workspaceCalendarEvent.delete({ where: { id } });
}

export type CalendarReminderTrigger = {
  id: string;
  label: string;
  daysBefore: number;
  hoursBefore: number;
  channel: "email" | "in-app";
};

export type CalendarReminderSequence = {
  id: string;
  name: string;
  crmRecordId?: string | null;
  active: boolean;
  triggers: CalendarReminderTrigger[];
};

const DEFAULT_REMINDER_SEQUENCES: CalendarReminderSequence[] = [
  {
    id: "seq-default",
    name: "Client appointment reminders",
    active: true,
    triggers: [
      { id: "t-7d", label: "7 days before", daysBefore: 7, hoursBefore: 0, channel: "email" },
      { id: "t-1d", label: "1 day before", daysBefore: 1, hoursBefore: 0, channel: "email" },
      { id: "t-2h", label: "2 hours before", daysBefore: 0, hoursBefore: 2, channel: "in-app" },
    ],
  },
];

function parseReminderSequences(raw: string): CalendarReminderSequence[] {
  try {
    const parsed = JSON.parse(raw) as CalendarReminderSequence[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_REMINDER_SEQUENCES;
  } catch {
    return DEFAULT_REMINDER_SEQUENCES;
  }
}

async function getOrCreateCalendarSettings(userId: string) {
  const existing = await prisma.workspaceCalendarSettings.findUnique({ where: { userId } });
  if (existing) return existing;
  return prisma.workspaceCalendarSettings.create({
    data: {
      userId,
      reminderSequencesJson: JSON.stringify(DEFAULT_REMINDER_SEQUENCES),
    },
  });
}

export async function getCalendarSettings(tenantId: string, userId: string) {
  const settings = await getOrCreateCalendarSettings(userId);
  return {
    googleConnected: settings.googleConnected,
    microsoftConnected: settings.microsoftConnected,
    lastSyncAt: settings.lastSyncAt?.toISOString() ?? null,
    capacityHoursPerWeek: settings.capacityHoursPerWeek,
    reminderSequences: parseReminderSequences(settings.reminderSequencesJson),
  };
}

export async function updateCalendarSettings(
  userId: string,
  input: Partial<{ capacityHoursPerWeek: number }>,
) {
  await getOrCreateCalendarSettings(userId);
  return prisma.workspaceCalendarSettings.update({
    where: { userId },
    data: {
      capacityHoursPerWeek: input.capacityHoursPerWeek ?? undefined,
    },
  });
}

async function syncProviderEvents(
  tenantId: string,
  userId: string,
  provider: "google" | "microsoft",
): Promise<void> {
  try {
    await syncProviderCalendarEvents(tenantId, userId, provider);
  } catch (err) {
    console.error(`[calendar-sync] ${provider}`, err);
    throw err;
  }
}

function reminderDueFromEvent(startAt: Date, trigger: CalendarReminderTrigger): Date {
  const due = new Date(startAt);
  due.setDate(due.getDate() - trigger.daysBefore);
  due.setHours(due.getHours() - trigger.hoursBefore);
  return due;
}

async function applyCalendarReminderSequences(tenantId: string, userId: string) {
  const settings = await getOrCreateCalendarSettings(userId);
  const sequences = parseReminderSequences(settings.reminderSequencesJson).filter((seq) => seq.active);
  if (sequences.length === 0) return;

  const events = await prisma.workspaceCalendarEvent.findMany({
    where: { tenantId, userId, startAt: { gte: new Date() } },
    orderBy: { startAt: "asc" },
  });

  for (const event of events) {
    for (const sequence of sequences) {
      if (sequence.crmRecordId && event.crmRecordId !== sequence.crmRecordId) continue;
      for (const trigger of sequence.triggers) {
        const title = `${sequence.name}: ${event.title}`;
        const dueAt = reminderDueFromEvent(event.startAt, trigger);
        const existing = await prisma.workspaceReminder.findFirst({
          where: { tenantId, userId, title, dueAt },
        });
        if (existing) continue;
        await prisma.workspaceReminder.create({
          data: {
            tenantId,
            userId,
            title,
            dueAt,
            crmRecordId: event.crmRecordId,
            channel: trigger.channel,
            status: "pending",
          },
        });
      }
    }
  }
}

export async function setCalendarProviderConnection(
  tenantId: string,
  userId: string,
  provider: "google" | "microsoft",
  connected: boolean,
  token?: { accessToken: string; refreshToken?: string; calendarId?: string },
) {
  await getOrCreateCalendarSettings(userId);

  if (connected) {
    if (token?.accessToken) {
      await storeCalendarProviderToken(userId, provider, token);
    } else {
      await prisma.workspaceCalendarSettings.update({
        where: { userId },
        data: provider === "google" ? { googleConnected: true } : { microsoftConnected: true },
      });
    }

    const settings = await prisma.workspaceCalendarSettings.findUnique({ where: { userId } });
    const tokenEnc = settings?.[provider === "google" ? "googleTokenEnc" : "microsoftTokenEnc"];
    if (tokenEnc) {
      await syncProviderEvents(tenantId, userId, provider);
    }
  } else {
    await prisma.workspaceCalendarEvent.deleteMany({
      where: { tenantId, userId, syncSource: provider },
    });
    await clearProviderTokens(userId, provider);
  }

  await syncCalendarProviders(tenantId, userId);
}

export async function syncCalendarProviders(tenantId: string, userId: string) {
  const settings = await getOrCreateCalendarSettings(userId);
  if (settings.googleConnected) await syncProviderEvents(tenantId, userId, "google");
  if (settings.microsoftConnected) await syncProviderEvents(tenantId, userId, "microsoft");

  await prisma.workspaceCalendarSettings.update({
    where: { userId },
    data: { lastSyncAt: new Date() },
  });

  await applyCalendarReminderSequences(tenantId, userId);
}

export async function updateCalendarReminderSequences(userId: string, sequences: CalendarReminderSequence[]) {
  await getOrCreateCalendarSettings(userId);
  return prisma.workspaceCalendarSettings.update({
    where: { userId },
    data: { reminderSequencesJson: JSON.stringify(sequences) },
  });
}

export async function getCalendarTeamCapacity(
  tenantId: string,
  userId: string,
  weekStartIso?: string,
  mailAccountId?: string | null,
) {
  const weekStart = weekStartIso ? new Date(weekStartIso) : new Date();
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - weekStart.getDay());
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 7);

  const users = await prisma.user.findMany({
    where: { tenantId, id: userId, isActive: true },
    select: { id: true, email: true, displayName: true },
    orderBy: { email: "asc" },
  });

  const rows = await Promise.all(
    users.map(async (member) => {
      const settings = await prisma.workspaceCalendarSettings.findUnique({ where: { userId: member.id } });
      const hoursAvailable = settings?.capacityHoursPerWeek ?? 40;
      const mailbox = await resolveCalendarMailbox(member.id, mailAccountId);
      const events = await prisma.workspaceCalendarEvent.findMany({
        where: {
          ...calendarMailboxWhere(tenantId, member.id, mailbox),
          startAt: { gte: weekStart, lt: weekEnd },
        },
      });
      let hoursBooked = 0;
      for (const event of events) {
        const end = event.endAt ?? new Date(event.startAt.getTime() + 60 * 60 * 1000);
        hoursBooked += Math.max(0, (end.getTime() - event.startAt.getTime()) / (1000 * 60 * 60));
      }
      hoursBooked = Math.round(hoursBooked * 10) / 10;
      const utilization = hoursAvailable > 0 ? Math.min(100, Math.round((hoursBooked / hoursAvailable) * 100)) : 0;
      const coverage = utilization >= 90 ? "high" : utilization >= 70 ? "medium" : "ok";
      return {
        userId: member.id,
        displayName: member.displayName ?? member.email,
        email: member.email,
        eventCount: events.length,
        hoursBooked,
        hoursAvailable,
        utilization,
        coverage,
      };
    }),
  );

  return { weekStart: weekStart.toISOString(), members: rows };
}

const INDUSTRY_TOOL_DEFAULTS: Record<string, Record<string, unknown>> = {
  "matter-registry": { title: "Matter registry", activeCount: 14, items: [] },
  "deadline-guard": { title: "Deadline guard", dueThisWeek: 3, items: [] },
  "listing-board": { title: "Listing board", activeListings: 8, items: [] },
  "patient-registry": { title: "Patient registry", activeCharts: 12, items: [] },
};

export async function getIndustryToolState(
  tenantId: string,
  userId: string,
  toolSlug: string,
): Promise<Record<string, unknown>> {
  const row = await prisma.industryToolState.findUnique({
    where: { tenantId_userId_toolSlug: { tenantId, userId, toolSlug } },
  });
  if (row) return JSON.parse(row.stateJson) as Record<string, unknown>;
  return INDUSTRY_TOOL_DEFAULTS[toolSlug] ?? { title: toolSlug, items: [] };
}

export async function saveIndustryToolState(
  tenantId: string,
  userId: string,
  toolSlug: string,
  state: Record<string, unknown>,
) {
  const stateJson = JSON.stringify(state);
  return prisma.industryToolState.upsert({
    where: { tenantId_userId_toolSlug: { tenantId, userId, toolSlug } },
    create: { tenantId, userId, toolSlug, stateJson },
    update: { stateJson },
  });
}

export async function runIndustryToolAction(
  tenantId: string,
  userId: string,
  toolSlug: string,
  action: string,
  payload: Record<string, unknown> = {},
) {
  const state = await getIndustryToolState(tenantId, userId, toolSlug);
  const items = Array.isArray(state.items) ? [...(state.items as unknown[])] : [];

  if (action === "add-item" && typeof payload.label === "string") {
    items.push({ id: randomBytes(6).toString("hex"), label: payload.label, createdAt: new Date().toISOString() });
    state.items = items;
    if (typeof state.activeCount === "number") state.activeCount = items.length;
  } else if (action === "remove-item" && typeof payload.id === "string") {
    state.items = items.filter((item) => (item as { id?: string }).id !== payload.id);
  }

  await saveIndustryToolState(tenantId, userId, toolSlug, state);
  return state;
}

const MAIL_REPLY_WINDOW_MS = 48 * 60 * 60 * 1000;
const MAIL_REPLY_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MAIL_REPLY_BATCH_LIMIT = 8;
const NO_REPLY_SENDER = /noreply|no-reply|do-not-reply|mailer-daemon|notifications@/i;
const replyReminderChains = new Map<string, Promise<unknown>>();

function boundedText(value: string, max: number): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function senderAddress(from: string): string {
  const match = from.match(/<([^>]+)>/);
  return boundedText(match?.[1] ?? from, 200).toLowerCase();
}

async function mailboxIdForReminder(userId: string, accountKey: string): Promise<string | null> {
  const key = accountKey.trim().toLowerCase();
  const accounts = await prisma.userMailAccount.findMany({
    where: { userId },
    select: { id: true, email: true },
  });
  return accounts.find((account) => account.id === accountKey || account.email.toLowerCase() === key)?.id ?? null;
}

function safeAccountKey(accountKey: string): string {
  const cleaned = accountKey.replace(/[^a-zA-Z0-9@._-]/g, "").slice(0, 120);
  return cleaned || "mailbox";
}

export async function createMailReplyReminders(
  tenantId: string,
  userId: string,
  accountKey: string,
  mailboxEmail: string,
  messages: Array<{ uid: number; subject: string; from: string; date: string; seen?: boolean; answered?: boolean }>,
): Promise<number> {
  const key = `${tenantId}:${userId}`;
  const previous = replyReminderChains.get(key) ?? Promise.resolve();
  const run = previous.then(() =>
    createMailReplyRemindersLocked(tenantId, userId, accountKey, mailboxEmail, messages),
  );
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  replyReminderChains.set(key, settled);
  try {
    return await run;
  } finally {
    if (replyReminderChains.get(key) === settled) replyReminderChains.delete(key);
  }
}

async function createMailReplyRemindersLocked(
  tenantId: string,
  userId: string,
  accountKey: string,
  mailboxEmail: string,
  messages: Array<{ uid: number; subject: string; from: string; date: string; seen?: boolean; answered?: boolean }>,
): Promise<number> {
  const own = mailboxEmail.trim().toLowerCase();
  const cutoff = Date.now() - MAIL_REPLY_WINDOW_MS;
  const latest = Date.now() + MAIL_REPLY_FUTURE_SKEW_MS;
  const scopedAccount = safeAccountKey(accountKey);
  const mailAccountId = await mailboxIdForReminder(userId, accountKey);
  if (!mailAccountId) return 0;
  let created = 0;

  for (const message of messages.slice(0, 30)) {
    if (created >= MAIL_REPLY_BATCH_LIMIT) break;
    if (message.seen !== false || message.answered) continue;
    if (!Number.isInteger(message.uid) || message.uid <= 0) continue;
    const from = senderAddress(message.from);
    if (!from.includes("@") || from === own || NO_REPLY_SENDER.test(from)) continue;
    const sentAt = new Date(message.date).getTime();
    if (Number.isNaN(sentAt) || sentAt < cutoff || sentAt > latest) continue;

    const externalId = `mail-reply:${scopedAccount}:${message.uid}`;
    const existing = await prisma.workspaceCalendarEvent.findFirst({
      where: { tenantId, userId, mailAccountId, externalId },
    });
    if (existing) continue;

    const startAt = new Date();
    const endAt = new Date(startAt.getTime() + 60 * 60 * 1000);
    const subject = boundedText(message.subject, 160) || "(No subject)";
    const fromLabel = boundedText(message.from, 200);
    try {
      await prisma.workspaceCalendarEvent.create({
        data: {
          tenantId,
          userId,
          mailAccountId,
          title: `Reply: ${subject}`.slice(0, 180),
          startAt,
          endAt,
          allDay: false,
          notes: `kind:reminder\nFrom ${fromLabel}`,
          syncSource: "local",
          externalId,
        },
      });
      created += 1;
    } catch {
      // A parallel request can insert the same reminder first.
    }
  }

  return created;
}
