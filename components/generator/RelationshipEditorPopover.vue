<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { ArrowRight, GitFork, GripVertical, Trash2, X } from 'lucide-vue-next';
import type { Relationship } from '@/domain/models/databaseSchema';
import type { EditableRelationshipCardinality } from '@/domain/sql/relationshipModifier';

interface CardinalityOption {
  value: EditableRelationshipCardinality;
  notation: string;
  label: string;
  hint: string;
}

const CARDINALITY_OPTIONS: CardinalityOption[] = [
  { value: 'zero-to-many', notation: '1 : 0..N', label: 'Um para zero ou muitos', hint: 'Obrigatório' },
  { value: 'optional-many', notation: '0..1 : 0..N', label: 'Zero ou um para zero ou muitos', hint: 'Opcional' },
  { value: 'one-to-one', notation: '1 : 1', label: 'Um para um', hint: 'Obrigatório' },
  { value: 'zero-to-one', notation: '1 : 0..1', label: 'Um para zero ou um', hint: 'Opcional' },
  { value: 'inheritance', notation: 'IS-A', label: 'Herança', hint: 'PK = FK' },
  { value: 'many-to-many', notation: 'N : N', label: 'Muitos para muitos', hint: 'PK composta' },
];

const props = withDefaults(
  defineProps<{
    relationship: Relationship | null;
    position: { x: number; y: number } | null;
    theme?: 'light' | 'dark';
    canBeManyToMany?: boolean;
  }>(),
  {
    theme: 'light',
    canBeManyToMany: false,
  }
);

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'changeCardinality', cardinality: EditableRelationshipCardinality): void;
  (e: 'remove'): void;
}>();

const popoverRef = ref<HTMLElement | null>(null);
const dragPos = ref<{ x: number; y: number } | null>(null);
const isDragging = ref(false);
let dragOffset = { x: 0, y: 0 };

const isOpen = computed(() => Boolean(props.relationship && props.position));

const isOptionDisabled = (value: EditableRelationshipCardinality) =>
  value === 'many-to-many' && !props.canBeManyToMany && props.relationship?.cardinality !== 'many-to-many';

const handleOptionClick = (value: EditableRelationshipCardinality) => {
  if (isOptionDisabled(value)) return;
  emit('changeCardinality', value);
};

const clampPosition = (x: number, y: number) => {
  const width = popoverRef.value?.offsetWidth || 384;
  const height = popoverRef.value?.offsetHeight || 290;
  const margin = 12;
  const maxX = typeof window !== 'undefined' ? Math.max(margin, window.innerWidth - width - margin) : x;
  const maxY = typeof window !== 'undefined' ? Math.max(margin, window.innerHeight - height - margin) : y;

  return {
    x: Math.max(margin, Math.min(x, maxX)),
    y: Math.max(margin, Math.min(y, maxY)),
  };
};

watch(
  () => props.position,
  (pos) => {
    if (!pos) {
      dragPos.value = null;
      return;
    }
    dragPos.value = clampPosition(pos.x - 192, pos.y + 14);
  },
  { immediate: true }
);

const popoverStyle = computed(() => {
  if (!dragPos.value) return {};
  return {
    transform: `translate3d(${Math.round(dragPos.value.x)}px, ${Math.round(dragPos.value.y)}px, 0)`,
  };
});

const onHeaderPointerDown = (event: PointerEvent) => {
  if (event.button !== 0 || !dragPos.value) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('button')) return;

  isDragging.value = true;
  dragOffset = {
    x: event.clientX - dragPos.value.x,
    y: event.clientY - dragPos.value.y,
  };
  document.body.style.userSelect = 'none';
  window.addEventListener('pointermove', onHeaderPointerMove);
  window.addEventListener('pointerup', onHeaderPointerUp);
  window.addEventListener('pointercancel', onHeaderPointerUp);
};

const onHeaderPointerMove = (event: PointerEvent) => {
  if (!isDragging.value) return;
  dragPos.value = clampPosition(event.clientX - dragOffset.x, event.clientY - dragOffset.y);
};

const onHeaderPointerUp = () => {
  if (!isDragging.value) return;
  isDragging.value = false;
  document.body.style.userSelect = '';
  window.removeEventListener('pointermove', onHeaderPointerMove);
  window.removeEventListener('pointerup', onHeaderPointerUp);
  window.removeEventListener('pointercancel', onHeaderPointerUp);
};

const handleOutsidePointerDown = (event: PointerEvent) => {
  if (!isOpen.value || isDragging.value) return;
  const target = event.target as HTMLElement | null;
  if (target && (popoverRef.value?.contains(target) || target.closest('.diagram-toolbar'))) return;
  emit('close');
};

const handleKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && isOpen.value) {
    event.stopPropagation();
    emit('close');
  }
};

const addListeners = () => {
  document.addEventListener('pointerdown', handleOutsidePointerDown, true);
  window.addEventListener('keydown', handleKeydown);
};

const removeListeners = () => {
  document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
  window.removeEventListener('keydown', handleKeydown);
};

