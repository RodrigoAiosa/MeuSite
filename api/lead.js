// Cópia de segurança dos leads do diagnóstico: grava no Supabase (tabela leads) pela função registrar_lead.
// O site continua enviando o lead para o Make; esta cópia garante que nenhum lead se perca se o Make parar.
const SUPABASE_URL = "https://qggvnsoxkjqwsxpfutyi.supabase.co";
// chave publicável (pública por definição): só consegue chamar registrar_lead; a tabela não pode ser lida com ela
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || "sb_publishable_YwVIhm1KANQSEJyNTGP3yA_pIkKtyog";
const cab = (req, n) => { const v = req.headers[n]; return Array.isArray(v) ? v[0] : v || ""; };

module.exports = async function handler(req, res) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).end(); }
  const origem = cab(req, "origin") || cab(req, "referer");
  if (origem && !/^https?:\/\/(www\.)?(skydatasolution\.com\.br|rodrigoaiosa\.vercel\.app|[a-z0-9-]+\.vercel\.app|localhost(:\d+)?)/i.test(origem)) return res.status(403).end();
  let p = req.body;
  try { if (typeof p === "string") p = JSON.parse(p); else if (Buffer.isBuffer(p)) p = JSON.parse(p.toString("utf8")); } catch (_) { return res.status(400).end(); }
  if (!p || typeof p !== "object" || !p.nome || !p.empresa || !p.contato) return res.status(400).end();
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/registrar_lead`, {
      method: "POST",
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p }),
    });
    if (!r.ok) { console.error("lead", r.status, (await r.text()).slice(0, 300)); return res.status(502).end(); }
    return res.status(204).end();
  } catch (e) {
    console.error("lead", e.message);
    return res.status(502).end();
  }
};
