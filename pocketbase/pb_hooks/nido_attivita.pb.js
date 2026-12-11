/// <reference path="../pb_data/types.d.ts" />
// Rotte per Nido By Night e Attività per i genitori. Anche qui TUTTE le regole (posti, lista d'attesa,
// età, termine per annullare, chi può modificare) sono applicate lato server.

const soloStaffA = (e) => {
  const u = $app.findRecordById("users", e.auth.id);
  const r = u.getString("ruolo");
  if ((r !== "segreteria" && r !== "educatrice") || u.getString("stato") !== "approvato") throw new ForbiddenError("Riservato alla Segreteria.");
  return e.next();
};
const soloSegreteriaA = (e) => {
  const u = $app.findRecordById("users", e.auth.id);
  if (u.getString("ruolo") !== "segreteria" || u.getString("stato") !== "approvato") throw new ForbiddenError("Questa operazione è riservata alla Segreteria.");
  return e.next();
};

// ======================= FAMIGLIE =======================

// Elenco delle serate / attività ancora da svolgere, con le iscrizioni della famiglia
routerAdd("GET", "/api/nido/attivita", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const A = require(`${__hooks}/nido_attivita.js`);
  const tipo = L.clean(e.request.url.query().get("tipo"), 10);
  if (A.TIPI.indexOf(tipo) < 0) return e.json(400, { ok: false, errore: "Tipo di attività non valido." });
  const u = $app.findRecordById("users", e.auth.id);
  const ora = L.adesso();
  const rs = $app.findRecordsByFilter("attivita", "tipo = {:t} && annullata = false && data >= {:d}", "data,inizio", 300, 0, { t: tipo, d: ora.oggi });
  const lista = [];
  for (const a of rs) {
    if (A.finita(ora, a)) continue;
    const p = A.pubblica($app, a, ora);
    const mie = $app.findRecordsByFilter("iscrizioni", "attivita = {:a} && famiglia = {:f} && stato != 'annullata'", "", 50, 0, { a: a.id, f: u.id });
    p.mie = mie.map((i) => ({ id: i.id, figlio: i.getString("figlio"), stato: i.getString("stato") }));
    lista.push(p);
  }
  return e.json(200, { oggi: ora.oggi, approvato: u.getString("stato") === "approvato", attivita: lista });
}, $apis.requireAuth("users"));

// Iscrizione: body { attivita, figli: [idFiglio, ...] } (Nido By Night) oppure { attivita } (attività per i genitori)
routerAdd("POST", "/api/nido/attivita/iscrivi", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const A = require(`${__hooks}/nido_attivita.js`);
  const u = $app.findRecordById("users", e.auth.id);
  if (u.getString("stato") !== "approvato") return e.json(403, { ok: false, errore: "Il tuo account non è ancora stato approvato dalla Segreteria." });
  const b = e.requestInfo().body || {};
  const attId = L.clean(b.attivita, 40);
  const figli = Array.isArray(b.figli) ? b.figli.slice(0, 8).map((x) => String(x)) : [];
  let esiti = [];
  let nonTrovata = false;
  $app.runInTransaction((tx) => {
    let a;
    try { a = tx.findRecordById("attivita", attId); } catch (_) { nonTrovata = true; return; }
    const ora = L.adesso();
    if (a.getString("tipo") === "night") {
      if (figli.length === 0) { esiti.push({ figlio: "", esito: "fuori" }); return; }
      for (const fid of figli) {
        let f;
        try { f = tx.findRecordById("figli", fid); } catch (_) { esiti.push({ figlio: fid, esito: "fuori" }); continue; }
        if (f.getString("famiglia") !== u.id || !f.getBool("attivo")) { esiti.push({ figlio: fid, esito: "fuori" }); continue; }
        const x = A.iscrivi(tx, ora, a, u, f);
        esiti.push({ figlio: fid, esito: x.esito, dal: x.dal || null });
      }
    } else {
      const x = A.iscrivi(tx, ora, a, u, null);
      esiti.push({ figlio: "", esito: x.esito });
    }
  });
  if (nonTrovata) return e.json(404, { ok: false, errore: "Attività non trovata." });
  return e.json(200, { ok: true, esiti });
}, $apis.requireAuth("users"));

