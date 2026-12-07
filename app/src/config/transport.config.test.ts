import { ACTION_CALLERS, transportSigningOptions } from './transport.config';

describe('transportSigningOptions', () => {
  describe('should_sign_as_the_service_when_both_keys_are_set', () => {
    it('should give the service name, its private key and the trusted keys', () => {
      // Act
      const options = transportSigningOptions('some-service', {
        TRANSPORT_PRIVATE_KEY: 'private-1',
        TRANSPORT_TRUSTED_KEYS: 'caller:public-1',
      });

      // Assert
      expect(options).toEqual({ serviceName: 'some-service', privateKey: 'private-1', trustedKeys: 'caller:public-1' });
    });
  });

  describe('should_refuse_to_start_when_a_key_is_missing', () => {
    it('should throw an error that names TRANSPORT_PRIVATE_KEY', () => {
      // Act + Assert
      expect(() => transportSigningOptions('some-service', { TRANSPORT_TRUSTED_KEYS: 'caller:public-1' })).toThrow(
        'TRANSPORT_PRIVATE_KEY is not set'
      );
    });

    it('should throw an error that names TRANSPORT_TRUSTED_KEYS', () => {
      // Act + Assert
      expect(() => transportSigningOptions('some-service', { TRANSPORT_PRIVATE_KEY: 'private-1' })).toThrow(
        'TRANSPORT_TRUSTED_KEYS is not set'
      );
    });
  });
});

describe('ACTION_CALLERS', () => {
  it('should allow only api-gateway', () => {
    // Assert
    expect(ACTION_CALLERS).toEqual(['api-gateway']);
  });
});
