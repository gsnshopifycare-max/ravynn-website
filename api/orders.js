import { neon } from '@neondatabase/serverless';

// Public Firebase web API key (the same one the site already ships to browsers).
const FIREBASE_KEY = process.env.FIREBASE_API_KEY || 'AIzaSyCLJ4PwOPprXEQ5wfzVWmdzcCe-2dAfM8U';

// Verifies the customer's Firebase login token and returns { uid, email } or null.
async function verifyUser(req) {
  const h = String(req.headers.authorization || '');
  const idToken = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!idToken) return null;
  try {
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Referer: 'https://ravynn.in/' },
      body: JSON.stringify({ idToken }),
    });
    if (!r.ok) return null;
    const d = await r.json();
    const u = d.users && d.users[0];
    return u ? { uid: u.localId, email: u.email || '' } : null;
  } catch { return null; }
}

function accountStatus(o) {
  const pay = String(o.payment_status || '').toLowerCase();
  const ful = String(o.fulfillment_status || '').toLowerCase();
  const dlv = String(o.delhivery_status || '').toLowerCase();
  if (pay === 'cancelled') return 'cancelled';
  if (dlv === 'delivered' || ful === 'delivered') return 'delivered';
  if (ful === 'shipped' || ful === 'fulfilled' || ['in-transit', 'dispatched', 'picked-up'].includes(dlv)) return 'shipped';
  if (pay === 'paid' || o.awb_number) return 'confirmed';
  return 'pending';
}

function accountOrder(o) {
  let items = o.items, addr = o.address;
  try { if (typeof items === 'string') items = JSON.parse(items); } catch { items = []; }
  try { if (typeof addr === 'string') addr = JSON.parse(addr); } catch { addr = {}; }
  items = Array.isArray(items) ? items : [];
  addr = addr || {};
  const total = Number(o.amount) || 0;
  const subtotal = items.reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.qty) || 1), 0) || total;
  return {
    orderId: o.id,
    _docId: o.id,
    createdAt: o.created_at,
    status: accountStatus(o),
    items,
    total,
    subtotal,
    discount: subtotal > total ? subtotal - total : 0,
    shipping: total > subtotal ? total - subtotal : 0,
    tracking_id: o.awb_number || o.tracking_number || null,
    courier: o.awb_number ? 'Delhivery' : null,
    customer: { name: o.customer_name || addr.name || '', phone: o.customer_phone || '', address: addr.address || '', city: addr.city || '', state: addr.state || '', pincode: addr.pincode || '' },
  };
}

