import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WORKSPACE = resolve(__dirname, '..');

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const targetTs = resolve(WORKSPACE, specifier.slice(2) + '.ts');
      if (existsSync(targetTs)) {
        return nextResolve(pathToFileURL(targetTs).href, context);
      }
    }
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      const parentPath = context.parentURL ? dirname(fileURLToPath(context.parentURL)) : WORKSPACE;
      const candidateTs = resolve(parentPath, specifier + '.ts');
      if (existsSync(candidateTs)) {
        return nextResolve(pathToFileURL(candidateTs).href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('domain/sql/parser.ts')) {
      let source = readFileSync(fileURLToPath(url), 'utf8');
      source = source.replace(
        "import { Parser } from 'node-sql-parser';",
        "import pkg from 'node-sql-parser'; const { Parser } = pkg;"
      );
      return nextLoad(url, { ...context, source });
    }
    return nextLoad(url, context);
  }
});

const piniaMod = await import('pinia');
const { createPinia, setActivePinia } = piniaMod;
const { useDiagram } = await import(pathToFileURL(resolve(WORKSPACE, 'composables/useDiagram.ts')).href);
const { useDiagramStore } = await import(pathToFileURL(resolve(WORKSPACE, 'stores/diagram.ts')).href);
const { parseSqlSchema } = await import(pathToFileURL(resolve(WORKSPACE, 'domain/sql/parser.ts')).href);
const { mapSqlErrorsToTables, extractTableLineRanges, getColumnAtLine, getTableAtLine } = await import(pathToFileURL(resolve(WORKSPACE, 'domain/sql/sqlLineMapper.ts')).href);
const { replaceTableNameInSql, replaceColumnNameInSql, replaceColumnTypeInSql, toggleColumnConstraintInSql } = await import(pathToFileURL(resolve(WORKSPACE, 'domain/sql/schemaModifier.ts')).href);

// ============================================================================
// MOTOR DE SIMULAÇÃO TRIDIRECIONAL (SQL <-> CANVAS <-> PAINEL DE MODELAGEM)
// ============================================================================

class TridirectionalSimulator {
  constructor(initialSql, dialect = 'MySQL') {
    this.pinia = createPinia();
    setActivePinia(this.pinia);
    this.store = useDiagramStore(this.pinia);
    this.diagram = useDiagram(this.pinia);

    if (dialect) {
      this.store.setDialect(dialect);
    }

    // Estado local do Canvas (DiagramTableNode.vue)
    this.canvasState = {
      editingTable: null,
      localTableInput: {},
      editingColKey: null, // `${tableName}_${colIndex}`
      editingColValues: {},
    };

    // Estado local da Sidebar (ModelingSidebarPanel.vue)
    this.sidebarState = {
      activeInputKey: null,
      localTableNames: {},
      activeColKey: null,
      localColValues: {},
    };

    this.setSql(initialSql);
  }

  get sqlCode() {
    return this.store.sqlCode;
  }
  set sqlCode(val) {
    this.store.sqlCode = val;
  }

  get schema() {
    return {
      tables: this.store.tables,
      relationships: this.store.relationships,
    };
  }

  get errors() {
    return this.store.errors;
  }

  get tableErrors() {
    return this.store.tableErrors;
  }

  get draftTableNames() {
    return this.store.draftTableNames;
  }

  get draftColumnNames() {
    return this.store.draftColumnNames;
  }

  get draftColumnTypes() {
    return this.store.draftColumnTypes;
  }

  get dialect() {
    return this.store.sqlDialect;
  }
  set dialect(d) {
    this.store.setSqlDialect(d);
  }

  setSql(sql, preserveInlineDrafts = false) {
    if (!preserveInlineDrafts) {
      this.canvasState.editingColKey = null;
      this.canvasState.editingColValues = {};
      this.sidebarState.activeColKey = null;
      this.sidebarState.localColValues = {};
      this.sidebarState.activeInputKey = null;
      this.canvasState.editingTable = null;
    }
    this.diagram.parseSql(sql);

    // Sincroniza watches do Canvas e Sidebar quando schema é carregado
    for (const tName in this.store.tables) {
      const table = this.store.tables[tName];
      if (this.canvasState.editingTable !== tName) {
        this.canvasState.localTableInput[tName] = table.name;
      }
      const tKey = table.id || table.name;
      if (this.sidebarState.activeInputKey !== tKey) {
        this.sidebarState.localTableNames[tKey] = table.name;
      }
    }
  }

  // ---- LEITURA DE VALORES VISÍVEIS NO CANVAS ----
  getCanvasTableName(schemaTableName) {
    const table = this.schema.tables[schemaTableName];
    if (!table) return null;
    if (this.canvasState.editingTable === schemaTableName) {
      return this.canvasState.localTableInput[schemaTableName];
    }
    if (schemaTableName in this.draftTableNames) {
      return this.draftTableNames[schemaTableName];
    }
    return table.name;
  }

  getCanvasColName(schemaTableName, colIndex) {
    const table = this.schema.tables[schemaTableName];
    const col = table?.columns[colIndex];
    if (!col) return null;
    const editKey = `${schemaTableName}_${colIndex}`;
    if (this.canvasState.editingColKey === editKey && this.canvasState.editingColValues[editKey]) {
      return this.canvasState.editingColValues[editKey].name;
    }
    const draftKey = `${table.name}.${col.name}`;
    if (draftKey in this.draftColumnNames) {
      return this.draftColumnNames[draftKey];
    }
    return col.name;
  }

  getCanvasColType(schemaTableName, colIndex) {
    const table = this.schema.tables[schemaTableName];
    const col = table?.columns[colIndex];
    if (!col) return null;
    const editKey = `${schemaTableName}_${colIndex}`;
    if (this.canvasState.editingColKey === editKey && this.canvasState.editingColValues[editKey]) {
      return this.canvasState.editingColValues[editKey].type;
    }
    const draftKey = `${table.name}.${col.name}`;
    if (draftKey in this.draftColumnTypes) {
      return this.draftColumnTypes[draftKey];
    }
    return col.type;
  }

  // ---- LEITURA DE VALORES VISÍVEIS NA SIDEBAR ----
  getSidebarTableName(schemaTableName) {
    const table = this.schema.tables[schemaTableName];
    if (!table) return null;
    const key = table.id || table.name;
    if (this.sidebarState.activeInputKey === key) {
      return this.sidebarState.localTableNames[key] ?? table.name;
    }
    if (table.name in this.draftTableNames) {
      return this.draftTableNames[table.name];
    }
    return this.sidebarState.localTableNames[key] ?? table.name;
  }

  getSidebarColName(schemaTableName, colIndex) {
    const table = this.schema.tables[schemaTableName];
    const col = table?.columns[colIndex];
    if (!col) return null;
    const key = `${table.id || table.name}_col_${colIndex}`;
    if (this.sidebarState.activeColKey === key && this.sidebarState.localColValues[key]) {
      return this.sidebarState.localColValues[key].name;
    }
    const draftKey = `${table.name}.${col.name}`;
    if (draftKey in this.draftColumnNames) {
      return this.draftColumnNames[draftKey];
    }
    return col.name;
  }

  getSidebarColType(schemaTableName, colIndex) {
    const table = this.schema.tables[schemaTableName];
    const col = table?.columns[colIndex];
    if (!col) return null;
    const key = `${table.id || table.name}_col_${colIndex}`;
    if (this.sidebarState.activeColKey === key && this.sidebarState.localColValues[key]) {
      return this.sidebarState.localColValues[key].type;
    }
    const draftKey = `${table.name}.${col.name}`;
    if (draftKey in this.draftColumnTypes) {
      return this.draftColumnTypes[draftKey];
    }
    return col.type;
  }

  syncUiWatches() {
    for (const tName in this.store.tables) {
      const table = this.store.tables[tName];
      if (this.canvasState.editingTable !== tName) {
        this.canvasState.localTableInput[tName] = table.name;
      }
      const tKey = table.id || table.name;
      if (this.sidebarState.activeInputKey !== tKey) {
        this.sidebarState.localTableNames[tKey] = table.name;
      }
    }
  }

  // ---- AÇÕES DA STORE / COMPOSABLE (useDiagram) ----
  storeRenameTable(oldSqlName, newSqlName, schemaTableName) {
    const res = this.diagram.renameTable(oldSqlName, newSqlName, schemaTableName);
    this.syncUiWatches();
    return res;
  }

  storeRenameColumn(tableName, oldColName, newColName, originalColName, targetColIndex) {
    const res = this.diagram.renameColumn(tableName, oldColName, newColName, originalColName, targetColIndex);
    this.syncUiWatches();
    return res;
  }

  storeChangeColumnType(tableName, colName, oldType, newType) {
    const res = this.diagram.changeColumnType(tableName, colName, oldType, newType);
    this.syncUiWatches();
    return res;
  }

  // ---- SIMULAÇÃO DE INPUTS NO CANVAS (DiagramTableNode.vue) ----
  canvasInputColName(schemaTableName, colIndex, rawInputVal) {
    const table = this.schema.tables[schemaTableName];
    const col = table.columns[colIndex];
    const previousColName = this.getCanvasColName(schemaTableName, colIndex);
    const currentColType = this.getCanvasColType(schemaTableName, colIndex);
    const cleanValue = rawInputVal.replace(/\s+/g, '');
    const editKey = `${schemaTableName}_${colIndex}`;
    const existing = this.canvasState.editingColValues[editKey];
    this.canvasState.editingColKey = editKey;
    this.canvasState.editingColValues[editKey] = {
      name: cleanValue,
      type: existing?.type ?? currentColType,
      initialName: existing?.initialName ?? (previousColName || col.name),
      initialType: existing?.initialType ?? (currentColType || col.type),
    };
    if (previousColName !== cleanValue) {
      const effTableName = this.getCanvasTableName(schemaTableName) || table.name;
      this.storeRenameColumn(effTableName, previousColName, cleanValue, col.name, colIndex);
    }
  }

  canvasInputColType(schemaTableName, colIndex, rawInputVal) {
    const table = this.schema.tables[schemaTableName];
    const col = table.columns[colIndex];
    const previousType = this.getCanvasColType(schemaTableName, colIndex);
    const currentColName = this.getCanvasColName(schemaTableName, colIndex);
    const newType = rawInputVal;
    const editKey = `${schemaTableName}_${colIndex}`;
    const existing = this.canvasState.editingColValues[editKey];
    this.canvasState.editingColKey = editKey;
    this.canvasState.editingColValues[editKey] = {
      name: currentColName,
      type: newType,
      initialName: existing?.initialName ?? (currentColName || col.name),
      initialType: existing?.initialType ?? (previousType || col.type),
    };
    if (previousType !== newType) {
      const effTableName = this.getCanvasTableName(schemaTableName) || table.name;
      this.storeChangeColumnType(effTableName, currentColName, previousType, newType);
    }
  }

  canvasBlurCol(schemaTableName, colIndex) {
    const table = this.schema.tables[schemaTableName];
    const col = table.columns[colIndex];
    const editKey = `${schemaTableName}_${colIndex}`;
    const currentVal = this.canvasState.editingColValues[editKey];
    if (currentVal) {
      const effTableName = this.getCanvasTableName(schemaTableName) || table.name;
      if (!currentVal.name.trim()) {
        this.storeRenameColumn(effTableName, '', currentVal.initialName || col.name, col.name);
      }
      if (!currentVal.type.trim()) {
        this.storeChangeColumnType(effTableName, currentVal.name || currentVal.initialName || col.name, '', currentVal.initialType || col.type);
      }
    }
    this.canvasState.editingColKey = null;
    this.canvasState.editingColValues = {};
  }

  // ---- SIMULAÇÃO DE INPUTS NA SIDEBAR (ModelingSidebarPanel.vue) ----
  sidebarInputColName(schemaTableName, colIndex, rawInputVal) {
    const table = this.schema.tables[schemaTableName];
    const col = table.columns[colIndex];
    const key = `${table.id || table.name}_col_${colIndex}`;
    const previousColName = this.getSidebarColName(schemaTableName, colIndex);
    const currentColType = this.getSidebarColType(schemaTableName, colIndex);
    const newColName = rawInputVal.replace(/\s+/g, '');
    const existing = this.sidebarState.localColValues[key];
    this.sidebarState.activeColKey = key;
    this.sidebarState.localColValues[key] = {
      name: newColName,
      type: currentColType,
      initialName: existing?.initialName ?? (previousColName || col.name),
      initialType: existing?.initialType ?? (currentColType || col.type),
    };
    if (previousColName !== newColName) {
      const effTableName = this.getSidebarTableName(schemaTableName) || table.name;
      this.storeRenameColumn(effTableName, previousColName, newColName, col.name, colIndex);
    }
  }

  sidebarInputColType(schemaTableName, colIndex, rawInputVal) {
    const table = this.schema.tables[schemaTableName];
    const col = table.columns[colIndex];
    const key = `${table.id || table.name}_col_${colIndex}`;
    const currentColName = this.getSidebarColName(schemaTableName, colIndex);
    const previousColType = this.getSidebarColType(schemaTableName, colIndex);
    const newType = rawInputVal;
    const existing = this.sidebarState.localColValues[key];
    this.sidebarState.activeColKey = key;
    this.sidebarState.localColValues[key] = {
      name: currentColName,
      type: newType,
      initialName: existing?.initialName ?? (currentColName || col.name),
      initialType: existing?.initialType ?? (previousColType || col.type),
    };
    if (previousColType !== newType) {
      const effTableName = this.getSidebarTableName(schemaTableName) || table.name;
      this.storeChangeColumnType(effTableName, currentColName, previousColType, newType);
    }
  }

  sidebarBlurCol(schemaTableName, colIndex) {
    const table = this.schema.tables[schemaTableName];
    const col = table.columns[colIndex];
    const key = `${table.id || table.name}_col_${colIndex}`;
    const currentVal = this.sidebarState.localColValues[key];
    if (currentVal) {
      const effTableName = this.getSidebarTableName(schemaTableName) || table.name;
      if (!currentVal.name.trim()) {
        this.storeRenameColumn(effTableName, '', currentVal.initialName || col.name, col.name);
      }
      if (!currentVal.type.trim()) {
        this.storeChangeColumnType(effTableName, currentVal.name || currentVal.initialName || col.name, '', currentVal.initialType || col.type);
      }
    }
    this.sidebarState.activeColKey = null;
    this.sidebarState.localColValues = {};
  }

  sidebarInputTableName(schemaTableName, rawInputVal) {
    const table = this.schema.tables[schemaTableName];
    const key = table.id || table.name;
    const prevName = this.getSidebarTableName(schemaTableName) || table.name;
    const cleanVal = rawInputVal.replace(/\s+/g, '');
    this.sidebarState.activeInputKey = key;
    this.sidebarState.localTableNames[key] = cleanVal;
    if (prevName !== cleanVal) {
      this.storeRenameTable(prevName, cleanVal, schemaTableName);
    }
  }

  sidebarBlurTable(schemaTableName) {
    const table = this.schema.tables[schemaTableName];
    const key = table.id || table.name;
    const currentVal = this.sidebarState.localTableNames[key];
    if (currentVal !== undefined && !currentVal.trim()) {
      this.storeRenameTable('', table.name, schemaTableName);
    }
    this.sidebarState.activeInputKey = null;
  }
}

// ============================================================================
// CENÁRIOS DE TESTE EXAUSTIVOS
// ============================================================================

const failures = [];
let totalTests = 0;

function assertEqual(actual, expected, contextMsg) {
  totalTests++;
  if (actual !== expected) {
    const stack = new Error().stack;
    console.error('--- FALHA IMEDIATA ---');
    console.error('Contexto:', contextMsg);
    console.error('Esperado:', JSON.stringify(expected));
    console.error('Obtido  :', JSON.stringify(actual));
    console.error('Stack   :', stack);
    process.exit(1);
    failures.push({
      context: contextMsg,
      actual,
      expected,
      stack,
    });
    return false;
  }
  return true;
}

// Função utilitária que simula digitação tecla por tecla:
// Apaga caractere por caractere (backspace) e depois digita caractere por caractere
function generateKeystrokeSequence(fromStr, toStr) {
  const steps = [];
  // 1. Apagar do fim até o começo
  for (let i = fromStr.length - 1; i >= 0; i--) {
    steps.push(fromStr.slice(0, i));
  }
  // 2. Digitar letra por letra do novo valor
  for (let i = 1; i <= toStr.length; i++) {
    steps.push(toStr.slice(0, i));
  }
  return steps;
}

// ----------------------------------------------------------------------------
// 1. TESTE DE DIGITAÇÃO DE TIPOS (CANVAS -> SQL + SIDEBAR)
// ----------------------------------------------------------------------------
const BASE_DDL_MULTILINE = `CREATE TABLE usuarios (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nome VARCHAR(100) NOT NULL,
  saldo DECIMAL(10,2) DEFAULT 0.00,
  ativo BOOLEAN
);`;

const TYPE_SEQUENCES = [
  { colIdx: 0, from: 'INT', to: 'VARCHAR(255)' },
  { colIdx: 0, from: 'VARCHAR(255)', to: 'BIGINT' },
  { colIdx: 1, from: 'VARCHAR(100)', to: "ENUM('admin', 'user', 'guest')" },
  { colIdx: 1, from: "ENUM('admin', 'user', 'guest')", to: 'TEXT' },
  { colIdx: 2, from: 'DECIMAL(10,2)', to: 'NUMERIC(15, 4)' },
  { colIdx: 3, from: 'BOOLEAN', to: 'CHAR(1)' },
  // Teste com espaços internos antes do fecha parêntese
  { colIdx: 1, from: 'TEXT', to: 'VARCHAR(255 )' },
  { colIdx: 1, from: 'VARCHAR(255 )', to: "ENUM('oi', 'd' )" },
];

