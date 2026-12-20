export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const pin = String(req.query.pin || '').trim();
  if (!/^\d{6}$/.test(pin)) return res.status(400).json({ error: 'Invalid pincode' });

  const unchecked = { serviceable: true, cod: true, prepaid: true, checked: false };
  const token = process.env.DELHIVERY_TOKEN;
  if (!token) return res.json(unchecked);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const r = await fetch(`https://track.delhivery.com/c/api/pin-codes/json/?filter_codes=${pin}`, {
      headers: { Authorization: `Token ${token}`, Accept: 'application/json' },
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error('Delhivery HTTP ' + r.status);
    const data = await r.json();
    const pc = data.delivery_codes && data.delivery_codes[0] && data.delivery_codes[0].postal_code;

    let result;
    if (!pc) {
      result = { serviceable: false, cod: false, prepaid: false, checked: true };
    } else {
      const embargo = /embargo/i.test(pc.remarks || '');
      const cod = pc.cod === 'Y' && !embargo;
      const prepaid = pc.pre_paid === 'Y' && !embargo;
      result = { serviceable: cod || prepaid, cod, prepaid, checked: true };
    }
    res.setHeader('Cache-Control', 'public, s-maxage=3600, max-age=600');
    return res.json(result);
  } catch (err) {
    console.error('pincode:', err.message);
    res.setHeader('Cache-Control', 'no-store');
    return res.json(unchecked);
  } finally {
    clearTimeout(timer);
  }
}
