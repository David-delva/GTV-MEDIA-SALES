import { Request, Response, NextFunction } from 'express';
import { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { parseAudienceImport, AudienceImportRow } from '../../utils/audienceImportParser';
import { Errors } from '../errors/AppError';

export class AudienceManagementController {
  constructor(private readonly db: Pool) {}

  datasets = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
      const { rows } = await this.db.query(
        `SELECT a.id, f.code AS format_code, f.label AS format_label, a.daypart,
                a.channel, a.period_start, a.period_end, a.source, a.target_segment,
                a.grp, a.reach_pct, a.affinity_index, a.dataset_version,
                a.imported_at, b.file_name, b.id AS batch_id
         FROM audience_dataset a JOIN format f ON f.id=a.format_id
         LEFT JOIN audience_import_batch b ON b.id=a.import_batch_id
         ORDER BY a.period_end DESC, a.imported_at DESC LIMIT $1`, [limit]
      );
      res.json({ success: true, data: rows });
    } catch (error) { next(error); }
  };

  history = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { rows } = await this.db.query(
        `SELECT id,file_name,file_sha256,source,period_start,period_end,status,
                rows_total,rows_ok,rows_error,error_report,uploaded_by,activated_by,
                activated_at,created_at
         FROM audience_import_batch ORDER BY created_at DESC LIMIT 100`
      );
      res.json({ success: true, data: rows });
    } catch (error) { next(error); }
  };

  preview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim().slice(0,255) : '';
      const fileBase64 = typeof req.body?.fileBase64 === 'string' ? req.body.fileBase64 : '';
      if (!fileName || !fileBase64 || fileBase64.length > 12 * 1024 * 1024) {
        return next(Errors.validation({ field: 'fileName/fileBase64', message: 'Fichier obligatoire, 8 Mo maximum.' }));
      }
      const parsed = parseAudienceImport(fileName, fileBase64);
      const formatRows = await this.db.query('SELECT id,code FROM format WHERE is_active=TRUE');
      const formats = new Map<string,string>(formatRows.rows.map((row) => [String(row.code).toUpperCase(),String(row.id)]));
      const issues = [...parsed.issues];
      parsed.rows.forEach((row,index) => {
        if (!formats.has(row.formatCode)) issues.push({ row:index+2, message:`Format inconnu ou inactif : ${row.formatCode}.` });
      });
      const validRows = parsed.rows.filter((row) => formats.has(row.formatCode));
      const total = Math.max(0, parsed.rows.length + parsed.issues.length);
      const periods = validRows.map((row) => ({start:row.periodStart,end:row.periodEnd}));
      const periodStart = periods.map(p=>p.start).sort()[0] ?? String(req.body?.periodStart ?? '');
      const periodEnd = periods.map(p=>p.end).sort().reverse()[0] ?? String(req.body?.periodEnd ?? '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd) || periodEnd <= periodStart) {
        return next(Errors.validation({ field: 'period', message: 'Les périodes doivent être valides dans le fichier.' }));
      }
      const source = typeof req.body?.source === 'string' && req.body.source.trim()
        ? req.body.source.trim().slice(0,100) : validRows[0]?.source ?? 'IMPORT';
      const { rows } = await this.db.query(
        `INSERT INTO audience_import_batch(
           file_name,file_sha256,source,period_start,period_end,status,
           rows_total,rows_ok,rows_error,staged_rows,error_report,uploaded_by
         ) VALUES($1,$2,$3,$4,$5,'PREVIEW',$6,$7,$8,$9::jsonb,$10::jsonb,$11)
         RETURNING id,status,rows_total,rows_ok,rows_error,created_at`,
        [fileName,parsed.fileSha256,source,periodStart,periodEnd,total,validRows.length,issues.length,
          JSON.stringify(validRows),JSON.stringify(issues),req.user!.id]
      );
      res.status(201).json({ success:true, data:{...rows[0], sample:validRows.slice(0,20),issues:issues.slice(0,200)} });
    } catch (error) {
      next(error instanceof Error ? Errors.validation({ field:'file',message:error.message }) : error);
    }
  };

  activate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `SELECT id,status,staged_rows,error_report,rows_total,rows_ok,rows_error
         FROM audience_import_batch WHERE id=$1 FOR UPDATE`,[req.params.id]
      );
      const batch=rows[0];
      if(!batch) { await client.query('ROLLBACK'); return next(Errors.notFound('audience_import',req.params.id)); }
      if(batch.status!=='PREVIEW') { await client.query('ROLLBACK'); return next(Errors.conflict?.('Audience import already processed') ?? Errors.validation({field:'status'})); }
      if(Number(batch.rows_error)>0 || !Array.isArray(batch.staged_rows) || !batch.staged_rows.length) {
        await client.query('ROLLBACK');
        return next(Errors.validation({field:'import',message:'Corrigez les lignes signalées avant activation.'}));
      }
      const staged=batch.staged_rows as AudienceImportRow[];
      const formatResult=await client.query('SELECT id,code FROM format WHERE is_active=TRUE');
      const formats=new Map<string,string>(formatResult.rows.map(row=>[String(row.code).toUpperCase(),String(row.id)]));
      for(const row of staged) {
        const formatId=formats.get(String(row.formatCode).toUpperCase());
        if(!formatId) throw new Error(`Format désactivé depuis la prévisualisation : ${row.formatCode}`);
        const versionResult=await client.query(
          `SELECT COALESCE(MAX(dataset_version),0)+1 AS next_version
           FROM audience_dataset WHERE format_id=$1 AND daypart=$2 AND channel=$3
             AND target_segment=$4 AND period_start=$5 AND period_end=$6`,
          [formatId,row.daypart,row.channel,row.targetSegment,row.periodStart,row.periodEnd]
        );
        await client.query(
          `INSERT INTO audience_dataset(
             format_id,daypart,channel,period_start,period_end,source,target_segment,
             grp,reach_pct,affinity_index,import_batch_id,dataset_version
           ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [formatId,row.daypart,row.channel,row.periodStart,row.periodEnd,row.source,row.targetSegment,
           row.grp,row.reachPct,row.affinityIndex,batch.id,Number(versionResult.rows[0].next_version)]
        );
      }
      await client.query(
        `UPDATE audience_import_batch SET status='ACTIVATED',activated_by=$2,activated_at=NOW()
         WHERE id=$1`,[batch.id,req.user!.id]
      );
      await client.query(
        `INSERT INTO audit_log(user_id,action,entity,entity_id,after)
         VALUES($1,'AUDIENCE_IMPORT_ACTIVATED','audience_import_batch',$2,$3::jsonb)`,
        [req.user!.id,batch.id,JSON.stringify({rows:staged.length})]
      );
      await client.query('COMMIT');
      res.json({success:true,data:{id:batch.id,inserted:staged.length,status:'ACTIVATED'}});
    } catch(error) { await client.query('ROLLBACK'); next(error); }
    finally { client.release(); }
  };
}