// Annullamento di un'iscrizione (o uscita dalla lista d'attesa): body { id }
routerAdd("POST", "/api/nido/attivita/annulla", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const A = require(`${__hooks}/nido_attivita.js`);
  const id = L.clean((e.requestInfo().body || {}).id, 40);
  let esito = [200, null], promossi = [], att = null;
  $app.runInTransaction((tx) => {
    const ora = L.adesso();
    let i;
    try { i = tx.findRecordById("iscrizioni", id); } catch (_) { esito = [404, "Iscrizione non trovata."]; return; }
    if (i.getString("famiglia") !== e.auth.id || i.getString("stato") === "annullata") { esito = [404, "Iscrizione non trovata."]; return; }
    const a = tx.findRecordById("attivita", i.getString("attivita"));
    const mancano = A.minAllInizio(ora, a);
    if (mancano <= 0) { esito = [409, "L'attività è già iniziata: non si può più annullare."]; return; }
    const ore = a.getInt("ore_annullo");
    if (i.getString("stato") === "prenotata" && ore > 0 && mancano < ore * 60) {
      esito = [409, "Non si può più annullare l'iscrizione: mancano meno di " + ore + " ore. Contatta il Nido."]; return;
    }
    const era = i.getString("stato");
    i.set("stato", "annullata");
    tx.save(i);
    att = a;
    if (era === "prenotata") promossi = A.promuovi(tx, a);
  });
  if (esito[0] !== 200) return e.json(esito[0], { ok: false, errore: esito[1] });
  for (const f of promossi) A.mailPosto(f, att);
  return e.json(200, { ok: true });
}, $apis.requireAuth("users"));

// Tutte le iscrizioni future della famiglia (per la home): attività e giornate di Spazio gioco
routerAdd("GET", "/api/nido/mie-iscrizioni", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const A = require(`${__hooks}/nido_attivita.js`);
  const ora = L.adesso();
  const out = [];
  const iscr = $app.findRecordsByFilter("iscrizioni", "famiglia = {:f} && stato != 'annullata'", "", 500, 0, { f: e.auth.id });
  for (const i of iscr) {
    let a;
    try { a = $app.findRecordById("attivita", i.getString("attivita")); } catch (_) { continue; }
    if (a.getBool("annullata") || A.finita(ora, a)) continue;
    let chi = "";
    if (i.getString("figlio")) { try { chi = L.nomeFiglio($app.findRecordById("figli", i.getString("figlio"))); } catch (_) { /* scheda eliminata */ } }
    out.push({ id: i.id, tipo: a.getString("tipo"), titolo: A.nomeAttivita(a), data: a.getString("data"), inizio: a.getString("inizio"), fine: a.getString("fine"), luogo: a.getString("luogo"), chi: chi, stato: i.getString("stato") });
  }
  const gioco = $app.findRecordsByFilter("prenotazioni", "famiglia = {:f} && data >= {:d} && stato != 'annullata'", "data", 300, 0, { f: e.auth.id, d: ora.oggi });
  for (const p of gioco) {
    let chi = "";
    try { chi = L.nomeFiglio($app.findRecordById("figli", p.getString("figlio"))); } catch (_) { /* scheda eliminata */ }
    out.push({ id: p.id, tipo: "gioco", titolo: "Spazio Gioco", data: p.getString("data"), inizio: "", fine: "", luogo: "", chi: chi, stato: p.getString("stato") });
  }
  out.sort((x, y) => (x.data < y.data ? -1 : x.data > y.data ? 1 : 0));
  return e.json(200, { iscrizioni: out.slice(0, 60) });
}, $apis.requireAuth("users"));

// ======================= SEGRETERIA =======================

// Elenco per la Segreteria e le educatrici: da 30 giorni fa in poi, con i numeri delle iscrizioni
routerAdd("GET", "/api/nido/staff/attivita", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const A = require(`${__hooks}/nido_attivita.js`);
  const tipo = L.clean(e.request.url.query().get("tipo"), 10);
  if (A.TIPI.indexOf(tipo) < 0) return e.json(400, { ok: false, errore: "Tipo di attività non valido." });
  const ora = L.adesso();
  const rs = $app.findRecordsByFilter("attivita", "tipo = {:t} && annullata = false && data >= {:d}", "data,inizio", 500, 0, { t: tipo, d: L.R.aggiungi(ora.oggi, -30) });
  return e.json(200, { oggi: ora.oggi, attivita: rs.map((a) => A.pubblica($app, a, ora)) });
}, $apis.requireAuth("users"), soloStaffA);

// Chi è iscritto/a (con telefono ed email, utili per contattare le famiglie)
routerAdd("GET", "/api/nido/staff/attivita/iscritti", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const id = L.clean(e.request.url.query().get("id"), 40);
  const rs = $app.findRecordsByFilter("iscrizioni", "attivita = {:a} && stato != 'annullata'", "created", 2000, 0, { a: id });
  const out = [];
  for (const i of rs) {
    let u = null, f = null;
    try { u = $app.findRecordById("users", i.getString("famiglia")); } catch (_) { continue; }
    if (i.getString("figlio")) { try { f = $app.findRecordById("figli", i.getString("figlio")); } catch (_) { /* scheda eliminata */ } }
    out.push({ id: i.id, stato: i.getString("stato"), genitore: u.getString("nome") + " " + u.getString("cognome"), telefono: u.getString("telefono"), email: u.email(), figlio: f ? L.nomeFiglio(f) : "" });
  }
  return e.json(200, { iscritti: out });
}, $apis.requireAuth("users"), soloStaffA);

