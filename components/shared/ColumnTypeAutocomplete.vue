<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch, type ComponentPublicInstance } from 'vue';
import type { SqlDialect } from '@/domain/sql/parser';
import { getColumnTypesForDialect } from '@/domain/sql/dialectTypes';

interface Props {
  modelValue: string;
  dialect: SqlDialect;
  theme?: 'light' | 'dark';
  activator?: HTMLElement | null;
}

const props = withDefaults(defineProps<Props>(), {
  theme: 'light',
});

const emit = defineEmits<{
  (e: 'select', value: string): void;
}>();

const isMenuOpen = ref(false);
const highlightedIndex = ref(-1);
const activatorEl = ref<HTMLElement | null>(null);
const menuRef = ref<HTMLElement | null>(null);
const frozenTypes = ref<string[]>([]);
const menuStyle = ref<Record<string, string>>({});

const allTypes = computed(() => getColumnTypesForDialect(props.dialect));

const filteredTypes = computed(() => {
  const query = props.modelValue.trim().toLowerCase();
  if (!query) return allTypes.value;
  return allTypes.value.filter((t) => t.toLowerCase().includes(query));
});

const isMenuVisible = computed(() => isMenuOpen.value && filteredTypes.value.length > 0);

const displayedTypes = computed(() => (isMenuVisible.value ? filteredTypes.value : frozenTypes.value));

const setActivatorRef = (el: Element | ComponentPublicInstance | null) => {
  activatorEl.value = el instanceof HTMLElement ? el : null;
};

const menuProps = {
  ref: setActivatorRef,
};

const getEffectiveActivator = (): HTMLElement | null => props.activator || activatorEl.value;

const updatePosition = () => {
  const el = getEffectiveActivator();
  if (!el) return;

  const rect = el.getBoundingClientRect();
  const maxMenuHeight = 220;
  const gap = 4;
  const spaceBelow = window.innerHeight - rect.bottom;
  const placeAbove = spaceBelow < maxMenuHeight + gap && rect.top > spaceBelow;
  const right = Math.max(8, window.innerWidth - rect.right);

  if (placeAbove) {
    menuStyle.value = {
      position: 'fixed',
      bottom: `${window.innerHeight - rect.top + gap}px`,
      right: `${right}px`,
      minWidth: '150px',
      zIndex: '2400',
    };
  } else {
    menuStyle.value = {
      position: 'fixed',
      top: `${rect.bottom + gap}px`,
      right: `${right}px`,
      minWidth: '150px',
      zIndex: '2400',
    };
  }
};

watch(filteredTypes, (next, prev) => {
  if (isMenuOpen.value && next.length === 0 && prev && prev.length > 0) {
    frozenTypes.value = prev;
  }
  highlightedIndex.value = -1;
  if (isMenuVisible.value) {
    nextTick(updatePosition);
  }
});

const scrollHighlightedIntoView = () => {
  nextTick(() => {
    const el = menuRef.value?.querySelector('.is-highlighted');
    el?.scrollIntoView({ block: 'nearest' });
  });
};

watch(
  () => props.activator,
  () => {
    if (isMenuOpen.value) {
      highlightedIndex.value = -1;
      nextTick(updatePosition);
    }
  }
);

const openMenu = () => {
  updatePosition();
  if (!isMenuOpen.value) {
    isMenuOpen.value = true;
  }
};

const closeMenu = () => {
  if (isMenuOpen.value) {
    frozenTypes.value = filteredTypes.value;
    isMenuOpen.value = false;
  }
  highlightedIndex.value = -1;
};

const handleOutsidePress = (event: Event) => {
  if (!isMenuOpen.value) return;
  const target = event.target as Node | null;
  if (!target) return;
  if (menuRef.value?.contains(target)) return;
  const currentActivator = getEffectiveActivator();
  if (currentActivator?.contains(target)) return;

  closeMenu();
  const activeInput = currentActivator instanceof HTMLInputElement
    ? currentActivator
    : currentActivator?.querySelector('input');
  if (activeInput && document.activeElement === activeInput) {
    activeInput.blur();
  }
};

const handleOutsideWheel = (event: WheelEvent) => {
  if (!isMenuOpen.value) return;
  const target = event.target as Node | null;
  if (target && menuRef.value?.contains(target)) return;

  closeMenu();
  const currentActivator = getEffectiveActivator();
  const activeInput = currentActivator instanceof HTMLInputElement
    ? currentActivator
    : currentActivator?.querySelector('input');
  if (activeInput && document.activeElement === activeInput) {
    activeInput.blur();
  }
};

const handleViewportChange = () => {
  if (isMenuOpen.value) {
    updatePosition();
  }
};

const addGlobalListeners = () => {
  document.addEventListener('pointerdown', handleOutsidePress, true);
  document.addEventListener('mousedown', handleOutsidePress, true);
  document.addEventListener('wheel', handleOutsideWheel, { capture: true, passive: true });
  window.addEventListener('resize', handleViewportChange);
  window.addEventListener('scroll', handleViewportChange, true);
};

const removeGlobalListeners = () => {
  document.removeEventListener('pointerdown', handleOutsidePress, true);
  document.removeEventListener('mousedown', handleOutsidePress, true);
  document.removeEventListener('wheel', handleOutsideWheel, true);
  window.removeEventListener('resize', handleViewportChange);
  window.removeEventListener('scroll', handleViewportChange, true);
};

