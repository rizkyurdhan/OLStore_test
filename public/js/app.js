/* ===== OLStore – Main Application ===== */

// ——— State ———
let products = [];
let cart = JSON.parse(localStorage.getItem('olstore_cart') || '[]');
let customers = [];
let orders = JSON.parse(localStorage.getItem('olstore_orders') || '[]');
let activeView = 'products';

// Food emoji mapping by keyword
const foodEmojis = {
  espresso: '☕', coffee: '☕', latte: '☕', cappuccino: '☕', americano: '☕', mocha: '☕',
  tea: '🍵', matcha: '🍵', chai: '🍵', green: '🍵',
  juice: '🍊', orange: '🍊', lemon: '🍋', apple: '🍎',
  smoothie: '🫐', berry: '🫐', mango: '🥭', banana: '🍌',
  water: '💧', sparkling: '💧', soda: '🥤', cola: '🥤',
  croissant: '🥐', bread: '🍞', bagel: '🥯',
  toast: '🍞', avocado: '🥑',
  pancake: '🥞', waffle: '🧇',
  salad: '🥗', caesar: '🥗',
  cake: '🍰', chocolate: '🍫', brownie: '🍫',
  pizza: '🍕', burger: '🍔', sandwich: '🥪',
  pasta: '🍝', noodle: '🍜', ramen: '🍜',
  rice: '🍚', sushi: '🍣',
  cookie: '🍪', donut: '🍩', ice: '🍨', cream: '🍦',
  fries: '🍟', chicken: '🍗', steak: '🥩',
  egg: '🥚', cheese: '🧀', milk: '🥛',
  beer: '🍺', wine: '🍷', cocktail: '🍹',
  default: '🍽️'
};

function getEmoji(name) {
  const lower = (name || '').toLowerCase();
  for (const [key, emoji] of Object.entries(foodEmojis)) {
    if (key !== 'default' && lower.includes(key)) return emoji;
  }
  return foodEmojis.default;
}

// ——— Formatting ———
function formatPrice(amount) {
  return 'Rp ' + Number(amount || 0).toLocaleString('id-ID');
}

// ——— DOM Refs ———
const $ = (id) => document.getElementById(id);
const productGrid = $('product-grid');
const productsLoading = $('products-loading');
const productsEmpty = $('products-empty');
const cartSidebar = $('cart-sidebar');
const cartOverlay = $('cart-overlay');
const cartItemsEl = $('cart-items');
const cartEmptyEl = $('cart-empty');
const cartFooter = $('cart-footer');
const cartBadge = $('cart-badge');
const cartTotalEl = $('cart-total');
const checkoutOverlay = $('checkout-overlay');
const checkoutSummary = $('checkout-summary');
const checkoutTotalAmount = $('checkout-total-amount');
const customerName = $('customer-name');
const customerPhone = $('customer-phone');
const customerAddress = $('customer-address');
const successOverlay = $('success-overlay');
const successOrderId = $('success-order-id');
const ordersList = $('orders-list');
const ordersEmpty = $('orders-empty');
const filterBar = $('filter-bar');
const toastContainer = $('toast-container');

// ——— Toast ———
function toast(message, type = 'success') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.innerHTML = `<span>${type === 'success' ? '✅' : '❌'}</span> ${message}`;
  toastContainer.appendChild(el);
  setTimeout(() => { el.classList.add('toast-out'); }, 2800);
  setTimeout(() => { el.remove(); }, 3200);
}

// ——— Navigation ———
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const view = btn.dataset.view;
    switchView(view);
  });
});

$('logo-link').addEventListener('click', (e) => {
  e.preventDefault();
  switchView('products');
});

function switchView(view) {
  activeView = view;
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach(v => {
    v.classList.remove('active');
    if (v.id === `view-${view}`) v.classList.add('active');
  });
  if (view === 'orders') renderOrders();
}

