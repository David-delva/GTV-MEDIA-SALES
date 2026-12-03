import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppShell } from '../components/ui/AppShell';
import { useAuthStore } from '../store/authStore';
import {
  quoteWorkflowApi, downloadQuotePdf,
  type QuoteWorkflowDto, type QuotePipelineMetrics,
  type QuoteActivityDto, type QuoteFollowUpDto, type CommercialUserDto, type QuoteVersionDto, type CommercialTargetDto, type QuoteMessageDto,
} from '../services/api';

const STAGES = [
  { id: 'SOUMISE', title: 'Nouveaux prospects', statuses: ['SOUMISE', 'ACCUSE_RECU'] },
  { id: 'QUALIFICATION', title: 'Qualification', statuses: ['EN_QUALIFICATION', 'EN_ATTENTE_CLIENT'] },
  { id: 'QUOTE', title: 'Devis', statuses: ['DEVIS_EN_PREPARATION', 'DEVIS_ENVOYE'] },
  { id: 'NEGOTIATION', title: 'Négociation', statuses: ['AJUSTEMENT_DEMANDE', 'NEGOCIATION'] },
  { id: 'CLOSED', title: 'Décision', statuses: ['ACCEPTE', 'REFUSE', 'EXPIRE', 'CLOS'] },
] as const;

const STATUS_LABELS: Record<string, string> = {
  SOUMISE: 'Nouveau', ACCUSE_RECU: 'Accusé réception',
  EN_QUALIFICATION: 'Qualification', EN_ATTENTE_CLIENT: 'Attente client',
  DEVIS_EN_PREPARATION: 'Devis en préparation', DEVIS_ENVOYE: 'Devis envoyé',
  AJUSTEMENT_DEMANDE: 'Ajustement demandé', NEGOCIATION: 'Négociation',
  ACCEPTE: 'Gagné', REFUSE: 'Perdu', EXPIRE: 'Expiré', CLOS: 'Clôturé',
};
const NEXT: Record<string, string[]> = {
  SOUMISE: ['ACCUSE_RECU', 'EN_QUALIFICATION', 'CLOS'],
  ACCUSE_RECU: ['EN_QUALIFICATION', 'CLOS'],
  EN_QUALIFICATION: ['EN_ATTENTE_CLIENT', 'DEVIS_EN_PREPARATION', 'CLOS'],
  EN_ATTENTE_CLIENT: ['EN_QUALIFICATION', 'DEVIS_EN_PREPARATION', 'CLOS'],
  DEVIS_EN_PREPARATION: ['DEVIS_ENVOYE', 'CLOS'],
  DEVIS_ENVOYE: ['AJUSTEMENT_DEMANDE', 'NEGOCIATION', 'ACCEPTE', 'REFUSE', 'EXPIRE'],
  AJUSTEMENT_DEMANDE: ['DEVIS_EN_PREPARATION', 'NEGOCIATION', 'CLOS'],
  NEGOCIATION: ['DEVIS_EN_PREPARATION', 'ACCEPTE', 'REFUSE', 'EXPIRE'],
  ACCEPTE: ['CLOS'], REFUSE: ['CLOS'], EXPIRE: ['CLOS'], CLOS: [],
};
const money = (value: number, currency = 'XAF') =>
  `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(value)} ${currency}`;
const dateLabel = (value: string | null) => value
  ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(new Date(value))
  : 'Date non renseignée';

