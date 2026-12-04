import type * as Option from 'effect/Option';
import { Column } from './column.ts';
import { is } from './entity.ts';
import type { Table } from './table.ts';
import type { DrizzleTypeError } from './utils.ts';

/**
 * Holds the Column Schema of an `embed()` or `taggedUnion()` group on the group of a built table:
 * `users.address[ColumnSchemaKey]`. Read it with {@link getColumnSchema}.
 */
export const ColumnSchemaKey = Symbol.for('drizzle:ColumnSchema');

/**
 * What `.schema(...)` takes: an Effect Schema whose encoded side is the value the driver reads for the
 * column. A table's writes and `where` values take its domain value and are encoded through it. Its
 * reads are typed as its domain value, and decoding them is the reader's job.
 */
export interface ColumnSchemaLike<TEncoded = unknown> {
	readonly Type: unknown;
	readonly Encoded: TEncoded;
}

/** A column or group builder that carries the Column Schema `TSchema`. */
export type HasColumnSchema<T, TSchema> = T & { _: { columnSchema: TSchema } };

/** The Column Schema marker a column builder's config carries into the built column's config. */
export type ColumnSchemaMarkers<T> = Pick<T, Extract<keyof T, 'columnSchema'>>;

/**
 * The Column Schema of a column, or of an `embed()` / `taggedUnion()` group of a built table.
 * `undefined` when it has none.
 */
export type ColumnSchemaOf<T> = T extends { readonly _: { readonly columnSchema: infer TSchema } } ? TSchema
	: T extends { readonly [ColumnSchemaKey]: infer TSchema } ? TSchema
	: undefined;

/**
 * The Column Schema given with `.schema(...)` to a column, or to an `embed()` / `taggedUnion()` group:
 * `getColumnSchema(users.id)`, `getColumnSchema(users.address)`. `undefined` when it has none.
 */
export function getColumnSchema<T>(columnOrGroup: T): ColumnSchemaOf<T> {
	if (is(columnOrGroup, Column)) {
		return (columnOrGroup as unknown as { config: { columnSchema?: unknown } }).config
			.columnSchema as ColumnSchemaOf<T>;
	}
	if (typeof columnOrGroup === 'object' && columnOrGroup !== null) {
		return (columnOrGroup as Record<symbol, unknown>)[ColumnSchemaKey] as ColumnSchemaOf<T>;
	}
	return undefined as ColumnSchemaOf<T>;
}

/**
 * Settings for Column Schemas, set by augmenting this interface. With `required: true`, every table
 * needs a Column Schema on every column, not only the tables that give one to some column or group:
 *
 * ```ts
 * declare module 'drizzle-orm/column-schema' {
 * 	interface ColumnSchemaConfig {
 * 		required: true;
 * 	}
 * }
 * ```
 */
export interface ColumnSchemaConfig {}

/** Whether {@link ColumnSchemaConfig} makes every table need a Column Schema on every column. */
export type ColumnSchemasRequired = ColumnSchemaConfig extends { required: true } ? true : false;

/**
 * What a column with a Column Schema reads as and writes: the Column Schema's domain value, and an
 * `Option` of it when the column is nullable. `None` is `NULL`.
 */
export type ColumnSchemaValue<TSchema extends ColumnSchemaLike, TNotNull> = TNotNull extends true ? TSchema['Type']
	: Option.Option<TSchema['Type']>;

/** Marks a column that needs a Column Schema and has none, with its key in the table: `'address.zip'`. */
export interface WithoutColumnSchemaMarker<TKey extends string> {
	readonly _: { readonly withoutColumnSchema: TKey };
}

/** The error a column without a Column Schema gives where its table is read or written. */
export type ColumnWithoutSchemaError<TKey extends string, TTableName extends string> =
	`Column "${TKey}" of table "${TTableName}" has no Column Schema`;

/**
 * The keys of a flat column map whose columns need a Column Schema and have none. A `taggedUnion()`'s tag
 * column needs none: its values are the names of the union's variants.
 */
type KeysWithoutColumnSchema<TColumns> = {
	[K in keyof TColumns & string]: TColumns[K] extends { _: { columnSchema: ColumnSchemaLike } } ? never
		: TColumns[K] extends { _: { unionTag: string } } ? never
		: K;
}[keyof TColumns & string];

type HasColumnSchemaIn<TColumns> = true extends {
	[K in keyof TColumns]: TColumns[K] extends { _: { columnSchema: ColumnSchemaLike } } ? true : false;
}[keyof TColumns] ? true
	: false;

/**
 * A table's flat column map with each column that needs a Column Schema and has none marked with
 * {@link WithoutColumnSchemaMarker}. A table needs them when it gives a Column Schema to any column or
 * group (`THasGroupSchema`), or when {@link ColumnSchemaConfig} requires them everywhere.
 */
export type MarkColumnsWithoutSchema<TColumns, THasGroupSchema extends boolean> =
	[ColumnSchemasRequired | THasGroupSchema | HasColumnSchemaIn<TColumns>] extends [false] ? TColumns
		: [KeysWithoutColumnSchema<TColumns>] extends [never] ? TColumns
		: {
			[K in keyof TColumns]: K extends KeysWithoutColumnSchema<TColumns>
				? TColumns[K] & WithoutColumnSchemaMarker<K & string>
				: TColumns[K];
		};

/** The keys a marked column map holds columns without a Column Schema under. */
export type MarkedColumnsWithoutSchema<TColumns> = {
	[K in keyof TColumns]: TColumns[K] extends { _: { withoutColumnSchema: infer TKey extends string } } ? TKey : never;
}[keyof TColumns];

/**
 * A built table that cannot be read or written, because it has columns without a Column Schema. The
 * builders that read and write a table require {@link ColumnSchemasComplete}, which it fails, naming them.
 */
export interface TableWithoutColumnSchemas<TError extends string> {
	readonly _: { readonly columnsWithoutSchema: DrizzleTypeError<TError> };
}

/** What a table must satisfy to be read or written: no column of it lacks a Column Schema it needs. */
export interface ColumnSchemasComplete {
	readonly _: { readonly columnsWithoutSchema?: undefined };
}

/** What the source of a read must satisfy: a table needs {@link ColumnSchemasComplete}, a view or subquery nothing. */
export type ReadableSource<TSource> = TSource extends Table<any> ? ColumnSchemasComplete : unknown;
