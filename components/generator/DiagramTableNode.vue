<script setup lang="ts">
import { ref, watch, computed, onMounted } from "vue";
import { Key, Link } from "lucide-vue-next";
import type { Table, Column } from "@/domain/models/databaseSchema";
import { sanitizeInlineInput, restoreCursorPosition, collapseSelectionAtClick } from "@/utils/inlineInputHelper";

const props = withDefaults(
  defineProps<{
    table: Table;
    displayName?: string;
    errorMessage?: string | null;
    x: number;
    y: number;
    isSelected: boolean;
    isDragging?: boolean;
    isPanMode: boolean;
    headerHeight: number;
    rowHeight: number;
    tableWidth: number;
    tableHeight: number;
    selectedTablesCount: number;
    highlightedColumns: Set<string>;
    draftColumns?: Record<string, string>;
    draftColumnTypes?: Record<string, string>;
    detailLevel?: 'full' | 'simplified';
    isConnecting?: boolean;
    readOnly?: boolean;
  }>(),
  {
    detailLevel: 'full',
    isConnecting: false,
    isDragging: false,
    readOnly: false,
  }
);

const emit = defineEmits<{
  (e: 'startDrag', event: PointerEvent | MouseEvent, tableName: string): void;
  (e: 'selectTable', tableName: string): void;
  (e: 'blockedEdit'): void;
  (e: 'rename', previousName: string, newName: string, originalName: string): void;
  (e: 'renameColumn', tableName: string, oldColName: string, newColName: string, originalColName?: string, targetColIndex?: number): void;
  (e: 'changeColumnType', tableName: string, colName: string, oldType: string, newType: string): void;
  (e: 'columnHover', data: {
    tableName?: string;
    columnName?: string;
    isHovering: boolean;
    isPk?: boolean;
    isFk?: boolean;
    refTable?: string | null;
  }): void;
  (e: 'openTypeAutocomplete', payload: {
    tableName: string;
    colName: string;
    currentType: string;
    activator: HTMLElement | null;
    onSelect: (selectedType: string) => void;
  }): void;
  (e: 'closeTypeAutocomplete'): void;
  (e: 'typeKeydown', event: KeyboardEvent): void;
  (e: 'startConnect', payload: {
    tableName: string;
    columnName: string;
    isPk: boolean;
    side: 'left' | 'right';
    x: number;
    y: number;
    event: PointerEvent;
  }): void;
  (e: 'hoverConnectTarget', payload: {
    tableName: string;
    columnName: string;
    isPk: boolean;
    leftX: number;
    rightX: number;
    y: number;
  } | null): void;
}>();

const isInheritanceColumn = (col: Column) => {
  return !!(props.table?.isInheritance && col.isPk && col.isFk);
};

const isTableTitleInError = computed(() => {
  return !!(props.errorMessage && props.displayName !== undefined && props.displayName !== props.table.name);
});

const isColumnHovered = (columnName: string) => {
  return props.highlightedColumns.has(`${props.table.name}.${columnName}`);
};

const isTableColumnHighlighted = (column: Column) => {
  if (props.selectedTablesCount <= 1) return false;
  return props.isSelected && (column.isPk || column.isFk);
};

const isEntering = ref(true);
onMounted(() => {
  setTimeout(() => {
    isEntering.value = false;
  }, 180);
});

const handleDragStart = (event: PointerEvent | MouseEvent) => {
  if (event.button === 0 || event.button === undefined) {
    emit('startDrag', event, props.table.name);
  }
};

const isEditing = ref(false);
const localInput = ref(props.displayName !== undefined ? props.displayName : props.table.name);

watch(
  () => [props.displayName, props.table.name],
  () => {
    if (!isEditing.value) {
      localInput.value = props.displayName !== undefined ? props.displayName : props.table.name;
    }
  }
);

const handleTitleInput = (event: Event) => {
  const target = event.target as HTMLInputElement;
  const previousSqlName = localInput.value;
  const cleanValue = sanitizeInlineInput(event);

  const newSqlName = cleanValue;
  localInput.value = newSqlName;

  if (previousSqlName !== newSqlName) {
    emit('rename', previousSqlName, newSqlName, props.table.name);
    restoreCursorPosition(target, target.selectionStart);
  }
};

