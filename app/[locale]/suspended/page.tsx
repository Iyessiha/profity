import Link from "next/link";
import { getLocale } from "next-intl/server";

export const metadata = { title: "Compte suspendu — ProfityX" };

export default async function SuspendedPage() {
  const locale = await getLocale();
  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24, background: "#020408", color: "#dbe7ef", fontFamily: "Arial, sans-serif" }}>
      <section style={{ width: "min(100%, 440px)", padding: 32, border: "1px solid rgba(255,104,115,.22)", borderRadius: 18, background: "#0b111b", textAlign: "center" }}>
        <div style={{ color: "#ff6873", fontSize: 12, fontWeight: 700, letterSpacing: ".18em" }}>ACCÈS SUSPENDU</div>
        <h1 style={{ margin: "14px 0 10px", fontSize: 25 }}>Votre compte est temporairement suspendu</h1>
        <p style={{ margin: "0 0 24px", color: "#91a2b0", fontSize: 14, lineHeight: 1.6 }}>
          L’accès à votre espace ProfityX a été désactivé par l’équipe d’administration. Contactez le support si vous pensez qu’il s’agit d’une erreur.
        </p>
        <Link href={`/${locale}/support`} style={{ display: "inline-block", padding: "10px 16px", border: "1px solid rgba(0,230,163,.3)", borderRadius: 9, color: "#00e6a3", fontSize: 13, textDecoration: "none" }}>
          Contacter le support
        </Link>
      </section>
    </main>
  );
}
