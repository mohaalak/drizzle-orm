---
name: drizzle-embedded
description: Grouped columns in Drizzle tables via `embed()` and `taggedUnion()` (our drizzle-orm fork). Load when a schema uses or should use either — value objects like an address, or a polymorphic reference like "uploaded by staff OR parent OR system" — and when writing queries, inserts, updates, relational queries, validators (zod etc.) or drizzle-seed code against such a table.
---

# embed() and taggedUnion()

Both come from our fork of drizzle-orm (installed as `drizzle-orm`), exported from every dialect core: `drizzle-orm/pg-core`, `mysql-core`, `sqlite-core`, `singlestore-core`, `mssql-core`, `cockroach-core`. Upstream drizzle does not have them; code using them only runs against the fork.

The one idea behind both: **columns stay flat in the database; TypeScript sees a nested object.** Every read, write, filter and reference uses the nested shape.

## embed(): a group of columns

```ts
import { embed, integer, pgTable, serial, text } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
	id: serial().primaryKey(),
	address: embed({
		street: text(),
		city: text().notNull(),
		geo: embed({ lat: integer(), lng: integer() }), // groups nest
	}),
	billing: embed({ zip: text('billing_zip_code') }, { prefix: 'bill_' }),
});
// columns: id, address_street, address_city, address_geo_lat, address_geo_lng, billing_zip_code
```

- **Naming**: a column's DB name is the group's prefix + its key. The prefix defaults to `<groupKey>_`; `{ prefix: '' }` drops it. A column given an explicit name (`text('billing_zip_code')`) keeps that name exactly. Table casing (`snakeCase.table`, `casing: 'snake_case'`) applies to the prefixed name: `homeAddress.zipCode` → `home_address_zip_code`. Without casing it is `homeAddress_zipCode`, which Postgres needs quoted — prefer snake_case casing.
  - A `prefix` is concatenated as written, and casing finds word boundaries only at `_` or a capital letter: `{ prefix: 'llmAspectOpinion' }` + `count` → `llmAspectOpinioncount`, under any casing. For camelCase columns (`llmAspectOpinionCount`, what TypeORM embeddeds produce) keep the default prefix and use `camelCase.table` (from `drizzle-orm/<dialect>-core`).
- **Referencing**: `users.address.city` and `users.address.geo.lat` are ordinary columns: use them in `eq()`, `orderBy`, indexes (`index().on(t.address.city)`), joins, aliases.
- **Reading**: `select()` returns `{ address: { street, city, geo: { lat, lng } } }`. A group whose columns are all NULL reads as an object of nulls, not `null`. A left-joined table with no match reads as `null` as a whole. Partial selects take a whole group (`{ address: users.address }`) or one column (`{ lat: users.address.geo.lat }`).
- **Inserting**: pass nested values. A group is required when any column in it is required; a group whose columns are all optional may be left out.
- **Updating**: a nested `set` writes only the columns given — `set({ address: { city: 'Rome' } })` leaves `street` alone. `null` clears every column in a group: `set({ billing: null, address: { geo: null } })`.
- **Returning**: `returning()` on insert, update and delete takes whole groups or single columns, like `select`.
- **Insert column lists** may name a group: `db.insert(users, 'name', 'address')` covers every `address.*` column. Dotted keys (`'address.city'`) also work. Naming a group and a column inside it is an error.
- **`insert().select()`** takes nested selections: `qb.select({ name: src.name, address: { city: src.city } })`.
- **Relational queries** (`db.query.*`) take groups nested in `columns`, `where` and `orderBy`:

  ```ts
  db.query.users.findMany({
  	columns: { id: true, address: { city: true, geo: { lat: true } } }, // or { address: true } / { address: false }
  	where: { address: { city: 'Berlin', geo: { lat: { gt: 1 } } } },
  	orderBy: { address: { geo: { lat: 'desc' } } },
  });
  ```

  A relation cannot have the same name as a group of its table — `defineRelations` throws.

## taggedUnion(): one of several variants

Use it for a column group that holds exactly one of several shapes, chosen by a tag column — the classic polymorphic reference.

```ts
import { integer, pgTable, serial, taggedUnion, text } from 'drizzle-orm/pg-core';

export const files = pgTable('files', {
	id: serial().primaryKey(),
	uploader: taggedUnion('kind', text(), {
		staff: { staffId: integer().notNull(), note: text() },
		parent: { parentId: integer().notNull() },
		system: {}, // a variant may have no columns
	}),
});
// columns: uploader_kind (NOT NULL), uploader_staffId, uploader_note, uploader_parentId (all nullable)
```

Signature: `taggedUnion(tagKey, tagColumnBuilder, variants, config?)`; `config` is the same `{ prefix }` as `embed()`.

