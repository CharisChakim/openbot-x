import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it } from "vitest";
import { LATEST_SCHEMA_VERSION, migrateOpenBotDatabase, NewerDatabaseError } from "./openbot-database-schema";

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});
function previous() {
  const db = new DatabaseSync(":memory:");
  databases.push(db);
  db.exec("PRAGMA foreign_keys=ON");
  migrateOpenBotDatabase(db, { throughVersion: 91 });
  db.prepare("INSERT INTO projection_threads VALUES (?, ?, ?, NULL, ?, ?, 1)").run(
    "project-thread",
    "studio",
    "Saved draft",
    "2026-11-01",
    "2026-11-01",
  );
  return db;
}
it("rolls back the Studio tables with the marker and preserves existing threads through retry and restart", () => {
  const db = previous();
  const threads = () => db.prepare("SELECT * FROM projection_threads").all();
  const before = threads();
  db.exec(
    "CREATE TEMP TRIGGER fail_project BEFORE INSERT ON schema_migrations WHEN new.version=92 BEGIN SELECT RAISE(ABORT,'fixture'); END",
  );
  expect(() => migrateOpenBotDatabase(db)).toThrow("migration to version 92 failed");
  expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'studio_project%'").all()).toEqual([]);
  expect(db.prepare("SELECT version FROM schema_migrations WHERE version=92").all()).toEqual([]);
  expect(threads()).toEqual(before);
  db.exec("DROP TRIGGER fail_project");
  migrateOpenBotDatabase(db);
  expect(() => db.exec("INSERT INTO studio_project_versions VALUES ('missing',1,'member',0,'{}')")).toThrow();
  db.exec("INSERT INTO studio_projects VALUES ('studio','member',1,'{}',NULL,0)");
  migrateOpenBotDatabase(db);
  expect(db.prepare("SELECT agent_id FROM studio_projects").all()).toEqual([{ agent_id: "studio" }]);
  expect(threads()).toEqual(before);
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
});
it("refuses a newer database and an incomplete migration history", () => {
  const db = previous();
  db.prepare("INSERT INTO schema_migrations VALUES (?, 'fixture')").run(LATEST_SCHEMA_VERSION + 1);
  expect(() => migrateOpenBotDatabase(db)).toThrow(NewerDatabaseError);
  const missing = previous();
  missing.exec("DELETE FROM schema_migrations WHERE version=90");
  expect(() => migrateOpenBotDatabase(missing)).toThrow("missing version 90");
});