console.log('--- Iniciando Bateria 1: Digitação de Tipos no Canvas (Multilinha) ---');
{
  const sim = new TridirectionalSimulator(BASE_DDL_MULTILINE, 'MySQL');
  for (const seq of TYPE_SEQUENCES) {
    const currentType = sim.getCanvasColType('usuarios', seq.colIdx);
    console.log(`[Bateria 1] seq.colIdx = ${seq.colIdx}, currentType = "${currentType}", seq.to = "${seq.to}"`);
    console.log(`[Bateria 1] sim.draftColumnTypes:`, sim.draftColumnTypes);
    console.log(`[Bateria 1] sim.canvasState.editingColValues:`, sim.canvasState.editingColValues);
    console.log(`[Bateria 1] sim.schema.tables.usuarios:`, sim.schema.tables.usuarios?.columns.map(c => `${c.name}: ${c.type}`).join(', '));
    const keystrokes = generateKeystrokeSequence(currentType, seq.to);
    for (const stroke of keystrokes) {
      if (seq.colIdx === 2) {
        console.log(`[STROKE] colIdx=${seq.colIdx} stroke="${stroke}" before canvasInputColType. SQL:\n${sim.sqlCode}`);
      }
      sim.canvasInputColType('usuarios', seq.colIdx, stroke);
      if (seq.colIdx === 2) {
        console.log(`[STROKE] after canvasInputColType. SQL:\n${sim.sqlCode}`);
      }

      const canvasVal = sim.getCanvasColType('usuarios', seq.colIdx);
      const sidebarVal = sim.getSidebarColType('usuarios', seq.colIdx);

      assertEqual(
        canvasVal,
        stroke,
        `[Canvas->Canvas] Col ${seq.colIdx} digitando "${stroke}" (de "${seq.from}" para "${seq.to}") | SQL atual: ${JSON.stringify(sim.sqlCode)}`
      );
      assertEqual(
        sidebarVal,
        stroke,
        `[Canvas->Sidebar] Col ${seq.colIdx} digitando "${stroke}" (de "${seq.from}" para "${seq.to}") | SQL atual: ${JSON.stringify(sim.sqlCode)}`
      );

      // Verifica se nenhuma outra coluna da tabela foi engolida ou alterada!
      for (let otherIdx = 0; otherIdx < 4; otherIdx++) {
        if (otherIdx !== seq.colIdx) {
          const otherCanvasType = sim.getCanvasColType('usuarios', otherIdx);
          const otherSidebarType = sim.getSidebarColType('usuarios', otherIdx);
          assertEqual(
            otherCanvasType,
            otherSidebarType,
            `[Canvas->Invariante Outra Coluna ${otherIdx}] Durante digitação de "${stroke}" na col ${seq.colIdx}`
          );
        }
      }
    }
    sim.canvasBlurCol('usuarios', seq.colIdx);
  }
}

// ----------------------------------------------------------------------------
// 2. TESTE DE DIGITAÇÃO DE TIPOS NA SIDEBAR (SIDEBAR -> SQL + CANVAS)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 2: Digitação de Tipos na Sidebar (Multilinha) ---');
{
  const sim = new TridirectionalSimulator(BASE_DDL_MULTILINE, 'MySQL');
  for (const seq of TYPE_SEQUENCES) {
    const currentType = sim.getSidebarColType('usuarios', seq.colIdx);
    const keystrokes = generateKeystrokeSequence(currentType, seq.to);
    for (const stroke of keystrokes) {
      sim.sidebarInputColType('usuarios', seq.colIdx, stroke);

      const sidebarVal = sim.getSidebarColType('usuarios', seq.colIdx);
      const canvasVal = sim.getCanvasColType('usuarios', seq.colIdx);

      assertEqual(
        sidebarVal,
        stroke,
        `[Sidebar->Sidebar] Col ${seq.colIdx} digitando "${stroke}" (de "${seq.from}" para "${seq.to}") | SQL atual: ${JSON.stringify(sim.sqlCode)}`
      );
      assertEqual(
        canvasVal,
        stroke,
        `[Sidebar->Canvas] Col ${seq.colIdx} digitando "${stroke}" (de "${seq.from}" para "${seq.to}") | SQL atual: ${JSON.stringify(sim.sqlCode)}`
      );
    }
    sim.sidebarBlurCol('usuarios', seq.colIdx);
  }
}

// ----------------------------------------------------------------------------
// 3. TESTE EM TABELA SEM CONSTRAINTS (CASO EXATO DA FOTO DO USUÁRIO)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 3: Tabela Simples Sem Constraints (id int, coluna varchar(100)) ---');
{
  const simpleSql = `CREATE TABLE nome_tabela (\n  id INT,\n  coluna VARCHAR(100)\n);`;
  const sim = new TridirectionalSimulator(simpleSql, 'MySQL');
  const keystrokes = generateKeystrokeSequence('INT', 'varchar(255)');
  for (const stroke of keystrokes) {
    sim.canvasInputColType('nome_tabela', 0, stroke);
    assertEqual(
      sim.getCanvasColType('nome_tabela', 0),
      stroke,
      `[Tabela Simples Canvas->Canvas] Digitando "${stroke}" | SQL: ${JSON.stringify(sim.sqlCode)}`
    );
    assertEqual(
      sim.getSidebarColType('nome_tabela', 0),
      stroke,
      `[Tabela Simples Canvas->Sidebar] Digitando "${stroke}" | SQL: ${JSON.stringify(sim.sqlCode)}`
    );
    assertEqual(
      sim.getCanvasColName('nome_tabela', 1),
      'coluna',
      `[Tabela Simples Coluna 2 Nome Intacto] Digitando "${stroke}" | SQL: ${JSON.stringify(sim.sqlCode)}`
    );
    assertEqual(
      sim.getCanvasColType('nome_tabela', 1),
      'VARCHAR(100)',
      `[Tabela Simples Coluna 2 Tipo Intacto] Digitando "${stroke}" | SQL: ${JSON.stringify(sim.sqlCode)}`
    );
  }
}

// ----------------------------------------------------------------------------
// 4. TESTE DE DIGITAÇÃO DIRETA NO MONACO EDITOR (SQL -> CANVAS + SIDEBAR)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 4: Edição Direta no Editor SQL (Monaco) ---');
{
  const baseSql = `CREATE TABLE pedidos (\n  id SERIAL PRIMARY KEY,\n  status VARCHAR(20) NOT NULL,\n  valor DECIMAL(10,2)\n);`;
  const sim = new TridirectionalSimulator(baseSql, 'PostgreSQL');

  // Caso 4.1: Usuário digita tipo inválido 'dasdas' no SQL e depois altera o nome da coluna 'id' -> 'idss'
  const step1Sql = `CREATE TABLE pedidos (\n  id dasdas PRIMARY KEY,\n  status VARCHAR(20) NOT NULL,\n  valor DECIMAL(10,2)\n);`;
  sim.setSql(step1Sql);
  assertEqual(sim.getCanvasColName('pedidos', 0), 'id', '[Monaco Erro Tipo] Nome col 0 deve ser id');
  assertEqual(sim.getCanvasColType('pedidos', 0), 'dasdas', '[Monaco Erro Tipo] Tipo col 0 deve ser dasdas');
  assertEqual(sim.getSidebarColType('pedidos', 0), 'dasdas', '[Monaco Erro Tipo Sidebar] Tipo col 0 deve ser dasdas');

  const step2Sql = `CREATE TABLE pedidos (\n  idss dasdas PRIMARY KEY,\n  status VARCHAR(20) NOT NULL,\n  valor DECIMAL(10,2)\n);`;
  sim.setSql(step2Sql);
  assertEqual(sim.getCanvasColName('pedidos', 0), 'idss', '[Monaco Nome+Tipo Erro] Nome col 0 deve ser idss');
  assertEqual(sim.getCanvasColType('pedidos', 0), 'dasdas', '[Monaco Nome+Tipo Erro] Tipo col 0 deve continuar dasdas');
  assertEqual(sim.getSidebarColName('pedidos', 0), 'idss', '[Monaco Nome+Tipo Erro Sidebar] Nome col 0 deve ser idss');
  assertEqual(sim.getSidebarColType('pedidos', 0), 'dasdas', '[Monaco Nome+Tipo Erro Sidebar] Tipo col 0 deve continuar dasdas');

  // Caso 4.2: Usuário apaga o tipo no SQL deixando apenas 'id PRIMARY KEY'
  const step3Sql = `CREATE TABLE pedidos (\n  id PRIMARY KEY,\n  status VARCHAR(20) NOT NULL,\n  valor DECIMAL(10,2)\n);`;
  sim.setSql(step3Sql);
  assertEqual(sim.getCanvasColName('pedidos', 0), 'id', '[Monaco Tipo Vazio] Nome col 0 deve ser id');
  assertEqual(sim.getCanvasColType('pedidos', 0), '', '[Monaco Tipo Vazio] Tipo col 0 deve ser vazio ""');

  // Caso 4.3: Usuário vai digitando ENUM('oi', 'd') caractere a caractere no Monaco
  const enumProgressions = [
    "ENUM(",
    "ENUM('",
    "ENUM('o",
    "ENUM('oi",
    "ENUM('oi'",
    "ENUM('oi',",
    "ENUM('oi', ",
    "ENUM('oi', '",
    "ENUM('oi', 'd",
    "ENUM('oi', 'd'",
    "ENUM('oi', 'd' ",
    "ENUM('oi', 'd' )",
    "ENUM('oi', 'd')",
  ];
  for (const prog of enumProgressions) {
    const sqlProg = `CREATE TABLE pedidos (\n  id SERIAL PRIMARY KEY,\n  status ${prog} NOT NULL,\n  valor DECIMAL(10,2)\n);`;
    sim.setSql(sqlProg);
    assertEqual(
      sim.getCanvasColType('pedidos', 1),
      prog.trim(),
      `[Monaco ENUM Progressivo->Canvas] Digitando "${prog}"`
    );
    assertEqual(
      sim.getSidebarColType('pedidos', 1),
      prog.trim(),
      `[Monaco ENUM Progressivo->Sidebar] Digitando "${prog}"`
    );
  }
}

// ----------------------------------------------------------------------------
// 5. TESTE DE RENOMEAÇÃO DE COLUNAS E TABELAS (INCLUINDO APAGAR TUDO E REESCREVER)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 5: Renomeação de Colunas e Tabelas (Vazio -> Novo Nome) ---');
{
  const sim = new TridirectionalSimulator(BASE_DDL_MULTILINE, 'MySQL');
  const colNameStrokes = generateKeystrokeSequence('nome', 'nome_completo_cliente');
  for (const stroke of colNameStrokes) {
    sim.canvasInputColName('usuarios', 1, stroke);
    assertEqual(
      sim.getCanvasColName('usuarios', 1),
      stroke,
      `[Canvas Rename Col->Canvas] Digitando "${stroke}" | SQL: ${JSON.stringify(sim.sqlCode)}`
    );
    assertEqual(
      sim.getSidebarColName('usuarios', 1),
      stroke,
      `[Canvas Rename Col->Sidebar] Digitando "${stroke}" | SQL: ${JSON.stringify(sim.sqlCode)}`
    );
  }
  sim.canvasBlurCol('usuarios', 1);
}

// ----------------------------------------------------------------------------
// 6. TESTE DE SQL MINIFICADO (UMA ÚNICA LINHA)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 6: SQL Minificado ---');
{
  const minifiedSql = `CREATE TABLE clientes (id INT PRIMARY KEY, email VARCHAR(100) UNIQUE, saldo DECIMAL(10,2) NOT NULL);`;
  const sim = new TridirectionalSimulator(minifiedSql, 'MySQL');

  const strokes = generateKeystrokeSequence('VARCHAR(100)', 'VARCHAR(255)');
  for (const stroke of strokes) {
    sim.canvasInputColType('clientes', 1, stroke);
    assertEqual(
      sim.getCanvasColType('clientes', 1),
      stroke,
      `[Minificado Canvas->Canvas] Digitando "${stroke}" | SQL: ${JSON.stringify(sim.sqlCode)}`
    );
    assertEqual(
      sim.getSidebarColType('clientes', 1),
      stroke,
      `[Minificado Canvas->Sidebar] Digitando "${stroke}" | SQL: ${JSON.stringify(sim.sqlCode)}`
    );
    // Coluna vizinha (saldo) deve continuar intacta!
    assertEqual(
      sim.getCanvasColName('clientes', 2),
      'saldo',
      `[Minificado Coluna Vizinha Nome] Durante "${stroke}" | SQL: ${JSON.stringify(sim.sqlCode)}`
    );
  }
  sim.canvasBlurCol('clientes', 1);
}

// ----------------------------------------------------------------------------
// 7. TESTE DE MÚLTIPLAS EDIÇÕES SEQUENCIAIS (ALTERA COLUNA -> ALTERA TIPO -> ALTERA TABELA)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 7: Combo de Edições Sequenciais ---');
{
  const sim = new TridirectionalSimulator(BASE_DDL_MULTILINE, 'MySQL');

  // 1. Muda tipo para algo inválido no Canvas (ex: 'varchar(255')
  sim.canvasInputColType('usuarios', 1, 'varchar(255');
  sim.canvasBlurCol('usuarios', 1);

  assertEqual(sim.getCanvasColType('usuarios', 1), 'varchar(255', '[Combo Passo 1] Tipo com erro no Canvas');
  assertEqual(sim.getSidebarColType('usuarios', 1), 'varchar(255', '[Combo Passo 1] Tipo com erro na Sidebar');

  // 2. Agora edita na Sidebar para fechar o parêntese 'varchar(255)'
  sim.sidebarInputColType('usuarios', 1, 'varchar(255)');
  sim.sidebarBlurCol('usuarios', 1);

  assertEqual(sim.errors.length, 0, `[Combo Passo 2] SQL deve voltar a ficar válido! SQL: ${sim.sqlCode}`);
  assertEqual(sim.getCanvasColType('usuarios', 1), 'varchar(255)', '[Combo Passo 2] Tipo fiel ao digitado após parse');
}

// ----------------------------------------------------------------------------
// 8. TESTE DE EDIÇÃO DE NOME DE TABELA (CANVAS <-> SIDEBAR <-> SQL + FKs)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 8: Edição de Nome de Tabela e Sincronização de FK ---');
{
  const fkDdl = `CREATE TABLE clientes (\n  id INT PRIMARY KEY,\n  nome VARCHAR(100)\n);\n\nCREATE TABLE pedidos (\n  id INT PRIMARY KEY,\n  cliente_id INT,\n  FOREIGN KEY (cliente_id) REFERENCES clientes(id)\n);`;
  const sim = new TridirectionalSimulator(fkDdl, 'MySQL');

  const tableStrokes = generateKeystrokeSequence('clientes', 'clientes_vip');
  for (const stroke of tableStrokes) {
    // Simulando input do título no Canvas
    const prevName = sim.getCanvasTableName(Object.keys(sim.schema.tables)[0]);
    const cleanVal = stroke.replace(/\s+/g, '');
    const currentSchemaName = Object.keys(sim.schema.tables)[0];
    sim.canvasState.editingTable = currentSchemaName;
    sim.canvasState.localTableInput[currentSchemaName] = cleanVal;
    if (prevName !== cleanVal) {
      sim.storeRenameTable(prevName, cleanVal, currentSchemaName);
    }

    const updatedSchemaName = Object.keys(sim.schema.tables)[0];
    sim.canvasState.editingTable = updatedSchemaName;
    sim.canvasState.localTableInput[updatedSchemaName] = cleanVal;

    assertEqual(
      sim.getCanvasTableName(updatedSchemaName),
      cleanVal,
      `[Rename Table Canvas->Canvas] Digitando "${cleanVal}" | SQL: ${JSON.stringify(sim.sqlCode)}`
    );
    assertEqual(
      sim.getSidebarTableName(updatedSchemaName),
      cleanVal,
      `[Rename Table Canvas->Sidebar] Digitando "${cleanVal}" | SQL: ${JSON.stringify(sim.sqlCode)}`
    );
  }
  assertEqual(sim.errors.length, 0, '[Rename Table Final] SQL válido com FK atualizada');
  assertEqual(sim.sqlCode.includes('REFERENCES clientes_vip(id)'), true, '[Rename Table FK] FK aponta para clientes_vip');

  // Caso Crítico: Apagar o nome da tabela até ficar 100% VAZIO ('') e digitar um nome totalmente novo ('empresas')
  // Validar se as Foreign Keys continuam sincronizadas e não ficam presas na última letra apagada ('c')!
  const fullEraseAndNewNameStrokes = generateKeystrokeSequence('clientes_vip', 'empresas');
  for (const stroke of fullEraseAndNewNameStrokes) {
    const prevName = sim.getCanvasTableName(Object.keys(sim.schema.tables)[0]);
    const cleanVal = stroke.replace(/\s+/g, '');
    const currentSchemaName = Object.keys(sim.schema.tables)[0];
    sim.canvasState.editingTable = currentSchemaName;
    sim.canvasState.localTableInput[currentSchemaName] = cleanVal;
    if (prevName !== cleanVal) {
      sim.storeRenameTable(prevName, cleanVal, currentSchemaName);
    }

    const updatedSchemaName = Object.keys(sim.schema.tables)[0];
    sim.canvasState.editingTable = updatedSchemaName;
    sim.canvasState.localTableInput[updatedSchemaName] = cleanVal;
  }
  assertEqual(sim.errors.length, 0, '[Rename Table Vazio->Novo Final] SQL válido após renomear de vazio para empresas');
  assertEqual(sim.sqlCode.includes('REFERENCES empresas(id)'), true, '[Rename Table Vazio->Novo FK] FK em pedidos deve apontar para empresas(id)');

  // Validação: ao apagar o nome da tabela (deixando vazio ''), o erro deve ser mapeado para tableErrors da tabela
  sim.storeRenameTable('empresas', '', 'empresas');
  assertEqual(sim.errors.length > 0, true, '[Table Empty Error] SQL deve conter erro de sintaxe ao apagar nome da tabela');
  assertEqual(!!sim.tableErrors['empresas'], true, '[Table Empty Error] tableErrors deve conter erro mapeado para a tabela');
  // Restaura para o estado válido
  sim.storeRenameTable('', 'empresas', 'empresas');
  assertEqual(sim.errors.length, 0, '[Table Empty Restore] SQL recuperado');

  // Caso Crítico 2: Digitação rápida direta selecionando o texto (sem passar pelo vazio)
  // Exemplo: 'empresas' -> 'a' -> 'as' -> 'asd' -> 'asda' -> 'asdasdsad'
  let currentVal = 'empresas';
  const fastTypingStrokes = ['a', 'as', 'asd', 'asda', 'asdas', 'asdasd', 'asdasds', 'asdasdsa', 'asdasdsad'];
  for (const stroke of fastTypingStrokes) {
    const prevName = currentVal;
    currentVal = stroke;
    const currentSchemaName = Object.keys(sim.schema.tables)[0];
    sim.canvasState.editingTable = currentSchemaName;
    sim.canvasState.localTableInput[currentSchemaName] = currentVal;
    if (prevName !== currentVal) {
      sim.storeRenameTable(prevName, currentVal, currentSchemaName);
    }
  }
  assertEqual(sim.sqlCode.includes('REFERENCES asdasdsad(id)'), true, '[Fast Typing Rename FK] FK deve acompanhar digitação rápida "asdasdsad"');
}

