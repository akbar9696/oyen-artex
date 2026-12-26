// Oyen-ARTEX ringan — pola ditulis ulang, tanpa kode ARTEX (AGPL).
// Dual ledger + evidence-bound finding + approval gate + noise governor
// + worker Hermes (antrean) + sandbox allowlist. Tanpa dependensi.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const crypto = require('crypto');

const PORT = process.env.PORT || 8787;
const DATA = path.join(__dirname, 'data', 'ledger.json');
const LLM_URL = process.env.LLM_URL || ''; // opsional, OpenAI-compatible
const LLM_KEY = process.env.LLM_KEY || '';

function load() {
  try { return JSON.parse(fs.readFileSync(DATA, 'utf8')); }
  catch { return { assets: [], exploration: [], findings: [], jobs: [], approvals: [] }; }
}
function save(db) { fs.mkdirSync(path.dirname(DATA), { recursive: true }); fs.writeFileSync(DATA, JSON.stringify(db, null, 2)); }
let db = load();
const id = () => crypto.randomUUID().slice(0, 8);

// Noise governor: maks 30 request tulis / menit / IP, backoff sederhana.
const hits = new Map();
function governor(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter(t => now - t < 60000);
  arr.push(now); hits.set(ip, arr);
  return arr.length <= 30;
}

// Sandbox: hanya perintah allowlist, tanpa shell, timeout 5 dtk.
const ALLOW = { echo: '/bin/echo', date: '/bin/date', uname: '/usr/bin/uname', whoami: '/usr/bin/whoami', uptime: '/usr/bin/uptime' };
function sandbox(cmd, args = []) {
  return new Promise((resolve) => {
    if (!ALLOW[cmd]) return resolve({ ok: false, error: 'perintah di luar allowlist: ' + cmd });
    const clean = args.map(String).filter(a => /^[\w.\-+ ]{0,64}$/.test(a));
    execFile(ALLOW[cmd], clean, { timeout: 5000, maxBuffer: 65536 }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: String(stdout).slice(0, 2000), stderr: String(stderr).slice(0, 500) });
    });
  });
}

// Worker Hermes ringan: antrean tugas, proses satu-satu.
let working = false;
async function hermesTick() {
  if (working) return;
  const job = db.jobs.find(j => j.status === 'queued');
  if (!job) return;
  working = true; job.status = 'running'; job.started = new Date().toISOString(); save(db);
  try {
    if (job.type === 'sandbox') job.result = await sandbox(job.cmd, job.args);
    else if (job.type === 'llm' && LLM_URL) {
      const r = await fetch(LLM_URL, { method: 'POST', headers: { 'content-type': 'application/json', ...(LLM_KEY ? { authorization: 'Bearer ' + LLM_KEY } : {}) }, body: JSON.stringify({ model: process.env.LLM_MODEL || 'default', messages: [{ role: 'user', content: String(job.prompt || '').slice(0, 4000) }] }) });
      job.result = { ok: r.ok, status: r.status, body: (await r.text()).slice(0, 2000) };
    } else if (job.type === 'llm') job.result = { ok: false, error: 'LLM_URL belum diset di env' };
    else job.result = { ok: false, error: 'tipe tugas tidak dikenal' };
    job.status = 'done';
  } catch (e) { job.status = 'failed'; job.result = { ok: false, error: String(e).slice(0, 300) }; }
  job.finished = new Date().toISOString(); save(db); working = false;
  setImmediate(hermesTick);
}

