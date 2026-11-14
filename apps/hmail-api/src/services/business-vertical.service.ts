import { prisma } from "../lib/prisma.js";

export type BusinessVertical =
  | "standard"
  | "legal"
  | "real-estate"
  | "accounting"
  | "recruitment"
  | "b2b-services"
  | "healthcare";

export const BUSINESS_VERTICAL_LABELS: Record<BusinessVertical, string> = {
  standard: "Standard",
  legal: "Legal & Immigration",
  "real-estate": "Real Estate",
  accounting: "Accounting",
  recruitment: "Recruitment",
  "b2b-services": "B2B Services",
  healthcare: "Healthcare",
};

const WORKSPACE_CHANGE_UPGRADE_SLUGS = ["prohost-growth-pro", "prohost-growth-agency"] as const;

const UNLOCKED_WORKSPACE_VERTICALS = new Set<BusinessVertical>(["standard"]);

export function isUnlockedWorkspaceVertical(vertical: BusinessVertical): boolean {
  return UNLOCKED_WORKSPACE_VERTICALS.has(vertical);
}

export function isBusinessVertical(value: string): value is BusinessVertical {
  return Object.hasOwn(BUSINESS_VERTICAL_LABELS, value);
}

/** Free/Basic was removed. Stored rows are read as Standard. */
export async function retireFreeBasicWorkspace(userId: string, businessVertical: string | null): Promise<string | null> {
  if (businessVertical !== "free-basic") return businessVertical;
  await prisma.user.update({
    where: { id: userId },
    data: { businessVertical: "standard" },
  });
  return "standard";
}

export async function selectBusinessVertical(userId: string, tenantId: string, vertical: BusinessVertical) {
  const existingUser = await prisma.user.findFirst({
    where: { id: userId, tenantId },
    select: { businessVertical: true },
  });

  if (!existingUser) throw new Error("User not found");

  let currentVertical = existingUser.businessVertical;
  if (currentVertical === "free-basic") {
    currentVertical = await retireFreeBasicWorkspace(userId, currentVertical);
  }

  if (
    currentVertical &&
    !UNLOCKED_WORKSPACE_VERTICALS.has(currentVertical as BusinessVertical)
  ) {
    if (currentVertical === vertical) {
      return prisma.user.findUniqueOrThrow({
        where: { id: userId },
        include: {
          mailConfig: true,
          tenant: { include: { branding: true, mail: true } },
        },
      });
    }

    const upgrade = await prisma.tenantAddonSubscription.findFirst({
      where: {
        tenantId,
        status: "active",
        addon: { slug: { in: [...WORKSPACE_CHANGE_UPGRADE_SLUGS] } },
      },
    });

    if (!upgrade) {
      throw new Error(
        `Workspace is locked to ${BUSINESS_VERTICAL_LABELS[currentVertical as BusinessVertical] ?? "the current workspace"}. Upgrade is required to change workspace.`,
      );
    }
  }

  await prisma.user.update({
    where: { id: userId },
    data: { businessVertical: vertical },
  });

  return prisma.user.findUniqueOrThrow({
    where: { id: userId },
    include: {
      mailConfig: true,
      tenant: { include: { branding: true, mail: true } },
    },
  });
}
