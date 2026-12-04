import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import type { Equal } from 'type-tests/utils.ts';
import { Expect } from 'type-tests/utils.ts';
import { type ColumnSchemaOf, getColumnSchema } from '~/column-schema.ts';
import type { EffectMysql2Database } from '~/effect-mysql2/index.ts';
import type { FilteredUnionTags, NarrowRowByFilter, NotNullFilterKeys } from '~/mysql-core/index.ts';
import { alias, embed, int, json, mysqlTable, serial, taggedUnion, varchar } from '~/mysql-core/index.ts';
import { drizzle } from '~/mysql2/index.ts';
import { defineRelations } from '~/relations.ts';
import { eq, inArray, isNull } from '~/sql/expressions/index.ts';
import type { InferInsertModel, InferSelectModel } from '~/table.ts';
import type { DrizzleTypeError } from '~/utils.ts';
import { db } from './db.ts';

const UserId = Schema.Number.pipe(Schema.brand('UserId'));
const Email = Schema.String.pipe(Schema.brand('Email'));
const Cents = Schema.Number.pipe(Schema.brand('Cents'));
const Note = Schema.String.pipe(Schema.brand('Note'));
const City = Schema.String.pipe(Schema.brand('City'));
const Zip = Schema.String.pipe(Schema.brand('Zip'));
const Label = Schema.String.pipe(Schema.brand('Label'));
const Latitude = Schema.Number.pipe(Schema.brand('Latitude'));
const Longitude = Schema.Number.pipe(Schema.brand('Longitude'));
const Phone = Schema.String.pipe(Schema.brand('Phone'));
class GeoLocation {
	private readonly kind = 'geo';
	constructor(
		readonly lat: number,
		readonly lng: number,
	) {}
}
const Geo = Schema.declare((u): u is GeoLocation => u instanceof GeoLocation);
const Address = Schema.Struct({ city: Schema.String });
const Uploader = Schema.Struct({ kind: Schema.String });
// A JSON document that may be JSON `null`.
const Settings = Schema.NullOr(Schema.Struct({ theme: Schema.String }));

type UserId = typeof UserId.Type;
type Email = typeof Email.Type;
type Cents = typeof Cents.Type;
type Note = typeof Note.Type;
type City = typeof City.Type;
type Zip = typeof Zip.Type;
type Label = typeof Label.Type;
type Latitude = typeof Latitude.Type;
type Phone = typeof Phone.Type;
type Address = typeof Address.Type;
type Uploader = typeof Uploader.Type;
type Settings = typeof Settings.Type;
declare const userId: UserId;
declare const email: Email;
declare const cents: Cents;
declare const city: City;
declare const note: Note;

const users = mysqlTable('users_column_schema', {
	id: serial().primaryKey().schema(UserId),
	email: varchar({ length: 100 }).notNull().schema(Email),
	balance: int().schema(Cents),
	note: varchar({ length: 100 }).schema(Note),
});

const places = mysqlTable('places_column_schema', {
	id: serial().primaryKey().schema(UserId),
	address: embed({
		city: varchar({ length: 100 }).notNull().schema(City),
		geo: embed({ lat: int().schema(Latitude), lng: int().schema(Longitude) }).schema(Geo),
	}).schema(Address),
	uploader: taggedUnion('kind', varchar({ length: 16 }), {
		staff: { staffId: int().notNull().schema(UserId) },
		system: {},
	}).schema(Uploader),
	plain: embed({ label: varchar({ length: 100 }).schema(Label) }),
	contact: taggedUnion('channel', varchar({ length: 16 }), {
		email: { address: varchar({ length: 100 }).notNull().schema(Email) },
		phone: { number: varchar({ length: 20 }).notNull().schema(Phone) },
	}),
});

// A table without any Column Schema is Drizzle's own: driver types throughout.
const plainUsers = mysqlTable('users_column_schema', {
	id: serial().primaryKey(),
	email: varchar({ length: 100 }).notNull(),
	balance: int(),
	note: varchar({ length: 100 }),
});

