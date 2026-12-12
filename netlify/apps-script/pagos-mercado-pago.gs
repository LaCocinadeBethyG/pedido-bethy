/**
 * Pagos de Mercado Pago → hoja "Pedidos La NUEVA cocina de Bethy"
 * Proyecto independiente en script.google.com con la cuenta atencion@.
 * Netlify (función /api/mp-aviso) revisa que el aviso venga de Mercado Pago,
 * consulta el pago y lo manda aquí con la contraseña de abajo.
 *
 * ÚNICO CAMBIO QUE HACES TÚ: escribe tu contraseña entre las comillas de CLAVE
 * (la misma que pondrás en Netlify como HOJA_SCRIPT_CLAVE).
 */
var CLAVE = "ESCRIBE_AQUI_TU_CONTRASENA";

var HOJA_ID = "1uVOxLcb1b5GQM8O3Hipa-i7R5x5ipvHyUFoqnLO6Cvs";
var PESTANA_PAGOS = "Pagos Mercado Pago";
var PESTANA_PEDIDOS = "Pedidos 2026";
var ZONA = "America/Mexico_City";

function doGet() {
  return json_({ ok: true, servicio: "Pagos Mercado Pago de La NUEVA cocina de Bethy" });
}

function doPost(e) {
  var d;
  try { d = JSON.parse(e.postData.contents); } catch (_) { return json_({ ok: false, error: "Datos inválidos" }); }
  if (!CLAVE || CLAVE.indexOf("ESCRIBE_AQUI") === 0 || CLAVE.length < 12) return json_({ ok: false, error: "Falta poner la contraseña en el script" });
  if (!d || d.clave !== CLAVE) return json_({ ok: false, error: "Contraseña incorrecta" });
  if (!d.pago || !d.pago.id) return json_({ ok: false, error: "Falta el pago" });
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var res = registrarPago_(hojaReal_(), d.pago);
    res.ok = true;
    return json_(res);
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function hojaReal_() {
  var libro = SpreadsheetApp.openById(HOJA_ID);
  var pestana = function (t) { var s = libro.getSheetByName(t); if (!s) throw new Error('No existe la pestaña "' + t + '"'); return s; };
  return {
    leer: function (t) { return pestana(t).getDataRange().getValues(); },
    escribir: function (t, fila, col, valores) { pestana(t).getRange(fila, col, valores.length, valores[0].length).setValues(valores); },
    insertarFila2: function (t) {
      var s = pestana(t);
      s.insertRowBefore(2);
      if (s.getLastRow() >= 3) s.getRange(3, 1, 1, 10).copyTo(s.getRange(2, 1, 1, 10), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    }
  };
}

/* ---------- Ayudas ---------- */
function fechaTexto_(iso) { return Utilities.formatDate(new Date(iso || Date.now()), ZONA, "dd/MM/yyyy HH:mm"); }
function pesos_(n) { return "$" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 }); }
function limpiar_(s) { return String(s == null ? "" : s).trim().toUpperCase().replace(/\s+/g, " "); }

// Busca el pedido por número corto (col A: "BG-153", "BG-123 / BG-125", "BG-132 NAVIDAD")
// o por la referencia larga del formulario (col Z).
function buscarPedido_(filas, ref) {
  var r = limpiar_(ref);
  if (!r) return -1;
  var rCorta = r.split(" ")[0];
  for (var i = 1; i < filas.length; i++) {
    var f = filas[i] || [];
    var a = limpiar_(f[0]), z = limpiar_(f[25]);
    if (!a && !z) continue;
    if (z && z === r) return i;
    if (a === r) return i;
    var nums = a.split("/").map(function (x) { return x.trim(); });
    if (!/\d{4}-\d{4}/.test(r) && nums.some(function (x) { return x === r || x === rCorta; })) {
      if (r === rCorta || a.indexOf(r) >= 0 || !/(NAVIDAD|AÑO NUEVO|REYES)/.test(a)) return i;
    }
  }
  return -1;
}

