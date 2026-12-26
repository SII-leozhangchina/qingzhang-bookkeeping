export function acceptsGzip(header = '') {
  let wildcard = false;
  for (const entry of header.toLowerCase().split(',')) {
    const [coding, weight] = entry.trim().split(/\s*;\s*q\s*=\s*/);
    const accepted = weight === undefined || Number(weight) > 0;
    if (coding === 'gzip') return accepted;
    if (coding === '*') wildcard = accepted;
  }
  return wildcard;
}
