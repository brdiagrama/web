import type { DatabaseSchema, Relationship, Table } from '../models/databaseSchema';
import {
  applyTableConstraint,
  extractColumnFromDefinition,
  extractColumnName,
  extractTableName,
  generateId,
} from './extractors';
import { detectCardinality } from './relationshipDetector';

export interface PendingForeignKey {
  fromTable: string;
  fromCol: string;
  toTable: string;
  toCol: string;
}

export function applyDropTable(
  ast: any,
  tables: Record<string, Table>,
  seenTableNames: Set<string>,
  pendingFks: PendingForeignKey[]
): void {
  const targets = Array.isArray(ast.name) ? ast.name : [ast.name];
  for (const target of targets) {
    const rawName = extractTableName(target);
    if (!rawName) continue;
    const matchedKey = findTableKey(tables, rawName);
    if (!matchedKey) continue;

    delete tables[matchedKey];
    seenTableNames.delete(matchedKey.toLowerCase());

    for (let i = pendingFks.length - 1; i >= 0; i--) {
      if (pendingFks[i]!.fromTable === matchedKey) {
        pendingFks.splice(i, 1);
      }
    }
  }
}

export function applyAlterTable(
  ast: any,
  tables: Record<string, Table>,
  seenTableNames: Set<string>,
  pendingFks: PendingForeignKey[],
  alteredColumnTypes?: Set<string>
): void {
  const rawTableName = extractTableName(ast.table);
  if (!rawTableName) return;

  let tableKey = findTableKey(tables, rawTableName);
  if (!tableKey) return;

  const actions: any[] = Array.isArray(ast.expr) ? ast.expr : [];
  for (const expr of actions) {
    const table = tables[tableKey];
    if (!table || !expr) continue;

    const action = String(expr.action || '').toLowerCase();
    const resource = String(expr.resource || '').toLowerCase();

    if (action === 'add' && resource === 'column') {
      const col = extractColumnFromDefinition(expr);
      if (col.name && !table.columns.some((c) => c.name === col.name)) {
        table.columns.push(col);
      }
      if (expr.reference_definition && col.name) {
        const refTable = extractTableName(expr.reference_definition.table);
        const toCol = extractColumnName(expr.reference_definition.definition?.[0]) || 'id';
        pendingFks.push({ fromTable: tableKey, fromCol: col.name, toTable: refTable, toCol });
      }
      continue;
    }

    if (action === 'add' && resource === 'constraint') {
      const def = expr.create_definitions;
      if (!def) continue;
      const cType = String(def.constraint_type || '').toLowerCase();
      if (cType === 'foreign key') {
        const fromCol = extractColumnName(def.definition?.[0]);
        const toTable = extractTableName(def.reference_definition?.table);
        const toCol = extractColumnName(def.reference_definition?.definition?.[0]) || 'id';
        if (fromCol && toTable) {
          pendingFks.push({ fromTable: tableKey, fromCol, toTable, toCol });
        }
      } else {
        applyTableConstraint(def, table);
      }
      continue;
    }

    if (action === 'drop' && resource === 'column') {
      const colName = extractColumnName(expr.column);
      if (!colName) continue;
      table.columns = table.columns.filter((c) => c.name !== colName);
      for (let i = pendingFks.length - 1; i >= 0; i--) {
        if (pendingFks[i]!.fromTable === tableKey && pendingFks[i]!.fromCol === colName) {
          pendingFks.splice(i, 1);
        }
      }
      continue;
    }

    if (action === 'drop' && (resource === 'primary key' || String(expr.keyword || '').toLowerCase() === 'primary key')) {
      for (const col of table.columns) {
        col.isPk = false;
      }
      continue;
    }

    if ((action === 'modify' || action === 'change') && resource === 'column') {
      const oldName = extractColumnName(expr.old_column || expr.column);
      const updated = extractColumnFromDefinition(expr);
      const existing = table.columns.find((c) => c.name === oldName);
      if (existing) {
        if (updated.name && updated.name !== existing.name) {
          for (const fk of pendingFks) {
            if (fk.fromTable === tableKey && fk.fromCol === existing.name) fk.fromCol = updated.name;
            if (fk.toTable === tableKey && fk.toCol === existing.name) fk.toCol = updated.name;
          }
          existing.name = updated.name;
        }
        if (updated.type) {
          existing.type = updated.type;
          alteredColumnTypes?.add(`${tableKey}.${existing.name}`);
        }
        existing.nullable = updated.nullable;
        if (updated.isPk) existing.isPk = true;
        if (updated.unique) existing.unique = true;
      }
      continue;
    }

    if (action === 'rename' && resource === 'column') {
      const oldName = extractColumnName(expr.old_column || expr.column);
      const newName = extractColumnName(expr.new_column || expr.to);
      const existing = table.columns.find((c) => c.name === oldName);
      if (existing && newName) {
        existing.name = newName;
        for (const fk of pendingFks) {
          if (fk.fromTable === tableKey && fk.fromCol === oldName) fk.fromCol = newName;
          if (fk.toTable === tableKey && fk.toCol === oldName) fk.toCol = newName;
        }
      }
      continue;
    }

    if (action === 'rename' && resource === 'table') {
      const newName = extractTableName(expr.table);
      if (!newName || newName === tableKey) continue;
      delete tables[tableKey];
      seenTableNames.delete(tableKey.toLowerCase());
      table.name = newName;
      tables[newName] = table;
      seenTableNames.add(newName.toLowerCase());
      for (const fk of pendingFks) {
        if (fk.fromTable === tableKey) fk.fromTable = newName;
        if (fk.toTable === tableKey) fk.toTable = newName;
      }
      tableKey = newName;
    }
  }
}

