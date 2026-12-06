export interface TableBlockLocation {
  statementStart: number;
  bodyStart: number;
  bodyEnd: number;
  statementEnd: number;
  prefix: string;
  body: string;
  suffix: string;
}

export interface BodySegment {
  start: number;
  end: number;
  text: string;
  contentStart: number;
  contentEnd: number;
  content: string;
  isEmpty: boolean;
  isConstraint: boolean;
}

export const TABLE_CONSTRAINT_REGEX =
  /^(?:CONSTRAINT|PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|INDEX|KEY|FULLTEXT|SPATIAL)\b/i;

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Substitui comentários SQL (`-- ...` e `/* ... *\/`) por espaços mantendo
 * exatamente o mesmo comprimento e as mesmas quebras de linha (\r, \n).
 * Permite buscar/casar padrões com offsets 1:1 no SQL original sem nunca
 * falsamente casar texto dentro de comentários.
 */
export function maskSqlComments(sql: string): string {
  if (!sql) return sql;

  const chars = new Array<string>(sql.length);
  let inString = false;
  let stringChar = '';
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const nextCh = sql[i + 1] || '';

    if (inLineComment) {
      if (ch === '\n' || ch === '\r') {
        chars[i] = ch;
        if (ch === '\n') inLineComment = false;
      } else {
        chars[i] = ' ';
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && nextCh === '/') {
        chars[i] = ' ';
        chars[i + 1] = ' ';
        inBlockComment = false;
        i++;
      } else {
        chars[i] = ch === '\n' || ch === '\r' ? ch : ' ';
      }
      continue;
    }

    if (inString) {
      chars[i] = ch;
      if (ch === '\n') {
        inString = false;
      } else if (ch === stringChar && sql[i - 1] !== '\\') {
        inString = false;
      }
      continue;
    }

    if (ch === '-' && nextCh === '-') {
      inLineComment = true;
      chars[i] = ' ';
      chars[i + 1] = ' ';
      i++;
      continue;
    }

    if (ch === '/' && nextCh === '*') {
      inBlockComment = true;
      chars[i] = ' ';
      chars[i + 1] = ' ';
      i++;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      inString = true;
      stringChar = ch;
      chars[i] = ch;
      continue;
    }

    chars[i] = ch;
  }

  return chars.join('');
}

/**
 * Executa substituições de regex apenas fora de comentários SQL,
 * preservando comentários no texto original.
 */
export function replaceOutsideComments(
  sql: string,
  regex: RegExp,
  replacer: (match: RegExpExecArray, originalSlice: string) => string
): string {
  if (!sql) return sql;

  const masked = maskSqlComments(sql);
  const isGlobal = regex.flags.includes('g');
  const flags = isGlobal ? regex.flags : `${regex.flags}g`;
  const re = new RegExp(regex.source, flags);

  let result = '';
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(masked)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    const replacement = replacer(match, sql.slice(start, end));
    result += sql.slice(cursor, start) + replacement;
    cursor = end;
    if (!isGlobal) break;
    if (match[0].length === 0) re.lastIndex++;
  }

  if (cursor === 0) return sql;
  return result + sql.slice(cursor);
}

/**
 * Localiza os limites exatos do bloco CREATE TABLE de uma tabela,
 * ignorando blocos comentados, strings e parênteses aninhados.
 */
