import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CLIENTS_FILE = path.resolve(__dirname, '..', 'config', 'clients.local.json');

/**
 * Loads client login credentials from local gitignored config (`scripts/config/clients.local.json`)
 * or environment variables (`BIZTRAQ_USER`, `BIZTRAQ_PASS`).
 */
export function resolveCredentials({ clientName, clientsFile = DEFAULT_CLIENTS_FILE, allowEnvFallback = true } = {}) {
  const envUser = process.env.BIZTRAQ_USER || '';
  const envPass = process.env.BIZTRAQ_PASS || '';

  if (clientName) {
    const key = String(clientName).trim().toLowerCase();
    if (fs.existsSync(clientsFile)) {
      const map = JSON.parse(fs.readFileSync(clientsFile, 'utf8'));
      const entry = map[key];
      if (entry) {
        return {
          username: entry.username,
          password: entry.password,
          label: entry.label || key,
          source: 'clients.local.json',
        };
      }
      if (allowEnvFallback && envUser && envPass) {
        return {
          username: envUser,
          password: envPass,
          label: `${key} (env)`,
          source: 'env',
        };
      }
      const available = Object.keys(map).join(', ');
      throw new Error(
        `No stored credentials for client "${clientName}". Available in clients.local.json: ${available || '(none)'}. ` +
        `Either add "${key}" to scripts/config/clients.local.json or set BIZTRAQ_USER and BIZTRAQ_PASS.`,
      );
    }
    if (allowEnvFallback && envUser && envPass) {
      return {
        username: envUser,
        password: envPass,
        label: `${key} (env)`,
        source: 'env',
      };
    }
    throw new Error(`Client config file not found: ${clientsFile} (and BIZTRAQ_USER/BIZTRAQ_PASS not set).`);
  }

  return {
    username: envUser,
    password: envPass,
    label: envUser ? 'env' : '',
    source: envUser ? 'env' : 'none',
  };
}

/**
 * Checks whether credentials exist for a client without returning secret values.
 */
export function describeCredentialAvailability(clientName, clientsFile = DEFAULT_CLIENTS_FILE) {
  const key = String(clientName || '').trim().toLowerCase();
  if (key && fs.existsSync(clientsFile)) {
    const map = JSON.parse(fs.readFileSync(clientsFile, 'utf8'));
    if (map[key]?.username && map[key]?.password) {
      return { available: true, source: 'clients.local.json', username: map[key].username };
    }
  }
  if (process.env.BIZTRAQ_USER && process.env.BIZTRAQ_PASS) {
    return { available: true, source: 'env', username: process.env.BIZTRAQ_USER };
  }
  return { available: false, source: 'missing', username: '' };
}
