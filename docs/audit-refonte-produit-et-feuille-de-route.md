# Audit produit & feuille de route de refonte

**Date :** 21 décembre 2026
**Périmètre convenu :** pilotage business **et** performance trader ; audit et plan avant toute refonte transverse.
**État de la branche :** `arena/d1fc78cf-profity` (travail en cours, non publié).

## Synthèse exécutive

ProfityX dispose déjà d’une application Next.js avec deux espaces localisés (trader et administration), plusieurs moteurs métier, une base Supabase structurée par migrations et une chaîne de facturation GeniusPay. Ce n’est donc pas un produit vide à reconstruire : la priorité est de rendre ses modules cohérents autour de sources de vérité, d’indicateurs vérifiables et de parcours de bout en bout.

Le dashboard trader actuel expose déjà plan, quota, crédits, signaux récents, statistiques de résultats, XP/streak et liens de navigation. Le cockpit admin actuel affiche déjà utilisateurs, abonnements, revenus XOF, usage d’analyses, paiements, résultats de signaux, erreurs de livraisons/webhooks et journal admin. Ces écrans constituent une base visuelle et fonctionnelle, pas encore un système complet de pilotage : certains indicateurs sont des approximations, des modules admin existent uniquement en API, et les données nécessaires au churn, à la rétention, au coût IA et au funnel d’activation ne sont pas encore collectées sous une forme exploitable.

**Recommandation :** ne pas réécrire en bloc. D’abord figer le modèle d’événements et les définitions des KPI, puis renforcer le cockpit admin et le dashboard trader, ensuite refondre les modules un par un avec des critères de validation de bout en bout.

## 1. Cartographie observée

### Espace trader

| Domaine | Entrées observées | Données / dépendances dominantes |
|---|---|---|
| Vue d’ensemble | `app/[locale]/(app)/dashboard/page.tsx` | `profiles`, `user_preferences`, `user_stats`, `signals`, `tier_allowances`, `analysis_usage`, `credit_wallets`, RPC de plan et d’usage |
| Analyse & moteur IA | `app/[locale]/analysis/page.tsx`, `app/[locale]/(app)/signals/[id]/chart/`, `app/api/analyze/route.ts`, `lib/engine/*` | pipeline image/prétraitement, prompts/outils, réservation et remboursement de crédit, signaux et journal d’usage |
| Historique & résultats | `app/[locale]/history/`, `app/[locale]/results/`, `app/api/results/*` | signaux privés/publics et outcomes |
| Journal | `app/[locale]/journal/`, `app/api/journal/route.ts` | comptes, entrées, snapshots d’équité |
| Actualités & marché | `app/[locale]/news/`, `app/api/calendar/*`, `app/api/deriv/prices/`, `app/api/news/signal/` | calendrier économique, flux de prix, signaux liés aux événements |
| Prop firm / challenge | `app/[locale]/propfirm/`, `app/challenge/`, migrations `0006_propfirm.sql` | sociétés, presets, challenges, événements et limites de risque |
| Abonnement & crédits | `app/[locale]/pricing/`, `app/[locale]/billing/checkout/`, `app/api/payment/*`, migrations `0003_billing.sql` et `0013_credit_entitlements.sql` | intentions de paiement, paiement GeniusPay, souscriptions, wallet/ledger, réservations d’analyse |
| Engagement | `app/[locale]/referral/`, `app/api/alerts/`, `app/api/push/*`, `app/api/telegram/*`, `app/api/notifications/` | referrals, watchlist/alertes, push, Telegram, livraisons |
| Compte & aide | `app/[locale]/settings/`, `app/[locale]/support/`, `app/[locale]/suspended/` | profil, préférences, sécurité, aide et statut du compte |

### Console d’administration

| Domaine | Surface visible | Capacités serveur repérées |
|---|---|---|
| Vue d’ensemble | `app/[locale]/(admin)/admin/page.tsx` | KPIs agrégés, inscriptions, revenus, activité produit, santé opérationnelle, audit |
| Utilisateurs | `admin/users/`, `admin/users/[id]/` | recherche/détail, suspension, promotion/révocation admin, crédits et abonnements selon les actions disponibles |
| Abonnements | `admin/subscriptions/` | consultation et gestion des périodes/états |
| API admin sans équivalent évident dans la navigation principale | `app/api/admin/*` | export, trésorerie, factures, crédits, signaux, diffusion, réglages système, tests email/paiement et tâches opérationnelles |
| Automatisations | `app/api/cron/*`, `vercel.json` | refill, calendrier, relances, alertes et séquences ; chaque tâche doit être reliée à un état de dernière exécution et à une alerte exploitable |

### Cerveaux / machines métier

