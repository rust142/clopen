import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import type { DatabaseConnection } from '$shared/types/database/connection';
import { MigrationRunner, type Migration } from '../utils/migration-runner';
import { up as createNotesTables } from './071_create_notes_tables';
import { description as notesDescription, down as downNotesAsTasks, up as upNotesAsTasks } from './101_notes_as_tasks';
import { description, down, up } from './102_create_chat_saved_drafts';

function freshDb(): Database {
	const db = new Database(':memory:');
	db.exec('PRAGMA foreign_keys = ON; CREATE TABLE projects (id TEXT PRIMARY KEY); CREATE TABLE chat_sessions (id TEXT PRIMARY KEY)');
	createNotesTables(db as unknown as DatabaseConnection);
	return db;
}

function runner(db: Database, migrations: Migration[]): MigrationRunner {
	const migrationRunner = new MigrationRunner(db as unknown as DatabaseConnection);
	for (const migration of migrations) migrationRunner.addMigration(migration);
	return migrationRunner;
}

describe('102 saved drafts and note-task schema reconciliation', () => {
	test('repairs a database that recorded saved drafts as migration 101', async () => {
		const db = freshDb();
		const legacyDraftMigration: Migration = {
			id: '101',
			description: 'Store named chat drafts per session',
			up: (connection) => connection.exec(`
				CREATE TABLE chat_saved_drafts (
					id TEXT PRIMARY KEY,
					session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
					title TEXT NOT NULL,
					text TEXT NOT NULL,
					attachments TEXT NOT NULL DEFAULT '[]',
					position INTEGER NOT NULL DEFAULT 0,
					created_at TEXT NOT NULL,
					updated_at TEXT NOT NULL
				)
			`),
			down: () => {}
		};
		await runner(db, [legacyDraftMigration]).runMigrations();
		db.prepare('INSERT INTO chat_sessions (id) VALUES (?)').run('session-1');
		db.prepare(`INSERT INTO chat_saved_drafts (id, session_id, title, text, created_at, updated_at)
			VALUES ('draft-1', 'session-1', 'Saved', 'body', 'now', 'now')`).run();

		await runner(db, [
			{ id: '101', description: notesDescription, up: upNotesAsTasks, down: downNotesAsTasks },
			{ id: '102', description, up, down }
		]).runMigrations();

		const noteColumns = new Set((db.prepare('PRAGMA table_info(notes)').all() as { name: string }[]).map((column) => column.name));
		expect(noteColumns.has('column_id')).toBe(true);
		expect(noteColumns.has('position')).toBe(true);
		expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'note_columns'").get()).toBeDefined();
		expect((db.prepare('SELECT title FROM chat_saved_drafts WHERE id = ?').get('draft-1') as { title: string }).title).toBe('Saved');
	});

	test('does not rewrite note ordering when migration 101 already ran', () => {
		const db = freshDb();
		db.exec(`
			INSERT INTO projects VALUES ('p1');
			INSERT INTO note_collections (id, name, scope, project_id, created_at, updated_at)
			VALUES ('c1', 'Todo', 'project', 'p1', 'now', 'now');
			INSERT INTO notes (id, collection_id, content, created_at, updated_at)
			VALUES ('n1', 'c1', '', 'now', 'now');
		`);
		upNotesAsTasks(db as unknown as DatabaseConnection);
		db.prepare('UPDATE notes SET position = 42 WHERE id = ?').run('n1');

		up(db as unknown as DatabaseConnection);

		expect((db.prepare('SELECT position FROM notes WHERE id = ?').get('n1') as { position: number }).position).toBe(42);
		expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chat_saved_drafts'").get()).toBeDefined();
	});
});
