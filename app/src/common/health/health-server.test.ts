import { EventEmitter } from 'events';
import { createServer, IncomingMessage, ServerResponse } from 'http';

import { HEALTH_HOST, HEALTH_PATH, HEALTH_PORT } from '@/common/constants/health.constants';
import { startHealthServer } from './health-server';

jest.mock('http', () => ({
  ...jest.requireActual('http'),
  createServer: jest.fn(),
}));

type RequestHandler = (req: IncomingMessage, res: ServerResponse) => void;

// Stands in for the node:http server, so no socket is opened.
class ServerStub extends EventEmitter {
  listen = jest.fn((_port: number, _host: string, callback: () => void) => {
    if (this.listenError) {
      this.emit('error', this.listenError);
    } else {
      callback();
    }
    return this;
  });

  constructor(private readonly listenError?: Error) {
    super();
  }
}

function useServerStub(stub: ServerStub = new ServerStub()): ServerStub {
  jest.mocked(createServer).mockReturnValue(stub as never);
  return stub;
}

function statusFor(method: string, url: string): number {
  const handler = jest.mocked(createServer).mock.calls[0][0] as unknown as RequestHandler;
  const res = { writeHead: jest.fn(), end: jest.fn() };
  handler({ method, url } as IncomingMessage, res as unknown as ServerResponse);
  expect(res.end).toHaveBeenCalled();
  return res.writeHead.mock.calls[0][0] as number;
}

describe('HealthServer - startHealthServer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('listens on the health port of the loopback address', async () => {
    const stub = useServerStub();

    const server = await startHealthServer();

    expect(server).toBe(stub);
    expect(stub.listen).toHaveBeenCalledWith(HEALTH_PORT, HEALTH_HOST, expect.any(Function));
    expect(HEALTH_HOST).toBe('127.0.0.1');
  });

  it('listens on the port it is given', async () => {
    const stub = useServerStub();

    await startHealthServer(4567);

    expect(stub.listen).toHaveBeenCalledWith(4567, HEALTH_HOST, expect.any(Function));
  });

  it('answers GET on the health path with 200', async () => {
    useServerStub();
    await startHealthServer();

    expect(statusFor('GET', HEALTH_PATH)).toBe(200);
  });

  it('answers any other path with 404', async () => {
    useServerStub();
    await startHealthServer();

    expect(statusFor('GET', '/')).toBe(404);
  });

  it('answers any other method with 404', async () => {
    useServerStub();
    await startHealthServer();

    expect(statusFor('POST', HEALTH_PATH)).toBe(404);
  });

  it('fails when the port cannot be bound', async () => {
    useServerStub(new ServerStub(new Error('listen EADDRINUSE: address already in use 127.0.0.1:3990')));

    await expect(startHealthServer()).rejects.toThrow(/EADDRINUSE/);
  });
});
