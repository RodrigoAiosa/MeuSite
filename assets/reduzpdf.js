/* ═══════════════════════════════════════════════════════════════════
   Reduzir PDF
   Diminui o tamanho de um PDF NO NAVEGADOR do visitante: o arquivo não
   sai do computador de quem usa. Três níveis:
   - "recomendada" e "forte": recomprimem as imagens do PDF (fotos e
     páginas escaneadas) e mantêm o texto selecionável;
   - "maxima": redesenha cada página como imagem (para escaneados);
     o texto deixa de ser selecionável.
   Bibliotecas (carregadas só quando a pessoa usa): pdf-lib (MIT) e
   pdf.js (Apache 2.0), em assets/vendor/.
   ═══════════════════════════════════════════════════════════════════ */
(() => {
  const raiz = document.getElementById("rp");
  if (!raiz) return;
  const q = s => raiz.querySelector(s);
  const LIMITE_MB = 100;
  const LIBS = {
    pdflib: ["assets/vendor/pdf-lib-1.17.1.min.js", "PDFLib"],
    pdfjs: ["assets/vendor/pdfjs-3.11.174.min.js", "pdfjsLib"]
  };
  const NIVEIS = {
    recomendada: { nome: "Recomendada", maxLado: 1800, qualidade: 0.72 },
    forte: { nome: "Forte", maxLado: 1200, qualidade: 0.55 },
    maxima: { nome: "Máxima", dpi: 120, qualidade: 0.6 }
  };
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const evento = (n, d) => { try { if (window.va) window.va("event", { name: n, data: d }); } catch (_) {} };
  const tam = b => b >= 1048576 ? (b / 1048576).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " MB" : Math.max(1, Math.round(b / 1024)).toLocaleString("pt-BR") + " KB";
  const pausa = () => new Promise(r => setTimeout(r, 0));

  /* ── carregamento sob demanda das bibliotecas ── */
  const carregadas = {};
  function lib(tipo) {
    const [src, global] = LIBS[tipo];
    if (window[global]) return Promise.resolve(window[global]);
    return carregadas[tipo] ||= new Promise((ok, erro) => {
      const s = document.createElement("script"); s.src = src; s.async = true;
      s.onload = () => ok(window[global]);
      s.onerror = () => { delete carregadas[tipo]; erro(new Error("Não foi possível carregar o redutor de PDF. Verifique a conexão e tente de novo.")); };
      document.head.appendChild(s);
    });
  }

  /* ── canvas → JPEG ── */
  function novoCanvas(w, h) {
    if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
    const c = document.createElement("canvas"); c.width = w; c.height = h; return c;
  }
  async function paraJpeg(canvas, qualidade) {
    const blob = canvas.convertToBlob
      ? await canvas.convertToBlob({ type: "image/jpeg", quality: qualidade })
      : await new Promise(r => canvas.toBlob(r, "image/jpeg", qualidade));
    return new Uint8Array(await blob.arrayBuffer());
  }
  function desenhar(fonte, w, h) {
    const c = novoCanvas(w, h), g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
    g.drawImage(fonte, 0, 0, w, h);
    return c;
  }

  /* ── níveis "recomendada" e "forte": recomprime as imagens, mantém o texto ── */
  async function recomprimir(bytes, nivel, progresso) {
    const P = await lib("pdflib");
    const { PDFDocument, PDFName, PDFRawStream, PDFArray, PDFDict, PDFNumber, PDFBool, PDFRef, decodePDFRawStream } = P;
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const ctx = doc.context;
    const N = n => PDFName.of(n);
    const nome = v => (v instanceof PDFName ? v.asString().replace(/^\//, "") : null);
    const num = v => (v instanceof PDFNumber ? v.asNumber() : NaN);

    const objetos = ctx.enumerateIndirectObjects();
    // máscaras (SMask / Mask) precisam continuar em tons de cinza sem perda: não mexer nelas
    const mascaras = new Set();
    for (const [, obj] of objetos) {
      const d = obj instanceof PDFRawStream ? obj.dict : obj instanceof PDFDict ? obj : null;
      if (!d) continue;
      for (const k of ["SMask", "Mask"]) { const v = d.get(N(k)); if (v instanceof PDFRef) mascaras.add(v.toString()); }
    }

    // diagnóstico: quanto do arquivo é fonte embutida e quais fontes são completas (sem subconjunto)
    const fontes = { bytes: 0, nomes: [] };
    for (const [, obj] of objetos) {
      if (!(obj instanceof PDFDict) || nome(obj.get(N("Type"))) !== "FontDescriptor") continue;
      for (const k of ["FontFile", "FontFile2", "FontFile3"]) {
        const ff = obj.lookup(N(k));
        if (ff instanceof PDFRawStream) {
          fontes.bytes += ff.contents.length;
          const fn = nome(obj.get(N("FontName"))) || "";
          if (ff.contents.length > 150000) fontes.nomes.push(fn.replace(/^[A-Z]{6}\+/, "").replace(/#20/g, " "));
        }
      }
    }
    const pularam = { formato: 0, bytes: 0 };
    const imagens = objetos.filter(([ref, obj]) => obj instanceof PDFRawStream && nome(obj.dict.get(N("Subtype"))) === "Image" && !mascaras.has(ref.toString()));
    let trocadas = 0;
    for (let i = 0; i < imagens.length; i++) {
      const [ref, obj] = imagens[i], d = obj.dict;
      if (i % 3 === 0) { progresso(`Otimizando imagens: ${i + 1} de ${imagens.length}…`); await pausa(); }
      try {
        const w = num(d.lookup(N("Width"))), h = num(d.lookup(N("Height")));
        if (!(w > 0 && h > 0) || w * h < 40000) continue;
        if (d.lookup(N("ImageMask")) instanceof PDFBool && d.lookup(N("ImageMask")).asBoolean()) continue;
        if (d.get(N("Decode"))) continue;
        if (num(d.lookup(N("BitsPerComponent"))) !== 8) continue;
        // espaço de cor: só RGB (3) ou cinza (1)
        let cs = d.lookup(N("ColorSpace")), comps = 0;
        if (cs instanceof PDFArray && nome(cs.lookup(0)) === "ICCBased") { const icc = cs.lookup(1); comps = icc && icc.dict ? num(icc.dict.lookup(N("N"))) : 0; }
        else if (nome(cs) === "DeviceRGB") comps = 3; else if (nome(cs) === "DeviceGray") comps = 1;
        const pular = () => { if (obj.contents.length > 100000) { pularam.formato++; pularam.bytes += obj.contents.length; } };
        if (comps !== 3 && comps !== 1) { pular(); continue; }
        // filtros: JPEG (DCTDecode) ou sem perda (Flate, LZW, ASCII85…), sem parâmetros extras
        if (d.get(N("DecodeParms")) || d.get(N("DP"))) { pular(); continue; }
        const fl = d.lookup(N("Filter"));
        const filtros = fl instanceof PDFArray ? fl.asArray().map(x => nome(x)) : fl ? [nome(fl)] : [];
        const SEM_PERDA = ["FlateDecode", "LZWDecode", "ASCII85Decode", "ASCIIHexDecode", "RunLengthDecode"];
        const ultimo = filtros[filtros.length - 1], antes = filtros.slice(0, -1);
        let fonte;
        if (ultimo === "DCTDecode" && antes.every(x => SEM_PERDA.includes(x))) {
          let jpg = obj.contents;
          if (antes.length) {
            const tmp = d.clone(ctx); tmp.set(N("Filter"), ctx.obj(antes.map(x => N(x))));
            jpg = decodePDFRawStream(PDFRawStream.of(tmp, obj.contents)).decode();
          }
          fonte = await createImageBitmap(new Blob([jpg], { type: "image/jpeg" }));
        } else if (filtros.length && filtros.every(x => SEM_PERDA.includes(x))) {
          const px = decodePDFRawStream(obj).decode();
          if (px.length < w * h * comps) continue;
          const rgba = new Uint8ClampedArray(w * h * 4);
          for (let p = 0, s = 0, t = w * h; p < t; p++, s += comps) {
            const o = p * 4;
            if (comps === 3) { rgba[o] = px[s]; rgba[o + 1] = px[s + 1]; rgba[o + 2] = px[s + 2]; }
            else { rgba[o] = rgba[o + 1] = rgba[o + 2] = px[s]; }
            rgba[o + 3] = 255;
          }
          fonte = await createImageBitmap(new ImageData(rgba, w, h));
        } else { pular(); continue; }

        const fator = Math.min(1, nivel.maxLado / Math.max(w, h));
        const nw = Math.max(1, Math.round(w * fator)), nh = Math.max(1, Math.round(h * fator));
        const jpg = await paraJpeg(desenhar(fonte, nw, nh), nivel.qualidade);
        if (fonte.close) fonte.close();
        if (jpg.length >= obj.contents.length * 0.9) continue; // não compensa
        const novo = { Type: "XObject", Subtype: "Image", Width: nw, Height: nh, ColorSpace: "DeviceRGB", BitsPerComponent: 8, Filter: "DCTDecode" };
        const stream = ctx.stream(jpg, novo);
        for (const k of ["SMask", "Mask", "Interpolate", "Intent", "OC"]) { const v = d.get(N(k)); if (v) stream.dict.set(N(k), v); }
        ctx.assign(ref, stream);
        trocadas++;
      } catch (_) { /* imagem que o navegador não lê: fica como está */ }
    }
    progresso("Montando o PDF reduzido…"); await pausa();
    return { bytes: await doc.save({ useObjectStreams: true }), imagens: imagens.length, trocadas, fontes, pularam, paginas: doc.getPageCount() };
  }

  /* ── nível "máxima": cada página vira uma imagem JPEG ── */
  async function rasterizar(bytes, nivel, progresso) {
    const [pdfjs, P] = await Promise.all([lib("pdfjs"), lib("pdflib")]);
    pdfjs.GlobalWorkerOptions.workerSrc = "assets/vendor/pdfjs-3.11.174.worker.min.js";
    const origem = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
    const saida = await P.PDFDocument.create();
    for (let n = 1; n <= origem.numPages; n++) {
      progresso(`Convertendo página ${n} de ${origem.numPages}…`); await pausa();
      const pag = await origem.getPage(n);
      const base = pag.getViewport({ scale: 1 });
      const escala = Math.min(nivel.dpi / 72, 2600 / Math.max(base.width, base.height));
      const vp = pag.getViewport({ scale: escala });
      const c = document.createElement("canvas");
      c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      await pag.render({ canvasContext: g, viewport: vp }).promise;
      const img = await saida.embedJpg(await paraJpeg(c, nivel.qualidade));
      const p = saida.addPage([base.width, base.height]);
      p.drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
      c.width = c.height = 0; pag.cleanup();
    }
    const paginas = origem.numPages;
    await origem.destroy();
    progresso("Montando o PDF reduzido…"); await pausa();
    return { bytes: await saida.save({ useObjectStreams: true }), paginas };
  }

  /* ── interface ── */
  const entrada = q("#rpEntrada"), msg = q("#rpMsg"), res = q("#rpResultado"), input = q("#rpArquivo");
  let arquivo = null, original = null, urlAtual = null, ocupado = false;

  const nivelEscolhido = () => (q('input[name="rpNivel"]:checked') || {}).value || "recomendada";
  function aviso(texto, erro) { msg.hidden = !texto; msg.textContent = texto || ""; msg.classList.toggle("rx-erro", !!erro); }

  async function processar(chave) {
    if (!original || ocupado) return;
    ocupado = true; entrada.classList.add("rx-carregando"); res.hidden = true;
    const nivel = NIVEIS[chave], t0 = performance.now();
    try {
      aviso("Preparando…");
      let r;
      try {
        r = chave === "maxima" ? await rasterizar(original, nivel, aviso) : await recomprimir(original, nivel, aviso);
      } catch (e) {
        if (/encrypt/i.test(e && (e.name + e.message))) throw new Error("Este PDF tem proteção. Escolha o nível Máxima, que funciona com PDFs protegidos sem senha de abertura.");
        if (e && e.name === "PasswordException") throw new Error("Este PDF pede senha para abrir. Remova a senha e tente de novo.");
        throw e;
      }
      const ganhou = r.bytes.length < original.length * 0.99; // menos de 1% não conta como redução
      const final = ganhou ? r.bytes : original;
      const pct = Math.round((1 - final.length / original.length) * 100);
      if (urlAtual) URL.revokeObjectURL(urlAtual);
      urlAtual = URL.createObjectURL(new Blob([final], { type: "application/pdf" }));
      const nomeSaida = arquivo.name.replace(/\.pdf$/i, "") + (ganhou ? "-reduzido" : "") + ".pdf";
      const outros = Object.keys(NIVEIS).filter(k => k !== chave);
      const pesoFontes = r.fontes && r.fontes.bytes > original.length * 0.4;
      const dica = !ganhou
        ? (chave === "maxima" ? "Este PDF já está bem otimizado: nenhum nível conseguiu deixá-lo menor."
          : pesoFontes ? `${tam(r.fontes.bytes)} dos ${tam(original.length)} deste PDF são fontes embutidas${r.fontes.nomes.length ? " completas (" + [...new Set(r.fontes.nomes)].slice(0, 4).join(", ") + ")" : ""}. O redutor não mexe nas fontes, para não estragar o texto. Gere o PDF de novo pelo Word em Arquivo › Salvar como › PDF, com "Tamanho mínimo" e sem a opção "Compatível com ISO 19005-1 (PDF/A)". Isso costuma incluir só as letras usadas e deixa o arquivo bem menor. O nível Máxima também reduz, mas o texto vira imagem.`
          : r.pularam && r.pularam.formato ? "As imagens deste PDF estão num formato que o redutor ainda não processa (por exemplo, CMYK ou JPEG 2000). Tente o nível Máxima."
          : "Este PDF quase não tem imagens para comprimir. Se ele for escaneado, tente o nível Máxima.")
        : chave === "maxima" ? "No nível Máxima o texto vira imagem e não dá mais para selecionar ou copiar."
        : r.trocadas === 0 ? "O ganho veio da reorganização do arquivo; não havia imagens grandes para comprimir." : "O texto continua selecionável. As imagens foram comprimidas.";
      res.innerHTML = `
        <div class="rp-res-topo">
          <div><div class="rx-arq">📄 ${esc(arquivo.name)}</div><div class="rx-sub">${r.paginas} página${r.paginas === 1 ? "" : "s"} · nível ${esc(nivel.nome)}</div></div>
          <button type="button" class="btn btn-ghost rx-novo" data-rp="novo" data-cta="reduzirpdf_outro">Reduzir outro PDF</button>
        </div>
        <div class="rp-tamanhos">
          <div><small>Antes</small><b>${tam(original.length)}</b></div>
          <div class="rp-seta" aria-hidden="true">→</div>
          <div><small>Depois</small><b class="${ganhou ? "rx-up" : ""}">${tam(final.length)}</b></div>
          <div><small>Redução</small><b class="${ganhou ? "rx-up" : ""}">${ganhou ? pct + "%" : "0%"}</b></div>
        </div>
        <p class="rp-dica">${esc(dica)}</p>
        <div class="rp-acoes">
          <a class="btn btn-primary" href="${urlAtual}" download="${esc(nomeSaida)}" data-cta="reduzirpdf_baixar">⬇️ Baixar PDF${ganhou ? " reduzido" : ""}</a>
          ${outros.map(k => `<button type="button" class="btn btn-ghost" data-rp="nivel" data-nivel="${k}" data-cta="reduzirpdf_nivel_${k}">Tentar nível ${esc(NIVEIS[k].nome)}</button>`).join("")}
        </div>`;
      res.hidden = false; aviso("");
      evento("reduzir_pdf", { nivel: chave, reducao: pct, mb: Math.round(original.length / 1048576), seg: Math.round((performance.now() - t0) / 1000) });
    } catch (e) {
      aviso((e && e.message && /[À-ú]/.test(e.message)) ? e.message : "Não foi possível ler este PDF. Ele pode estar corrompido ou usar um formato que o navegador não abre.", true);
      evento("reduzir_pdf_erro", { nivel: chave });
    } finally {
      ocupado = false; entrada.classList.remove("rx-carregando");
    }
  }

  async function receber(f) {
    if (!f || ocupado) return;
    if (!/\.pdf$/i.test(f.name) && f.type !== "application/pdf") return aviso("Envie um arquivo PDF.", true);
    if (f.size > LIMITE_MB * 1048576) return aviso(`O arquivo tem ${tam(f.size)}. O limite é ${LIMITE_MB} MB.`, true);
    arquivo = f; original = new Uint8Array(await f.arrayBuffer());
    if (String.fromCharCode(...original.subarray(0, 1024)).indexOf("%PDF") < 0) { original = null; return aviso("Este arquivo não parece ser um PDF válido.", true); }
    processar(nivelEscolhido());
  }

  input.addEventListener("change", () => { receber(input.files[0]); input.value = ""; });
  ["dragenter", "dragover"].forEach(t => entrada.addEventListener(t, e => { e.preventDefault(); entrada.classList.add("rx-sobre"); }));
  ["dragleave", "drop"].forEach(t => entrada.addEventListener(t, e => { e.preventDefault(); entrada.classList.remove("rx-sobre"); }));
  entrada.addEventListener("drop", e => receber(e.dataTransfer.files[0]));
  raiz.addEventListener("click", e => {
    const b = e.target.closest("[data-rp]"); if (!b) return;
    if (b.dataset.rp === "nivel") { const r = q(`input[name="rpNivel"][value="${b.dataset.nivel}"]`); if (r) r.checked = true; processar(b.dataset.nivel); }
    if (b.dataset.rp === "novo") { res.hidden = true; original = arquivo = null; aviso(""); input.click(); }
  });
  raiz.addEventListener("change", e => { if (e.target.name === "rpNivel" && original) processar(e.target.value); });
})();
