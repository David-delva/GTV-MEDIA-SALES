import { Pool } from 'pg';
import { AppError } from '../errors/AppError';

export interface InventorySlotFilters {
  from: string;
  to: string;
  status?: 'OPEN' | 'CLOSED';
}

export class InventoryRepository {
  constructor(private readonly db: Pool) {}

  async getReferenceData() {
    const [rateLines, programs, slots] = await Promise.all([
      this.db.query(
        `SELECT rcl.id, rcl.rate_card_id, card.name AS rate_card_name,
                rcl.format_id, f.label AS format_label, f.category,
                rcl.channel, rcl.daypart, rcl.gross_price, rcl.currency,
                rcl.support_id, COALESCE(s.label, rcl.channel) AS support_label
         FROM rate_card_line rcl
         JOIN rate_card card ON card.id = rcl.rate_card_id
         JOIN format f ON f.id = rcl.format_id
         LEFT JOIN support s ON s.id = rcl.support_id
         WHERE card.status = 'ACTIVE'
           AND (card.valid_to IS NULL OR card.valid_to >= CURRENT_DATE)
           AND f.is_active = TRUE
         ORDER BY COALESCE(s.label, rcl.channel), f.label, rcl.daypart, card.name`
      ),
      this.db.query(
        `SELECT p.id, p.label, p.support_id,
                s.label AS support_label
         FROM program p
         JOIN support s ON s.id = p.support_id
         WHERE p.deleted_at IS NULL AND s.is_active = TRUE
         ORDER BY s.label, p.label`
      ),
      this.db.query(
        `SELECT sl.id, sl.program_id, sl.daypart_code,
                to_char(sl.start_time, 'HH24:MI') AS start_time,
                to_char(sl.end_time, 'HH24:MI') AS end_time,
                sl.days
         FROM slot sl
         JOIN program p ON p.id = sl.program_id
         WHERE p.deleted_at IS NULL
         ORDER BY p.label, sl.start_time NULLS LAST`
      ),
    ]);

    return {
      rateLines: rateLines.rows.map((row) => ({
        id: row.id as string,
        rateCardId: row.rate_card_id as string,
        rateCardName: row.rate_card_name as string,
        formatId: row.format_id as string,
        formatLabel: row.format_label as string,
        category: row.category as string,
        channel: row.channel as string,
        daypart: row.daypart as string,
        grossPrice: Number(row.gross_price),
        currency: row.currency as string,
        supportId: row.support_id as string | null,
        supportLabel: row.support_label as string,
      })),
      programs: programs.rows.map((row) => ({
        id: row.id as string,
        label: row.label as string,
        supportId: row.support_id as string,
        supportLabel: row.support_label as string,
      })),
      slots: slots.rows.map((row) => ({
        id: row.id as string,
        programId: row.program_id as string,
        daypart: row.daypart_code as string,
        startTime: row.start_time as string | null,
        endTime: row.end_time as string | null,
        days: Array.isArray(row.days) ? row.days as string[] : [],
      })),
    };
  }

  async listSlots(filters: InventorySlotFilters) {
    const values: unknown[] = [filters.from, filters.to];
    const statusClause = filters.status ? 'AND inv.status = $3' : '';
    if (filters.status) values.push(filters.status);
    const { rows } = await this.db.query(
      `SELECT inv.id, inv.rate_card_line_id, inv.program_id, inv.slot_id,
              to_char(inv.service_date, 'YYYY-MM-DD') AS service_date,
              to_char(inv.start_time, 'HH24:MI') AS start_time,
              to_char(inv.end_time, 'HH24:MI') AS end_time,
              inv.capacity, inv.status, inv.notes, inv.created_at, inv.updated_at,
              f.label AS format_label, f.category,
              rc.name AS rate_card_name, rcl.channel, rcl.daypart,
              rcl.gross_price, rcl.currency,
              COALESCE(s.label, rcl.channel) AS support_label,
              p.label AS program_label,
              COALESCE(SUM(res.quantity) FILTER (
                WHERE res.status = 'CONFIRMED'
                   OR (res.status = 'HELD' AND res.expires_at > NOW())
              ), 0)::integer AS reserved_units
       FROM ad_inventory_slot inv
       JOIN rate_card_line rcl ON rcl.id = inv.rate_card_line_id
       JOIN rate_card rc ON rc.id = rcl.rate_card_id
       JOIN format f ON f.id = rcl.format_id
       LEFT JOIN support s ON s.id = rcl.support_id
       LEFT JOIN program p ON p.id = inv.program_id
       LEFT JOIN ad_inventory_reservation res ON res.inventory_slot_id = inv.id
       WHERE inv.service_date BETWEEN $1::date AND $2::date
       ${statusClause}
       GROUP BY inv.id, f.label, f.category, rc.name, rcl.channel,
                rcl.daypart, rcl.gross_price, rcl.currency, s.label, p.label
       ORDER BY inv.service_date, inv.start_time, support_label, f.label`,
      values
    );

    return rows.map((row) => {
      const reservedUnits = Number(row.reserved_units);
      const capacity = Number(row.capacity);
      return {
        id: row.id as string,
        rateCardLineId: row.rate_card_line_id as string,
        programId: row.program_id as string | null,
        slotId: row.slot_id as string | null,
        serviceDate: row.service_date as string,
        startTime: row.start_time as string,
        endTime: row.end_time as string,
        capacity,
        reservedUnits,
        availableUnits: Math.max(0, capacity - reservedUnits),
        status: row.status as 'OPEN' | 'CLOSED',
        notes: row.notes as string | null,
        formatLabel: row.format_label as string,
        category: row.category as string,
        rateCardName: row.rate_card_name as string,
        channel: row.channel as string,
        daypart: row.daypart as string,
        grossPrice: Number(row.gross_price),
        currency: row.currency as string,
        supportLabel: row.support_label as string,
        programLabel: row.program_label as string | null,
      };
    });
  }

