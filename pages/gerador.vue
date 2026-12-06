<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import GeneratorToolbar from '~/components/generator/GeneratorToolbar.vue';
import MonacoEditorPanel from '~/components/generator/MonacoEditorPanel.vue';
import DiagramWorkspace from '~/components/generator/DiagramWorkspace.vue';
import ModelingSidebarPanel from '~/components/generator/ModelingSidebarPanel.vue';
import ProblemsPanel from '~/components/shared/ProblemsPanel.vue';
import AlertModal from '~/components/shared/AlertModal.vue';
import Toast from '~/components/shared/Toast.vue';
import { useDiagram, DEFAULT_SQL } from "@/composables/useDiagram";
import { useDiagramStorage } from "@/composables/useDiagramStorage";
import { ChevronRight, ChevronLeft } from 'lucide-vue-next';
import { useGeneratorTheme } from "@/composables/useGeneratorTheme";
import { toastSuccess, toastError } from "@/services/toastService";
import { showConfirm } from "@/services/alertService";
import { downloadFile } from "@/utils/helpers";

// Metadata
useHead({
  title: 'Gerador BrDiagrama - Crie Diagramas ER a partir de SQL Online | Gratuito e Offline',
  link: [
    { rel: 'canonical', href: 'https://brdiagrama.com/gerador' }
  ],
  meta: [
    { name: 'description', content: 'Gerador online gratuito para converter SQL (CREATE TABLE) em diagramas ER automaticamente. Detecta relacionamentos 1:1, 1:N, N:N e herança. Funciona 100% offline no navegador.' },
    { property: 'og:url', content: 'https://brdiagrama.com/gerador' },
    { property: 'og:title', content: 'Gerador BrDiagrama - Transforme SQL em Diagramas ER Online' },
    { property: 'og:description', content: 'Gerador online gratuito e offline. Cole seu SQL, visualize o diagrama instantaneamente. Detecta relacionamentos automaticamente. Exporte em PNG ou SVG.' },
    { property: 'og:image', content: 'https://brdiagrama.com/og-cover-social.png' },
    { name: 'twitter:url', content: 'https://brdiagrama.com/gerador' },
    { name: 'twitter:title', content: 'Gerador BrDiagrama - SQL para Diagrama ER Instantâneo' },
    { name: 'twitter:description', content: 'Gerador online gratuito. Cole SQL, visualize o diagrama. Detecta cardinalidade automaticamente. 100% offline e sem cadastro.' },
    { name: 'twitter:image', content: 'https://brdiagrama.com/og-cover-social.png' }
  ],
  script: [
    {
      type: 'application/ld+json',
      innerHTML: JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'WebApplication',
        name: 'BrDiagrama Gerador',
        alternateName: 'Gerador de Diagramas ER Online',
        url: 'https://brdiagrama.com/gerador',
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Web Browser',
        description: 'Gerador online gratuito que transforma código SQL (DDL) em diagramas ER visuais automaticamente. Funciona 100% offline no navegador.',
        screenshot: 'https://brdiagrama.com/og-cover-social.png',
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'BRL'
        },
        inLanguage: 'pt-BR',
        isAccessibleForFree: true
      })
    }
  ]
});

const { 
  sqlCode, tables, tableOrder, errors: domainErrors, warnings: domainWarnings, parseSql,
  isStampActive, cancelStampMode, toggleStampMode, selectTable, setHoveredColumn
} = useDiagram();
const { isEditorDark, initEditorTheme, isModelingDark, initModelingTheme } = useGeneratorTheme();
initEditorTheme();
initModelingTheme();

const workspaceRef = ref(null);
const monacoEditorRef = ref(null);
const isProblemsVisible = ref(false);
const editorWidth = ref(550);
const isResizing = ref(false);
const isEditorVisible = ref(true);

const modelingWidth = ref(380);
const isModelingResizing = ref(false);
const isModelingVisible = ref(true);

const activeTab = ref('diagram');
const isMobile = ref(false);
const isBetaNoticeVisible = ref(true);

const MIN_WIDTH = 300;
const MAX_WIDTH = 1200;
const SNAP_THRESHOLD = 150;

const MIN_MODELING_WIDTH = 280;
const MAX_MODELING_WIDTH = 750;
const MODELING_SNAP_THRESHOLD = 150;

const availableTableNames = computed(() => Object.keys(tables.value));

