import React, { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AppShell } from '../components/ui/AppShell';
import {
  inventoryApi,
  visitorApi,
  type InventoryReferenceDataDto,
  type InventoryReservationDto,
  type InventorySlotDto,
  type VisitorInboxItem,
} from '../services/api';
import { useAuthStore } from '../store/authStore';

const inputClass = 'form-control';
const buttonClass = 'rounded-lg bg-[#0055B8] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#003F8C] disabled:cursor-wait disabled:opacity-50';
const secondaryButtonClass = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50';

export function InventoryPage() {
  const user = useAuthStore((state) => state.user);
  const isAdmin = user?.role === 'ADMIN';
  const today = localDate();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(addDays(today, 30));
  const [references, setReferences] = useState<InventoryReferenceDataDto | null>(null);
  const [slots, setSlots] = useState<InventorySlotDto[]>([]);
  const [reservations, setReservations] = useState<InventoryReservationDto[]>([]);
  const [requests, setRequests] = useState<VisitorInboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [rateCardLineId, setRateCardLineId] = useState('');
  const [programId, setProgramId] = useState('');
  const [slotId, setSlotId] = useState('');
  const [serviceDate, setServiceDate] = useState(today);
  const [startTime, setStartTime] = useState('18:00');
  const [endTime, setEndTime] = useState('18:30');
  const [capacity, setCapacity] = useState('1');
  const [notes, setNotes] = useState('');

  const [reservationSlotId, setReservationSlotId] = useState('');
  const [reservationReference, setReservationReference] = useState('');
  const [reservationQuantity, setReservationQuantity] = useState('1');
  const [reservationNotes, setReservationNotes] = useState('');
  const [capacityEdits, setCapacityEdits] = useState<Record<string, string>>({});

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const [referenceResponse, slotResponse, reservationResponse, requestResponse] = await Promise.all([
        inventoryApi.referenceData(),
        inventoryApi.slots(from, to),
        inventoryApi.reservations(),
        visitorApi.inbox(),
      ]);
      setReferences(referenceResponse.data);
      setSlots(slotResponse.data);
      setReservations(reservationResponse.data);
      setRequests(requestResponse.data);
      setRateCardLineId((current) => current || referenceResponse.data.rateLines[0]?.id || '');
      setReservationReference((current) => current || requestResponse.data.find((item) =>
        !['REFUSE', 'EXPIRE', 'CLOS'].includes(item.status)
      )?.reference || '');
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Impossible de charger l’inventaire publicitaire.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [from, to]);

  useEffect(() => { void loadData(); }, [loadData]);

  const selectedLine = references?.rateLines.find((line) => line.id === rateCardLineId);
  const programOptions = useMemo(() => (references?.programs ?? []).filter((program) =>
    !selectedLine?.supportId || program.supportId === selectedLine.supportId
  ), [references, selectedLine]);
  const scheduleOptions = useMemo(() => (references?.slots ?? []).filter((item) => item.programId === programId && item.startTime && item.endTime), [references, programId]);
  const selectedReservationSlot = slots.find((item) => item.id === reservationSlotId);
  const reservableRequests = requests.filter((item) => !['REFUSE', 'EXPIRE', 'CLOS'].includes(item.status));
  const openSlots = slots.filter((item) => item.status === 'OPEN');
  const availableUnits = openSlots.reduce((sum, item) => sum + item.availableUnits, 0);
  const reservedUnits = slots.reduce((sum, item) => sum + item.reservedUnits, 0);

  const createSlot = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await inventoryApi.createSlot({
        rateCardLineId,
        programId: programId || null,
        slotId: slotId || null,
        serviceDate,
        startTime,
        endTime,
        capacity: Number(capacity),
        notes: notes.trim() || null,
      });
      setNotes('');
      setCapacity('1');
      setSlotId('');
      setNotice('Créneau ajouté à l’inventaire. Il est maintenant visible pour les réservations commerciales.');
      await loadData(true);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'La création du créneau a échoué.');
    } finally {
      setSaving(false);
    }
  };

  const updateSlot = async (slot: InventorySlotDto, status: 'OPEN' | 'CLOSED') => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const nextCapacity = Number(capacityEdits[slot.id] ?? String(slot.capacity));
      await inventoryApi.updateSlot(slot.id, { capacity: nextCapacity, status, notes: slot.notes });
      setNotice(status === 'OPEN' ? 'Créneau rouvert.' : 'Créneau fermé aux nouvelles réservations.');
      await loadData(true);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'La modification du créneau a échoué.');
    } finally {
      setSaving(false);
    }
  };

  const createReservation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedReservationSlot) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await inventoryApi.createReservation(selectedReservationSlot.id, {
        reference: reservationReference,
        quantity: Number(reservationQuantity),
        notes: reservationNotes.trim() || null,
      });
      setNotice(`Réservation temporaire créée pour ${reservationReference}. Elle expire dans 48 heures si elle n’est pas confirmée.`);
      setReservationSlotId('');
      setReservationNotes('');
      await loadData(true);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'La réservation n’a pas pu être créée.');
    } finally {
      setSaving(false);
    }
  };

  const updateReservation = async (reservation: InventoryReservationDto, status: 'CONFIRMED' | 'RELEASED') => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await inventoryApi.updateReservation(reservation.id, status);
      setNotice(status === 'CONFIRMED' ? 'Réservation confirmée.' : 'Capacité libérée.');
      await loadData(true);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'La modification de la réservation a échoué.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell eyebrow="Commercialisation · Planification" title="Inventaire publicitaire">
      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-5 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm text-slate-500">Planifiez les capacités par ligne tarifaire, date et plage horaire. Les réservations sont liées à une demande commerciale.</p>
            <p className="mt-1 text-xs text-slate-400">Les créneaux fermés ne peuvent pas recevoir de nouvelles réservations.</p>
          </div>
          <button type="button" onClick={() => void loadData()} disabled={loading} className={secondaryButtonClass}>Actualiser</button>
        </div>

        {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
        {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}

        <section className="grid gap-3 sm:grid-cols-3">
          <Metric label="Créneaux ouverts" value={String(openSlots.length)} hint={`${slots.length} créneau(x) sur la période`} />
          <Metric label="Unités disponibles" value={String(availableUnits)} hint="Capacité ouverte moins réservations actives" />
          <Metric label="Unités réservées" value={String(reservedUnits)} hint="Réservations confirmées et maintiens non expirés" />
        </section>

        {isAdmin && (
          <section className="surface-card p-5 sm:p-6">
            <div className="mb-5">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#009A44]">Administration de la capacité</p>
              <h2 className="mt-1 text-lg font-bold text-slate-900">Créer un créneau publicitaire</h2>
              <p className="mt-1 text-sm text-slate-500">Le tarif est repris d’une ligne publiée et valide à la date de diffusion.</p>
            </div>
            {references && references.rateLines.length === 0 ? (
              <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">Aucune ligne tarifaire active n’est disponible. Publiez d’abord une grille contenant les offres à programmer.</p>
            ) : (
              <form onSubmit={createSlot} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-xs font-semibold text-slate-600 sm:col-span-2">
                  Offre tarifaire
                  <select required value={rateCardLineId} onChange={(event) => { setRateCardLineId(event.target.value); setProgramId(''); setSlotId(''); }} className={inputClass + ' mt-2'}>
                    {(references?.rateLines ?? []).map((line) => (
                      <option key={line.id} value={line.id}>{line.supportLabel} · {line.formatLabel} · {line.daypart} · {line.rateCardName}</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-600">
                  Émission (facultatif)
                  <select value={programId} onChange={(event) => { setProgramId(event.target.value); setSlotId(''); }} className={inputClass + ' mt-2'}>
                    <option value="">Sans émission associée</option>
                    {programOptions.map((program) => <option key={program.id} value={program.id}>{program.label} · {program.supportLabel}</option>)}
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-600">
                  Plage récurrente (facultatif)
                  <select value={slotId} disabled={!programId} onChange={(event) => {
                    const nextId = event.target.value;
                    setSlotId(nextId);
                    const chosen = scheduleOptions.find((item) => item.id === nextId);
                    if (chosen?.startTime) setStartTime(chosen.startTime);
                    if (chosen?.endTime) setEndTime(chosen.endTime);
                  }} className={inputClass + ' mt-2'}>
                    <option value="">Saisie manuelle</option>
                    {scheduleOptions.map((item) => <option key={item.id} value={item.id}>{item.daypart} · {item.startTime ?? '--:--'}–{item.endTime ?? '--:--'}</option>)}
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-600">
                  Date de diffusion
                  <input required type="date" min={today} value={serviceDate} onChange={(event) => setServiceDate(event.target.value)} className={inputClass + ' mt-2'} />
                </label>
                <label className="text-xs font-semibold text-slate-600">
                  Début
                  <input required type="time" value={startTime} onChange={(event) => { setSlotId(''); setStartTime(event.target.value); }} className={inputClass + ' mt-2'} />
                </label>
                <label className="text-xs font-semibold text-slate-600">
                  Fin
                  <input required type="time" value={endTime} onChange={(event) => { setSlotId(''); setEndTime(event.target.value); }} className={inputClass + ' mt-2'} />
                </label>
                <label className="text-xs font-semibold text-slate-600">
                  Capacité (unités)
                  <input required type="number" min="1" max="10000" value={capacity} onChange={(event) => setCapacity(event.target.value)} className={inputClass + ' mt-2'} />
                </label>
                <label className="text-xs font-semibold text-slate-600 sm:col-span-2">
                  Note interne
                  <input maxLength={500} value={notes} onChange={(event) => setNotes(event.target.value)} className={inputClass + ' mt-2'} placeholder="Ex. inventaire garanti sous réserve de programmation" />
                </label>
                <div className="flex items-end">
                  <button type="submit" disabled={saving || !rateCardLineId} className={buttonClass + ' w-full'}>{saving ? 'Enregistrement…' : 'Ajouter à l’inventaire'}</button>
                </div>
              </form>
            )}
          </section>
        )}

        <section className="surface-card p-5 sm:p-6">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Disponibilités programmées</h2>
              <p className="mt-1 text-xs text-slate-500">Les unités disponibles sont recalculées côté serveur à chaque réservation.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <label className="text-xs font-semibold text-slate-500">Du <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className={inputClass + ' mt-1'} /></label>
              <label className="text-xs font-semibold text-slate-500">Au <input type="date" min={from} value={to} onChange={(event) => setTo(event.target.value)} className={inputClass + ' mt-1'} /></label>
            </div>
          </div>
          {loading ? <Loading text="Chargement de l’inventaire…" /> : slots.length === 0 ? (
            <Empty text="Aucun créneau pour cette période. L’administrateur peut en créer à partir d’une ligne tarifaire active." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead className="border-b border-slate-100 text-[11px] uppercase tracking-wide text-slate-400">
                  <tr><th className="pb-3 pr-3">Date / horaire</th><th className="pb-3 pr-3">Support / offre</th><th className="pb-3 pr-3">Tarif indicatif</th><th className="pb-3 pr-3">Capacité</th><th className="pb-3 pr-3">Disponibilité</th><th className="pb-3 pr-3">État</th><th className="pb-3">Action</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {slots.map((item) => (
                    <tr key={item.id} className="align-middle">
                      <td className="py-3 pr-3"><strong className="block text-slate-800">{formatDate(item.serviceDate)}</strong><span className="text-xs text-slate-500">{item.startTime}–{item.endTime}{item.programLabel ? ` · ${item.programLabel}` : ''}</span></td>
                      <td className="py-3 pr-3"><strong className="block text-slate-800">{item.supportLabel}</strong><span className="text-xs text-slate-500">{item.formatLabel} · {item.daypart}</span></td>
                      <td className="py-3 pr-3 text-xs font-semibold text-slate-700">{formatMoney(item.grossPrice, item.currency)}<span className="block font-normal text-slate-400">{item.rateCardName}</span></td>
                      <td className="py-3 pr-3">
                        {isAdmin ? <input aria-label={`Capacité ${item.id}`} type="number" min={Math.max(1, item.reservedUnits)} max="10000" value={capacityEdits[item.id] ?? String(item.capacity)} onChange={(event) => setCapacityEdits((current) => ({ ...current, [item.id]: event.target.value }))} className="form-control !min-h-9 !w-24 !py-1" /> : <span className="font-semibold">{item.capacity}</span>}
                        <span className="block text-[11px] text-slate-400">{item.reservedUnits} réservée(s)</span>
                      </td>
                      <td className="py-3 pr-3"><strong className={item.availableUnits > 0 ? 'text-emerald-700' : 'text-red-600'}>{item.availableUnits}</strong><span className="text-xs text-slate-400"> / {item.capacity}</span></td>
                      <td className="py-3 pr-3"><StatusPill status={item.status} /></td>
                      <td className="py-3">
                        <div className="flex flex-wrap gap-2">
                          <button type="button" disabled={saving || item.status !== 'OPEN' || item.availableUnits < 1} onClick={() => { setReservationSlotId(item.id); setReservationQuantity('1'); }} className={secondaryButtonClass}>Réserver</button>
                          {isAdmin && <button type="button" disabled={saving} onClick={() => void updateSlot(item, item.status === 'OPEN' ? 'CLOSED' : 'OPEN')} className={secondaryButtonClass}>{item.status === 'OPEN' ? 'Fermer' : 'Ouvrir'}</button>}
                          {isAdmin && <button type="button" disabled={saving} onClick={() => void updateSlot(item, item.status)} className={secondaryButtonClass}>Enregistrer capacité</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {selectedReservationSlot && (
          <section className="surface-card border border-[#0055B8]/20 p-5 sm:p-6">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
              <div><p className="text-xs font-bold uppercase tracking-wide text-[#0055B8]">Nouveau maintien temporaire</p><h2 className="mt-1 text-lg font-bold text-slate-900">{selectedReservationSlot.supportLabel} · {selectedReservationSlot.formatLabel}</h2><p className="text-xs text-slate-500">{formatDate(selectedReservationSlot.serviceDate)} · {selectedReservationSlot.startTime}–{selectedReservationSlot.endTime} · {selectedReservationSlot.availableUnits} unité(s) disponible(s)</p></div>
              <button type="button" onClick={() => setReservationSlotId('')} className={secondaryButtonClass}>Fermer</button>
            </div>
            <form onSubmit={createReservation} className="grid gap-3 sm:grid-cols-[1fr_150px_1fr_auto] sm:items-end">
              <label className="text-xs font-semibold text-slate-600">Demande de devis
                <select required value={reservationReference} onChange={(event) => setReservationReference(event.target.value)} className={inputClass + ' mt-2'}>
                  <option value="">Sélectionner une demande</option>
                  {reservableRequests.map((item) => <option key={item.reference} value={item.reference}>{item.reference} · {item.companyName}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Unités
                <input required type="number" min="1" max={selectedReservationSlot.availableUnits} value={reservationQuantity} onChange={(event) => setReservationQuantity(event.target.value)} className={inputClass + ' mt-2'} />
              </label>
              <label className="text-xs font-semibold text-slate-600">Note interne
                <input maxLength={500} value={reservationNotes} onChange={(event) => setReservationNotes(event.target.value)} className={inputClass + ' mt-2'} placeholder="Facultatif" />
              </label>
              <button type="submit" disabled={saving || !reservationReference || !reservableRequests.length} className={buttonClass}>{saving ? 'Réservation…' : 'Maintenir 48 h'}</button>
            </form>
            <p className="mt-3 text-xs text-slate-400">Le maintien expire après 48 heures s’il n’est pas confirmé. La capacité est verrouillée transactionnellement pour éviter les doubles réservations.</p>
          </section>
        )}

        <section className="surface-card p-5 sm:p-6">
          <div className="mb-4"><h2 className="text-lg font-bold text-slate-900">Réservations en cours</h2><p className="mt-1 text-xs text-slate-500">Confirmez une réservation après accord commercial ou libérez la capacité si la négociation échoue.</p></div>
          {reservations.length === 0 ? <Empty text="Aucune réservation active." /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="border-b border-slate-100 text-[11px] uppercase tracking-wide text-slate-400"><tr><th className="pb-3 pr-3">Demande / client</th><th className="pb-3 pr-3">Créneau</th><th className="pb-3 pr-3">Quantité</th><th className="pb-3 pr-3">État</th><th className="pb-3 pr-3">Expiration</th><th className="pb-3">Action</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {reservations.map((reservation) => (
                    <tr key={reservation.id}>
                      <td className="py-3 pr-3"><strong className="block text-slate-800">{reservation.reference}</strong><span className="text-xs text-slate-500">{reservation.companyName}</span></td>
                      <td className="py-3 pr-3"><strong className="block text-slate-800">{reservation.formatLabel}</strong><span className="text-xs text-slate-500">{reservation.supportLabel} · {formatDate(reservation.serviceDate)} · {reservation.startTime}</span></td>
                      <td className="py-3 pr-3 font-semibold">{reservation.quantity}</td>
                      <td className="py-3 pr-3"><StatusPill status={reservation.status} /></td>
                      <td className="py-3 pr-3 text-xs text-slate-500">{reservation.status === 'HELD' ? formatDateTime(reservation.expiresAt) : '—'}</td>
                      <td className="py-3"><div className="flex gap-2">{reservation.status === 'HELD' && <button type="button" disabled={saving} onClick={() => void updateReservation(reservation, 'CONFIRMED')} className={secondaryButtonClass}>Confirmer</button>}<button type="button" disabled={saving || reservation.status === 'EXPIRED'} onClick={() => void updateReservation(reservation, 'RELEASED')} className={secondaryButtonClass}>Libérer</button></div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </AppShell>
  );
}

function Metric({ label, value, hint }: { label: string; value: string; hint: string }) {
  return <div className="surface-card p-4"><p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">{label}</p><p className="mt-2 text-2xl font-bold text-slate-900">{value}</p><p className="mt-1 text-xs text-slate-500">{hint}</p></div>;
}

function StatusPill({ status }: { status: string }) {
  const style = status === 'OPEN' || status === 'CONFIRMED' ? 'bg-emerald-50 text-emerald-700' : status === 'HELD' ? 'bg-amber-50 text-amber-700' : status === 'CLOSED' || status === 'RELEASED' ? 'bg-slate-100 text-slate-500' : 'bg-red-50 text-red-700';
  const label: Record<string, string> = { OPEN: 'Ouvert', CLOSED: 'Fermé', HELD: 'Maintenu 48 h', CONFIRMED: 'Confirmé', EXPIRED: 'Expiré', RELEASED: 'Libéré' };
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-bold ${style}`}>{label[status] ?? status}</span>;
}

function Loading({ text }: { text: string }) { return <div className="py-10 text-center text-sm text-slate-500">{text}</div>; }
function Empty({ text }: { text: string }) { return <div className="rounded-xl bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">{text}</div>; }
function localDate(value = new Date()) { const y=value.getFullYear(); const m=String(value.getMonth()+1).padStart(2,'0'); const d=String(value.getDate()).padStart(2,'0'); return `${y}-${m}-${d}`; }
function addDays(value: string, days: number) { const date=new Date(`${value}T12:00:00`); date.setDate(date.getDate()+days); return localDate(date); }
function formatDate(value: string) { return new Intl.DateTimeFormat('fr-FR',{day:'2-digit',month:'short',year:'numeric'}).format(new Date(`${value}T12:00:00`)); }
function formatDateTime(value: string | null) { return value ? new Intl.DateTimeFormat('fr-FR',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(value)) : '—'; }
function formatMoney(value: number,currency: string) { return new Intl.NumberFormat('fr-FR',{maximumFractionDigits:0}).format(value)+` ${currency}`; }
