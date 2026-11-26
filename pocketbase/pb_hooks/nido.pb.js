/// <reference path="../pb_data/types.d.ts" />
// Rotte del portale Spazio gioco 0/6. TUTTE le regole (posti, limiti per bambino/a, fasi 30/7 giorni,
// lista d'attesa, annullamento a 48 ore) sono applicate QUI, lato server, in transazione:
// il browser non può aggirarle.

// ======================= REGISTRAZIONE E ACCESSO =======================

routerAdd("POST", "/api/nido/registrazione", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const R = L.R;
  const b = e.requestInfo().body || {};
  if (b.sito) return e.json(200, { ok: true }); // campo trappola per i programmi automatici

  const err = (m) => e.json(400, { ok: false, errore: m });
  const email = L.clean(b.email, 200).toLowerCase();
  const password = String(b.password || "");
  const nome = L.clean(b.nome, 80), cognome = L.clean(b.cognome, 80), telefono = L.clean(b.telefono, 40);
  const figli = Array.isArray(b.figli) ? b.figli.slice(0, 4) : [];
  const oggi = L.adesso().oggi;

  if (!L.validEmail(email)) return err("Indirizzo email non valido.");
  if (password.length < 10 || password.length > 100) return err("La password deve avere almeno 10 caratteri.");
  if (!nome || !cognome) return err("Inserisci nome e cognome.");
  if (telefono.replace(/[^0-9]/g, "").length < 6) return err("Inserisci un numero di telefono valido.");
  if (b.consenso !== true) return err("Per proseguire conferma di aver letto l'informativa.");
  if (figli.length === 0) return err("Inserisci almeno un bambino o una bambina.");
  const fc = [], avvisi = [];
  for (const f of figli) {
    const fn = L.clean(f.nome, 80), fcg = L.clean(f.cognome, 80), fnasc = L.clean(f.nascita, 10);
    if (!fn || !fcg) return err("Inserisci nome e cognome di ogni bambino/a.");
    const cn = L.controllaNascita(fnasc, oggi, fn);
    if (cn.errore) return err(cn.errore);
    if (cn.avviso) avvisi.push(cn.avviso);
    fc.push({ nome: fn, cognome: fcg, nascita: fnasc });
  }

  try { $app.findAuthRecordByEmail("users", email); return err("Esiste già un account con questa email. Prova ad accedere oppure usa «Ho dimenticato la password»."); } catch (_) {}

  try {
    $app.runInTransaction((tx) => {
      const cfg = L.impostazioni(tx);
      const u = new Record(tx.findCollectionByNameOrId("users"));
      u.setEmail(email);
      u.setPassword(password);
      u.set("nome", nome); u.set("cognome", cognome); u.set("telefono", telefono);
      u.set("stato", cfg.approvazione ? "in_attesa" : "approvato");
      u.set("ruolo", "famiglia");
      tx.save(u);
      const col = tx.findCollectionByNameOrId("figli");
      for (const f of fc) {
        const r = new Record(col);
        r.set("famiglia", u.id); r.set("nome", f.nome); r.set("cognome", f.cognome); r.set("nascita", f.nascita); r.set("attivo", true);
        tx.save(r);
      }
    });
  } catch (ex) {
    return err("Non è stato possibile creare l'account. Controlla i dati e riprova.");
  }
  return e.json(200, { ok: true, avvisi });
});

// "Password dimenticata": invia il link per sceglierne una nuova (stessa risposta sia che l'email esista o no)
routerAdd("POST", "/api/nido/password-dimenticata", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const email = L.clean((e.requestInfo().body || {}).email, 200).toLowerCase();
  if (L.validEmail(email)) {
    try {
      const u = $app.findAuthRecordByEmail("users", email);
      const token = u.newPasswordResetToken();
      L.mail(email, "Reimposta la password · Spazio gioco 0/6",
        "Hai chiesto di reimpostare la password del portale Spazio gioco 0/6.\n\n" +
        "Apri questo link per scegliere una nuova password (vale 2 ore):\n" + L.sitoUrl() + "/#/reimposta/" + token + "\n\n" +
        "Se non sei stato/a tu, ignora questo messaggio: la tua password non cambia." + L.FIRMA);
    } catch (_) { /* email sconosciuta: nessuna differenza nella risposta */ }
  }
  return e.json(200, { ok: true });
});

// ======================= AREA DELLA FAMIGLIA =======================