  async createSlot(input: {
    rateCardLineId: string;
    programId: string | null;
    slotId: string | null;
    serviceDate: string;
    startTime: string;
    endTime: string;
    capacity: number;
    notes: string | null;
    createdBy: string;
  }): Promise<string | null> {
    const { rows } = await this.db.query(
      `INSERT INTO ad_inventory_slot
         (rate_card_line_id, program_id, slot_id, service_date, start_time,
          end_time, capacity, notes, created_by)
       SELECT rcl.id, $2::uuid, $3::uuid, $4::date, $5::time,
              $6::time, $7, $8, $9
       FROM rate_card_line rcl
       JOIN rate_card rc ON rc.id = rcl.rate_card_id
       LEFT JOIN program p ON p.id = $2::uuid AND p.deleted_at IS NULL
       LEFT JOIN slot sl ON sl.id = $3::uuid AND sl.program_id = p.id
       WHERE rcl.id = $1
         AND rc.status = 'ACTIVE'
         AND $4::date >= CURRENT_DATE
         AND rc.valid_from <= $4::date
         AND (rc.valid_to IS NULL OR rc.valid_to >= $4::date)
         AND ($2::uuid IS NULL OR (p.id IS NOT NULL AND
              (rcl.support_id IS NULL OR rcl.support_id = p.support_id)))
         AND ($3::uuid IS NULL OR ($2::uuid IS NOT NULL AND sl.id IS NOT NULL
              AND sl.start_time = $5::time AND sl.end_time = $6::time))
       RETURNING id`,
      [
        input.rateCardLineId, input.programId, input.slotId, input.serviceDate,
        input.startTime, input.endTime, input.capacity, input.notes, input.createdBy,
      ]
    );
    return rows[0] ? rows[0].id as string : null;
  }

  async updateSlot(id: string, input: {
    capacity: number;
    status: 'OPEN' | 'CLOSED';
    notes: string | null;
  }): Promise<boolean> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(
        'SELECT id FROM ad_inventory_slot WHERE id = $1 FOR UPDATE',
        [id]
      );
      if (!current.rows[0]) {
        await client.query('COMMIT');
        return false;
      }
      const reserved = await client.query(
        `SELECT COALESCE(SUM(quantity), 0)::integer AS total
         FROM ad_inventory_reservation
         WHERE inventory_slot_id = $1
           AND (status = 'CONFIRMED' OR (status = 'HELD' AND expires_at > NOW()))`,
        [id]
      );
      if (input.capacity < Number(reserved.rows[0].total)) {
        throw new AppError('INVENTORY_CAPACITY_CONFLICT', 'La capacité ne peut pas être inférieure aux unités déjà réservées.', 409);
      }
      if (input.status === 'CLOSED' && Number(reserved.rows[0].total) > 0) {
        throw new AppError('INVENTORY_SLOT_HAS_RESERVATIONS', 'Libérez ou confirmez les réservations avant de fermer ce créneau.', 409);
      }
      await client.query(
        `UPDATE ad_inventory_slot
         SET capacity = $2, status = $3, notes = $4, updated_at = NOW()
         WHERE id = $1`,
        [id, input.capacity, input.status, input.notes]
      );
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async listReservations() {
    const { rows } = await this.db.query(
      `SELECT res.id, res.inventory_slot_id, res.quote_request_id, res.quantity,
              CASE WHEN res.status = 'HELD' AND res.expires_at <= NOW()
                   THEN 'EXPIRED' ELSE res.status END AS status,
              res.expires_at, res.notes, res.created_at,
              qr.reference, a.company_name,
              to_char(inv.service_date, 'YYYY-MM-DD') AS service_date,
              to_char(inv.start_time, 'HH24:MI') AS start_time,
              to_char(inv.end_time, 'HH24:MI') AS end_time,
              f.label AS format_label, COALESCE(s.label, rcl.channel) AS support_label
       FROM ad_inventory_reservation res
       JOIN ad_inventory_slot inv ON inv.id = res.inventory_slot_id
       JOIN rate_card_line rcl ON rcl.id = inv.rate_card_line_id
       JOIN format f ON f.id = rcl.format_id
       LEFT JOIN support s ON s.id = rcl.support_id
       JOIN quote_request qr ON qr.id = res.quote_request_id
       JOIN advertiser a ON a.id = qr.advertiser_id
       WHERE (res.status = 'CONFIRMED' OR (res.status = 'HELD' AND res.expires_at > NOW()))
       ORDER BY inv.service_date, inv.start_time, res.created_at DESC
       LIMIT 250`
    );
    return rows.map((row) => ({
      id: row.id as string,
      inventorySlotId: row.inventory_slot_id as string,
      quoteRequestId: row.quote_request_id as string,
      quantity: Number(row.quantity),
      status: row.status as 'HELD' | 'CONFIRMED' | 'EXPIRED',
      expiresAt: row.expires_at ? String(row.expires_at) : null,
      notes: row.notes as string | null,
      reference: row.reference as string,
      companyName: row.company_name as string,
      serviceDate: row.service_date as string,
      startTime: row.start_time as string,
      endTime: row.end_time as string,
      formatLabel: row.format_label as string,
      supportLabel: row.support_label as string,
    }));
  }

