// ONE busy tenant: how many orders/second can a single restaurant push through (per-tenant locks: ingredient / recipe / order rows)?
// VUS cashiers of the SAME tenant run the full order lifecycle back-to-back with no think time.
//   docker run --rm --network host -v $PWD/loadtest:/t -e VUS=10 -e BASES=http://localhost:3001 ghcr.io/grafana/k6 run /t/hot-tenant.js
import http from 'k6/http';
import exec from 'k6/execution';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';
const BASES = (__ENV.BASES || 'http://localhost:3001').split(',');
const RUN = Date.now() % 1000000;
const VUS = Number(__ENV.VUS || 10), T = __ENV.TENANT || 'lt1_';
const B = () => BASES[exec.vu.idInTest % BASES.length];
const closed = new Counter('orders_closed'), cycle = new Trend('order_cycle_ms', true);
export const options = { scenarios: { hot: { executor: 'constant-vus', vus: VUS, duration: __ENV.HOLD || '60s' } }, summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'] };
const H = { 'content-type': 'application/json', 'x-forwarded-for': '10.7.7.7' };
let st = null;
export default function () {
  if (!st) {
    const login = (u) => { const jar = new http.CookieJar(); http.post(`${B()}/api/auth/login`, JSON.stringify({ username: T + u, password: 'narenj-demo' }), { headers: { ...H, 'x-forwarded-for': `10.6.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` }, jar }); return jar; };
    st = { cj: login('cashier'), kj: login('kitchen') };
    st.items = http.get(`${B()}/api/menu`, { jar: st.cj, headers: H }).json('items').filter((i) => i.active && i.available && !i.variants.length && !i.addons.length).map((i) => i.id);
  }
  // a different client address per request: this test measures per-tenant locking, not the per-IP rate limit (600/min/IP)
  const hh = () => ({ ...H, 'x-forwarded-for': `10.7.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` });
  const P = (p, b, jar) => http.post(`${B()}${p}`, JSON.stringify(b), { headers: hh(), jar });
  const t0 = Date.now();
  const o = P('/api/orders', { tableLabel: `H${RUN}-${exec.vu.idInTest}-${exec.vu.iterationInScenario}`, clientKey: `${exec.vu.idInTest}-${exec.vu.iterationInScenario}-${Math.random()}` }, st.cj);
  if (!check(o, { created: (r) => r.status === 201 })) { if (exec.scenario.iterationInInstance < 40) console.log('create failed', o.status, String(o.body).slice(0, 100)); sleep(1); return; }
  const oid = o.json('id'), ids = [];
  for (let i = 0; i < 3; i++) { const l = P(`/api/orders/${oid}/lines`, { menuItemId: st.items[(exec.vu.iterationInScenario + i) % st.items.length], qty: 1, clientKey: `${oid}-${i}` }, st.cj); if (l.status === 201) ids.push(l.json('line.id')); }
  const sr = P(`/api/orders/${oid}/send`, {}, st.cj);
  if (!check(sr, { sent: (r) => r.status === 200 }) && Math.random() < 0.05) console.log('send failed', sr.status, String(sr.body).slice(0, 140));
  for (const id of ids) { P(`/api/order-lines/${id}/transition`, { action: 'prepare' }, st.kj); P(`/api/order-lines/${id}/transition`, { action: 'ready' }, st.kj); }
  const total = http.get(`${B()}/api/orders/${oid}`, { jar: st.cj, headers: hh() }).json('total');
  if (check(P(`/api/orders/${oid}/close`, { expectedTotal: total }, st.cj), { closed: (r) => r.status === 200 })) { closed.add(1); cycle.add(Date.now() - t0); }
}
