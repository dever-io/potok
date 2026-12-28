import { useI18n } from './i18n'
import { useMemo } from 'react'

// All three canvases disable React Flow's built-in Delete shortcut.
export function useFlowLabels(viewOnly = false) {
  const { lang } = useI18n()
  return useMemo(() => {
    const ru = lang === 'ru'
    const hint = ru
      ? 'Для работы с задачами используйте список под схемой.'
      : 'Use the list below the diagram to work with tasks.'
    const nodeHint = viewOnly
      ? hint
      : ru
        ? 'Нажмите Enter или пробел для выбора карточки, Escape для отмены.'
        : 'Press Enter or Space to select a card and Escape to clear selection.'
    return {
      'node.a11yDescription.default': nodeHint,
      'node.a11yDescription.keyboardDisabled': nodeHint,
      'node.a11yDescription.ariaLiveMessage': ({ x, y }: { x: number; y: number }) =>
        (ru ? 'Позиция карточки' : 'Card position') + ' ' + Math.round(x) + ', ' + Math.round(y),
      'edge.a11yDescription.default': viewOnly
        ? hint
        : ru
          ? 'Нажмите Enter или пробел для выбора связи. Связи задаются планом проекта.'
          : 'Press Enter or Space to select the connection. Connections follow the project plan.',
      'controls.ariaLabel': ru ? 'Управление схемой' : 'Diagram controls',
      'controls.zoomIn.ariaLabel': ru ? 'Приблизить' : 'Zoom in',
      'controls.zoomOut.ariaLabel': ru ? 'Отдалить' : 'Zoom out',
      'controls.fitView.ariaLabel': ru ? 'Показать всю схему' : 'Fit diagram',
      'minimap.ariaLabel': ru ? 'Мини-карта' : 'Minimap',
      'handle.ariaLabel': ru ? 'Соединение' : 'Connection',
    }
  }, [lang, viewOnly])
}