- **Type**: `files.$inferSelect['uploader']` is a discriminated union — `{ kind: 'staff'; staffId: number; note: string | null } | { kind: 'parent'; parentId: number } | { kind: 'system' }`. Narrow on the tag: `if (row.uploader.kind === 'staff') row.uploader.staffId // number`.
- **Naming**: variant columns take the union's prefix **without** the variant name: `uploader_staffId`, not `uploader_staff_staffId`. Two columns whose names collide must be given explicit names.
- **Storage**: the tag column is always `NOT NULL`. Every variant column is nullable in the database, because other variants' rows leave it empty. The `.notNull()` you write on a variant column holds only in TypeScript and at runtime write time. **The database does not enforce it**; add a `CHECK` constraint yourself if you need that guarantee.
- **Shared columns**: variants declaring a column under the same key share one DB column, referenced on the union itself (`owners.owner.campusId`, not `owners.owner.campus.campusId`). It is `NOT NULL` only when every variant declares it `.notNull()`. Its declarations must agree on type and name, or table definition throws.
- **Nesting**: a variant may contain `embed()` groups and further `taggedUnion()`s; an `embed()` may contain a union.
- **Referencing**: `files.uploader.kind` (tag, typed as the variant names), `files.uploader.staff.staffId` (variant column), `files.uploader.campusId` (shared column).
- **Writing**: always pass the tag. Writing a variant sets the tag, writes the given columns, and clears every column of the other variants (and shared columns the variant doesn't declare). An unknown tag throws. A union cannot be set to `null`.
- **Switching variants in an update**: `set({ uploader: { kind: 'parent', parentId: 1 } })` clears the staff columns. The update type does not force the new variant's required columns — when the row changes variant, pass every required column of the new variant, or it reads back with `null` where the type promises a value.
- **Reading a variant column alone**: outside the whole union, a variant's columns read as stored, so `select({ staffId: files.uploader.staff.staffId })` is `number | null`.
- **Relational queries**: `where`, `columns` and `orderBy` follow the column map, not the folded row: the tag and shared columns sit on the union, a variant's own columns under its variant — `where: { uploader: { kind: 'staff', staff: { staffId: 7 } } }`, not `{ uploader: { staffId: 7 } }` (that throws `Unknown relational filter field`). Unions come back folded in rows and loaded relations.
  - A `where` that pins the tag narrows the result type to that variant, so you don't need to check `kind` again. Pinning means a value, `{ eq }`, or `{ in: [...] }` (which narrows to the listed variants). For example, `findFirst({ where: { uploader: { kind: 'staff' } } })` returns `uploader: { kind: 'staff'; staffId: number; note: string | null }`. This also applies to unions nested in a variant (`where: { uploader: { kind: 'parent', parent: { via: { channel: 'app' } } } }`) and to a relation's `where` inside `with`. `ne`, `OR`/`AND`/`NOT`, and filters on variant columns leave the union whole.
- **Restrictions**: a variant cannot be named after the tag key, cannot contain a column with the tag key, and a variant column cannot be a primary key.

## Column Schemas and domain writes

A column or a group can carry a **Column Schema**: an Effect Schema from what the driver reads for it to its domain value. Give it with `.schema(S)` where the table defines the column or group:

```ts
const users = mysqlTable('users', {
	id: serial().primaryKey().schema(UserId),
	balance: int().schema(Cents), // nullable: the schema describes the non-null value
	address: embed({
		city: varchar({ length: 100 }).notNull().schema(City),
		geo: embed({ lat: int().notNull(), lng: int().notNull() }).schema(GeoLocation), // decodes from { lat, lng }
	}),
	uploader: taggedUnion('kind', varchar({ length: 16 }), { staff: { staffId: int().notNull().schema(UserId) }, system: {} })
		.schema(Uploader), // decodes from the union of its variant records
});
```

- **Every column needs one.** Once a table gives a Column Schema to any column or group, every column of it needs one, groups included; a `taggedUnion()`'s tag column is exempt. Until then the table cannot be read or written: `db.select().from(t)`, joins, `db.insert` / `update` / `delete`, `defineRelations({ t })` fail to compile with `Column "note" of table "t" has no Column Schema`, and so does a `where` value for such a column (`eq(t.note, 'x')`). A table with no Column Schema at all is Drizzle's own. To require them on every table, augment `ColumnSchemaConfig` once: `declare module 'drizzle-orm/column-schema' { interface ColumnSchemaConfig { required: true } }`. A column's `S['Encoded']` must be assignable to the column's data type. A group's Column Schema decodes from the record its columns hold as the driver reads them.
- **Reading it back**: `getColumnSchema(users.id)`, `getColumnSchema(users.address.geo)` at runtime (from `drizzle-orm`); `ColumnSchemaOf<typeof users.id>` in types. Both work on the columns and groups of a builder selection object and on `relations.users.table`. `undefined` when there is none. A group's Column Schema sits on the built group under `ColumnSchemaKey` (not enumerable; selections ignore it). Group Column Schemas are typed on `mysqlTable` tables only so far; `.schema()` on columns works in every dialect.
- **Read types are domain types, reads never decode.** `db.select()`, joins, `db.query`, `$inferSelect` and `InferSelectModel` type a column with a Column Schema as `S['Type']` (`Option<S['Type']>` when nullable), and a group with one, selected whole, as its `S['Type']`. At runtime rows keep the driver's values: decoding them is the reader's job (`@pxp/db`'s `Db.read`). A group selected in part (`columns: { address: { city: true } }`) reads as its columns' domain values. An outer join adds `| null` as before.
- **Writes are domain values**, on every table with Column Schemas (there is no switch): inserts, updates and `where` values (`eq`, `inArray`, … and relational `where`) take each Column Schema's domain value. A nullable column takes `Option<A>` on writes (`Option.none()` writes `NULL`) and `A` in `where`; test for null with `isNull` / `isNotNull`. A NOT NULL column's `null` goes through its Column Schema, so a JSON column whose schema admits JSON `null` writes JSON `null` (`Option.some(null)` on a nullable one). A group with a Column Schema takes its domain value whole, in inserts and updates. Values are encoded with `Schema.encodeSync` in the column's driver mapping; a failed encode throws. `$inferInsert` equals `InferInsertModel<typeof table>`. A `$defaultFn` / `$onUpdate` value goes through the same encoding, so it must return the domain value.
- **`isNotNull` narrowing**: a relational `where` with `{ col: { isNotNull: true } }` (top level or inside a group, not under `AND`/`OR`/`NOT`) reads that field as `A` rather than `Option<A>` (or drops `null` on a table without Column Schemas), next to the tag narrowing. A group with its own Column Schema keeps its domain type: neither narrowing applies inside it. To narrow a row computed elsewhere (as `@pxp/db` does), every dialect core (`drizzle-orm/mysql-core`, …) exports the helpers: `NarrowRowByFilter<TRow, TColumns, TWhere>` (applies both narrowings), `NotNullFilterKeys<TWhere>`, `FilteredUnionTags<TTagFilter>` and `HasNotNullFilter<TWhere>`.

## Migrations

drizzle-kit is the stock upstream package; it reads the table's flat columns, so `generate` and `push` see `address_city`, `uploader_kind`, etc. as plain columns. After changing a grouped schema, read the generated SQL before applying it. `drizzle-kit pull` never produces `embed()` or `taggedUnion()` — regroup pulled columns by hand.

To adopt drizzle on a database whose schema already exists (for example one migrated by another ORM), baseline it: write the schema, run `drizzle-kit generate` into an empty migrations folder, then run `migrate(db, { migrationsFolder, init: true })` once against each existing database. `init` records that one migration as applied without running it. It writes nothing and returns `{ exitCode: 'databaseMigrations' }` when the database already has drizzle migrations recorded, or `{ exitCode: 'localMigrations' }` when the folder holds more than one migration. Fresh databases run the baseline normally with a plain `migrate()`. `init` is public only in our fork; upstream marks it `@internal`.

## Installing and releasing the fork

Apps install the fork from npm under an alias, so imports stay `drizzle-orm`:

```jsonc
// package.json
"drizzle-orm": "npm:@pressnxpress/drizzle-orm@1.0.0-rc.5.pxp.5"
```

The package is public on npmjs, so installs need no token or `.npmrc` entry. Releases are built and published by `.github/workflows/publish-npm.yaml` on `mohaalak/drizzle-orm`. It renames only the packed manifest; the source package stays `drizzle-orm`. Peer dependencies are kept and all optional, so install the driver (`mysql2`, `pg`…) and any validator library yourself.

Versions up to `1.0.0-rc.5.pxp.3` went to GitHub Packages as `@mohaalak/drizzle-orm` without peer dependencies; that registry is no longer published to.

To release after merging upstream into `feat/embedded-columns`:

1. Run `pnpm build:orm` and the fork's tests (`drizzle-orm/tests/*embed*`, `*tagged-union*`, `mysql-migrate-init`).
2. Pick the version `<upstream version>.pxp.<n>`. Examples: `1.0.0-rc.5.pxp.2` for a second fork release on rc.5, and `1.0.0-rc.6.pxp.1` after merging rc.6. Separate `pxp` with a dot, not a hyphen: `rc.5-pxp.1` sorts above every later upstream rc, and `rc.10-pxp.1` sorts below `rc.9-pxp.1`. Upstream's stable `1.0.0` needs `1.0.1-pxp.1`, because `1.0.0-pxp.1` sorts below `1.0.0` and fails drizzle-kit's `>=1.0.0` peer range.
3. Push the branch and tag:
   ```sh
   git push origin feat/embedded-columns
   git tag pxp-v1.0.0-rc.6.pxp.1 && git push origin pxp-v1.0.0-rc.6.pxp.1
   ```
   You can also run the workflow manually (Actions → "Publish to npm") with a `version` input.
   The workflow publishes through npm trusted publishing (no token) with provenance. npm takes up to ~15 minutes to process a release before `npm view` and installs see it.
4. Bump the alias version in apps. A version can't be republished; to redo a release, bump `<n>`.

## Validators and seeding

For `createSelectSchema` / `createInsertSchema` / `createUpdateSchema` (zod, valibot, typebox, arktype, effect-schema) and for `drizzle-seed` against these tables, read [tooling.md](tooling.md).
