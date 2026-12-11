/// <reference path="../pb_data/types.d.ts" />
// Nido By Night e Attività per i genitori.
// - "attivita": una riga per ogni serata o attività, inserita dalla Segreteria (data, orario, luogo, posti...).
// - "iscrizioni": chi si è iscritto (un/a bambino/a per il Nido By Night, il genitore per le attività dei genitori).
// Entrambe PRIVATE (regole = null): il browser passa solo dalle rotte /api/nido/* che applicano le regole.
migrate((app) => {
  const auto = [
    { type: "autodate", name: "created", onCreate: true, onUpdate: false },
    { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
  ];
  const users = app.findCollectionByNameOrId("users");
  const figli = app.findCollectionByNameOrId("figli");

  const attivita = new Collection({
    type: "base",
    name: "attivita",
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { type: "select", name: "tipo", required: true, maxSelect: 1, values: ["night", "genitori"] },
      { type: "text", name: "titolo", max: 150 },
      { type: "text", name: "descrizione", max: 1500 },
      { type: "text", name: "data", required: true, pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      { type: "text", name: "inizio", max: 5 },
      { type: "text", name: "fine", max: 5 },
      { type: "text", name: "luogo", max: 200 },
      { type: "number", name: "posti", min: 0, onlyInt: true },        // 0 = senza limite di posti
      { type: "number", name: "ore_annullo", min: 0, onlyInt: true },  // 0 = si può annullare fino all'inizio
      { type: "select", name: "eta_regola", maxSelect: 1, values: ["spazio_gioco", "libera"] },
      { type: "bool", name: "annullata" },
      ...auto,
    ],
    indexes: ["CREATE INDEX idx_attivita_data ON attivita (tipo, data)"],
  });
  app.save(attivita);

  const iscrizioni = new Collection({
    type: "base",
    name: "iscrizioni",
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { type: "relation", name: "attivita", required: true, collectionId: attivita.id, maxSelect: 1, cascadeDelete: true },
      { type: "relation", name: "famiglia", required: true, collectionId: users.id, maxSelect: 1, cascadeDelete: true },
      { type: "relation", name: "figlio", collectionId: figli.id, maxSelect: 1, cascadeDelete: true },
      { type: "select", name: "stato", required: true, maxSelect: 1, values: ["prenotata", "attesa", "annullata"] },
      ...auto,
    ],
    indexes: [
      "CREATE INDEX idx_iscr_attivita ON iscrizioni (attivita, stato)",
      "CREATE INDEX idx_iscr_famiglia ON iscrizioni (famiglia, stato)",
    ],
  });
  app.save(iscrizioni);
}, (app) => {
  app.delete(app.findCollectionByNameOrId("iscrizioni"));
  app.delete(app.findCollectionByNameOrId("attivita"));
});
