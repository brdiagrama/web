import {
  appendCommaBeforeTrailingComment,
  escapeRegExp,
  extractLeadingIdentifier,
  locateTableBlock,
  maskSqlComments,
  rebuildTableBodyDefs,
  replaceOutsideComments,
  splitBodySegments,
  TABLE_CONSTRAINT_REGEX,
} from './sqlScanner';

/**
 * Localiza os limites (prefix, body, suffix) do bloco CREATE TABLE de uma tabela,
 * respeitando parênteses aninhados, strings e comentários SQL.
 */
export function extractTableBlock(
  sql: string,
  tableName: string
): { prefix: string; body: string; suffix: string } | null {
  const located = locateTableBlock(sql, tableName);
  if (!located) return null;
  return { prefix: located.prefix, body: located.body, suffix: located.suffix };
}

function updateForeignTableReferences(sql: string, refPattern: string, newName: string): string {
  if (!newName || !refPattern) return sql;
  const referencesRegex = new RegExp(
    `(\\bREFERENCES\\s+(?:[\`"'\\\\[]?[^\\s(\`"'\\\\]]+\\.)?[\`"'\\\\[]?)(${refPattern})([\`"'\\\\]?\\s*\\()`,
    'gi'
  );
  return replaceOutsideComments(sql, referencesRegex, (match, originalSlice) => {
    const p1 = originalSlice.slice(0, match[1].length);
    const p3 = originalSlice.slice(originalSlice.length - match[3].length);
    return `${p1}${newName}${p3}`;
  });
}

/**
 * Substitui o nome de uma tabela em um script SQL preservando
 * a formatação original, comentários e atualizando referências de Foreign Key.
 */
