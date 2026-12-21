import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { AdminNav } from "./admin-nav";
import styles from "./admin-layout.module.css";

const BG = "#020408";
const BODY = "'Source Sans 3 Variable', sans-serif";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    const locale = await getLocale();
    redirect(`/${locale}/login`);
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("is_admin, display_name, public_id, suspended")
    .eq("id", user.id)
    .single();

  if (profile?.suspended) {
    await supabase.auth.signOut();
    const locale = await getLocale();
    redirect(`/${locale}/suspended`);
  }

  if (!profile?.is_admin) {
    const locale = await getLocale();
    redirect(`/${locale}/dashboard`);
  }

  const locale = await getLocale();
  const displayName = profile.display_name ?? profile.public_id ?? "Admin";

  return (
    <>
      <div className={styles.shell} style={{ minHeight: "100vh", background: BG, fontFamily: BODY }}>
        <AdminNav
          locale={locale}
          displayName={displayName}
          publicId={profile.public_id ?? ""}
        />
        <main className={styles.main}>{children}</main>
      </div>
    </>
  );
}
