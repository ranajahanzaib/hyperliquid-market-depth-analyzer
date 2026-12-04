export function fmt(
  value: string | number | null | undefined,
  digits = 2,
): string {
  if (value == null || value === "") return "—";
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return number.toLocaleString("en-US", {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  });
}

export function money(value: string | number | null | undefined): string {
  return value == null || value === "" ? "—" : `$${fmt(value, 2)}`;
}

export function stamp(value?: string): string {
  if (!value) return "—";
  const date = new Date(value.endsWith("Z") ? value : `${value}Z`);
  return Number.isNaN(date.getTime())
    ? "—"
    : `${date.toLocaleString("en-GB", { timeZone: "UTC", dateStyle: "medium", timeStyle: "medium" })} UTC`;
}