// Crea o modifica una serata / attività (con "id" modifica). Solo Segreteria.
routerAdd("POST", "/api/nido/staff/attivita", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const A = require(`${__hooks}/nido_attivita.js`);
  const R = L.R;
  const b = e.requestInfo().body || {};
  const err = (m) => e.json(400, { ok: false, errore: m });
  const ora = L.adesso();
  const id = L.clean(b.id, 40);
  const tipo = L.clean(b.tipo, 10);
  if (A.TIPI.indexOf(tipo) < 0) return err("Tipo di attività non valido.");
  const data = L.clean(b.data, 10);
  if (!R.valida(data)) return err("Scrivi una data valida.");
  const inizio = L.clean(b.inizio, 5) || (tipo === "night" ? "19:00" : ""), fine = L.clean(b.fine, 5) || (tipo === "night" ? "22:00" : "");
  const mi = R.minuti(inizio), mf = R.minuti(fine);
  if (mi < 0 || mf < 0) return err("Orario non valido: scrivi inizio e fine nel formato 19:00.");
  if (mf <= mi) return err("La fine deve essere dopo l'inizio.");
  const titolo = L.clean(b.titolo, 150);
  if (tipo === "genitori" && !titolo) return err("Scrivi il titolo dell'attività.");
  const posti = Math.max(0, Math.min(500, parseInt(b.posti, 10) || 0));
  const oreAnnullo = b.oreAnnullo === undefined || b.oreAnnullo === "" ? 48 : Math.max(0, Math.min(240, parseInt(b.oreAnnullo, 10) || 0));
  const etaRegola = b.etaRegola === "libera" ? "libera" : "spazio_gioco";

  let a, cambiata = false;
  if (id) {
    try { a = $app.findRecordById("attivita", id); } catch (_) { return e.json(404, { ok: false, errore: "Attività non trovata." }); }
    cambiata = a.getString("data") !== data || a.getString("inizio") !== inizio || a.getString("fine") !== fine;
  } else {
    if (data < ora.oggi) return err("La data non può essere già passata.");
    a = new Record($app.findCollectionByNameOrId("attivita"));
    a.set("tipo", tipo);
  }
  a.set("titolo", titolo);
  a.set("descrizione", L.clean(b.descrizione, 1500));
  a.set("data", data); a.set("inizio", inizio); a.set("fine", fine);
  a.set("luogo", L.clean(b.luogo, 200));
  a.set("posti", posti); a.set("ore_annullo", oreAnnullo); a.set("eta_regola", etaRegola);
  let promossi = [];
  $app.runInTransaction((tx) => {
    tx.save(a);
    if (id) promossi = A.promuovi(tx, a); // se i posti sono aumentati, entra chi era in lista d'attesa
  });
  for (const f of promossi) A.mailPosto(f, a);
  return e.json(200, { ok: true, id: a.id, cambiata: cambiata, destinatari: id ? A.destinatari($app, a.id).length : 0 });
}, $apis.requireAuth("users"), soloSegreteriaA);

// Annulla una serata / attività (resta nell'archivio, non è più visibile alle famiglie)
routerAdd("POST", "/api/nido/staff/attivita/annulla", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const A = require(`${__hooks}/nido_attivita.js`);
  const id = L.clean((e.requestInfo().body || {}).id, 40);
  let a;
  try { a = $app.findRecordById("attivita", id); } catch (_) { return e.json(404, { ok: false, errore: "Attività non trovata." }); }
  const n = A.destinatari($app, id).length;
  a.set("annullata", true);
  $app.save(a);
  return e.json(200, { ok: true, destinatari: n });
}, $apis.requireAuth("users"), soloSegreteriaA);

// Invia a tutte le famiglie iscritte il messaggio scritto dalla Segreteria (una email separata per ognuna)
routerAdd("POST", "/api/nido/staff/attivita/avvisa", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const A = require(`${__hooks}/nido_attivita.js`);
  const b = e.requestInfo().body || {};
  const id = L.clean(b.id, 40);
  const oggetto = L.clean(b.oggetto, 150);
  const messaggio = String(b.messaggio === undefined || b.messaggio === null ? "" : b.messaggio).replace(/\r/g, "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, 4000);
  if (oggetto.length < 3) return e.json(400, { ok: false, errore: "Scrivi l'oggetto dell'email." });
  if (messaggio.length < 5) return e.json(400, { ok: false, errore: "Scrivi il messaggio." });
  try { $app.findRecordById("attivita", id); } catch (_) { return e.json(404, { ok: false, errore: "Attività non trovata." }); }
  if (!$app.settings().smtp.enabled) return e.json(409, { ok: false, errore: "Il servizio per inviare le email non è ancora attivo: nessun messaggio è stato inviato. Avvisa le famiglie in un altro modo." });
  let inviate = 0, falliti = 0;
  for (const d of A.destinatari($app, id)) { if (L.mail(d.email, oggetto, messaggio)) inviate++; else falliti++; }
  return e.json(200, { ok: true, inviate, falliti });
}, $apis.requireAuth("users"), soloSegreteriaA);
