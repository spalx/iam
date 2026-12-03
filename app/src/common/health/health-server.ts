import { createServer, Server } from 'http';

import { HEALTH_HOST, HEALTH_PATH, HEALTH_PORT } from '@/common/constants/health.constants';

// Started only once the service has finished starting, so an answer means the service is up.
export function startHealthServer(port: number = HEALTH_PORT): Promise<Server> {
  const server = createServer((req, res) => {
    res.writeHead(req.method === 'GET' && req.url === HEALTH_PATH ? 200 : 404);
    res.end();
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HEALTH_HOST, () => resolve(server));
  });
}
