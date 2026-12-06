<template>
  <g
    class="relationship-line"
    :class="{
      'is-active': isActive,
      'is-hovered': isHovered,
      'is-pressed': isPressed,
      'is-selected': isSelected,
      'is-flow-animated': isFlowAnimated,
      'is-simplified': detailLevel === 'simplified'
    }"
  >
    <path
      v-if="detailLevel === 'full'"
      :d="pathData"
      class="connector-hitbox"
      @mouseenter="onHover"
      @mouseleave="onUnhover"
      @pointerdown.stop="isPressed = true"
      @pointerup="isPressed = false"
      @pointercancel="isPressed = false"
      @click.stop="onSelect"
    />

    <path
      :key="`visual-${relationship.cardinality}`"
      :d="pathData"
      class="connector-visual"
      :marker-start="markerStart"
      :marker-end="markerEnd"
    />

    <template v-if="detailLevel === 'full'">
      <path v-if="isFlowAnimated" :d="pathData" class="connector-flow" />

      <!-- Labels de Cardinalidade -->
      <text
        :key="`start-${relationship.cardinality}`"
        :x="labelPositions.start.x"
        :y="labelPositions.start.y"
        class="cardinality-label"
        :class="{ 'cardinality-hover': isActive }"
      >
        {{ cardinalityStart }}
      </text>

      <text
        :key="`end-${relationship.cardinality}`"
        :x="labelPositions.end.x"
        :y="labelPositions.end.y"
        class="cardinality-label"
        :class="{ 'cardinality-hover': isActive }"
      >
        {{ cardinalityEnd }}
      </text>
    </template>
  </g>
</template>

<script setup>
import { ref, computed } from "vue";
import {
  calculateRelationshipPath,
  calculateLabelPositions,
  getMarkerForCardinality,
  getCardinalityText,
} from "@/domain/diagram/pathRouter";

const props = defineProps({
  relationship: { type: Object, required: true },
  fromTable: { type: Object, required: true },
  fromPos: { type: Object, required: true },
  toTable: { type: Object, required: true },
  toPos: { type: Object, required: true },
  fromTableWidth: { type: Number, required: true },
  toTableWidth: { type: Number, required: true },
  headerHeight: { type: Number, default: 35 },
  rowHeight: { type: Number, default: 32 },
  sourceOffsetY: { type: Number, default: 0 },
  targetOffsetY: { type: Number, default: 0 },
  routeOffsetIndex: { type: Number, default: 0 },
  selectedTables: { type: Set, default: () => new Set() },
  hoveredColumn: { type: Object, default: null },
  detailLevel: { type: String, default: "full" },
  isSelected: { type: Boolean, default: false },
});

const emit = defineEmits(["select"]);

const isHovered = ref(false);
const isPressed = ref(false);

const isActive = computed(() => {
  if (props.isSelected || isHovered.value) return true;

  if (
    props.selectedTables.has(props.relationship.fromTable) ||
    props.selectedTables.has(props.relationship.toTable)
  ) {
    return true;
  }

  if (props.hoveredColumn) {
    const { tableName, columnName, isFk, isPk } = props.hoveredColumn;
    const rel = props.relationship;

    const isRelated =
      (isFk && tableName === rel.fromTable && columnName === rel.fromCol) ||
      (isPk && tableName === rel.toTable && columnName === rel.toCol);

    return isRelated;
  }

  return false;
});

const isFlowAnimated = computed(() => {
  if (!isActive.value) return false;
  if (props.isSelected || isHovered.value || props.hoveredColumn) return true;
  return props.selectedTables.size <= 10;
});

const onSelect = (event) => {
  emit("select", {
    relationship: props.relationship,
    position: { x: event.clientX, y: event.clientY },
  });
};

const onHover = () => {
  isHovered.value = true;
};

const onUnhover = () => {
  isHovered.value = false;
  isPressed.value = false;
};

const markerStart = computed(() => {
  const base = getMarkerForCardinality(props.relationship.cardinality, "start");
  return isActive.value ? `url(#${base}Hover)` : `url(#${base})`;
});

const markerEnd = computed(() => {
  const base = getMarkerForCardinality(props.relationship.cardinality, "end");
  return isActive.value ? `url(#${base}Hover)` : `url(#${base})`;
});

