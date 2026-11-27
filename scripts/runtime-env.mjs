import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const files = [join(root, ".env.local"), join(root, ".dev.vars")];
if (process.platform === "darwin") files.push(join(homedir(), "Library", "Application Support", "棱创AI", "mysql-dev.env"));
for (const file of files) {
  if (!existsSync(file)) continue;
  for (const [name,value] of Object.entries(parseEnv(readFileSync(file,"utf8"))))
    if (process.env[name] === undefined) process.env[name] = value;
}