const colNameLayout = computed(() => {
  const cols = props.table.columns || [];
  const hasDoubleIcon = cols.some((c) => isInheritanceColumn(c) || (c.isPk && c.isFk));
  if (hasDoubleIcon) {
    return { x: 44, widthOffset: 58 };
  }
  const hasSingleIcon = cols.some((c) => c.isPk || c.isFk);
  if (hasSingleIcon) {
    return { x: 26, widthOffset: 40 };
  }
  return { x: 11, widthOffset: 25 };
});

const hoveredRowIndex = ref<number | null>(null);
const editingColIndex = ref<number | null>(null);
const editingColValues = ref<Record<number, { name: string; type: string; initialName: string; initialType: string }>>({});

const getColNameValue = (col: Column, colIndex: number) => {
  if (editingColIndex.value === colIndex && editingColValues.value[colIndex]) {
    return editingColValues.value[colIndex].name;
  }
  const draftKey = `${props.table.name}.${col.name}`;
  if (props.draftColumns && draftKey in props.draftColumns) {
    return props.draftColumns[draftKey];
  }
  return col.name;
};

const isColInError = (col: Column) => {
  const draftKey = `${props.table.name}.${col.name}`;
  return !!(props.errorMessage && props.draftColumns && draftKey in props.draftColumns);
};

const getColTypeValue = (col: Column, colIndex: number) => {
  if (editingColIndex.value === colIndex && editingColValues.value[colIndex]) {
    return editingColValues.value[colIndex].type;
  }
  const draftKey = `${props.table.name}.${col.name}`;
  if (props.draftColumnTypes && draftKey in props.draftColumnTypes) {
    return props.draftColumnTypes[draftKey];
  }
  return col.type;
};

const isColTypeInError = (col: Column) => {
  const draftKey = `${props.table.name}.${col.name}`;
  return !!(props.errorMessage && props.draftColumnTypes && draftKey in props.draftColumnTypes);
};

const suppressIconTransition = ref(false);

watch(
  () => props.table.columns,
  (nextCols, prevCols) => {
    if (!prevCols || nextCols.length !== prevCols.length) return;
    const orderChanged = nextCols.some((c, i) => c.name !== prevCols[i]?.name);
    if (!orderChanged) return;
    const prevSet = new Set(prevCols.map((c) => c.name));
    const sameSet = nextCols.every((c) => prevSet.has(c.name));
    if (!sameSet) return;

    suppressIconTransition.value = true;
    nextTick(() => {
      requestAnimationFrame(() => {
        suppressIconTransition.value = false;
      });
    });
  }
);

const handleReadOnlyInputPointerDown = (event: Event) => {
  if (!props.readOnly) return;
  event.preventDefault();
  emit('blockedEdit');
};

const handleTitleFocus = () => {
  if (props.readOnly) return;
  isEditing.value = true;
  emit('selectTable', props.table.name);
};

const handleTitleBlur = () => {
  if (!localInput.value.trim()) {
    emit('rename', '', props.table.name, props.table.name);
  }
  isEditing.value = false;
  localInput.value = props.displayName !== undefined ? props.displayName : props.table.name;
};

const handleColumnNameInput = (col: Column, colIndex: number, event: Event) => {
  const target = event.target as HTMLInputElement;
  const previousColName = getColNameValue(col, colIndex);
  const currentColType = getColTypeValue(col, colIndex);
  const cleanValue = sanitizeInlineInput(event);

  const newColName = cleanValue;
  const existing = editingColValues.value[colIndex];
  editingColIndex.value = colIndex;
  editingColValues.value[colIndex] = {
    name: newColName,
    type: existing?.type ?? currentColType,
    initialName: existing?.initialName ?? (previousColName || col.name),
    initialType: existing?.initialType ?? (currentColType || col.type),
  };

  if (previousColName !== newColName) {
    emit('renameColumn', localInput.value || props.table.name, previousColName, newColName, col.name, colIndex);
    restoreCursorPosition(target, target.selectionStart);
  }
};

const applyColumnTypeChange = (col: Column, colIndex: number, newType: string) => {
  const previousType = getColTypeValue(col, colIndex);
  const currentColName = getColNameValue(col, colIndex);

  const existing = editingColValues.value[colIndex];
  editingColIndex.value = colIndex;
  editingColValues.value[colIndex] = {
    name: currentColName,
    type: newType,
    initialName: existing?.initialName ?? (currentColName || col.name),
    initialType: existing?.initialType ?? (previousType || col.type),
  };

  if (previousType !== newType) {
    emit('changeColumnType', localInput.value || props.table.name, currentColName, previousType, newType);
    return true;
  }
  return false;
};