// ----------------------------------------------------------------------------
// 9. TESTE MULTI-DIALETOS (POSTGRESQL, SQLITE, SQL SERVER, MARIADB, MYSQL)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 9: Validação Multi-Dialetos e Edição em Todos os Bancos ---');
{
  const dialectConfigs = [
    {
      dialect: 'PostgreSQL',
      ddl: `CREATE TABLE produtos (\n  id SERIAL PRIMARY KEY,\n  dados JSONB NOT NULL,\n  preco NUMERIC(10, 2)\n);`,
      newType: 'VARCHAR(150)',
    },
    {
      dialect: 'SQLite',
      ddl: `CREATE TABLE produtos (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  dados TEXT NOT NULL,\n  preco REAL\n);`,
      newType: 'VARCHAR(150)',
    },
    {
      dialect: 'TransactSQL',
      ddl: `CREATE TABLE produtos (\n  id INT IDENTITY(1,1) PRIMARY KEY,\n  dados NVARCHAR(100) NOT NULL,\n  preco DECIMAL(10, 2)\n);`,
      newType: 'VARCHAR(150)',
    },
    {
      dialect: 'MariaDB',
      ddl: `CREATE TABLE produtos (\n  id INT PRIMARY KEY AUTO_INCREMENT,\n  dados LONGTEXT NOT NULL,\n  preco DOUBLE\n);`,
      newType: "ENUM('ativo', 'inativo')",
    },
  ];

  for (const cfg of dialectConfigs) {
    const sim = new TridirectionalSimulator(cfg.ddl, cfg.dialect);
    assertEqual(sim.errors.length, 0, `[Dialeto ${cfg.dialect}] DDL inicial deve ser válido`);

    const initialType = sim.getCanvasColType('produtos', 1);
    const strokes = generateKeystrokeSequence(initialType, cfg.newType);
    for (const stroke of strokes) {
      sim.sidebarInputColType('produtos', 1, stroke);
      assertEqual(
        sim.getSidebarColType('produtos', 1),
        stroke,
        `[Dialeto ${cfg.dialect} Sidebar->Sidebar] Digitando "${stroke}"`
      );
      assertEqual(
        sim.getCanvasColType('produtos', 1),
        stroke,
        `[Dialeto ${cfg.dialect} Sidebar->Canvas] Digitando "${stroke}"`
      );
    }
    sim.sidebarBlurCol('produtos', 1);
    assertEqual(sim.errors.length, 0, `[Dialeto ${cfg.dialect}] DDL final deve ser válido após digitar "${cfg.newType}"`);
  }

  // Validação estrita: PostgreSQL deve rejeitar AUTO_INCREMENT
  const pgInvalid = new TridirectionalSimulator(
    `CREATE TABLE teste (\n  id INT PRIMARY KEY AUTO_INCREMENT\n);`,
    'PostgreSQL'
  );
  assertEqual(pgInvalid.errors.length, 1, '[PostgreSQL Strict] Deve rejeitar AUTO_INCREMENT');
}

// ----------------------------------------------------------------------------
// 10. TESTE DE BLUR EM CAMPO VAZIO (RESTAURAÇÃO AUTOMÁTICA DE NOME E TIPO)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 10: Restauração Automática ao Dar Blur com Campo Vazio ---');
{
  const sim = new TridirectionalSimulator(BASE_DDL_MULTILINE, 'MySQL');

  // Apaga todo o tipo da coluna 1 ('VARCHAR(100)') e dá blur
  const eraseTypeStrokes = generateKeystrokeSequence('VARCHAR(100)', '');
  for (const s of eraseTypeStrokes) {
    sim.canvasInputColType('usuarios', 1, s);
  }
  assertEqual(sim.getCanvasColType('usuarios', 1), '', '[Blur Vazio Tipo] Enquanto focado deve mostrar vazio');
  sim.canvasBlurCol('usuarios', 1);
  assertEqual(sim.errors.length, 0, '[Blur Vazio Tipo] Após blur deve restaurar SQL válido');
  assertEqual(sim.getCanvasColType('usuarios', 1), 'VARCHAR(100)', '[Blur Vazio Tipo] Deve restaurar VARCHAR(100)');

  // Apaga todo o nome da coluna 1 ('nome') e dá blur
  const eraseNameStrokes = generateKeystrokeSequence('nome', '');
  for (const s of eraseNameStrokes) {
    sim.sidebarInputColName('usuarios', 1, s);
  }
  assertEqual(sim.getSidebarColName('usuarios', 1), '', '[Blur Vazio Nome] Enquanto focado deve mostrar vazio');
  sim.sidebarBlurCol('usuarios', 1);
  assertEqual(sim.errors.length, 0, '[Blur Vazio Nome] Após blur deve restaurar SQL válido');
  assertEqual(sim.getSidebarColName('usuarios', 1), 'nome', '[Blur Vazio Nome] Deve restaurar nome');
}

// ----------------------------------------------------------------------------
// 11. TESTE DE COLUNAS E TABELAS ENTRE ASPAS / BACKTICKS (`id`, "nome")
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 11: Colunas e Tabelas com Backticks e Aspas ---');
{
  const quotedSql = "CREATE TABLE `minha_tabela` (\n  `id` INT PRIMARY KEY,\n  `status_atual` VARCHAR(50) NOT NULL\n);";
  const sim = new TridirectionalSimulator(quotedSql, 'MySQL');

  const typeStrokes = generateKeystrokeSequence('VARCHAR(50)', "ENUM('a', 'b')");
  for (const s of typeStrokes) {
    sim.canvasInputColType('minha_tabela', 1, s);
    assertEqual(sim.getCanvasColType('minha_tabela', 1), s, `[Backticks Tipo Canvas] Digitando "${s}"`);
    assertEqual(sim.getSidebarColType('minha_tabela', 1), s, `[Backticks Tipo Sidebar] Digitando "${s}"`);
  }
  sim.canvasBlurCol('minha_tabela', 1);
  assertEqual(sim.errors.length, 0, '[Backticks Tipo Final] SQL válido');

  const nameStrokes = generateKeystrokeSequence('status_atual', 'novo_status');
  for (const s of nameStrokes) {
    sim.sidebarInputColName('minha_tabela', 1, s);
    assertEqual(sim.getSidebarColName('minha_tabela', 1), s, `[Backticks Nome Sidebar] Digitando "${s}"`);
    assertEqual(sim.getCanvasColName('minha_tabela', 1), s, `[Backticks Nome Canvas] Digitando "${s}"`);
  }
  sim.sidebarBlurCol('minha_tabela', 1);
  assertEqual(sim.errors.length, 0, '[Backticks Nome Final] SQL válido');
}

// ----------------------------------------------------------------------------
// 12. TESTE DE TABELA COM COMENTÁRIOS INLINE E MÚLTIPLAS TABELAS NO SCRIPT
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 12: Comentários Inline e Múltiplas Tabelas ---');
{
  const multiTableSql = `CREATE TABLE categorias (
  id INT PRIMARY KEY, -- identificador
  titulo VARCHAR(80) NOT NULL -- nome da categoria
);

CREATE TABLE itens (
  id INT PRIMARY KEY,
  preco DECIMAL(10, 2) DEFAULT 0.00, -- valor unitario
  categoria_id INT,
  FOREIGN KEY (categoria_id) REFERENCES categorias(id)
);`;
  const sim = new TridirectionalSimulator(multiTableSql, 'MySQL');

  // Edita tipo na tabela 2 (itens)
  const strokes = generateKeystrokeSequence('DECIMAL(10, 2)', 'NUMERIC(12, 4)');
  for (const s of strokes) {
    sim.canvasInputColType('itens', 1, s);
    assertEqual(sim.getCanvasColType('itens', 1), s, `[MultiTable Comentários Canvas] Digitando "${s}"`);
    assertEqual(sim.getSidebarColType('itens', 1), s, `[MultiTable Comentários Sidebar] Digitando "${s}"`);
    // Tabela 1 continua intacta
    assertEqual(sim.getCanvasColType('categorias', 1), 'VARCHAR(80)', '[MultiTable Tabela 1 Intacta]');
  }
  sim.canvasBlurCol('itens', 1);
  assertEqual(sim.errors.length, 0, '[MultiTable Final] SQL válido');
}

// ----------------------------------------------------------------------------
// 13. TESTE DE INTERCALAÇÃO DE FOCO SEM CORRIGir ERRO (EDITA COL 1 COM ERRO -> EDITA COL 2 COM ERRO -> CORRIGE AMBAS)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 13: Edição Simultânea de Múltiplas Colunas com Erro ---');
{
  const sim = new TridirectionalSimulator(BASE_DDL_MULTILINE, 'MySQL');

  // 1. Deixa coluna 0 com tipo inválido 'varchar(' no Canvas
  sim.canvasInputColType('usuarios', 0, 'varchar(');
  sim.canvasBlurCol('usuarios', 0);
  assertEqual(sim.getCanvasColType('usuarios', 0), 'varchar(', '[MultiErro Col 0] Mantém varchar(');
  assertEqual(sim.getSidebarColType('usuarios', 0), 'varchar(', '[MultiErro Col 0 Sidebar] Mantém varchar(');

  // 2. Enquanto Col 0 está com erro, edita Col 1 na Sidebar para 'enum('
  sim.sidebarInputColType('usuarios', 1, 'enum(');
  sim.sidebarBlurCol('usuarios', 1);
  assertEqual(sim.getCanvasColType('usuarios', 0), 'varchar(', '[MultiErro Col 0 Preservada] Continua varchar(');
  assertEqual(sim.getCanvasColType('usuarios', 1), 'enum(', '[MultiErro Col 1] Mostra enum(');
  assertEqual(sim.getSidebarColType('usuarios', 1), 'enum(', '[MultiErro Col 1 Sidebar] Mostra enum(');

  // 3. Enquanto Col 0 e Col 1 têm erro de tipo, muda nome da Col 2 para 'meu_saldo'
  sim.canvasInputColName('usuarios', 2, 'meu_saldo');
  sim.canvasBlurCol('usuarios', 2);
  assertEqual(sim.getCanvasColName('usuarios', 2), 'meu_saldo', '[MultiErro Col 2 Nome] Mostra meu_saldo');
  assertEqual(sim.getSidebarColName('usuarios', 2), 'meu_saldo', '[MultiErro Col 2 Nome Sidebar] Mostra meu_saldo');
  assertEqual(sim.getCanvasColType('usuarios', 0), 'varchar(', '[MultiErro Col 0 Ainda Preservada]');
  assertEqual(sim.getCanvasColType('usuarios', 1), 'enum(', '[MultiErro Col 1 Ainda Preservada]');

  // 4. Corrige Col 0 para 'VARCHAR(20)' e Col 1 para "ENUM('x', 'y')"
  sim.canvasInputColType('usuarios', 0, 'VARCHAR(20)');
  sim.canvasBlurCol('usuarios', 0);
  sim.sidebarInputColType('usuarios', 1, "ENUM('x', 'y')");
  sim.sidebarBlurCol('usuarios', 1);

  assertEqual(sim.errors.length, 0, `[MultiErro Recuperação Total] SQL válido! SQL: ${sim.sqlCode}`);
  assertEqual(sim.getCanvasColType('usuarios', 0), 'VARCHAR(20)', '[MultiErro Final Col 0]');
  assertEqual(sim.getCanvasColType('usuarios', 1), "ENUM('x', 'y')", '[MultiErro Final Col 1]');
  assertEqual(sim.getCanvasColName('usuarios', 2), 'meu_saldo', '[MultiErro Final Col 2]');
}

// ----------------------------------------------------------------------------
// 14. TESTE DE EDIÇÃO NO MEIO DA STRING E COLAR (PASTE)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 14: Edição no Meio da String e Colar (Paste) ---');
{
  const sim = new TridirectionalSimulator(BASE_DDL_MULTILINE, 'MySQL');

  // 1. Substituir no meio da string: VARCHAR(100) -> VARCHAR(255)
  sim.canvasInputColType('usuarios', 1, 'VARCHAR(255)');
  sim.canvasBlurCol('usuarios', 1);
  assertEqual(sim.getCanvasColType('usuarios', 1), 'VARCHAR(255)', '[Paste Canvas] VARCHAR(255)');
  assertEqual(sim.getSidebarColType('usuarios', 1), 'VARCHAR(255)', '[Paste Sidebar] VARCHAR(255)');

  // 2. Colar tipo novo: DECIMAL(12, 4)
  sim.sidebarInputColType('usuarios', 1, 'DECIMAL(12, 4)');
  sim.sidebarBlurCol('usuarios', 1);
  assertEqual(sim.getCanvasColType('usuarios', 1), 'DECIMAL(12, 4)', '[Paste Tipo Novo Canvas]');
  assertEqual(sim.getSidebarColType('usuarios', 1), 'DECIMAL(12, 4)', '[Paste Tipo Novo Sidebar]');

  // 3. Edição no miolo tecla por tecla: DECIMAL(12, 4) -> DECIMAL(12, 40) -> DECIMAL(12, 4)
  const steps = ['DECIMAL(12, 40)', 'DECIMAL(12, 400)', 'DECIMAL(12, 40)', 'DECIMAL(12, 4)'];
  for (const step of steps) {
    sim.canvasInputColType('usuarios', 1, step);
    assertEqual(sim.getCanvasColType('usuarios', 1), step, `[Miolo Canvas] ${step}`);
    assertEqual(sim.getSidebarColType('usuarios', 1), step, `[Miolo Sidebar] ${step}`);
  }
  sim.canvasBlurCol('usuarios', 1);
}

// ----------------------------------------------------------------------------
// 15. TESTE DE COLISÃO DE SUBSTRINGS E PALAVRAS RESERVADAS
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 15: Colisão de Substrings e Palavras Reservadas ---');
{
  const sqlCollisions = `CREATE TABLE pedidos (\n  cliente_id INT,\n  id INT PRIMARY KEY,\n  id_externo INT\n);`;
  const sim = new TridirectionalSimulator(sqlCollisions, 'MySQL');

  // Renomear 'id' para 'codigo' - não deve colidir com 'cliente_id' nem 'id_externo'
  sim.canvasInputColName('pedidos', 1, 'codigo');
  sim.canvasBlurCol('pedidos', 1);
  assertEqual(sim.getCanvasColName('pedidos', 0), 'cliente_id', '[Substrings] cliente_id intacto');
  assertEqual(sim.getCanvasColName('pedidos', 1), 'codigo', '[Substrings] id virou codigo');
  assertEqual(sim.getCanvasColName('pedidos', 2), 'id_externo', '[Substrings] id_externo intacto');

  // Colunas chamadas de palavras-chave / tipos: text, date, status, check
  const sqlKeywords = `CREATE TABLE logs (\n  id INT PRIMARY KEY,\n  text TEXT,\n  date DATE,\n  status VARCHAR(50),\n  \`check\` BOOLEAN\n);`;
  const simKeywords = new TridirectionalSimulator(sqlKeywords, 'MySQL');

  simKeywords.sidebarInputColName('logs', 1, 'conteudo');
  simKeywords.sidebarBlurCol('logs', 1);
  assertEqual(simKeywords.getCanvasColName('logs', 1), 'conteudo', '[Palavra Reservada] Coluna "text" virou "conteudo"');
  assertEqual(simKeywords.getCanvasColType('logs', 1), 'TEXT', '[Palavra Reservada] Tipo TEXT preservado');

  simKeywords.canvasInputColType('logs', 1, 'LONGTEXT');
  simKeywords.canvasBlurCol('logs', 1);
  assertEqual(simKeywords.getCanvasColType('logs', 1), 'LONGTEXT', '[Palavra Reservada] Tipo virou LONGTEXT');
}

