export function campaignDisplayName(name, taskonId) {
  const normalizedName = typeof name === "string" ? name.trim() : "";
  if (normalizedName) return normalizedName;
  const normalizedTaskonId = String(taskonId ?? "").trim();
  return `Taskon #${normalizedTaskonId || "—"}`;
}
