import { randomBytes, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, symlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";

const directory = process.env.LC_LOCAL_DATA || join(homedir(), "Library", "Application Support", "棱创AI");
const settings = resolve(directory, "test-model.env");
const link = fileURLToPath(new URL("../.dev.vars", import.meta.url));
const optional = (error) => { if (error.code !== "ENOENT") throw error; };
const existing = await lstat(link).catch(optional);
if (existing?.isSymbolicLink() && await realpath(link) !== settings) {
  throw Error("此仓库已有独立的本机配置链接，请沿用其配置。");
}
await mkdir(directory, { recursive: true, mode: 0o700 });
const prior = parseEnv((await readFile(settings, "utf8").catch(optional)) || "");
const checkout = existing?.isFile() ? parseEnv(await readFile(link, "utf8")) : {};
const bindings = { ...prior, ...checkout };
bindings.DSH_LOCAL_BROKER ||= "http://127.0.0.1:18664";
bindings.DSH_PROJECT_SECRET ||= randomBytes(32).toString("hex");
if (process.env.DEEPSEEK_API_KEY) bindings.DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY.trim();
const temp = settings + "." + randomUUID();
const contents = Object.entries(bindings).map(([name, value]) => name + "=" + JSON.stringify(value)).join("\n") + "\n";
await writeFile(temp, contents, { mode: 0o600, flag: "wx" });
await rename(temp, settings);
if (!existing?.isSymbolicLink()) {
  const newLink = link + "." + randomUUID();
  await symlink(settings, newLink);
  await rename(newLink, link);
}
console.log("本机配置已就绪。" + (bindings.DEEPSEEK_API_KEY ? "已配置平台 DeepSeek 密钥。" : "登录后可添加个人 DeepSeek 密钥。"));
