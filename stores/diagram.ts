import { defineStore } from 'pinia';
import type { DatabaseSchema, Table, Relationship } from '@/domain/models/databaseSchema';
import { parseSqlAsync } from '@/services/sqlParserService';
import { parseSqlSchema, type SqlDialect } from '@/domain/sql/parser';
import { generateLayout, type EdgeOffset } from '@/domain/diagram/layout2d';
import { useDiagramStorage } from '@/composables/useDiagramStorage';
import { 
  replaceTableNameInSql, 
  replaceColumnNameInSql, 
  replaceColumnTypeInSql,
  addColumnToTableInSql,
  removeColumnFromTableInSql,
  removeTableFromSql,
  toggleColumnConstraintInSql,
  reorderColumnInSql,
  type ColumnConstraintType,
} from '@/domain/sql/schemaModifier';
import {
  addForeignKeyInSql,
  removeForeignKeyInSql,
  updateRelationshipCardinalityInSql,
  type EditableRelationshipCardinality,
} from '@/domain/sql/relationshipModifier';
import { mapSqlErrorsToTables } from '@/domain/sql/sqlLineMapper';

export interface SqlProblem {
  line: number;
  message: string;
  type?: 'error' | 'warning';
}

export interface HoveredColumnInfo {
  tableName?: string;
  columnName?: string;
  isHovering: boolean;
  isPk?: boolean;
  isFk?: boolean;
  refTable?: string | null;
}

export interface LoadingProgress {
  isLoading: boolean;
  phase: 'parsing' | 'rendering';
  current: number;
  total: number;
}

export interface DiagramState {
  sqlCode: string;
  schema: DatabaseSchema;
  positions: Record<string, { x: number; y: number }>;
  edgeOffsets: Record<string, EdgeOffset>;
  tableOrder: string[];
  loadingProgress: LoadingProgress;
  errors: SqlProblem[];
  warnings: SqlProblem[];
  selectedTableNames: Set<string>;
  hoveredColumn: HoveredColumnInfo | null;
  // Viewport state
  zoom: number;
  pan: { x: number; y: number };
  viewportSize: { width: number; height: number };
  isExporting: boolean;
  isGridVisible: boolean;
  gridSize: number;
  isPanMode: boolean;
  isSelectMode: boolean;
  isStampActive: boolean;
  stampGhostPosition: { x: number; y: number } | null;
  draftTableNames: Record<string, string>;
  draftColumnNames: Record<string, string>;
  draftColumnTypes: Record<string, string>;
  tableErrors: Record<string, string>;
  sqlDialect: SqlDialect;
}

let currentLoadId = 0;
let nextStableTableId = 1;
const tableStableIds = new Map<string, string>();

function assignStableTableIds(tables: Record<string, Table>): void {
  const activeNames = new Set(Object.keys(tables));
  for (const existingName of tableStableIds.keys()) {
    if (!activeNames.has(existingName)) {
      tableStableIds.delete(existingName);
    }
  }
  for (const name of activeNames) {
    let stableId = tableStableIds.get(name);
    if (!stableId) {
      stableId = `tbl_${nextStableTableId++}`;
      tableStableIds.set(name, stableId);
    }
    tables[name]!.uid = stableId;
  }
}