// ----------------------------------------------------------------------------
// 16. TESTE DE RENOMEAÇÃO EM CASCATA DE FK E PK COMPOSTA
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 16: Renomeação em Cascata de FK e PK Composta ---');
{
  const sqlPkComposta = `CREATE TABLE itens (\n  pedido_id INT,\n  produto_id INT,\n  PRIMARY KEY (pedido_id, produto_id)\n);`;
  const simPk = new TridirectionalSimulator(sqlPkComposta, 'MySQL');

  simPk.canvasInputColName('itens', 0, 'id_pedido');
  simPk.canvasBlurCol('itens', 0);
  assertEqual(simPk.getCanvasColName('itens', 0), 'id_pedido', '[PK Composta] pedido_id -> id_pedido');
  assertEqual(simPk.sqlCode.includes('PRIMARY KEY (id_pedido, produto_id)'), true, '[PK Composta] SQL atualizou constraint');

  const sqlFkMulti = `CREATE TABLE clientes (\n  id INT PRIMARY KEY,\n  nome VARCHAR(100)\n);\n\nCREATE TABLE pedidos (\n  id INT PRIMARY KEY,\n  cliente_id INT,\n  FOREIGN KEY (cliente_id) REFERENCES clientes(id)\n);`;
  const simFk = new TridirectionalSimulator(sqlFkMulti, 'MySQL');

  // Renomear clientes.id para cod_cliente -> deve atualizar REFERENCES clientes(cod_cliente)
  simFk.canvasInputColName('clientes', 0, 'cod_cliente');
  simFk.canvasBlurCol('clientes', 0);
  assertEqual(simFk.getCanvasColName('clientes', 0), 'cod_cliente', '[FK Multi] clientes.id -> cod_cliente');
  assertEqual(simFk.sqlCode.includes('REFERENCES clientes(cod_cliente)'), true, '[FK Multi] REFERENCES clientes(cod_cliente) atualizado em pedidos');

  // Renomear cliente_id em pedidos para id_cliente -> deve atualizar FOREIGN KEY (id_cliente)
  simFk.sidebarInputColName('pedidos', 1, 'id_cliente');
  simFk.sidebarBlurCol('pedidos', 1);
  assertEqual(simFk.getSidebarColName('pedidos', 1), 'id_cliente', '[FK Multi] pedidos.cliente_id -> id_cliente');
  assertEqual(simFk.sqlCode.includes('FOREIGN KEY (id_cliente)'), true, '[FK Multi] FOREIGN KEY (id_cliente) atualizado em pedidos');
}

// ----------------------------------------------------------------------------
// 17. TESTE DE TIPOS COMPOSTOS E CONSTRAINTS COMPLEXAS
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 17: Tipos Compostos e Constraints Complexas ---');
{
  const sqlComplex = `CREATE TABLE complexa (\n  id INT PRIMARY KEY,\n  peso DOUBLE PRECISION,\n  num INT UNSIGNED,\n  criado_em TIMESTAMP WITH TIME ZONE,\n  msg VARCHAR(100) DEFAULT 'a, b',\n  valor DECIMAL(10, 2) CHECK (valor > 0 AND valor < 100)\n);`;
  const sim = new TridirectionalSimulator(sqlComplex, 'PostgreSQL');

  assertEqual(sim.getCanvasColType('complexa', 1), 'DOUBLE PRECISION', '[Tipos Compostos] DOUBLE PRECISION');
  assertEqual(sim.getCanvasColType('complexa', 2), 'INT UNSIGNED', '[Tipos Compostos] INT UNSIGNED');
  assertEqual(sim.getCanvasColType('complexa', 3), 'TIMESTAMP WITH TIME ZONE', '[Tipos Compostos] TIMESTAMP WITH TIME ZONE');
  assertEqual(sim.getCanvasColType('complexa', 4), 'VARCHAR(100)', '[Tipos Compostos] DEFAULT com vírgula "a, b"');
  assertEqual(sim.getCanvasColType('complexa', 5), 'DECIMAL(10, 2)', '[Tipos Compostos] CHECK com parênteses e operadores');
}

// ----------------------------------------------------------------------------
// 18. TESTE DE CRLF (\r\n), COMENTÁRIOS DE BLOCO E SCHEMAS
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 18: CRLF, Comentários de Bloco e Schemas ---');
{
  // CRLF
  const sqlCrlf = "CREATE TABLE crlf_tabela (\r\n  id INT PRIMARY KEY,\r\n  nome VARCHAR(50)\r\n);\r\n";
  const simCrlf = new TridirectionalSimulator(sqlCrlf, 'MySQL');
  assertEqual(simCrlf.getCanvasColName('crlf_tabela', 0), 'id', '[CRLF] Col 0 nome');
  assertEqual(simCrlf.getCanvasColType('crlf_tabela', 1), 'VARCHAR(50)', '[CRLF] Col 1 tipo');

  // Comentários de Bloco com caracteres de fecho falso
  const sqlBlockComment = `CREATE TABLE comentarios (\n  id INT PRIMARY KEY,\n  /* comentário de bloco com ); dentro */\n  nome VARCHAR(100)\n);`;
  const simComment = new TridirectionalSimulator(sqlBlockComment, 'MySQL');
  assertEqual(simComment.getCanvasColName('comentarios', 1), 'nome', '[Bloco Comentário] Ignora ); dentro de /* */');

  // Schemas em PostgreSQL: public.usuarios
  const sqlPgSchema = `CREATE TABLE public.usuarios (\n  id SERIAL PRIMARY KEY,\n  nome VARCHAR(100)\n);`;
  const simPg = new TridirectionalSimulator(sqlPgSchema, 'PostgreSQL');
  simPg.canvasInputColName('usuarios', 1, 'nome_completo');
  simPg.canvasBlurCol('usuarios', 1);
  assertEqual(simPg.getCanvasColName('usuarios', 1), 'nome_completo', '[Schema PG] public.usuarios renomeado com sucesso');
  assertEqual(simPg.sqlCode.includes('public.usuarios'), true, '[Schema PG] Preserva prefixo public.');
}

// ----------------------------------------------------------------------------
// 19. TESTE DE VALIDAÇÃO SEMÂNTICA (WARNINGS PARA COLUNAS E TABELAS INEXISTENTES EM PK/FK)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 19: Validação Semântica (Avisos de Integridade) ---');
{
  // 1. Tabela com coluna inexistente na Chave Primária Composta (o caso exato trazido pelo usuário!)
  const sqlSemanticError = `CREATE TABLE itens_pedido (
  pedido_id INT,
  dasdsadasdas INT,
  quantidade INT,
  preco_unitario DECIMAL(10,2),
  PRIMARY KEY (pedido_id, aa),
  FOREIGN KEY (pedido_id) REFERENCES pedidos_renomado(id),
  FOREIGN KEY (dasdsadasdas) REFERENCES Produtos(id)
);`;

  const parsedSemantic = parseSqlSchema(sqlSemanticError, 'MySQL');
  assertEqual(
    Boolean(parsedSemantic.warnings && parsedSemantic.warnings.length > 0),
    true,
    '[Validação Semântica] Detectou problemas semânticos'
  );

  const pkWarning = parsedSemantic.warnings?.find(w => w.message.includes('aa'));
  assertEqual(
    Boolean(pkWarning),
    true,
    '[Validação Semântica PK] Emitiu warning sobre coluna "aa" inexistente'
  );

  const fkWarningTable = parsedSemantic.warnings?.find(w => w.message.includes('pedidos_renomado'));
  assertEqual(
    Boolean(fkWarningTable),
    true,
    '[Validação Semântica FK Tabela] Emitiu warning sobre tabela referenciada "pedidos_renomado" inexistente'
  );

  const fkWarningProd = parsedSemantic.warnings?.find(w => w.message.includes('Produtos'));
  assertEqual(
    Boolean(fkWarningProd),
    true,
    '[Validação Semântica FK Tabela] Emitiu warning sobre tabela referenciada "Produtos" inexistente'
  );
}

// ----------------------------------------------------------------------------
// 20. TESTE DE COLISÃO TEMPORÁRIA DE NOMES DURANTE DIGITAÇÃO (id e id2 -> apaga 2)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 20: Colisão Temporária de Nomes (id e id2 -> id) ---');
{
  const sqlColDuplicate = `CREATE TABLE teste (\n  id INT PRIMARY KEY,\n  id2 INT\n);`;
  const sim = new TridirectionalSimulator(sqlColDuplicate, 'MySQL');

  // Usuário começa a renomear id2 para id_externo. Primeiro apaga o '2':
  sim.canvasInputColName('teste', 1, 'id');
  // Por um instante ambas as colunas se chamam 'id'.
  // A coluna 0 DEVE continuar sendo a coluna 0, e a coluna 1 DEVE ser a editada!
  assertEqual(sim.getCanvasColName('teste', 0), 'id', '[Colisão id / id2] Coluna 0 permanece id');
  assertEqual(sim.getCanvasColName('teste', 1), 'id', '[Colisão id / id2] Coluna 1 recebe temporariamente id');

  // Continua digitando para 'id_externo'
  sim.canvasInputColName('teste', 1, 'id_externo');
  sim.canvasBlurCol('teste', 1);

  assertEqual(sim.getCanvasColName('teste', 0), 'id', '[Colisão Resolvida] Coluna 0 permanece id');
  assertEqual(sim.getCanvasColName('teste', 1), 'id_externo', '[Colisão Resolvida] Coluna 1 vira id_externo');
  assertEqual(sim.sqlCode.includes('id INT PRIMARY KEY'), true, '[Colisão Resolvida SQL] Coluna 0 id preservada');
  assertEqual(sim.sqlCode.includes('id_externo INT'), true, '[Colisão Resolvida SQL] Coluna 1 id_externo atualizada');
}

// ----------------------------------------------------------------------------
// 21. TESTE DE RENOMEAÇÃO DE TABELA PELA SIDEBAR + BLUR COM NOME VAZIO
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 21: Renomeação de Tabela pela Sidebar e Blur Vazio ---');
{
  const sqlSidebarTable = `CREATE TABLE produtos (\n  id INT PRIMARY KEY,\n  nome VARCHAR(100)\n);\n\nCREATE TABLE itens (\n  id INT PRIMARY KEY,\n  produto_id INT,\n  FOREIGN KEY (produto_id) REFERENCES produtos(id)\n);`;
  const sim = new TridirectionalSimulator(sqlSidebarTable, 'MySQL');

  // Renomeia produtos -> mercadorias via Sidebar
  sim.sidebarInputTableName('produtos', 'mercadorias');
  assertEqual(sim.getSidebarTableName('mercadorias'), 'mercadorias', '[Sidebar Rename Table] Sidebar atualizada');
  assertEqual(sim.getCanvasTableName('mercadorias'), 'mercadorias', '[Sidebar Rename Table] Canvas atualizado');
  assertEqual(sim.sqlCode.includes('CREATE TABLE mercadorias'), true, '[Sidebar Rename Table SQL] CREATE TABLE mercadorias');
  assertEqual(sim.sqlCode.includes('REFERENCES mercadorias(id)'), true, '[Sidebar Rename Table SQL] FK atualizada');

  // Apaga o nome inteiro da tabela e dá blur (deve restaurar)
  sim.sidebarInputTableName('mercadorias', '');
  assertEqual(sim.getSidebarTableName('mercadorias'), '', '[Sidebar Table Empty] Focado em vazio');
  sim.sidebarBlurTable('mercadorias');
  assertEqual(sim.sqlCode.includes('CREATE TABLE mercadorias'), true, '[Sidebar Table Blur] Restaurou nome da tabela');
}

// ----------------------------------------------------------------------------
// 22. TESTE DE VARIAÇÕES DE FOREIGN KEY (SELF-FK E FK INLINE)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 22: Self-FK e FK Inline ---');
{
  // 1. Self-FK (autorreferência: funcionarios com gerente_id REFERENCES funcionarios(id))
  const sqlSelfFk = `CREATE TABLE funcionarios (\n  id INT PRIMARY KEY,\n  nome VARCHAR(100),\n  gerente_id INT,\n  FOREIGN KEY (gerente_id) REFERENCES funcionarios(id)\n);`;
  const simSelf = new TridirectionalSimulator(sqlSelfFk, 'MySQL');

  // Renomeia funcionarios -> colaboradores
  const tName = Object.keys(simSelf.schema.tables)[0];
  simSelf.storeRenameTable('funcionarios', 'colaboradores', tName);
  assertEqual(simSelf.sqlCode.includes('CREATE TABLE colaboradores'), true, '[Self-FK] CREATE TABLE colaboradores');
  assertEqual(simSelf.sqlCode.includes('REFERENCES colaboradores(id)'), true, '[Self-FK] REFERENCES colaboradores(id) atualizado');

  // Renomeia id -> cod_func
  simSelf.storeRenameColumn('colaboradores', 'id', 'cod_func', 'id');
  assertEqual(simSelf.sqlCode.includes('cod_func INT PRIMARY KEY'), true, '[Self-FK] id -> cod_func');
  assertEqual(simSelf.sqlCode.includes('REFERENCES colaboradores(cod_func)'), true, '[Self-FK] REFERENCES colaboradores(cod_func)');

  // 2. FK Inline (PostgreSQL / SQLite style)
  const sqlInlineFk = `CREATE TABLE autores (\n  id SERIAL PRIMARY KEY,\n  nome TEXT\n);\n\nCREATE TABLE livros (\n  id SERIAL PRIMARY KEY,\n  titulo TEXT,\n  autor_id INT REFERENCES autores(id)\n);`;
  const simInline = new TridirectionalSimulator(sqlInlineFk, 'PostgreSQL');
  assertEqual(simInline.errors.length, 0, '[FK Inline] Parse válido');
  assertEqual(simInline.schema.relationships.length, 1, '[FK Inline] Detectou relacionamento');
  assertEqual(simInline.schema.relationships[0].fromTable, 'livros', '[FK Inline] fromTable livros');
  assertEqual(simInline.schema.relationships[0].toTable, 'autores', '[FK Inline] toTable autores');
}

// ----------------------------------------------------------------------------
// 23. TESTE DE CONFLITO ENTRE MONACO E UI (UNDO / REDO E ERRO CRUZADO)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 23: Undo / Redo no Monaco e Erro Cruzado ---');
{
  const originalSql = `CREATE TABLE usuarios (\n  id INT PRIMARY KEY,\n  nome VARCHAR(100)\n);`;
  const sim = new TridirectionalSimulator(originalSql, 'MySQL');

  // 1. Usuário digita algo na Sidebar que gera rascunho inválido
  sim.sidebarInputColType('usuarios', 1, 'VARCHAR(');
  assertEqual(sim.getCanvasColType('usuarios', 1), 'VARCHAR(', '[Undo Passo 1] Canvas com rascunho');
  assertEqual(sim.getSidebarColType('usuarios', 1), 'VARCHAR(', '[Undo Passo 1] Sidebar com rascunho');

  // 2. Usuário vai no Monaco e aperta Ctrl+Z (restaura o SQL original perfeito sem passar pelo blur da Sidebar)
  sim.setSql(originalSql, false); // preserveInlineDrafts = false
  assertEqual(sim.errors.length, 0, '[Undo Monaco] Erros limpos');
  assertEqual(sim.getCanvasColType('usuarios', 1), 'VARCHAR(100)', '[Undo Monaco] Canvas restaurado limpo sem draft residual');
  assertEqual(sim.getSidebarColType('usuarios', 1), 'VARCHAR(100)', '[Undo Monaco] Sidebar restaurada limpa sem draft residual');

  // 3. Erro cruzado: coluna com erro de tipo enquanto renomeia a tabela
  sim.canvasInputColType('usuarios', 1, 'NUMERIC(');
  assertEqual(sim.getCanvasColType('usuarios', 1), 'NUMERIC(', '[Erro Cruzado] Tipo com erro');
  // Agora renomeia a tabela
  sim.canvasState.editingTable = 'usuarios';
  sim.storeRenameTable('usuarios', 'usuarios_novos', 'usuarios');
  assertEqual(sim.sqlCode.includes('CREATE TABLE usuarios_novos'), true, '[Erro Cruzado] Tabela renomeada');
  assertEqual(sim.getCanvasColType('usuarios', 1), 'NUMERIC(', '[Erro Cruzado] Tipo rascunho preservado');
}

// ----------------------------------------------------------------------------
// 24. TESTE DE UNIQUE COMPOSTO VS UNIQUE SIMPLES NA CARDINALIDADE (1:1 VS 1:N)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 24: Unique Composto vs Simples na Cardinalidade ---');
{
  const sqlUnique = `CREATE TABLE pedidos (
    id INT AUTO_INCREMENT PRIMARY KEY
  );

  CREATE TABLE pagamentos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    pedido_id INT NOT NULL UNIQUE,
    FOREIGN KEY (pedido_id) REFERENCES pedidos(id)
  );

  CREATE TABLE itens_pedido (
    id INT AUTO_INCREMENT PRIMARY KEY,
    pedido_id INT NOT NULL,
    produto_id INT NOT NULL,
    FOREIGN KEY (pedido_id) REFERENCES pedidos(id),
    CONSTRAINT uk_pedido_produto UNIQUE (pedido_id, produto_id)
  );`;

  const sim = new TridirectionalSimulator(sqlUnique, 'MariaDB');
  const relPagamentos = sim.schema.relationships.find(r => r.fromTable === 'pagamentos' && r.fromCol === 'pedido_id');
  const relItens = sim.schema.relationships.find(r => r.fromTable === 'itens_pedido' && r.fromCol === 'pedido_id');

  // pagamentos.pedido_id é UNIQUE simples -> 1:1 ('one-to-one')
  assertEqual(relPagamentos?.cardinality, 'one-to-one', '[Cardinalidade 1:1] pagamentos -> pedidos é 1:1 devido a UNIQUE simples');

  // itens_pedido.pedido_id faz parte de UNIQUE composto -> 1:N ('zero-to-many') com pé-de-galinha
  assertEqual(relItens?.cardinality, 'zero-to-many', '[Cardinalidade 1:N] itens_pedido -> pedidos é 1:N (pé-de-galinha) com UNIQUE composto');
}

