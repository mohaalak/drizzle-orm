import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { ColumnSchemaKey, type ColumnSchemaLike, getColumnSchema } from './column-schema.ts';
import type { Column } from './column.ts';
import {
	DomainEncodedColumnKey,
	EmbeddedColumns,
	type EmbeddedGroupEncoder,
	EmbeddedGroupEncoderKey,
	EncodedColumnValue,
	getTableShape,
} from './embed.ts';
import { is } from './entity.ts';
import { Table } from './table.ts';

/**
 * Marks a table whose writes are encoded through its Column Schemas. Kept for readers of the earlier
 * `withDomainWrites`, which set it.
 *
 * @internal
 */
export const DomainWrites = Symbol.for('drizzle:DomainWrites');

type Encode = (value: unknown) => unknown;

const encoderOf = (schema: ColumnSchemaLike): Encode =>
	Schema.encodeSync(schema as unknown as Schema.Codec<unknown, unknown, never, never>);

function encodeColumn(column: Column, schema: ColumnSchemaLike): void {
	const encode = encoderOf(schema);
	const toDriver = column.mapToDriverValue;
	const mapToDriverValue = (value: unknown): unknown => {
		let encoded: unknown;
		if (is(value, EncodedColumnValue)) {
			// Its group's Column Schema already encoded it.
			encoded = value.value;
		} else if (Option.isOption(value)) {
			if (Option.isNone(value)) return null;
			encoded = encode(value.value);
		} else {
			encoded = encode(value);
		}
		return toDriver.isNoop ? encoded : toDriver.call(column, encoded);
	};
	// A NOT NULL column's `null` is a domain value too, such as JSON `null`, so it is encoded rather than
	// written as NULL. A nullable column writes `Option.none()` as NULL, and the `null` Drizzle writes to
	// clear a group or another union variant stays NULL.
	if (column.notNull) (mapToDriverValue as { encodesNull?: true }).encodesNull = true;
	(column as { mapToDriverValue: unknown }).mapToDriverValue = mapToDriverValue;
	Object.defineProperty(column, DomainEncodedColumnKey, { value: true });
}

/** Returns whether the group, or a group inside it, carries a Column Schema. */
function encodeGroups(group: Record<string, unknown>): boolean {
	let found = false;
	const schema = (group as Record<symbol, ColumnSchemaLike | undefined>)[ColumnSchemaKey];
	if (schema) {
		Object.defineProperty(group, EmbeddedGroupEncoderKey, { value: encoderOf(schema) as EmbeddedGroupEncoder });
		found = true;
	}
	for (const entry of Object.values(group)) {
		if (is(entry, EmbeddedColumns) && encodeGroups(entry)) found = true;
	}
	return found;
}

/**
 * Encodes a built table's writes through its Column Schemas: inserts, updates and `where` values take each
 * Column Schema's domain value, an `Option` of it for a nullable column, and a group's domain value for a
 * group with a Column Schema. `Option.none()` writes NULL. A value that fails to encode throws, since a
 * valid domain value that cannot be encoded is a bug in its Column Schema. Reads are not decoded.
 *
 * Every dialect's table builder calls it on the table it builds.
 *
 * @internal
 */
export function encodeWritesThroughColumnSchemas(table: Table): void {
	let found = false;
	for (const column of Object.values(table[Table.Symbol.Columns]) as Column[]) {
		const schema = getColumnSchema(column) as ColumnSchemaLike | undefined;
		if (schema) {
			encodeColumn(column, schema);
			found = true;
		}
	}
	if (encodeGroups(getTableShape(table))) found = true;
	if (found) Object.defineProperty(table, DomainWrites, { value: true });
}