const handleColumnTypeInput = (col: Column, colIndex: number, event: Event) => {
  const target = event.target as HTMLInputElement;
  const newType = sanitizeInlineInput(event, { allowSpaces: true });
  if (applyColumnTypeChange(col, colIndex, newType)) {
    restoreCursorPosition(target, target.selectionStart);
  }
};

const appliedTypeColIndex = ref<number | null>(null);
let appliedTypeTimer: ReturnType<typeof setTimeout> | null = null;

const handleColumnTypeSelect = (col: Column, colIndex: number, selectedType: string) => {
  applyColumnTypeChange(col, colIndex, selectedType);
  appliedTypeColIndex.value = colIndex;
  if (appliedTypeTimer !== null) clearTimeout(appliedTypeTimer);
  appliedTypeTimer = setTimeout(() => {
    appliedTypeColIndex.value = null;
    appliedTypeTimer = null;
  }, 260);
};

const emitOpenTypeMenu = (col: Column, colIndex: number, event: Event) => {
  const inputEl = event.target as HTMLElement | null;
  const sizerEl = inputEl?.closest('.col-type-input-sizer') as HTMLElement | null;
  emit('openTypeAutocomplete', {
    tableName: props.table.name,
    colName: col.name,
    currentType: getColTypeValue(col, colIndex),
    activator: sizerEl || inputEl,
    onSelect: (selectedType: string) => handleColumnTypeSelect(col, colIndex, selectedType),
  });
};

const handleColumnTypeInputWithMenu = (col: Column, colIndex: number, event: Event) => {
  handleColumnTypeInput(col, colIndex, event);
  emitOpenTypeMenu(col, colIndex, event);
};

const handleColumnRowEnter = (col: Column, colIndex: number) => {
  hoveredRowIndex.value = colIndex;
  if (props.isConnecting) {
    emit('hoverConnectTarget', {
      tableName: props.table.name,
      columnName: col.name,
      isPk: !!col.isPk,
      leftX: props.x,
      rightX: props.x + props.tableWidth,
      y: props.y + props.headerHeight + colIndex * props.rowHeight + props.rowHeight / 2,
    });
  }
};

const handleColumnRowLeave = (colIndex: number) => {
  if (hoveredRowIndex.value === colIndex) {
    hoveredRowIndex.value = null;
  }
  if (props.isConnecting) {
    emit('hoverConnectTarget', null);
  }
};

const isConnectHandleVisible = (colIndex: number) =>
  !props.isConnecting && hoveredRowIndex.value === colIndex;

const handleConnectHandleDown = (col: Column, colIndex: number, side: 'left' | 'right', event: PointerEvent) => {
  if (event.button !== 0) return;
  emit('startConnect', {
    tableName: props.table.name,
    columnName: col.name,
    isPk: !!col.isPk,
    side,
    x: side === 'left' ? props.x : props.x + props.tableWidth,
    y: props.y + props.headerHeight + colIndex * props.rowHeight + props.rowHeight / 2,
    event,
  });
};

const handleColumnBlur = (col: Column, colIndex: number) => {
  const currentVal = editingColValues.value[colIndex];
  if (currentVal) {
    if (!currentVal.name.trim()) {
      emit('renameColumn', localInput.value || props.table.name, '', currentVal.initialName || col.name, col.name, colIndex);
    }
    if (!currentVal.type.trim()) {
      emit('changeColumnType', localInput.value || props.table.name, currentVal.name || currentVal.initialName || col.name, '', currentVal.initialType || col.type);
    }
  }

  editingColIndex.value = null;
  editingColValues.value = {};
  emit('columnHover', { isHovering: false });
};
</script>

