-- Keep each mailbox's calendar events on that mailbox.
ALTER TABLE "WorkspaceCalendarEvent" ADD COLUMN "mailAccountId" TEXT;

UPDATE "WorkspaceCalendarEvent" AS event
SET "mailAccountId" = account.id
FROM "UserMailAccount" AS account
WHERE event."mailAccountId" IS NULL
  AND event."externalId" LIKE 'mail-reply:%'
  AND account."userId" = event."userId"
  AND (
    account.id = split_part(event."externalId", ':', 2)
    OR lower(account.email) = lower(split_part(event."externalId", ':', 2))
  );

UPDATE "WorkspaceCalendarEvent" AS event
SET "mailAccountId" = account.id
FROM "UserMailAccount" AS account
WHERE event."mailAccountId" IS NULL
  AND account."userId" = event."userId"
  AND account."isPrimary" = true;

UPDATE "WorkspaceCalendarEvent" AS event
SET "mailAccountId" = account.id
FROM (
  SELECT DISTINCT ON ("userId") id, "userId"
  FROM "UserMailAccount"
  ORDER BY "userId", "isPrimary" DESC, "sortOrder" ASC, "createdAt" ASC
) AS account
WHERE event."mailAccountId" IS NULL
  AND account."userId" = event."userId";

CREATE INDEX "WorkspaceCalendarEvent_tenantId_userId_mailAccountId_startAt_idx"
  ON "WorkspaceCalendarEvent"("tenantId", "userId", "mailAccountId", "startAt");

ALTER TABLE "WorkspaceCalendarEvent"
  ADD CONSTRAINT "WorkspaceCalendarEvent_mailAccountId_fkey"
  FOREIGN KEY ("mailAccountId") REFERENCES "UserMailAccount"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
