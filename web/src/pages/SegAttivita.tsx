import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { AttivitaPub } from "../types";
import { fmtGiorno, fmtMaiusc } from "../date";

interface Iscritto { id: string; stato: string; genitore: string; telefono: string; email: string; figlio: string }
const FIRMA = "Questo è un messaggio automatico: non rispondere a questa email. Per informazioni telefona al 389 918 4668 o scrivi a geneattori@gmail.com.";
const quando = (a: { data: string; inizio: string; fine: string }) => fmtGiorno(a.data) + (a.inizio ? ", dalle " + a.inizio + (a.fine ? " alle " + a.fine : "") : "");

interface Bozza { id: string; data: string; inizio: string; fine: string; titolo: string; descrizione: string; luogo: string; posti: string; oreAnnullo: string; etaRegola: string }
const vuota = (tipo: string): Bozza => ({ id: "", data: "", inizio: tipo === "night" ? "19:00" : "", fine: tipo === "night" ? "22:00" : "", titolo: "", descrizione: "", luogo: "", posti: "", oreAnnullo: "48", etaRegola: "spazio_gioco" });

type Avviso = { id: string; modo: "annulla" | "modifica"; n: number; oggetto: string; messaggio: string };

export default function SegAttivita({ seg }: { seg: boolean }) {
  const [tipo, setTipo] = useState<"night" | "genitori">("night");
  const [lista, setLista] = useState<AttivitaPub[] | null>(null);
  const [errore, setErrore] = useState("");
  const [msg, setMsg] = useState("");
  const [form, setForm] = useState<Bozza | null>(null);
  const [aperta, setAperta] = useState("");
  const [iscritti, setIscritti] = useState<Iscritto[]>([]);
  const [avviso, setAvviso] = useState<Avviso | null>(null);
  const night = tipo === "night";

  const carica = useCallback(async () => {
    try { const r = await api.get<{ attivita: AttivitaPub[] }>("/api/nido/staff/attivita?tipo=" + tipo); setLista(r.attivita); setErrore(""); } catch (x: any) { setErrore(x.message); }
  }, [tipo]);
  useEffect(() => { setLista(null); setForm(null); setAvviso(null); setAperta(""); setMsg(""); carica(); }, [carica]);

  async function mostra(id: string) {
    if (aperta === id) { setAperta(""); return; }
    try { const r = await api.get<{ iscritti: Iscritto[] }>("/api/nido/staff/attivita/iscritti?id=" + id); setIscritti(r.iscritti); setAperta(id); } catch (x: any) { setErrore(x.message); }
  }

  function messaggioPer(a: { titolo: string; data: string; inizio: string; fine: string }, modo: "annulla" | "modifica", prima?: string) {
    const nome = a.titolo;
    return modo === "annulla"
      ? "Gentili famiglie,\npurtroppo dobbiamo annullare «" + nome + "» di " + quando(a) + ".\nCi scusiamo per il disagio.\n\n" + FIRMA
      : "Gentili famiglie,\nvi informiamo che «" + nome + "» (prima: " + prima + ") si svolgerà " + quando(a) + ".\nSe la nuova data o il nuovo orario non vanno bene, potete annullare l'iscrizione dalla vostra area personale.\n\n" + FIRMA;
  }

  async function salva(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setErrore(""); setMsg("");
    const prima = form.id ? lista?.find((x) => x.id === form.id) : undefined;
    try {
      const r = await api.post<{ id: string; cambiata: boolean; destinatari: number }>("/api/nido/staff/attivita", { ...form, tipo, posti: parseInt(form.posti, 10) || 0, oreAnnullo: form.oreAnnullo });
      const f = form;
      setForm(null);
      await carica();
      if (r.cambiata && r.destinatari > 0 && prima) {
        const nuova = { titolo: f.titolo || (night ? "Nido By Night" : "Attività"), data: f.data, inizio: f.inizio, fine: f.fine };
        setAvviso({ id: r.id, modo: "modifica", n: r.destinatari, oggetto: "Cambio di data o orario: " + nuova.titolo, messaggio: messaggioPer(nuova, "modifica", quando(prima)) });
      } else setMsg("Salvato.");
    } catch (x: any) { setErrore(x.message); }
  }

  function chiediAnnulla(a: AttivitaPub) {
    if (a.occupati + a.attesa === 0) {
      if (!window.confirm("Annullare «" + a.titolo + "»?")) return;
      api.post("/api/nido/staff/attivita/annulla", { id: a.id }).then(() => { setMsg("Annullata."); carica(); }).catch((x) => setErrore(x.message));
      return;
    }
    setAvviso({ id: a.id, modo: "annulla", n: a.occupati + a.attesa, oggetto: "Annullato: " + a.titolo, messaggio: messaggioPer(a, "annulla") });
  }

  async function conferma(invia: boolean) {
    if (!avviso) return;
    setErrore(""); setMsg("");
    try {
      if (avviso.modo === "annulla") await api.post("/api/nido/staff/attivita/annulla", { id: avviso.id });
      let testo = avviso.modo === "annulla" ? "Annullata." : "Salvato.";
      if (invia) {
        const r = await api.post<{ inviate: number; falliti: number }>("/api/nido/staff/attivita/avvisa", { id: avviso.id, oggetto: avviso.oggetto, messaggio: avviso.messaggio });
        testo += " Email inviata a " + r.inviate + (r.inviate === 1 ? " famiglia." : " famiglie.") + (r.falliti ? " " + r.falliti + " non sono arrivate: avvisale per telefono." : "");
      } else testo += " Nessuna email inviata.";
      setAvviso(null); setMsg(testo); await carica();
    } catch (x: any) { setErrore(x.message); }
  }

  const campo = (k: keyof Bozza, v: string) => form && setForm({ ...form, [k]: v });

  return (
    <section>
      <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
        <button type="button" className={"btn pic" + (night ? " pieno" : "")} onClick={() => setTipo("night")}>Nido By Night</button>
        <button type="button" className={"btn pic" + (!night ? " pieno" : "")} onClick={() => setTipo("genitori")}>Attività per i genitori</button>
      </div>
      {errore ? <div className="errore" role="alert" style={{ marginBottom: 12 }}>{errore}</div> : null}
      {msg ? <div className="ok" role="status" style={{ marginBottom: 12 }}>{msg}</div> : null}

      {avviso ? (
        <div className="fam stack" style={{ border: "2px solid var(--ambra)" }}>
          <h2 style={{ margin: 0 }}>{avviso.modo === "annulla" ? "Stai annullando" : "Hai cambiato data o orario"}: avvisare le famiglie?</h2>
          <p className="piccolo">Ci sono {avviso.n} {avviso.n === 1 ? "famiglia iscritta o in lista d'attesa" : "famiglie iscritte o in lista d'attesa"}. L'email parte singolarmente a ciascuna.</p>
          <label className="f"><span>Oggetto</span><input className="c" value={avviso.oggetto} onChange={(e) => setAvviso({ ...avviso, oggetto: e.target.value })} maxLength={150} /></label>
          <label className="f"><span>Messaggio (puoi modificarlo)</span><textarea className="c" rows={9} value={avviso.messaggio} onChange={(e) => setAvviso({ ...avviso, messaggio: e.target.value })} /></label>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button className="btn pieno pic" type="button" onClick={() => conferma(true)}>{avviso.modo === "annulla" ? "Annulla e invia l'email" : "Salva e invia l'email"}</button>
            <button className="btn pic" type="button" onClick={() => conferma(false)}>{avviso.modo === "annulla" ? "Annulla senza inviare email" : "Salva senza inviare email"}</button>
            <button className="linkbtn" type="button" onClick={() => { setAvviso(null); carica(); }}>{avviso.modo === "annulla" ? "Indietro" : "Chiudi"}</button>
          </div>
        </div>
      ) : null}

      {seg && !form && !avviso ? <button className="btn pieno pic" type="button" onClick={() => setForm(vuota(tipo))}>{night ? "Aggiungi una serata" : "Aggiungi un'attività"}</button> : null}

      {form ? (
        <form className="fam stack" onSubmit={salva} style={{ marginTop: 10 }}>
          <h2 style={{ margin: 0 }}>{form.id ? "Modifica" : night ? "Nuova serata" : "Nuova attività"}</h2>
          {!night ? <label className="f"><span>Titolo</span><input className="c" required maxLength={150} value={form.titolo} onChange={(e) => campo("titolo", e.target.value)} /></label> : null}
          {!night ? <label className="f"><span>Descrizione (facoltativa)</span><textarea className="c" rows={3} maxLength={1500} value={form.descrizione} onChange={(e) => campo("descrizione", e.target.value)} /></label> : null}
          <div className="riga2">
            <label className="f"><span>Data</span><input className="c" type="date" required value={form.data} onChange={(e) => campo("data", e.target.value)} /></label>
            <label className="f"><span>Dalle</span><input className="c" type="time" required value={form.inizio} onChange={(e) => campo("inizio", e.target.value)} /></label>
            <label className="f"><span>Alle</span><input className="c" type="time" required value={form.fine} onChange={(e) => campo("fine", e.target.value)} /></label>
          </div>
          <div className="riga2">
            <label className="f"><span>Posti (vuoto = senza limite)</span><input className="c" type="number" min={0} max={500} value={form.posti} onChange={(e) => campo("posti", e.target.value)} /></label>
            <label className="f"><span>Annullamento da parte delle famiglie</span>
              <select className="c" value={form.oreAnnullo} onChange={(e) => campo("oreAnnullo", e.target.value)}>
                <option value="48">Fino a 48 ore prima</option><option value="24">Fino a 24 ore prima</option><option value="0">Fino all'inizio</option>
              </select></label>
          </div>
          <label className="f"><span>Luogo (facoltativo)</span><input className="c" maxLength={200} value={form.luogo} onChange={(e) => campo("luogo", e.target.value)} /></label>
          {night ? <label className="f"><span>Età dei bambini e delle bambine</span>
            <select className="c" value={form.etaRegola} onChange={(e) => campo("etaRegola", e.target.value)}>
              <option value="spazio_gioco">Come lo Spazio Gioco (da 18 mesi a 6 anni)</option><option value="libera">Nessun controllo sull'età</option>
            </select></label> : null}
          <div style={{ display: "flex", gap: 10 }}><button className="btn pieno pic" type="submit">Salva</button><button className="linkbtn" type="button" onClick={() => setForm(null)}>Chiudi</button></div>
        </form>
      ) : null}

      {!lista ? <p>Un momento…</p> : lista.length === 0 ? <p className="piccolo" style={{ marginTop: 12 }}>Nessuna {night ? "serata" : "attività"} in programma.</p> : (
        <div className="stack" style={{ marginTop: 14 }}>
          {lista.map((a) => (
            <div key={a.id} className="fam">
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <b>{(night ? "" : a.titolo + " · ") + fmtMaiusc(quando(a))}</b>
                <span className="badge">{a.occupati}{a.posti > 0 ? " / " + a.posti : ""} iscritti/e{a.attesa > 0 ? " · " + a.attesa + " in attesa" : ""}{a.passata ? " · conclusa" : ""}</span>
              </div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 8 }}>
                <button className="btn pic" type="button" onClick={() => mostra(a.id)}>{aperta === a.id ? "Chiudi elenco" : "Elenco iscritti/e"}</button>
                {seg && !a.passata ? <>
                  <button className="btn pic" type="button" onClick={() => setForm({ id: a.id, data: a.data, inizio: a.inizio, fine: a.fine, titolo: night ? "" : a.titolo, descrizione: a.descrizione, luogo: a.luogo, posti: a.posti ? String(a.posti) : "", oreAnnullo: String(a.oreAnnullo), etaRegola: a.etaRegola })}>Cambia data o orario</button>
                  <button className="btn pic rosso" type="button" onClick={() => chiediAnnulla(a)}>{night ? "Annulla serata" : "Annulla attività"}</button>
                </> : null}
              </div>
              {aperta === a.id ? (iscritti.length === 0 ? <p className="piccolo" style={{ marginTop: 8 }}>Nessuna iscrizione.</p> : (
                <div className="stack" style={{ gap: 4, marginTop: 8 }}>
                  {iscritti.map((i) => <div key={i.id} className="piccolo">{i.figlio ? i.figlio + " — " : ""}{i.genitore} · {i.telefono} · {i.email}{i.stato === "attesa" ? " · in lista d'attesa" : ""}</div>)}
                </div>
              )) : null}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
