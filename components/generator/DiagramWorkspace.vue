<template>
  <section
    class="canvas-panel"
    :class="isCanvasDark ? 'canvas-dark' : 'canvas-light'"
    aria-label="Área do diagrama ER"
    @pointerdown.capture="blurActiveInput"
  >
    <div class="install-button-wrapper">
      <InstallButton aria-label="Instalar aplicativo" />
    </div>

    <DiagramProgressLoader />

    <DiagramCanvas
      ref="diagramCanvasRef"
      class="canvas-container"
      @selectionArea="(area) => handleSelectionArea(area, true)"
      @selectionSelecting="(area) => handleSelectionArea(area, false)"
      @canvasPointerDown="clearSelectionOnCanvas"
      @stampPlaced="handleStampPlaced"
    >
      <g v-if="tables && Object.keys(tables).length > 0">
        <g class="relationships-layer">
          <RelationshipLine
            v-for="(rel, relIdx) in renderedRelationshipsList"
            :key="`${rel.fromTable}.${rel.fromCol}->${rel.toTable}.${rel.toCol}-${relIdx}`"
            :relationship="rel"
            :from-table="tables[rel.fromTable]"
            :from-pos="positions[rel.fromTable] || { x: 0, y: 0 }"
            :to-table="tables[rel.toTable]"
            :to-pos="positions[rel.toTable] || { x: 0, y: 0 }"
            :from-table-width="tableDimensionsMap[rel.fromTable]?.width || 220"
            :to-table-width="tableDimensionsMap[rel.toTable]?.width || 220"
            :header-height="headerHeight"
            :row-height="rowHeight"
            :source-offset-y="edgeOffsets[rel.id]?.sourceOffsetY || 0"
            :target-offset-y="edgeOffsets[rel.id]?.targetOffsetY || 0"
            :route-offset-index="edgeOffsets[rel.id]?.routeOffsetIndex || 0"
            :selected-tables="selectedTableNames"
            :hovered-column="hoveredColumn"
            :detail-level="detailLevel"
            :is-selected="isRelationshipSelected(rel)"
            @select="handleSelectRelationship"
          />
        </g>

        <!-- Tabelas -->
        <g
          class="tables-layer"
          @mouseover="handleCanvasErrorTooltipOver"
          @mouseout="handleCanvasErrorTooltipOut"
        >
          <DiagramTableNode
            v-for="(table, index) in renderedTablesList"
            :key="table.uid || table.id || index"
            :table="table"
            :display-name="getTableDisplayName(table.name)"
            :error-message="getTableErrorMessage(table.name)"
            :x="positions[table.name]?.x ?? 0"
            :y="positions[table.name]?.y ?? 0"
            :is-selected="selectedTableNames.has(table.name)"
            :is-dragging="isDraggingTables && selectedTableNames.has(table.name)"
            :is-pan-mode="diagramStore.isPanMode"
            :header-height="headerHeight"
            :row-height="rowHeight"
            :table-width="tableDimensionsMap[table.name]?.width || 220"
            :table-height="tableDimensionsMap[table.name]?.height || 35"
            :selected-tables-count="selectedTableNames.size"
            :highlighted-columns="highlightedColumns"
            :draft-columns="draftColumnNames"
            :draft-column-types="draftColumnTypes"
            :detail-level="detailLevel"
            :is-connecting="Boolean(connectionDraft)"
            :read-only="hasDdlModifications"
            @start-drag="startDrag"
            @select-table="(tableName) => diagramStore.selectTable(tableName, false)"
            @blocked-edit="notifyDdlLocked"
            @rename="handleTableRename"
            @rename-column="handleColumnRename"
            @change-column-type="handleColumnTypeChange"
            @column-hover="handleColumnHover"
            @open-type-autocomplete="handleCanvasOpenTypeAutocomplete"
            @close-type-autocomplete="handleCanvasCloseTypeAutocomplete"
            @type-keydown="handleCanvasTypeKeydown"
            @start-connect="handleStartConnect"
            @hover-connect-target="handleHoverConnectTarget"
          />
        </g>

        <!-- Pré-visualização de conexão de relacionamento -->
        <g
          v-if="connectionDraft"
          class="connection-draft-layer"
          :class="{ 'is-snapped': Boolean(connectionDraft.target) }"
          style="pointer-events: none"
        >
          <path :d="connectionDraftPath" class="connection-draft-line" />
          <circle :cx="connectionDraftStart.x" :cy="connectionDraftStart.y" r="4.5" class="connection-draft-dot" />
          <circle :cx="connectionDraftEnd.x" :cy="connectionDraftEnd.y" r="4.5" class="connection-draft-dot" />
        </g>
      </g>
    </DiagramCanvas>

    <v-tooltip
      v-if="canvasErrorTooltip.target"
      :key="canvasErrorTooltip.key"
      :model-value="canvasErrorTooltip.open"
      :activator="canvasErrorTooltip.target"
      :text="canvasErrorTooltip.text"
      location="top"
      :theme="isCanvasDark ? 'dark' : 'light'"
      :open-on-hover="false"
    />

    <ColumnTypeAutocomplete
      ref="canvasTypeAutocompleteRef"
      :model-value="activeCanvasTypeValue"
      :dialect="diagramStore.sqlDialect"
      :theme="isCanvasDark ? 'dark' : 'light'"
      :activator="activeCanvasTypeContext?.activator ?? null"
      @select="handleCanvasTypeSelect"
    />

    <RelationshipEditorPopover
      :relationship="activeEditedRelationship"
      :position="editedRelationshipPosition"
      :theme="isCanvasDark ? 'dark' : 'light'"
      :can-be-many-to-many="canActiveRelBeManyToMany"
      @close="closeRelationshipEditor"
      @change-cardinality="handleRelationshipCardinalityChange"
      @remove="handleRemoveActiveRelationship"
    />

    <Transition name="empty-state-fade">
      <div v-if="(!tables || Object.keys(tables).length === 0) && !diagramStore.loadingProgress.isLoading && !diagramStore.isStampActive" class="canvas-empty-overlay">
        <div class="canvas-empty-content">
          <div class="canvas-empty-icon" aria-hidden="true">
            <svg
              width="280"
              height="57"
              viewBox="0 0 1153 233"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <g>
                <path
                  d="M92 77C138.944 77 177 61.33 177 42C177 22.67 138.944 7 92 7C45.0558 7 7 22.67 7 42C7 61.33 45.0558 77 92 77Z"
                  stroke="rgba(140, 140, 140, 0.45)"
                  stroke-width="10"
                />
                <path
                  d="M7 42V192C7.39283 196.603 9.98041 201.161 14.615 205.414C19.2496 209.667 25.8404 213.531 34.0112 216.786C42.1819 220.041 51.7726 222.622 62.2356 224.384C72.6986 226.146 83.829 227.052 94.9914 227.052C106.154 227.052 117.129 226.146 127.292 224.384C137.454 222.622 146.604 220.041 154.219 216.786C161.835 213.531 167.766 209.667 171.675 205.414C175.583 201.161 177.393 196.603 177 192V42M7 92C7.39283 96.6031 9.98041 101.161 14.615 105.414C19.2496 109.667 25.8404 113.531 34.0112 116.786C42.1819 120.041 51.7726 122.622 62.2356 124.384C72.6986 126.146 83.829 127.052 94.9914 127.052C106.154 127.052 117.129 126.146 127.292 124.384C137.454 122.622 146.604 120.041 154.219 116.786C161.835 113.531 167.766 109.667 171.675 105.414C175.583 101.161 177.393 96.6031 177 92M7 142C7.39283 146.603 9.98041 151.161 14.615 155.414C19.2496 159.667 25.8404 163.531 34.0112 166.786C42.1819 170.041 51.7726 172.622 62.2356 174.384C72.6986 176.146 83.829 177.052 94.9914 177.052C106.154 177.052 117.129 176.146 127.292 174.384C137.454 172.622 146.604 170.041 154.219 166.786C161.835 163.531 167.766 159.667 171.675 155.414C175.583 151.161 177.393 146.603 177 142"
                  stroke="rgba(140, 140, 140, 0.45)"
                  stroke-width="10"
                />
              </g>
              <path
                d="M178 99.6105C757.573 405.738 375.005 -121.72 970 109.598"
                stroke="rgba(140, 140, 140, 0.45)"
                stroke-width="8"
                stroke-linecap="round"
                fill="none"
              />
              <g>
                <rect x="969" y="20" width="181" height="207" rx="8" stroke="rgba(140, 140, 140, 0.45)" stroke-width="10" />
                <rect x="969" y="20" width="181" height="41" stroke="rgba(140, 140, 140, 0.45)" stroke-width="10" />
              </g>
              <circle r="15" fill="#1ABA9C">
                <animateMotion
                  dur="5s"
                  begin="0s"
                  repeatCount="indefinite"
                  calcMode="spline"
                  keyPoints="0;1;0"
                  keyTimes="0;0.5;1"
                  keySplines="0.455 0.03 0.515 0.955; 0.455 0.03 0.515 0.955"
                  path="M178 99.6105C757.573 405.738 375.005 -121.72 970 109.598"
                />
              </circle>
            </svg>
          </div>
          <h3 class="canvas-empty-title">Nenhuma tabela no diagrama</h3>
          <p class="canvas-empty-desc">Escreva ou importe SQL no editor, ou crie tabelas pelo painel de modelagem.</p>
        </div>
      </div>
    </Transition>

    <DiagramToolbar
      :zoom-level="diagramStore.zoom"
      :is-grid-visible="diagramStore.isGridVisible"
      @zoom-in="diagramCanvasRef?.zoomIn()"
      @zoom-out="diagramCanvasRef?.zoomOut()"
      @reset-zoom="diagramCanvasRef?.resetZoom()"
      @toggle-grid="diagramStore.toggleGrid()"
    />

    <Teleport to="body">
      <Transition name="stamp-preview-fade">
        <div
          v-if="diagramStore.isStampActive && stampScreenPos"
          class="global-stamp-preview-host"
          :style="{
            left: `${stampScreenPos.x}px`,
            top: `${stampScreenPos.y}px`,
          }"
        >
          <!-- Camada Claro -->
          <div
            v-if="showLightLayer"
            class="global-stamp-preview canvas-light"
            :style="{ clipPath: lightClipPath }"
          >
            <svg
              width="240"
              height="140"
              viewBox="0 0 240 140"
              style="overflow: visible"
              :style="{
                transform: `scale(${diagramStore.zoom})`,
                transformOrigin: 'top left',
              }"
            >
              <DiagramTableGhost
                :x="0"
                :y="0"
                :is-outside-canvas="!isStampInsideCanvas"
                :detail-level="detailLevel"
                :dialect="diagramStore.sqlDialect"
              />
            </svg>
          </div>

          <!-- Camada Escuro -->
          <div
            v-if="showDarkLayer"
            class="global-stamp-preview canvas-dark"
            :style="{ clipPath: darkClipPath }"
          >
            <svg
              width="240"
              height="140"
              viewBox="0 0 240 140"
              style="overflow: visible"
              :style="{
                transform: `scale(${diagramStore.zoom})`,
                transformOrigin: 'top left',
              }"
            >
              <DiagramTableGhost
                :x="0"
                :y="0"
                :is-outside-canvas="!isStampInsideCanvas"
                :detail-level="detailLevel"
                :dialect="diagramStore.sqlDialect"
              />
            </svg>
          </div>
        </div>
      </Transition>
    </Teleport>
  </section>