type UserRow = { id: UserId; email: Email; balance: Option.Option<Cents>; note: Option.Option<Note> };
type ContactRow = { channel: 'email'; address: Email } | { channel: 'phone'; number: Phone };
type PlaceRow = {
	id: UserId;
	address: Address;
	uploader: Uploader;
	plain: { label: Option.Option<Label> };
	contact: ContactRow;
};

// ----------------------------------------------------------------------------- reading Column Schemas back

// A column's or a group's Column Schema is read from the table, in the type and at runtime.
Expect<Equal<ColumnSchemaOf<typeof users.id>, typeof UserId>>();
Expect<Equal<ColumnSchemaOf<typeof users.balance>, typeof Cents>>();
Expect<Equal<ColumnSchemaOf<typeof plainUsers.note>, undefined>>();
Expect<Equal<ReturnType<typeof getColumnSchema<typeof users.email>>, typeof Email>>();
Expect<Equal<ColumnSchemaOf<typeof places.address>, typeof Address>>();
Expect<Equal<ColumnSchemaOf<typeof places.address.geo>, typeof Geo>>();
Expect<Equal<ColumnSchemaOf<typeof places.uploader>, typeof Uploader>>();
Expect<Equal<ColumnSchemaOf<typeof places.plain>, undefined>>();
Expect<Equal<ColumnSchemaOf<typeof places.address.city>, typeof City>>();
Expect<Equal<ColumnSchemaOf<typeof places.address.geo.lat>, typeof Latitude>>();
Expect<Equal<ColumnSchemaOf<typeof places.uploader.staff.staffId>, typeof UserId>>();
Expect<Equal<ReturnType<typeof getColumnSchema<typeof places.address>>, typeof Address>>();

// A builder selection holds the table's columns and groups, so their Column Schemas are read from it.
const selection = { id: users.id, address: places.address, geo: places.address.geo };
Expect<Equal<ColumnSchemaOf<typeof selection.id>, typeof UserId>>();
Expect<Equal<ColumnSchemaOf<typeof selection.address>, typeof Address>>();
Expect<Equal<ColumnSchemaOf<typeof selection.geo>, typeof Geo>>();

{
	const relations = defineRelations({ places, users });
	Expect<Equal<ColumnSchemaOf<typeof relations.places.table.address>, typeof Address>>();
	Expect<Equal<ColumnSchemaOf<typeof relations.places.table.address.city>, typeof City>>();
	Expect<Equal<ColumnSchemaOf<typeof relations.users.table.id>, typeof UserId>>();
}

// The Column Schema's encoded side is what the column holds.
// @ts-expect-error - a string schema cannot describe an int column
int().schema(Email);

// ----------------------------------------------------------------------------- enforcement

const incomplete = mysqlTable('incomplete_column_schema', {
	id: serial().primaryKey().schema(UserId),
	note: varchar({ length: 100 }),
	address: embed({ city: varchar({ length: 100 }).notNull().schema(City), zip: varchar({ length: 10 }) }),
	// A `taggedUnion()`'s tag column needs none: its values are the variants' names.
	uploader: taggedUnion('kind', varchar({ length: 16 }), {
		staff: { staffId: int().notNull().schema(UserId) },
		system: {},
	}),
});

// A group's Column Schema makes its table take Column Schemas too.
const groupOnly = mysqlTable('group_only_column_schema', {
	id: serial().primaryKey(),
	geo: embed({ lat: int(), lng: int() }).schema(Geo),
});

// The table names each column without a Column Schema.
Expect<
	Equal<
		(typeof incomplete)['_']['columnsWithoutSchema'],
		DrizzleTypeError<
			| 'Column "note" of table "incomplete_column_schema" has no Column Schema'
			| 'Column "address.zip" of table "incomplete_column_schema" has no Column Schema'
		>
	>
