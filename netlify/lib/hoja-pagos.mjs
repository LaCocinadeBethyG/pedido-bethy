// Lógica de la hoja para los avisos de Mercado Pago.
// Escribe/actualiza la pestaña "Pagos Mercado Pago" y marca el pago en "Pedidos 2026".
// Se separa de la función para poder probarla sin publicar.
import crypto from "node:crypto";

export const HOJA_ID_PREDETERMINADA = "1uVOxLcb1b5GQM8O3Hipa-i7R5x5ipvHyUFoqnLO6Cvs";

/* ---------- Firma del aviso de Mercado Pago ---------- */
// Cabecera x-signature: "ts=1704908010,v1=<hex>". Plantilla oficial:
// "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" (se omite lo que no venga).
export function firmaValida({ xSignature, xRequestId, dataId, secreto }) {
  if (!secreto || !xSignature) return false;
  const partes = {};
  for (const p of String(xSignature).split(",")) {
    const i = p.indexOf("=");
    if (i > 0) partes[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  }
  const ts = partes.ts, v1 = partes.v1;
  if (!ts || !v1 || !/^[0-9a-f]{64}$/i.test(v1)) return false;
  let id = String(dataId || "");
  if (/^[a-z0-9]+$/i.test(id)) id = id.toLowerCase();
  let manifiesto = "";
  if (id) manifiesto += `id:${id};`;
  if (xRequestId) manifiesto += `request-id:${xRequestId};`;
  manifiesto += `ts:${ts};`;
  const esperado = crypto.createHmac("sha256", secreto).update(manifiesto).digest("hex");
  const a = Buffer.from(esperado, "hex"), b = Buffer.from(v1.toLowerCase(), "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ---------- Datos del pago ---------- */
const ESTADOS = {
  approved: "Aprobado", pending: "Pendiente", in_process: "Pendiente", authorized: "Pendiente",
  rejected: "Rechazado", cancelled: "Cancelado", refunded: "Reembolsado",
  charged_back: "Contracargo", in_mediation: "En disputa",
};
export const estadoTexto = (s) => ESTADOS[s] || String(s || "");

// Fecha y hora en Durango (America/Mexico_City) como número de serie de Sheets.
export function serialFecha(iso) {
  const d = new Date(iso || Date.now());
  if (isNaN(d)) return "";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(d).map((x) => [x.type, x.value]));
  const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return local / 86400000 + 25569; // 25569 = días entre 30/12/1899 y 1/1/1970
}
export function textoFecha(iso) {
  const d = new Date(iso || Date.now());
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City", day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(d).replace(",", "");
}
const pesos = (n) => "$" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

export function resumenPago(p) {
  const nombre = [p?.payer?.first_name, p?.payer?.last_name].filter(Boolean).join(" ").trim()
    || p?.card?.cardholder?.name || "";
  return {
    id: String(p.id),
    estado: estadoTexto(p.status),
    aprobado: p.status === "approved",
    monto: Number(p.transaction_amount) || 0,
    nombre,
    correo: p?.payer?.email || "",
    concepto: p.description || p?.additional_info?.items?.[0]?.title || "",
    pedido: String(p.external_reference || "").trim(),
    metodo: p.payment_method_id || "",
    tipo: p.payment_type_id || "",
    fechaCreado: p.date_created,
    fechaAprobado: p.date_approved,
  };
}

/* ---------- Ligar con el pedido ---------- */
const limpiar = (s) => String(s || "").trim().toUpperCase().replace(/\s+/g, " ");
// Busca la fila del pedido por número corto (columna A, p. ej. "BG-153" o "BG-123 / BG-125",
// también con ocasión: "BG-132 NAVIDAD") o por la referencia larga del formulario (columna Z).
export function buscarPedido(filas, ref) {
  const r = limpiar(ref);
  if (!r) return -1;
  const rCorta = r.split(" ")[0];
  for (let i = 1; i < filas.length; i++) {
    const f = filas[i] || [];
    const a = limpiar(f[0]), z = limpiar(f[25]);
    if (!a && !z) continue;
    if (z && z === r) return i;
    if (a === r) return i;
    const nums = a.split("/").map((x) => x.trim());
    if (!/\d{4}-\d{4}/.test(r) && nums.some((x) => x === r || x === rCorta)) {
      // Con ocasión ("BG-132 NAVIDAD") solo cuenta si la fila no es de otra ocasión.
      if (r === rCorta || a.includes(r) || !/(NAVIDAD|AÑO NUEVO|REYES)/.test(a)) return i;
    }
  }
  return -1;
}

/* ---------- Acceso a Google Sheets con cuenta de servicio ---------- */
const b64url = (b) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
let tokenCache = null;
export async function tokenGoogle({ correo, clave, fetchImpl = fetch }) {
  if (tokenCache && tokenCache.vence > Date.now() + 60000) return tokenCache.token;
  const ahora = Math.floor(Date.now() / 1000);
  const enc = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const cuerpo = b64url(JSON.stringify({
    iss: correo, scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token", iat: ahora, exp: ahora + 3600,
  }));
  const firma = crypto.createSign("RSA-SHA256").update(`${enc}.${cuerpo}`)
    .sign(String(clave).replace(/\\n/g, "\n"));
  const r = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${enc}.${cuerpo}.${b64url(firma)}`,
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error("Google no dio acceso: " + (j.error_description || j.error || r.status));
  tokenCache = { token: j.access_token, vence: Date.now() + (j.expires_in || 3600) * 1000 };
  return tokenCache.token;
}
export function _olvidarToken() { tokenCache = null; }

export function clienteHoja({ hojaId, token, fetchImpl = fetch }) {
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${hojaId}`;
  const pedir = async (url, opc = {}) => {
    const r = await fetchImpl(url, { ...opc, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Sheets ${r.status}: ${j?.error?.message || ""}`);
    return j;
  };
  const rango = (r) => encodeURIComponent(r);
  return {
    leer: async (r) => (await pedir(`${base}/values/${rango(r)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`)).values || [],
    escribir: (datos) => pedir(`${base}/values:batchUpdate`, {
      method: "POST", body: JSON.stringify({ valueInputOption: "USER_ENTERED", data: datos }),
    }),
    idPestana: async (titulo) => {
      const j = await pedir(`${base}?fields=sheets.properties(sheetId,title)`);
      const s = (j.sheets || []).find((x) => x.properties.title === titulo);
      if (!s) throw new Error(`No existe la pestaña "${titulo}"`);
      return s.properties.sheetId;
    },
    insertarFila2: (sheetId) => pedir(`${base}:batchUpdate`, {
      method: "POST", body: JSON.stringify({ requests: [{ insertDimension: {
        range: { sheetId, dimension: "ROWS", startIndex: 1, endIndex: 2 }, inheritFromBefore: false } }] }),
    }),
  };
}

/* ---------- Escribir el pago ---------- */
const q = (t) => `'${t.replace(/'/g, "''")}'`;

export async function registrarPago(hoja, pago, opc = {}) {
  const PAGOS = opc.pestanaPagos || "Pagos Mercado Pago";
  const PEDIDOS = opc.pestanaPedidos || "Pedidos 2026";
  const res = { pago: pago.id, estado: pago.estado, filaPago: null, nueva: false, pedido: null, cambiosPedido: [] };

  // 1) ¿Ya está el pedido en la hoja?
  const pedidos = await hoja.leer(`${q(PEDIDOS)}!A:Z`);
  const iPed = buscarPedido(pedidos, pago.pedido);
  const folio = iPed > 0 ? String(pedidos[iPed][0] || "").trim() : "";
  if (iPed > 0) res.pedido = { fila: iPed + 1, folio };

  // 2) Pestaña de pagos: buscar por número de operación (columna I).
  const pagos = await hoja.leer(`${q(PAGOS)}!A:J`);
  const iPago = pagos.findIndex((f, i) => i > 0 && String(f?.[8] ?? "").trim() === pago.id);
  const cuando = pago.fechaAprobado || pago.fechaCreado;

  if (iPago < 0) {
    let nota;
    if (folio) nota = `Folio ${folio}`;
    else if (!pago.pedido) nota = "Pago sin número de pedido (liga de pago u otro cobro): ligar a mano";
    else nota = "⚠️ Su pedido no está en la hoja";
    if (!pago.aprobado && pago.estado === "Pendiente" && pago.tipo === "ticket") nota += " · Eligió pagar en efectivo en tienda; aún no paga";
    const fila = [serialFecha(pago.fechaCreado || cuando), pago.monto, pago.estado, pago.nombre, pago.correo,
      pago.concepto, pago.pedido, pago.metodo, /^\d{1,15}$/.test(pago.id) ? Number(pago.id) : pago.id, nota];
    await hoja.insertarFila2(await hoja.idPestana(PAGOS));
    await hoja.escribir([{ range: `${q(PAGOS)}!A2:J2`, values: [fila] }]);
    res.filaPago = 2; res.nueva = true;
  } else {
    // Justo antes de escribir, se vuelve a ubicar la fila por si otra fila se insertó arriba.
    const pagos2 = await hoja.leer(`${q(PAGOS)}!A:J`);
    const i2 = pagos2.findIndex((f, i) => i > 0 && String(f?.[8] ?? "").trim() === pago.id);
    if (i2 < 0) throw new Error("La fila del pago se movió; se reintentará");
    const f = pagos2[i2], n = i2 + 1;
    let nota = String(f[9] || "");
    if (pago.aprobado && f[2] !== "Aprobado" && !/Pagado el/.test(nota)) nota = (nota ? nota + " · " : "") + `Pagado el ${textoFecha(cuando)}`;
    if (folio && !nota.includes(folio)) nota = (nota ? nota + " · " : "") + `Folio ${folio}`;
    await hoja.escribir([
      { range: `${q(PAGOS)}!B${n}:C${n}`, values: [[pago.monto, pago.estado]] },
      { range: `${q(PAGOS)}!H${n}`, values: [[pago.metodo || f[7] || ""]] },
      { range: `${q(PAGOS)}!J${n}`, values: [[nota]] },
    ]);
    res.filaPago = n;
  }

  // 3) Marcar el pedido, solo con pago aprobado y si nadie lo registró ya.
  if (pago.aprobado && iPed > 0) {
    const pedidos2 = await hoja.leer(`${q(PEDIDOS)}!A:Z`);
    const i2 = buscarPedido(pedidos2, pago.pedido);
    if (i2 < 0) throw new Error("La fila del pedido se movió; se reintentará");
    const f = pedidos2[i2], n = i2 + 1;
    const forma = String(f[13] ?? ""), notas = String(f[20] ?? "");
    if (!forma.includes(pago.id) && !notas.includes(pago.id)) {
      const datos = [];
      const efectivo = pago.tipo === "ticket";
      if (!forma.trim() || /por pagar/i.test(forma)) {
        datos.push({ range: `${q(PEDIDOS)}!N${n}`, values: [[`${efectivo ? "Mercado Pago (efectivo en tienda)" : "Tarjeta con Mercado Pago"} · pagado, pago #${pago.id}`]] });
        res.cambiosPedido.push("forma de pago");
      }
      const anticipo = f[15], total = Number(f[14]) || 0;
      let aviso = "";
      if (anticipo === "" || anticipo === undefined || anticipo === null) {
        datos.push({ range: `${q(PEDIDOS)}!P${n}`, values: [[pago.monto]] });
        res.cambiosPedido.push("anticipo");
        const pagado = String(f[18] ?? "").trim();
        if (!pagado || pagado === "No") {
          datos.push({ range: `${q(PEDIDOS)}!S${n}`, values: [[total && pago.monto >= total ? "Sí" : "Parcial"]] });
          res.cambiosPedido.push("pagado");
        }
      } else {
        aviso = " ⚠️ Ya había anticipo capturado: revisar si este pago ya está sumado.";
      }
      const linea = `Mercado Pago #${pago.id}: ${pesos(pago.monto)} aprobado el ${textoFecha(cuando)} (registro automático).${aviso}`;
      datos.push({ range: `${q(PEDIDOS)}!U${n}`, values: [[notas ? `${notas} ${linea}` : linea]] });
      res.cambiosPedido.push("notas internas");
      await hoja.escribir(datos);
    }
  }
  return res;
}