</template>

<script setup>
import { ref, computed, nextTick, watch, onMounted, onUnmounted } from "vue";
import DiagramCanvas from "~/components/generator/DiagramCanvas.vue";
import DiagramTableNode from "~/components/generator/DiagramTableNode.vue";
import DiagramTableGhost from "~/components/generator/DiagramTableGhost.vue";
import RelationshipLine from "~/components/generator/RelationshipLine.vue";
import RelationshipEditorPopover from "~/components/generator/RelationshipEditorPopover.vue";
import DiagramToolbar from "~/components/generator/DiagramToolbar.vue";
import DiagramProgressLoader from "~/components/generator/DiagramProgressLoader.vue";
import InstallButton from "~/components/shared/InstallButton.vue";
import ColumnTypeAutocomplete from "~/components/shared/ColumnTypeAutocomplete.vue";
import { useDiagram } from "@/composables/useDiagram";
import { useDiagramStore } from "@/stores/diagram";
import { calculateTableWidth, calculateTableHeight } from "@/domain/diagram/tableDimensions";
import { calculateRelationshipPath } from "@/domain/diagram/pathRouter";
import { exportSvg, exportPng } from "@/utils/diagramExporter";
import { toastError, toastSuccess } from "@/services/toastService";
import { useGeneratorTheme } from "@/composables/useGeneratorTheme";

