-- Keep each mailbox's contacts on that mailbox.
ALTER TABLE "MailContact" ADD COLUMN "mailAccountId" TEXT;

UPDATE "MailContact" AS contact
SET "mailAccountId" = account.id
FROM "UserMailAccount" AS account
WHERE contact."mailAccountId" IS NULL
  AND account."userId" = contact."userId"
  AND account."isPrimary" = true;

UPDATE "MailContact" AS contact
SET "mailAccountId" = account.id
FROM (
  SELECT DISTINCT ON ("userId") id, "userId"
  FROM "UserMailAccount"
  ORDER BY "userId", "isPrimary" DESC, "sortOrder" ASC, "createdAt" ASC
) AS account
WHERE contact."mailAccountId" IS NULL
  AND account."userId" = contact."userId";

DROP INDEX IF EXISTS "MailContact_userId_email_key";

CREATE UNIQUE INDEX "MailContact_userId_mailAccountId_email_key"
  ON "MailContact"("userId", "mailAccountId", "email");

CREATE INDEX "MailContact_userId_mailAccountId_idx"
  ON "MailContact"("userId", "mailAccountId");

ALTER TABLE "MailContact"
  ADD CONSTRAINT "MailContact_mailAccountId_fkey"
  FOREIGN KEY ("mailAccountId") REFERENCES "UserMailAccount"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
