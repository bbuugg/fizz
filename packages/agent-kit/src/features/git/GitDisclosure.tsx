/** 与文件面板目录使用同一套高度、透明度过渡。 */
import { createContext, useContext, useRef, useState, type ReactNode, type KeyboardEvent, type MouseEvent } from 'react'
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react'
import { ChevronRight } from 'lucide-react'
import { AutoHideScrollbar } from '@fizz/agent-kit/shared/components/AutoHideScrollbar'
import { useDragResize } from '@fizz/agent-kit/shared/components/ResizeHandle'
import { ResizeGrip } from '@fizz/agent-kit/shared/components/ResizeGrip'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { resizeSections, type GitSectionId, type SectionWeights } from './git-section-size'

const transition = { duration: 0.18, ease: [0.2, 0, 0, 1] } as const
const closed = { height: 0, opacity: 0 }
const expanded = { height: 'auto', opacity: 1 }
const initialWeights = { changes: 1, history: 1, stashes: 1 }
const order: GitSectionId[] = ['changes', 'history', 'stashes']
const Stack = createContext<{
  active: GitSectionId[]; weights: SectionWeights; dragging: boolean
  setWeights: (weights: SectionWeights) => void; setDragging: (value: boolean) => void
} | null>(null)

export type ReferenceSections = { content: ReactNode; historyOpen: boolean; stashesOpen: boolean }

export function GitSectionStack({ changes, sections, children }: { changes: boolean; sections?: ReferenceSections; children: ReactNode }) {
  const [weights, setWeights] = useState(initialWeights)
  const [dragging, setDragging] = useState(false)
  const open = { changes, history: sections?.historyOpen, stashes: sections?.stashesOpen }
  const active = order.filter(id => open[id])
  return <Stack.Provider value={{ active, weights, setWeights, dragging, setDragging }}>
    <div data-git-stack className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pb-2">
      {children}
      {sections?.content}
    </div>
  </Stack.Provider>
}

function useSectionResize<E extends HTMLElement>(above: GitSectionId | undefined, below: GitSectionId, threshold: number) {
  const { weights, setWeights, setDragging } = useContext(Stack)!
  const [held, setHeld] = useState(false)
  const moved = useRef(false)
  const suppressUntil = useRef(0)
  function measure(handle: HTMLElement) {
    const stack = handle.closest('[data-git-stack]')
    const bodyHeight = (id: GitSectionId) => {
      const section = stack?.querySelector<HTMLElement>(`[data-git-section="${id}"]`)
      return section ? section.getBoundingClientRect().height - parseFloat(getComputedStyle(section).flexBasis) : 0
    }
    return above ? bodyHeight(above) + bodyHeight(below) : 0
  }
  const onPointerDown = useDragResize<{ height: number; weights: SectionWeights; above: GitSectionId }, E>({
    axis: 'y',
    cursor: threshold ? 'grab' : 'row-resize',
    onStart: event => {
      moved.current = false
      suppressUntil.current = 0
      if (!above) return null
      const height = measure(event.currentTarget)
      if (!(height > 0)) return null
      return { height, weights, above }
    },
    onMove: (delta, start) => {
      if (above !== start.above) return
      if (!moved.current) {
        if (Math.abs(delta) < threshold) return
        moved.current = true
        setHeld(true)
        setDragging(true)
      }
      setWeights(resizeSections(start.weights, above, below, start.height, delta))
    },
    onEnd: () => {
      if (!moved.current) return
      suppressUntil.current = Date.now() + 300
      setHeld(false)
      setDragging(false)
    }
  })
  function onKeyDown(event: KeyboardEvent<E>) {
    if (!above || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    event.preventDefault()
    setWeights(resizeSections(weights, above, below, measure(event.currentTarget), event.key === 'ArrowUp' ? -16 : 16))
  }
  return { held, onPointerDown, onKeyDown, suppressUntil }
}

/** 与侧栏归档组一致：标题单击折叠，拖动后忽略松手产生的点击。 */
export function useGitHeaderResize(id: GitSectionId, onToggle: () => void) {
  const stack = useContext(Stack)
  const above = stack?.active[stack.active.indexOf(id) - 1]
  const { held, onPointerDown, onKeyDown, suppressUntil } = useSectionResize<HTMLButtonElement>(above, id, 4)
  return {
    draggable: !!above,
    held,
    onPointerDown: above ? onPointerDown : undefined,
    onKeyDown: above ? onKeyDown : undefined,
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (event.detail === 0 || Date.now() >= suppressUntil.current) onToggle()
    }
  }
}