const diagramStore = useDiagramStore();
const diagramCanvasRef = ref(null);
const { isCanvasDark, isModelingDark, isEditorDark, initCanvasTheme } = useGeneratorTheme();
initCanvasTheme();
const { 
  tables, relationships, positions, edgeOffsets, 
  selectedTableNames, hoveredColumn, tableOrder,
  commitStampPlacement, draftTableNames, draftColumnNames, draftColumnTypes, tableErrors,
  renameTable, renameColumn, changeColumnType, updateRelationshipCardinality, addRelationship, removeRelationship,
  hasDdlModifications
} = useDiagram();

const handleTableRename = (previousName, newName, originalName) => {
  if (hasDdlModifications.value) return;
  renameTable(previousName, newName, originalName);
};

const handleColumnRename = (tableName, oldColName, newColName, originalColName, targetColIndex) => {
  if (hasDdlModifications.value) return;
  renameColumn(tableName, oldColName, newColName, originalColName, targetColIndex);
};

const handleColumnTypeChange = (tableName, colName, oldType, newType) => {
  if (hasDdlModifications.value) return;
  changeColumnType(tableName, colName, oldType, newType);
};

const canvasTypeAutocompleteRef = ref(null);
const activeCanvasTypeContext = ref(null);

const activeCanvasTypeValue = computed(() => {
  const ctx = activeCanvasTypeContext.value;
  if (!ctx) return "";
  const draftKey = `${ctx.tableName}.${ctx.colName}`;
  if (draftColumnTypes.value && draftKey in draftColumnTypes.value) {
    return draftColumnTypes.value[draftKey];
  }
  return ctx.currentType || "";
});

const handleCanvasOpenTypeAutocomplete = (payload) => {
  activeCanvasTypeContext.value = payload;
  nextTick(() => {
    canvasTypeAutocompleteRef.value?.open();
  });
};

const handleCanvasCloseTypeAutocomplete = () => {
  canvasTypeAutocompleteRef.value?.close();
};

const handleCanvasTypeKeydown = (event) => {
  canvasTypeAutocompleteRef.value?.onKeydown(event);
};

const handleCanvasTypeSelect = (selectedType) => {
  const ctx = activeCanvasTypeContext.value;
  if (!ctx) return;
  ctx.onSelect?.(selectedType);
};

const editedRelationshipKey = ref(null);
const editedRelationshipPosition = ref(null);

const activeEditedRelationship = computed(() => {
  const key = editedRelationshipKey.value;
  if (!key || !relationships.value) return null;
  return (
    relationships.value.find(
      (r) =>
        r.fromTable === key.fromTable &&
        r.fromCol === key.fromCol &&
        r.toTable === key.toTable &&
        r.toCol === key.toCol
    ) || null
  );
});

const canActiveRelBeManyToMany = computed(() => {
  const rel = activeEditedRelationship.value;
  if (!rel || !tables.value) return false;
  const fromTable = tables.value[rel.fromTable];
  if (!fromTable) return false;
  return fromTable.columns.filter((c) => c.isFk).length >= 2;
});

const isRelationshipSelected = (rel) => {
  const key = editedRelationshipKey.value;
  if (!key) return false;
  return (
    rel.fromTable === key.fromTable &&
    rel.fromCol === key.fromCol &&
    rel.toTable === key.toTable &&
    rel.toCol === key.toCol
  );
};

const notifyDdlLocked = () => {
  toastError("Converta o SQL para CREATE TABLE no painel de modelagem para editar.");
};

const canvasErrorTooltip = ref({
  open: false,
  text: "",
  target: null,
  key: 0,
});

const handleCanvasErrorTooltipOver = (event) => {
  const el = event.target?.closest?.("[data-error-tooltip]");
  if (!el) return;
  const text = el.getAttribute("data-error-tooltip");
  if (!text) return;
  if (canvasErrorTooltip.value.target === el && canvasErrorTooltip.value.open && canvasErrorTooltip.value.text === text) {
    return;
  }
  const isSameTarget = canvasErrorTooltip.value.target === el;
  canvasErrorTooltip.value = {
    open: true,
    text,
    target: el,
    key: isSameTarget ? canvasErrorTooltip.value.key : canvasErrorTooltip.value.key + 1,
  };
};

