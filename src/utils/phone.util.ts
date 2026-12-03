/**
 * Puts a Ghanaian phone number in the international form SMS providers need (+233XXXXXXXXX).
 * Accepts what people type: "0244 123 456", "+233 24 412 3456", "233244123456", "00233…", "244123456".
 * Other numbers that already start with "+" are kept (spaces and dashes removed).
 * Returns null when it can't be a phone number.
 */
export const toInternationalPhone = (raw: unknown): string | null => {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  let s = String(raw).trim().replace(/[\s\-().]/g, "");
  if (s.startsWith("00")) s = `+${s.slice(2)}`;
  if (/^\+\d{8,15}$/.test(s)) return s;
  if (/^233\d{9}$/.test(s)) return `+${s}`;
  if (/^0\d{9}$/.test(s)) return `+233${s.slice(1)}`;
  if (/^[1-9]\d{8}$/.test(s)) return `+233${s}`;
  return null;
};
