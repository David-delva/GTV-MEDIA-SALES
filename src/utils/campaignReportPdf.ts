import { createHash } from 'node:crypto';

export type CampaignReportData = {
  reference:string; title:string; advertiser:string; status:string;
  startDate:string|null; endDate:string|null; currency:string;
  plannedBudgetHT:number; billedBudgetHT:number;
  plannedInsertions:number; actualInsertions:number;
  estimatedGrp:number|null; actualGrp:number|null;
  estimatedReachPct:number|null; actualReachPct:number|null;
  targetAudience:number|null; reachedAudience:number|null;
  placements:Array<{label:string;channel:string;daypart:string;planned:number;actual:number;grp:number|null;reach:number|null}>;
};

function safe(value:unknown):string {
  return String(value??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'')
    .replace(/[^\x20-\x7E]/g,' ').replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)').slice(0,110);
}
export function buildCampaignReportPdf(data:CampaignReportData):{buffer:Buffer;sha256:string} {
  const rate=data.plannedInsertions>0?Math.round(data.actualInsertions/data.plannedInsertions*1000)/10:0;
  const money=(n:number)=>new Intl.NumberFormat('fr-FR',{maximumFractionDigits:0}).format(n)+` ${data.currency}`;
  const rows=[
    'GABON TELEVISION - GTV MEDIA SALES','RAPPORT DE PERFORMANCE DE CAMPAGNE','',
    `REFERENCE : ${safe(data.reference)}`,`CAMPAGNE : ${safe(data.title)}`,
    `ANNONCEUR : ${safe(data.advertiser)}`,`STATUT : ${safe(data.status)}`,
    `PERIODE : ${safe(data.startDate??'A definir')} - ${safe(data.endDate??'A definir')}`,'',
    'INDICATEURS DE DIFFUSION',
    `Insertions prevues : ${data.plannedInsertions}`,
    `Insertions realisees : ${data.actualInsertions}`,
    `Taux de realisation : ${rate.toLocaleString('fr-FR')} %`,
    `GRP estime : ${data.estimatedGrp??'ND'} | GRP constate : ${data.actualGrp??'ND'}`,
    `Couverture estimee : ${data.estimatedReachPct??'ND'} % | Constatee : ${data.actualReachPct??'ND'} %`,
    `Audience cible : ${data.targetAudience??'ND'} | Audience obtenue : ${data.reachedAudience??'ND'}`,'',
    'SUIVI FINANCIER',`Budget previsionnel HT : ${money(data.plannedBudgetHT)}`,
    `Budget facture HT : ${money(data.billedBudgetHT)}`,'',
    'DETAIL DES SUPPORTS',
    ...data.placements.slice(0,20).map(p=>`${safe(p.label)} | ${safe(p.channel)} / ${safe(p.daypart)} | ${p.actual}/${p.planned} | GRP ${p.grp??'ND'} | Reach ${p.reach??'ND'}%`),
    '', 'Les resultats reels sont saisis par les equipes GTV et doivent etre rapproches des justificatifs de diffusion.',
    'Gabon Television - GTV Media Sales',
  ];
  const content=rows.map((line,i)=>`(${safe(line)}) Tj${i===rows.length-1?'':' T*'}`).join('\n');
  const stream=`BT\n/F1 9 Tf\n48 790 Td\n13 TL\n${content}\nET`;
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>',
    `<< /Length ${Buffer.byteLength(stream,'latin1')} >>\nstream\n${stream}\nendstream`
  ];
  let doc='%PDF-1.4\n'; const offsets=[0];
  objects.forEach((obj,index)=>{offsets.push(Buffer.byteLength(doc,'latin1'));doc+=`${index+1} 0 obj\n${obj}\nendobj\n`;});
  const xref=Buffer.byteLength(doc,'latin1');
  doc+=`xref\n0 6\n0000000000 65535 f \n`+offsets.slice(1).map(v=>`${String(v).padStart(10,'0')} 00000 n \n`).join('');
  doc+=`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const buffer=Buffer.from(doc,'latin1');
  return {buffer,sha256:createHash('sha256').update(buffer).digest('hex')};
}
