import type { ChangeColumnTableName, ColumnType, Dialect } from '~/column-builder.ts';
import type { ColumnSchemaKey, ColumnSchemaLike } from '~/column-schema.ts';
import type { AnyColumn, Column, ColumnBaseConfig, GetColumnData, UpdateColConfig } from '~/column.ts';
import type {
	EmbeddedColumnData,
	EmbeddedGroupTableName,
	EmbeddedUnionTagKey,
	NestEmbedded,
	UnionSharedColumnData,
	WithoutColumnSchema,
} from '~/embed.ts';
import type { ColumnsSelection, SQL } from '~/sql/sql.ts';
import type { Subquery } from '~/subquery.ts';
import type { Table } from '~/table.ts';
import type { Assume, DrizzleTypeError, Equal, FromSingleKeyObject, IsNever, IsUnion, Not, Simplify } from '~/utils.ts';
import type { View } from '~/view.ts';

export type JoinType = 'inner' | 'left' | 'right' | 'full' | 'cross';

export type JoinNullability = 'nullable' | 'not-null';

export type ApplyNullability<T, TNullability extends JoinNullability> = TNullability extends 'nullable' ? T | null
	: TNullability extends 'null' ? null
	: T;

export type ApplyNullabilityToColumn<TColumn extends Column, TNullability extends JoinNullability> =
	TNullability extends 'not-null' ? TColumn
		: Column<
			Assume<
				UpdateColConfig<TColumn['_'], {
					notNull: TNullability extends 'nullable' ? false : TColumn['_']['notNull'];
				}>,
				ColumnBaseConfig<ColumnType>
			>
		>;

export type ApplyNotNullMapToJoins<TResult, TNullabilityMap extends Record<string, JoinNullability>> =
	& {
		[TTableName in keyof TResult & keyof TNullabilityMap & string]: ApplyNullability<
			TResult[TTableName],
			TNullabilityMap[TTableName]
		>;
	}
	& {};

export type SelectMode = 'partial' | 'single' | 'multiple';

export type SelectResult<
	TResult,
	TSelectMode extends SelectMode,
	TNullabilityMap extends Record<string, JoinNullability>,
> = TSelectMode extends 'partial' ? SelectPartialResult<TResult, TNullabilityMap>
	: TSelectMode extends 'single' ? SelectResultFields<TResult>
	: ApplyNotNullMapToJoins<SelectResultFields<TResult>, TNullabilityMap>;

type SelectPartialResult<TFields, TNullability extends Record<string, JoinNullability>> = TNullability extends
	TNullability ? {
		[Key in keyof TFields]: TFields[Key] extends infer TField
			? TField extends Table ? TField['_']['name'] extends keyof TNullability ? ApplyNullability<
						SelectResultFields<GetSelectTableSelection<TField>>,
						TNullability[TField['_']['name']]
					>
				: never
			: TField extends Column
				? TField['_']['tableName'] extends keyof TNullability
					? ApplyNullability<SelectResultField<TField>, TNullability[TField['_']['tableName']]>
				: never
			: TField extends SQL | SQL.Aliased ? SelectResultField<TField>
			: TField extends Subquery ? FromSingleKeyObject<
					TField['_']['selectedFields'],
					SubqueryResultField<TField>,
					'You can only select one column in the subquery'
				>
				// A group with a Column Schema reads as its domain value, null when its table is.
			: TField extends { readonly [ColumnSchemaKey]: infer TSchema extends ColumnSchemaLike } ? ApplyNullability<
					TSchema['Type'],
					EmbeddedGroupTableName<TField> extends infer TTableName extends keyof TNullability ? TNullability[TTableName]
						: 'nullable'
				>
			: TField extends Record<string, any>
				? [EmbeddedUnionTagKey<TField>] extends [never]
					? SelectPartialGroupResult<WithoutColumnSchema<TField>, TNullability>
					// A `taggedUnion()` group is null when its table is, like the tag column it is read by.
				: TField[EmbeddedUnionTagKey<TField>] extends AnyColumn<{ tableName: infer TTableName extends string }>
					? ApplyNullability<
						SelectResultField<TField>,
						TTableName extends keyof TNullability ? TNullability[TTableName] : 'nullable'
					>
				: never
			: never
			: never;
	}
	: never;

type SelectPartialGroupResult<
	TField extends Record<string, any>,
	TNullability extends Record<string, JoinNullability>,
