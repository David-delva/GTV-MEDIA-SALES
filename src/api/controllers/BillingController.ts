import { Request,Response,NextFunction } from 'express';
import { Pool } from 'pg';
import { Errors } from '../errors/AppError';
import { NotificationService } from '../services/NotificationService';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const METHODS=new Set(['BANK_TRANSFER','CASH','MOBILE_MONEY','CHECK','OTHER']);

export class BillingController{
  private notifications:NotificationService;
  constructor(private readonly db:Pool){this.notifications=new NotificationService(db);}

  list=async(_req:Request,res:Response,next:NextFunction):Promise<void>=>{
    try{
      const {rows}=await this.db.query(
        `SELECT i.id,i.invoice_number,i.status,i.amount_ht,i.tva_rate,i.amount_ttc,i.issued_at,i.due_date,
                a.company_name,c.email,q.quote_number,
                COALESCE((SELECT SUM(p.amount) FROM invoice_payment p WHERE p.invoice_id=i.id),0) AS paid_amount,
                (SELECT json_agg(json_build_object('id',p.id,'amount',p.amount,'method',p.method,'reference',p.reference,'paidAt',p.paid_at) ORDER BY p.paid_at DESC)
                 FROM invoice_payment p WHERE p.invoice_id=i.id) AS payments
         FROM sales_invoice i JOIN advertiser a ON a.id=i.advertiser_id
         JOIN quote_request qr ON qr.id=i.quote_request_id JOIN contact c ON c.id=qr.contact_id
         JOIN quote q ON q.id=i.quote_id ORDER BY i.created_at DESC LIMIT 500`);
      res.json({success:true,data:rows.map(r=>({...r,id:String(r.id),amount_ht:Number(r.amount_ht),amount_ttc:Number(r.amount_ttc),
        paid_amount:Number(r.paid_amount),balance:Number(r.amount_ttc)-Number(r.paid_amount)}))});
    }catch(error){next(error);}
  };