watch(isOpen, (open) => {
  if (open) {
    addListeners();
  } else {
    onHeaderPointerUp();
    removeListeners();
  }
});

onBeforeUnmount(() => {
  onHeaderPointerUp();
  removeListeners();
});
</script>

<template>
  <Transition name="rel-popover-fade">
    <div
      v-if="isOpen && relationship"
        ref="popoverRef"
        class="rel-editor-popover"
        :class="[
          `rel-editor-popover--${theme}`,
          { 'is-dragging': isDragging }
        ]"
        :style="popoverStyle"
        role="dialog"
        aria-label="Editar relacionamento"
        @pointerdown.stop
        @mousedown.stop
      >
        <div class="rel-popover-surface">
        <div
          class="rel-popover-header"
          @pointerdown="onHeaderPointerDown"
        >
          <v-tooltip
            text="Arrastar janela"
            location="top"
            :theme="theme"
            :disabled="isDragging"
          >
            <template #activator="{ props: tooltipProps }">
              <span v-bind="tooltipProps" class="rel-drag-grip" aria-hidden="true">
                <GripVertical :size="13" />
              </span>
            </template>
          </v-tooltip>
          <div class="rel-endpoints">
            <span class="rel-endpoint">{{ relationship.toTable }}.<strong class="rel-col-pk">{{ relationship.toCol }}</strong></span>
            <ArrowRight :size="12" :stroke-width="2.25" class="rel-arrow" aria-hidden="true" />
            <span class="rel-endpoint">{{ relationship.fromTable }}.<strong class="rel-col-fk">{{ relationship.fromCol }}</strong></span>
          </div>
          <v-tooltip text="Fechar" location="top" :theme="theme">
            <template #activator="{ props: tooltipProps }">
              <button
                v-bind="tooltipProps"
                v-ripple
                type="button"
                class="rel-close-btn"
                aria-label="Fechar"
                @click="emit('close')"
              >
                <X :size="14" />
              </button>
            </template>
          </v-tooltip>
        </div>

        <div class="rel-section-label">
          <GitFork :size="12" aria-hidden="true" />
          <span>Cardinalidade</span>
        </div>
        <div class="rel-options-list" role="radiogroup" aria-label="Cardinalidade do relacionamento">
          <v-tooltip
            v-for="opt in CARDINALITY_OPTIONS"
            :key="opt.value"
            text="Para usar N : N, a tabela precisa ter pelo menos 2 chaves estrangeiras (FK)"
            location="top"
            :theme="theme"
            :disabled="!isOptionDisabled(opt.value)"
          >
            <template #activator="{ props: tooltipProps }">
              <button
                v-bind="tooltipProps"
                v-ripple="!isOptionDisabled(opt.value)"
                type="button"
                class="rel-option-row"
                :class="{
                  'is-active': relationship.cardinality === opt.value,
                  'is-disabled': isOptionDisabled(opt.value)
                }"
                :aria-disabled="isOptionDisabled(opt.value) ? 'true' : undefined"
                @click="handleOptionClick(opt.value)"
              >
                <span class="rel-option-badge">{{ opt.notation }}</span>
                <span class="rel-option-label">{{ opt.label }}</span>
                <span class="rel-option-hint">{{ opt.hint }}</span>
              </button>
            </template>
          </v-tooltip>
        </div>

        <div class="rel-popover-footer">
          <button
            v-ripple
            type="button"
            class="rel-delete-btn"
            @click="emit('remove')"
          >
            <Trash2 :size="13" />
            <span>Excluir relacionamento</span>
          </button>
        </div>
        </div>
      </div>
    </Transition>
</template>

<style scoped>
.rel-editor-popover {
  position: fixed;
  top: 0;
  left: 0;
  width: max-content;
  min-width: 340px;
  max-width: calc(100vw - 24px);
  z-index: 1000;
  user-select: none;
  font-family: inherit;
  will-change: transform;
}

.rel-popover-surface {
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--rel-bg);
  color: var(--rel-text);
  box-shadow: var(--rel-shadow);
  transition: background-color 0.2s ease, color 0.2s ease, box-shadow 0.18s ease, transform 0.15s cubic-bezier(0.2, 0, 0, 1);
}

.rel-editor-popover.is-dragging .rel-popover-surface {
  transform: translateY(-2px);
}

.rel-editor-popover--light.is-dragging .rel-popover-surface {
  box-shadow: 0 18px 36px rgba(0, 0, 0, 0.2);
}

.rel-editor-popover--dark.is-dragging .rel-popover-surface {
  box-shadow: 0 20px 40px rgba(0, 0, 0, 0.65);
}

.rel-editor-popover--light {
  --rel-bg: #ffffff;
  --rel-text: #1f1f1f;
  --rel-shadow: 0 12px 28px rgba(0, 0, 0, 0.14);
  --rel-muted: #5e6368;
  --rel-surface: #eceff2;
  --rel-row-hover: rgba(0, 0, 0, 0.035);
  --rel-surface-hover: #e2e6ea;
  --rel-border: rgba(0, 0, 0, 0.08);
  --rel-arrow-color: #192747;
  --rel-active-bg: rgba(52, 152, 219, 0.12);
  --rel-active-bg-hover: rgba(52, 152, 219, 0.2);
  --rel-active-badge: #192747;
}

