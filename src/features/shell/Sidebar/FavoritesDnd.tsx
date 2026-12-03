/**
 * Favourites reordering (dnd-kit; the reorder is the C2 220 ms ease-out). Split from Sidebar.tsx so @dnd-kit is not
 * part of Home's first render (3c perf P1-8): the sidebar shows the same rows without drag handles until this module
 * arrives (after Home is ready and the main thread is idle, or when a pointer enters Favorites).
 */
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { CSSProperties, HTMLAttributes, ReactNode } from "react";

/** What a sortable row spreads onto its element. */
export interface SortableBits {
  ref: (el: HTMLElement | null) => void;
  props: HTMLAttributes<HTMLElement>;
  style: CSSProperties;
  dragging: boolean;
}

/**
 * A vertical sortable list. `order` is the full stored order (it may name items that are not shown); a drop moves the
 * dragged id to the target's place in it and hands the new order to `onReorder`.
 */
export function SortableList<T extends { id: string }>({
  items,
  order,
  onReorder,
  children,
}: {
  items: T[];
  order: string[];
  onReorder: (next: string[]) => void;
  children: (item: T, sortable: SortableBits) => ReactNode;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const onEnd = (e: DragEndEvent) => {
    const from = order.indexOf(String(e.active.id));
    const to = e.over ? order.indexOf(String(e.over.id)) : -1;
    if (from < 0 || to < 0 || from === to) return;
    onReorder(arrayMove(order, from, to));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onEnd}>
      <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
        {items.map((item) => (
          <SortableItem key={item.id} item={item} render={children} />
        ))}
      </SortableContext>
    </DndContext>
  );
}

function SortableItem<T extends { id: string }>({ item, render }: { item: T; render: (item: T, sortable: SortableBits) => ReactNode }) {
  // motion: reorder
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, transition: { duration: 220, easing: "var(--ease-out)" } });
  return render(item, {
    ref: setNodeRef,
    props: { ...attributes, ...listeners },
    style: { transform: CSS.Translate.toString(transform), transition: isDragging ? "none" : transition },
    dragging: isDragging,
  });
}