const handleCanvasErrorTooltipOut = (event) => {
  const target = canvasErrorTooltip.value.target;
  if (!target) return;
  const related = event.relatedTarget;
  if (related && target.contains(related)) return;
  canvasErrorTooltip.value.open = false;
};

const handleSelectRelationship = ({ relationship, position }) => {
  if (hasDdlModifications.value) {
    notifyDdlLocked();
    return;
  }
  editedRelationshipKey.value = {
    fromTable: relationship.fromTable,
    fromCol: relationship.fromCol,
    toTable: relationship.toTable,
    toCol: relationship.toCol,
  };
  editedRelationshipPosition.value = position;
};

watch(hasDdlModifications, (locked) => {
  if (locked) {
    closeRelationshipEditor();
  }
});

const closeRelationshipEditor = () => {
  editedRelationshipKey.value = null;
  editedRelationshipPosition.value = null;
};

const handleRelationshipCardinalityChange = (cardinality) => {
  const rel = activeEditedRelationship.value;
  if (!rel) return;
  updateRelationshipCardinality(rel.fromTable, rel.fromCol, cardinality);
};

const handleRemoveActiveRelationship = () => {
  const rel = activeEditedRelationship.value;
  if (!rel) return;
  removeRelationship(rel.fromTable, rel.fromCol, rel.toTable);
  closeRelationshipEditor();
};

// Conexão visual de relacionamentos (arrastar handle da coluna até outra coluna)
const connectionDraft = ref(null);
let connectMoveRafId = null;
let latestConnectClient = { x: 0, y: 0 };

const resolveSnappedEndpoints = (draft) => {
  const fromTable = tables.value?.[draft.fromTable];
  const toTable = draft.target ? tables.value?.[draft.target.tableName] : null;
  const fromPos = positions.value?.[draft.fromTable];
  const toPos = draft.target ? positions.value?.[draft.target.tableName] : null;
  if (!fromTable || !toTable || !fromPos || !toPos) return null;

  const fromWidth = tableDimensionsMap.value[draft.fromTable]?.width || 220;
  const toWidth = tableDimensionsMap.value[draft.target.tableName]?.width || 220;
  const gap = 40;

  let startX;
  let endX;
  if (fromPos.x + fromWidth + gap < toPos.x) {
    startX = fromPos.x + fromWidth;
    endX = toPos.x;
  } else if (fromPos.x > toPos.x + toWidth + gap) {
    startX = fromPos.x;
    endX = toPos.x + toWidth;
  } else {
    startX = fromPos.x + fromWidth;
    endX = toPos.x + toWidth;
  }

  return {
    startX,
    startY: draft.startY,
    endX,
    endY: draft.target.y,
    path: calculateRelationshipPath(
      fromTable,
      fromPos,
      toTable,
      toPos,
      { fromCol: draft.fromCol, toCol: draft.target.columnName },
      { fromTableWidth: fromWidth, toTableWidth: toWidth, headerHeight, rowHeight }
    ),
  };
};

const connectionDraftStart = computed(() => {
  const draft = connectionDraft.value;
  if (!draft) return { x: 0, y: 0 };
  const snapped = resolveSnappedEndpoints(draft);
  if (snapped) return { x: snapped.startX, y: snapped.startY };
  return { x: draft.startX, y: draft.startY };
});

const connectionDraftEnd = computed(() => {
  const draft = connectionDraft.value;
  if (!draft) return { x: 0, y: 0, side: "left" };
  const snapped = resolveSnappedEndpoints(draft);
  if (snapped) return { x: snapped.endX, y: snapped.endY, side: "left" };
  return {
    x: draft.currentX,
    y: draft.currentY,
    side: draft.currentX >= draft.startX ? "left" : "right",
  };
});

const connectionDraftPath = computed(() => {
  const draft = connectionDraft.value;
  if (!draft) return "";
  const snapped = resolveSnappedEndpoints(draft);
  if (snapped) return snapped.path;
  const end = connectionDraftEnd.value;
  const dx = Math.max(45, Math.abs(end.x - draft.startX) * 0.45);
  const c1x = draft.startX + (draft.startSide === "right" ? dx : -dx);
  const c2x = end.x + (end.side === "right" ? dx : -dx);
  return `M ${draft.startX} ${draft.startY} C ${c1x} ${draft.startY}, ${c2x} ${end.y}, ${end.x} ${end.y}`;
});

const cleanupConnectionDrag = () => {
  if (connectMoveRafId !== null) {
    cancelAnimationFrame(connectMoveRafId);
    connectMoveRafId = null;
  }
  window.removeEventListener("pointermove", onConnectPointerMove);
  window.removeEventListener("pointerup", onConnectPointerUp);
  window.removeEventListener("pointercancel", onConnectCancel);
  window.removeEventListener("keydown", onConnectKeydown);
  document.body.style.userSelect = "";
};

const onConnectPointerMove = (e) => {
  latestConnectClient = { x: e.clientX, y: e.clientY };
  if (connectMoveRafId !== null) return;

  connectMoveRafId = requestAnimationFrame(() => {
    connectMoveRafId = null;
    if (!connectionDraft.value) return;
    const svgEl = diagramCanvasRef.value?.svgRoot;
    const panZoom = diagramCanvasRef.value?.panZoomInstance;
    if (!svgEl || !panZoom) return;

    const rect = svgEl.getBoundingClientRect();
    const pan = panZoom.getPan();
    const zoom = panZoom.getZoom();
    connectionDraft.value.currentX = (latestConnectClient.x - rect.left - pan.x) / zoom;
    connectionDraft.value.currentY = (latestConnectClient.y - rect.top - pan.y) / zoom;
  });
};

