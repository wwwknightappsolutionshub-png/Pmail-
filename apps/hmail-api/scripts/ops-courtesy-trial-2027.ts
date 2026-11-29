/**
 * ONE-SHOT OPS: Complimentary Panel workspace trial through 31 March 2027,
 * and one PMail+ branded extension email per user.
 *
 * Usage (VPS, also run by scripts/vps-deploy.sh):
 *   npm run ops:courtesy-trial-2027 -w hmail-api -- --dry-run
 *   npm run ops:courtesy-trial-2027 -w hmail-api -- --apply
 */
import { config } from "dotenv";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { prisma } from "../src/lib/prisma.js";
import {
  COURTESY_TRIAL_ENDS_AT,
  applyCourtesyTrialClocks,
  courtesyPanelTrialStartedAt,
  isCourtesyWindowOpen,
  sendCourtesyTrialExtensionEmails,
} from "../src/services/courtesy-trial-window.service.js";

const monorepoRoot = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");
config({ path: resolve(monorepoRoot, ".env") });

function parseArgs(argv: string[]) {
  return {
    dryRun: argv.includes("--dry-run") || !argv.includes("--apply"),
    apply: argv.includes("--apply"),
  };
}

async function main() {
  const { dryRun, apply } = parseArgs(process.argv.slice(2));
  const users = await prisma.user.count();
  const addonTrials = await prisma.tenantAddonTrial.count();
  console.log(
    JSON.stringify(
      {
        mode: apply ? "apply" : "dry-run",
        users,
        addonTrials,
        trialStartedAt: courtesyPanelTrialStartedAt().toISOString(),
        trialEndsAt: COURTESY_TRIAL_ENDS_AT.toISOString(),
      },
      null,
      2,
    ),
  );

  if (!isCourtesyWindowOpen()) {
    console.log("Courtesy window has ended. No clocks or extension emails were changed.");
    await prisma.$disconnect();
    return;
  }

  if (dryRun && !apply) {
    console.log("Dry-run complete. Re-run with --apply to write clocks and send the extension email.");
    await prisma.$disconnect();
    return;
  }

  const clocks = await applyCourtesyTrialClocks();
  const mail = await sendCourtesyTrialExtensionEmails(1500);
  console.log(JSON.stringify({ clocks, mail }, null, 2));
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
