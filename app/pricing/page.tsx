'use client'
import React from 'react'
export const dynamic = 'force-dynamic'
import { useState, useEffect } from 'react'
import { supabasePublic } from '@/lib/supabase'

const HUD  = "'Orbitron', monospace"
const BODY = "'Rajdhani', sans-serif"
type Plan = 'free' | 'pro' | 'elite'

const RANK: Record<Plan,number> = { free:0, pro:1, elite:2 }

// Prix validés : l'annuel équivaut à 10 mois facturés sur 12 (≈ 29 % d'économie).

const PLANS = [
  {
    key: 'free' as Plan, name: 'FREE', price: '0', period: 'pour toujours',
    color: '#888', featured: false, headline: 'Pour découvrir ProfityX',
    credits: 10, creditLabel: '10 crédits offerts à l’inscription',
    perks: [
      { icon: 'ti-coin',         text: '10 crédits offerts une seule fois à l’inscription' },
      { icon: 'ti-chart-candle', text: '1 crédit = 1 analyse standard de chart' },
      { icon: 'ti-calendar',     text: 'Maximum 3 analyses par jour' },
    ],
    missing: [],
  },
  {
    key: 'pro' as Plan, name: 'PRO', price: '17 500', priceYear: '150 000', period: 'par mois', periodYear: 'par an',
    color: '#00B890', featured: true, headline: 'Pour une activité régulière',
    promo: 'POPULAIRE',
    credits: 150, creditLabel: '150 crédits par mois',
    perks: [
      { icon: 'ti-coin',          text: '150 crédits renouvelés chaque mois' },
      { icon: 'ti-chart-candle',  text: '1 crédit = 1 analyse standard de chart' },
      { icon: 'ti-refresh',       text: 'Crédits d’abonnement renouvelés chaque mois' },
    ],
    missing: [],
  },
  {
    key: 'elite' as Plan, name: 'ELITE', price: '35 000', priceYear: '300 000', period: 'par mois', periodYear: 'par an',
    color: '#92671A', featured: false, headline: 'Pour les traders à fort volume',
    credits: 600, creditLabel: '600 crédits par mois',
    perks: [
      { icon: 'ti-coin',          text: '600 crédits renouvelés chaque mois' },
      { icon: 'ti-chart-candle',  text: '1 crédit = 1 analyse standard de chart' },
      { icon: 'ti-refresh',       text: 'Crédits d’abonnement renouvelés chaque mois' },
    ],
    missing: [],
  },
]

const FAQS = [
  { q: 'Combien coûte une analyse standard ?', r: 'Chaque analyse standard de graphique consomme exactement 1 crédit, quel que soit le plan.' },
  { q: 'Combien de crédits sont inclus ?', r: 'Free reçoit 10 crédits à l’inscription. Pro inclut 150 crédits par mois et Elite 600 crédits par mois.' },
  { q: 'Quelle est la limite du plan Free ?', r: 'Le plan Free est limité à 3 analyses standard par jour et à son solde de crédits disponible.' },
  { q: 'Comment fonctionne le tarif annuel ?', r: 'L’abonnement annuel coûte 150 000 FCFA pour Pro ou 300 000 FCFA pour Elite. Cela revient à 10 mois au tarif mensuel, soit environ 29 % d’économie sur 12 mois.' },
]


function useLang() {
  const [lang, setLang] = React.useState('fr')
  React.useEffect(() => { setLang(localStorage.getItem('pxLang') || 'fr') }, [])
  return lang
}

