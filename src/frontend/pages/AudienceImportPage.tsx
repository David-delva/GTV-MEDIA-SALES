import React, { useCallback, useEffect, useState } from 'react';
import { AppShell } from '../components/ui/AppShell';
import { audienceImportApi, type AudienceDatasetDto, type AudienceImportBatchDto, type AudienceImportPreviewDto } from '../services/api';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
  }
  return btoa(binary);
}

export function AudienceImportPage() {
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState('');
  const [preview, setPreview] = useState<AudienceImportPreviewDto | null>(null);
  const [datasets, setDatasets] = useState<AudienceDatasetDto[]>([]);
  const [history, setHistory] = useState<AudienceImportBatchDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [datasetResult, historyResult] = await Promise.all([audienceImportApi.datasets(), audienceImportApi.history()]);
      setDatasets(datasetResult.data);
      setHistory(historyResult.data);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Impossible de charger les données d’audience.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const prepare = async () => {
    if (!file) return;
    setError(null); setNotice(null); setSaving(true); setPreview(null);
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error('Le fichier dépasse la limite de 8 Mo.');
      const extension = file.name.toLowerCase().split('.').pop();
      if (!['csv', 'xlsx'].includes(extension ?? '')) throw new Error('Formats autorisés : CSV et Excel .xlsx.');
      const base64 = toBase64(new Uint8Array(await file.arrayBuffer()));
      const response = await audienceImportApi.preview(file.name, base64, source.trim() || undefined);
      setPreview(response.data);
      setNotice('Prévisualisation enregistrée. Les données ne seront utilisées par le scoring qu’après activation.');
      await load();
    } catch (prepareError) {
      setError(prepareError instanceof Error ? prepareError.message : 'La prévisualisation a échoué.');
    } finally { setSaving(false); }
  };

  const activate = async () => {
    if (!preview || preview.rows_error > 0 || preview.rows_ok < 1) return;
    setSaving(true); setError(null); setNotice(null);
    try {
      const result = await audienceImportApi.activate(preview.id);
      setNotice(`${result.data.inserted} ligne(s) d’audience activée(s). L’ancienne série reste conservée dans l’historique.`);
      setPreview(null); setFile(null); setSource('');
      await load();
    } catch (activateError) {
      setError(activateError instanceof Error ? activateError.message : 'L’activation a échoué.');
    } finally { setSaving(false); }
  };

  return (
    <AppShell eyebrow="Données de référence · Administration" title="Importation des audiences">
      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-5 lg:px-8">
        <section className="surface-card p-5 sm:p-6">
          <div className="mb-4">
            <h2 className="text-lg font-bold text-slate-900">Importer un jeu de données</h2>
            <p className="mt-1 text-sm text-slate-500">CSV ou Excel .xlsx, 8 Mo maximum et 20 000 lignes. L’import est d’abord contrôlé, puis activé séparément.</p>
          </div>
          <div className="grid gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end">
            <label className="block text-xs font-semibold text-slate-600">
              Fichier CSV / Excel
              <input type="file" accept=".csv,.xlsx" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setPreview(null); }} className="mt-2 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
            </label>
            <label className="block text-xs font-semibold text-slate-600">
              Source des mesures (facultatif)
              <input value={source} onChange={(event) => setSource(event.target.value)} maxLength={100} placeholder="Ex. Médiamétrie Gabon, étude GTV" className="form-control mt-2" />
            </label>
            <button type="button" onClick={() => void prepare()} disabled={!file || saving} className="rounded-lg bg-[#0055B8] px-5 py-3 text-sm font-bold text-white disabled:opacity-50">{saving ? 'Analyse…' : 'Analyser le fichier'}</button>
          </div>
          <div className="mt-4 rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-600">
            Colonnes requises : <code>format_code, daypart, channel, period_start, period_end, source, target_segment</code>. Colonnes de mesure : <code>grp, reach_pct, affinity_index</code>. Dates au format AAAA-MM-JJ recommandé.
          </div>
          {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {notice && <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
        </section>

        {preview && (
          <section className="surface-card p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-[#0055B8]">Prévisualisation · {preview.status}</p>
                <h2 className="mt-1 text-lg font-bold text-slate-900">Résultat du contrôle</h2>
              </div>
              <button type="button" onClick={() => void activate()} disabled={saving || preview.rows_error > 0 || preview.rows_ok < 1} className="rounded-lg bg-[#009A44] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40">Activer {preview.rows_ok} ligne(s)</button>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <Metric label="Lignes analysées" value={preview.rows_total} />
              <Metric label="Lignes valides" value={preview.rows_ok} />
              <Metric label="Erreurs" value={preview.rows_error} />
            </div>
            {preview.issues.length > 0 && (
              <div className="mt-5 overflow-x-auto rounded-xl border border-red-100">
                <table className="w-full text-left text-sm">
                  <thead className="bg-red-50 text-xs uppercase text-red-700"><tr><th className="px-3 py-2">Ligne</th><th className="px-3 py-2">Anomalie</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">{preview.issues.map((item,index) => <tr key={index}><td className="px-3 py-2 font-semibold">{item.row}</td><td className="px-3 py-2 text-slate-600">{item.message}</td></tr>)}</tbody>
                </table>
              </div>
            )}
            {preview.sample.length > 0 && (
              <div className="mt-5 overflow-x-auto">
                <h3 className="mb-2 text-sm font-bold text-slate-800">Aperçu des lignes valides</h3>
                <table className="w-full min-w-[800px] text-left text-xs">
                  <thead className="border-b border-slate-100 text-[10px] uppercase text-slate-400"><tr><th className="py-2">Format</th><th>Support</th><th>Tranche</th><th>Segment</th><th>Période</th><th>GRP</th><th>Reach</th><th>Affinité</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">{preview.sample.map((row,index)=><tr key={index}><td className="py-2 font-semibold">{row.formatCode}</td><td>{row.channel}</td><td>{row.daypart}</td><td>{row.targetSegment}</td><td>{row.periodStart} – {row.periodEnd}</td><td>{row.grp ?? 'ND'}</td><td>{row.reachPct ?? 'ND'}%</td><td>{row.affinityIndex ?? 'ND'}</td></tr>)}</tbody>
                </table>
              </div>
            )}
          </section>
        )}

        <section className="surface-card overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4"><h2 className="font-bold text-slate-900">Historique des imports</h2><p className="mt-1 text-xs text-slate-500">Chaque activation crée une nouvelle version sans écraser les mesures précédentes.</p></div>
          {loading ? <p className="p-8 text-center text-sm text-slate-500">Chargement…</p> : history.length===0 ? <p className="p-8 text-center text-sm text-slate-500">Aucun import enregistré.</p> : (
            <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-slate-50 text-[10px] uppercase text-slate-400"><tr><th className="px-5 py-3">Fichier</th><th>Source</th><th>Période</th><th>Valides / erreurs</th><th>Statut</th><th>Date</th></tr></thead>
              <tbody className="divide-y divide-slate-100">{history.map((item)=><tr key={item.id}><td className="px-5 py-3 font-semibold text-slate-800">{item.file_name}</td><td>{item.source}</td><td>{item.period_start} – {item.period_end}</td><td>{item.rows_ok} / {item.rows_error}</td><td><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600">{item.status}</span></td><td className="text-xs text-slate-500">{new Date(item.created_at).toLocaleString('fr-FR')}</td></tr>)}</tbody>
            </table></div>
          )}
        </section>

        <section className="surface-card overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4"><h2 className="font-bold text-slate-900">Données actives et historique par mesure</h2></div>
          {loading ? <p className="p-8 text-center text-sm text-slate-500">Chargement…</p> : datasets.length===0 ? <p className="p-8 text-center text-sm text-slate-500">Aucune mesure disponible. Importez un premier fichier.</p> : (
            <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase text-slate-400"><tr><th className="px-5 py-3">Format / support</th><th>Tranche</th><th>Segment</th><th>Période</th><th>Source</th><th>GRP</th><th>Reach</th><th>Affinité</th><th>Version</th></tr></thead>
              <tbody className="divide-y divide-slate-100">{datasets.map((item)=><tr key={item.id}><td className="px-5 py-3"><strong className="block text-slate-800">{item.format_label}</strong><span className="text-slate-400">{item.channel}</span></td><td>{item.daypart}</td><td>{item.target_segment}</td><td>{item.period_start} – {item.period_end}</td><td>{item.source}</td><td>{item.grp ?? 'ND'}</td><td>{item.reach_pct ?? 'ND'}%</td><td>{item.affinity_index ?? 'ND'}</td><td>v{item.dataset_version}</td></tr>)}</tbody>
            </table></div>
          )}
        </section>
      </main>
    </AppShell>
  );
}

function Metric({label,value}:{label:string;value:number}){
  return <div className="rounded-xl border border-slate-100 bg-slate-50 p-4"><p className="text-[10px] font-bold uppercase text-slate-400">{label}</p><p className="mt-1 text-2xl font-bold text-slate-900">{value}</p></div>;
}
