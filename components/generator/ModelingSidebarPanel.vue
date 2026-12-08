<script setup lang="ts">
import { ref, computed, watch, nextTick, onBeforeUnmount } from "vue";
import { 
  Database, Plus, Search, ChevronRight, 
  Sun, Moon, TableProperties, Trash2, X, Bot, LocateFixed, GripVertical
}from "lucide-vue-next";
import IconButton from "@/components/shared/IconButton.vue";
import AiChatPanel from "@/components/generator/AiChatPanel.vue";

const isAiChatOpen = ref(false);
import type { Table, Column } from "@/domain/models/databaseSchema";
import { useGeneratorTheme } from "@/composables/useGeneratorTheme";
import { useDiagramStore } from "@/stores/diagram";
import ColumnTypeAutocomplete from "@/components/shared/ColumnTypeAutocomplete.vue";
import { useDiagram } from "@/composables/useDiagram";
import { sanitizeInlineInput, restoreCursorPosition } from "@/utils/inlineInputHelper";

const props = defineProps<{
  tables: Record<string, Table>;
  tableOrder?: string[];
}>();

const emit = defineEmits<{
  (e: "collapse"): void;
  (e: "addTable"): void;
  (e: "focusTable", tableName: string): void;
}>();

const { isModelingDark, toggleModelingTheme } = useGeneratorTheme();
const diagramStore = useDiagramStore();
const { 
  isStampActive, 
  toggleStampMode, 
  selectedTableNames, 
  selectTable, 
  bringTableToFront,
  hoveredColumn,
  setHoveredColumn,
  renameTable, 
  renameColumn, 
  changeColumnType,
  toggleColumnConstraint,
  addColumn,
  removeColumn,
  reorderColumn,
  removeTable,
  hasDdlModifications,
  consolidateSql,
  draftTableNames, 
  draftColumnNames,
  draftColumnTypes,
  tableErrors 
} = useDiagram();

const getCardErrorMessage = (tableName: string) => {
  return tableErrors.value?.[tableName] || null;
};

const isTableNameInError = (table: Table) => {
  return !!(
    getCardErrorMessage(table.name) &&
    draftTableNames.value &&
    table.name in draftTableNames.value &&
    draftTableNames.value[table.name] !== table.name
  );
};

const localTableNames = ref<Record<string, string>>({});
const activeInputKey = ref<string | null>(null);
const frozenTableOrderIds = ref<string[] | null>(null);
const isRenamingTable = ref(false);

const getTableKey = (table: Table) => table.id || table.name;

const handleTableNameFocus = (table: Table) => {
  const key = getTableKey(table);
  activeInputKey.value = key;
  isRenamingTable.value = true;
  if (!frozenTableOrderIds.value) {
    frozenTableOrderIds.value = tableList.value.map((t) => getTableKey(t));
  }
  bringTableToFront(table.name);
};

watch(
  () => props.tables,
  (newTables) => {
    if (!newTables) return;
    for (const name in newTables) {
      const table = newTables[name];
      const key = getTableKey(table);
      if (activeInputKey.value !== key) {
        localTableNames.value[key] = table.name;
      }
    }
  },
  { immediate: true }
);

const getTableNameValue = (table: Table) => {
  const key = getTableKey(table);
  if (activeInputKey.value === key) {
    return localTableNames.value[key] ?? table.name;
  }
  if (draftTableNames.value && table.name in draftTableNames.value) {
    return draftTableNames.value[table.name];
  }
  return localTableNames.value[key] ?? table.name;
};

const handleTableNameInput = (table: Table, event: Event) => {
  const target = event.target as HTMLInputElement;
  const key = getTableKey(table);
  const previousSqlName = getTableNameValue(table);
  const cleanValue = sanitizeInlineInput(event);

  const newSqlName = cleanValue;

  isRenamingTable.value = true;
  if (!frozenTableOrderIds.value) {
    frozenTableOrderIds.value = tableList.value.map((t) => getTableKey(t));
  }
  localTableNames.value[key] = newSqlName;
  activeInputKey.value = key;

  if (previousSqlName !== newSqlName) {
    if (expandedTables.value.has(table.name) || expandedTables.value.has(previousSqlName)) {
      if (newSqlName) {
        expandedTables.value.add(newSqlName);
      }
    }

    renameTable(previousSqlName, newSqlName, table.name);
    restoreCursorPosition(target, target.selectionStart);
  }
};

const handleTableNameBlur = (table: Table) => {
  const key = getTableKey(table);
  const currentVal = localTableNames.value[key];
  if (currentVal !== undefined && !currentVal.trim()) {
    renameTable('', table.name, table.name);
  }
  activeInputKey.value = null;
  frozenTableOrderIds.value = null;
  setTimeout(() => {
    isRenamingTable.value = false;
  }, 100);
};

const activeColKey = ref<string | null>(null);
const localColValues = ref<Record<string, { name: string; type: string; initialName: string; initialType: string }>>({});

const getColKey = (table: Table, colIndex: number) => `${getTableKey(table)}_col_${colIndex}`;

const getColNameValue = (table: Table, col: any, colIndex: number) => {
  const key = getColKey(table, colIndex);
  if (activeColKey.value === key && localColValues.value[key]) {
    return localColValues.value[key].name;
  }
  const draftKey = `${table.name}.${col.name}`;
  if (draftColumnNames.value && draftKey in draftColumnNames.value) {
    return draftColumnNames.value[draftKey];
  }
  return col.name;
};

const isColInError = (table: Table, col: any) => {
  const draftKey = `${table.name}.${col.name}`;
  return !!(getCardErrorMessage(table.name) && draftColumnNames.value && draftKey in draftColumnNames.value);
};

const getColTypeValue = (table: Table, col: any, colIndex: number) => {
  const key = getColKey(table, colIndex);
  if (activeColKey.value === key && localColValues.value[key]) {
    return localColValues.value[key].type;
  }
  const draftKey = `${table.name}.${col.name}`;
  if (draftColumnTypes.value && draftKey in draftColumnTypes.value) {
    return draftColumnTypes.value[draftKey];
  }
  return col.type;
};

const isColTypeInError = (table: Table, col: any) => {
  const draftKey = `${table.name}.${col.name}`;
  return !!(getCardErrorMessage(table.name) && draftColumnTypes.value && draftKey in draftColumnTypes.value);
};

const handleColumnNameInput = (table: Table, col: any, colIndex: number, event: Event) => {
  const target = event.target as HTMLInputElement;
  const key = getColKey(table, colIndex);
  const previousColName = getColNameValue(table, col, colIndex);
  const currentColType = getColTypeValue(table, col, colIndex);
  const cleanValue = sanitizeInlineInput(event);

  const newColName = cleanValue;
  const existing = localColValues.value[key];
  activeColKey.value = key;
  localColValues.value[key] = {
    name: newColName,
    type: currentColType,
    initialName: existing?.initialName ?? (previousColName || col.name),
    initialType: existing?.initialType ?? (currentColType || col.type),
  };

  if (previousColName !== newColName) {
    const effectiveTableName = getTableNameValue(table) || table.name;
    renameColumn(effectiveTableName, previousColName, newColName, col.name, colIndex);
    restoreCursorPosition(target, target.selectionStart);
  }
};

const applyColumnTypeChange = (table: Table, col: any, colIndex: number, newType: string) => {
  const key = getColKey(table, colIndex);
  const currentColName = getColNameValue(table, col, colIndex);
  const previousColType = getColTypeValue(table, col, colIndex);

  const existing = localColValues.value[key];
  activeColKey.value = key;
  localColValues.value[key] = {
    name: currentColName,
    type: newType,
    initialName: existing?.initialName ?? (currentColName || col.name),
    initialType: existing?.initialType ?? (previousColType || col.type),
  };

  if (previousColType !== newType) {
    const effectiveTableName = getTableNameValue(table) || table.name;
    changeColumnType(effectiveTableName, currentColName, previousColType, newType);
    return true;
  }
  return false;
};

const handleColumnTypeInput = (table: Table, col: any, colIndex: number, event: Event) => {
  const target = event.target as HTMLInputElement;
  const newType = sanitizeInlineInput(event, { allowSpaces: true });
  if (applyColumnTypeChange(table, col, colIndex, newType)) {
    restoreCursorPosition(target, target.selectionStart);
  }
};

const handleColumnTypeSelect = (table: Table, col: any, colIndex: number, selectedType: string) => {
  applyColumnTypeChange(table, col, colIndex, selectedType);
};

// 1 único tooltip compartilhado para todos os botões da lista (evita centenas de VOverlay)
const sharedTooltip = ref<{ open: boolean; text: string; target: HTMLElement | null; key: number }>({
  open: false,
  text: "",
  target: null,
  key: 0,
});

const DDL_LOCKED_TOOLTIP = "Converta o SQL para CREATE TABLE para editar";
const DDL_LOCKED_SELECTOR =
  ".table-name-input, .column-name-input, .column-type-input, .column-drag-handle, .flag-toggle-btn, .delete-table-btn, .delete-column-btn, .add-column-row-btn";

const blockDdlLockedInteraction = (event: Event) => {
  if (!hasDdlModifications.value) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest(DDL_LOCKED_SELECTOR)) {
    event.preventDefault();
    event.stopPropagation();
  }
};