> = TField[keyof TField] extends SQL | SQL.Aliased ? SelectPartialResult<TField, TNullability>
	: TField[keyof TField] extends AnyColumn<{ tableName: infer TTableName extends string }> | SQL | SQL.Aliased
		? Not<IsUnion<TTableName>> extends true ? ApplyNullability<
				SelectResultFields<TField>,
				TTableName extends keyof TNullability ? TNullability[TTableName] : 'nullable'
			>
		: SelectPartialResult<TField, TNullability>
	// A group holding further groups, such as an `embed()` group with one nested in it.
	: SelectPartialResult<TField, TNullability>;

export type MapColumnsToTableAlias<
	TColumns extends ColumnsSelection,
	TAlias extends string,
	TDialect extends Dialect,
> =
	& {
		[Key in keyof TColumns]: TColumns[Key] extends Column
			? ChangeColumnTableName<Assume<TColumns[Key], Column>, TAlias, TDialect>
			: TColumns[Key];
	}
	& {};

export type AddAliasToSelection<
	TSelection extends ColumnsSelection,
	TAlias extends string,
	TDialect extends Dialect,
> = Simplify<
	IsNever<TSelection> extends true ? any
		: {
			[Key in keyof TSelection as Key extends typeof ColumnSchemaKey ? never : Key]: TSelection[Key] extends Column
				? ChangeColumnTableName<TSelection[Key], TAlias, TDialect>
				: TSelection[Key] extends Table
					? AddAliasToSelection<GetSelectTableSelection<TSelection[Key]>, TAlias, TDialect>
				: TSelection[Key] extends SQL | SQL.Aliased ? TSelection[Key]
				: TSelection[Key] extends Subquery ? FromSingleKeyObject<
						TSelection[Key]['_']['selectedFields'],
						SQL.Aliased<SubqueryResultField<TSelection[Key]>>,
						'You can only select one column in the subquery'
					>
				// a nested object, such as an `embed()` group, which may hold further groups and keeps its Column Schema
				: WithoutColumnSchema<TSelection[Key]> extends ColumnsSelection ?
						& AddAliasToSelection<WithoutColumnSchema<TSelection[Key]>, TAlias, TDialect>
						& ColumnSchemaOfGroup<TSelection[Key]>
				: never;
		}
>;

export type AppendToResult<
	TTableName extends string | undefined,
	TResult,
	TJoinedName extends string | undefined,
	TSelectedFields extends ColumnsSelection,
	TOldSelectMode extends SelectMode,
> = TOldSelectMode extends 'partial' ? TResult
	: TOldSelectMode extends 'single' ?
			& (TTableName extends string ? Record<TTableName, TResult> : TResult)
			& (TJoinedName extends string ? Record<TJoinedName, TSelectedFields> : TSelectedFields)
	: TResult & (TJoinedName extends string ? Record<TJoinedName, TSelectedFields> : TSelectedFields);

export type BuildSubquerySelection<
	TSelection extends ColumnsSelection,
	TNullability extends Record<string, JoinNullability>,
> = TSelection extends never ? any
	:
		& {
			[Key in keyof TSelection as Key extends typeof ColumnSchemaKey ? never : Key]: TSelection[Key] extends SQL
				? DrizzleTypeError<'You cannot reference this field without assigning it an alias first - use `.as(<alias>)`'>
				: TSelection[Key] extends SQL.Aliased ? TSelection[Key]
				: TSelection[Key] extends Table ? BuildSubquerySelection<GetSelectTableSelection<TSelection[Key]>, TNullability>
				: TSelection[Key] extends Column
					? ApplyNullabilityToColumn<TSelection[Key], TNullability[TSelection[Key]['_']['tableName']]>
				: TSelection[Key] extends Subquery ? FromSingleKeyObject<
						TSelection[Key]['_']['selectedFields'],
						SQL.Aliased<SubqueryResultField<TSelection[Key]>>,
						'You can only select one column in the subquery'
					>
				// A group keeps its Column Schema, so a read of the subquery takes it as its domain value.
				: WithoutColumnSchema<TSelection[Key]> extends ColumnsSelection ?
						& BuildSubquerySelection<WithoutColumnSchema<TSelection[Key]>, TNullability>
						& ColumnSchemaOfGroup<TSelection[Key]>
				: never;
		}
		& {};

/** The Column Schema a group carries, under {@link ColumnSchemaKey}: `{}` for a group without one. */
type ColumnSchemaOfGroup<TGroup> = TGroup extends { readonly [ColumnSchemaKey]: infer TSchema }
	? { readonly [ColumnSchemaKey]: TSchema }
	: {};