>();
Expect<
	Equal<
		(typeof groupOnly)['_']['columnsWithoutSchema'],
		DrizzleTypeError<
			| 'Column "id" of table "group_only_column_schema" has no Column Schema'
			| 'Column "geo.lat" of table "group_only_column_schema" has no Column Schema'
			| 'Column "geo.lng" of table "group_only_column_schema" has no Column Schema'
		>
	>
>();

{
	// It cannot be read.
	// @ts-expect-error - `note` and `address.zip` have no Column Schema
	db.select().from(incomplete);
	// @ts-expect-error - `note` and `address.zip` have no Column Schema
	db.select({ id: incomplete.id }).from(incomplete);
	// @ts-expect-error - `note` and `address.zip` have no Column Schema
	db.select().from(users).leftJoin(incomplete, eq(users.id, incomplete.id));
	// @ts-expect-error - `note` and `address.zip` have no Column Schema
	db.select().from(users).innerJoin(incomplete, eq(users.id, incomplete.id));
	// @ts-expect-error - a relational query reads only tables of its relations
	defineRelations({ users, incomplete });
	// @ts-expect-error - `id`, `geo.lat` and `geo.lng` have no Column Schema
	db.select().from(groupOnly);
	// @ts-expect-error - an alias of the table has the same columns without a Column Schema
	db.select().from(alias(incomplete, 'incomplete_alias'));

	// It cannot be written.
	// @ts-expect-error - `note` and `address.zip` have no Column Schema
	db.insert(incomplete).values({ address: { city }, uploader: { kind: 'system' } });
	// @ts-expect-error - `note` and `address.zip` have no Column Schema
	db.update(incomplete).set({ id: userId });
	// @ts-expect-error - `note` and `address.zip` have no Column Schema
	db.delete(incomplete);
	db.transaction(async (tx) => {
		// @ts-expect-error - `note` and `address.zip` have no Column Schema
		await tx.insert(incomplete).values({ address: { city }, uploader: { kind: 'system' } });
	});

	// A `where` value cannot be given to a column without one.
	// @ts-expect-error - `note` has no Column Schema
	eq(incomplete.note, 'plain');
	// @ts-expect-error - `address.zip` has no Column Schema
	inArray(incomplete.address.zip, ['00100']);
	eq(incomplete.id, userId);

	// The Effect database checks the same.
	const effectDb = {} as EffectMysql2Database<Record<string, never>>;
	// @ts-expect-error - `note` and `address.zip` have no Column Schema
	effectDb.select().from(incomplete);
	// @ts-expect-error - `note` and `address.zip` have no Column Schema
	effectDb.insert(incomplete).values({ address: { city }, uploader: { kind: 'system' } });
	// @ts-expect-error - `note` and `address.zip` have no Column Schema
	effectDb.update(incomplete).set({ id: userId });
	// @ts-expect-error - `note` and `address.zip` have no Column Schema
	effectDb.delete(incomplete);
}

{
	// A table without any Column Schema reads and writes as Drizzle does.
	Expect<
		Equal<typeof plainUsers.$inferSelect, { id: number; email: string; balance: number | null; note: string | null }>
	>();
	db.select().from(plainUsers);
	db.insert(plainUsers).values({ email: 'a@x.io', balance: null });
	db.update(plainUsers).set({ note: null }).where(eq(plainUsers.id, 1));
	defineRelations({ plainUsers, users, places });
}

// ----------------------------------------------------------------------------- reads are domain values

Expect<Equal<typeof users.$inferSelect, UserRow>>();
Expect<Equal<InferSelectModel<typeof users>, UserRow>>();
Expect<Equal<typeof places.$inferSelect, PlaceRow>>();
Expect<Equal<InferSelectModel<typeof places>, PlaceRow>>();