// ----------------------------------------------------------------------------
// 25. TESTE DE RESTAURAÇÃO DE TIPO E NOME QUANDO SEGUIDO DE CONSTRAINTS (NOT NULL, DEFAULT, AUTO_INCREMENT)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 25: Restauração de Tipo/Nome com Constraints Inline ---');
{
  const sqlConstraints = `CREATE TABLE complex_constraints (
  id INT PRIMARY KEY AUTO_INCREMENT,
  nome VARCHAR(100) NOT NULL,
  saldo DECIMAL(10,2) DEFAULT 0.00,
  ativo BOOLEAN NOT NULL DEFAULT true
);`;

  const sim = new TridirectionalSimulator(sqlConstraints, 'MySQL');

  // 1. Apaga tipo de "nome" (seguido de NOT NULL) até ficar vazio e depois restaura no blur
  sim.canvasInputColType('complex_constraints', 1, '');
  assertEqual(sim.sqlCode.includes('nome NOT NULL'), true, '[Espaçamento] Ao esvaziar tipo, não duplica espaço antes de NOT NULL');
  sim.canvasBlurCol('complex_constraints', 1);
  assertEqual(sim.sqlCode.includes('nome VARCHAR(100) NOT NULL'), true, '[Blur Restore] Restaurou VARCHAR(100) perfeitamente sem espaços fantasmas');

  // 2. Apaga tipo de "saldo" (seguido de DEFAULT 0.00) até ficar vazio e depois restaura no blur
  sim.sidebarInputColType('complex_constraints', 2, '');
  assertEqual(sim.sqlCode.includes('saldo DEFAULT 0.00'), true, '[Espaçamento] Ao esvaziar tipo, não duplica espaço antes de DEFAULT');
  sim.sidebarBlurCol('complex_constraints', 2);
  assertEqual(sim.sqlCode.includes('saldo DECIMAL(10,2) DEFAULT 0.00'), true, '[Blur Restore] Restaurou DECIMAL(10,2) perfeitamente antes de DEFAULT');

  // 3. Apaga o NOME de "nome" (deixando apenas VARCHAR(100) NOT NULL) e restaura no blur
  sim.canvasInputColName('complex_constraints', 1, '');
  assertEqual(sim.sqlCode.includes('VARCHAR(100) NOT NULL'), true, '[Espaçamento] Ao esvaziar nome, mantém definição limpa');
  sim.canvasBlurCol('complex_constraints', 1);
  assertEqual(sim.sqlCode.includes('nome VARCHAR(100) NOT NULL'), true, '[Blur Restore] Restaurou nome da coluna com NOT NULL');
}

// ----------------------------------------------------------------------------
// 26. TESTE DE ADICIONAR COLUNA VIA SIDEBAR (addColumn)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 26: Adicionar Coluna via Sidebar ---');
{
  const sqlBase = `CREATE TABLE produtos (\n  id INT PRIMARY KEY,\n  nome VARCHAR(100)\n);\n\nCREATE TABLE clientes (\n  id INT PRIMARY KEY\n);`;
  const sim = new TridirectionalSimulator(sqlBase, 'MySQL');

  // Adiciona uma coluna na tabela produtos
  sim.diagram.addColumn('produtos');
  assertEqual(sim.schema.tables.produtos.columns.length, 3, '[Add Col] Tabela produtos agora tem 3 colunas');
  assertEqual(sim.schema.tables.produtos.columns[2].name, 'nova_coluna_1', '[Add Col] Nome gerado sequencial nova_coluna_1');
  assertEqual(sim.schema.tables.produtos.columns[2].type, 'VARCHAR(100)', '[Add Col] Tipo padrão VARCHAR(100)');
  assertEqual(sim.sqlCode.includes('nome VARCHAR(100),'), true, '[Add Col] Linha anterior recebeu vírgula');
  assertEqual(sim.sqlCode.includes('nova_coluna_1 VARCHAR(100)'), true, '[Add Col] Nova coluna inserida');

  // Adiciona segunda coluna para testar incremento de nome (nova_coluna_2)
  sim.diagram.addColumn('produtos');
  assertEqual(sim.schema.tables.produtos.columns.length, 4, '[Add Col 2] Tabela produtos agora tem 4 colunas');
  assertEqual(sim.schema.tables.produtos.columns[3].name, 'nova_coluna_2', '[Add Col 2] Nome gerado sequencial nova_coluna_2');

  // Tabela clientes não foi afetada
  assertEqual(sim.schema.tables.clientes.columns.length, 1, '[Add Col Isolamento] Tabela clientes intacta');
}

// ----------------------------------------------------------------------------
// 27. TESTE DE REMOVER COLUNA E REMOVER TABELA (MULTILINHA E MINIFICADO)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 27: Remover Coluna e Tabela ---');
{
  // 1. Remover coluna do meio em SQL multilinha
  const sqlMulti = `CREATE TABLE usuarios (
  id INT PRIMARY KEY,
  email VARCHAR(100) NOT NULL,
  nome VARCHAR(100)
);

CREATE TABLE pedidos (
  id INT PRIMARY KEY
);`;

  const simMulti = new TridirectionalSimulator(sqlMulti, 'MySQL');
  simMulti.diagram.removeColumn('usuarios', 'email', 1);
  assertEqual(simMulti.schema.tables.usuarios.columns.length, 2, '[Remove Col Meio] Restam 2 colunas');
  assertEqual(simMulti.schema.tables.usuarios.columns.map(c => c.name).includes('email'), false, '[Remove Col Meio] Coluna email excluída');
  assertEqual(simMulti.errors.length, 0, '[Remove Col Meio] SQL sintaticamente perfeito');

  // 2. Remover última coluna em SQL multilinha
  simMulti.diagram.removeColumn('usuarios', 'nome', 1);
  assertEqual(simMulti.schema.tables.usuarios.columns.length, 1, '[Remove Col Fim] Resta 1 coluna (id)');
  assertEqual(simMulti.errors.length, 0, '[Remove Col Fim] SQL válido sem vírgula residual na última linha');

  // 3. Remover tabela inteira
  simMulti.diagram.removeTable('usuarios');
  assertEqual(Object.keys(simMulti.schema.tables).length, 1, '[Remove Table] Apenas tabela pedidos resta');
  assertEqual(simMulti.schema.tables.usuarios, undefined, '[Remove Table] usuarios removida');
  assertEqual(simMulti.sqlCode.includes('CREATE TABLE usuarios'), false, '[Remove Table] Bloco CREATE TABLE usuarios apagado');
  assertEqual(simMulti.sqlCode.includes('CREATE TABLE pedidos'), true, '[Remove Table] Bloco pedidos preservado intacto');
  assertEqual(simMulti.errors.length, 0, '[Remove Table] SQL resultante válido');

  // 4. Remover coluna em SQL minificado (uma única linha)
  const sqlMin = `CREATE TABLE itens (id INT PRIMARY KEY, preco DECIMAL(10,2), qtd INT);`;
  const simMin = new TridirectionalSimulator(sqlMin, 'MySQL');
  simMin.diagram.removeColumn('itens', 'preco', 1);
  assertEqual(simMin.schema.tables.itens.columns.length, 2, '[Remove Col Minificado] Restam 2 colunas');
  assertEqual(simMin.sqlCode.includes('preco'), false, '[Remove Col Minificado] preco removido do SQL minificado');
  assertEqual(simMin.errors.length, 0, '[Remove Col Minificado] SQL minificado válido');
}

// ----------------------------------------------------------------------------
// 28. TESTE DE REMOÇÃO DA ÚLTIMA COLUNA (OPÇÃO 4 - TABELA VAZIA SEM FANTASMAS)
// ----------------------------------------------------------------------------
console.log('--- Iniciando Bateria 28: Remoção da Última Coluna (Tabela Vazia Sem Colunas Fantasmas) ---');
{
  const singleColSql = `CREATE TABLE DASDSADSA (\n  col1 VARCHAR(100)\n);`;
  const sim = new TridirectionalSimulator(singleColSql, 'MySQL');

  assertEqual(sim.schema.tables.DASDSADSA.columns.length, 1, '[Opção 4 Pré] Tabela começa com 1 coluna');
  assertEqual(sim.getCanvasColName('DASDSADSA', 0), 'col1', '[Opção 4 Pré] Canvas exibe col1');
  assertEqual(sim.getCanvasColType('DASDSADSA', 0), 'VARCHAR(100)', '[Opção 4 Pré] Canvas exibe VARCHAR(100)');

  // Remove a única coluna existente
  sim.diagram.removeColumn('DASDSADSA', 'col1', 0);

  // 1. Tabela fica com 0 colunas
  assertEqual(sim.schema.tables.DASDSADSA.columns.length, 0, '[Opção 4] Tabela deve ter 0 colunas');

  // 2. Não deve exibir nenhum tipo fantasma no Canvas nem na Sidebar (retorna null pois não há coluna no índice 0)
  assertEqual(sim.getCanvasColType('DASDSADSA', 0), null, '[Opção 4] Canvas não exibe tipo fantasma');
  assertEqual(sim.getSidebarColType('DASDSADSA', 0), null, '[Opção 4] Sidebar não exibe tipo fantasma');
  assertEqual(sim.getCanvasColName('DASDSADSA', 0), null, '[Opção 4] Canvas não exibe nome de coluna fantasma');
  assertEqual(sim.getSidebarColName('DASDSADSA', 0), null, '[Opção 4] Sidebar não exibe nome de coluna fantasma');

  // 3. Tabela continua na lista de tabelas, com status de erro visual (pois CREATE TABLE () é sintaxe inválida no SQL)
  assertEqual(!!sim.tableErrors['DASDSADSA'], true, '[Opção 4] Tabela tem erro registrado indicando sintaxe vazia');
  assertEqual(sim.sqlCode.includes('CREATE TABLE DASDSADSA'), true, '[Opção 4] Bloco CREATE TABLE DASDSADSA permanece no SQL');
}

// ============================================================================
// BATERIA 29: Restauração de Tipo Vazio em Coluna Sem Constraint (Canvas e Sidebar)
// ============================================================================
console.log('--- Iniciando Bateria 29: Restauração de Tipo Vazio em Coluna Sem Constraint (Canvas e Sidebar) ---');
{
  const sql = `CREATE TABLE cliente (\n  id INT PRIMARY KEY,\n  nome VARCHAR(100),\n  cpf VARCHAR(14)\n);`;
  const sim = new TridirectionalSimulator(sql, 'MySQL');

  // 1. Canvas: apaga VARCHAR(100) da coluna intermediária sem constraint e dá blur
  sim.canvasInputColType('cliente', 1, '');
  sim.canvasBlurCol('cliente', 1);
  assertEqual(sim.sqlCode.includes('nome VARCHAR(100),'), true, '[Bateria 29 - Canvas meio] SQL restaura nome VARCHAR(100),');
  assertEqual(sim.getCanvasColType('cliente', 1), 'VARCHAR(100)', '[Bateria 29 - Canvas meio] Canvas restaura VARCHAR(100)');
  assertEqual(sim.getSidebarColType('cliente', 1), 'VARCHAR(100)', '[Bateria 29 - Canvas meio] Sidebar restaura VARCHAR(100)');
  assertEqual(!!sim.tableErrors['cliente'], false, '[Bateria 29 - Canvas meio] Sem erro após restauração');

  // 2. Canvas: apaga VARCHAR(14) da última coluna sem constraint e dá blur
  sim.canvasInputColType('cliente', 2, '');
  sim.canvasBlurCol('cliente', 2);
  assertEqual(sim.sqlCode.includes('cpf VARCHAR(14)'), true, '[Bateria 29 - Canvas fim] SQL restaura cpf VARCHAR(14)');
  assertEqual(sim.getCanvasColType('cliente', 2), 'VARCHAR(14)', '[Bateria 29 - Canvas fim] Canvas restaura VARCHAR(14)');
  assertEqual(sim.getSidebarColType('cliente', 2), 'VARCHAR(14)', '[Bateria 29 - Canvas fim] Sidebar restaura VARCHAR(14)');
  assertEqual(!!sim.tableErrors['cliente'], false, '[Bateria 29 - Canvas fim] Sem erro após restauração');

  // 3. Sidebar: apaga VARCHAR(100) sem constraint e dá blur
  sim.sidebarInputColType('cliente', 1, '');
  sim.sidebarBlurCol('cliente', 1);
  assertEqual(sim.sqlCode.includes('nome VARCHAR(100),'), true, '[Bateria 29 - Sidebar] SQL restaura nome VARCHAR(100),');
  assertEqual(sim.getCanvasColType('cliente', 1), 'VARCHAR(100)', '[Bateria 29 - Sidebar] Canvas restaura VARCHAR(100)');
  assertEqual(sim.getSidebarColType('cliente', 1), 'VARCHAR(100)', '[Bateria 29 - Sidebar] Sidebar restaura VARCHAR(100)');
  assertEqual(!!sim.tableErrors['cliente'], false, '[Bateria 29 - Sidebar] Sem erro após restauração');
}

