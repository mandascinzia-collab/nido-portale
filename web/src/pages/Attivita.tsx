import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { AttivitaPub, Me } from "../types";
import { fmtGiorno, fmtMaiusc } from "../date";
import { IcoAvviso, Intestazione, Piede } from "../ui";
import { DESCRIZIONE_NIGHT, GENITORI_VUOTO, NIGHT_QUANDO, NIGHT_VUOTO } from "../testi";

interface Elenco { oggi: string; approvato: boolean; attivita: AttivitaPub[] }
interface EsitoI { figlio: string; esito: string; dal?: string | null }

const ORE = (n: number) => (n === 0 ? "fino all'inizio" : "fino a " + n + " ore prima");
const MOTIVI: Record<string, string> = {
  prenotata: "Iscrizione registrata.", attesa: "Posti esauriti: sei in lista d'attesa. Ti scriviamo se si libera un posto.",
  gia: "Già iscritto/a.", chiusa: "Le iscrizioni a questa attività sono chiuse.", iniziata: "L'attività è già iniziata.",
  piccolo: "Troppo piccolo/a per questa serata (si parte dai 18 mesi).", grande: "Ha già compiuto 7 anni: la serata non è per lui/lei.", fuori: "Non è stato possibile iscrivere questo/a bambino/a.",
};

export default function Attivita({ tipo, me, esci }: { tipo: "night" | "genitori"; me: Me; esci: () => void }) {
  const night = tipo === "night";
  const [el, setEl] = useState<Elenco | null>(null);
  const [errore, setErrore] = useState("");
  const [msg, setMsg] = useState("");
  const [scelti, setScelti] = useState<Record<string, string[]>>({});
  const carica = useCallback(async () => {
    try { setEl(await api.get<Elenco>("/api/nido/attivita?tipo=" + tipo)); setErrore(""); } catch (x: any) { setErrore(x.message); }
  }, [tipo]);
  useEffect(() => { carica(); }, [carica]);

  const nomeFiglio = (id: string) => { const f = me.figli.find((x) => x.id === id); return f ? f.nome + " " + f.cognome : "bambino/a"; };
  async function iscrivi(a: AttivitaPub) {
    setMsg(""); setErrore("");
    try {
      const r = await api.post<{ esiti: EsitoI[] }>("/api/nido/attivita/iscrivi", night ? { attivita: a.id, figli: scelti[a.id] || [] } : { attivita: a.id });
      setMsg(r.esiti.map((e) => (e.figlio ? nomeFiglio(e.figlio) + ": " : "") + MOTIVI[e.esito]).join(" "));
      setScelti({ ...scelti, [a.id]: [] });
      await carica();
    } catch (x: any) { setErrore(x.message); }
  }
  async function annulla(id: string) {
    if (!window.confirm("Vuoi annullare questa iscrizione?")) return;
    setMsg(""); setErrore("");
    try { await api.post("/api/nido/attivita/annulla", { id }); setMsg("Iscrizione annullata."); await carica(); } catch (x: any) { setErrore(x.message); }
  }

  return (
    <>
      <Intestazione sotto={night ? "Nido By Night" : "Attività per i genitori"}>
        <a className="linkbtn" href="#/home">Home</a>
        <button className="linkbtn" type="button" onClick={esci}>Esci</button>
      </Intestazione>
      <main className="wrap">
        <section className="intro">
          <h1 className="gr">{night ? "Nido By Night" : "Attività per i genitori"}</h1>
          {night ? <><p className="lead">{NIGHT_QUANDO}</p>{DESCRIZIONE_NIGHT ? <p>{DESCRIZIONE_NIGHT}</p> : null}</> : null}
        </section>
        {errore ? <div className="errore" role="alert" style={{ marginBottom: 12 }}>{errore}</div> : null}
        {msg ? <div className="ok" role="status" style={{ marginBottom: 12 }}>{msg}</div> : null}
        {!el ? <p>Un momento…</p> : (
          <>
            {!el.approvato ? <div className="avviso"><IcoAvviso /><span>Il tuo account non è ancora stato approvato dalla Segreteria: potrai iscriverti appena sarà approvato.</span></div> : null}
            {el.attivita.length === 0 ? <div className="avviso" style={{ marginTop: 12 }}><IcoAvviso /><span>{night ? NIGHT_VUOTO : GENITORI_VUOTO}</span></div> : (
              <div className="stack" style={{ marginTop: 12 }}>
                {el.attivita.map((a) => {
                  const mie = a.mie || [];
                  const sel = scelti[a.id] || [];
                  const idonei = me.figli;
                  return (
                    <section key={a.id} className="fam">
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                        <h2 style={{ margin: 0 }}>{night ? fmtMaiusc(fmtGiorno(a.data)) : a.titolo}</h2>
                        <span className={"badge " + (a.piena ? "poco" : "")}>{a.piena ? "Posti esauriti" : a.posti > 0 ? "Posti: " + Math.max(0, a.posti - a.occupati) + " su " + a.posti : "Posti disponibili"}</span>
                      </div>
                      <p style={{ margin: "6px 0" }}>{!night ? fmtMaiusc(fmtGiorno(a.data)) + " · " : ""}{a.inizio ? "dalle " + a.inizio + (a.fine ? " alle " + a.fine : "") : ""}{a.luogo ? " · " + a.luogo : ""}</p>
                      {a.descrizione ? <p style={{ margin: "6px 0" }}>{a.descrizione}</p> : null}
                      <p className="piccolo">Puoi annullare {ORE(a.oreAnnullo)}.{a.piena ? " Puoi metterti in lista d'attesa." : ""}</p>
                      {mie.map((m) => (
                        <div key={m.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 8 }}>
                          <span className={"badge " + (m.stato === "attesa" ? "mioatt" : "mio")}>{m.stato === "attesa" ? "In lista d'attesa" : "Iscritto/a"}{m.figlio ? ": " + nomeFiglio(m.figlio) : ""}</span>
                          <button className="btn pic" type="button" onClick={() => annulla(m.id)}>Annulla</button>
                        </div>
                      ))}
                      {el.approvato && !a.iniziata ? (night ? (
                        <div className="stack" style={{ marginTop: 10, gap: 8 }}>
                          {idonei.length === 0 ? <p className="piccolo">Per iscrivere un/a bambino/a aggiungilo/a prima tra i tuoi figli/e nella sezione Spazio Gioco.</p> : idonei.filter((f) => !mie.some((m) => m.figlio === f.id)).map((f) => (
                            <label key={f.id} className="check"><input type="checkbox" checked={sel.includes(f.id)} onChange={(e) => setScelti({ ...scelti, [a.id]: e.target.checked ? [...sel, f.id] : sel.filter((x) => x !== f.id) })} /><span>{f.nome} {f.cognome} ({f.eta})</span></label>
                          ))}
                          <div><button className="btn pieno" type="button" disabled={sel.length === 0} onClick={() => iscrivi(a)}>{a.piena ? "Mettimi in lista d'attesa" : "Iscrivi"}</button></div>
                        </div>
                      ) : mie.length === 0 ? <div style={{ marginTop: 10 }}><button className="btn pieno" type="button" onClick={() => iscrivi(a)}>{a.piena ? "Mettimi in lista d'attesa" : "Iscriviti"}</button></div> : null) : null}
                    </section>
                  );
                })}
              </div>
            )}
          </>
        )}
        <Piede />
      </main>
    </>
  );
}
