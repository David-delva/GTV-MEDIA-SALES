import { Request, Response, NextFunction } from 'express';
import { QuoteWorkflowController } from './QuoteWorkflowController';

describe('QuoteWorkflowController', () => {
  test('rejects an invalid commercial stage transition', async () => {
    const repository = {
      listPipeline: jest.fn().mockResolvedValue([{
        reference: 'GTV-2026-ABCD1234',
        status: 'SOUMISE',
      }]),
      updateStatus: jest.fn(),
    };
    const controller = new QuoteWorkflowController(repository as never);
    const response = { json: jest.fn(), status: jest.fn().mockReturnThis() };
    const next = jest.fn();

    await controller.updateStatus(
      {
        params: { reference: 'GTV-2026-ABCD1234' },
        body: { status: 'ACCEPTE' },
        user: { id: '30000000-0000-4000-8000-000000000001', role: 'ADMIN' },
      } as unknown as Request,
      response as unknown as Response,
      next as NextFunction
    );

    expect(repository.updateStatus).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'PIPELINE_TRANSITION_INVALID', statusCode: 409 }));
  });
});