onMounted(() => {
  isMobile.value = window.innerWidth < 1024;
  window.addEventListener('resize', onResizeWindow);
  window.addEventListener('keydown', handleGlobalKeyDown);

  const { loadSql } = useDiagramStorage();
  const savedSql = loadSql();
  const initialSql = savedSql !== null ? savedSql : DEFAULT_SQL;
  sqlCode.value = initialSql;
  parseSql(initialSql);
});

onUnmounted(() => {
  window.removeEventListener('resize', onResizeWindow);
  window.removeEventListener('keydown', handleGlobalKeyDown);
  window.removeEventListener('mousemove', handleResize);
  window.removeEventListener('mouseup', stopResize);
  window.removeEventListener('pointermove', handleResize);
  window.removeEventListener('pointerup', stopResize);
  window.removeEventListener('mousemove', handleModelingResize);
  window.removeEventListener('mouseup', stopModelingResize);
  window.removeEventListener('pointermove', handleModelingResize);
  window.removeEventListener('pointerup', stopModelingResize);
});

const handleGlobalKeyDown = (e) => {
  if (e.key === 'Escape' && isStampActive.value) {
    cancelStampMode();
    return;
  }

  if ((e.key === 't' || e.key === 'T') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const activeEl = document.activeElement;
    if (activeEl) {
      const tagName = activeEl.tagName.toUpperCase();
      const isInput = tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT';
      const isContentEditable = activeEl.getAttribute('contenteditable') === 'true' || activeEl.classList.contains('monaco-editor');
      const isMonaco = !!activeEl.closest('.monaco-editor');
      if (isInput || isContentEditable || isMonaco) {
        return;
      }
    }
    e.preventDefault();
    toggleStampMode();
  }
};

const onResizeWindow = () => {
  isMobile.value = window.innerWidth < 1024;
};

const startResize = (e) => {
  if (isMobile.value) return;
  e.preventDefault();
  isResizing.value = true;
  document.body.classList.add('is-resizing-global');
  window.addEventListener('mousemove', handleResize);
  window.addEventListener('mouseup', stopResize);
  window.addEventListener('pointermove', handleResize);
  window.addEventListener('pointerup', stopResize);
};

const handleResize = (e) => {
  if (!isResizing.value) return;

  const currentX = e.clientX;

  if (currentX < SNAP_THRESHOLD) {
    if (isEditorVisible.value) {
      isEditorVisible.value = false;
    }
  } else {
    if (!isEditorVisible.value) {
      isEditorVisible.value = true;
    }

    let newWidth = currentX;
    if (newWidth < MIN_WIDTH) newWidth = MIN_WIDTH;
    if (newWidth > MAX_WIDTH) newWidth = MAX_WIDTH;

    editorWidth.value = newWidth;
  }
};

const stopResize = () => {
  isResizing.value = false;
  document.body.classList.remove('is-resizing-global');
  window.removeEventListener('mousemove', handleResize);
  window.removeEventListener('mouseup', stopResize);
  window.removeEventListener('pointermove', handleResize);
  window.removeEventListener('pointerup', stopResize);
};

const startModelingResize = (e) => {
  if (isMobile.value) return;
  e.preventDefault();
  isModelingResizing.value = true;
  document.body.classList.add('is-resizing-global');
  window.addEventListener('mousemove', handleModelingResize);
  window.addEventListener('mouseup', stopModelingResize);
  window.addEventListener('pointermove', handleModelingResize);
  window.addEventListener('pointerup', stopModelingResize);
};

const handleModelingResize = (e) => {
  if (!isModelingResizing.value) return;

  const distanceFromRight = window.innerWidth - e.clientX;

  if (distanceFromRight < MODELING_SNAP_THRESHOLD) {
    if (isModelingVisible.value) {
      isModelingVisible.value = false;
    }
  } else {
    if (!isModelingVisible.value) {
      isModelingVisible.value = true;
    }

    let newWidth = distanceFromRight;
    if (newWidth < MIN_MODELING_WIDTH) newWidth = MIN_MODELING_WIDTH;
    if (newWidth > MAX_MODELING_WIDTH) newWidth = MAX_MODELING_WIDTH;

    modelingWidth.value = newWidth;
  }
};

