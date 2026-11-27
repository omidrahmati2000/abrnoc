// One endpoint at a fixed arrival rate: how much DB/API CPU does ONE kind of request cost?
//   -e EP=/api/orders?status=open -e USER=lt1_waiter -e RATE=100
import http from 'k6/http';
import { check } from 'k6';
const BASE = __ENV.BASE || 'http://localhost:3001';
const RATE = Number(__ENV.RATE || 50);
export const options = {
  scenarios: { s: { executor: 'constant-arrival-rate', rate: RATE, timeUnit: '1s', duration: __ENV.HOLD || '20s', preAllocatedVUs: 50, maxVUs: 400 } },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
};
export function setup() {
  if (__ENV.PUBLIC) return { sid: '' };                         // public endpoints need no session
  const jar = new http.CookieJar();
  const r = http.post(`${BASE}/api/auth/login`, JSON.stringify({ username: __ENV.USER || 'lt1_waiter', password: 'narenj-demo' }), { headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.8.0.1' }, jar });
  return { sid: r.cookies.sid[0].value };
}
export default function (d) {
  const res = http.get(`${BASE}${__ENV.EP}`, { headers: { ...(d.sid ? { cookie: `sid=${d.sid}` } : {}), 'x-forwarded-for': `10.9.${__VU % 250}.${__ITER % 250}` } }   /* many client IPs: the per-IP throttle is not what we measure */);
  check(res, { ok: (x) => x.status === 200 });
}
