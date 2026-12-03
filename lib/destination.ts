import { stripBasePath } from "./base-path";

export function keySettingsLink(provider?: string) {
  return "/workspace?view=profile" + (provider ? "&provider=" + encodeURIComponent(provider) : "") + "#keys";
}

export function validDestination(value: string | null): string {
  const clean = value ? stripBasePath(value) : "";
  if (
    clean === "/" ||
    clean === "/workspace" ||
    clean === "/workspace?view=profile" ||
    clean === "/workspace?view=profile#usage" ||
    clean === "/workspace?view=projects" ||
    clean === "/workspace?view=cases" ||
    clean === "/workspace?view=chat" ||
    clean === "/workspace?view=images" ||
    clean === "/workspace?view=billing"
  ) {
    return clean;
  }
  if (clean && /^\/workspace\?view=billing(?:&tab=[a-z]{1,16})?$/.test(clean)) return clean;
  if (clean && /^\/workspace\?view=chat(?:&chatId=[A-Za-z0-9_-]{1,80})?$/.test(clean)) return clean;
  if (clean && /^\/workspace\/[A-Za-z0-9_-]{1,80}(?:\?thread=[A-Za-z0-9_-]{1,80})?$/.test(clean)) return clean;
  if (clean && /^\/workspace\?view=profile(?:&provider=[a-z][a-z0-9_-]{0,31})?#keys$/.test(clean)) return clean;
  return "";
}