// ——— Products ———
async function loadProducts() {
  productsLoading.classList.remove('hidden');
  productsEmpty.classList.add('hidden');
  productGrid.innerHTML = '';

  try {
    const res = await fetch('/api/products');
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    products = data.products || [];
  } catch (e) {
    console.error('Failed to load products:', e);
    products = [];
  }

  productsLoading.classList.add('hidden');

  if (products.length === 0) {
    productsEmpty.classList.remove('hidden');
    return;
  }

  buildFilters();
  renderProducts();
}

function buildFilters() {
  const groups = [...new Set(products.map(p => p.item_group).filter(Boolean))];
  filterBar.innerHTML = '<button class="filter-chip active" data-filter="all">All</button>';
  groups.forEach(g => {
    const btn = document.createElement('button');
    btn.className = 'filter-chip';
    btn.dataset.filter = g;
    btn.textContent = g;
    filterBar.appendChild(btn);
  });
  filterBar.querySelectorAll('.filter-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      filterBar.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      renderProducts(chip.dataset.filter);
    });
  });
}

function renderProducts(filter = 'all') {
  const filtered = filter === 'all' ? products : products.filter(p => p.item_group === filter);
  productGrid.innerHTML = '';

  filtered.forEach((p, i) => {
    const card = document.createElement('div');
    card.className = 'product-card';
    card.style.animationDelay = `${i * 0.06}s`;

    const emoji = getEmoji(p.item_name);
    const imageHTML = p.image
      ? `<img src="${p.image}" alt="${p.item_name}" onerror="this.parentElement.innerHTML='<span class=\\'placeholder-emoji\\'>${emoji}</span>'">`
      : `<span class="placeholder-emoji">${emoji}</span>`;

    card.innerHTML = `
      <div class="product-image">${imageHTML}</div>
      <div class="product-info">
        <div class="product-group">${p.item_group || 'General'}</div>
        <div class="product-name">${p.item_name}</div>
        <div class="product-desc">${p.description || ''}</div>
        <div class="product-footer">
          <span class="product-price">${formatPrice(p.standard_rate)}</span>
          <button class="btn-add-cart" data-code="${p.name}" data-name="${p.item_name}" data-rate="${p.standard_rate}" data-image="${p.image || ''}" id="add-cart-${p.name}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>
            Add
          </button>
        </div>
      </div>
    `;

    card.querySelector('.btn-add-cart').addEventListener('click', (e) => {
      const btn = e.currentTarget;
      addToCart({
        item_code: btn.dataset.code,
        item_name: btn.dataset.name,
        rate: parseFloat(btn.dataset.rate),
        image: btn.dataset.image
      });
    });

    productGrid.appendChild(card);
  });
}

// ——— Cart ———
function addToCart(item) {
  const existing = cart.find(c => c.item_code === item.item_code);
  if (existing) {
    existing.qty++;
  } else {
    cart.push({ ...item, qty: 1 });
  }
  saveCart();
  renderCart();
  toast(`${item.item_name} added to cart`);
}

function removeFromCart(itemCode) {
  cart = cart.filter(c => c.item_code !== itemCode);
  saveCart();
  renderCart();
}

function updateQty(itemCode, delta) {
  const item = cart.find(c => c.item_code === itemCode);
  if (!item) return;
  item.qty += delta;
  if (item.qty <= 0) {
    removeFromCart(itemCode);
    return;
  }
  saveCart();
  renderCart();
}

function saveCart() {
  localStorage.setItem('olstore_cart', JSON.stringify(cart));
}

function getCartTotal() {
  return cart.reduce((sum, c) => sum + c.rate * c.qty, 0);
}