routerAdd("GET", "/api/nido/me", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const u = $app.findRecordById("users", e.auth.id);
  const cfg = L.impostazioni($app);
  const figli = $app.findRecordsByFilter("figli", "famiglia = {:f} && attivo = true", "created", 20, 0, { f: u.id });
  const ora = L.adesso();
  return e.json(200, {
    utente: { id: u.id, email: u.email(), nome: u.getString("nome"), cognome: u.getString("cognome"), telefono: u.getString("telefono"),
      stato: u.getString("stato"), staff: L.ruoloDi(u) !== "famiglia", ruolo: L.ruoloDi(u) },
    figli: figli.map((f) => ({ id: f.id, nome: f.getString("nome"), cognome: f.getString("cognome"), nascita: f.getString("nascita"), eta: L.eta(f.getString("nascita"), ora.oggi), dal: L.R.dataInizio(f.getString("nascita")), fino: L.R.dataFine(f.getString("nascita")) })),
    config: L.cfgPubblica(cfg),
    oggi: ora.oggi,
  });
}, $apis.requireAuth("users"));

// Calendario della famiglia: da oggi a (giorni di apertura + 7), con posti, fase e prenotazioni di ogni figlio/a
routerAdd("GET", "/api/nido/calendario", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const R = L.R;
  const u = $app.findRecordById("users", e.auth.id);
  const cfg = L.impostazioni($app);
  const ora = L.adesso();
  const ultimo = R.aggiungi(ora.oggi, cfg.giorniApertura + 7);

  const figli = $app.findRecordsByFilter("figli", "famiglia = {:f} && attivo = true", "created", 20, 0, { f: u.id });
  const tutte = $app.findRecordsByFilter("prenotazioni", "data >= {:a} && data <= {:b} && stato != 'annullata'", "data", 20000, 0, { a: ora.oggi, b: ultimo });
  const conteggi = {};
  for (const r of tutte) {
    const d = r.getString("data");
    if (!conteggi[d]) conteggi[d] = { occ: 0, att: 0 };
    if (r.getString("stato") === "prenotata") conteggi[d].occ++; else conteggi[d].att++;
  }
  const mie = {};
  for (const r of tutte) if (r.getString("famiglia") === u.id) {
    const k = r.getString("data") + "|" + r.getString("figlio");
    mie[k] = { id: r.id, stato: r.getString("stato") };
  }
  const ov = {};
  for (const g of $app.findRecordsByFilter("giornate", "data >= {:a} && data <= {:b}", "data", 1000, 0, { a: ora.oggi, b: ultimo })) ov[g.getString("data")] = g;

  // giornate in cui lo stesso bambino/a è già prenotato da un altro account
  const gruppo = {}, altroPer = {};
  for (const f of figli) {
    const ids = L.stessoFiglio($app, f);
    gruppo[f.id] = ids;
    if (ids.length > 1) {
      altroPer[f.id] = {};
      for (const r of tutte) if (ids.indexOf(r.getString("figlio")) >= 0 && r.getString("famiglia") !== u.id) altroPer[f.id][r.getString("data")] = true;
    }
  }
  const giorni = [];
  for (let i = 0; ; i++) {
    const d = R.aggiungi(ora.oggi, i);
    if (d > ultimo) break;
    if (R.isDomenica(d)) continue;
    const g = ov[d], o = L.orarioGiorno(d, g), c = conteggi[d] || { occ: 0, att: 0 };
    const fase = R.fase(ora.oggi, d, cfg);
    giorni.push({
      data: d, tipo: o.tipo, nome: o.nome, inizio: o.inizio, fine: o.fine, orarioModificato: o.modificato, fase: fase,
      apreIl: fase === "presto" ? R.apreIl(d, cfg) : null,
      chiusa: !!(g && g.getBool("chiusa")), nota: g ? g.getString("nota") : "",
      posti: g && g.getInt("posti") > 0 ? g.getInt("posti") : cfg.posti, occupati: c.occ, attesa: c.att,
      eliminabile: R.eliminabile(ora.oggi, ora.min, d, cfg, o.inizioMin),
      figli: figli.map((f) => { const m = mie[d + "|" + f.id]; return m ? { id: f.id, stato: m.stato, pid: m.id } : { id: f.id, stato: null, pid: null, altro: !!(altroPer[f.id] && altroPer[f.id][d]) }; }),
    });
  }
  // date già prenotate da ciascun/a figlio/a (servono a calcolare i limiti anche sul sito)
  const da = R.aggiungi(ora.oggi, -62);
  const impegni = {};
  for (const f of figli) {
    const fl = L.filtroFigli(gruppo[f.id], { d: da });
    impegni[f.id] = $app.findRecordsByFilter("prenotazioni", fl.sql + " && stato = 'prenotata' && data >= {:d}", "data", 2000, 0, fl.params).map((r) => r.getString("data"));
  }
  return e.json(200, { oggi: ora.oggi, ultimoPrenotabile: R.aggiungi(ora.oggi, cfg.giorniApertura), config: L.cfgPubblica(cfg), approvato: u.getString("stato") === "approvato", giorni, impegni });
}, $apis.requireAuth("users"));

