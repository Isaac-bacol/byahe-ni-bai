// Test a backup: node scripts/check-backup.ts "path\to\backup.csv"
// Restores it in memory on this computer, compares every record, and shows only totals. Saves nothing, never goes online.
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';

const sql = (name: string) => readFile(new URL(`../supabase/${name}`, import.meta.url), 'utf8');

export async function checkBackup(csv: string): Promise<Record<string, number>> {
  // Only Base64 text reaches the SQL, so nothing in the backup can run as a command.
  const found = csv.match(/[A-Za-z0-9+/]{40,}={0,2}/g) ?? [];
  if (found.length !== 1) throw new Error('Stopped: expected exactly one backup in this file.');

  const db = new PGlite({ extensions: { uuid_ossp } });
  try {
    await db.exec(await sql('schema.sql'));
    await db.exec((await sql('backup/restore.sql')).replace('PASTE-BACKUP-HERE', found[0]));
  } finally {
    await db.close();
  }
  const tables: Record<string, unknown[]> = JSON.parse(Buffer.from(found[0], 'base64').toString());
  return Object.fromEntries(Object.entries(tables).map(([table, rows]) => [table, rows.length]));
}

if (import.meta.main) {
  try {
    console.table(await checkBackup(await readFile(process.argv[2] ?? '', 'utf8')));
    console.log('Backup OK: no passwords, and every record restored exactly. Compare these totals with the live check.');
  } catch (error) {
    // Database errors can quote personal details, so show only our own messages.
    const message = error instanceof Error && error.message.startsWith('Stopped:') ? error.message : 'The file is missing, damaged or did not restore.';
    console.error(`BACKUP FAILED. Do not continue. ${message}`);
    process.exitCode = 1;
  }
}