const onConnectPointerUp = () => {
  const draft = connectionDraft.value;
  cleanupConnectionDrag();
  connectionDraft.value = null;

  if (!draft?.target) return;
  const { target } = draft;
  if (target.tableName === draft.fromTable && target.columnName === draft.fromCol) return;

  // Só coloca a FK na origem (A) quando A não é PK e o alvo (B) é PK;
  // nos demais casos (A é PK, ambas são PK ou nenhuma é PK), segue a direção A -> B (FK em B)
  if (!draft.fromIsPk && target.isPk) {
    addRelationship(draft.fromTable, draft.fromCol, target.tableName, target.columnName);
  } else {
    addRelationship(target.tableName, target.columnName, draft.fromTable, draft.fromCol);
  }
};

const onConnectCancel = () => {
  cleanupConnectionDrag();
  connectionDraft.value = null;
};

const onConnectKeydown = (e) => {
  if (e.key === "Escape") {
    onConnectCancel();
  }
};

const handleStartConnect = ({ tableName, columnName, isPk, side, x, y, event }) => {
  if (hasDdlModifications.value) {
    notifyDdlLocked();
    return;
  }
  closeRelationshipEditor();
  connectionDraft.value = {
    fromTable: tableName,
    fromCol: columnName,
    fromIsPk: isPk,
    startSide: side,
    startX: x,
    startY: y,
    currentX: x,
    currentY: y,
    target: null,
  };
  latestConnectClient = { x: event.clientX, y: event.clientY };
  document.body.style.userSelect = "none";
  window.addEventListener("pointermove", onConnectPointerMove);
  window.addEventListener("pointerup", onConnectPointerUp);
  window.addEventListener("pointercancel", onConnectCancel);
  window.addEventListener("keydown", onConnectKeydown);
};

const handleHoverConnectTarget = (target) => {
  if (!connectionDraft.value) return;
  connectionDraft.value.target = target;
};

const getTableDisplayName = (tableName) => {
  if (draftTableNames.value && tableName in draftTableNames.value) {
    return draftTableNames.value[tableName];
  }
  return tableName;
};

const getTableErrorMessage = (tableName) => {
  return tableErrors.value?.[tableName] || null;
};

const handleStampPlaced = (pos) => {
  commitStampPlacement(pos);
};

const stampScreenPos = ref(null);
const isStampInsideCanvas = ref(false);
const canvasBounds = ref(null);
let lastKnownPointerX = 0;
let lastKnownPointerY = 0;

const refreshCanvasBounds = () => {
  const canvasEl = diagramCanvasRef.value?.$el || document.querySelector('.diagram-canvas');
  if (canvasEl) {
    canvasBounds.value = canvasEl.getBoundingClientRect();
  }
};

const updateStampPosition = (clientX, clientY, target) => {
  stampScreenPos.value = { x: clientX, y: clientY };
  const el = target || document.elementFromPoint(clientX, clientY);
  isStampInsideCanvas.value = !!el?.closest?.('.diagram-canvas');
  if (!canvasBounds.value) {
    refreshCanvasBounds();
  }
};

const showLightLayer = computed(() => !isCanvasDark.value || !isModelingDark.value || !isEditorDark.value);
const showDarkLayer = computed(() => isCanvasDark.value || isModelingDark.value || isEditorDark.value);

const buildThemeClipPath = (targetDark) => {
  if (!stampScreenPos.value || !canvasBounds.value) return 'none';
  if (isCanvasDark.value === targetDark && isModelingDark.value === targetDark && isEditorDark.value === targetDark) {
    return 'none';
  }

  const x = stampScreenPos.value.x;
  const relLeft = canvasBounds.value.left - x;
  const relRight = canvasBounds.value.right - x;

  const editorMatch = isEditorDark.value === targetDark;
  const canvasMatch = isCanvasDark.value === targetDark;
  const modelingMatch = isModelingDark.value === targetDark;

  // Caso 1: apenas o centro (canvas)
  if (!editorMatch && canvasMatch && !modelingMatch) {
    return `polygon(${relLeft}px -1000px, ${relRight}px -1000px, ${relRight}px 1000px, ${relLeft}px 1000px)`;
  }
  // Caso 2: as duas laterais (buraco no centro usando evenodd)
  if (editorMatch && !canvasMatch && modelingMatch) {
    return `polygon(evenodd, -1000px -1000px, 2000px -1000px, 2000px 1000px, -1000px 1000px, ${relLeft}px -1000px, ${relLeft}px 1000px, ${relRight}px 1000px, ${relRight}px -1000px)`;
  }
  // Caso 3: esquerda + centro
  if (editorMatch && canvasMatch && !modelingMatch) {
    return `polygon(-1000px -1000px, ${relRight}px -1000px, ${relRight}px 1000px, -1000px 1000px)`;
  }
  // Caso 4: centro + direita
  if (!editorMatch && canvasMatch && modelingMatch) {
    return `polygon(${relLeft}px -1000px, 2000px -1000px, 2000px 1000px, ${relLeft}px 1000px)`;
  }
  // Caso 5: apenas esquerda
  if (editorMatch && !canvasMatch && !modelingMatch) {
    return `polygon(-1000px -1000px, ${relLeft}px -1000px, ${relLeft}px 1000px, -1000px 1000px)`;
  }
  // Caso 6: apenas direita
  if (!editorMatch && !canvasMatch && modelingMatch) {
    return `polygon(${relRight}px -1000px, 2000px -1000px, 2000px 1000px, ${relRight}px 1000px)`;
  }

  return 'inset(100%)';
};

