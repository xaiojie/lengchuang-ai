import { AccountPage } from "@/components/studio/AccountPage";
export const metadata = { title: "登录" };
export const dynamic = "force-dynamic";
export default function LoginPage({ searchParams }: {searchParams: Promise<Record<string, string | string[] | undefined>>}) {
  return <AccountPage mode="login" query={searchParams} />;
}
