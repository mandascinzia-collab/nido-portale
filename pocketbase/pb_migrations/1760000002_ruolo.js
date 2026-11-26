/// <reference path="../pb_data/types.d.ts" />
// Ruoli: famiglia / educatrice / segreteria. Sostituisce la vecchia spunta "staff":
// chi era staff diventa "segreteria", tutti gli altri "famiglia".
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  users.fields.add(new SelectField({ name: "ruolo", maxSelect: 1, values: ["famiglia", "educatrice", "segreteria"] }));
  app.save(users);
  for (const u of app.findAllRecords("users")) {
    u.set("ruolo", u.getBool("staff") ? "segreteria" : "famiglia");
    app.saveNoValidate(u);
  }
  const u2 = app.findCollectionByNameOrId("users");
  u2.fields.removeByName("staff");
  app.save(u2);
}, (app) => {
  const users = app.findCollectionByNameOrId("users");
  users.fields.add(new BoolField({ name: "staff" }));
  app.save(users);
  for (const u of app.findAllRecords("users")) {
    u.set("staff", u.getString("ruolo") !== "famiglia" && u.getString("ruolo") !== "");
    app.saveNoValidate(u);
  }
  const u2 = app.findCollectionByNameOrId("users");
  u2.fields.removeByName("ruolo");
  app.save(u2);
});
