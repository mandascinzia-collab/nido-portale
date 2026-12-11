// Funzioni di supporto per Nido By Night e Attività per i genitori (caricate con require() dentro i gestori delle rotte).
const L = require(`${__hooks}/nido_lib.js`);
const R = L.R;

const TIPI = ["night", "genitori"];
const FIRMA = "\n\nQuesto è un messaggio automatico: non rispondere a questa email. Per informazioni telefona al 389 918 4668 o scrivi a geneattori@gmail.com.\n\nNido Comunale di Quartu Sant'Elena";

const minInizio = (a) => { const m = R.minuti(a.getString("inizio")); return m < 0 ? 0 : m; };
const minFine = (a) => { const m = R.minuti(a.getString("fine")); return m < 0 ? 1440 : m; };
// minuti che mancano all'inizio (negativo = già iniziata) e alla fine
const minAllInizio = (ora, a) => R.diff(ora.oggi, a.getString("data")) * 1440 + minInizio(a) - ora.min;
const finita = (ora, a) => R.diff(ora.oggi, a.getString("data")) * 1440 + minFine(a) - ora.min <= 0;

const nomeAttivita = (a) => a.getString("titolo") || (a.getString("tipo") === "night" ? "Nido By Night" : "Attività per i genitori");

function occupate(app, id) { return app.countRecords("iscrizioni", $dbx.exp("attivita = {:a} AND stato = 'prenotata'", { a: id })); }
function inAttesa(app, id) { return app.countRecords("iscrizioni", $dbx.exp("attivita = {:a} AND stato = 'attesa'", { a: id })); }

function pubblica(app, a, ora) {
  const posti = a.getInt("posti"), occ = occupate(app, a.id);
  return {
    id: a.id, tipo: a.getString("tipo"), titolo: nomeAttivita(a), descrizione: a.getString("descrizione"),
    data: a.getString("data"), inizio: a.getString("inizio"), fine: a.getString("fine"), luogo: a.getString("luogo"),
    posti: posti, oreAnnullo: a.getInt("ore_annullo"), etaRegola: a.getString("eta_regola") || "spazio_gioco",
    occupati: occ, attesa: inAttesa(app, a.id), piena: posti > 0 && occ >= posti,
    iniziata: minAllInizio(ora, a) <= 0, passata: finita(ora, a),
  };
}

// Esito di una richiesta di iscrizione. figlio = scheda del bambino/a (Nido By Night) oppure null (attività per i genitori).
// Ritorna { esito: "prenotata" | "attesa" | "gia" | "chiusa" | "iniziata" | "piccolo" | "grande" | "fuori", dal? }
function iscrivi(tx, ora, a, u, figlio) {
  if (a.getBool("annullata") || finita(ora, a)) return { esito: "chiusa" };
  if (minAllInizio(ora, a) <= 0) return { esito: "iniziata" };
  const data = a.getString("data");
  if (a.getString("tipo") === "night") {
    if (!figlio) return { esito: "fuori" };
    if (a.getString("eta_regola") !== "libera") {
      const idon = R.idoneo(figlio.getString("nascita"), data);
      if (idon === "piccolo") return { esito: "piccolo", dal: R.dataInizio(figlio.getString("nascita")) };
      if (idon === "grande") return { esito: "grande" };
    }
    // stesso bambino/a già iscritto/a (anche da un altro account, per esempio l'altro genitore)
    const fl = L.filtroFigli(L.stessoFiglio(tx, figlio), { a: a.id });
    if (tx.findRecordsByFilter("iscrizioni", fl.sql + " && attivita = {:a} && stato != 'annullata'", "", 1, 0, fl.params).length > 0) return { esito: "gia" };
  } else {
    if (tx.countRecords("iscrizioni", $dbx.exp("attivita = {:a} AND famiglia = {:f} AND stato != 'annullata'", { a: a.id, f: u.id })) > 0) return { esito: "gia" };
  }
  const posti = a.getInt("posti");
  const piena = posti > 0 && occupate(tx, a.id) >= posti;
  const r = new Record(tx.findCollectionByNameOrId("iscrizioni"));
  r.set("attivita", a.id);
  r.set("famiglia", u.id);
  if (figlio) r.set("figlio", figlio.id);
  r.set("stato", piena ? "attesa" : "prenotata");
  tx.save(r);
  return { esito: piena ? "attesa" : "prenotata", id: r.id };
}

// Assegna i posti liberi a chi è in lista d'attesa, nell'ordine di arrivo. Ritorna gli id delle famiglie promosse.
function promuovi(tx, a) {
  const out = [];
  if (a.getBool("annullata")) return out;
  const posti = a.getInt("posti");
  while (posti === 0 || occupate(tx, a.id) < posti) {
    const c = tx.findRecordsByFilter("iscrizioni", "attivita = {:a} && stato = 'attesa'", "created", 1, 0, { a: a.id });
    if (c.length === 0) break;
    c[0].set("stato", "prenotata");
    tx.save(c[0]);
    out.push(c[0].getString("famiglia"));
  }
  return out;
}

function quando(a) {
  return L.dataIt(a.getString("data")) + (a.getString("inizio") ? ", dalle " + a.getString("inizio") + (a.getString("fine") ? " alle " + a.getString("fine") : "") : "");
}

function mailPosto(famigliaId, a) {
  try {
    const u = $app.findRecordById("users", famigliaId);
    L.mail(u.email(), "Si è liberato un posto · " + nomeAttivita(a),
      "Si è liberato un posto per «" + nomeAttivita(a) + "», " + quando(a) + ".\n" +
      "L'iscrizione è già inserita nella tua area personale: " + L.sitoUrl() + "\n\n" +
      "Se non puoi più partecipare, annullala dalla tua area personale entro i termini indicati." + FIRMA);
  } catch (err) { $app.logger().error("mailPosto", "errore", String(err)); }
}

// Famiglie con un'iscrizione attiva (prenotata o in lista d'attesa), una volta sola per indirizzo email
function destinatari(app, id) {
  const rs = app.findRecordsByFilter("iscrizioni", "attivita = {:a} && stato != 'annullata'", "", 5000, 0, { a: id });
  const visti = {}, out = [];
  for (const r of rs) {
    const f = r.getString("famiglia");
    if (visti[f]) continue;
    visti[f] = 1;
    try { const u = app.findRecordById("users", f); out.push({ email: u.email(), nome: u.getString("nome") + " " + u.getString("cognome") }); } catch (_) { /* account eliminato */ }
  }
  return out;
}

module.exports = { TIPI, FIRMA, minAllInizio, finita, nomeAttivita, occupate, inAttesa, pubblica, iscrivi, promuovi, quando, mailPosto, destinatari };
