import { AccountPage } from "@/components/studio/AccountPage";
export const metadata = { title: "注册" };
export const dynamic = "force-dynamic";
export default function RegisterPage({ searchParams }: {searchParams: Promise<Record<string, string | string[] | undefined>>}) {
  return <AccountPage mode="register" query={searchParams} />;
}