const stopModelingResize = () => {
  isModelingResizing.value = false;
  document.body.classList.remove('is-resizing-global');
  window.removeEventListener('mousemove', handleModelingResize);
  window.removeEventListener('mouseup', stopModelingResize);
  window.removeEventListener('pointermove', handleModelingResize);
  window.removeEventListener('pointerup', stopModelingResize);
};

const toggleModeling = () => {
  isModelingVisible.value = !isModelingVisible.value;
};

const handleAddTableFromPanel = () => {
  toggleStampMode();
};

const handleFocusTableFromPanel = (tableName) => {
  workspaceRef.value?.focusTable(tableName);
};

const handleTableCursor = (tableName) => {
  if (tableName && tables.value[tableName]) {
    selectTable(tableName, false);
  }
};

const toggleEditor = () => {
  if (isMobile.value) {
    if (activeTab.value === 'editor') {
      activeTab.value = 'diagram';
    } else {
      activeTab.value = 'editor';
    }
  } else {
    isEditorVisible.value = !isEditorVisible.value;
  }
};

const setMobileView = (view) => {
  activeTab.value = view;
};

const handleModelingCollapse = () => {
  if (isMobile.value) {
    setMobileView('diagram');
    return;
  }

  toggleModeling();
};

const toggleProblemsPanel = () => {
  isProblemsVisible.value = !isProblemsVisible.value;
  if (isProblemsVisible.value && !isEditorVisible.value) {
    isEditorVisible.value = true;
  }
};

const handleGotoLine = (lineNumber) => {
  monacoEditorRef.value?.gotoLine?.(lineNumber);
};

const newProject = async () => {
  const confirmed = await showConfirm(
    "Deseja realmente limpar tudo? Seu progresso não salvo será perdido.",
    "Limpar Projeto",
    "Limpar"
  );

  if (confirmed) {
    sqlCode.value = "";
    parseSql("");
    const { clearSql } = useDiagramStorage();
    clearSql();
    toastSuccess("Novo projeto iniciado");
  }
};

const handleFileImport = (event) => {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (e) => {
    sqlCode.value = e.target.result;
    parseSql(sqlCode.value);
    toastSuccess("Arquivo importado", `Arquivo ${file.name} carregado com sucesso.`);
  };
  reader.readAsText(file);
};

const exportSql = () => {
  if (!sqlCode.value) {
    toastError("Nada para exportar", "O editor está vazio");
  } else {
    downloadFile(sqlCode.value, "esquema.sql", "text/sql");
  }
};

const exportDiagramPNG = () => {
  workspaceRef.value?.exportDiagramPNG();
};

const exportDiagramSVG = () => {
  workspaceRef.value?.exportDiagramSVG();
};
</script>

