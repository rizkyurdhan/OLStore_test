require('dotenv').config();
const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

const ERPNEXT_URL = process.env.ERPNEXT_URL || 'http://localhost:8080';
const ERPNEXT_PUBLIC_URL = process.env.ERPNEXT_PUBLIC_URL || ERPNEXT_URL;
const ERP_USER = process.env.ERPNEXT_USER || 'Administrator';
const ERP_PASS = process.env.ERPNEXT_PASSWORD || 'admin';

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------- Session-based auth ----------
// ERPNext token auth requires a valid encryption key.
// When running from pwd.yml (play-with-docker) the key can get out of sync,
// so we fall back to cookie / session auth which always works.

let sessionCookie = null;

async function ensureSession() {
  if (sessionCookie) return;
  console.log('  🔐  Logging in to ERPNext as', ERP_USER, '…');
  const res = await fetch(`${ERPNEXT_URL}/api/method/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usr: ERP_USER, pwd: ERP_PASS }),
    redirect: 'manual'
  });
  const setCookie = res.headers.getSetCookie?.() || res.headers.raw?.()['set-cookie'] || [];
  // Extract all relevant cookies
  sessionCookie = setCookie.map(c => c.split(';')[0]).join('; ');
  if (!sessionCookie) {
    // Fallback: check for a single set-cookie header
    const raw = res.headers.get('set-cookie');
    if (raw) sessionCookie = raw.split(';')[0];
  }
  const body = await res.json().catch(() => ({}));
  if (body.message === 'Logged In') {
    console.log('  ✅  Logged in successfully');
  } else {
    console.error('  ❌  Login failed:', body);
    sessionCookie = null;
    throw new Error('ERPNext login failed');
  }
}

async function erpFetch(endpoint, options = {}) {
  await ensureSession();
  const url = `${ERPNEXT_URL}${endpoint}`;
  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    ...(sessionCookie ? { 'Cookie': sessionCookie } : {}),
    ...(options.headers || {})
  };

  let res = await fetch(url, { ...options, headers });

  // If session expired, re-login and retry once
  if (res.status === 403 || res.status === 401) {
    console.log('  🔄  Session expired, re-authenticating…');
    sessionCookie = null;
    await ensureSession();
    headers['Cookie'] = sessionCookie;
    res = await fetch(url, { ...options, headers });
  }

  const body = await res.json();
  if (!res.ok) {
    const msg = body._server_messages || body.message || body.exc || 'ERPNext error';
    const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    err.status = res.status;
    throw err;
  }
  return body;
}

// ---------- API routes ----------

// Get all items (food & beverage products)
app.get('/api/products', async (_req, res) => {
  try {
    const data = await erpFetch(
      '/api/resource/Item?' + new URLSearchParams({
        fields: JSON.stringify(['name', 'item_name', 'item_group', 'standard_rate', 'image', 'description', 'stock_uom']),
        filters: JSON.stringify([['disabled', '=', 0]]),
        limit_page_length: '100',
        order_by: 'item_name asc'
      })
    );
    let products = data.data || [];
    products = products.map(p => {
      // Use the public Funnel URL for images sent to external clients
      if (p.image && p.image.startsWith('/')) p.image = ERPNEXT_PUBLIC_URL + p.image;
      return p;
    });
    res.json({ products });
  } catch (e) {
    console.error('GET /api/products error:', e.message);
    res.status(e.status || 500).json({ error: e.message });
  }
});

// Get single product
app.get('/api/products/:name', async (req, res) => {
  try {
    const data = await erpFetch(`/api/resource/Item/${encodeURIComponent(req.params.name)}`);
    let product = data.data;
    if (product && product.image && product.image.startsWith('/')) {
      product.image = ERPNEXT_PUBLIC_URL + product.image;
    }
    res.json({ product });
  } catch (e) {
    console.error('GET /api/products/:name error:', e.message);
    res.status(e.status || 500).json({ error: e.message });
  }
});

// Get customers list for checkout
app.get('/api/customers', async (_req, res) => {
  try {
    const data = await erpFetch(
      '/api/resource/Customer?' + new URLSearchParams({
        fields: JSON.stringify(['name', 'customer_name', 'customer_group']),
        limit_page_length: '100',
        order_by: 'customer_name asc'
      })
    );
    res.json({ customers: data.data || [] });
  } catch (e) {
    console.error('GET /api/customers error:', e.message);
    res.status(e.status || 500).json({ error: e.message });
  }
});

// ---------- Warehouse & Company helper ----------
let cachedWarehouse = null;
let cachedCompany = null;

async function getDefaults() {
  if (cachedWarehouse && cachedCompany) return { warehouse: cachedWarehouse, company: cachedCompany };
  try {
    // Get the default company from Global Defaults
    const globalDefaults = await erpFetch('/api/resource/Global Defaults/Global Defaults');
    cachedCompany = globalDefaults.data?.default_company;

    if (!cachedCompany) {
      // Fallback: use the first company
      const companyData = await erpFetch(
        '/api/resource/Company?' + new URLSearchParams({
          fields: JSON.stringify(['name']),
          limit_page_length: '1',
          order_by: 'creation asc'
        })
      );
      cachedCompany = companyData.data?.[0]?.name;
    }

    console.log(`  🏢  Company: ${cachedCompany}`);

    if (cachedCompany) {
      // Get warehouses belonging to this company
      const whData = await erpFetch(
        '/api/resource/Warehouse?' + new URLSearchParams({
          fields: JSON.stringify(['name']),
          filters: JSON.stringify([['is_group', '=', 0], ['company', '=', cachedCompany]]),
          limit_page_length: '20',
          order_by: 'name asc'
        })
      );
      const warehouses = whData.data || [];
      const stores = warehouses.find(w => w.name.startsWith('Stores'));
      cachedWarehouse = stores ? stores.name : (warehouses[0]?.name || null);
      console.log('  📦  Default warehouse:', cachedWarehouse);
    }
  } catch (e) {
    console.error('  ⚠️  Could not fetch defaults:', e.message);
  }
  return { warehouse: cachedWarehouse, company: cachedCompany };
}

// Checkout – create a Sales Order in ERPNext
app.post('/api/cart/checkout', async (req, res) => {
  try {
    const { customerName, phone, address, items } = req.body;

    if (!customerName || !phone || !address || !items || !items.length) {
      return res.status(400).json({ error: 'Name, Phone, Address, and cart items are required' });
    }

    // 1. Find or Create Customer by Phone
    let customerId = null;
    try {
      const custResp = await erpFetch('/api/resource/Customer?' + new URLSearchParams({
        fields: JSON.stringify(['name', 'mobile_no']),
        filters: JSON.stringify([['mobile_no', '=', phone]]),
        limit_page_length: '1'
      }));
      
      if (custResp.data && custResp.data.length > 0) {
        customerId = custResp.data[0].name;
        console.log(`  👤  Found existing customer by phone: ${customerId}`);
      } else {
        console.log(`  👤  Creating new customer: ${customerName} (${phone})`);
        const newCust = await erpFetch('/api/resource/Customer', {
          method: 'POST',
          body: JSON.stringify({
            customer_name: customerName,
            customer_type: 'Individual',
            customer_group: 'Individual',
            mobile_no: phone
          })
        });
        customerId = newCust.data.name;
      }
    } catch (e) {
      console.error('Customer lookup/creation error:', e.message);
      return res.status(500).json({ error: 'Failed to process customer: ' + e.message });
    }

    // 2. Create Address for Customer
    let addressId = null;
    try {
      console.log(`  📍  Creating address for ${customerId}`);
      const newAddr = await erpFetch('/api/resource/Address', {
        method: 'POST',
        body: JSON.stringify({
          address_title: customerName.substring(0, 50),
          address_type: 'Billing',
          address_line1: address,
          city: 'Unknown',
          phone: phone,
          links: [{ link_doctype: 'Customer', link_name: customerId }]
        })
      });
      addressId = newAddr.data.name;
    } catch (e) {
      console.log('  ⚠️  Could not create address (might already exist or missing fields):', e.message);
    }

    // 3. Create Sales Order
    const { warehouse, company } = await getDefaults();

    const orderItems = items.map(i => ({
      item_code: i.item_code,
      qty: i.qty,
      rate: i.rate,
      ...(warehouse ? { delivery_warehouse: warehouse, warehouse } : {})
    }));

    const data = await erpFetch('/api/resource/Sales Order', {
      method: 'POST',
      body: JSON.stringify({
        ...(company ? { company } : {}),
        customer: customerId,
        ...(addressId ? { customer_address: addressId } : {}),
        items: orderItems,
        delivery_date: new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0]
      })
    });

    // [MENTOR] We successfully created the Sales Order in ERPNext!
    // Now, instead of just finishing, we need to ask Midtrans for a "Payment Link" (Snap Token).
    // Midtrans needs to know the total amount and order ID to generate this.
    const orderId = data.data.name;
    const grossAmount = orderItems.reduce((sum, item) => sum + (item.rate * item.qty), 0);

    let midtransToken = null;

    // [MENTOR] We only try to contact Midtrans if we actually have a Server Key configured
    if (process.env.MIDTRANS_SERVER_KEY) {
      console.log(`  💳  Requesting Midtrans Snap Token for ${orderId} (Rp ${grossAmount})`);
      
      try {
        // [MENTOR] Midtrans authentication requires the Server Key to be Base64 encoded.
        // We append a colon ':' at the end of the key, as per their documentation.
        const authString = Buffer.from(process.env.MIDTRANS_SERVER_KEY + ':').toString('base64');
        
        // [MENTOR] We use the standard fetch API to call Midtrans' Sandbox environment
        const midtransRes = await fetch('https://app.sandbox.midtrans.com/snap/v1/transactions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'Authorization': `Basic ${authString}` // [MENTOR] Injecting the encoded key here
          },
          body: JSON.stringify({
            transaction_details: {
              order_id: orderId,         // [MENTOR] Must be unique! We use the ERPNext Sales Order ID.
              gross_amount: grossAmount  // [MENTOR] The total amount the customer must pay
            },
            customer_details: {
              first_name: customerName,
              phone: phone,
              billing_address: { address: address }
            }
          })
        });

        const midtransData = await midtransRes.json();
        
        // [MENTOR] If successful, Midtrans gives us a "token" and a "redirect_url".
        // The token is what our frontend will use to spawn the beautiful popup!
        if (midtransData.token) {
          midtransToken = midtransData.token;
          console.log(`  ✅  Midtrans Token received: ${midtransToken}`);
        } else {
          console.error('  ❌  Midtrans error:', midtransData);
        }
      } catch (err) {
        console.error('  ❌  Midtrans network error:', err.message);
      }
    }

    // [MENTOR] Finally, we send everything back to the frontend.
    res.json({
      success: true,
      order_id: orderId,
      midtrans_token: midtransToken, // [MENTOR] We added this to the response!
      message: `Sales Order ${orderId} created successfully!`
    });
  } catch (e) {
    console.error('POST /api/cart/checkout error:', e.message);
    res.status(e.status || 500).json({ error: e.message });
  }
});

// [MENTOR] We need a way for the Frontend to automatically know the Midtrans "Client Key"
// so it can initialize the Snap popup without hardcoding secrets in HTML.
app.get('/api/config', (_req, res) => {
  res.json({
    midtrans_client_key: process.env.MIDTRANS_CLIENT_KEY || ''
  });
});

// [MENTOR] This is a "Webhook". It's a special URL that Midtrans will call automatically
// behind the scenes when a customer completes their payment.
app.post('/api/webhooks/midtrans', async (req, res) => {
  try {
    const data = req.body;
    console.log(`  🔔  Midtrans Webhook Received for Order: ${data.order_id}`);
    console.log(`      Status: ${data.transaction_status}`);

    // [MENTOR] Typical statuses for success are 'settlement' (paid) or 'capture' (credit card authorized)
    if (data.transaction_status === 'settlement' || data.transaction_status === 'capture') {
      // [MENTOR] Here, we would normally tell ERPNext to mark the Sales Order as "Paid"
      // by automatically creating a Payment Entry. For illustration purposes, we just log it!
      console.log(`  🎉  Order ${data.order_id} has been fully PAID!`);
      // NOTE: Creating a Payment Entry in ERPNext programmatically requires submitting a "Payment Entry" doctype
    }

    // [MENTOR] It is crucial to respond quickly with a 200 OK, otherwise Midtrans 
    // will think the webhook failed and will keep retrying.
    res.status(200).json({ status: 'ok' });
  } catch (e) {
    console.error('Webhook error:', e.message);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

// Seed demo items in ERPNext (food & beverages)
app.post('/api/seed', async (_req, res) => {
  const demoItems = [
    { item_code: 'ESPRESSO-001', item_name: 'Espresso', item_group: 'Products', stock_uom: 'Nos', standard_rate: 35000, description: 'Rich single-shot espresso made from premium Arabica beans.' },
    { item_code: 'LATTE-001', item_name: 'Caffè Latte', item_group: 'Products', stock_uom: 'Nos', standard_rate: 45000, description: 'Smooth espresso blended with steamed milk and a light layer of foam.' },
    { item_code: 'MATCHA-001', item_name: 'Iced Matcha Latte', item_group: 'Products', stock_uom: 'Nos', standard_rate: 50000, description: 'Japanese ceremonial-grade matcha with cold milk over ice.' },
    { item_code: 'JUICE-001', item_name: 'Fresh Orange Juice', item_group: 'Products', stock_uom: 'Nos', standard_rate: 30000, description: 'Freshly squeezed orange juice, no added sugar.' },
    { item_code: 'SMOOTHIE-001', item_name: 'Berry Blast Smoothie', item_group: 'Products', stock_uom: 'Nos', standard_rate: 55000, description: 'A blend of mixed berries, banana, yogurt, and honey.' },
    { item_code: 'TEA-001', item_name: 'Jasmine Green Tea', item_group: 'Products', stock_uom: 'Nos', standard_rate: 25000, description: 'Fragrant jasmine-infused Chinese green tea.' },
    { item_code: 'CROISSANT-001', item_name: 'Butter Croissant', item_group: 'Products', stock_uom: 'Nos', standard_rate: 28000, description: 'Flaky, buttery French-style croissant baked fresh daily.' },
    { item_code: 'TOAST-001', item_name: 'Avocado Toast', item_group: 'Products', stock_uom: 'Nos', standard_rate: 48000, description: 'Sourdough toast topped with smashed avocado, cherry tomatoes, and a poached egg.' },
    { item_code: 'PANCAKE-001', item_name: 'Fluffy Pancakes', item_group: 'Products', stock_uom: 'Nos', standard_rate: 42000, description: 'Stack of 3 fluffy pancakes with maple syrup and fresh berries.' },
    { item_code: 'SALAD-001', item_name: 'Caesar Salad Bowl', item_group: 'Products', stock_uom: 'Nos', standard_rate: 52000, description: 'Crisp romaine, parmesan, croutons, and house-made Caesar dressing.' },
    { item_code: 'CAKE-001', item_name: 'Chocolate Lava Cake', item_group: 'Products', stock_uom: 'Nos', standard_rate: 38000, description: 'Warm chocolate cake with a molten center, served with vanilla ice cream.' },
    { item_code: 'WATER-001', item_name: 'Sparkling Water', item_group: 'Products', stock_uom: 'Nos', standard_rate: 18000, description: 'Chilled sparkling mineral water, 500ml bottle.' }
  ];

  const results = [];
  for (const item of demoItems) {
    try {
      const data = await erpFetch('/api/resource/Item', {
        method: 'POST',
        body: JSON.stringify(item)
      });
      results.push({ item_code: item.item_code, status: 'created', name: data.data.name });
    } catch (e) {
      results.push({ item_code: item.item_code, status: 'error', message: e.message });
    }
  }

  // Also seed a demo customer
  try {
    await erpFetch('/api/resource/Customer', {
      method: 'POST',
      body: JSON.stringify({
        customer_name: 'Walk-in Customer',
        customer_type: 'Individual',
        customer_group: 'Individual'
      })
    });
    results.push({ item_code: 'CUSTOMER', status: 'created', name: 'Walk-in Customer' });
  } catch (e) {
    results.push({ item_code: 'CUSTOMER', status: 'error', message: e.message });
  }

  res.json({ results });
});

// SPA fallback
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`\n  🛒  OLStore running at http://localhost:${PORT}`);
  console.log(`  📡  ERPNext API at ${ERPNEXT_URL}`);
  console.log(`  👤  Auth user: ${ERP_USER}\n`);
});