export function replaceTableNameInSql(
  sql: string,
  oldName: string,
  newName: string,
  targetTableIndex?: number,
  originalTableName?: string,
  skipOldRefUpdate = false
): string {
  if (!sql || oldName === newName) {
    return sql;
  }

  const targetRefs = Array.from(
    new Set((skipOldRefUpdate ? [originalTableName] : [oldName, originalTableName]).filter(Boolean))
  );
  const refPattern = targetRefs.map(escapeRegExp).join('|');
  const anyCreateRegex =
    /(\bCREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+(?:[`"'\[]?[^\s(`"'\]]+\.)?[`"'\[]?)([^\s(`"'\].]*)([`"'\]?\s*[\(\s])/gi;

  if (!oldName) {
    let updatedSql = sql;
    if (targetTableIndex !== undefined && targetTableIndex >= 0) {
      let currentIdx = 0;
      updatedSql = replaceOutsideComments(sql, anyCreateRegex, (match, originalSlice) => {
        if (currentIdx++ === targetTableIndex) {
          const rawP1 = originalSlice.slice(0, match[1].length);
          const rawP3 = originalSlice.slice(originalSlice.length - match[3].length);
          const cleanP1 = rawP1.endsWith('  ') ? rawP1.slice(0, -1) : rawP1;
          const cleanP3 = rawP3.startsWith('(') ? ` ${rawP3}` : rawP3;
          return `${cleanP1}${newName}${cleanP3}`;
        }
        return originalSlice;
      });
    } else {
      const emptyCreateRegex = /(\bCREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+)\s*(\()/i;
      updatedSql = replaceOutsideComments(sql, emptyCreateRegex, (match, originalSlice) => {
        const p1 = originalSlice.slice(0, match[1].length);
        const p2 = originalSlice.slice(originalSlice.length - match[2].length);
        return `${p1}${newName} ${p2}`;
      });
    }

    return updateForeignTableReferences(updatedSql, refPattern, newName);
  }

  const escapedOld = escapeRegExp(oldName);

  if (!newName) {
    if (targetTableIndex !== undefined && targetTableIndex >= 0) {
      let currentIdx = 0;
      return replaceOutsideComments(sql, anyCreateRegex, (match, originalSlice) => {
        if (currentIdx++ === targetTableIndex) {
          const p1 = originalSlice.slice(0, match[1].length);
          const p3 = originalSlice.slice(originalSlice.length - match[3].length);
          return `${p1}${p3}`;
        }
        return originalSlice;
      });
    }

    const removeTableRegex = new RegExp(
      `(\\bCREATE\\s+TABLE(?:\\s+IF\\s+NOT\\s+EXISTS)?\\s+(?:[\`"'\\[]?[^\\s(\`"'\\]]+\\.)?)[[\`"'\\[]?${escapedOld}[\`"'\\]]?\\s*([\\(\\s])`,
      'i'
    );
    return replaceOutsideComments(sql, removeTableRegex, (match, originalSlice) => {
      const p1 = originalSlice.slice(0, match[1].length);
      const p2 = originalSlice.slice(originalSlice.length - match[2].length);
      return `${p1}${p2}`;
    });
  }

  if (targetTableIndex !== undefined && targetTableIndex >= 0) {
    let currentIdx = 0;
    const updatedSql = replaceOutsideComments(sql, anyCreateRegex, (match, originalSlice) => {
      if (currentIdx++ === targetTableIndex) {
        const p1 = originalSlice.slice(0, match[1].length);
        const p3 = originalSlice.slice(originalSlice.length - match[3].length);
        return `${p1}${newName}${p3}`;
      }
      return originalSlice;
    });
    return updateForeignTableReferences(updatedSql, refPattern, newName);
  }

  const createTableRegex = new RegExp(
    `(\\bCREATE\\s+TABLE(?:\\s+IF\\s+NOT\\s+EXISTS)?\\s+(?:[\`"'\\[]?[^\\s(\`"'\\]]+\\.)?[\`"'\\[]?)(${escapedOld})([\`"'\\]?\\s*[\\(\\s])`,
    'i'
  );
  const updatedSql = replaceOutsideComments(sql, createTableRegex, (match, originalSlice) => {
    const p1 = originalSlice.slice(0, match[1].length);
    const p3 = originalSlice.slice(originalSlice.length - match[3].length);
    return `${p1}${newName}${p3}`;
  });

  return updateForeignTableReferences(updatedSql, refPattern, newName);
}

/**
 * Localiza o bloco CREATE TABLE correspondente e renomeia uma coluna específica,
 * preservando comentários e mantendo constraints e referências sincronizadas.
 */
export function replaceColumnNameInSql(
  sql: string,
  tableName: string,
  oldColName: string,
  newColName: string,
  originalColName?: string,
  targetColIndex?: number,
  skipOldRefUpdate = false
): string {
  if (!sql || oldColName === newColName || !tableName) {
    return sql;
  }

  const block = extractTableBlock(sql, tableName);
  if (!block) return sql;

  const { prefix, body, suffix } = block;
  const segments = splitBodySegments(body, { splitOnLineEndComma: true });
  const colDefs = segments.filter((s) => !s.isEmpty && !s.isConstraint);

  let updatedBody = body;

  if (!oldColName) {
    const targetDef =
      targetColIndex !== undefined && colDefs[targetColIndex]
        ? colDefs[targetColIndex]
        : colDefs.find((d) => /^(?:[`"']{2}|[ \t]{2,})[A-Za-z_]/.test(d.content)) || colDefs[0];

    if (targetDef) {
      const leadingPrefix = body.substring(targetDef.start, targetDef.contentStart);
      const content = body.substring(targetDef.contentStart, targetDef.end);
      const emptyQuotesMatch = content.match(/^([`"'])\1(\s*)/);

      if (emptyQuotesMatch) {
        const quote = emptyQuotesMatch[1];
        const afterWs = emptyQuotesMatch[2] || ' ';
        const rest = content.slice(emptyQuotesMatch[0].length);
        const newDefText = `${leadingPrefix}${quote}${newColName}${quote}${afterWs}${rest}`;
        updatedBody = body.substring(0, targetDef.start) + newDefText + body.substring(targetDef.end);
      } else {
        const normalizedPrefix = leadingPrefix.replace(/([ \t]+)$/, (spaces) =>
          spaces.length > 2 ? spaces.slice(0, 2) : spaces
        );
        const newDefText = `${normalizedPrefix}${newColName} ${content}`;
        updatedBody = body.substring(0, targetDef.start) + newDefText + body.substring(targetDef.end);
      }
    }
  } else {
    const targetDef =
      (targetColIndex !== undefined && colDefs[targetColIndex] ? colDefs[targetColIndex] : null) ||
      colDefs.find((s) => extractLeadingIdentifier(s.content).toLowerCase() === oldColName.toLowerCase()) ||
      null;

    if (targetDef) {
      const leadingPrefix = body.substring(targetDef.start, targetDef.contentStart);
      const content = body.substring(targetDef.contentStart, targetDef.end);
      const leadingColRegex = /^([`"'\[]?)[^\s,;()\[\]]+([`"'\]]?)(\s*)/;
      const newContent = content.replace(leadingColRegex, (_m, openQuote, closeQuote, afterSpace) => {
        const spacing = afterSpace || ' ';
        if (!newColName) {
          return openQuote && closeQuote ? `${openQuote}${closeQuote}${afterSpace}` : '';
        }
        return `${openQuote}${newColName}${closeQuote}${spacing}`;
      });
      updatedBody = body.substring(0, targetDef.start) + leadingPrefix + newContent + body.substring(targetDef.end);
    }
  }

  let updatedPrefix = prefix;
  let updatedSuffix = suffix;
  const targetConstraintCol = skipOldRefUpdate
    ? (originalColName && originalColName.toLowerCase() !== oldColName.toLowerCase() ? originalColName : '')
    : (!oldColName && originalColName ? originalColName : oldColName);

  if (targetConstraintCol && newColName && targetConstraintCol !== newColName) {
    const escapedTarget = escapeRegExp(targetConstraintCol);
    const pkFkColRegex = new RegExp(
      `(\\b(?:PRIMARY\\s+KEY|FOREIGN\\s+KEY|UNIQUE)\\s*\\([^)]*\\b[\`"'\\[]?)(${escapedTarget})([\`"'\\]]?\\b)`,
      'gi'
    );
    updatedBody = replaceOutsideComments(updatedBody, pkFkColRegex, (match, originalSlice) => {
      const p1 = originalSlice.slice(0, match[1].length);
      const p3 = originalSlice.slice(originalSlice.length - match[3].length);
      return `${p1}${newColName}${p3}`;
    });

    const escapedTable = escapeRegExp(tableName);
    const foreignRefRegex = new RegExp(
      `(\\bREFERENCES\\s+(?:[\`"'\\[]?[^\\s(\`"'\\]]+\\.)?[\`"'\\[]?${escapedTable}[\`"'\\]]?\\s*\\([^)]*\\b[\`"'\\[]?)(${escapedTarget})([\`"'\\]]?\\b)`,
      'gi'
    );
    const replaceRefCol = (match: RegExpExecArray, originalSlice: string) => {
      const p1 = originalSlice.slice(0, match[1].length);
      const p3 = originalSlice.slice(originalSlice.length - match[3].length);
      return `${p1}${newColName}${p3}`;
    };

    updatedPrefix = replaceOutsideComments(updatedPrefix, foreignRefRegex, replaceRefCol);
    updatedBody = replaceOutsideComments(updatedBody, foreignRefRegex, replaceRefCol);
    updatedSuffix = replaceOutsideComments(updatedSuffix, foreignRefRegex, replaceRefCol);
  }

  return `${updatedPrefix}${updatedBody}${updatedSuffix}`;
}

const COLUMN_CONSTRAINT_WORDS = new Set([
  'primary', 'key', 'not', 'null', 'unique', 'default', 'check', 'references',
  'constraint', 'collate', 'auto_increment', 'autoincrement', 'identity',
  'generated', 'comment', 'masked', 'encrypted',
]);

/**
 * Localiza com precisão o intervalo (start, end) do tipo de uma coluna dentro do corpo da tabela,
 * ignorando comentários e respeitando parênteses/aspas.
 */
function findColumnTypeRange(body: string, colName: string, oldType?: string): { start: number; end: number } | null {
  const segments = splitBodySegments(body, { splitOnLineEndComma: true });
  const targetSeg = segments.find(
    (s) => !s.isEmpty && !s.isConstraint && extractLeadingIdentifier(s.content).toLowerCase() === colName.toLowerCase()
  );
  if (!targetSeg) return null;

  const escapedCol = escapeRegExp(colName);
  const colHeaderRegex = new RegExp(`^[\`"'\\[]?${escapedCol}[\`"'\\]]?(?:[ \\t]+|(?=[,;\\r\\n]|$))`, 'i');
  const headerMatch = targetSeg.content.match(colHeaderRegex);
  if (!headerMatch) return null;

  const typeStart = targetSeg.contentStart + headerMatch[0].length;
  const segEnd = targetSeg.contentEnd;

  if (oldType && body.slice(typeStart, typeStart + oldType.length) === oldType) {
    return { start: typeStart, end: typeStart + oldType.length };
  }

  const initialRemaining = body.slice(typeStart, segEnd).trimStart();
  const initialFirstWord = initialRemaining.split(/[\s,;()]/)[0].toLowerCase();
  if (!initialRemaining || COLUMN_CONSTRAINT_WORDS.has(initialFirstWord)) {
    return { start: typeStart, end: typeStart };
  }

  let depth = 0;
  let inString = false;
  let stringChar = '';
  let typeEnd = segEnd;

  for (let i = typeStart; i < segEnd; i++) {
    const ch = body[i];
    const nextCh = body[i + 1] || '';

    if (ch === '\n' || ch === ';') {
      typeEnd = i;
      break;
    }

    if (inString) {
      if (ch === stringChar && body[i - 1] !== '\\') {
        inString = false;
      } else if (/\s/.test(ch)) {
        const remaining = body.slice(i, segEnd).trimStart();
        const firstWord = remaining.split(/[\s,;()]/)[0].toLowerCase();
        if (COLUMN_CONSTRAINT_WORDS.has(firstWord)) {
          typeEnd = i;
          break;
        }
      }
      continue;
    }

    if (ch === '/' && nextCh === '*') {
      typeEnd = i;
      break;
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
      if (depth > 0) {
        depth--;
        continue;
      }
      typeEnd = i;
      break;
    }

    if (ch === ',') {
      const afterComma = body.slice(i + 1, segEnd);
      const trimmedAfter = afterComma.trimStart();
      const nextWord = trimmedAfter.split(/[\s,;()]/)[0].toLowerCase();
      if (depth === 0 || COLUMN_CONSTRAINT_WORDS.has(nextWord)) {
        typeEnd = i;
        break;
      }
    }

    if (/\s/.test(ch)) {
      const remaining = body.slice(i, segEnd).trimStart();
      const firstWord = remaining.split(/[\s,;()]/)[0].toLowerCase();
      if (COLUMN_CONSTRAINT_WORDS.has(firstWord)) {
        typeEnd = i;
        break;
      }
    }
  }

  while (typeEnd > typeStart && /\s/.test(body[typeEnd - 1])) {
    typeEnd--;
  }

  const typeText = body.substring(typeStart, typeEnd);
  const trailingCommaMatch = typeText.match(/,\s*$/);
  if (trailingCommaMatch && trailingCommaMatch.index !== undefined) {
    typeEnd = typeStart + trailingCommaMatch.index;
  }

  return { start: typeStart, end: typeEnd };
}

/**
 * Localiza a coluna em sua respectiva tabela e altera o seu tipo SQL.
 */
export function replaceColumnTypeInSql(
  sql: string,
  tableName: string,
  colName: string,
  oldType: string,
  newType: string
): string {
  if (!sql || !colName || !tableName || oldType === newType) {
    return sql;
  }

  const block = extractTableBlock(sql, tableName);
  if (!block) return sql;

  const { prefix, body, suffix } = block;
  const range = findColumnTypeRange(body, colName, oldType);
  if (!range) return sql;

  let start = range.start;
  let end = range.end;

  if (!newType) {
    const rest = body.slice(end);
    if (/^[\s]*,|^[\s]*$/.test(rest)) {
      if (body[start - 1] === ' ') {
        start--;
      }
    } else if (body[end] === ' ') {
      end++;
    }
  }

  const beforeChar = body[start - 1] || '';
  const needsSpaceBefore = Boolean(newType && beforeChar && !/[\s(]/.test(beforeChar));
  const afterChar = body[end] || '';
  const needsSpaceAfter = Boolean(newType && afterChar && !/[\s,;)]/.test(afterChar));
  const replacement = `${needsSpaceBefore ? ' ' : ''}${newType}${needsSpaceAfter ? ' ' : ''}`;
  const updatedBody = body.substring(0, start) + replacement + body.substring(end);
  return `${prefix}${updatedBody}${suffix}`;
}

/**
 * Adiciona uma nova coluna acima das constraints de tabela no rodapé,
 * preservando indentação, comentários de linha/bloco e vírgulas.
 */
export function addColumnToTableInSql(
  sql: string,
  tableName: string,
  colDefinition: string = 'nova_coluna VARCHAR(100)'
): string {
  if (!sql || !tableName) return sql;

  const block = extractTableBlock(sql, tableName);
  if (!block) return sql;

  const { prefix, body, suffix } = block;

  if (!body.includes('\n')) {
    const segments = splitBodySegments(body).filter((s) => !s.isEmpty);
    if (segments.length === 0) {
      return `${prefix}${colDefinition}${suffix}`;
    }
    let insertPos = segments.length;
    while (insertPos > 0 && segments[insertPos - 1].isConstraint) {
      insertPos--;
    }
    const texts = segments.map((s) => s.text.trim());
    texts.splice(insertPos, 0, colDefinition);
    return `${prefix}${texts.join(', ')}${suffix}`;
  }

  const lines = body.split('\n');
  const maskedLines = maskSqlComments(body).split('\n');

  let lastNonEmptyIdx = lines.length - 1;
  while (lastNonEmptyIdx >= 0 && !lines[lastNonEmptyIdx].trim()) {
    lastNonEmptyIdx--;
  }

  if (lastNonEmptyIdx < 0) {
    return `${prefix}\n  ${colDefinition}\n${suffix}`;
  }

  let insertAfterIdx = lastNonEmptyIdx;
  let hasTrailingConstraints = false;
  while (insertAfterIdx >= 0) {
    const maskedTrimmed = maskedLines[insertAfterIdx].trim();
    if (!maskedTrimmed) {
      insertAfterIdx--;
      continue;
    }
    if (TABLE_CONSTRAINT_REGEX.test(maskedTrimmed)) {
      hasTrailingConstraints = true;
      insertAfterIdx--;
      continue;
    }
    break;
  }

  if (insertAfterIdx < 0) {
    const firstNonEmptyIdx = lines.findIndex((l) => l.trim().length > 0);
    const indentMatch = lines[firstNonEmptyIdx]?.match(/^(\s*)/);
    const indent = indentMatch ? indentMatch[1] : '  ';
    lines.splice(firstNonEmptyIdx, 0, `${indent}${colDefinition},`);
    return `${prefix}${lines.join('\n')}${suffix}`;
  }

  const targetLine = lines[insertAfterIdx];
  const indentMatch = targetLine.match(/^(\s*)/);
  const indent = indentMatch ? indentMatch[1] : '  ';

  lines[insertAfterIdx] = appendCommaBeforeTrailingComment(targetLine);
  const newColLine = hasTrailingConstraints ? `${indent}${colDefinition},` : `${indent}${colDefinition}`;
  lines.splice(insertAfterIdx + 1, 0, newColLine);

  return `${prefix}${lines.join('\n')}${suffix}`;
}

/**
 * Remove uma tabela inteira do script SQL ignorando blocos comentados
 * e ponto-e-vírgula dentro de strings ou comentários.
 */
export function removeTableFromSql(sql: string, tableName: string): string {
  if (!sql || !tableName) return sql;

  const located = locateTableBlock(sql, tableName);
  if (!located) return sql;

  let removeStart = located.statementStart;
  while (removeStart > 0 && (sql[removeStart - 1] === ' ' || sql[removeStart - 1] === '\t')) {
    removeStart--;
  }
  if (removeStart > 0 && sql[removeStart - 1] === '\n') {
    removeStart--;
    if (removeStart > 0 && sql[removeStart - 1] === '\r') {
      removeStart--;
    }
  }

  let removeEnd = located.statementEnd;
  while (removeEnd < sql.length && (sql[removeEnd] === ' ' || sql[removeEnd] === '\t')) {
    removeEnd++;
  }
  if (sql[removeEnd] === '\r' && sql[removeEnd + 1] === '\n') {
    removeEnd += 2;
  } else if (sql[removeEnd] === '\n') {
    removeEnd++;
  }

  const updated = sql.slice(0, removeStart) + sql.slice(removeEnd);
  return updated.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Remove uma coluna de uma tabela preservando comentários e a formatação do SQL.
 */
export function removeColumnFromTableInSql(
  sql: string,
  tableName: string,
  colName: string,
  targetColIndex?: number
): string {
  if (!sql || !tableName || !colName) return sql;

  const block = extractTableBlock(sql, tableName);
  if (!block) return sql;

  const { prefix, body: rawBody, suffix } = block;
  const body = /\bPRIMARY\s+KEY\s*\(/i.test(maskSqlComments(rawBody))
    ? togglePrimaryKeyInTableBody(rawBody, colName, false)
    : rawBody;

  const segments = splitBodySegments(body, { splitOnLineEndComma: true });

  let colIndexCount = 0;
  let targetIdx = -1;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.isEmpty || seg.isConstraint) continue;

    const parsedColName = extractLeadingIdentifier(seg.content);
    if (targetColIndex !== undefined) {
      if (colIndexCount === targetColIndex) {
        targetIdx = i;
        break;
      }
    } else if (parsedColName.toLowerCase() === colName.toLowerCase()) {
      targetIdx = i;
      break;
    }
    colIndexCount++;
  }

  if (targetIdx === -1) return sql;

  const remainingDefs = segments
    .filter((_, idx) => idx !== targetIdx)
    .map((s) => s.text);

  const updatedBody = rebuildTableBodyDefs(remainingDefs, body.includes('\n'));
  return `${prefix}${updatedBody}${suffix}`;
}

export type ColumnConstraintType = 'PRIMARY KEY' | 'NOT NULL' | 'UNIQUE' | 'AUTO_INCREMENT';

const CONSTRAINT_REGEX_MAP: Record<ColumnConstraintType, RegExp> = {
  'PRIMARY KEY': /\s+\bPRIMARY\s+KEY\b/i,
  'NOT NULL': /\s+\bNOT\s+NULL\b/i,
  'UNIQUE': /\s+\bUNIQUE\b/i,
  'AUTO_INCREMENT': /\s+\b(?:AUTO_INCREMENT|AUTOINCREMENT)\b/i,
};

function togglePrimaryKeyInTableBody(body: string, colName: string, enabled: boolean): string {
  const isMultiline = body.includes('\n');
  const segments = splitBodySegments(body);
  const tablePkRegex = /^(?:CONSTRAINT\s+[`"'\[]?\w+[`"'\]]?\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)\s*$/i;

  const currentPks: string[] = [];
  const addPkUnique = (name: string) => {
    const clean = name.trim().replace(/^[`"'\[]|[`"'\]]$/g, '');
    if (clean && !currentPks.some((p) => p.toLowerCase() === clean.toLowerCase())) {
      currentPks.push(clean);
    }
  };

  const cleanedDefs: string[] = [];
  for (const seg of segments) {
    if (seg.isEmpty) {
      if (seg.text.trim()) cleanedDefs.push(seg.text);
      continue;
    }

    const maskedContent = maskSqlComments(seg.content).trim();
    const tablePkMatch = maskedContent.match(tablePkRegex);
    if (tablePkMatch) {
      tablePkMatch[1].split(',').forEach(addPkUnique);
      continue;
    }

    if (!seg.isConstraint && CONSTRAINT_REGEX_MAP['PRIMARY KEY'].test(maskedContent)) {
      const idName = extractLeadingIdentifier(seg.content);
      if (idName) addPkUnique(idName);
      const updatedContent = replaceOutsideComments(seg.content, CONSTRAINT_REGEX_MAP['PRIMARY KEY'], () => '');
      cleanedDefs.push(
        body.slice(seg.start, seg.contentStart) + updatedContent + body.slice(seg.contentEnd, seg.end)
      );
    } else {
      cleanedDefs.push(seg.text);
    }
  }

  const nextPks = enabled
    ? (currentPks.some((p) => p.toLowerCase() === colName.toLowerCase()) ? currentPks : [...currentPks, colName])
    : currentPks.filter((p) => p.toLowerCase() !== colName.toLowerCase());

  if (nextPks.length === 1) {
    const targetCol = nextPks[0];
    for (let i = 0; i < cleanedDefs.length; i++) {
      const [parsedSeg] = splitBodySegments(cleanedDefs[i]);
      if (
        parsedSeg &&
        !parsedSeg.isEmpty &&
        !parsedSeg.isConstraint &&
        extractLeadingIdentifier(parsedSeg.content).toLowerCase() === targetCol.toLowerCase()
      ) {
        const before = cleanedDefs[i].slice(0, parsedSeg.contentEnd);
        const after = cleanedDefs[i].slice(parsedSeg.contentEnd);
        cleanedDefs[i] = `${before} PRIMARY KEY${after}`;
        break;
      }
    }
  } else if (nextPks.length >= 2) {
    const firstNonEmpty = cleanedDefs.find((d) => d.trim().length > 0) || '';
    const indentMatch = firstNonEmpty.match(/^\r?\n?([ \t]*)/);
    const indent = isMultiline ? (indentMatch?.[1] || '  ') : '';
    cleanedDefs.push(`${indent}PRIMARY KEY (${nextPks.join(', ')})`);
  }

  return rebuildTableBodyDefs(cleanedDefs, isMultiline);
}

export function toggleColumnConstraintInSql(
  sql: string,
  tableName: string,
  colName: string,
  constraint: ColumnConstraintType,
  enabled: boolean
): string {
  if (!sql || !tableName || !colName) return sql;

  const block = extractTableBlock(sql, tableName);
  if (!block) return sql;

  const { prefix, body, suffix } = block;

  if (constraint === 'PRIMARY KEY') {
    const updatedBody = togglePrimaryKeyInTableBody(body, colName, enabled);
    return `${prefix}${updatedBody}${suffix}`;
  }

  const segments = splitBodySegments(body, { splitOnLineEndComma: true });
  const targetSeg = segments.find(
    (s) => !s.isEmpty && !s.isConstraint && extractLeadingIdentifier(s.content).toLowerCase() === colName.toLowerCase()
  );
  if (!targetSeg) return sql;

  const constraintRegex = CONSTRAINT_REGEX_MAP[constraint];
  const maskedContent = maskSqlComments(targetSeg.content);
  let updatedContent = targetSeg.content;

  if (enabled) {
    if (!constraintRegex.test(maskedContent)) {
      updatedContent = `${updatedContent} ${constraint}`;
    }
  } else {
    updatedContent = replaceOutsideComments(updatedContent, constraintRegex, () => '');
  }

  const updatedBody = body.slice(0, targetSeg.contentStart) + updatedContent + body.slice(targetSeg.contentEnd);
  return `${prefix}${updatedBody}${suffix}`;
}

/**
 * Reordena uma coluna dentro do bloco CREATE TABLE preservando exatamente
 * a formatação original do SQL (indentação, quebras de linha, comentários,
 * vírgulas e constraints de tabela).
 */
export function reorderColumnInSql(
  sql: string,
  tableName: string,
  fromIndex: number,
  toIndex: number
): string {
  if (!sql || !tableName || fromIndex === toIndex || fromIndex < 0 || toIndex < 0) {
    return sql;
  }

  const block = extractTableBlock(sql, tableName);
  if (!block) return sql;

  const { prefix, body, suffix } = block;
  const columnSlots = splitBodySegments(body).filter((s) => !s.isEmpty && !s.isConstraint);

  if (fromIndex >= columnSlots.length || toIndex >= columnSlots.length) {
    return sql;
  }

  const reorderedTexts = columnSlots.map((slot) => slot.content);
  const [moved] = reorderedTexts.splice(fromIndex, 1);
  reorderedTexts.splice(toIndex, 0, moved);

  let updatedBody = '';
  let cursor = 0;
  for (let i = 0; i < columnSlots.length; i++) {
    const slot = columnSlots[i];
    updatedBody += body.slice(cursor, slot.contentStart) + reorderedTexts[i];
    cursor = slot.contentEnd;
  }
  updatedBody += body.slice(cursor);

  return `${prefix}${updatedBody}${suffix}`;
}
