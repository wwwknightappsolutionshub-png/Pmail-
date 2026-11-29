-- One send record per tenant, mailbox, and email type.
-- Keep the earliest row so migrate can add the unique key on existing databases.

DELETE FROM "AddonEmailLog" AS newer
USING "AddonEmailLog" AS earlier
WHERE newer."tenantId" = earlier."tenantId"
  AND newer."userEmail" = earlier."userEmail"
  AND newer."emailType" = earlier."emailType"
  AND (
    newer."sentAt" > earlier."sentAt"
    OR (newer."sentAt" = earlier."sentAt" AND newer.id > earlier.id)
  );

CREATE UNIQUE INDEX "AddonEmailLog_tenantId_userEmail_emailType_key"
ON "AddonEmailLog"("tenantId", "userEmail", "emailType");
