// Cópia de segurança dos leads do diagnóstico: grava no Supabase (tabela leads) pela função registrar_lead.
// O site continua enviando o lead para o Make; esta cópia garante que nenhum lead se perca se o Make parar.
// Quando o prazo NÃO é urgente, também avisa por e-mail (Resend), sem depender do Make.
const SUPABASE_URL = "https://qggvnsoxkjqwsxpfutyi.supabase.co";
// chave publicável (pública por definição): só consegue chamar registrar_lead; a tabela não pode ser lida com ela
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || "sb_publishable_YwVIhm1KANQSEJyNTGP3yA_pIkKtyog";
// e-mail de aviso: a chave fica só na variável de ambiente RESEND_API_KEY da Vercel (nunca no código)
const RESEND_KEY = process.env.RESEND_API_KEY || "";
const EMAIL_PARA = process.env.LEAD_EMAIL_PARA || "rodrigoaiosa@gmail.com";
const EMAIL_DE = process.env.LEAD_EMAIL_DE || "Site Sky Data Solution <onboarding@resend.dev>";
const DASHBOARD = "https://dashboardskydatasoluction.vercel.app/";

const cab = (req, n) => { const v = req.headers[n]; return Array.isArray(v) ? v[0] : v || ""; };
const esc = v => String(v == null ? "" : v).slice(0, 500).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ehUrgente = prazo => /^urgente/i.test(String(prazo || "").trim());

function htmlAviso(p) {
  const linha = (rot, val) => `<tr><td style="padding:7px 10px;color:#5b6473;width:200px;border-top:1px solid #eef1f5">${rot}</td><td style="padding:7px 10px;color:#111;font-weight:600;border-top:1px solid #eef1f5">${esc(val) || "—"}</td></tr>`;
  const link = /^(https:\/\/wa\.me\/|mailto:)/.test(String(p.link_acao || "")) ? String(p.link_acao) : "";
  const quando = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:620px;color:#222">
  <h2 style="color:#0b7285;margin:0 0 4px">📋 Lead para retomar</h2>
  <p style="margin:0 0 14px;color:#555">Diagnóstico recebido em ${esc(quando)} pelo site. O prazo <b>não é urgente</b>, então o site não ofereceu a Google Agenda: a reunião precisa partir de você.</p>
  <table style="border-collapse:collapse;width:100%;border:1px solid #e3e7ee;border-radius:8px">
    ${linha("Nome", p.nome)}${linha("Empresa", p.empresa)}${linha("WhatsApp ou e-mail", p.contato)}
    ${linha("Setor", p.setor)}${linha("Principal dor", p.dor)}${linha("Pessoas que vão usar", p.equipe)}
    ${linha("Horas por semana na rotina", p.horas_semana)}${linha("Prazo", p.prazo)}${linha("Solução sugerida", p.solucao)}
    ${linha("Case mostrado", p.case_nome)}${p.raiox ? linha("Resultado do Raio-X", p.raiox) : ""}
  </table>
  <p style="margin:18px 0 8px">
    ${link ? `<a href="${esc(link)}" style="background:#25d366;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold;display:inline-block;margin:0 8px 8px 0">Chamar ${/^mailto:/.test(link) ? "por e-mail" : "no WhatsApp"}</a>` : ""}
    <a href="${DASHBOARD}" style="background:#0b7285;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold;display:inline-block;margin:0 0 8px">Abrir Leads para retomar</a>
  </p>
  <p style="color:#888;font-size:12px;margin:10px 0 0">Depois de falar com a pessoa, marque "Contato feito" no quadro Leads para retomar do dashboard.</p>
</div>`;
}

async function avisarPorEmail(p) {
  if (!RESEND_KEY) { console.warn("lead: RESEND_API_KEY não configurada; e-mail de aviso não enviado"); return; }
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", signal: ctl.signal,
      headers: { Authorization: `Bearer ${RESEND_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: EMAIL_DE, to: [EMAIL_PARA],
        subject: `📋 Lead para retomar: ${String(p.nome).slice(0, 80)} - ${String(p.empresa).slice(0, 80)} (${String(p.prazo || "sem prazo").slice(0, 40)})`,
        html: htmlAviso(p),
      }),
    });
    if (!r.ok) console.error("lead e-mail", r.status, (await r.text()).slice(0, 300));
  } catch (e) {
    console.error("lead e-mail", e.message);
  } finally { clearTimeout(t); }
}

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
    // só avisa leads novos (não o reenvio do mesmo contato em 2 minutos) e só quando o prazo não é urgente
    let novo = true; try { const j = await r.json(); if (j && j.novo === false) novo = false; } catch (_) {}
    if (novo && !ehUrgente(p.prazo)) await avisarPorEmail(p);
    return res.status(204).end();
  } catch (e) {
    console.error("lead", e.message);
    return res.status(502).end();
  }
};