Les principaux sous-systèmes sont l’analyse SMC (`lib/engine/` et `/api/analyze`), les données/calendrier marché (`/api/calendar`, `/api/deriv/prices`), les signaux pré-événement et outcomes, les défis prop firm, la facturation GeniusPay et le système d’engagement (push, Telegram, notifications). Les traitements planifiés sont présents côté API, mais leur supervision, leur coût et leur qualité ne sont pas encore réunis dans un registre opérationnel unique.

## 2. Ce qui est déjà présent dans le travail de la branche

- Dashboard trader serveur localisé avec plan, quota, wallet, streak/XP, win rate, signaux récents et raccourcis ; il intègre maintenant un briefing de capacité exacte Free par jour, crédits du wallet, événements économiques majeurs à 7 jours, watchlist et challenge actif.
- Nouveau cockpit admin localisé avec indicateurs, listes d’activité, distribution des plans, erreurs et actions admin récentes ; part d’abonnés actifs explicitée, revenu indiqué comme XOF uniquement et anomalies webhook limitées aux 30 derniers jours. Les statistiques de signaux sont étiquetées comme échantillon plafonné à 3 000.
- Évolution des crédits vers un wallet/ledger et des RPC de réservation/finalisation/remboursement ; crédits périodiques liés aux abonnements.
- Webhook GeniusPay ramené vers le flux canonique d’intentions de checkout ; routes Paystack, achat de packs et méthodes de paiement enregistrées désactivés ; annulation automatique refusée.
- Pages de paramètres, pricing et succès de paiement adaptées aux crédits et au renouvellement manuel.

Ces modifications sont dans le working tree et ne constituent pas une migration Supabase exécutée en production. Aucun paiement, webhook ni essai sur un projet Supabase réel n’a été effectué pendant cette vérification.

## 3. Écarts et risques à traiter

### A. KPI admin : la vue donne une direction, pas encore une position fiable

1. Le revenu 30 jours additionne les montants des paiements réussis en XOF en utilisant `amount_minor`. Les autres devises sont affichées séparément ; ce n’est pas un revenu consolidé ni du MRR normalisé. Définir les unités, remboursements, taxes et taux FX avant d’utiliser ce chiffre pour décider.
2. Le win rate est calculé à partir d’un échantillon plafonné à 3 000 signaux récents, et seulement à partir des outcomes reconnus dans le code. Il peut diverger d’un taux global, d’un taux par stratégie ou d’un taux par utilisateur.
3. Les abonnés actifs sont dérivés de la table `subscriptions`. Le tableau ne fournit pas encore les cohortes d’activation, conversion essai→payant, renouvellements, churn, rétention D7/D30, ARPU/ARPPU ni revenus récurrents fiables.
4. L’usage IA est un nombre d’enregistrements d’usage, pas un coût : aucun relevé consolidé de tokens, latence, modèle, taux d’échec, coût par analyse ou coût par utilisateur n’est exposé par le dashboard.
5. « Actualisé à l’ouverture » décrit le rendu de la page, pas le retard réel de chaque source. Les dates de dernière mise à jour/ingestion et l’état des tâches planifiées ne sont pas affichés.
6. La vue d’alertes repose sur les erreurs persistées dans les livraisons et webhooks. Elle ne prouve pas à elle seule qu’un provider, une tâche cron ou un flux externe est sain.

### B. Dashboard trader : informations encore dispersées

- Le tableau rassemble identité, crédits, quotas, résultats et liens, mais ne donne pas encore un parcours quotidien complet : prochaine action recommandée, agenda proche, watchlist, défi actif et analyse exploitable ne sont pas réunis dans un même résumé.
- Les métriques de performance doivent toujours montrer leur période, leur dénominateur et le nombre de résultats résolus ; éviter de présenter un win rate comme une promesse ou une performance statistiquement solide avec peu d’échantillons.
- Les historiques d’analyses, de signaux de marché et de trades manuels sont des objets distincts. Il faut définir leur relation avant de construire des statistiques globales.
- Les quotas Free sont maintenant journaliers en plus de la limite mensuelle, tandis que les plans payants ont des crédits. Le dashboard doit afficher séparément quota, solde, crédits consommés et période de remise à zéro, avec le même calcul que l’API d’analyse.

### C. Surfaces produit, cohérence et disponibilité