// Prenotazione: body { richieste: [{ data, figli: [idFiglio, ...] }, ...] }
routerAdd("POST", "/api/nido/prenota", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const R = L.R;
  const u = $app.findRecordById("users", e.auth.id);
  if (u.getString("stato") !== "approvato") return e.json(403, { ok: false, errore: "Il tuo account non è ancora stato approvato dalla Segreteria." });
  const b = e.requestInfo().body || {};
  const richieste = Array.isArray(b.richieste) ? b.richieste.slice(0, 80) : [];
  if (richieste.length === 0) return e.json(400, { ok: false, errore: "Nessuna giornata selezionata." });

  const coppie = [];
  for (const r of richieste) for (const f of (Array.isArray(r.figli) ? r.figli : [])) coppie.push({ data: String(r.data), figlio: String(f) });
  coppie.sort((x, y) => (x.data < y.data ? -1 : x.data > y.data ? 1 : 0));
  if (coppie.length > 160) return e.json(400, { ok: false, errore: "Troppe richieste in una volta." });

  const esiti = [];
  $app.runInTransaction((tx) => {
    const cfg = L.impostazioni(tx), ora = L.adesso();
    for (const c of coppie) {
      let f;
      try { f = tx.findRecordById("figli", c.figlio); } catch (_) { esiti.push({ data: c.data, figlio: c.figlio, esito: "fuori" }); continue; }
      if (f.getString("famiglia") !== u.id || !f.getBool("attivo")) { esiti.push({ data: c.data, figlio: c.figlio, esito: "fuori" }); continue; }
      const x = L.prenotaUno(tx, cfg, ora, u, f, c.data, { staff: false });
      esiti.push({ data: c.data, figlio: c.figlio, esito: x.esito, motivo: x.motivo || null, dal: x.dal || null });
    }
  });
  return e.json(200, { ok: true, esiti });
}, $apis.requireAuth("users"));

// Eliminazione di una prenotazione (o uscita dalla lista d'attesa)
routerAdd("POST", "/api/nido/annulla", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const R = L.R;
  const id = L.clean((e.requestInfo().body || {}).id, 40);
  let esito = [200, null];
  let assegnati = [];
  $app.runInTransaction((tx) => {
    const cfg = L.impostazioni(tx), ora = L.adesso();
    let p;
    try { p = tx.findRecordById("prenotazioni", id); } catch (_) { esito = [404, "Prenotazione non trovata."]; return; }
    if (p.getString("famiglia") !== e.auth.id || p.getString("stato") === "annullata") { esito = [404, "Prenotazione non trovata."]; return; }
    const data = p.getString("data");
    const og = L.orarioGiorno(data, L.giornata(tx, data));
    if (p.getString("stato") === "prenotata" && !R.eliminabile(ora.oggi, ora.min, data, cfg, og.inizioMin)) {
      esito = [409, "Non si può più eliminare questa prenotazione: mancano meno di " + cfg.oreAnnullo + " ore. Contatta il Nido."]; return;
    }
    if (p.getString("stato") === "attesa" && R.diff(ora.oggi, data) < 1) { esito = [409, "La giornata è già iniziata o è oggi."]; return; }
    const eraPrenotata = p.getString("stato") === "prenotata";
    p.set("stato", "annullata");
    tx.save(p);
    if (eraPrenotata) assegnati = L.promuovi(tx, cfg, ora, data);
  });
  L.inviaAssegnati(assegnati);
  if (esito[0] !== 200) return e.json(esito[0], { ok: false, errore: esito[1] });
  return e.json(200, { ok: true });
}, $apis.requireAuth("users"));

// Aggiunta di un altro bambino/a (fino a 4 per famiglia)
routerAdd("POST", "/api/nido/figlio", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const b = e.requestInfo().body || {};
  const nome = L.clean(b.nome, 80), cognome = L.clean(b.cognome, 80), nascita = L.clean(b.nascita, 10);
  const oggi = L.adesso().oggi;
  if (!nome || !cognome) return e.json(400, { ok: false, errore: "Inserisci nome e cognome del bambino/a." });
  const cn = L.controllaNascita(nascita, oggi, nome);
  if (cn.errore) return e.json(400, { ok: false, errore: cn.errore });
  if ($app.countRecords("figli", $dbx.hashExp({ famiglia: e.auth.id, attivo: true })) >= 4) return e.json(400, { ok: false, errore: "Si possono inserire al massimo 4 bambini/e." });
  const r = new Record($app.findCollectionByNameOrId("figli"));
  r.set("famiglia", e.auth.id); r.set("nome", nome); r.set("cognome", cognome); r.set("nascita", nascita); r.set("attivo", true);
  $app.save(r);
  return e.json(200, { ok: true, avvisi: cn.avviso ? [cn.avviso] : [] });
}, $apis.requireAuth("users"));