const cardinalityStart = computed(() =>
  getCardinalityText(props.relationship.cardinality, "start")
);

const cardinalityEnd = computed(() =>
  getCardinalityText(props.relationship.cardinality, "end")
);

const routerOptions = computed(() => ({
  fromTableWidth: props.fromTableWidth,
  toTableWidth: props.toTableWidth,
  headerHeight: props.headerHeight,
  rowHeight: props.rowHeight,
  sourceOffsetY: props.sourceOffsetY,
  targetOffsetY: props.targetOffsetY,
  index: props.routeOffsetIndex,
}));

const pathData = computed(() =>
  calculateRelationshipPath(props.fromTable, props.fromPos, props.toTable, props.toPos, props.relationship, routerOptions.value)
);

const labelPositions = computed(() =>
  calculateLabelPositions(props.fromTable, props.fromPos, props.toTable, props.toPos, props.relationship, routerOptions.value)
);
</script>

<style scoped>
:deep(svg) {
  overflow: visible;
}

.connector-hitbox {
  fill: none;
  stroke: transparent;
  stroke-width: 25px;
  cursor: pointer;
}

.connector-visual {
  fill: none;
  stroke: var(--ref-color, #7f8c8d);
  stroke-width: 2px;
  pointer-events: none;
  transition: stroke 0.16s ease-out, stroke-width 0.14s ease-out, filter 0.16s ease-out;
  animation: connectorSwapFade 0.16s ease-out;
}

@keyframes connectorSwapFade {
  from {
    opacity: 0.45;
  }
  to {
    opacity: 1;
  }
}

.relationship-line.is-active .connector-visual {
  stroke: var(--diagram-line-active, #192747);
  stroke-width: 2px;
  filter: drop-shadow(0 0 2px var(--diagram-line-shadow, rgba(25, 39, 71, 0.5)));
}

.relationship-line.is-hovered .connector-visual,
.relationship-line.is-selected .connector-visual {
  stroke-width: 2.35px;
}

.relationship-line.is-hovered .connector-flow,
.relationship-line.is-selected .connector-flow {
  stroke-width: 2.1px;
}

.relationship-line.is-hovered .cardinality-label.cardinality-hover,
.relationship-line.is-selected .cardinality-label.cardinality-hover {
  transform: scale(1.06);
}

.relationship-line.is-pressed .connector-visual {
  stroke-width: 1.9px;
  opacity: 0.78;
}

.relationship-line.is-pressed .cardinality-label.cardinality-hover {
  transform: scale(0.96);
}

.relationship-line.is-simplified .connector-visual {
  filter: none;
}

@keyframes flowDash {
  to {
    stroke-dashoffset: 40px;
  }
}

.connector-flow {
  fill: none;
  stroke: var(--diagram-line-flow, #4facfe);
  stroke-width: 2px;
  pointer-events: none;
  stroke-dasharray: 3 10;
  opacity: 0;
  transition: opacity 0.16s ease-out;
}

.relationship-line.is-flow-animated .connector-flow {
  opacity: 0.85;
  animation: flowDash 2.5s linear infinite;
}

.cardinality-label {
  font-size: 14px;
  fill: var(--ref-color, #7f8c8d);
  font-weight: 700;
  font-family: var(--diagram-font, "Segoe UI", sans-serif);
  pointer-events: none;
  user-select: none;
  opacity: 0;
  transform: scale(0.85);
  transform-box: fill-box;
  transform-origin: center center;
  transition: opacity 0.16s ease-out, transform 0.16s ease-out, fill 0.16s ease-out;
}

.cardinality-label.cardinality-hover {
  opacity: 1;
  transform: scale(1);
  fill: var(--diagram-line-active, #192747);
}

.relationship-line {
  transition: transform 0.15s ease-out;
  transform-origin: center center;
  animation: relLineFadeIn 0.16s ease-out;
}

@keyframes relLineFadeIn {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.cardinality-label.cardinality-hover {
  animation: cardinalityLabelPop 0.16s cubic-bezier(0.2, 0, 0, 1);
}

@keyframes cardinalityLabelPop {
  from {
    opacity: 0.4;
    transform: scale(0.84);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
</style>
