import { createPool, type Pool } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { int, json, mysqlTable, serial } from '~/mysql-core';
import { drizzle } from '~/mysql2';
import { defineRelations } from '~/relations';
import { sql } from '~/sql';

// The database tests run against a real MySQL server: set MYSQL_CONNECTION_STRING, for example
// `mysql://root:mysql@127.0.0.1:33306/drizzle` for `docker run -e MYSQL_ROOT_PASSWORD=mysql -e MYSQL_DATABASE=drizzle -p 33306:3306 mysql:8`.
const connectionString = process.env['MYSQL_CONNECTION_STRING'];

const owners = mysqlTable('type_cast_owners', { id: serial().primaryKey(), sample: json() });
const documents = mysqlTable('type_cast_documents', { id: serial().primaryKey(), sample: json(), ownerId: int() });
const relations = defineRelations({ owners, documents }, (r) => ({
	documents: { owner: r.one.owners({ from: r.documents.ownerId, to: r.owners.id }) },
	owners: { documents: r.many.documents() },
}));

describe.skipIf(!connectionString)('the mysql2 typeCast against MySQL', () => {
	let pool: Pool;
	const connect = (client: Pool) => drizzle({ client, relations });
	let db: ReturnType<typeof connect>;

	beforeAll(async () => {
		pool = createPool({ uri: connectionString! });
		db = connect(pool);
		await db.execute(sql`drop table if exists type_cast_owners`);
		await db.execute(sql`drop table if exists type_cast_documents`);
		await db.execute(sql`create table type_cast_owners (id serial primary key, sample json)`);
		await db.execute(sql`create table type_cast_documents (id serial primary key, sample json, ownerId int)`);
		await db.insert(owners).values({ sample: { name: 'Zoë' } });
		await db.insert(documents).values([
			{ sample: { title: 'Über' }, ownerId: 1 },
			{ sample: null, ownerId: null },
		]);
	});

	afterAll(async () => {
		await db.execute(sql`drop table if exists type_cast_owners`);
		await db.execute(sql`drop table if exists type_cast_documents`);
		await pool.end();
	});

	// MySQL sends a relation's `json_object(...)` in the connection's charset, not as BINARY like a JSON
	// column. mysql2 warns whenever the encoding asked for is the field's own, so asking for "utf8" warned.
	test('a relational read with `with` reads its JSON without a warning from mysql2', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			expect(await db.query.documents.findMany({ with: { owner: true }, orderBy: { id: 'asc' } })).toEqual([
				{ id: 1, sample: { title: 'Über' }, ownerId: 1, owner: { id: 1, sample: { name: 'Zoë' } } },
				{ id: 2, sample: null, ownerId: null, owner: null },
			]);
			expect(await db.query.owners.findMany({ with: { documents: { orderBy: { id: 'asc' } } } })).toEqual([
				{ id: 1, sample: { name: 'Zoë' }, documents: [{ id: 1, sample: { title: 'Über' }, ownerId: 1 }] },
			]);
			expect(warn).not.toHaveBeenCalled();
		} finally {
			warn.mockRestore();
		}
	});
});
