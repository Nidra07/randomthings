export function pretty(value: string | null | undefined, fallback = "None"): string {
  if (!value) return fallback;
  return value.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export function subscriptionTone(status: string | null | undefined): "green" | "amber" | "red" | "neutral" {
  if (status === "active") return "green";
  if (status === "trial") return "amber";
  if (status === "past_due" || status === "cancelled" || status === "canceled") return "red";
  return "neutral";
}

export function restaurantStatusTone(status: string | null | undefined): "green" | "amber" | "red" | "neutral" {
  if (status === "active") return "green";
  if (status === "read_only") return "amber";
  if (status === "suspended") return "red";
  return "neutral";
}

export function actionLabel(action: string): string {
  const part = action.includes(".") ? action.slice(action.indexOf(".") + 1) : action;
  return part.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}