const lightClipPath = computed(() => buildThemeClipPath(false));
const darkClipPath = computed(() => buildThemeClipPath(true));

let stampMoveRafId = null;
let pendingStampTarget = null;

const handleGlobalStampPointerMove = (e) => {
  lastKnownPointerX = e.clientX;
  lastKnownPointerY = e.clientY;
  if (!diagramStore.isStampActive) return;

  pendingStampTarget = e.target;
  if (stampMoveRafId !== null) return;

  stampMoveRafId = requestAnimationFrame(() => {
    stampMoveRafId = null;
    if (!diagramStore.isStampActive) return;
    updateStampPosition(lastKnownPointerX, lastKnownPointerY, pendingStampTarget);
    pendingStampTarget = null;
  });
};

const handleGlobalStampPointerDown = (e) => {
  lastKnownPointerX = e.clientX;
  lastKnownPointerY = e.clientY;
  if (!diagramStore.isStampActive) return;

  const target = e.target;
  if (target?.closest?.('.diagram-canvas') || target?.closest?.('.create-table-btn')) {
    return;
  }

  diagramStore.cancelStampMode();
};

watch(
  () => diagramStore.isStampActive,
  (active) => {
    if (active) {
      refreshCanvasBounds();
      if (lastKnownPointerX > 0) {
        updateStampPosition(lastKnownPointerX, lastKnownPointerY, null);
      }
    } else {
      if (stampMoveRafId !== null) {
        cancelAnimationFrame(stampMoveRafId);
        stampMoveRafId = null;
      }
      stampScreenPos.value = null;
      isStampInsideCanvas.value = false;
      canvasBounds.value = null;
    }
  }
);

watch(
  () => diagramStore.viewportSize,
  () => {
    if (diagramStore.isStampActive) {
      refreshCanvasBounds();
    }
  }
);

const handleKeyDown = (e) => {
  if (e.key !== 'Delete' && e.key !== 'Backspace') return;

  const activeEl = document.activeElement;
  if (activeEl) {
    const tagName = activeEl.tagName?.toUpperCase();
    const isInput = tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT';
    const isMonaco = !!activeEl.closest?.('.monaco-editor');
    const isEditable = activeEl.getAttribute?.('contenteditable') === 'true';
    if (isInput || isMonaco || isEditable) {
      return;
    }
  }

  const selected = Array.from(selectedTableNames.value);
  if (selected.length === 0) return;

  if (hasDdlModifications.value) {
    notifyDdlLocked();
    return;
  }

  e.preventDefault();
  diagramStore.removeTables(selected);
};

onMounted(() => {
  window.addEventListener('pointermove', handleGlobalStampPointerMove, { passive: true });
  window.addEventListener('pointerdown', handleGlobalStampPointerDown, { capture: true });
  window.addEventListener('keydown', handleKeyDown);
});

onUnmounted(() => {
  cleanupConnectionDrag();
  if (stampMoveRafId !== null) {
    cancelAnimationFrame(stampMoveRafId);
    stampMoveRafId = null;
  }
  window.removeEventListener('pointermove', handleGlobalStampPointerMove);
  window.removeEventListener('pointerdown', handleGlobalStampPointerDown, { capture: true });
  window.removeEventListener('keydown', handleKeyDown);
});

let dismissedCanvasInputOnPress = false;

const blurActiveInput = (event) => {
  dismissedCanvasInputOnPress = false;
  const activeEl = document.activeElement;
  if (!activeEl || activeEl === event?.target) return;
  if (typeof activeEl.blur === 'function') {
    const tagName = activeEl.tagName?.toUpperCase();
    const isInput = tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT';
    const isMonaco = !!activeEl.closest?.('.monaco-editor');
    if (isInput || isMonaco || activeEl.getAttribute?.('contenteditable') === 'true') {
      if (isInput && event?.currentTarget?.contains?.(activeEl)) {
        dismissedCanvasInputOnPress = true;
      }
      activeEl.blur();
    }
  }
};

const headerHeight = 35;
const rowHeight = 32;

const CULLING_THRESHOLD = 30;
const VIEWPORT_BUFFER = 250;

const tableDimensionsMap = computed(() => {
  const map = {};
  if (!tables.value) return map;

  const hasDraftTableNames = draftTableNames.value && Object.keys(draftTableNames.value).length > 0;
  const hasDraftColNames = draftColumnNames.value && Object.keys(draftColumnNames.value).length > 0;
  const hasDraftColTypes = draftColumnTypes.value && Object.keys(draftColumnTypes.value).length > 0;

  for (const tableName in tables.value) {
    const table = tables.value[tableName];
    if (!hasDraftTableNames && !hasDraftColNames && !hasDraftColTypes) {
      map[tableName] = {
        width: calculateTableWidth(table),
        height: calculateTableHeight(table),
      };
      continue;
    }

    const effectiveDisplayName = getTableDisplayName(tableName);
    const effectiveColumns = (hasDraftColNames || hasDraftColTypes)
      ? table.columns?.map((col) => {
          const colDraftKey = `${tableName}.${col.name}`;
          const effectiveColName = draftColumnNames.value?.[colDraftKey] ?? col.name;
          const effectiveColType = draftColumnTypes.value?.[colDraftKey] ?? col.type;
          return {
            ...col,
            name: effectiveColName,
            type: effectiveColType,
          };
        })
      : table.columns;

    const tableWithEffectiveValues = {
      ...table,
      name: effectiveDisplayName && effectiveDisplayName !== table.name ? effectiveDisplayName : table.name,
      columns: effectiveColumns || table.columns,
    };
    map[tableName] = {
      width: calculateTableWidth(tableWithEffectiveValues),
      height: calculateTableHeight(tableWithEffectiveValues),
    };
  }
  return map;
});

