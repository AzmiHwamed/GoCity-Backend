import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
  PORT: Joi.number().port().default(3000),
  API_PREFIX: Joi.string().default('api'),
  CORS_ORIGIN: Joi.string().default('*'),
  APP_URL: Joi.string().uri().default('http://localhost:5173'),
  GOOGLE_PLACES_API_KEY: Joi.string().allow('').optional(),
  TRAVELPAYOUTS_TOKEN: Joi.string().allow('').optional(),
  TRAVELPAYOUTS_MARKER: Joi.string().allow('').optional(),
  // Aviasales app partner links, created in the Travelpayouts dashboard (Tools > Links).
  AVIASALES_APP_LINK: Joi.string()
    .uri({ scheme: ['https'] })
    .allow('')
    .optional(),
  AVIASALES_APP_IOS_LINK: Joi.string()
    .uri({ scheme: ['https'] })
    .allow('')
    .optional(),
  AVIASALES_APP_ANDROID_LINK: Joi.string()
    .uri({ scheme: ['https'] })
    .allow('')
    .optional(),
  AIRALO_CLIENT_ID: Joi.string().allow('').optional(),
  AIRALO_CLIENT_SECRET: Joi.string().allow('').optional(),
  AIRALO_API_URL: Joi.string().uri().allow('').optional(),
  // Optional override for the Frankfurter currency API (defaults to https://api.frankfurter.dev/v2).
  FRANKFURTER_API_URL: Joi.string().uri().allow('').optional(),
  AI_PROGRAMME_SERVICE_URL: Joi.string().uri().allow('').optional(),
  AI_PROGRAMME_SERVICE_API_KEY: Joi.string().allow('').optional(),
  // ai_service base URL for translation (defaults to http://localhost:8001/ai).
  AI_TRANSLATION_SERVICE_URL: Joi.string().uri().allow('').optional(),
  // Optional Firebase Admin service-account JSON. Leave blank to keep FCM disabled.
  FIREBASE_SERVICE_ACCOUNT_JSON: Joi.string().allow('').optional(),
  // TravelerCore shared identity ("Continue as …" with SmartTravel). Leave blank to disable.
  TRAVELER_CORE_URL: Joi.string().uri().allow('').optional(),
  TRAVELER_CORE_CLIENT: Joi.string().allow('').optional(),
  // Public origin of this API; makes avatar URLs absolute for the shared TravelerCore profile.
  API_PUBLIC_URL: Joi.string().uri().allow('').optional(),
  // Moyasar payments for program fees (hosted invoice checkout).
  MOYASAR_BASE_URL: Joi.string().uri().allow('').optional(),
  MOYASAR_SECRET_KEY: Joi.string().allow('').optional(),
  MOYASAR_CALLBACK_URL: Joi.string().uri().allow('').optional(),
  MOYASAR_RETURN_URL: Joi.string().uri().allow('').optional(),
  MOYASAR_CURRENCIES: Joi.string().allow('').optional(),
  APP_BASE_URL: Joi.string().uri().allow('').optional(),

  DB_HOST: Joi.string().required(),
  DB_PORT: Joi.number().port().default(3306),
  DB_USERNAME: Joi.string().required(),
  DB_PASSWORD: Joi.string().allow('').required(),
  DB_DATABASE: Joi.string().required(),
  DB_SYNCHRONIZE: Joi.boolean().default(true),
  DB_LOGGING: Joi.boolean().default(false),
  DB_RUN_MIGRATIONS: Joi.boolean().default(false),

  JWT_SECRET: Joi.string().min(32).required(),
  JWT_EXPIRES_IN: Joi.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: Joi.number().integer().min(1).default(30),
  OTP_TTL_SECONDS: Joi.number().integer().min(60).default(600),
  OTP_MAX_ATTEMPTS: Joi.number().integer().min(1).default(5),
  RESET_TOKEN_TTL_SECONDS: Joi.number().integer().min(60).default(900),
  GOOGLE_OAUTH_CLIENT_ID: Joi.string().allow('').optional(),
  FACEBOOK_APP_ID: Joi.string().allow('').optional(),
  FACEBOOK_APP_SECRET: Joi.string().allow('').optional(),

  SMTP_HOST: Joi.string().allow('').optional(),
  SMTP_PORT: Joi.number().port().default(587),
  SMTP_SECURE: Joi.boolean().default(false),
  SMTP_USER: Joi.string().allow('').optional(),
  SMTP_PASS: Joi.string().allow('').optional(),
  MAIL_FROM: Joi.string().default('NestJS App <no-reply@example.com>'),

  MAX_FILE_SIZE_MB: Joi.number().positive().default(5),
  MAX_TRIP_IMAGES: Joi.number().integer().min(1).default(30),

  ADMIN_EMAIL: Joi.string().email().allow('').optional(),
  ADMIN_PASSWORD: Joi.string().allow('').optional(),

  SWAGGER_ENABLED: Joi.boolean().default(true),
  // Express 'trust proxy' value when behind a reverse proxy (e.g. loopback); unset = use the socket IP.
  TRUST_PROXY: Joi.string().allow('').optional(),
  SWAGGER_PATH: Joi.string().default('docs'),
});