const handlePanelTooltipOver = (event: MouseEvent) => {
  if (columnDrag.value?.isDragging) {
    sharedTooltip.value.open = false;
    return;
  }
  const rawTarget = event.target as HTMLElement | null;
  if (hasDdlModifications.value) {
    const lockedEl = rawTarget?.closest(DDL_LOCKED_SELECTOR) as HTMLElement | null;
    if (lockedEl) {
      if (sharedTooltip.value.target === lockedEl && sharedTooltip.value.open) return;
      const isSameTarget = sharedTooltip.value.target === lockedEl;
      sharedTooltip.value = {
        open: true,
        text: DDL_LOCKED_TOOLTIP,
        target: lockedEl,
        key: isSameTarget ? sharedTooltip.value.key : sharedTooltip.value.key + 1,
      };
      return;
    }
  }
  const el = rawTarget?.closest("[data-tooltip]") as HTMLElement | null;
  if (!el) return;
  const text = el.getAttribute("data-tooltip");
  if (!text) return;

  if (sharedTooltip.value.target === el && sharedTooltip.value.open) return;

  const isSameTarget = sharedTooltip.value.target === el;
  sharedTooltip.value = {
    open: true,
    text,
    target: el,
    key: isSameTarget ? sharedTooltip.value.key : sharedTooltip.value.key + 1,
  };
};

const handlePanelTooltipOut = (event: MouseEvent) => {
  const target = sharedTooltip.value.target;
  if (!target) return;
  const related = event.relatedTarget as Node | null;
  if (related && target.contains(related)) return;
  sharedTooltip.value.open = false;
};

const hideSharedTooltip = () => {
  if (sharedTooltip.value.open) {
    sharedTooltip.value.open = false;
  }
};

// 1 único ColumnTypeAutocomplete compartilhado para todos os inputs de tipo no painel
const sharedTypeAutocompleteRef = ref<InstanceType<typeof ColumnTypeAutocomplete> | null>(null);
const activeTypeAutocomplete = ref<{
  table: Table;
  col: Column;
  colIndex: number;
  activator: HTMLElement | null;
} | null>(null);

const activeTypeAutocompleteValue = computed(() => {
  const ctx = activeTypeAutocomplete.value;
  if (!ctx) return "";
  return getColTypeValue(ctx.table, ctx.col, ctx.colIndex);
});

const openSharedTypeAutocomplete = (table: Table, col: Column, colIndex: number, event: Event) => {
  const inputEl = event.target as HTMLElement | null;
  const sizerEl = inputEl?.closest(".column-type-input-sizer") as HTMLElement | null;
  activeTypeAutocomplete.value = { table, col, colIndex, activator: sizerEl || inputEl };
  nextTick(() => {
    sharedTypeAutocompleteRef.value?.open();
  });
};

const closeSharedTypeAutocomplete = () => {
  sharedTypeAutocompleteRef.value?.close();
};

const handleSharedTypeKeydown = (event: KeyboardEvent) => {
  sharedTypeAutocompleteRef.value?.onKeydown(event);
};

const handleSharedTypeSelect = (selectedType: string) => {
  const ctx = activeTypeAutocomplete.value;
  if (!ctx) return;
  handleColumnTypeSelect(ctx.table, ctx.col, ctx.colIndex, selectedType);
};

const handleColumnBlur = (table: Table, col: Column, colIndex: number) => {
  const key = getColKey(table, colIndex);
  const currentVal = localColValues.value[key];
  if (currentVal) {
    const effectiveTableName = getTableNameValue(table) || table.name;
    if (!currentVal.name.trim()) {
      renameColumn(effectiveTableName, '', currentVal.initialName || col.name, col.name, colIndex);
    }
    if (!currentVal.type.trim()) {
      changeColumnType(effectiveTableName, currentVal.name || currentVal.initialName || col.name, '', currentVal.initialType || col.type);
    }
  }

  activeColKey.value = null;
  localColValues.value = {};
  setHoveredColumn(null);
};

const handleColumnFocus = (table: Table, col: Column, colIndex: number) => {
  activeColKey.value = getColKey(table, colIndex);
  bringTableToFront(table.name);
  setHoveredColumn({
    tableName: table.name,
    columnName: col.name,
    isPk: !!col.isPk,
    isFk: !!col.isFk,
    refTable: col.refTable,
    isHovering: true,
  });
};

const columnDrag = ref<{
  tableName: string;
  fromIndex: number;
  toIndex: number;
  startY: number;
  deltaY: number;
  rowHeight: number;
  colCount: number;
  isDragging: boolean;
  isSettling: boolean;
} | null>(null);

const isCommittingReorder = ref(false);
let settleTimer: ReturnType<typeof setTimeout> | null = null;
let dragMoveRafId: number | null = null;
let pendingDragClientY = 0;

const removingTableKeys = ref<Set<string>>(new Set());
const removingColKeys = ref<Set<string>>(new Set());
const enteringColKey = ref<string | null>(null);
let enteringColTimer: ReturnType<typeof setTimeout> | null = null;

let pendingTableRemoval: { timer: ReturnType<typeof setTimeout>; commit: () => void } | null = null;
let pendingColRemoval: { timer: ReturnType<typeof setTimeout>; commit: () => void } | null = null;
const containerHeightTimers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();

const clearRowShiftStyles = (listEl: HTMLElement) => {
  const rows = listEl.querySelectorAll(".column-row");
  rows.forEach((node) => {
    const row = node as HTMLElement;
    row.style.transform = "";
    row.style.transition = "";
  });
};

const animateColumnsContainerHeight = (
  tableName: string,
  mutate: () => void,
  shiftFromIndex?: number
) => {
  const cardEl = scrollContainerRef.value?.querySelector(
    `[data-table-name="${CSS.escape(tableName)}"]`
  ) as HTMLElement | null;
  const listEl = cardEl?.querySelector(".columns-table-view") as HTMLElement | null;

  if (!listEl) {
    mutate();
    return;
  }

  const prevTimer = containerHeightTimers.get(listEl);
  if (prevTimer) {
    clearTimeout(prevTimer);
    containerHeightTimers.delete(listEl);
    clearRowShiftStyles(listEl);
  }

  const prevHeight = listEl.getBoundingClientRect().height;
  mutate();

  nextTick(() => {
    listEl.style.transition = "none";
    listEl.style.height = "auto";
    const nextHeight = listEl.scrollHeight;
    const deltaHeight = prevHeight - nextHeight;

    if (Math.abs(deltaHeight) < 1) {
      listEl.style.height = "";
      listEl.style.transition = "";
      listEl.style.overflow = "";
      return;
    }

    const shiftedRows: HTMLElement[] = [];
    if (shiftFromIndex !== undefined && deltaHeight > 0) {
      const rows = listEl.querySelectorAll(".column-row");
      rows.forEach((node, idx) => {
        if (idx >= shiftFromIndex) {
          const row = node as HTMLElement;
          row.style.transition = "none";
          row.style.transform = `translateY(${deltaHeight}px)`;
          shiftedRows.push(row);
        }
      });
    }

    listEl.style.overflow = "hidden";
    listEl.style.height = `${prevHeight}px`;
    // Força reflow para a transição partir da altura e posição anteriores
    void listEl.offsetHeight;

    const startTransition = () => {
      listEl.style.transition = "height 0.18s cubic-bezier(0.2, 0, 0, 1)";
      listEl.style.height = `${nextHeight}px`;

      for (const row of shiftedRows) {
        row.style.transition = "transform 0.18s cubic-bezier(0.2, 0, 0, 1)";
        row.style.transform = "translateY(0)";
      }

      const timer = setTimeout(() => {
        listEl.style.height = "";
        listEl.style.transition = "";
        listEl.style.overflow = "";
        clearRowShiftStyles(listEl);
        containerHeightTimers.delete(listEl);
      }, 185);
      containerHeightTimers.set(listEl, timer);
    };

    if (shiftedRows.length > 0) {
      requestAnimationFrame(startTransition);
    } else {
      startTransition();
    }
  });
};

const flushPendingTableRemoval = () => {
  if (!pendingTableRemoval) return;
  const { timer, commit } = pendingTableRemoval;
  pendingTableRemoval = null;
  clearTimeout(timer);
  commit();
};

const flushPendingColRemoval = () => {
  if (!pendingColRemoval) return;
  const { timer, commit } = pendingColRemoval;
  pendingColRemoval = null;
  clearTimeout(timer);
  commit();
};

const handleRemoveTable = (table: Table) => {
  const key = getTableKey(table);
  if (removingTableKeys.value.has(key)) return;
  flushPendingTableRemoval();

  removingTableKeys.value = new Set([key]);
  const tableName = table.name;
  const commit = () => {
    isInternalClick.value = true;
    removeTable(tableName);
    removingTableKeys.value = new Set();
  };

  const timer = setTimeout(() => {
    pendingTableRemoval = null;
    commit();
  }, 180);
  pendingTableRemoval = { timer, commit };
};

const handleRemoveColumn = (table: Table, col: Column, colIndex: number) => {
  const key = getColKey(table, colIndex);
  if (removingColKeys.value.has(key)) return;
  flushPendingColRemoval();

  // Após flush, o índice da coluna pode ter deslocado caso outra da mesma tabela tenha acabado de ser removida
  const currentIdx = table.columns.indexOf(col);
  const resolvedIdx = currentIdx !== -1 ? currentIdx : colIndex;
  const resolvedKey = getColKey(table, resolvedIdx);

  removingColKeys.value = new Set([resolvedKey]);
  setHoveredColumn(null);

  const tableName = table.name;
  const colName = col.name;
  const commit = () => {
    isCommittingReorder.value = true;
    animateColumnsContainerHeight(
      tableName,
      () => {
        removeColumn(tableName, colName, resolvedIdx);
        removingColKeys.value = new Set();
      },
      resolvedIdx
    );
    requestAnimationFrame(() => {
      isCommittingReorder.value = false;
    });
  };

  const timer = setTimeout(() => {
    pendingColRemoval = null;
    commit();
  }, 120);
  pendingColRemoval = { timer, commit };
};