<template>
  <div class="app" role="application" aria-label="Gerador BrDiagrama">
    <main class="main-content">
      <nav
        v-if="isMobile"
        class="mobile-view-switcher"
        aria-label="Selecionar painel do gerador"
      >
        <button
          type="button"
          :class="{ 'is-active': activeTab === 'diagram' }"
          :aria-pressed="activeTab === 'diagram'"
          @click="setMobileView('diagram')"
        >
          Diagrama
        </button>
        <button
          type="button"
          :class="{ 'is-active': activeTab === 'editor' }"
          :aria-pressed="activeTab === 'editor'"
          @click="setMobileView('editor')"
        >
          SQL
        </button>
        <button
          type="button"
          :class="{ 'is-active': activeTab === 'modeling' }"
          :aria-pressed="activeTab === 'modeling'"
          @click="setMobileView('modeling')"
        >
          Modelagem
        </button>
      </nav>

      <!-- Coluna da Esquerda (Editor + Barra de Redimensionamento) -->
      <div
        v-if="!isMobile || activeTab === 'editor'"
        class="panel-shell is-editor"
        :class="{ 
          'no-transition': isResizing, 
          'panel-hidden': !isEditorVisible,
          'theme-dark': isEditorDark,
          'theme-light': !isEditorDark
        }"
        :style="{ width: isEditorVisible ? (isMobile ? '100%' : (editorWidth + 8) + 'px') : '0px' }"
      >
        <aside
          class="editor-panel"
          role="complementary"
          aria-label="Painel do gerador SQL"
        >
          <GeneratorToolbar
            :errorCount="domainErrors.length"
            :warningCount="domainWarnings.length"
            @toggleProblemsPanel="toggleProblemsPanel"
            @newProject="newProject"
            @exportSql="exportSql"
            @exportDiagramPNG="exportDiagramPNG"
            @exportDiagramSVG="exportDiagramSVG"
            @toggleEditor="toggleEditor"
            @fileImport="handleFileImport"
          />

          <div class="editor-workspace-body">
            <MonacoEditorPanel
              ref="monacoEditorRef"
              v-model="sqlCode"
              :markers="[...domainErrors, ...domainWarnings]"
              :db-tables="availableTableNames"
              :tables-map="tables"
              @update:model-value="parseSql"
              @table-cursor="handleTableCursor"
              @column-cursor="setHoveredColumn"
              aria-label="Editor de código SQL"
            />

            <!-- Painel de Problemas (Erros/Warnings) no rodapé do Editor (estilo terminal) -->
            <ProblemsPanel
              :problems="[...domainErrors, ...domainWarnings]"
              :is-visible="isProblemsVisible"
              @close="isProblemsVisible = false"
              @toggle="isProblemsVisible = !isProblemsVisible"
              @goto-line="handleGotoLine"
            />
          </div>
        </aside>

        <!-- Barra de Redimensionamento (Arrastar) -->
        <v-tooltip 
          v-if="isEditorVisible && !isMobile"
          text="Arrastar para redimensionar" 
          aria-label="Arrastar para redimensionar"
          location="right"
          target="cursor"
          :offset="12"
          :disabled="isResizing"
          :theme="isEditorDark ? 'dark' : 'light'"
        >
          <template #activator="{ props: tooltipProps }">
            <div
              v-bind="tooltipProps"
              class="resizer-handle"
              @mousedown="startResize"
              @pointerdown="startResize"
              role="separator"
              aria-label="Arrastar para redimensionar o editor"
              tabindex="0"
            ></div>
          </template>
        </v-tooltip>
      </div>

      <!-- Barra Lateral Colapsada Editor (Esquerda) -->
      <v-tooltip 
        v-if="!isEditorVisible && !isMobile"
        text="Expandir editor" 
        aria-label="Expandir editor"
        location="right"
        target="cursor"
        :offset="12"
        :theme="isEditorDark ? 'dark' : 'light'"
      >
        <template #activator="{ props: tooltipProps }">
          <button
            v-bind="tooltipProps"
            class="collapsed-sidebar is-editor-collapsed"
            :class="isEditorDark ? 'editor-dark' : 'editor-light'"
            @click="toggleEditor"
            aria-label="Expandir painel do editor SQL"
          >
            <div class="expand-btn" aria-hidden="true">
              <ChevronRight :size="20" />
            </div>
          </button>
        </template>
      </v-tooltip>

      <!-- Área do Diagrama Canvas -->
      <DiagramWorkspace
        ref="workspaceRef"
        :class="{ 'mobile-view-hidden': isMobile && activeTab !== 'diagram' }"
      />

      <!-- Barra Lateral Colapsada Modelagem (Direita - Espelhada ao Editor) -->
      <v-tooltip 
        v-if="!isModelingVisible && !isMobile"
        text="Expandir modelagem" 
        aria-label="Expandir modelagem"
        location="left"
        target="cursor"
        :offset="12"
        :theme="isModelingDark ? 'dark' : 'light'"
      >
        <template #activator="{ props: tooltipProps }">
          <button
            v-bind="tooltipProps"
            class="collapsed-sidebar is-modeling-collapsed"
            :class="isModelingDark ? 'editor-dark' : 'editor-light'"
            @click="toggleModeling"
            aria-label="Expandir painel de modelagem ER"
          >
            <div class="expand-btn" aria-hidden="true">
              <ChevronLeft :size="20" />
            </div>
          </button>
        </template>
      </v-tooltip>

      <!-- Coluna da Direita (Painel de Modelagem ER) -->
      <div
        v-if="!isMobile || activeTab === 'modeling'"
        class="panel-shell is-modeling"
        :class="{ 
          'no-transition': isModelingResizing, 
          'panel-hidden': !isModelingVisible,
          'theme-dark': isModelingDark,
          'theme-light': !isModelingDark
        }"
        :style="{ width: isMobile ? '100%' : (isModelingVisible ? (modelingWidth + 8) + 'px' : '0px') }"
      >
        <!-- Barra de Redimensionamento (Arrastar à esquerda do painel direito) -->
        <v-tooltip 
          v-if="isModelingVisible && !isMobile"
          text="Arrastar para redimensionar" 
          aria-label="Arrastar para redimensionar"
          location="left"
          target="cursor"
          :offset="12"
          :disabled="isModelingResizing"
          :theme="isModelingDark ? 'dark' : 'light'"
        >
          <template #activator="{ props: tooltipProps }">
            <div
              v-bind="tooltipProps"
              class="resizer-handle"
              @mousedown="startModelingResize"
              @pointerdown="startModelingResize"
              role="separator"
              aria-label="Arrastar para redimensionar o painel de modelagem"
              tabindex="0"
            ></div>
          </template>
        </v-tooltip>

        <ModelingSidebarPanel
          :tables="tables"
          :table-order="tableOrder"
          @collapse="handleModelingCollapse"
          @add-table="handleAddTableFromPanel"
          @focus-table="handleFocusTableFromPanel"
        />
      </div>

      <!-- Overlay de Redimensionamento Global -->
      <div v-if="isResizing || isModelingResizing" class="global-resize-overlay"></div>

      <!-- Aviso Flutuante / Toast Persistente de Atualização (Canto Inferior Esquerdo) -->
      <transition name="fade-slide">
        <div
          v-if="isBetaNoticeVisible && (!isMobile || activeTab === 'diagram')"
          class="canvas-beta-toast"
          role="status"
          aria-live="polite"
        >
          <div class="beta-toast-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>
              <line x1="12" y1="9" x2="12" y2="13"/>
              <line x1="12" y1="17" x2="12.01" y2="17"/>
            </svg>
          </div>
          <div class="beta-toast-content">
            <span class="beta-toast-title">Em atualização</span>
            <p class="beta-toast-text">
              Estamos atualizando a ferramenta para permitir alterações direto pelos Diagramas. Bugs podem ser encontrados durante o uso.
            </p>
          </div>
          <button
            type="button"
            class="beta-toast-close"
            title="Fechar aviso"
            aria-label="Fechar aviso de atualização"
            @click="isBetaNoticeVisible = false"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/>
              <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
      </transition>
    </main>

    <AlertModal />
    <Toast />
  </div>