const allTablesList = computed(() => {
  if (!tables.value) return [];
  const tableMap = tables.value;
  const order = tableOrder.value;
  if (!order || order.length === 0) {
    return Object.values(tableMap);
  }
  const ordered = [];
  const seen = new Set();
  for (const name of order) {
    if (tableMap[name] && !seen.has(name)) {
      ordered.push(tableMap[name]);
      seen.add(name);
    }
  }
  for (const name in tableMap) {
    if (!seen.has(name)) {
      ordered.push(tableMap[name]);
      seen.add(name);
    }
  }
  return ordered;
});

const visibleTableNamesSet = computed(() => {
  const tableMap = tables.value;
  if (!tableMap) return new Set();

  const allNames = Object.keys(tableMap);
  if (allNames.length <= CULLING_THRESHOLD || diagramStore.isExporting) {
    return new Set(allNames);
  }

  const size = diagramStore.viewportSize;
  if (!size || size.width === 0 || size.height === 0) {
    return new Set(allNames);
  }

  const zoom = diagramStore.zoom || 1;
  const pan = diagramStore.pan || { x: 0, y: 0 };

  const minX = -pan.x / zoom - VIEWPORT_BUFFER;
  const maxX = (size.width - pan.x) / zoom + VIEWPORT_BUFFER;
  const minY = -pan.y / zoom - VIEWPORT_BUFFER;
  const maxY = (size.height - pan.y) / zoom + VIEWPORT_BUFFER;

  const visible = new Set();
  const posMap = positions.value;
  const dimsMap = tableDimensionsMap.value;

  for (const name of allNames) {
    const pos = posMap[name];
    if (!pos) {
      visible.add(name);
      continue;
    }

    const dims = dimsMap[name] || { width: 220, height: 35 };
    const isVisible = !(
      pos.x + dims.width < minX ||
      pos.x > maxX ||
      pos.y + dims.height < minY ||
      pos.y > maxY
    );

    if (isVisible) {
      visible.add(name);
    }
  }

  return visible;
});

const renderedTablesList = computed(() => {
  const visible = visibleTableNamesSet.value;
  return allTablesList.value.filter((table) => visible.has(table.name));
});

const relationshipsList = computed(() => {
  if (!relationships.value) return [];
  return relationships.value;
});

const renderedRelationshipsList = computed(() => {
  const visible = visibleTableNamesSet.value;
  return relationshipsList.value.filter(
    (rel) => visible.has(rel.fromTable) || visible.has(rel.toTable)
  );
});

const detailLevel = computed(() => {
  if (diagramStore.isExporting) return 'full';
  return (diagramStore.zoom || 1) <= 0.30 ? 'simplified' : 'full';
});

const highlightedColumns = computed(() => {
  const highlighted = new Set();
  if (!hoveredColumn.value) return highlighted;

  const { tableName, columnName, isFk, isPk } = hoveredColumn.value;
  highlighted.add(`${tableName}.${columnName}`);

  if (isFk && relationships.value) {
    relationships.value.forEach((rel) => {
      if (rel.fromTable === tableName && rel.fromCol === columnName) {
        highlighted.add(`${rel.toTable}.${rel.toCol}`);
      }
    });
  }

  if (isPk && relationships.value) {
    relationships.value.forEach((rel) => {
      if (rel.toTable === tableName && rel.toCol === columnName) {
        highlighted.add(`${rel.fromTable}.${rel.fromCol}`);
      }
    });
  }

  return highlighted;
});

const handleColumnHover = (data) => {
  diagramStore.setHoveredColumn(data);
};

const clearSelectionOnCanvas = () => {
  if (dismissedCanvasInputOnPress) {
    dismissedCanvasInputOnPress = false;
    return;
  }
  diagramStore.clearSelection();
};

const handleSelectionArea = (area, commitFront = true) => {
  if (!tables.value) return;
  const selected = [];

  for (const tableName in tables.value) {
    const dims = tableDimensionsMap.value[tableName];
    const pos = positions.value[tableName];
    if (!pos || !dims) continue;

    const intersects = !(
      area.x2 < pos.x ||
      area.x1 > pos.x + dims.width ||
      area.y2 < pos.y ||
      area.y1 > pos.y + dims.height
    );

    if (intersects) {
      selected.push(tableName);
    }
  }

  diagramStore.setSelectedTables(selected, commitFront);
};

const isDraggingTables = ref(false);