export default function PricingPage() {
  const lang = useLang()
  const [billing,     setBilling]     = useState<'monthly'|'annual'>('monthly')
  const [currentPlan, setCurrentPlan] = useState<Plan>('free')
  const [loading,     setLoading]     = useState<Plan|null>(null)
  const [token,       setToken]       = useState('')
  const [balance,     setBalance]     = useState<number|null>(null)
  const [toast,       setToast]       = useState<{msg:string;ok:boolean}|null>(null)

  useEffect(() => {
    supabasePublic.auth.getSession().then(async ({ data }) => {
      if (!data.session) return
      setToken(data.session.access_token)
      const { data: plan } = await supabasePublic.rpc('current_tier')
      if (plan) setCurrentPlan(plan as Plan)
      // Solde crédits
      const res  = await fetch('/api/credits', { headers: { Authorization: `Bearer ${data.session.access_token}` } })
      const json = await res.json()
      if (json.success) setBalance(json.balance)
    })
    const urlP = new URLSearchParams(window.location.search)
    if (urlP.get('subscription') === 'cancelled') showToast('⚠ Paiement annulé — votre plan n\'a pas changé', false)
  }, [])

  const showToast = (msg:string, ok:boolean) => {
    setToast({ msg, ok })
    setTimeout(() => setToast(null), 4500)
  }

  const handleUpgrade = async (planKey:Plan) => {
    if (planKey === 'free') return
    if (planKey === currentPlan) { showToast('Vous êtes déjà sur ce plan', false); return }
    if (!token) { window.location.href = '/login'; return }
    setLoading(planKey)
    try {
      const res  = await fetch('/api/payment/checkout', {
        method:'POST', headers:{'Content-Type':'application/json', Authorization:`Bearer ${token}`},
        body: JSON.stringify({ plan: planKey, billingCycle: billing }),
      })
      const json = await res.json()
      if (json.success && json.redirectUrl) {
        if (json.fallback) {
          showToast('💬 Redirection vers WhatsApp pour finaliser votre abonnement...', true)
          setTimeout(() => window.open(json.redirectUrl,'_blank'), 1000)
        } else {
          window.location.href = json.redirectUrl
        }
      } else {
        showToast(json.error ?? 'Erreur — réessayez', false)
      }
    } catch { showToast('Erreur réseau — réessayez', false) }
    setLoading(null)
  }

  return (
    <div style={{ minHeight:'100vh', background:'var(--bg0)', color:'var(--tx0)', fontFamily:BODY }}>
      {/* Toast */}
      {toast && (
        <div style={{ position:'fixed', top:20, left:'50%', transform:'translateX(-50%)', zIndex:999, background:toast.ok?'var(--ok)':'var(--red)', color:'#fff', fontFamily:HUD, fontSize:9, letterSpacing:1, padding:'12px 24px', borderRadius:8, boxShadow:'0 8px 24px rgba(0,0,0,0.4)', whiteSpace:'nowrap' }}>
          {toast.msg}
        </div>
      )}

      {/* Nav */}
      <nav style={{ position:'sticky', top:0, zIndex:50, background:'var(--bg1)', borderBottom:'1px solid var(--bd)', padding:'12px 24px', display:'flex', alignItems:'center', justifyContent:'space-between' }}>
        <a href="/" style={{ fontFamily:HUD, fontSize:12, color:'var(--ac)', textDecoration:'none', letterSpacing:2 }}>PROFIT<span style={{ color:'var(--ac2)' }}>YX</span></a>
        <div style={{ display:'flex', gap:12, alignItems:'center' }}>
          {balance !== null && (
            <div style={{ display:'flex', alignItems:'center', gap:6, background:'color-mix(in srgb, var(--ac) 8%, transparent)', border:'1px solid color-mix(in srgb, var(--ac) 20%, transparent)', borderRadius:6, padding:'5px 12px' }}>
              <i className="ti ti-coin" style={{ fontSize:13, color:'var(--ac)' }} />
              <span style={{ fontFamily:HUD, fontSize:9, color:'var(--ac)', fontWeight:700 }}>{balance} crédits</span>
            </div>
          )}
          <a href="/dashboard" style={{ fontFamily:HUD, fontSize:8, letterSpacing:1, color:'var(--tx2)', textDecoration:'none' }}>← Dashboard</a>
        </div>
      </nav>

      <main style={{ maxWidth:980, margin:'0 auto', padding:'2rem 1rem 4rem' }}>

        {/* Header */}
        <div style={{ textAlign:'center', marginBottom:'2.5rem' }}>
          <div style={{ fontFamily:HUD, fontSize:10, letterSpacing:3, color:'var(--ac)', marginBottom:12 }}>TARIFS & CRÉDITS</div>
          <h1 style={{ fontFamily:HUD, fontSize:28, fontWeight:900, color:'var(--tx0)', letterSpacing:1, margin:'0 0 12px' }}>
            TRADEZ AVEC L'IA.<br /><span style={{ color:'var(--ac)' }}>PAYEZ CE QUE VOUS UTILISEZ.</span>
          </h1>
          <p style={{ fontFamily:BODY, fontSize:16, color:'var(--tx2)', maxWidth:540, margin:'0 auto' }}>
            Une analyse standard de graphique consomme 1 crédit. Free reçoit 10 crédits à l’inscription (maximum 3 analyses/jour) ; Pro et Elite reçoivent leurs crédits chaque mois.
          </p>
        </div>

        {/* Comment fonctionnent les crédits */}
        <div style={{ background:'color-mix(in srgb, var(--ac) 5%, var(--bg1))', border:'1px solid color-mix(in srgb, var(--ac) 20%, transparent)', borderRadius:12, padding:'1.5rem', marginBottom:'2rem' }}>
          <div style={{ fontFamily:HUD, fontSize:10, letterSpacing:2, color:'var(--ac)', marginBottom:'1rem', textAlign:'center' }}>🪙 COMMENT FONCTIONNENT LES CRÉDITS ?</div>
          <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(200px, 1fr))', gap:16, textAlign:'center' }}>
            {[
              { icon:'ti-chart-candle', title:'1 crédit = 1 analyse standard',  desc:'Chaque analyse standard de graphique consomme 1 crédit.' },
              { icon:'ti-refresh',      title:'Recharge mensuelle',    desc:'Les plans Pro et Elite incluent un quota mensuel de crédits, renouvelé chaque mois.' },
            ].map(c => (
              <div key={c.title}>
                <i className={'ti '+c.icon} style={{ fontSize:22, color:'var(--ac)', display:'block', marginBottom:8 }} />
                <div style={{ fontFamily:HUD, fontSize:9, letterSpacing:1, color:'var(--tx0)', marginBottom:6 }}>{c.title}</div>
                <div style={{ fontFamily:BODY, fontSize:12, color:'var(--tx3)', lineHeight:1.5 }}>{c.desc}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Toggle mensuel / annuel */}
        <div style={{ display:'flex', justifyContent:'center', margin:'0 0 2rem' }}>
          <div style={{ display:'inline-flex', alignItems:'center', background:'rgba(255,255,255,0.04)', border:'1px solid rgba(255,255,255,0.1)', borderRadius:8, padding:4, gap:4 }}>
            {(['monthly','annual'] as const).map(b => (
              <button key={b} onClick={() => setBilling(b)} style={{
                fontFamily:HUD, fontSize:9, letterSpacing:2, padding:'8px 18px', borderRadius:6,
                border:'none', cursor:'pointer', transition:'all .2s',
                background: billing === b ? 'var(--ac)' : 'transparent',
                color: billing === b ? '#020408' : 'rgba(240,248,255,0.5)',
                fontWeight: billing === b ? 700 : 400,
              }}>
                {b === 'monthly'
                  ? (lang === 'en' ? 'MONTHLY' : 'MENSUEL')
                  : <span style={{ display:'flex', alignItems:'center', gap:6 }}>
                      {lang === 'en' ? 'ANNUAL' : 'ANNUEL'}
                      <span style={{ fontSize:7, background:'rgba(0,255,178,0.15)', padding:'2px 7px', borderRadius:4, color:'var(--ac)' }}>
                        {lang === 'en' ? 'SAVE 29%' : 'ÉCONOMISEZ 29 %'}
                      </span>
                    </span>
                }
              </button>
            ))}
          </div>
        </div>

        {/* Plans */}
        <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(280px,1fr))', gap:16, marginBottom:'2rem' }}>
          {PLANS.map(plan => {
            const isCurrent = plan.key === currentPlan
            const isUp      = RANK[plan.key] > RANK[currentPlan]
            const isLoading = loading === plan.key
            const c         = plan.color
            return (
              <div key={plan.key} style={{ background:'var(--bg1)', border:`1px solid ${isCurrent?c+'60':plan.featured?'color-mix(in srgb, var(--ac) 30%, transparent)':'var(--bd)'}`, borderRadius:12, padding:'1.5rem', position:'relative', overflow:'hidden', transform:plan.featured?'scale(1.02)':'none', boxShadow:plan.featured?`0 8px 30px ${c}20`:'none' }}>
                <div style={{ position:'absolute', top:0, left:0, right:0, height:2, background:`linear-gradient(90deg, transparent, ${c}, transparent)` }} />

                {plan.promo && !isCurrent && (
                  <div style={{ position:'absolute', top:14, right:14, background:c+'15', border:`1px solid ${c}35`, color:c, fontFamily:HUD, fontSize:8, letterSpacing:1, padding:'3px 10px', borderRadius:2 }}>{plan.promo}</div>
                )}
                {isCurrent && (
                  <div style={{ position:'absolute', top:14, right:14, background:c+'15', border:`1px solid ${c}35`, color:c, fontFamily:HUD, fontSize:8, letterSpacing:1, padding:'3px 10px', borderRadius:2 }}>✓ ACTUEL</div>
                )}

                {/* Nom + Prix */}
                <div style={{ fontFamily:HUD, fontSize:11, letterSpacing:2, color:c, marginBottom:6 }}>{plan.name}</div>
                <div style={{ fontFamily:BODY, fontSize:12, color:'var(--tx3)', marginBottom:12 }}>{plan.headline}</div>
                <div style={{ display:'flex', alignItems:'baseline', gap:6, marginBottom:4 }}>
                  <span style={{ fontFamily:HUD, fontSize:28, fontWeight:900, color:'var(--tx0)', lineHeight:1 }}>{billing === 'annual' && (plan as {priceYear?: string}).priceYear ? (plan as {priceYear?: string}).priceYear! : plan.price}</span>
                  <span style={{ fontFamily:BODY, fontSize:13, color:'var(--tx3)' }}>FCFA</span>
                </div>
                <div style={{ fontFamily:BODY, fontSize:12, color:'var(--tx3)', marginBottom:'1rem' }}>{billing === 'annual' && (plan as {periodYear?: string}).periodYear ? (plan as {periodYear?: string}).periodYear! : plan.period}{billing === 'annual' && plan.key !== 'free' ? ` · ${plan.key === 'pro' ? '12 500' : '25 000'} FCFA/mois équivalent` : ''}</div>

                {/* Badge crédits */}
                <div style={{ display:'inline-flex', alignItems:'center', gap:6, background:`color-mix(in srgb, ${c} 10%, transparent)`, border:`1px solid color-mix(in srgb, ${c} 25%, transparent)`, borderRadius:6, padding:'6px 12px', marginBottom:'1.25rem' }}>
                  <i className="ti ti-coin" style={{ fontSize:14, color:c }} />
                  <span style={{ fontFamily:HUD, fontSize:10, fontWeight:900, color:c }}>{plan.creditLabel}</span>
                </div>

                {/* Perks */}
                <ul style={{ listStyle:'none', padding:0, margin:'0 0 1.5rem', display:'flex', flexDirection:'column', gap:8 }}>
                  {plan.perks.map((f,i) => (
                    <li key={i} style={{ display:'flex', alignItems:'flex-start', gap:10 }}>
                      <i className={'ti '+f.icon} style={{ fontSize:15, color:c, flexShrink:0, marginTop:2 }} />
                      <span style={{ fontFamily:BODY, fontSize:13, color:'var(--tx1)', lineHeight:1.4 }}>{f.text}</span>
                    </li>
                  ))}
                  {plan.missing.slice(0,2).map((f,i) => (
                    <li key={'m'+i} style={{ display:'flex', alignItems:'flex-start', gap:10, opacity:0.4 }}>
                      <i className="ti ti-lock" style={{ fontSize:13, color:'var(--tx3)', flexShrink:0, marginTop:2 }} />
                      <span style={{ fontFamily:BODY, fontSize:12, color:'var(--tx3)', textDecoration:'line-through' }}>{f}</span>
                    </li>
                  ))}
                </ul>

                {/* CTA */}
                {plan.key === 'free' ? (
                  <div style={{ textAlign:'center', padding:'12px', fontFamily:HUD, fontSize:9, letterSpacing:2, color:isCurrent?'var(--ac)':'var(--tx3)', background:isCurrent?'color-mix(in srgb, var(--ac) 8%, transparent)':'transparent', border:'1px solid var(--bd)', borderRadius:6 }}>
                    {isCurrent ? '✓ PLAN ACTUEL' : 'PLAN GRATUIT'}
                  </div>
                ) : isCurrent ? (
                  <div style={{ textAlign:'center', padding:'12px', fontFamily:HUD, fontSize:9, letterSpacing:2, color:c, background:c+'10', border:`1px solid ${c}30`, borderRadius:6 }}>✓ PLAN ACTUEL</div>
                ) : (
                  <button onClick={() => handleUpgrade(plan.key)} disabled={!!loading || !token}
                    style={{ width:'100%', padding:'14px', borderRadius:6, cursor:isLoading?'wait':'pointer', fontFamily:HUD, fontSize:10, letterSpacing:2, fontWeight:700, background:isUp?c:'transparent', color:isUp?'#020408':c, border:isUp?'none':`1px solid ${c}50`, display:'flex', alignItems:'center', justifyContent:'center', gap:8, opacity:loading&&!isLoading?0.6:1 }}>
                    {isLoading
                      ? <><div style={{ width:14,height:14,border:'2px solid rgba(0,0,0,0.2)',borderTop:`2px solid ${isUp?'#020408':c}`,borderRadius:'50%',animation:'spin .8s linear infinite' }} />REDIRECTION...</>
                      : isUp ? `CHOISIR ${plan.name} →` : `REVENIR EN ${plan.name}`}
                  </button>
                )}
              </div>
            )
          })}
        </div>

        {/* Comparatif */}
        <div style={{ background:'var(--bg1)', border:'1px solid var(--bd)', borderRadius:12, padding:'1.5rem', marginBottom:'2rem', overflowX:'auto' }}>
          <div style={{ fontFamily:HUD, fontSize:10, letterSpacing:2, color:'var(--tx0)', marginBottom:'1.25rem', textAlign:'center' }}>TABLEAU COMPARATIF</div>
          <table style={{ width:'100%', borderCollapse:'collapse', fontFamily:BODY, fontSize:13 }}>
            <thead>
              <tr>
                {['Fonctionnalité','STARTER','PRO','ELITE'].map((h,i) => (
                  <th key={h} style={{ textAlign:i===0?'left':'center', padding:'8px 12px', fontFamily:HUD, fontSize:8, letterSpacing:1, color:i===0?'var(--tx3)':i===1?'#888':i===2?'#00B890':'#92671A', borderBottom:'1px solid var(--bd)', whiteSpace:'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                ['Crédits inclus',         '10 à l\'inscription', '150 / mois', '600 / mois'],
                ['Recharge mensuelle',      '—',        '✅',          '✅'],
                ['Analyse chart standard', '1 crédit', '1 crédit', '1 crédit'],
                ['Limite journalière',      '3 analyses/jour', '—', '—'],
              ].map((row) => (
                <tr key={row[0]} style={{ borderBottom:'1px solid var(--bd)' }}>
                  {row.map((cell, i) => (
                    <td key={i} style={{ padding:'9px 12px', color:i===0?'var(--tx2)':'var(--tx1)', textAlign:i===0?'left':'center', fontFamily:i===0?BODY:HUD, fontSize:i===0?13:10 }}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* CTA Pro */}
        <div style={{ marginBottom:'2rem', background:'linear-gradient(135deg, color-mix(in srgb, var(--ac) 8%, var(--bg1)), color-mix(in srgb, var(--ac2) 6%, var(--bg1)))', border:'1px solid color-mix(in srgb, var(--ac) 20%, transparent)', borderRadius:12, padding:'1.5rem', textAlign:'center', position:'relative', overflow:'hidden' }}>
          <div style={{ position:'absolute', top:0, left:0, right:0, height:2, background:'linear-gradient(90deg, transparent, var(--ac), var(--ac2), transparent)' }} />
          <div style={{ fontFamily:HUD, fontSize:12, color:'var(--ac)', letterSpacing:1, marginBottom:8 }}>💡 LE SAVIEZ-VOUS ?</div>
          <p style={{ fontFamily:BODY, fontSize:15, color:'var(--tx1)', lineHeight:1.7, maxWidth:560, margin:'0 auto 1.25rem' }}>
            Une analyse standard consomme 1 crédit. Pro inclut 150 crédits par mois et Elite en inclut 600, avec des limites de consommation claires.
          </p>
          <a href="#" onClick={e=>{e.preventDefault();handleUpgrade('pro')}} style={{ display:'inline-flex', alignItems:'center', gap:8, background:'var(--ac)', color:'#020408', fontFamily:HUD, fontSize:10, letterSpacing:2, fontWeight:700, padding:'13px 28px', borderRadius:6, textDecoration:'none' }}>
            <i className="ti ti-rocket" style={{ fontSize:14 }} />PASSER PRO — 150 CRÉDITS/MOIS
          </a>
        </div>

        {/* FAQ */}
        <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(280px,1fr))', gap:12 }}>
          {FAQS.map(faq => (
            <div key={faq.q} style={{ background:'var(--bg1)', border:'1px solid var(--bd)', borderRadius:8, padding:'1.1rem' }}>
              <div style={{ fontFamily:HUD, fontSize:9, letterSpacing:1, color:'var(--ac)', marginBottom:6 }}>{faq.q}</div>
              <div style={{ fontFamily:BODY, fontSize:13, color:'var(--tx2)', lineHeight:1.6 }}>{faq.r}</div>
            </div>
          ))}
        </div>
      </main>

      {/* Footer */}
      <footer style={{ borderTop:'1px solid var(--bd)', padding:'1.5rem', textAlign:'center', background:'var(--bg1)' }}>
        <div style={{ display:'flex', gap:16, justifyContent:'center', flexWrap:'wrap', marginBottom:10 }}>
          {([['/legal/cgu','CGU'],['/legal/confidentialite','Confidentialité'],['/legal/mentions','Mentions légales'],['/support','Assistance']] as [string,string][]).map(([h,l]) => (
            <a key={l} href={h} style={{ fontFamily:HUD, fontSize:8, letterSpacing:1, color:'var(--tx3)', textDecoration:'none' }}>{l}</a>
          ))}
        </div>
        <div style={{ fontFamily:BODY, fontSize:12, color:'var(--tx3)', marginBottom:4 }}>
          ✓ Sans engagement · ✓ Annulable à tout moment · ✓ Paiement sécurisé · 💬 Support WhatsApp
        </div>
        <div style={{ fontFamily:HUD, fontSize:7, letterSpacing:1, color:'var(--tx3)' }}>© 2026 MonWe Infinity LLC · EIN 38-4396094 · Le trading comporte des risques de perte en capital.</div>
      </footer>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  )
}
