import { Request, Response, NextFunction } from 'express';
import { Errors } from '../errors/AppError';
import { ExecutiveDashboardRepository } from '../repositories/ExecutiveDashboardRepository';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class ExecutiveDashboardController {
  constructor(private readonly repository: ExecutiveDashboardRepository) {}

  overview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const defaultFrom = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const from = typeof req.query.from === 'string' ? req.query.from : defaultFrom;
      const to = typeof req.query.to === 'string' ? req.query.to : today;
      if (!isDateOnly(from) || !isDateOnly(to) || from > to) {
        return next(Errors.validation({ field: 'date range' }));
      }
      const span = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
      if (span > 731 * 24 * 60 * 60 * 1000) {
        return next(Errors.validation({ field: 'date range', maxDays: 731 }));
      }
      res.json({ success: true, data: await this.repository.getOverview({ from, to }) });
    } catch (error) { next(error); }
  };
}

function isDateOnly(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
