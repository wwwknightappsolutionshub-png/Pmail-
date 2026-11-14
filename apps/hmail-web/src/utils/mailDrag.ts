export const MAIL_DRAG_TYPE = "application/x-hmail-uids";

export function writeMailDrag(dataTransfer: DataTransfer, uids: number[]) {
  const unique = [...new Set(uids.filter((uid) => Number.isInteger(uid)))];
  if (unique.length === 0) return;
  const payload = JSON.stringify(unique);
  dataTransfer.setData(MAIL_DRAG_TYPE, payload);
  dataTransfer.setData("text/plain", unique.join(","));
  dataTransfer.effectAllowed = "move";
}

export function readMailDrag(dataTransfer: DataTransfer): number[] {
  const raw = dataTransfer.getData(MAIL_DRAG_TYPE);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((uid): uid is number => Number.isInteger(uid));
  } catch {
    return [];
  }
}

export function mailDragTypes(dataTransfer: DataTransfer): boolean {
  return Array.from(dataTransfer.types).includes(MAIL_DRAG_TYPE);
}