- Les routes applicatives historiques sous `app/*` coexistent avec les routes localisées sous `app/[locale]/*`. Les deux générations exposent des pages de dashboard, analyse, paramètres, pricing et résultats. Il faut choisir une route canonique et vérifier les redirections pour éviter deux comportements ou deux sources de vérité.
- La navigation admin expose surtout overview, utilisateurs et abonnements ; des capacités telles que trésorerie, factures, crédits, diffusion, réglages, exports et tâches ne semblent pas toutes intégrées à une console opérable.
- L’achat de packs, Paystack, les moyens de paiement enregistrés et l’annulation du renouvellement automatique répondent actuellement par des refus explicites. La console et le parcours public doivent assumer ces indisponibilités et ne pas promettre ces fonctions.
- Des clients Supabase dans plusieurs API utilisent des valeurs de repli de type placeholder si les variables d’environnement manquent. Auditer la configuration au démarrage et échouer clairement en environnement de production au lieu de masquer une configuration incomplète.
- La cohérence des permissions doit être vérifiée pour chaque API admin utilisant la clé service-role ; une validation de rôle existe dans les actions serveur de la nouvelle console, mais cela ne prouve pas la couverture de toutes les anciennes routes API.
- Les préférences et champs de profil doivent être alignés migration par migration (notamment `avatar_url`, `display_name`, `user_preferences`) ; éviter les colonnes legacy dans les écritures de paramètres.

### D. Positionnement stratégique

Les données internes peuvent répondre à « qui utilise quoi, qui convertit, où le produit est fragile et quels traders reviennent ». Elles ne permettent pas, sans nouvelle collecte, de conclure sur le positionnement concurrentiel, les parts de marché, le coût d’acquisition réel ou les raisons qualitatives de non-conversion. Ces volets nécessitent des données de campagnes, d’attribution et de recherche client/compétiteur, et ne doivent pas être simulés dans l’admin.

## 4. Définition proposée des deux cockpits

### Cockpit business admin — prendre des décisions produit et croissance

**North Star proposée :** traders actifs hebdomadaires ayant terminé au moins une analyse valide (WAU qualifié), accompagnée de la part qui revient la semaine suivante. À valider avant implémentation.

**Blocs prioritaires :**
1. **Croissance/funnel** : visites attribuées → inscription → profil complété → première analyse terminée → première action journal → abonnement payé ; conversion par canal et par cohorte si l’attribution est présente.
2. **Revenus** : montant encaissé, remboursements, revenus par devise/provider et période ; MRR uniquement après définition de la normalisation des périodes et devises.
3. **Rétention** : cohortes d’inscription, actifs J1/J7/J30, utilisateurs payants actifs, échéances et expirations ; churn fondé sur les changements d’état réels, pas une approximation.
4. **Produit** : analyses lancées/terminées/échouées, coûts par modèle, latences p50/p95, répartition par actif et formule, résultat de signaux avec période et échantillon.
5. **Santé machine** : succès/échecs, durée, dernière exécution et prochain run des webhooks, jobs cron, providers prix/calendrier et notifications.
6. **Ops et gouvernance** : actions admin, rapprochement checkout→paiement→abonnement→crédits, remboursements, file d’incidents et permissions.

**Filtres minimum :** période, pays/devise, plan, source d’acquisition (si instrumentée), provider et actif. Chaque chiffre doit avoir une définition cliquable, une période, une source, un instant de fraîcheur et un état de qualité.

### Dashboard trader — aider à mieux décider, pas à pousser une promesse

1. **Aujourd’hui** : solde de crédits, quota restant et reset, prochaine actualité à risque, favoris/watchlist et état du défi actif.
2. **Action principale** : démarrer une analyse ou reprendre une analyse/journal incomplet, avec coût affiché avant consommation.
3. **Activité** : analyses récentes, signaux et trades du journal bien distingués, avec statut et lien vers le détail.
4. **Performance personnelle** : période choisie, nombre de trades résolus, wins/losses/BE, résultat net et drawdown seulement si les entrées sont disponibles ; afficher « données insuffisantes » sous un seuil explicite.
5. **Progression** : objectifs observables (compléter le profil, noter un résultat, journaliser une transaction), XP/streak seulement si le calcul serveur est la source de vérité.
6. **Compte** : plan, crédits, historique de facturation, renouvellement manuel et accès paramètres/support.

## 5. Feuille de route d’exécution

### Phase 0 — Contrats de données & sécurité (préalable)

- Faire un inventaire des colonnes, RPC, RLS, triggers et routes utilisées par chaque écran, puis établir un dictionnaire KPI signé par produit/finance.
- Définir les événements versionnés : `signup_completed`, `analysis_started`, `analysis_completed`, `analysis_failed`, `journal_trade_created`, `checkout_started`, `payment_succeeded/failed/refunded`, `subscription_activated/expired`, `notification_delivered/failed`.
- Ajouter idempotence/traçabilité aux flux checkout et crédits, et vérifier le rapprochement ledger/wallet/paiement.
- Supprimer les fallbacks secrets/URL factices en production ; établir un test automatisé d’autorisation par route admin.
- Confirmer la policy des frais/provider, montants minor units par devise et remboursement avant tout KPI financier.