const handleAddColumn = (table: Table) => {
  const nextIndex = table.columns.length;
  enteringColKey.value = getColKey(table, nextIndex);
  animateColumnsContainerHeight(table.name, () => {
    addColumn(table.name);
  });

  if (enteringColTimer !== null) clearTimeout(enteringColTimer);
  enteringColTimer = setTimeout(() => {
    enteringColKey.value = null;
    enteringColTimer = null;
  }, 220);
};

const clearSettleTimer = () => {
  if (settleTimer !== null) {
    clearTimeout(settleTimer);
    settleTimer = null;
  }
};

const cleanupColumnDragListeners = () => {
  if (dragMoveRafId !== null) {
    cancelAnimationFrame(dragMoveRafId);
    dragMoveRafId = null;
  }
  window.removeEventListener("pointermove", onColumnDragMove);
  window.removeEventListener("pointerup", onColumnDragEnd);
  window.removeEventListener("pointercancel", onColumnDragCancel);
  window.removeEventListener("keydown", onColumnDragKeydown);
  document.body.style.userSelect = "";
};

let reorderFallbackTimer: ReturnType<typeof setTimeout> | null = null;

const finishPendingColumnReorder = () => {
  if (reorderFallbackTimer !== null) {
    clearTimeout(reorderFallbackTimer);
    reorderFallbackTimer = null;
  }
  if (!isCommittingReorder.value) return;
  columnDrag.value = null;
  nextTick(() => {
    requestAnimationFrame(() => {
      isCommittingReorder.value = false;
    });
  });
};

watch(
  () => props.tables,
  () => {
    if (isCommittingReorder.value && columnDrag.value) {
      finishPendingColumnReorder();
    }
  }
);

const commitColumnReorder = (tableName: string, fromIndex: number, toIndex: number) => {
  if (fromIndex !== toIndex) {
    isCommittingReorder.value = true;
    reorderColumn(tableName, fromIndex, toIndex);
    if (reorderFallbackTimer !== null) {
      clearTimeout(reorderFallbackTimer);
    }
    reorderFallbackTimer = setTimeout(finishPendingColumnReorder, 250);
    return;
  }
  columnDrag.value = null;
};

const applyColumnDragMove = (clientY: number) => {
  const drag = columnDrag.value;
  if (!drag || drag.isSettling) return;

  const rawDelta = clientY - drag.startY;
  if (!drag.isDragging) {
    if (Math.abs(rawDelta) < 4) return;
    drag.isDragging = true;
    document.body.style.userSelect = "none";
    setHoveredColumn(null);
  }

  const minDelta = -drag.fromIndex * drag.rowHeight;
  const maxDelta = (drag.colCount - 1 - drag.fromIndex) * drag.rowHeight;
  drag.deltaY = Math.max(minDelta, Math.min(maxDelta, rawDelta));
  drag.toIndex = Math.max(
    0,
    Math.min(drag.colCount - 1, Math.round(drag.fromIndex + drag.deltaY / drag.rowHeight))
  );
};

const onColumnDragMove = (event: PointerEvent) => {
  const drag = columnDrag.value;
  if (!drag || drag.isSettling) return;

  pendingDragClientY = event.clientY;
  if (dragMoveRafId !== null) return;

  dragMoveRafId = requestAnimationFrame(() => {
    dragMoveRafId = null;
    applyColumnDragMove(pendingDragClientY);
  });
};

const onColumnDragEnd = () => {
  if (dragMoveRafId !== null) {
    cancelAnimationFrame(dragMoveRafId);
    dragMoveRafId = null;
    applyColumnDragMove(pendingDragClientY);
  }
  const drag = columnDrag.value;
  cleanupColumnDragListeners();

  if (!drag?.isDragging) {
    columnDrag.value = null;
    return;
  }

  const targetDeltaY = (drag.toIndex - drag.fromIndex) * drag.rowHeight;
  drag.isSettling = true;
  drag.deltaY = targetDeltaY;
  const { tableName, fromIndex, toIndex } = drag;

  clearSettleTimer();
  settleTimer = setTimeout(() => {
    settleTimer = null;
    commitColumnReorder(tableName, fromIndex, toIndex);
  }, 160);
};

const onColumnDragCancel = () => {
  clearSettleTimer();
  cleanupColumnDragListeners();
  columnDrag.value = null;
};

const onColumnDragKeydown = (event: KeyboardEvent) => {
  if (event.key === "Escape") {
    onColumnDragCancel();
  }
};

const startColumnDrag = (table: Table, colIndex: number, event: PointerEvent) => {
  if (event.button !== 0 || table.columns.length <= 1) return;

  if (columnDrag.value?.isSettling) {
    clearSettleTimer();
    commitColumnReorder(
      columnDrag.value.tableName,
      columnDrag.value.fromIndex,
      columnDrag.value.toIndex
    );
  }

  const handleEl = event.currentTarget as HTMLElement | null;
  const rowEl = handleEl?.closest(".column-row") as HTMLElement | null;
  if (!rowEl) return;

  const rowHeight = rowEl.getBoundingClientRect().height || 30;
  const effectiveTableName = getTableNameValue(table) || table.name;

  columnDrag.value = {
    tableName: effectiveTableName,
    fromIndex: colIndex,
    toIndex: colIndex,
    startY: event.clientY,
    deltaY: 0,
    rowHeight,
    colCount: table.columns.length,
    isDragging: false,
    isSettling: false,
  };

  window.addEventListener("pointermove", onColumnDragMove);
  window.addEventListener("pointerup", onColumnDragEnd);
  window.addEventListener("pointercancel", onColumnDragCancel);
  window.addEventListener("keydown", onColumnDragKeydown);
};

const activeDragTableName = computed(() =>
  columnDrag.value?.isDragging ? columnDrag.value.tableName : null
);

const isTableDraggingColumns = (table: Table) => {
  const dragTable = activeDragTableName.value;
  if (!dragTable) return false;
  return dragTable === (getTableNameValue(table) || table.name);
};

const isColumnRowDragging = (table: Table, colIndex: number) => {
  if (!isTableDraggingColumns(table)) return false;
  return columnDrag.value?.fromIndex === colIndex;
};

const isColumnRowSettling = (table: Table, colIndex: number) => {
  if (!isTableDraggingColumns(table)) return false;
  return !!(columnDrag.value?.isSettling && columnDrag.value.fromIndex === colIndex);
};

const isColumnRowDragSibling = (table: Table, colIndex: number) => {
  if (!isTableDraggingColumns(table)) return false;
  return columnDrag.value?.fromIndex !== colIndex;
};

const getColumnRowStyle = (table: Table, colIndex: number) => {
  if (!isTableDraggingColumns(table)) return undefined;
  const drag = columnDrag.value;
  if (!drag) return undefined;

  if (colIndex === drag.fromIndex) {
    return { transform: `translateY(${drag.deltaY}px)` };
  }
  if (drag.fromIndex < drag.toIndex && colIndex > drag.fromIndex && colIndex <= drag.toIndex) {
    return { transform: `translateY(${-drag.rowHeight}px)` };
  }
  if (drag.fromIndex > drag.toIndex && colIndex >= drag.toIndex && colIndex < drag.fromIndex) {
    return { transform: `translateY(${drag.rowHeight}px)` };
  }
  return { transform: "translateY(0px)" };
};

const handleRowMouseEnter = (table: Table, col: Column) => {
  if (activeDragTableName.value !== null) return;
  setHoveredColumn({
    tableName: table.name,
    columnName: col.name,
    isPk: !!col.isPk,
    isFk: !!col.isFk,
    refTable: col.refTable,
    isHovering: true,
  });
};

const handleRowMouseLeave = (table: Table, colIndex: number) => {
  if (activeDragTableName.value !== null) return;
  if (activeColKey.value !== getColKey(table, colIndex)) {
    setHoveredColumn(null);
  }
};

onBeforeUnmount(() => {
  clearSettleTimer();
  flushPendingTableRemoval();
  flushPendingColRemoval();
  containerHeightTimers.forEach((timer) => clearTimeout(timer));
  containerHeightTimers.clear();
  if (enteringColTimer !== null) clearTimeout(enteringColTimer);
  cleanupColumnDragListeners();
});

const searchQuery = ref("");
const expandedTables = ref<Set<string>>(new Set());
const scrollContainerRef = ref<HTMLElement | null>(null);

watch(searchQuery, (val) => {
  if (val === null || val === undefined) {
    searchQuery.value = "";
  }
});

const naturalCompare = (a: string, b: string) => {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
};

