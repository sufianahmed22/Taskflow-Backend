// The rest of the app only knows this small interface:
//   put(key, buffer, {contentType}), read(key), remove(key), signedUrl(key, seconds, downloadName) [if supported]
// Pick the provider with STORAGE_PROVIDER = supabase | local.  Without it: Supabase when its settings exist,
// the local folder while testing, otherwise "not set up" (uploads answer 503, everything else keeps working).
import { createLocalProvider } from './localProvider.js';
import { createSupabaseProvider } from './supabaseProvider.js';

let override = null; // tests can swap the provider
export const setStorageForTests = (provider) => {
  override = provider;
};

let cached = null;
let cachedKey = '';

export const getStorage = () => {
  if (override) return override;
  const wanted = String(process.env.STORAGE_PROVIDER || '').toLowerCase();
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = process.env.SUPABASE_BUCKET || 'attachments';
  const key = `${wanted}|${url}|${bucket}|${process.env.STORAGE_LOCAL_DIR || ''}|${Boolean(serviceKey)}`;
  if (cached !== null && cachedKey === key) return cached.provider;

  let provider = null;
  if (wanted === 'local' || (!wanted && !(url && serviceKey) && (process.env.VITEST || process.env.NODE_ENV === 'test'))) {
    provider = createLocalProvider();
  } else if ((wanted === 'supabase' || !wanted) && url && serviceKey) {
    provider = createSupabaseProvider({ url, serviceKey, bucket });
  }
  cached = { provider };
  cachedKey = key;
  return provider;
};