**Sortie :** dictionnaire de données, matrice route→rôle→table/RPC, tests de contrat et liste des fonctions réellement activées.

### Phase 1 — Instrumentation et fiabilité

- Enregistrer les événements de funnel sans duplications et sans données personnelles inutiles.
- Créer une source de vérité pour exécutions machine (job/provider, début/fin, statut, code d’erreur, tentatives, durée).
- Enregistrer modèle, tokens/coût estimé, latence et statut des appels IA ; protéger les secrets et données graphiques.
- Ajouter suivi réel de remboursements, renouvellements manuels, échéances et expirations.

**Sortie :** données de qualité, tâches observables, alertes testables et tableaux de rapprochement.

### Phase 2 — Console admin orientée décisions

- Réorganiser la navigation : Pilotage, Acquisition, Rétention, Revenus, Produit/IA, Marché, Opérations, Utilisateurs et Configuration.
- Remplacer les calculs approximatifs par des agrégats exacts ou matérialisés et paginés ; ne pas charger des milliers de signaux dans la page à chaque ouverture.
- Ajouter filtres, périodes, comparaison, export contrôlé, drill-down et badge de fraîcheur.
- Exposer une file d’incidents et un journal d’audit pour les actions sensibles.

**Critère d’acceptation :** chaque KPI financier ou produit se recalcule depuis des événements vérifiés et affiche définition, période et source.

### Phase 3 — Cockpit trader centré sur la pratique

- Composer le dashboard depuis les objets canoniques (usage/ledger, analyses, résultats de journal, calendrier, défis).
- Implémenter états vide, chargement, accès refusé, erreurs partielles et responsive ; pas de fausse donnée ni de promesse d’illimité.
- Afficher les limites et le coût avant l’action, et actualiser le solde après les mutations.
- Ajouter performance par période avec échantillon et limites méthodologiques.

**Critère d’acceptation :** chaque chiffre du dashboard est explicable par une requête/RPC et correspond à l’écran détaillé correspondant.

### Phase 4 — Refonte incrémentale des modules

Ordre recommandé : (1) analyse & qualité IA, (2) signaux/résultats, (3) journal, (4) actualités/watchlist/alertes, (5) prop firm, (6) pricing/billing, (7) referrals/engagement, (8) support/paramètres. Pour chaque module : parcours, contrat de données, sécurité/RLS, tests unitaires et intégration, mesure d’usage, plan de migration et rollback.

### Phase 5 — Positionnement et itération marché

- Ajouter attribution de campagne et consentement adaptés ; séparer conversion organique et payante.
- Compléter par entretiens utilisateurs, raisons de churn/non-conversion et comparaison concurrentielle documentée.
- Ne présenter un « positionnement marché » dans l’admin qu’avec ces données externes ; signaler sinon « non mesuré ».

## 6. Gates de livraison

- **Code :** `npm run db:bundle`, `npm run typecheck`, tests, lint sans nouvelle erreur et build.
- **Base :** migrations rejouées dans une base de test neuve, migration upgrade testée, policies RLS vérifiées avec rôles anon/authenticated/service-role.
- **Produit :** tests parcours complets Free → analyse → crédit → résultat ; payé → checkout → webhook idempotent → plan/ledger → expiration ; admin non autorisé → refus.
- **Données :** rapprochement des KPI sur échantillon connu, bornes temporelles UTC, devises et cas sans données.
- **Exploitation :** alertes/rollback/documentation ; validation sur Supabase de staging avant toute action réelle.

## 7. Validation technique réalisée pendant l’audit

`npm run verify` est passé : bundle du schéma (2 258 lignes), TypeScript, 56 tests (4 fichiers), build Next.js. ESLint n’a signalé **aucune erreur**, mais **391 avertissements** (unused vars, `any`, images/liens et règles React hooks, entre autres) ; les avertissements les plus proches des nouveaux dashboards incluent des variables inutilisées dans `app/[locale]/(app)/dashboard/page.tsx`. `git diff --check` a révélé un espace final dans `app/pricing/page.tsx`, corrigé pendant cette passe.

Ces vérifications portent sur le code local uniquement. Elles ne valident ni la configuration d’un projet Supabase réel, ni l’exécution en production de la migration 0013, ni un paiement/webhook réel.

## Décisions à confirmer avant la phase 0

1. Confirmer comme North Star le **WAU qualifié** (trader hebdomadaire avec analyse terminée) ou choisir une métrique business différente.
2. Confirmer les définitions de revenu (XOF et autres devises), remboursement et MRR pour des abonnements payés d’avance sans renouvellement automatique.
3. Confirmer le seuil minimum d’échantillon pour afficher le win rate/performance trader.
4. Décider si l’achat de packs et les moyens de paiement enregistrés doivent rester désactivés, ou entrer dans un chantier de réactivation distinct.