const startDrag = (event, tableName) => {
  if (diagramStore.isPanMode) return;
  if (event.button !== 0 && event.button !== undefined) return;

  if (!event.ctrlKey && !event.metaKey) {
    event.preventDefault();
  }

  diagramStore.selectTable(tableName, event.ctrlKey || event.metaKey);

  const initialPan = diagramStore.pan;
  const initialZoom = diagramStore.zoom;
  const initialMouseX = (event.clientX - initialPan.x) / initialZoom;
  const initialMouseY = (event.clientY - initialPan.y) / initialZoom;

  const initialPositions = {};
  selectedTableNames.value.forEach((name) => {
    if (positions.value[name]) {
      initialPositions[name] = { ...positions.value[name] };
    }
  });

  let dragRafId = null;
  let latestClientX = event.clientX;
  let latestClientY = event.clientY;
  const startClientX = event.clientX;
  const startClientY = event.clientY;

  const onPointerMove = (e) => {
    latestClientX = e.clientX;
    latestClientY = e.clientY;

    if (!isDraggingTables.value && Math.hypot(e.clientX - startClientX, e.clientY - startClientY) >= 3) {
      isDraggingTables.value = true;
    }

    if (dragRafId) return;

    dragRafId = requestAnimationFrame(() => {
      dragRafId = null;
      const currentPan = diagramStore.pan;
      const currentZoom = diagramStore.zoom;
      const mouseX = (latestClientX - currentPan.x) / currentZoom;
      const mouseY = (latestClientY - currentPan.y) / currentZoom;
      const deltaX = mouseX - initialMouseX;
      const deltaY = mouseY - initialMouseY;

      selectedTableNames.value.forEach((name) => {
        const initial = initialPositions[name];
        if (initial) {
          diagramStore.updateTablePosition(name, {
            x: initial.x + deltaX,
            y: initial.y + deltaY,
          }, false);
        }
      });
    });
  };

  const onPointerUp = (e) => {
    if (e.button === 0 || e.button === undefined) {
      isDraggingTables.value = false;
      if (dragRafId) {
        cancelAnimationFrame(dragRafId);
        dragRafId = null;
      }
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);

      selectedTableNames.value.forEach((name) => {
        const currentPos = positions.value[name];
        if (currentPos) {
          diagramStore.updateTablePosition(name, {
            x: Math.round(currentPos.x),
            y: Math.round(currentPos.y),
          }, false);
        }
      });

      diagramStore.persistTablePositions();
    }
  };

  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
};

const getExportSvgElement = () => {
  if (!tables.value || Object.keys(tables.value).length === 0) {
    toastError("Nada para exportar", "Não há tabelas no diagrama");
    return null;
  }
  const svgElement = diagramCanvasRef.value?.svgRoot;
  if (!svgElement) {
    toastError("Erro na exportação", "Não foi possível acessar o diagrama");
    return null;
  }
  return svgElement;
};

const exportDiagramPNG = async () => {
  const svg = getExportSvgElement();
  if (!svg) return;

  diagramStore.setExporting(true);
  try {
    await nextTick();
    await exportPng(svg, tables.value, positions.value, isCanvasDark.value);
  } finally {
    diagramStore.setExporting(false);
  }
};

const exportDiagramSVG = async () => {
  const svg = getExportSvgElement();
  if (!svg) return;

  diagramStore.setExporting(true);
  try {
    await nextTick();
    await exportSvg(svg, tables.value, positions.value, isCanvasDark.value);
  } finally {
    diagramStore.setExporting(false);
  }
};

const focusTable = (tableName) => {
  if (!tables.value || !tables.value[tableName]) return;
  if (!diagramStore.selectedTableNames.has(tableName)) {
    diagramStore.selectTable(tableName, true);
  }
  const pos = positions.value[tableName] || { x: 0, y: 0 };
  const dims = tableDimensionsMap.value[tableName] || { width: 220, height: 99 };
  const centerX = pos.x + dims.width / 2;
  const centerY = pos.y + dims.height / 2;
  diagramCanvasRef.value?.panToCoordinates(centerX, centerY);
};

defineExpose({
  diagramCanvasRef,
  focusTable,
  exportDiagramPNG,
  exportDiagramSVG,
});
</script>

<style scoped>
.canvas-panel {
  flex: 1;
  min-width: 0;
  position: relative;
  background-color: var(--canvas-bg, #f0f2f5);
  transition: background-color 0.25s ease;
  height: 100%;
  width: 100%;
  overflow: hidden;
}

.canvas-container {
  width: 100%;
  height: 100%;
}

.relationships-layer,
.tables-layer {
  isolation: isolate;
}

.connection-draft-line {
  fill: none;
  stroke: var(--diagram-line-active, #192747);
  stroke-width: 2px;
  stroke-dasharray: 6 4;
  opacity: 0.72;
  transition: opacity 0.14s ease, stroke-width 0.14s ease;
  animation: draftDashFlow 0.6s linear infinite;
}

.connection-draft-layer.is-snapped .connection-draft-line {
  stroke-width: 2.5px;
  opacity: 1;
}

.connection-draft-dot {
  fill: var(--diagram-line-active, #192747);
  stroke: var(--diagram-table-bg, #ffffff);
  stroke-width: 1.5px;
  transform-box: fill-box;
  transform-origin: center;
  transition: transform 0.14s cubic-bezier(0.2, 0, 0, 1);
}

.connection-draft-layer.is-snapped .connection-draft-dot {
  transform: scale(1.18);
}

@keyframes draftDashFlow {
  to {
    stroke-dashoffset: -10;
  }
}

.install-button-wrapper {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 30;
}

.canvas-empty-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  pointer-events: none;
  z-index: 20;
}

.canvas-empty-content {
  text-align: center;
  color: var(--clr-text);
  padding: 24px 32px;
  max-width: 460px;
  width: min(92%, 460px);
}

.canvas-empty-icon {
  margin-bottom: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.canvas-empty-title {
  margin: 6px 0;
  font-size: 19px;
  color: var(--clr-text);
  font-weight: 700;
}

.canvas-empty-desc {
  margin: 0;
  color: var(--clr-text-muted);
  font-size: 14px;
}

.empty-state-fade-enter-active,
.empty-state-fade-leave-active {
  transition: opacity 0.22s ease, transform 0.22s ease;
}

.empty-state-fade-enter-from,
.empty-state-fade-leave-to {
  opacity: 0;
  transform: scale(0.98);
}

.global-stamp-preview-host {
  position: fixed;
  pointer-events: none;
  z-index: 9999;
}

.global-stamp-preview {
  position: absolute;
  top: 0;
  left: 0;
  pointer-events: none;
}

.stamp-preview-fade-enter-active,
.stamp-preview-fade-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}

.stamp-preview-fade-enter-from,
.stamp-preview-fade-leave-to {
  opacity: 0;
  transform: scale(0.95);
}
</style>