// ======================= SEGRETERIA =======================
// soloStaff: Segreteria ed educatrici. soloSegreteria: solo la Segreteria (impostazioni, chiusure, prenotazioni a mano, eliminazioni).
const soloStaff = (e) => {
  const u = $app.findRecordById("users", e.auth.id);
  const r = u.getString("ruolo");
  if ((r !== "segreteria" && r !== "educatrice") || u.getString("stato") !== "approvato") throw new ForbiddenError("Riservato alla Segreteria.");
  return e.next();
};
const soloSegreteria = (e) => {
  const u = $app.findRecordById("users", e.auth.id);
  if (u.getString("ruolo") !== "segreteria" || u.getString("stato") !== "approvato") throw new ForbiddenError("Questa operazione è riservata alla Segreteria.");
  return e.next();
};

routerAdd("GET", "/api/nido/staff/riepilogo", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const R = L.R;
  const cfg = L.impostazioni($app), ora = L.adesso();
  // finestra mostrata: 31 giorni a partire da "da" (anche nel passato o nel futuro); senza "da" parte da oggi
  let da = L.clean(e.request.url.query().get("da"), 10);
  if (!R.valida(da)) da = ora.oggi;
  if (da < "2020-01-01") da = "2020-01-01";
  if (da > R.aggiungi(ora.oggi, 800)) da = R.aggiungi(ora.oggi, 800);
  const fineFin = R.aggiungi(da, cfg.giorniApertura);
  const ultimoOggi = R.aggiungi(ora.oggi, cfg.giorniApertura);
  const a0 = da < ora.oggi ? da : ora.oggi, b0 = fineFin > ultimoOggi ? fineFin : ultimoOggi;
  const rs = $app.findRecordsByFilter("prenotazioni", "data >= {:a} && data <= {:b} && stato != 'annullata'", "data", 50000, 0, { a: a0, b: b0 });
  const c = {};
  for (const r of rs) { const d = r.getString("data"); if (!c[d]) c[d] = { occ: 0, att: 0 }; if (r.getString("stato") === "prenotata") c[d].occ++; else c[d].att++; }
  const ov = {};
  for (const g of $app.findRecordsByFilter("giornate", "data >= {:a} && data <= {:b}", "data", 2000, 0, { a: a0, b: b0 })) ov[g.getString("data")] = g;
  const info = (d) => {
    const g = ov[d], x = c[d] || { occ: 0, att: 0 };
    const posti = g && g.getInt("posti") > 0 ? g.getInt("posti") : cfg.posti;
    const chiusa = !!(g && g.getBool("chiusa"));
    const o = L.orarioGiorno(d, g);
    return { data: d, tipo: o.tipo, nome: o.nome, inizio: o.inizio, fine: o.fine, orarioModificato: o.modificato, fase: R.fase(ora.oggi, d, cfg), posti, occupati: x.occ, attesa: x.att, chiusa, nota: g ? g.getString("nota") : "" };
  };
  const giorni = [];
  for (let i = 0; i <= cfg.giorniApertura; i++) {
    const d = R.aggiungi(da, i);
    if (!R.isDomenica(d)) giorni.push(info(d));
  }
  // indicatori: sempre riferiti a oggi e ai prossimi giorni
  let occ7 = 0, cap7 = 0, attesaTot = 0, giorniAttesa = 0;
  for (let i = 0; i <= cfg.giorniApertura; i++) {
    const d = R.aggiungi(ora.oggi, i);
    if (R.isDomenica(d)) continue;
    const g = info(d);
    if (i <= 7 && !g.chiusa) { occ7 += g.occupati; cap7 += g.posti; }
    if (g.attesa > 0) { attesaTot += g.attesa; giorniAttesa++; }
  }
  const mese = R.mese(ora.oggi);
  const delMese = $app.findRecordsByFilter("prenotazioni", "data ~ {:m} && stato = 'prenotata'", "", 20000, 0, { m: mese + "-%" });
  const diversi = {};
  for (const r of delMese) diversi[r.getString("figlio")] = 1;
  const famiglie = $app.countRecords("users", $dbx.exp("(ruolo = 'famiglia' OR ruolo = '') AND stato = 'approvato'"));
  const daApprovare = $app.countRecords("users", $dbx.exp("(ruolo = 'famiglia' OR ruolo = '') AND stato = 'in_attesa'"));
  return e.json(200, {
    oggi: ora.oggi, da, config: L.cfgPubblica(cfg), giorni,
    kpi: { figliDiversiMese: Object.keys(diversi).length, famiglie, occupazione7: cap7 ? Math.round((occ7 / cap7) * 100) : 0, attesaTotale: attesaTot, attesaGiorni: giorniAttesa, daApprovare },
  });
}, $apis.requireAuth("users"), soloStaff);

