import { extractTableBlock, toggleColumnConstraintInSql } from './schemaModifier';

export type EditableRelationshipCardinality =
  | 'zero-to-many'
  | 'optional-many'
  | 'one-to-one'
  | 'zero-to-one'
  | 'inheritance';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function splitTopLevelBodyDefs(body: string): string[] {
  const defs: string[] = [];
  let start = 0;
  let depth = 0;
  let inString = false;
  let stringChar = '';
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    const nextCh = body[i + 1] || '';

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && nextCh === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inString) {
      if (ch === '\n') {
        inString = false;
      } else if (ch === stringChar && body[i - 1] !== '\\') {
        inString = false;
      }
      continue;
    }

    if (ch === '-' && nextCh === '-') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && nextCh === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inString = true;
      stringChar = ch;
      continue;
    }
    if (ch === '(') {
      depth++;
      continue;
    }
    if (ch === ')') {
      if (depth > 0) depth--;
      continue;
    }
    if (ch === ',' && depth === 0) {
      defs.push(body.slice(start, i));
      start = i + 1;
    }
  }

  defs.push(body.slice(start));
  return defs;
}

function stripLeadingComments(def: string): string {
  return def
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--[^\n]*/g, '')
    .trim();
}

function rebuildTableBody(defs: string[], isMultiline: boolean): string {
  if (isMultiline) {
    const formatted = defs
      .map((d) => d.replace(/^\r?\n/, '').trimEnd())
      .filter((t) => t.trim().length > 0)
      .map((t, idx, arr) => {
        const clean = t.replace(/,\s*$/, '');
        return idx < arr.length - 1 ? `${clean},` : clean;
      })
      .join('\n');
    return formatted.length > 0 ? `\n${formatted}\n` : '\n';
  }

  return defs
    .map((d) => d.trim().replace(/,\s*$/, ''))
    .filter((t) => t.length > 0)
    .join(', ');
}

/**
 * Remove uma Foreign Key de uma tabela no SQL, suportando tanto
 * constraint de rodapé (`FOREIGN KEY (col) REFERENCES ...`) quanto inline (`col INT REFERENCES ...`).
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
  const defs = splitTopLevelBodyDefs(body);
  const escapedCol = escapeRegExp(fromCol);
  const tableFkRegex = new RegExp(
    `^(?:CONSTRAINT\\s+[\`"'\\[]?[^\\s\`"'\\]]+[\`"'\\]]?\\s+)?FOREIGN\\s+KEY\\s*\\(\\s*[\`"'\\[]?${escapedCol}[\`"'\\]]?\\s*\\)\\s+REFERENCES\\s+(?:[\`"'\\[]?[^\\s(\`"'\\]]+\\.)?[\`"'\\[]?([^\\s(\`"'\\]]+)[\`"'\\]]?`,
    'i'
  );

  // 1. Tenta remover constraint FOREIGN KEY de tabela (rodapé)
  const fkDefIndex = defs.findIndex((def) => {
    const clean = stripLeadingComments(def);
    const match = clean.match(tableFkRegex);
    if (!match) return false;
    if (toTable && match[1].toLowerCase() !== toTable.toLowerCase()) return false;
    return true;
  });

  if (fkDefIndex !== -1) {
    const remaining = defs.filter((_, idx) => idx !== fkDefIndex);
    const updatedBody = rebuildTableBody(remaining, body.includes('\n'));
    return `${prefix}${updatedBody}${suffix}`;
  }

  // 2. Fallback para FK inline na própria coluna (`col INT REFERENCES tabela(id) [ON DELETE ...]`)
  const colStartRegex = new RegExp(`^[\`"'\\[]?${escapedCol}[\`"'\\]]?(?:\\s|$)`, 'i');
  const inlineRefRegex = toTable
    ? new RegExp(
        `\\s+REFERENCES\\s+(?:[\`"'\\[]?[^\\s(\`"'\\]]+\\.)?[\`"'\\[]?${escapeRegExp(toTable)}[\`"'\\]]?\\s*(?:\\([^)]*\\))?(?:\\s+ON\\s+(?:DELETE|UPDATE)\\s+(?:NO\\s+ACTION|RESTRICT|CASCADE|SET\\s+NULL|SET\\s+DEFAULT))*`,
        'i'
      )
    : /\s+REFERENCES\s+(?:[`"'\[]?[^\s(`"'\]]+\.)?[`"'\[]?[^\s(`"'\]]+[`"'\]]?\s*(?:\([^)]*\))?(?:\s+ON\s+(?:DELETE|UPDATE)\s+(?:NO\s+ACTION|RESTRICT|CASCADE|SET\s+NULL|SET\s+DEFAULT))*/i;

  let modifiedInline = false;
  const updatedDefs = defs.map((def) => {
    if (modifiedInline) return def;
    const clean = stripLeadingComments(def);
    if (!colStartRegex.test(clean)) return def;
    if (!inlineRefRegex.test(def)) return def;
    modifiedInline = true;
    return def.replace(inlineRefRegex, '');
  });

  if (!modifiedInline) return sql;

  const updatedBody = rebuildTableBody(updatedDefs, body.includes('\n'));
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
  currentPkCols: string[] = []
): string {
  if (!sql || !fromTable || !fromCol) return sql;

  let updatedSql = sql;
  const isFromColPk = currentPkCols.some((c) => c.toLowerCase() === fromCol.toLowerCase());

  if (targetCardinality === 'inheritance') {
    // Herança exige que a FK seja a única PRIMARY KEY da tabela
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

  // Saindo de herança (ou FK que era PK), remove PRIMARY KEY da coluna FK
  if (isFromColPk) {
    updatedSql = toggleColumnConstraintInSql(updatedSql, fromTable, fromCol, 'PRIMARY KEY', false);
  }

  const shouldBeUnique = targetCardinality === 'one-to-one' || targetCardinality === 'zero-to-one';
  const shouldBeNotNull = targetCardinality === 'one-to-one' || targetCardinality === 'zero-to-many';

  updatedSql = toggleColumnConstraintInSql(updatedSql, fromTable, fromCol, 'UNIQUE', shouldBeUnique);
  updatedSql = toggleColumnConstraintInSql(updatedSql, fromTable, fromCol, 'NOT NULL', shouldBeNotNull);

  return updatedSql;
}
