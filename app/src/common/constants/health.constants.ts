// Docker's healthcheck asks this from inside the container, so it listens on loopback only. The compose healthcheck
// repeats the port.
export const HEALTH_HOST = '127.0.0.1';
export const HEALTH_PORT = 3990;
export const HEALTH_PATH = '/health';
