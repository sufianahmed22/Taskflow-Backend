export const normalizeLabels = (labels) => {
  if (!Array.isArray(labels)) return [];
  const seen = new Set();
  for (const l of labels) {
    if (typeof l !== 'string') continue;
    const v = l.trim().toLowerCase();
    if (v) seen.add(v);
  }
  return [...seen];
};

export const uniqueIds = (ids) => {
  if (!Array.isArray(ids)) return ids;
  return [...new Set(ids.map((i) => String(i)))];
};