  async createReservation(input: {
    inventorySlotId: string;
    reference: string;
    quantity: number;
    notes: string | null;
    createdBy: string;
  }): Promise<string> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const slot = await client.query(
        `SELECT id, capacity, status, service_date
         FROM ad_inventory_slot WHERE id = $1 FOR UPDATE`,
        [input.inventorySlotId]
      );
      if (!slot.rows[0]) throw new AppError('INVENTORY_NOT_FOUND', 'Créneau introuvable.', 404);
      if (slot.rows[0].status !== 'OPEN' || String(slot.rows[0].service_date).slice(0, 10) < new Date().toISOString().slice(0, 10)) {
        throw new AppError('INVENTORY_CLOSED', 'Ce créneau n’est plus réservable.', 409);
      }

      const request = await client.query(
        `SELECT id
         FROM quote_request
         WHERE reference = $1
           AND deleted_at IS NULL
           AND status NOT IN ('REFUSE', 'EXPIRE', 'CLOS', 'CLOSED_LOST')
         FOR SHARE`,
        [input.reference]
      );
      if (!request.rows[0]) throw new AppError('QUOTE_REQUEST_NOT_RESERVABLE', 'Demande introuvable ou non réservable.', 404);

      await client.query(
        `UPDATE ad_inventory_reservation
         SET status = 'EXPIRED', updated_at = NOW()
         WHERE inventory_slot_id = $1 AND status = 'HELD' AND expires_at <= NOW()`,
        [input.inventorySlotId]
      );
      const used = await client.query(
        `SELECT COALESCE(SUM(quantity), 0)::integer AS total
         FROM ad_inventory_reservation
         WHERE inventory_slot_id = $1 AND status IN ('HELD', 'CONFIRMED')`,
        [input.inventorySlotId]
      );
      const remaining = Number(slot.rows[0].capacity) - Number(used.rows[0].total);
      if (input.quantity > remaining) {
        throw new AppError('INVENTORY_CAPACITY_CONFLICT', `Capacité insuffisante : ${Math.max(0, remaining)} unité(s) disponible(s).`, 409);
      }

      const reservation = await client.query(
        `INSERT INTO ad_inventory_reservation
           (inventory_slot_id, quote_request_id, quantity, status, expires_at, notes, created_by)
         VALUES ($1, $2, $3, 'HELD', NOW() + INTERVAL '48 hours', $4, $5)
         RETURNING id`,
        [input.inventorySlotId, request.rows[0].id, input.quantity, input.notes, input.createdBy]
      );
      await client.query('COMMIT');
      return reservation.rows[0].id as string;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async updateReservation(id: string, status: 'CONFIRMED' | 'RELEASED', updatedBy: string): Promise<boolean> {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(
        `SELECT res.id, res.status, res.expires_at, inv.status AS slot_status
         FROM ad_inventory_reservation res
         JOIN ad_inventory_slot inv ON inv.id = res.inventory_slot_id
         WHERE res.id = $1
         FOR UPDATE OF res, inv`,
        [id]
      );
      const row = current.rows[0];
      if (!row) {
        await client.query('COMMIT');
        return false;
      }
      if (status === 'CONFIRMED' &&
          (row.status !== 'HELD' || !row.expires_at || new Date(row.expires_at).getTime() <= Date.now() || row.slot_status !== 'OPEN')) {
        throw new AppError('RESERVATION_NOT_CONFIRMABLE', 'La réservation a expiré ou le créneau est fermé.', 409);
      }
      if (status === 'RELEASED' && !['HELD', 'CONFIRMED'].includes(row.status as string)) {
        throw new AppError('RESERVATION_NOT_ACTIVE', 'Cette réservation n’est plus active.', 409);
      }
      const result = await client.query(
        `UPDATE ad_inventory_reservation
         SET status = $2,
             expires_at = CASE WHEN $2 = 'CONFIRMED' THEN NULL ELSE expires_at END,
             updated_by = $3,
             updated_at = NOW()
         WHERE id = $1`,
        [id, status, updatedBy]
      );
      await client.query('COMMIT');
      return result.rowCount === 1;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