export const useDiagramStore = defineStore('diagram', {
  state: (): DiagramState => ({
    sqlCode: '',
    schema: {
      tables: {},
      relationships: [],
    },
    positions: {},
    edgeOffsets: {},
    tableOrder: [],
    loadingProgress: {
      isLoading: false,
      phase: 'parsing',
      current: 0,
      total: 0,
    },
    errors: [],
    warnings: [],
    selectedTableNames: new Set<string>(),
    hoveredColumn: null,
    zoom: 1.0,
    pan: { x: 0, y: 0 },
    viewportSize: { width: 0, height: 0 },
    isExporting: false,
    isGridVisible: false,
    gridSize: 20,
    isPanMode: false,
    isSelectMode: false,
    isStampActive: false,
    stampGhostPosition: null,
    draftTableNames: {},
    draftColumnNames: {},
    draftColumnTypes: {},
    tableErrors: {},
    sqlDialect: (typeof window !== 'undefined' ? (useDiagramStorage().loadDialect() as SqlDialect) : null) || 'MySQL',
  }),

  getters: {
    tables: (state): Record<string, Table> => state.schema.tables,
    relationships: (state): Relationship[] => state.schema.relationships,
    hasErrors: (state): boolean => state.errors.length > 0,
    hasWarnings: (state): boolean => state.warnings.length > 0,
    errorCount: (state): number => state.errors.length,
    warningCount: (state): number => state.warnings.length,
  },

  actions: {
    async setSql(sql: string, preserveInlineDrafts = false) {
      this.sqlCode = sql;
      const { saveSql, saveTablePositions, saveTableOrder, loadTableOrder } = useDiagramStorage();
      saveSql(sql);

      if (!preserveInlineDrafts) {
        this.draftTableNames = {};
        this.draftColumnNames = {};
        this.draftColumnTypes = {};
      }

      if (!sql || !sql.trim()) {
        this.schema = { tables: {}, relationships: [] };
        this.positions = {};
        this.edgeOffsets = {};
        this.tableOrder = [];
        this.errors = [];
        this.warnings = [];
        this.draftTableNames = {};
        this.draftColumnNames = {};
        this.draftColumnTypes = {};
        this.tableErrors = {};
        this.loadingProgress = { isLoading: false, phase: 'parsing', current: 0, total: 0 };
        return;
      }

      const loadId = ++currentLoadId;
      const parseTimer = setTimeout(() => {
        if (currentLoadId === loadId) {
          this.loadingProgress = { isLoading: true, phase: 'parsing', current: 0, total: 0 };
        }
      }, 200);

      try {
        const isClientWorkerAvailable = typeof window !== 'undefined' && typeof Worker !== 'undefined';
        const newSchema = isClientWorkerAvailable
          ? await parseSqlAsync(sql, this.sqlDialect)
          : parseSqlSchema(sql, this.sqlDialect);
        clearTimeout(parseTimer);
        if (currentLoadId !== loadId) return;

        const allTableNames = Object.keys(newSchema.tables);
        const totalTables = allTableNames.length;
        assignStableTableIds(newSchema.tables);

        const layoutResult = generateLayout(newSchema, this.positions);
        this.positions = layoutResult.positions;
        this.edgeOffsets = layoutResult.edgeOffsets;
        this.errors = [];
        this.warnings = newSchema.warnings || [];
        this.tableErrors = {};

        const allTableSet = new Set(allTableNames);
        const currentOrder = this.tableOrder.length > 0 ? this.tableOrder : (loadTableOrder() || []);
        const validOrder = currentOrder.filter(name => allTableSet.has(name));
        const validSet = new Set(validOrder);
        const newTables = allTableNames.filter(name => !validSet.has(name));
        const targetOrder = [...validOrder, ...newTables];

        if (this.selectedTableNames.size > 0) {
          const validSelected = new Set<string>();
          for (const name of this.selectedTableNames) {
            if (allTableSet.has(name)) {
              validSelected.add(name);
            }
          }
          this.selectedTableNames = validSelected;
        }

        if (totalTables <= 200) {
          this.schema = newSchema;
          this.tableOrder = targetOrder;
          if (!preserveInlineDrafts) {
            this.draftTableNames = {};
            this.draftColumnNames = {};
            this.draftColumnTypes = {};
          }
          this.tableErrors = {};
          this.loadingProgress = { isLoading: false, phase: 'rendering', current: totalTables, total: totalTables };
          saveTablePositions(this.positions);
          saveTableOrder(this.tableOrder);
          return;
        }

        // Esquema grande (> 200 tabelas): processamento progressivo em lotes de 50
        this.loadingProgress = { isLoading: true, phase: 'rendering', current: 0, total: totalTables };

        const CHUNK_SIZE = 50;
        let loadedCount = 0;
        const progressiveTables: Record<string, Table> = {};
        const progressiveOrder: string[] = [];

        while (loadedCount < totalTables) {
          if (currentLoadId !== loadId) return;

          const nextBatch = allTableNames.slice(loadedCount, loadedCount + CHUNK_SIZE);
          for (const name of nextBatch) {
            progressiveTables[name] = newSchema.tables[name];
          }

          for (const name of targetOrder) {
            if (progressiveTables[name] && !progressiveOrder.includes(name)) {
              progressiveOrder.push(name);
            }
          }

          loadedCount += nextBatch.length;

          this.schema = {
            tables: { ...progressiveTables },
            relationships: newSchema.relationships.filter(
              r => progressiveTables[r.fromTable] && progressiveTables[r.toTable]
            ),
          };
          this.tableOrder = [...progressiveOrder];
          this.loadingProgress = { isLoading: true, phase: 'rendering', current: loadedCount, total: totalTables };

          await new Promise(resolve => requestAnimationFrame(resolve));
        }

        if (currentLoadId === loadId) {
          this.schema = newSchema;
          this.tableOrder = targetOrder;
          if (!preserveInlineDrafts) {
            this.draftTableNames = {};
            this.draftColumnNames = {};
            this.draftColumnTypes = {};
          }
          this.tableErrors = {};
          this.loadingProgress = { isLoading: false, phase: 'rendering', current: totalTables, total: totalTables };
          saveTablePositions(this.positions);
          saveTableOrder(this.tableOrder);
        }
      } catch (e: any) {
        clearTimeout(parseTimer);
        if (currentLoadId === loadId) {
          this.loadingProgress = { isLoading: false, phase: 'parsing', current: 0, total: 0 };
          const errorLine = e.line || e.location?.start?.line || 1;
          const errorOffset = e.location?.start?.offset;
          const errorMessage = e.message || 'Erro de sintaxe no SQL';
          this.errors = [{
            line: errorLine,
            message: errorMessage,
            type: 'error',
          }];
          const { tableErrors, draftNames, draftColumnNames, draftColumnTypes } = mapSqlErrorsToTables(
            sql,
            errorLine,
            errorMessage,
            this.schema.tables,
            errorOffset
          );
          this.tableErrors = tableErrors;
          this.draftTableNames = { ...draftNames, ...this.draftTableNames };
          this.draftColumnNames = { ...draftColumnNames, ...this.draftColumnNames };
          if (!preserveInlineDrafts) {
            this.draftColumnTypes = { ...draftColumnTypes, ...this.draftColumnTypes };
          }
        }
      }
    },

    updateTablePosition(tableName: string, pos: { x: number; y: number }, persist = true) {
      this.positions[tableName] = pos;
      if (persist) {
        const { saveTablePositions } = useDiagramStorage();
        saveTablePositions(this.positions);
      }
    },

    persistTablePositions() {
      const { saveTablePositions } = useDiagramStorage();
      saveTablePositions(this.positions);
    },

    setPositions(newPositions: Record<string, { x: number; y: number }>) {
      this.positions = newPositions;
      const { saveTablePositions } = useDiagramStorage();
      saveTablePositions(this.positions);
    },

    bringTablesToFront(tableNames: string[], topTable?: string) {
      if (!tableNames || tableNames.length === 0) return;
      const set = new Set(tableNames);
      const unselected = this.tableOrder.filter(name => !set.has(name));
      let selected = this.tableOrder.filter(name => set.has(name));

      const selectedSet = new Set(selected);
      for (const name of tableNames) {
        if (!selectedSet.has(name)) {
          selected.push(name);
          selectedSet.add(name);
        }
      }

      if (topTable && selectedSet.has(topTable)) {
        selected = [...selected.filter(name => name !== topTable), topTable];
      }

      const nextOrder = [...unselected, ...selected];
      const isSameOrder =
        nextOrder.length === this.tableOrder.length &&
        nextOrder.every((name, idx) => name === this.tableOrder[idx]);
      if (isSameOrder) return;

      this.tableOrder = nextOrder;
      const { saveTableOrder } = useDiagramStorage();
      saveTableOrder(this.tableOrder);
    },

    bringTableToFront(tableName: string) {
      if (!tableName) return;
      this.bringTablesToFront([tableName]);
    },

    selectTable(tableName: string, multiSelect = false) {
      if (multiSelect) {
        const updated = new Set(this.selectedTableNames);
        if (updated.has(tableName)) {
          updated.delete(tableName);
        } else {
          updated.add(tableName);
        }
        this.selectedTableNames = updated;
        this.bringTablesToFront(Array.from(this.selectedTableNames), tableName);
      } else {
        if (!this.selectedTableNames.has(tableName)) {
          this.selectedTableNames = new Set([tableName]);
        }
        this.bringTablesToFront(Array.from(this.selectedTableNames), tableName);
      }
    },

    setSelectedTables(tableNames: string[], bringToFront = true) {
      const nextSet = new Set(tableNames);
      const isSameSelection =
        nextSet.size === this.selectedTableNames.size &&
        tableNames.every((name) => this.selectedTableNames.has(name));

      if (!isSameSelection) {
        this.selectedTableNames = nextSet;
      }

      if (bringToFront && nextSet.size > 0) {
        this.bringTablesToFront(Array.from(nextSet));
      }
    },

    clearSelection() {
      if (this.selectedTableNames.size > 0) {
        this.selectedTableNames = new Set();
      }
      if (this.hoveredColumn !== null) {
        this.hoveredColumn = null;
      }
    },

    setHoveredColumn(hoverInfo: HoveredColumnInfo | null) {
      const next = hoverInfo?.isHovering ? hoverInfo : null;
      const prev = this.hoveredColumn;
      if (prev === next) return;
      if (
        prev &&
        next &&
        prev.tableName === next.tableName &&
        prev.columnName === next.columnName &&
        prev.isPk === next.isPk &&
        prev.isFk === next.isFk &&
        prev.refTable === next.refTable
      ) {
        return;
      }
      this.hoveredColumn = next;
    },

    updateZoom(newZoom: number) {
      this.zoom = Math.max(0.05, Math.min(2.0, newZoom));
    },

    updatePan(newPan: { x: number; y: number }) {
      this.pan = newPan;
    },

    updateViewportSize(size: { width: number; height: number }) {
      this.viewportSize = size;
    },

    setExporting(status: boolean) {
      this.isExporting = status;
    },

    toggleGrid() {
      this.isGridVisible = !this.isGridVisible;
    },

    togglePanMode() {
      this.isPanMode = !this.isPanMode;
      if (this.isPanMode) {
        this.isSelectMode = false;
        this.isStampActive = false;
      }
    },

    toggleSelectMode() {
      this.isSelectMode = !this.isSelectMode;
      if (this.isSelectMode) {
        this.isPanMode = false;
        this.isStampActive = false;
      }
    },

    setGridSize(size: number) {
      this.gridSize = size;
    },

    startStampMode() {
      this.isStampActive = true;
      this.isPanMode = false;
      this.isSelectMode = false;
    },

    cancelStampMode() {
      this.isStampActive = false;
      this.stampGhostPosition = null;
    },

    toggleStampMode() {
      if (this.isStampActive) {
        this.cancelStampMode();
      } else {
        this.startStampMode();
      }
    },

    setStampGhostPosition(pos: { x: number; y: number } | null) {
      this.stampGhostPosition = pos;
    },

    commitStampPlacement(pos: { x: number; y: number }): string {
      const existingNames = new Set(Object.keys(this.schema.tables).map(n => n.toLowerCase()));
      let counter = 1;
      while (existingNames.has(`nova_tabela_${counter}`)) {
        counter++;
      }
      const newTableName = `nova_tabela_${counter}`;
      const prefix = this.sqlCode && this.sqlCode.trim() ? '\n\n' : '';

      let pkColumnDdl: string;
      switch (this.sqlDialect) {
        case 'PostgreSQL':
          pkColumnDdl = 'id SERIAL PRIMARY KEY';
          break;
        case 'SQLite':
          pkColumnDdl = 'id INTEGER PRIMARY KEY AUTOINCREMENT';
          break;
        case 'TransactSQL':
          pkColumnDdl = 'id INT IDENTITY(1,1) PRIMARY KEY';
          break;
        case 'MySQL':
        case 'MariaDB':
        default:
          pkColumnDdl = 'id INT PRIMARY KEY AUTO_INCREMENT';
          break;
      }

      const tableDdl = `${prefix}CREATE TABLE ${newTableName} (\n  ${pkColumnDdl},\n  nome VARCHAR(100) NOT NULL\n);`;

      this.positions[newTableName] = {
        x: Math.round(pos.x),
        y: Math.round(pos.y),
      };

      this.isStampActive = false;
      this.stampGhostPosition = null;

      this.selectedTableNames = new Set([newTableName]);
      this.setSql(this.sqlCode + tableDdl);
      return newTableName;
    },

    renameTable(oldSqlName: string, newSqlName: string, schemaTableName?: string): boolean {
      if (oldSqlName === newSqlName) return false;

      const baseName = schemaTableName || oldSqlName;
      const nextTableDrafts = { ...this.draftTableNames };
      if (oldSqlName) {
        delete nextTableDrafts[oldSqlName];
      }
      if (schemaTableName) {
        delete nextTableDrafts[schemaTableName];
      }
      const activeTableKey = newSqlName || baseName;
      nextTableDrafts[activeTableKey] = newSqlName;
      this.draftTableNames = nextTableDrafts;

      const schemaKeys = Object.keys(this.schema.tables);
      const foundTableIdx = schemaKeys.indexOf(baseName);
      const targetTableIndex = foundTableIdx !== -1 ? foundTableIdx : undefined;

      // Só transfere a posição se o novo nome não for uma outra tabela que já existe no schema!
      const isCollidingWithExisting = Boolean(
        newSqlName && newSqlName !== baseName && this.schema.tables[newSqlName]
      );
      const isOldCollidingWithExisting = Boolean(
        oldSqlName && oldSqlName !== baseName && this.schema.tables[oldSqlName]
      );

      if (newSqlName && !isCollidingWithExisting) {
        const stableId = tableStableIds.get(baseName) || (!isOldCollidingWithExisting ? tableStableIds.get(oldSqlName) : undefined);
        if (stableId) {
          tableStableIds.set(newSqlName, stableId);
        }
      }

      const sourcePos = this.positions[baseName] || (!isOldCollidingWithExisting ? this.positions[oldSqlName] : undefined);
      if (sourcePos && newSqlName && !isCollidingWithExisting) {
        this.positions[newSqlName] = { ...sourcePos };
      }

      if (newSqlName && !isCollidingWithExisting && (this.selectedTableNames.has(baseName) || (!isOldCollidingWithExisting && this.selectedTableNames.has(oldSqlName)))) {
        this.selectedTableNames.add(newSqlName);
      }

      if (!isCollidingWithExisting) {
        const baseIdx = this.tableOrder.indexOf(baseName);
        if (baseIdx !== -1 && newSqlName) {
          this.tableOrder[baseIdx] = newSqlName;
        } else if (!isOldCollidingWithExisting) {
          const orderIdx = this.tableOrder.indexOf(oldSqlName);
          if (orderIdx !== -1 && newSqlName) {
            this.tableOrder[orderIdx] = newSqlName;
          }
        }
        if (newSqlName) {
          this.bringTablesToFront([newSqlName]);
        }
      }

      const updatedSql = replaceTableNameInSql(
        this.sqlCode,
        oldSqlName,
        newSqlName,
        targetTableIndex,
        baseName,
        isOldCollidingWithExisting
      );
      this.setSql(updatedSql, true);
      return true;
    },

    renameColumn(tableName: string, oldColName: string, newColName: string, originalColName?: string, targetColIndex?: number): boolean {
      if (oldColName === newColName || !tableName) return false;
      const nextDrafts = { ...this.draftColumnNames };
      if (oldColName) {
        delete nextDrafts[`${tableName}.${oldColName}`];
      }
      if (originalColName) {
        delete nextDrafts[`${tableName}.${originalColName}`];
      }
      const activeKey = `${tableName}.${newColName || originalColName || oldColName}`;
      nextDrafts[activeKey] = newColName;
      this.draftColumnNames = nextDrafts;

      const table = this.schema.tables[tableName];
      const resolvedIndex = targetColIndex !== undefined
        ? targetColIndex
        : (table && originalColName ? table.columns.findIndex((c) => c.name === originalColName) : undefined);
      const isOldColColliding = Boolean(
        oldColName &&
        table &&
        table.columns.some((c, idx) => idx !== resolvedIndex && c.name.toLowerCase() === oldColName.toLowerCase())
      );
      const updatedSql = replaceColumnNameInSql(
        this.sqlCode,
        tableName,
        oldColName,
        newColName,
        originalColName,
        resolvedIndex !== undefined && resolvedIndex >= 0 ? resolvedIndex : undefined,
        isOldColColliding
      );
      this.setSql(updatedSql, true);
      return true;
    },

    changeColumnType(tableName: string, colName: string, oldType: string, newType: string): boolean {
      if (!tableName || !colName || oldType === newType) return false;
      const typeDraftKey = `${tableName}.${colName}`;
      this.draftColumnTypes = {
        ...this.draftColumnTypes,
        [typeDraftKey]: newType,
      };
      const updatedSql = replaceColumnTypeInSql(this.sqlCode, tableName, colName, oldType, newType);
      this.setSql(updatedSql, true);
      return true;
    },

    toggleColumnConstraint(tableName: string, colName: string, constraint: ColumnConstraintType, enabled: boolean): boolean {
      if (!tableName || !colName) return false;
      const updatedSql = toggleColumnConstraintInSql(this.sqlCode, tableName, colName, constraint, enabled);
      if (updatedSql === this.sqlCode) return false;
      this.setSql(updatedSql);
      return true;
    },

    updateRelationshipCardinality(
      fromTable: string,
      fromCol: string,
      cardinality: EditableRelationshipCardinality
    ): boolean {
      const table = this.schema.tables[fromTable];
      if (!fromTable || !fromCol || !table) return false;
      const currentPkCols = table.columns.filter((c) => c.isPk).map((c) => c.name);
      const currentFkCols = table.columns.filter((c) => c.isFk).map((c) => c.name);
      const updatedSql = updateRelationshipCardinalityInSql(
        this.sqlCode,
        fromTable,
        fromCol,
        cardinality,
        currentPkCols,
        currentFkCols
      );
      if (updatedSql === this.sqlCode) return false;
      this.setSql(updatedSql);
      return true;
    },

    addRelationship(fromTable: string, fromCol: string, toTable: string, toCol: string): boolean {
      if (!fromTable || !fromCol || !toTable || !toCol) return false;
      const updatedSql = addForeignKeyInSql(this.sqlCode, fromTable, fromCol, toTable, toCol);
      if (updatedSql === this.sqlCode) return false;
      this.setSql(updatedSql);
      return true;
    },

    removeRelationship(fromTable: string, fromCol: string, toTable?: string): boolean {
      if (!fromTable || !fromCol) return false;
      const updatedSql = removeForeignKeyInSql(this.sqlCode, fromTable, fromCol, toTable);
      if (updatedSql === this.sqlCode) return false;
      this.setSql(updatedSql);
      return true;
    },

    addColumn(tableName: string, columnName?: string, columnType?: string): boolean {
      if (!tableName || !this.schema.tables[tableName]) return false;
      const table = this.schema.tables[tableName];
      const existingColNames = new Set(table.columns.map((c) => c.name.toLowerCase()));

      let counter = 1;
      let targetName = columnName || `nova_coluna_${counter}`;
      while (existingColNames.has(targetName.toLowerCase())) {
        counter++;
        targetName = `nova_coluna_${counter}`;
      }

      const defaultType = columnType || 'VARCHAR(100)';
      const colDef = `${targetName} ${defaultType}`;
      const updatedSql = addColumnToTableInSql(this.sqlCode, tableName, colDef);
      if (updatedSql === this.sqlCode) return false;

      table.columns = [
        ...table.columns,
        { name: targetName, type: defaultType, nullable: true, isPk: false, isFk: false, unique: false },
      ];
      this.setSql(updatedSql);
      return true;
    },

    removeColumn(tableName: string, colName: string, targetColIndex?: number): boolean {
      if (!tableName || !colName || !this.schema.tables[tableName]) return false;
      const table = this.schema.tables[tableName];

      // Se a tabela só possui 1 coluna (ou menos), sua remoção deixará a tabela vazia (0 colunas)
      if (table.columns.length <= 1) {
        table.columns = [];
        // Limpar rascunhos associados à tabela para não reter tipos ou nomes fantasmas
        const prefix = `${tableName}.`;
        const nextDraftNames = { ...this.draftColumnNames };
        const nextDraftTypes = { ...this.draftColumnTypes };
        for (const k of Object.keys(nextDraftNames)) {
          if (k.startsWith(prefix)) delete nextDraftNames[k];
        }
        for (const k of Object.keys(nextDraftTypes)) {
          if (k.startsWith(prefix)) delete nextDraftTypes[k];
        }
        this.draftColumnNames = nextDraftNames;
        this.draftColumnTypes = nextDraftTypes;
      } else {
        const removeIdx = targetColIndex !== undefined && targetColIndex >= 0 && targetColIndex < table.columns.length
          ? targetColIndex
          : table.columns.findIndex((c) => c.name.toLowerCase() === colName.toLowerCase());
        if (removeIdx !== -1) {
          table.columns = table.columns.filter((_, idx) => idx !== removeIdx);
        }
      }

      const updatedSql = removeColumnFromTableInSql(this.sqlCode, tableName, colName, targetColIndex);
      this.setSql(updatedSql);
      return true;
    },

    reorderColumn(tableName: string, fromIndex: number, toIndex: number): boolean {
      const table = this.schema.tables[tableName];
      if (!tableName || !table || fromIndex === toIndex) return false;
      const updatedSql = reorderColumnInSql(this.sqlCode, tableName, fromIndex, toIndex);
      if (updatedSql === this.sqlCode) return false;

      // Atualiza a ordem no schema imediatamente para evitar piscada entre o drop e o parse assíncrono
      if (fromIndex >= 0 && fromIndex < table.columns.length && toIndex >= 0 && toIndex < table.columns.length) {
        const nextColumns = [...table.columns];
        const [moved] = nextColumns.splice(fromIndex, 1);
        nextColumns.splice(toIndex, 0, moved);
        table.columns = nextColumns;
      }

      this.setSql(updatedSql);
      return true;
    },

    removeTable(tableName: string): boolean {
      if (!tableName || !this.schema.tables[tableName]) return false;
      return this.removeTables([tableName]);
    },

    removeTables(tableNames: string[]): boolean {
      const validNames = Array.from(
        new Set((tableNames || []).filter((name) => Boolean(name && this.schema.tables[name])))
      );
      if (validNames.length === 0) return false;

      const validSet = new Set(validNames);
      let updatedSql = this.sqlCode;
      for (const name of validNames) {
        updatedSql = removeTableFromSql(updatedSql, name);
        delete this.schema.tables[name];
        delete this.positions[name];
        this.selectedTableNames.delete(name);
      }

      this.tableOrder = this.tableOrder.filter((n) => !validSet.has(n));
      this.setSql(updatedSql);
      return true;
    },

    resetProject() {
      currentLoadId++;
      this.sqlCode = '';
      this.schema = { tables: {}, relationships: [] };
      this.positions = {};
      this.edgeOffsets = {};
      this.tableOrder = [];
      this.loadingProgress = { isLoading: false, current: 0, total: 0 };
      this.errors = [];
      this.warnings = [];
      this.selectedTableNames = new Set();
      this.hoveredColumn = null;
      this.draftTableNames = {};
      this.draftColumnNames = {};
      this.draftColumnTypes = {};
      this.tableErrors = {};
      const { clearSql, clearTablePositions, clearTableOrder } = useDiagramStorage();
      clearSql();
      clearTablePositions();
      clearTableOrder();
    },

    setDialect(dialect: SqlDialect) {
      this.sqlDialect = dialect;
      const { saveDialect } = useDiagramStorage();
      saveDialect(dialect);
      if (this.sqlCode) {
        this.setSql(this.sqlCode);
      }
    },

    autoAlignLayout() {
      if (!this.schema || !this.schema.tables || Object.keys(this.schema.tables).length === 0) return;
      const layoutResult = generateLayout(this.schema, undefined);
      this.positions = layoutResult.positions;
      this.edgeOffsets = layoutResult.edgeOffsets;
      const { saveTablePositions } = useDiagramStorage();
      saveTablePositions(this.positions);
    },
  },
});