// Esportazione dei dati in un unico CSV (una riga per prenotazione, con famiglia e bambino/a). Filtro facoltativo da/a sulla data della giornata.
routerAdd("GET", "/api/nido/staff/export", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const R = L.R;
  const q = e.request.url.query();
  const da = L.clean(q.get("da"), 10), a = L.clean(q.get("a"), 10);
  if (da && !R.valida(da)) return e.json(400, { ok: false, errore: "Data «dal» non valida." });
  if (a && !R.valida(a)) return e.json(400, { ok: false, errore: "Data «al» non valida." });
  if (da && a && a < da) return e.json(400, { ok: false, errore: "La data «al» è prima della data «dal»." });
  const ora = L.adesso();
  const cella = (v) => {
    let t = String(v === null || v === undefined ? "" : v);
    if (/^[=+\-@]/.test(t)) t = "'" + t;
    return '"' + t.replace(/"/g, '""') + '"';
  };
  const riga = (arr) => arr.map(cella).join(";");
  const GIORNI = ["domenica", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"];
  const utenti = {};
  for (const u of $app.findAllRecords("users")) utenti[u.id] = u;
  const figli = {};
  for (const f of $app.findAllRecords("figli")) figli[f.id] = f;
  const colonne = ["data_giornata", "giorno_settimana", "stato_prenotazione", "presenza", "inserita_dalla_segreteria", "prenotata_il",
    "id_bambino", "bambino_nome", "bambino_cognome", "bambino_data_nascita", "genitore_nome", "genitore_cognome", "genitore_email", "genitore_telefono", "stato_account", "account_creato_il"];
  const righe = [riga(colonne)];
  const anagrafica = (f) => {
    const u = utenti[f ? f.getString("famiglia") : ""];
    return [f ? f.id : "", f ? f.getString("nome") : "", f ? f.getString("cognome") : "", f ? f.getString("nascita") : "",
      u ? u.getString("nome") : "", u ? u.getString("cognome") : "", u ? u.email() : "", u ? u.getString("telefono") : "", u ? u.getString("stato") : "", u ? u.getString("created").slice(0, 10) : ""];
  };
  const filtro = [];
  const par = {};
  if (da) { filtro.push("data >= {:da}"); par.da = da; }
  if (a) { filtro.push("data <= {:a}"); par.a = a; }
  const pren = $app.findRecordsByFilter("prenotazioni", filtro.length ? filtro.join(" && ") : "id != ''", "data,created", 200000, 0, par);
  const conPren = {};
  for (const r of pren) {
    const f = figli[r.getString("figlio")];
    conPren[r.getString("figlio")] = true;
    const d = r.getString("data");
    righe.push(riga([d, GIORNI[R.dow(d)], r.getString("stato"), r.getString("presenza"), r.getBool("da_staff") ? "sì" : "no", r.getString("created").slice(0, 10)].concat(anagrafica(f))));
  }
  // senza filtro: anche i bambini/e iscritti/e che non hanno mai prenotato
  if (!da && !a) {
    for (const id in figli) {
      if (conPren[id]) continue;
      const f = figli[id];
      const u = utenti[f.getString("famiglia")];
      if (!u || L.ruoloDi(u) !== "famiglia") continue;
      righe.push(riga(["", "", "", "", "", ""].concat(anagrafica(f))));
    }
  }
  e.response.header().set("Content-Type", "text/csv; charset=utf-8");
  return e.string(200, "\uFEFF" + righe.join("\r\n") + "\r\n");
}, $apis.requireAuth("users"), soloStaff);

// Storico della famiglia: le giornate passate prenotate, con la presenza segnata. ?mese=AAAA-MM
routerAdd("GET", "/api/nido/storico", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const ora = L.adesso();
  let mese = L.clean(e.request.url.query().get("mese"), 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mese)) mese = L.R.mese(ora.oggi);
  const rs = $app.findRecordsByFilter("prenotazioni", "famiglia = {:f} && stato = 'prenotata' && data ~ {:m} && data < {:o}", "data", 500, 0, { f: e.auth.id, m: mese + "-%", o: ora.oggi });
  const righe = rs.map((r) => {
    let nome = "";
    try { nome = $app.findRecordById("figli", r.getString("figlio")).getString("nome"); } catch (_) {}
    return { data: r.getString("data"), figlio: nome, presenza: r.getString("presenza") };
  });
  return e.json(200, { mese, oggi: ora.oggi, righe });
}, $apis.requireAuth("users"));

