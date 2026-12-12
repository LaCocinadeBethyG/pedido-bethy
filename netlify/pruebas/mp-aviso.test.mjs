// Pruebas sin publicar: node --test netlify/pruebas/mp-aviso.test.mjs
// Simula Mercado Pago y corre el script de Google con una hoja en memoria; no toca la hoja real.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import vm from "node:vm";
import { procesarAviso } from "../functions/mp-aviso.mjs";
import { firmaValida } from "../lib/mercado-pago.mjs";

const SECRETO = "secreto-de-prueba";
const CLAVE_SCRIPT = "una-contrasena-larga-de-prueba";
const URL_SCRIPT = "https://script.google.com/macros/s/PRUEBA/exec";
const ENV = { MP_ACCESS_TOKEN: "TEST-token", MP_WEBHOOK_SECRET: SECRETO, HOJA_SCRIPT_URL: URL_SCRIPT, HOJA_SCRIPT_CLAVE: CLAVE_SCRIPT };
const CODIGO_GS = fs.readFileSync(new URL("../apps-script/pagos-mercado-pago.gs", import.meta.url), "utf8");

function firmar(dataId, requestId, ts = "1765500000") {
  const v1 = crypto.createHmac("sha256", SECRETO).update(`id:${dataId};request-id:${requestId};ts:${ts};`).digest("hex");
  return `ts=${ts},v1=${v1}`;
}

// Hoja en memoria con la misma forma que la real.
function hojaInicial() {
  const enc = ["Número de pedido","Registrado","Fecha de entrega","Hora de entrega","Cliente","Teléfono","Quién recoge","Platillos","Gravy (1 por cena)","Comentarios","🎆","👑","Ayuda extra","Forma de pago","Total ($)","Anticipo ($)","Resta por pagar ($)","Confirmado","Pagado","Entregado","Notas internas","CAPTURISTA","COMPROBANTE","PENDIENTE","DUDAS","Referencia formulario"];
  const fila = (a, forma, total, anticipo, pagado, notas, z = "") => { const f = Array(26).fill(""); f[0]=a; f[13]=forma; f[14]=total; f[15]=anticipo; f[18]=pagado; f[20]=notas; f[25]=z; return f; };
  return {
    "Pedidos 2026": [enc,
      fila("BG-153", "Tarjeta con Mercado Pago · pagado, pago #194607650568", 3200, 1600, "Parcial", "Pedido del formulario...", "BG-1012-2139-BG30 NAVIDAD"),
      fila("BG-160", "Mercado Pago, OXXO o transferencia (por pagar)", 4800, "", "", "", "BG-1112-1010-AB12 NAVIDAD"),
      fila("BG-123 / BG-125", "", 1600, "", "No", "El pedido 125 es el mismo que el 123"),
      fila("BG-170", "Transferencia o depósito", 2000, 500, "Parcial", "Anticipo $500 por transferencia"),
    ],
    "Pagos Mercado Pago": [
      ["Fecha","Monto","Estado","Nombre de quien pagó","Correo","Concepto","Número de pedido","Método","Número de operación","Notas"],
      [new Date("2026-12-10T21:52:00-06:00"), 1600, "Aprobado", "Blanca Esthela Garcia", "x@x.com", "Anticipo 50%", "BG-1012-2139-BG30 NAVIDAD", "visa", 194607650568, "Folio BG-153"],
      [new Date("2026-12-10T14:59:00-06:00"), 2550, "Pendiente", "", "", "Anticipo 50%", "BG-1012-1453-JD88 NAVIDAD", "paycash", 194532786340, "⚠️ Eligió pagar en efectivo en tienda y aún no paga."],
    ],
  };
}