type SetJoinsNullability<TNullabilityMap extends Record<string, JoinNullability>, TValue extends JoinNullability> = {
	[Key in keyof TNullabilityMap]: TValue;
};

export type AppendToNullabilityMap<
	TJoinsNotNull extends Record<string, JoinNullability>,
	TJoinedName extends string | undefined,
	TJoinType extends JoinType,
> = TJoinedName extends string ? 'left' extends TJoinType ? TJoinsNotNull & { [name in TJoinedName]: 'nullable' }
	: 'right' extends TJoinType ? SetJoinsNullability<TJoinsNotNull, 'nullable'> & { [name in TJoinedName]: 'not-null' }
	: 'inner' extends TJoinType ? TJoinsNotNull & { [name in TJoinedName]: 'not-null' }
	: 'cross' extends TJoinType ? TJoinsNotNull & { [name in TJoinedName]: 'not-null' }
	: 'full' extends TJoinType ? SetJoinsNullability<TJoinsNotNull, 'nullable'> & { [name in TJoinedName]: 'nullable' }
	: never
	: TJoinsNotNull;

export type TableLike = Table | Subquery | View | SQL;

export type GetSelectTableName<TTable extends TableLike> = TTable extends Table ? TTable['_']['name']
	: TTable extends Subquery ? TTable['_']['alias']
	: TTable extends View ? TTable['_']['name']
	: TTable extends SQL ? undefined
	: never;

export type GetSelectTableSelection<TTable extends TableLike> = TTable extends Table
	// A table's groups that carry Column Schemas carry them in its selection too.
	? TTable['_'] extends { readonly groupColumnSchemas: infer TGroupSchemas }
		? NestEmbedded<TTable['_']['columns']> & TGroupSchemas
	: NestEmbedded<TTable['_']['columns']>
	: TTable extends Subquery | View ? TTable['_']['selectedFields']
	: TTable extends SQL ? {}
	: never;

export type SubqueryResultField<TSubquery extends Subquery> =
	| (TSubquery['_']['selectedFields'] extends { [key: string]: infer TValue } ? SelectResultField<TValue> : never)
	| null;

export type SelectResultField<T, TDeep extends boolean = true> = T extends DrizzleTypeError<any> ? T
	: T extends Table ? Equal<TDeep, true> extends true ? SelectResultField<GetSelectTableSelection<T>, false> : never
	: T extends Column<any> ? GetColumnData<T>
	: T extends SQL | SQL.Aliased ? T['_']['type']
	// A group with a Column Schema reads as its domain value.
	: T extends { readonly [ColumnSchemaKey]: infer TSchema extends ColumnSchemaLike } ? TSchema['Type']
	: T extends Record<string, any>
		? [EmbeddedUnionTagKey<T>] extends [never] ? SelectResultFields<WithoutColumnSchema<T>, true>
		: SelectUnionResult<WithoutColumnSchema<T>, EmbeddedUnionTagKey<T>>
	: never;

/**
 * A selected `taggedUnion()` group: one object per variant, holding the tag and that variant's columns.
 */
type SelectUnionResult<T extends Record<string, any>, TKey extends keyof T & string, TTags = GetColumnData<T[TKey]>> =
	TTags extends string ? Simplify<
			& { [K in TKey]: TTags }
			& (TTags extends keyof T ? SelectUnionVariantResult<T[TTags]> : {})
			& {
				[K in keyof T as T[K] extends { _: { unionShared: { [P in TTags]: boolean } } } ? K : never]:
					UnionSharedColumnData<T[K], TTags>;
			}
		>
		: never;

/** A variant's columns, read as the variant declares them rather than as the database stores them. */
type SelectUnionVariantResult<T> = {
	[K in keyof T as K extends typeof ColumnSchemaKey ? never : K]: T[K] extends Column<any> ? EmbeddedColumnData<T[K]>
		: T[K] extends Record<string, any> ? [EmbeddedUnionTagKey<T[K]>] extends [never] ? SelectUnionVariantResult<T[K]>
			: SelectUnionResult<T[K], EmbeddedUnionTagKey<T[K]>>
		: never;
};

export type SelectResultFields<TSelectedFields, TDeep extends boolean = true> = Simplify<
	{
		[Key in keyof TSelectedFields]: SelectResultField<TSelectedFields[Key], TDeep>;
	}
>;

export type SetOperator = 'union' | 'intersect' | 'except';