async function ensureAccountTables(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS registered_customers (
      id BIGSERIAL PRIMARY KEY, uid TEXT UNIQUE, name TEXT, email TEXT, phone TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`;
  await sql`ALTER TABLE registered_customers ADD COLUMN IF NOT EXISTS address TEXT`;
  await sql`ALTER TABLE registered_customers ADD COLUMN IF NOT EXISTS city TEXT`;
  await sql`ALTER TABLE registered_customers ADD COLUMN IF NOT EXISTS pincode TEXT`;
  await sql`ALTER TABLE registered_customers ADD COLUMN IF NOT EXISTS state TEXT`;
  await sql`
    CREATE TABLE IF NOT EXISTS wallet_transactions (
      id BIGSERIAL PRIMARY KEY, phone TEXT, amount NUMERIC NOT NULL, description TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS customer_requests (
      id BIGSERIAL PRIMARY KEY, uid TEXT, order_id TEXT, type TEXT, reason TEXT, comment TEXT,
      phone TEXT, email TEXT, name TEXT, status TEXT DEFAULT 'pending', created_at TIMESTAMPTZ DEFAULT NOW()
    )`;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Admin-Key, x-admin-key, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const sql = neon(process.env.DATABASE_URL);

  // Public: cancel order by customer (verified by phone)
  if (req.method === 'POST' && req.query.cancel_order === '1') {
    const { orderId, phone } = req.body || {};
    if (!orderId || !phone) return res.status(400).json({ error: 'Missing fields' });
    const normalized = String(phone).replace(/\D/g, '').slice(-10);
    if (normalized.length !== 10) return res.status(400).json({ error: 'Invalid phone' });
    try {
      const rows = await sql`SELECT id, payment_status, customer_phone FROM orders WHERE id = ${orderId} LIMIT 1`;
      const order = rows[0];
      if (!order) return res.status(404).json({ error: 'Order not found' });
      const orderPhone = String(order.customer_phone || '').replace(/\D/g, '').slice(-10);
      if (orderPhone !== normalized) return res.status(403).json({ error: 'Phone mismatch' });
      if (!['pending', 'confirmed'].includes(order.payment_status)) {
        return res.status(400).json({ error: 'Order cannot be cancelled' });
      }
      await sql`UPDATE orders SET payment_status = 'cancelled' WHERE id = ${orderId}`;
      return res.json({ success: true });
    } catch { return res.status(500).json({ error: 'Server error' }); }
  }

  // Customer account (requires a valid Firebase login token): profile, orders and requests
  if (req.query.account === '1' || req.query.profile === '1' || req.query.request === '1') {
    const user = await verifyUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in again' });
    const phone10Of = v => String(v || '').replace(/\D/g, '').slice(-10);
    try {
      await ensureAccountTables(sql);

      if (req.method === 'GET' && req.query.account === '1') {
        const rows = await sql`SELECT * FROM registered_customers WHERE uid = ${user.uid} LIMIT 1`;
        const p = rows[0] || {};
        const phone = phone10Of(p.phone);
        let orders = [];
        if (phone.length === 10) {
          const found = await sql`
            SELECT * FROM orders
            WHERE RIGHT(REGEXP_REPLACE(customer_phone, '[^0-9]', '', 'g'), 10) = ${phone}
            ORDER BY created_at DESC LIMIT 100`;
          orders = found.map(accountOrder);
        }
        let wallet = { balance: 0, transactions: [] };
        if (phone.length === 10) {
          const tx = await sql`
            SELECT amount, description, created_at FROM wallet_transactions
            WHERE RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) = ${phone}
            ORDER BY created_at DESC LIMIT 100`;
          wallet = {
            balance: tx.reduce((sum, t) => sum + Number(t.amount), 0),
            transactions: tx.map(t => ({ amount: Number(t.amount), type: Number(t.amount) >= 0 ? 'credit' : 'debit', description: t.description || '', date: t.created_at })),
          };
        }
        return res.json({
          profile: { name: p.name || '', email: user.email, phone: phone.length === 10 ? phone : '', address: p.address || '', city: p.city || '', pincode: p.pincode || '', state: p.state || '' },
          orders,
          wallet,
        });
      }

      if (req.method === 'POST' && req.query.profile === '1') {
        const b = req.body || {};
        const phone = b.phone === undefined ? null : phone10Of(b.phone);
        if (phone !== null && phone !== '' && phone.length !== 10) return res.status(400).json({ error: 'Please enter a valid 10-digit mobile number.' });
        const clean = v => (v === undefined || v === null) ? null : String(v).trim().slice(0, 200);
        await sql`
          INSERT INTO registered_customers (uid, name, email, phone, address, city, pincode, state)
          VALUES (${user.uid}, ${clean(b.name)}, ${user.email}, ${phone || null}, ${clean(b.address)}, ${clean(b.city)}, ${clean(b.pincode)}, ${clean(b.state)})
          ON CONFLICT (uid) DO UPDATE SET
            name = COALESCE(EXCLUDED.name, registered_customers.name),
            email = EXCLUDED.email,
            phone = COALESCE(EXCLUDED.phone, registered_customers.phone),
            address = COALESCE(EXCLUDED.address, registered_customers.address),
            city = COALESCE(EXCLUDED.city, registered_customers.city),
            pincode = COALESCE(EXCLUDED.pincode, registered_customers.pincode),
            state = COALESCE(EXCLUDED.state, registered_customers.state)`;
        return res.json({ ok: true });
      }

      if (req.method === 'POST' && req.query.request === '1') {
        const b = req.body || {};
        const type = ['cancel', 'return', 'replace'].includes(b.type) ? b.type : null;
        if (!type || !b.orderId) return res.status(400).json({ error: 'Missing fields' });
        const cust = (await sql`SELECT * FROM registered_customers WHERE uid = ${user.uid} LIMIT 1`)[0] || {};
        const phone = phone10Of(cust.phone);
        const ord = (await sql`SELECT customer_phone FROM orders WHERE id = ${String(b.orderId)} LIMIT 1`)[0];
        if (!ord || phone.length !== 10 || phone10Of(ord.customer_phone) !== phone) return res.status(403).json({ error: 'Order does not belong to this account' });
        await sql`
          INSERT INTO customer_requests (uid, order_id, type, reason, comment, phone, email, name)
          VALUES (${user.uid}, ${String(b.orderId)}, ${type}, ${String(b.reason || '').slice(0, 200)}, ${String(b.comment || '').slice(0, 1000)}, ${phone}, ${user.email}, ${cust.name || null})`;
        return res.json({ ok: true });
      }

      return res.status(405).json({ error: 'Method not allowed' });
    } catch { return res.status(500).json({ error: 'Server error' }); }
  }

  // Public: customer order tracking (verified by phone, limited fields only)
  if (req.method === 'GET' && req.query.track === '1') {
    const rawId = String(req.query.id || '').trim().toUpperCase().replace(/^#/, '');
    const phone10 = String(req.query.phone || '').replace(/\D/g, '').slice(-10);
    if (!rawId || phone10.length !== 10) return res.status(400).json({ error: 'Order ID and 10-digit phone required' });
    const pick = (o, extra) => ({
      id: o.id,
      payment_status: o.payment_status,
      fulfillment_status: o.fulfillment_status || null,
      amount: o.amount,
      created_at: o.created_at,
      tracking_id: o.awb_number || o.tracking_number || null,
      courier: o.awb_number ? 'Delhivery' : null,
      delhivery_status: /^error/i.test(o.delhivery_status || '') ? null : (o.delhivery_status || null),
      ...extra,
    });
    try {
      const rows = await sql`SELECT * FROM orders WHERE id = ${rawId} LIMIT 1`;
      const o = rows[0];
      if (o && String(o.customer_phone || '').replace(/\D/g, '').slice(-10) === phone10) {
        let items = o.items, address = o.address;
        try { if (typeof items === 'string') items = JSON.parse(items); } catch { items = []; }
        try { if (typeof address === 'string') address = JSON.parse(address); } catch { address = {}; }
        return res.json({ order: pick(o, { items: items || [], address: address || {} }) });
      }
      const recent = await sql`
        SELECT * FROM orders
        WHERE RIGHT(REGEXP_REPLACE(customer_phone, '[^0-9]', '', 'g'), 10) = ${phone10}
        ORDER BY created_at DESC LIMIT 1
      `;
      if (recent[0]) return res.json({ order: pick(recent[0], { matched_by_phone: true }) });
      return res.json({ order: null });
    } catch { return res.status(500).json({ error: 'Server error' }); }
  }

  // Public: check if phone number has previous orders
  if (req.method === 'GET' && req.query.check_returning === '1') {
    const { phone } = req.query;
    if (!phone || !/^\d{10}$/.test(phone.replace(/\D/g, '').slice(-10))) {
      return res.status(400).json({ error: 'Invalid phone' });
    }
    const normalized = phone.replace(/\D/g, '').slice(-10);
    try {
      const rows = await sql`
        SELECT 1 FROM orders
        WHERE RIGHT(REGEXP_REPLACE(customer_phone, '[^0-9]', '', 'g'), 10) = ${normalized}
          AND payment_status IN ('paid', 'cod')
        LIMIT 1
      `;
      return res.json({ is_returning: rows.length > 0 });
    } catch { return res.status(500).json({ error: 'Server error' }); }
  }

  // Public: customer registration (no admin key needed)
  if (req.method === 'POST' && req.body?.type === 'register') {
    const { uid, name, email, phone } = req.body;
    if (!uid || !email) return res.status(400).json({ error: 'uid and email required' });
    try {
      await sql`
        CREATE TABLE IF NOT EXISTS registered_customers (
          id BIGSERIAL PRIMARY KEY,
          uid TEXT UNIQUE,
          name TEXT,
          email TEXT,
          phone TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `;
      await sql`
        INSERT INTO registered_customers (uid, name, email, phone)
        VALUES (${uid}, ${name||null}, ${email}, ${phone||null})
        ON CONFLICT (uid) DO UPDATE SET name=EXCLUDED.name, email=EXCLUDED.email, phone=EXCLUDED.phone
      `;
    } catch {}
    return res.json({ ok: true });
  }

  const adminKey = req.headers['x-admin-key'];
  if (adminKey !== process.env.ADMIN_KEY) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    if (req.method === 'GET') {
      const { limit = 200, status, id, type } = req.query;

      if (type === 'requests') {
        await ensureAccountTables(sql);
        const rows = await sql`
          SELECT r.id, r.order_id, r.type, r.reason, r.comment, r.phone, r.email, r.name, r.status, r.created_at,
                 o.amount AS order_amount, o.payment_status AS order_status
          FROM customer_requests r
          LEFT JOIN orders o ON o.id = r.order_id
          ORDER BY r.created_at DESC LIMIT 500`;
        return res.json({ requests: rows });
      }

      if (type === 'customers') {
        try {
          await sql`CREATE TABLE IF NOT EXISTS registered_customers (id BIGSERIAL PRIMARY KEY, uid TEXT UNIQUE, name TEXT, email TEXT, phone TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`;
        } catch {}
        const rows = await sql`
          SELECT rc.uid, rc.name, rc.email, rc.phone, rc.created_at,
            COUNT(o.id) AS orders,
            COALESCE(SUM(CASE WHEN o.payment_status='paid' THEN o.amount ELSE 0 END), 0) AS total_spent,
            MAX(o.created_at) AS last_order
          FROM registered_customers rc
          LEFT JOIN orders o ON o.customer_phone = rc.phone
          GROUP BY rc.uid, rc.name, rc.email, rc.phone, rc.created_at
          ORDER BY rc.created_at DESC
        `;
        return res.json({ customers: rows });
      }

      if (id) {
        const rows = await sql`SELECT * FROM orders WHERE id = ${id}`;
        return res.json({ order: rows[0] || null });
      }

      const rows = status
        ? await sql`SELECT * FROM orders WHERE payment_status = ${status} ORDER BY created_at DESC LIMIT ${Number(limit)}`
        : await sql`SELECT * FROM orders ORDER BY created_at DESC LIMIT ${Number(limit)}`;

      return res.json({ orders: rows });
    }

    if (req.method === 'POST') {
      return res.status(400).json({ error: 'Missing type' });
    }

    if (req.method === 'PATCH' && req.body && req.body.request_id) {
      const status = ['pending', 'resolved'].includes(req.body.status) ? req.body.status : null;
      if (!status) return res.status(400).json({ error: 'Invalid status' });
      await ensureAccountTables(sql);
      await sql`UPDATE customer_requests SET status = ${status} WHERE id = ${Number(req.body.request_id)}`;
      return res.json({ success: true });
    }

    if (req.method === 'PATCH') {
      const { id, fulfillment_status, tracking_number, payment_status } = req.body;
      if (!id) return res.status(400).json({ error: 'id required' });

      // Ensure columns exist
      try {
        await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS fulfillment_status text DEFAULT 'unfulfilled'`;
        await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS tracking_number text`;
        await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method text`;
      } catch {}

      if (payment_status !== undefined) {
        await sql`UPDATE orders SET payment_status = ${payment_status} WHERE id = ${id}`;
      } else {
        await sql`
          UPDATE orders SET
            fulfillment_status = ${fulfillment_status || 'unfulfilled'},
            tracking_number = ${tracking_number || null}
          WHERE id = ${id}
        `;
      }
      return res.json({ success: true });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('orders:', err.message);
    return res.status(500).json({ error: err.message });
  }
}