// ============================================================================
// BATERIA 30: Toggle de Constraints (PK, UQ, NN) em SQL Multilinha e Minificado (1 linha)
// ============================================================================
console.log('--- Iniciando Bateria 30: Toggle de Constraints (PK, UQ, NN) em SQL Multilinha e Minificado ---');
{
  // 1. SQL Multilinha (incluindo DECIMAL(10,2) com vírgula interna e última coluna sem vírgula)
  const multilineSql = `CREATE TABLE produto (\n  id INT,\n  codigo VARCHAR(50),\n  preco DECIMAL(10,2)\n);`;
  const simMulti = new TridirectionalSimulator(multilineSql, 'MySQL');

  simMulti.setSql(toggleColumnConstraintInSql(simMulti.sqlCode, 'produto', 'id', 'PRIMARY KEY', true));
  assertEqual(simMulti.schema.tables.produto.columns[0].isPk, true, '[Bateria 30 - Multi] Liga PK em id');
  assertEqual(!!simMulti.tableErrors['produto'], false, '[Bateria 30 - Multi] Sem erro após ligar PK');

  simMulti.setSql(toggleColumnConstraintInSql(simMulti.sqlCode, 'produto', 'codigo', 'UNIQUE', true));
  simMulti.setSql(toggleColumnConstraintInSql(simMulti.sqlCode, 'produto', 'codigo', 'NOT NULL', true));
  assertEqual(simMulti.schema.tables.produto.columns[1].unique, true, '[Bateria 30 - Multi] Liga UQ em codigo');
  assertEqual(simMulti.schema.tables.produto.columns[1].nullable, false, '[Bateria 30 - Multi] Liga NN em codigo');

  simMulti.setSql(toggleColumnConstraintInSql(simMulti.sqlCode, 'produto', 'preco', 'NOT NULL', true));
  assertEqual(simMulti.schema.tables.produto.columns[2].nullable, false, '[Bateria 30 - Multi] Liga NN em preco DECIMAL(10,2)');
  assertEqual(simMulti.schema.tables.produto.columns[2].type, 'DECIMAL(10,2)', '[Bateria 30 - Multi] Preserva DECIMAL(10,2)');

  simMulti.setSql(toggleColumnConstraintInSql(simMulti.sqlCode, 'produto', 'codigo', 'UNIQUE', false));
  simMulti.setSql(toggleColumnConstraintInSql(simMulti.sqlCode, 'produto', 'id', 'PRIMARY KEY', false));
  assertEqual(simMulti.schema.tables.produto.columns[1].unique, false, '[Bateria 30 - Multi] Desliga UQ em codigo');
  assertEqual(simMulti.schema.tables.produto.columns[1].nullable, false, '[Bateria 30 - Multi] Mantém NN ao desligar UQ');
  assertEqual(simMulti.schema.tables.produto.columns[0].isPk, false, '[Bateria 30 - Multi] Desliga PK em id');
  assertEqual(!!simMulti.tableErrors['produto'], false, '[Bateria 30 - Multi] Sem erro ao desligar constraints');

  // 2. SQL Minificado (tudo em uma única linha)
  const oneLineSql = `CREATE TABLE usuario (id INT, email VARCHAR(100), saldo DECIMAL(10,2));`;
  const simOneLine = new TridirectionalSimulator(oneLineSql, 'MySQL');

  simOneLine.setSql(toggleColumnConstraintInSql(simOneLine.sqlCode, 'usuario', 'id', 'PRIMARY KEY', true));
  simOneLine.setSql(toggleColumnConstraintInSql(simOneLine.sqlCode, 'usuario', 'email', 'UNIQUE', true));
  simOneLine.setSql(toggleColumnConstraintInSql(simOneLine.sqlCode, 'usuario', 'email', 'NOT NULL', true));
  simOneLine.setSql(toggleColumnConstraintInSql(simOneLine.sqlCode, 'usuario', 'saldo', 'NOT NULL', true));

  assertEqual(simOneLine.schema.tables.usuario.columns[0].isPk, true, '[Bateria 30 - 1 Linha] Liga PK em id');
  assertEqual(simOneLine.schema.tables.usuario.columns[1].unique, true, '[Bateria 30 - 1 Linha] Liga UQ em email');
  assertEqual(simOneLine.schema.tables.usuario.columns[1].nullable, false, '[Bateria 30 - 1 Linha] Liga NN em email');
  assertEqual(simOneLine.schema.tables.usuario.columns[2].nullable, false, '[Bateria 30 - 1 Linha] Liga NN em saldo DECIMAL(10,2)');
  assertEqual(!!simOneLine.tableErrors['usuario'], false, '[Bateria 30 - 1 Linha] Sem erro em SQL minificado');

  simOneLine.setSql(toggleColumnConstraintInSql(simOneLine.sqlCode, 'usuario', 'email', 'UNIQUE', false));
  simOneLine.setSql(toggleColumnConstraintInSql(simOneLine.sqlCode, 'usuario', 'saldo', 'NOT NULL', false));
  assertEqual(simOneLine.schema.tables.usuario.columns[1].unique, false, '[Bateria 30 - 1 Linha] Desliga UQ em email');
  assertEqual(simOneLine.schema.tables.usuario.columns[1].nullable, false, '[Bateria 30 - 1 Linha] Mantém NN em email');
  assertEqual(simOneLine.schema.tables.usuario.columns[2].nullable, true, '[Bateria 30 - 1 Linha] Desliga NN em saldo');
  assertEqual(!!simOneLine.tableErrors['usuario'], false, '[Bateria 30 - 1 Linha] Sem erro após desligar em SQL minificado');

  // 3. PK Composta (1 inline -> 2 no rodapé -> 1 volta pra inline -> 0) em Multilinha
  const compSql = `CREATE TABLE item_pedido (\n  pedido_id INT PRIMARY KEY,\n  produto_id INT,\n  qtd INT\n);`;
  const simComp = new TridirectionalSimulator(compSql, 'MySQL');

  simComp.setSql(toggleColumnConstraintInSql(simComp.sqlCode, 'item_pedido', 'produto_id', 'PRIMARY KEY', true));
  assertEqual(simComp.sqlCode.includes('PRIMARY KEY (pedido_id, produto_id)'), true, '[Bateria 30 - PK Composta] Converte para PRIMARY KEY (pedido_id, produto_id) no rodapé');
  assertEqual(simComp.schema.tables.item_pedido.columns[0].isPk, true, '[Bateria 30 - PK Composta] pedido_id é PK');
  assertEqual(simComp.schema.tables.item_pedido.columns[1].isPk, true, '[Bateria 30 - PK Composta] produto_id é PK');
  assertEqual(!!simComp.tableErrors['item_pedido'], false, '[Bateria 30 - PK Composta] Sem erro com PK composta');

  simComp.setSql(toggleColumnConstraintInSql(simComp.sqlCode, 'item_pedido', 'pedido_id', 'PRIMARY KEY', false));
  assertEqual(simComp.sqlCode.includes('PRIMARY KEY ('), false, '[Bateria 30 - PK Composta] Remove rodapé ao voltar para 1 PK');
  assertEqual(simComp.sqlCode.includes('produto_id INT PRIMARY KEY'), true, '[Bateria 30 - PK Composta] Volta produto_id para inline PRIMARY KEY');
  assertEqual(simComp.schema.tables.item_pedido.columns[0].isPk, false, '[Bateria 30 - PK Composta] pedido_id não é mais PK');
  assertEqual(simComp.schema.tables.item_pedido.columns[1].isPk, true, '[Bateria 30 - PK Composta] produto_id continua PK');
  assertEqual(!!simComp.tableErrors['item_pedido'], false, '[Bateria 30 - PK Composta] Sem erro ao voltar para 1 PK');

  // 4. PK Composta em SQL Minificado (1 linha)
  const compOneLine = `CREATE TABLE rel (a INT PRIMARY KEY, b INT);`;
  const simCompOne = new TridirectionalSimulator(compOneLine, 'MySQL');
  simCompOne.setSql(toggleColumnConstraintInSql(simCompOne.sqlCode, 'rel', 'b', 'PRIMARY KEY', true));
  assertEqual(simCompOne.sqlCode.includes('PRIMARY KEY (a, b)'), true, '[Bateria 30 - PK Composta 1 Linha] Converte para PRIMARY KEY (a, b)');
  assertEqual(simCompOne.schema.tables.rel.columns[0].isPk, true, '[Bateria 30 - PK Composta 1 Linha] a é PK');
  assertEqual(simCompOne.schema.tables.rel.columns[1].isPk, true, '[Bateria 30 - PK Composta 1 Linha] b é PK');
  assertEqual(!!simCompOne.tableErrors['rel'], false, '[Bateria 30 - PK Composta 1 Linha] Sem erro');

  // 5. Excluir uma coluna que faz parte de PK composta (remove órfão e volta a outra para inline)
  const compDeleteSql = `CREATE TABLE item_pedido (\n  pedido_id INT,\n  produto_id INT,\n  qtd INT,\n  PRIMARY KEY (pedido_id, produto_id)\n);`;
  const simCompDel = new TridirectionalSimulator(compDeleteSql, 'MySQL');
  simCompDel.diagram.removeColumn('item_pedido', 'pedido_id', 0);
  assertEqual(simCompDel.sqlCode.includes('PRIMARY KEY ('), false, '[Bateria 30 - Remove Coluna PK Composta] Remove rodapé órfão');
  assertEqual(simCompDel.sqlCode.includes('produto_id INT PRIMARY KEY'), true, '[Bateria 30 - Remove Coluna PK Composta] Volta produto_id para inline PRIMARY KEY');
  assertEqual(simCompDel.schema.tables.item_pedido.columns.length, 2, '[Bateria 30 - Remove Coluna PK Composta] Restam 2 colunas');
  assertEqual(simCompDel.schema.tables.item_pedido.columns[0].isPk, true, '[Bateria 30 - Remove Coluna PK Composta] produto_id permanece PK');
  assertEqual(!!simCompDel.tableErrors['item_pedido'], false, '[Bateria 30 - Remove Coluna PK Composta] Sem erro no SQL');
}

// ============================================================================
// BATERIA 31: REORDENAÇÃO DE COLUNAS PRESERVANDO FORMATAÇÃO ORIGINAL DO SQL
// ============================================================================
{
  console.log('Executando Bateria 31: Reordenação de colunas preservando formatação original do SQL...');

  // 1. Multilinha com indentação customizada (4 espaços), linhas em branco, comentários e FOREIGN KEY no rodapé
  const formattedSql = [
    'CREATE TABLE pedidos (',
    '    id INT PRIMARY KEY,',
    '    data_pedido TIMESTAMP DEFAULT CURRENT_TIMESTAMP,',
    '    total DECIMAL(10,2),',
    '',
    '    -- Um Pedido pertence a um Cliente',
    '    cliente_id INT NOT NULL,',
    '    FOREIGN KEY (cliente_id) REFERENCES clientes(id)',
    ');',
  ].join('\n');

  const simFmt = new TridirectionalSimulator(formattedSql, 'MySQL');
  simFmt.diagram.reorderColumn('pedidos', 3, 0);

  const expectedFmtSql = [
    'CREATE TABLE pedidos (',
    '    cliente_id INT NOT NULL,',
    '    id INT PRIMARY KEY,',
    '    data_pedido TIMESTAMP DEFAULT CURRENT_TIMESTAMP,',
    '',
    '    -- Um Pedido pertence a um Cliente',
    '    total DECIMAL(10,2),',
    '    FOREIGN KEY (cliente_id) REFERENCES clientes(id)',
    ');',
  ].join('\n');

  assertEqual(simFmt.sqlCode, expectedFmtSql, '[Bateria 31 - Multilinha] Preserva 4 espaços, linha em branco, comentário e FOREIGN KEY');
  assertEqual(
    simFmt.schema.tables.pedidos.columns.map(c => c.name).join(','),
    'cliente_id,id,data_pedido,total',
    '[Bateria 31 - Multilinha] Ordem das colunas atualizada no schema'
  );
  assertEqual(!!simFmt.tableErrors['pedidos'], false, '[Bateria 31 - Multilinha] Zero erros após reordenar');

  // 2. Última coluna sem vírgula e com comentário inline (-- ...) movida para o topo (vírgula nunca comentada)
  const inlineCommentSql = [
    'CREATE TABLE usuarios (',
    '  id INT PRIMARY KEY,',
    '  nome VARCHAR(100) -- nome completo',
    ');',
  ].join('\n');

  const simComment = new TridirectionalSimulator(inlineCommentSql, 'MySQL');
  simComment.diagram.reorderColumn('usuarios', 1, 0);

  const expectedCommentSql = [
    'CREATE TABLE usuarios (',
    '  nome VARCHAR(100),',
    '  id INT PRIMARY KEY -- nome completo',
    ');',
  ].join('\n');

  assertEqual(simComment.sqlCode, expectedCommentSql, '[Bateria 31 - Comentário Inline] Vírgula não fica dentro do comentário');
  assertEqual(
    simComment.schema.tables.usuarios.columns.map(c => c.name).join(','),
    'nome,id',
    '[Bateria 31 - Comentário Inline] Ordem das colunas atualizada'
  );
  assertEqual(!!simComment.tableErrors['usuarios'], false, '[Bateria 31 - Comentário Inline] Zero erros');

  // 3. SQL em uma única linha (minificado)
  const oneLineSql = 'CREATE TABLE produtos (id INT PRIMARY KEY, nome VARCHAR(100), preco DECIMAL(10,2));';
  const simOne = new TridirectionalSimulator(oneLineSql, 'MySQL');
  simOne.diagram.reorderColumn('produtos', 2, 0);

  assertEqual(
    simOne.sqlCode,
    'CREATE TABLE produtos (preco DECIMAL(10,2), id INT PRIMARY KEY, nome VARCHAR(100));',
    '[Bateria 31 - 1 Linha] Mantém formato em 1 linha intacto'
  );
  assertEqual(
    simOne.schema.tables.produtos.columns.map(c => c.name).join(','),
    'preco,id,nome',
    '[Bateria 31 - 1 Linha] Ordem atualizada no schema'
  );
  assertEqual(!!simOne.tableErrors['produtos'], false, '[Bateria 31 - 1 Linha] Zero erros');

  // 4. Misto (2 colunas na mesma linha + multilinha) + constraint no meio + CRLF + tabs
  const mixedSql = [
    'CREATE TABLE misto (',
    '\tid INT, nome VARCHAR(50),',
    '\tPRIMARY KEY (id),',
    '\tstatus ENUM(\'ativo\', \'inativo, pendente\') DEFAULT \'ativo\',',
    '\tobs VARCHAR(100) DEFAULT \'a -- b\' /* nota \'interna\' */ -- fim',
    ');',
  ].join('\r\n');

  const simMixed = new TridirectionalSimulator(mixedSql, 'MySQL');
  simMixed.diagram.reorderColumn('misto', 3, 1);

  const expectedMixedSql = [
    'CREATE TABLE misto (',
    '\tid INT, obs VARCHAR(100) DEFAULT \'a -- b\' /* nota \'interna\' */,',
    '\tPRIMARY KEY (id),',
    '\tnome VARCHAR(50),',
    '\tstatus ENUM(\'ativo\', \'inativo, pendente\') DEFAULT \'ativo\' -- fim',
    ');',
  ].join('\r\n');

  assertEqual(simMixed.sqlCode, expectedMixedSql, '[Bateria 31 - Misto/CRLF/Tabs/BlockComment] Preserva CRLF, tabs, constraint no meio, ENUM com vírgula, DEFAULT com -- e comentário de bloco');
  assertEqual(
    simMixed.schema.tables.misto.columns.map(c => c.name).join(','),
    'id,obs,nome,status',
    '[Bateria 31 - Misto] Ordem atualizada no schema'
  );
  assertEqual(!!simMixed.tableErrors['misto'], false, '[Bateria 31 - Misto] Zero erros');

  // 5. Dialetos PostgreSQL e TransactSQL (identificadores com aspas duplas e colchetes)
  const pgSql = `CREATE TABLE contas (\n  "id" SERIAL PRIMARY KEY,\n  "saldo" NUMERIC(10, 2) NOT NULL,\n  "titular" VARCHAR(120)\n);`;
  const simPg = new TridirectionalSimulator(pgSql, 'PostgreSQL');
  simPg.diagram.reorderColumn('contas', 2, 0);
  assertEqual(
    simPg.schema.tables.contas.columns.map(c => c.name).join(','),
    'titular,id,saldo',
    '[Bateria 31 - PostgreSQL] Reordena preservando aspas duplas e SERIAL'
  );
  assertEqual(!!simPg.tableErrors['contas'], false, '[Bateria 31 - PostgreSQL] Zero erros');

  const tsql = `CREATE TABLE [contas] (\n  [id] INT IDENTITY(1,1) PRIMARY KEY,\n  [nome] NVARCHAR(100) NOT NULL,\n  [ativo] BIT\n);`;
  const simTsql = new TridirectionalSimulator(tsql, 'TransactSQL');
  simTsql.diagram.reorderColumn('contas', 2, 0);
  assertEqual(
    simTsql.schema.tables.contas.columns.map(c => c.name).join(','),
    'ativo,id,nome',
    '[Bateria 31 - TransactSQL] Reordena preservando colchetes e IDENTITY(1,1)'
  );
  assertEqual(!!simTsql.tableErrors['contas'], false, '[Bateria 31 - TransactSQL] Zero erros');
}

// ============================================================================
// BATERIA 32: SELEÇÃO EM LOTE, REMOÇÃO EM LOTE, DEDUPLICAÇÃO DE HOVER E CACHE DE LINHAS
// ============================================================================
{
  console.log('Executando Bateria 32: Otimizações de lote (removeTables, setSelectedTables, setHoveredColumn, sqlLineMapper)...');

  const multiTablesSql = Array.from({ length: 12 }, (_, i) => {
    const idx = i + 1;
    return `CREATE TABLE tab_${idx} (\n  id INT PRIMARY KEY,\n  nome_${idx} VARCHAR(80)\n);`;
  }).join('\n\n');

  const simBatch = new TridirectionalSimulator(multiTablesSql, 'MySQL');

  // 1. Seleção durante marquee (bringToFront = false) não altera tableOrder nem recria Set igual
  const initialOrderRef = simBatch.store.tableOrder;
  simBatch.store.setSelectedTables(['tab_2', 'tab_5', 'tab_8'], false);
  const firstSelectionRef = simBatch.store.selectedTableNames;
  assertEqual(simBatch.store.tableOrder, initialOrderRef, '[Bateria 32 - Marquee] bringToFront=false preserva referência de tableOrder');
  assertEqual(firstSelectionRef.size, 3, '[Bateria 32 - Marquee] Seleciona 3 tabelas');

  simBatch.store.setSelectedTables(['tab_2', 'tab_5', 'tab_8'], false);
  assertEqual(simBatch.store.selectedTableNames === firstSelectionRef, true, '[Bateria 32 - Marquee] Mesma seleção preserva referência exata do Set');

  // Ao finalizar o marquee (bringToFront = true), move selecionadas para o topo apenas 1 vez
  simBatch.store.setSelectedTables(['tab_2', 'tab_5', 'tab_8'], true);
  assertEqual(
    simBatch.store.tableOrder.slice(-3).join(','),
    'tab_2,tab_5,tab_8',
    '[Bateria 32 - Marquee Fim] Move tabelas selecionadas para frente ao soltar'
  );
  const afterFrontOrderRef = simBatch.store.tableOrder;
  simBatch.store.bringTablesToFront(['tab_2', 'tab_5', 'tab_8']);
  assertEqual(simBatch.store.tableOrder === afterFrontOrderRef, true, '[Bateria 32 - bringTablesToFront] Ordem idêntica não muta tableOrder');

  // 2. Deduplicação de setHoveredColumn
  simBatch.store.setHoveredColumn({ tableName: 'tab_1', columnName: 'id', isPk: true, isFk: false, isHovering: true });
  const firstHoverRef = simBatch.store.hoveredColumn;
  simBatch.store.setHoveredColumn({ tableName: 'tab_1', columnName: 'id', isPk: true, isFk: false, isHovering: true });
  assertEqual(simBatch.store.hoveredColumn === firstHoverRef, true, '[Bateria 32 - Hover] Mesmo alvo preserva referência reativa');
  simBatch.store.setHoveredColumn({ isHovering: false });
  assertEqual(simBatch.store.hoveredColumn, null, '[Bateria 32 - Hover] Limpa corretamente ao sair');

  // 3. Exclusão em lote (removeTables)
  const removedOk = simBatch.diagram.removeTables(['tab_2', 'tab_5', 'tab_8', 'inexistente']);
  assertEqual(removedOk, true, '[Bateria 32 - removeTables] Remove lote válido');
  assertEqual(Object.keys(simBatch.schema.tables).length, 9, '[Bateria 32 - removeTables] Restam 9 tabelas no schema');
  assertEqual(!!simBatch.schema.tables.tab_2, false, '[Bateria 32 - removeTables] tab_2 removida');
  assertEqual(!!simBatch.schema.tables.tab_5, false, '[Bateria 32 - removeTables] tab_5 removida');
  assertEqual(!!simBatch.schema.tables.tab_8, false, '[Bateria 32 - removeTables] tab_8 removida');
  assertEqual(simBatch.store.selectedTableNames.size, 0, '[Bateria 32 - removeTables] Seleção limpa para tabelas excluídas');
  assertEqual(simBatch.errors.length, 0, '[Bateria 32 - removeTables] SQL resultante válido sem erros');

  // 4. Cache e precisão de linhas/offsets em extractTableLineRanges / getTableAtLine / getColumnAtLine
  const r1 = extractTableLineRanges(simBatch.sqlCode);
  const r2 = extractTableLineRanges(simBatch.sqlCode);
  assertEqual(r1 === r2, true, '[Bateria 32 - sqlLineMapper] Cache retorna mesma referência para o mesmo SQL');
  assertEqual(r1.length, 9, '[Bateria 32 - sqlLineMapper] Mapeia exatamente as 9 tabelas restantes');

  const lastRange = r1[r1.length - 1];
  assertEqual(getTableAtLine(simBatch.sqlCode, lastRange.startLine), 'tab_12', '[Bateria 32 - sqlLineMapper] Localiza última tabela por linha');
  const colAtLast = getColumnAtLine(simBatch.sqlCode, lastRange.startLine + 2, simBatch.schema.tables);
  assertEqual(colAtLast?.tableName, 'tab_12', '[Bateria 32 - sqlLineMapper] Localiza tabela da coluna final');
  assertEqual(colAtLast?.columnName, 'nome_12', '[Bateria 32 - sqlLineMapper] Localiza segunda coluna por busca binária de linha');
}