export function resolvePendingForeignKeys(
  pendingFks: PendingForeignKey[],
  tables: Record<string, Table>,
  relationships: Relationship[]
): void {
  for (const fk of pendingFks) {
    const fromTable = tables[fk.fromTable];
    if (!fromTable) continue;
    const fromCol = fromTable.columns.find((c) => c.name === fk.fromCol);
    if (!fromCol) continue;

    fromCol.isFk = true;
    fromCol.refTable = fk.toTable;

    const alreadyExists = relationships.some(
      (r) =>
        r.fromTable === fk.fromTable &&
        r.fromCol === fk.fromCol &&
        r.toTable === fk.toTable &&
        r.toCol === fk.toCol
    );
    if (alreadyExists) continue;

    relationships.push({
      id: generateId(),
      fromTable: fk.fromTable,
      fromCol: fk.fromCol,
      toTable: fk.toTable,
      toCol: fk.toCol,
      cardinality: detectCardinality(fromCol, fromTable, fk.toTable, tables),
    });
  }
}

function findTableKey(tables: Record<string, Table>, name: string): string | undefined {
  if (tables[name]) return name;
  const lower = name.toLowerCase();
  return Object.keys(tables).find((k) => k.toLowerCase() === lower);
}

/**
 * Consolida um schema já resolvido (após CREATE + ALTER + DROP) em declarações
 * CREATE TABLE limpas para edição visual completa.
 */
export function consolidateSchemaToSql(schema: DatabaseSchema): string {
  const blocks: string[] = [];

  for (const table of Object.values(schema.tables)) {
    const pkCols = table.columns.filter((c) => c.isPk);
    const hasCompositePk = pkCols.length > 1;
    const lines: string[] = [];

    for (const col of table.columns) {
      const parts: string[] = [col.name, col.type || 'INT'];
      if (col.isPk && !hasCompositePk) parts.push('PRIMARY KEY');
      if (col.autoIncrement) parts.push('AUTO_INCREMENT');
      if (col.nullable === false && !(col.isPk && !hasCompositePk)) parts.push('NOT NULL');
      if (col.unique && !col.isPk) parts.push('UNIQUE');
      lines.push(`  ${parts.join(' ')}`);
    }

    if (hasCompositePk) {
      lines.push(`  PRIMARY KEY (${pkCols.map((c) => c.name).join(', ')})`);
    }

    const tableRels = schema.relationships.filter((r) => r.fromTable === table.name);
    for (const rel of tableRels) {
      lines.push(`  FOREIGN KEY (${rel.fromCol}) REFERENCES ${rel.toTable}(${rel.toCol})`);
    }

    blocks.push(`CREATE TABLE ${table.name} (\n${lines.join(',\n')}\n);`);
  }

  return blocks.join('\n\n');
}
