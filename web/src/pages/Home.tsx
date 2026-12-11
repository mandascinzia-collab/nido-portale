import { useEffect, useState } from "react";
import { api } from "../api";
import type { MiaIscrizione, Me } from "../types";
import { fmtGiorno, fmtMaiusc } from "../date";
import { IcoCalendario, IcoFreccia, IcoPersone, IcoOrologio, Intestazione, Piede } from "../ui";

export default function Home({ me, esci }: { me: Me; esci: () => void }) {
  const [mie, setMie] = useState<MiaIscrizione[] | null>(null);
  useEffect(() => { api.get<{ iscrizioni: MiaIscrizione[] }>("/api/nido/mie-iscrizioni").then((r) => setMie(r.iscrizioni)).catch(() => setMie([])); }, []);
  const carte = [
    { href: "#/regole", titolo: "Spazio Gioco", testo: "Prenota le giornate per bambini e bambine da 18 mesi a 6 anni.", ico: <IcoCalendario s={30} /> },
    { href: "#/night", titolo: "Nido By Night", testo: "Le serate del venerdì, dalle 19:00 alle 22:00, per bambini e bambine.", ico: <IcoOrologio s={30} /> },
    { href: "#/genitori", titolo: "Attività per i genitori", testo: "Incontri e laboratori dedicati a mamme e papà.", ico: <IcoPersone s={30} /> },
  ];
  return (
    <>
      <Intestazione sotto="Nido di Quartu Sant'Elena">
        <span className="piccolo">{me.utente.nome} {me.utente.cognome}</span>
        <button className="linkbtn" type="button" onClick={esci}>Esci</button>
      </Intestazione>
      <main className="wrap">
        <section className="intro">
          <h1 className="gr">Ciao {me.utente.nome}, cosa vuoi prenotare?</h1>
        </section>
        <div className="stack" style={{ marginTop: 16 }}>
          {carte.map((c) => (
            <a key={c.href} href={c.href} className="btn largo" style={{ justifyContent: "space-between", textAlign: "left", padding: "18px 22px", height: "auto" }}>
              <span style={{ display: "flex", gap: 16, alignItems: "center" }}>{c.ico}<span><b>{c.titolo}</b><br /><span style={{ fontWeight: 500, fontSize: 16 }}>{c.testo}</span></span></span>
              <IcoFreccia />
            </a>
          ))}
        </div>
        <section style={{ marginTop: 28 }}>
          <h2>Le tue iscrizioni</h2>
          {mie === null ? <p className="piccolo">Un momento…</p> : mie.length === 0 ? <p className="piccolo">Non hai ancora nessuna iscrizione in programma.</p> : (
            <div className="stack" style={{ gap: 8, marginTop: 8 }}>
              {mie.map((m) => (
                <div key={m.tipo + m.id} className="fam" style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                  <span><b>{m.titolo}</b> · {fmtMaiusc(fmtGiorno(m.data))}{m.inizio ? ", " + m.inizio + (m.fine ? "–" + m.fine : "") : ""}{m.chi ? " · " + m.chi : ""}</span>
                  <span className={"badge " + (m.stato === "attesa" ? "coda" : "")}>{m.stato === "attesa" ? "In lista d'attesa" : "Iscritto/a"}</span>
                </div>
              ))}
            </div>
          )}
        </section>
        <Piede />
      </main>
    </>
  );
}