const tableList = computed<Table[]>(() => {
  const allTables = Object.values(props.tables || {}).filter((t): t is Table => !!t);
  let orderedTables: Table[];

  if (frozenTableOrderIds.value && frozenTableOrderIds.value.length > 0) {
    const mapByKey = new Map<string, Table>();
    for (const t of allTables) {
      mapByKey.set(getTableKey(t), t);
    }
    orderedTables = frozenTableOrderIds.value
      .map((id) => mapByKey.get(id))
      .filter((t): t is Table => !!t);

    const existingKeys = new Set(orderedTables.map((t) => getTableKey(t)));
    for (const t of allTables) {
      if (!existingKeys.has(getTableKey(t))) {
        orderedTables.push(t);
      }
    }
  } else {
    orderedTables = [...allTables].sort((a, b) => naturalCompare(a.name, b.name));
  }

  const query = (searchQuery.value || "").trim().toLowerCase();
  if (!query) {
    return orderedTables;
  }

  return orderedTables.filter((table) => {
    const matchTableName = table.name.toLowerCase().includes(query);
    const matchColumnName = table.columns.some((col) => col.name.toLowerCase().includes(query));
    return matchTableName || matchColumnName;
  });
});

const isInternalClick = ref(false);
const lastCenteredTableName = ref<string | null>(null);

const toggleExpandTable = (tableName: string) => {
  isInternalClick.value = true;
  if (expandedTables.value.has(tableName)) {
    expandedTables.value.delete(tableName);
    if (selectedTableNames.value.has(tableName)) {
      selectTable(tableName, true);
    }
  } else {
    lastCenteredTableName.value = tableName;
    expandedTables.value.add(tableName);
    if (!selectedTableNames.value.has(tableName)) {
      selectTable(tableName, true);
    }
  }
};

const handleFocusTable = (tableName: string) => {
  isInternalClick.value = true;
  lastCenteredTableName.value = tableName;
  if (!selectedTableNames.value.has(tableName)) {
    selectTable(tableName, true);
  }
  emit("focusTable", tableName);
};

const isTableExpanded = (tableName: string) => expandedTables.value.has(tableName);

const isBatchExpanding = ref(false);