function SectionDivider({ above, below }: { above: GitSectionId; below: GitSectionId }) {
  const { weights, setWeights } = useContext(Stack)!
  const { held, onPointerDown, onKeyDown } = useSectionResize<HTMLDivElement>(above, below, 0)
  const t = useT()
  const percent = weights[above] / (weights[above] + weights[below]) * 100
  const reset = () => {
    const half = (weights[above] + weights[below]) / 2
    setWeights({ ...weights, [above]: half, [below]: half })
  }
  return <div role="separator" tabIndex={0} aria-orientation="horizontal" aria-valuenow={Math.round(percent)}
    aria-label={t('拖动调整高度')} title={t('拖动调整高度')} onPointerDown={onPointerDown} onDoubleClick={reset}
    onKeyDown={event => {
      if (event.key === 'Enter') { reset(); return }
      onKeyDown(event)
    }}
    className="group/resize relative z-20 -my-2.5 h-4 shrink-0 cursor-row-resize touch-none select-none focus-visible:outline-primary sm:-my-1.5 sm:h-2">
    <ResizeGrip axis="y" dragging={held} />
  </div>
}

export function GitSection({ id = 'changes', open, headers = 1, children }: { id?: GitSectionId; open: boolean; headers?: number; children: ReactNode }) {
  const reduced = useReducedMotion()
  const stack = useContext(Stack)
  const previous = stack && stack.active[stack.active.indexOf(id) - 1]
  const total = stack?.active.reduce((sum, key) => sum + stack.weights[key], 0) ?? 0
  const grow = stack && total ? stack.weights[id] / total : 1
  // 标题始终留位；只过渡分配给正文的剩余空间，长列表不参与高度分配。
  const basis = `${headers * 1.75 + (headers - 1) * 0.25}rem`
  return <>
    {previous && <SectionDivider key={previous} above={previous} below={id} />}
    <AutoHideScrollbar data-git-scroll data-git-section={id}
    style={{ flexBasis: basis, flexGrow: open ? grow : 0, overflowAnchor: 'none',
      transition: reduced || stack?.dragging ? 'none' : 'flex-grow 180ms cubic-bezier(0.2, 0, 0, 1)' }}
    className={headers > 1 ? 'shrink-0 space-y-1 overflow-x-hidden overflow-y-auto' : 'shrink-0 overflow-x-hidden overflow-y-auto'}>
    {children}
    </AutoHideScrollbar>
  </>
}

export function GitChevron({ open }: { open: boolean }) {
  return <ChevronRight className="size-3.5 shrink-0 motion-safe:transition-transform" style={{ transform: `rotate(${open ? 90 : 0}deg)` }} />
}

function Body({ open, children }: { open: boolean; children: ReactNode }) {
  const present = useIsPresent()
  const reduced = useReducedMotion()
  return <motion.div inert={!present || !open} className="overflow-hidden"
    initial={closed} animate={open ? expanded : closed} exit={closed}
    transition={reduced ? { duration: 0 } : transition}>
    {children}
  </motion.div>
}

export function GitDisclosure({ open, keepMounted, children }: { open: boolean; keepMounted?: boolean; children: ReactNode }) {
  return <AnimatePresence initial={false}>
    {(open || keepMounted) && <Body open={open}>{children}</Body>}
  </AnimatePresence>
}