watch(isMenuOpen, (open) => {
  if (open) {
    addGlobalListeners();
  } else {
    removeGlobalListeners();
  }
});

onBeforeUnmount(() => {
  removeGlobalListeners();
});

const handleSelect = (type: string) => {
  closeMenu();
  emit('select', type);
};

const handleKeydown = (event: KeyboardEvent) => {
  const total = filteredTypes.value.length;

  if (event.key === 'Enter') {
    event.preventDefault();
    event.stopPropagation();
    if (isMenuOpen.value && highlightedIndex.value >= 0 && total > 0) {
      handleSelect(filteredTypes.value[highlightedIndex.value]);
    } else {
      closeMenu();
    }
    const target = event.target as HTMLElement | null;
    nextTick(() => target?.blur());
    return;
  }

  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    return;
  }

  if (total === 0) return;

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    event.stopPropagation();
    if (!isMenuOpen.value) {
      openMenu();
    }
    highlightedIndex.value = (highlightedIndex.value + 1) % total;
    scrollHighlightedIntoView();
    return;
  }

  if (event.key === 'ArrowUp') {
    event.preventDefault();
    event.stopPropagation();
    if (!isMenuOpen.value) {
      openMenu();
    }
    highlightedIndex.value = highlightedIndex.value <= 0 ? total - 1 : highlightedIndex.value - 1;
    scrollHighlightedIntoView();
  }
};

defineExpose({
  open: openMenu,
  close: closeMenu,
  onKeydown: handleKeydown,
});
</script>

<template>
  <slot
    :menu-props="menuProps"
    :open="openMenu"
    :close="closeMenu"
    :on-keydown="handleKeydown"
  />

  <Teleport to="body">
    <Transition name="column-type-fade">
      <div
        v-if="isMenuVisible"
        ref="menuRef"
        class="column-type-menu"
        :class="`column-type-menu--${theme}`"
        :style="menuStyle"
        @mousedown.prevent
        @pointerdown.stop
        @mouseleave="highlightedIndex = -1"
      >
        <v-list density="compact" :theme="theme">
          <v-list-item
            v-for="(item, index) in displayedTypes"
            :key="item"
            :active="item.toUpperCase() === modelValue.trim().toUpperCase()"
            :class="{ 'is-highlighted': index === highlightedIndex }"
            @mouseenter="highlightedIndex = index"
            @mousedown.prevent="handleSelect(item)"
          >
            <v-list-item-title>{{ item }}</v-list-item-title>
          </v-list-item>
        </v-list>
      </div>
    </Transition>
  </Teleport>
</template>

<style>
.column-type-fade-enter-active,
.column-type-fade-leave-active {
  transition: opacity 0.14s ease, transform 0.14s ease;
}

.column-type-fade-enter-from,
.column-type-fade-leave-to {
  opacity: 0;
  transform: translateY(-3px);
}

.column-type-menu .v-list {
  padding: 4px !important;
  border-radius: 8px !important;
  max-height: 220px !important;
  overflow-y: auto !important;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18) !important;
}

@supports not selector(::-webkit-scrollbar) {
  .column-type-menu .v-list {
    scrollbar-width: thin;
  }
}

.column-type-menu .v-list::-webkit-scrollbar {
  width: 5px;
}

.column-type-menu .v-list::-webkit-scrollbar-button {
  display: none;
  width: 0;
  height: 0;
}

.column-type-menu .v-list::-webkit-scrollbar-track {
  background: transparent;
}

.column-type-menu--dark .v-list::-webkit-scrollbar-thumb {
  background-color: rgba(255, 255, 255, 0.18);
  border-radius: 999px;
}

.column-type-menu--dark .v-list::-webkit-scrollbar-thumb:hover {
  background-color: rgba(255, 255, 255, 0.32);
}

.column-type-menu--light .v-list::-webkit-scrollbar-thumb {
  background-color: rgba(0, 0, 0, 0.16);
  border-radius: 999px;
}

.column-type-menu--light .v-list::-webkit-scrollbar-thumb:hover {
  background-color: rgba(0, 0, 0, 0.28);
}

.column-type-menu .v-list-item {
  min-height: 28px !important;
  padding: 0 8px !important;
  border-radius: 6px !important;
  cursor: pointer !important;
  transition: background-color 0.12s ease !important;
}

.column-type-menu--dark .v-list-item {
  color: #f0f0f0 !important;
}

.column-type-menu--light .v-list-item {
  color: #1f1f1f !important;
}

.column-type-menu--dark .v-list-item:hover,
.column-type-menu--dark .v-list-item.is-highlighted {
  background-color: rgba(26, 186, 156, 0.15) !important;
  color: #1aba9c !important;
}

.column-type-menu--light .v-list-item:hover,
.column-type-menu--light .v-list-item.is-highlighted {
  background-color: rgba(26, 186, 156, 0.12) !important;
  color: #1aba9c !important;
}

.column-type-menu .v-list-item-title {
  font-family: 'JetBrains Mono', 'Fira Code', monospace !important;
  font-size: 11px !important;
  line-height: 1.3 !important;
}

.column-type-menu--dark .v-list {
  background: #1f1f1f !important;
  border: none !important;
  box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5) !important;
}

.column-type-menu--light .v-list {
  background: #ffffff !important;
  border: none !important;
}
</style>
