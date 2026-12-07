import { HTTPTransportSigningOptions } from '@spalx/http-transport-adapter';

// The only service that sends this service's actions. Any other caller is refused, however it signs.
export const ACTION_CALLERS = ['api-gateway'];

// Signs this service's internal calls with its own key and checks who calls it. Refuses to start without either,
// rather than run every call unchecked.
export function transportSigningOptions(
  serviceName: string,
  env: NodeJS.ProcessEnv = process.env
): HTTPTransportSigningOptions {
  const privateKey = env.TRANSPORT_PRIVATE_KEY ?? '';
  const trustedKeys = env.TRANSPORT_TRUSTED_KEYS ?? '';
  if (!privateKey) {
    throw new Error('TRANSPORT_PRIVATE_KEY is not set');
  }
  if (!trustedKeys) {
    throw new Error('TRANSPORT_TRUSTED_KEYS is not set');
  }

  return { serviceName, privateKey, trustedKeys };
}
