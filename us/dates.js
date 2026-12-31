const DAY = 86400000;
const parse = (iso) => iso.split('-').map(Number);
const utc = (y, m, d) => Date.UTC(y, m, d);
const parts = (now) => [now.getFullYear(), now.getMonth(), now.getDate()];

export function todayIso(now = new Date()) {
  const [y, m, d] = parts(now);
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function daysSince(iso, now = new Date()) {
  const [y, m, d] = parse(iso);
  return Math.round((utc(...parts(now)) - utc(y, m - 1, d)) / DAY);
}

// Same day n months later, held to the month's end (Jan 31 -> Feb 28).
function addMonths(iso, n) {
  const [y, m, d] = parse(iso);
  const last = new Date(utc(y, m - 1 + n + 1, 0)).getUTCDate();
  return utc(y, m - 1 + n, Math.min(d, last));
}

export function spelledOut(iso, now = new Date()) {
  const today = utc(...parts(now));
  const [y, m] = parse(iso);
  let months = Math.max(0, (now.getFullYear() - y) * 12 + now.getMonth() - (m - 1));
  if (months && addMonths(iso, months) > today) months--;
  const days = Math.round((today - addMonths(iso, months)) / DAY);
  const say = (n, w) => (n ? [`${n} ${w}${n === 1 ? '' : 's'}`] : []);
  return [...say(Math.floor(months / 12), 'year'), ...say(months % 12, 'month'), ...say(days, 'day')]
    .join(', ') || 'Day one';
}

export function nextAnniversary(iso, now = new Date()) {
  const today = utc(...parts(now));
  let years = Math.max(1, now.getFullYear() - parse(iso)[0]);
  if (addMonths(iso, years * 12) < today) years++;
  const at = addMonths(iso, years * 12);
  return { years, inDays: Math.round((at - today) / DAY), date: new Date(at) };
}
