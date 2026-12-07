import { computed } from 'vue';
import { storeToRefs } from 'pinia';
import { useDiagramStore } from '@/stores/diagram';
import { consolidateSchemaToSql } from '@/domain/sql/ddlApplier';

export const DEFAULT_SQL = `CREATE TABLE clientes (
  id INT PRIMARY KEY,
  nome_completo VARCHAR(100),
  email VARCHAR(100) UNIQUE,
  cpf VARCHAR(14)
);

CREATE TABLE produtos (
  id INT PRIMARY KEY,
  nome VARCHAR(100),
  preco DECIMAL(10,2),
  estoque_atual INT
);

CREATE TABLE pedidos (
  id INT PRIMARY KEY,
  data_pedido TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  status VARCHAR(20),
  total DECIMAL(10,2),
  
  -- Um Pedido pertence a um Cliente
  cliente_id INT NOT NULL,
  FOREIGN KEY (cliente_id) REFERENCES clientes(id)
);

-- Tabela de Detalhes (Relacionamento N:N entre Pedido e Produto)
CREATE TABLE itens_pedido (
  pedido_id INT,
  produto_id INT,
  quantidade INT,
  preco_unitario DECIMAL(10,2),
  
  -- Chave Composta (Impede duplicidade do mesmo produto no item)
  PRIMARY KEY (pedido_id, produto_id),
  FOREIGN KEY (pedido_id) REFERENCES pedidos(id),
  FOREIGN KEY (produto_id) REFERENCES produtos(id)
);`;

export function useDiagram(piniaInstance?: any) {
  const store = useDiagramStore(piniaInstance);
  const { 
    sqlCode, errors, warnings, positions, edgeOffsets, 
    selectedTableNames, hoveredColumn, tableOrder, loadingProgress,
    isStampActive, stampGhostPosition, draftTableNames, draftColumnNames, draftColumnTypes, tableErrors,
    sqlDialect
  } = storeToRefs(store);

  const tables = computed(() => store.tables);
  const relationships = computed(() => store.relationships);
  const hasDdlModifications = computed(() => Boolean(store.schema?.hasDdlModifications));

  const consolidateSql = () => {
    if (!store.schema?.hasDdlModifications) return;
    const consolidated = consolidateSchemaToSql(store.schema);
    if (consolidated) {
      store.setSql(consolidated);
    }
  };

  const parseSql = (sql: string) => {
    return store.setSql(sql);
  };

  const bringTableToFront = (tableName: string) => {
    store.bringTableToFront(tableName);
  };

  const bringTablesToFront = (tableNames: string[], topTable?: string) => {
    store.bringTablesToFront(tableNames, topTable);
  };

  const startStampMode = () => store.startStampMode();
  const cancelStampMode = () => store.cancelStampMode();
  const toggleStampMode = () => store.toggleStampMode();
  const setStampGhostPosition = (pos: { x: number; y: number } | null) => store.setStampGhostPosition(pos);
  const commitStampPlacement = (pos: { x: number; y: number }) => store.commitStampPlacement(pos);
  const selectTable = (tableName: string, multiSelect = false) => store.selectTable(tableName, multiSelect);
  const clearSelection = () => store.clearSelection();
  const setHoveredColumn = (hoverInfo: import('@/stores/diagram').HoveredColumnInfo | null) =>
    store.setHoveredColumn(hoverInfo);
  const renameTable = (oldSqlName: string, newSqlName: string, schemaTableName?: string) =>
    store.renameTable(oldSqlName, newSqlName, schemaTableName);
  const renameColumn = (tableName: string, oldColName: string, newColName: string, originalColName?: string, targetColIndex?: number) =>
    store.renameColumn(tableName, oldColName, newColName, originalColName, targetColIndex);
  const changeColumnType = (tableName: string, colName: string, oldType: string, newType: string) =>
    store.changeColumnType(tableName, colName, oldType, newType);
  const toggleColumnConstraint = (
    tableName: string,
    colName: string,
    constraint: import('@/domain/sql/schemaModifier').ColumnConstraintType,
    enabled: boolean
  ) => store.toggleColumnConstraint(tableName, colName, constraint, enabled);
  const updateRelationshipCardinality = (
    fromTable: string,
    fromCol: string,
    cardinality: import('@/domain/sql/relationshipModifier').EditableRelationshipCardinality
  ) => store.updateRelationshipCardinality(fromTable, fromCol, cardinality);
  const addRelationship = (fromTable: string, fromCol: string, toTable: string, toCol: string) =>
    store.addRelationship(fromTable, fromCol, toTable, toCol);
  const removeRelationship = (fromTable: string, fromCol: string, toTable?: string) =>
    store.removeRelationship(fromTable, fromCol, toTable);
  const addColumn = (tableName: string, columnName?: string, columnType?: string) =>
    store.addColumn(tableName, columnName, columnType);
  const removeColumn = (tableName: string, colName: string, targetColIndex?: number) =>
    store.removeColumn(tableName, colName, targetColIndex);
  const reorderColumn = (tableName: string, fromIndex: number, toIndex: number) =>
    store.reorderColumn(tableName, fromIndex, toIndex);
  const removeTable = (tableName: string) =>
    store.removeTable(tableName);
  const removeTables = (tableNames: string[]) =>
    store.removeTables(tableNames);

  return {
    sqlCode,
    tables,
    relationships,
    hasDdlModifications,
    consolidateSql,
    positions,
    edgeOffsets,
    tableOrder,
    loadingProgress,
    errors,
    warnings,
    selectedTableNames,
    hoveredColumn,
    isStampActive,
    stampGhostPosition,
    draftTableNames,
    draftColumnNames,
    draftColumnTypes,
    tableErrors,
    sqlDialect,
    setDialect: (dialect: import('@/domain/sql/parser').SqlDialect) => store.setDialect(dialect),
    parseSql,
    bringTableToFront,
    bringTablesToFront,
    startStampMode,
    cancelStampMode,
    toggleStampMode,
    setStampGhostPosition,
    commitStampPlacement,
    selectTable,
    clearSelection,
    setHoveredColumn,
    renameTable,
    renameColumn,
    changeColumnType,
    toggleColumnConstraint,
    updateRelationshipCardinality,
    addRelationship,
    removeRelationship,
    addColumn,
    removeColumn,
    reorderColumn,
    removeTable,
    removeTables,
  };
}
