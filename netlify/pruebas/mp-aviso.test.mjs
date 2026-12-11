// Pruebas sin publicar: node --test netlify/pruebas/
// Simula Mercado Pago, Google y la hoja en memoria; no toca la hoja real.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { procesarAviso } from "../functions/mp-aviso.mjs";
import { firmaValida, buscarPedido, serialFecha, _olvidarToken } from "../lib/hoja-pagos.mjs";

const SECRETO = "secreto-de-prueba";
const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).replace(/\n/g, "\\n"); // como se pega en Netlify
const ENV = { MP_ACCESS_TOKEN: "TEST-token", MP_WEBHOOK_SECRET: SECRETO, GOOGLE_SA_EMAIL: "robot@proyecto.iam.gserviceaccount.com", GOOGLE_SA_PRIVATE_KEY: PEM, HOJA_PEDIDOS_ID: "HOJA-PRUEBA" };

function firmar(dataId, requestId, ts = "1765500000") {
  const v1 = crypto.createHmac("sha256", SECRETO).update(`id:${dataId};request-id:${requestId};ts:${ts};`).digest("hex");
  return `ts=${ts},v1=${v1}`;
}

// Hoja en memoria con la misma forma que la real (copia de filas del 11/12/2026).
function hojaInicial() {
  const pedidosEnc = ["Número de pedido","Registrado","Fecha de entrega","Hora de entrega","Cliente","Teléfono","Quién recoge","Platillos","Gravy (1 por cena)","Comentarios","🎆","👑","Ayuda extra","Forma de pago","Total ($)","Anticipo ($)","Resta por pagar ($)","Confirmado","Pagado","Entregado","Notas internas","CAPTURISTA","COMPROBANTE","PENDIENTE","DUDAS","Referencia formulario"];
  const fila = (a, forma, total, anticipo, pagado, notas, z = "") => { const f = Array(26).fill(""); f[0]=a; f[13]=forma; f[14]=total; f[15]=anticipo; f[18]=pagado; f[20]=notas; f[25]=z; return f; };
  return {
    "Pedidos 2026": [pedidosEnc,
      fila("BG-153", "Tarjeta con Mercado Pago · pagado, pago #194607650568", 3200, 1600, "Parcial", "Pedido del formulario...", "BG-1012-2139-BG30 NAVIDAD"),
      fila("BG-160", "Mercado Pago, OXXO o transferencia (por pagar)", 4800, "", "", "", "BG-1112-1010-AB12 NAVIDAD"),
      fila("BG-123 / BG-125", "", 1600, "", "No", "El pedido 125 es el mismo que el 123"),
      fila("BG-170", "Transferencia o depósito", 2000, 500, "Parcial", "Anticipo $500 por transferencia"),
    ],
    "Pagos Mercado Pago": [
      ["Fecha","Monto","Estado","Nombre de quien pagó","Correo","Concepto","Número de pedido","Método","Número de operación","Notas"],
      [46366.91, 1600, "Aprobado", "Blanca Esthela Garcia", "x@x.com", "Anticipo 50% · Pedido BG-1012-2139-BG30 NAVIDAD", "BG-1012-2139-BG30 NAVIDAD", "visa", 194607650568, "Folio BG-153"],
      [46366.62, 2550, "Pendiente", "", "", "Anticipo 50% · Pedido BG-1012-1453-JD88 NAVIDAD", "BG-1012-1453-JD88 NAVIDAD", "paycash", 194532786340, "⚠️ Eligió pagar en efectivo en tienda y aún no paga."],
    ],
  };
}

