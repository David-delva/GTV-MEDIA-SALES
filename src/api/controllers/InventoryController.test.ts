import { NextFunction, Request, Response } from 'express';
import { InventoryController } from './InventoryController';

function harness(overrides: Record<string, unknown> = {}) {
  const repository = {
    getReferenceData: jest.fn().mockResolvedValue({ rateLines: [], programs: [], slots: [] }),
    listSlots: jest.fn().mockResolvedValue([]),
    createSlot: jest.fn(),
    updateSlot: jest.fn(),
    listReservations: jest.fn().mockResolvedValue([]),
    createReservation: jest.fn(),
    updateReservation: jest.fn(),
    ...overrides,
  };
  const controller = new InventoryController(repository as never);
  const response = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const next = jest.fn();
  return { controller, repository, response, next };
}

describe('InventoryController', () => {
  test('rejects an invalid date range before querying inventory', async () => {
    const { controller, repository, response, next } = harness();
    await controller.listSlots(
      { query: { from: '2026-12-20', to: '2026-12-01' } } as unknown as Request,
      response as unknown as Response,
      next as NextFunction
    );
    expect(repository.listSlots).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
  });

  test('rejects a duplicate or invalid time interval before creating a slot', async () => {
    const { controller, repository, response, next } = harness();
    await controller.createSlot(
      {
        body: {
          rateCardLineId: '40000000-0000-4000-8000-000000000001',
          serviceDate: '2026-12-01',
          startTime: '20:00',
          endTime: '19:00',
          capacity: 2,
        },
        user: { id: '30000000-0000-4000-8000-000000000001' },
      } as unknown as Request,
      response as unknown as Response,
      next as NextFunction
    );
    expect(repository.createSlot).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
  });

  test('rejects invalid reservation quantities', async () => {
    const { controller, repository, response, next } = harness();
    await controller.createReservation(
      {
        params: { id: '40000000-0000-4000-8000-000000000001' },
        body: { reference: 'GTV-2026-ABC123', quantity: 0 },
        user: { id: '30000000-0000-4000-8000-000000000001' },
      } as unknown as Request,
      response as unknown as Response,
      next as NextFunction
    );
    expect(repository.createReservation).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
  });
});