const scrollToCard = (tableName: string) => {
  const performScroll = () => {
    const cardEl = scrollContainerRef.value?.querySelector(
      `[data-table-name="${CSS.escape(tableName)}"]`
    ) as HTMLElement | null;
    const container = scrollContainerRef.value;
    if (!cardEl || !container) return;

    const names = tableList.value.map((t) => t.name);
    const idx = names.indexOf(tableName);
    const isNearEnd = idx !== -1 && idx >= names.length - 2;

    if (isNearEnd) {
      container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
      return;
    }

    cardEl.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  performScroll();
  setTimeout(performScroll, 180);
  setTimeout(performScroll, 340);
};

watch(
  [() => Array.from(selectedTableNames.value), () => Object.keys(props.tables || {}).length],
  async ([selectedList], [prevList = []]) => {
    const currentSet = new Set(selectedList);
    for (const prev of prevList) {
      if (!currentSet.has(prev)) {
        expandedTables.value.delete(prev);
      }
    }

    if (selectedList.length === 0) return;

    // Se o usuário estiver no meio da renomeação de uma tabela, mantém os acordeões abertos e não dispara auto-scroll
    if (isRenamingTable.value || activeInputKey.value !== null) {
      for (const name of selectedList) {
        if (props.tables[name]) {
          expandedTables.value.add(name);
        }
      }
      return;
    }

    // Se mais de 2 tabelas forem selecionadas simultaneamente,
    // desativa a animação temporariamente para expansão instantânea e sem lag
    const isMulti = selectedList.length > 2;
    if (isMulti) {
      isBatchExpanding.value = true;
    }

    // Abre todas as tabelas atualmente selecionadas no canvas
    for (const name of selectedList) {
      if (props.tables[name]) {
        expandedTables.value.add(name);
      }
    }

    // Rola até a tabela recém-selecionada pelo canvas apenas quando houve nova seleção externa
    const prevSet = new Set(prevList);
    const newlySelected = selectedList.filter((name) => !prevSet.has(name));
    const latestSelected = newlySelected[newlySelected.length - 1];
    if (latestSelected && props.tables[latestSelected]) {
      const names = tableList.value.map(t => t.name);
      const newIdx = names.indexOf(latestSelected);
      const isNearEnd = newIdx !== -1 && newIdx >= names.length - 2;

      if (!isInternalClick.value) {
        let shouldScroll = true;
        if (lastCenteredTableName.value && !isNearEnd) {
          const prevIdx = names.indexOf(lastCenteredTableName.value);
          if (prevIdx !== -1 && newIdx !== -1 && Math.abs(newIdx - prevIdx) <= 3) {
            shouldScroll = false;
          }
        }

        if (shouldScroll) {
          lastCenteredTableName.value = latestSelected;
          await nextTick();
          scrollToCard(latestSelected);
        }
      } else {
        isInternalClick.value = false;
        if (isNearEnd) {
          await nextTick();
          scrollToCard(latestSelected);
        }
      }
    }

      if (isMulti) {
        await nextTick();
        requestAnimationFrame(() => {
          isBatchExpanding.value = false;
        });
      }
    }
  );
</script>

<template>
  <aside 
    class="modeling-panel" 
    :class="[
      isModelingDark ? 'panel-dark' : 'panel-light',
      { 'is-stamp-mode': isStampActive }
    ]"
    role="complementary"
    aria-label="Painel de modelagem ER"
  >
    <!-- Cabeçalho (56px alinhado à Toolbar) -->
    <header class="modeling-header">
      <div class="header-brand">
        <div class="brand-icon-wrap" aria-hidden="true">
          <svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <rect x="3.5" y="2.5" width="17" height="19" rx="2" stroke="currentColor" stroke-width="2" />
            <line x1="3.5" y1="7.5" x2="20.5" y2="7.5" stroke="currentColor" stroke-width="2" />
          </svg>
        </div>
        <span class="brand-title">Modelagem</span>
      </div>

      <nav class="header-actions" aria-label="Ações de modelagem">
        <!-- Integrar com IA -->
        <IconButton
          tooltip="Integrar com IA"
          :theme="isModelingDark ? 'dark' : 'light'"
          size="small"
          @click="isAiChatOpen = !isAiChatOpen"
        >
          <Bot :size="18" />
        </IconButton>

        <!-- Alternar Tema -->
        <IconButton
          :tooltip="isModelingDark ? 'Mudar para tema claro' : 'Mudar para tema escuro'"
          :theme="isModelingDark ? 'dark' : 'light'"
          size="small"
          @click="(e: MouseEvent) => toggleModelingTheme(e)"
        >
          <Sun v-if="isModelingDark" :size="18" />
          <Moon v-else :size="18" />
        </IconButton>

        <div class="header-divider" aria-hidden="true"></div>

        <!-- Recolher Painel -->
        <IconButton
          tooltip="Ocultar modelagem"
          :theme="isModelingDark ? 'dark' : 'light'"
          size="small"
          @click="emit('collapse')"
        >
          <ChevronRight :size="20" />
        </IconButton>
      </nav>
    </header>

    <!-- Barra de Ações Rápidas (Busca Vuetify + Botão Nova Tabela Vuetify) -->
    <div class="action-bar">
      <v-text-field
        v-model="searchQuery"
        placeholder="Buscar tabela ou coluna..."
        density="compact"
        variant="solo"
        flat
        hide-details
        single-line
        clearable
        rounded="lg"
        class="modeling-search-field"
        aria-label="Buscar tabela ou coluna"
        @click:clear="searchQuery = ''"
      >
        <template #prepend-inner>
          <Search :size="15" class="search-icon" aria-hidden="true" />
        </template>
        <template #clear="{ props: clearProps }">
          <button
            type="button"
            v-bind="clearProps"
            class="flex items-center justify-center text-[var(--panel-text-muted)] hover:text-[var(--panel-text)] cursor-pointer bg-transparent border-0 p-0.5"
            aria-label="Limpar busca"
          >
            <X :size="14" aria-hidden="true" />
          </button>
        </template>
      </v-text-field>

      <v-tooltip
        :text="hasDdlModifications ? DDL_LOCKED_TOOLTIP : 'Nova Tabela (T) Clique para carimbar no canvas'"
        :aria-label="hasDdlModifications ? DDL_LOCKED_TOOLTIP : 'Nova Tabela (T) Clique para carimbar no canvas'"
        location="bottom"
        :theme="isModelingDark ? 'dark' : 'light'"
      >
        <template #activator="{ props: tooltipProps }">
          <span v-bind="tooltipProps" class="create-table-btn-wrap">
            <v-btn 
              class="create-table-btn"
              :class="{ 'is-stamp-active': isStampActive }"
              :disabled="hasDdlModifications"
              variant="flat"
              size="small"
              rounded="lg"
              @click="toggleStampMode"
              aria-label="Nova Tabela (Atalho T)"
            >
              <template #prepend>
                <Plus :size="15" />
              </template>
              Nova Tabela
              <span class="shortcut-tag" aria-hidden="true">T</span>
            </v-btn>
          </span>
        </template>
      </v-tooltip>
    </div>

    <!-- Aviso quando o SQL contém ALTER/DROP TABLE -->
    <div v-if="hasDdlModifications" class="ddl-consolidate-banner">
      <span class="ddl-consolidate-text">
        Edição bloqueada por comandos ALTER ou DROP no SQL. Converta para CREATE TABLE para editar aqui.
      </span>
      <button
        v-ripple
        type="button"
        class="ddl-consolidate-btn"
        @click="consolidateSql"
      >
        Converter SQL
      </button>
    </div>

    <!-- Lista de Tabelas em Acordeão Limpo (Frameless) -->
    <div
      ref="scrollContainerRef"
      class="table-list-scroll"
      @mouseover="handlePanelTooltipOver"
      @mouseout="handlePanelTooltipOut"
      @pointerdown="hideSharedTooltip"
      @scroll.passive="hideSharedTooltip"
    >
      <div v-if="tableList.length === 0" class="empty-state">
        <div class="empty-icon-wrap" aria-hidden="true">
          <Database :size="28" />
        </div>
        <p class="empty-title">Nenhuma tabela encontrada</p>
        <p class="empty-subtitle">
          {{ searchQuery ? 'Nenhum resultado para a busca.' : 'Comece criando uma tabela ou colando SQL no editor.' }}
        </p>
        <button 
          v-if="!searchQuery"
          class="empty-action-btn"
          @click="emit('addTable')"
        >
          <Plus :size="14" />
          <span>Criar primeira tabela</span>
        </button>
      </div>

      <div
        v-else
        class="table-items-container"
        :class="{ 'is-ddl-locked': hasDdlModifications }"
        @click.capture="blockDdlLockedInteraction"
        @pointerdown.capture="blockDdlLockedInteraction"
        @focusin.capture="blockDdlLockedInteraction"
      >
        <div 
          v-for="(table, index) in tableList" 
          :key="table.uid || table.id || index"
          :data-table-name="table.name"
          class="table-accordion-card"
          :class="{ 
            'is-expanded': isTableExpanded(table.name),
            'is-selected': selectedTableNames.has(table.name),
            'is-error': !!getCardErrorMessage(table.name),
            'is-removing': removingTableKeys.has(getTableKey(table))
          }"
        >
          <!-- Cabeçalho do Card da Tabela -->
          <div 
            class="card-header"
            :data-tooltip="getCardErrorMessage(table.name) || undefined"
            @click="toggleExpandTable(table.name)"
            role="button"
            :aria-expanded="isTableExpanded(table.name)"
            tabindex="0"
            @keydown.enter="toggleExpandTable(table.name)"
            @keydown.space.prevent="toggleExpandTable(table.name)"
          >
            <div class="card-title-group">
              <span class="chevron-indicator" aria-hidden="true">
                <ChevronRight :size="15" class="chevron-icon" />
              </span>
              <TableProperties :size="14" class="table-entity-icon" aria-hidden="true" />

              <!-- Input Direto e Reativo em Tempo Real -->
              <span class="table-name-input-sizer" :data-value="getTableNameValue(table)">
                <input
                  :value="getTableNameValue(table)"
                  type="text"
                  class="table-name-input"
                  :class="{ 'is-table-error': isTableNameInError(table) }"
                  @click.stop
                  @pointerdown.stop
                  @mousedown.stop
                  @focus="handleTableNameFocus(table)"
                  @input="handleTableNameInput(table, $event)"
                  @blur="handleTableNameBlur(table)"
                  @keydown.space.prevent.stop
                  @keydown.enter.stop="(e) => (e.target as HTMLElement)?.blur()"
                  aria-label="Nome da tabela"
                />
              </span>
            </div>

            <div class="card-meta">
              <span class="column-count">{{ table.columns.length }} campos</span>
              <button
                type="button"
                class="focus-table-btn"
                data-tooltip="Centralizar no canvas"
                aria-label="Centralizar no canvas"
                @click.stop="handleFocusTable(table.name)"
              >
                <LocateFixed :size="13" />
              </button>
              <button
                type="button"
                class="delete-table-btn"
                data-tooltip="Excluir tabela"
                aria-label="Excluir tabela"
                @click.stop="handleRemoveTable(table)"
              >
                <Trash2 :size="13" />
              </button>
            </div>
          </div>

          <!-- Corpo Expansível (Lista de Colunas) -->
          <v-expand-transition 
            :disabled="isBatchExpanding"
          >
            <div v-if="isTableExpanded(table.name)" class="card-collapse-wrapper">
              <div class="card-body">
                <div class="columns-table-view" :class="{ 'is-committing-reorder': isCommittingReorder }">
                  <div 
                    v-for="(col, colIndex) in table.columns" 
                    :key="`${table.id || table.name}_col_${colIndex}`"
                    class="column-row"
                    :class="{
                      'is-pk-row': col.isPk && !col.isFk,
                      'is-fk-row': !col.isPk && col.isFk,
                      'is-pk-fk-row': col.isPk && col.isFk,
                      'is-active-hover': activeDragTableName === null && ((hoveredColumn?.tableName === table.name && hoveredColumn?.columnName === col.name) || activeColKey === getColKey(table, colIndex)),
                      'is-dragging': isColumnRowDragging(table, colIndex),
                      'is-settling': isColumnRowSettling(table, colIndex),
                      'is-drag-sibling': isColumnRowDragSibling(table, colIndex),
                      'is-removing': removingColKeys.has(getColKey(table, colIndex)),
                      'is-entering': enteringColKey === getColKey(table, colIndex)
                    }"
                    :style="getColumnRowStyle(table, colIndex)"
                    @mouseenter="handleRowMouseEnter(table, col)"
                    @mouseleave="handleRowMouseLeave(table, colIndex)"
                  >
                    <button
                      type="button"
                      class="column-drag-handle"
                      :class="{ 'is-hidden': table.columns.length <= 1 }"
                      :disabled="table.columns.length <= 1"
                      :tabindex="table.columns.length > 1 ? 0 : -1"
                      :aria-hidden="table.columns.length <= 1 ? 'true' : undefined"
                      :data-tooltip="table.columns.length > 1 ? 'Arrastar para reordenar' : undefined"
                      aria-label="Arrastar para reordenar coluna"
                      @pointerdown.stop="hideSharedTooltip(); startColumnDrag(table, colIndex, $event)"
                      @click.stop
                    >
                      <GripVertical :size="12" />
                    </button>
                    <div class="column-name-cell">
                      <span
                        class="column-name-input-sizer"
                        :class="{
                          'is-pk': col.isPk || col.isFk,
                          'is-fk': !col.isPk && col.isFk
                        }"
                        :data-value="getColNameValue(table, col, colIndex)"
                      >
                        <input
                          :value="getColNameValue(table, col, colIndex)"
                          type="text"
                          class="column-name-input"
                          :class="{ 'is-col-error': isColInError(table, col) }"
                          @click.stop
                          @pointerdown.stop
                          @mousedown.stop
                          @focus="handleColumnFocus(table, col, colIndex)"
                          @input="handleColumnNameInput(table, col, colIndex, $event)"
                          @blur="handleColumnBlur(table, col, colIndex)"
                          @keydown.space.prevent.stop
                          @keydown.enter.stop="(e) => (e.target as HTMLElement)?.blur()"
                          aria-label="Nome da coluna"
                        />
                      </span>
                    </div>

                    <div class="column-type-cell">
                      <span
                        class="column-type-input-sizer"
                        :class="{
                          'is-pk': col.isPk || col.isFk,
                          'is-fk': !col.isPk && col.isFk
                        }"
                        :data-value="getColTypeValue(table, col, colIndex)"
                        @click.stop
                        @pointerdown.stop
                        @mousedown.stop
                      >
                        <input
                          :value="getColTypeValue(table, col, colIndex)"
                          type="text"
                          class="column-type-input"
                          :class="{ 'is-col-error': isColTypeInError(table, col) }"
                          @click="openSharedTypeAutocomplete(table, col, colIndex, $event)"
                          @focus="handleColumnFocus(table, col, colIndex); openSharedTypeAutocomplete(table, col, colIndex, $event)"
                          @input="handleColumnTypeInput(table, col, colIndex, $event); openSharedTypeAutocomplete(table, col, colIndex, $event)"
                          @blur="handleColumnBlur(table, col, colIndex); closeSharedTypeAutocomplete()"
                          @keydown="handleSharedTypeKeydown"
                          aria-label="Tipo da coluna"
                        />
                      </span>
                    </div>

                    <div class="column-flags-cell">
                      <button
                        type="button"
                        class="flag-toggle-btn is-pk-btn"
                        :class="{ 'is-active': col.isPk }"
                        data-tooltip="Primary Key"
                        @click.stop="toggleColumnConstraint(getTableNameValue(table) || table.name, getColNameValue(table, col, colIndex), 'PRIMARY KEY', !col.isPk)"
                      >PK</button>

                      <button
                        type="button"
                        class="flag-toggle-btn is-uq-btn"
                        :class="{ 'is-active': col.unique }"
                        data-tooltip="Unique"
                        @click.stop="toggleColumnConstraint(getTableNameValue(table) || table.name, getColNameValue(table, col, colIndex), 'UNIQUE', !col.unique)"
                      >UQ</button>

                      <button
                        type="button"
                        class="flag-toggle-btn is-nn-btn"
                        :class="{ 'is-active': !col.nullable }"
                        data-tooltip="Not Null"
                        @click.stop="toggleColumnConstraint(getTableNameValue(table) || table.name, getColNameValue(table, col, colIndex), 'NOT NULL', col.nullable)"
                      >NN</button>
                    </div>

                    <button
                      type="button"
                      class="delete-column-btn"
                      data-tooltip="Excluir coluna"
                      aria-label="Excluir coluna"
                      @click.stop="handleRemoveColumn(table, col, colIndex)"
                    >
                      <X :size="13" />
                    </button>
                  </div>
                </div>

                <!-- Linha de Adicionar Coluna -->
                <button 
                  v-ripple
                  type="button"
                  class="add-column-row-btn"
                  aria-label="Adicionar coluna nesta tabela"
                  @click.stop="handleAddColumn(table)"
                >
                  <Plus :size="13" />
                  <span>Adicionar coluna</span>
                </button>
              </div>
            </div>
          </v-expand-transition>
        </div>
      </div>
      <!-- Tooltip e Autocomplete compartilhados (1 única instância para todo o painel) -->
      <v-tooltip
        v-if="sharedTooltip.target"
        :key="sharedTooltip.key"
        :model-value="sharedTooltip.open"
        :activator="sharedTooltip.target"
        :text="sharedTooltip.text"
        location="top"
        :theme="isModelingDark ? 'dark' : 'light'"
        :open-on-hover="false"
      />
      <ColumnTypeAutocomplete
        ref="sharedTypeAutocompleteRef"
        :model-value="activeTypeAutocompleteValue"
        :dialect="diagramStore.sqlDialect"
        :theme="isModelingDark ? 'dark' : 'light'"
        :activator="activeTypeAutocomplete?.activator ?? null"
        @select="handleSharedTypeSelect"
      />
    </div>

    <AiChatPanel v-if="isAiChatOpen" @close="isAiChatOpen = false" />
  </aside>
