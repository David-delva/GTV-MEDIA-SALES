import { Request, Response, NextFunction } from 'express';
import { AppError, Errors } from '../errors/AppError';
import { InventoryRepository } from '../repositories/InventoryRepository';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export class InventoryController {
  constructor(private readonly repository: InventoryRepository) {}

  referenceData = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.json({ success: true, data: await this.repository.getReferenceData() });
    } catch (error) { next(error); }
  };

  listSlots = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const from = typeof req.query.from === 'string' ? req.query.from : today;
      const defaultTo = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const to = typeof req.query.to === 'string' ? req.query.to : defaultTo;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      if (!isDateOnly(from) || !isDateOnly(to) || to < from || (status && !['OPEN', 'CLOSED'].includes(status))) {
        return next(Errors.validation({ field: 'date/status filter' }));
      }
      res.json({ success: true, data: await this.repository.listSlots({ from, to, status: status as 'OPEN' | 'CLOSED' | undefined }) });
    } catch (error) { next(error); }
  };

  createSlot = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        return next(Errors.validation({ field: 'body' }));
      }
      const body = req.body as Record<string, unknown>;
      const rateCardLineId = typeof body.rateCardLineId === 'string' ? body.rateCardLineId : '';
      const programId = body.programId === null || body.programId === undefined || body.programId === '' ? null : body.programId;
      const slotId = body.slotId === null || body.slotId === undefined || body.slotId === '' ? null : body.slotId;
      const serviceDate = typeof body.serviceDate === 'string' ? body.serviceDate : '';
      const startTime = typeof body.startTime === 'string' ? body.startTime : '';
      const endTime = typeof body.endTime === 'string' ? body.endTime : '';
      const capacity = Number(body.capacity);
      const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
      if (!UUID_PATTERN.test(rateCardLineId) ||
          (programId !== null && (typeof programId !== 'string' || !UUID_PATTERN.test(programId))) ||
          (slotId !== null && (typeof slotId !== 'string' || !UUID_PATTERN.test(slotId))) ||
          !isDateOnly(serviceDate) || !TIME_PATTERN.test(startTime) || !TIME_PATTERN.test(endTime) || endTime <= startTime ||
          !Number.isInteger(capacity) || capacity < 1 || capacity > 10000 || notes.length > 500) {
        return next(Errors.validation({ field: 'inventory slot' }));
      }
      if (slotId && !programId) return next(Errors.validation({ field: 'programId' }));
      const id = await this.repository.createSlot({
        rateCardLineId,
        programId: programId as string | null,
        slotId: slotId as string | null,
        serviceDate,
        startTime,
        endTime,
        capacity,
        notes: notes || null,
        createdBy: req.user!.id,
      });
      if (!id) {
        return next(Errors.validation({
          message: 'Ligne tarifaire inactive ou programme/créneau incompatible avec le support sélectionné.',
        }));
      }
      res.status(201).json({ success: true, data: { id } });
    } catch (error) {
      if (isUniqueViolation(error)) {
        return next(new AppError('INVENTORY_SLOT_DUPLICATE', 'Un créneau existe déjà pour cette offre, cette date et cette heure.', 409));
      }
      next(error);
    }
  };

  updateSlot = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const capacity = Number(body?.capacity);
      const status = body?.status;
      const notes = body?.notes;
      if (!UUID_PATTERN.test(id) || !Number.isInteger(capacity) || capacity < 1 || capacity > 10000 ||
          !['OPEN', 'CLOSED'].includes(String(status)) ||
          (notes !== null && notes !== undefined && typeof notes !== 'string') ||
          (typeof notes === 'string' && notes.trim().length > 500)) {
        return next(Errors.validation({ field: 'inventory slot update' }));
      }
      const updated = await this.repository.updateSlot(id, {
        capacity,
        status: status as 'OPEN' | 'CLOSED',
        notes: typeof notes === 'string' && notes.trim() ? notes.trim() : null,
      });
      if (!updated) return next(Errors.notFound('inventory_slot', id));
      res.json({ success: true, data: { id, capacity, status } });
    } catch (error) { next(error); }
  };

  listReservations = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.json({ success: true, data: await this.repository.listReservations() });
    } catch (error) { next(error); }
  };

  createReservation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const reference = typeof body?.reference === 'string' ? body.reference.trim() : '';
      const quantity = Number(body?.quantity);
      const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';
      if (!UUID_PATTERN.test(id) || !reference || reference.length > 30 ||
          !Number.isInteger(quantity) || quantity < 1 || quantity > 10000 || notes.length > 500) {
        return next(Errors.validation({ field: 'reservation' }));
      }
      const reservationId = await this.repository.createReservation({
        inventorySlotId: id,
        reference,
        quantity,
        notes: notes || null,
        createdBy: req.user!.id,
      });
      res.status(201).json({ success: true, data: { id: reservationId } });
    } catch (error) { next(error); }
  };

  updateReservation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params;
      const status = (req.body as Record<string, unknown> | undefined)?.status;
      if (!UUID_PATTERN.test(id) || !['CONFIRMED', 'RELEASED'].includes(String(status))) {
        return next(Errors.validation({ field: 'reservation status' }));
      }
      const updated = await this.repository.updateReservation(id, status as 'CONFIRMED' | 'RELEASED', req.user!.id);
      if (!updated) return next(Errors.notFound('inventory_reservation', id));
      res.json({ success: true, data: { id, status } });
    } catch (error) { next(error); }
  };
}

function isDateOnly(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === '23505');
}