{
	const rows = await db.select().from(users);
	Expect<Equal<typeof rows, UserRow[]>>();

	const placeRows = await db.select().from(places);
	Expect<Equal<typeof placeRows, PlaceRow[]>>();

	// A group with a Column Schema reads as its domain value, a group without one as its columns'.
	const picked = await db
		.select({
			id: places.id,
			address: places.address,
			geo: places.address.geo,
			city: places.address.city,
			uploader: places.uploader,
			plain: places.plain,
			contact: places.contact,
		})
		.from(places);
	Expect<
		Equal<
			typeof picked,
			{
				id: UserId;
				address: Address;
				geo: GeoLocation;
				city: City;
				uploader: Uploader;
				plain: { label: Option.Option<Label> };
				contact: ContactRow;
			}[]
		>
	>();

	// An alias of a table, and a subquery of it, read as the table does.
	const aliased = alias(places, 'aliased_places');
	const aliasRows = await db.select().from(aliased);
	Expect<Equal<typeof aliasRows, PlaceRow[]>>();
	const subqueryRows = await db.select().from(db.select().from(places).as('places_subquery'));
	Expect<Equal<typeof subqueryRows, PlaceRow[]>>();
	const subqueryPicked = await db.select().from(
		db.select({ geo: places.address.geo, plain: places.plain }).from(places).as('picked_subquery'),
	);
	Expect<Equal<typeof subqueryPicked, { geo: GeoLocation; plain: { label: Option.Option<Label> } }[]>>();

	// A table an outer join can leave empty reads as `null`, whatever its columns' Column Schemas.
	const joined = await db.select().from(users).leftJoin(places, eq(users.id, places.id));
	Expect<Equal<typeof joined, { users_column_schema: UserRow; places_column_schema: PlaceRow | null }[]>>();
	const joinedPicked = await db
		.select({ email: users.email, geo: places.address.geo, plain: places.plain })
		.from(users)
		.leftJoin(places, eq(users.id, places.id));
	Expect<
		Equal<
			typeof joinedPicked,
			{
				email: Email;
				geo: GeoLocation | null;
				plain: { label: Option.Option<Label> } | null;
			}[]
		>
	>();
}

{
	const relations = defineRelations({ users, places }, (r) => ({
		places: { owner: r.one.users({ from: r.places.id, to: r.users.id }) },
		users: { places: r.many.places() },
	}));
	const rqb = drizzle.mock({ relations });

	const user = await rqb.query.users.findFirst();
	Expect<Equal<typeof user, UserRow | undefined>>();
	const place = await rqb.query.places.findFirst({ where: { id: userId } });
	Expect<Equal<typeof place, PlaceRow | undefined>>();

	const groups = await rqb.query.places.findMany({ columns: { address: true, uploader: true, plain: true } });
	Expect<Equal<typeof groups, { address: Address; uploader: Uploader; plain: { label: Option.Option<Label> } }[]>>();

	// Part of a group with a Column Schema reads as its columns' domain values.
	const part = await rqb.query.places.findMany({ columns: { address: { city: true } } });
	Expect<Equal<typeof part, { address: { city: City } }[]>>();

	const withOwner = await rqb.query.places.findFirst({ columns: { id: true }, with: { owner: true } });
	Expect<Equal<typeof withOwner, { id: UserId; owner: UserRow | null } | undefined>>();
	const withPlaces = await rqb.query.users.findFirst({
		columns: { email: true },
		with: { places: { columns: { address: true } } },
	});
	Expect<Equal<typeof withPlaces, { email: Email; places: { address: Address }[] } | undefined>>();
}

// ----------------------------------------------------------------------------- narrowing

