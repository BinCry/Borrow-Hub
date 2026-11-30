import { validateEnv } from './env.validation';

describe('validateEnv', () => {
  const validEnv = {
    NODE_ENV: 'production',
    HOST: '0.0.0.0',
    PORT: '3000',
    APP_URL: 'https://api.rentloop.vn',
    DATABASE_URL: 'postgresql://rentloop:super-secret-password@postgres:5432/rentloop?schema=public',
    JWT_ACCESS_SECRET: '12345678901234567890123456789012',
    JWT_REFRESH_SECRET: 'abcdefghijklmnopqrstuvwxyz123456',
    JWT_ACCESS_TTL: '15m',
    JWT_REFRESH_TTL: '30d',
    THROTTLE_TTL: '60',
    THROTTLE_LIMIT: '120',
    CACHE_TTL_MS: '60000',
    CACHE_KEY_PREFIX: 'rentloop',
    REDIS_URL: 'redis://redis:6379',
    PLATFORM_FEE_PERCENT: '5',
    OWNER_COMMISSION_PERCENT: '10',
    LATE_FEE_RATE: '10000',
    MAX_NEW_USER_ASSET_VALUE: '3000000',
    REVIEW_EDIT_HOURS: '24',
    CONTRACT_VERSION: 'v1',
    SMTP_HOST: 'smtp.example.com',
    SMTP_PORT: '587',
    SMTP_SECURE: 'false',
    SMTP_USER: 'rentloop',
    SMTP_PASSWORD: 'smtp-password',
    SMTP_FROM: 'RentLoop <no-reply@rentloop.vn>',
    PASSWORD_RESET_URL: 'https://rentloop.vn/reset-password',
    ACCOUNT_DELETION_URL: 'https://rentloop.vn/account-deletion',
    SUPPORT_EMAIL: 'support@rentloop.vn',
    CORS_ORIGINS: 'https://rentloop.vn',
    STORAGE_SIGNING_SECRET: 'storage-signing-secret-1234567890',
    LOG_TO_FILES: 'false',
    SWAGGER_ENABLED: 'false',
    REQUEST_LOG_RETENTION_DAYS: '30',
    SEPAY_ENABLED: 'true',
    SEPAY_MERCHANT_ID: 'SP-TEST-NV863845',
    SEPAY_API_KEY: 'spsk_test_rv1sS6xs74mALnH2GcTPRQv1G5iXfpt5',
    SEPAY_ACCOUNT_NUMBER: '0123456789',
    SEPAY_ACCOUNT_NAME: 'RENTLOOP COMPANY',
    SEPAY_BANK_NAME: 'Vietcombank',
    SEPAY_WEBHOOK_SECRET: 'sepay-webhook-secret-1234567890',
  };

  it('returns normalized configuration for valid environment values', () => {
    const result = validateEnv(validEnv);

    expect(result.NODE_ENV).toBe('production');
    expect(result.PORT).toBe(3000);
    expect(result.APP_URL).toBe('https://api.rentloop.vn');
    expect(result.REDIS_URL).toBe('redis://redis:6379');
    expect(result.CACHE_TTL_MS).toBe(60000);
    expect(result.PAYMENT_DEMO_ENABLED).toBe(false);
    expect(result.GEMINI_VISION_MODEL).toBe('gemini-3.6-flash');
  });

  it('rejects demo payment mode in production', () => {
    expect(() =>
      validateEnv({ ...validEnv, PAYMENT_DEMO_ENABLED: 'true' }),
    ).toThrow('PAYMENT_DEMO_ENABLED must be false in production');
  });

  it('rejects invalid redis urls', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        REDIS_URL: 'http://redis:6379',
      }),
    ).toThrow('REDIS_URL must start with redis:// or rediss://');
  });

  it('rejects short jwt secrets', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        JWT_ACCESS_SECRET: 'short-secret',
      }),
    ).toThrow('JWT_ACCESS_SECRET must be at least 24 characters long');
  });

  it('requires SMTP configuration in production', () => {
    const withoutSmtp = { ...validEnv };
    delete (withoutSmtp as Partial<typeof validEnv>).SMTP_HOST;

    expect(() => validateEnv(withoutSmtp)).toThrow(
      'Missing required environment variable: SMTP_HOST',
    );
  });

  it('allows development without SMTP configuration', () => {
    const developmentEnv: Record<string, string> = {
      ...validEnv,
      NODE_ENV: 'development',
    };

    for (const key of [
      'SMTP_HOST',
      'SMTP_PORT',
      'SMTP_SECURE',
      'SMTP_USER',
      'SMTP_PASSWORD',
      'SMTP_FROM',
      'PASSWORD_RESET_URL',
      'ACCOUNT_DELETION_URL',
      'SUPPORT_EMAIL',
    ]) {
      delete developmentEnv[key];
    }

    expect(validateEnv(developmentEnv).SMTP_HOST).toBeUndefined();
  });

  it('requires MinIO configuration when MinIO storage is enabled', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        STORAGE_PROVIDER: 'minio',
      }),
    ).toThrow('Missing required environment variable: MINIO_ENDPOINT');

    const result = validateEnv({
      ...validEnv,
      STORAGE_PROVIDER: 'minio',
      MINIO_ENDPOINT: 'minio',
      MINIO_PORT: '9000',
      MINIO_USE_SSL: 'false',
      MINIO_ACCESS_KEY: 'borrowhub-minio',
      MINIO_SECRET_KEY: 'minio-secret-with-at-least-32-chars',
      MINIO_BUCKET: 'borrowhub',
      MINIO_PUBLIC_BASE_URL: 'https://files.rentloop.vn',
    });

    expect(result.STORAGE_PROVIDER).toBe('minio');
    expect(result.MINIO_ENDPOINT).toBe('minio');
    expect(result.MINIO_PORT).toBe(9000);
    expect(result.MINIO_PUBLIC_BASE_URL).toBe('https://files.rentloop.vn');
  });
});