routerAdd("GET", "/api/nido/staff/giornata", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const R = L.R;
  const data = L.clean(e.request.url.query().get("data"), 10);
  if (!R.valida(data)) return e.json(400, { ok: false, errore: "Data non valida." });
  const ora = L.adesso();
  const rs = $app.findRecordsByFilter("prenotazioni", "data = {:d} && stato != 'annullata'", "created", 1000, 0, { d: data });
  const riga = (r) => {
    const f = $app.findRecordById("figli", r.getString("figlio"));
    const u = $app.findRecordById("users", r.getString("famiglia"));
    return {
      id: r.id, stato: r.getString("stato"), presenza: r.getString("presenza"), daStaff: r.getBool("da_staff"),
      figlio: L.nomeFiglio(f), eta: L.eta(f.getString("nascita"), ora.oggi),
      genitore: u.getString("nome") + " " + u.getString("cognome"), telefono: u.getString("telefono"), email: u.email(),
      mese: L.giornateNelMese($app, f.id, data), quando: r.getString("created") + r.id,
    };
  };
  const iscritti = rs.filter((r) => r.getString("stato") === "prenotata").map(riga);
  const attesa = rs.filter((r) => r.getString("stato") === "attesa").map(riga).sort((a, b) => R.precedenza(a, b));
  const g = L.giornata($app, data);
  const cfg = L.impostazioni($app);
  const o = L.orarioGiorno(data, g);
  return e.json(200, {
    data, nome: o.nome, inizio: o.inizio, fine: o.fine, orarioModificato: o.modificato, orarioStandard: o.standard, fase: R.fase(ora.oggi, data, cfg), oggi: ora.oggi,
    posti: L.postiGiornata($app, data, cfg), chiusa: L.chiusaGiornata($app, data), nota: g ? g.getString("nota") : "",
    iscritti, attesa,
  });
}, $apis.requireAuth("users"), soloStaff);

routerAdd("POST", "/api/nido/staff/presenza", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const b = e.requestInfo().body || {};
  const v = String(b.presenza || "");
  if (v !== "" && v !== "presente" && v !== "assente") return e.json(400, { ok: false, errore: "Valore non valido." });
  const p = $app.findRecordById("prenotazioni", L.clean(b.id, 40));
  p.set("presenza", v);
  $app.save(p);
  return e.json(200, { ok: true });
}, $apis.requireAuth("users"), soloStaff);

// Ricerca di bambini/e (per inserimento a mano)
routerAdd("GET", "/api/nido/staff/figli", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const q = L.clean(e.request.url.query().get("q"), 60);
  if (q.length < 2) return e.json(200, { figli: [] });
  const rs = $app.findRecordsByFilter("figli", "attivo = true && (nome ~ {:q} || cognome ~ {:q})", "cognome,nome", 12, 0, { q: q });
  return e.json(200, { figli: rs.map((f) => {
    const u = $app.findRecordById("users", f.getString("famiglia"));
    return { id: f.id, nome: L.nomeFiglio(f), genitore: u.getString("nome") + " " + u.getString("cognome"), approvato: u.getString("stato") === "approvato" };
  }) });
}, $apis.requireAuth("users"), soloSegreteria);

routerAdd("POST", "/api/nido/staff/aggiungi", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const b = e.requestInfo().body || {};
  const data = L.clean(b.data, 10);
  let esito = null;
  $app.runInTransaction((tx) => {
    const cfg = L.impostazioni(tx), ora = L.adesso();
    const f = tx.findRecordById("figli", L.clean(b.figlio, 40));
    const u = tx.findRecordById("users", f.getString("famiglia"));
    esito = L.prenotaUno(tx, cfg, ora, u, f, data, { staff: true });
  });
  return e.json(200, { ok: esito.esito === "prenotata", esito: esito.esito });
}, $apis.requireAuth("users"), soloSegreteria);

routerAdd("POST", "/api/nido/staff/rimuovi", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  let assegnati = [];
  $app.runInTransaction((tx) => {
    const cfg = L.impostazioni(tx), ora = L.adesso();
    const p = tx.findRecordById("prenotazioni", L.clean((e.requestInfo().body || {}).id, 40));
    const era = p.getString("stato") === "prenotata";
    p.set("stato", "annullata");
    tx.save(p);
    if (era) assegnati = L.promuovi(tx, cfg, ora, p.getString("data"));
  });
  L.inviaAssegnati(assegnati);
  return e.json(200, { ok: true, assegnati: assegnati.length });
}, $apis.requireAuth("users"), soloSegreteria);

