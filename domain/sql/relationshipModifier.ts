import { extractTableBlock, toggleColumnConstraintInSql } from './schemaModifier';
import {
  appendCommaBeforeTrailingComment,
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

export interface CardinalityOptionMeta {
  value: EditableRelationshipCardinality;
  notation: string;
  label: string;
  hint: string;
}

export const RELATIONSHIP_CARDINALITY_OPTIONS: CardinalityOptionMeta[] = [
  { value: 'zero-to-many', notation: '1 : 0..N', label: 'Um para zero ou muitos', hint: 'Obrigatório' },
  { value: 'optional-many', notation: '0..1 : 0..N', label: 'Zero ou um para zero ou muitos', hint: 'Opcional' },
  { value: 'one-to-one', notation: '1 : 1', label: 'Um para um', hint: 'Obrigatório' },
  { value: 'zero-to-one', notation: '1 : 0..1', label: 'Um para zero ou um', hint: 'Opcional' },
  { value: 'inheritance', notation: 'IS-A', label: 'Herança', hint: 'PK = FK' },
  { value: 'many-to-many', notation: 'N : N', label: 'Muitos para muitos', hint: 'PK composta' },
];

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

/**
 * Adiciona uma constraint FOREIGN KEY no rodapé da tabela de origem,
 * compatível com todos os dialetos SQL e preservando comentários e formatação.
 */
export function addForeignKeyInSql(
  sql: string,
  fromTable: string,
  fromCol: string,
  toTable: string,
  toCol: string
): string {
  if (!sql || !fromTable || !fromCol || !toTable || !toCol) return sql;

  const block = extractTableBlock(sql, fromTable);
  if (!block) return sql;

  const { prefix, body, suffix } = block;
  const segments = splitBodySegments(body);
  const escapedFromCol = escapeRegExp(fromCol);
  const escapedToTable = escapeRegExp(toTable);
  const escapedToCol = escapeRegExp(toCol);

  const duplicateFkRegex = new RegExp(
    `\\bFOREIGN\\s+KEY\\s*\\(\\s*[\`"'\\[]?${escapedFromCol}[\`"'\\]]?\\s*\\)\\s+REFERENCES\\s+(?:[\`"'\\[]?[^\\s(\`"'\\]]+\\.)?[\`"'\\[]?${escapedToTable}[\`"'\\]]?\\s*\\(\\s*[\`"'\\[]?${escapedToCol}[\`"'\\]]?\\s*\\)`,
    'i'
  );
  if (duplicateFkRegex.test(maskSqlComments(body))) {
    return sql;
  }

  const fkClause = `FOREIGN KEY (${fromCol}) REFERENCES ${toTable}(${toCol})`;

  if (!body.includes('\n')) {
    const existing = segments.filter((s) => !s.isEmpty).map((s) => s.text.trim());
    return `${prefix}${[...existing, fkClause].join(', ')}${suffix}`;
  }

  const lines = body.split('\n');
  let lastNonEmptyIdx = lines.length - 1;
  while (lastNonEmptyIdx >= 0 && !lines[lastNonEmptyIdx].trim()) {
    lastNonEmptyIdx--;
  }

  if (lastNonEmptyIdx < 0) {
    return `${prefix}\n  ${fkClause}\n${suffix}`;
  }

  const indentMatch = lines[lastNonEmptyIdx].match(/^(\s*)/);
  const indent = indentMatch ? indentMatch[1] : '  ';
  lines[lastNonEmptyIdx] = appendCommaBeforeTrailingComment(lines[lastNonEmptyIdx]);
  lines.splice(lastNonEmptyIdx + 1, 0, `${indent}${fkClause}`);

  return `${prefix}${lines.join('\n')}${suffix}`;
}