function json(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); }
function body(req) { return new Promise(r => { let d = ''; req.on('data', c => { d += c; if (d.length > 1e6) req.destroy(); }); req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch { r({}); } }); }); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (req.method !== 'GET' && !governor(req.socket.remoteAddress || '?')) return json(res, 429, { error: 'noise governor: terlalu cepat, tunggu sebentar' });

  if (p === '/' ) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(fs.readFileSync(path.join(__dirname, 'public', 'index.html'))); }
  if (p === '/api/health') return json(res, 200, { ok: true, app: 'oyen-artex', assets: db.assets.length, findings: db.findings.length, jobs: db.jobs.length, llm: !!LLM_URL });

  // Ledger aset: domain -> subdomain -> service -> endpoint
  if (p === '/api/assets' && req.method === 'GET') return json(res, 200, db.assets);
  if (p === '/api/assets' && req.method === 'POST') {
    const b = await body(req);
    if (!b.name) return json(res, 400, { error: 'name wajib' });
    const a = { id: id(), kind: b.kind || 'endpoint', name: String(b.name).slice(0, 200), parent: b.parent || null, tested: false, created: new Date().toISOString() };
    db.assets.push(a); save(db); return json(res, 201, a);
  }
  // Ledger eksplorasi: goal/intent/fact/finding, fact punya confidence
  if (p === '/api/exploration' && req.method === 'GET') return json(res, 200, db.exploration);
  if (p === '/api/exploration' && req.method === 'POST') {
    const b = await body(req);
    if (!['goal', 'intent', 'fact'].includes(b.kind) || !b.text) return json(res, 400, { error: 'kind goal|intent|fact + text wajib' });
    const e = { id: id(), kind: b.kind, text: String(b.text).slice(0, 1000), asset: b.asset || null, confidence: b.kind === 'fact' ? (b.confidence === 'observed' ? 'observed' : 'inferred') : null, source: b.source || 'manual', created: new Date().toISOString() };
    db.exploration.push(e); save(db); return json(res, 201, e);
  }
  // Finding evidence-bound: proof + counterevidence wajib
  if (p === '/api/findings' && req.method === 'GET') return json(res, 200, db.findings);
  if (p === '/api/findings' && req.method === 'POST') {
    const b = await body(req);
    const ev = b.evidence || {};
    if (!b.title || !ev.proof) return json(res, 400, { error: 'title + evidence.proof wajib (evidence-bound)' });
    if (!b.counterevidence) return json(res, 400, { error: 'counterevidence wajib sebelum finding diterima' });
    const f = { id: id(), title: String(b.title).slice(0, 300), severity: b.severity || 'medium', asset: b.asset || null,
      evidence: { baseline: ev.baseline || '', proof: String(ev.proof).slice(0, 2000), verification: ev.verification || '', supporting: ev.supporting || '' },
      counterevidence: String(b.counterevidence).slice(0, 1000), status: 'suspected', evidence_version: 1, created: new Date().toISOString() };
    db.findings.push(f); save(db); return json(res, 201, f);
  }
  // Approval gate: keputusan dicatat decided_by, scope tidak bisa diperlebar otomatis
  if (p === '/api/approvals' && req.method === 'POST') {
    const b = await body(req);
    if (!b.action || !['human', 'rule', 'model', 'system'].includes(b.decided_by)) return json(res, 400, { error: 'action + decided_by human|rule|model|system wajib' });
    if (b.decided_by !== 'human' && b.widens_scope) return json(res, 403, { error: 'gate: hanya human boleh memperlebar scope' });
    const a = { id: id(), action: String(b.action).slice(0, 300), decided_by: b.decided_by, widens_scope: !!b.widens_scope, created: new Date().toISOString() };
    db.approvals.push(a); save(db); return json(res, 201, a);
  }
  // Hermes: antrean tugas sandbox/llm
  if (p === '/api/jobs' && req.method === 'GET') return json(res, 200, db.jobs.slice(-20));
  if (p === '/api/jobs' && req.method === 'POST') {
    const b = await body(req);
    const j = { id: id(), type: b.type || 'sandbox', cmd: b.cmd || '', args: b.args || [], prompt: b.prompt || '', status: 'queued', created: new Date().toISOString() };
    db.jobs.push(j); save(db); setImmediate(hermesTick); return json(res, 201, j);
  }
  if (p === '/api/coverage') {
    const total = db.assets.length, tested = db.assets.filter(a => a.tested).length;
    return json(res, 200, { assets: total, tested, untested: total - tested, findings: db.findings.length, facts: db.exploration.filter(e => e.kind === 'fact').length });
  }
  json(res, 404, { error: 'tidak ditemukan' });
});
server.listen(PORT, () => console.log('Oyen-ARTEX jalan di port ' + PORT));