</template>

<style scoped>
.modeling-panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  overflow: hidden;
  background-color: var(--panel-bg);
  color: var(--panel-text);
  user-select: none;
  -webkit-user-select: none;
  transition: background-color 0.2s ease, color 0.2s ease;
}

/*  */.modeling-panel.is-stamp-mode {
  cursor: crosshair;
}

.modeling-panel.is-stamp-mode button,
.modeling-panel.is-stamp-mode [role="button"],
.modeling-panel.is-stamp-mode .v-btn,
.modeling-panel.is-stamp-mode .action-btn,
.modeling-panel.is-stamp-mode .card-header,
.modeling-panel.is-stamp-mode .column-row,
.modeling-panel.is-stamp-mode .add-column-row-btn {
  cursor: pointer;
}

.modeling-panel.is-stamp-mode input,
.modeling-panel.is-stamp-mode .v-field__input {
  cursor: text;
}

/* Temas com contraste editorial refinado */
.modeling-panel.panel-dark {
  --panel-bg: #1C1C1C;
  --panel-surface: #242424;
  --panel-surface-elevated: #2C2C2C;
  --panel-card-header: #255399;
  --panel-border: rgba(255, 255, 255, 0.08);
  --panel-text: #F0F0F0;
  --panel-text-muted: #9AA0A6;
  --panel-hover: #2A2A2A;
  --panel-input-bg: #151515;
  --column-hover-bg: #3D3D3D;
  --btn-neutral-bg: #2C2C2C;
  --btn-neutral-hover: #363636;
  --btn-neutral-text: #F0F0F0;
  --scrollbar-thumb: rgba(255, 255, 255, 0.22);
  --scrollbar-thumb-hover: rgba(255, 255, 255, 0.38);
}

.modeling-panel.panel-light {
  --panel-bg: #FFFFFF;
  --panel-surface: #F8F9FA;
  --panel-surface-elevated: #EEF0F2;
  --panel-card-header: #192747;
  --panel-border: rgba(0, 0, 0, 0.08);
  --panel-text: #1F1F1F;
  --panel-text-muted: #5E6368;
  --panel-hover: #F1F3F4;
  --panel-input-bg: #F1F3F4;
  --column-hover-bg: #E5E7EB;
  --btn-neutral-bg: #EAECEF;
  --btn-neutral-hover: #DFE2E6;
  --btn-neutral-text: #1F1F1F;
  --scrollbar-thumb: rgba(0, 0, 0, 0.22);
  --scrollbar-thumb-hover: rgba(0, 0, 0, 0.38);
}

.modeling-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 56px;
  min-height: 56px;
  padding: 0 16px;
  border-bottom: 1px solid var(--panel-border);
  flex-shrink: 0;
  box-sizing: border-box;
}

.header-brand {
  display: flex;
  align-items: center;
  gap: 10px;
}

.brand-icon-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--clr-primary);
}

.brand-title {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.action-btn {
  border-radius: 8px !important;
  transition: all 0.2s ease;
}

.panel-dark .action-btn {
  color: #9AA0A6 !important;
}

.panel-dark .action-btn:hover {
  background-color: rgba(26, 186, 156, 0.15) !important;
  color: #1ABA9C !important;
}

.panel-light .action-btn {
  color: #5E6368 !important;
}

.panel-light .action-btn:hover {
  background-color: rgba(26, 186, 156, 0.12) !important;
  color: #1ABA9C !important;
}

.header-divider {
  width: 1px;
  height: 20px;
  margin: 0 4px;
}

.panel-dark .header-divider {
  background-color: rgba(255, 255, 255, 0.08);
}

.panel-light .header-divider {
  background-color: rgba(0, 0, 0, 0.08);
}

/* Barra de Ações Rápidas */
.action-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--panel-border);
  flex-shrink: 0;
}

.modeling-search-field {
  flex: 1;
}

.modeling-search-field :deep(.v-field) {
  border-radius: 8px !important;
  background-color: var(--panel-input-bg) !important;
  color: var(--panel-text) !important;
  font-size: 12.5px !important;
  box-shadow: none !important;
  border: none !important;
  min-height: 34px !important;
  height: 34px !important;
  padding-inline-start: 10px !important;
  padding-inline-end: 6px !important;
  transition: all 0.2s ease !important;
}

.modeling-search-field :deep(.v-field__outline) {
  display: none !important;
}

.modeling-search-field :deep(.v-field__input) {
  padding-top: 0 !important;
  padding-bottom: 0 !important;
  min-height: 34px !important;
  height: 34px !important;
  font-size: 12.5px !important;
  color: var(--panel-text) !important;
}

.modeling-search-field :deep(input) {
  outline: none !important;
  box-shadow: none !important;
  border: none !important;
}

.modeling-search-field :deep(input:focus),
.modeling-search-field :deep(input:focus-visible),
.modeling-search-field :deep(.v-field__input:focus),
.modeling-search-field :deep(.v-field__input:focus-visible) {
  outline: none !important;
  outline-offset: 0 !important;
  box-shadow: none !important;
  border: none !important;
}

.modeling-search-field :deep(.v-field__input)::placeholder {
  color: var(--panel-text-muted) !important;
  opacity: 1 !important;
}

.modeling-search-field :deep(.v-field--focused) {
  box-shadow: 0 0 0 1.5px var(--clr-primary) !important;
}

.modeling-search-field :deep(.v-field__clearable) {
  cursor: pointer !important;
  opacity: 0.7;
  transition: opacity 0.15s ease;
}

.modeling-search-field :deep(.v-field__clearable:hover) {
  opacity: 1;
}

.modeling-search-field :deep(.v-field__clearable .v-icon) {
  cursor: pointer !important;
}

.search-icon {
  color: var(--panel-text-muted);
  margin-right: 4px;
}

.create-table-btn {
  height: 34px !important;
  padding: 0 12px !important;
  font-size: 12.5px !important;
  font-weight: 500 !important;
  letter-spacing: normal !important;
  text-transform: none !important;
  background-color: var(--btn-neutral-bg) !important;
  border: none !important;
  color: var(--btn-neutral-text) !important;
  box-shadow: none !important;
  outline: none !important;
  outline-offset: 0 !important;
  flex-shrink: 0;
  transition: background-color 0.15s ease, color 0.15s ease !important;
  display: inline-flex !important;
  align-items: center !important;
}

.create-table-btn:hover {
  background-color: var(--btn-neutral-hover) !important;
  border: none !important;
  color: var(--btn-neutral-text) !important;
  box-shadow: none !important;
  outline: none !important;
  outline-offset: 0 !important;
}

.create-table-btn:focus,
.create-table-btn:focus-visible,
.create-table-btn:active,
.create-table-btn.v-btn--active {
  outline: none !important;
  outline-offset: 0 !important;
  border: none !important;
  box-shadow: none !important;
}

.create-table-btn :deep(.v-btn__overlay) {
  display: none !important;
}

.create-table-btn.is-stamp-active {
  background-color: var(--clr-primary) !important;
  border: none !important;
  color: #0F0F0F !important;
  font-weight: 500 !important;
  box-shadow: none !important;
  outline: none !important;
  outline-offset: 0 !important;
}

.create-table-btn.is-stamp-active:hover {
  background-color: var(--clr-primary-hover) !important;
  border: none !important;
  color: #0F0F0F !important;
  box-shadow: none !important;
  outline: none !important;
  outline-offset: 0 !important;
}

.shortcut-tag {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: inherit;
  font-size: 10px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 4px;
  background-color: rgba(140, 145, 155, 0.2);
  color: var(--panel-text-muted);
  margin-left: 6px;
  line-height: 1.2;
  transition: all 0.2s ease;
}

.create-table-btn.is-stamp-active .shortcut-tag {
  background-color: rgba(0, 0, 0, 0.18);
  color: #0F0F0F;
}

/* Scroll da Lista */
.table-list-scroll {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-gutter: stable;
  padding: 12px 14px;
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar-thumb) transparent;
}

.table-list-scroll::-webkit-scrollbar {
  width: 6px;
}

.table-list-scroll::-webkit-scrollbar-button {
  display: none;
  width: 0;
  height: 0;
}

.table-list-scroll::-webkit-scrollbar-track {
  background: transparent;
}

.table-list-scroll::-webkit-scrollbar-thumb {
  background-color: var(--scrollbar-thumb);
  border-radius: 6px;
}

