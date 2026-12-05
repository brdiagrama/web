import { nextTick } from 'vue';

export interface InlineSanitizeOptions {
  allowSpaces?: boolean;
}

/**
 * Utilitário puro e reutilizável para sanitização de inputs inline
 * com preservação exata da posição do cursor.
 */
export function sanitizeInlineInput(event: Event, options: InlineSanitizeOptions = {}): string {
  const target = event.target as HTMLInputElement;
  if (!target) return '';

  const rawValue = target.value;
  const cleanValue = options.allowSpaces ? rawValue : rawValue.replace(/\s+/g, '');

  if (target.value !== cleanValue) {
    const cursor = Math.max(0, (target.selectionStart || 1) - 1);
    target.value = cleanValue;
    target.setSelectionRange(cursor, cursor);
  }

  return cleanValue;
}

/**
 * Restaura a posição do cursor após re-render do Vue (nextTick).
 */
export function restoreCursorPosition(target: HTMLInputElement, position: number | null): void {
  if (position === null) return;
  nextTick(() => {
    if (document.activeElement === target) {
      target.setSelectionRange(position, position);
    }
  });
}

let measureCtx: CanvasRenderingContext2D | null = null;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (!measureCtx && typeof document !== 'undefined') {
    measureCtx = document.createElement('canvas').getContext('2d');
  }
  return measureCtx;
}

/**
 * Contorna o quirk do Chrome em <input> dentro de <foreignObject> SVG:
 * em um clique simples sobre texto já selecionado, calcula o caractere exato
 * sob o cursor (respeitando zoom do SVG e alinhamento) e colapsa a seleção ali.
 */
export function collapseSelectionAtClick(event: MouseEvent): void {
  const input = event.target as HTMLInputElement | null;
  if (
    event.detail !== 1 ||
    !input ||
    input.selectionStart === null ||
    input.selectionEnd === null ||
    input.selectionStart === input.selectionEnd
  ) {
    return;
  }

  const ctx = getMeasureContext();
  if (!ctx || input.clientWidth === 0) return;

  const rect = input.getBoundingClientRect();
  const scale = rect.width / input.clientWidth;
  if (!scale) return;

  const style = window.getComputedStyle(input);
  ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;

  const paddingLeft = parseFloat(style.paddingLeft) || 0;
  const paddingRight = parseFloat(style.paddingRight) || 0;
  const clickX = (event.clientX - rect.left) / scale + input.scrollLeft;

  const text = input.value;
  const totalWidth = ctx.measureText(text).width;
  const textStartX =
    style.textAlign === 'right'
      ? Math.max(paddingLeft, input.clientWidth - paddingRight - totalWidth)
      : paddingLeft;

  const relativeX = clickX - textStartX;
  let bestIndex = 0;
  let minDiff = Math.abs(relativeX);

  for (let i = 1; i <= text.length; i++) {
    const diff = Math.abs(relativeX - ctx.measureText(text.slice(0, i)).width);
    if (diff < minDiff) {
      minDiff = diff;
      bestIndex = i;
    }
  }

  input.setSelectionRange(bestIndex, bestIndex);
}