</template>

<style scoped>
.app {
  display: flex;
  flex-direction: column;
  height: 100vh;
  width: 100vw;
  overflow: hidden;
  background-color: var(--clr-bg);
  color: var(--clr-text);
}

.main-content {
  display: flex;
  flex: 1;
  height: 100%;
  overflow: hidden;
  position: relative;
}

/* Casca Compartilhada de Painéis Laterais (DRY) */
.panel-shell {
  display: flex;
  flex-direction: row;
  height: 100%;
  flex-shrink: 0;
  transition: width 0.4s cubic-bezier(0.25, 0.8, 0.25, 1);
  overflow: hidden;
  position: relative;
  background-color: var(--panel-bg);
}

.panel-shell.is-editor.panel-hidden {
  border-right: none;
}

.panel-shell.is-modeling.panel-hidden {
  border-left: none;
}

.panel-shell.is-modeling.panel-hidden :deep(.modeling-panel) {
  min-width: 280px;
}

.panel-shell.panel-hidden :deep(.table-list-scroll),
.panel-shell.panel-hidden :deep(::-webkit-scrollbar) {
  overflow-y: hidden !important;
  display: none !important;
}

/* Toast/Aviso Fixo no Canto Inferior Esquerdo */
.canvas-beta-toast {
  position: absolute;
  bottom: 20px;
  left: 20px;
  z-index: 45;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  max-width: 360px;
  padding: 10px 12px;
  border-radius: 10px;
  background-color: rgba(28, 28, 28, 0.94);
  color: #f3f4f6;
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.35), 0 8px 10px -6px rgba(0, 0, 0, 0.3);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

.beta-toast-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  color: #f59e0b;
  flex-shrink: 0;
  margin-top: 1px;
}

.beta-toast-content {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.beta-toast-title {
  font-size: 12px;
  font-weight: 600;
  color: #ffffff;
  letter-spacing: -0.01em;
}

.beta-toast-text {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.35;
  color: rgba(243, 244, 246, 0.85);
}

.beta-toast-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  margin-top: -2px;
  margin-right: -4px;
  border: none;
  background: transparent;
  color: rgba(255, 255, 255, 0.6);
  border-radius: 6px;
  cursor: pointer;
  flex-shrink: 0;
  transition: all 0.15s ease;
}