function renderCart() {
  // Badge
  const count = cart.reduce((s, c) => s + c.qty, 0);
  cartBadge.textContent = count;
  cartBadge.classList.toggle('show', count > 0);

  // Items
  if (cart.length === 0) {
    cartItemsEl.innerHTML = '';
    cartEmptyEl.classList.remove('hidden');
    cartFooter.style.display = 'none';
    return;
  }

  cartEmptyEl.classList.add('hidden');
  cartFooter.style.display = 'block';

  cartItemsEl.innerHTML = cart.map(c => {
    const emoji = getEmoji(c.item_name);
    const imgHTML = c.image
      ? `<img src="${c.image}" alt="${c.item_name}" onerror="this.parentElement.innerHTML='<span class=\\'mini-emoji\\'>${emoji}</span>'">`
      : `<span class="mini-emoji">${emoji}</span>`;
    return `
      <div class="cart-item">
        <div class="cart-item-image">${imgHTML}</div>
        <div class="cart-item-info">
          <div class="cart-item-name">${c.item_name}</div>
          <div class="cart-item-price">${formatPrice(c.rate)}</div>
        </div>
        <div class="cart-item-controls">
          <button class="qty-btn" onclick="updateQty('${c.item_code}', -1)">−</button>
          <span class="cart-item-qty">${c.qty}</span>
          <button class="qty-btn" onclick="updateQty('${c.item_code}', 1)">+</button>
        </div>
        <button class="cart-item-remove" onclick="removeFromCart('${c.item_code}')" title="Remove">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
        </button>
      </div>
    `;
  }).join('');

  cartTotalEl.textContent = formatPrice(getCartTotal());
}

// Cart toggle
$('cart-toggle').addEventListener('click', () => toggleCart(true));
$('cart-close').addEventListener('click', () => toggleCart(false));
$('cart-overlay').addEventListener('click', () => toggleCart(false));

function toggleCart(open) {
  cartSidebar.classList.toggle('open', open);
  cartOverlay.classList.toggle('open', open);
}

// ——— Checkout ———
$('btn-checkout').addEventListener('click', openCheckout);
$('checkout-close').addEventListener('click', () => checkoutOverlay.classList.add('hidden'));
$('checkout-overlay').addEventListener('click', (e) => {
  if (e.target === checkoutOverlay) checkoutOverlay.classList.add('hidden');
});

async function openCheckout() {
  if (cart.length === 0) return;

  toggleCart(false);
  checkoutOverlay.classList.remove('hidden');

  // Summary
  checkoutSummary.innerHTML = cart.map(c => `
    <div class="checkout-item">
      <div class="checkout-item-left">
        <span class="checkout-item-qty">${c.qty}×</span>
        <span class="checkout-item-name">${c.item_name}</span>
      </div>
      <span class="checkout-item-total">${formatPrice(c.rate * c.qty)}</span>
    </div>
  `).join('');

  checkoutTotalAmount.textContent = formatPrice(getCartTotal());
}

$('btn-place-order').addEventListener('click', placeOrder);

async function placeOrder() {
  const btn = $('btn-place-order');
  const nameVal = customerName.value.trim();
  const phoneVal = customerPhone.value.trim();
  const addressVal = customerAddress.value.trim();

  if (!nameVal || !phoneVal || !addressVal) {
    toast('Please fill out all delivery details', 'error');
    return;
  }

  btn.classList.add('loading');
  btn.disabled = true;

  try {
    const res = await fetch('/api/cart/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: nameVal,
        phone: phoneVal,
        address: addressVal,
        items: cart.map(c => ({
          item_code: c.item_code,
          qty: c.qty,
          rate: c.rate
        }))
      })
    });

    const data = await res.json();
    if (data.error) throw new Error(data.error);

    // [MENTOR] Our backend has successfully created the Sales Order in ERPNext!
    // It also sent back a `midtrans_token` if we configured Midtrans correctly.
    if (data.midtrans_token) {
      // [MENTOR] We trigger the beautiful Midtrans Snap popup right here on our page!
      window.snap.pay(data.midtrans_token, {
        onSuccess: function(result) {
          // [MENTOR] The customer successfully paid! 
          console.log('Payment success:', result);
          finishOrderSuccess(data.order_id, nameVal);
        },
        onPending: function(result) {
          // [MENTOR] The customer selected a payment method that requires them to pay later 
          // (like a Bank Transfer virtual account or convenience store).
          console.log('Payment pending:', result);
          finishOrderSuccess(data.order_id, nameVal, 'Payment Pending');
        },
        onError: function(result) {
          console.error('Payment error:', result);
          toast('Payment failed. Please try again.', 'error');
        },
        onClose: function() {
          // [MENTOR] The customer closed the popup without finishing the payment.
          toast('Payment window closed. Your order is saved, but not paid!', 'error');
          // (They could theoretically retry, but for this demo we'll let them start over)
        }
      });
    } else {
      // [MENTOR] If there is no token (e.g. Midtrans isn't configured in .env yet),
      // we gracefully fall back to the normal "Success" screen!
      finishOrderSuccess(data.order_id, nameVal);
    }
  } catch (e) {
    toast(e.message || 'Failed to place order', 'error');
  } finally {
    btn.classList.remove('loading');
    btn.disabled = false;
  }
}

