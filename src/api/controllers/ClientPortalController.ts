import { Request,Response,NextFunction } from 'express';
import { Pool } from 'pg';
import { createHash,randomBytes,randomInt,randomUUID } from 'node:crypto';
import { Errors,AppError } from '../errors/AppError';
import { sendVerificationCode } from '../../utils/smtpMailer';
import { QuoteWorkflowRepository } from '../repositories/QuoteWorkflowRepository';
import { buildQuotePdf } from '../../utils/quotePdf';
import { CampaignController } from './CampaignController';
import { NotificationService } from '../services/NotificationService';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class ClientPortalController{
  private notifications:NotificationService;
  private quotes:QuoteWorkflowRepository;
  private campaigns:CampaignController;
  constructor(private readonly db:Pool){
    this.notifications=new NotificationService(db);
    this.quotes=new QuoteWorkflowRepository(db);
    this.campaigns=new CampaignController(db);
  }

  startAuth=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    try{
      const email=typeof req.body?.email==='string'?req.body.email.trim().toLowerCase():'';
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>150)
        return next(Errors.validation({field:'email'}));
      const challengeId=randomUUID();
      const code=randomInt(100000,1000000).toString();
      const codeHash=createHash('sha256').update(`${challengeId}:${code}`).digest('hex');
      const {rows}=await this.db.query(
        `SELECT 1 FROM contact c JOIN advertiser a ON a.id=c.advertiser_id
         WHERE lower(c.email)=$1 AND c.deleted_at IS NULL AND a.deleted_at IS NULL LIMIT 1`,[email]);
      const recentAttempts = await this.db.query(
        `SELECT COUNT(*)::int AS count FROM client_portal_otp
         WHERE lower(email)=lower($1) AND created_at>NOW()-INTERVAL '10 minutes'`, [email]
      );
      const canSend = Number(recentAttempts.rows[0]?.count ?? 0) < 3;
      await this.db.query(
        `INSERT INTO client_portal_otp(id,email,code_hash,expires_at,consumed_at)
         VALUES($1,$2,$3,NOW()+INTERVAL '10 minutes',CASE WHEN $4 THEN NULL ELSE NOW() END)`,
        [challengeId,email,codeHash,canSend]
      );
      if(rows[0] && canSend){
        try{await sendVerificationCode(email,code);}
        catch(error){
          await this.db.query('UPDATE client_portal_otp SET consumed_at=NOW() WHERE id=$1',[challengeId]);
          return next(new AppError('PORTAL_EMAIL_UNAVAILABLE','Le service e-mail est momentanément indisponible.',503));
        }
      }
      res.status(202).json({success:true,data:{challengeId,message:'Si cette adresse est associée à un annonceur, un code lui a été envoyé.'}});
    }catch(error){next(error);}
  };

  verifyAuth=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    const client=await this.db.connect();
    try{
      const challengeId=typeof req.body?.challengeId==='string'?req.body.challengeId:'';
      const code=typeof req.body?.code==='string'?req.body.code.trim():'';
      if(!UUID.test(challengeId)||!/^\d{6}$/.test(code))return next(Errors.validation({field:'challengeId/code'}));
      await client.query('BEGIN');
      const {rows}=await client.query(
        `SELECT id,email,code_hash,attempts FROM client_portal_otp
         WHERE id=$1 AND consumed_at IS NULL AND expires_at>NOW() FOR UPDATE`,[challengeId]);
      if(!rows[0]){await client.query('ROLLBACK');return next(Errors.validation({field:'code',message:'Code invalide ou expiré.'}));}
      const expected=createHash('sha256').update(`${challengeId}:${code}`).digest('hex');
      if(Number(rows[0].attempts)>=5||expected!==String(rows[0].code_hash)){
        await client.query('UPDATE client_portal_otp SET attempts=attempts+1 WHERE id=$1',[challengeId]);
        await client.query('COMMIT');
        return next(Errors.validation({field:'code',message:'Code incorrect ou expiré. Vérifiez votre saisie ou demandez un nouveau code.'}));
      }
      const contacts=await client.query(
        `SELECT c.id FROM contact c JOIN advertiser a ON a.id=c.advertiser_id
         WHERE lower(c.email)=$1 AND c.deleted_at IS NULL AND a.deleted_at IS NULL LIMIT 1`,[rows[0].email]);
      if(!contacts.rows[0]){await client.query('ROLLBACK');return next(Errors.validation({field:'code',message:'Aucun espace annonceur associé à cette adresse.'}));}
      await client.query('UPDATE client_portal_otp SET consumed_at=NOW() WHERE id=$1',[challengeId]);
      const token=randomBytes(32).toString('base64url');
      const tokenHash=createHash('sha256').update(token).digest('hex');
      await client.query(
        `INSERT INTO client_portal_session(token_hash,email,expires_at)
         VALUES($1,$2,NOW()+INTERVAL '30 days')`,[tokenHash,rows[0].email]);
      await client.query('COMMIT');
      res.json({success:true,data:{token,email:String(rows[0].email),expiresInDays:30}});
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);next(error);}
    finally{client.release();}
  };

  logout=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    try{
      const header=req.headers.authorization;
      const token=header?.startsWith('Bearer ')?header.slice(7):'';
      if(!/^[A-Za-z0-9_-]{40,60}$/.test(token))
        return next(new AppError('CLIENT_PORTAL_UNAUTHENTICATED','Session annonceur invalide.',401));
      const tokenHash=createHash('sha256').update(token).digest('hex');
      await this.db.query(
        'UPDATE client_portal_session SET revoked_at=NOW() WHERE token_hash=$1 AND revoked_at IS NULL',
        [tokenHash]
      );
      res.json({success:true,data:{loggedOut:true}});
    }catch(error){next(error);}
  };

  me=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    try{
      const {rows}=await this.db.query(
        `SELECT c.full_name,c.email,c.phone,a.company_name,a.city,a.country
         FROM contact c JOIN advertiser a ON a.id=c.advertiser_id
         WHERE lower(c.email)=lower($1) AND c.deleted_at IS NULL AND a.deleted_at IS NULL
         ORDER BY a.company_name`,[req.clientPortalEmail]);
      if(!rows.length)return next(Errors.notFound('client_portal',String(req.clientPortalEmail)));
      res.json({success:true,data:{email:req.clientPortalEmail,contacts:rows}});
    }catch(error){next(error);}
  };


  requestsList=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    try{
      const {rows}=await this.db.query(
        `SELECT qr.id,qr.reference,qr.status,qr.objective,qr.submitted_at
         FROM quote_request qr JOIN contact c ON c.id=qr.contact_id
         WHERE lower(c.email)=lower($1) AND c.deleted_at IS NULL AND qr.deleted_at IS NULL
         ORDER BY qr.submitted_at DESC NULLS LAST LIMIT 200`,
        [req.clientPortalEmail]
      );
      res.json({success:true,data:rows.map(row=>({
        id:String(row.id),reference:String(row.reference),status:String(row.status),
        objective:row.objective as string|null,
        submittedAt:row.submitted_at?new Date(row.submitted_at).toISOString():null
      }))});
    }catch(error){next(error);}
  };

  quotesList=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    try{
      const {rows}=await this.db.query(
        `SELECT q.id,q.quote_number,q.version,q.status,q.total_ht,q.total_ttc,q.currency,q.valid_until,
                q.created_at,qr.reference,qr.objective
         FROM quote q JOIN quote_request qr ON qr.id=q.quote_request_id
         JOIN contact c ON c.id=qr.contact_id
         WHERE lower(c.email)=lower($1) AND c.deleted_at IS NULL AND qr.deleted_at IS NULL
         ORDER BY q.created_at DESC`,[req.clientPortalEmail]);
      res.json({success:true,data:rows.map(row=>({...row,id:String(row.id),total_ht:Number(row.total_ht),total_ttc:Number(row.total_ttc),
        downloadUrl:`/client-portal/quotes/${row.id}/pdf`}))});
    }catch(error){next(error);}
  };

  campaignsList=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    try{
      const {rows}=await this.db.query(
        `SELECT c.id,c.title,c.status,c.start_date,c.end_date,c.planned_budget_ht,c.billed_budget_ht,
                qr.reference,COALESCE(SUM(cp.planned_insertions),0)::int AS planned_insertions,
                COALESCE(SUM(cp.actual_insertions),0)::int AS actual_insertions
         FROM campaign c JOIN quote_request qr ON qr.id=c.quote_request_id
         JOIN contact ct ON ct.id=qr.contact_id
         LEFT JOIN campaign_placement cp ON cp.campaign_id=c.id
         WHERE lower(ct.email)=lower($1) AND ct.deleted_at IS NULL
         GROUP BY c.id,qr.reference ORDER BY c.created_at DESC`,[req.clientPortalEmail]);
      res.json({success:true,data:rows.map(row=>({...row,id:String(row.id),
        planned_budget_ht:Number(row.planned_budget_ht),billed_budget_ht:Number(row.billed_budget_ht),
        planned_insertions:Number(row.planned_insertions),actual_insertions:Number(row.actual_insertions),
        reportUrl:`/client-portal/campaigns/${row.id}/report.pdf`}))});
    }catch(error){next(error);}
  };

  invoicesList=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    try{
      const {rows}=await this.db.query(
        `SELECT i.id,i.invoice_number,i.status,i.amount_ht,i.tva_rate,i.amount_ttc,i.issued_at,i.due_date,qr.reference,
                COALESCE(SUM(p.amount),0) AS paid_amount,
                COALESCE(json_agg(json_build_object('id',p.id,'amount',p.amount,'method',p.method,'reference',p.reference,'paidAt',p.paid_at))
                  FILTER(WHERE p.id IS NOT NULL),'[]'::json) AS payments
         FROM sales_invoice i JOIN quote_request qr ON qr.id=i.quote_request_id
         JOIN contact c ON c.id=qr.contact_id LEFT JOIN invoice_payment p ON p.invoice_id=i.id
         WHERE lower(c.email)=lower($1) AND c.deleted_at IS NULL
         GROUP BY i.id,qr.reference ORDER BY i.created_at DESC`,[req.clientPortalEmail]);
      res.json({success:true,data:rows.map(row=>({...row,id:String(row.id),amount_ht:Number(row.amount_ht),
        amount_ttc:Number(row.amount_ttc),paid_amount:Number(row.paid_amount),balance:Math.max(0,Number(row.amount_ttc)-Number(row.paid_amount))}))});
    }catch(error){next(error);}
  };

  documentsList=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    try{
      const {rows}=await this.db.query(
        `SELECT d.id,d.owner_type,d.owner_id,d.kind,d.mime,d.size_bytes,d.version,d.sha256,d.created_at,qr.reference
         FROM document d
         JOIN quote_request qr ON
           (d.owner_type='quote_request' AND d.owner_id=qr.id) OR
           (d.owner_type='quote' AND d.owner_id IN(SELECT q.id FROM quote q WHERE q.quote_request_id=qr.id))
         JOIN contact c ON c.id=qr.contact_id
         WHERE lower(c.email)=lower($1) AND c.deleted_at IS NULL
         ORDER BY d.created_at DESC`,[req.clientPortalEmail]);
      res.json({success:true,data:rows.map(row=>({...row,id:String(row.id),downloadUrl:null}))});
    }catch(error){next(error);}
  };

  messagesList=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    try{
      const {rows}=await this.db.query(
        `SELECT m.id,m.quote_request_id,m.author_type,m.body,m.created_at,m.read_at,qr.reference
         FROM message m JOIN quote_request qr ON qr.id=m.quote_request_id
         JOIN contact c ON c.id=qr.contact_id
         WHERE lower(c.email)=lower($1) AND c.deleted_at IS NULL AND m.is_internal=FALSE
         ORDER BY m.created_at ASC LIMIT 500`,[req.clientPortalEmail]);
      res.json({success:true,data:rows});
    }catch(error){next(error);}
  };

  sendMessage=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    try{
      const requestId=req.body?.quoteRequestId,body=typeof req.body?.body==='string'?req.body.body.trim():'';
      if(typeof requestId!=='string'||!UUID.test(requestId)||!body||body.length>4000)
        return next(Errors.validation({field:'message'}));
      const {rows}=await this.db.query(
        `INSERT INTO message(quote_request_id,author_type,body,is_internal)
         SELECT qr.id,'PROSPECT',$3,FALSE FROM quote_request qr
         JOIN contact c ON c.id=qr.contact_id
         WHERE qr.id=$1 AND lower(c.email)=lower($2) AND qr.deleted_at IS NULL
         RETURNING id,quote_request_id,author_type,body,created_at`,
        [requestId,req.clientPortalEmail,body]);
      if(!rows[0])return next(Errors.notFound('quote_request',requestId));
      const assigned=await this.db.query(
        `SELECT qr.assigned_to,u.email FROM quote_request qr
         LEFT JOIN "user" u ON u.id=qr.assigned_to WHERE qr.id=$1`,[requestId]);
      if(assigned.rows[0]?.assigned_to)await this.notifications.notifyUser(
        String(assigned.rows[0].assigned_to),'CLIENT_MESSAGE','Nouveau message client',
        `Un annonceur a envoyé un message sur la demande ${requestId}.`,assigned.rows[0].email,`client-message:${rows[0].id}`);
      res.status(201).json({success:true,data:rows[0]});
    }catch(error){next(error);}
  };

  quotePdf=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    try{
      const id=req.params.id;
      if(!UUID.test(id))return next(Errors.validation({field:'id'}));
      const {rows}=await this.db.query(
        `SELECT 1 FROM quote q JOIN quote_request qr ON qr.id=q.quote_request_id
         JOIN contact c ON c.id=qr.contact_id
         WHERE q.id=$1 AND lower(c.email)=lower($2) AND qr.deleted_at IS NULL`,[id,req.clientPortalEmail]);
      if(!rows[0])return next(Errors.notFound('quote',id));
      const data=await this.quotes.getQuotePdfData(id);
      const pdf=buildQuotePdf(data);
      res.setHeader('Content-Type','application/pdf');
      res.setHeader('Content-Disposition',`attachment; filename="${data.quoteNumber}.pdf"`);
      res.send(pdf.buffer);
    }catch(error){next(error);}
  };

  campaignPdf=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    try{
      const id=req.params.id;
      if(!UUID.test(id))return next(Errors.validation({field:'id'}));
      const {rows}=await this.db.query(
        `SELECT 1 FROM campaign ca JOIN quote_request qr ON qr.id=ca.quote_request_id
         JOIN contact c ON c.id=qr.contact_id
         WHERE ca.id=$1 AND lower(c.email)=lower($2)`,[id,req.clientPortalEmail]);
      if(!rows[0])return next(Errors.notFound('campaign',id));
      await this.campaigns.reportPdf(req,res,next);
    }catch(error){next(error);}
  };
}
