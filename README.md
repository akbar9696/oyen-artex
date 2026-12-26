# Oyen-ARTEX 🐱

Versi ringan pola ARTEX + worker Hermes + sandbox + maskot Oyen.
Ditulis ulang dari nol, tanpa kode ARTEX (AGPL), tanpa dependensi, Node.js saja.

## Fitur
- **Dual ledger**: aset (domain→endpoint, cakupan tested/untested terhitung) vs eksplorasi (goal/intent/fact, fact punya confidence observed|inferred + source).
- **Evidence-bound finding**: wajib `evidence.proof` + `counterevidence`, peran baseline/proof/verification/supporting.
- **Approval gate**: keputusan dicatat `decided_by` human|rule|model|system; hanya human boleh memperlebar scope.
- **Noise governor**: maks 30 request tulis/menit/IP.
- **Worker Hermes**: antrean tugas `sandbox` atau `llm` (endpoint OpenAI-compatible opsional via env `LLM_URL`, `LLM_KEY`, `LLM_MODEL`; jangan hardcode key).
- **Sandbox**: perintah allowlist saja (echo/date/uname/whoami/uptime), tanpa shell, timeout 5 detik.
- **UI Oyen** Bahasa Indonesia di `/`.

## Deploy di Altare (ubuntu-server)
Di console Altare (root shell):
```bash
git clone https://github.com/akbar9696/oyen-artex.git
cd oyen-artex
PORT=8787 node server.js
```
Buka lewat relay/port Altare yang tersedia. Data tersimpan di `data/ledger.json`.

## API ringkas
- `GET /api/health`, `GET /api/coverage`
- `GET|POST /api/assets`, `GET|POST /api/exploration`
- `GET|POST /api/findings` (proof + counterevidence wajib)
- `POST /api/approvals`, `GET|POST /api/jobs`

Lisensi MIT.