// [MENTOR] We extracted the success cleanup into a helper function so it can be 
// safely called from both the standard flow AND the Midtrans success callbacks!
function finishOrderSuccess(orderId, customerName, message = 'Order Placed!') {
  orders.unshift({
    id: orderId,
    customer: customerName,
    total: getCartTotal(),
    items: [...cart],
    date: new Date().toISOString()
  });
  localStorage.setItem('olstore_orders', JSON.stringify(orders));

  cart = [];
  saveCart();
  renderCart();

  checkoutOverlay.classList.add('hidden');
  successOrderId.textContent = orderId;
  $('success-modal').querySelector('.success-msg').textContent = message;
  successOverlay.classList.remove('hidden');

  toast(message);
}

$('success-close').addEventListener('click', () => {
  successOverlay.classList.add('hidden');
});
$('success-overlay').addEventListener('click', (e) => {
  if (e.target === successOverlay) successOverlay.classList.add('hidden');
});

// ——— Orders View ———
function renderOrders() {
  if (orders.length === 0) {
    ordersList.innerHTML = '';
    ordersEmpty.style.display = 'block';
    return;
  }

  ordersEmpty.style.display = 'none';
  ordersList.innerHTML = orders.map(o => `
    <div class="order-card">
      <div>
        <div class="order-id">${o.id}</div>
        <div class="order-customer">${o.customer} · ${o.items.length} item(s)</div>
      </div>
      <div class="order-card-right">
        <div class="order-total">${formatPrice(o.total)}</div>
        <div class="order-date">${new Date(o.date).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
      </div>
    </div>
  `).join('');
}

// ——— Seed Button ———
$('seed-btn').addEventListener('click', async () => {
  const btn = $('seed-btn');
  btn.textContent = 'Seeding…';
  btn.disabled = true;

  try {
    const res = await fetch('/api/seed', { method: 'POST' });
    const data = await res.json();
    const created = data.results.filter(r => r.status === 'created').length;
    toast(`Seeded ${created} items. Reloading…`);
    setTimeout(loadProducts, 1500);
  } catch (e) {
    toast('Failed to seed: ' + e.message, 'error');
    btn.textContent = 'Seed Demo Products';
    btn.disabled = false;
  }
});

// ——— Payment Gateway Initialization (Midtrans) ———
// [MENTOR] We securely fetch our public Client Key from our backend, so we don't 
// have to hardcode it in index.html. Once we have it, we dynamically inject the 
// Midtrans Snap script tag into the page!
async function initPaymentGateway() {
  try {
    const res = await fetch('/api/config');
    const config = await res.json();
    
    if (config.midtrans_client_key) {
      console.log('✅ Injecting Midtrans Snap API...');
      const script = document.createElement('script');
      // [MENTOR] We use the "sandbox" URL for safe testing. Production uses "app.midtrans.com/snap/snap.js"
      script.src = 'https://app.sandbox.midtrans.com/snap/snap.js';
      script.setAttribute('data-client-key', config.midtrans_client_key);
      document.head.appendChild(script);
    } else {
      console.log('ℹ️ No Midtrans Client Key configured. Skipping payment overlay.');
    }
  } catch (e) {
    console.error('Failed to init Midtrans:', e);
  }
}

// ——— Init ———
renderCart();
loadProducts();
initPaymentGateway(); // [MENTOR] Call our new init function when the app starts!