const colNum = (c) => c.split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
function parseRango(r) {
  const m = decodeURIComponent(r).match(/^'(.+)'!([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/);
  return { hoja: m[1].replace(/''/g, "'"), c1: colNum(m[2]), f1: m[3] ? +m[3] - 1 : 0, c2: colNum(m[4] || m[2]), f2: m[5] ? +m[5] - 1 : (m[3] && !m[4] ? +m[3] - 1 : Infinity) };
}

function simulador(pagosMP, hoja = hojaInicial()) {
  const llamadas = [];
  const fetchImpl = async (url, opc = {}) => {
    llamadas.push(url);
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
    let m;
    if ((m = url.match(/api\.mercadopago\.com\/v1\/payments\/(\d+)/))) {
      assert.equal(opc.headers.Authorization, "Bearer TEST-token");
      return pagosMP[m[1]] ? json(pagosMP[m[1]]) : json({ message: "not found" }, 404);
    }
    if (url === "https://oauth2.googleapis.com/token") {
      const jwt = new URLSearchParams(String(opc.body)).get("assertion").split(".");
      const ok = crypto.createVerify("RSA-SHA256").update(jwt[0] + "." + jwt[1]).verify(publicKey, Buffer.from(jwt[2], "base64url"));
      assert.ok(ok, "la firma del JWT de Google debe ser válida");
      assert.equal(JSON.parse(Buffer.from(jwt[1], "base64url")).iss, ENV.GOOGLE_SA_EMAIL);
      return json({ access_token: "ya29.prueba", expires_in: 3600 });
    }
    assert.ok(url.startsWith("https://sheets.googleapis.com/v4/spreadsheets/HOJA-PRUEBA"), "solo la hoja de prueba: " + url);
    assert.equal(opc.headers.Authorization, "Bearer ya29.prueba");
    if ((m = url.match(/\/values\/([^?]+)\?/))) {
      const r = parseRango(m[1]);
      const filas = hoja[r.hoja].map((f) => f.slice(r.c1, r.c2 + 1));
      return json({ values: filas });
    }
    if (url.endsWith("/values:batchUpdate")) {
      for (const d of JSON.parse(opc.body).data) {
        const r = parseRango(d.range);
        d.values.forEach((vals, k) => { const fila = (hoja[r.hoja][r.f1 + k] ||= []); vals.forEach((v, j) => { while (fila.length < r.c1 + j) fila.push(""); fila[r.c1 + j] = v; }); });
      }
      return json({});
    }
    if (url.includes("?fields=")) return json({ sheets: Object.keys(hoja).map((t, i) => ({ properties: { title: t, sheetId: i + 100 } })) });
    if (url.endsWith(":batchUpdate")) {
      const req = JSON.parse(opc.body).requests[0].insertDimension;
      const titulo = Object.keys(hoja)[req.range.sheetId - 100];
      hoja[titulo].splice(1, 0, Array(10).fill(""));
      return json({});
    }
    throw new Error("URL inesperada " + url);
  };
  return { fetchImpl, hoja, llamadas };
}

const aviso = (id, { firma = true, tipo = "payment", rid = "req-1" } = {}) => new Request(
  `https://www.lacocinadebethygaytan.com/api/mp-aviso?data.id=${id}&type=${tipo}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-request-id": rid, ...(firma ? { "x-signature": firmar(String(id), rid) } : { "x-signature": "ts=1,v1=" + "0".repeat(64) }) },
    body: JSON.stringify({ action: "payment.updated", type: tipo, data: { id: String(id) } }),
  });

const pagoMP = (o) => ({ status: "approved", transaction_amount: 2400, payer: { first_name: "Ana", last_name: "López", email: "ana@correo.com" },
  description: "Anticipo 50% · Pedido BG-1112-1010-AB12 NAVIDAD · La NUEVA cocina de Bethy", external_reference: "BG-1112-1010-AB12 NAVIDAD",
  payment_method_id: "visa", payment_type_id: "credit_card", date_created: "2026-12-11T16:10:00.000-06:00", date_approved: "2026-12-11T16:10:05.000-06:00", ...o });

test.beforeEach(() => _olvidarToken());

test("firma: acepta la buena y rechaza la mala", () => {
  assert.ok(firmaValida({ xSignature: firmar("123", "abc"), xRequestId: "abc", dataId: "123", secreto: SECRETO }));
  assert.ok(!firmaValida({ xSignature: firmar("123", "abc"), xRequestId: "abc", dataId: "124", secreto: SECRETO }));
  assert.ok(!firmaValida({ xSignature: firmar("123", "abc"), xRequestId: "abc", dataId: "123", secreto: "otro" }));
  assert.ok(!firmaValida({ xSignature: "", xRequestId: "abc", dataId: "123", secreto: SECRETO }));
});

test("aviso sin firma válida: 401 y no toca nada", async () => {
  const s = simulador({});
  const r = await procesarAviso(aviso(111, { firma: false }), ENV, s.fetchImpl);
  assert.equal(r.status, 401);
  assert.equal(s.llamadas.length, 0);
});

test("aviso de prueba de Mercado Pago (pago inexistente): 200 sin escribir", async () => {
  const s = simulador({});
  const r = await procesarAviso(aviso(123456), ENV, s.fetchImpl);
  assert.equal(r.status, 200);
  assert.ok(!s.llamadas.some((u) => u.includes("sheets.googleapis")));
});

test("otro tipo de aviso (merchant_order): se ignora", async () => {
  const s = simulador({});
  const r = await procesarAviso(aviso(5, { tipo: "merchant_order" }), ENV, s.fetchImpl);
  assert.equal((await r.json()).ignorado, "merchant_order");
});

test("pago aprobado nuevo: fila arriba en Pagos y pedido marcado", async () => {
  const s = simulador({ "200000000001": pagoMP({ id: 200000000001 }) });
  const r = await procesarAviso(aviso("200000000001"), ENV, s.fetchImpl);
  assert.equal(r.status, 200);
  const fila = s.hoja["Pagos Mercado Pago"][1];
  assert.deepEqual(fila.slice(1, 10), [2400, "Aprobado", "Ana López", "ana@correo.com", "Anticipo 50% · Pedido BG-1112-1010-AB12 NAVIDAD · La NUEVA cocina de Bethy", "BG-1112-1010-AB12 NAVIDAD", "visa", 200000000001, "Folio BG-160"]);
  assert.equal(fila[0], serialFecha("2026-12-11T16:10:00.000-06:00"));
  assert.equal(s.hoja["Pagos Mercado Pago"].length, 4);
  const ped = s.hoja["Pedidos 2026"][2];
  assert.equal(ped[13], "Tarjeta con Mercado Pago · pagado, pago #200000000001");
  assert.equal(ped[15], 2400);
  assert.equal(ped[18], "Parcial");
  assert.match(ped[20], /Mercado Pago #200000000001: \$2,400 aprobado el 11\/12\/2026 16:10/);
});

test("el mismo aviso dos veces no duplica nada", async () => {
  const s = simulador({ "200000000001": pagoMP({ id: 200000000001 }) });
  await procesarAviso(aviso("200000000001"), ENV, s.fetchImpl);
  await procesarAviso(aviso("200000000001"), ENV, s.fetchImpl);
  assert.equal(s.hoja["Pagos Mercado Pago"].filter((f) => String(f[8]) === "200000000001").length, 1);
  assert.equal((s.hoja["Pedidos 2026"][2][20].match(/200000000001/g) || []).length, 1);
});

test("pendiente en efectivo y luego aprobado: misma fila, se actualiza", async () => {
  const mp = { "200000000002": pagoMP({ id: 200000000002, status: "pending", payment_method_id: "paycash", payment_type_id: "ticket", date_approved: null }) };
  const s = simulador(mp);
  await procesarAviso(aviso("200000000002"), ENV, s.fetchImpl);
  let f = s.hoja["Pagos Mercado Pago"][1];
  assert.equal(f[2], "Pendiente");
  assert.match(f[9], /efectivo en tienda/);
  assert.equal(s.hoja["Pedidos 2026"][2][15], "", "pendiente no marca el pedido");
  mp["200000000002"] = { ...mp["200000000002"], status: "approved", date_approved: "2026-12-12T11:00:00.000-06:00" };
  await procesarAviso(aviso("200000000002", { rid: "req-2" }), ENV, s.fetchImpl);
  const filas = s.hoja["Pagos Mercado Pago"].filter((x) => String(x[8]) === "200000000002");
  assert.equal(filas.length, 1);
  assert.equal(filas[0][2], "Aprobado");
  assert.match(filas[0][9], /Pagado el 12\/12\/2026 11:00/);
  assert.equal(s.hoja["Pedidos 2026"][2][13], "Mercado Pago (efectivo en tienda) · pagado, pago #200000000002");
  assert.equal(s.hoja["Pedidos 2026"][2][15], 2400);
});

test("pago que ya estaba (BG-153): solo actualiza su fila, no toca el pedido", async () => {
  const s = simulador({ "194607650568": pagoMP({ id: 194607650568, transaction_amount: 1600, external_reference: "BG-1012-2139-BG30 NAVIDAD" }) });
  const antes = JSON.stringify(s.hoja["Pedidos 2026"]);
  await procesarAviso(aviso("194607650568"), ENV, s.fetchImpl);
  assert.equal(s.hoja["Pagos Mercado Pago"].length, 3);
  assert.equal(JSON.stringify(s.hoja["Pedidos 2026"]), antes);
});

test("pedido con anticipo ya capturado: no suma, deja aviso", async () => {
  const s = simulador({ "200000000003": pagoMP({ id: 200000000003, transaction_amount: 1500, external_reference: "BG-170" }) });
  await procesarAviso(aviso("200000000003"), ENV, s.fetchImpl);
  const ped = s.hoja["Pedidos 2026"][4];
  assert.equal(ped[15], 500);
  assert.equal(ped[13], "Transferencia o depósito");
  assert.match(ped[20], /revisar si este pago ya está sumado/);
});

test("liga de pago sin número de pedido: fila con aviso para ligar a mano", async () => {
  const s = simulador({ "200000000004": pagoMP({ id: 200000000004, external_reference: "", description: "Link de pago", payer: { email: "y@y.com" } }) });
  await procesarAviso(aviso("200000000004"), ENV, s.fetchImpl);
  assert.match(s.hoja["Pagos Mercado Pago"][1][9], /sin número de pedido/);
});

test("folio doble (BG-123 / BG-125) y pago que cubre todo: Pagado = Sí", async () => {
  const s = simulador({ "200000000005": pagoMP({ id: 200000000005, transaction_amount: 1600, external_reference: "BG-125" }) });
  await procesarAviso(aviso("200000000005"), ENV, s.fetchImpl);
  assert.equal(s.hoja["Pedidos 2026"][3][18], "Sí");
  assert.equal(s.hoja["Pagos Mercado Pago"][1][9], "Folio BG-123 / BG-125");
});

test("buscarPedido respeta la ocasión", () => {
  const filas = [[], ["BG-132 NAVIDAD"], ["BG-132 AÑO NUEVO"], ["BG-140"]];
  assert.equal(buscarPedido(filas, "BG-132 AÑO NUEVO"), 2);
  assert.equal(buscarPedido(filas, "BG-132 NAVIDAD"), 1);
  assert.equal(buscarPedido(filas, "BG-140 NAVIDAD"), 3);
  assert.equal(buscarPedido(filas, "BG-999"), -1);
  assert.equal(buscarPedido(filas, ""), -1);
});

test("si Google falla, responde 500 para que Mercado Pago reintente", async () => {
  const s = simulador({ "200000000006": pagoMP({ id: 200000000006 }) });
  const f = async (url, o) => url.includes("oauth2") ? new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }) : s.fetchImpl(url, o);
  const r = await procesarAviso(aviso("200000000006"), ENV, f);
  assert.equal(r.status, 500);
});
