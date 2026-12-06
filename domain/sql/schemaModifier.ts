/**
 * Substitui o nome de uma tabela em um script SQL preservando
 * a formatação original e atualizando referências de Foreign Key.
 */
export function replaceTableNameInSql(
  sql: string,
  oldName: string,
  newName: string,
  targetTableIndex?: number,
  originalTableName?: string
): string {
  if (!sql || oldName === newName) {
    return sql;
  }

  const escapeRegExp = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const targetRefs = Array.from(new Set([oldName, originalTableName].filter(Boolean)));
  const refPattern = targetRefs.map(escapeRegExp).join('|');

  if (!oldName) {
    // Restaurando a partir do vazio sem duplicar espaços nem colar no parêntese "("
    let updatedSql = sql;
    if (targetTableIndex !== undefined && targetTableIndex >= 0) {
      let currentIdx = 0;
      const anyCreateRegex = /(\bCREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+(?:[`"'\[]?[^\s(`"'\]]+\.)?[`"'\[]?)([^\s(`"'\].]*)([`"'\]?\s*[\(\s])/gi;
      updatedSql = sql.replace(anyCreateRegex, (fullMatch, p1, p2, p3) => {
        if (currentIdx++ === targetTableIndex) {
          const cleanP1 = p1.endsWith('  ') ? p1.slice(0, -1) : p1;
          const cleanP3 = p3.startsWith('(') ? ` ${p3}` : p3;
          return `${cleanP1}${newName}${cleanP3}`;
        }
        return fullMatch;
      });
    } else {
      const emptyCreateRegex = /(\bCREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+)\s*(\()/i;
      updatedSql = sql.replace(emptyCreateRegex, `$1${newName} $2`);
    }

    if (newName && refPattern) {
      const referencesRegex = new RegExp(
        `(\\bREFERENCES\\s+(?:[\`"'\\\\[]?[^\\s(\`"'\\\\]]+\\.)?[\`"'\\\\[]?)(${refPattern})([\`"'\\\\]?\\s*\\()`,
        'gi'
      );
      updatedSql = updatedSql.replace(referencesRegex, `$1${newName}$3`);
    }

    return updatedSql;
  }

  const escapedOld = escapeRegExp(oldName);

  if (!newName) {
    // Removendo o nome da tabela mantendo o espaçamento limpo antes do "("
    if (targetTableIndex !== undefined && targetTableIndex >= 0) {
      let currentIdx = 0;
      const anyCreateRegex = /(\bCREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+(?:[`"'\[]?[^\s(`"'\]]+\.)?[`"'\[]?)([^\s(`"'\].]*)([`"'\]?\s*[\(\s])/gi;
      return sql.replace(anyCreateRegex, (fullMatch, p1, p2, p3) => {
        if (currentIdx++ === targetTableIndex) {
          return `${p1}${p3}`;
        }
        return fullMatch;
      });
    }

    const removeTableRegex = new RegExp(
      `(\\bCREATE\\s+TABLE(?:\\s+IF\\s+NOT\\s+EXISTS)?\\s+(?:[\`"'\\[]?[^\\s(\`"'\\]]+\\.)?)[[\`"'\\[]?${escapedOld}[\`"'\\]]?\\s*([\\(\\s])`,
      'i'
    );
    return sql.replace(removeTableRegex, `$1$2`);
  }

  if (targetTableIndex !== undefined && targetTableIndex >= 0) {
    // Substitui especificamente o N-ésimo bloco CREATE TABLE para nunca colidir quando dois nomes ficam iguais temporariamente
    let currentIdx = 0;
    const anyCreateRegex = /(\bCREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+(?:[`"'\[]?[^\s(`"'\]]+\.)?[`"'\[]?)([^\s(`"'\].]*)([`"'\]?\s*[\(\s])/gi;
    const updatedSql = sql.replace(anyCreateRegex, (fullMatch, p1, p2, p3) => {
      if (currentIdx++ === targetTableIndex) {
        return `${p1}${newName}${p3}`;
      }
      return fullMatch;
    });
    if (newName && refPattern) {
      const referencesRegex = new RegExp(
        `(\\bREFERENCES\\s+(?:[\`"'\\\\[]?[^\\s(\`"'\\\\]]+\\.)?[\`"'\\\\[]?)(${refPattern})([\`"'\\\\]?\\s*\\()`,
        'gi'
      );
      return updatedSql.replace(referencesRegex, `$1${newName}$3`);
    }
    return updatedSql;
  }

  const createTableRegex = new RegExp(
    `(\\bCREATE\\s+TABLE(?:\\s+IF\\s+NOT\\s+EXISTS)?\\s+(?:[\`"'\\[]?[^\\s(\`"'\\]]+\\.)?[\`"'\\[]?)(${escapedOld})([\`"'\\]?\\s*[\\(\\s])`,
    'i'
  );
  let updatedSql = sql.replace(createTableRegex, `$1${newName}$3`);

  if (newName && refPattern) {
    const referencesRegex = new RegExp(
      `(\\bREFERENCES\\s+(?:[\`"'\\\\[]?[^\\s(\`"'\\\\]]+\\.)?[\`"'\\\\[]?)(${refPattern})([\`"'\\\\]?\\s*\\()`,
      'gi'
    );
    updatedSql = updatedSql.replace(referencesRegex, `$1${newName}$3`);
  }

  return updatedSql;
}


/**
 * Localiza os limites (prefix, body, suffix) do bloco CREATE TABLE de uma tabela,
 * respeitando parênteses aninhados (como VARCHAR(20), DECIMAL(10,2)) e strings/comentários.
 */
export function extractTableBlock(sql: string, tableName: string): { prefix: string; body: string; suffix: string } | null {
  if (!sql || !tableName) return null;

  const escapeRegExp = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedTable = escapeRegExp(tableName);

  const startRegex = new RegExp(
    `\\bCREATE\\s+TABLE(?:\\s+IF\\s+NOT\\s+EXISTS)?\\s+(?:[\`"'\\[]?[^\\s(\`"'\\]]+\\.)?[\`"'\\[]?${escapedTable}[\`"'\\]]?\\s*\\(`,
    'i'
  );
  const startMatch = startRegex.exec(sql);
  if (!startMatch) return null;

  const startIndex = startMatch.index + startMatch[0].length;
  let depth = 1;
  let inString = false;
  let stringChar = '';
  let inLineComment = false;
  let inBlockComment = false;
  let endIndex = -1;

  for (let i = startIndex; i < sql.length; i++) {
    const ch = sql[i];
    const nextCh = sql[i + 1] || '';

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
      } else if (ch === stringChar && sql[i - 1] !== '\\') {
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
    } else if (ch === ')') {
      depth--;
      if (depth === 0) {
        endIndex = i;
        break;
      }
    }
  }

  if (endIndex === -1) {
    const nextCloseMatch = sql.slice(startIndex).search(/\);/);
    if (nextCloseMatch !== -1) {
      endIndex = startIndex + nextCloseMatch;
    } else {
      return null;
    }
  }

  return {
    prefix: sql.substring(0, startIndex),
    body: sql.substring(startIndex, endIndex),
    suffix: sql.substring(endIndex),
  };
}

/**
 * Localiza o bloco CREATE TABLE correspondente e renomeia uma coluna específica,
 * mantendo as constraints (PRIMARY KEY, FOREIGN KEY, UNIQUE) sincronizadas mesmo
 * quando a coluna for temporariamente apagada pelo usuário durante a digitação.
 */
export function replaceColumnNameInSql(
  sql: string,
  tableName: string,
  oldColName: string,
  newColName: string,
  originalColName?: string,
  targetColIndex?: number
): string {
  if (!sql || oldColName === newColName || !tableName) {
    return sql;
  }

  const block = extractTableBlock(sql, tableName);
  if (!block) return sql;

  const { prefix, body, suffix } = block;
  const escapeRegExp = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  let updatedBody = body;

  if (!oldColName) {
    // Restaurando nome a partir do estado vazio:
    // Se sabemos o índice da coluna ou se localizamos a definição cuja primeira palavra já é tipo/constraint
    const TABLE_CONSTRAINTS = /^(?:PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|CONSTRAINT|INDEX|KEY)\b/i;
    const defs: Array<{ text: string; start: number; end: number }> = [];
    let depth = 0;
    let start = 0;
    let inString = false;
    let stringChar = '';
    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      if (inString) {
        if (ch === '\n') inString = false;
        else if (ch === stringChar && body[i - 1] !== '\\') inString = false;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        inString = true;
        stringChar = ch;
        continue;
      }
      if (ch === '(') depth++;
      else if (ch === ')') { if (depth > 0) depth--; }
      else if (ch === ',') {
        const rest = body.slice(i + 1);
        const isLineEndComma = rest.search(/[\r\n]/) !== -1 &&
          (rest.search(/[\r\n]/) < rest.search(/\S/) || rest.search(/\S/) === -1);
        if (depth === 0 || isLineEndComma) {
          defs.push({ text: body.substring(start, i), start, end: i });
          start = i + 1;
          depth = 0;
        }
      }
    }
    defs.push({ text: body.substring(start), start, end: body.length });

    const colDefs = defs.filter((d) => !TABLE_CONSTRAINTS.test(d.text.trim().replace(/^--.*$/gm, '').trim()));
    const targetDef =
      targetColIndex !== undefined && colDefs[targetColIndex]
        ? colDefs[targetColIndex]
        : colDefs.find((d) => {
            return /^[ \t]*\n?[ \t]*(?:[`"']{2}|[ \t]{2,})[A-Za-z_]/.test(d.text);
          }) || colDefs[0];

    if (targetDef) {
      const defContent = targetDef.text;
      // Caso tenhamos aspas vazias como `` ou "" deixadas ao apagar o nome entre backticks
      const emptyQuotesMatch = defContent.match(/^(\s*)([`"'])\2(\s*)/);
      if (emptyQuotesMatch) {
        const leadingWs = emptyQuotesMatch[1];
        const quote = emptyQuotesMatch[2];
        const afterWs = emptyQuotesMatch[3] || ' ';
        const rest = defContent.slice(emptyQuotesMatch[0].length);
        const newDefText = `${leadingWs}${quote}${newColName}${quote}${afterWs}${rest}`;
        updatedBody = body.substring(0, targetDef.start) + newDefText + body.substring(targetDef.end);
      } else {
        const firstWordMatch = defContent.match(/^(\s*)(\S+)/);
        if (firstWordMatch) {
          const leadingWs = firstWordMatch[1];
          const normalizedWs = leadingWs.replace(/([ \t]+)$/, (spaces) =>
            spaces.length > 2 ? spaces.slice(0, 2) : spaces
          );
          const newDefText = `${normalizedWs}${newColName} ${defContent.slice(leadingWs.length)}`;
          updatedBody = body.substring(0, targetDef.start) + newDefText + body.substring(targetDef.end);
        }
      }
    }
  } else {
    const TABLE_CONSTRAINTS = /^(?:PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|CONSTRAINT|INDEX|KEY)\b/i;
    const defs: Array<{ text: string; start: number; end: number }> = [];
    let depth = 0;
    let start = 0;
    let inString = false;
    let stringChar = '';
    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      if (inString) {
        if (ch === '\n') inString = false;
        else if (ch === stringChar && body[i - 1] !== '\\') inString = false;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        inString = true;
        stringChar = ch;
        continue;
      }
      if (ch === '(') depth++;
      else if (ch === ')') { if (depth > 0) depth--; }
      else if (ch === ',') {
        const rest = body.slice(i + 1);
        const isLineEndComma = rest.search(/[\r\n]/) !== -1 &&
          (rest.search(/[\r\n]/) < rest.search(/\S/) || rest.search(/\S/) === -1);
        if (depth === 0 || isLineEndComma) {
          defs.push({ text: body.substring(start, i), start, end: i });
          start = i + 1;
          depth = 0;
        }
      }
    }
    defs.push({ text: body.substring(start), start, end: body.length });
    const colDefs = defs.filter((d) => !TABLE_CONSTRAINTS.test(d.text.trim().replace(/^--.*$/gm, '').trim()));
    const targetDef =
      targetColIndex !== undefined && colDefs[targetColIndex]
        ? colDefs[targetColIndex]
        : null;

    if (targetDef) {
      // Substitui exclusivamente o nome da coluna alvo no início de targetDef
      const defText = targetDef.text;
      const leadingColRegex = /^(\s*)([`"']?)[^\s,;()]+(\2)(\s*)/;
      const newDefText = defText.replace(leadingColRegex, (_m, p1, quote, _p3, p4) => {
        const afterSpace = p4 || ' ';
        return `${p1}${quote}${newColName}${quote}${newColName ? afterSpace : ''}`;
      });
      updatedBody = body.substring(0, targetDef.start) + newDefText + body.substring(targetDef.end);
    } else {
      const escapedCol = escapeRegExp(oldColName);
      const colDefRegex = new RegExp(
        `(^|[\\n,(;]\\s*)([\`"']?)(${escapedCol})\\2(?=\\s|$|[,;)])`,
        'i'
      );
      if (!newColName) {
        // Remove tanto o nome quanto eventuais aspas/backticks ao redor quando o campo fica vazio
        updatedBody = updatedBody.replace(colDefRegex, `$1`);
      } else {
        updatedBody = updatedBody.replace(colDefRegex, (_m, p1, quote, _col, offset, fullStr) => {
          const nextCh = fullStr[offset + _m.length] || '';
          const needsSpace = Boolean(nextCh && !/[\s,;)]/.test(nextCh));
          return `${p1}${quote}${newColName}${quote}${needsSpace ? ' ' : ''}`;
        });
      }
    }
  }

  // Atualiza constraints internas (PRIMARY KEY, FOREIGN KEY, UNIQUE) e referências externas
  let updatedPrefix = prefix;
  let updatedSuffix = suffix;
  const targetConstraintCol = (!oldColName && originalColName) ? originalColName : oldColName;
  if (targetConstraintCol && newColName && targetConstraintCol !== newColName) {
    const escapedTarget = escapeRegExp(targetConstraintCol);
    const pkFkColRegex = new RegExp(
      `(\\b(?:PRIMARY\\s+KEY|FOREIGN\\s+KEY|UNIQUE)\\s*\\([^)]*\\b[\`"'\\[]?)(${escapedTarget})([\`"'\\]]?\\b)`,
      'gi'
    );
    updatedBody = updatedBody.replace(pkFkColRegex, `$1${newColName}$3`);

    // Atualiza referências externas em outras tabelas: REFERENCES tableName(targetCol)
    const escapedTable = escapeRegExp(tableName);
    const foreignRefRegex = new RegExp(
      `(\\bREFERENCES\\s+(?:[\`"'\\[]?[^\\s(\`"'\\]]+\\.)?[\`"'\\[]?${escapedTable}[\`"'\\]]?\\s*\\([^)]*\\b[\`"'\\[]?)(${escapedTarget})([\`"'\\]]?\\b)`,
      'gi'
    );
    updatedPrefix = updatedPrefix.replace(foreignRefRegex, `$1${newColName}$3`);
    updatedBody = updatedBody.replace(foreignRefRegex, `$1${newColName}$3`);
    updatedSuffix = updatedSuffix.replace(foreignRefRegex, `$1${newColName}$3`);
  }

  return `${updatedPrefix}${updatedBody}${updatedSuffix}`;
}

/**
 * Localiza com precisão o intervalo (start, end) do tipo de uma coluna dentro do corpo da tabela.
 * Respeita parênteses (ex: ENUM('a','b'), DECIMAL(10,2)) e aspas sem quebrar em vírgulas internas.
 */
function findColumnTypeRange(body: string, colName: string, oldType?: string): { start: number; end: number } | null {
  const escapedCol = colName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const colStartRegex = new RegExp(`(?:^|[\\n,(;])([ \\t]*[\`"']?${escapedCol}[\`"']?(?:[ \\t]+|(?=[,;\\r\\n]|$)))`, 'i');
  const match = body.match(colStartRegex);
  if (!match || match.index === undefined) return null;

  const typeStart = match.index + match[0].length;

  // Se sabemos o oldType exato (não vazio) e ele corresponde ao início de typeStart, o intervalo é deterministicamente exato
  if (oldType && body.slice(typeStart, typeStart + oldType.length) === oldType) {
    return { start: typeStart, end: typeStart + oldType.length };
  }

  let depth = 0;
  let inString = false;
  let stringChar = '';
  let typeEnd = body.length;

  const CONSTRAINT_WORDS = new Set([
    'primary', 'key', 'not', 'null', 'unique', 'default', 'check', 'references',
    'constraint', 'collate', 'auto_increment', 'autoincrement', 'identity',
    'generated', 'comment', 'masked', 'encrypted'
  ]);

  // Se a primeira palavra logo após o nome da coluna já for uma constraint, o tipo está vazio
  const initialRemaining = body.slice(typeStart).trimStart();
  const initialFirstWord = initialRemaining.split(/[\s,;()]/)[0].toLowerCase();
  if (CONSTRAINT_WORDS.has(initialFirstWord)) {
    return { start: typeStart, end: typeStart };
  }

  for (let i = typeStart; i < body.length; i++) {
    const ch = body[i];

    if (ch === '\n' || ch === ';') {
      typeEnd = i;
      break;
    }

    if (inString) {
      if (ch === stringChar && body[i - 1] !== '\\') {
        inString = false;
      } else {
        // Durante digitação transitória de uma aspa aberta (ex: ENUM('), não engolir constraints da coluna
        if (/\s/.test(ch)) {
          const remaining = body.slice(i).trimStart();
          const firstWord = remaining.split(/[\s,;()]/)[0].toLowerCase();
          if (CONSTRAINT_WORDS.has(firstWord)) {
            typeEnd = i;
            break;
          }
        }
      }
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
      if (depth > 0) {
        depth--;
        continue;
      } else {
        typeEnd = i;
        break;
      }
    }

    if (ch === ',') {
      const afterComma = body.slice(i + 1);
      const trimmedAfter = afterComma.trimStart();
      const isFollowedByNewline = afterComma.search(/[\r\n]/) !== -1 &&
        (afterComma.search(/[\r\n]/) < afterComma.search(/\S/) || afterComma.search(/\S/) === -1);
      const nextWord = trimmedAfter.split(/[\s,;()]/)[0].toLowerCase();
      if (depth === 0 || isFollowedByNewline || CONSTRAINT_WORDS.has(nextWord)) {
        typeEnd = i;
        break;
      }
    }

    if (/\s/.test(ch)) {
      const remaining = body.slice(i).trimStart();
      const firstWord = remaining.split(/[\s,;()]/)[0].toLowerCase();
      if (CONSTRAINT_WORDS.has(firstWord)) {
        typeEnd = i;
        break;
      }
    }
  }

  // Se por qualquer motivo uma vírgula ao final da linha foi engolida em rascunho com parênteses/aspas abertos,
  // recua o typeEnd para preservá-la intacta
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
 * Adiciona uma nova coluna ao final das definições de uma tabela no SQL,
 * mantendo a indentação e adicionando a vírgula necessária na linha anterior.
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
  const lines = body.split('\n');

  let lastNonEmptyIdx = lines.length - 1;
  while (lastNonEmptyIdx >= 0 && !lines[lastNonEmptyIdx].trim()) {
    lastNonEmptyIdx--;
  }

  if (lastNonEmptyIdx < 0) {
    return `${prefix}\n  ${colDefinition}\n${suffix}`;
  }

  const TABLE_CONSTRAINT_LINE = /^(?:CONSTRAINT|PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|INDEX|KEY|FULLTEXT|SPATIAL)\b/i;

  // Recua sobre constraints de tabela (e comentários/linhas em branco que as precedem)
  // para inserir a nova coluna sempre acima das constraints no rodapé
  let insertAfterIdx = lastNonEmptyIdx;
  let hasTrailingConstraints = false;
  while (insertAfterIdx >= 0) {
    const trimmed = lines[insertAfterIdx].trim();
    if (!trimmed || trimmed.startsWith('--')) {
      insertAfterIdx--;
      continue;
    }
    if (TABLE_CONSTRAINT_LINE.test(trimmed)) {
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

  let updatedTargetLine = targetLine;
  const trailingCommentMatch = targetLine.match(/(\s*--.*)$/);
  if (trailingCommentMatch) {
    const codePart = targetLine.slice(0, trailingCommentMatch.index).trimEnd();
    const commentPart = trailingCommentMatch[1];
    if (!codePart.endsWith(',')) {
      updatedTargetLine = `${codePart},${commentPart}`;
    }
  } else {
    const trimmed = targetLine.trimEnd();
    if (!trimmed.endsWith(',')) {
      updatedTargetLine = `${trimmed},`;
    }
  }

  lines[insertAfterIdx] = updatedTargetLine;
  const newColLine = hasTrailingConstraints ? `${indent}${colDefinition},` : `${indent}${colDefinition}`;
  lines.splice(insertAfterIdx + 1, 0, newColLine);

  const newBody = lines.join('\n');
  return `${prefix}${newBody}${suffix}`;
}

/**
 * Remove uma tabela inteira do script SQL, incluindo sua instrução CREATE TABLE,
 * mantendo o espaçamento do arquivo limpo.
 */
export function removeTableFromSql(sql: string, tableName: string): string {
  if (!sql || !tableName) return sql;
  const escapeRegExp = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedTable = escapeRegExp(tableName);

  const regex = new RegExp(
    `([ \\t]*\\n)?\\bCREATE\\s+TABLE(?:\\s+IF\\s+NOT\\s+EXISTS)?\\s+(?:[\`"'\\[]?[^\\s(\`"'\\]]+\\.)?[\`"'\\[]?${escapedTable}[\`"'\\]]?[^;]*;?([ \\t]*\\n)?`,
    'i'
  );
  const updated = sql.replace(regex, '');
  return updated.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Remove uma coluna de uma tabela preservando a formatação do SQL,
 * seja ele multilinha com indentação ou minificado em uma única linha.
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
  const body = /\bPRIMARY\s+KEY\s*\(/i.test(rawBody)
    ? togglePrimaryKeyInTableBody(rawBody, colName, false)
    : rawBody;
  const TABLE_CONSTRAINTS = /^(?:PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|CONSTRAINT|INDEX|KEY)\b/i;
  const defs: Array<{ text: string }> = [];
  let dDepth = 0;
  let start = 0;
  let dInString = false;
  let dStringChar = '';

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (dInString) {
      if (ch === '\n') dInString = false;
      else if (ch === dStringChar && body[i - 1] !== '\\') dInString = false;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      dInString = true;
      dStringChar = ch;
      continue;
    }
    if (ch === '(') dDepth++;
    else if (ch === ')') { if (dDepth > 0) dDepth--; }
    else if (ch === ',') {
      const rest = body.slice(i + 1);
      const isLineEndComma = rest.search(/[\r\n]/) !== -1 &&
        (rest.search(/[\r\n]/) < rest.search(/\S/) || rest.search(/\S/) === -1);
      if (dDepth === 0 || isLineEndComma) {
        defs.push({ text: body.substring(start, i) });
        start = i + 1;
        dDepth = 0;
      }
    }
  }
  defs.push({ text: body.substring(start) });

  let colIndexCount = 0;
  let targetIdx = -1;

  for (let i = 0; i < defs.length; i++) {
    const d = defs[i];
    const clean = d.text.trim().replace(/^--.*$/gm, '').trim();
    if (!clean) continue;

    const isConstraint = TABLE_CONSTRAINTS.test(clean);
    if (!isConstraint) {
      const colMatch = clean.match(/^[`"']?([A-Za-z0-9_]+)[`"']?/);
      const parsedColName = colMatch ? colMatch[1] : '';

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
  }

  if (targetIdx === -1) return sql;

  const remainingDefs = defs.filter((_, idx) => idx !== targetIdx);
  const isMultiline = body.includes('\n');

  if (isMultiline) {
    const formatted = remainingDefs
      .map(d => d.text.replace(/\r?\n/g, '').trimEnd())
      .filter(t => t.trim().length > 0)
      .map((t, idx, arr) => {
        const clean = t.replace(/,\s*$/, '');
        return idx < arr.length - 1 ? `${clean},` : clean;
      })
      .join('\n');

    return formatted.length > 0 ? `${prefix}\n${formatted}\n${suffix}` : `${prefix}\n${suffix}`;
  } else {
    const formatted = remainingDefs
      .map(d => d.text.trim().replace(/,\s*$/, ''))
      .filter(t => t.length > 0)
      .join(', ');

    return `${prefix}${formatted}${suffix}`;
  }
}

export type ColumnConstraintType = 'PRIMARY KEY' | 'NOT NULL' | 'UNIQUE' | 'AUTO_INCREMENT';

const CONSTRAINT_REGEX_MAP: Record<ColumnConstraintType, RegExp> = {
  'PRIMARY KEY': /\s+\bPRIMARY\s+KEY\b/i,
  'NOT NULL': /\s+\bNOT\s+NULL\b/i,
  'UNIQUE': /\s+\bUNIQUE\b/i,
  'AUTO_INCREMENT': /\s+\b(?:AUTO_INCREMENT|AUTOINCREMENT)\b/i,
};

function splitTopLevelDefs(body: string): string[] {
  const defs: string[] = [];
  let start = 0;
  let depth = 0;
  let inString = false;
  let stringChar = '';

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inString) {
      if (ch === stringChar && body[i - 1] !== '\\') inString = false;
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
  return defs.filter((d) => d.trim().length > 0);
}

function togglePrimaryKeyInTableBody(body: string, colName: string, enabled: boolean): string {
  const isMultiline = body.includes('\n');
  const rawDefs = splitTopLevelDefs(body);
  const tablePkRegex = /^(?:CONSTRAINT\s+[`"']?\w+[`"']?\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)\s*(?:--.*)?$/i;

  const currentPks: string[] = [];
  const addPkUnique = (name: string) => {
    const clean = name.trim().replace(/^[`"']|[`"']$/g, '');
    if (clean && !currentPks.some((p) => p.toLowerCase() === clean.toLowerCase())) {
      currentPks.push(clean);
    }
  };

  const cleanedDefs: string[] = [];
  for (const def of rawDefs) {
    const trimmed = def.trim();
    const tablePkMatch = trimmed.match(tablePkRegex);
    if (tablePkMatch) {
      tablePkMatch[1].split(',').forEach(addPkUnique);
      continue;
    }

    if (CONSTRAINT_REGEX_MAP['PRIMARY KEY'].test(trimmed)) {
      const withoutLeadingComments = trimmed.replace(/^(?:\s*--[^\n]*\r?\n|\s*\/\*[\s\S]*?\*\/)*/g, '').trim();
      const colNameMatch = withoutLeadingComments.match(/^[`"']?([^`"'\s,(]+)[`"']?/);
      if (colNameMatch) addPkUnique(colNameMatch[1]);
      cleanedDefs.push(def.replace(CONSTRAINT_REGEX_MAP['PRIMARY KEY'], ''));
    } else {
      cleanedDefs.push(def);
    }
  }

  const nextPks = enabled
    ? (currentPks.some((p) => p.toLowerCase() === colName.toLowerCase()) ? currentPks : [...currentPks, colName])
    : currentPks.filter((p) => p.toLowerCase() !== colName.toLowerCase());

  if (nextPks.length === 1) {
    const targetCol = nextPks[0];
    const escapedTarget = targetCol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const targetRegex = new RegExp(`^(?:\\s*--[^\\n]*\\r?\\n|\\s*\\/\\*[\\s\\S]*?\\*\\/)*\\s*[\`"']?${escapedTarget}[\`"']?(?=[\\s])`, 'i');
    for (let i = 0; i < cleanedDefs.length; i++) {
      if (targetRegex.test(cleanedDefs[i])) {
        const trailingMatch = cleanedDefs[i].match(/(\s*(?:--.*)?)$/);
        const trailing = trailingMatch ? trailingMatch[1] : '';
        const content = trailing ? cleanedDefs[i].slice(0, cleanedDefs[i].length - trailing.length) : cleanedDefs[i];
        cleanedDefs[i] = `${content} PRIMARY KEY${trailing}`;
        break;
      }
    }
  } else if (nextPks.length >= 2) {
    const indentMatch = cleanedDefs[0]?.match(/^\r?\n?([ \t]*)/);
    const indent = isMultiline ? (indentMatch?.[1] || '  ') : '';
    cleanedDefs.push(`${indent}PRIMARY KEY (${nextPks.join(', ')})`);
  }

  if (isMultiline) {
    const formatted = cleanedDefs
      .map((d) => d.replace(/^\r?\n/, '').trimEnd())
      .filter((t) => t.trim().length > 0)
      .map((t, idx, arr) => (idx < arr.length - 1 ? `${t},` : t))
      .join('\n');
    return `\n${formatted}\n`;
  }

  return cleanedDefs.map((d) => d.trim()).filter(Boolean).join(', ');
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
  const escapedCol = colName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const colStartRegex = new RegExp(`(?:^|[\\n,(;])([ \\t]*[\`"']?${escapedCol}[\`"']?[ \\t]+)`, 'i');
  const match = body.match(colStartRegex);
  if (!match || match.index === undefined) return sql;

  const defStart = match.index + (match[0].length - match[1].length);
  let defEnd = body.length;
  let depth = 0;
  let inString = false;
  let stringChar = '';

  for (let i = defStart; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\n' || ch === ';') {
      defEnd = i;
      break;
    }
    if (inString) {
      if (ch === stringChar && body[i - 1] !== '\\') inString = false;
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
      defEnd = i;
      break;
    }
  }

  const fullDef = body.slice(defStart, defEnd);
  const trailingMatch = fullDef.match(/(\s*(?:--.*)?)$/);
  const trailing = trailingMatch ? trailingMatch[1] : '';
  let content = trailing ? fullDef.slice(0, fullDef.length - trailing.length) : fullDef;

  const constraintRegex = CONSTRAINT_REGEX_MAP[constraint];
  if (enabled) {
    if (!constraintRegex.test(content)) {
      content = `${content} ${constraint}`;
    }
  } else {
    content = content.replace(constraintRegex, '');
  }

  const updatedBody = body.slice(0, defStart) + content + trailing + body.slice(defEnd);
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
  const TABLE_CONSTRAINTS = /^(?:CONSTRAINT|PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|INDEX|KEY|FULLTEXT|SPATIAL)\b/i;

  // Divide o body em segmentos top-level preservando os offsets exatos no body
  const segments: Array<{ start: number; end: number }> = [];
  let segStart = 0;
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
      segments.push({ start: segStart, end: i });
      segStart = i + 1;
    }
  }
  segments.push({ start: segStart, end: body.length });

  // Para cada segmento, localiza o range exato [contentStart, contentEnd] da definição
  // (pulando espaços/comentários iniciais e comentário inline final) e filtra apenas colunas
  const columnSlots: Array<{ start: number; end: number; text: string }> = [];

  for (const seg of segments) {
    let pos = seg.start;
    const limit = seg.end;

    // Avança espaços e comentários iniciais
    while (pos < limit) {
      if (/\s/.test(body[pos])) {
        pos++;
      } else if (body[pos] === '-' && body[pos + 1] === '-') {
        const nl = body.indexOf('\n', pos);
        pos = nl === -1 || nl >= limit ? limit : nl + 1;
      } else if (body[pos] === '/' && body[pos + 1] === '*') {
        const close = body.indexOf('*/', pos + 2);
        pos = close === -1 || close + 2 >= limit ? limit : close + 2;
      } else {
        break;
      }
    }

    if (pos >= limit) continue;

    // Encontra o fim do conteúdo excluindo comentário inline final (-- ...) e espaços finais
    let contentEnd = limit;
    let sInString = false;
    let sStringChar = '';
    let sInBlockComment = false;
    for (let i = pos; i < limit; i++) {
      const ch = body[i];
      const nextCh = body[i + 1] || '';
      if (sInBlockComment) {
        if (ch === '*' && nextCh === '/') {
          sInBlockComment = false;
          i++;
        }
        continue;
      }
      if (sInString) {
        if (ch === '\n') sInString = false;
        else if (ch === sStringChar && body[i - 1] !== '\\') sInString = false;
        continue;
      }
      if (ch === '/' && nextCh === '*') {
        sInBlockComment = true;
        i++;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        sInString = true;
        sStringChar = ch;
        continue;
      }
      if (ch === '-' && nextCh === '-') {
        contentEnd = i;
        break;
      }
    }

    while (contentEnd > pos && /\s/.test(body[contentEnd - 1])) {
      contentEnd--;
    }

    if (contentEnd <= pos) continue;

    const text = body.slice(pos, contentEnd);
    if (TABLE_CONSTRAINTS.test(text)) continue;

    columnSlots.push({ start: pos, end: contentEnd, text });
  }

  if (fromIndex >= columnSlots.length || toIndex >= columnSlots.length) {
    return sql;
  }

  const reorderedTexts = columnSlots.map((slot) => slot.text);
  const [moved] = reorderedTexts.splice(fromIndex, 1);
  reorderedTexts.splice(toIndex, 0, moved);

  // Reconstrói o body substituindo apenas os ranges exatos dos slots de coluna
  let updatedBody = '';
  let cursor = 0;
  for (let i = 0; i < columnSlots.length; i++) {
    const slot = columnSlots[i];
    updatedBody += body.slice(cursor, slot.start) + reorderedTexts[i];
    cursor = slot.end;
  }
  updatedBody += body.slice(cursor);

  return `${prefix}${updatedBody}${suffix}`;
}