routerAdd("POST", "/api/nido/staff/giornata", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const b = e.requestInfo().body || {};
  const data = L.clean(b.data, 10);
  if (!L.R.valida(data) || L.R.isDomenica(data)) return e.json(400, { ok: false, errore: "Data non valida." });
  let g = L.giornata($app, data);
  if (!g) { g = new Record($app.findCollectionByNameOrId("giornate")); g.set("data", data); }
  g.set("chiusa", !!b.chiusa);
  g.set("posti", Math.max(0, Math.min(200, parseInt(b.posti, 10) || 0)));
  g.set("nota", L.clean(b.nota, 300));
  // Orario diverso per questa giornata (facoltativo). Se coincide con quello standard, torna lo standard.
  const std = L.R.orario(data);
  const ini = L.clean(b.inizio, 5), fin = L.clean(b.fine, 5);
  if (ini || fin) {
    const mi = L.R.minuti(ini), mf = L.R.minuti(fin);
    if (mi < 0 || mf < 0) return e.json(400, { ok: false, errore: "Orario non valido: scrivi ingresso e uscita nel formato 16:30." });
    if (mf <= mi) return e.json(400, { ok: false, errore: "L'uscita deve essere dopo l'ingresso." });
    if (ini === std.inizio && fin === std.fine) { g.set("inizio", ""); g.set("fine", ""); }
    else { g.set("inizio", ini); g.set("fine", fin); }
  } else { g.set("inizio", ""); g.set("fine", ""); }
  $app.save(g);
  const n = L.promuoviDate([data]);
  const conPrenotazioni = $app.countRecords("prenotazioni", $dbx.exp("data = {:d} AND stato != 'annullata'", { d: data }));
  return e.json(200, { ok: true, assegnati: n, orarioModificato: L.orarioGiorno(data, g).modificato, conPrenotazioni });
}, $apis.requireAuth("users"), soloSegreteria);

// Chiusure programmate: elenco di tutte le giornate chiuse da oggi in poi (anche oltre i giorni prenotabili)
routerAdd("GET", "/api/nido/staff/chiusure", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const ora = L.adesso();
  const gs = $app.findRecordsByFilter("giornate", "data >= {:a} && chiusa = true", "data", 1000, 0, { a: ora.oggi });
  return e.json(200, { oggi: ora.oggi, chiusure: gs.map((g) => {
    const d = g.getString("data");
    return { data: d, nota: g.getString("nota"), prenotazioni: $app.countRecords("prenotazioni", $dbx.exp("data = {:d} AND stato != 'annullata'", { d: d })) };
  }) });
}, $apis.requireAuth("users"), soloSegreteria);

// Chiude un periodo (da/a inclusi, domeniche escluse), anche molto in anticipo. Le prenotazioni già fatte non vengono toccate.
routerAdd("POST", "/api/nido/staff/chiusure", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const R = L.R;
  const b = e.requestInfo().body || {};
  const da = L.clean(b.da, 10), a = L.clean(b.a || b.da, 10), nota = L.clean(b.nota, 300);
  const ora = L.adesso();
  if (!R.valida(da) || !R.valida(a)) return e.json(400, { ok: false, errore: "Date non valide." });
  if (R.diff(ora.oggi, da) < 0) return e.json(400, { ok: false, errore: "La data di inizio non può essere nel passato." });
  if (R.diff(da, a) < 0) return e.json(400, { ok: false, errore: "La data finale è prima di quella iniziale." });
  if (R.diff(da, a) > 400) return e.json(400, { ok: false, errore: "Periodo troppo lungo (massimo 400 giorni)." });
  let chiuse = 0, conPrenotazioni = 0;
  for (let d = da; R.diff(d, a) >= 0; d = R.aggiungi(d, 1)) {
    if (R.isDomenica(d)) continue;
    let g = L.giornata($app, d);
    if (!g) { g = new Record($app.findCollectionByNameOrId("giornate")); g.set("data", d); }
    g.set("chiusa", true);
    g.set("nota", nota);
    $app.save(g);
    chiuse++;
    if ($app.countRecords("prenotazioni", $dbx.exp("data = {:d} AND stato != 'annullata'", { d: d })) > 0) conPrenotazioni++;
  }
  return e.json(200, { ok: true, chiuse, conPrenotazioni });
}, $apis.requireAuth("users"), soloSegreteria);

// Riapre una giornata chiusa (resta l'eventuale numero di posti personalizzato; la nota viene tolta)
routerAdd("POST", "/api/nido/staff/chiusure/riapri", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const b = e.requestInfo().body || {};
  const data = L.clean(b.data, 10);
  if (!L.R.valida(data)) return e.json(400, { ok: false, errore: "Data non valida." });
  const g = L.giornata($app, data);
  if (!g) return e.json(200, { ok: true });
  g.set("chiusa", false);
  g.set("nota", "");
  $app.save(g);
  const n = L.promuoviDate([data]);
  return e.json(200, { ok: true, assegnati: n });
}, $apis.requireAuth("users"), soloSegreteria);