.table-list-scroll::-webkit-scrollbar-thumb:hover {
  background-color: var(--scrollbar-thumb-hover);
}

/* Empty State */
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 48px 16px;
}

.empty-icon-wrap {
  width: 52px;
  height: 52px;
  border-radius: 12px;
  background-color: var(--panel-surface);
  color: var(--panel-text-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 14px;
}

.empty-title {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 6px;
}

.empty-subtitle {
  font-size: 12px;
  color: var(--panel-text-muted);
  line-height: 1.5;
  max-width: 240px;
  margin-bottom: 16px;
}

.empty-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border-radius: 8px;
  background-color: var(--panel-surface);
  border: 1px solid var(--panel-border);
  color: var(--clr-primary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s ease;
}

.empty-action-btn:hover {
  background-color: var(--panel-hover);
}

/* Cards do Acordeão Frameless */
.table-items-container {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.table-accordion-card {
  border-radius: 10px;
  background-color: var(--panel-surface);
  max-height: 1200px;
  transition: box-shadow 0.2s ease, opacity 0.18s ease, transform 0.18s cubic-bezier(0.2, 0, 0, 1), max-height 0.18s cubic-bezier(0.2, 0, 0, 1), margin 0.18s ease;
  overflow: hidden;
  contain: paint;
  content-visibility: auto;
  contain-intrinsic-size: auto 42px;
}

.table-accordion-card.is-removing {
  opacity: 0;
  transform: translateX(-8px);
  max-height: 0;
  margin-top: -6px;
  pointer-events: none;
}

.table-accordion-card.is-error {
  box-shadow: 0 0 0 1.5px #ef4444;
}

.table-accordion-card.is-error .table-entity-icon {
  color: #ef4444 !important;
  opacity: 1 !important;
}

.table-accordion-card.is-error.is-expanded .card-header,
.table-accordion-card.is-error .card-header:hover {
  background-color: #ef4444;
  color: #ffffff;
}

.table-accordion-card.is-error.is-expanded .table-entity-icon,
.table-accordion-card.is-error .card-header:hover .table-entity-icon {
  color: #ffffff !important;
  opacity: 0.9 !important;
}

.table-accordion-card .table-name-input.is-table-error {
  color: #ef4444;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  cursor: pointer;
  transition: background-color 0.18s ease, color 0.18s ease;
}

.card-header:hover,
.table-accordion-card.is-expanded .card-header {
  background-color: var(--panel-card-header);
  color: #ffffff;
}

.card-header:hover .chevron-indicator,
.card-header:hover .table-entity-icon,
.card-header:hover .column-count,
.card-header:hover .focus-table-btn,
.card-header:hover .delete-table-btn,
.table-accordion-card.is-expanded .chevron-indicator,
.table-accordion-card.is-expanded .table-entity-icon,
.table-accordion-card.is-expanded .column-count,
.table-accordion-card.is-expanded .focus-table-btn,
.table-accordion-card.is-expanded .delete-table-btn {
  color: #ffffff !important;
  opacity: 0.85;
}

.card-header:hover .table-name-input,
.table-accordion-card.is-expanded .table-name-input {
  color: #ffffff;
}

.card-header:hover .table-name-input-sizer,
.table-accordion-card.is-expanded .table-name-input-sizer {
  border-bottom-color: rgba(255, 255, 255, 0.3);
}

.card-header:hover .table-name-input-sizer:hover,
.table-accordion-card.is-expanded .table-name-input-sizer:hover {
  background-color: rgba(255, 255, 255, 0.12);
  border-bottom-color: rgba(255, 255, 255, 0.6);
}

.card-header:hover .table-name-input-sizer:focus-within,
.table-accordion-card.is-expanded .table-name-input-sizer:focus-within {
  background-color: rgba(255, 255, 255, 0.15);
  border-bottom: 1.5px solid #ffffff !important;
}

.card-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
  overflow: hidden;
  line-height: 1;
  margin-right: 12px;
}

.chevron-indicator {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--panel-text-muted);
  transition: transform 0.25s cubic-bezier(0.2, 0, 0, 1);
  line-height: 1;
}

.table-accordion-card.is-expanded .chevron-indicator {
  transform: rotate(90deg);
}

.table-entity-icon {
  color: var(--panel-text-muted);
  opacity: 0.7;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.2s ease, color 0.2s ease;
}

.table-accordion-card:hover .table-entity-icon,
.table-accordion-card.is-selected .table-entity-icon {
  opacity: 1;
}

.table-accordion-card.is-expanded .table-entity-icon {
  color: var(--clr-primary);
  opacity: 1;
}

.table-name-input-sizer {
  position: relative;
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
  max-width: 100%;
  border-radius: 2px 2px 0 0;
  background-color: transparent;
  border-bottom: 1.5px solid rgba(0, 0, 0, 0.14);
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.panel-dark .table-name-input-sizer {
  border-bottom-color: rgba(255, 255, 255, 0.16);
}

.table-name-input-sizer:hover {
  background-color: rgba(0, 0, 0, 0.05);
  border-bottom-color: rgba(0, 0, 0, 0.35);
}

.panel-dark .table-name-input-sizer:hover {
  background-color: rgba(255, 255, 255, 0.08);
  border-bottom-color: rgba(255, 255, 255, 0.4);
}

.table-name-input-sizer:focus-within {
  background-color: rgba(0, 0, 0, 0.05);
  border-bottom: 1px solid rgba(0, 0, 0, 0.7) !important;
}

.panel-dark .table-name-input-sizer:focus-within {
  background-color: rgba(255, 255, 255, 0.08);
  border-bottom: 1.5px solid var(--clr-primary, #1aba9c) !important;
}

.table-name-input-sizer::after,
.table-name-input {
  font-size: 13px;
  font-weight: 600;
  letter-spacing: -0.01em;
  font-family: inherit;
  line-height: 1.2;
  padding: 2px 3px;
  box-sizing: border-box;
  white-space: pre;
}

.table-name-input-sizer::after {
  content: attr(data-value) "\200B";
  visibility: hidden;
  pointer-events: none;
  overflow: hidden;
}

.table-name-input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  color: var(--panel-text);
  border: none;
  outline: none;
  box-shadow: none;
  border-radius: 4px;
  text-align: left;
  background-color: transparent;
  cursor: text;
}

.card-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.column-count {
  font-size: 11.5px;
  color: var(--panel-text-muted);
}

/* Wrapper do Colapso (Zero padding/border para transição fluida a 0px) */
.card-collapse-wrapper {
  overflow: hidden;
  will-change: height;
}

/* Corpo do Card (Colunas) */
.card-body {
  padding: 0 0 8px 0;
  border-top: 1px solid var(--panel-border);
}

.columns-table-view {
  display: flex;
  flex-direction: column;
  gap: 0;
  margin-top: 0;
}

.columns-table-view.is-committing-reorder *:not(.column-drag-handle.is-hidden) {
  transition: none !important;
}

.column-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 12px 6px 6px;
  border-radius: 0;
  font-size: 12px;
  gap: 6px;
  transition: background-color 0.15s ease, color 0.15s ease;
  cursor: default;
}

.column-row.is-removing {
  opacity: 0;
  transform: translateX(-8px);
  transition: opacity 0.12s ease, transform 0.12s cubic-bezier(0.2, 0, 0, 1);
  pointer-events: none;
}

.column-row.is-entering {
  animation: columnRowEnter 0.18s cubic-bezier(0.2, 0, 0, 1);
}

@keyframes columnRowEnter {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.column-row.is-dragging {
  position: relative;
  z-index: 10;
  background-color: var(--panel-surface) !important;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.16);
  border-radius: 6px;
  transition: box-shadow 0.15s ease;
}

.panel-dark .column-row.is-dragging {
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.45);
}

.column-row.is-dragging.is-settling,
.panel-dark .column-row.is-dragging.is-settling {
  box-shadow: 0 0 0 rgba(0, 0, 0, 0);
  transition: transform 0.16s cubic-bezier(0.2, 0, 0, 1), box-shadow 0.16s ease;
}

.column-row.is-drag-sibling {
  transition: transform 0.18s cubic-bezier(0.2, 0, 0, 1);
}

.column-drag-handle {
  position: relative;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--panel-text-muted);
  opacity: 0.35;
  flex-shrink: 0;
  cursor: grab;
  touch-action: none;
  transition: opacity 0.15s ease, color 0.15s ease, background-color 0.15s ease, transform 0.1s ease;
}

.column-drag-handle.is-hidden {
  opacity: 0 !important;
  transform: scale(0.7);
  pointer-events: none;
}

.column-row:hover .column-drag-handle {
  opacity: 0.65;
}

.column-drag-handle:hover {
  opacity: 1 !important;
  color: var(--panel-text);
  background-color: rgba(0, 0, 0, 0.06);
}

.panel-dark .column-drag-handle:hover {
  background-color: rgba(255, 255, 255, 0.08);
}

.column-drag-handle:active {
  transform: scale(0.9);
  cursor: grabbing;
}

.column-row.is-dragging .column-drag-handle {
  opacity: 1 !important;
  color: var(--panel-text);
  cursor: grabbing;
}

.column-flags-cell {
  display: flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}