export function locateTableBlock(sql: string, tableName: string): TableBlockLocation | null {
  if (!sql || !tableName) return null;

  const masked = maskSqlComments(sql);
  const escapedTable = escapeRegExp(tableName);
  const startRegex = new RegExp(
    `\\bCREATE\\s+TABLE(?:\\s+IF\\s+NOT\\s+EXISTS)?\\s+(?:[\`"'\\[]?[^\\s(\`"'\\]]+\\.)?[\`"'\\[]?${escapedTable}[\`"'\\]]?\\s*\\(`,
    'i'
  );
  const startMatch = startRegex.exec(masked);
  if (!startMatch) return null;

  const statementStart = startMatch.index;
  const bodyStart = startMatch.index + startMatch[0].length;

  let depth = 1;
  let inString = false;
  let stringChar = '';
  let bodyEnd = -1;

  for (let i = bodyStart; i < masked.length; i++) {
    const ch = masked[i];

    if (inString) {
      if (ch === '\n') {
        inString = false;
      } else if (ch === stringChar && masked[i - 1] !== '\\') {
        inString = false;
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
    } else if (ch === ')') {
      depth--;
      if (depth === 0) {
        bodyEnd = i;
        break;
      }
    }
  }

  if (bodyEnd === -1) {
    const nextCloseMatch = masked.slice(bodyStart).search(/\);/);
    if (nextCloseMatch !== -1) {
      bodyEnd = bodyStart + nextCloseMatch;
    } else {
      return null;
    }
  }

  // Avança até o fim da instrução (opções pós-parêntese como ENGINE=InnoDB até ';')
  let statementEnd = bodyEnd + 1;
  let afterInString = false;
  let afterStringChar = '';
  for (let i = bodyEnd + 1; i < masked.length; i++) {
    const ch = masked[i];
    if (afterInString) {
      if (ch === '\n') afterInString = false;
      else if (ch === afterStringChar && masked[i - 1] !== '\\') afterInString = false;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      afterInString = true;
      afterStringChar = ch;
      continue;
    }
    if (ch === ';') {
      statementEnd = i + 1;
      break;
    }
    // Se encontrou outra instrução CREATE sem ';' anterior, para logo após ')'
    if (/\S/.test(ch) && /^CREATE\b/i.test(masked.slice(i))) {
      break;
    }
  }

  return {
    statementStart,
    bodyStart,
    bodyEnd,
    statementEnd,
    prefix: sql.substring(0, bodyStart),
    body: sql.substring(bodyStart, bodyEnd),
    suffix: sql.substring(bodyEnd),
  };
}

/**
 * Encontra o fim do código útil dentro de um segmento de coluna/constraint,
 * parando antes de comentário inline final (`-- ...`) e preservando
 * strings e comentários de bloco internos.
 */
