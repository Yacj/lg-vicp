import {
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react'
import { Expand, Minus, Plus, RotateCcw } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface KnowledgePageImageProps {
  src?: string | null
  alt: string
  /** 容器尺寸由父级决定，这里只负责缩放、平移与空态 */
  className?: string
  emptyText?: string
  /** 传入后显示「全屏」按钮，由父级决定打开哪个查看器 */
  onExpand?: () => void
  expandLabel?: string
  /** 关闭缩放条（缩略图、只读展示场景） */
  zoomable?: boolean
}

const ZOOM_MIN = 1
const ZOOM_MAX = 4
const ZOOM_STEP = 0.25

/**
 * 页面原图查看器：适应窗口 → 放大/缩小 → 拖拽平移。
 * 只做展示与缩放，不接管权限和业务动作；缩放比例按容器宽度计算，
 * 因此窄栏里放大后可以横向滚动看细节，而不是靠浏览器缩放整页。
 */
export function KnowledgePageImage({
  src,
  alt,
  className,
  emptyText = '该页还没有可展示的原图',
  onExpand,
  expandLabel = '全屏',
  zoomable = true,
}: KnowledgePageImageProps) {
  const [zoom, setZoom] = useState(1)
  const viewportRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{
    x: number
    y: number
    left: number
    top: number
  } | null>(null)

  const zoomed = zoom > ZOOM_MIN

  const applyZoom = (next: number) => {
    const value = Math.min(
      ZOOM_MAX,
      Math.max(ZOOM_MIN, Number(next.toFixed(2)))
    )
    setZoom(value)

    const viewport = viewportRef.current
    if (!viewport) {
      return
    }
    if (value === ZOOM_MIN) {
      viewport.scrollTo({ left: 0, top: 0 })
      return
    }
    // 放大后把视口居中，避免只看到图片左上角
    requestAnimationFrame(() => {
      viewport.scrollTo({
        left: (viewport.scrollWidth - viewport.clientWidth) / 2,
        top: (viewport.scrollHeight - viewport.clientHeight) / 2,
      })
    })
  }

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (!zoomable || !event.ctrlKey) {
      return
    }
    event.preventDefault()
    applyZoom(zoom + (event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP))
  }

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const viewport = viewportRef.current
    if (!zoomed || !viewport) {
      return
    }
    dragRef.current = {
      x: event.clientX,
      y: event.clientY,
      left: viewport.scrollLeft,
      top: viewport.scrollTop,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const viewport = viewportRef.current
    const drag = dragRef.current
    if (!viewport || !drag) {
      return
    }
    viewport.scrollLeft = drag.left - (event.clientX - drag.x)
    viewport.scrollTop = drag.top - (event.clientY - drag.y)
  }

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  return (
    <div className={cn('relative flex min-h-0 min-w-0 flex-col', className)}>
      <div
        ref={viewportRef}
        className={cn(
          'min-h-0 flex-1 overflow-auto rounded-md border border-split bg-muted/30',
          src && !zoomed && 'grid place-items-center',
          zoomed && 'cursor-grab active:cursor-grabbing'
        )}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onWheel={handleWheel}
      >
        {src ? (
          <img
            alt={alt}
            className={cn(
              'mx-auto block max-w-full select-none',
              zoomed
                ? 'max-h-none w-auto max-w-none'
                : 'max-h-full object-contain'
            )}
            draggable={false}
            src={src}
            style={zoomed ? { width: `${zoom * 100}%` } : undefined}
          />
        ) : (
          <div className='grid h-full min-h-40 place-items-center p-8 text-center text-sm text-muted-foreground'>
            {emptyText}
          </div>
        )}
      </div>

      {src ? (
        <div className='absolute inset-e-2 top-2 flex items-center gap-1'>
          {zoomable ? (
            <div className='flex items-center rounded-sm border border-split bg-popover/95 shadow-card'>
              <button
                aria-label='缩小'
                className='inline-flex size-7 items-center justify-center rounded-s-sm text-foreground transition-colors hover:bg-fill disabled:cursor-not-allowed disabled:opacity-40'
                disabled={zoom <= ZOOM_MIN}
                title='缩小'
                type='button'
                onClick={() => applyZoom(zoom - ZOOM_STEP)}
              >
                <Minus className='size-3.5' />
              </button>
              <button
                className='inline-flex h-7 min-w-11 items-center justify-center px-1 text-xs text-foreground tabular-nums transition-colors hover:bg-fill'
                title={zoomed ? '恢复为适应窗口' : '当前为适应窗口'}
                type='button'
                onClick={() => applyZoom(ZOOM_MIN)}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                aria-label='放大'
                className='inline-flex size-7 items-center justify-center rounded-e-sm text-foreground transition-colors hover:bg-fill disabled:cursor-not-allowed disabled:opacity-40'
                disabled={zoom >= ZOOM_MAX}
                title='放大'
                type='button'
                onClick={() => applyZoom(zoom + ZOOM_STEP)}
              >
                <Plus className='size-3.5' />
              </button>
            </div>
          ) : null}

          {zoomable && zoomed ? (
            <button
              className='inline-flex h-7 items-center gap-1 rounded-sm border border-split bg-popover/95 px-2 text-xs text-foreground shadow-card transition-colors hover:bg-fill'
              title='恢复为适应窗口'
              type='button'
              onClick={() => applyZoom(ZOOM_MIN)}
            >
              <RotateCcw className='size-3.5' />
              复位
            </button>
          ) : null}

          {onExpand ? (
            <button
              className='inline-flex h-7 items-center gap-1 rounded-sm border border-split bg-popover/95 px-2 text-xs text-foreground shadow-card transition-colors hover:bg-fill'
              title={expandLabel}
              type='button'
              onClick={onExpand}
            >
              <Expand className='size-3.5' />
              {expandLabel}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