<template>
  <g :transform="`translate(${x}, ${y})`" class="table-group" :data-error-tooltip="errorMessage || undefined" :class="{
    selected: isSelected,
    'is-dragging': isDragging,
    'is-entering': isEntering,
    'is-error': !!errorMessage,
    'is-simplified': detailLevel === 'simplified'
  }" :style="{ cursor: isPanMode ? 'grab' : (isDragging ? 'grabbing' : 'move') }" @pointerdown="handleDragStart">
    <rect :width="tableWidth" :height="tableHeight" class="table-bg" :class="{ selected: isSelected }" rx="6" />

    <path
      :d="`M0 6 Q0 0 6 0 L${tableWidth - 6} 0 Q${tableWidth} 0 ${tableWidth} 6 L${tableWidth} ${headerHeight} L0 ${headerHeight} Z`"
      class="table-header-rect" />
    <foreignObject v-if="detailLevel === 'full'" :x="11" :y="3.5" :width="tableWidth - 22" :height="headerHeight - 8"
      class="table-title-foreign">
      <div class="table-title-wrapper" xmlns="http://www.w3.org/1999/xhtml">
        <span class="table-title-input-sizer" :data-value="localInput">
          <input :value="localInput" type="text" class="table-title-input"
            :readonly="readOnly"
            :class="{ 'is-title-error': isTableTitleInError }" @click.stop="collapseSelectionAtClick" @pointerdown.stop="handleReadOnlyInputPointerDown" @mousedown.stop="handleReadOnlyInputPointerDown"
            @focus="handleTitleFocus" @blur="handleTitleBlur" @input="handleTitleInput" @keydown.space.prevent.stop
            @keydown.enter.stop="(e) => (e.target as HTMLElement)?.blur()" aria-label="Nome da tabela no diagrama" />
        </span>
      </div>
    </foreignObject>
    <rect v-else :x="15" :y="12"
      :width="Math.min(tableWidth - 30, Math.max(50, (displayName !== undefined ? displayName : table.name).length * 7.5))"
      height="11" rx="3" class="table-header-skeleton" />

    <!-- Modo Completo (Zoom Normal ou Exportação) -->
    <template v-if="detailLevel === 'full'">
      <g v-for="(col, colIndex) in table.columns" :key="colIndex" @mouseenter="handleColumnRowEnter(col, colIndex)"
        @mouseleave="handleColumnRowLeave(colIndex)">
        <rect v-if="!col.isPk && !col.isFk" :x="0" :y="headerHeight + colIndex * rowHeight" :width="tableWidth"
          :height="rowHeight"
          :fill="hoveredRowIndex === colIndex || isColumnHovered(col.name) || editingColIndex === colIndex ? 'var(--clr-hover)' : 'transparent'"
          class="column-neutral-hover"
          @mouseenter="emit('columnHover', { tableName: table.name, columnName: col.name, isPk: false, isFk: false, isHovering: true })"
          @mouseleave="editingColIndex !== colIndex ? emit('columnHover', { isHovering: false }) : null" />

        <rect v-if="col.isPk || col.isFk" :x="0" :y="headerHeight + colIndex * rowHeight" :width="tableWidth"
          :height="rowHeight" fill="transparent" class="column-hover-area"
          @mouseenter="emit('columnHover', { tableName: table.name, columnName: col.name, isPk: col.isPk, isFk: col.isFk, refTable: col.refTable, isHovering: true })"
          @mouseleave="editingColIndex !== colIndex ? emit('columnHover', { isHovering: false }) : null" />

        <rect v-if="col.isPk || col.isFk" :x="0" :y="headerHeight + colIndex * rowHeight" :width="tableWidth"
          :height="rowHeight" :fill="col.isPk ? 'var(--diagram-col-highlight-pk)' : 'var(--diagram-col-highlight-fk)'"
          :rx="colIndex === table.columns.length - 1 ? 6 : 0" class="column-highlight-bg"
          :class="{ 'is-active': isColumnHovered(col.name) || isTableColumnHighlighted(col) || editingColIndex === colIndex }"
          style="pointer-events: none" />

        <g :transform="`translate(8, ${headerHeight + 20 + colIndex * rowHeight - 10})`"
          style="pointer-events: none; transform-origin: top left;">
          <Transition name="icon-pop" :css="!suppressIconTransition">
            <g v-if="col.isPk" class="pk-icon">
              <Key :size="15" stroke-width="2" style="display: block;" />
            </g>
          </Transition>
          <Transition name="icon-pop">
            <g v-if="col.isFk" class="fk-icon" :class="{ 'is-shifted': col.isPk }">
              <Link :size="14" stroke-width="2" style="display: block;" />
            </g>
          </Transition>
        </g>

        <foreignObject :x="11" :data-export-x="colNameLayout.x"
          :y="headerHeight + colIndex * rowHeight + 4"
          :width="Math.max(120, tableWidth - 25)"
          :height="rowHeight - 8" class="col-name-foreign"
          @mouseenter="emit('columnHover', { tableName: table.name, columnName: col.name, isPk: col.isPk, isFk: col.isFk, refTable: col.refTable, isHovering: true })">
          <div class="col-input-wrapper" xmlns="http://www.w3.org/1999/xhtml">
            <span class="col-name-input-sizer" :class="{ 'is-pk': col.isPk, 'is-fk': !col.isPk && col.isFk }"
              :style="{ transform: `translateX(${colNameLayout.x - 11}px)` }"
              :data-value="getColNameValue(col, colIndex)">
              <input :value="getColNameValue(col, colIndex)" type="text" class="col-name-input"
                :readonly="readOnly"
                :class="{ 'is-col-error': isColInError(col) }"
                @click.stop="collapseSelectionAtClick" @pointerdown.stop="handleReadOnlyInputPointerDown" @mousedown.stop="handleReadOnlyInputPointerDown"
                @focus="!readOnly && (editingColIndex = colIndex, emit('selectTable', table.name))"
                @input="handleColumnNameInput(col, colIndex, $event)" @blur="handleColumnBlur(col, colIndex)"
                @keydown.space.prevent.stop @keydown.enter.stop="(e) => (e.target as HTMLElement)?.blur()"
                aria-label="Nome da coluna" />
            </span>
          </div>
        </foreignObject>

        <foreignObject :x="15" :y="headerHeight + colIndex * rowHeight + 4" :width="tableWidth - 30"
          :height="rowHeight - 8" class="col-type-foreign"
          @mouseenter="emit('columnHover', { tableName: table.name, columnName: col.name, isPk: col.isPk, isFk: col.isFk, refTable: col.refTable, isHovering: true })">
          <div class="col-input-wrapper is-end" xmlns="http://www.w3.org/1999/xhtml">
            <span class="col-type-input-sizer" :class="{
                'is-pk': col.isPk,
                'is-fk': !col.isPk && col.isFk,
                'is-type-applied': appliedTypeColIndex === colIndex
              }"
              :data-value="getColTypeValue(col, colIndex)" @click.stop @pointerdown.stop @mousedown.stop>
              <input :value="getColTypeValue(col, colIndex)" type="text" class="col-type-input"
                :readonly="readOnly"
                :class="{ 'pk-type': col.isPk, 'is-col-error': isColTypeInError(col) }"
                @pointerdown.stop="handleReadOnlyInputPointerDown"
                @mousedown.stop="handleReadOnlyInputPointerDown"
                @click="!readOnly && (collapseSelectionAtClick($event), emitOpenTypeMenu(col, colIndex, $event))"
                @focus="!readOnly && (editingColIndex = colIndex, emit('selectTable', table.name), emit('columnHover', { tableName: table.name, columnName: col.name, isPk: col.isPk, isFk: col.isFk, refTable: col.refTable, isHovering: true }), emitOpenTypeMenu(col, colIndex, $event))"
                @input="handleColumnTypeInputWithMenu(col, colIndex, $event)"
                @blur="handleColumnBlur(col, colIndex); emit('closeTypeAutocomplete')"
                @keydown="emit('typeKeydown', $event)" aria-label="Tipo da coluna" />
            </span>
          </div>
        </foreignObject>

        <g v-if="col.isPk || col.isFk" class="column-highlight-borders"
          :class="{ 'is-active': isColumnHovered(col.name) || isTableColumnHighlighted(col) || editingColIndex === colIndex }"
          style="pointer-events: none">
          <line :x1="0" :y1="headerHeight + colIndex * rowHeight + (colIndex === 0 ? 0.55 : 0)" :x2="tableWidth"
            :y2="headerHeight + colIndex * rowHeight + (colIndex === 0 ? 0.55 : 0)"
            :stroke="col.isPk ? 'var(--diagram-col-border-pk)' : 'var(--diagram-col-border-fk)'" stroke-width="1.1" />
          <line v-if="colIndex < table.columns.length - 1" :x1="0" :y1="headerHeight + (colIndex + 1) * rowHeight"
            :x2="tableWidth" :y2="headerHeight + (colIndex + 1) * rowHeight"
            :stroke="col.isPk ? 'var(--diagram-col-border-pk)' : 'var(--diagram-col-border-fk)'" stroke-width="1.1" />
        </g>
      </g>
    </template>

    <!-- Modo Simplificado / LOD (Zoom Out em Diagramas Grandes <= 20%) -->
    <template v-else>
      <g v-for="(col, colIndex) in table.columns" :key="colIndex">
        <template v-if="col.isPk || col.isFk">
          <circle :cx="18" :cy="headerHeight + 20 + colIndex * rowHeight - 4" r="3.5"
            :fill="col.isPk ? 'var(--diagram-col-border-pk)' : 'var(--diagram-col-border-fk)'" />
          <rect :x="28" :y="headerHeight + 20 + colIndex * rowHeight - 6"
            :width="Math.min(tableWidth - 46, 52 + (colIndex % 4) * 22)" height="3.5" rx="1.75"
            class="column-skeleton-line" :class="{ 'skeleton-pk': col.isPk, 'skeleton-fk': col.isFk }" />
        </template>
        <rect v-else :x="18" :y="headerHeight + 20 + colIndex * rowHeight - 6"
          :width="Math.min(tableWidth - 36, 44 + (colIndex % 4) * 20)" height="3.5" rx="1.75"
          class="column-skeleton-line" />
      </g>
    </template>

    <rect :width="tableWidth" :height="tableHeight" class="table-rect" :class="{ selected: isSelected }" rx="6" />

    <!-- Handles de conexão acima da borda da tabela -->
    <template v-if="detailLevel === 'full'">
      <template v-for="(col, colIndex) in table.columns" :key="`handle_${colIndex}`">
        <circle
          :cx="0"
          :cy="headerHeight + colIndex * rowHeight + rowHeight / 2"
          r="4.5"
          class="col-connect-handle"
          :class="{ 'is-visible': isConnectHandleVisible(colIndex) }"
          @mouseenter="handleColumnRowEnter(col, colIndex)"
          @mouseleave="handleColumnRowLeave(colIndex)"
          @pointerdown.stop="handleConnectHandleDown(col, colIndex, 'left', $event)"
        />
        <circle
          :cx="tableWidth"
          :cy="headerHeight + colIndex * rowHeight + rowHeight / 2"
          r="4.5"
          class="col-connect-handle"
          :class="{ 'is-visible': isConnectHandleVisible(colIndex) }"
          @mouseenter="handleColumnRowEnter(col, colIndex)"
          @mouseleave="handleColumnRowLeave(colIndex)"
          @pointerdown.stop="handleConnectHandleDown(col, colIndex, 'right', $event)"
        />
      </template>
    </template>
  </g>
