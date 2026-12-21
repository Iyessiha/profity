import { getAdminClient } from "@/lib/supabase/server-admin";
import { getLocale } from "next-intl/server";
import Link from "next/link";
import styles from "./admin-dashboard.module.css";

export const metadata = { title: "Admin — ProfityX" };
export const dynamic = "force-dynamic";

const DAY = 24 * 60 * 60 * 1_000;
const tierRank: Record<string, number> = { free: 0, pro: 1, elite: 2 };
const money = (amount: number, currency = "XOF") =>
  `${Math.round(amount).toLocaleString("fr-FR")} ${currency}`;
const dateLabel = (value: string, options?: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("fr-FR", options ?? { day: "2-digit", month: "short" }).format(new Date(value));

export default async function AdminPage() {
  const [admin, locale] = await Promise.all([Promise.resolve(getAdminClient()), getLocale()]);
  const href = (path: string) => `/${locale}${path}`;
  const now = new Date();
  const nowIso = now.toISOString();
  const weekAgo = new Date(now.getTime() - 7 * DAY).toISOString();
  const monthAgo = new Date(now.getTime() - 30 * DAY).toISOString();
  const chartStart = new Date(now.getTime() - 13 * DAY);
  chartStart.setUTCHours(0, 0, 0, 0);

  const [
    profileCount,
    profiles,
    activeSubscriptions,
    recentProfiles,
    recentPayments,
    monthPayments,
    recentActions,
    recentSignals,
    recentUsage,
    deliveryFailures,
    webhookIssueCount,
    webhookIssues,
  ] = await Promise.all([
    admin.from("profiles").select("id", { count: "exact", head: true }).eq("is_admin", false),
    admin.from("profiles").select("id,is_admin,created_at").eq("is_admin", false).gte("created_at", chartStart.toISOString()),
    admin.from("subscriptions")
      .select("user_id,tier,amount_minor,currency,status,current_period_end")
      .in("status", ["active", "trialing"])
      .gt("current_period_end", nowIso),
    admin.from("profiles")
      .select("id,email,public_id,is_admin,suspended,created_at")
      .eq("is_admin", false).order("created_at", { ascending: false }).limit(7),
    admin.from("payments")
      .select("id,amount_minor,currency,status,created_at,profiles(public_id,email)")
      .order("created_at", { ascending: false }).limit(7),
    admin.from("payments")
      .select("amount_minor,currency,status")
      .eq("status", "succeeded").gte("created_at", monthAgo),
    admin.from("admin_actions")
      .select("id,action,subject_id,actor_id,created_at,details")
      .order("created_at", { ascending: false }).limit(7),
    admin.from("signals")
      .select("symbol,outcome,created_at")
      .gte("created_at", monthAgo).order("created_at", { ascending: false }).limit(3_000),
    admin.from("analysis_usage")
      .select("id", { count: "exact", head: true })
      .gte("created_at", chartStart.toISOString()),
    admin.from("message_deliveries")
      .select("id", { count: "exact", head: true }).eq("status", "failed").gte("queued_at", monthAgo),
    admin.from("webhook_events")
      .select("id", { count: "exact", head: true }).not("error", "is", null).gte("received_at", monthAgo),
    admin.from("webhook_events")
      .select("id,provider,event_type,error,received_at")
      .not("error", "is", null).gte("received_at", monthAgo)
      .order("received_at", { ascending: false }).limit(5),
  ]);

  const activeByUser = new Map<string, { tier: string; amount: number; currency: string }>();
  for (const subscription of activeSubscriptions.data ?? []) {
    if (subscription.tier !== "pro" && subscription.tier !== "elite") continue;
    const existing = activeByUser.get(subscription.user_id);
    if (!existing || (tierRank[subscription.tier] ?? 0) > (tierRank[existing.tier] ?? 0)) {
      activeByUser.set(subscription.user_id, {
        tier: subscription.tier,
        amount: Number(subscription.amount_minor ?? 0),
        currency: subscription.currency ?? "XOF",
      });
    }
  }

  const tierCounts = { free: 0, pro: 0, elite: 0 };
  for (const subscription of activeByUser.values()) {
    if (subscription.tier === "pro" || subscription.tier === "elite") tierCounts[subscription.tier]++;
  }
  const totalUsers = profileCount.count ?? 0;
  const paidUsers = activeByUser.size;
  const freeUsers = Math.max(0, totalUsers - paidUsers);
  const activePaidShare = totalUsers > 0 ? Math.round((paidUsers / totalUsers) * 100) : 0;
  const newUsers7d = (profiles.data ?? []).filter((profile) => profile.created_at >= weekAgo).length;
  const succeededByCurrency = new Map<string, number>();
  for (const payment of monthPayments.data ?? []) {
    const currency = payment.currency ?? "XOF";
    succeededByCurrency.set(currency, (succeededByCurrency.get(currency) ?? 0) + Number(payment.amount_minor ?? 0));
  }
  const xofRevenue30d = succeededByCurrency.get("XOF") ?? 0;
  const otherCurrencyRevenue = [...succeededByCurrency.entries()].filter(([currency]) => currency !== "XOF");

  const signals = recentSignals.data ?? [];
  const wins = signals.filter((signal) => ["tp1", "tp2", "tp3"].includes(signal.outcome)).length;
  const losses = signals.filter((signal) => signal.outcome === "stopped").length;
  const resolved = wins + losses;
  const winRate = resolved ? Math.round((wins / resolved) * 100) : null;
  const usageCount = recentUsage.count ?? 0;
  const symbols = new Map<string, number>();
  for (const signal of signals) symbols.set(signal.symbol, (symbols.get(signal.symbol) ?? 0) + 1);
  const topSymbols = [...symbols.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

  const days = Array.from({ length: 14 }, (_, index) => {
    const date = new Date(chartStart.getTime() + index * DAY);
    return { key: date.toISOString().slice(0, 10), label: dateLabel(date.toISOString(), { weekday: "short", day: "numeric" }), value: 0 };
  });
  const signupCounts = new Map(days.map((day) => [day.key, 0]));
  for (const profile of profiles.data ?? []) {
    if (!profile.is_admin && profile.created_at >= chartStart.toISOString()) {
      const key = profile.created_at.slice(0, 10);
      if (signupCounts.has(key)) signupCounts.set(key, (signupCounts.get(key) ?? 0) + 1);
    }
  }
  for (const day of days) day.value = signupCounts.get(day.key) ?? 0;
  const maxSignups = Math.max(1, ...days.map((day) => day.value));

  const queryErrors = [
    profileCount.error && "profils",
    profiles.error && "inscriptions",
    activeSubscriptions.error && "abonnements",
    recentProfiles.error && "nouveaux comptes",
    recentPayments.error && "paiements récents",
    monthPayments.error && "revenus",
    recentActions.error && "journal admin",
    recentSignals.error && "signaux",
    recentUsage.error && "utilisation IA",
    deliveryFailures.error && "notifications",
    webhookIssueCount.error && "compteur webhooks",
    webhookIssues.error && "détails webhooks",
  ].filter(Boolean) as string[];

  const kpis = [
    { label: "Utilisateurs", value: totalUsers.toLocaleString("fr-FR"), hint: `+${newUsers7d} cette semaine`, tone: "blue", icon: "◈" },
    { label: "Abonnés payants actifs", value: paidUsers.toLocaleString("fr-FR"), hint: `${activePaidShare}% des comptes · ${tierCounts.pro} Pro · ${tierCounts.elite} Elite`, tone: "green", icon: "◇" },
    { label: "Paiements réussis · 30 j", value: money(xofRevenue30d), hint: "XOF uniquement · autres devises séparées", tone: "gold", icon: "₣" },
    { label: "Analyses IA · 14 j", value: usageCount.toLocaleString("fr-FR"), hint: "Selon le journal d’usage", tone: "cyan", icon: "✦" },
  ];

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <div className={styles.eyebrow}>PROFITYX / CONSOLE DE PILOTAGE</div>
          <h1>Vue d’ensemble</h1>
          <p>{new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(now)}</p>
        </div>
        <div className={styles.headerActions}>
          <span className={styles.live}><span /> Actualisé à l’ouverture</span>
          <Link href={href("/admin/users")} className={styles.primaryAction}>Gérer les utilisateurs <span>↗</span></Link>
        </div>
      </header>

      {queryErrors.length > 0 && (
        <div className={styles.warning} role="status">
          <strong>Vue partielle :</strong> certaines données n’ont pas pu être chargées ({queryErrors.join(", ")}). Vérifiez les migrations Supabase et les permissions service-role.
        </div>
      )}

      <section className={styles.kpiGrid} aria-label="Indicateurs clés">
        {kpis.map((kpi) => (
          <article key={kpi.label} className={`${styles.kpi} ${styles[kpi.tone]}`}>
            <div className={styles.kpiTop}><span>{kpi.label}</span><span className={styles.kpiIcon}>{kpi.icon}</span></div>
            <strong>{kpi.value}</strong>
            <small>{kpi.hint}</small>
          </article>
        ))}
      </section>

      <section className={styles.mainGrid}>
        <article className={styles.panel}>
          <div className={styles.panelHeading}>
            <div><div className={styles.eyebrow}>ACQUISITION</div><h2>Nouveaux comptes</h2></div>
            <span className={styles.headingNote}>14 derniers jours</span>
          </div>
          <div className={styles.chart} role="img" aria-label="Inscriptions par jour sur les quatorze derniers jours">
            {days.map((day) => (
              <div className={styles.chartColumn} key={day.key} title={`${day.label} : ${day.value} inscription${day.value === 1 ? "" : "s"}`}>
                <span className={styles.barValue}>{day.value || ""}</span>
                <div className={styles.barTrack}><i style={{ height: `${Math.max(day.value ? 9 : 2, (day.value / maxSignups) * 100)}%` }} /></div>
                <span className={styles.barLabel}>{day.label}</span>
              </div>
            ))}
          </div>
          <div className={styles.chartFootnote}>Le graphique reflète les inscriptions reçues par cette vue récente.</div>
        </article>

        <article className={styles.panel}>
          <div className={styles.panelHeading}>
            <div><div className={styles.eyebrow}>ABONNEMENTS ACTIFS</div><h2>Répartition des plans</h2></div>
            <Link href={href("/admin/subscriptions")} className={styles.textLink}>Détails ↗</Link>
          </div>
          <div className={styles.planBar} aria-label="Répartition des abonnés">
            <i className={styles.proBar} style={{ width: `${paidUsers ? (tierCounts.pro / paidUsers) * 100 : 0}%` }} />
            <i className={styles.eliteBar} style={{ width: `${paidUsers ? (tierCounts.elite / paidUsers) * 100 : 0}%` }} />
          </div>
          <div className={styles.planRows}>
            <PlanRow label="Free" value={freeUsers} color="muted" total={totalUsers} />
            <PlanRow label="Pro" value={tierCounts.pro} color="green" total={totalUsers} />
            <PlanRow label="Elite" value={tierCounts.elite} color="gold" total={totalUsers} />
          </div>
          <div className={styles.panelFoot}>{paidUsers} compte{paidUsers === 1 ? "" : "s"} avec un abonnement en cours</div>
        </article>
      </section>

      <section className={styles.activityGrid}>
        <article className={styles.panel}>
          <div className={styles.panelHeading}>
            <div><div className={styles.eyebrow}>COMPTES</div><h2>Derniers inscrits</h2></div>
            <Link href={href("/admin/users")} className={styles.textLink}>Tous les comptes ↗</Link>
          </div>
          <div className={styles.list}>
            {(recentProfiles.data ?? []).length ? (recentProfiles.data ?? []).map((profile) => (
              <Link key={profile.id} href={href(`/admin/users/${profile.id}`)} className={styles.listRow}>
                <span className={styles.avatar}>{(profile.public_id ?? profile.email ?? "?").slice(0, 1).toUpperCase()}</span>
                <span className={styles.identity}><strong>@{profile.public_id ?? "—"}</strong><small>{profile.email ?? "Email inconnu"}</small></span>
                <span className={styles.rowMeta}>
                  {profile.is_admin ? <Badge tone="blue">ADMIN</Badge> : profile.suspended ? <Badge tone="red">SUSPENDU</Badge> : <Badge tone="green">ACTIF</Badge>}
                  <small>{dateLabel(profile.created_at)}</small>
                </span>
              </Link>
            )) : <EmptyState text="Aucun compte à afficher." />}
          </div>
        </article>

        <article className={styles.panel}>
          <div className={styles.panelHeading}>
            <div><div className={styles.eyebrow}>FACTURATION</div><h2>Paiements récents</h2></div>
            <Link href={href("/admin/subscriptions")} className={styles.textLink}>Abonnements ↗</Link>
          </div>
          <div className={styles.list}>
            {(recentPayments.data ?? []).length ? (recentPayments.data ?? []).map((payment) => {
              const payer = payment.profiles as { public_id?: string; email?: string } | null;
              return <div key={payment.id} className={styles.listRow}>
                <span className={`${styles.paymentDot} ${payment.status === "succeeded" ? styles.dotGood : payment.status === "failed" ? styles.dotBad : ""}`} />
                <span className={styles.identity}><strong>@{payer?.public_id ?? "Compte"}</strong><small>{dateLabel(payment.created_at, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</small></span>
                <span className={styles.rowMeta}><strong>{money(Number(payment.amount_minor ?? 0), payment.currency ?? "XOF")}</strong><Badge tone={payment.status === "succeeded" ? "green" : payment.status === "failed" ? "red" : "muted"}>{payment.status}</Badge></span>
              </div>;
            }) : <EmptyState text="Aucun paiement enregistré." />}
          </div>
          {otherCurrencyRevenue.length > 0 && <p className={styles.panelFoot}>Autres devises : {otherCurrencyRevenue.map(([currency, amount]) => money(amount, currency)).join(" · ")}</p>}
        </article>

        <article className={styles.panel}>
          <div className={styles.panelHeading}>
            <div><div className={styles.eyebrow}>PERFORMANCE PRODUIT</div><h2>Signaux · échantillon 30 j</h2></div>
            <Link href={href("/results")} className={styles.textLink}>Track record ↗</Link>
          </div>
          <div className={styles.signalStats}>
            <div><strong>{signals.length.toLocaleString("fr-FR")}</strong><small>signaux observés (max. 3 000)</small></div>
            <div><strong>{winRate === null ? "—" : `${winRate}%`}</strong><small>win rate résolu · échantillon</small></div>
            <div><strong>{signals.filter((signal) => signal.outcome === "pending").length}</strong><small>en attente</small></div>
          </div>
          <div className={styles.divider} />
          <div className={styles.eyebrow}>ACTIFS LES PLUS ANALYSÉS</div>
          {topSymbols.length ? <div className={styles.symbolList}>{topSymbols.map(([symbol, count]) => <span key={symbol}><b>{symbol}</b><small>{count}</small></span>)}</div> : <EmptyState text="Les symboles apparaîtront après les premières analyses." />}
        </article>

        <article className={styles.panel}>
          <div className={styles.panelHeading}>
            <div><div className={styles.eyebrow}>SANTÉ OPÉRATIONNELLE</div><h2>Alertes à traiter</h2></div>
          </div>
          <div className={styles.healthList}>
            <HealthRow label="Livraisons échouées · 30 j" value={deliveryFailures.count ?? 0} bad={(deliveryFailures.count ?? 0) > 0} />
            <HealthRow label="Webhooks en erreur" value={webhookIssueCount.count ?? 0} bad={(webhookIssueCount.count ?? 0) > 0} />
            <HealthRow label="Analyses IA suivies · 14 j" value={usageCount} bad={false} />
          </div>
          {(webhookIssues.data ?? []).length > 0 && <div className={styles.webhookList}>{(webhookIssues.data ?? []).slice(0, 3).map((item) => <div key={item.id}><strong>{item.provider} · {item.event_type}</strong><small>{item.error}</small></div>)}</div>}
          <p className={styles.panelFoot}>Les alertes reflètent les erreurs persistées en base et nécessitent une vérification côté service concerné.</p>
        </article>

        <article className={styles.panel}>
          <div className={styles.panelHeading}>
            <div><div className={styles.eyebrow}>AUDIT</div><h2>Actions administrateur</h2></div>
          </div>
          <div className={styles.list}>
            {(recentActions.data ?? []).length ? (recentActions.data ?? []).map((action) => <div key={action.id} className={styles.auditRow}>
              <span className={styles.auditMark}>↳</span><span className={styles.identity}><strong>{action.action.replaceAll("_", " ")}</strong><small>Cible · {action.subject_id?.slice(0, 8) ?? "—"} · Admin {action.actor_id.slice(0, 8)}</small></span><small className={styles.auditDate}>{dateLabel(action.created_at, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</small>
            </div>) : <EmptyState text="Aucune action récente enregistrée." />}
          </div>
        </article>
      </section>

      <section className={styles.footerActions} aria-label="Actions rapides">
        <Link href={href("/admin/users")}>◈ <span>Utilisateurs</span><b>Gérer et rechercher les comptes</b></Link>
        <Link href={href("/admin/subscriptions")}>◇ <span>Abonnements</span><b>Suivre statuts et échéances</b></Link>
        <Link href={href("/results")}>✦ <span>Track record</span><b>Résultats publics des signaux</b></Link>
      </section>
    </div>
  );
}

function PlanRow({ label, value, color, total }: { label: string; value: number; color: string; total: number }) {
  return <div className={styles.planRow}><span><i className={`${styles.legend} ${styles[color]}`} />{label}</span><strong>{value.toLocaleString("fr-FR")}</strong><small>{total ? Math.round(value / total * 100) : 0}%</small></div>;
}
function Badge({ children, tone }: { children: React.ReactNode; tone: string }) { return <span className={`${styles.badge} ${styles[`badge_${tone}`]}`}>{children}</span>; }
function EmptyState({ text }: { text: string }) { return <p className={styles.empty}>{text}</p>; }
function HealthRow({ label, value, bad }: { label: string; value: number; bad: boolean }) { return <div className={styles.healthRow}><span className={`${styles.healthLight} ${bad ? styles.healthBad : styles.healthGood}`} /><span>{label}</span><strong>{value}</strong></div>; }