.flag-toggle-btn {
  position: relative;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 18px;
  padding: 0 4px;
  border-radius: 4px;
  border: 1px solid rgba(0, 0, 0, 0.12);
  background: rgba(0, 0, 0, 0.02);
  color: var(--panel-text-muted);
  font-family: 'JetBrains Mono', 'Fira Code', monospace;
  font-size: 9px;
  font-weight: 600;
  cursor: pointer;
  opacity: 0.4;
  transition: opacity 0.14s ease, background-color 0.14s ease, color 0.14s ease, border-color 0.14s ease, transform 0.1s ease;
}

.panel-dark .flag-toggle-btn {
  border-color: rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.04);
}

.column-row:hover .flag-toggle-btn {
  opacity: 0.75;
}

.flag-toggle-btn:hover {
  opacity: 1 !important;
}

.flag-toggle-btn:active {
  transform: scale(0.92);
}

.flag-toggle-btn.is-active {
  opacity: 1 !important;
  color: #ffffff !important;
  border-color: transparent !important;
}

.flag-toggle-btn.is-pk-btn.is-active {
  background-color: #1abc9c;
}

.flag-toggle-btn.is-uq-btn.is-active {
  background-color: #8b5cf6;
}

.flag-toggle-btn.is-nn-btn.is-active {
  background-color: #f59e0b;
}

.panel-dark .flag-toggle-btn.is-uq-btn.is-active {
  background-color: #7c3aed;
}

.panel-dark .flag-toggle-btn.is-nn-btn.is-active {
  background-color: #d97706;
}

.column-row:hover {
  background-color: var(--column-hover-bg);
}

.column-name-cell {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}

.column-type-cell {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  min-width: 90px;
  max-width: 120px;
  flex: 0 0 auto;
}

.column-row:hover,
.column-row.is-active-hover {
  background-color: var(--column-hover-bg);
}

.panel-light .column-row.is-pk-row:hover,
.panel-light .column-row.is-pk-row.is-active-hover,
.panel-light .column-row.is-pk-fk-row:hover,
.panel-light .column-row.is-pk-fk-row.is-active-hover {
  background-color: rgba(26, 186, 156, 0.12);
}

.panel-dark .column-row.is-pk-row:hover,
.panel-dark .column-row.is-pk-row.is-active-hover,
.panel-dark .column-row.is-pk-fk-row:hover,
.panel-dark .column-row.is-pk-fk-row.is-active-hover {
  background-color: rgba(26, 186, 156, 0.18);
}

.panel-light .column-row.is-fk-row:hover,
.panel-light .column-row.is-fk-row.is-active-hover {
  background-color: rgba(52, 152, 219, 0.12);
}

.panel-dark .column-row.is-fk-row:hover,
.panel-dark .column-row.is-fk-row.is-active-hover {
  background-color: rgba(52, 152, 219, 0.18);
}

.column-name-input-sizer {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  border-radius: 2px 2px 0 0;
  background-color: transparent;
  border-bottom: 1.5px solid rgba(0, 0, 0, 0.14);
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.column-type-input-sizer {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  border-radius: 2px 2px 0 0;
  background-color: transparent;
  border-bottom: 1.5px solid rgba(0, 0, 0, 0.14);
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.panel-dark .column-name-input-sizer,
.panel-dark .column-type-input-sizer {
  border-bottom-color: rgba(255, 255, 255, 0.16);
}

.column-name-input-sizer:hover,
.column-type-input-sizer:hover {
  background-color: rgba(255, 255, 255, 0.10);
  border-bottom-color: rgba(255, 255, 255, 0.35);
}

.panel-light .column-name-input-sizer:hover,
.panel-light .column-type-input-sizer:hover {
  background-color: rgba(0, 0, 0, 0.05);
  border-bottom-color: rgba(0, 0, 0, 0.32);
}

.column-name-input-sizer:focus-within,
.column-type-input-sizer:focus-within {
  border-bottom-color: rgba(0, 0, 0, 0.7) !important;
}

.panel-dark .column-name-input-sizer:focus-within,
.panel-dark .column-type-input-sizer:focus-within {
  border-bottom-color: rgba(255, 255, 255, 0.85) !important;
}

.column-name-input-sizer.is-pk,
.column-type-input-sizer.is-pk {
  border-bottom-color: rgba(26, 186, 156, 0.35);
}

.column-name-input-sizer.is-pk:hover,
.column-name-input-sizer.is-pk:focus-within,
.column-type-input-sizer.is-pk:hover,
.column-type-input-sizer.is-pk:focus-within {
  background-color: rgba(26, 186, 156, 0.15) !important;
  border-bottom-color: #1aba9c !important;
}

.column-name-input-sizer.is-fk,
.column-type-input-sizer.is-fk {
  border-bottom-color: rgba(52, 152, 219, 0.35);
}

.column-name-input-sizer.is-fk:hover,
.column-name-input-sizer.is-fk:focus-within,
.column-type-input-sizer.is-fk:hover,
.column-type-input-sizer.is-fk:focus-within {
  background-color: rgba(52, 152, 219, 0.15) !important;
  border-bottom-color: #3498db !important;
}

.column-name-input-sizer::after,
.column-name-input {
  font-size: 12px;
  font-weight: 500;
  letter-spacing: -0.01em;
  font-family: inherit;
  line-height: 15px;
  padding: 1px 3px;
  box-sizing: border-box;
  white-space: pre;
}

.column-name-input-sizer::after,
.column-type-input-sizer::after {
  content: attr(data-value) "\200B";
  visibility: hidden;
  pointer-events: none;
  overflow: hidden;
}

.column-name-input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  color: var(--panel-text);
  border: none;
  outline: none;
  box-shadow: none;
  border-radius: 4px;
  text-align: left;
  background-color: transparent;
  cursor: text;
}

.column-name-input.is-col-error,
.column-type-input.is-col-error {
  color: #f87171 !important;
}

.column-type-input-sizer::after,
.column-type-input {
  font-family: "JetBrains Mono", "Fira Code", monospace;
  font-size: 11px;
  line-height: 15px;
  padding: 1px 3px;
  box-sizing: border-box;
  white-space: pre;
}

.column-type-input-sizer:not(:focus-within)::after,
.column-type-input:not(:focus) {
  text-transform: uppercase;
}

.column-type-input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  color: var(--panel-text-muted);
  border: none;
  outline: none;
  box-shadow: none;
  border-radius: 4px;
  text-align: right;
  background-color: transparent;
  cursor: text;
}

.add-column-row-btn {
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  gap: 6px;
  width: calc(100% - 24px);
  padding: 7px 10px;
  margin: 6px 12px 0 12px;
  border-radius: 6px;
  border: 1px dashed var(--panel-border);
  background: transparent;
  color: var(--panel-text-muted);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: border-color 0.2s ease, color 0.2s ease, background-color 0.2s ease, transform 0.1s ease;
  box-sizing: border-box;
}

.add-column-row-btn:hover {
  border-color: var(--clr-primary);
  color: var(--clr-primary);
  background-color: rgba(26, 186, 156, 0.06);
}

.add-column-row-btn:active {
  transform: scale(0.985);
  background-color: rgba(26, 186, 156, 0.12);
}

.focus-table-btn,
.delete-table-btn,
.delete-column-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 4px;
  border: none;
  background: transparent;
  color: var(--panel-text-muted);
  cursor: pointer;
  opacity: 0;
  transition: all 0.15s ease;
  flex-shrink: 0;
}

.card-header:hover .focus-table-btn,
.table-accordion-card.is-expanded .focus-table-btn,
.card-header:hover .delete-table-btn,
.table-accordion-card.is-expanded .delete-table-btn,
.column-row:hover .delete-column-btn {
  opacity: 0.65;
}

.focus-table-btn:hover,
.delete-table-btn:hover {
  opacity: 1 !important;
  color: #ffffff !important;
  background-color: rgba(255, 255, 255, 0.14) !important;
}

.delete-column-btn:hover {
  opacity: 1 !important;
  color: var(--panel-text) !important;
  background-color: rgba(0, 0, 0, 0.08) !important;
}

.panel-dark .delete-column-btn:hover {
  background-color: rgba(255, 255, 255, 0.1) !important;
}

.ddl-consolidate-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 14px;
  background-color: rgba(37, 83, 153, 0.06);
  border-bottom: 1px solid var(--panel-border);
  font-size: 11px;
  color: var(--panel-text);
}

.panel-dark .ddl-consolidate-banner {
  background-color: rgba(79, 172, 254, 0.08);
}

.ddl-consolidate-text {
  line-height: 1.35;
  color: var(--panel-text-muted);
}

.ddl-consolidate-btn {
  position: relative;
  overflow: hidden;
  flex-shrink: 0;
  height: 26px;
  padding: 0 10px;
  border: none;
  border-radius: 6px;
  background-color: #255399;
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.15s ease, transform 0.1s ease;
}

.ddl-consolidate-btn:hover {
  background-color: #1e447f;
}

.ddl-consolidate-btn:active {
  transform: scale(0.96);
}

/* Bloqueia ações de edição na modelagem enquanto houver ALTER/DROP no SQL, mantendo hover para tooltip */
.table-items-container.is-ddl-locked .table-name-input,
.table-items-container.is-ddl-locked .column-name-input,
.table-items-container.is-ddl-locked .column-type-input,
.table-items-container.is-ddl-locked .column-drag-handle,
.table-items-container.is-ddl-locked .flag-toggle-btn,
.table-items-container.is-ddl-locked .delete-table-btn,
.table-items-container.is-ddl-locked .delete-column-btn,
.table-items-container.is-ddl-locked .add-column-row-btn {
  cursor: not-allowed !important;
  opacity: 0.45;
}
</style>

