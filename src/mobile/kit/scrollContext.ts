/** The scroller a list is in: a screen's or a sheet's (VirtualList measures against it). */
import { createContext, useContext, type RefObject } from 'react';

export const ScrollContext = createContext<RefObject<HTMLDivElement | null>>({ current: null });
export const useScroller = (): RefObject<HTMLDivElement | null> => useContext(ScrollContext);
