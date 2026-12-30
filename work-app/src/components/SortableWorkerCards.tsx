'use client'

import Link from 'next/link'
import { useEffect, useId, useState } from 'react'
import { DndContext, PointerSensor, KeyboardSensor, closestCenter, useSensors, useSensor, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { euros } from '@/lib/payroll'
import { moveWorkerCard, parseWorkerOrder, reconcileWorkerOrder } from '@/lib/worker-card-order'

export type WorkerCardData = {
  id: string; name: string; hourlyRate: number; active: boolean
  plan: number; earned: number; paid: number; balance: number; undated: number
}

function SortableWorkerCard({ worker }: { worker: WorkerCardData }) {
  const sortable = useSortable({ id: worker.id })
  return <div ref={sortable.setNodeRef} className="detail-card worker-sort-card" style={{
    transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition,
    opacity: sortable.isDragging ? 0.8 : 1, zIndex: sortable.isDragging ? 2 : undefined,
  }}>
    <Link className="worker-card stack" href={`/manager/time/workers/${worker.id}`}>
      <div className="day-team-heading"><h2>{worker.name}</h2><span aria-hidden="true">→</span></div>
      <small className="muted">{euros(worker.hourlyRate)}/h{worker.active?'':' · arhiveeritud'}</small>
      <div className="payroll-balance-grid">
        <div><span>{worker.plan?'Koos plaaniga':'Teenitud'}</span><strong>{euros(worker.earned)}</strong></div>
        <div><span>Makstud</span><strong>{euros(worker.paid)}</strong></div>
        <div className="payroll-due"><span>{worker.balance<0?'Ettemaks':worker.plan?'Prognoos':'Saada'}</span><strong>{euros(Math.abs(worker.balance))}</strong></div>
      </div>
      {!!worker.undated&&<small>Sh ootel tööd: {euros(worker.undated)}</small>}
    </Link>
    <button type="button" className="worker-sort-handle" ref={sortable.setActivatorNodeRef}
      {...sortable.attributes} {...sortable.listeners} aria-label={`Muuda töötaja ${worker.name} järjekorda`} title="Lohista järjekorra muutmiseks">
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="currentColor"><circle cx="7" cy="4" r="1.7"/><circle cx="13" cy="4" r="1.7"/><circle cx="7" cy="10" r="1.7"/><circle cx="13" cy="10" r="1.7"/><circle cx="7" cy="16" r="1.7"/><circle cx="13" cy="16" r="1.7"/></svg>
    </button>
  </div>
}

export function SortableWorkerCards({ workers, managerId }: { workers: WorkerCardData[]; managerId: string }) {
  const storageKey = `ek-worker-card-order:${managerId}`
  const [saved, setSaved] = useState<string[]>([])
  const contextId = useId()
  useEffect(() => {
    try { setSaved(parseWorkerOrder(window.localStorage.getItem(storageKey))) }
    catch { setSaved([]) }
  }, [storageKey])
  const order = reconcileWorkerOrder(workers.map(worker => worker.id), saved)
  const byId = new Map(workers.map(worker => [worker.id, worker]))
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  function onDragEnd({active, over}: DragEndEvent) {
    if (!over || active.id === over.id) return
    const next = moveWorkerCard(order, String(active.id), String(over.id))
    setSaved(next)
    try { window.localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* session order still works */ }
  }
  return <DndContext id={contextId} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}
    accessibility={{screenReaderInstructions:{draggable:'Järjekorra muutmiseks vajuta tühikuklahvi, liigu nooleklahvidega ja lõpeta tühikuklahviga. Katkestamiseks vajuta Escape.'}}}>
    <SortableContext items={order} strategy={rectSortingStrategy}>
      <div className="workers-grid">{order.map(id => <SortableWorkerCard key={id} worker={byId.get(id)!}/>)}</div>
    </SortableContext>
  </DndContext>
}
