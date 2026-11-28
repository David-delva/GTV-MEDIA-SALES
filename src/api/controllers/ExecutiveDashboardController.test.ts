import { NextFunction, Request, Response } from 'express';
import { ExecutiveDashboardController } from './ExecutiveDashboardController';

describe('ExecutiveDashboardController', () => {
  test('rejects inverted reporting periods', async () => {
    const repository = { getOverview: jest.fn() };
    const controller = new ExecutiveDashboardController(repository as never);
    const response = { json: jest.fn() };
    const next = jest.fn();

    await controller.overview(
      { query: { from: '2026-12-20', to: '2026-12-01' } } as unknown as Request,
      response as unknown as Response,
      next as NextFunction
    );

    expect(repository.getOverview).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
  });

  test('rejects reporting periods longer than two years', async () => {
    const repository = { getOverview: jest.fn() };
    const controller = new ExecutiveDashboardController(repository as never);
    const response = { json: jest.fn() };
    const next = jest.fn();

    await controller.overview(
      { query: { from: '2020-01-01', to: '2026-01-01' } } as unknown as Request,
      response as unknown as Response,
      next as NextFunction
    );

    expect(repository.getOverview).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
  });
});