/* ---------- Escribir el pago ---------- */
function registrarPago_(hoja, pago) {
  var id = String(pago.id);
  var res = { pago: id, estado: pago.estado, filaPago: null, nueva: false, pedido: null, cambiosPedido: [] };
  var cuando = pago.fechaAprobado || pago.fechaCreado;

  // 1) Pedido
  var pedidos = hoja.leer(PESTANA_PEDIDOS);
  var iPed = buscarPedido_(pedidos, pago.pedido);
  var folio = iPed > 0 ? String(pedidos[iPed][0] || "").trim() : "";
  if (iPed > 0) res.pedido = { fila: iPed + 1, folio: folio };

  // 2) Pestaña de pagos, por número de operación (col I)
  var pagos = hoja.leer(PESTANA_PAGOS);
  var iPago = -1;
  for (var i = 1; i < pagos.length; i++) if (String(pagos[i][8] == null ? "" : pagos[i][8]).trim() === id) { iPago = i; break; }

  if (iPago < 0) {
    var nota;
    if (folio) nota = "Folio " + folio;
    else if (!pago.pedido) nota = "Pago sin número de pedido (liga de pago u otro cobro): ligar a mano";
    else nota = "⚠️ Su pedido no está en la hoja";
    if (!pago.aprobado && pago.estado === "Pendiente" && pago.tipo === "ticket") nota += " · Eligió pagar en efectivo en tienda; aún no paga";
    hoja.insertarFila2(PESTANA_PAGOS);
    hoja.escribir(PESTANA_PAGOS, 2, 1, [[new Date(pago.fechaCreado || cuando), pago.monto, pago.estado, pago.nombre, pago.correo,
      pago.concepto, pago.pedido, pago.metodo, /^\d{1,15}$/.test(id) ? Number(id) : id, nota]]);
    res.filaPago = 2; res.nueva = true;
  } else {
    var f = pagos[iPago], n = iPago + 1;
    var notaP = String(f[9] || "");
    if (pago.aprobado && f[2] !== "Aprobado" && !/Pagado el/.test(notaP)) notaP = (notaP ? notaP + " · " : "") + "Pagado el " + fechaTexto_(cuando);
    if (folio && notaP.indexOf(folio) < 0) notaP = (notaP ? notaP + " · " : "") + "Folio " + folio;
    hoja.escribir(PESTANA_PAGOS, n, 2, [[pago.monto, pago.estado]]);
    hoja.escribir(PESTANA_PAGOS, n, 8, [[pago.metodo || f[7] || ""]]);
    hoja.escribir(PESTANA_PAGOS, n, 10, [[notaP]]);
    res.filaPago = n;
  }

  // 3) Marcar el pedido: solo con pago aprobado y si nadie lo registró ya
  if (pago.aprobado && iPed > 0) {
    var p = pedidos[iPed], m = iPed + 1;
    var forma = String(p[13] == null ? "" : p[13]), notas = String(p[20] == null ? "" : p[20]);
    if (forma.indexOf(id) < 0 && notas.indexOf(id) < 0) {
      if (!forma.trim() || /por pagar/i.test(forma)) {
        hoja.escribir(PESTANA_PEDIDOS, m, 14, [[(pago.tipo === "ticket" ? "Mercado Pago (efectivo en tienda)" : "Tarjeta con Mercado Pago") + " · pagado, pago #" + id]]);
        res.cambiosPedido.push("forma de pago");
      }
      var anticipo = p[15], total = Number(p[14]) || 0, aviso = "";
      if (anticipo === "" || anticipo == null) {
        hoja.escribir(PESTANA_PEDIDOS, m, 16, [[pago.monto]]);
        res.cambiosPedido.push("anticipo");
        var pagado = String(p[18] == null ? "" : p[18]).trim();
        if (!pagado || pagado === "No") {
          hoja.escribir(PESTANA_PEDIDOS, m, 19, [[total && pago.monto >= total ? "Sí" : "Parcial"]]);
          res.cambiosPedido.push("pagado");
        }
      } else {
        aviso = " ⚠️ Ya había anticipo capturado: revisar si este pago ya está sumado.";
      }
      var linea = "Mercado Pago #" + id + ": " + pesos_(pago.monto) + " aprobado el " + fechaTexto_(cuando) + " (registro automático)." + aviso;
      hoja.escribir(PESTANA_PEDIDOS, m, 21, [[notas ? notas + " " + linea : linea]]);
      res.cambiosPedido.push("notas internas");
    }
  }
  return res;
}
