// k6 model of a MIXED market of N venues at their evening peak (the model behind docs/CAPACITY.md).
//   docker run --rm --network host -v $PWD/loadtest:/t -e N=100 -e BASES=http://localhost:3001 ghcr.io/grafana/k6 run /t/restaurants-mix.js
// Venue tiers (assumptions, justified in docs/CAPACITY.md) and their share of tenants:
//   small cafe        50 %  1 phone/tablet at the counter, no kitchen screen,  25 orders/h at peak
//   medium restaurant 35 %  2 floor devices + 1 kitchen screen,                60 orders/h
//   large restaurant  15 %  5 floor devices + 2 kitchen screens (2 cashiers),  150 orders/h
// Every device behaves like the real apps: kitchen screen polls every 3 s, floor/counter devices poll open orders every 4 s
// and the menu every ~16 s, an order costs ~13 API calls. Guests open the QR menu from their own phones (own IP each).
import http from 'k6/http';
import exec from 'k6/execution';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const N = Number(__ENV.N || 100);
const BASES = (__ENV.BASES || __ENV.BASE || 'http://localhost:3001').split(',');
const HOLD = __ENV.HOLD || '150s';
const PASSWORD = __ENV.PASSWORD || 'narenj-demo';
const SCAN_RATE = Number(__ENV.SCAN_RATE || 0.6);              // share of guests who open the QR menu

const TIERS = {
  small:  { pos: 1, kitchen: 0, ordersPerHour: 25,  guestsPerHour: 40 },
  medium: { pos: 2, kitchen: 1, ordersPerHour: 60,  guestsPerHour: 100 },
  large:  { pos: 5, kitchen: 2, ordersPerHour: 150, guestsPerHour: 250 },
};
const tierOf = (i) => (i % 20 < 10 ? 'small' : i % 20 < 17 ? 'medium' : 'large');     // 50 / 35 / 15 %
const venues = Array.from({ length: N }, (_, i) => ({ r: i + 1, t: TIERS[tierOf(i)] }));
const posDevices = venues.flatMap((v) => Array(v.t.pos).fill(v.r));
const kitchenScreens = venues.flatMap((v) => Array(v.t.kitchen).fill(v.r));
const guestsPerSec = venues.reduce((s, v) => s + v.t.guestsPerHour * SCAN_RATE, 0) / 3600;

const orderCycle = new Trend('order_cycle_ms', true);
const ordersClosed = new Counter('orders_closed');
const bizErrors = new Counter('business_errors');

