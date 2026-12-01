// Turns the browser's self-description into plain words like "Chrome on Windows", and keeps only a hint of the address.
export const deviceLabel = (ua = '') => {
  const s = String(ua);
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'A browser';
  const os = /Android/.test(s) ? 'Android' : /iPhone|iPad|iPod/.test(s) ? 'iPhone or iPad' : /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : '';
  return (os ? `${browser} on ${os}` : browser).slice(0, 80);
};

export const ipHint = (ip = '') => {
  const s = String(ip).replace(/^::ffff:/, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return `${s.split('.').slice(0, 2).join('.')}.x.x`;
  if (s.includes(':')) return `${s.split(':').filter(Boolean).slice(0, 2).join(':')}::`;
  return '';
};
