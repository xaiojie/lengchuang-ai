export function validDestination(value: string | null): string {
  if (value === "/" || value === "/workspace") return value;
  if (value && /^\/workspace\/[A-Za-z0-9_-]{1,80}$/.test(value)) return value;
  return "";
}
