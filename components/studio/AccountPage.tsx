import { AccountScreen } from "./AccountScreen";
import { validDestination } from "@/lib/destination";

type AccountQuery = Promise<{next?: string | string[]; issue?: string | string[]}>;

export async function AccountPage({ mode, query }: { mode: "login" | "register"; query: AccountQuery }) {
  const {next, issue} = await query;
  const messages: Record<string, string> = {
    "400": "请检查邮箱和密码，密码需为 8 到 128 个字符。",
    "401": "邮箱或密码有误。",
    "409": "该邮箱已注册，请直接登录。",
    "429": "尝试次数过多，请在 15 分钟后再试。",
  };
  return <AccountScreen mode={mode} initialNext={(typeof next === "string" && validDestination(next)) || "/workspace"}
    initialError={typeof issue === "string" ? (Object.hasOwn(messages, issue) ? messages[issue] : "请重新提交。") : ""} />;
}
