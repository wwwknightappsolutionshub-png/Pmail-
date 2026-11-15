import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";

export type WorkspaceTabCounts = {
  contacts: number;
  reminders: number;
  calendar: number;
  messaging: number;
};

const REFRESH_INTERVAL_MS = 30_000;

const EMPTY_COUNTS: WorkspaceTabCounts = {
  contacts: 0,
  reminders: 0,
  calendar: 0,
  messaging: 0,
};

export function useWorkspaceTabCounts(enabled: boolean, mailboxId = "") {
  const [counts, setCounts] = useState<WorkspaceTabCounts | null>(enabled ? EMPTY_COUNTS : null);

  const load = useCallback(async () => {
    if (!enabled) {
      setCounts(null);
      return;
    }

    const [contactsRes, remindersRes, calendarRes, usersRes] = await Promise.allSettled([
      api.contacts(),
      api.workspaceReminders("pending"),
      api.workspaceCalendar(),
      api.organizationUsers(),
    ]);

    const contacts = contactsRes.status === "fulfilled" ? contactsRes.value.contacts : [];
    const organizationUsers = usersRes.status === "fulfilled" ? usersRes.value.users : [];
    const phoneContacts = contacts.filter((contact) => (contact.phone ?? "").trim().length > 0).length;
    const otherOrganizationUsers = Math.max(0, organizationUsers.length - 1);

    setCounts({
      contacts: contacts.length,
      reminders:
        remindersRes.status === "fulfilled" ? remindersRes.value.reminders.length : 0,
      calendar:
        calendarRes.status === "fulfilled" ? calendarRes.value.events.length : 0,
      messaging: 1 + otherOrganizationUsers + phoneContacts,
    });
  }, [enabled, mailboxId]);

  useEffect(() => {
    if (!enabled) {
      setCounts(null);
      return;
    }

    setCounts(EMPTY_COUNTS);
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void load();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, load]);

  return counts;
}