</template>

<style scoped>
.table-group {
  user-select: none;
}

.table-group.is-entering {
  animation: tableNodeFadeIn 0.16s ease-out;
}

@keyframes tableNodeFadeIn {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.table-bg {
  fill: var(--diagram-table-bg, #ffffff);
  filter: drop-shadow(0px 4px 6px rgba(0, 0, 0, 0.1));
  transition: filter 0.16s ease-out, fill 0.16s ease-out;
}

.table-rect {
  fill: none;
  stroke: transparent;
  stroke-width: 1px;
  pointer-events: none;
  transition: stroke 0.16s ease-out, stroke-width 0.16s ease-out;
}

.table-group:not(.selected):hover .table-bg {
  filter: drop-shadow(0 6px 12px rgba(0, 65, 216, 0.15)) drop-shadow(0 2px 4px rgba(0, 0, 0, 0.08));
}

.table-group:not(.selected):hover .table-rect {
  stroke: var(--diagram-table-border-hover, #192747);
  stroke-width: 1px;
}

.table-group.selected .table-bg,
.table-bg.selected,
.table-group.selected:hover .table-bg {
  filter: drop-shadow(0 0 2px var(--diagram-table-shadow-selected, rgba(59, 130, 246, 0.3))) drop-shadow(0 0 4px var(--diagram-table-shadow-selected, rgba(59, 130, 246, 0.35)));
}

.table-group.is-dragging .table-bg,
.table-group.is-dragging:hover .table-bg {
  filter: drop-shadow(0 12px 22px rgba(0, 0, 0, 0.24)) drop-shadow(0 4px 8px rgba(0, 0, 0, 0.14));
}

.table-group.selected .table-rect,
.table-rect.selected,
.table-group.selected:hover .table-rect {
  stroke: var(--diagram-table-border-selected, #192747ff);
  stroke-width: 2.5px;
}

/* Tabela com erro de sintaxe SQL: prioridade visual de alerta vermelho */
.table-group.is-error .table-rect,
.table-group.is-error:hover .table-rect,
.table-group.is-error.selected .table-rect {
  stroke: #ef4444 !important;
  stroke-width: 2px !important;
}

.table-group.is-error .table-bg,
.table-group.is-error:hover .table-bg {
  filter: drop-shadow(0 0 4px rgba(239, 68, 68, 0.35)) !important;
}

.table-group.is-error .table-header-rect {
  fill: #ef4444 !important;
}

.table-group.is-simplified .table-bg,
.table-group.is-simplified:hover .table-bg {
  filter: none;
}

.table-header-rect {
  fill: var(--diagram-table-header, #192747);
  transition: fill 0.16s ease-out;
}

.table-title-foreign {
  overflow: visible;
  pointer-events: auto;
  opacity: 0.999;
}

.table-title-wrapper {
  display: flex;
  align-items: center;
  width: 100%;
  height: 100%;
}

.table-title-input-sizer {
  position: relative;
  display: inline-flex;
  align-items: center;
  vertical-align: middle;
  min-width: 10px;
  max-width: 100%;
  flex-shrink: 1;
  border-radius: 4px;
  background-color: transparent;
  transition: background-color 0.15s ease;
}

.table-title-input-sizer:hover,
.table-title-input-sizer:focus-within {
  background-color: rgba(255, 255, 255, 0.12);
}

.table-title-input-sizer::after,
.table-title-input {
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.02em;
  font-family: var(--diagram-font, "Segoe UI", Tahoma, Geneva, Verdana, sans-serif);
  line-height: 1;
  padding: 3px 4px 4px 4px;
  box-sizing: border-box;
  white-space: pre;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  text-rendering: geometricPrecision;
}

.table-title-input-sizer::after {
  content: attr(data-value) "\200B";
  visibility: hidden;
  pointer-events: none;
  overflow: hidden;
}

.table-title-input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  color: var(--diagram-table-title, #ffffff);
  border: none;
  outline: none;
  box-shadow: none;
  border-radius: 4px;
  text-align: left;
  background-color: transparent;
  cursor: text;
}

.table-title-input.is-title-error {
  color: #ffffff !important;
}

.table-title {
  font-size: 14px;
  font-weight: 700;
  fill: var(--diagram-table-title, #ffffff);
  font-family: var(--diagram-font, "Segoe UI", Tahoma, Geneva, Verdana, sans-serif);
  user-select: none;
  pointer-events: auto;
  cursor: text;
  text-rendering: geometricPrecision;
  -webkit-font-smoothing: antialiased;
  opacity: 0.999;
}

.table-header-skeleton {
  fill: var(--diagram-table-title);
  opacity: 0.55;
  pointer-events: none;
}

.col-name-foreign,
.col-type-foreign {
  overflow: visible;
  pointer-events: none;
  opacity: 0.999;
}

.col-input-wrapper {
  display: flex;
  align-items: center;
  width: max-content;
  min-width: 100%;
  height: 100%;
  pointer-events: none;
}

.col-input-wrapper.is-end {
  justify-content: flex-end;
}

.col-name-input-sizer,
.col-type-input-sizer {
  position: relative;
  display: inline-flex;
  align-items: center;
  vertical-align: middle;
  min-width: 6px;
  border-radius: 4px;
  background-color: transparent;
  pointer-events: auto;
  transition: background-color 0.15s ease, transform 0.16s cubic-bezier(0.2, 0, 0, 1);
}

.col-name-input-sizer:hover,
.col-name-input-sizer:focus-within,
.col-type-input-sizer:hover,
.col-type-input-sizer:focus-within {
  background-color: var(--diagram-col-input-hover, rgba(0, 0, 0, 0.08));
}

.col-name-input-sizer.is-pk:hover,
.col-name-input-sizer.is-pk:focus-within,
.col-type-input-sizer.is-pk:hover,
.col-type-input-sizer.is-pk:focus-within {
  background-color: var(--diagram-col-input-pk-hover, rgba(26, 188, 156, 0.22));
}

.col-name-input-sizer.is-fk:hover,
.col-name-input-sizer.is-fk:focus-within,
.col-type-input-sizer.is-fk:hover,
.col-type-input-sizer.is-fk:focus-within {
  background-color: var(--diagram-col-input-fk-hover, rgba(52, 152, 219, 0.22));
}

.col-name-input-sizer::after,
.col-name-input {
  font-size: 12px;
  font-weight: 500;
  font-family: var(--diagram-font, "Segoe UI", Tahoma, Geneva, Verdana, sans-serif);
  line-height: 1.2;
  padding: 1px 3px;
  box-sizing: border-box;
  white-space: pre;
}

.col-name-input-sizer.is-pk::after,
.col-name-input-sizer.is-pk .col-name-input {
  font-weight: 600;
}

.col-name-input-sizer::after,
.col-type-input-sizer::after {
  content: attr(data-value) "\200B";
  visibility: hidden;
  pointer-events: none;
  overflow: hidden;
}

.col-name-input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  color: var(--diagram-table-text, #2c3e50);
  border: none;
  outline: none;
  box-shadow: none;
  border-radius: 4px;
  text-align: left;
  background-color: transparent;
  cursor: text;
}

.col-name-input.is-col-error,
.col-type-input.is-col-error {
  color: #f87171 !important;
}

.col-type-input-sizer::after,
.col-type-input {
  font-family: "Fira Code", "JetBrains Mono", monospace;
  font-size: 10.5px;
  letter-spacing: 0.1px;
  line-height: 1.2;
  padding: 1px 3px;
  box-sizing: border-box;
  white-space: pre;
}

.col-type-input-sizer:not(:focus-within)::after,
.col-type-input:not(:focus) {
  text-transform: uppercase;
}

.col-type-input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  color: var(--diagram-table-text-type, #7f8c8d);
  border: none;
  outline: none;
  box-shadow: none;
  border-radius: 4px;
  text-align: right;
  background-color: transparent;
  cursor: text;
}

.col-type-input-sizer.is-type-applied {
  animation: colTypeAppliedFlash 0.18s cubic-bezier(0.2, 0, 0, 1);
}

@keyframes colTypeAppliedFlash {
  0% {
    opacity: 0.55;
    transform: translateX(3px);
  }
  100% {
    opacity: 1;
    transform: translateX(0);
  }
}

.col-type-input.pk-type {
  color: var(--diagram-table-text-pk, #475569);
  font-weight: 600;
}

.col-text {
  font-size: 12px;
  fill: var(--diagram-table-text, #2c3e50);
  font-family: var(--diagram-font, "Segoe UI", Tahoma, Geneva, Verdana, sans-serif);
  user-select: none;
  pointer-events: none;
}

.col-type {
  font-size: 10.5px;
  fill: var(--diagram-table-text-type, #7f8c8d);
  font-family: "Fira Code", "JetBrains Mono", SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
  font-weight: 400;
  letter-spacing: 0.1px;
  user-select: none;
  pointer-events: none;
  opacity: 0.9;
}

.col-type.pk-type {
  fill: var(--diagram-table-text-pk, #475569);
  font-weight: 600;
  opacity: 1;
}

.pk-icon {
  color: #1abc9c;
}

.fk-icon {
  color: #3498db;
  transition: transform 0.16s cubic-bezier(0.2, 0, 0, 1);
}

.fk-icon.is-shifted {
  transform: translateX(18px);
}

.icon-pop-enter-active,
.icon-pop-leave-active {
  transition: opacity 0.14s ease, transform 0.14s cubic-bezier(0.2, 0, 0, 1);
}

.icon-pop-enter-active svg,
.icon-pop-leave-active svg {
  transform-box: fill-box;
  transform-origin: center;
  transition: opacity 0.14s ease, transform 0.14s cubic-bezier(0.2, 0, 0, 1);
}

.icon-pop-enter-from,
.icon-pop-leave-to {
  opacity: 0;
}

.icon-pop-enter-from svg,
.icon-pop-leave-to svg {
  opacity: 0;
  transform: scale(0.7);
}

.column-neutral-hover {
  transition: fill 0.16s ease-out;
}

.column-neutral-hover:hover {
  fill: var(--clr-hover);
}

.column-highlight-bg {
  opacity: 0;
  transition: opacity 0.16s ease-out;
}

.column-highlight-bg.is-active {
  opacity: 1;
}

.column-highlight-borders {
  opacity: 0;
  transition: opacity 0.16s ease-out;
}

.column-highlight-borders.is-active {
  opacity: 1;
}

.column-skeleton-line {
  fill: var(--diagram-table-text-type);
  opacity: 0.22;
  pointer-events: none;
}

.column-skeleton-line.skeleton-pk {
  fill: var(--diagram-col-border-pk);
  opacity: 0.55;
}

.column-skeleton-line.skeleton-fk {
  fill: var(--diagram-col-border-fk);
  opacity: 0.55;
}

.col-connect-handle {
  fill: var(--diagram-table-bg, #ffffff);
  stroke: var(--diagram-table-header, #192747);
  stroke-width: 1.8px;
  cursor: crosshair;
  opacity: 0;
  pointer-events: none;
  transform-box: fill-box;
  transform-origin: center;
  transform: scale(0.75);
  transition: opacity 0.14s ease, transform 0.14s cubic-bezier(0.2, 0, 0, 1), fill 0.14s ease;
}

.col-connect-handle.is-visible {
  opacity: 1;
  pointer-events: all;
  transform: scale(1);
}

.col-connect-handle:hover {
  fill: var(--diagram-table-header, #192747);
  transform: scale(1.25);
}
</style>