// ============================================================================
// BATERIA 33: PK COMPOSTA + ADICIONAR COLUNA + REORDENAÇÃO + CONSTRAINT NO MEIO
// ============================================================================
{
  console.log('Executando Bateria 33: PK composta + adicionar coluna + reordenação sem perder isPk...');

  // 1. Fluxo da UI: ativa PK composta -> adiciona nova coluna -> arrasta coluna PK para o fim
  const baseSql = [
    'CREATE TABLE pedidos_itens (',
    '  pedido_id INT PRIMARY KEY,',
    '  produto_id INT NOT NULL',
    ');',
  ].join('\n');

  const simPk = new TridirectionalSimulator(baseSql, 'MySQL');
  simPk.diagram.toggleColumnConstraint('pedidos_itens', 'produto_id', 'PRIMARY KEY', true);
  simPk.diagram.addColumn('pedidos_itens', 'quantidade', 'INT');

  const expectedAfterAdd = [
    'CREATE TABLE pedidos_itens (',
    '  pedido_id INT,',
    '  produto_id INT NOT NULL,',
    '  quantidade INT,',
    '  PRIMARY KEY (pedido_id, produto_id)',
    ');',
  ].join('\n');

  assertEqual(
    simPk.sqlCode,
    expectedAfterAdd,
    '[Bateria 33 - AddColumn com PK composta] Nova coluna inserida acima de PRIMARY KEY (...)'
  );
  assertEqual(
    simPk.schema.tables.pedidos_itens.columns.map((c) => `${c.name}:${c.isPk}`).join(','),
    'pedido_id:true,produto_id:true,quantidade:false',
    '[Bateria 33 - AddColumn] Flags isPk preservadas após adicionar coluna'
  );

  // Arrasta pedido_id (índice 0) para a última posição (índice 2)
  simPk.diagram.reorderColumn('pedidos_itens', 0, 2);

  assertEqual(
    simPk.schema.tables.pedidos_itens.columns.map((c) => `${c.name}:${c.isPk}`).join(','),
    'produto_id:true,quantidade:false,pedido_id:true',
    '[Bateria 33 - Reorder] pedido_id mantém isPk=true após ser arrastada para o fim'
  );
  assertEqual(simPk.errors.length, 0, '[Bateria 33 - Reorder] Zero erros de sintaxe');

  // 2. SQL colado manualmente com PRIMARY KEY composta no meio da tabela + arraste por baixo dela
  const manualMidPkSql = [
    'CREATE TABLE manual_pk (',
    '  a INT,',
    '  PRIMARY KEY (a, c),',
    '  b VARCHAR(50),',
    '  c INT',
    ');',
  ].join('\n');

  const simManual = new TridirectionalSimulator(manualMidPkSql, 'MySQL');
  assertEqual(
    simManual.schema.tables.manual_pk.columns.map((c) => `${c.name}:${c.isPk}`).join(','),
    'a:true,b:false,c:true',
    '[Bateria 33 - Constraint no meio] 2 passes em extractTable marcam c como isPk mesmo declarada após PRIMARY KEY'
  );

  // Arrasta coluna "a" para o final (abaixo da linha PRIMARY KEY)
  simManual.diagram.reorderColumn('manual_pk', 0, 2);
  assertEqual(
    simManual.schema.tables.manual_pk.columns.map((c) => `${c.name}:${c.isPk}`).join(','),
    'b:false,c:true,a:true',
    '[Bateria 33 - Constraint no meio + Reorder] Coluna "a" continua com isPk=true mesmo após ir para baixo da constraint'
  );
}

// ============================================================================
// BATERIA 34: EDIÇÃO DE CARDINALIDADE E REMOÇÃO DE RELACIONAMENTOS (FK RODAPÉ E INLINE)
// ============================================================================
{
  console.log('Executando Bateria 34: Edição de cardinalidade e remoção de relacionamentos...');

  const relSql = [
    'CREATE TABLE clientes (',
    '  id INT PRIMARY KEY,',
    '  nome VARCHAR(100)',
    ');',
    '',
    'CREATE TABLE pedidos (',
    '  id INT PRIMARY KEY,',
    '  -- Um Pedido pertence a um Cliente',
    '  cliente_id INT NOT NULL,',
    '  FOREIGN KEY (cliente_id) REFERENCES clientes(id)',
    ');',
  ].join('\n');

  const simRel = new TridirectionalSimulator(relSql, 'MySQL');
  assertEqual(simRel.schema.relationships.length, 1, '[Bateria 34] Detecta 1 relacionamento inicial');
  assertEqual(simRel.schema.relationships[0].cardinality, 'zero-to-many', '[Bateria 34] Cardinalidade inicial 1:N obrigatório (zero-to-many)');

  // 1:N obrigatório -> 1:1 obrigatório
  simRel.diagram.updateRelationshipCardinality('pedidos', 'cliente_id', 'one-to-one');
  assertEqual(simRel.schema.relationships[0].cardinality, 'one-to-one', '[Bateria 34] Converte para 1:1 obrigatório (one-to-one)');
  assertEqual(simRel.errors.length, 0, '[Bateria 34] Zero erros após 1:1 obrigatório');

  // 1:1 obrigatório -> 1:1 opcional
  simRel.diagram.updateRelationshipCardinality('pedidos', 'cliente_id', 'zero-to-one');
  assertEqual(simRel.schema.relationships[0].cardinality, 'zero-to-one', '[Bateria 34] Converte para 1:1 opcional (zero-to-one)');

  // 1:1 opcional -> 1:N opcional
  simRel.diagram.updateRelationshipCardinality('pedidos', 'cliente_id', 'optional-many');
  assertEqual(simRel.schema.relationships[0].cardinality, 'optional-many', '[Bateria 34] Converte para 1:N opcional (optional-many)');

  // 1:N opcional -> Herança (IS-A)
  simRel.diagram.updateRelationshipCardinality('pedidos', 'cliente_id', 'inheritance');
  assertEqual(simRel.schema.relationships[0].cardinality, 'inheritance', '[Bateria 34] Converte para Herança (IS-A)');
  assertEqual(simRel.schema.tables.pedidos.isInheritance, true, '[Bateria 34] Tabela marcada como isInheritance');

  // Herança -> volta para 1:N obrigatório
  simRel.diagram.updateRelationshipCardinality('pedidos', 'cliente_id', 'zero-to-many');
  assertEqual(simRel.schema.relationships[0].cardinality, 'zero-to-many', '[Bateria 34] Volta de Herança para 1:N obrigatório');

  // Remover relacionamento (FK no rodapé)
  simRel.diagram.removeRelationship('pedidos', 'cliente_id', 'clientes');
  assertEqual(simRel.schema.relationships.length, 0, '[Bateria 34] Relacionamento de rodapé removido');
  assertEqual(simRel.schema.tables.pedidos.columns.length, 2, '[Bateria 34] Colunas preservadas após remover FK');
  assertEqual(simRel.errors.length, 0, '[Bateria 34] SQL válido após remover FK de rodapé');

  // Remover relacionamento (FK inline no PostgreSQL)
  const inlineFkSql = [
    'CREATE TABLE usuarios (',
    '  id SERIAL PRIMARY KEY',
    ');',
    '',
    'CREATE TABLE perfis (',
    '  id SERIAL PRIMARY KEY,',
    '  usuario_id INT UNIQUE REFERENCES usuarios(id) ON DELETE CASCADE',
    ');',
  ].join('\n');

  const simInline = new TridirectionalSimulator(inlineFkSql, 'PostgreSQL');
  assertEqual(simInline.schema.relationships.length, 1, '[Bateria 34 - Inline] Detecta FK inline');
  simInline.diagram.removeRelationship('perfis', 'usuario_id', 'usuarios');
  assertEqual(simInline.schema.relationships.length, 0, '[Bateria 34 - Inline] Remove FK inline');
  assertEqual(simInline.schema.tables.perfis.columns.length, 2, '[Bateria 34 - Inline] Preserva coluna usuario_id');
  assertEqual(simInline.errors.length, 0, '[Bateria 34 - Inline] SQL válido após remover FK inline');

  // Alternar tabela associativa N:N -> 1:0..N -> N:N
  const m2mSql = [
    'CREATE TABLE pedidos (id INT PRIMARY KEY);',
    'CREATE TABLE produtos (id INT PRIMARY KEY);',
    'CREATE TABLE itens_pedido (',
    '  pedido_id INT,',
    '  produto_id INT,',
    '  PRIMARY KEY (pedido_id, produto_id),',
    '  FOREIGN KEY (pedido_id) REFERENCES pedidos(id),',
    '  FOREIGN KEY (produto_id) REFERENCES produtos(id)',
    ');',
  ].join('\n');

  const simM2m = new TridirectionalSimulator(m2mSql, 'MySQL');
  assertEqual(simM2m.schema.relationships[0].cardinality, 'many-to-many', '[Bateria 34 - N:N] Inicia como many-to-many');
  simM2m.diagram.updateRelationshipCardinality('itens_pedido', 'pedido_id', 'zero-to-many');
  const pedRel = simM2m.schema.relationships.find((r) => r.fromCol === 'pedido_id');
  assertEqual(pedRel?.cardinality, 'zero-to-many', '[Bateria 34 - N:N] Sai de N:N para 1:0..N');
  simM2m.diagram.updateRelationshipCardinality('itens_pedido', 'pedido_id', 'many-to-many');
  assertEqual(
    simM2m.schema.relationships.every((r) => r.cardinality === 'many-to-many'),
    true,
    '[Bateria 34 - N:N] Volta para N:N com PK composta'
  );
  assertEqual(simM2m.errors.length, 0, '[Bateria 34 - N:N] Zero erros');
}

// ============================================================================
// BATERIA 35: RESILIÊNCIA TOTAL A COMENTÁRIOS SQL (-- E /* */) EM TODAS AS OPERAÇÕES
// ============================================================================
{
  console.log('Executando Bateria 35: Resiliência a comentários SQL em todas as operações...');

  const heavilyCommentedSql = [
    '-- CREATE TABLE clientes (id INT, fake VARCHAR(20));',
    '/* CREATE TABLE pedidos (cliente_id INT, obs TEXT); */',
    'CREATE TABLE clientes (',
    '  -- id antigo (v1, "texto");',
    '  id INT PRIMARY KEY,',
    '  /* nome com virgula, parentese ) e ; */',
    '  nome VARCHAR(100) -- nome do cliente',
    ');',
    '',
    'CREATE TABLE pedidos (',
    '  -- cliente_id comentado nao deve ser editado!',
    '  id INT PRIMARY KEY,',
    '  /* observacao antes de total */',
    '  total DECIMAL(10,2),',
    '  -- Um Pedido pertence a um Cliente (com , e ;)',
    '  cliente_id INT NOT NULL, -- fk principal',
    '  -- PRIMARY KEY (fake)',
    '  FOREIGN KEY (cliente_id) REFERENCES clientes(id) -- relacao cliente',
    ');',
  ].join('\n');

  const simC = new TridirectionalSimulator(heavilyCommentedSql, 'MySQL');
  assertEqual(Object.keys(simC.schema.tables).join(','), 'clientes,pedidos', '[Bateria 35] Parse inicial com comentários pesados');
  assertEqual(extractTableLineRanges(simC.sqlCode).length, 2, '[Bateria 35] extractTableLineRanges ignora CREATE TABLE comentados');

  // 1. Renomear tabela clientes -> compradores sem alterar o -- CREATE TABLE clientes comentado
  simC.diagram.renameTable('clientes', 'compradores', 'clientes');
  assertEqual(
    simC.sqlCode.includes('-- CREATE TABLE clientes (id INT, fake VARCHAR(20));'),
    true,
    '[Bateria 35 - renameTable] Preserva CREATE TABLE comentado intacto'
  );
  assertEqual(!!simC.schema.tables.compradores, true, '[Bateria 35 - renameTable] Tabela real renomeada para compradores');
  assertEqual(simC.errors.length, 0, '[Bateria 35 - renameTable] Zero erros');

  // 2. Alterar tipo de cliente_id sem tocar no comentário "-- cliente_id comentado..."
  simC.diagram.changeColumnType('pedidos', 'cliente_id', 'INT', 'BIGINT');
  assertEqual(
    simC.sqlCode.includes('-- cliente_id comentado nao deve ser editado!'),
    true,
    '[Bateria 35 - changeColumnType] Comentário com nome da coluna permanece intacto'
  );
  assertEqual(
    simC.schema.tables.pedidos.columns.find((c) => c.name === 'cliente_id')?.type,
    'BIGINT',
    '[Bateria 35 - changeColumnType] Tipo da coluna real atualizado para BIGINT'
  );

  // 3. Toggle UNIQUE na coluna cliente_id (com comentário acima e comentário inline depois)
  simC.diagram.toggleColumnConstraint('pedidos', 'cliente_id', 'UNIQUE', true);
  assertEqual(simC.schema.relationships[0].cardinality, 'one-to-one', '[Bateria 35 - toggle UNIQUE] Atualiza cardinalidade para one-to-one');
  assertEqual(simC.sqlCode.includes('-- fk principal'), true, '[Bateria 35 - toggle UNIQUE] Preserva comentário inline');
  assertEqual(simC.errors.length, 0, '[Bateria 35 - toggle UNIQUE] Zero erros');

  // 4. Remover coluna "total" NÃO pode colapsar a quebra de linha e comentar "cliente_id"!
  simC.diagram.removeColumn('pedidos', 'total');
  assertEqual(
    simC.schema.tables.pedidos.columns.map((c) => c.name).join(','),
    'id,cliente_id',
    '[Bateria 35 - removeColumn] Remover coluna não destrói coluna vizinha com comentário acima'
  );
  assertEqual(simC.sqlCode.includes('-- Um Pedido pertence a um Cliente'), true, '[Bateria 35 - removeColumn] Comentário acima de cliente_id preservado');
  assertEqual(simC.errors.length, 0, '[Bateria 35 - removeColumn] Zero erros');

  // 5. Adicionar coluna em pedidos (com -- PRIMARY KEY (fake) comentado antes da FK)
  simC.diagram.addColumn('pedidos', 'status', 'VARCHAR(30)');
  assertEqual(
    simC.schema.tables.pedidos.columns.map((c) => c.name).join(','),
    'id,cliente_id,status',
    '[Bateria 35 - addColumn] Nova coluna adicionada com sucesso'
  );
  assertEqual(simC.errors.length, 0, '[Bateria 35 - addColumn] Zero erros após adicionar coluna com comentários');

  // 6. Alterar cardinalidade para Herança e voltar, depois remover FK
  simC.diagram.updateRelationshipCardinality('pedidos', 'cliente_id', 'inheritance');
  assertEqual(simC.schema.relationships[0].cardinality, 'inheritance', '[Bateria 35 - Herança] Converte para Herança com comentários');
  simC.diagram.removeRelationship('pedidos', 'cliente_id', 'compradores');
  assertEqual(simC.schema.relationships.length, 0, '[Bateria 35 - removeRelationship] Remove FK com comentário inline');
  assertEqual(simC.errors.length, 0, '[Bateria 35 - removeRelationship] Zero erros');

  // 7. Remover tabela pedidos sem tocar no /* CREATE TABLE pedidos ... */ comentado nem quebrar em ';' de comentário
  simC.diagram.removeTable('pedidos');
  assertEqual(
    simC.sqlCode.includes('/* CREATE TABLE pedidos (cliente_id INT, obs TEXT); */'),
    true,
    '[Bateria 35 - removeTable] Preserva CREATE TABLE pedidos comentado intacto'
  );
  assertEqual(Object.keys(simC.schema.tables).join(','), 'compradores', '[Bateria 35 - removeTable] Apenas compradores permanece');
  assertEqual(simC.errors.length, 0, '[Bateria 35 - removeTable] Zero erros');
}