.rel-editor-popover--dark {
  --rel-bg: #222222;
  --rel-text: #f0f0f0;
  --rel-shadow: 0 14px 32px rgba(0, 0, 0, 0.5);
  --rel-muted: #9aa0a6;
  --rel-surface: #303030;
  --rel-row-hover: rgba(255, 255, 255, 0.045);
  --rel-surface-hover: #3d3d3d;
  --rel-border: rgba(255, 255, 255, 0.08);
  --rel-arrow-color: #4facfe;
  --rel-active-bg: rgba(79, 172, 254, 0.14);
  --rel-active-bg-hover: rgba(79, 172, 254, 0.22);
  --rel-active-badge: #255399;
}

.rel-popover-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-bottom: 8px;
  margin-bottom: 8px;
  border-bottom: 1px solid var(--rel-border);
  cursor: grab;
  touch-action: none;
}

.rel-editor-popover.is-dragging .rel-popover-header {
  cursor: grabbing;
}

.rel-drag-grip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 5px;
  color: var(--rel-muted);
  opacity: 0.55;
  flex-shrink: 0;
  margin-left: -4px;
  transition: opacity 0.14s ease, background-color 0.14s ease, color 0.14s ease, transform 0.1s ease;
}

.rel-popover-header:hover .rel-drag-grip {
  opacity: 1;
  background: var(--rel-surface);
  color: inherit;
}

.rel-editor-popover.is-dragging .rel-drag-grip {
  opacity: 1;
  background: var(--rel-surface-hover);
  transform: scale(0.92);
}

.rel-endpoints {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  flex: 1;
  font-size: 11.5px;
  color: var(--rel-muted);
  overflow: hidden;
}

.rel-endpoint {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.rel-endpoint strong {
  font-weight: 600;
}

.rel-col-pk {
  color: #1abc9c;
}

.rel-col-fk {
  color: #3498db;
}

.rel-arrow {
  flex-shrink: 0;
  color: var(--rel-arrow-color);
}

.rel-close-btn {
  position: relative;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--rel-muted);
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.14s ease, color 0.14s ease, transform 0.1s ease;
}

.rel-close-btn:hover {
  background: var(--rel-surface);
  color: inherit;
}

.rel-close-btn:active {
  transform: scale(0.88);
}

.rel-section-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 600;
  color: var(--rel-muted);
  margin-bottom: 6px;
}

.rel-options-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 8px;
}

.rel-option-row {
  position: relative;
  overflow: hidden;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 8px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease, transform 0.1s ease;
}

.rel-option-row:hover {
  background: var(--rel-row-hover);
}

.rel-option-row:not(.is-active):not(.is-disabled):hover .rel-option-badge {
  background: var(--rel-surface-hover);
}

.rel-option-row:active {
  transform: scale(0.985);
}

.rel-option-row.is-active {
  background: var(--rel-active-bg);
}

.rel-option-row.is-active:hover {
  background: var(--rel-active-bg-hover);
}

.rel-option-row.is-disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.rel-option-row.is-disabled:hover,
.rel-option-row.is-disabled:active {
  background: transparent;
  transform: none;
}

.rel-option-badge {
  width: 84px;
  text-align: center;
  padding: 2px 5px;
  border-radius: 5px;
  background: var(--rel-surface);
  font-family: 'JetBrains Mono', 'Fira Code', monospace;
  font-size: 10.5px;
  font-weight: 700;
  color: var(--rel-muted);
  flex-shrink: 0;
  transition: background-color 0.18s ease, color 0.18s ease, transform 0.15s cubic-bezier(0.2, 0, 0, 1);
}

.rel-option-row.is-active .rel-option-badge {
  background: var(--rel-active-badge);
  color: #ffffff;
}

.rel-option-label {
  font-size: 11.5px;
  font-weight: 500;
  flex: 1;
  white-space: nowrap;
}

.rel-option-hint {
  font-size: 10px;
  color: var(--rel-muted);
  flex-shrink: 0;
}

.rel-popover-footer {
  padding-top: 8px;
  border-top: 1px solid var(--rel-border);
}

.rel-delete-btn {
  position: relative;
  overflow: hidden;
  width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #ef4444;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.14s ease, transform 0.1s ease;
}

.rel-delete-btn:hover {
  background: rgba(239, 68, 68, 0.12);
}

.rel-delete-btn:active {
  transform: scale(0.98);
}

.rel-popover-fade-enter-active,
.rel-popover-fade-leave-active {
  transition: opacity 0.14s ease;
}

.rel-popover-fade-enter-active .rel-popover-surface,
.rel-popover-fade-leave-active .rel-popover-surface {
  transition: transform 0.14s ease;
}

.rel-popover-fade-enter-from,
.rel-popover-fade-leave-to {
  opacity: 0;
}

.rel-popover-fade-enter-from .rel-popover-surface,
.rel-popover-fade-leave-to .rel-popover-surface {
  transform: translateY(-4px) scale(0.97);
}
</style>
