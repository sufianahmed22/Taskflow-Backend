// Stores files in a folder on this machine. For development and tests only (production uses Supabase).
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

export const createLocalProvider = (rootDir) => {
  const root = path.resolve(rootDir || process.env.STORAGE_LOCAL_DIR || path.join(os.tmpdir(), 'taskflow-uploads'));

  // A key can never point outside the root folder
  const full = (key) => {
    const target = path.resolve(root, String(key));
    if (!target.startsWith(root + path.sep)) throw new Error('Bad storage key');
    return target;
  };

  return {
    name: 'local',
    supportsSignedUrls: false,
    async put(key, buffer) {
      const file = full(key);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, buffer, { flag: 'wx' });
    },
    async read(key) {
      return fs.readFile(full(key));
    },
    async remove(key) {
      try {
        await fs.unlink(full(key));
      } catch (err) {
        if (err.code !== 'ENOENT') throw err; // already gone is fine
      }
    },
    async exists(key) {
      try {
        await fs.access(full(key));
        return true;
      } catch {
        return false;
      }
    },
    root,
  };
};
