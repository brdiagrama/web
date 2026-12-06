import { extractTableBlock, toggleColumnConstraintInSql } from './schemaModifier';
import {
  escapeRegExp,
  extractLeadingIdentifier,
  maskSqlComments,
  rebuildTableBodyDefs,
  replaceOutsideComments,
  splitBodySegments,
} from './sqlScanner';

export type EditableRelationshipCardinality =
  | 'zero-to-many'
  | 'optional-many'
  | 'one-to-one'
  | 'zero-to-one'
  | 'inheritance'
  | 'many-to-many';

/**
 * Remove uma Foreign Key de uma tabela no SQL, suportando tanto
 * constraint de rodapé (`FOREIGN KEY (col) REFERENCES ...`) quanto inline (`col INT REFERENCES ...`),
 * preservando comentários.
 */
export function removeForeignKeyInSql(
  sql: string,
  fromTable: string,
  fromCol: string,
  toTable?: string
): string {
  if (!sql || !fromTable || !fromCol) return sql;

  const block = extractTableBlock(sql, fromTable);
  if (!block) return sql;

  const { prefix, body, suffix } = block;
  const segments = splitBodySegments(body);
  const escapedCol = escapeRegExp(fromCol);
  const tableFkRegex = new RegExp(
    `^(?:CONSTRAINT\\s+[\`"'\\[]?[^\\s\`"'\\]]+[\`"'\\]]?\\s+)?FOREIGN\\s+KEY\\s*\\(\\s*[\`"'\\[]?${escapedCol}[\`"'\\]]?\\s*\\)\\s+REFERENCES\\s+(?:[\`"'\\[]?[^\\s(\`"'\\]]+\\.)?[\`"'\\[]?([^\\s(\`"'\\]]+)[\`"'\\]]?`,
    'i'
  );

  // 1. Tenta remover constraint FOREIGN KEY de tabela (rodapé)
  const fkIndex = segments.findIndex((seg) => {
    if (seg.isEmpty) return false;
    const maskedContent = maskSqlComments(seg.content).trim();
    const match = maskedContent.match(tableFkRegex);
    if (!match) return false;
    if (toTable && match[1].toLowerCase() !== toTable.toLowerCase()) return false;
    return true;
  });

  if (fkIndex !== -1) {
    const remaining = segments.filter((_, idx) => idx !== fkIndex).map((s) => s.text);
    const updatedBody = rebuildTableBodyDefs(remaining, body.includes('\n'));
    return `${prefix}${updatedBody}${suffix}`;
  }

  // 2. Fallback para FK inline na própria coluna (`col INT REFERENCES tabela(id) [ON DELETE ...]`)
  const inlineRefRegex = toTable
    ? new RegExp(
        `\\s+REFERENCES\\s+(?:[\`"'\\[]?[^\\s(\`"'\\]]+\\.)?[\`"'\\[]?${escapeRegExp(toTable)}[\`"'\\]]?\\s*(?:\\([^)]*\\))?(?:\\s+ON\\s+(?:DELETE|UPDATE)\\s+(?:NO\\s+ACTION|RESTRICT|CASCADE|SET\\s+NULL|SET\\s+DEFAULT))*`,
        'i'
      )
    : /\s+REFERENCES\s+(?:[`"'\[]?[^\s(`"'\]]+\.)?[`"'\[]?[^\s(`"'\]]+[`"'\]]?\s*(?:\([^)]*\))?(?:\s+ON\s+(?:DELETE|UPDATE)\s+(?:NO\s+ACTION|RESTRICT|CASCADE|SET\s+NULL|SET\s+DEFAULT))*/i;

  const targetColSeg = segments.find(
    (seg) =>
      !seg.isEmpty &&
      !seg.isConstraint &&
      extractLeadingIdentifier(seg.content).toLowerCase() === fromCol.toLowerCase() &&
      inlineRefRegex.test(maskSqlComments(seg.content))
  );

  if (!targetColSeg) return sql;

  const cleanedContent = replaceOutsideComments(targetColSeg.content, inlineRefRegex, () => '');
  const updatedBody = body.slice(0, targetColSeg.contentStart) + cleanedContent + body.slice(targetColSeg.contentEnd);
  return `${prefix}${updatedBody}${suffix}`;
}

/**
 * Altera a cardinalidade de um relacionamento existente ajustando apenas
 * as constraints SQL reais da coluna FK (`NOT NULL`, `UNIQUE`, `PRIMARY KEY`).
 */
export function updateRelationshipCardinalityInSql(
  sql: string,
  fromTable: string,
  fromCol: string,
  targetCardinality: EditableRelationshipCardinality,
  currentPkCols: string[] = [],
  currentFkCols: string[] = []
): string {
  if (!sql || !fromTable || !fromCol) return sql;

  let updatedSql = sql;
  const isFromColPk = currentPkCols.some((c) => c.toLowerCase() === fromCol.toLowerCase());

  if (targetCardinality === 'many-to-many') {
    if (currentFkCols.length < 2) return sql;
    const fkSet = new Set(currentFkCols.map((c) => c.toLowerCase()));
    for (const pkCol of currentPkCols) {
      if (!fkSet.has(pkCol.toLowerCase())) {
        updatedSql = toggleColumnConstraintInSql(updatedSql, fromTable, pkCol, 'PRIMARY KEY', false);
      }
    }
    for (const fkCol of currentFkCols) {
      updatedSql = toggleColumnConstraintInSql(updatedSql, fromTable, fkCol, 'PRIMARY KEY', true);
      updatedSql = toggleColumnConstraintInSql(updatedSql, fromTable, fkCol, 'UNIQUE', false);
    }
    return updatedSql;
  }

  if (targetCardinality === 'inheritance') {
    for (const pkCol of currentPkCols) {
      if (pkCol.toLowerCase() !== fromCol.toLowerCase()) {
        updatedSql = toggleColumnConstraintInSql(updatedSql, fromTable, pkCol, 'PRIMARY KEY', false);
      }
    }
    if (!isFromColPk) {
      updatedSql = toggleColumnConstraintInSql(updatedSql, fromTable, fromCol, 'PRIMARY KEY', true);
    }
    updatedSql = toggleColumnConstraintInSql(updatedSql, fromTable, fromCol, 'UNIQUE', false);
    return updatedSql;
  }

  if (isFromColPk) {
    updatedSql = toggleColumnConstraintInSql(updatedSql, fromTable, fromCol, 'PRIMARY KEY', false);
  }

  const shouldBeUnique = targetCardinality === 'one-to-one' || targetCardinality === 'zero-to-one';
  const shouldBeNotNull = targetCardinality === 'one-to-one' || targetCardinality === 'zero-to-many';

  updatedSql = toggleColumnConstraintInSql(updatedSql, fromTable, fromCol, 'UNIQUE', shouldBeUnique);
  updatedSql = toggleColumnConstraintInSql(updatedSql, fromTable, fromCol, 'NOT NULL', shouldBeNotNull);

  return updatedSql;
}
