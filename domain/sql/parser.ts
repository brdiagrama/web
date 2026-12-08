import { Parser } from 'node-sql-parser';
import type { DatabaseSchema, Table, Relationship } from '../models/databaseSchema';
import { extractTable, extractColumnName, extractTableName } from './extractors';
import { updateInheritanceTables, updateJunctionRelationships } from './relationshipDetector';
import { applyAlterTable, applyDropTable, resolvePendingForeignKeys, type PendingForeignKey } from './ddlApplier';
import { extractColumnRawTypesFromSql } from './sqlLineMapper';
import { extractTableBlock } from './schemaModifier';
import { validateSchemaSemantics } from './semanticValidator';

export type SqlDialect = 'MySQL' | 'MariaDB' | 'PostgreSQL' | 'SQLite' | 'TransactSQL';

export function parseSqlSchema(sql: string, dialect: SqlDialect = 'MySQL'): DatabaseSchema {
    const tables: Record<string, Table> = {};
    const relationships: Relationship[] = [];

    if (!sql.trim()) {
        return { tables, relationships };
    }

    // Validação estrita: PostgreSQL não suporta AUTO_INCREMENT (usa SERIAL ou GENERATED ALWAYS AS IDENTITY)
    if (dialect === 'PostgreSQL') {
        const autoIncrementRegex = /\bAUTO_INCREMENT\b/i;
        const match = autoIncrementRegex.exec(sql);
        if (match) {
            const errorLine = sql.substring(0, match.index).split('\n').length || 1;
            const err: any = new Error('AUTO_INCREMENT não é suportado no PostgreSQL. Utilize SERIAL ou GENERATED ALWAYS AS IDENTITY.');
            err.line = errorLine;
            err.location = { start: { line: errorLine, offset: match.index } };
            throw err;
        }
    }

    const parser = new Parser();
    const parsed = parser.astify(sql, { database: dialect });
    const astList: any[] = Array.isArray(parsed) ? parsed : [parsed];

    // Execução sequencial de CREATE TABLE, ALTER TABLE e DROP TABLE
    let tableIndex = 0;
    let hasDdlModifications = false;
    const seenTableNames = new Set<string>();
    const pendingFks: PendingForeignKey[] = [];
    const alteredColumnTypes = new Set<string>();

    astList.forEach((ast: any) => {
        if (ast?.type === 'create' && ast?.keyword === 'table') {
            const tableData = extractTable(ast, tableIndex++);
            const normalizedName = tableData.name.toLowerCase();
            if (seenTableNames.has(normalizedName)) {
                const duplicateRegex = new RegExp(
                    `\\bCREATE\\s+TABLE(?:\\s+IF\\s+NOT\\s+EXISTS)?\\s+[\`"']?${tableData.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\`"']?\\s*\\(`,
                    'gi'
                );
                let match: RegExpExecArray | null = null;
                let lastMatchIndex = 0;
                while ((match = duplicateRegex.exec(sql)) !== null) {
                    lastMatchIndex = match.index;
                }
                const errorLine = sql.substring(0, lastMatchIndex).split('\n').length || 1;
                const err: any = new Error(`Tabela duplicada: "${tableData.name}" já existe no esquema.`);
                err.line = errorLine;
                err.location = { start: { line: errorLine, offset: lastMatchIndex } };
                throw err;
            }
            seenTableNames.add(normalizedName);

            // Validação estrita: impedir colunas duplicadas na mesma tabela
            const seenColNames = new Set<string>();
            for (const col of tableData.columns) {
                const normalizedCol = col.name.toLowerCase();
                if (seenColNames.has(normalizedCol)) {
                    const block = extractTableBlock(sql, tableData.name);
                    const searchStart = block ? block.prefix.length : 0;
                    const searchText = block ? block.body : sql;
                    const dupColRegex = new RegExp(`\\b[\`"']?${col.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\`"']?\\b`, 'gi');
                    let match: RegExpExecArray | null = null;
                    let lastMatchOffset = searchStart;
                    while ((match = dupColRegex.exec(searchText)) !== null) {
                        lastMatchOffset = searchStart + match.index;
                    }
                    const errorLine = sql.substring(0, lastMatchOffset).split('\n').length || 1;
                    const err: any = new Error(`Coluna duplicada: "${col.name}" já existe na tabela "${tableData.name}".`);
                    err.line = errorLine;
                    err.location = { start: { line: errorLine, offset: lastMatchOffset } };
                    throw err;
                }
                seenColNames.add(normalizedCol);
            }

            tables[tableData.name] = tableData;

            if (ast.create_definitions) {
                ast.create_definitions.forEach((def: any) => {
                    if (def.resource === 'column' && def.reference_definition) {
                        const colName = extractColumnName(def.column);
                        const refTable = extractTableName(def.reference_definition.table);
                        const toCol = extractColumnName(def.reference_definition.definition?.[0]) || 'id';
                        if (colName && refTable) {
                            pendingFks.push({ fromTable: tableData.name, fromCol: colName, toTable: refTable, toCol });
                        }
                    }
                    if (def.resource === 'constraint' && def.constraint_type?.toLowerCase() === 'foreign key') {
                        const fkCol = extractColumnName(def.definition?.[0]);
                        const refTable = extractTableName(def.reference_definition?.table);
                        const toCol = extractColumnName(def.reference_definition?.definition?.[0]) || 'id';
                        if (fkCol && refTable) {
                            pendingFks.push({ fromTable: tableData.name, fromCol: fkCol, toTable: refTable, toCol });
                        }
                    }
                });
            }
        } else if (ast?.type === 'alter') {
            hasDdlModifications = true;
            applyAlterTable(ast, tables, seenTableNames, pendingFks, alteredColumnTypes);
        } else if (ast?.type === 'drop' && ast?.keyword === 'table') {
            hasDdlModifications = true;
            applyDropTable(ast, tables, seenTableNames, pendingFks);
        }
    });

    resolvePendingForeignKeys(pendingFks, tables, relationships);

    // Preservar a formatação exata do tipo escrito no SQL (maiúsculas/minúsculas e espaçamento interno),
    // sem sobrescrever tipos alterados posteriormente por ALTER TABLE MODIFY/CHANGE
    const rawTypesMap = extractColumnRawTypesFromSql(sql, tables);
    for (const table of Object.values(tables)) {
        for (const col of table.columns) {
            const rawKey = `${table.name}.${col.name}`;
            if (!alteredColumnTypes.has(rawKey) && rawTypesMap[rawKey]) {
                col.type = rawTypesMap[rawKey];
            }
        }
    }

    updateInheritanceTables(tables);
    updateJunctionRelationships(tables, relationships);

    const warnings = validateSchemaSemantics(sql, astList, { tables, relationships });

    return { tables, relationships, warnings, hasDdlModifications };
}