function findSegmentContentEnd(body: string, contentStart: number, limit: number): number {
  let contentEnd = limit;
  let inString = false;
  let stringChar = '';
  let inBlockComment = false;

  for (let i = contentStart; i < limit; i++) {
    const ch = body[i];
    const nextCh = body[i + 1] || '';

    if (inBlockComment) {
      if (ch === '*' && nextCh === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }

    if (inString) {
      if (ch === '\n') inString = false;
      else if (ch === stringChar && body[i - 1] !== '\\') inString = false;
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

    if (ch === '-' && nextCh === '-') {
      contentEnd = i;
      break;
    }
  }

  while (contentEnd > contentStart && /\s/.test(body[contentEnd - 1])) {
    contentEnd--;
  }

  return contentEnd;
}

/**
 * Divide o corpo de uma tabela (`CREATE TABLE (...)`) em segmentos top-level,
 * respeitando comentários de linha/bloco, strings e parênteses aninhados.
 */
export function splitBodySegments(
  body: string,
  options: { splitOnLineEndComma?: boolean } = {}
): BodySegment[] {
  const masked = maskSqlComments(body);
  const rawRanges: Array<{ start: number; end: number }> = [];
  let segStart = 0;
  let depth = 0;
  let inString = false;
  let stringChar = '';

  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i];

    if (inString) {
      if (ch === '\n' || ch === '\r') {
        inString = false;
        depth = 0;
      } else if (ch === stringChar && masked[i - 1] !== '\\') {
        inString = false;
      } else if (ch === ',' && options.splitOnLineEndComma) {
        const rest = masked.slice(i + 1);
        const nlIdx = rest.search(/[\r\n]/);
        const nonWsIdx = rest.search(/\S/);
        if (nlIdx !== -1 && (nonWsIdx === -1 || nlIdx < nonWsIdx)) {
          rawRanges.push({ start: segStart, end: i });
          segStart = i + 1;
          depth = 0;
          inString = false;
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
      if (depth > 0) depth--;
      continue;
    }

    if (ch === ',') {
      let shouldSplit = depth === 0;
      if (!shouldSplit && options.splitOnLineEndComma) {
        const rest = masked.slice(i + 1);
        const nlIdx = rest.search(/[\r\n]/);
        const nonWsIdx = rest.search(/\S/);
        shouldSplit = nlIdx !== -1 && (nonWsIdx === -1 || nlIdx < nonWsIdx);
      }

      if (shouldSplit) {
        rawRanges.push({ start: segStart, end: i });
        segStart = i + 1;
        depth = 0;
      }
    }
  }
  rawRanges.push({ start: segStart, end: body.length });

  return rawRanges.map(({ start, end }) => {
    let contentStart = start;
    while (contentStart < end && /\s/.test(masked[contentStart])) {
      contentStart++;
    }

    const isEmpty = contentStart >= end;
    const contentEnd = isEmpty ? contentStart : findSegmentContentEnd(body, contentStart, end);
    const content = isEmpty ? '' : body.slice(contentStart, contentEnd);
    const maskedContent = isEmpty ? '' : masked.slice(contentStart, contentEnd).trim();
    const isConstraint = !isEmpty && TABLE_CONSTRAINT_REGEX.test(maskedContent);

    return {
      start,
      end,
      text: body.slice(start, end),
      contentStart,
      contentEnd,
      content,
      isEmpty,
      isConstraint,
    };
  });
}

/**
 * Extrai o nome limpo da coluna a partir do conteúdo já sem comentários iniciais.
 */
export function extractLeadingIdentifier(content: string): string {
  const match = content.match(/^[`"'\[]?([^`"'\s,;()\[\]]+)[`"'\]]?/);
  return match ? match[1] : '';
}

/**
 * Adiciona vírgula ao final de uma definição de linha/bloco preservando
 * eventual comentário inline final (`-- ...`) sem comentá-la.
 */
export function appendCommaBeforeTrailingComment(defText: string): string {
  const masked = maskSqlComments(defText);
  let lastCodeIdx = masked.length - 1;
  while (lastCodeIdx >= 0 && /\s/.test(masked[lastCodeIdx])) {
    lastCodeIdx--;
  }
  if (lastCodeIdx < 0) return defText;
  if (defText[lastCodeIdx] === ',') return defText;
  return `${defText.slice(0, lastCodeIdx + 1)},${defText.slice(lastCodeIdx + 1)}`;
}

/**
 * Remove vírgula final (fora de comentários) de uma definição, preservando
 * eventual comentário inline final (`-- ...`).
 */
export function stripTrailingCommaBeforeComment(defText: string): string {
  const masked = maskSqlComments(defText);
  let lastCodeIdx = masked.length - 1;
  while (lastCodeIdx >= 0 && /\s/.test(masked[lastCodeIdx])) {
    lastCodeIdx--;
  }
  if (lastCodeIdx < 0 || defText[lastCodeIdx] !== ',') return defText;
  return defText.slice(0, lastCodeIdx) + defText.slice(lastCodeIdx + 1);
}

/**
 * Reconstrói o corpo de uma tabela a partir de definições preservando
 * comentários internos e posicionando vírgulas antes de comentários inline.
 */
export function rebuildTableBodyDefs(defs: string[], isMultiline: boolean): string {
  if (isMultiline) {
    const cleaned = defs
      .map((d) => d.replace(/^\r?\n/, '').trimEnd())
      .filter((t) => t.trim().length > 0);

    const lastCodeDefIdx = (() => {
      for (let i = cleaned.length - 1; i >= 0; i--) {
        if (maskSqlComments(cleaned[i]).trim().length > 0) return i;
      }
      return -1;
    })();

    const formatted = cleaned
      .map((t, idx) => {
        if (maskSqlComments(t).trim().length === 0) return t;
        const withoutComma = stripTrailingCommaBeforeComment(t);
        return idx < lastCodeDefIdx ? appendCommaBeforeTrailingComment(withoutComma) : withoutComma;
      })
      .join('\n');

    return formatted.length > 0 ? `\n${formatted}\n` : '\n';
  }

  const cleaned = defs
    .map((d) => stripTrailingCommaBeforeComment(d.trim()))
    .filter((t) => t.length > 0);

  return cleaned.join(', ');
}
