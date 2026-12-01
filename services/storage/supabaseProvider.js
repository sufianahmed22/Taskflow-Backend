// Supabase Storage. The service key stays on the server: it is never logged, never sent to the browser.
// The bucket must be PRIVATE. Files are only reachable through short-lived signed addresses we hand out
// after our own permission checks.
export const createSupabaseProvider = ({ url, serviceKey, bucket }) => {
  let client = null;
  const getBucket = async () => {
    if (!client) {
      const { createClient } = await import('@supabase/supabase-js');
      client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    }
    return client.storage.from(bucket);
  };

  // Error messages from the library never contain the key, but we pass on only the message anyway
  const fail = (what, error) => {
    const e = new Error(`Storage ${what} failed: ${error?.message || 'unknown error'}`);
    e.storageStatus = error?.statusCode || error?.status;
    return e;
  };

  return {
    name: 'supabase',
    supportsSignedUrls: true,
    async put(key, buffer, { contentType } = {}) {
      const { error } = await (await getBucket()).upload(key, buffer, { contentType, upsert: false });
      if (error) throw fail('upload', error);
    },
    async signedUrl(key, seconds = 300, downloadName) {
      const { data, error } = await (await getBucket()).createSignedUrl(key, seconds, downloadName ? { download: downloadName } : undefined);
      if (error || !data?.signedUrl) throw fail('link', error);
      return data.signedUrl;
    },
    async read(key) {
      const { data, error } = await (await getBucket()).download(key);
      if (error) throw fail('download', error);
      return Buffer.from(await data.arrayBuffer());
    },
    async remove(key) {
      const { error } = await (await getBucket()).remove([key]);
      if (error) throw fail('delete', error);
    },
  };
};
