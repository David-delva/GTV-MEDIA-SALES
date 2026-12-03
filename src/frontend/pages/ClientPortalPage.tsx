import React, { useEffect, useState } from 'react';
import { VisitorShell } from '../components/ui/AppShell';
import {
  clientPortalApi, downloadProtectedPdf,
  type ClientPortalCampaignDto, type ClientPortalDocumentDto, type ClientPortalInvoiceDto,
  type ClientPortalMessageDto, type ClientPortalQuoteDto, type ClientPortalRequestDto,
} from '../services/api';

type PortalTab = 'quotes' | 'campaigns' | 'invoices' | 'documents' | 'messages';

export function ClientPortalPage() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [token, setToken] = useState('');
  const [activeTab, setActiveTab] = useState<PortalTab>('quotes');
  const [profile, setProfile] = useState<{ email: string; contacts: Array<Record<string, string | null>> } | null>(null);
  const [quotes, setQuotes] = useState<ClientPortalQuoteDto[]>([]);
  const [requests, setRequests] = useState<ClientPortalRequestDto[]>([]);
  const [campaigns, setCampaigns] = useState<ClientPortalCampaignDto[]>([]);
  const [invoices, setInvoices] = useState<ClientPortalInvoiceDto[]>([]);
  const [documents, setDocuments] = useState<ClientPortalDocumentDto[]>([]);
  const [messages, setMessages] = useState<ClientPortalMessageDto[]>([]);
  const [requestId, setRequestId] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initial = params.get('email');
    if (initial) setEmail(initial);
  }, []);

  const startLogin = async (event: React.FormEvent) => {
    event.preventDefault(); setLoading(true); setError(null); setNotice(null);
    try {
      const result = await clientPortalApi.startAuth(email.trim());
      setChallengeId(result.data.challengeId);
      setNotice(result.data.message + ' Consultez votre boîte mail.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Impossible de demander un code de connexion.');
    } finally { setLoading(false); }
  };

  const loadPortal = async (session: string) => {
    setLoading(true);
    try {
      const results = await Promise.all([
        clientPortalApi.me(session), clientPortalApi.quotes(session), clientPortalApi.requests(session),
        clientPortalApi.campaigns(session), clientPortalApi.invoices(session), clientPortalApi.documents(session), clientPortalApi.messages(session),
      ]);
      setProfile(results[0].data);
      setQuotes(results[1].data);
      setRequests(results[2].data);
      setCampaigns(results[3].data);
      setInvoices(results[4].data);
      setDocuments(results[5].data);
      setMessages(results[6].data);
      setRequestId((current) => current || results[2].data[0]?.id || '');
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Impossible de charger votre espace annonceur.');
    } finally { setLoading(false); }
  };

  const verifyLogin = async (event: React.FormEvent) => {
    event.preventDefault(); if (!challengeId) return;
    setLoading(true); setError(null); setNotice(null);
    try {
      const result = await clientPortalApi.verifyAuth(challengeId, code.trim());
      setToken(result.data.token);
      await loadPortal(result.data.token);
      setNotice('Connexion établie. Votre session expire dans ' + result.data.expiresInDays + ' jours.');
      window.history.replaceState({}, '', window.location.pathname);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Code invalide ou expiré.');
    } finally { setLoading(false); }
  };

  const sendMessage = async (event: React.FormEvent) => {
    event.preventDefault(); if (!token || !requestId || !message.trim()) return;
    setLoading(true); setError(null); setNotice(null);
    try {
      await clientPortalApi.sendMessage(token, requestId, message.trim());
      setMessage('');
      const result = await clientPortalApi.messages(token);
      setMessages(result.data);
      setNotice('Votre message a été transmis à l’équipe commerciale.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Envoi du message impossible.');
    } finally { setLoading(false); }
  };

  const download = async (path: string, name: string) => {
    try { await downloadProtectedPdf(path, name, token); }
    catch (e) { setError(e instanceof Error ? e.message : 'Téléchargement impossible.'); }
  };

  const logout = () => {
    if (token) void clientPortalApi.logout(token).catch(() => undefined);
    setToken(''); setProfile(null); setQuotes([]); setRequests([]); setCampaigns([]); setInvoices([]);
    setDocuments([]); setMessages([]); setChallengeId(''); setCode('');
    setNotice('Vous êtes déconnecté de votre espace annonceur.');
  };

  const tabs: Array<{ id: PortalTab; label: string; count: number }> = [
    { id: 'quotes', label: 'Devis', count: quotes.length },
    { id: 'campaigns', label: 'Campagnes', count: campaigns.length },
    { id: 'invoices', label: 'Factures et paiements', count: invoices.length },
    { id: 'documents', label: 'Documents', count: documents.length },
    { id: 'messages', label: 'Messages', count: messages.length },
  ];

  return (
    <VisitorShell>
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="mb-7 max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#009A44]">Espace annonceur sécurisé</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-900">Votre espace client</h1>
          <p className="mt-3 text-sm leading-6 text-slate-600">Retrouvez vos propositions commerciales, campagnes, factures, paiements et échanges avec Gabon Télévision.</p>
        </div>
        {error && <p role="alert" className="mb-4 rounded-xl border border-red-100 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {notice && <p role="status" className="mb-4 rounded-xl border border-emerald-100 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

        {!token ? (
          <section className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
            <div className="mb-5"><h2 className="text-xl font-bold text-slate-900">Connexion par e-mail</h2><p className="mt-1 text-sm text-slate-500">Un code à usage unique sera envoyé à l’adresse e-mail associée à votre dossier annonceur.</p></div>
            {!challengeId ? (
              <form onSubmit={startLogin} className="space-y-4">
                <label className="block text-xs font-semibold text-slate-600">Adresse e-mail professionnelle
                  <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="form-control mt-2" placeholder="nom@entreprise.com" />
                </label>
                <button type="submit" disabled={loading} className="w-full rounded-lg bg-[#0055B8] px-4 py-3 text-sm font-bold text-white disabled:opacity-50">{loading ? 'Envoi…' : 'Recevoir mon code'}</button>
              </form>
            ) : (
              <form onSubmit={verifyLogin} className="space-y-4">
                <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Code demandé pour <strong>{email}</strong>. Il expire après 10 minutes.</p>
                <label className="block text-xs font-semibold text-slate-600">Code à 6 chiffres
                  <input inputMode="numeric" autoComplete="one-time-code" required maxLength={6} pattern="[0-9]{6}" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} className="form-control mt-2 text-center text-xl tracking-[0.35em]" placeholder="000000" />
                </label>
                <button type="submit" disabled={loading || code.length !== 6} className="w-full rounded-lg bg-[#0055B8] px-4 py-3 text-sm font-bold text-white disabled:opacity-50">{loading ? 'Vérification…' : 'Ouvrir mon espace'}</button>
                <button type="button" onClick={() => { setChallengeId(''); setCode(''); }} className="w-full py-2 text-xs font-semibold text-slate-500 hover:text-[#0055B8]">Changer d’adresse ou demander un nouveau code</button>
              </form>
            )}
            <p className="mt-5 text-[11px] leading-5 text-slate-400">Réservé aux adresses e-mail déjà associées à un annonceur dans les dossiers GTV Media Sales.</p>
          </section>
        ) : (
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
              <div><p className="text-xs font-bold uppercase tracking-wide text-[#009A44]">Session authentifiée</p><h2 className="mt-1 font-bold text-slate-900">{profile?.contacts[0]?.company_name ?? 'Annonceur'}</h2><p className="text-xs text-slate-500">{profile?.email ?? email}</p></div>
              <button type="button" onClick={logout} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">Se déconnecter</button>
            </div>
            <div className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1">
              {tabs.map((tab) => <button key={tab.id} type="button" onClick={() => setActiveTab(tab.id)} className={'shrink-0 rounded-lg px-3 py-2.5 text-xs font-bold ' + (activeTab === tab.id ? 'bg-[#0055B8] text-white' : 'text-slate-500 hover:bg-slate-50')}>{tab.label} <span className="ml-1 opacity-70">{tab.count}</span></button>)}
            </div>
            {loading ? <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">Chargement de votre espace…</div> : (
              <>
                {activeTab === 'quotes' && <section className="grid gap-3">{quotes.length === 0 ? <Empty text="Aucun devis n’est encore associé à votre adresse e-mail." /> : quotes.map((q) => (
                  <article key={q.id} className="rounded-xl border border-slate-200 bg-white p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase text-[#0055B8]">{q.quote_number} · version {q.version}</p><h3 className="mt-1 font-bold text-slate-900">{q.objective || 'Proposition commerciale'}</h3><p className="mt-1 text-xs text-slate-500">Demande {q.reference} · Validité : {q.valid_until || 'non précisée'}</p></div><span className="rounded-full bg-slate-100 px-3 py-1 text-[10px] font-bold">{q.status}</span></div>
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><strong className="text-lg text-slate-900">{money(q.total_ttc, q.currency)} TTC</strong><button type="button" onClick={() => void download('/client-portal/quotes/' + q.id + '/pdf', 'devis-' + q.quote_number + '.pdf')} className="rounded-lg border border-[#0055B8]/20 px-3 py-2 text-xs font-bold text-[#0055B8]">Télécharger le devis PDF</button></div>
                  </article>
                ))}</section>}

                {activeTab === 'campaigns' && <section className="grid gap-3">{campaigns.length === 0 ? <Empty text="Aucune campagne issue d’un devis accepté." /> : campaigns.map((c) => (
                  <article key={c.id} className="rounded-xl border border-slate-200 bg-white p-5">
                    <div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-bold text-slate-900">{c.title}</h3><p className="mt-1 text-xs text-slate-500">{c.start_date || 'Date à définir'} – {c.end_date || 'Date à définir'}</p></div><span className="rounded-full bg-slate-100 px-3 py-1 text-[10px] font-bold">{c.status}</span></div>
                    <div className="mt-4 grid gap-3 sm:grid-cols-3"><Mini label="Diffusions" value={c.actual_insertions + ' / ' + c.planned_insertions} /><Mini label="Budget prévu HT" value={money(c.planned_budget_ht, 'XAF')} /><Mini label="Budget facturé HT" value={money(c.billed_budget_ht, 'XAF')} /></div>
                    {c.status === 'COMPLETED' && <button type="button" onClick={() => void download('/client-portal/campaigns/' + c.id + '/report.pdf', 'rapport-' + c.id + '.pdf')} className="mt-4 rounded-lg border border-[#0055B8]/20 px-3 py-2 text-xs font-bold text-[#0055B8]">Télécharger le rapport de diffusion</button>}
                  </article>
                ))}</section>}

                {activeTab === 'invoices' && <section className="grid gap-3">{invoices.length === 0 ? <Empty text="Aucune facture n’est disponible." /> : invoices.map((i) => (
                  <article key={i.id} className="rounded-xl border border-slate-200 bg-white p-5">
                    <div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-bold text-slate-900">{i.invoice_number}</h3><p className="mt-1 text-xs text-slate-500">Demande {i.reference} · échéance {i.due_date || 'non définie'}</p></div><span className="rounded-full bg-slate-100 px-3 py-1 text-[10px] font-bold">{i.status}</span></div>
                    <div className="mt-4 grid gap-3 sm:grid-cols-3"><Mini label="Montant TTC" value={money(i.amount_ttc, 'XAF')} /><Mini label="Payé" value={money(i.paid_amount, 'XAF')} /><Mini label="Solde" value={money(i.balance, 'XAF')} /></div>
                    {i.payments?.length > 0 && <div className="mt-4 border-t border-slate-100 pt-3"><p className="mb-2 text-xs font-bold text-slate-700">Historique des paiements</p>{i.payments.map((p) => <p key={p.id} className="py-1 text-xs text-slate-500">{new Date(p.paidAt).toLocaleDateString('fr-FR')} · {money(Number(p.amount), 'XAF')} · {p.method} {p.reference ? '· ' + p.reference : ''}</p>)}</div>}
                  </article>
                ))}</section>}

                {activeTab === 'documents' && <section className="rounded-xl border border-slate-200 bg-white p-5">{documents.length === 0 ? <Empty text="Aucun document téléchargeable n’est associé à votre dossier." /> : <div className="divide-y divide-slate-100">{documents.map((d) => (
                  <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-semibold text-slate-800">{d.kind} · {d.reference}</p><p className="mt-1 text-xs text-slate-400">Version {d.version} · {new Date(d.created_at).toLocaleDateString('fr-FR')} · {Math.round(d.size_bytes / 1024)} Ko</p></div><button type="button" onClick={() => void download(d.downloadUrl, 'document-' + d.id)} className="rounded-lg border border-[#0055B8]/20 px-3 py-2 text-xs font-bold text-[#0055B8]">Télécharger</button></div>
                ))}</div>}</section>}

                {activeTab === 'messages' && <section className="grid gap-4 lg:grid-cols-[1fr_360px]">
                  <article className="rounded-xl border border-slate-200 bg-white p-5"><h3 className="font-bold text-slate-900">Échanges avec l’équipe commerciale</h3>{messages.length === 0 ? <Empty text="Aucun message. Utilisez le formulaire pour contacter votre interlocuteur." /> : <div className="mt-4 max-h-[440px] space-y-3 overflow-y-auto">{messages.map((m) => (
                    <div key={m.id} className="rounded-lg bg-slate-50 p-3"><div className="flex justify-between gap-2"><strong className="text-xs text-slate-700">{m.author_type === 'PROSPECT' ? 'Vous' : 'GTV Media Sales'}</strong><time className="text-[10px] text-slate-400">{new Date(m.created_at).toLocaleString('fr-FR')}</time></div><p className="mt-2 whitespace-pre-wrap text-sm leading-5 text-slate-600">{m.body}</p></div>
                  ))}</div>}</article>
                  <form onSubmit={sendMessage} className="rounded-xl border border-slate-200 bg-white p-5"><h3 className="font-bold text-slate-900">Envoyer un message</h3><label className="mt-4 block text-xs font-semibold text-slate-600">Dossier concerné<select required value={requestId} onChange={(e) => setRequestId(e.target.value)} className="form-control mt-2"><option value="">Choisir un dossier</option>{requests.map((request) => <option key={request.id} value={request.id}>{request.reference} · {request.objective || request.status}</option>)}</select></label><label className="mt-4 block text-xs font-semibold text-slate-600">Votre message<textarea required rows={5} maxLength={4000} value={message} onChange={(e) => setMessage(e.target.value)} className="form-control mt-2" placeholder="Votre demande…" /></label><button type="submit" disabled={loading || !requestId || !message.trim()} className="mt-4 w-full rounded-lg bg-[#0055B8] px-4 py-3 text-sm font-bold text-white disabled:opacity-50">Envoyer le message</button></form>
                </section>}
              </>
            )}
          </section>
        )}
      </main>
    </VisitorShell>
  );
}

function Empty({ text }: { text: string }) { return <div className="rounded-xl bg-slate-50 px-5 py-8 text-center text-sm text-slate-500">{text}</div>; }
function Mini({ label, value }: { label: string; value: string }) { return <div className="rounded-lg bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase text-slate-400">{label}</p><p className="mt-1 break-words text-sm font-bold text-slate-800">{value}</p></div>; }
function money(value: number, currency: string) { return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(value) + ' ' + currency; }
