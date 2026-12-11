import type { Cfg, Fase } from "./regole.generated.js";

export interface CfgServer extends Cfg { aperte: boolean }
export interface Figlio { id: string; nome: string; cognome: string; nascita: string; eta: string; dal: string; fino: string }
export interface Utente { id: string; email: string; nome: string; cognome: string; telefono: string; stato: "in_attesa" | "approvato" | "rifiutato"; staff: boolean; ruolo?: "famiglia" | "educatrice" | "segreteria" }
export interface Me { utente: Utente; figli: Figlio[]; config: CfgServer; oggi: string }
export interface GiornoFiglio { id: string; stato: "prenotata" | "attesa" | null; pid: string | null; altro?: boolean }
export interface Giorno {
  data: string; tipo: "settimana" | "sabato"; nome: string; inizio: string; fine: string; fase: Fase; apreIl: string | null;
  chiusa: boolean; nota: string; posti: number; occupati: number; attesa: number; eliminabile: boolean; orarioModificato?: boolean; figli: GiornoFiglio[];
}
export interface Calendario { oggi: string; ultimoPrenotabile: string; config: CfgServer; approvato: boolean; giorni: Giorno[]; impegni: Record<string, string[]> }
export interface Esito { data: string; figlio: string; esito: string; motivo: string | null; dal?: string | null }

export interface AttivitaPub {
  id: string; tipo: "night" | "genitori"; titolo: string; descrizione: string; data: string; inizio: string; fine: string; luogo: string;
  posti: number; oreAnnullo: number; etaRegola: "spazio_gioco" | "libera"; occupati: number; attesa: number; piena: boolean; iniziata: boolean; passata: boolean;
  mie?: { id: string; figlio: string; stato: "prenotata" | "attesa" }[];
}
export interface MiaIscrizione { id: string; tipo: "night" | "genitori" | "gioco"; titolo: string; data: string; inizio: string; fine: string; luogo: string; chi: string; stato: string }
