import type { DatabaseConnection } from '$shared/types/database/connection';
import { debug } from '$shared/utils/logger';
import { up as upNotesAsTasks } from './101_notes_as_tasks';

export const description = 'Create saved chat drafts and reconcile notes task schema';

const NOTE_TASK_COLUMNS = ['status', 'column_id', 'priority', 'due_date', 'completed_at', 'pinned', 'position'];

function tableExists(db: DatabaseConnection, table: string): boolean {
	return Boolean(
		db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
	);
}

function columnsOf(db: DatabaseConnection, table: string): Set<string> {
	return new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((column) => column.name));
}

function hasNotesTaskSchema(db: DatabaseConnection): boolean {
	const notes = columnsOf(db, 'notes');
	const collections = columnsOf(db, 'note_collections');
	return tableExists(db, 'note_columns') &&
		tableExists(db, 'note_chats') &&
		NOTE_TASK_COLUMNS.every((column) => notes.has(column)) &&
		collections.has('position');
}

function hasAnyNotesTaskSchema(db: DatabaseConnection): boolean {
	const notes = columnsOf(db, 'notes');
	const collections = columnsOf(db, 'note_collections');
	return tableExists(db, 'note_columns') ||
		tableExists(db, 'note_chats') ||
		NOTE_TASK_COLUMNS.some((column) => notes.has(column)) ||
		collections.has('position');
}

export const up = (db: DatabaseConnection): void => {
	debug.log('migration', 'Creating saved chat drafts and reconciling note task schema...');

	// Both branches used migration ID 101. Some databases may therefore have the
	// saved-drafts table recorded as 101 while lacking the note-task schema.
	if (!hasNotesTaskSchema(db)) {
		if (hasAnyNotesTaskSchema(db)) {
			throw new Error('Cannot reconcile a partial notes task schema safely.');
		}
		upNotesAsTasks(db);
	}

	db.exec(`
		CREATE TABLE IF NOT EXISTS chat_saved_drafts (
			id          TEXT PRIMARY KEY,
			session_id  TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
			title       TEXT NOT NULL,
			text        TEXT NOT NULL,
			attachments TEXT NOT NULL DEFAULT '[]',
			position    INTEGER NOT NULL DEFAULT 0,
			created_at  TEXT NOT NULL,
			updated_at  TEXT NOT NULL
		)
	`);
	db.exec('CREATE INDEX IF NOT EXISTS idx_chat_saved_drafts_session ON chat_saved_drafts(session_id, position)');
};

// This compatibility migration may be reconciling either branch's former 101.
// Rolling it back could delete drafts or note data that predated ID 102.
export const down = (_db: DatabaseConnection): void => {
	debug.log('migration', 'Leaving reconciled saved drafts and notes task schema in place...');
};
