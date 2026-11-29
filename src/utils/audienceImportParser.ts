import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

export type AudienceImportRow = {
  formatCode: string;
  daypart: string;
  channel: string;
  periodStart: string;
  periodEnd: string;
  source: string;
  targetSegment: string;
  grp: number | null;
  reachPct: number | null;
  affinityIndex: number | null;
};

export type AudienceImportIssue = { row: number; message: string };

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_ROWS = 20000;

function decodeEntities(value: string): string {
  return value.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCharCode(parseInt(n, 16)));
}

function parseCsv(text: string): string[][] {
  const sample = text.slice(0, 4096);
  const delimiter = (sample.match(/;/g)?.length ?? 0) > (sample.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (ch === delimiter && !quoted) { row.push(cell.trim()); cell = ''; }
    else if ((ch === '\n' || ch === '\r') && !quoted) {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim()); cell = '';
      if (row.some(v => v !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some(v => v !== '')) rows.push(row);
  return rows;
}

function findZipEntry(archive: Buffer, name: string): Buffer {
  const min = Math.max(0, archive.length - 65557);
  let eocd = -1;
  for (let i = archive.length - 22; i >= min; i--) {
    if (archive.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Fichier Excel .xlsx invalide (archive ZIP introuvable).');
  const count = archive.readUInt16LE(eocd + 10);
  let cursor = archive.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (archive.readUInt32LE(cursor) !== 0x02014b50) throw new Error('Archive Excel invalide.');
    const method = archive.readUInt16LE(cursor + 10);
    const compressedSize = archive.readUInt32LE(cursor + 20);
    const filenameLength = archive.readUInt16LE(cursor + 28);
    const extraLength = archive.readUInt16LE(cursor + 30);
    const commentLength = archive.readUInt16LE(cursor + 32);
    const filename = archive.toString('utf8', cursor + 46, cursor + 46 + filenameLength);
    const localOffset = archive.readUInt32LE(cursor + 42);
    if (filename === name) {
      if (archive.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('Entrée Excel invalide.');
      const localNameLength = archive.readUInt16LE(localOffset + 26);
      const localExtraLength = archive.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = archive.subarray(start, start + compressedSize);
      if (method === 0) return compressed;
      if (method === 8) return inflateRawSync(compressed, { maxOutputLength: 12 * 1024 * 1024 });
      throw new Error('Compression Excel non prise en charge.');
    }
    cursor += 46 + filenameLength + extraLength + commentLength;
  }
  throw new Error(`Fichier Excel incomplet : ${name} introuvable.`);
}

function columnIndex(cellRef: string): number {
  const letters = cellRef.match(/^[A-Z]+/i)?.[0]?.toUpperCase() ?? 'A';
  let value = 0;
  for (const char of letters) value = value * 26 + char.charCodeAt(0) - 64;
  return value - 1;
}

function parseXlsx(buffer: Buffer): string[][] {
  const shared = (() => {
    try {
      const xml = findZipEntry(buffer, 'xl/sharedStrings.xml').toString('utf8');
      return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(match =>
        [...match[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => decodeEntities(t[1])).join('')
      );
    } catch { return []; }
  })();
  const xml = findZipEntry(buffer, 'xl/worksheets/sheet1.xml').toString('utf8');
  const rows: string[][] = [];
  for (const match of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    for (const cell of match[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const ref = cell[1].match(/\br="([^"]+)"/)?.[1] ?? 'A1';
      const type = cell[1].match(/\bt="([^"]+)"/)?.[1] ?? '';
      const raw = cell[2].match(/<v>([\s\S]*?)<\/v>/)?.[1] ??
        cell[2].match(/<t\b[^>]*>([\s\S]*?)<\/t>/)?.[1] ?? '';
      const value = type === 's' ? shared[Number(raw)] ?? '' : decodeEntities(raw);
      row[columnIndex(ref)] = value;
    }
    rows.push(row.map(value => value ?? ''));
    if (rows.length > MAX_ROWS + 1) throw new Error(`Le fichier dépasse ${MAX_ROWS} lignes.`);
  }
  return rows;
}

function normalizeDate(value: string): string | null {
  const text = value.trim();
  const serial = Number(text);
  if (/^\d+(?:\.\d+)?$/.test(text) && serial >= 20000 && serial <= 60000) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
    return date.toISOString().slice(0, 10);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const match = text.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/);
  if (match) return `${match[3]}-${match[2].padStart(2,'0')}-${match[1].padStart(2,'0')}`;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0,10);
}

function optionalNumber(value: string): number | null | undefined {
  if (!value.trim()) return null;
  const parsed = Number(value.trim().replace(',', '.').replace(/\s/g, ''));
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function parseAudienceImport(fileName: string, base64: string): {
  rows: AudienceImportRow[];
  issues: AudienceImportIssue[];
  fileSha256: string;
} {
  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length || buffer.length > MAX_FILE_BYTES) throw new Error('Fichier vide ou trop volumineux (8 Mo maximum).');
  const extension = fileName.toLowerCase().split('.').pop();
  let matrix: string[][];
  if (extension === 'csv') matrix = parseCsv(buffer.toString('utf8').replace(/^\uFEFF/, ''));
  else if (extension === 'xlsx') matrix = parseXlsx(buffer);
  else throw new Error('Format non pris en charge. Utilisez un fichier CSV ou Excel .xlsx.');
  if (matrix.length < 2) throw new Error('Le fichier doit contenir une ligne d’en-tête et au moins une ligne de données.');
  if (matrix.length > MAX_ROWS + 1) throw new Error(`Le fichier dépasse ${MAX_ROWS} lignes.`);

  const headers = matrix[0].map(value => value.trim().toLowerCase().replace(/[ -]+/g, '_'));
  const required = ['format_code','daypart','channel','period_start','period_end','source','target_segment'];
  const indexes = new Map(headers.map((header,index) => [header,index]));
  const missing = required.filter(header => !indexes.has(header));
  if (missing.length) throw new Error(`Colonnes obligatoires absentes : ${missing.join(', ')}.`);

  const rows: AudienceImportRow[] = [];
  const issues: AudienceImportIssue[] = [];
  const seen = new Set<string>();
  for (let i = 1; i < matrix.length; i++) {
    const cells = matrix[i];
    const get = (key:string) => String(cells[indexes.get(key) ?? -1] ?? '').trim();
    const start = normalizeDate(get('period_start'));
    const end = normalizeDate(get('period_end'));
    const grp = optionalNumber(get('grp'));
    const reach = optionalNumber(get('reach_pct'));
    const affinity = optionalNumber(get('affinity_index'));
    const row: AudienceImportRow = {
      formatCode:get('format_code').toUpperCase(), daypart:get('daypart').toUpperCase(),
      channel:get('channel'), periodStart:start ?? '', periodEnd:end ?? '', source:get('source'),
      targetSegment:get('target_segment'), grp:grp === undefined ? null : grp,
      reachPct:reach === undefined ? null : reach, affinityIndex:affinity === undefined ? null : affinity,
    };
    const errors:string[] = [];
    if (!row.formatCode || !row.channel || !row.source || !row.targetSegment) errors.push('Valeur obligatoire absente.');
    if (!['PRIME','DAY','NUIT','WEEKEND'].includes(row.daypart)) errors.push('daypart doit être PRIME, DAY, NUIT ou WEEKEND.');
    if (!start || !end || end <= start) errors.push('Période invalide (fin strictement après le début).');
    if (grp === undefined || (grp !== null && grp < 0)) errors.push('GRP invalide.');
    if (reach === undefined || (reach !== null && (reach < 0 || reach > 100))) errors.push('reach_pct doit être entre 0 et 100.');
    if (affinity === undefined || (affinity !== null && affinity < 0)) errors.push('affinity_index doit être positif.');
    const key = [row.formatCode,row.daypart,row.channel,row.periodStart,row.periodEnd,row.source,row.targetSegment].join('|');
    if (seen.has(key)) errors.push('Ligne dupliquée dans le fichier.');
    seen.add(key);
    if (errors.length) issues.push({row:i+1,message:errors.join(' ')});
    else rows.push(row);
  }
  return {rows,issues,fileSha256:createHash('sha256').update(buffer).digest('hex')};
}
