import type { OpenBotMigration } from "./migration";

export const migration: OpenBotMigration = {
  version: 92,
  name: "project-work",
  up: (db) =>
    db.exec(`
 CREATE TABLE studio_projects (
  agent_id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  draft_json TEXT NOT NULL CHECK(json_valid(draft_json)),
  workspace TEXT,
  active INTEGER NOT NULL
 );
 CREATE TABLE studio_project_versions (
  agent_id TEXT NOT NULL REFERENCES studio_projects(agent_id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  actor_id TEXT NOT NULL,
  approved_at INTEGER NOT NULL,
  prd_json TEXT NOT NULL CHECK(json_valid(prd_json)),
  PRIMARY KEY(agent_id,version)
 );
 CREATE TABLE studio_mission_inputs (
  mission_id TEXT PRIMARY KEY NOT NULL,
  agent_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  items_json TEXT NOT NULL CHECK(json_valid(items_json)),
  FOREIGN KEY(agent_id,version) REFERENCES studio_project_versions(agent_id,version) ON DELETE CASCADE
 );
 CREATE TABLE studio_project_batches (
  agent_id TEXT PRIMARY KEY NOT NULL REFERENCES studio_projects(agent_id) ON DELETE CASCADE,
  input_digest TEXT NOT NULL,
  next_batch INTEGER NOT NULL,
  items_json TEXT NOT NULL CHECK(json_valid(items_json))
 );
 CREATE TABLE studio_project_events (
  agent_id TEXT NOT NULL REFERENCES studio_projects(agent_id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL,
  actor_id TEXT NOT NULL,
  request_id TEXT,
  request_digest TEXT,
  operation TEXT NOT NULL,
  recorded_at INTEGER NOT NULL,
  mission_json TEXT CHECK(json_valid(mission_json)),
  PRIMARY KEY(agent_id,sequence),
  UNIQUE(agent_id,actor_id,request_id)
 );
 `),
};
