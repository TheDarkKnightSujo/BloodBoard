export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export const COMPONENTS = ["platelets", "red_cells"] as const;
export const COMPONENT_LABELS = { platelets: "Platelets", red_cells: "Red cells" };

export type BloodGroup = (typeof BLOOD_GROUPS)[number];
export type Component = (typeof COMPONENTS)[number];
export type Slot = { bloodGroup: BloodGroup; component: Component };

export type StockItem = Slot & {
  key: string;
  units: number;
  collectedAt: number;
  confirmedAt: number;
  expiresAt: number;
};

export type PublicStockItem = StockItem & {
  availableUntil: number;
  reservation?: { slot: string; singleUnitPrice: string; multiUnitPrice: string; holdSeconds: number };
  bank: { name: string; area: string; contact: string; hours: string };
};

export function isBloodGroup(value: unknown): value is BloodGroup {
  return BLOOD_GROUPS.some((group) => group === value);
}

export function isComponent(value: unknown): value is Component {
  return COMPONENTS.some((component) => component === value);
}

export function unixSeconds() {
  return Math.floor(Date.now() / 1000);
}

export function stockDateError(collectedAt: number, expiresAt: number, now = unixSeconds()) {
  if (!Number.isSafeInteger(collectedAt) || collectedAt <= 0) return "Enter a valid collection time.";
  if (collectedAt > now) return "Collection time cannot be in the future. Enter the actual time the stock was collected.";
  if (!Number.isSafeInteger(expiresAt)) return "Enter a valid expiry time.";
  if (expiresAt <= now) return "Expiry must be in the future. Use the expiry shown in the bank records.";
  return null;
}

export function formatDate(seconds: number) {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(seconds * 1000) + " IST";
}
