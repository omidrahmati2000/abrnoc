// k6 model of N restaurants at RUSH HOUR hitting the API directly (see docs/CAPACITY.md for the model and the numbers).
//   docker run --rm --network host -v $PWD/loadtest:/t -e R=100 -e BASE=http://localhost:3001 ghcr.io/grafana/k6 run /t/restaurants.js
// Per restaurant (one virtual IP via X-Forwarded-For, like a café behind one router):
//   cashier VU   : full order lifecycle every ORDER_SECS (create, 3 lines, send, kitchen starts+readies, read, close) = ~13 requests/order
//   kitchen VU   : kitchen screen poll every 3 s            (what the staff app really does)
//   pos VU x2    : floor devices poll the open-order list every 4 s, the menu every 15 s
//   customers    : QR menu reads, R * CUSTOMER_RPS per second across all restaurants
import http from 'k6/http';
import exec from 'k6/execution';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const R = Number(__ENV.R || 50);
const BASES = (__ENV.BASES || __ENV.BASE || 'http://localhost:3001').split(',');   // several API instances: each VU sticks to one (sessions live in the DB)
const B = () => BASES[exec.vu.idInTest % BASES.length];
const ORDER_SECS = Number(__ENV.ORDER_SECS || 60);          // 60 orders/hour/restaurant at rush hour
const HOLD = __ENV.HOLD || '150s';
const PASSWORD = __ENV.PASSWORD || 'narenj-demo';
const CUSTOMER_RPS = Number(__ENV.CUSTOMER_RPS || 0.05);

const orderCycle = new Trend('order_cycle_ms', true);
const ordersClosed = new Counter('orders_closed');
const bizErrors = new Counter('business_errors');

export const options = {
  scenarios: {
    cashier: { executor: 'constant-vus', vus: R, duration: HOLD, exec: 'cashier' },
    kitchen: { executor: 'constant-vus', vus: R, duration: HOLD, exec: 'kitchenScreen' },
    pos: { executor: 'constant-vus', vus: 2 * R, duration: HOLD, exec: 'posScreen' },
    customers: { executor: 'constant-arrival-rate', rate: Math.max(1, Math.round(R * CUSTOMER_RPS)), timeUnit: '1s', duration: HOLD, preAllocatedVUs: 20, maxVUs: 200, exec: 'customer' },
  },
  thresholds: {
    'http_req_failed': ['rate<0.01'],
    'http_req_duration{kind:read}': ['p(95)<300'],
    'http_req_duration{kind:write}': ['p(95)<600'],
    'checks': ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
};

const rid = () => ((exec.vu.idInTest - 1) % R) + 1;
const hdr = (r) => ({ 'content-type': 'application/json', 'x-forwarded-for': `10.${Math.floor(r / 250)}.${r % 250}.10` });
const key = () => `${exec.vu.idInTest}-${exec.vu.iterationInScenario}-${Math.random().toString(36).slice(2)}`;

function signIn(user, jar) {
  const r = rid();
  const res = http.post(`${B()}/api/auth/login`, JSON.stringify({ username: `lt${r}_${user}`, password: PASSWORD }), { headers: hdr(r), jar, tags: { kind: 'login' } });
  check(res, { 'login 200': (x) => x.status === 200 });
  return res.status === 200;
}
const get = (path, jar, r, kind = 'read') => http.get(`${B()}${path}`, { headers: hdr(r), jar, tags: { kind } });
const post = (path, body, jar, r) => http.post(`${B()}${path}`, JSON.stringify(body), { headers: hdr(r), jar, tags: { kind: 'write' } });

let state = {};
export function cashier() {
  const r = rid();
  if (!state.ready) {
    sleep(Math.random() * 30);                                   // staff arrive over the first 30 s, not in the same millisecond
    state.cj = new http.CookieJar(); state.kj = new http.CookieJar();
    if (!signIn('cashier', state.cj) || !signIn('kitchen', state.kj)) { sleep(5); return; }
    const m = get('/api/menu', state.cj, r).json();
    state.items = m.items.filter((i) => i.active && i.available && !i.variants.length && !i.addons.length).map((i) => i.id);
    state.ready = true;
  }
  const t0 = Date.now();
  const cj = state.cj, kj = state.kj;
  const o = post('/api/orders', { tableLabel: `T${exec.vu.iterationInScenario}`, clientKey: key() }, cj, r);
  if (!check(o, { 'order created': (x) => x.status === 201 })) { bizErrors.add(1); sleep(5); return; }
  const oid = o.json('id');
  const lineIds = [];
  for (let i = 0; i < 3; i++) {
    const l = post(`/api/orders/${oid}/lines`, { menuItemId: state.items[Math.floor(Math.random() * state.items.length)], qty: 1 + (i % 2), clientKey: key() }, cj, r);
    if (check(l, { 'line added': (x) => x.status === 201 })) lineIds.push(l.json('line.id'));
  }
  check(post(`/api/orders/${oid}/send`, {}, cj, r), { 'sent': (x) => x.status === 200 });
  sleep(2);
  for (const id of lineIds) {
    check(post(`/api/order-lines/${id}/transition`, { action: 'prepare' }, kj, r), { 'prepare': (x) => x.status === 200 });
    check(post(`/api/order-lines/${id}/transition`, { action: 'ready' }, kj, r), { 'ready': (x) => x.status === 200 });
  }
  const total = get(`/api/orders/${oid}`, cj, r).json('total');
  const c = post(`/api/orders/${oid}/close`, { expectedTotal: total }, cj, r);
  if (check(c, { 'closed': (x) => x.status === 200 })) ordersClosed.add(1); else bizErrors.add(1);
  orderCycle.add(Date.now() - t0);
  sleep(Math.max(1, ORDER_SECS - (Date.now() - t0) / 1000));
}

export function kitchenScreen() {
  const r = rid();
  if (!state.jar) { sleep(Math.random() * 30); state.jar = new http.CookieJar(); if (!signIn('kitchen', state.jar)) { sleep(5); state.jar = null; return; } }
  check(get('/api/kitchen/lines', state.jar, r), { 'kitchen 200': (x) => x.status === 200 });
  sleep(3);
}

export function posScreen() {
  const r = rid();
  if (!state.jar) { sleep(Math.random() * 30); state.jar = new http.CookieJar(); if (!signIn('waiter', state.jar)) { sleep(5); state.jar = null; return; } state.n = 0; }
  check(get('/api/orders?status=open', state.jar, r), { 'orders 200': (x) => x.status === 200 });
  if (state.n++ % 4 === 0) check(get('/api/menu', state.jar, r), { 'menu 200': (x) => x.status === 200 });   // every ~16 s
  sleep(4);
}

export function customer() {
  const r = 1 + Math.floor(Math.random() * R);
  // the QR token of each load tenant is random; the demo restaurant has a fixed one, which is what a guest's phone would request
  // every guest is a different phone on a different IP (mobile data / café wifi): give each request its own address
  const guest = `172.16.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  check(http.get(`${B()}/api/public/menu/narenj-valiasr-demo-menu`, { headers: { 'x-forwarded-for': guest }, tags: { kind: 'read' } }), { 'public menu 200': (x) => x.status === 200 });
}