export const options = {
  scenarios: {
    cashier: { executor: 'constant-vus', vus: N, duration: HOLD, exec: 'cashier' },
    kitchen: { executor: 'constant-vus', vus: Math.max(1, kitchenScreens.length), duration: HOLD, exec: 'kitchenScreen' },
    pos: { executor: 'constant-vus', vus: posDevices.length, duration: HOLD, exec: 'posScreen' },
    guests: { executor: 'constant-arrival-rate', rate: Math.max(1, Math.round(guestsPerSec * 10)), timeUnit: '10s', duration: HOLD, preAllocatedVUs: 20, maxVUs: 300, exec: 'guest' },
  },
  thresholds: {
    'http_req_failed': ['rate<0.01'],
    'http_req_duration{kind:read}': ['p(95)<300'],
    'http_req_duration{kind:write}': ['p(95)<600'],
    'checks': ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
};

const B = () => BASES[exec.vu.idInTest % BASES.length];
const nth = (arr) => arr[(exec.vu.idInTest - 1) % arr.length];       // VU ids of one scenario are consecutive: each device maps to exactly one venue
const hdr = (r) => ({ 'content-type': 'application/json', 'x-forwarded-for': `10.${Math.floor(r / 250)}.${r % 250}.10` });   // one IP per venue (its router)
const key = () => `${exec.vu.idInTest}-${exec.vu.iterationInScenario}-${Math.random().toString(36).slice(2)}`;

function signIn(r, user, jar) {
  const res = http.post(`${B()}/api/auth/login`, JSON.stringify({ username: `lt${r}_${user}`, password: PASSWORD }), { headers: hdr(r), jar, tags: { kind: 'login' } });
  check(res, { 'login 200': (x) => x.status === 200 });
  return res.status === 200;
}
const get = (path, jar, r) => http.get(`${B()}${path}`, { headers: hdr(r), jar, tags: { kind: 'read' } });
const post = (path, body, jar, r) => http.post(`${B()}${path}`, JSON.stringify(body), { headers: hdr(r), jar, tags: { kind: 'write' } });

let st = {};
export function cashier() {
  const v = venues[(exec.vu.idInTest - 1) % N], r = v.r;
  if (!st.ready) {
    sleep(Math.random() * 30);                                    // staff arrive over the first 30 s
    st.cj = new http.CookieJar(); st.kj = new http.CookieJar();
    if (!signIn(r, 'cashier', st.cj) || !signIn(r, 'kitchen', st.kj)) { sleep(5); return; }
    const m = get('/api/menu', st.cj, r).json();
    st.items = m.items.filter((i) => i.active && i.available && !i.variants.length && !i.addons.length).map((i) => i.id);
    st.ready = true;
  }
  const period = 3600 / v.t.ordersPerHour;
  const t0 = Date.now(), cj = st.cj, kj = st.kj;
  const o = post('/api/orders', { tableLabel: `T${exec.vu.iterationInScenario}`, clientKey: key() }, cj, r);
  if (!check(o, { 'order created': (x) => x.status === 201 })) { bizErrors.add(1); sleep(5); return; }
  const oid = o.json('id'), lineIds = [];
  for (let i = 0; i < 3; i++) {
    const l = post(`/api/orders/${oid}/lines`, { menuItemId: st.items[Math.floor(Math.random() * st.items.length)], qty: 1 + (i % 2), clientKey: key() }, cj, r);
    if (check(l, { 'line added': (x) => x.status === 201 })) lineIds.push(l.json('line.id'));
  }
  check(post(`/api/orders/${oid}/send`, {}, cj, r), { sent: (x) => x.status === 200 });
  sleep(2);
  for (const id of lineIds) {
    check(post(`/api/order-lines/${id}/transition`, { action: 'prepare' }, kj, r), { prepare: (x) => x.status === 200 });
    check(post(`/api/order-lines/${id}/transition`, { action: 'ready' }, kj, r), { ready: (x) => x.status === 200 });
  }
  const total = get(`/api/orders/${oid}`, cj, r).json('total');
  if (check(post(`/api/orders/${oid}/close`, { expectedTotal: total, method: 'cash' }, cj, r), { closed: (x) => x.status === 200 })) ordersClosed.add(1); else bizErrors.add(1);
  orderCycle.add(Date.now() - t0);
  sleep(Math.max(1, period - (Date.now() - t0) / 1000));
}

export function kitchenScreen() {
  const r = nth(kitchenScreens.length ? kitchenScreens : [1]);
  if (!st.jar) { sleep(Math.random() * 30); st.jar = new http.CookieJar(); if (!signIn(r, 'kitchen', st.jar)) { sleep(5); st.jar = null; return; } }
  check(get('/api/kitchen/lines', st.jar, r), { 'kitchen 200': (x) => x.status === 200 });
  sleep(3);
}

export function posScreen() {
  const r = nth(posDevices);
  if (!st.jar) { sleep(Math.random() * 30); st.jar = new http.CookieJar(); if (!signIn(r, 'waiter', st.jar)) { sleep(5); st.jar = null; return; } st.n = 0; }
  check(get('/api/orders?status=open', st.jar, r), { 'orders 200': (x) => x.status === 200 });
  if (st.n++ % 4 === 0) check(get('/api/menu', st.jar, r), { 'menu 200': (x) => x.status === 200 });
  sleep(4);
}

export function guest() {
  const ipg = `172.16.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  check(http.get(`${B()}/api/public/menu/narenj-valiasr-demo-menu`, { headers: { 'x-forwarded-for': ipg }, tags: { kind: 'read' } }), { 'public menu 200': (x) => x.status === 200 });
}