.beta-toast-close:hover {
  color: #ffffff;
  background-color: rgba(255, 255, 255, 0.12);
}

.fade-slide-enter-active,
.fade-slide-leave-active {
  transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1);
}

.fade-slide-enter-from,
.fade-slide-leave-to {
  opacity: 0;
  transform: translateY(10px) scale(0.96);
}

.panel-shell.no-transition {
  transition: width 0.1s ease-out !important;
  will-change: width;
}

.panel-shell.theme-dark {
  --panel-bg: #1C1C1C;
  --panel-surface: #242424;
  --panel-border: rgba(255, 255, 255, 0.08);
  --panel-text: #F0F0F0;
  --panel-text-muted: #9AA0A6;
  --panel-hover: #2A2A2A;
}

.panel-shell.theme-light {
  --panel-bg: #FFFFFF;
  --panel-surface: #FAF9F9;
  --panel-border: rgba(0, 0, 0, 0.08);
  --panel-text: #1F1F1F;
  --panel-text-muted: #5E6368;
  --panel-hover: #EBEBEB;
}

.panel-shell .resizer-handle {
  width: 8px;
  height: 100%;
  cursor: col-resize;
  flex-shrink: 0;
  z-index: 25;
  transition: background-color 0.2s ease, border-color 0.2s ease;
}

.panel-shell.theme-dark .resizer-handle {
  background-color: #242424;
  border-left: 1px solid rgba(255, 255, 255, 0.08);
  border-right: 1px solid rgba(255, 255, 255, 0.08);
}

.panel-shell.theme-light .resizer-handle {
  background-color: #F0F0F0;
  border-left: 1px solid rgba(0, 0, 0, 0.08);
  border-right: 1px solid rgba(0, 0, 0, 0.08);
}

.panel-shell .resizer-handle:hover,
.panel-shell .resizer-handle:active {
  background-color: var(--clr-primary) !important;
}

.editor-panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  height: 100%;
  min-width: 0;
  overflow: hidden;
  background-color: var(--panel-bg);
  color: var(--panel-text);
  transition: background-color 0.2s ease, color 0.2s ease;
}

.editor-workspace-body {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.collapsed-sidebar {
  width: 40px;
  border: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: 11px;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.2s ease;
  flex-shrink: 0;
  z-index: 20;
}

.collapsed-sidebar.is-editor-collapsed.editor-dark {
  border-right: 1px solid rgba(255, 255, 255, 0.08);
}

.collapsed-sidebar.is-editor-collapsed.editor-light {
  border-right: 1px solid rgba(0, 0, 0, 0.08);
}

.collapsed-sidebar.is-modeling-collapsed.editor-dark {
  border-left: 1px solid rgba(255, 255, 255, 0.08);
}

.collapsed-sidebar.is-modeling-collapsed.editor-light {
  border-left: 1px solid rgba(0, 0, 0, 0.08);
}

.collapsed-sidebar.editor-dark {
  background-color: #1C1C1C;
}

.collapsed-sidebar.editor-light {
  background-color: #FFFFFF;
}

.collapsed-sidebar.editor-dark:hover {
  background-color: #242424;
}

.collapsed-sidebar.editor-light:hover {
  background-color: #F1F3F4;
}

.expand-btn {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  transition: all 0.2s ease;
}

.collapsed-sidebar.editor-dark .expand-btn {
  color: #9AA0A6;
}

.collapsed-sidebar.editor-light .expand-btn {
  color: #5E6368;
}

.collapsed-sidebar.editor-dark:hover .expand-btn,
.collapsed-sidebar.editor-dark .expand-btn:hover {
  background-color: rgba(26, 186, 156, 0.15);
  color: #1ABA9C;
}

.collapsed-sidebar.editor-light:hover .expand-btn,
.collapsed-sidebar.editor-light .expand-btn:hover {
  background-color: rgba(26, 186, 156, 0.12);
  color: #1ABA9C;
}

.global-resize-overlay {
  position: fixed;
  inset: 0;
  z-index: 9999;
  cursor: col-resize;
  user-select: none;
  background: transparent;
  touch-action: none;
}

.mobile-editor-close {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 50;
  background: var(--clr-bg-surface);
  border: 1px solid var(--clr-border);
  color: var(--clr-text);
  width: 32px;
  height: 32px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
</style>