export function CommercialPipelinePage() {
  const user = useAuthStore((state) => state.user);
  const [items, setItems] = useState<QuoteWorkflowDto[]>([]);
  const [metrics, setMetrics] = useState<QuotePipelineMetrics | null>(null);
  const [users, setUsers] = useState<CommercialUserDto[]>([]);
  const [followUps, setFollowUps] = useState<QuoteFollowUpDto[]>([]);
  const [quoteVersions, setQuoteVersions] = useState<QuoteVersionDto[]>([]);
  const [targets, setTargets] = useState<CommercialTargetDto[]>([]);
  const [targetMonth, setTargetMonth] = useState(new Date().toISOString().slice(0, 7) + '-01');
  const [targetDrafts, setTargetDrafts] = useState<Record<string, { targetWonCount: number; targetAmountHT: number }>>({});
  const [discounts, setDiscounts] = useState<number[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [activities, setActivities] = useState<QuoteActivityDto[]>([]);
  const [messages, setMessages] = useState<QuoteMessageDto[]>([]);
  const [messageDraft, setMessageDraft] = useState('');
  const [note, setNote] = useState('');
  const [followUpNote, setFollowUpNote] = useState('Relancer le client au sujet de sa demande.');
  const [followUpDate, setFollowUpDate] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isAdmin = user?.role === 'ADMIN';
  const selectedItem = items.find((item) => item.reference === selected) ?? null;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [{ data }, followUpResult, targetResult] = await Promise.all([
        quoteWorkflowApi.list(search),
        quoteWorkflowApi.followUps(),
        quoteWorkflowApi.targets(targetMonth),
      ]);
      setItems(data.items);
      setMetrics(data.metrics);
      setFollowUps(followUpResult.data);
      setTargets(targetResult.data);
      setTargetDrafts(Object.fromEntries(targetResult.data.map((target) => [target.userId, { targetWonCount: target.targetWonCount, targetAmountHT: target.targetAmountHT }])));
      if (selected && !data.items.some((item) => item.reference === selected)) setSelected(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de charger le pipeline commercial.');
    } finally { setLoading(false); }
  }, [search, selected, targetMonth]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (isAdmin) quoteWorkflowApi.users().then(({ data }) => setUsers(data)).catch(() => setUsers([]));
  }, [isAdmin]);

  useEffect(() => {
    if (!selected) { setActivities([]); setMessages([]); return; }
    Promise.all([quoteWorkflowApi.activities(selected), quoteWorkflowApi.quoteVersions(selected), quoteWorkflowApi.messages(selected)])
      .then(([activityResult, versionResult, messageResult]) => { setActivities(activityResult.data); setQuoteVersions(versionResult.data); setMessages(messageResult.data); })
      .catch((err) => setError(err instanceof Error ? err.message : 'Impossible de charger l’historique.'));
    const item = items.find((entry) => entry.reference === selected);
    setDiscounts(item?.plan.map(() => 0) ?? []);
  }, [selected, items]);

  const perform = async (key: string, action: () => Promise<unknown>, message: string) => {
    setBusy(key); setError(null); setNotice(null);
    try { await action(); setNotice(message); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Action impossible.'); }
    finally { setBusy(null); }
  };

  const handleStatus = (item: QuoteWorkflowDto, status: string) =>
    perform(item.reference, () => quoteWorkflowApi.updateStatus(item.reference, status), 'Étape commerciale mise à jour.');

  const handleCreateQuote = (item: QuoteWorkflowDto, selectedDiscounts: number[] = []) =>
    perform(item.reference, () => quoteWorkflowApi.createQuote(item.reference, {
      discounts: selectedDiscounts, validityDays: 30,
      conditions: 'Offre valable pendant la durée indiquée. Diffusion sous réserve de disponibilité et de validation contractuelle.',
    }), 'Devis créé. Téléchargez le PDF puis soumettez-le à validation.');

  const handleDownload = async (id: string) => {
    setBusy(id); setError(null);
    try { await downloadQuotePdf(id); setNotice('Le téléchargement du devis PDF a été lancé.'); }
    catch (err) { setError(err instanceof Error ? err.message : 'Téléchargement impossible.'); }
    finally { setBusy(null); }
  };

  const addNote = async () => {
    if (!selected || !note.trim()) return;
    await perform('note', () => quoteWorkflowApi.addActivity(selected, note.trim()), 'Note ajoutée à l’historique.');
    setNote('');
    const [{ data }, versions] = await Promise.all([quoteWorkflowApi.activities(selected), quoteWorkflowApi.quoteVersions(selected)]);
    setActivities(data);
    setQuoteVersions(versions.data);
  };

  const addFollowUp = async () => {
    if (!selected || !followUpDate || !followUpNote.trim()) return;
    await perform('follow-up', () => quoteWorkflowApi.createFollowUp(
      selected, new Date(followUpDate).toISOString(), followUpNote.trim()
    ), 'Relance planifiée.');
  };


  const sendCommercialMessage = async () => {
    if (!selected || !messageDraft.trim()) return;
    setBusy('commercial-message'); setError(null); setNotice(null);
    try {
      await quoteWorkflowApi.sendMessage(selected, messageDraft.trim());
      const { data } = await quoteWorkflowApi.messages(selected);
      setMessages(data);
      setMessageDraft('');
      setNotice('Réponse envoyée à l’annonceur. Un e-mail de notification a été mis en file.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible d’envoyer la réponse.');
    } finally { setBusy(null); }
  };

  const boardCount = useMemo(() => STAGES.map((stage) => ({
    ...stage, items: items.filter((item) => (stage.statuses as readonly string[]).includes(item.status)),
  })), [items]);

  return (
    <AppShell eyebrow="Espace commercial" title="Pipeline commercial">
      <main className="mx-auto max-w-[1600px] space-y-5 px-5 py-6 lg:px-8">
        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
          <Metric label="Demandes actives" value={metrics?.total ?? 0} />
          <Metric label="Non attribuées" value={metrics?.unassigned ?? 0} />
          <Metric label="Réponses en retard" value={metrics?.overdueResponses ?? 0} warning />
          <Metric label="Relances en retard" value={metrics?.overdueFollowUps ?? 0} warning />
          <Metric label="Devis en cours" value={metrics?.activeQuotes ?? 0} />
          <Metric label="Affaires gagnées" value={metrics?.won ?? 0} />
        </section>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="flex-1 text-xs font-bold uppercase tracking-wide text-slate-500">
            Rechercher une opportunité
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Référence, annonceur, contact, e-mail…" className="form-control mt-1.5 normal-case" />
          </label>
          <button type="button" onClick={() => void load()} disabled={loading} className="h-11 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
            Actualiser
          </button>
        </div>

        {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
        {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}

        {loading ? <div className="surface-card p-12 text-center text-sm text-slate-500">Chargement du pipeline…</div> : (
          <div className="grid gap-4 xl:grid-cols-5">
            {boardCount.map((stage) => (
              <section key={stage.id} className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                <div className="mb-3 flex items-center justify-between gap-2 px-1">
                  <h2 className="text-sm font-bold text-slate-800">{stage.title}</h2>
                  <span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold text-slate-500">{stage.items.length}</span>
                </div>
                <div className="space-y-3">
                  {stage.items.map((item) => (
                    <article key={item.id} className={`rounded-lg border bg-white p-3 shadow-sm ${selected === item.reference ? 'border-[#0055B8] ring-1 ring-[#0055B8]/15' : 'border-slate-200'}`}>
                      <button type="button" onClick={() => setSelected(item.reference)} className="block w-full text-left">
                        <p className="font-mono text-[10px] font-bold text-[#0055B8]">{item.reference}</p>
                        <h3 className="mt-1 line-clamp-2 text-sm font-bold text-slate-800">{item.companyName}</h3>
                        <p className="mt-1 text-xs text-slate-500">{item.fullName}</p>
                        <p className="mt-2 text-[11px] text-slate-400">{dateLabel(item.submittedAt)}</p>
                      </button>
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {item.responseOverdue && <span className="rounded bg-red-50 px-2 py-1 text-[10px] font-bold text-red-700">SLA dépassé</span>}
                        {item.followUpOverdue && <span className="rounded bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-700">Relance due</span>}
                        {item.latestQuote && <span className="rounded bg-blue-50 px-2 py-1 text-[10px] font-semibold text-blue-700">{item.latestQuote.number ?? 'Devis'} · V{item.latestQuote.version}</span>}
                      </div>
                      {item.assigneeName ? <p className="mt-2 truncate text-[11px] text-slate-500">Responsable : {item.assigneeName}</p> : (
                        <button type="button" disabled={busy === item.reference} onClick={() => void perform(item.reference, () => quoteWorkflowApi.assign(item.reference, user!.id), 'Demande prise en charge.')} className="mt-2 text-[11px] font-bold text-[#0055B8] hover:underline">
                          Prendre en charge
                        </button>
                      )}
                      <label className="mt-2 block text-[10px] font-bold uppercase tracking-wide text-slate-400">
                        Étape
                        <select value={item.status} disabled={busy === item.reference} onChange={(event) => void handleStatus(item, event.target.value)} className="form-control mt-1 !min-h-[34px] !py-1 text-xs font-semibold normal-case">
                          <option value={item.status}>{STATUS_LABELS[item.status] ?? item.status}</option>
                          {(NEXT[item.status] ?? []).map((next) => <option key={next} value={next}>{STATUS_LABELS[next] ?? next}</option>)}
                        </select>
                      </label>
                      {item.latestQuote ? (
                        <div className="mt-2 space-y-1">
                          <button type="button" disabled={busy === item.latestQuote.id} onClick={() => void handleDownload(item.latestQuote!.id)} className="w-full rounded-md border border-slate-200 px-2 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50">Télécharger PDF</button>
                          {isAdmin && item.latestQuote.status === 'DRAFT' && <button type="button" disabled={busy === item.latestQuote.id} onClick={() => void perform(item.latestQuote!.id, () => quoteWorkflowApi.approveQuote(item.latestQuote!.id), 'Devis approuvé par la direction.')} className="w-full rounded-md bg-[#0055B8] px-2 py-1.5 text-[11px] font-bold text-white">Approuver le devis</button>}
                          {item.latestQuote.status === 'APPROVED' && <button type="button" disabled={busy === item.latestQuote.id} onClick={() => void perform(item.latestQuote!.id, () => quoteWorkflowApi.sendQuote(item.latestQuote!.id), 'Devis marqué comme transmis.')} className="w-full rounded-md bg-emerald-600 px-2 py-1.5 text-[11px] font-bold text-white">Marquer transmis</button>}
                          <p className="text-center text-[10px] text-slate-500">{money(item.latestQuote.totalTTC, item.latestQuote.currency)} TTC · {item.latestQuote.status}</p>
                        </div>
                      ) : ['EN_QUALIFICATION','DEVIS_EN_PREPARATION'].includes(item.status) && (
                        <button type="button" disabled={busy === item.reference} onClick={() => void handleCreateQuote(item)} className="mt-2 w-full rounded-md bg-[#0055B8] px-2 py-2 text-[11px] font-bold text-white">Générer un devis</button>
                      )}
                    </article>
                  ))}
                  {stage.items.length === 0 && <p className="rounded-lg border border-dashed border-slate-200 bg-white/60 p-4 text-center text-xs text-slate-400">Aucune opportunité</p>}
                </div>
              </section>
            ))}
          </div>
        )}


        <section className="surface-card p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-800">Objectifs commerciaux</h2>
              <p className="mt-1 text-xs text-slate-500">Suivi des affaires gagnées et du chiffre d’affaires HT accepté sur le mois.</p>
            </div>
            <input type="date" value={targetMonth} onChange={(event) => {
              const value = event.target.value;
              if (value) setTargetMonth(value.slice(0, 7) + '-01');
            }} className="form-control !min-h-[36px] !w-auto text-xs" />
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {targets.map((target) => {
              const draft = targetDrafts[target.userId] ?? { targetWonCount: target.targetWonCount, targetAmountHT: target.targetAmountHT };
              const countPct = target.targetWonCount > 0 ? Math.min(100, target.wonCount / target.targetWonCount * 100) : 0;
              const amountPct = target.targetAmountHT > 0 ? Math.min(100, target.wonAmountHT / target.targetAmountHT * 100) : 0;
              return (
                <article key={target.userId} className="rounded-lg border border-slate-200 p-4">
                  <h3 className="text-sm font-bold text-slate-800">{target.name}</h3>
                  <div className="mt-3 flex justify-between text-xs"><span className="text-slate-500">Affaires gagnées</span><b>{target.wonCount} / {target.targetWonCount || '—'}</b></div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${countPct}%` }} /></div>
                  <div className="mt-3 flex justify-between text-xs"><span className="text-slate-500">Montant HT accepté</span><b>{money(target.wonAmountHT)}</b></div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-[#0055B8]" style={{ width: `${amountPct}%` }} /></div>
                  <p className="mt-2 text-[10px] text-slate-400">Objectif : {money(target.targetAmountHT)}</p>
                  {isAdmin && (
                    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3">
                      <label className="text-[10px] font-bold text-slate-500">Affaires ciblées
                        <input type="number" min="0" value={draft.targetWonCount} onChange={(event) => setTargetDrafts((current) => ({ ...current, [target.userId]: { ...draft, targetWonCount: Number(event.target.value) } }))} className="form-control mt-1 !min-h-[34px] text-xs" />
                      </label>
                      <label className="text-[10px] font-bold text-slate-500">Montant HT cible
                        <input type="number" min="0" value={draft.targetAmountHT} onChange={(event) => setTargetDrafts((current) => ({ ...current, [target.userId]: { ...draft, targetAmountHT: Number(event.target.value) } }))} className="form-control mt-1 !min-h-[34px] text-xs" />
                      </label>
                      <button type="button" disabled={busy === `target-${target.userId}`} onClick={() => void perform(`target-${target.userId}`, () => quoteWorkflowApi.setTarget(target.userId, { monthStart: targetMonth, ...draft }), 'Objectifs commerciaux enregistrés.')} className="col-span-2 rounded-md border border-[#0055B8] px-3 py-2 text-xs font-bold text-[#0055B8]">Enregistrer les objectifs</button>
                    </div>
                  )}
                </article>
              );
            })}
            {targets.length === 0 && <p className="text-xs text-slate-400">Aucun objectif commercial disponible pour cette période.</p>}
          </div>
        </section>

        <section className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
          <div className="surface-card p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-800">Relances à effectuer</h2>
                <p className="mt-1 text-xs text-slate-500">Rappels manuels et alertes automatiques pour les demandes sans première réponse après 24 h.</p>
              </div>
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600">{followUps.length}</span>
            </div>
            <div className="mt-4 divide-y divide-slate-100">
              {followUps.slice(0, 8).map((task) => (
                <div key={task.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-800">{task.companyName} · {task.reference}</p>
                    <p className="mt-1 text-xs text-slate-500">{task.note}</p>
                    <p className="mt-1 text-[10px] text-slate-400">Échéance : {dateLabel(task.dueAt)} {task.automatic ? '· Automatique' : ''}</p>
                  </div>
                  <button type="button" disabled={busy === task.id} onClick={() => void perform(task.id, () => quoteWorkflowApi.completeFollowUp(task.id), 'Relance terminée.')} className="rounded-md border border-slate-200 px-3 py-2 text-[11px] font-bold text-slate-600 hover:bg-slate-50">Terminer</button>
                </div>
              ))}
              {followUps.length === 0 && <p className="py-6 text-center text-xs text-slate-400">Aucune relance en attente.</p>}
            </div>
          </div>

          <aside className="surface-card p-4 sm:p-5">
            <h2 className="text-sm font-bold text-slate-800">Fiche opportunité</h2>
            {!selectedItem ? <p className="mt-4 text-sm text-slate-400">Sélectionnez une carte du pipeline pour consulter son historique et programmer une relance.</p> : (
              <>
                <p className="mt-3 font-mono text-xs font-bold text-[#0055B8]">{selectedItem.reference}</p>
                <h3 className="mt-1 text-base font-bold text-slate-900">{selectedItem.companyName}</h3>
                <p className="mt-1 text-xs text-slate-500">{selectedItem.fullName} · {selectedItem.email}</p>
                <p className="mt-1 text-xs text-slate-500">{selectedItem.phone ?? 'Téléphone non renseigné'} · {selectedItem.city ?? 'Ville non renseignée'}</p>
                {isAdmin && (
                  <label className="mt-4 block text-xs font-bold text-slate-600">
                    Responsable commercial
                    <select value={selectedItem.assignedTo ?? ''} onChange={(event) => event.target.value && void perform('assign-selected', () => quoteWorkflowApi.assign(selectedItem.reference, event.target.value), 'Responsable attribué.')} className="form-control mt-1.5">
                      <option value="">Non attribué</option>
                      {users.map((person) => <option key={person.id} value={person.id}>{person.name} · {person.role}</option>)}
                    </select>
                  </label>
                )}
                {selectedItem.plan.length > 0 && (
                  <div className="mt-4 border-t border-slate-100 pt-4">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">Lignes du plan média et remises</h4>
                    <div className="mt-2 space-y-2">
                      {selectedItem.plan.map((line, index) => (
                        <div key={`${line.formatId}-${index}`} className="flex items-center justify-between gap-2 rounded-md bg-slate-50 p-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-slate-700">{line.formatLabel}</p>
                            <p className="text-[10px] text-slate-400">{line.quantity} passage(s) · {money(line.grossTotal, line.currency)} · remise max {line.discountMaxPct ?? 0}%</p>
                          </div>
                          <label className="w-20 shrink-0 text-[10px] font-bold text-slate-500">Remise %
                            <input type="number" min="0" max={line.discountMaxPct ?? 0} step="0.5" value={discounts[index] ?? 0} onChange={(event) => setDiscounts((current) => current.map((value, position) => position === index ? Number(event.target.value) : value))} className="form-control mt-1 !min-h-[32px] text-xs" />
                          </label>
                        </div>
                      ))}
                    </div>
                    {['EN_QUALIFICATION','DEVIS_EN_PREPARATION','AJUSTEMENT_DEMANDE','NEGOCIATION'].includes(selectedItem.status) && (
                      <button type="button" disabled={busy === selectedItem.reference} onClick={() => void handleCreateQuote(selectedItem, discounts)} className="mt-3 w-full rounded-md bg-[#0055B8] px-3 py-2 text-xs font-bold text-white">Créer une version de devis PDF</button>
                    )}
                  </div>
                )}
                <div className="mt-4 border-t border-slate-100 pt-4">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">Historique des versions de devis</h4>
                  <div className="mt-2 space-y-2">
                    {quoteVersions.map((version) => (
                      <div key={version.id} className="flex items-center justify-between gap-2 rounded-md border border-slate-100 p-2">
                        <div>
                          <p className="text-xs font-semibold text-slate-700">{version.number ?? 'Devis'} · V{version.version}</p>
                          <p className="text-[10px] text-slate-400">{version.status} · {dateLabel(version.createdAt)} · {money(version.totalTTC, version.currency)} TTC</p>
                        </div>
                        <button type="button" onClick={() => void handleDownload(version.id)} className="text-[10px] font-bold text-[#0055B8] hover:underline">PDF</button>
                      </div>
                    ))}
                    {quoteVersions.length === 0 && <p className="text-xs text-slate-400">Aucune version de devis créée.</p>}
                  </div>
                </div>
                <div className="mt-4 border-t border-slate-100 pt-4">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">Historique commercial</h4>
                  <div className="mt-3 max-h-52 space-y-3 overflow-y-auto">
                    {activities.map((activity) => (
                      <div key={activity.id} className="border-l-2 border-slate-200 pl-3">
                        <p className="text-xs font-semibold text-slate-700">{activity.note ?? STATUS_LABELS[activity.toStatus ?? ''] ?? activity.type}</p>
                        <p className="mt-0.5 text-[10px] text-slate-400">{activity.actorName ?? 'Système'} · {dateLabel(activity.createdAt)}</p>
                      </div>
                    ))}
                    {activities.length === 0 && <p className="text-xs text-slate-400">Aucune activité enregistrée.</p>}
                  </div>
                  <div className="mt-3 flex gap-2">
                    <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} placeholder="Ajouter une note d’appel ou de réunion…" className="form-control min-w-0 flex-1 !min-h-[38px] text-xs" />
                    <button type="button" disabled={!note.trim() || busy === 'note'} onClick={() => void addNote()} className="rounded-md bg-[#0055B8] px-3 text-xs font-bold text-white disabled:opacity-50">Ajouter</button>
                  </div>
                </div>

                <div className="mt-4 border-t border-slate-100 pt-4">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">Messages avec l’annonceur</h4>
                  <div className="mt-3 max-h-64 space-y-2 overflow-y-auto rounded-lg bg-slate-50 p-3">
                    {messages.map((message) => (
                      <div key={message.id} className={`rounded-lg p-3 ${message.authorType === 'SALES' ? 'ml-5 bg-blue-50' : 'mr-5 bg-white'}`}>
                        <div className="flex items-center justify-between gap-2">
                          <strong className="text-[11px] text-slate-700">{message.authorType === 'SALES' ? 'GTV Media Sales' : 'Annonceur'}</strong>
                          <time className="text-[10px] text-slate-400">{dateLabel(message.createdAt)}</time>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-slate-600">{message.body}</p>
                      </div>
                    ))}
                    {messages.length === 0 && <p className="py-4 text-center text-xs text-slate-400">Aucun échange avec l’annonceur pour le moment.</p>}
                  </div>
                  <textarea
                    value={messageDraft}
                    onChange={(event) => setMessageDraft(event.target.value)}
                    rows={3}
                    maxLength={4000}
                    placeholder="Rédiger une réponse à l’annonceur…"
                    className="form-control mt-3 text-xs"
                  />
                  <button type="button" disabled={!messageDraft.trim() || busy === 'commercial-message'} onClick={() => void sendCommercialMessage()} className="mt-2 w-full rounded-md bg-[#0055B8] px-3 py-2 text-xs font-bold text-white disabled:opacity-50">
                    {busy === 'commercial-message' ? 'Envoi…' : 'Envoyer une réponse'}
                  </button>
                </div>
                <div className="mt-4 border-t border-slate-100 pt-4">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">Programmer une relance</h4>
                  <input type="datetime-local" value={followUpDate} onChange={(event) => setFollowUpDate(event.target.value)} className="form-control mt-2 text-xs" />
                  <textarea value={followUpNote} onChange={(event) => setFollowUpNote(event.target.value)} rows={2} className="form-control mt-2 text-xs" />
                  <button type="button" disabled={!followUpDate || !followUpNote.trim() || busy === 'follow-up'} onClick={() => void addFollowUp()} className="mt-2 w-full rounded-md border border-[#0055B8] px-3 py-2 text-xs font-bold text-[#0055B8] hover:bg-blue-50">Enregistrer la relance</button>
                </div>
              </>
            )}
          </aside>
        </section>
      </main>
    </AppShell>
  );
}

function Metric({ label, value, warning = false }: { label: string; value: number; warning?: boolean }) {
  return (
    <div className="surface-card p-4">
      <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">{label}</p>
      <p className={`mt-2 text-2xl font-bold tabular-nums ${warning && value > 0 ? 'text-red-600' : 'text-slate-900'}`}>{value}</p>
    </div>
  );
}
