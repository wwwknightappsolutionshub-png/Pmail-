import { prisma } from "../src/lib/prisma.js";
import { bumpPmailClientRefresh } from "../src/services/pmail-platform-config.service.js";

const refreshAt = await bumpPmailClientRefresh();
console.log(`PMail client refresh bumped: ${refreshAt}`);
await prisma.$disconnect();