{
	const relations = defineRelations({ users, places });
	const rqb = drizzle.mock({ relations });

	// `isNotNull` on a nullable column reads it as its domain value rather than an `Option`.
	const set = await rqb.query.users.findFirst({ where: { balance: { isNotNull: true } } });
	Expect<Equal<typeof set, { id: UserId; email: Email; balance: Cents; note: Option.Option<Note> } | undefined>>();
	const picked = await rqb.query.users.findMany({
		columns: { balance: true },
		where: { balance: { isNotNull: true } },
	});
	Expect<Equal<typeof picked, { balance: Cents }[]>>();

	// A union without a Column Schema of its own narrows by its tag, and a group without one by `isNotNull`.
	const email = await rqb.query.places.findFirst({
		where: { contact: { channel: 'email' }, plain: { label: { isNotNull: true } } },
	});
	Expect<Equal<NonNullable<typeof email>['contact'], { channel: 'email'; address: Email }>>();
	Expect<Equal<NonNullable<typeof email>['plain'], { label: Label }>>();

	// A group with a Column Schema keeps its domain type: nothing ties a filter on its columns to it.
	const staff = await rqb.query.places.findFirst({
		where: { uploader: { kind: 'staff' }, address: { geo: { lat: { isNotNull: true } } } },
	});
	Expect<Equal<NonNullable<typeof staff>['uploader'], Uploader>>();
	Expect<Equal<NonNullable<typeof staff>['address'], Address>>();

	// Other filters leave the field an `Option`.
	const isNullRow = await rqb.query.users.findFirst({ where: { balance: { isNull: true } } });
	Expect<Equal<NonNullable<typeof isNullRow>['balance'], Option.Option<Cents>>>();
	const equal = await rqb.query.users.findFirst({ where: { balance: cents } });
	Expect<Equal<NonNullable<typeof equal>['balance'], Option.Option<Cents>>>();
	const underOr = await rqb.query.users.findFirst({ where: { OR: [{ balance: { isNotNull: true } }] } });
	Expect<Equal<NonNullable<typeof underOr>['balance'], Option.Option<Cents>>>();

	// The narrowing types are exported, to narrow a row computed elsewhere: an `Option` or a nullable value.
	type Where = { balance: { isNotNull: true }; contact: { channel: 'email' } };
	Expect<Equal<NotNullFilterKeys<Where>, 'balance'>>();
	Expect<Equal<FilteredUnionTags<Where['contact']['channel']>, 'email'>>();
	Expect<
		Equal<
			NarrowRowByFilter<{ balance: Option.Option<Cents>; note: Option.Option<Note> }, typeof users._.columns, Where>,
			{ balance: Cents; note: Option.Option<Note> }
		>
	>();
	Expect<
		Equal<
			NarrowRowByFilter<{ balance: number | null; note: string | null }, typeof users._.columns, Where>,
			{ balance: number; note: string | null }
		>
	>();
}

// ----------------------------------------------------------------------------- writes are domain values

const accounts = mysqlTable('accounts_column_schema', {
	id: serial().primaryKey().schema(UserId),
	email: varchar({ length: 100 }).notNull().schema(Email),
	balance: int().schema(Cents),
	note: varchar({ length: 100 }).schema(Note),
	address: embed({ city: varchar({ length: 100 }).notNull().schema(City), zip: varchar({ length: 10 }).schema(Zip) }),
	geo: embed({ lat: int().notNull().schema(Latitude), lng: int().notNull().schema(Longitude) }).schema(Geo),
	uploader: taggedUnion('kind', varchar({ length: 16 }), {
		staff: { staffId: int().notNull().schema(UserId) },
		system: {},
	}),
	settings: json().notNull().schema(Settings),
	draft: json().schema(Settings),
});

type AccountInsert = {
	email: Email;
	address: { city: City; zip?: Option.Option<Zip> | undefined };
	geo: GeoLocation;
	uploader: { kind: 'staff'; staffId: UserId } | { kind: 'system' };
	settings: Settings;
	id?: UserId | undefined;
	balance?: Option.Option<Cents> | undefined;
	note?: Option.Option<Note> | undefined;
	draft?: Option.Option<Settings> | undefined;
};

