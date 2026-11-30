import type { WebBundle } from "./web-bundle.mjs";
export function buildFrontend(bundle: WebBundle, dependencies?: NodeJS.Require): Promise<string>;