// Entorno falso de Google Apps Script con la hoja en memoria.
function scriptDeGoogle(hoja, { clave = CLAVE_SCRIPT } = {}) {
  const pestana = (t) => {
    const filas = hoja[t];
    if (!filas) return null;
    return {
      getDataRange: () => ({ getValues: () => { const w = Math.max(...filas.map((f) => f.length)); return filas.map((f) => Array.from({ length: w }, (_, i) => f[i] ?? "")); } }),
      getRange: (r, c, h, w) => ({
        setValues: (v) => { assert.equal(v.length, h); v.forEach((vals, k) => { assert.equal(vals.length, w); const f = (filas[r - 1 + k] ||= []); vals.forEach((x, j) => { while (f.length < c - 1 + j) f.push(""); f[c - 1 + j] = x; }); }); },
        copyTo: () => {},
      }),
      insertRowBefore: (n) => filas.splice(n - 1, 0, Array(10).fill("")),
      getLastRow: () => filas.length,
    };
  };
  const ctx = {
    SpreadsheetApp: { openById: (id) => { assert.equal(id, "1uVOxLcb1b5GQM8O3Hipa-i7R5x5ipvHyUFoqnLO6Cvs"); return { getSheetByName: pestana }; }, CopyPasteType: { PASTE_FORMAT: "f" } },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (t) => ({ texto: t, setMimeType() { return this; } }) },
    Utilities: { formatDate: (d, zona, _f) => new Intl.DateTimeFormat("es-MX", { timeZone: zona, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d).replace(",", "") },
  };
  vm.createContext(ctx);
  vm.runInContext(CODIGO_GS.replace('"ESCRIBE_AQUI_TU_CONTRASENA"', JSON.stringify(clave)), ctx);
  return (cuerpo) => JSON.parse(ctx.doPost({ postData: { contents: cuerpo } }).texto);
}

function simulador(pagosMP, hoja = hojaInicial(), opc = {}) {
  const llamadas = [];
  const doPost = scriptDeGoogle(hoja, opc);
  const fetchImpl = async (url, o = {}) => {
    llamadas.push(url);
    const json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { "Content-Type": "application/json" } });
    const m = url.match(/api\.mercadopago\.com\/v1\/payments\/(\d+)/);
    if (m) { assert.equal(o.headers.Authorization, "Bearer TEST-token"); return pagosMP[m[1]] ? json(pagosMP[m[1]]) : json({ message: "not found" }, 404); }
    if (url === URL_SCRIPT) { assert.equal(o.method, "POST"); return json(doPost(o.body)); }
    throw new Error("URL inesperada " + url);
  };
  return { fetchImpl, hoja, llamadas, doPost };
}