  create=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    try{
      const quoteId=req.body?.quoteId;
      const dueDate=req.body?.dueDate??null;
      if(typeof quoteId!=='string'||!UUID.test(quoteId)||(dueDate!==null&&(typeof dueDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(dueDate))))
        return next(Errors.validation({field:'quoteId/dueDate'}));
      const {rows}=await this.db.query(
        `SELECT q.id,q.status,q.total_ht,q.tva_rate,q.total_ttc,qr.id AS request_id,qr.advertiser_id
         FROM quote q JOIN quote_request qr ON qr.id=q.quote_request_id WHERE q.id=$1`,[quoteId]);
      if(!rows[0])return next(Errors.notFound('quote',quoteId));
      if(rows[0].status!=='ACCEPTED')return next(Errors.validation({field:'quote',message:'Seul un devis accepté peut être facturé.'}));
      const numberResult=await this.db.query("SELECT nextval('sales_invoice_number_seq') AS n");
      const number=`GTV-FAC-${new Date().getFullYear()}-${String(numberResult.rows[0].n).padStart(6,'0')}`;
      const {rows:created}=await this.db.query(
        `INSERT INTO sales_invoice(invoice_number,quote_id,quote_request_id,advertiser_id,
           amount_ht,tva_rate,amount_ttc,created_by,due_date)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT(quote_id) DO NOTHING RETURNING id,invoice_number,status`,
        [number,quoteId,rows[0].request_id,rows[0].advertiser_id,rows[0].total_ht,rows[0].tva_rate,rows[0].total_ttc,req.user!.id,dueDate]);
      if(!created[0])return next(Errors.validation({field:'quote',message:'Une facture existe déjà pour ce devis.'}));
      res.status(201).json({success:true,data:created[0]});
    }catch(error){next(error);}
  };

  issue=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    try{
      if(!UUID.test(req.params.id))return next(Errors.validation({field:'id'}));
      const {rows}=await this.db.query(
        `UPDATE sales_invoice SET status='ISSUED',issued_at=COALESCE(issued_at,NOW())
         WHERE id=$1 AND status='DRAFT'
         RETURNING id,invoice_number,amount_ttc,due_date`,[req.params.id]);
      if(!rows[0])return next(Errors.validation({field:'invoice',message:'Facture introuvable ou déjà émise.'}));
      const details=await this.db.query(
        `SELECT c.email,qr.assigned_to,u.email AS owner_email
         FROM sales_invoice i JOIN quote_request qr ON qr.id=i.quote_request_id
         JOIN contact c ON c.id=qr.contact_id LEFT JOIN "user" u ON u.id=qr.assigned_to
         WHERE i.id=$1`,[req.params.id]);
      const d=details.rows[0];
      await this.notifications.enqueueEmail(String(d.email),'INVOICE_ISSUED',
        `Votre facture ${rows[0].invoice_number}`,
        `Votre facture ${rows[0].invoice_number} d'un montant de ${rows[0].amount_ttc} XAF est disponible dans votre espace client.`,
        `invoice-issued-client:${req.params.id}`);
      if(d.assigned_to)await this.notifications.notifyUser(String(d.assigned_to),'INVOICE_ISSUED',
        'Facture émise',`La facture ${rows[0].invoice_number} a été émise.`,d.owner_email,`invoice-issued:${req.params.id}`);
      res.json({success:true,data:rows[0]});
    }catch(error){next(error);}
  };

  addPayment=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
    const client=await this.db.connect();
    try{
      const id=req.params.id,amount=req.body?.amount,method=req.body?.method;
      const reference=typeof req.body?.reference==='string'?req.body.reference.trim().slice(0,120):null;
      const notes=typeof req.body?.notes==='string'?req.body.notes.trim().slice(0,1000):null;
      if(!UUID.test(id)||typeof amount!=='number'||!Number.isFinite(amount)||amount<=0||amount>1_000_000_000_000||!METHODS.has(method))
        return next(Errors.validation({field:'payment'}));
      await client.query('BEGIN');
      const {rows}=await client.query('SELECT id,invoice_number,amount_ttc,status FROM sales_invoice WHERE id=$1 FOR UPDATE',[id]);
      if(!rows[0]){await client.query('ROLLBACK');return next(Errors.notFound('invoice',id));}
      if(rows[0].status==='DRAFT'||rows[0].status==='CANCELLED'){await client.query('ROLLBACK');return next(Errors.validation({field:'invoice',message:'Cette facture ne peut pas recevoir de paiement.'}));}
      const paid=await client.query('SELECT COALESCE(SUM(amount),0) AS total FROM invoice_payment WHERE invoice_id=$1',[id]);
      const nextTotal=Number(paid.rows[0].total)+amount;
      if(nextTotal>Number(rows[0].amount_ttc)+0.01){await client.query('ROLLBACK');return next(Errors.validation({field:'amount',message:'Le paiement dépasse le solde restant.'}));}
      const {rows:payment}=await client.query(
        `INSERT INTO invoice_payment(invoice_id,amount,method,reference,received_by,notes)
         VALUES($1,$2,$3,$4,$5,$6) RETURNING id,amount,method,reference,paid_at`,
        [id,amount,method,reference,req.user!.id,notes]);
      const status=nextTotal>=Number(rows[0].amount_ttc)-0.01?'PAID':'PARTIAL';
      await client.query('UPDATE sales_invoice SET status=$2 WHERE id=$1',[id,status]);
      await client.query('COMMIT');
      const contact=await this.db.query(
        `SELECT c.email,qr.assigned_to,u.email AS owner_email FROM sales_invoice i
         JOIN quote_request qr ON qr.id=i.quote_request_id JOIN contact c ON c.id=qr.contact_id
         LEFT JOIN "user" u ON u.id=qr.assigned_to WHERE i.id=$1`,[id]);
      await this.notifications.enqueueEmail(String(contact.rows[0].email),'PAYMENT_RECEIVED',
        'Paiement enregistré',`Un paiement de ${amount} XAF a été enregistré pour la facture ${rows[0].invoice_number}. Solde restant : ${Math.max(0,Number(rows[0].amount_ttc)-nextTotal)} XAF.`,
        `payment-client:${payment[0].id}`);
      if(contact.rows[0].assigned_to)await this.notifications.notifyUser(String(contact.rows[0].assigned_to),'PAYMENT_RECEIVED',
        'Paiement reçu',`Un paiement a été enregistré pour la facture ${rows[0].invoice_number}.`,
        contact.rows[0].owner_email,`payment-user:${payment[0].id}`);
      res.status(201).json({success:true,data:{...payment[0],invoiceStatus:status,balance:Math.max(0,Number(rows[0].amount_ttc)-nextTotal)}});
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);next(error);}
    finally{client.release();}
  };
}
