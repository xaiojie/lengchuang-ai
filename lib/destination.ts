export function keySettingsLink(provider?: string) {
  return "/workspace?view=profile" + (provider ? "&provider=" + encodeURIComponent(provider) : "") + "#keys";
}

export function validDestination(value: string | null): string {
  if (value === "/" || value === "/workspace" || value === "/workspace?view=profile" || value === "/workspace?view=profile#usage" || value === "/workspace?view=projects") return value;
  if (value && /^\/workspace\/[A-Za-z0-9_-]{1,80}(?:\?thread=[A-Za-z0-9_-]{1,80})?$/.test(value)) return value;
  if (value && /^\/workspace\?view=profile(?:&provider=[a-z][a-z0-9_-]{0,31})?#keys$/.test(value)) return value;
  return "";
}
