'use strict';

const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * Load runtime configuration from environment variables with safe local defaults.
 * @param {NodeJS.ProcessEnv} env
 */
function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT || 3000),
    host: env.HOST || '127.0.0.1',
    dbPath: env.DB_PATH || path.join(ROOT_DIR, 'data', 'bijoux.sqlite'),
    uploadsDir: env.UPLOADS_DIR || path.join(ROOT_DIR, 'data', 'uploads'),
    sellerUsername: env.SELLER_USERNAME || 'vendeur',
    sellerPassword: env.SELLER_PASSWORD || 'garoua2026',
    sessionSecret: env.SESSION_SECRET || 'dev-local-session-secret-change-in-prod',
    reservationTtlMs: 48 * 60 * 60 * 1000,
    maxUploadBytes: 2 * 1024 * 1024
  };
}

module.exports = { loadConfig, ROOT_DIR };