const aviso = (id, { firma = true, tipo = "payment", rid = "req-1" } = {}) => new Request(
  `https://www.lacocinadebethygaytan.com/api/mp-aviso?data.id=${id}&type=${tipo}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-request-id": rid, "x-signature": firma ? firmar(String(id), rid) : "ts=1,v1=" + "0".repeat(64) },
    body: JSON.stringify({ action: "payment.updated", type: tipo, data: { id: String(id) } }),
  });

const pagoMP = (o) => ({ status: "approved", transaction_amount: 2400, payer: { first_name: "Ana", last_name: "López", email: "ana@correo.com" },
  description: "Anticipo 50% · Pedido BG-1112-1010-AB12 NAVIDAD · La NUEVA cocina de Bethy", external_reference: "BG-1112-1010-AB12 NAVIDAD",
  payment_method_id: "visa", payment_type_id: "credit_card", date_created: "2026-12-11T16:10:00.000-06:00", date_approved: "2026-12-11T16:10:05.000-06:00", ...o });

test("firma: acepta la buena y rechaza la mala", () => {
  assert.ok(firmaValida({ xSignature: firmar("123", "abc"), xRequestId: "abc", dataId: "123", secreto: SECRETO }));
  assert.ok(!firmaValida({ xSignature: firmar("123", "abc"), xRequestId: "abc", dataId: "124", secreto: SECRETO }));
  assert.ok(!firmaValida({ xSignature: firmar("123", "abc"), xRequestId: "abc", dataId: "123", secreto: "otro" }));
  assert.ok(!firmaValida({ xSignature: "", xRequestId: "abc", dataId: "123", secreto: SECRETO }));
});

test("aviso sin firma válida: 401 y no toca nada", async () => {
  const s = simulador({});
  assert.equal((await procesarAviso(aviso(111, { firma: false }), ENV, s.fetchImpl)).status, 401);
  assert.equal(s.llamadas.length, 0);
});

test("aviso de prueba de Mercado Pago (pago inexistente): 200 sin escribir", async () => {
  const s = simulador({});
  assert.equal((await procesarAviso(aviso(123456), ENV, s.fetchImpl)).status, 200);
  assert.ok(!s.llamadas.includes(URL_SCRIPT));
});

test("otro tipo de aviso (merchant_order): se ignora", async () => {
  const s = simulador({});
  assert.equal((await (await procesarAviso(aviso(5, { tipo: "merchant_order" }), ENV, s.fetchImpl)).json()).ignorado, "merchant_order");
});

test("pago aprobado nuevo: fila arriba en Pagos y pedido marcado", async () => {
  const s = simulador({ "200000000001": pagoMP({ id: 200000000001 }) });
  assert.equal((await procesarAviso(aviso("200000000001"), ENV, s.fetchImpl)).status, 200);
  const fila = s.hoja["Pagos Mercado Pago"][1];
  assert.deepEqual(fila.slice(1, 10), [2400, "Aprobado", "Ana López", "ana@correo.com", "Anticipo 50% · Pedido BG-1112-1010-AB12 NAVIDAD · La NUEVA cocina de Bethy", "BG-1112-1010-AB12 NAVIDAD", "visa", 200000000001, "Folio BG-160"]);
  assert.equal(fila[0].toISOString(), "2026-12-11T22:10:00.000Z");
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
  assert.equal(s.hoja["Pagos Mercado Pago"][1][2], "Pendiente");
  assert.match(s.hoja["Pagos Mercado Pago"][1][9], /efectivo en tienda/);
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

test("el pendiente que ya está a mano (JD88) se actualiza en su fila al pagarse", async () => {
  const s = simulador({ "194532786340": pagoMP({ id: 194532786340, transaction_amount: 2550, external_reference: "BG-1012-1453-JD88 NAVIDAD", payment_method_id: "paycash", payment_type_id: "ticket" }) });
  await procesarAviso(aviso("194532786340"), ENV, s.fetchImpl);
  assert.equal(s.hoja["Pagos Mercado Pago"].length, 3);
  assert.equal(s.hoja["Pagos Mercado Pago"][2][2], "Aprobado");
  assert.match(s.hoja["Pagos Mercado Pago"][2][9], /Pagado el/);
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

test("contraseña equivocada: el script no escribe y Netlify responde 500 para reintentar", async () => {
  const s = simulador({ "200000000006": pagoMP({ id: 200000000006 }) });
  const antes = JSON.stringify(s.hoja);
  const r = await procesarAviso(aviso("200000000006"), { ...ENV, HOJA_SCRIPT_CLAVE: "otra-contrasena-cualquiera" }, s.fetchImpl);
  assert.equal(r.status, 500);
  assert.equal(JSON.stringify(s.hoja), antes);
});

test("script sin contraseña puesta: no acepta nada", () => {
  const s = simulador({}, hojaInicial(), { clave: "ESCRIBE_AQUI_TU_CONTRASENA" });
  assert.equal(s.doPost(JSON.stringify({ clave: "ESCRIBE_AQUI_TU_CONTRASENA", pago: { id: "1" } })).ok, false);
});

test("si el script de Google no responde, Netlify responde 500 para reintentar", async () => {
  const s = simulador({ "200000000007": pagoMP({ id: 200000000007 }) });
  const f = async (url, o) => url === URL_SCRIPT ? new Response("<html>error</html>", { status: 500 }) : s.fetchImpl(url, o);
  assert.equal((await procesarAviso(aviso("200000000007"), ENV, f)).status, 500);
});
