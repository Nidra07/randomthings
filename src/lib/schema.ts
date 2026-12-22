export const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS restaurants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  gstin TEXT,
  fssai TEXT,
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  state_code TEXT NOT NULL DEFAULT '',
  pincode TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS outlets (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  state_code TEXT NOT NULL DEFAULT '',
  pincode TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  gstin TEXT,
  phone TEXT NOT NULL DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_outlets_restaurant ON outlets(restaurant_id);

CREATE TABLE IF NOT EXISTS settings (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL DEFAULT '',
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(restaurant_id, outlet_id, key)
);

CREATE TABLE IF NOT EXISTS plans (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price_paise INTEGER NOT NULL,
  features_json TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  plan_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'trial',
  trial_ends_at TEXT,
  current_period_start TEXT,
  current_period_end TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_invoices (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  subscription_id TEXT,
  number TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'issued',
  issued_at TEXT NOT NULL,
  paid_at TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  phone TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  is_platform_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS memberships (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL,
  pin_hash TEXT,
  override_json TEXT NOT NULL DEFAULT '{}',
  failed_pin_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(restaurant_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(user_id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  restaurant_id TEXT,
  outlet_id TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS otp_codes (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'signin',
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS areas (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dining_tables (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  area_id TEXT,
  name TEXT NOT NULL,
  capacity INTEGER NOT NULL DEFAULT 4,
  status TEXT NOT NULL DEFAULT 'free',
  qr_token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tables_outlet ON dining_tables(restaurant_id, outlet_id);

CREATE TABLE IF NOT EXISTS table_sessions (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  table_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  guest_count INTEGER NOT NULL DEFAULT 2,
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  opened_by TEXT
);

CREATE TABLE IF NOT EXISTS assistance_requests (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  table_id TEXT NOT NULL,
  table_session_id TEXT,
  type TEXT NOT NULL DEFAULT 'waiter',
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS stations (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'kitchen',
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS menu_items (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  category_id TEXT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_paise INTEGER NOT NULL,
  tax_rate_bps INTEGER,
  hsn TEXT NOT NULL DEFAULT '996331',
  kind TEXT NOT NULL DEFAULT 'veg',
  available INTEGER NOT NULL DEFAULT 1,
  image_url TEXT,
  station_id TEXT,
  prep_minutes INTEGER NOT NULL DEFAULT 10,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_combo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_items_restaurant ON menu_items(restaurant_id);

CREATE TABLE IF NOT EXISTS item_variants (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  restaurant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  price_delta_paise INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS modifier_groups (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  min_select INTEGER NOT NULL DEFAULT 0,
  max_select INTEGER NOT NULL DEFAULT 3
);

CREATE TABLE IF NOT EXISTS modifiers (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  name TEXT NOT NULL,
  price_paise INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS item_modifier_groups (
  item_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  PRIMARY KEY (item_id, group_id)
);

CREATE TABLE IF NOT EXISTS outlet_item_overrides (
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  available INTEGER,
  price_paise INTEGER,
  PRIMARY KEY (outlet_id, item_id)
);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  email TEXT,
  birthday TEXT,
  marketing_consent INTEGER NOT NULL DEFAULT 0,
  total_spend_paise INTEGER NOT NULL DEFAULT 0,
  visits INTEGER NOT NULL DEFAULT 0,
  points INTEGER NOT NULL DEFAULT 0,
  tier TEXT NOT NULL DEFAULT 'new',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  UNIQUE(restaurant_id, phone)
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  order_number TEXT NOT NULL,
  token_number INTEGER NOT NULL DEFAULT 0,
  channel TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'pos',
  status TEXT NOT NULL DEFAULT 'placed',
  table_id TEXT,
  table_session_id TEXT,
  customer_id TEXT,
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  delivery_address TEXT,
  delivery_lat REAL,
  delivery_lng REAL,
  delivery_distance_m INTEGER,
  delivery_zone_id TEXT,
  delivery_fee_paise INTEGER NOT NULL DEFAULT 0,
  packaging_fee_paise INTEGER NOT NULL DEFAULT 0,
  subtotal_paise INTEGER NOT NULL DEFAULT 0,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  tax_paise INTEGER NOT NULL DEFAULT 0,
  round_off_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL DEFAULT 0,
  coupon_code TEXT,
  notes TEXT,
  scheduled_for TEXT,
  idempotency_key TEXT,
  approval_reason TEXT,
  placed_at TEXT NOT NULL,
  accepted_at TEXT,
  ready_at TEXT,
  completed_at TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_orders_outlet ON orders(restaurant_id, outlet_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idem ON orders(restaurant_id, outlet_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS order_rounds (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  round_number INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT
);

CREATE TABLE IF NOT EXISTS order_lines (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  round_id TEXT,
  item_id TEXT,
  name TEXT NOT NULL,
  variant_name TEXT,
  price_paise INTEGER NOT NULL,
  qty INTEGER NOT NULL,
  tax_rate_bps INTEGER NOT NULL DEFAULT 0,
  hsn TEXT NOT NULL DEFAULT '996331',
  modifiers_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT,
  gross_paise INTEGER NOT NULL DEFAULT 0,
  line_total_paise INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'placed',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_lines_order ON order_lines(order_id);

CREATE TABLE IF NOT EXISTS order_events (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  type TEXT NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}',
  actor_user_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kots (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  round_id TEXT,
  station_id TEXT,
  kot_number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  notes TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  ready_at TEXT,
  done_at TEXT
);

CREATE TABLE IF NOT EXISTS kot_lines (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  kot_id TEXT NOT NULL,
  order_line_id TEXT,
  item_name TEXT NOT NULL,
  qty INTEGER NOT NULL,
  modifiers_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT
);

CREATE TABLE IF NOT EXISTS print_jobs (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  kot_id TEXT,
  bill_id TEXT,
  printer_name TEXT NOT NULL DEFAULT 'default',
  payload TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  is_duplicate INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  printed_at TEXT
);

CREATE TABLE IF NOT EXISTS kitchen_links (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  station_id TEXT,
  token TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bill_series (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  series_code TEXT NOT NULL DEFAULT 'INV',
  financial_year TEXT NOT NULL,
  next_number INTEGER NOT NULL DEFAULT 1,
  UNIQUE(outlet_id, series_code, financial_year)
);

CREATE TABLE IF NOT EXISTS bills (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  bill_number TEXT NOT NULL,
  series_code TEXT NOT NULL DEFAULT 'INV',
  financial_year TEXT NOT NULL,
  sequence_no INTEGER NOT NULL,
  order_id TEXT,
  table_session_id TEXT,
  status TEXT NOT NULL DEFAULT 'unpaid',
  subtotal_paise INTEGER NOT NULL DEFAULT 0,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  cgst_paise INTEGER NOT NULL DEFAULT 0,
  sgst_paise INTEGER NOT NULL DEFAULT 0,
  igst_paise INTEGER NOT NULL DEFAULT 0,
  round_off_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL DEFAULT 0,
  paid_paise INTEGER NOT NULL DEFAULT 0,
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  customer_gstin TEXT,
  customer_address TEXT,
  place_of_supply TEXT,
  tax_scheme TEXT NOT NULL DEFAULT 'regular',
  notes TEXT,
  discount_reason TEXT,
  placed_by TEXT,
  voided_at TEXT,
  void_reason TEXT,
  issued_at TEXT NOT NULL,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(restaurant_id, outlet_id, bill_number)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bills_idem ON bills(restaurant_id, outlet_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bills_outlet ON bills(restaurant_id, outlet_id, issued_at);

CREATE TABLE IF NOT EXISTS bill_lines (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  bill_id TEXT NOT NULL,
  item_id TEXT,
  name TEXT NOT NULL,
  hsn TEXT NOT NULL DEFAULT '996331',
  qty INTEGER NOT NULL,
  unit_price_paise INTEGER NOT NULL,
  gross_paise INTEGER NOT NULL,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  taxable_paise INTEGER NOT NULL,
  tax_rate_bps INTEGER NOT NULL DEFAULT 0,
  cgst_paise INTEGER NOT NULL DEFAULT 0,
  sgst_paise INTEGER NOT NULL DEFAULT 0,
  igst_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL,
  modifiers_json TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_bill_lines_bill ON bill_lines(bill_id);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  bill_id TEXT,
  order_id TEXT,
  method TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'success',
  gateway TEXT,
  gateway_ref TEXT,
  upi_uri TEXT,
  idempotency_key TEXT,
  received_by TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_payments_bill ON payments(bill_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_idem ON payments(restaurant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS refunds (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  bill_id TEXT NOT NULL,
  payment_id TEXT,
  amount_paise INTEGER NOT NULL,
  reason TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'original',
  status TEXT NOT NULL DEFAULT 'completed',
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_notes (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  bill_id TEXT NOT NULL,
  number TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cash_sessions (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  opened_by TEXT,
  opening_float_paise INTEGER NOT NULL DEFAULT 0,
  expected_cash_paise INTEGER,
  counted_cash_paise INTEGER,
  variance_paise INTEGER,
  status TEXT NOT NULL DEFAULT 'open',
  notes TEXT,
  opened_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  amount_paise INTEGER NOT NULL,
  paid_from TEXT NOT NULL DEFAULT 'cash',
  note TEXT,
  spent_at TEXT NOT NULL,
  created_by TEXT,
  cash_session_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ingredients (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'g',
  stock_qty REAL NOT NULL DEFAULT 0,
  low_stock_threshold REAL NOT NULL DEFAULT 0,
  cost_paise_per_unit INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS recipes (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  ingredient_id TEXT NOT NULL,
  qty REAL NOT NULL,
  UNIQUE(item_id, ingredient_id)
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL DEFAULT '',
  ingredient_id TEXT NOT NULL,
  delta REAL NOT NULL,
  balance_after REAL NOT NULL,
  reason TEXT NOT NULL,
  ref_type TEXT,
  ref_id TEXT,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stock_mov_ing ON stock_movements(ingredient_id, created_at);

CREATE TABLE IF NOT EXISTS vendors (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  gstin TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchases (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  vendor_id TEXT,
  invoice_no TEXT,
  total_paise INTEGER NOT NULL DEFAULT 0,
  purchased_at TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_lines (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  purchase_id TEXT NOT NULL,
  ingredient_id TEXT NOT NULL,
  qty REAL NOT NULL,
  unit_cost_paise INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS wastages (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  ingredient_id TEXT NOT NULL,
  qty REAL NOT NULL,
  reason TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS delivery_zones (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  name TEXT NOT NULL,
  pincodes TEXT NOT NULL DEFAULT '',
  radius_km REAL NOT NULL DEFAULT 5,
  fee_paise INTEGER NOT NULL DEFAULT 0,
  free_delivery_above_paise INTEGER,
  min_order_paise INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS couriers (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS deliveries (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  courier_id TEXT,
  status TEXT NOT NULL DEFAULT 'assigned',
  assigned_at TEXT NOT NULL,
  picked_up_at TEXT,
  delivered_at TEXT,
  proof_url TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS slots (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  name TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  capacity INTEGER NOT NULL DEFAULT 20,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS reservations (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  party_size INTEGER NOT NULL,
  slot_id TEXT,
  reserved_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  table_id TEXT,
  notes TEXT,
  deposit_paise INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS loyalty_ledger (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  delta_points INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  reason TEXT NOT NULL,
  ref_type TEXT,
  ref_id TEXT,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_loyalty_customer ON loyalty_ledger(customer_id, created_at);

CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  code TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'percent',
  value INTEGER NOT NULL DEFAULT 0,
  min_order_paise INTEGER NOT NULL DEFAULT 0,
  max_discount_paise INTEGER,
  max_uses INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  valid_from TEXT,
  valid_to TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(restaurant_id, code)
);

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id TEXT PRIMARY KEY,
  coupon_id TEXT NOT NULL,
  restaurant_id TEXT NOT NULL,
  order_id TEXT,
  bill_id TEXT,
  customer_id TEXT,
  discount_paise INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  message TEXT NOT NULL,
  segment TEXT NOT NULL DEFAULT 'all',
  status TEXT NOT NULL DEFAULT 'draft',
  sent_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  order_id TEXT,
  customer_name TEXT,
  phone TEXT,
  rating INTEGER NOT NULL,
  comment TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'storefront',
  status TEXT NOT NULL DEFAULT 'new',
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT,
  actor_user_id TEXT,
  actor_role TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  before_json TEXT,
  after_json TEXT,
  reason TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_restaurant ON audit_log(restaurant_id, created_at);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  read_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_jobs (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed',
  input_json TEXT NOT NULL DEFAULT '{}',
  output_json TEXT NOT NULL DEFAULT '{}',
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  scope_key TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(restaurant_id, scope_key)
);

CREATE TABLE IF NOT EXISTS domains (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  hostname TEXT NOT NULL UNIQUE,
  verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS backups (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT,
  path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_batches (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT '',
  item_count INTEGER NOT NULL DEFAULT 0,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sequences (
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  name TEXT NOT NULL,
  value INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (restaurant_id, outlet_id, name)
);
`;
