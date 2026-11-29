// `ColumnSchemaConfig` is augmented for the whole program, so this project is checked on its own.
import * as Schema from 'effect/Schema';
import { Expect } from 'type-tests/utils.ts';
import type { Equal } from 'type-tests/utils.ts';
import type { ColumnSchemasRequired } from '~/column-schema.ts';
import { int, mysqlTable, serial, taggedUnion, varchar } from '~/mysql-core/index.ts';
import { drizzle } from '~/mysql2/index.ts';
import { defineRelations } from '~/relations.ts';
import { eq } from '~/sql/expressions/index.ts';
import type { DrizzleTypeError } from '~/utils.ts';

declare module '~/column-schema.ts' {
	interface ColumnSchemaConfig {
		required: true;
	}
}

const UserId = Schema.Number.pipe(Schema.brand('UserId'));
const Email = Schema.String.pipe(Schema.brand('Email'));

const db = drizzle.mock();

Expect<Equal<ColumnSchemasRequired, true>>();

// A table without any Column Schema needs them too.
const plain = mysqlTable('plain_users', {
	id: serial().primaryKey(),
	email: varchar({ length: 100 }).notNull(),
	uploader: taggedUnion('kind', varchar({ length: 16 }), { staff: { staffId: int().notNull() }, system: {} }),
});
Expect<
	Equal<
		(typeof plain)['_']['columnsWithoutSchema'],
		DrizzleTypeError<
			| 'Column "id" of table "plain_users" has no Column Schema'
			| 'Column "email" of table "plain_users" has no Column Schema'
			| 'Column "uploader.staff.staffId" of table "plain_users" has no Column Schema'
		>
	>
>();
// @ts-expect-error - `id`, `email` and `uploader.staff.staffId` have no Column Schema
db.select().from(plain);
// @ts-expect-error - `id`, `email` and `uploader.staff.staffId` have no Column Schema
db.insert(plain).values({ email: 'a@x.io', uploader: { kind: 'system' } });
// @ts-expect-error - `id`, `email` and `uploader.staff.staffId` have no Column Schema
db.update(plain).set({ email: 'b@x.io' });
// @ts-expect-error - `id`, `email` and `uploader.staff.staffId` have no Column Schema
db.delete(plain);
// @ts-expect-error - a relational query reads only tables of its relations
defineRelations({ plain });
// @ts-expect-error - `email` has no Column Schema
eq(plain.email, 'a@x.io');

// A table with a Column Schema on every column reads and writes.
const users = mysqlTable('users', {
	id: serial().primaryKey().schema(UserId),
	email: varchar({ length: 100 }).notNull().schema(Email),
	uploader: taggedUnion('kind', varchar({ length: 16 }), {
		staff: { staffId: int().notNull().schema(UserId) },
		system: {},
	}),
});
declare const email: typeof Email.Type;
db.select().from(users).where(eq(users.email, email));
db.insert(users).values({ email, uploader: { kind: 'system' } });
db.update(users).set({ email });
db.delete(users);
defineRelations({ users });