// ============================================================================
// BATERIA 36: CRIAÇÃO VISUAL DE RELACIONAMENTOS (addRelationship / addForeignKeyInSql)
// ============================================================================
{
  console.log('Executando Bateria 36: Criação de relacionamentos (addRelationship)...');

  const baseSql = [
    'CREATE TABLE categorias (',
    '  id INT PRIMARY KEY,',
    '  nome VARCHAR(80)',
    ');',
    '',
    'CREATE TABLE produtos (',
    '  id INT PRIMARY KEY,',
    '  categoria_id INT NOT NULL -- fk pendente',
    ');',
  ].join('\n');

  const simAdd = new TridirectionalSimulator(baseSql, 'MySQL');
  assertEqual(simAdd.schema.relationships.length, 0, '[Bateria 36] Inicia sem relacionamentos');

  const added = simAdd.diagram.addRelationship('produtos', 'categoria_id', 'categorias', 'id');
  assertEqual(added, true, '[Bateria 36] Adiciona FOREIGN KEY no rodapé');
  assertEqual(simAdd.schema.relationships.length, 1, '[Bateria 36] Detecta novo relacionamento no schema');
  assertEqual(simAdd.schema.relationships[0].cardinality, 'zero-to-many', '[Bateria 36] Cardinalidade 1:0..N (NOT NULL)');
  assertEqual(simAdd.sqlCode.includes('categoria_id INT NOT NULL, -- fk pendente'), true, '[Bateria 36] Vírgula inserida antes do comentário inline');
  assertEqual(simAdd.errors.length, 0, '[Bateria 36] Zero erros');

  // Impede duplicata idêntica
  const dup = simAdd.diagram.addRelationship('produtos', 'categoria_id', 'categorias', 'id');
  assertEqual(dup, false, '[Bateria 36] Não duplica FOREIGN KEY já existente');
  assertEqual(simAdd.schema.relationships.length, 1, '[Bateria 36] Continua com 1 relacionamento');

  // SQL em uma única linha (minificado)
  const oneLineSql = 'CREATE TABLE a (id INT PRIMARY KEY); CREATE TABLE b (id INT PRIMARY KEY, a_id INT);';
  const simOneLine = new TridirectionalSimulator(oneLineSql, 'MySQL');
  simOneLine.diagram.addRelationship('b', 'a_id', 'a', 'id');
  assertEqual(simOneLine.schema.relationships.length, 1, '[Bateria 36 - 1 Linha] Adiciona FK em SQL minificado');
  assertEqual(simOneLine.errors.length, 0, '[Bateria 36 - 1 Linha] Zero erros');

  // Relacionamento cíclico (A <-> B) + autoAlignLayout não pode entrar em loop infinito
  const cyclicSql = [
    'CREATE TABLE a (id INT PRIMARY KEY, b_id INT, FOREIGN KEY (b_id) REFERENCES b(id));',
    'CREATE TABLE b (id INT PRIMARY KEY, a_id INT, FOREIGN KEY (a_id) REFERENCES a(id));',
  ].join('\n');
  const simCyclic = new TridirectionalSimulator(cyclicSql, 'MySQL');
  simCyclic.store.autoAlignLayout();
  assertEqual(Boolean(simCyclic.store.positions.a && simCyclic.store.positions.b), true, '[Bateria 36 - Ciclo] autoAlignLayout posiciona ciclo A <-> B sem travar');
}

// ============================================================================
// BATERIA 37: DDL (ALTER TABLE e DROP TABLE)
// ============================================================================
console.log('Executando Bateria 37: DDL (ALTER TABLE e DROP TABLE)...');
{
  // 1. ADD COLUMN + ADD CONSTRAINT FOREIGN KEY + ADD PRIMARY KEY + ADD UNIQUE
  const sqlAlter1 = [
    'CREATE TABLE clientes (id INT, nome VARCHAR(100));',
    'CREATE TABLE pedidos (id INT PRIMARY KEY);',
    'ALTER TABLE clientes ADD PRIMARY KEY (id);',
    'ALTER TABLE clientes ADD COLUMN email VARCHAR(150) NOT NULL;',
    'ALTER TABLE clientes ADD CONSTRAINT uq_email UNIQUE (email);',
    'ALTER TABLE pedidos ADD COLUMN cliente_id INT NOT NULL;',
    'ALTER TABLE pedidos ADD CONSTRAINT fk_pedidos_cliente FOREIGN KEY (cliente_id) REFERENCES clientes(id);',
  ].join('\n');
  const sim1 = new TridirectionalSimulator(sqlAlter1, 'MySQL');
  assertEqual(sim1.errors.length, 0, '[Bateria 37.1] Zero erros no parse de ALTER TABLE');
  assertEqual(sim1.schema.tables.clientes.columns.find((c) => c.name === 'id')?.isPk, true, '[Bateria 37.1] ADD PRIMARY KEY marca id como PK');
  const emailCol = sim1.schema.tables.clientes.columns.find((c) => c.name === 'email');
  assertEqual(Boolean(emailCol), true, '[Bateria 37.1] ADD COLUMN adiciona email');
  assertEqual(emailCol?.nullable, false, '[Bateria 37.1] ADD COLUMN preserva NOT NULL');
  assertEqual(emailCol?.unique, true, '[Bateria 37.1] ADD CONSTRAINT UNIQUE marca email como unique');
  assertEqual(sim1.schema.relationships.length, 1, '[Bateria 37.1] ADD CONSTRAINT FOREIGN KEY cria relacionamento');
  assertEqual(sim1.schema.relationships[0].fromTable, 'pedidos', '[Bateria 37.1] Relacionamento sai de pedidos');
  assertEqual(sim1.schema.relationships[0].toTable, 'clientes', '[Bateria 37.1] Relacionamento aponta para clientes');
  assertEqual(sim1.schema.relationships[0].cardinality, 'zero-to-many', '[Bateria 37.1] Cardinalidade 1:0..N (NOT NULL)');

  // 2. MODIFY COLUMN + DROP COLUMN (limpando FK) + DROP PRIMARY KEY
  const sqlAlter2 = [
    'CREATE TABLE usuarios (id INT PRIMARY KEY, bio VARCHAR(50), temp_id INT);',
    'CREATE TABLE ref_tab (id INT PRIMARY KEY);',
    'ALTER TABLE usuarios ADD CONSTRAINT fk_temp FOREIGN KEY (temp_id) REFERENCES ref_tab(id);',
    'ALTER TABLE usuarios MODIFY COLUMN bio TEXT NOT NULL;',
    'ALTER TABLE usuarios DROP COLUMN temp_id;',
    'ALTER TABLE usuarios DROP PRIMARY KEY;',
  ].join('\n');
  const sim2 = new TridirectionalSimulator(sqlAlter2, 'MySQL');
  assertEqual(sim2.errors.length, 0, '[Bateria 37.2] Zero erros em MODIFY/DROP COLUMN/DROP PK');
  const bioCol = sim2.schema.tables.usuarios.columns.find((c) => c.name === 'bio');
  assertEqual(bioCol?.type, 'TEXT', '[Bateria 37.2] MODIFY COLUMN altera tipo para TEXT');
  assertEqual(bioCol?.nullable, false, '[Bateria 37.2] MODIFY COLUMN aplica NOT NULL');
  assertEqual(sim2.schema.tables.usuarios.columns.some((c) => c.name === 'temp_id'), false, '[Bateria 37.2] DROP COLUMN remove temp_id');
  assertEqual(sim2.schema.relationships.length, 0, '[Bateria 37.2] DROP COLUMN remove relacionamento da FK');
  assertEqual(sim2.schema.tables.usuarios.columns.find((c) => c.name === 'id')?.isPk, false, '[Bateria 37.2] DROP PRIMARY KEY remove flag isPk');

  // 3. RENAME TABLE mantendo relacionamentos sincronizados
  const sqlRename = [
    'CREATE TABLE categorias (id INT PRIMARY KEY);',
    'CREATE TABLE itens (id INT PRIMARY KEY, cat_id INT, FOREIGN KEY (cat_id) REFERENCES categorias(id));',
    'ALTER TABLE categorias RENAME TO grupos;',
    'ALTER TABLE itens RENAME TO produtos;',
  ].join('\n');
  const sim3 = new TridirectionalSimulator(sqlRename, 'MySQL');
  assertEqual(sim3.errors.length, 0, '[Bateria 37.3] Zero erros em RENAME TABLE');
  assertEqual(Boolean(sim3.schema.tables.grupos && sim3.schema.tables.produtos), true, '[Bateria 37.3] Tabelas renomeadas presentes');
  assertEqual(Boolean(sim3.schema.tables.categorias || sim3.schema.tables.itens), false, '[Bateria 37.3] Nomes antigos removidos');
  assertEqual(sim3.schema.relationships.length, 1, '[Bateria 37.3] Relacionamento preservado após RENAME');
  assertEqual(sim3.schema.relationships[0].fromTable, 'produtos', '[Bateria 37.3] fromTable atualizado para produtos');
  assertEqual(sim3.schema.relationships[0].toTable, 'grupos', '[Bateria 37.3] toTable atualizado para grupos');

  // 4. DROP TABLE IF EXISTS + recriação com mesmo nome
  const sqlDrop = [
    'CREATE TABLE obsoleta (id INT PRIMARY KEY);',
    'CREATE TABLE ativa (id INT PRIMARY KEY, obs_id INT, FOREIGN KEY (obs_id) REFERENCES obsoleta(id));',
    'DROP TABLE IF EXISTS ativa;',
    'DROP TABLE obsoleta;',
    'CREATE TABLE obsoleta (id BIGINT PRIMARY KEY, titulo VARCHAR(80));',
  ].join('\n');
  const sim4 = new TridirectionalSimulator(sqlDrop, 'MySQL');
  assertEqual(sim4.errors.length, 0, '[Bateria 37.4] Zero erros em DROP TABLE + recriação');
  assertEqual(Boolean(sim4.schema.tables.ativa), false, '[Bateria 37.4] Tabela ativa removida pelo DROP TABLE');
  assertEqual(sim4.schema.relationships.length, 0, '[Bateria 37.4] Relacionamento da tabela dropada removido');
  assertEqual(sim4.schema.tables.obsoleta.columns.length, 2, '[Bateria 37.4] Tabela obsoleta recriada com 2 colunas');

  // 5. PostgreSQL: ALTER TABLE ADD CONSTRAINT FOREIGN KEY + DROP TABLE IF EXISTS
  const sqlPg = [
    'CREATE TABLE orgs (id SERIAL PRIMARY KEY);',
    'CREATE TABLE membros (id SERIAL PRIMARY KEY, org_id INT NOT NULL);',
    'CREATE TABLE temp_log (id SERIAL PRIMARY KEY);',
    'ALTER TABLE membros ADD CONSTRAINT fk_org FOREIGN KEY (org_id) REFERENCES orgs(id);',
    'DROP TABLE IF EXISTS temp_log;',
  ].join('\n');
  const simPg = new TridirectionalSimulator(sqlPg, 'PostgreSQL');
  assertEqual(simPg.errors.length, 0, '[Bateria 37.5 - PostgreSQL] Zero erros');
  assertEqual(Boolean(simPg.schema.tables.temp_log), false, '[Bateria 37.5 - PostgreSQL] DROP TABLE IF EXISTS remove temp_log');
  assertEqual(simPg.schema.relationships.length, 1, '[Bateria 37.5 - PostgreSQL] ALTER TABLE ADD CONSTRAINT cria FK');

  // 6. hasDdlModifications + consolidateSql converte ALTER/DROP em CREATE TABLE limpos
  assertEqual(sim1.diagram.hasDdlModifications.value, true, '[Bateria 37.6] hasDdlModifications true quando há ALTER TABLE');
  sim1.diagram.consolidateSql();
  assertEqual(sim1.errors.length, 0, '[Bateria 37.6] Zero erros após consolidateSql');
  assertEqual(sim1.diagram.hasDdlModifications.value, false, '[Bateria 37.6] hasDdlModifications false após consolidação');
  assertEqual(sim1.schema.relationships.length, 1, '[Bateria 37.6] Relacionamento preservado após consolidação');
  assertEqual(sim1.schema.tables.clientes.columns.some((c) => c.name === 'email'), true, '[Bateria 37.6] Coluna adicionada via ALTER preservada no CREATE TABLE');
}

// ============================================================================
// BATERIA 38: Colisão Temporária (Tabela e Coluna) + Estabilidade de table.uid
// ============================================================================
console.log('Executando Bateria 38: Colisão temporária (tabela/coluna) e estabilidade de table.uid...');
{
  // 1. Renomear tabela passando por nome de tabela existente (nova_tabela_1 -> pessoa -> pessoa_ -> pessoa_fisica)
  const sqlColisaoTabela = [
    'CREATE TABLE pessoa (',
    '  id INT PRIMARY KEY AUTO_INCREMENT,',
    '  nome VARCHAR(100) NOT NULL',
    ');',
    '',
    'CREATE TABLE nova_tabela_1 (',
    '  id INT PRIMARY KEY AUTO_INCREMENT,',
    '  nome VARCHAR(100) NOT NULL,',
    '  FOREIGN KEY (nome) REFERENCES pessoa(id)',
    ');',
  ].join('\n');
  const simTab = new TridirectionalSimulator(sqlColisaoTabela, 'MySQL');
  const seqTabela = ['p', 'pe', 'pes', 'pess', 'pesso', 'pessoa', 'pessoa_', 'pessoa_f', 'pessoa_fisica'];
  let prevTabName = 'nova_tabela_1';
  for (const nextName of seqTabela) {
    const baseSchemaName = Object.keys(simTab.schema.tables)[1];
    simTab.diagram.renameTable(prevTabName, nextName, baseSchemaName);
    prevTabName = nextName;
  }
  assertEqual(simTab.errors.length, 0, '[Bateria 38.1] Zero erros após sair da colisão temporária de tabela');
  assertEqual(Boolean(simTab.schema.tables.pessoa), true, '[Bateria 38.1] Tabela original pessoa preservada');
  assertEqual(Boolean(simTab.schema.tables.pessoa_fisica), true, '[Bateria 38.1] Nova tabela pessoa_fisica criada');
  assertEqual(simTab.schema.relationships.length, 1, '[Bateria 38.1] Relacionamento preservado');
  assertEqual(simTab.schema.relationships[0].fromTable, 'pessoa_fisica', '[Bateria 38.1] FK sai de pessoa_fisica');
  assertEqual(simTab.schema.relationships[0].toTable, 'pessoa', '[Bateria 38.1] FK continua apontando para pessoa (não virou autorreferência)');
  assertEqual(simTab.store.tableOrder.includes('pessoa'), true, '[Bateria 38.1] tableOrder preserva pessoa');
  assertEqual(simTab.store.tableOrder.includes('pessoa_fisica'), true, '[Bateria 38.1] tableOrder inclui pessoa_fisica');

  // 2. Renomear coluna passando por nome de coluna existente (nova_col -> id -> id_ -> id_externo)
  const sqlColisaoColuna = [
    'CREATE TABLE usuarios (',
    '  id INT,',
    '  nova_col VARCHAR(50),',
    '  PRIMARY KEY (id)',
    ');',
    'CREATE TABLE logs (',
    '  log_id INT PRIMARY KEY,',
    '  user_id INT,',
    '  FOREIGN KEY (user_id) REFERENCES usuarios(id)',
    ');',
  ].join('\n');
  const simCol = new TridirectionalSimulator(sqlColisaoColuna, 'MySQL');
  const seqCol = ['i', 'id', 'id_', 'id_externo'];
  let prevColName = 'nova_col';
  for (const nextCol of seqCol) {
    const baseColName = simCol.schema.tables.usuarios.columns[1]?.name || 'i';
    simCol.diagram.renameColumn('usuarios', prevColName, nextCol, baseColName, 1);
    prevColName = nextCol;
  }
  assertEqual(simCol.errors.length, 0, '[Bateria 38.2] Zero erros após sair da colisão temporária de coluna');
  assertEqual(simCol.schema.tables.usuarios.columns[0].name, 'id', '[Bateria 38.2] Coluna original id preservada');
  assertEqual(simCol.schema.tables.usuarios.columns[0].isPk, true, '[Bateria 38.2] PRIMARY KEY (id) preservada na coluna original');
  assertEqual(simCol.schema.tables.usuarios.columns[1].name, 'id_externo', '[Bateria 38.2] Coluna renomeada para id_externo');
  assertEqual(simCol.schema.relationships[0].toCol, 'id', '[Bateria 38.2] REFERENCES usuarios(id) preservado na tabela logs');

  // 3. Estabilidade de table.uid ao apagar primeira tabela e ao renomear
  const sqlUid = [
    'CREATE TABLE t1 (id INT PRIMARY KEY);',
    'CREATE TABLE t2 (id INT PRIMARY KEY);',
    'CREATE TABLE t3 (id INT PRIMARY KEY);',
  ].join('\n');
  const simUid = new TridirectionalSimulator(sqlUid, 'MySQL');
  const uidT2Before = simUid.schema.tables.t2.uid;
  const uidT3Before = simUid.schema.tables.t3.uid;
  assertEqual(Boolean(uidT2Before && uidT3Before && uidT2Before !== uidT3Before), true, '[Bateria 38.3] uids distintos atribuídos');
  simUid.diagram.removeTable('t1');
  assertEqual(simUid.schema.tables.t2.uid, uidT2Before, '[Bateria 38.3] uid de t2 permanece igual após apagar t1');
  assertEqual(simUid.schema.tables.t3.uid, uidT3Before, '[Bateria 38.3] uid de t3 permanece igual após apagar t1');
  simUid.diagram.renameTable('t2', 't2_renomeada', 't2');
  assertEqual(simUid.schema.tables.t2_renomeada.uid, uidT2Before, '[Bateria 38.3] uid de t2 transferido ao renomear para t2_renomeada');
}

// ============================================================================
// RELATÓRIO FINAL
// ============================================================================
console.log(`\n========================================================`);
console.log(`TOTAL DE VERIFICAÇÕES EXECUTADAS: ${totalTests}`);
console.log(`TOTAL DE FALHAS ENCONTRADAS: ${failures.length}`);
console.log(`========================================================\n`);

if (failures.length > 0) {
  console.log('DETALHES DAS PRIMEIRAS 15 FALHAS:');
  failures.slice(0, 15).forEach((f, idx) => {
    console.log(`\n#${idx + 1}: ${f.context}`);
    console.log(`  Esperado : ${JSON.stringify(f.expected)}`);
    console.log(`  Obtido   : ${JSON.stringify(f.actual)}`);
    console.log(`  Stack    : ${f.stack?.split('\n').slice(1, 3).join('\n')}`);
  });
  process.exit(1);
} else {
  console.log('TODOS OS TESTES PASSARAM COM 100% DE PRECISÃO!');
}