routerAdd("GET", "/api/nido/staff/famiglie", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const ora = L.adesso();
  const us = $app.findRecordsByFilter("users", "ruolo = 'famiglia' || ruolo = ''", "-created", 2000, 0);
  // possibili doppioni: stesso nome, cognome e data di nascita in due account diversi
  const nomeFam = {};
  for (const u of us) nomeFam[u.id] = u.getString("nome") + " " + u.getString("cognome");
  const perChiave = {};
  for (const f of $app.findRecordsByFilter("figli", "attivo = true", "", 20000, 0)) {
    const k = f.getString("nascita") + "|" + L.chiaveNome(f);
    (perChiave[k] = perChiave[k] || []).push(f);
  }
  const doppioni = (u) => {
    const out = [];
    for (const f of $app.findRecordsByFilter("figli", "famiglia = {:f} && attivo = true", "created", 20, 0, { f: u.id })) {
      const altri = (perChiave[f.getString("nascita") + "|" + L.chiaveNome(f)] || []).filter((x) => x.getString("famiglia") !== u.id);
      for (const a of altri) out.push({ figlio: L.nomeFiglio(f), altra: nomeFam[a.getString("famiglia")] || "un altro account" });
    }
    return out;
  };
  return e.json(200, { famiglie: us.map((u) => ({
    doppioni: doppioni(u),
    id: u.id, nome: u.getString("nome") + " " + u.getString("cognome"), email: u.email(), telefono: u.getString("telefono"), stato: u.getString("stato"),
    creato: u.getString("created").slice(0, 10),
    figli: $app.findRecordsByFilter("figli", "famiglia = {:f} && attivo = true", "created", 20, 0, { f: u.id }).map((f) => ({ id: f.id, nome: L.nomeFiglio(f), eta: L.eta(f.getString("nascita"), ora.oggi) })),
  })) });
}, $apis.requireAuth("users"), soloStaff);

routerAdd("POST", "/api/nido/staff/famiglia", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const b = e.requestInfo().body || {};
  const stato = String(b.stato || "");
  if (["approvato", "rifiutato", "in_attesa"].indexOf(stato) < 0) return e.json(400, { ok: false, errore: "Stato non valido." });
  const u = $app.findRecordById("users", L.clean(b.id, 40));
  if (L.ruoloDi(u) !== "famiglia") return e.json(400, { ok: false, errore: "Operazione non consentita." });
  const prima = u.getString("stato");
  u.set("stato", stato);
  $app.save(u);
  if (stato === "approvato" && prima !== "approvato") {
    L.mail(u.email(), "Account approvato · Spazio gioco 0/6",
      "Il tuo account è stato approvato: ora puoi prenotare le giornate dello Spazio gioco.\nAccedi qui: " + L.sitoUrl() + L.FIRMA);
  }
  return e.json(200, { ok: true });
}, $apis.requireAuth("users"), soloStaff);

// Chiusura definitiva di un account (diritto alla cancellazione): elimina famiglia, figli/e e prenotazioni
routerAdd("POST", "/api/nido/staff/famiglia/elimina", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const u = $app.findRecordById("users", L.clean((e.requestInfo().body || {}).id, 40));
  if (L.ruoloDi(u) !== "famiglia") return e.json(400, { ok: false, errore: "Operazione non consentita." });
  $app.delete(u);
  return e.json(200, { ok: true });
}, $apis.requireAuth("users"), soloSegreteria);

routerAdd("GET", "/api/nido/staff/impostazioni", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const c = L.impostazioni($app);
  return e.json(200, { ...L.cfgPubblica(c), approvazione: c.approvazione });
}, $apis.requireAuth("users"), soloSegreteria);

routerAdd("POST", "/api/nido/staff/impostazioni", (e) => {
  const L = require(`${__hooks}/nido_lib.js`);
  const b = e.requestInfo().body || {};
  const r = L.impostazioni($app).rec;
  const num = (k, min, max) => { const n = parseInt(b[k], 10); if (isNaN(n) || n < min || n > max) throw new BadRequestError("Valore non valido: " + k); return n; };
  r.set("prenotazioni_aperte", !!b.aperte);
  r.set("approvazione_manuale", !!b.approvazione);
  r.set("posti", num("posti", 1, 200));
  r.set("max_settimana", num("maxSettimana", 1, 6));
  r.set("max_mese", num("maxMese", 1, 31));
  r.set("max_sabati_consecutivi", num("maxSabatiConsecutivi", 1, 6));
  r.set("giorni_apertura", num("giorniApertura", 1, 120));
  r.set("giorni_fase2", num("giorniFase2", 0, 60));
  r.set("ore_annullo", num("oreAnnullo", 0, 240));
  $app.save(r);
  return e.json(200, { ok: true });
}, $apis.requireAuth("users"), soloSegreteria);

// ======================= LAVORI PERIODICI =======================
// Ogni 30 minuti: assegna i posti liberi a chi è in lista d'attesa (utile quando, entrando nella fase 2, i limiti si sbloccano).
cronAdd("nido_lista_attesa", "*/30 * * * *", () => {
  const L = require(`${__hooks}/nido_lib.js`);
  const cfg = L.impostazioni($app), ora = L.adesso();
  const date = [];
  for (let i = 1; i <= cfg.giorniApertura; i++) {
    const d = L.R.aggiungi(ora.oggi, i);
    if (!L.R.isDomenica(d) && L.inAttesa($app, d) > 0) date.push(d);
  }
  if (date.length) L.promuoviDate(date);
});