// Writes take the Column Schemas' domain values, `Option` for a nullable column, and a group's domain value.
Expect<Equal<InferInsertModel<typeof accounts>, AccountInsert>>();
Expect<Equal<typeof accounts.$inferInsert, AccountInsert>>();
{
	db.insert(accounts).values({
		email,
		balance: Option.some(cents),
		address: { city, zip: Option.none() },
		geo: new GeoLocation(1, 2),
		uploader: { kind: 'staff', staffId: userId },
		settings: { theme: 'dark' },
	});
	// A JSON column whose Column Schema admits JSON `null` takes it.
	db.insert(accounts).values({
		email,
		note: Option.some(note),
		address: { city },
		geo: new GeoLocation(1, 2),
		uploader: { kind: 'system' },
		settings: null,
		draft: Option.some(null),
	});
	// dprint-ignore
	// @ts-expect-error - a plain string is not an Email
	db.insert(accounts).values({ email: 'a@x.io', address: { city }, geo: new GeoLocation(1, 2), uploader: { kind: 'system' }, settings: null });
	// dprint-ignore
	// @ts-expect-error - a nullable column with a Column Schema takes an Option, not null
	db.insert(accounts).values({ email, balance: null, address: { city }, geo: new GeoLocation(1, 2), uploader: { kind: 'system' }, settings: null });
	// dprint-ignore
	// @ts-expect-error - a group with a Column Schema takes its domain value, not its columns
	db.insert(accounts).values({ email, address: { city }, geo: { lat: 1, lng: 2 }, uploader: { kind: 'system' }, settings: null });
	// dprint-ignore
	// @ts-expect-error - a variant column with a Column Schema takes its domain value
	db.insert(accounts).values({ email, address: { city }, geo: new GeoLocation(1, 2), uploader: { kind: 'staff', staffId: 1 }, settings: null });

	db.update(accounts).set({
		balance: Option.none(),
		email,
		geo: new GeoLocation(3, 4),
		address: { zip: Option.none() },
		settings: null,
	});
	db.update(accounts).set({ uploader: { kind: 'staff', staffId: userId } });
	// @ts-expect-error - a nullable column with a Column Schema is cleared with Option.none()
	db.update(accounts).set({ balance: null });
	// @ts-expect-error - a group with a Column Schema is written whole
	db.update(accounts).set({ geo: { lat: 1 } });
	// @ts-expect-error - a plain string is not a Note
	db.update(accounts).set({ note: Option.some('plain') });
}

// `where` values take the domain value: `eq` takes A on a nullable column, and `isNull` / `isNotNull` test for null.
{
	db.select().from(accounts).where(eq(accounts.id, userId));
	db.select().from(accounts).where(eq(accounts.balance, cents));
	db.select().from(accounts).where(inArray(accounts.address.city, [city]));
	db.select().from(accounts).where(isNull(accounts.balance));
	db.select().from(accounts).where(eq(accounts.uploader.staff.staffId, userId));
	db.select().from(accounts).where(eq(accounts.uploader.kind, 'staff'));
	// @ts-expect-error - a plain number is not a UserId
	db.select().from(accounts).where(eq(accounts.id, 1));
	// @ts-expect-error - `eq` takes the domain value, not an Option
	db.select().from(accounts).where(eq(accounts.balance, Option.some(cents)));

	const rqb = drizzle.mock({ relations: defineRelations({ accounts }) });
	rqb.query.accounts.findMany({ where: { id: userId, balance: { eq: cents }, address: { city } } });
	rqb.query.accounts.findMany({ where: { balance: { isNull: true }, uploader: { staff: { staffId: userId } } } });
	// @ts-expect-error - a plain string is not an Email
	rqb.query.accounts.findMany({ where: { email: 'a@x.io' } });
	// @ts-expect-error - a plain number is not Cents
	rqb.query.accounts.findMany({ where: { balance: { in: [1] } } });
}
